// Also for trial builds, so no terminal window opens alongside.
#![windows_subsystem = "windows"]

mod accounts;
mod agenda;
mod claude_sessions;
mod code_map;
mod chats;
mod codex;
mod codex_sessions;
mod muse;
mod muse_link;
mod muse_sessions;
mod combined;
mod computer;
mod connectors;
mod crossing;
mod devserver;
mod dictation;
mod download;
mod editors;
mod git;
mod env_file;
mod extras;
mod follow;
mod handoff;
mod local_speech;
mod loose;
mod loopback;
mod lsp;
mod machine;
mod mindmaps;
mod notebook;
mod notify;
mod outside;
mod phone;
mod place;
mod plugins;
mod preview;
mod recorder;
mod recovery;
mod relay;
mod resume;
mod rules;
mod search;
mod servers;
mod setup;
mod shells;
mod simplenote;
mod snapshot;
mod spending;
mod team;
mod terminal;
mod tied;
mod times;
mod updates;
mod wake;
mod watch;
mod windows;
mod workspace;

use acp::{Agent, Client, Event};
use claude_sessions::{Reply, Sessions, own};
use codex_sessions::{Codex, own as codex_own};
use muse_sessions::{Muse, own as muse_own};
use combined::Combined;
use place::Place;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Mutex;

type Answer = Result<Value, String>;

/// History being read for a combined session, which is therefore not sent to the interface.
type Captures = Arc<std::sync::Mutex<HashMap<String, Vec<Value>>>>;

#[derive(Default)]
struct Devin {
    /// One process per place, by `Place::key`.
    agents: Mutex<HashMap<String, Arc<Agent>>>,
    captures: Captures,
    /// Which place a session that is not on this computer lives in.
    homes: std::sync::Mutex<HashMap<String, Place>>,
    /// Held while Devin's own file is replaced, so that nothing starts it on this computer.
    updating: Mutex<()>,
}

/// A part of the conversation, not a list of commands, choices or usage.
fn is_conversation(params: &Value) -> bool {
    matches!(
        params["update"]["sessionUpdate"].as_str(),
        Some("user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk" | "tool_call" | "tool_call_update" | "plan")
    )
}

impl Devin {
    /// The live connection; Devin is started when there is none or it has stopped.
    async fn client(&self, app: &AppHandle, place: &Place) -> Result<Client, String> {
        let key = place.key();
        let _open = if place.remote() { None } else { Some(self.updating.lock().await) };
        let mut agents = self.agents.lock().await;
        if let Some(agent) = agents.get(&key).filter(|agent| !agent.client.is_closed()) {
            return Ok(agent.client.clone());
        }
        let (app, captures, label) = (app.clone(), self.captures.clone(), key.clone());
        const ARGS: [&str; 3] = ["acp", "--process-model", "in-process"];
        let command = if place.remote() {
            let program = std::env::var("AIO_REMOTE_DEVIN").unwrap_or_else(|_| "devin".into());
            place.needs(&program, "Devin CLI").await?;
            place.command("/", &[&[program.as_str()][..], &ARGS].concat(), &[])
        } else {
            let mut command = tokio::process::Command::new(program());
            command.args(ARGS);
            command
        };
        // `in-process`: Devin stops together with the app, and leaves no daemon behind.
        let shells = app.state::<shells::Shells>().inner().clone();
        // Elsewhere, for example in WSL, Devin runs its commands itself.
        let terminal = !place.remote() && shells::bash().is_some();
        let line = Arc::new(std::sync::OnceLock::<Client>::new());
        let own_line = line.clone();
        let agent = Agent::start(command, terminal, |child| machine::agent(child, "devin"), move |event| {
            let _ = match event {
                Event::Update(mut params) => {
                    let more = if terminal { shells.complete(&mut params) } else { Vec::new() };
                    let mut captures = captures.lock().unwrap();
                    match params["sessionId"].as_str().and_then(|id| captures.get_mut(id)) {
                        Some(history) if is_conversation(&params) => {
                            // A side chat is not part of the main conversation.
                            if params["_meta"]["cognition.ai/chain"] != "side" {
                                history.push(params["update"].take());
                            }
                            Ok(())
                        }
                        _ => app.emit("update", params).and_then(|()| more.into_iter().try_for_each(|more| app.emit("update", more))),
                    }
                }
                Event::Permission { id, params } => app.emit("permission", json!({ "id": id, "params": params })),
                Event::Question { id, params } => app.emit("question", json!({ "id": id, "params": params })),
                // Only what the interface uses; the rest is frequent and of no use here.
                Event::Notice { name, params } if name.starts_with("mcp/") || name.starts_with("revert/") => app.emit("notice", json!({ "name": name, "params": params })),
                Event::Notice { .. } => Ok(()),
                Event::Terminal { id, method, params } => {
                    if let Some(client) = own_line.get() {
                        shells.answer(&app, client.clone(), id, &method, params);
                    }
                    Ok(())
                }
                Event::Closed => {
                    if terminal {
                        shells.stop_all();
                    }
                    app.emit("closed", json!({ "devin": label }))
                }
            };
        })
        .await?;
        let client = agent.client.clone();
        let _ = line.set(client.clone());
        agents.insert(key, Arc::new(agent));
        Ok(client)
    }

