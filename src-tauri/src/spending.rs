//! How many tokens the agents used per day and model, from the histories they keep themselves. Read in short stretches that go on where
//! the last one stopped, because these histories can be several gigabytes. Only numbers are kept, never what was said.

use crate::rules;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

const DAYS: i64 = 30;
/// One stretch of reading.
const STRETCH: Duration = Duration::from_secs(3);

/// Input, input from the cache, input written to the cache, output.
type Tokens = [u64; 4];

#[derive(Default, Serialize, Deserialize, Clone)]
struct Place {
    at: u64,
    /// Codex: the model in use and the total so far.
    #[serde(default)]
    model: String,
    #[serde(default)]
    total: Option<Tokens>,
}

#[derive(Default, Serialize, Deserialize)]
struct Ledger {
    /// Minutes east of UTC the days were counted with.
    zone: i64,
    files: HashMap<String, Place>,
    /// The last row read of Devin's database.
    devin: i64,
    /// Day (since 1970) → "agent|model" → tokens and answers.
    days: BTreeMap<i64, BTreeMap<String, (Tokens, u64)>>,
    /// What was counted, by day: a continued or forked conversation repeats older answers.
    seen: BTreeMap<i64, HashSet<u64>>,
}

#[derive(Clone, Default)]
pub struct Spending(Arc<Mutex<Option<Ledger>>>);

fn hash(x: impl Hash) -> u64 {
    let mut hasher = DefaultHasher::new();
    x.hash(&mut hasher);
    hasher.finish()
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64
}

