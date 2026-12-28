//! Small, searchable excerpts outside the provider's context window. The caller
//! is resolved by the app, never by an argument from the model.
use rusqlite::{Connection, params};
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

#[derive(Deserialize)]
pub struct Entry {
    kind: String,
    body: String,
}

fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "PRAGMA secure_delete = ON;
         CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, session TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL);
         CREATE INDEX IF NOT EXISTS history ON entries(session, id);
         CREATE INDEX IF NOT EXISTS by_kind ON entries(session, kind, id);
         CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(body, content='entries', content_rowid='id');
         CREATE TRIGGER IF NOT EXISTS added AFTER INSERT ON entries BEGIN
           INSERT INTO words(rowid,body) VALUES(new.id,new.body);
         END;
         CREATE TRIGGER IF NOT EXISTS removed AFTER DELETE ON entries BEGIN
           INSERT INTO words(words,rowid,body) VALUES('delete',old.id,old.body);
         END;",
    )
}

fn open(app: &AppHandle) -> Result<Connection, String> {
    let path = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    let db = Connection::open(path.join("recovery.sqlite")).map_err(|e| e.to_string())?;
    init(&db).map_err(|e| e.to_string())?;
    Ok(db)
}

fn record(db: &mut Connection, session: &str, entries: Vec<Entry>) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    for Entry { kind, body } in entries {
        if matches!(kind.as_str(), "user" | "constraint" | "agent" | "plan" | "tools") && !body.trim().is_empty() && !crate::notebook::secret(&body) {
            tx.execute("INSERT INTO entries(session,kind,body) VALUES(?,?,?)", params![session, kind, body.chars().take(8192).collect::<String>()])?;
        }
    }
    tx.commit()
}

#[tauri::command]
pub async fn record_session(app: AppHandle, session: String, entries: Vec<Entry>) -> Result<(), String> {
    record(&mut open(&app)?, &session, entries).map_err(|e| e.to_string())
}

fn recall(db: &Connection, session: &str, query: &str) -> rusqlite::Result<Vec<Value>> {
    let read = |r: &rusqlite::Row| Ok(json!({"kind": r.get::<_,String>(0)?, "body": r.get::<_,String>(1)?}));
    if !query.trim().is_empty() {
        // Quote each literal word, including operators. Never accept an FTS expression.
        let terms = query.split(|c: char| !c.is_alphanumeric()).filter(|s| !s.is_empty()).take(12).map(|s| format!("\"{s}\"")).collect::<Vec<_>>();
        if terms.is_empty() {
            return Ok(vec![]);
        }
        let mut stmt = db.prepare(
            "SELECT e.kind, snippet(words,0,'','',' ... ',64) FROM words JOIN entries e ON e.id=words.rowid
             WHERE e.session=? AND words MATCH ? ORDER BY e.id DESC LIMIT 8",
        )?;
        return stmt.query_map(params![session, terms.join(" AND ")], read)?.collect();
    }
    // Keep early instructions and unfinished plans even when they have fallen out of the recent turns.
    let mut stmt = db.prepare(
        "SELECT kind,body FROM entries WHERE session=?1 AND id IN (
            SELECT min(id) FROM entries WHERE session=?1 AND kind IN ('user','constraint')
            UNION SELECT id FROM (SELECT id FROM entries WHERE session=?1 AND kind='constraint' ORDER BY id DESC LIMIT 6)
            UNION SELECT id FROM (SELECT id FROM entries WHERE session=?1 AND kind IN ('user','constraint') ORDER BY id DESC LIMIT 4)
            UNION SELECT id FROM (SELECT id FROM entries WHERE session=?1 AND kind='agent' ORDER BY id DESC LIMIT 2)
            UNION SELECT id FROM (SELECT id FROM entries WHERE session=?1 AND kind='tools' ORDER BY id DESC LIMIT 2)
            UNION SELECT max(id) FROM entries WHERE session=?1 AND kind='plan'
         ) ORDER BY id",
    )?;
    stmt.query_map([session], read)?.collect()
}

#[tauri::command]
pub async fn recall_session(app: AppHandle, session: String, query: String) -> Result<Vec<Value>, String> {
    recall(&open(&app)?, &session, &query).map_err(|e| e.to_string())
}

fn forget(db: &Connection, session: Option<&str>, moved: Option<&str>) -> rusqlite::Result<()> {
    match (session, moved) {
        (Some(old), Some(new)) => db.execute("UPDATE entries SET session=? WHERE session=?", params![new, old])?,
        (Some(id), None) => db.execute("DELETE FROM entries WHERE session=?", [id])?,
        (None, _) => db.execute("DELETE FROM entries", [])?,
    };
    Ok(())
}

#[tauri::command]
pub async fn forget_session(app: AppHandle, session: Option<String>, moved: Option<String>) -> Result<(), String> {
    forget(&open(&app)?, session.as_deref(), moved.as_deref()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_survives_reopen_and_respects_session_boundaries() {
        let path = std::env::temp_dir().join(format!("recovery-{}.sqlite", uuid::Uuid::new_v4()));
        let mut db = Connection::open(&path).unwrap();
        init(&db).unwrap();
        let row = |kind: &str, body: &str| Entry { kind: kind.into(), body: body.into() };
        record(&mut db, "a", vec![row("user", "original target"), row("constraint", "jangan rilis"), row("agent", "alpha setup"), row("thought", "hidden"), row("user", "password: hidden-secret-value")]).unwrap();
        record(&mut db, "b", vec![row("user", "private alpha setup")]).unwrap();
        record(&mut db, "a", (0..30).map(|i| row("user", &format!("follow up {i}"))).collect()).unwrap();
        drop(db);
        let db = Connection::open(&path).unwrap();
        init(&db).unwrap();
        let summary = recall(&db, "a", "").unwrap();
        assert_eq!(summary.len(), 7);
        assert_eq!(summary[0]["body"], "original target");
        assert_eq!(summary[1]["body"], "jangan rilis");
        assert_eq!(summary.last().unwrap()["body"], "follow up 29");
        assert!(recall(&db, "a", "hidden").unwrap().is_empty());
        assert!(recall(&db, "a", "alpha OR private").unwrap().is_empty());
        assert_eq!(recall(&db, "a", "setup-ALPHA").unwrap().len(), 1);
        forget(&db, Some("a"), Some("link")).unwrap();
        assert!(recall(&db, "a", "").unwrap().is_empty());
        assert_eq!(recall(&db, "link", "alpha").unwrap()[0]["body"], "alpha setup");
        forget(&db, Some("link"), None).unwrap();
        assert!(recall(&db, "link", "alpha").unwrap().is_empty());
        assert_eq!(recall(&db, "b", "alpha").unwrap().len(), 1);
        forget(&db, None, None).unwrap();
        assert!(recall(&db, "b", "").unwrap().is_empty());
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
}
