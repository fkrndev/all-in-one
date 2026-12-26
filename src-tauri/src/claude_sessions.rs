//! Claude sessions: one CLI process per session, with the app's own record of the conversation.
//! In the interface their IDs carry a prefix, so every command knows which agent is meant.

use acp::Event;
use claude::store::Store;
use crate::accounts;
use crate::place::Place;
use claude::{Claude, Options};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex;

const PREFIX: &str = "claude:";
const DEFAULT: &str = "default";

type Answer = Result<Value, String>;

/// The session's UUID when it belongs to Claude.
pub fn own(session: &str) -> Option<&str> {
    session.strip_prefix(PREFIX)
}

pub fn named(id: &str) -> String {
    format!("{PREFIX}{id}")
}

#[derive(Default)]
pub struct Sessions {
    running: Mutex<HashMap<String, Arc<Claude>>>,
    store: OnceLock<Store>,
    /// Sessions made since the app opened. Not used yet does not mean left over, so they are not cleaned up.
    made: std::sync::Mutex<HashSet<String>>,
    /// Ask Claude to guess the next message after each answer.
    pub suggest: AtomicBool,
    /// Whether the user is signed in with a subscription. Remembered, so the CLI is not asked for every session.
    own_login: Mutex<HashMap<Option<String>, bool>>,
    /// The added account new sessions use; none is the usual one.
    account: std::sync::Mutex<Option<String>>,
}

impl Sessions {
    fn store(&self, app: &AppHandle) -> Result<&Store, String> {
        if let Some(store) = self.store.get() {
            return Ok(store);
        }
        let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("sessions");
        let store = Store::open(folder)?;
        Ok(self.store.get_or_init(|| store))
    }

    fn change(&self, app: &AppHandle, id: &str, edit: impl FnOnce(&mut Value)) -> Result<Value, String> {
        self.store(app)?.change(id, edit)
    }

    /// The account according to the CLI. A subscription comes first; an API key in the environment is only used without one.
    pub async fn account(&self, app: &AppHandle, account: Option<&str>) -> Result<Value, String> {
        let folder = accounts::folder(app, account)?;
        let folder = folder.as_deref();
        let status = |own_login| async move {
            let text = crate::run_with(program(), &["auth", "status"], 30, &claude::unwanted(own_login), folder).await?;
            serde_json::from_str::<Value>(&text).map_err(|e| e.to_string())
        };
        let own = status(true).await;
        let signed_in = own.as_ref().is_ok_and(|account| account["loggedIn"] == true);
        self.own_login.lock().await.insert(account.map(str::to_owned), signed_in);
        // An added account never falls back to a key: that would be billed without the user expecting it.
        let has_key = account.is_none() && std::env::var_os("ANTHROPIC_API_KEY").is_some_and(|key| !key.is_empty());
        let mut account = if signed_in || !has_key { own? } else { status(false).await? };
        account["hasKey"] = has_key.into();
        Ok(account)
    }

    async fn uses_own_login(&self, app: &AppHandle, account: Option<&str>) -> bool {
        if account.is_some() {
            return true;
        }
        let known = self.own_login.lock().await.get(&None).copied();
        match known {
            Some(known) => known,
            None => {
                let _ = self.account(app, None).await;
                self.own_login.lock().await.get(&None).copied().unwrap_or(false)
            }
        }
    }

    pub fn use_account(&self, account: Option<String>) {
        *self.account.lock().unwrap() = account;
    }

    /// This conversation goes on with another account, from the next message on.
    pub async fn set_account(&self, app: &AppHandle, id: &str, account: Option<&str>) -> Result<(), String> {
        accounts::folder(app, account)?;
        self.change(app, id, |about| about["account"] = account.into())?;
        self.close(id).await;
        self.ensure(app, id).await.map(drop)
    }

