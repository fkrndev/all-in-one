//! The app's own record of conversations. The format of Claude's session files is internal and can change
//! at any time, so only this record is ever read back. It is only added to, never overwritten.

use serde_json::{Value, json};
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone)]
pub struct Store(PathBuf);

type Outcome<T> = Result<T, String>;

static WRITING: Mutex<()> = Mutex::new(());

fn text(e: impl std::fmt::Display) -> String {
    format!("Could not use the saved conversation: {e}")
}

/// Session IDs are used as file names, so only letters, digits and hyphens are allowed.
fn checked(id: &str) -> Outcome<&str> {
    if !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { Ok(id) } else { Err(format!("Invalid session: {id}")) }
}

impl Store {
    pub fn open(folder: impl Into<PathBuf>) -> Outcome<Self> {
        let folder = folder.into();
        fs::create_dir_all(&folder).map_err(text)?;
        Ok(Self(folder))
    }

    fn file(&self, id: &str, extension: &str) -> Outcome<PathBuf> {
        Ok(self.0.join(format!("{}.{extension}", checked(id)?)))
    }

    /// What is known about every session. A damaged file is skipped instead of failing all of them.
    pub fn list(&self) -> Vec<Value> {
        let Ok(entries) = fs::read_dir(&self.0) else { return Vec::new() };
        entries
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| serde_json::from_slice(&fs::read(e.path()).ok()?).ok())
            .filter(|about: &Value| about["id"].is_string())
            .collect()
    }

    pub fn about(&self, id: &str) -> Outcome<Value> {
        let data = fs::read(self.file(id, "json")?).map_err(|_| "Session not found".to_owned())?;
        serde_json::from_slice(&data).map_err(text)
    }

    /// Changes what is known about a session. Two changes at the same time follow each other, so that neither is lost.
    pub fn change(&self, id: &str, edit: impl FnOnce(&mut Value)) -> Outcome<Value> {
        let _alone = WRITING.lock().unwrap_or_else(|e| e.into_inner());
        let mut about = self.about(id)?;
        edit(&mut about);
        self.put(id, about.clone())?;
        Ok(about)
    }

    /// Replaces what is known about a session.
    pub fn describe(&self, id: &str, about: Value) -> Outcome<()> {
        let _alone = WRITING.lock().unwrap_or_else(|e| e.into_inner());
        self.put(id, about)
    }

    /// Written to a temporary file first, so an interruption cannot damage it.
    fn put(&self, id: &str, mut about: Value) -> Outcome<()> {
        about["id"] = id.into();
        about["updatedAt"] = now().into();
        write_whole(&self.file(id, "json")?, &serde_json::to_vec_pretty(&about).map_err(text)?).map_err(text)
    }

    pub fn append(&self, id: &str, update: &Value) -> Outcome<()> {
        self.append_all(id, std::slice::from_ref(update))
    }

    /// Several parts in one write, so that never only half of them are saved.
    pub fn append_all(&self, id: &str, updates: &[Value]) -> Outcome<()> {
        let at = now();
        let lines: String = updates.iter().map(|update| format!("{}\n", json!({ "at": at, "update": update }))).collect();
        let mut file = OpenOptions::new().create(true).append(true).open(self.file(id, "jsonl")?).map_err(text)?;
        file.write_all(lines.as_bytes()).map_err(text)
    }

    /// All parts of a conversation, oldest first. The last line can be cut short if the computer lost power.
    pub fn read(&self, id: &str) -> Outcome<Vec<Value>> {
        let Ok(file) = File::open(self.file(id, "jsonl")?) else { return Ok(Vec::new()) };
        Ok(BufReader::new(file)
            .lines()
            .map_while(Result::ok)
            .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
            .map(|mut line| line["update"].take())
            .collect())
    }

    /// `{ message: [sent, answered or null] }` in milliseconds since 1970, by the ID of the user's message. A conversation that was copied
    /// here was written at one moment, which says nothing about its messages, so those are left out.
    pub fn times(&self, id: &str) -> Outcome<serde_json::Map<String, Value>> {
        let mut found: Vec<(String, String, Option<String>)> = Vec::new();
        let Ok(file) = File::open(self.file(id, "jsonl")?) else { return Ok(Default::default()) };
        for line in BufReader::new(file).lines().map_while(Result::ok) {
            // Large outputs of tools need not be read for this.
            if !line.contains("_message_chunk") {
                continue;
            }
            let Ok(line) = serde_json::from_str::<Value>(&line) else { continue };
            let Some(at) = line["at"].as_str() else { continue };
            match line["update"]["sessionUpdate"].as_str() {
                Some("user_message_chunk") => match line["update"]["_meta"]["cognition.ai/clientMessageId"].as_str() {
                    Some(id) if found.last().is_none_or(|last| last.0 != id) => found.push((id.to_owned(), at.to_owned(), None)),
                    _ => {}
                },
                Some("agent_message_chunk") => if let Some(last) = found.last_mut() { last.2 = Some(at.to_owned()) },
                _ => {}
            }
        }
        let once = |at: &str| found.iter().filter(|x| x.1 == at).count() == 1;
        Ok(found.iter().filter(|x| once(&x.1)).filter_map(|(id, sent, done)| Some((id.clone(), json!([millis(sent)?, done.as_deref().filter(|done| done != sent).and_then(millis)])))).collect())
    }

    pub fn delete(&self, id: &str) -> Outcome<()> {
        for extension in ["jsonl", "json"] {
            match fs::remove_file(self.file(id, extension)?) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(text(e)),
                _ => {}
            }
        }
        Ok(())
    }
}

