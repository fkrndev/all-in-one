//! What the app remembers of WhatsApp: chats, people and messages, in a database on this computer. WhatsApp itself only delivers
//! messages once, so without this there would be nothing to show or search.

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

pub type Outcome<T> = Result<T, String>;

/// How sure a name is: what the user saved wins over what people call themselves.
#[derive(Clone, Copy, PartialEq, PartialOrd)]
pub enum Sure {
    Own = 1,
    Group = 2,
    Saved = 3,
}

#[derive(Default, Clone, Debug, PartialEq)]
pub struct Message {
    pub chat: String,
    pub id: String,
    pub sender: String,
    pub me: bool,
    /// Seconds since 1970.
    pub at: i64,
    pub kind: String,
    pub text: String,
    /// Name of a file that comes with it.
    pub file: String,
    /// The message it answers.
    pub quote: String,
    /// The whole message, to forward it or load its file later.
    pub raw: Vec<u8>,
}

pub struct Book(Mutex<Connection>);

const TABLES: &str = "
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, at INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, muted INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS people (jid TEXT PRIMARY KEY, name TEXT NOT NULL, sure INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS aliases (lid TEXT PRIMARY KEY, jid TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (chat TEXT NOT NULL, id TEXT NOT NULL, sender TEXT NOT NULL, me INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, file TEXT NOT NULL, quote TEXT NOT NULL, raw BLOB NOT NULL, state INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat, id));
    CREATE INDEX IF NOT EXISTS by_time ON messages (chat, at);
    CREATE TABLE IF NOT EXISTS reactions (chat TEXT NOT NULL, id TEXT NOT NULL, who TEXT NOT NULL, emoji TEXT NOT NULL, PRIMARY KEY (chat, id, who));
    CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY);
";
/// Where WhatsApp delivers the status updates of everyone.
pub const STATUS: &str = "status@broadcast";

fn told(e: rusqlite::Error) -> String {
    format!("The WhatsApp history could not be read or saved: {e}")
}