    /// Every conversation of this account goes back to the usual one.
    pub async fn leave_account(&self, app: &AppHandle, account: &str) -> Result<(), String> {
        self.account.lock().unwrap().take_if(|now| now == account);
        for about in self.store(app)?.list().iter().filter(|about| about["account"] == account) {
            let id = about["id"].as_str().unwrap_or_default();
            self.close(id).await;
            self.change(app, id, |about| about["account"] = Value::Null)?;
        }
        Ok(())
    }

    async fn live(&self, id: &str) -> Option<Arc<Claude>> {
        self.running.lock().await.get(id).filter(|c| !c.client.is_closed()).cloned()
    }

    /// The live process of this session; started again when there is none or it has stopped.
    async fn ensure(&self, app: &AppHandle, id: &str) -> Result<Arc<Claude>, String> {
        let known = self.store(app)?.about(id)?;
        let place = Place::of(known["cwd"].as_str().unwrap_or_default());
        let account = known["account"].as_str().filter(|_| !place.remote());
        // The sign-in of this computer says nothing about another one.
        let own_login = place.remote() || self.uses_own_login(app, account).await;
        let mut running = self.running.lock().await;
        if let Some(claude) = running.get(id).filter(|c| !c.client.is_closed()) {
            return Ok(claude.clone());
        }
        let store = self.store(app)?.clone();
        let about = store.about(id)?;
        let choice = |key: &str| about[key].as_str().map(str::to_owned);
        let mut options = Options {
            id: choice("native").unwrap_or_else(|| id.to_owned()),
            resume: about["started"] == true && about["fresh"] != true,
            from: choice("from"),
            at: choice("at"),
            cwd: choice("cwd").unwrap_or_default().into(),
            folders: folders(&about),
            model: choice("model"),
            effort: choice("effort"),
            mode: choice("mode"),
            own_login,
            config: accounts::folder(app, account)?,
            remote: None,
            extra: crate::servers::for_claude(app, about["cwd"].as_str().unwrap_or_default(), &format!("{PREFIX}{id}"), about["helper"] == true).await,
        };
        if let Some(folder) = &options.config {
            accounts::prepare(app, folder)?;
        }
        if place.remote() {
            let program = std::env::var("AIO_REMOTE_CLAUDE").unwrap_or_else(|_| "claude".into());
            place.needs(&program, "Claude Code").await?;
            options.folders = options.folders.iter().map(|folder| place.inside(folder)).collect();
            let (cwd, place) = (options.cwd.to_string_lossy().into_owned(), place.clone());
            options.remote = Some(claude::Remote(Arc::new(move |args| {
                let argv: Vec<_> = std::iter::once(program.as_str()).chain(args.iter().map(String::as_str)).collect();
                place.command(&cwd, &argv, &[claude::CHECKPOINTING])
            })));
        }
        if self.suggest.load(Ordering::Relaxed) && about["helper"] != true {
            options.extra.push("--prompt-suggestions=true".into());
        }
        let claude = match start(app, &store, id, &options).await {
            // A first message that failed, for example without a sign-in, can leave Claude without a stored session.
            // The branch turns out to have been stored by the attempt before.
            Err(e) if options.from.is_some() && e.contains("already in use") => {
                (options.from, options.at, options.resume) = (None, None, true);
                start(app, &store, id, &options).await?
            }
            Err(e) if options.resume && options.from.is_none() && e.contains("No conversation found") => {
                options.resume = false;
                start(app, &store, id, &options).await?
            }
            other => other?,
        };
        let claude = Arc::new(claude);
        running.insert(id.to_owned(), claude.clone());
        drop(running);
        let _ = app.emit("notice", json!({ "name": "claude/account", "params": { "sessionId": format!("{PREFIX}{id}"), "account": account } }));
        let _ = app.emit("update", json!({ "sessionId": format!("{PREFIX}{id}"), "update": claude::translate::commands(&claude.hello["commands"]) }));
        Ok(claude)
    }

