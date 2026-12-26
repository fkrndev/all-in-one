//! Muse sessions: a chat on muse.ai that works in a project here. Muse asks for steps in its answers; this carries them out,
//! asks the user where the mode says so, and sends the results back until Muse is done.

use crate::claude_sessions::{Reply, folders, path, rewound};
use crate::muse::{self, GUIDE, MOST};
use crate::muse_link::{Line, News, SIGNED_OUT, connected, halt};
use crate::{Answer, devserver, shells, tied};
use claude::store::Store;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncReadExt;
use tokio::sync::{oneshot, watch};
use tokio::time::Instant;

const PREFIX: &str = "muse:";
const DEFAULT: &str = "default";
const BYPASS: &str = "bypassPermissions";
/// After an answer without a step, something more may follow.
const QUIET: Duration = Duration::from_secs(4);
/// A connection that is not used costs memory and keeps asking muse.ai for news.
const IDLE: Duration = Duration::from_secs(180);

type Ended = Result<String, String>;

pub fn own(session: &str) -> Option<&str> {
    session.strip_prefix(PREFIX)
}

pub fn named(id: &str) -> String {
    format!("{PREFIX}{id}")
}

#[derive(Default)]
struct Turn {
    running: bool,
    /// Messages of the user during the turn; they go along with the next results.
    more: Vec<String>,
    waiting: Vec<oneshot::Sender<Ended>>,
}

struct Live {
    turn: Mutex<Turn>,
    line: tokio::sync::Mutex<Option<(Arc<Line>, News)>>,
    /// Goes up when the user stops the turn.
    stop: watch::Sender<u64>,
    asks: Mutex<HashMap<String, oneshot::Sender<Option<String>>>>,
    /// What the user allowed for the rest of this session.
    allowed: Mutex<HashSet<String>>,
    used: AtomicU64,
}

impl Default for Live {
    fn default() -> Self {
        Self { turn: Mutex::default(), line: tokio::sync::Mutex::default(), stop: watch::channel(0).0, asks: Mutex::default(), allowed: Mutex::default(), used: AtomicU64::default() }
    }
}

#[derive(Default)]
pub struct Muse {
    store: OnceLock<Store>,
    made: Mutex<HashSet<String>>,
    live: Mutex<HashMap<String, Arc<Live>>>,
}

/// One turn as it is shown and recorded.
struct Work<'a> {
    app: &'a AppHandle,
    store: &'a Store,
    id: &'a str,
    live: &'a Live,
    stopped: watch::Receiver<u64>,
    /// What was shown of each message of Muse, by its number.
    shown: HashMap<u64, String>,
    told: HashSet<String>,
    /// Its name on muse.ai.
    chat: String,
    count: u32,
}

impl Muse {
    fn store(&self, app: &AppHandle) -> Result<&Store, String> {
        if let Some(store) = self.store.get() {
            return Ok(store);
        }
        let store = Store::open(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("muse-sessions"))?;
        Ok(self.store.get_or_init(|| store))
    }

    fn change(&self, app: &AppHandle, id: &str, edit: impl FnOnce(&mut Value)) -> Answer {
        self.store(app)?.change(id, edit)
    }

    fn live(&self, id: &str) -> Arc<Live> {
        self.live.lock().unwrap().entry(id.to_owned()).or_default().clone()
    }

    pub fn list(&self, app: &AppHandle) -> Answer {
        let store = self.store(app)?;
        let (used, empty): (Vec<_>, Vec<_>) = store.list().into_iter().partition(|about| about["started"] == true && about["helper"] != true);
        for id in empty.iter().filter_map(|about| about["id"].as_str()).filter(|id| !self.made.lock().unwrap().contains(*id)) {
            let _ = store.delete(id);
        }
        Ok(used.iter().map(|about| json!({
            "sessionId": named(about["id"].as_str().unwrap_or_default()), "cwd": about["cwd"], "title": about["title"], "updatedAt": about["updatedAt"], "additionalDirectories": about["folders"],
        })).collect())
    }