    async fn running(&self, session: &str) -> Result<Client, String> {
        let key = self.home(session).key();
        self.agents.lock().await.get(&key).map(|agent| agent.client.clone()).ok_or_else(|| "Devin is not running".to_owned())
    }

    fn home(&self, session: &str) -> Place {
        self.homes.lock().unwrap().get(session).cloned().unwrap_or(Place::Here)
    }

    fn settle(&self, session: &str, place: &Place) {
        if place.remote() {
            self.homes.lock().unwrap().insert(session.to_owned(), place.clone());
        }
    }

    async fn stop_all(&self) {
        let all: Vec<_> = self.agents.lock().await.drain().map(|(_, agent)| agent).collect();
        for agent in all {
            agent.stop().await;
        }
    }

    /// Stops only the one on this computer.
    async fn stop_here(&self) {
        let agent = self.agents.lock().await.remove(&Place::Here.key());
        if let Some(agent) = agent {
            agent.stop().await;
        }
    }

    /// The history of one session with the answer to `session/load`. The session is ready to use afterwards.
    async fn replay(&self, app: &AppHandle, session: &str, cwd: &Value, folders: &Value) -> Result<(Vec<Value>, Value), String> {
        self.captures.lock().unwrap().insert(session.to_owned(), Vec::new());
        let params = json!({ "sessionId": session, "cwd": cwd, "mcpServers": servers::for_devin(app, cwd.as_str().unwrap_or_default(), session, false).await, "additionalDirectories": folders });
        let answer = self.request(app, "session/load", params).await;
        let history = self.captures.lock().unwrap().remove(session).unwrap_or_default();
        Ok((history, answer?))
    }

    async fn create(&self, app: &AppHandle, cwd: &str, helper: bool) -> Answer {
        let caller = uuid::Uuid::new_v4().to_string();
        let made = self.request(app, "session/new", json!({ "cwd": cwd, "mcpServers": servers::for_devin(app, cwd, &caller, helper).await })).await?;
        app.state::<relay::Relay>().name(&caller, made["sessionId"].as_str().unwrap_or_default());
        Ok(made)
    }

    /// The place follows from the folder, or from the session when no folder is named.
    async fn request(&self, app: &AppHandle, method: &str, mut params: Value) -> Answer {
        let session = params["sessionId"].as_str().map(str::to_owned);
        let place = match params["cwd"].as_str() {
            Some(cwd) => Place::of(cwd),
            None => session.as_deref().map_or(Place::Here, |session| self.home(session)),
        };
        if place.remote() {
            if let Some(cwd) = params["cwd"].as_str() {
                params["cwd"] = place.inside(cwd).into();
            }
            for folder in params["additionalDirectories"].as_array_mut().into_iter().flatten() {
                *folder = place.inside(folder.as_str().unwrap_or_default()).into();
            }
        }
        let client = self.client(app, &place).await?;
        if let Some(session) = &session {
            self.settle(session, &place);
        }
        let answer = client.request(method, params).await.map_err(|e| e.to_string())?;
        if let Some(session) = answer["sessionId"].as_str().or(answer["forkedSessionId"].as_str()) {
            self.settle(session, &place);
        }
        Ok(answer)
    }
}

/// `AIO_DEVIN`, then the default install location, then PATH.
fn program() -> PathBuf {
    if let Some(path) = std::env::var_os("AIO_DEVIN") {
        return path.into();
    }
    std::env::var_os("LOCALAPPDATA")
        .map(|dir| PathBuf::from(dir).join(r"devin\cli\bin\devin.exe"))
        .filter(|path| path.is_file())
        .unwrap_or_else(|| "devin".into())
}

