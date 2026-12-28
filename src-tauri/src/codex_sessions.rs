//! Codex sessions: one app server of the Codex CLI for all of them, with the app's own record of each conversation.
//! In the interface their IDs carry a prefix, so every command knows which agent is meant.

use crate::claude_sessions::{Reply, folders, path, rewound, steps};
use crate::codex::{Translator, answers, form, permission, permitted};
use acp::Event;
use claude::store::Store;
use claude::translate::Out;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Child;
use tokio::sync::{mpsc, oneshot};

const PREFIX: &str = "codex:";
const DEFAULT: &str = "default";
const GONE: &str = "Codex stopped before answering";

type Answer = Result<Value, String>;
type Turn = oneshot::Sender<Result<String, String>>;

pub fn own(session: &str) -> Option<&str> {
    session.strip_prefix(PREFIX)
}

pub fn named(id: &str) -> String {
    format!("{PREFIX}{id}")
}

/// A session whose thread is open in the running server.
struct Open {
    talk: Translator,
    thread: String,
    turn: Option<String>,
    waiting: Vec<Turn>,
    /// A side question of this session: what it answered goes nowhere else.
    aside: Option<String>,
}

#[derive(Default)]
struct State {
    next: u64,
    closed: bool,
    calls: HashMap<u64, oneshot::Sender<Answer>>,
    /// By session.
    open: HashMap<String, Open>,
    /// Threads to sessions; `true` for those of subagents.
    threads: HashMap<String, (String, bool)>,
    /// Requests of Codex the user has not answered: its ID, method and parameters.
    asks: HashMap<String, (Value, String, Value)>,
}

/// The connection to a running app server.
struct Server {
    out: mpsc::UnboundedSender<String>,
    state: Arc<Mutex<State>>,
    models: Value,
    child: tokio::sync::Mutex<Child>,
}

