//! Runs the user's Claude Code CLI in `stream-json` mode, one process per session.
//! Sign-in and tokens are entirely the CLI's own business; this crate never touches them.

pub mod store;
pub mod translate;

use acp::Event;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot};
use translate::{Out, Translator};

#[derive(Debug, Clone, Default)]
pub struct Options {
    /// The session's UUID. Used to create a new session, or to continue it when `resume`.
    pub id: String,
    pub resume: bool,
    pub cwd: PathBuf,
    pub folders: Vec<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub mode: Option<String>,
    /// Use the user's subscription sign-in, not an API key that may be in the environment.
    pub own_login: bool,
    /// The configuration folder of another account than the usual one.
    pub config: Option<PathBuf>,
    /// Branch off from this session; `id` becomes the ID of the branch.
    pub from: Option<String>,
    /// Continue only up to this message; what came after it is forgotten.
    pub at: Option<String>,
    /// Extra CLI arguments from the app.
    pub extra: Vec<OsString>,
    /// Builds the command from its arguments when Claude runs somewhere else than on this computer.
    pub remote: Option<Remote>,
}

#[derive(Clone)]
pub struct Remote(pub Arc<dyn Fn(&[String]) -> Command + Send + Sync>);

impl std::fmt::Debug for Remote {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Remote")
    }
}

pub const CHECKPOINTING: (&str, &str) = ("CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING", "1");

/// Keys and tokens in the environment. Claude prefers them to a subscription sign-in, and bills their use separately.
const KEYS: [&str; 3] = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"];

/// Environment variables Claude must not inherit. `own_login`: the user is signed in with their own subscription.
pub fn unwanted(own_login: bool) -> Vec<String> {
    let names: Vec<_> = std::env::vars_os().map(|(name, _)| name.to_string_lossy().into_owned()).collect();
    pick_unwanted(&names, own_login)
}

fn pick_unwanted(names: &[String], own_login: bool) -> Vec<String> {
    // When this app was opened from inside Claude Code, its sessions must not be mistaken for part of that one.
    let inside = names.iter().any(|name| matches!(name.as_str(), "CLAUDECODE" | "CLAUDE_CODE_SESSION_ID" | "CLAUDE_CODE_IN_CLAUDES_TERMINAL"));
    let foreign = |name: &str| inside && (name == "ANTHROPIC_BASE_URL" || (name.starts_with("CLAUDE") && name != "CLAUDE_CONFIG_DIR"));
    names.iter().filter(|name| foreign(name) || (own_login && KEYS.contains(&name.as_str()))).cloned().collect()
}

impl Options {
    fn arguments(&self) -> Vec<OsString> {
        let mut args: Vec<OsString> = [
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--include-partial-messages", "--forward-subagent-text", "--permission-prompt-tool", "stdio",
            // Only makes the choice available; Bypass stays off until the user picks it.
            "--allow-dangerously-skip-permissions",
            // Without this the thinking arrives empty.
            "--thinking-display", "summarized",
        ]
        .map(OsString::from)
        .to_vec();
        args.extend(["--append-system-prompt".into(), MOVED.into()]);
        let mut pair = |flag: &str, value: &str| args.extend([flag.into(), value.into()]);
        match &self.from {
            Some(from) => pair("--resume", from),
            None => pair(if self.resume { "--resume" } else { "--session-id" }, &self.id),
        }
        if let Some(at) = self.at.as_ref().filter(|_| self.resume || self.from.is_some()) {
            pair("--resume-session-at", at);
        }
        if self.from.is_some() {
            pair("--session-id", &self.id);
            args.push("--fork-session".into());
        }
        let mut pair = |flag: &str, value: &str| args.extend([flag.into(), value.into()]);
        for (flag, value) in [("--model", &self.model), ("--effort", &self.effort), ("--permission-mode", &self.mode)] {
            if let Some(value) = value.as_deref().filter(|v| !v.is_empty() && *v != "default") {
                pair(flag, value);
            }
        }
        for folder in &self.folders {
            pair("--add-dir", folder);
        }
        args.extend(self.extra.iter().cloned());
        args
    }
}

type Reply = Result<Value, String>;

#[derive(Default)]
struct State {
    closed: bool,
    next: u64,
    controls: HashMap<String, oneshot::Sender<Reply>>,
    turns: Vec<oneshot::Sender<Result<String, String>>>,
    translator: Translator,
}

#[derive(Clone)]
pub struct Client {
    out: mpsc::UnboundedSender<Option<String>>,
    state: Arc<Mutex<State>>,
}

/// Short commands finish by themselves before a waiting message moves them to the background.
const GRACE: Duration = Duration::from_secs(3);
/// Claude Code words every such move as the user's.
const MOVED: &str = "\"Manually backgrounded by user\" means that the app moved the command to the background so that you can read a new message. The user did not ask for that. Answer the message, then go on; the result still arrives.";
const GONE: &str = "Claude stopped before answering";