/// The folder from the command line: `all-in-one-code.exe D:\project`.
#[tauri::command]
fn initial_folder() -> Option<String> {
    let path = std::fs::canonicalize(std::env::args_os().nth(1)?).ok().filter(|p| p.is_dir())?;
    let path = path.to_string_lossy();
    Some(path.strip_prefix(r"\\?\").filter(|p| !p.starts_with("UNC")).unwrap_or(&path).to_owned())
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    Some(rx.await.ok()??.to_string())
}

#[tauri::command]
async fn pick_files(app: AppHandle) -> Vec<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_files(move |files| {
        let _ = tx.send(files);
    });
    rx.await.ok().flatten().unwrap_or_default().iter().map(|f| f.to_string()).collect()
}

/// Saves a copy where the user chooses. Gives that place, or nothing when they changed their mind.
#[tauri::command]
async fn save_copy(app: AppHandle, path: PathBuf, data: Option<String>, name: Option<String>) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_file_name(name.unwrap_or_else(|| path.file_name().unwrap_or_default().to_string_lossy().into_owned())).save_file(move |to| drop(tx.send(to)));
    let Some(to) = rx.await.ok().flatten() else { return Ok(None) };
    let to = to.into_path().map_err(|e| e.to_string())?;
    let copy = to.clone();
    tauri::async_runtime::spawn_blocking(move || save_output(&path, &copy, data.as_deref())).await.map_err(|e| e.to_string())??;
    Ok(Some(to.to_string_lossy().into_owned()))
}

/// Keep the exact image the user saw, even if its original file has changed or disappeared.
fn save_output(path: &std::path::Path, copy: &std::path::Path, data: Option<&str>) -> Result<(), String> {
    use base64::Engine;
    let result = if let Some(data) = data {
        let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "Invalid attachment data".to_owned())?;
        std::fs::write(copy, bytes)
    } else if path == copy || path.canonicalize().is_ok_and(|source| copy.canonicalize().is_ok_and(|dest| dest == source)) {
        return Ok(());
    } else {
        std::fs::copy(path, copy).map(drop)
    };
    result.map_err(|e| format!("It could not be saved: {e}"))
}

#[test]
fn saves_the_displayed_bytes_or_copies_the_document() {
    let room = tempfile::tempdir().unwrap();
    let path = room.path().join("source");
    let copy = room.path().join("copy");
    save_output(&path, &copy, Some("AQID")).unwrap();
    assert_eq!(std::fs::read(&copy).unwrap(), [1, 2, 3]);
    assert!(save_output(&path, &copy, Some("!")).is_err());
    save_output(&copy, &path, None).unwrap();
    save_output(&path, &path, None).unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), [1, 2, 3]);
}