    pub fn written(&self, app: &AppHandle) -> Result<Vec<(String, Vec<Value>)>, String> {
        let store = self.store(app)?;
        Ok(store.list().iter().filter_map(|about| about["id"].as_str()).filter_map(|id| Some((id.to_owned(), store.read(id).ok()?))).collect())
    }

    /// The chat on muse.ai is only made with the first message.
    pub fn create(&self, app: &AppHandle, cwd: &str, title: &str, folders: Vec<String>, helper: bool) -> Answer {
        if crate::place::Place::of(cwd).remote() {
            return Err("Muse only works in projects on this computer for now.".into());
        }
        if !connected(app) {
            return Err(SIGNED_OUT.into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.made.lock().unwrap().insert(id.clone());
        let about = json!({ "cwd": cwd, "title": title, "folders": folders, "mode": DEFAULT, "started": false, "helper": helper });
        self.store(app)?.describe(&id, about.clone())?;
        Ok(json!({ "sessionId": named(&id), "configOptions": options(&about) }))
    }

    pub fn load(&self, app: &AppHandle, id: &str) -> Answer {
        for update in self.history(app, id)? {
            let _ = app.emit("update", json!({ "sessionId": named(id), "update": update }));
        }
        Ok(json!({ "configOptions": options(&self.store(app)?.about(id)?) }))
    }

    pub fn reopen(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(Vec<Value>, Value), String> {
        self.set_folders(app, id, list)?;
        Ok((self.history(app, id)?, json!({ "configOptions": options(&self.store(app)?.about(id)?) })))
    }

    pub fn history(&self, app: &AppHandle, id: &str) -> Result<Vec<Value>, String> {
        Ok(rewound(self.store(app)?.read(id)?))
    }

    pub fn keep(&self, app: &AppHandle, id: &str) -> Result<(), String> {
        self.change(app, id, |about| about["started"] = true.into()).map(drop)
    }

    pub fn set_folders(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(), String> {
        self.change(app, id, |about| about["folders"] = list.into()).map(drop)
    }

    pub fn set_option(&self, app: &AppHandle, id: &str, option: &str, value: &str) -> Answer {
        let about = match option {
            "mode" => self.change(app, id, |about| about["mode"] = value.into())?,
            "model" => self.store(app)?.about(id)?,
            _ => return Err(format!("Unknown option: {option}")),
        };
        Ok(json!({ "configOptions": options(&about) }))
    }

    pub async fn rename(&self, app: &AppHandle, id: &str, title: &str) -> Answer {
        let about = self.change(app, id, |about| about["title"] = title.into())?;
        if let Some(chat) = about["chat"].as_str() {
            // Its name on muse.ai is a convenience; the one here counts.
            if let Ok((line, _news)) = Line::open(app).await {
                let _ = line.call("session_op", json!({ "op": "rename", "session_id": chat, "title": title })).await;
                line.close().await;
            }
        }
        Ok(Value::Null)
    }

    pub async fn delete(&self, app: &AppHandle, id: &str) -> Answer {
        self.close(id).await;
        let store = self.store(app)?;
        let about = store.about(id).unwrap_or_default();
        store.delete(id)?;
        self.live.lock().unwrap().remove(id);
        let Some(chat) = about["chat"].as_str() else { return Ok(json!({})) };
        let gone = async {
            let (line, _news) = Line::open(app).await?;
            let answer = line.call("session_op", json!({ "op": "delete", "session_id": chat })).await;
            line.close().await;
            answer
        };
        Ok(json!({ "left": gone.await.err() }))
    }

    pub async fn interrupt(&self, id: &str) {
        let live = self.live(id);
        if live.turn.lock().unwrap().running {
            live.stop.send_modify(|n| *n += 1);
        }
    }

    pub async fn close(&self, id: &str) {
        self.interrupt(id).await;
        let live = self.live(id);
        if let Some((line, _)) = live.line.lock().await.take() {
            line.close().await;
        }
    }

    pub async fn stop(&self) {
        let ids: Vec<_> = self.live.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.close(&id).await;
        }
    }

    pub fn answer(&self, session: &str, ask: &str, reply: Reply) {
        let Some(id) = own(session) else { return };
        let waiting = self.live(id).asks.lock().unwrap().remove(ask);
        if let (Some(waiting), Reply::Permission { option, .. }) = (waiting, reply) {
            let _ = waiting.send(option);
        }
    }

    pub fn control(&self, request: &Value) -> Answer {
        match request["subtype"].as_str() {
            Some("mcp_status") => Ok(json!({ "mcpServers": [] })),
            Some("get_usage") => Ok(json!({ "rate_limits": { "limits": [] } })),
            other => Err(format!("Muse does not support this here: {}", other.unwrap_or_default())),
        }
    }

    pub async fn prompt(&self, app: &AppHandle, id: &str, blocks: &[Value]) -> Answer {
        if !connected(app) {
            return Err(SIGNED_OUT.into());
        }
        if blocks.iter().any(|block| block["type"] == "image") {
            return Err("Muse cannot be sent pictures from here yet. Send the message without the picture, or use muse.ai for it.".into());
        }
        let store = self.store(app)?;
        let mark = uuid::Uuid::new_v4().to_string();
        for block in blocks.iter().filter(|b| b["type"] != "resource_link") {
            store.append(id, &json!({ "sessionUpdate": "user_message_chunk", "content": block, "_meta": { "cognition.ai/clientMessageId": mark } }))?;
        }
        let about = self.change(app, id, |about| {
            if about["title"].as_str().is_none_or(str::is_empty) {
                let text = blocks.iter().find_map(|b| b["text"].as_str()).unwrap_or("Attachment");
                about["title"] = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect::<String>().into();
            }
            about["started"] = true.into();
        })?;
        let text = input(blocks);
        let live = self.live(id);
        let joined = {
            let mut turn = live.turn.lock().unwrap();
            if turn.running {
                let (tx, rx) = oneshot::channel();
                turn.more.push(text.clone());
                turn.waiting.push(tx);
                Some(rx)
            } else {
                turn.running = true;
                None
            }
        };
        if let Some(rx) = joined {
            return Ok(json!({ "stopReason": rx.await.unwrap_or_else(|_| Err("Muse stopped".into()))? }));
        }
        let mut work = Work { app, store, id, live: &live, stopped: live.stop.subscribe(), shown: HashMap::new(), told: HashSet::new(), chat: String::new(), count: 0 };
        let (mut about, mut text) = (about, text);
        let (ended, waiting) = loop {
            let ended = self.turn(&mut work, &about, text).await;
            {
                let mut turn = live.turn.lock().unwrap();
                let more = std::mem::take(&mut turn.more);
                // Without one that came at the very last moment, the next message starts a turn of its own.
                if more.is_empty() || ended.as_deref() != Ok("end_turn") {
                    turn.running = false;
                    break (ended, std::mem::take(&mut turn.waiting));
                }
                text = more.join("\n\n");
            }
            about = store.about(id)?;
        };
        let _ = store.append(id, &json!({ "sessionUpdate": "turn_end" }));
        waiting.into_iter().for_each(|tx| drop(tx.send(ended.clone())));
        let now = live.used.fetch_add(1, Ordering::Relaxed) + 1;
        tauri::async_runtime::spawn({
            let live = live.clone();
            async move {
                tokio::time::sleep(IDLE).await;
                if live.used.load(Ordering::Relaxed) == now && !live.turn.lock().unwrap().running && let Some((line, _)) = live.line.lock().await.take() {
                    line.close().await;
                }
            }
        });
        Ok(json!({ "stopReason": ended? }))
    }

    /// The connection with this session's chat open in it. `true` when Muse has not been told yet how to work here.
    async fn ensure(&self, work: &Work<'_>, about: &Value, slot: &mut Option<(Arc<Line>, News)>) -> Result<bool, String> {
        if slot.as_ref().is_some_and(|(line, _)| !line.closed()) {
            return Ok(false);
        }
        let (line, news) = Line::open(work.app).await?;
        line.call("connect", json!({})).await?;
        let fresh = match about["chat"].as_str() {
            Some(chat) => {
                line.call("open", json!({ "session_id": chat })).await?;
                about["briefed"] != true
            }
            None => {
                let made = line.call("new_chat", json!({ "title": about["title"] })).await?;
                let chat = made["chat"]["session_id"].as_str().ok_or("Muse did not start a chat")?.to_owned();
                self.change(work.app, work.id, |about| about["chat"] = chat.into())?;
                true
            }
        };
        *slot = Some((Arc::new(line), news));
        Ok(fresh)
    }

    async fn turn(&self, work: &mut Work<'_>, about: &Value, text: String) -> Ended {
        let mut slot = work.live.line.lock().await;
        let mut stopped = work.stopped.clone();
        let fresh = tokio::select! {
            fresh = self.ensure(work, about, &mut slot) => fresh?,
            _ = stopped.changed() => return Ok("cancelled".into()),
        };
        let cwd = PathBuf::from(about["cwd"].as_str().unwrap_or_default());
        let mut next = if fresh { opening(&cwd, &text) } else { text };
        work.chat = self.store(work.app)?.about(work.id)?["chat"].as_str().unwrap_or_default().to_owned();
        let (line, news) = slot.as_mut().expect("just opened");
        loop {
            while news.try_recv().is_ok() {}
            let sent = line.call("send", json!({ "text": next })).await?;
            if fresh && about["briefed"] != true {
                self.change(work.app, work.id, |about| about["briefed"] = true.into())?;
            }
            let calls = tokio::select! {
                calls = work.listen(news, sent["baseline"].as_u64().unwrap_or_default()) => calls?,
                _ = stopped.changed() => {
                    let (app, chat) = (work.app.clone(), work.chat.clone());
                    tauri::async_runtime::spawn(async move { halt(&app, &chat).await });
                    // What it still says belongs to the turn that was stopped.
                    line.close().await;
                    *slot = None;
                    return Ok("cancelled".into());
                }
            };
            let mut results = Vec::new();
            for (i, call) in calls.iter().enumerate() {
                let result = match call {
                    // The mode may change while it works.
                    Ok(call) => match work.carry_out(&self.store(work.app)?.about(work.id)?, &cwd, call).await {
                        Some(result) => result,
                        None => return Ok("cancelled".into()),
                    },
                    Err(e) => Err(e.clone()),
                };
                let (good, text) = match result { Ok(text) => ("ok", text), Err(text) => ("failed", text) };
                results.push(format!("[Result {} of {}: {good}]\n{text}", i + 1, calls.len()));
            }
            let more = {
                let mut turn = work.live.turn.lock().unwrap();
                let more = std::mem::take(&mut turn.more);
                if results.is_empty() && more.is_empty() {
                    return Ok("end_turn".into());
                }
                more
            };
            results.extend(more.into_iter().map(|text| format!("[Message from the user]\n{text}")));
            next = results.join("\n\n");
        }
    }
}

impl Work<'_> {
    fn show(&self, update: &Value) {
        let _ = self.app.emit("update", json!({ "sessionId": named(self.id), "update": update }));
    }

    fn both(&self, update: &Value) {
        self.show(update);
        if let Err(e) = self.store.append(self.id, update) {
            eprintln!("{e}");
        }
    }

    /// Shows what is new in a message of Muse.
    fn speak(&mut self, seq: u64, text: &str, whole: bool) {
        let said = muse::spoken(text, whole);
        let before = self.shown.get(&seq).map_or("", String::as_str);
        let news = match said.strip_prefix(before) {
            Some(news) if before.is_empty() && !news.is_empty() && !self.shown.is_empty() => format!("\n\n{news}"),
            Some(news) => news.to_owned(),
            // It wrote something else than it began with; what was shown stays.
            None if whole => format!("\n\n{said}"),
            None => return,
        };
        if !news.is_empty() {
            self.show(&json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": news } }));
        }
        if !said.is_empty() {
            self.shown.insert(seq, said.clone());
            if whole {
                let _ = self.store.append(self.id, &json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": format!("{said}\n\n") } }));
            }
        }
    }

    fn remark(&mut self, key: &str, text: &str) {
        if self.told.insert(key.to_owned()) {
            self.both(&json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": format!("\n\n> {text}\n\n") } }));
        }
    }

    /// Waits for the answer of Muse to the message numbered `after`, and gives the steps it asks for.
    async fn listen(&mut self, news: &mut News, after: u64) -> Result<Vec<Result<Value, String>>, String> {
        let mut until: Option<Instant> = None;
        loop {
            let next = match until {
                Some(until) => match tokio::time::timeout_at(until, news.recv()).await {
                    Ok(next) => next,
                    Err(_) => return Ok(Vec::new()),
                },
                None => news.recv().await,
            };
            let Some((event, about)) = next else { return Err("The connection to Muse ended. Send your message again.".into()) };
            let message = &about["message"];
            let seq = message["seq"].as_u64().unwrap_or_default();
            let mine = message["role"] == "assistant" && seq > after && message["push"] != true;
            let text = message["text"].as_str().unwrap_or_default();
            match event.as_str() {
                "draft" if mine => {
                    until = None;
                    self.speak(seq, text, false);
                }
                "message" if mine => {
                    self.speak(seq, text, true);
                    for file in message["files"].as_array().into_iter().flatten() {
                        self.remark(&format!("file {}", file["path"]), &format!("Muse made a file: {}. Open it on muse.ai.", file["label"].as_str().unwrap_or("unnamed")));
                    }
                    let calls = muse::calls(text);
                    if !calls.is_empty() {
                        return Ok(calls);
                    }
                    // "Let me look" is followed by the answer.
                    until = (message["commentary"] != true).then(|| Instant::now() + QUIET);
                }
                "idle" if about["replied"] == true => return Ok(Vec::new()),
                "idle" => return Err("Muse did not answer within 5 minutes.".into()),
                "connection" if about["state"] == "auth_needed" => return Err(SIGNED_OUT.into()),
                // Those are about the user's accounts at Muse, such as sending an email. They are not decided here.
                "approvals" => for wish in about["pending"].as_array().into_iter().flatten() {
                    if wish["session_id"].as_str() == Some(self.chat.as_str()) {
                        self.remark(&format!("approval {}", wish["id"]), &format!("Muse needs your approval on muse.ai: {}", wish["action"].as_str().or(wish["title"].as_str()).unwrap_or("an action")));
                    }
                },
                _ => {}
            }
        }
    }

    /// `None` when the user stopped the turn.
    async fn carry_out(&mut self, about: &Value, cwd: &Path, call: &Value) -> Option<Result<String, String>> {
        self.count += 1;
        let id = format!("muse-{}", uuid::Uuid::new_v4().simple());
        let text = |key: &str| call[key].as_str().unwrap_or_default();
        let tool = text("tool").to_owned();
        let path = match (tool.as_str(), call["path"].as_str()) {
            ("read" | "list" | "edit" | "write", Some(path)) => match muse::real(cwd, path) { Ok(path) => Some(path), Err(e) => return Some(Err(e)) },
            _ => None,
        };
        let shown = muse::step(&id, call, path.as_deref());
        self.both(&shown);
        let mut own: Vec<PathBuf> = folders(about).into_iter().map(PathBuf::from).collect();
        own.push(cwd.to_owned());
        let wish = wish(about["mode"].as_str().unwrap_or(DEFAULT), &tool, text("command"), path.as_deref(), &own);
        let result = match wish {
            Wish::Free => Ok(()),
            Wish::Never => Err("The user chose the read-only mode, so nothing may be changed or run.".to_owned()),
            Wish::Ask(key, _) if self.live.allowed.lock().unwrap().contains(&key) => Ok(()),
            Wish::Ask(key, title) => match self.ask(&shown, &title).await?.as_deref() {
                Some("accept") => Ok(()),
                Some("acceptForSession") => {
                    self.live.allowed.lock().unwrap().insert(key);
                    Ok(())
                }
                // No option means that the user stopped the agent.
                None => return None,
                _ => Err("The user did not allow this.".to_owned()),
            },
        };
        let mut exit = None;
        let result = match result {
            Err(e) => Err(e),
            Ok(()) if tool == "run" => {
                let (out, code) = self.run(cwd, &id, text("command")).await?;
                exit = Some(code);
                out
            }
            Ok(()) => {
                let files = if tool == "search" { crate::workspace::list_files(cwd.to_owned()).await.unwrap_or_default() } else { Vec::new() };
                let (call, cwd, path) = (call.clone(), cwd.to_owned(), path.clone().unwrap_or_default());
                tauri::async_runtime::spawn_blocking(move || files_step(&call, &cwd, &path, &files)).await.unwrap_or_else(|e| Err(e.to_string()))
            }
        };
        let mut over = json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": if result.is_ok() { "completed" } else { "failed" } });
        let said = match &result { Ok(text) | Err(text) => text };
        if result.is_err() || !matches!(tool.as_str(), "edit" | "write") {
            over["content"] = json!([{ "type": "content", "content": { "type": "text", "text": said } }]);
        }
        if let Some(code) = exit {
            over["_meta"] = json!({ "terminal_exit": { "terminal_id": id, "exit_code": code, "signal": null } });
        }
        self.both(&over);
        Some(result)
    }

    /// The outer `None` means stopped.
    async fn ask(&mut self, step: &Value, title: &str) -> Option<Option<String>> {
        let key = format!("ask-{}", uuid::Uuid::new_v4().simple());
        let (tx, rx) = oneshot::channel();
        self.live.asks.lock().unwrap().insert(key.clone(), tx);
        let mut call = step.clone();
        call["title"] = title.into();
        let options = json!([
            { "optionId": "accept", "name": "Allow once", "kind": "allow_once" },
            { "optionId": "acceptForSession", "name": "Allow for this session", "kind": "allow_always" },
            { "optionId": "decline", "name": "Deny", "kind": "reject_once" },
        ]);
        let _ = self.app.emit("permission", json!({ "id": key, "params": { "sessionId": named(self.id), "toolCall": call, "options": options } }));
        tokio::select! {
            option = rx => Some(option.ok().flatten()),
            _ = self.stopped.changed() => {
                self.live.asks.lock().unwrap().remove(&key);
                let _ = self.app.emit("notice", json!({ "name": "claude/ask_canceled", "params": { "sessionId": named(self.id), "id": key } }));
                None
            }
        }
    }

    /// Runs a command until it ends, for at most ten minutes. `None` when the user stopped it.
    async fn run(&mut self, cwd: &Path, id: &str, text: &str) -> Option<(Result<String, String>, Value)> {
        let Some(bash) = shells::bash() else { return Some((Err("Git for Windows is not installed, so there is no bash to run commands.".into()), Value::Null)) };
        let mut command = tokio::process::Command::new(bash);
        // Windows programs write in the code page of their console, which is a hidden one of their own here.
        command.args(["-c", &format!("{}exec 2>&1\n{text}", if cfg!(windows) { "chcp.com 65001 >/dev/null 2>&1\n" } else { "" })]).current_dir(cwd);
        command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = match command.spawn() { Ok(child) => child, Err(e) => return Some((Err(format!("It could not be started: {e}")), Value::Null)) };
        tied::tie(&child);
        let pid = child.id().unwrap_or_default();
        let mut pipe = child.stdout.take().expect("piped");
        let (mut out, mut part) = (Vec::new(), vec![0; 16 * 1024]);
        let limit = tokio::time::sleep(Duration::from_secs(600));
        tokio::pin!(limit);
        let mut last = Instant::now();
        let mut open = true;
        let status = loop {
            tokio::select! {
                read = pipe.read(&mut part), if open => match read {
                    Ok(n @ 1..) => {
                        out.extend_from_slice(&part[..n]);
                        if out.len() > 4_000_000 { let extra = out.len() - 2_000_000; out.drain(..extra); }
                        if last.elapsed() > Duration::from_secs(1) {
                            last = Instant::now();
                            self.show(&json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "in_progress", "content": [{ "type": "content", "content": { "type": "text", "text": ending(&out, 12_000) } }], "_meta": { "cognition.ai/terminalPreview": true } }));
                        }
                    }
                    _ => open = false,
                },
                // A program it left running can hold the pipe open for ever.
                status = child.wait() => {
                    while open {
                        match tokio::time::timeout(Duration::from_millis(500), pipe.read(&mut part)).await {
                            Ok(Ok(n @ 1..)) => out.extend_from_slice(&part[..n]),
                            _ => break,
                        }
                    }
                    break status.ok().and_then(|status| status.code());
                }
                () = &mut limit => {
                    devserver::kill(pid, None).await;
                    return Some((Err(format!("{}\nIt was stopped after 10 minutes.", ending(&out, MOST))), Value::Null));
                }
                _ = self.stopped.changed() => {
                    devserver::kill(pid, None).await;
                    self.both(&json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "failed", "content": [{ "type": "content", "content": { "type": "text", "text": ending(&out, MOST) } }] }));
                    return None;
                }
            }
        };
        let mut said = ending(&out, MOST);
        if status != Some(0) {
            said = format!("{}\nExited with code {}", said.trim_end(), status.map_or("unknown".to_owned(), |code| code.to_string())).trim_start().to_owned();
        }
        Some((Ok(if said.trim().is_empty() { "[No output]".into() } else { said }), json!(status)))
    }
}

/// The end of an output, where the outcome is.
fn ending(out: &[u8], most: usize) -> String {
    let text = String::from_utf8_lossy(out);
    if text.len() <= most {
        return text.into_owned();
    }
    let mut from = text.len() - most;
    while !text.is_char_boundary(from) {
        from += 1;
    }
    format!("[The beginning was cut off.]\n{}", &text[from..])
}

fn files_step(call: &Value, cwd: &Path, path: &Path, files: &[String]) -> Result<String, String> {
    match call["tool"].as_str().unwrap_or_default() {
        "read" => muse::show(path, call["from"].as_u64().unwrap_or(1) as usize),
        "list" => muse::list(path),
        "search" => Ok(muse::search(cwd, files, call["path"].as_str().unwrap_or_default(), call["text"].as_str().unwrap_or_default())),
        "edit" => muse::save(path, &muse::edited(path, call)?).map(|()| "Changed.".into()),
        _ => muse::save(path, call["text"].as_str().unwrap_or_default()).map(|()| "Saved.".into()),
    }
}

#[derive(Debug, PartialEq)]
enum Wish {
    Free,
    Never,
    /// What "for this session" would allow, and the question.
    Ask(String, String),
}

/// Whether a step needs the user. Everything Muse reads leaves this computer, so files with secrets are asked about too.
fn wish(mode: &str, tool: &str, command: &str, path: Option<&Path>, own: &[PathBuf]) -> Wish {
    let changes = matches!(tool, "edit" | "write");
    if mode == "plan" && (changes || tool == "run") {
        return Wish::Never;
    }
    if mode == BYPASS || tool == "search" {
        return Wish::Free;
    }
    if tool == "run" {
        return Wish::Ask(format!("run {command}"), format!("run {}", command.split_whitespace().next().unwrap_or("a command")));
    }
    let Some(path) = path else { return Wish::Free };
    let name = path.to_string_lossy().trim_start_matches(r"\\?\").to_owned();
    let (inside, secret) = (muse::within(path, own), muse::secret(path));
    let (verb, special) = if changes { ("change", !inside || secret || muse::delicate(path)) } else { ("send to Muse", !inside || (secret && tool == "read")) };
    if special {
        return Wish::Ask(format!("{verb} {name}"), format!("{verb} {name}"));
    }
    if changes && mode != "acceptEdits" { Wish::Ask("change files".into(), format!("change {name}")) } else { Wish::Free }
}

/// The first message of a chat: how to work here, then what the user wants.
fn opening(cwd: &Path, text: &str) -> String {
    let notes = ["AGENTS.md", "CLAUDE.md"].iter().find_map(|name| std::fs::read_to_string(cwd.join(name)).ok()).filter(|notes| !notes.trim().is_empty());
    let notes = notes.map(|notes| format!("\n\nInstructions of this project:\n{}", muse::cut(notes.trim(), 8000))).unwrap_or_default();
    let name = cwd.file_name().unwrap_or_default().to_string_lossy();
    format!("{GUIDE}\n\nThe project folder is called “{name}”. The computer runs {}.{notes}\n\nThe user's message:\n{text}", if cfg!(windows) { "Windows" } else { "Linux" })
}

fn input(blocks: &[Value]) -> String {
    let mut out: Vec<_> = blocks.iter().filter_map(|b| b["text"].as_str()).map(str::to_owned).collect();
    let files: Vec<_> = blocks.iter().filter(|b| b["type"] == "resource_link").map(|b| path(b["uri"].as_str().unwrap_or_default())).collect();
    if !files.is_empty() {
        out.push(format!("Files mentioned above:\n{}", files.join("\n")));
    }
    out.join("\n")
}

fn options(about: &Value) -> Value {
    let choice = |value: &str, name: &str, description: &str| json!({ "value": value, "name": name, "description": description });
    json!([
        { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": about["mode"].as_str().unwrap_or(DEFAULT), "options": [
            choice(DEFAULT, "Ask", "Reads the project by itself, asks before changing files and running commands"),
            choice("acceptEdits", "Accept edits", "Also changes files in the project by itself, asks before running commands"),
            choice("plan", "Read only", "Looks around and answers, changes nothing"),
            choice(BYPASS, "Bypass permissions", "Runs everything without asking"),
        ] },
        { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": "muse", "options": [choice("muse", "Muse", "What your muse.ai plan uses")] },
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_decide_what_is_asked() {
        let room = tempfile::tempdir().unwrap();
        let own = [room.path().to_owned()];
        let path = |name: &str| muse::real(room.path(), name).unwrap();
        let asks = |mode: &str, tool: &str, name: &str| match wish(mode, tool, "ls", Some(&path(name)).map(PathBuf::as_path), &own) { Wish::Ask(..) => "ask", Wish::Free => "free", Wish::Never => "never" };
        assert_eq!((asks(DEFAULT, "read", "a.js"), asks(DEFAULT, "edit", "a.js"), asks("acceptEdits", "edit", "a.js"), asks("plan", "write", "a.js")), ("free", "ask", "free", "never"));
        assert_eq!((asks(DEFAULT, "read", ".env"), asks(DEFAULT, "read", "../x.txt"), asks("acceptEdits", "write", "../x.txt"), asks("acceptEdits", "write", ".git/config")), ("ask", "ask", "ask", "ask"));
        assert_eq!((asks("acceptEdits", "run", "."), asks("plan", "run", "."), asks(BYPASS, "run", "."), asks(BYPASS, "read", ".env")), ("ask", "never", "free", "free"));
        // One allowed command does not allow another.
        assert_ne!(wish(DEFAULT, "run", "ls", None, &own), wish(DEFAULT, "run", "ls; rm x", None, &own));
    }

    #[test]
    fn the_first_message_explains_the_work() {
        let room = tempfile::tempdir().unwrap();
        std::fs::write(room.path().join("AGENTS.md"), "Use tabs.").unwrap();
        let text = opening(room.path(), "fix it");
        assert!(text.contains("```tool") && text.contains("Use tabs.") && text.ends_with("The user's message:\nfix it"));
        assert_eq!(input(&[json!({ "type": "text", "text": "look" }), json!({ "type": "resource_link", "uri": "file:///D:/a%20b.txt" })]), "look\nFiles mentioned above:\nD:/a b.txt");
    }

    #[test]
    fn the_end_of_an_output_is_kept() {
        assert_eq!(ending("aé".as_bytes(), 1), "[The beginning was cut off.]\n");
        assert!(ending(&vec![b'x'; 50], 10).ends_with("xxxxxxxxxx"));
    }
}