    pub fn list(&self, app: &AppHandle) -> Answer {
        let store = self.store(app)?;
        let (used, empty): (Vec<_>, Vec<_>) = store.list().into_iter().partition(|about| about["started"] == true && about["helper"] != true);
        // Sessions never used, for example because the app was closed, and helper sessions of the other agent that are done.
        for about in empty {
            let id = about["id"].as_str().unwrap_or_default();
            if self.made.lock().unwrap().contains(id) {
                continue;
            }
            if self.running.try_lock().is_ok_and(|running| !running.contains_key(id)) {
                let _ = store.delete(id);
            }
        }
        let shown = used.iter().map(|about| {
            json!({
                "sessionId": format!("{PREFIX}{}", about["id"].as_str().unwrap_or_default()),
                "cwd": about["cwd"], "title": about["title"], "updatedAt": about["updatedAt"], "additionalDirectories": about["folders"], "account": about["account"],
            })
        });
        Ok(shown.collect())
    }

    /// IDs of Claude conversations that already belong to this app.
    pub fn known(&self, app: &AppHandle) -> Result<HashSet<String>, String> {
        let used = self.store(app)?.list().into_iter().filter(|about| about["started"] == true);
        Ok(used.flat_map(|about| ["id", "native"].map(|key| about[key].as_str().map(str::to_owned))).flatten().collect())
    }

    /// The app's own records: every used session with its updates.
    pub fn written(&self, app: &AppHandle) -> Result<Vec<(String, Vec<Value>)>, String> {
        let store = self.store(app)?;
        Ok(store.list().iter().filter_map(|about| about["id"].as_str()).filter_map(|id| Some((id.to_owned(), store.read(id).ok()?))).collect())
    }

    /// Whether this outside session is still untouched here, so that its content may be fetched again.
    pub fn refreshable(&self, app: &AppHandle, id: &str) -> Result<bool, String> {
        Ok(self.store(app)?.about(id).map_or(true, |about| about["started"] != true && about["from"] == id && about["at"].is_null()))
    }

    /// Notes an outside session. The first message sent here continues it as a branch, so the original does not change.
    pub async fn copy_in(&self, app: &AppHandle, id: &str, cwd: &str, title: &str, history: &[Value]) -> Result<(), String> {
        self.close(id).await;
        let store = self.store(app)?;
        self.made.lock().unwrap().insert(id.to_owned());
        store.delete(id)?;
        store.append_all(id, history)?;
        let native = uuid::Uuid::new_v4().to_string();
        store.describe(id, json!({ "cwd": cwd, "title": title, "folders": [], "model": DEFAULT, "effort": DEFAULT, "mode": DEFAULT, "started": false, "native": native, "from": id }))
    }

    /// Used by combined sessions: keep the record even though it never received a message here.
    pub fn keep(&self, app: &AppHandle, id: &str) -> Result<(), String> {
        self.change(app, id, |about| about["started"] = true.into()).map(drop)
    }

    pub async fn create(&self, app: &AppHandle, cwd: &str, title: &str, folders: Vec<String>, helper: bool) -> Answer {
        let id = uuid::Uuid::new_v4().to_string();
        self.made.lock().unwrap().insert(id.clone());
        let about = json!({ "cwd": cwd, "title": title, "folders": folders, "model": DEFAULT, "effort": DEFAULT, "mode": DEFAULT, "started": false, "helper": helper, "own": true, "account": *self.account.lock().unwrap() });
        self.store(app)?.describe(&id, about.clone())?;
        match self.ensure(app, &id).await {
            Ok(claude) => Ok(json!({ "sessionId": format!("{PREFIX}{id}"), "configOptions": options(&about, &claude.hello) })),
            Err(e) => {
                let _ = self.store(app)?.delete(&id);
                Err(e)
            }
        }
    }

    /// Shows the conversation again from the app's record, then prepares its process.
    pub async fn load(&self, app: &AppHandle, id: &str) -> Answer {
        let store = self.store(app)?;
        for update in self.history(app, id)? {
            let _ = app.emit("update", json!({ "sessionId": format!("{PREFIX}{id}"), "update": update }));
        }
        let claude = self.ensure(app, id).await?;
        self.tell_steps(app, id);
        Ok(json!({ "configOptions": options(&store.about(id)?, &claude.hello) }))
    }