/// Links come from the model's answers, so only web addresses are opened.
#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(format!("Unsupported link: {url}"));
    }
    // In the user's browser they may not be signed in there.
    if muse_link::leads_there(&url) && muse_link::connected(&app) {
        // Making a window waits for the main thread, which runs this.
        tauri::async_runtime::spawn(muse_link::muse_window(app));
        return Ok(());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_sessions(app: AppHandle, devin: State<'_, Devin>, place: Option<String>) -> Result<Vec<Value>, String> {
    // `place` is any folder there; its sessions come back with paths as the app knows them.
    let place = place.map_or(Place::Here, Place::of);
    let (mut all, mut params) = (Vec::new(), json!({}));
    let client = devin.client(&app, &place).await?;
    // The page limit is only a safeguard against a cursor that goes in circles.
    for _ in 0..40 {
        let mut page = client.request("session/list", params).await.map_err(|e| e.to_string())?;
        if let Value::Array(mut sessions) = page["sessions"].take() {
            for session in sessions.iter_mut().filter(|_| place.remote()) {
                devin.settle(session["sessionId"].as_str().unwrap_or_default(), &place);
                session["cwd"] = json!(place.outside(session["cwd"].as_str().unwrap_or_default()));
                for folder in session["additionalDirectories"].as_array_mut().into_iter().flatten() {
                    *folder = json!(place.outside(folder.as_str().unwrap_or_default()));
                }
            }
            all.extend(sessions);
        }
        match page["nextCursor"].take() {
            Value::Null => break,
            cursor => params = json!({ "cursor": cursor }),
        }
    }
    Ok(all)
}

/// Closes a Claude process that has long been idle. The next message opens it again and continues the same conversation.
#[tauri::command]
async fn claude_sleep(claude: State<'_, Sessions>, session: String) -> Result<(), String> {
    claude.close(own(&session).ok_or("Not a Claude session")?).await;
    Ok(())
}

#[tauri::command]
fn claude_suggestions(claude: State<'_, Sessions>, on: bool) {
    claude.suggest.store(on, std::sync::atomic::Ordering::Relaxed);
}

#[tauri::command]
async fn list_claude_sessions(app: AppHandle, claude: State<'_, Sessions>) -> Answer {
    claude.list(&app)
}

/// Tells which place a session known from an earlier run lives in, before anything is asked of it.
#[tauri::command]
fn session_home(devin: State<'_, Devin>, session: String, cwd: String) {
    devin.settle(&session, &Place::of(cwd));
}

/// The agent's official sign-in command, for the user to run in the terminal panel. This app takes no part in signing in.
#[tauri::command]
fn sign_in_command(app: AppHandle, agent: String, cwd: Option<String>, account: Option<String>) -> String {
    // The terminal panel already runs in that place.
    if cwd.is_some_and(|cwd| Place::of(cwd).remote()) {
        return format!("{} auth login", if agent == "claude" { "claude" } else { "devin" });
    }
    if agent == "codex" {
        return codex_sessions::program().map_or_else(|| "npm install -g @openai/codex; codex login".into(), |program| format!("& '{}' login", program.display().to_string().replace('\'', "''")));
    }
    let program = if agent == "claude" { claude_sessions::program() } else { program() };
    let quoted = |path: &std::path::Path| path.display().to_string().replace('\'', "''");
    // The setting must not stay behind in the user's terminal.
    if let Ok(Some(folder)) = accounts::folder(&app, account.as_deref()) {
        return format!("$env:CLAUDE_CONFIG_DIR='{}'; try {{ & '{}' auth login }} finally {{ Remove-Item Env:CLAUDE_CONFIG_DIR }}", quoted(&folder), quoted(&program));
    }
    format!("& '{}' auth login", quoted(&program))
}

/// The installed CLI version, for example "3000.17.16".
#[tauri::command]
async fn agent_version(app: AppHandle, agent: String) -> Result<Option<String>, String> {
    if agent == "muse" {
        return Ok(muse_link::installed(&app).then(|| muse_link::VERSION.to_owned()));
    }
    let program = match agent.as_str() {
        "claude" => claude_sessions::program(),
        "codex" => codex_sessions::program().ok_or("Codex is not installed")?,
        _ => program(),
    };
    let text = run(program, &["--version"], 30).await?;
    Ok(text.split_whitespace().find(|word| word.starts_with(|c: char| c.is_ascii_digit()) && word.contains('.')).map(str::to_owned))
}

/// Signs out through the CLI's official command. Stored sessions are not deleted.
#[tauri::command]
async fn sign_out(app: AppHandle, muse: State<'_, Muse>, agent: String) -> Result<(), String> {
    if agent == "muse" {
        muse.stop().await;
        return muse_link::sign_out(&app).await;
    }
    if agent == "codex" {
        return run(codex_sessions::program().ok_or("Codex is not installed")?, &["logout"], 30).await.map(drop);
    }
    let program = if agent == "claude" { claude_sessions::program() } else { program() };
    run(program, &["auth", "logout"], 30).await.map(drop)
}

/// Stops the agent process, so that a new account is used when it starts again.
#[tauri::command]
async fn restart_agent(devin: State<'_, Devin>, claude: State<'_, Sessions>, codex: State<'_, Codex>, agent: String) -> Result<(), String> {
    if agent == "muse" {
        // Its connections are opened with each turn.
        return Ok(());
    }
    if agent == "codex" {
        codex.stop().await;
        return Ok(());
    }
    if agent == "claude" {
        claude.close_all().await;
    } else {
        devin.stop_all().await;
    }
    Ok(())
}

/// The Claude account according to its own CLI; never contains a token.
#[tauri::command]
async fn claude_account(app: AppHandle, claude: State<'_, Sessions>, account: Option<String>) -> Answer {
    claude.account(&app, account.as_deref()).await
}

/// The account for new sessions, and for `session` when it is given.
#[tauri::command]
async fn use_claude_account(app: AppHandle, claude: State<'_, Sessions>, account: Option<String>, session: Option<String>) -> Result<(), String> {
    accounts::folder(&app, account.as_deref())?;
    claude.use_account(account.clone());
    match session.as_deref().and_then(own) {
        Some(id) => claude.set_account(&app, id, account.as_deref()).await,
        None => Ok(()),
    }
}

#[tauri::command]
async fn codex_account(app: AppHandle, codex: State<'_, Codex>) -> Answer {
    codex.account(&app).await
}

#[tauri::command]
async fn list_codex_sessions(app: AppHandle, codex: State<'_, Codex>) -> Answer {
    codex.list(&app)
}

#[tauri::command]
async fn muse_account(app: AppHandle) -> Answer {
    muse_link::account(&app).await
}

#[tauri::command]
async fn list_muse_sessions(app: AppHandle, muse: State<'_, Muse>) -> Answer {
    muse.list(&app)
}

/// The Claude control requests the interface uses.
#[tauri::command]
async fn claude_control(app: AppHandle, claude: State<'_, Sessions>, session: String, request: Value) -> Answer {
    const ALLOWED: [&str; 7] = ["side_question", "get_context_usage", "get_usage", "mcp_status", "mcp_toggle", "mcp_reconnect", "stop_task"];
    if let Some(id) = codex_own(&session) {
        return app.state::<Codex>().control(&app, id, &request).await;
    }
    if muse_own(&session).is_some() {
        return app.state::<Muse>().control(&app, &request);
    }
    let id = own(&session).ok_or("Not a Claude session")?;
    if !request["subtype"].as_str().is_some_and(|name| ALLOWED.contains(&name)) {
        return Err("Unknown request".into());
    }
    claude.control(&app, id, request).await
}

/// Undoes a message or branches off from it.
#[tauri::command]
async fn claude_revert(app: AppHandle, claude: State<'_, Sessions>, session: String, action: String, step: String) -> Answer {
    if !["preview", "execute", "forkFromStep"].contains(&action.as_str()) {
        return Err(format!("Unknown: {action}"));
    }
    if let Some(id) = codex_own(&session) {
        return app.state::<Codex>().revert(&app, id, &action, &step).await;
    }
    if muse_own(&session).is_some() {
        return Err("Muse cannot take back a message or branch off from it.".into());
    }
    claude.revert(&app, own(&session).ok_or("Not a Claude session")?, &action, &step).await
}

#[tauri::command]
async fn claude_folders(app: AppHandle, claude: State<'_, Sessions>, session: String, folders: Vec<String>) -> Result<(), String> {
    if let Some(id) = codex_own(&session) {
        return app.state::<Codex>().set_folders(&app, id, folders);
    }
    if let Some(id) = muse_own(&session) {
        return app.state::<Muse>().set_folders(&app, id, folders);
    }
    claude.set_folders(&app, own(&session).ok_or("Not a Claude session")?, folders).await
}

#[tauri::command]
async fn claude_mode_changed(app: AppHandle, claude: State<'_, Sessions>, session: String, mode: String) -> Result<(), String> {
    claude.mode_changed(&app, own(&session).ok_or("Not a Claude session")?, &mode).await;
    Ok(())
}

/// Runs one Devin CLI command to the end and returns its text.
async fn cli(args: &[&str], seconds: u64) -> Result<String, String> {
    run(program(), args, seconds).await
}

async fn run(program: PathBuf, args: &[&str], seconds: u64) -> Result<String, String> {
    run_clean(program, args, seconds, &[]).await
}

/// Like `run`, without the environment variables named in `without`.
async fn run_clean(program: PathBuf, args: &[&str], seconds: u64, without: &[String]) -> Result<String, String> {
    run_with(program, args, seconds, without, None).await
}

/// `config` is the folder of another Claude account.
async fn run_with(program: PathBuf, args: &[&str], seconds: u64, without: &[String], config: Option<&std::path::Path>) -> Result<String, String> {
    let mut command = tokio::process::Command::new(program);
    if let Some(folder) = config {
        command.env("CLAUDE_CONFIG_DIR", folder);
    }
    without.iter().for_each(|name| {
        command.env_remove(name);
    });
    command.args(args).env("NO_COLOR", "1").stdin(std::process::Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(std::time::Duration::from_secs(seconds), command.output())
        .await
        .map_err(|_| "The agent took too long to answer".to_owned())?
        .map_err(|e| e.to_string())?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim_end().to_owned();
    if output.status.success() { Ok(text(&output.stdout)) } else { Err(text(&output.stderr)) }
}

#[tauri::command]
async fn devin_info(kind: String, cwd: Option<PathBuf>) -> Result<String, String> {
    if let Some((cwd, place)) = cwd.map(|cwd| (cwd.clone(), Place::of(cwd))).filter(|(_, place)| place.remote()) {
        let args = match kind.as_str() {
            "account" => ["auth", "status"],
            "connectors" => ["mcp", "list"],
            "skills" | "plugins" | "rules" | "models" => [kind.as_str(), "list"],
            _ => return Err(format!("Unknown: {kind}")),
        };
        let output = place.run(&cwd, &["devin", args[0], args[1]], &[("NO_COLOR", "1")], &[], 45).await?;
        let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim_end().to_owned();
        return if output.code == 0 { Ok(text(&output.out)) } else { Err(text(&output.err)) };
    }
    match kind.as_str() {
        "account" => cli(&["auth", "status"], 30).await,
        "connectors" => cli(&["mcp", "list"], 30).await,
        "skills" | "plugins" | "rules" | "models" => cli(&[kind.as_str(), "list"], 30).await,
        _ => Err(format!("Unknown: {kind}")),
    }
}

#[tauri::command]
async fn set_connector(name: String, enabled: bool) -> Result<String, String> {
    if name.starts_with('-') {
        return Err(format!("Invalid name: {name}"));
    }
    cli(&["mcp", if enabled { "enable" } else { "disable" }, &name], 30).await
}

#[tauri::command]
async fn kill_task(app: AppHandle, devin: State<'_, Devin>, shells: State<'_, shells::Shells>, session: String, task: String) -> Answer {
    if shells.stop(&task).await {
        return Ok(Value::Null);
    }
    devin.request(&app, "_cognition.ai/terminal/killBackgroundShell", json!({ "sessionId": session, "shellId": task })).await
}

#[tauri::command]
async fn new_session(app: AppHandle, devin: State<'_, Devin>, claude: State<'_, Sessions>, cwd: String, agent: String, helper: Option<bool>, text_only: Option<bool>) -> Answer {
    let helper = helper == Some(true);
    if agent == "claude" {
        return claude.create(&app, &cwd, "", Vec::new(), helper).await;
    }
    if agent == "codex" {
        return app.state::<Codex>().create(&app, &cwd, "", Vec::new(), helper).await;
    }
    if agent == "muse" {
        return app.state::<Muse>().create(&app, &cwd, "", Vec::new(), helper, helper && text_only == Some(true));
    }
    devin.create(&app, &cwd, helper).await
}

#[tauri::command]
async fn load_session(app: AppHandle, devin: State<'_, Devin>, claude: State<'_, Sessions>, session: String, cwd: String, folders: Vec<String>, helper: Option<bool>) -> Answer {
    if let Some(id) = own(&session) {
        return claude.load(&app, id).await;
    }
    if let Some(id) = codex_own(&session) {
        return app.state::<Codex>().load(&app, id).await;
    }
    if let Some(id) = muse_own(&session) {
        return app.state::<Muse>().load(&app, id);
    }
    let params = json!({ "sessionId": session, "cwd": cwd, "mcpServers": servers::for_devin(&app, &cwd, &session, helper == Some(true)).await, "additionalDirectories": folders });
    devin.request(&app, "session/load", params).await
}

#[tauri::command]
async fn delete_session(app: AppHandle, devin: State<'_, Devin>, claude: State<'_, Sessions>, session: String) -> Answer {
    if let Some(id) = own(&session) {
        return claude.delete(&app, id).await;
    }
    if let Some(id) = codex_own(&session) {
        return app.state::<Codex>().delete(&app, id).await;
    }
    if let Some(id) = muse_own(&session) {
        return app.state::<Muse>().delete(&app, id).await;
    }
    devin.request(&app, "session/delete", json!({ "sessionId": session })).await
}

#[tauri::command]
async fn rename_session(app: AppHandle, devin: State<'_, Devin>, claude: State<'_, Sessions>, session: String, title: String) -> Answer {
    if let Some(id) = own(&session) {
        return claude.rename(&app, id, &title).await;
    }
    if let Some(id) = codex_own(&session) {
        return app.state::<Codex>().rename(&app, id, &title).await;
    }
    if let Some(id) = muse_own(&session) {
        return app.state::<Muse>().rename(&app, id, &title).await;
    }
    devin.request(&app, "_cognition.ai/session/rename", json!({ "sessionId": session, "title": title })).await
}

#[tauri::command]
async fn set_option(app: AppHandle, devin: State<'_, Devin>, claude: State<'_, Sessions>, session: String, option: String, value: String) -> Answer {
    if let Some(id) = own(&session) {
        return claude.set_option(&app, id, &option, &value).await;
    }
    if let Some(id) = codex_own(&session) {
        return app.state::<Codex>().set_option(&app, id, &option, &value).await;
    }
    if let Some(id) = muse_own(&session) {
        return app.state::<Muse>().set_option(&app, id, &option, &value);
    }
    let params = json!({ "sessionId": session, "configId": option, "value": value });
    devin.request(&app, "session/set_config_option", params).await
}

/// Devin features outside of ACP, only those the interface uses.
#[tauri::command]
async fn devin_extra(app: AppHandle, devin: State<'_, Devin>, session: String, name: String, params: Value) -> Answer {
    const ALLOWED: [&str; 9] = [
        "revert/listSteps", "revert/preview", "revert/execute", "revert/forkFromStep",
        "subagent/cancel", "mcp/listServers", "mcp/listTools", "mcp/connectServer", "mcp/toggleTool",
    ];
    if !ALLOWED.contains(&name.as_str()) {
        return Err(format!("Unknown: {name}"));
    }
    let mut params = params;
    params["sessionId"] = session.into();
    devin.request(&app, &format!("_cognition.ai/{name}"), params).await
}

/// Finishes when Devin's turn does. `side` means a side chat that does not enter the main conversation.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn prompt(app: AppHandle, devin: State<'_, Devin>, claude: State<'_, Sessions>, combined: State<'_, Combined>, session: String, blocks: Vec<Value>, side: bool, link: Option<String>, room: Option<Value>) -> Answer {
    let note = match &link {
        Some(link) => combined.note(&app, link, &room.unwrap_or_default(), blocks.iter().map(|block| block.to_string().len().min(40_000)).sum())?,
        None => None,
    };
    let mut blocks = blocks;
    if let Some(note) = &note {
        blocks.insert(0, json!({ "type": "text", "text": format!("{}\n\n", note.text) }));
    }
    let answer = match (&note, codex_own(&session)) {
        (Some(note), Some(id)) => app.state::<Codex>().prompt(&app, id, &blocks, Some(note)).await,
        _ => ask(&app, &devin, &claude, &session, blocks, side).await,
    };
    if let (Some(link), Some(note)) = (&link, &note) {
        combined.delivered(&app, link, &note.id, answer.is_ok())?;
    }
    answer
}

async fn ask(app: &AppHandle, devin: &Devin, claude: &Sessions, session: &str, blocks: Vec<Value>, side: bool) -> Answer {
    if let Some(id) = own(session) {
        return claude.prompt(app, id, &blocks).await;
    }
    if let Some(id) = codex_own(session) {
        return app.state::<Codex>().prompt(app, id, &blocks, None).await;
    }
    if let Some(id) = muse_own(session) {
        return app.state::<Muse>().prompt(app, id, &blocks).await;
    }
    let mut params = json!({ "sessionId": session, "prompt": blocks });
    if side {
        params["_meta"] = json!({ "cognition.ai/chain": "side" });
    }
    devin.request(app, "session/prompt", params).await
}

#[tauri::command]
async fn cancel(muse: State<'_, Muse>, devin: State<'_, Devin>, claude: State<'_, Sessions>, codex: State<'_, Codex>, session: String) -> Result<(), String> {
    if let Some(id) = own(&session) {
        return claude.interrupt(id).await;
    }
    if let Some(id) = codex_own(&session) {
        return codex.interrupt(id).await;
    }
    if let Some(id) = muse_own(&session) {
        muse.interrupt(id).await;
        return Ok(());
    }
    devin.running(&session).await?.notify("session/cancel", json!({ "sessionId": session }));
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn answer_permission(muse: State<'_, Muse>, devin: State<'_, Devin>, claude: State<'_, Sessions>, codex: State<'_, Codex>, session: String, id: Value, option: Option<String>, command: Option<String>) -> Result<(), String> {
    if muse_own(&session).is_some() {
        muse.answer(&session, id.as_str().unwrap_or_default(), Reply::Permission { option, command });
        return Ok(());
    }
    if codex_own(&session).is_some() {
        return codex.answer(id.as_str().unwrap_or_default(), Reply::Permission { option, command }).await;
    }
    if let Some(own) = own(&session) {
        return claude.answer(own, id.as_str().unwrap_or_default(), Reply::Permission { option, command }).await;
    }
    devin.running(&session).await?.answer_permission(id, option);
    Ok(())
}

#[tauri::command]
async fn answer_question(devin: State<'_, Devin>, claude: State<'_, Sessions>, codex: State<'_, Codex>, session: String, id: Value, answer: Value) -> Result<(), String> {
    if codex_own(&session).is_some() {
        return codex.answer(id.as_str().unwrap_or_default(), Reply::Question(answer)).await;
    }
    if let Some(own) = own(&session) {
        return claude.answer(own, id.as_str().unwrap_or_default(), Reply::Question(answer)).await;
    }
    devin.running(&session).await?.answer_question(id, answer);
    Ok(())
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some(relay::FLAG) {
        return relay::serve();
    }
    machine::watch_children();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Devin::default())
        .manage(follow::Followed::default())
        .manage(lsp::Servers::default())
        .manage(Sessions::default())
        .manage(Combined::default())
        .manage(terminal::Terminals::default())
        .manage(Codex::default())
        .manage(Muse::default())
        .manage(local_speech::Speech::default())
        .manage(spending::Spending::default())
        .manage(shells::Shells::default())
        .manage(notify::Alarm::default())
        .manage(dictation::Dictation::default())
        .manage(dictation::Call::default())
        .manage(dictation::Notes::default())
        .manage(recorder::Recorder::default())
        .manage(code_map::CodeMap::default())
        .manage(machine::Machine::default())
        .manage(preview::Preview::default())
        .manage(relay::Relay::default())
        .manage(team::Team::default())
        .manage(crossing::Crossing::default())
        .manage(chats::Chats::default())
        .manage(notebook::Notebook::default())
        .manage(computer::Computer::default())
        .manage(devserver::Servers::default())
        .setup(|app| {
            windows::open(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Detached panels close together with the main window.
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .manage(outside::Outside::default())
        .manage(search::Search::default())
        .invoke_handler(tauri::generate_handler![
            save_copy, simplenote::simplenote, machine::program_look, chats::whatsapp_line, chats::whatsapp_media, chats::whatsapp_glance, muse_link::muse_window, chats::whatsapp_state, chats::whatsapp_connect, chats::whatsapp_stop, chats::whatsapp_read, chats::whatsapp_do, resume::document_text, windows::hide_from_sharing, windows::keep_on_top, search::search_sessions, initial_folder, pick_folder, pick_files, notify::notify, notify::calm, notify::start_ring, notify::stop_ring, open_url, list_sessions, new_session,
            git::git_state, git::git_commit, git::git_push, git::pr_view, git::pr_comments, git::newest_items, git::pr_auto_merge, git::pr_create, git::worktree_add, git::worktree_state, git::worktree_remove,
            snapshot::turn_start, snapshot::turn_end, snapshot::turn_swap, snapshot::turn_forget, combined::list_links, combined::switch_agent, combined::load_link, combined::update_link, combined::delete_link, combined::preview_restore, combined::restore_files,
            preview::start_preview, preview::preview_for_agents, relay::agent_reply, team::team_for_agents, crossing::sessions_for_agents, notebook::notes_for_agents, notebook::shared_notes, notebook::add_note, notebook::remove_note, notebook::restore_note, notebook::open_shared_notes, computer::computer_for_agents, computer::computer_about, computer::computer_use, editors::editors, editors::open_in_editor, editors::find_file, place::places, place::remote_folders, session_home, rules::agent_rules, rules::change_rule, rules::change_hook, devserver::dev_servers, devserver::start_dev_server, devserver::stop_dev_server, devserver::dev_server_log, outside::list_outside, outside::open_outside, outside::delete_outside, code_map::code_map, code_map::file_sizes, mindmaps::mindmaps, mindmaps::mindmap_save, mindmaps::mindmap_delete, dictation::start_call, dictation::write_down, chats::whatsapp_voice, chats::whatsapp_written, chats::whatsapp_rename, chats::whatsapp_keep, chats::whatsapp_recording, recorder::record_voice, recorder::stop_voice, dictation::stop_call, dictation::save_transcript, dictation::delete_transcript, loopback::audio_devices, phone::phone_devices, phone::phone_volume, dictation::start_dictation, dictation::microphone_blocked, dictation::open_microphone_settings, dictation::stop_dictation, list_claude_sessions, list_codex_sessions, codex_account, list_muse_sessions, muse_account, muse_link::muse_connect, setup::agents_missing, machine::machine, times::message_times, machine::end_processes, setup::agent_install, spending::spending, loose::loose_root, loose::loose_folder, loose::loose_drop, loose::keep_paste, local_speech::speech_status, local_speech::speech_download, local_speech::speech_remove, local_speech::start_local_dictation, use_claude_account, accounts::list_claude_accounts, accounts::add_claude_account, accounts::remove_claude_account, claude_suggestions, claude_sleep, claude_account, sign_in_command, agent_version, updates::update_agent, watch::watch_api, recovery::record_session, recovery::recall_session, recovery::forget_session, extras::own_sounds, extras::add_sound, extras::read_sound, extras::remove_sound, extras::containers, extras::container_do, extras::container_log, extras::app_newest, extras::app_download, extras::app_install, watch::unwatch_page, follow::follow_target, follow::follow_file, follow::unfollow_file, lsp::lsp_about, lsp::lsp_ask, env_file::env_about, env_file::env_save, sign_out, restart_agent, claude_control, claude_revert, claude_folders, claude_mode_changed,
            load_session, delete_session, rename_session, set_option, prompt, devin_extra, cancel, answer_permission, answer_question,
            workspace::list_files, workspace::list_folder, workspace::make_entry, workspace::rename_entry, workspace::changes, workspace::file_versions, workspace::compare, workspace::compare_choices, workspace::read_image, workspace::read_text, workspace::save_text,
            workspace::has_instructions, workspace::open_instructions, workspace::reveal, workspace::open_memory, devin_info, set_connector, plugins::list_plugins, plugins::preview_plugin, plugins::change_plugin, connectors::add_connector, connectors::remove_connector, connectors::sign_in_connector, kill_task,
            terminal::open_terminal, terminal::terminal_shells, terminal::write_terminal, terminal::terminal_drawn, terminal::resize_terminal, terminal::close_terminal
        ])
        .build(tauri::generate_context!())
        .expect("could not set up the app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<terminal::Terminals>().close_all();
                tauri::async_runtime::block_on(async {
                    app.state::<dictation::Dictation>().close().await;
                    app.state::<dictation::Call>().0.close().await;
                    app.state::<dictation::Notes>().0.close().await;
                    app.state::<local_speech::Speech>().close().await;
                    app.state::<preview::Preview>().close().await;
                    app.state::<devserver::Servers>().stop_all().await;
                    app.state::<Codex>().stop().await;
                    app.state::<Muse>().stop().await;
                    app.state::<chats::Chats>().close().await;
                    app.state::<Sessions>().close_all().await;
                    app.state::<Devin>().stop_all().await;
                    lsp::close(app).await;
                    place::close().await;
                });
            }
        });
}