fn like(text: &str) -> String {
    format!("%{}%", text.trim().replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
}

pub fn is_group(jid: &str) -> bool {
    jid.ends_with("@g.us")
}

/// A number as people write it, when no name is known.
pub fn plain(jid: &str) -> String {
    let user = jid.split(['@', ':']).next().unwrap_or(jid);
    if jid.ends_with("@s.whatsapp.net") { format!("+{user}") } else { user.to_owned() }
}

/// The name of someone, from what is stored about them: the name and how sure it is.
fn shown_name(jid: &str, known: Option<(String, i64)>) -> String {
    let given = known.as_ref().is_some_and(|(_, sure)| *sure == Sure::Saved as i64);
    match crate::bots::name(jid) {
        Some(name) if !given => name.to_owned(),
        _ => known.map_or_else(|| plain(jid), |(name, _)| name),
    }
}

impl Book {
    pub fn open(path: &Path) -> Outcome<Self> {
        let book = Connection::open(path).map_err(told)?;
        book.busy_timeout(std::time::Duration::from_secs(5)).map_err(told)?;
        book.execute_batch(TABLES).map_err(told)?;
        Ok(Self(Mutex::new(book)))
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|broken| broken.into_inner())
    }

    /// Many changes at once, for the history.
    pub fn together<T>(&self, work: impl FnOnce() -> Outcome<T>) -> Outcome<T> {
        self.db().execute_batch("BEGIN").map_err(told)?;
        let done = work();
        self.db().execute_batch(if done.is_ok() { "COMMIT" } else { "ROLLBACK" }).map_err(told)?;
        done
    }

    /// One person can have two addresses: a number and a hidden one. Everything is kept under the number once it is known.
    pub fn alias(&self, lid: &str, jid: &str) -> Outcome<()> {
        if !lid.ends_with("@lid") || !jid.ends_with("@s.whatsapp.net") {
            return Ok(());
        }
        let db = self.db();
        if db.execute("INSERT INTO aliases VALUES (?1, ?2) ON CONFLICT (lid) DO UPDATE SET jid = ?2 WHERE jid <> ?2", [lid, jid]).map_err(told)? == 0 {
            return Ok(());
        }
        db.execute("UPDATE OR IGNORE messages SET chat = ?2 WHERE chat = ?1", [lid, jid]).map_err(told)?;
        db.execute("UPDATE messages SET sender = ?2 WHERE sender = ?1", [lid, jid]).map_err(told)?;
        db.execute("UPDATE OR IGNORE people SET jid = ?2 WHERE jid = ?1", [lid, jid]).map_err(told)?;
        db.execute("INSERT INTO chats SELECT ?2, at, unread, pinned, archived, muted FROM chats WHERE jid = ?1 ON CONFLICT (jid) DO UPDATE SET at = max(at, excluded.at), unread = unread + excluded.unread", [lid, jid]).map_err(told)?;
        db.execute("DELETE FROM chats WHERE jid = ?1", [lid]).map_err(told)?;
        Ok(())
    }

    pub fn real(&self, jid: &str) -> String {
        self.db().query_row("SELECT jid FROM aliases WHERE lid = ?1", [jid], |row| row.get(0)).optional().ok().flatten().unwrap_or_else(|| jid.to_owned())
    }

    pub fn call(&self, jid: &str, name: &str, sure: Sure) -> Outcome<()> {
        let name = name.trim();
        let jid = self.real(jid);
        // Meta AI and Muse both give the same name for themselves.
        if name.is_empty() || (sure == Sure::Own && crate::bots::name(&jid).is_some()) {
            return Ok(());
        }
        self.db().execute("INSERT INTO people VALUES (?1, ?2, ?3) ON CONFLICT (jid) DO UPDATE SET name = ?2, sure = ?3 WHERE sure <= ?3", params![jid, name, sure as i64]).map_err(told).map(drop)
    }

    pub fn name(&self, jid: &str) -> String {
        let jid = self.real(jid);
        let known = self.db().query_row("SELECT name, sure FROM people WHERE jid = ?1", [&jid], |row| Ok((row.get(0)?, row.get(1)?))).optional().ok().flatten();
        shown_name(&jid, known)
    }

    /// `false` when it was already there.
    pub fn add(&self, message: &Message) -> Outcome<bool> {
        let (chat, sender) = (self.real(&message.chat), self.real(&message.sender));
        let db = self.db();
        let new = db.execute("INSERT OR IGNORE INTO messages (chat, id, sender, me, at, kind, text, file, quote, raw) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![chat, message.id, sender, message.me, message.at, message.kind, message.text, message.file, message.quote, message.raw]).map_err(told)? > 0;
        db.execute("INSERT INTO chats (jid, at) VALUES (?1, ?2) ON CONFLICT (jid) DO UPDATE SET at = max(at, ?2)", params![chat, message.at]).map_err(told)?;
        Ok(new)
    }

    /// A piece of a bot's answer: it takes the place of the one before. `false` when there was one.
    pub fn grow(&self, message: &Message) -> Outcome<bool> {
        if self.add(message)? {
            return Ok(true);
        }
        let chat = self.real(&message.chat);
        self.db().execute("UPDATE messages SET kind = ?3, text = ?4, file = ?5, raw = ?6 WHERE chat = ?1 AND id = ?2 AND me = 0 AND gone = 0", params![chat, message.id, message.kind, message.text, message.file, message.raw]).map_err(told)?;
        Ok(false)
    }

    pub fn more_unread(&self, chat: &str) -> Outcome<()> {
        let chat = self.real(chat);
        self.db().execute("UPDATE chats SET unread = max(0, unread) + 1 WHERE jid = ?1", [chat]).map_err(told).map(drop)
    }

    /// `field` is one of the columns below, never text from outside.
    pub fn mark(&self, chat: &str, field: &str, value: i64) -> Outcome<()> {
        let chat = self.real(chat);
        let field = ["at", "unread", "pinned", "archived", "muted"].into_iter().find(|known| *known == field).ok_or("Unknown field")?;
        let db = self.db();
        db.execute("INSERT OR IGNORE INTO chats (jid) VALUES (?1)", [&chat]).map_err(told)?;
        db.execute(&format!("UPDATE chats SET {field} = ?2 WHERE jid = ?1"), params![chat, value]).map_err(told).map(drop)
    }

    pub fn react(&self, chat: &str, id: &str, who: &str, emoji: &str) -> Outcome<()> {
        let (chat, who) = (self.real(chat), self.real(who));
        let db = self.db();
        if emoji.is_empty() {
            db.execute("DELETE FROM reactions WHERE chat = ?1 AND id = ?2 AND who = ?3", [&chat, id, &who]).map_err(told).map(drop)
        } else {
            db.execute("INSERT OR REPLACE INTO reactions VALUES (?1, ?2, ?3, ?4)", [&chat, id, &who, emoji]).map_err(told).map(drop)
        }
    }

    pub fn edit(&self, chat: &str, id: &str, text: &str) -> Outcome<()> {
        self.db_change("UPDATE messages SET text = ?3, edited = 1 WHERE chat = ?1 AND id = ?2", chat, id, &text)
    }

    /// Deleted for everyone: that it was there stays visible, as in WhatsApp.
    pub fn revoke(&self, chat: &str, id: &str) -> Outcome<()> {
        self.db_change("UPDATE messages SET gone = 1, text = ?3, file = '', raw = x'' WHERE chat = ?1 AND id = ?2", chat, id, &"")
    }

    pub fn star(&self, chat: &str, id: &str, on: bool) -> Outcome<()> {
        self.db_change("UPDATE messages SET starred = ?3 WHERE chat = ?1 AND id = ?2", chat, id, &on)
    }

    /// 1 sent, 2 delivered, 3 read. It never goes back.
    pub fn state(&self, chat: &str, id: &str, state: i64) -> Outcome<()> {
        self.db_change("UPDATE messages SET state = max(state, ?3) WHERE chat = ?1 AND id = ?2 AND me = 1", chat, id, &state)
    }

    fn db_change(&self, sql: &str, chat: &str, id: &str, value: &dyn rusqlite::ToSql) -> Outcome<()> {
        let chat = self.real(chat);
        self.db().execute(sql, params![chat, id, value]).map_err(told).map(drop)
    }

    pub fn forget(&self, chat: &str, id: Option<&str>) -> Outcome<()> {
        let chat = self.real(chat);
        let db = self.db();
        match id {
            Some(id) => db.execute("DELETE FROM messages WHERE chat = ?1 AND id = ?2", [&chat, id]).map_err(told).map(drop),
            None => db.execute("DELETE FROM messages WHERE chat = ?1", [&chat]).map_err(told).map(drop),
        }
    }

    pub fn drop_chat(&self, chat: &str) -> Outcome<()> {
        self.forget(chat, None)?;
        let chat = self.real(chat);
        self.db().execute("DELETE FROM chats WHERE jid = ?1", [&chat]).map_err(told).map(drop)
    }

    /// After signing out nothing of the account stays.
    pub fn clear(&self) -> Outcome<()> {
        self.db().execute_batch("DELETE FROM chats; DELETE FROM people; DELETE FROM aliases; DELETE FROM messages; DELETE FROM reactions; DELETE FROM seen; VACUUM;").map_err(told)
    }

    /// The badge needs only a count, even for accounts with more than one page of chats.
    pub fn unread(&self) -> Outcome<i64> {
        self.db().query_row("SELECT coalesce(sum(max(1, unread)), 0) FROM chats
            WHERE jid NOT LIKE '%@newsletter' AND jid NOT LIKE '%@broadcast' AND unread <> 0 AND at > 0 AND archived = 0 AND muted >= 0 AND muted <= unixepoch() * 1000",
            [], |row| row.get(0)).map_err(told)
    }

    pub fn chats(&self, search: &str, limit: usize, unread: bool, archived: bool) -> Outcome<Vec<Value>> {
        let found = {
            let db = self.db();
            let mut query = db.prepare("
                SELECT c.jid, c.at, c.unread, c.pinned, c.archived, c.muted, p.name, m.text, m.kind, m.me, m.gone, p.sure FROM chats c
                LEFT JOIN people p ON p.jid = c.jid
                LEFT JOIN messages m ON m.rowid = (SELECT rowid FROM messages WHERE chat = c.jid ORDER BY at DESC, rowid DESC LIMIT 1)
                WHERE (?1 = '%%' OR p.name LIKE ?1 ESCAPE '\\' OR c.jid LIKE ?1 ESCAPE '\\') AND (?2 = 0 OR c.unread <> 0) AND (?3 = 1 OR ?1 <> '%%' OR c.archived = 0) AND c.at > 0 AND c.jid <> 'status@broadcast'
                ORDER BY c.pinned > 0 DESC, c.at DESC LIMIT ?4").map_err(told)?;
            let one = |row: &Row| {
                let jid: String = row.get(0)?;
                let name = shown_name(&jid, row.get::<_, Option<String>>(6)?.zip(row.get(11)?));
                let (text, kind): (Option<String>, Option<String>) = (row.get(7)?, row.get(8)?);
                Ok(json!({
                    "chat": jid, "name": name, "group": is_group(&jid), "at": row.get::<_, i64>(1)?, "unread": row.get::<_, i64>(2)?, "pinned": row.get::<_, i64>(3)? > 0, "archived": row.get::<_, i64>(4)? > 0,
                    "muted": row.get::<_, i64>(5)?, "last": text, "kind": kind, "me": row.get::<_, Option<bool>>(9)?, "gone": row.get::<_, Option<bool>>(10)?,
                }))
            };
            query.query_map(params![like(search), unread, archived, limit as i64], one).map_err(told)?.collect::<Result<Vec<_>, _>>().map_err(told)?
        };
        Ok(found)
    }

    fn shown(&self, rows: Vec<Value>) -> Outcome<Vec<Value>> {
        rows.into_iter().map(|mut row| {
            row["name"] = if row["me"] == true { "You".into() } else { self.name(row["sender"].as_str().unwrap_or_default()).into() };
            let (chat, id) = (row["chat"].as_str().unwrap_or_default().to_owned(), row["id"].as_str().unwrap_or_default().to_owned());
            let reactions: Vec<String> = self.db().prepare_cached("SELECT emoji FROM reactions WHERE chat = ?1 AND id = ?2").and_then(|mut q| q.query_map([&chat, &id], |r| r.get(0))?.collect()).map_err(told)?;
            row["reactions"] = reactions.into();
            if let Some(quote) = row["quote"].as_str().filter(|quote| !quote.is_empty()).map(str::to_owned) {
                let found: Option<(String, String, bool, String)> = self.db().query_row("SELECT text, kind, me, sender FROM messages WHERE chat = ?1 AND id = ?2", [&chat, &quote], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional().map_err(told)?;
                row["quoted"] = found.map(|(text, kind, me, sender)| json!({ "text": text, "kind": kind, "name": if me { "You".to_owned() } else { self.name(&sender) } })).into();
            }
            Ok(row)
        }).collect()
    }

    fn rows(&self, end: &str, with: impl rusqlite::Params) -> Outcome<Vec<Value>> {
        let db = self.db();
        let mut query = db.prepare(&format!("SELECT chat, id, sender, me, at, kind, text, file, quote, state, starred, edited, gone FROM messages {end}")).map_err(told)?;
        let one = |row: &Row| Ok(json!({
            "chat": row.get::<_, String>(0)?, "id": row.get::<_, String>(1)?, "sender": row.get::<_, String>(2)?, "me": row.get::<_, bool>(3)?, "at": row.get::<_, i64>(4)?, "kind": row.get::<_, String>(5)?, "text": row.get::<_, String>(6)?,
            "file": row.get::<_, String>(7)?, "quote": row.get::<_, String>(8)?, "state": row.get::<_, i64>(9)?, "starred": row.get::<_, bool>(10)?, "edited": row.get::<_, bool>(11)?, "gone": row.get::<_, bool>(12)?,
        }));
        query.query_map(with, one).map_err(told)?.collect::<Result<_, _>>().map_err(told)
    }

    /// The latest messages, oldest first. `before` is the time of the oldest one already known.
    pub fn messages(&self, chat: &str, limit: usize, before: Option<i64>) -> Outcome<Vec<Value>> {
        let chat = self.real(chat);
        let mut rows = self.rows("WHERE chat = ?1 AND at < ?2 ORDER BY at DESC, rowid DESC LIMIT ?3", params![chat, before.unwrap_or(i64::MAX), limit as i64])?;
        rows.reverse();
        self.shown(rows)
    }

    pub fn search(&self, text: &str, chat: Option<&str>, limit: usize) -> Outcome<Vec<Value>> {
        let chat = chat.map(|chat| self.real(chat)).unwrap_or_default();
        let rows = self.rows("WHERE text LIKE ?1 ESCAPE '\\' AND (?2 = '' OR chat = ?2) ORDER BY at DESC LIMIT ?3", params![like(text), chat, limit as i64])?;
        let mut rows = self.shown(rows)?;
        for row in &mut rows {
            row["in"] = self.name(row["chat"].as_str().unwrap_or_default()).into();
        }
        Ok(rows)
    }

    /// Adds the words of a voice message below its length. Searching finds them there, too.
    pub fn written(&self, chat: &str, id: &str, words: &str) -> Outcome<()> {
        let old = self.message(chat, id)?;
        let text = format!("{}\n{}", old.text.lines().next().unwrap_or_default(), words.split_whitespace().collect::<Vec<_>>().join(" "));
        self.db().execute("UPDATE messages SET text = ?3 WHERE chat = ?1 AND id = ?2 AND kind IN ('voice', 'audio')", params![old.chat, id, text]).map_err(told)?;
        Ok(())
    }

    /// Messages with a sticker, the newest first.
    pub fn stickers(&self) -> Outcome<Vec<Value>> {
        self.rows("WHERE kind = 'sticker' AND gone = 0 ORDER BY at DESC LIMIT 600", [])
    }

    /// Status updates since then, oldest first, and whether the user has looked at them.
    pub fn statuses(&self, since: i64) -> Outcome<Vec<Value>> {
        let mut rows = self.shown(self.rows("WHERE chat = ?1 AND at > ?2 AND gone = 0 ORDER BY at, rowid", params![STATUS, since])?)?;
        for row in &mut rows {
            let seen: bool = self.db().query_row("SELECT EXISTS (SELECT 1 FROM seen WHERE id = ?1)", [row["id"].as_str().unwrap_or_default()], |r| r.get(0)).map_err(told)?;
            row["seen"] = (seen || row["me"] == true).into();
        }
        Ok(rows)
    }

    /// `false` when it was seen before.
    pub fn see(&self, id: &str) -> Outcome<bool> {
        Ok(self.db().execute("INSERT OR IGNORE INTO seen VALUES (?1)", [id]).map_err(told)? > 0)
    }

    /// The people in the user's address book, as (address, name).
    pub fn saved(&self) -> Outcome<Vec<(String, String)>> {
        let db = self.db();
        let mut query = db.prepare("SELECT jid, name FROM people WHERE sure = 3 AND jid LIKE '%@s.whatsapp.net' ORDER BY name COLLATE NOCASE").map_err(told)?;
        query.query_map([], |row| Ok((row.get(0)?, row.get(1)?))).map_err(told)?.collect::<Result<_, _>>().map_err(told)
    }

    pub fn starred(&self, limit: usize) -> Outcome<Vec<Value>> {
        let rows = self.rows("WHERE starred = 1 ORDER BY at DESC LIMIT ?1", [limit as i64])?;
        self.shown(rows)
    }

    pub fn message(&self, chat: &str, id: &str) -> Outcome<Message> {
        let chat = self.real(chat);
        self.db().query_row("SELECT sender, me, at, kind, text, file, quote, raw FROM messages WHERE chat = ?1 AND id = ?2", [&chat, id], |row| Ok(Message {
            chat: chat.clone(), id: id.to_owned(), sender: row.get(0)?, me: row.get(1)?, at: row.get(2)?, kind: row.get(3)?, text: row.get(4)?, file: row.get(5)?, quote: row.get(6)?, raw: row.get(7)?,
        })).optional().map_err(told)?.ok_or_else(|| "There is no such message in this chat.".into())
    }

    /// What the user has not read yet, as (sender, ID), for the read receipts.
    pub fn waiting(&self, chat: &str) -> Outcome<Vec<(String, String)>> {
        let chat = self.real(chat);
        let db = self.db();
        let count: i64 = db.query_row("SELECT unread FROM chats WHERE jid = ?1", [&chat], |row| row.get(0)).optional().map_err(told)?.unwrap_or(0);
        if count <= 0 {
            return Ok(Vec::new());
        }
        let mut query = db.prepare("SELECT sender, id FROM messages WHERE chat = ?1 AND me = 0 ORDER BY at DESC, rowid DESC LIMIT ?2").map_err(told)?;
        query.query_map(params![chat, count.min(200)], |row| Ok((row.get(0)?, row.get(1)?))).map_err(told)?.collect::<Result<_, _>>().map_err(told)
    }

    /// Finds whom the user means: an address, a number, or a name. A name that fits several is an error that lists them.
    pub fn find(&self, who: &str) -> Outcome<String> {
        let who = who.trim();
        if who.is_empty() {
            return Err("Say which chat.".into());
        }
        if who.contains('@') && !who.contains(' ') && !who.starts_with('@') {
            return Ok(self.real(who));
        }
        let digits: String = who.chars().filter(char::is_ascii_digit).collect();
        if digits.len() >= 8 && who.chars().all(|c| c.is_ascii_digit() || " +-().".contains(c)) {
            if digits.starts_with('0') {
                return Err("Write the number with its country code, for example 62812… instead of 0812….".into());
            }
            return Ok(format!("{digits}@s.whatsapp.net"));
        }
        let wanted = who.trim_start_matches('@').to_lowercase();
        let found: Vec<(String, String)> = {
            let db = self.db();
            let mut query = db.prepare("SELECT p.jid, p.name FROM people p LEFT JOIN chats c ON c.jid = p.jid WHERE p.name LIKE ?1 ESCAPE '\\' ORDER BY COALESCE(c.at, 0) DESC, p.sure DESC LIMIT 30").map_err(told)?;
            query.query_map([like(&wanted)], |row| Ok((row.get(0)?, row.get(1)?))).map_err(told)?.collect::<Result<_, _>>().map_err(told)?
        };
        let exact: Vec<_> = found.iter().filter(|(_, name)| name.to_lowercase() == wanted).collect();
        match (exact.as_slice(), found.as_slice()) {
            ([one], _) => Ok(one.0.clone()),
            ([], [one]) => Ok(one.0.clone()),
            ([], []) => Err(format!("Nobody and no group is called “{who}”. Use chats to look, or give the number with its country code.")),
            _ => Err(format!("“{who}” fits several. Ask the user which one, then use its address:\n{}", found.iter().take(10).map(|(jid, name)| format!("- {name}: {jid}")).collect::<Vec<_>>().join("\n"))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> (tempfile::TempDir, Book) {
        let room = tempfile::tempdir().unwrap();
        let book = Book::open(&room.path().join("b.db")).unwrap();
        (room, book)
    }
    fn said(chat: &str, id: &str, sender: &str, at: i64, text: &str) -> Message {
        Message { chat: chat.into(), id: id.into(), sender: sender.into(), at, kind: "text".into(), text: text.into(), me: sender == "me", ..Message::default() }
    }

    #[test]
    fn chats_are_listed_with_their_latest_message_and_found_by_name() {
        let (_room, book) = book();
        book.call("1@s.whatsapp.net", "Budi", Sure::Saved).unwrap();
        book.call("1@s.whatsapp.net", "budi_99", Sure::Own).unwrap();
        assert!(book.add(&said("1@s.whatsapp.net", "a", "1@s.whatsapp.net", 5, "halo")).unwrap() && !book.add(&said("1@s.whatsapp.net", "a", "1@s.whatsapp.net", 5, "halo")).unwrap());
        book.add(&said("9@g.us", "b", "1@s.whatsapp.net", 9, "100% done")).unwrap();
        book.mark("9@g.us", "unread", 2).unwrap();
        let all = book.chats("", 10, false, false).unwrap();
        assert_eq!((all[0]["chat"].as_str(), all[1]["name"].as_str(), all[1]["last"].as_str()), (Some("9@g.us"), Some("Budi"), Some("halo")));
        assert_eq!((book.chats("bud", 10, false, false).unwrap().len(), book.chats("", 10, true, false).unwrap().len(), book.search("0%", None, 5).unwrap().len()), (1, 1, 1));
        book.mark("1@s.whatsapp.net", "pinned", 1).unwrap();
        assert_eq!(book.chats("", 10, false, false).unwrap()[0]["name"], "Budi");
        assert!(book.mark("x", "unread = 1; --", 1).is_err());
    }

    #[test]
    fn the_badge_counts_messages_and_manual_marks_but_skips_quiet_chats() {
        let (_room, book) = book();
        assert_eq!(book.unread().unwrap(), 0);
        for (jid, unread, muted, archived) in [("a", 3, 0, 0), ("b", -1, 0, 0), ("c", 2, -1, 0), ("d", 7, 0, 1), ("e", 4, 1, 0), ("f", 8, i64::MAX, 0)] {
            book.add(&said(jid, "1", jid, 10, "hello")).unwrap();
            book.mark(jid, "unread", unread).unwrap();
            book.mark(jid, "muted", muted).unwrap();
            book.mark(jid, "archived", archived).unwrap();
        }
        assert_eq!(book.unread().unwrap(), 8);
    }

    #[test]
    fn status_updates_are_kept_apart_from_chats() {
        let (_room, book) = book();
        for (id, sender, at) in [("old", "1@s.whatsapp.net", 5), ("a", "1@s.whatsapp.net", 20), ("b", "me", 30)] { book.add(&said(STATUS, id, sender, at, "hi")).unwrap(); }
        assert!(book.see("a").unwrap() && !book.see("a").unwrap());
        book.add(&said(STATUS, "c", "1@s.whatsapp.net", 40, "new")).unwrap();
        let all = book.statuses(10).unwrap();
        assert_eq!(all.iter().map(|x| (x["id"].as_str().unwrap(), x["seen"] == true)).collect::<Vec<_>>(), [("a", true), ("b", true), ("c", false)]);
        assert!(book.chats("", 10, false, true).unwrap().is_empty());
        book.call("1@s.whatsapp.net", "Budi", Sure::Saved).unwrap();
        book.call("2@s.whatsapp.net", "Zoe", Sure::Own).unwrap();
        assert_eq!(book.saved().unwrap(), [("1@s.whatsapp.net".to_owned(), "Budi".to_owned())]);
    }

    #[test]
    fn bots_have_their_own_names_and_their_answers_grow() {
        let (_room, book) = book();
        let muse = "1807055946647697@bot";
        // Stored by an earlier version.
        book.db().execute("INSERT INTO people VALUES (?1, 'Meta AI', 1)", [muse]).unwrap();
        assert!(book.grow(&said(muse, "a", muse, 1, "Pa")).unwrap() && !book.grow(&said(muse, "a", muse, 2, "Pagi, ada apa?")).unwrap());
        let list = book.chats("", 10, false, false).unwrap();
        assert_eq!((list[0]["name"].as_str(), list[0]["last"].as_str()), (Some("Muse"), Some("Pagi, ada apa?")));
        assert_eq!(book.messages(muse, 10, None).unwrap()[0]["edited"], false);
        book.call(muse, "Robin", Sure::Saved).unwrap();
        book.call(muse, "Meta AI", Sure::Own).unwrap();
        assert_eq!((book.name(muse).as_str(), book.find("robin").unwrap().as_str(), book.name("867051314767696@bot").as_str()), ("Robin", muse, "Meta AI"));
    }

    #[test]
    fn a_hidden_address_joins_its_number() {
        let (_room, book) = book();
        book.add(&said("77@lid", "a", "77@lid", 5, "first")).unwrap();
        book.add(&said("1@s.whatsapp.net", "b", "me", 6, "second")).unwrap();
        book.alias("77@lid", "1@s.whatsapp.net").unwrap();
        book.add(&said("77@lid", "c", "77@lid", 7, "third")).unwrap();
        assert_eq!(book.chats("", 10, false, true).unwrap().len(), 1);
        assert_eq!(book.messages("77@lid", 10, None).unwrap().iter().map(|m| m["text"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), ["first", "second", "third"]);
    }

    #[test]
    fn names_that_fit_several_are_asked_about() {
        let (_room, book) = book();
        for (jid, name) in [("1@s.whatsapp.net", "Budi Santoso"), ("2@s.whatsapp.net", "Budi"), ("3@g.us", "Team Budi")] { book.call(jid, name, Sure::Saved).unwrap(); }
        assert_eq!(book.find("budi").unwrap(), "2@s.whatsapp.net");
        assert_eq!(book.find("santoso").unwrap(), "1@s.whatsapp.net");
        assert!(book.find("bud").unwrap_err().contains("Team Budi"));
        assert_eq!(book.find("+62 812-3456-789").unwrap(), "628123456789@s.whatsapp.net");
        assert!(book.find("0812 3456 789").unwrap_err().contains("country code") && book.find("Zoe").is_err());
    }

    #[test]
    fn a_voice_message_gets_its_words() {
        let folder = tempfile::tempdir().unwrap();
        let book = Book::open(&folder.path().join("chats.db")).unwrap();
        book.add(&Message { kind: "voice".into(), ..said("9@g.us", "v", "1@s.whatsapp.net", 1, "0:12") }).unwrap();
        book.add(&said("9@g.us", "a", "1@s.whatsapp.net", 2, "old")).unwrap();
        book.written("9@g.us", "v", "wrong").unwrap();
        book.written("9@g.us", "v", "besok  jam\ntiga").unwrap();
        book.written("9@g.us", "a", "x").unwrap();
        assert_eq!((book.message("9@g.us", "v").unwrap().text.as_str(), book.message("9@g.us", "a").unwrap().text.as_str()), ("0:12\nbesok jam tiga", "old"));
    }

    #[test]
    fn changes_to_a_message_show() {
        let (_room, book) = book();
        book.add(&said("9@g.us", "a", "1@s.whatsapp.net", 1, "old")).unwrap();
        book.add(&Message { quote: "a".into(), ..said("9@g.us", "b", "me", 2, "yes") }).unwrap();
        book.edit("9@g.us", "a", "new").unwrap();
        book.react("9@g.us", "a", "2@s.whatsapp.net", "👍").unwrap();
        book.state("9@g.us", "b", 3).unwrap();
        book.state("9@g.us", "b", 2).unwrap();
        let all = book.messages("9@g.us", 10, None).unwrap();
        assert_eq!((&all[0]["text"], &all[0]["edited"], &all[0]["reactions"][0], &all[1]["quoted"]["text"], &all[1]["state"]), (&json!("new"), &json!(true), &json!("👍"), &json!("new"), &json!(3)));
        book.mark("9@g.us", "unread", 5).unwrap();
        assert_eq!(book.waiting("9@g.us").unwrap(), [("1@s.whatsapp.net".to_owned(), "a".to_owned())]);
        book.revoke("9@g.us", "a").unwrap();
        assert_eq!(book.messages("9@g.us", 1, Some(2)).unwrap()[0]["gone"], true);
        book.clear().unwrap();
        assert!(book.chats("", 10, false, true).unwrap().is_empty());
    }
}
