//! Agent Client Protocol client (JSON-RPC, one message per line) for agent CLIs such as `devin acp`.
//! This crate knows nothing about the interface.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot};

/// Something the agent sends without being asked.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// The `params` of a `session/update`.
    Update(Value),
    /// The agent waits for permission; answer with [`Client::answer_permission`].
    Permission { id: Value, params: Value },
    /// The agent asks the user something; answer with [`Client::answer_question`].
    Question { id: Value, params: Value },
    /// The agent wants a command run (`terminal/*`); answer with [`Client::reply`].
    Terminal { id: Value, method: String, params: Value },
    /// A notification only Devin sends, named without its `_cognition.ai/` prefix.
    Notice { name: String, params: Value },
    /// The agent process ended or closed its output.
    Closed,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Error {
    /// An error the agent reported.
    Rpc { code: i64, message: String },
    /// The agent stopped before answering.
    Closed,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Rpc { code: -32000, message } => {
                write!(f, "{message} (run `devin auth login` in a terminal, then try again)")
            }
            Error::Rpc { message, .. } => f.write_str(message),
            Error::Closed => f.write_str("Devin stopped before answering"),
        }
    }
}

impl std::error::Error for Error {}

enum Out {
    Line(String),
    Close,
}

#[derive(Default)]
struct Pending {
    closed: bool,
    next_id: u64,
    waiting: HashMap<u64, oneshot::Sender<Result<Value, Error>>>,
}

#[derive(Clone)]
pub struct Client {
    out: mpsc::UnboundedSender<Out>,
    pending: Arc<Mutex<Pending>>,
}

impl Client {
    /// Must be called inside a tokio runtime.
    pub fn new(
        reader: impl AsyncRead + Unpin + Send + 'static,
        mut writer: impl AsyncWrite + Unpin + Send + 'static,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Self {
        let (out, mut rx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            while let Some(Out::Line(mut line)) = rx.recv().await {
                line.push('\n');
                if writer.write_all(line.as_bytes()).await.is_err() || writer.flush().await.is_err() {
                    break;
                }
            }
            let _ = writer.shutdown().await;
        });

        let client = Client { out, pending: Arc::default() };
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
                // Lines that are not JSON, such as stray log output, are ignored.
                if let Ok(message) = serde_json::from_slice::<Value>(&line) {
                    this.receive(message, &on_event);
                }
            }
            // Tell first, then fail the requests still waiting, so that
            // the receiver cannot reconnect before it knows this connection is gone.
            on_event(Event::Closed);
            let waiting = {
                let mut pending = this.pending.lock().unwrap();
                pending.closed = true;
                std::mem::take(&mut pending.waiting)
            };
            for (_, tx) in waiting {
                let _ = tx.send(Err(Error::Closed));
            }
        });
        client
    }

    fn receive(&self, mut message: Value, on_event: &impl Fn(Event)) {
        let method = message["method"].as_str().map(str::to_owned);
        let id = message.get("id").filter(|id| !id.is_null()).cloned();
        match (method, id) {
            (Some(method), Some(id)) if method == "session/request_permission" => {
                on_event(Event::Permission { id, params: message["params"].take() });
            }
            (Some(method), Some(id)) if method == "elicitation/create" => {
                on_event(Event::Question { id, params: message["params"].take() });
            }
            (Some(method), Some(id)) if method.starts_with("terminal/") => {
                on_event(Event::Terminal { id, params: message["params"].take(), method });
            }
            (Some(method), Some(id)) => self.send(json!({
                "jsonrpc": "2.0", "id": id,
                "error": { "code": -32601, "message": format!("{method} is not supported") }
            })),
            (Some(method), None) if method == "session/update" => {
                on_event(Event::Update(message["params"].take()));
            }
            (Some(method), None) => {
                if let Some(name) = method.strip_prefix("_cognition.ai/") {
                    on_event(Event::Notice { name: name.to_owned(), params: message["params"].take() });
                }
            }
            (None, Some(id)) => {
                let waiter = id.as_u64().and_then(|id| self.pending.lock().unwrap().waiting.remove(&id));
                if let Some(tx) = waiter {
                    let _ = tx.send(match message.get("error") {
                        Some(error) => Err(Error::Rpc {
                            code: error["code"].as_i64().unwrap_or_default(),
                            message: describe(error),
                        }),
                        None => Ok(message["result"].take()),
                    });
                }
            }
            (None, None) => {}
        }
    }

    fn send(&self, message: Value) {
        let _ = self.out.send(Out::Line(message.to_string()));
    }

    pub fn is_closed(&self) -> bool {
        self.pending.lock().unwrap().closed
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value, Error> {
        let (tx, rx) = oneshot::channel();
        let id = {
            let mut pending = self.pending.lock().unwrap();
            if pending.closed {
                return Err(Error::Closed);
            }
            pending.next_id += 1;
            let id = pending.next_id;
            pending.waiting.insert(id, tx);
            id
        };
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        rx.await.unwrap_or(Err(Error::Closed))
    }

    pub fn notify(&self, method: &str, params: Value) {
        self.send(json!({ "jsonrpc": "2.0", "method": method, "params": params }));
    }

    /// `answer` holds `action` (`accept`, `decline` or `cancel`) and, for `accept`, `content`.
    pub fn answer_question(&self, id: Value, answer: Value) {
        self.send(json!({ "jsonrpc": "2.0", "id": id, "result": answer }));
    }

    pub fn reply(&self, id: Value, answer: Result<Value, String>) {
        self.send(match answer {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err(message) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32603, "message": message } }),
        });
    }

    /// `None` means canceled, which the agent treats as not allowed.
    pub fn answer_permission(&self, id: Value, option: Option<String>) {
        let outcome = match option {
            Some(option) => json!({ "outcome": "selected", "optionId": option }),
            None => json!({ "outcome": "cancelled" }),
        };
        self.send(json!({ "jsonrpc": "2.0", "id": id, "result": { "outcome": outcome } }));
    }
}