/// Seconds since 1970 of "2026-12-26T09:13:20…", in UTC.
fn seconds(iso: &str) -> Option<i64> {
    let part = |from: usize, to: usize| iso.get(from..to)?.parse::<i64>().ok();
    let (y, m, d) = (part(0, 4)?, part(5, 7)?, part(8, 10)?);
    // Howard Hinnant's "days from civil" algorithm.
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let (yoe, doy) = (y - era * 400, (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1);
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    Some(days * 86_400 + part(11, 13)? * 3600 + part(14, 16)? * 60 + part(17, 19)?)
}

impl Ledger {
    fn day(&self, at: i64) -> i64 {
        (at + self.zone * 60).div_euclid(86_400)
    }

    fn count(&mut self, agent: &str, model: &str, at: i64, id: Option<u64>, tokens: Tokens) {
        let day = self.day(at);
        if day <= self.day(now()) - DAYS || (agent != "muse" && tokens.iter().all(|n| *n == 0)) {
            return;
        }
        if let Some(id) = id {
            // The copy of an answer keeps its time, so looking at that day is enough.
            if !self.seen.entry(day).or_default().insert(id) {
                return;
            }
        }
        let (sum, answers) = self.days.entry(day).or_default().entry(format!("{agent}|{model}")).or_default();
        sum.iter_mut().zip(tokens).for_each(|(sum, n)| *sum += n);
        *answers += 1;
    }

    /// Forgets what is too old to be shown.
    fn forget(&mut self) {
        let first = self.day(now()) - DAYS + 1;
        self.days = self.days.split_off(&first);
        self.seen = self.seen.split_off(&first);
        self.files.retain(|path, _| Path::new(path).exists());
    }
}

#[derive(Deserialize)]
struct Said {
    timestamp: Option<String>,
    message: Message,
}
#[derive(Deserialize)]
struct Message {
    id: Option<String>,
    model: Option<String>,
    usage: Option<Usage>,
}
#[derive(Deserialize, Default)]
struct Usage {
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    cache_read_input_tokens: u64,
    #[serde(default)]
    cache_creation_input_tokens: u64,
    #[serde(default)]
    output_tokens: u64,
}

/// The lines of a file from where it was left, until the time is up. `run` gets each whole line and tells whether
/// reading may stop after it. Answers whether the end was reached.
fn lines(path: &Path, place: &mut Place, until: Instant, mut run: impl FnMut(&[u8], &mut Place) -> bool) -> std::io::Result<bool> {
    let mut file = std::fs::File::open(path)?;
    file.seek(SeekFrom::Start(place.at))?;
    let mut reader = BufReader::with_capacity(1 << 18, file);
    let mut line = Vec::new();
    loop {
        line.clear();
        let n = reader.read_until(b'\n', &mut line)?;
        // The last line may still be being written.
        if n == 0 || line.last() != Some(&b'\n') {
            return Ok(true);
        }
        place.at += n as u64;
        if run(&line, place) && Instant::now() > until {
            return Ok(false);
        }
    }
}

fn has(line: &[u8], word: &str) -> bool {
    memchr::memmem::find(line, word.as_bytes()).is_some()
}

fn claude(ledger: &mut Ledger, path: &Path, place: &mut Place, until: Instant) -> std::io::Result<bool> {
    // An answer has a line for each of its parts, and only the last one has the final numbers.
    let mut open: Option<(String, String, i64, Tokens)> = None;
    let mut found = Vec::new();
    let mut start = place.at;
    let done = lines(path, place, until, |line, place| {
        if !has(line, "\"usage\"") || !has(line, "\"assistant\"") {
            return open.is_none();
        }
        let Ok(Said { timestamp: Some(at), message: Message { id: Some(id), model: Some(model), usage: Some(usage) } }) = serde_json::from_slice(line) else { return open.is_none() };
        let Some(at) = seconds(&at).filter(|_| !model.starts_with('<')) else { return open.is_none() };
        let next = open.as_ref().is_some_and(|(known, ..)| *known != id);
        if next {
            found.extend(open.take());
        }
        if open.is_none() {
            start = place.at - line.len() as u64;
        }
        open = Some((id, model, at, [usage.input_tokens, usage.cache_read_input_tokens, usage.cache_creation_input_tokens, usage.output_tokens]));
        next
    })?;
    match open {
        // In the middle of an answer: it is read again from its first line.
        Some(_) if !done => place.at = start,
        last => found.extend(last),
    }
    for (id, model, at, tokens) in found {
        ledger.count("claude", &model, at, Some(hash(id)), tokens);
    }
    Ok(done)
}

fn codex(ledger: &mut Ledger, path: &Path, place: &mut Place, until: Instant) -> std::io::Result<bool> {
    let mut found = Vec::new();
    let done = lines(path, place, until, |line, place| {
        let (turn, count) = (has(line, "\"turn_context\""), has(line, "\"token_count\""));
        if !turn && !count {
            return true;
        }
        let Ok(line) = serde_json::from_slice::<Value>(line) else { return true };
        if line["type"] == "turn_context" {
            if let Some(model) = line["payload"]["model"].as_str() {
                place.model = model.to_owned();
            }
            return true;
        }
        let read = |usage: &Value| {
            let n = |key: &str| usage[key].as_u64().unwrap_or_default();
            usage.is_object().then(|| [n("input_tokens").saturating_sub(n("cached_input_tokens")), n("cached_input_tokens"), 0, n("output_tokens")])
        };
        let info = &line["payload"]["info"];
        let (Some(total), Some(at)) = (read(&info["total_token_usage"]), line["timestamp"].as_str().and_then(seconds)) else { return true };
        // The same total is reported more than once.
        let used = match place.total {
            Some(before) => std::array::from_fn(|i| total[i].saturating_sub(before[i])),
            None => read(&info["last_token_usage"]).unwrap_or(total),
        };
        place.total = Some(total);
        found.push((place.model.clone(), at, used));
        true
    })?;
    for (model, at, tokens) in found {
        ledger.count("codex", if model.is_empty() { "unknown" } else { &model }, at, None, tokens);
    }
    Ok(done)
}

fn devin(ledger: &mut Ledger, database: &Path, until: Instant) -> rusqlite::Result<bool> {
    let db = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    db.busy_timeout(Duration::from_millis(500))?;
    if ledger.devin == 0 {
        // Row numbers grow with time, so the first one of the period is found by halving.
        let (mut low, mut high): (i64, i64) = db.query_row("SELECT coalesce(min(row_id), 1), coalesce(max(row_id), 1) FROM message_nodes", [], |row| Ok((row.get(0)?, row.get(1)?)))?;
        let from = now() - DAYS * 86_400;
        while low < high {
            let middle = low + (high - low) / 2;
            let at: i64 = db.query_row("SELECT created_at FROM message_nodes WHERE row_id >= ?1 ORDER BY row_id LIMIT 1", [middle], |row| row.get(0)).unwrap_or(i64::MAX);
            if at < from { low = middle + 1 } else { high = middle }
        }
        ledger.devin = low - 1;
    }
    let mut rows = db.prepare("SELECT row_id, created_at, chat_message FROM message_nodes WHERE row_id > ?1 ORDER BY row_id LIMIT 500")?;
    while Instant::now() < until {
        let part = rows.query_map([ledger.devin], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?)))?.collect::<Result<Vec<_>, _>>()?;
        if part.is_empty() {
            return Ok(true);
        }
        for (id, at, text) in part {
            ledger.devin = id;
            // The numbers are at the end of the message, so what was said need not be read.
            let Some(numbers) = text.rfind("\"metadata\":").map(|from| &text[from + 11..]) else { continue };
            let Some(Ok(about)) = serde_json::Deserializer::from_str(numbers).into_iter::<Value>().next() else { continue };
            let (metrics, Some(request)) = (&about["metrics"], about["request_id"].as_str()) else { continue };
            let n = |key: &str| metrics[key].as_u64().unwrap_or_default();
            let at = about["created_at"].as_str().and_then(seconds).unwrap_or(at);
            ledger.count("devin", about["generation_model"].as_str().unwrap_or("unknown"), at, Some(hash(request)), [n("input_tokens"), n("cache_read_tokens"), n("cache_creation_tokens"), n("output_tokens")]);
        }
    }
    Ok(false)
}

