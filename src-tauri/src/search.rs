//! Finds words inside conversations, only on this computer. Devin keeps an index of its own, which is only read here.
//! Claude has none, so the text of its sessions is read once and kept for a few minutes, as the user types.

use crate::claude_sessions::{Sessions, named};
use regex::Regex;
use rusqlite::{Connection, OpenFlags};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, State, Manager};

const KEEP: Duration = Duration::from_secs(180);

#[derive(Clone, Debug, PartialEq)]
struct Said {
    user: bool,
    text: String,
}

/// What was read of one file. Sessions only grow, so the next search continues at `size`.
#[derive(Default)]
struct Known {
    size: u64,
    said: Vec<Said>,
}

#[derive(Default)]
struct Kept {
    files: HashMap<PathBuf, Known>,
    used: Option<Instant>,
}

#[derive(Default)]
pub struct Search(Arc<Mutex<Kept>>);

/// Every word on its own, wherever it is and whatever its case.
fn patterns(query: &str) -> Vec<Regex> {
    query.split_whitespace().filter_map(|word| Regex::new(&format!("(?i){}", regex::escape(word))).ok()).collect()
}

/// One result: a readable excerpt, and the exact text at the first match, to find the message again.
fn hit(agent: &str, session: &str, said: &Said, count: usize, words: &[Regex]) -> Value {
    let text = &said.text;
    let at = words.iter().filter_map(|w| w.find(text)).map(|m| m.start()).min().unwrap_or(0);
    let from = text[..at].char_indices().rev().take(50).last().map_or(at, |(i, _)| i);
    let excerpt: String = text[from..].chars().take(200).collect();
    let excerpt = excerpt.split_whitespace().collect::<Vec<_>>().join(" ");
    let exact: String = text[at..].chars().take(60).collect();
    json!({ "agent": agent, "session": session, "user": said.user, "count": count, "text": format!("{}{excerpt}", if from > 0 { "…" } else { "" }), "exact": exact })
}

/// The latest match in a conversation, and how many messages match.
fn latest(agent: &str, session: &str, said: &[Said], words: &[Regex]) -> Option<Value> {
    let found: Vec<_> = said.iter().filter(|s| words.iter().all(|w| w.is_match(&s.text))).collect();
    Some(hit(agent, session, found.last()?, found.len(), words))
}

fn contains(line: &[u8], part: &str) -> bool {
    memchr::memmem::find(line, part.as_bytes()).is_some()
}

/// The text of one line in Claude's own record; most lines are tool results and images, which are skipped without parsing.
fn line_said(line: &[u8]) -> Vec<Said> {
    let user = contains(line, "\"type\":\"user\"");
    if !(contains(line, "\"type\":\"assistant\"") && contains(line, "\"type\":\"text\"") || user && !contains(line, "\"type\":\"tool_result\"")) {
        return Vec::new();
    }
    let Ok(entry) = serde_json::from_slice::<Value>(line) else { return Vec::new() };
    if entry["isSidechain"] == true || entry["isMeta"] == true || entry["isCompactSummary"] == true {
        return Vec::new();
    }
    let (user, content) = (entry["type"] == "user", &entry["message"]["content"]);
    let texts = content.as_str().into_iter().chain(content.as_array().into_iter().flatten().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()));
    texts.filter_map(|text| if user { claude::translate::said(text) } else { Some(text.to_owned()) }).filter(|text| !text.trim().is_empty()).map(|text| Said { user, text }).collect()
}

fn catch_up(path: &Path, known: &mut Known) -> std::io::Result<()> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    if size < known.size {
        *known = Known::default();
    }
    if size == known.size {
        return Ok(());
    }
    file.seek(SeekFrom::Start(known.size))?;
    let (mut reader, mut line) = (BufReader::with_capacity(1 << 20, file), Vec::new());
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line)?;
        // A line still being written is read next time.
        if read == 0 || line.last() != Some(&b'\n') {
            return Ok(());
        }
        known.size += read as u64;
        known.said.extend(line_said(&line));
    }
}

