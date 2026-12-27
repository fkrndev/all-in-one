//! When each message was sent and answered. Agents do not say so when they repeat a conversation, so it is looked up in what is stored.

use crate::{claude_sessions, codex_sessions, muse_sessions, rules};
use claude::store::Store;
use serde_json::{Map, Value, json};
use std::path::Path;
use tauri::{AppHandle, Manager};

/// `{ message: [sent, answered or null] }` in milliseconds since 1970, by the ID of the user's message, for all these sessions together.
#[tauri::command]
pub async fn message_times(app: AppHandle, sessions: Vec<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
        let database = rules::home(&app, "devin")?.join("cli/sessions.db");
        let mut out = Map::new();
        for session in &sessions {
            let own = [("sessions", claude_sessions::own(session)), ("codex-sessions", codex_sessions::own(session)), ("muse-sessions", muse_sessions::own(session))];
            match own.into_iter().find_map(|(folder, id)| Some((folder, id?))) {
                // What cannot be read only has no times.
                Some((folder, id)) => out.extend(Store::open(data.join(folder)).and_then(|store| store.times(id)).unwrap_or_default()),
                None if database.is_file() => out.extend(devin(&database, session).unwrap_or_default()),
                None => {}
            }
        }
        Ok(out.into())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn devin(database: &Path, session: &str) -> rusqlite::Result<Map<String, Value>> {
    let db = rusqlite::Connection::open_with_flags(database, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    db.busy_timeout(std::time::Duration::from_secs(2))?;
    let mut rows = db.prepare("SELECT json_extract(chat_message, '$.role'), json_extract(chat_message, '$.message_id'), created_at FROM message_nodes WHERE session_id = ?1 AND json_extract(chat_message, '$.content') != '' ORDER BY node_id")?;
    let mut out = Map::new();
    let mut last: Option<String> = None;
    for row in rows.query_map([session], |row| Ok((row.get::<_, Option<String>>(0)?, row.get::<_, Option<String>>(1)?, row.get::<_, i64>(2)?)))? {
        match row? {
            (Some(role), Some(id), at) if role == "user" => {
                out.insert(id.clone(), json!([at * 1000, null]));
                last = Some(id);
            }
            (Some(role), _, at) if role == "assistant" => {
                if let Some(known) = last.as_ref().and_then(|id| out.get_mut(id)) {
                    known[1] = json!(at * 1000);
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn devin_tells_when_it_was_sent_and_answered() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("sessions.db");
        rusqlite::Connection::open(&path).unwrap().execute_batch(r#"CREATE TABLE message_nodes (row_id INTEGER PRIMARY KEY, session_id TEXT, node_id INTEGER, chat_message TEXT, created_at INTEGER);
            INSERT INTO message_nodes VALUES (1, 'a', 1, '{"role":"user","message_id":"m1","content":"hi"}', 10), (2, 'a', 2, '{"role":"assistant","message_id":"x","content":"look"}', 11), (3, 'a', 3, '{"role":"assistant","message_id":"y","content":"done"}', 15),
            (4, 'a', 4, '{"role":"assistant","message_id":"z","content":""}', 99), (5, 'a', 5, '{"role":"user","message_id":"m2","content":"more"}', 20), (6, 'b', 1, '{"role":"user","message_id":"m3","content":"other"}', 30);"#).unwrap();
        assert_eq!(Value::from(devin(&path, "a").unwrap()), json!({ "m1": [10_000, 15_000], "m2": [20_000, null] }));
    }
}