/// muse.ai does not tell how many tokens an answer took, so only the answers are counted, from the app's own record.
fn muse(ledger: &mut Ledger, path: &Path, place: &mut Place, until: Instant) -> std::io::Result<bool> {
    let mut found = Vec::new();
    let done = lines(path, place, until, |line, _| {
        if has(line, "\"turn_end\"") && let Ok(line) = serde_json::from_slice::<Value>(line) && line["update"]["sessionUpdate"] == "turn_end" {
            found.extend(line["at"].as_str().and_then(seconds));
        }
        true
    })?;
    found.into_iter().for_each(|at| ledger.count("muse", "Muse", at, None, [0; 4]));
    Ok(done)
}

/// All `.jsonl` files below `folder` changed within the period.
fn histories(folder: &Path, out: &mut Vec<PathBuf>, depth: u8) {
    let recent = SystemTime::now() - Duration::from_secs((DAYS as u64 + 1) * 86_400);
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let (path, Ok(about)) = (entry.path(), entry.metadata()) else { continue };
        if about.is_dir() && depth > 0 {
            histories(&path, out, depth - 1);
        } else if path.extension().is_some_and(|x| x == "jsonl") && about.modified().is_ok_and(|at| at > recent) {
            out.push(path);
        }
    }
}

struct Sources {
    claude: PathBuf,
    codex: PathBuf,
    devin: PathBuf,
    muse: PathBuf,
}