/// Sessions of Claude Desktop and the terminal: one file each, named after the session.
fn outside(kept: &mut Kept, projects: &Path, skip: &HashSet<String>, words: &[Regex]) -> Vec<Value> {
    let files: Vec<_> = std::fs::read_dir(projects)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|folder| std::fs::read_dir(folder.path()).ok())
        .flatten()
        .flatten()
        .map(|file| file.path())
        .filter(|path| path.extension().is_some_and(|x| x == "jsonl") && path.file_stem().is_some_and(|id| !skip.contains(&*id.to_string_lossy())))
        .collect();
    kept.files.retain(|path, _| files.contains(path));
    let mut open: Vec<_> = files.into_iter().map(|path| (kept.files.remove(&path).unwrap_or_default(), path)).collect();
    // Large files would hold up the others, so a few are read at the same time.
    let next = Mutex::new(open.iter_mut());
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                loop {
                    let Some((known, path)) = next.lock().unwrap().next() else { return };
                    // A file that cannot be read only means fewer results.
                    let _ = catch_up(path, known);
                }
            });
        }
    });
    kept.files = open.into_iter().map(|(known, path)| (path, known)).collect();
    if words.is_empty() {
        return Vec::new();
    }
    kept.files.iter().filter_map(|(path, known)| latest("claude", &named(&path.file_stem()?.to_string_lossy()), &known.said, words)).collect()
}

/// The words as Devin's index wants them; the end of the last one may still be missing.
fn wanted(query: &str) -> Option<String> {
    let words: Vec<_> = query.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(|w| format!("\"{w}\"*")).collect();
    (!words.is_empty()).then(|| words.join(" "))
}

fn devin(database: &Path, query: &str, words: &[Regex]) -> rusqlite::Result<Vec<Value>> {
    let Some(wanted) = wanted(query).filter(|_| database.is_file()) else { return Ok(Vec::new()) };
    let db = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    db.busy_timeout(Duration::from_millis(500))?;
    let mut all = db.prepare("SELECT f.rowid, m.session_id FROM message_search f JOIN message_nodes m ON m.row_id = f.rowid WHERE message_search MATCH ?1 ORDER BY f.rowid DESC LIMIT 5000")?;
    let (mut order, mut found) = (Vec::new(), HashMap::<String, (i64, usize)>::new());
    for row in all.query_map([wanted], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))? {
        let (id, session) = row?;
        found.entry(session).or_insert_with_key(|session| { order.push(session.clone()); (id, 0) }).1 += 1;
    }
    let mut one = db.prepare("SELECT json_extract(chat_message, '$.role') = 'user', json_extract(chat_message, '$.content') FROM message_nodes WHERE row_id = ?1")?;
    let mut hits = Vec::new();
    for session in order {
        let (id, count) = found[&session];
        let said = one.query_row([id], |row| Ok(Said { user: row.get(0)?, text: row.get(1)? }))?;
        hits.push(hit("devin", &session, &said, count, words));
    }
    Ok(hits)
}

