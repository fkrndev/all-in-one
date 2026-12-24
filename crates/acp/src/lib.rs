//! Klien Agent Client Protocol (JSON-RPC per baris) untuk CLI agent seperti `devin acp`.
//! Crate ini tidak tahu apa-apa soal tampilan.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot};

/// Sesuatu yang dikirim agent tanpa kita minta.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// Isi `params` dari `session/update`.
    Update(Value),
    /// Agent menunggu izin; jawab dengan [`Client::answer_permission`].
    Permission { id: Value, params: Value },
    /// Agent bertanya kepada pengguna; jawab dengan [`Client::answer_question`].
    Question { id: Value, params: Value },
    /// Pemberitahuan khusus Devin, dengan nama tanpa awalan `_cognition.ai/`.
    Notice { name: String, params: Value },
    /// Proses agent berhenti atau menutup salurannya.
    Closed,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Error {
    /// Galat yang dilaporkan agent.
    Rpc { code: i64, message: String },
    /// Agent berhenti sebelum menjawab.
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
    /// Harus dipanggil di dalam runtime tokio.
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
                // Baris yang bukan JSON (misalnya log nyasar) diabaikan.
                if let Ok(message) = serde_json::from_slice::<Value>(&line) {
                    this.receive(message, &on_event);
                }
            }
            // Beri tahu dulu, baru gagalkan permintaan yang masih menunggu, supaya
            // penerima tidak sempat menyambung ulang sebelum tahu sambungan ini putus.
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

    /// `answer` berisi `action` (`accept`, `decline`, atau `cancel`) dan `content` untuk `accept`.
    pub fn answer_question(&self, id: Value, answer: Value) {
        self.send(json!({ "jsonrpc": "2.0", "id": id, "result": answer }));
    }

    /// `None` berarti dibatalkan, yang diperlakukan agent sebagai tidak diizinkan.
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

/// Fitur khusus Devin yang hanya dibuka kalau aplikasinya menyatakan mendukungnya.
/// Agent lain mengabaikannya.
fn capabilities() -> Value {
    ["revert", "revertByUserMessageId", "chains", "workspaceDirCommands", "mcp", "subagentControl"]
        .into_iter()
        .map(|name| (format!("cognition.ai/{name}"), Value::Bool(true)))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

/// Proses CLI agent beserta sambungannya.
pub struct Agent {
    pub client: Client,
    child: tokio::sync::Mutex<Child>,
}

impl Agent {
    /// Menjalankan CLI dan melakukan jabat tangan ACP.
    pub async fn start(
        program: &Path,
        args: &[&str],
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Self, String> {
        let mut command = Command::new(program);
        command
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command
            .spawn()
            .map_err(|e| format!("Could not start {}: {e}", program.display()))?;
        let stdout = child.stdout.take().expect("stdout is piped");
        let stdin = child.stdin.take().expect("stdin is piped");
        let agent = Agent {
            client: Client::new(stdout, stdin, on_event),
            child: tokio::sync::Mutex::new(child),
        };

        let hello = agent.client.request("initialize", json!({
            "protocolVersion": 1,
            "clientCapabilities": { "elicitation": { "form": {} }, "_meta": capabilities() },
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

    /// Menutup saluran supaya agent berhenti sendiri; dipaksa kalau terlalu lama.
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