impl Server {
    async fn start(app: &AppHandle, store: Store) -> Result<Self, String> {
        let program = program().ok_or("Codex is not installed. Install the Codex app or run `npm install -g @openai/codex`, then try again.")?;
        let mut command = tokio::process::Command::new(&program);
        command.arg("app-server").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command.spawn().map_err(|e| format!("Could not start Codex ({}): {e}", program.display()))?;
        crate::tied::tie(&child);
        crate::machine::agent(&child, "codex");
        let (mut stdin, stdout) = (child.stdin.take().expect("piped"), child.stdout.take().expect("piped"));
        let (out, mut lines) = mpsc::unbounded_channel::<String>();
        tauri::async_runtime::spawn(async move {
            while let Some(line) = lines.recv().await {
                if stdin.write_all(format!("{line}\n").as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });
        let state = Arc::<Mutex<State>>::default();
        tauri::async_runtime::spawn({
            let (state, app, out) = (state.clone(), app.clone(), out.clone());
            async move {
                let mut reader = BufReader::new(stdout);
                let mut line = Vec::new();
                while matches!(reader.read_until(b'\n', &mut line).await, Ok(n) if n > 0) {
                    if let Ok(message) = serde_json::from_slice(&line) {
                        receive(&app, &store, &state, &out, message);
                    }
                    line.clear();
                }
                let (calls, open) = {
                    let mut state = state.lock().unwrap();
                    state.closed = true;
                    (std::mem::take(&mut state.calls), std::mem::take(&mut state.open))
                };
                for id in open.keys() {
                    let _ = app.emit("closed", named(id));
                }
                calls.into_values().for_each(|tx| drop(tx.send(Err(GONE.into()))));
                open.into_values().flat_map(|open| open.waiting).for_each(|tx| drop(tx.send(Err(GONE.into()))));
            }
        });
        let server = Server { out, state, models: Value::Null, child: tokio::sync::Mutex::new(child) };
        let hello = json!({ "clientInfo": { "name": "all_in_one_code", "title": "All in One Code", "version": env!("CARGO_PKG_VERSION") }, "capabilities": { "experimentalApi": true } });
        tokio::time::timeout(Duration::from_secs(30), server.call("initialize", hello)).await.map_err(|_| "Codex did not answer within 30 seconds".to_owned())??;
        let _ = server.out.send(json!({ "method": "initialized" }).to_string());
        let models = server.call("model/list", json!({})).await?["data"].take();
        Ok(Server { models, ..server })
    }

    async fn call(&self, method: &str, params: Value) -> Answer {
        let (tx, rx) = oneshot::channel();
        {
            let mut state = self.state.lock().unwrap();
            if state.closed {
                return Err(GONE.into());
            }
            state.next += 1;
            let id = state.next;
            state.calls.insert(id, tx);
            let _ = self.out.send(json!({ "id": id, "method": method, "params": params }).to_string());
        }
        rx.await.unwrap_or_else(|_| Err(GONE.into()))
    }

    fn closed(&self) -> bool {
        self.state.lock().unwrap().closed
    }
}

fn receive(app: &AppHandle, store: &Store, state: &Mutex<State>, out: &mpsc::UnboundedSender<String>, mut message: Value) {
    let method = message["method"].as_str().map(str::to_owned);
    let params = message["params"].take();
    let Some(method) = method else {
        let waiter = message["id"].as_u64().and_then(|id| state.lock().unwrap().calls.remove(&id));
        if let Some(tx) = waiter {
            let _ = tx.send(match message["error"]["message"].as_str() {
                Some(error) => Err(error.to_owned()),
                None => Ok(message["result"].take()),
            });
        }
        return;
    };
    let id = message.get("id").cloned();
    if method == "account/rateLimits/updated" {
        let _ = app.emit("notice", json!({ "name": "codex/limits", "params": params }));
        return;
    }
    let mut state = state.lock().unwrap();
    let thread = params["threadId"].as_str().unwrap_or_default();
    let Some((session, child)) = state.threads.get(thread).cloned() else {
        // Nobody can answer for a thread that is not shown.
        if let Some(id) = id {
            let _ = out.send(json!({ "id": id, "error": { "code": -32601, "message": "Not supported" } }).to_string());
        }
        return;
    };
    let name = named(&session);
    if let Some(id) = id {
        let shown = permission(&method, &params);
        let key = format!("codex-{id}");
        let event = if !shown.is_null() {
            Some(("permission", json!({ "id": key, "params": { "sessionId": name, "toolCall": shown["toolCall"], "options": shown["options"] } })))
        } else if method == "item/tool/requestUserInput" {
            Some(("question", json!({ "id": key, "params": { "mode": "form", "sessionId": name, "message": "", "requestedSchema": form(&params) } })))
        } else if method == "mcpServer/elicitation/request" && params["mode"] == "form" {
            Some(("question", json!({ "id": key, "params": { "mode": "form", "sessionId": name, "message": params["message"], "requestedSchema": params["requestedSchema"] } })))
        } else {
            None
        };
        match event {
            Some((event, payload)) => {
                state.asks.insert(key, (id, method, params));
                drop(state);
                let _ = app.emit(event, payload);
            }
            None => drop(out.send(json!({ "id": id, "error": { "code": -32601, "message": "Not supported" } }).to_string())),
        }
        return;
    }
    if method == "serverRequest/resolved" {
        let key = format!("codex-{}", params["requestId"]);
        if state.asks.remove(&key).is_some() {
            drop(state);
            let _ = app.emit("notice", json!({ "name": "claude/ask_canceled", "params": { "sessionId": name, "id": key } }));
        }
        return;
    }
    let thread = thread.to_owned();
    let Some(open) = state.open.get_mut(&session) else { return };
    // The answer to a side question is only collected.
    if let Some(aside) = open.aside.as_mut().filter(|_| !child) {
        if method == "item/completed" && params["item"]["type"] == "agentMessage" {
            aside.push_str(params["item"]["text"].as_str().unwrap_or_default());
        }
    }
    if method == "turn/started" && !child {
        open.turn = params["turn"]["id"].as_str().map(str::to_owned);
    }
    let outs = open.talk.feed(&method, &params, child.then_some(thread.as_str()));
    let mut done = Vec::new();
    let mut kids = Vec::new();
    let mut keep = Vec::new();
    let mut tell = Vec::new();
    let silent = open.aside.is_some();
    for one in outs {
        match one {
            Out::Event(Event::Update(params)) => {
                // From now on, news from this thread belongs to a subagent of this session.
                if let Some(kid) = params["update"]["_meta"]["cognition.ai/subagent_started"]["agentId"].as_str() {
                    kids.push(kid.to_owned());
                }
                tell.push(("update", params));
            }
            Out::Event(Event::Notice { name, params }) => tell.push(("notice", json!({ "name": format!("claude/{name}"), "params": params }))),
            Out::Event(_) => {}
            Out::Record(update) => keep.push(update),
            Out::Done(result) => {
                open.turn = None;
                done.extend(std::mem::take(&mut open.waiting).into_iter().map(|tx| (tx, result.clone())));
            }
        }
    }
    for kid in kids {
        state.threads.insert(kid, (session.clone(), true));
    }
    drop(state);
    if !silent {
        if !keep.is_empty() {
            if let Err(e) = store.append_all(&session, &keep) {
                eprintln!("{e}");
            }
        }
        for (event, payload) in tell {
            let _ = app.emit(event, payload);
        }
    }
    for (tx, result) in done {
        let _ = tx.send(result);
    }
}

/// `AIO_CODEX`, then PATH, then where its installer puts it, then the copy the Codex app keeps for other programs.
pub fn program() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("AIO_CODEX") {
        return Some(path.into());
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    let found = std::env::split_paths(&path).flat_map(|dir| ["codex.exe", "codex.cmd"].map(|name| dir.join(name))).find(|path| path.is_file());
    // This process still has the PATH from before the installer ran.
    let installed = || Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Programs/OpenAI/Codex/bin/codex.exe")).filter(|path| path.is_file());
    found.or_else(installed).or_else(|| {
        let folder = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("OpenAI/Codex/bin");
        let copies = std::fs::read_dir(folder).ok()?.flatten().map(|entry| entry.path().join("codex.exe")).filter(|path| path.is_file());
        copies.max_by_key(|path| path.metadata().and_then(|about| about.modified()).ok())
    })
}

#[derive(Default)]
pub struct Codex {
    server: tokio::sync::Mutex<Option<Arc<Server>>>,
    store: OnceLock<Store>,
    made: Mutex<HashSet<String>>,
    /// Held while a message is handed over, so that two of them cannot start a turn each.
    sending: tokio::sync::Mutex<()>,
}

impl Codex {
    fn store(&self, app: &AppHandle) -> Result<&Store, String> {
        if let Some(store) = self.store.get() {
            return Ok(store);
        }
        let store = Store::open(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("codex-sessions"))?;
        Ok(self.store.get_or_init(|| store))
    }

    fn change(&self, app: &AppHandle, id: &str, edit: impl FnOnce(&mut Value)) -> Result<Value, String> {
        self.store(app)?.change(id, edit)
    }

    async fn server(&self, app: &AppHandle) -> Result<Arc<Server>, String> {
        let mut server = self.server.lock().await;
        if let Some(server) = server.as_ref().filter(|server| !server.closed()) {
            return Ok(server.clone());
        }
        let new = Arc::new(Server::start(app, self.store(app)?.clone()).await?);
        *server = Some(new.clone());
        Ok(new)
    }

    async fn running(&self) -> Option<Arc<Server>> {
        self.server.lock().await.clone().filter(|server| !server.closed())
    }

    /// The server with this session's thread open in it.
    async fn ensure(&self, app: &AppHandle, id: &str) -> Result<Arc<Server>, String> {
        let server = self.server(app).await?;
        if server.state.lock().unwrap().open.contains_key(id) {
            return Ok(server);
        }
        let about = self.store(app)?.about(id)?;
        let mut params = choices(&about);
        params["cwd"] = about["cwd"].clone();
        params["sandbox"] = sandbox(&about).into();
        params["config"] = crate::servers::for_codex(app, about["cwd"].as_str().unwrap_or_default(), &named(id), about["helper"] == true).await;
        let answer = match about["thread"].as_str() {
            Some(thread) => {
                let mut old = params.clone();
                old["threadId"] = thread.into();
                old["excludeTurns"] = true.into();
                match server.call("thread/resume", old).await {
                    // Codex does not store a thread that never received a message.
                    Err(_) if about["started"] != true => server.call("thread/start", params).await?,
                    other => other?,
                }
            }
            None => server.call("thread/start", params).await?,
        };
        let thread = answer["thread"]["id"].as_str().ok_or("Codex did not open a conversation")?.to_owned();
        self.change(app, id, |about| about["thread"] = thread.clone().into())?;
        let mut state = server.state.lock().unwrap();
        state.threads.insert(thread.clone(), (id.to_owned(), false));
        state.open.entry(id.to_owned()).or_insert_with(|| Open { talk: Translator::new(named(id)), thread, turn: None, waiting: Vec::new(), aside: None });
        drop(state);
        Ok(server)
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

    /// The app's own records: every used session with its updates.
    pub fn written(&self, app: &AppHandle) -> Result<Vec<(String, Vec<Value>)>, String> {
        let store = self.store(app)?;
        Ok(store.list().iter().filter_map(|about| about["id"].as_str()).filter_map(|id| Some((id.to_owned(), store.read(id).ok()?))).collect())
    }

    pub async fn create(&self, app: &AppHandle, cwd: &str, title: &str, folders: Vec<String>, helper: bool) -> Answer {
        if crate::place::Place::of(cwd).remote() {
            return Err("Codex only works in projects on this computer for now.".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.made.lock().unwrap().insert(id.clone());
        let about = json!({ "cwd": cwd, "title": title, "folders": folders, "model": DEFAULT, "effort": DEFAULT, "mode": DEFAULT, "started": false, "helper": helper });
        self.store(app)?.describe(&id, about.clone())?;
        match self.ensure(app, &id).await {
            Ok(server) => Ok(json!({ "sessionId": named(&id), "configOptions": options(&about, &server.models) })),
            Err(e) => {
                let _ = self.store(app)?.delete(&id);
                Err(e)
            }
        }
    }

    pub async fn load(&self, app: &AppHandle, id: &str) -> Answer {
        for update in self.history(app, id)? {
            let _ = app.emit("update", json!({ "sessionId": named(id), "update": update }));
        }
        let server = self.ensure(app, id).await?;
        self.tell_steps(app, id);
        Ok(json!({ "configOptions": options(&self.store(app)?.about(id)?, &server.models) }))
    }

    pub async fn reopen(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(Vec<Value>, Value), String> {
        self.set_folders(app, id, list)?;
        let server = self.ensure(app, id).await?;
        self.tell_steps(app, id);
        Ok((self.history(app, id)?, json!({ "configOptions": options(&self.store(app)?.about(id)?, &server.models) })))
    }

    pub fn history(&self, app: &AppHandle, id: &str) -> Result<Vec<Value>, String> {
        Ok(rewound(self.store(app)?.read(id)?))
    }

    pub fn keep(&self, app: &AppHandle, id: &str) -> Result<(), String> {
        self.change(app, id, |about| about["started"] = true.into()).map(drop)
    }

    fn tell_steps(&self, app: &AppHandle, id: &str) {
        let Ok(history) = self.history(app, id) else { return };
        let steps: Vec<_> = steps(&history).iter().enumerate().map(|(i, step)| json!({ "stepId": step.id, "stepNumber": i + 1, "summary": step.summary })).collect();
        let _ = app.emit("notice", json!({ "name": "revert/stepsUpdated", "params": { "sessionId": named(id), "steps": steps } }));
    }

    /// `note`: the first block is a handover note, which Codex rather gets as earlier messages.
    pub async fn prompt(&self, app: &AppHandle, id: &str, blocks: &[Value], note: Option<&crate::combined::Due>) -> Answer {
        let sending = self.sending.lock().await;
        let server = self.ensure(app, id).await?;
        let store = self.store(app)?;
        let mark = uuid::Uuid::new_v4().to_string();
        store.append_all(id, &crate::handoff::said(blocks, &mark))?;
        let about = self.change(app, id, |about| {
            if about["title"].as_str().is_none_or(str::is_empty) {
                let text = blocks.iter().find_map(|b| b["text"].as_str()).unwrap_or("Attachment");
                about["title"] = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect::<String>().into();
            }
            about["started"] = true.into();
        })?;
        self.tell_steps(app, id);
        let (tx, rx) = oneshot::channel();
        let mut tx = Some(tx);
        let mut patience = 200;
        // A turn that was only just asked for has no ID yet. Without waiting for it, two would run at once.
        let (thread, turn) = loop {
            {
                let mut state = server.state.lock().unwrap();
                let open = state.open.get_mut(id).ok_or(GONE)?;
                if open.waiting.is_empty() || open.turn.is_some() || patience == 0 {
                    open.waiting.extend(tx.take());
                    break (open.thread.clone(), open.turn.clone());
                }
            }
            patience -= 1;
            tokio::time::sleep(Duration::from_millis(50)).await;
        };
        let mut blocks = blocks;
        if let Some(note) = note.filter(|note| turn.is_none() && !note.messages.is_empty()) {
            // After a failure the message is sent again, but not what already is in its history.
            let mut knows = about["told"] == note.id.as_str();
            if !knows && server.call("thread/inject_items", json!({ "threadId": thread, "items": note.messages })).await.is_ok() {
                self.change(app, id, |about| about["told"] = note.id.clone().into())?;
                knows = true;
            }
            if knows {
                blocks = &blocks[1..];
            }
        }
        let input = input(blocks);
        if blocks.len() == 1 && blocks[0]["text"] == "/compact" && turn.is_none() {
            if let Err(e) = server.call("thread/compact/start", json!({ "threadId": thread })).await {
                if let Some(open) = server.state.lock().unwrap().open.get_mut(id) {
                    open.waiting.pop();
                }
                return Err(explain(e));
            }
            drop(sending);
            let reason = rx.await.unwrap_or_else(|_| Err(GONE.into())).map_err(explain)?;
            return Ok(json!({ "stopReason": reason }));
        }
        // A message during a turn becomes part of it. When the turn has just ended, it starts the next one.
        let steered = match turn {
            Some(turn) => server.call("turn/steer", json!({ "threadId": thread, "expectedTurnId": turn, "clientUserMessageId": mark, "input": input })).await.is_ok(),
            None => false,
        };
        if !steered {
            let mut params = choices(&about);
            params["threadId"] = thread.into();
            params["clientUserMessageId"] = mark.into();
            params["input"] = input;
            params["sandboxPolicy"] = policy(&about);
            if let Some(effort) = about["effort"].as_str().filter(|effort| *effort != DEFAULT) {
                params["effort"] = effort.into();
            }
            // Without this, its thinking arrives empty.
            params["summary"] = "auto".into();
            match server.call("turn/start", params).await {
                Ok(answer) => {
                    if let Some(open) = server.state.lock().unwrap().open.get_mut(id).filter(|open| !open.waiting.is_empty()) {
                        open.turn = answer["turn"]["id"].as_str().map(str::to_owned);
                    }
                }
                Err(e) => {
                    if let Some(open) = server.state.lock().unwrap().open.get_mut(id) {
                        open.waiting.pop();
                    }
                    return Err(explain(e));
                }
            }
        }
        drop(sending);
        let reason = rx.await.unwrap_or_else(|_| Err(GONE.into())).map_err(explain)?;
        self.tell_steps(app, id);
        Ok(json!({ "stopReason": reason }))
    }

    pub async fn interrupt(&self, id: &str) -> Result<(), String> {
        let Some(server) = self.running().await else { return Ok(()) };
        let now = server.state.lock().unwrap().open.get(id).and_then(|open| Some((open.thread.clone(), open.turn.clone()?)));
        match now {
            Some((thread, turn)) => server.call("turn/interrupt", json!({ "threadId": thread, "turnId": turn })).await.map(drop),
            None => Ok(()),
        }
    }

    pub async fn answer(&self, ask: &str, reply: Reply) -> Result<(), String> {
        let server = self.running().await.ok_or("Codex is not running")?;
        let Some((id, method, params)) = server.state.lock().unwrap().asks.remove(ask) else { return Ok(()) };
        let result = match reply {
            Reply::Permission { option, .. } => permitted(&method, &params, option.as_deref()),
            Reply::Question(answer) if method == "mcpServer/elicitation/request" => json!({ "action": answer["action"], "content": answer["content"], "_meta": null }),
            Reply::Question(answer) => answers(&params, &answer),
        };
        let _ = server.out.send(json!({ "id": id, "result": result }).to_string());
        Ok(())
    }

    pub async fn set_option(&self, app: &AppHandle, id: &str, option: &str, value: &str) -> Answer {
        let server = self.ensure(app, id).await?;
        let key = match option { "model" => "model", "thought_level" => "effort", "mode" => "mode", _ => return Err(format!("Unknown option: {option}")) };
        // They go with the next message.
        let about = self.change(app, id, |about| about[key] = value.into())?;
        Ok(json!({ "configOptions": options(&about, &server.models) }))
    }

    pub fn set_folders(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(), String> {
        self.change(app, id, |about| about["folders"] = list.into()).map(drop)
    }

    pub async fn rename(&self, app: &AppHandle, id: &str, title: &str) -> Answer {
        let about = self.change(app, id, |about| about["title"] = title.into())?;
        if let (Some(server), Some(thread)) = (self.running().await, about["thread"].as_str().filter(|_| about["started"] == true)) {
            server.call("thread/name/set", json!({ "threadId": thread, "name": title })).await?;
        }
        Ok(Value::Null)
    }

    /// Closes the thread, so that its processes stop. The next message opens it again.
    pub async fn close(&self, id: &str) {
        let Some(server) = self.running().await else { return };
        let open = server.state.lock().unwrap().open.remove(id);
        if let Some(open) = open {
            server.state.lock().unwrap().threads.retain(|_, (session, _)| session != id);
            if let Some(turn) = open.turn {
                let _ = server.call("turn/interrupt", json!({ "threadId": open.thread, "turnId": turn })).await;
            }
            let _ = server.call("thread/unsubscribe", json!({ "threadId": open.thread })).await;
        }
    }

    pub async fn delete(&self, app: &AppHandle, id: &str) -> Answer {
        self.close(id).await;
        let store = self.store(app)?;
        let about = store.about(id).unwrap_or_default();
        store.delete(id)?;
        let Some(thread) = about["thread"].as_str().filter(|_| about["started"] == true) else { return Ok(json!({})) };
        let left = self.server(app).await?.call("thread/delete", json!({ "threadId": thread })).await.err();
        Ok(json!({ "left": left }))
    }

    pub async fn stop(&self) {
        let server = self.server.lock().await.take();
        if let Some(server) = server {
            let _ = server.child.lock().await.kill().await;
        }
    }

    /// `preview`, `execute` or `forkFromStep`, answered the way Devin does. Codex only takes back the conversation.
    pub async fn revert(&self, app: &AppHandle, id: &str, action: &str, step: &str) -> Answer {
        let history = self.history(app, id)?;
        let found = steps(&history).into_iter().find(|s| s.id == step).ok_or("This message cannot be undone.")?;
        let end = history[found.at..].iter().position(|u| u["sessionUpdate"] == "turn_end").map(|i| found.at + i).ok_or("Wait until Codex is done.")?;
        let turn = history[end]["leaf"].as_str().ok_or("This message cannot be undone.")?;
        if action == "preview" {
            return Ok(json!({ "fileActions": [], "irreversibleWarnings": [{ "toolName": "Files", "description": "Codex keeps no copies of files, so changes to them stay" }], "conflicts": [] }));
        }
        let server = self.ensure(app, id).await?;
        let store = self.store(app)?;
        let about = store.about(id)?;
        if action == "execute" {
            server.call("thread/revert", json!({ "threadId": about["thread"], "beforeTurnId": turn })).await?;
            store.append(id, &json!({ "sessionUpdate": "rewind", "to": step }))?;
            return Ok(json!({ "outcomes": [] }));
        }
        let answer = server.call("thread/fork", json!({ "threadId": about["thread"], "lastTurnId": turn, "excludeTurns": true })).await?;
        let new = uuid::Uuid::new_v4().to_string();
        let mut about = about;
        about["thread"] = answer["thread"]["id"].clone();
        about["title"] = format!("{} (fork)", about["title"].as_str().unwrap_or_default()).into();
        if about["mode"] == BYPASS {
            about["mode"] = DEFAULT.into();
        }
        store.append_all(&new, &history[..=end])?;
        store.describe(&new, about)?;
        Ok(json!({ "forkedSessionId": named(&new) }))
    }

    /// The requests the interface sends to Claude, answered in the same shape.
    pub async fn control(&self, app: &AppHandle, id: &str, request: &Value) -> Answer {
        let server = self.ensure(app, id).await?;
        match request["subtype"].as_str() {
            Some("get_usage") => Ok(limits(&server.call("account/rateLimits/read", json!({})).await?["rateLimits"])),
            Some("get_context_usage") => {
                let (used, size) = server.state.lock().unwrap().open.get(id).map(|open| open.talk.usage).unwrap_or_default();
                Ok(json!({ "model": self.store(app)?.about(id)?["model"], "totalTokens": used, "maxTokens": size, "categories": [{ "name": "Conversation", "tokens": used, "kind": "used" }] }))
            }
            Some("mcp_status") => {
                let thread = server.state.lock().unwrap().open.get(id).map(|open| open.thread.clone());
                let list = server.call("mcpServerStatus/list", json!({ "threadId": thread })).await?;
                let one = |s: &Value| json!({ "name": s["name"], "status": if s["authStatus"] == "notLoggedIn" { "needs-auth" } else if s["toolsError"].is_string() { "failed" } else { "connected" }, "tools": s["tools"].as_object().into_iter().flatten().map(|(name, tool)| json!({ "name": name, "description": tool["description"] })).collect::<Vec<_>>(), "config": { "url": s["httpUrl"] } });
                Ok(json!({ "mcpServers": list["data"].as_array().into_iter().flatten().map(one).collect::<Vec<_>>() }))
            }
            Some("side_question") => self.aside(app, &server, id, request["question"].as_str().unwrap_or_default()).await,
            // A command cannot be stopped by itself from outside; a subagent is a conversation of its own.
            Some("stop_task") => {
                let thread = request["task_id"].as_str().unwrap_or_default();
                if !server.state.lock().unwrap().threads.get(thread).is_some_and(|(_, child)| *child) {
                    return Err("Codex has no way to stop this command. Ask it to, or stop the session.".into());
                }
                let turns = server.call("thread/read", json!({ "threadId": thread, "includeTurns": true })).await?;
                let turn = turns["thread"]["turns"].as_array().and_then(|all| all.last()).map(|turn| turn["id"].clone());
                server.call("turn/interrupt", json!({ "threadId": thread, "turnId": turn })).await
            }
            other => Err(format!("Codex does not support this here: {}", other.unwrap_or_default())),
        }
    }

    /// Asks a copy of the conversation, which may only read and is thrown away.
    async fn aside(&self, app: &AppHandle, server: &Server, id: &str, question: &str) -> Answer {
        let about = self.store(app)?.about(id)?;
        let answer = server.call("thread/fork", json!({ "threadId": about["thread"], "ephemeral": true, "excludeTurns": true, "sandbox": "read-only", "approvalPolicy": "never" })).await?;
        let thread = answer["thread"]["id"].as_str().ok_or("Codex did not open a side chat")?.to_owned();
        let key = format!("aside-{thread}");
        let (tx, rx) = oneshot::channel();
        {
            let mut state = server.state.lock().unwrap();
            state.threads.insert(thread.clone(), (key.clone(), false));
            state.open.insert(key.clone(), Open { talk: Translator::default(), thread: thread.clone(), turn: None, waiting: vec![tx], aside: Some(String::new()) });
        }
        let begun = server.call("turn/start", json!({ "threadId": thread, "effort": "low", "input": [{ "type": "text", "text": question, "text_elements": [] }] })).await;
        let ended = match begun { Ok(_) => rx.await.unwrap_or_else(|_| Err(GONE.into())), Err(e) => Err(e) };
        let open = {
            let mut state = server.state.lock().unwrap();
            state.threads.remove(&thread);
            state.open.remove(&key)
        };
        let _ = server.call("thread/unsubscribe", json!({ "threadId": thread })).await;
        ended.map_err(explain)?;
        Ok(json!({ "response": open.and_then(|open| open.aside).filter(|text| !text.is_empty()), "synthetic": false }))
    }

    /// Never contains a token.
    pub async fn account(&self, app: &AppHandle) -> Answer {
        let account = self.server(app).await?.call("account/read", json!({ "refreshToken": false })).await?["account"].take();
        Ok(json!({ "loggedIn": !account.is_null(), "authMethod": if account["type"] == "apiKey" { "key" } else { "claude.ai" }, "email": account["email"], "subscriptionType": account["planType"], "hasKey": false }))
    }
}

const BYPASS: &str = "bypassPermissions";

fn approval(about: &Value) -> &'static str {
    match about["mode"].as_str() { Some("ask") => "untrusted", Some(BYPASS) => "never", _ => "on-request" }
}

fn sandbox(about: &Value) -> &'static str {
    match about["mode"].as_str() { Some("plan") => "read-only", Some(BYPASS) => "danger-full-access", _ => "workspace-write" }
}

fn policy(about: &Value) -> Value {
    match sandbox(about) {
        "read-only" => json!({ "type": "readOnly", "networkAccess": false }),
        "danger-full-access" => json!({ "type": "dangerFullAccess" }),
        _ => json!({ "type": "workspaceWrite", "writableRoots": folders(about), "networkAccess": false, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false }),
    }
}

fn choices(about: &Value) -> Value {
    let mut out = json!({ "approvalPolicy": approval(about) });
    if let Some(model) = about["model"].as_str().filter(|model| *model != DEFAULT) {
        out["model"] = model.into();
    }
    out
}

/// ACP blocks as the input of a Codex turn. Linked files are named by path, and Codex reads them itself.
fn input(blocks: &[Value]) -> Value {
    let text = |text: String| json!({ "type": "text", "text": text, "text_elements": [] });
    let mut out: Vec<_> = blocks.iter().filter(|b| b["type"] != "resource_link").map(|b| match b["type"].as_str() {
        Some("image") => json!({ "type": "image", "url": format!("data:{};base64,{}", b["mimeType"].as_str().unwrap_or("image/png"), b["data"].as_str().unwrap_or_default()) }),
        _ => text(b["text"].as_str().unwrap_or_default().to_owned()),
    }).collect();
    let files: Vec<_> = blocks.iter().filter(|b| b["type"] == "resource_link").map(|b| path(b["uri"].as_str().unwrap_or_default())).collect();
    if !files.is_empty() {
        out.push(text(format!("Files mentioned above:\n{}", files.join("\n"))));
    }
    out.into()
}

/// Plan limits in the shape Claude reports them.
fn limits(rate: &Value) -> Value {
    let one = |key: &str| {
        let window = &rate[key];
        let long = window["windowDurationMins"].as_u64().unwrap_or_default() > 24 * 60;
        window["usedPercent"].is_number().then(|| json!({ "kind": if long { "weekly_all" } else { "session" }, "group": if long { "weekly" } else { "session" }, "percent": window["usedPercent"], "resets_at": window["resetsAt"].as_u64().map(|at| at * 1000) }))
    };
    let all: Vec<_> = ["primary", "secondary"].into_iter().filter_map(one).collect();
    json!({ "rate_limits": { "limits": all } })
}

fn explain(error: String) -> String {
    let lower = error.to_lowercase();
    if lower.contains("not logged in") || lower.contains("unauthorized") || lower.contains("401") {
        format!("{error}\nSign in by running `codex auth login` in a terminal, then try again.")
    } else {
        error
    }
}

fn options(about: &Value, models: &Value) -> Value {
    let choice = |value: &str, name: &str, description: &str| json!({ "value": value, "name": name, "description": description });
    let modes = [
        choice("ask", "Ask", "Asks before every command that is not known to be harmless"),
        choice(DEFAULT, "Auto", "Works in the project by itself, asks for anything outside of it"),
        choice("plan", "Read only", "Looks around and answers, asks before changing anything"),
        choice(BYPASS, "Bypass permissions", "Runs everything without asking"),
    ];
    let all: Vec<_> = models.as_array().into_iter().flatten().filter(|m| m["hidden"] != true).collect();
    let usual = all.iter().find(|m| m["isDefault"] == true).or(all.first()).and_then(|m| m["id"].as_str()).unwrap_or_default();
    let model = about["model"].as_str().filter(|model| *model != DEFAULT).unwrap_or(usual);
    let list: Vec<_> = all.iter().map(|m| json!({ "value": m["id"], "name": m["displayName"], "description": m["description"] })).collect();
    let mut levels = vec![choice(DEFAULT, "Default", "What Codex uses for this model")];
    let known = all.iter().find(|m| m["id"] == model);
    levels.extend(known.and_then(|m| m["supportedReasoningEfforts"].as_array()).into_iter().flatten().filter_map(|e| Some((e["reasoningEffort"].as_str()?, e["description"].as_str().unwrap_or_default()))).map(|(level, about)| {
        let name = if level == "xhigh" { "Extra high".to_owned() } else { level[..1].to_uppercase() + &level[1..] };
        choice(level, &name, about)
    }));
    let now = |key: &str| about[key].as_str().unwrap_or(DEFAULT).to_owned();
    json!([
        { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": now("mode"), "options": modes },
        { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": model, "options": list },
        { "id": "thought_level", "name": "Effort", "category": "thought_level", "type": "select", "currentValue": now("effort"), "options": levels },
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_decide_what_codex_may_do() {
        let with = |mode: &str| { let about = json!({ "mode": mode, "folders": ["D:\\x"] }); (approval(&about), policy(&about)["type"].clone()) };
        assert_eq!(with("default"), ("on-request", json!("workspaceWrite")));
        assert_eq!(with("ask"), ("untrusted", json!("workspaceWrite")));
        assert_eq!(with("plan"), ("on-request", json!("readOnly")));
        assert_eq!(with(BYPASS), ("never", json!("dangerFullAccess")));
        assert_eq!(with("something new").0, "on-request");
    }

    #[test]
    fn choices_follow_the_model() {
        let models = json!([{ "id": "big", "displayName": "Big", "isDefault": true, "supportedReasoningEfforts": [{ "reasoningEffort": "low" }, { "reasoningEffort": "xhigh" }] }, { "id": "small", "displayName": "Small" }]);
        let all = options(&json!({ "model": "default" }), &models);
        assert_eq!((&all[1]["currentValue"], all[2]["options"].as_array().unwrap().len()), (&json!("big"), 3));
        assert_eq!(options(&json!({ "model": "small" }), &models)[2]["options"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn pictures_and_files_go_along() {
        let sent = input(&[json!({ "type": "text", "text": "look" }), json!({ "type": "image", "mimeType": "image/png", "data": "AA" }), json!({ "type": "resource_link", "uri": "file:///D:/a%20b.txt" })]);
        assert_eq!((&sent[1]["url"], &sent[2]["text"]), (&json!("data:image/png;base64,AA"), &json!("Files mentioned above:\nD:/a b.txt")));
    }

    #[test]
    fn limits_look_like_those_of_claude() {
        let all = limits(&json!({ "primary": { "usedPercent": 9, "windowDurationMins": 300, "resetsAt": 5 }, "secondary": { "usedPercent": 1, "windowDurationMins": 10080, "resetsAt": null } }));
        assert_eq!(all["rate_limits"]["limits"][0], json!({ "kind": "session", "group": "session", "percent": 9, "resets_at": 5000 }));
        assert_eq!(all["rate_limits"]["limits"][1]["kind"], "weekly_all");
    }
}