/// The latest match in every conversation with these words. An empty query only prepares the search.
#[tauri::command]
pub async fn search_sessions(app: AppHandle, search: State<'_, Search>, claude: State<'_, Sessions>, query: String) -> Result<Vec<Value>, String> {
    let words = patterns(&query);
    let mut hits = Vec::new();
    let mut written = Vec::new();
    if !words.is_empty() {
        written.extend(claude.written(&app)?.into_iter().map(|(id, updates)| ("claude", named(&id), updates)));
        let codex = app.state::<crate::codex_sessions::Codex>().written(&app)?;
        written.extend(codex.into_iter().map(|(id, updates)| ("codex", crate::codex_sessions::named(&id), updates)));
        let muse = app.state::<crate::muse_sessions::Muse>().written(&app)?;
        written.extend(muse.into_iter().map(|(id, updates)| ("muse", crate::muse_sessions::named(&id), updates)));
    }
    for (agent, id, updates) in written {
        let said: Vec<_> = updates
            .iter()
            .filter(|u| matches!(u["sessionUpdate"].as_str(), Some("user_message_chunk" | "agent_message_chunk")))
            .filter_map(|u| Some(Said { user: u["sessionUpdate"] == "user_message_chunk", text: u["content"]["text"].as_str()?.to_owned() }))
            .filter(|said| !said.text.starts_with("[Automatic message from"))
            .collect();
        hits.extend(latest(agent, &id, &said, &words));
    }
    let (skip, projects, database) = (claude.known(&app)?, crate::rules::home(&app, "claude")?.join("projects"), crate::rules::home(&app, "devin")?.join("cli/sessions.db"));
    let kept = search.0.clone();
    let rest = tauri::async_runtime::spawn_blocking(move || {
        // Without Devin, or with a version that has no index, the others are still found.
        let mut hits = devin(&database, &query, &words).unwrap_or_default();
        let mut kept = kept.lock().unwrap();
        kept.used = Some(Instant::now());
        hits.extend(outside(&mut kept, &projects, &skip, &words));
        hits
    });
    hits.extend(rest.await.map_err(|e| e.to_string())?);
    let kept = search.0.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(KEEP).await;
        let mut kept = kept.lock().unwrap();
        if kept.used.is_some_and(|at| at.elapsed() >= KEEP) {
            *kept = Kept::default();
        }
    });
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claudes_files_are_read_once_and_then_only_what_is_new() {
        let home = tempfile::tempdir().unwrap();
        let folder = home.path().join("D--project");
        std::fs::create_dir(&folder).unwrap();
        let line = |kind: &str, content: Value| format!("{}\n", json!({ "type": kind, "message": { "role": kind, "content": content } }));
        let file = folder.join("one.jsonl");
        let first = [line("user", json!("Build the Installer\nwith NSIS")), line("assistant", json!([{ "type": "text", "text": "Done: the installer works." }])), line("user", json!([{ "type": "tool_result", "content": "installer noise" }]))].concat();
        std::fs::write(&file, &first).unwrap();
        std::fs::write(folder.join("mine.jsonl"), &first).unwrap();
        let (mut kept, skip) = (Kept::default(), HashSet::from(["mine".to_owned()]));
        let hits = outside(&mut kept, home.path(), &skip, &patterns("installer"));
        assert_eq!(hits, [json!({ "agent": "claude", "session": "claude:one", "user": false, "count": 2, "text": "Done: the installer works.", "exact": "installer works." })]);
        assert_eq!(outside(&mut kept, home.path(), &skip, &patterns("nsis BUILD"))[0]["exact"], "Build the Installer\nwith NSIS");
        assert!(outside(&mut kept, home.path(), &skip, &patterns("noise")).is_empty());

        // Half a line is left for later.
        let more = line("user", json!("Größe ändern, then ship"));
        std::fs::write(&file, format!("{first}{}", &more[..more.len() - 5])).unwrap();
        assert!(outside(&mut kept, home.path(), &skip, &patterns("ship")).is_empty());
        std::fs::write(&file, format!("{first}{more}")).unwrap();
        assert_eq!(outside(&mut kept, home.path(), &skip, &patterns("GRÖSSE")).len() + outside(&mut kept, home.path(), &skip, &patterns("ÄNDERN")).len(), 1);
    }

    #[test]
    fn devins_own_index_is_used() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("sessions.db");
        let db = Connection::open(&path).unwrap();
        db.execute_batch(
            r#"CREATE TABLE message_nodes (row_id INTEGER PRIMARY KEY, session_id TEXT, chat_message TEXT);
            CREATE VIRTUAL TABLE message_search USING fts5(content, content = '', contentless_delete = 1, tokenize = 'unicode61');
            INSERT INTO message_nodes VALUES (1, 'a', '{"role":"user","content":"fix the login page"}'), (2, 'a', '{"role":"assistant","content":"The login works again"}'), (3, 'b', '{"role":"user","content":"other things"}');
            INSERT INTO message_search (rowid, content) SELECT row_id, json_extract(chat_message, '$.content') FROM message_nodes;"#,
        )
        .unwrap();
        let find = |query: &str| devin(&path, query, &patterns(query)).unwrap();
        assert_eq!(find("logi"), [json!({ "agent": "devin", "session": "a", "user": false, "count": 2, "text": "The login works again", "exact": "login works again" })]);
        assert_eq!((find("page fix")[0]["user"].clone(), find("\"' OR *").len(), find("nothing").len()), (json!(true), 0, 0));
        assert!(devin(&folder.path().join("missing.db"), "x", &[]).unwrap().is_empty());
    }

    /// Prints only how long it takes and how much was found, never what.
    #[test]
    #[ignore = "reads the real sessions on this computer"]
    fn speed_with_real_sessions() {
        let claude = PathBuf::from(std::env::var_os("USERPROFILE").unwrap()).join(".claude/projects");
        let database = PathBuf::from(std::env::var_os("APPDATA").unwrap()).join("devin/cli/sessions.db");
        let (mut kept, skip) = (Kept::default(), HashSet::new());
        for query in ["", "build", "error test"] {
            let (words, at) = (patterns(query), Instant::now());
            let found = outside(&mut kept, &claude, &skip, &words).len();
            let (claude_took, at) = (at.elapsed(), Instant::now());
            let more = devin(&database, query, &words).unwrap().len();
            println!("{query:?}: Claude {found} in {claude_took:?}, Devin {more} in {:?}, text kept {} KB", at.elapsed(), kept.files.values().flat_map(|k| &k.said).map(|s| s.text.len()).sum::<usize>() / 1024);
        }
    }
}