impl Client {
    /// `on_event` receives events for the interface, `on_record` parts of the conversation once they are complete.
    pub fn new(
        session: &str,
        reader: impl AsyncRead + Unpin + Send + 'static,
        mut writer: impl AsyncWrite + Unpin + Send + 'static,
        on_event: impl Fn(Event) + Send + 'static,
        on_record: impl Fn(Value) + Send + 'static,
    ) -> Self {
        let (out, mut rx) = mpsc::unbounded_channel::<Option<String>>();
        tokio::spawn(async move {
            while let Some(Some(mut line)) = rx.recv().await {
                line.push('\n');
                if writer.write_all(line.as_bytes()).await.is_err() || writer.flush().await.is_err() {
                    break;
                }
            }
            let _ = writer.shutdown().await;
        });
        let state = State { translator: Translator::new(session), ..State::default() };
        let client = Client { out, state: Arc::new(Mutex::new(state)) };
        let this = client.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(reader);
            let mut line = Vec::new();
            loop {
                line.clear();
                match reader.read_until(b'\n', &mut line).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                if let Ok(message) = serde_json::from_slice(&line) {
                    this.receive(message, &on_event, &on_record);
                }
            }
            on_event(Event::Closed);
            let (controls, turns) = {
                let mut state = this.state.lock().unwrap();
                state.closed = true;
                (std::mem::take(&mut state.controls), std::mem::take(&mut state.turns))
            };
            controls.into_values().for_each(|tx| drop(tx.send(Err(GONE.into()))));
            turns.into_iter().for_each(|tx| drop(tx.send(Err(GONE.into()))));
        });
        client
    }

    fn receive(&self, mut message: Value, on_event: &impl Fn(Event), on_record: &impl Fn(Value)) {
        if message["type"] == "control_response" {
            let mut response = message["response"].take();
            let waiter = response["request_id"].as_str().and_then(|id| self.state.lock().unwrap().controls.remove(id));
            if let Some(tx) = waiter {
                let _ = tx.send(if response["subtype"] == "error" {
                    Err(response["error"].as_str().unwrap_or("Claude refused the request").to_owned())
                } else {
                    Ok(response["response"].take())
                });
            }
            return;
        }
        let unknown = message["type"] == "control_request" && !matches!(message["request"]["subtype"].as_str(), Some("can_use_tool" | "elicitation"));
        if unknown {
            let id = message["request_id"].clone();
            self.send(json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "Not supported" } }));
            return;
        }
        let outs = self.state.lock().unwrap().translator.feed(message);
        for out in outs {
            match out {
                Out::Event(event) => on_event(event),
                Out::Record(update) => on_record(update),
                Out::Done(result) => {
                    let turns = std::mem::take(&mut self.state.lock().unwrap().turns);
                    turns.into_iter().for_each(|tx| drop(tx.send(result.clone())));
                }
            }
        }
    }

    fn send(&self, message: Value) {
        let _ = self.out.send(Some(message.to_string()));
    }

    pub fn is_closed(&self) -> bool {
        self.state.lock().unwrap().closed
    }

    /// A control request, for example to change the model or mode.
    pub async fn control(&self, request: Value) -> Reply {
        let (tx, rx) = oneshot::channel();
        let id = {
            let mut state = self.state.lock().unwrap();
            if state.closed {
                return Err(GONE.into());
            }
            state.next += 1;
            let id = format!("aio-{}", state.next);
            state.controls.insert(id.clone(), tx);
            id
        };
        self.send(json!({ "type": "control_request", "request_id": id, "request": request }));
        rx.await.unwrap_or_else(|_| Err(GONE.into()))
    }

    /// Sends a message and waits for its turn to end. A message sent during a turn ends together with it.
    /// `id` becomes the message's UUID, which is used again to undo it.
    pub async fn prompt(&self, id: &str, content: Value) -> Result<String, String> {
        let (tx, rx) = oneshot::channel();
        {
            let mut state = self.state.lock().unwrap();
            if state.closed {
                return Err(GONE.into());
            }
            if !state.turns.is_empty() || state.translator.busy() {
                // A turn that has yet to begin starts one message without having read this one.
                tokio::spawn(self.clone().make_way(state.translator.started + u64::from(!state.translator.busy())));
            }
            state.turns.push(tx);
        }
        self.send(json!({ "type": "user", "uuid": id, "session_id": "", "parent_tool_use_id": null, "message": { "role": "user", "content": content } }));
        rx.await.unwrap_or_else(|_| Err(GONE.into()))
    }

    /// Claude reads a message sent while it works only after the current step. So a long command or subagent
    /// it waits for goes on in the background. `started` tells whether the message was read in the meantime.
    async fn make_way(self, started: u64) {
        let mut tries: HashMap<String, u32> = HashMap::new();
        loop {
            let ready = {
                let state = self.state.lock().unwrap();
                if state.closed || state.translator.interrupted || state.turns.is_empty() || state.translator.started > started {
                    return;
                }
                state.translator.movable(GRACE)
            };
            for tool in ready {
                let tries = tries.entry(tool.clone()).or_default();
                *tries += 1;
                // It answers `backgrounded: false` until it has registered the command, so it is asked again.
                if *tries <= 15 {
                    let _ = tokio::time::timeout(Duration::from_secs(5), self.control(json!({ "subtype": "background_tasks", "tool_use_id": tool }))).await;
                }
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }

    pub async fn interrupt(&self) -> Result<(), String> {
        self.state.lock().unwrap().translator.interrupted = true;
        self.control(json!({ "subtype": "interrupt", "cancel_queued": true })).await.map(drop)
    }

    pub fn answer_permission(&self, id: &str, option: Option<&str>, command: Option<String>) {
        let reply = self.state.lock().unwrap().translator.permission_reply(id, option, command);
        self.answer(id, reply);
    }

    pub fn answer_question(&self, id: &str, answer: &Value) {
        let reply = self.state.lock().unwrap().translator.question_reply(id, answer);
        self.answer(id, reply);
    }

    fn answer(&self, id: &str, reply: Option<Value>) {
        if let Some(reply) = reply {
            self.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": reply } }));
        }
    }
}

pub struct Claude {
    pub client: Client,
    /// The answer to the handshake: models, commands and account.
    pub hello: Value,
    child: tokio::sync::Mutex<Child>,
}

impl Claude {
    pub async fn start(
        program: PathBuf,
        session: &str,
        options: &Options,
        on_spawn: fn(&Child),
        on_event: impl Fn(Event) + Send + 'static,
        on_record: impl Fn(Value) + Send + 'static,
    ) -> Result<Self, String> {
        let mut command = if let Some(Remote(build)) = &options.remote {
            build(&options.arguments().iter().map(|arg| arg.to_string_lossy().into_owned()).collect::<Vec<_>>())
        } else {
            let mut command = Command::new(&program);
            command.args(options.arguments()).current_dir(&options.cwd);
            command
        };
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        for name in unwanted(options.own_login) {
            command.env_remove(name);
        }
        if let Some(folder) = options.config.as_ref().filter(|_| options.remote.is_none()) {
            command.env("CLAUDE_CONFIG_DIR", folder);
        }
        // Keeps the content of files before they change, so that one message can be undone along with its changes.
        command.env(CHECKPOINTING.0, CHECKPOINTING.1);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command.spawn().map_err(|e| format!("Could not start Claude Code ({}): {e}", program.display()))?;
        on_spawn(&child);
        let stdout = child.stdout.take().expect("stdout is piped");
        let stdin = child.stdin.take().expect("stdin is piped");
        let errors = tail(child.stderr.take().expect("stderr is piped"));
        let client = Client::new(session, stdout, stdin, on_event, on_record);
        let claude = Claude { client, hello: Value::Null, child: tokio::sync::Mutex::new(child) };

        let hello = claude.client.control(json!({ "subtype": "initialize", "hooks": null }));
        match tokio::time::timeout(Duration::from_secs(30), hello).await {
            Ok(Ok(hello)) => Ok(Claude { hello, ..claude }),
            Ok(Err(e)) => {
                // The CLI writes the real reason, such as a session that was not found, to stderr.
                tokio::time::sleep(Duration::from_millis(100)).await;
                let reason = errors.lock().unwrap().trim().to_owned();
                Err(if reason.is_empty() { e } else { reason })
            }
            Err(_) => Err("Claude did not answer within 30 seconds".into()),
        }
    }

    /// Closes the channel, so that the CLI stops by itself.
    pub fn hang_up(&self) {
        let _ = self.client.out.send(None);
    }

    /// Waits for the CLI to stop; it is forced to when that takes too long.
    pub async fn stop(&self) {
        self.hang_up();
        let mut child = self.child.lock().await;
        if tokio::time::timeout(Duration::from_secs(3), child.wait()).await.is_err() {
            let _ = child.kill().await;
        }
    }
}

/// Keeps the last lines of stderr, and keeps reading so that the process is never held up.
fn tail(stderr: impl AsyncRead + Unpin + Send + 'static) -> Arc<Mutex<String>> {
    let kept = Arc::new(Mutex::new(String::new()));
    let into = kept.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let mut kept = into.lock().unwrap();
            if kept.len() > 4000 {
                kept.clear();
            }
            kept.push_str(&line);
            kept.push('\n');
        }
    });
    kept
}

#[cfg(test)]
mod tests;