    pub fn history(&self, app: &AppHandle, id: &str) -> Result<Vec<Value>, String> {
        Ok(rewound(self.store(app)?.read(id)?))
    }

    /// Messages that can be undone or branched from, in the same shape Devin uses.
    fn tell_steps(&self, app: &AppHandle, id: &str) {
        let Ok(history) = self.history(app, id) else { return };
        let steps: Vec<_> = steps(&history).iter().enumerate().map(|(i, step)| json!({ "stepId": step.id, "stepNumber": i + 1, "summary": step.summary })).collect();
        let _ = app.emit("notice", json!({ "name": "revert/stepsUpdated", "params": { "sessionId": format!("{PREFIX}{id}"), "steps": steps } }));
    }

    /// `preview`, `execute` or `forkFromStep`, answered the way Devin does.
    pub async fn revert(&self, app: &AppHandle, id: &str, action: &str, step: &str) -> Answer {
        let history = self.history(app, id)?;
        let found = steps(&history).into_iter().find(|s| s.id == step).ok_or("This message cannot be undone.")?;
        if action == "forkFromStep" {
            return self.fork(app, id, &history, &found);
        }
        let claude = self.ensure(app, id).await?;
        let rewind = |dry| claude.client.control(json!({ "subtype": "rewind_files", "user_message_id": step, "dry_run": dry }));
        let plan = rewind(true).await?;
        // An old session from before file backups were turned on: only the conversation can be undone.
        let files = plan["filesChanged"].as_array().cloned().unwrap_or_default();
        if action == "preview" {
            let mut warnings: Vec<_> = history[found.at..]
                .iter()
                .filter(|u| u["sessionUpdate"] == "tool_call" && u["kind"] == "execute")
                .filter_map(|u| u["rawInput"]["command"].as_str())
                .map(|command| json!({ "toolName": "exec", "description": command }))
                .collect();
            if plan["canRewind"] != true {
                warnings.push(json!({ "toolName": "Files", "description": plan["error"].as_str().unwrap_or("No file backup for this message") }));
            }
            let files: Vec<_> = files.iter().map(|path| json!({ "path": path, "kind": { "type": "restore" } })).collect();
            return Ok(json!({ "fileActions": files, "irreversibleWarnings": warnings, "conflicts": [] }));
        }
        let mut outcomes: Vec<_> = files.iter().map(|path| json!({ "status": "success", "path": path })).collect();
        if plan["canRewind"] == true {
            let done = rewind(false).await?;
            if done["canRewind"] != true {
                return Err(done["error"].as_str().unwrap_or("The files could not be restored.").to_owned());
            }
            if done["skippedLinks"].as_u64().unwrap_or_default() > 0 {
                outcomes.push(json!({ "status": "skipped", "path": format!("{} file(s)", done["skippedLinks"]), "reason": "could not be restored safely" }));
            }
        }
        // The conversation is cut when its process opens again.
        self.close(id).await;
        self.store(app)?.append(id, &json!({ "sessionUpdate": "rewind", "to": step }))?;
        self.change(app, id, |about| match &found.before {
            Some(leaf) => about["at"] = leaf.clone().into(),
            // Nothing is left, so Claude starts a new session behind the same record.
            None => {
                about["native"] = uuid::Uuid::new_v4().to_string().into();
                about["fresh"] = true.into();
                about["at"] = Value::Null;
                about["from"] = Value::Null;
            }
        })?;
        Ok(json!({ "outcomes": outcomes }))
    }