fn write_whole(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let draft = path.with_extension("tmp");
    let mut file = File::create(&draft)?;
    file.write_all(data)?;
    file.sync_all()?;
    fs::rename(draft, path)
}

/// UTC time in ISO 8601, so that it sorts together with the times Devin gives.
pub fn now() -> String {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    iso(since.as_secs(), since.subsec_millis())
}

fn iso(seconds: u64, millis: u32) -> String {
    let (days, rest) = ((seconds / 86_400) as i64, seconds % 86_400);
    // Howard Hinnant's "civil from days" algorithm.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (day, month) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

/// The reverse of [`iso`].
fn millis(iso: &str) -> Option<i64> {
    let part = |from: usize, to: usize| iso.get(from..to)?.parse::<i64>().ok();
    let (year, month, day) = (part(0, 4)?, part(5, 7)?, part(8, 10)?);
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let (yoe, doy) = (y - era * 400, (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1);
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    Some((days * 86_400 + part(11, 13)? * 3600 + part(14, 16)? * 60 + part(17, 19)?) * 1000 + part(20, 23).unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_of_messages() {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::open(folder.path()).unwrap();
        let said = |at: &str, kind: &str, id: &str| json!({ "at": at, "update": { "sessionUpdate": kind, "content": { "type": "text", "text": "x" }, "_meta": { "cognition.ai/clientMessageId": id } } }).to_string();
        let (user, agent) = ("user_message_chunk", "agent_message_chunk");
        let lines = [said("2026-01-01T00:00:00.000Z", user, "old1"), said("2026-01-01T00:00:00.000Z", user, "old2"), said("1970-01-01T00:00:01.000Z", user, "a"), said("1970-01-01T00:00:02.005Z", agent, ""), said("1970-01-01T00:00:03.000Z", agent, ""), said("1970-01-01T00:00:04.000Z", user, "b")];
        std::fs::write(folder.path().join("s.jsonl"), lines.join("\n")).unwrap();
        assert_eq!(Value::from(store.times("s").unwrap()), json!({ "a": [1000, 3000], "b": [4000, null] }));
        assert_eq!(millis(&iso(1_798_070_399, 999)), Some(1_798_070_399_999));
    }

    #[test]
    fn dates_are_iso() {
        assert_eq!(iso(0, 0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(951_782_400, 5), "2000-02-29T00:00:00.005Z");
        assert_eq!(iso(1_798_070_399, 999), "2026-12-23T23:59:59.999Z");
    }

    #[test]
    fn changes_at_the_same_time_are_all_kept() {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::open(folder.path()).unwrap();
        store.describe("a", json!({})).unwrap();
        std::thread::scope(|scope| {
            for n in 0..8 {
                let store = store.clone();
                scope.spawn(move || (0..10).for_each(|i| drop(store.change("a", |about| about[format!("{n}-{i}")] = true.into()).unwrap())));
            }
        });
        assert_eq!(store.about("a").unwrap().as_object().unwrap().len(), 82);
    }

    #[test]
    fn conversations_survive_and_damage_is_skipped() {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::open(folder.path().join("sessions")).unwrap();
        store.describe("a-1", json!({ "title": "One", "cwd": "D:\\x" })).unwrap();
        store.append("a-1", &json!({ "n": 1 })).unwrap();
        store.append("a-1", &json!({ "n": 2 })).unwrap();
        let path = store.file("a-1", "jsonl").unwrap();
        OpenOptions::new().append(true).open(&path).unwrap().write_all(b"{\"at\":\"x\",\"upd").unwrap();
        fs::write(folder.path().join("sessions/broken.json"), "{").unwrap();

        assert_eq!(store.read("a-1").unwrap(), [json!({ "n": 1 }), json!({ "n": 2 })]);
        assert_eq!(store.list().len(), 1);
        assert_eq!(store.about("a-1").unwrap()["title"], "One");
        store.delete("a-1").unwrap();
        assert!(store.list().is_empty() && store.about("a-1").is_err());
        assert!(store.read("a-1").unwrap().is_empty());
    }

    #[test]
    fn ids_cannot_point_outside_the_folder() {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::open(folder.path()).unwrap();
        for bad in ["", "..", "a/b", "a\\b", "C:x"] {
            assert!(store.append(bad, &json!({})).is_err(), "{bad}");
        }
    }
}