/// Reads for a while. Answers whether everything has been read.
fn read(ledger: &mut Ledger, sources: &Sources, until: Instant) -> bool {
    ledger.forget();
    let mut whole = true;
    for (agent, folder) in [("codex", &sources.codex), ("claude", &sources.claude), ("muse", &sources.muse)] {
        let mut files = Vec::new();
        histories(folder, &mut files, 5);
        for path in files {
            let key = path.to_string_lossy().into_owned();
            let mut place = ledger.files.get(&key).cloned().unwrap_or_default();
            let size = path.metadata().map_or(0, |about| about.len());
            if size == place.at {
                continue;
            }
            if size < place.at {
                place = Place::default();
            }
            let done = match agent {
                "claude" => claude(ledger, &path, &mut place, until),
                "codex" => codex(ledger, &path, &mut place, until),
                _ => muse(ledger, &path, &mut place, until),
            };
            ledger.files.insert(key, place);
            whole &= done.unwrap_or(true);
            if Instant::now() > until {
                return false;
            }
        }
    }
    // Without Devin, or while its database is locked, the others still count.
    whole && (!sources.devin.is_file() || devin(ledger, &sources.devin, until).unwrap_or(true))
}

/// `{ whole, today, days: [{ day, agent, model, tokens, answers }] }`. While `whole` is false, asking again reads on.
#[tauri::command]
pub async fn spending(app: AppHandle, spending: State<'_, Spending>, zone: i64) -> Result<Value, String> {
    let file = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("spending.json");
    let home = |agent: &str| rules::home(&app, agent);
    let codex = std::env::var_os("AIO_CODEX_HOME").or_else(|| std::env::var_os("CODEX_HOME")).map_or_else(|| app.path().home_dir().map(|home| home.join(".codex")).map_err(|e| e.to_string()), |path| Ok(path.into()))?;
    // Tests have a folder of their own, so that the conversations of the user do not count there.
    let muse = std::env::var_os("AIO_MUSE_HOME").map_or_else(|| file.with_file_name("muse-sessions"), |home| PathBuf::from(home).join("sessions"));
    let sources = Sources { claude: home("claude")?.join("projects"), codex: codex.join("sessions"), devin: home("devin")?.join("cli/sessions.db"), muse };
    let kept = spending.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut kept = kept.lock().unwrap_or_else(|e| e.into_inner());
        let ledger = kept.get_or_insert_with(|| std::fs::read(&file).ok().and_then(|data| serde_json::from_slice(&data).ok()).unwrap_or_default());
        if ledger.zone != zone {
            *ledger = Ledger { zone, ..Ledger::default() };
        }
        let whole = read(ledger, &sources, Instant::now() + STRETCH);
        let draft = file.with_extension("tmp");
        let saved = serde_json::to_vec(ledger).map_err(|e| e.to_string()).and_then(|data| std::fs::write(&draft, data).and_then(|()| std::fs::rename(&draft, &file)).map_err(|e| e.to_string()));
        if let Err(e) = saved {
            eprintln!("Could not save the usage: {e}");
        }
        let days: Vec<_> = ledger.days.iter().flat_map(|(day, all)| all.iter().map(move |(who, (tokens, answers))| {
            let (agent, model) = who.split_once('|').unwrap_or((who, ""));
            json!({ "day": day, "agent": agent, "model": model, "tokens": tokens, "answers": answers })
        })).collect();
        json!({ "whole": whole, "today": ledger.day(now()), "days": days })
    }).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn iso(ago: i64) -> String {
        let at = now() - ago;
        let (day, rest) = (at.div_euclid(86_400), at.rem_euclid(86_400));
        // Only days that `seconds` can turn back are needed here.
        let (mut y, mut left) = (1970, day);
        let leap = |y: i64| (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        while left >= if leap(y) { 366 } else { 365 } { left -= if leap(y) { 366 } else { 365 }; y += 1; }
        let mut m = 1;
        for n in [31, if leap(y) { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] { if left < n { break } left -= n; m += 1; }
        format!("{y:04}-{m:02}-{:02}T{:02}:{:02}:{:02}.000Z", left + 1, rest / 3600, rest / 60 % 60, rest % 60)
    }

    #[test]
    fn times_are_read() {
        assert_eq!(seconds("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(seconds("2000-02-29T00:00:05.5Z"), Some(951_782_405));
        assert_eq!(seconds(&iso(100)), Some(now() - 100));
        assert_eq!(seconds("soon"), None);
    }

    #[test]
    fn every_answer_counts_once_with_its_final_numbers() {
        let room = tempfile::tempdir().unwrap();
        let sources = Sources { claude: room.path().join("claude"), codex: room.path().join("codex"), devin: room.path().join("none.db"), muse: room.path().join("muse") };
        std::fs::create_dir_all(sources.claude.join("p")).unwrap();
        std::fs::create_dir_all(sources.codex.join("2026/12")).unwrap();
        let said = |id: &str, output: u64, ago: i64| format!("{}\n", json!({ "type": "assistant", "timestamp": iso(ago), "message": { "id": id, "model": "claude-x", "content": [{ "text": "hi" }], "usage": { "input_tokens": 1, "cache_read_input_tokens": 10, "output_tokens": output } } }));
        let one = sources.claude.join("p/one.jsonl");
        std::fs::write(&one, said("a", 2, 60) + &said("a", 50, 60) + &said("b", 7, 50) + &said("old", 7, 86_400 * 40)).unwrap();
        // A fork begins with a copy.
        std::fs::write(sources.claude.join("p/two.jsonl"), said("a", 50, 60) + &said("c", 1, 40)).unwrap();
        let count = |input: u64, cached: u64, output: u64| json!({ "input_tokens": input, "cached_input_tokens": cached, "output_tokens": output });
        let told = |total: Value, last: Value| format!("{}\n", json!({ "timestamp": iso(30), "type": "event_msg", "payload": { "type": "token_count", "info": { "total_token_usage": total, "last_token_usage": last } } }));
        std::fs::write(sources.codex.join("2026/12/r.jsonl"), format!("{}\n", json!({ "type": "turn_context", "payload": { "model": "gpt-y" } })) + &told(count(100, 60, 5), count(100, 60, 5)) + &told(count(100, 60, 5), count(100, 60, 5)) + &told(count(300, 200, 9), count(200, 140, 4))).unwrap();

        std::fs::create_dir_all(&sources.muse).unwrap();
        let ended = json!({ "at": iso(5), "update": { "sessionUpdate": "turn_end" } });
        std::fs::write(sources.muse.join("m.jsonl"), format!("{ended}\n{}\n{ended}\n", json!({ "at": iso(5), "update": { "sessionUpdate": "agent_message_chunk", "content": { "text": "turn_end" } } }))).unwrap();
        let mut ledger = Ledger::default();
        let soon = || Instant::now() + Duration::from_secs(20);
        assert!(read(&mut ledger, &sources, soon()));
        let sum = |ledger: &Ledger, who: &str| ledger.days.values().filter_map(|day| day.get(who)).fold(([0; 4], 0), |(all, n), (tokens, answers)| (std::array::from_fn(|i| all[i] + tokens[i]), n + answers));
        assert_eq!(sum(&ledger, "claude|claude-x"), ([3, 30, 0, 58], 3));
        assert_eq!(sum(&ledger, "codex|gpt-y"), ([100, 200, 0, 9], 2));
        assert_eq!(sum(&ledger, "muse|Muse"), ([0; 4], 2));
        // Reading again adds only what is new.
        std::fs::OpenOptions::new().append(true).open(&one).unwrap().write_all(said("d", 4, 10).as_bytes()).unwrap();
        assert!(read(&mut ledger, &sources, soon()));
        assert_eq!(sum(&ledger, "claude|claude-x"), ([4, 40, 0, 62], 4));
        // Without time nothing gets lost: it goes on later.
        let mut slow = Ledger::default();
        let mut rounds = 0;
        while !read(&mut slow, &sources, Instant::now()) { rounds += 1; assert!(rounds < 100); }
        assert_eq!(sum(&slow, "claude|claude-x"), ([4, 40, 0, 62], 4));
    }
}