    /// A new session that knows everything up to the answer to this message.
    fn fork(&self, app: &AppHandle, id: &str, history: &[Value], step: &Step) -> Answer {
        let store = self.store(app)?;
        let end = history[step.at..].iter().position(|u| u["sessionUpdate"] == "turn_end").map(|i| step.at + i).ok_or("Wait until Claude is done.")?;
        let leaf = history[end]["leaf"].as_str().ok_or("This message cannot be forked.")?;
        let mut about = store.about(id)?;
        let new = uuid::Uuid::new_v4().to_string();
        about["from"] = about["native"].as_str().unwrap_or(id).into();
        about["at"] = leaf.into();
        about["native"] = Value::Null;
        about["own"] = true.into();
        about["fresh"] = false.into();
        about["title"] = format!("{} (fork)", about["title"].as_str().unwrap_or_default()).into();
        if about["mode"] == "bypassPermissions" {
            about["mode"] = DEFAULT.into();
        }
        store.append_all(&new, &history[..=end])?;
        store.describe(&new, about)?;
        Ok(json!({ "forkedSessionId": format!("{PREFIX}{new}") }))
    }

    /// For combined sessions: the history is returned instead of sent to the interface.
    pub async fn reopen(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(Vec<Value>, Value), String> {
        if folders(&self.store(app)?.about(id)?) != list {
            self.set_folders(app, id, list).await?;
        }
        let claude = self.ensure(app, id).await?;
        let about = self.store(app)?.about(id)?;
        self.tell_steps(app, id);
        Ok((self.history(app, id)?, json!({ "configOptions": options(&about, &claude.hello) })))
    }

    pub async fn prompt(&self, app: &AppHandle, id: &str, blocks: &[Value]) -> Answer {
        let claude = self.ensure(app, id).await?;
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
        self.tell_steps(app, id);
        let answer = claude.client.prompt(&mark, content(blocks)).await;
        self.tell_steps(app, id);
        let reason = answer.map_err(explain)?;
        if ["at", "from", "fresh"].iter().any(|key| !about[*key].is_null() && about[*key] != false) {
            // The cut or the branch is now a stored conversation of its own.
            self.change(app, id, |about| {
                about["at"] = Value::Null;
                about["from"] = Value::Null;
                about["fresh"] = false.into();
            })?;
        }
        Ok(json!({ "stopReason": reason }))
    }

    pub async fn set_option(&self, app: &AppHandle, id: &str, option: &str, value: &str) -> Answer {
        let claude = self.ensure(app, id).await?;
        let chosen = if value == DEFAULT { Value::Null } else { value.into() };
        let (key, request) = match option {
            "model" => ("model", json!({ "subtype": "set_model", "model": chosen })),
            "thought_level" => ("effort", json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": chosen } })),
            "mode" => ("mode", json!({ "subtype": "set_permission_mode", "mode": value })),
            _ => return Err(format!("Unknown option: {option}")),
        };
        claude.client.control(request).await?;
        let about = self.change(app, id, |about| about[key] = value.into())?;
        Ok(json!({ "configOptions": options(&about, &claude.hello) }))
    }

    /// The mode can change from within, for example once a plan is approved.
    pub async fn mode_changed(&self, app: &AppHandle, id: &str, mode: &str) {
        let Some(claude) = self.live(id).await else { return };
        if let Ok(about) = self.change(app, id, |about| about["mode"] = mode.into()) {
            let update = json!({ "sessionUpdate": "config_option_update", "configOptions": options(&about, &claude.hello) });
            let _ = app.emit("update", json!({ "sessionId": format!("{PREFIX}{id}"), "update": update }));
        }
    }

    /// Extra folders can only be set when the process starts, so the process is replaced.
    pub async fn set_folders(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(), String> {
        self.change(app, id, |about| about["folders"] = list.into())?;
        self.close(id).await;
        self.ensure(app, id).await.map(drop)
    }

    pub async fn rename(&self, app: &AppHandle, id: &str, title: &str) -> Answer {
        self.change(app, id, |about| about["title"] = title.into())?;
        if let Some(claude) = self.live(id).await {
            claude.client.control(json!({ "subtype": "rename_session", "title": title })).await?;
        }
        Ok(Value::Null)
    }

    /// Deletes the session here, and the copy Claude Code keeps of it. `left` holds the reason when the
    /// second part fails; an original from Claude Desktop is not deleted.
    pub async fn delete(&self, app: &AppHandle, id: &str) -> Answer {
        self.close(id).await;
        let store = self.store(app)?;
        let about = store.about(id).unwrap_or_default();
        store.delete(id)?;
        if about["started"] != true {
            return Ok(json!({}));
        }
        let native = about["native"].as_str();
        // Without the mark `own`, the ID may be that of a Claude Desktop session continued here.
        let mine = (about["own"] == true || native.is_none()).then_some(id);
        let cwd = about["cwd"].as_str().unwrap_or_default();
        let mut left = Value::Null;
        let place = Place::of(cwd);
        if place.remote() {
            for copy in native.into_iter().chain(mine).filter(|copy| uuid::Uuid::parse_str(copy).is_ok()) {
                if let Err(e) = place.shell(&format!("rm -f -- \"${{CLAUDE_CONFIG_DIR:-$HOME/.claude}}\"/projects/*/{copy}.jsonl"), &[], 30).await {
                    left = e.into();
                }
            }
            return Ok(json!({ "left": left }));
        }
        for copy in native.into_iter().chain(mine) {
            if let Err(e) = crate::outside::erase(app, copy, cwd).await {
                left = e.into();
            }
        }
        Ok(json!({ "left": left }))
    }

    /// A temporary copy of an outside session that was only ever looked at.
    pub async fn forget_copy(&self, app: &AppHandle, id: &str) -> Result<(), String> {
        self.close(id).await;
        self.store(app)?.delete(id)
    }

    pub async fn interrupt(&self, id: &str) -> Result<(), String> {
        match self.live(id).await {
            Some(claude) => claude.client.interrupt().await,
            None => Ok(()),
        }
    }

    pub async fn answer(&self, id: &str, ask: &str, reply: Reply) -> Result<(), String> {
        let claude = self.live(id).await.ok_or("Claude is not running")?;
        match reply {
            Reply::Permission { option, command } => claude.client.answer_permission(ask, option.as_deref(), command),
            Reply::Question(answer) => claude.client.answer_question(ask, &answer),
        }
        Ok(())
    }

    pub async fn control(&self, app: &AppHandle, id: &str, request: Value) -> Answer {
        self.ensure(app, id).await?.client.control(request).await
    }

    pub async fn close(&self, id: &str) {
        let claude = self.running.lock().await.remove(id);
        if let Some(claude) = claude {
            claude.stop().await;
        }
    }

    pub async fn close_all(&self) {
        // The account may just have changed.
        self.own_login.lock().await.clear();
        let all: Vec<_> = self.running.lock().await.drain().map(|(_, claude)| claude).collect();
        for claude in &all {
            claude.hang_up();
        }
        for claude in all {
            claude.stop().await;
        }
    }
}

pub enum Reply {
    Permission { option: Option<String>, command: Option<String> },
    Question(Value),
}

/// The record is never overwritten: what was undone is only marked, and skipped when reading.
pub fn rewound(updates: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(updates.len());
    for update in updates {
        if update["sessionUpdate"] != "rewind" {
            out.push(update);
        } else if let Some(at) = out.iter().position(|u| mark(u).is_some_and(|id| update["to"] == id)) {
            out.truncate(at);
        }
    }
    out
}

/// The ID of a user message.
fn mark(update: &Value) -> Option<&str> {
    update["_meta"]["cognition.ai/clientMessageId"].as_str().filter(|_| update["sessionUpdate"] == "user_message_chunk")
}

pub struct Step {
    pub id: String,
    pub summary: String,
    /// Its place in the record, and Claude's last message before it.
    pub at: usize,
    before: Option<String>,
}

/// Messages that start a turn. A message sent during a turn has no cutting point of its own.
pub fn steps(history: &[Value]) -> Vec<Step> {
    let (mut out, mut idle, mut leaf) = (Vec::<Step>::new(), true, None);
    for (at, update) in history.iter().enumerate() {
        if update["sessionUpdate"] == "turn_end" {
            idle = true;
            leaf = update["leaf"].as_str().map(str::to_owned).or(leaf);
        } else if let Some(id) = mark(update).filter(|_| std::mem::take(&mut idle)) {
            let summary = update["content"]["text"].as_str().unwrap_or("Attachment").chars().take(120).collect();
            out.push(Step { id: id.to_owned(), summary, at, before: leaf.clone() });
        }
    }
    out
}

async fn start(app: &AppHandle, store: &Store, id: &str, options: &Options) -> Result<Claude, String> {
    let session = format!("{PREFIX}{id}");
    let (events, records) = (app.clone(), store.clone());
    let (label, id) = (session.clone(), id.to_owned());
    let on_event = move |event| {
        let _ = match event {
            Event::Update(params) => events.emit("update", params),
            Event::Permission { id, params } => events.emit("permission", json!({ "id": id, "params": params })),
            Event::Question { id, params } => events.emit("question", json!({ "id": id, "params": params })),
            Event::Notice { name, params } => events.emit("notice", json!({ "name": format!("claude/{name}"), "params": params })),
            // Claude runs its own commands.
            Event::Terminal { .. } => Ok(()),
            Event::Closed => events.emit("closed", &label),
        };
    };
    let on_record = move |update| {
        if let Err(e) = records.append(&id, &update) {
            eprintln!("{e}");
        }
    };
    Claude::start(program(), &session, options, on_event, on_record).await
}

/// `AIO_CLAUDE`, then PATH, then the default install location.
pub fn program() -> PathBuf {
    if let Some(path) = std::env::var_os("AIO_CLAUDE") {
        return path.into();
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|home| PathBuf::from(home).join(".local/bin"));
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .chain(home)
        .flat_map(|dir| ["claude.exe", "claude.cmd", "claude"].map(|name| dir.join(name)))
        .find(|path| path.is_file())
        .unwrap_or_else(|| "claude".into())
}

pub fn folders(about: &Value) -> Vec<String> {
    about["folders"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect()
}

fn explain(error: String) -> String {
    let lower = error.to_lowercase();
    if lower.contains("not logged in") || lower.contains("/login") || lower.contains("authentication") {
        format!("{error}\nSign in by running `claude auth login` in a terminal, then try again.")
    } else {
        error
    }
}

/// ACP blocks as the content of a Claude message. Linked files are named by path, and Claude reads them itself.
fn content(blocks: &[Value]) -> Value {
    let mut out = Vec::new();
    let mut files = Vec::new();
    for block in blocks {
        match block["type"].as_str() {
            Some("image") => out.push(json!({ "type": "image", "source": { "type": "base64", "media_type": block["mimeType"], "data": block["data"] } })),
            Some("resource_link") => files.push(path(block["uri"].as_str().unwrap_or_default())),
            _ => out.push(json!({ "type": "text", "text": block["text"] })),
        }
    }
    if !files.is_empty() {
        out.push(json!({ "type": "text", "text": format!("Files mentioned above:\n{}", files.join("\n")) }));
    }
    out.into()
}

pub fn path(uri: &str) -> String {
    let text = uri.strip_prefix("file:///").unwrap_or(uri);
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&byte, tail)) = rest.split_first() {
        let code = (byte == b'%').then(|| tail.get(..2)).flatten().and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        bytes.push(code.unwrap_or(byte));
        rest = if code.is_some() { &tail[2..] } else { tail };
    }
    let path = String::from_utf8_lossy(&bytes).into_owned();
    // Only Windows paths start with a drive; the others lost their first slash above.
    if path.as_bytes().get(1) == Some(&b':') { path } else { format!("/{}", path.trim_start_matches('/')) }
}

/// The mode, model and effort choices, in the same shape Devin uses.
fn options(about: &Value, hello: &Value) -> Value {
    let choice = |value: &str, name: &str, description: &str| json!({ "value": value, "name": name, "description": description });
    let modes = [
        choice("default", "Ask", "Asks before editing files and running commands"),
        choice("acceptEdits", "Accept edits", "Edits files on its own, asks before other actions"),
        choice("plan", "Plan", "Explores and proposes a plan before changing anything"),
        choice("auto", "Auto", "Decides which actions are safe to run without asking"),
        choice("bypassPermissions", "Bypass permissions", "Runs everything without asking"),
    ];
    let models: Vec<_> = hello["models"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|m| json!({ "value": m["value"], "name": m["displayName"], "description": m["description"] }))
        .collect();
    let now = |key: &str| about[key].as_str().unwrap_or(DEFAULT).to_owned();
    let efforts = hello["models"].as_array().into_iter().flatten().find(|m| m["value"] == now("model"));
    let mut levels = vec![choice(DEFAULT, "Default", "What Claude Code uses for this model")];
    levels.extend(efforts.and_then(|m| m["supportedEffortLevels"].as_array()).into_iter().flatten().filter_map(Value::as_str).map(|level| {
        let name = if level == "xhigh" { "Extra high".to_owned() } else { level[..1].to_uppercase() + &level[1..] };
        choice(level, &name, "")
    }));
    json!([
        { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": now("mode"), "options": modes },
        { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": now("model"), "options": models },
        { "id": "thought_level", "name": "Effort", "category": "thought_level", "type": "select", "currentValue": now("effort"), "options": levels },
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn undone_messages_disappear_and_later_ones_know_where_to_continue() {
        let said = |id: &str, text: &str| json!({ "sessionUpdate": "user_message_chunk", "content": { "type": "text", "text": text }, "_meta": { "cognition.ai/clientMessageId": id } });
        let end = |leaf: &str| json!({ "sessionUpdate": "turn_end", "leaf": leaf });
        let mut log = vec![said("a", "one"), said("a", "lampiran"), end("l1"), said("b", "two"), said("c", "follow"), end("l2"), said("d", "three"), end("l3")];
        let found: Vec<_> = steps(&log).into_iter().map(|s| (s.id, s.summary, s.at, s.before)).collect();
        assert_eq!(found, [("a".into(), "one".into(), 0, None), ("b".into(), "two".into(), 3, Some("l1".to_owned())), ("d".into(), "three".into(), 6, Some("l2".to_owned()))]);
        log.extend([json!({ "sessionUpdate": "rewind", "to": "b" }), said("e", "again"), end("l4")]);
        let log = rewound(log);
        assert_eq!(steps(&log).last().map(|s| (s.id.as_str(), s.before.as_deref())), Some(("e", Some("l1"))));
        assert_eq!(log.len(), 5);
    }

    #[test]
    fn files_are_named_by_their_real_path() {
        assert_eq!(path("file:///D:/a%20b/%C3%A9%231.txt"), "D:/a b/é#1.txt");
        assert_eq!(path("file:///D:/100%"), "D:/100%");
        let blocks = [json!({ "type": "text", "text": "show" }), json!({ "type": "resource_link", "uri": "file:///D:/x.txt" })];
        assert_eq!(content(&blocks)[1]["text"], "Files mentioned above:\nD:/x.txt");
    }

    #[test]
    fn effort_follows_the_chosen_model() {
        let hello = json!({ "models": [{ "value": "opus", "displayName": "Opus", "supportedEffortLevels": ["low", "xhigh"] }, { "value": "tiny", "displayName": "Tiny" }] });
        let levels = |model: &str| options(&json!({ "model": model }), &hello)[2]["options"].as_array().unwrap().iter().map(|o| o["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(levels("opus"), ["Default", "Low", "Extra high"]);
        assert_eq!(levels("tiny"), ["Default"]);
    }

    #[test]
    fn sign_in_errors_say_what_to_do() {
        assert!(explain("Not logged in · Please run /login".into()).contains("claude auth login"));
        assert_eq!(explain("boom".into()), "boom");
    }
}