fn describe(error: &Value) -> String {
    let message = error["message"].as_str().unwrap_or("Unknown error");
    match &error["data"] {
        Value::Null => message.to_owned(),
        Value::String(data) => format!("{message}: {data}"),
        data => match data["message"].as_str().or(data["details"].as_str()) {
            Some(detail) => format!("{message}: {detail}"),
            None => message.to_owned(),
        },
    }
}

/// Devin features that only open up when the client says it supports them.
/// Other agents ignore this.
fn capabilities() -> Value {
    ["revert", "revertByUserMessageId", "chains", "workspaceDirCommands", "mcp", "subagentControl"]
        .into_iter()
        .map(|name| (format!("cognition.ai/{name}"), Value::Bool(true)))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

/// The agent's CLI process and the connection to it.
pub struct Agent {
    pub client: Client,
    child: tokio::sync::Mutex<Child>,
}

impl Agent {
    /// Starts the CLI and does the ACP handshake. With `terminal`, the client runs the agent's commands.
    pub async fn start(
        mut command: Command,
        terminal: bool,
        on_spawn: fn(&Child),
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Self, String> {
        let program = command.as_std().get_program().to_string_lossy().into_owned();
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command
            .spawn()
            .map_err(|e| format!("Could not start {program}: {e}"))?;
        on_spawn(&child);
        let stdout = child.stdout.take().expect("stdout is piped");
        let stdin = child.stdin.take().expect("stdin is piped");
        let agent = Agent {
            client: Client::new(stdout, stdin, on_event),
            child: tokio::sync::Mutex::new(child),
        };

        let hello = agent.client.request("initialize", json!({
            "protocolVersion": 1,
            "clientCapabilities": { "terminal": terminal, "elicitation": { "form": {} }, "_meta": capabilities() },
            "clientInfo": { "name": "all-in-one-code", "title": "All in One Code", "version": env!("CARGO_PKG_VERSION") }
        }));
        let hello = tokio::time::timeout(Duration::from_secs(30), hello)
            .await
            .map_err(|_| "Devin did not answer within 30 seconds".to_owned())?
            .map_err(|e| e.to_string())?;
        match hello["protocolVersion"].as_u64() {
            Some(1) => Ok(agent),
            other => Err(format!("Unsupported ACP version: {other:?}")),
        }
    }

    /// Closes the channel so that the agent stops by itself; it is forced to when that takes too long.
    pub async fn stop(&self) {
        let _ = self.client.out.send(Out::Close);
        let mut child = self.child.lock().await;
        if tokio::time::timeout(Duration::from_secs(3), child.wait()).await.is_err() {
            let _ = child.kill().await;
        }
    }
}

#[cfg(test)]
mod tests;
