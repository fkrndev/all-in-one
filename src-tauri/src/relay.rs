//! Built-in MCP servers: agents run this very program with `--mcp`, and it passes every tool request
//! on to the app. The interface does the work, because the sessions, the permissions and the browser are there.

use crate::{agenda, computer, crossing, devserver, env_file, extras, lsp, notebook, preview, team, wake};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{OnceCell, oneshot};

pub const FLAG: &str = "--mcp";
/// The user may be in the middle of answering a question about permission.
const PATIENCE: Duration = Duration::from_secs(120);

#[derive(Default)]
pub struct Relay {
    /// The address and key with which the MCP servers reach this app.
    door: OnceCell<(String, String)>,
    next: AtomicU64,
    waiting: std::sync::Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    /// Devin only assigns the session ID after its MCP servers were named, so the caller is matched to it afterwards.
    callers: std::sync::Mutex<HashMap<String, String>>,
}

impl Relay {
    /// Program, arguments and environment for one server. `kind` is the name of the server.
    pub async fn entry(&self, app: &AppHandle, kind: &str, folder: &str, caller: &str) -> Option<(PathBuf, Vec<String>, Vec<(&'static str, String)>)> {
        let (address, key) = self.door.get_or_try_init(|| open_door(app.clone())).await.ok()?;
        let mut environment = vec![
            ("AIO_RELAY", address.clone()),
            ("AIO_RELAY_KEY", key.clone()),
            ("AIO_RELAY_KIND", kind.to_owned()),
            ("AIO_RELAY_FOLDER", folder.to_owned()),
            ("AIO_RELAY_CALLER", caller.to_owned()),
        ];
        if kind == preview::SERVER && app.state::<preview::Preview>().verify.load(Ordering::Relaxed) {
            environment.push(("AIO_RELAY_VERIFY", "1".into()));
        }
        if kind == notebook::SERVER {
            environment.push(("AIO_RELAY_NOTES", notebook::path(app, folder)?.to_string_lossy().into_owned()));
        }
        Some((std::env::current_exe().ok()?, vec![FLAG.into()], environment))
    }

    pub fn name(&self, caller: &str, session: &str) {
        self.callers.lock().unwrap().insert(caller.to_owned(), session.to_owned());
    }
}

/// The interface's answer to one request from an agent.
#[tauri::command]
pub fn agent_reply(relay: State<'_, Relay>, id: u64, result: Value) {
    if let Some(waiting) = relay.waiting.lock().unwrap().remove(&id) {
        let _ = waiting.send(result);
    }
}

async fn open_door(app: AppHandle) -> Result<(String, String), String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
    let address = listener.local_addr().map_err(|e| e.to_string())?.to_string();
    let key = uuid::Uuid::new_v4().simple().to_string();
    let expected = key.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tauri::async_runtime::spawn(answer(app.clone(), stream, expected.clone()));
        }
    });
    Ok((address, key))
}

async fn answer(app: AppHandle, stream: TcpStream, expected: String) {
    let (read, mut write) = stream.into_split();
    let mut lines = tokio::io::BufReader::new(read).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(mut call) = serde_json::from_str::<Value>(&line) else { return };
        if call["key"] != expected.as_str() {
            return;
        }
        let relay = app.state::<Relay>();
        let id = relay.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        relay.waiting.lock().unwrap().insert(id, tx);
        let caller = call["caller"].as_str().unwrap_or_default().to_owned();
        let caller = relay.callers.lock().unwrap().get(&caller).cloned().unwrap_or(caller);
        let _ = app.emit("agent-call", json!({ "id": id, "kind": call["kind"].take(), "folder": call["folder"].take(), "caller": caller, "tool": call["tool"].take(), "args": call["args"].take() }));
        let result = match tokio::time::timeout(PATIENCE, rx).await {
            Ok(Ok(result)) => result,
            _ => failure("All in One Code did not answer in time."),
        };
        relay.waiting.lock().unwrap().remove(&id);
        if write.write_all(format!("{result}\n").as_bytes()).await.is_err() {
            return;
        }
    }
}

fn failure(text: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": true })
}

pub fn tool(name: &str, description: &str, properties: Value, required: &[&str], safe: bool) -> Value {
    json!({ "name": name, "description": description, "inputSchema": { "type": "object", "properties": properties, "required": required }, "annotations": { "readOnlyHint": safe } })
}

fn tools(kind: &str) -> Value {
    match kind {
        preview::SERVER => preview::tools(),
        agenda::SERVER => agenda::tools(),
        crossing::SERVER => crossing::tools(),
        computer::SERVER => computer::tools(),
        wake::SERVER => wake::tools(),
        lsp::SERVER => lsp::tools(),
        env_file::SERVER => env_file::tools(),
        extras::SERVER => extras::tools(),
        notebook::SERVER => notebook::tools(),
        _ => team::tools(kind),
    }
}

/// The names of all tools of one server.
pub fn names(kind: &str) -> Vec<String> {
    tools(kind).as_array().into_iter().flatten().filter_map(|t| t["name"].as_str()).map(str::to_owned).collect()
}

/// An MCP server over stdin and stdout, run by the agent. It stops as soon as the agent closes its input.
pub fn serve() {
    let setting = |name: &str| std::env::var(name).unwrap_or_default();
    let (address, key, folder, caller, kind) = (setting("AIO_RELAY"), setting("AIO_RELAY_KEY"), setting("AIO_RELAY_FOLDER"), setting("AIO_RELAY_CALLER"), setting("AIO_RELAY_KIND"));
    let ask = move |tool: &Value, args: &Value| -> Result<Value, String> {
        let mut stream = std::net::TcpStream::connect(&address).map_err(|_| "All in One Code is not running.".to_owned())?;
        writeln!(stream, "{}", json!({ "key": key, "kind": kind, "folder": folder, "caller": caller, "tool": tool, "args": args })).map_err(|e| e.to_string())?;
        let mut line = String::new();
        BufReader::new(stream).read_line(&mut line).map_err(|e| e.to_string())?;
        serde_json::from_str(&line).map_err(|_| "All in One Code closed.".to_owned())
    };
    let kind = setting("AIO_RELAY_KIND");
    let ask = std::sync::Arc::new(ask);
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
        let (ask, kind) = (ask.clone(), kind.clone());
        let reply = move || {
            let Some(reply) = respond(&kind, &message, &*ask) else { return };
            let mut out = std::io::stdout().lock();
            let _ = writeln!(out, "{reply}").and_then(|()| out.flush());
        };
        // Tools can take long, and agents may use several at once.
        std::thread::spawn(reply);
    }
}

fn respond(kind: &str, message: &Value, ask: &dyn Fn(&Value, &Value) -> Result<Value, String>) -> Option<Value> {
    // Notifications get no answer.
    let id = message.get("id")?.clone();
    let params = &message["params"];
    let result = match message["method"].as_str()? {
        "initialize" => json!({
            "protocolVersion": params["protocolVersion"].as_str().unwrap_or("2025-06-18"), "capabilities": { "tools": {} },
            "serverInfo": { "name": kind, "version": env!("CARGO_PKG_VERSION") },
            "instructions": match kind {
                preview::SERVER => {
                    let folder = std::env::var_os("AIO_RELAY_FOLDER").unwrap_or_default();
                    let verify = std::env::var_os("AIO_RELAY_VERIFY").is_some() && devserver::verifies(folder.as_ref());
                    format!("{}{}", preview::GUIDE, if verify { preview::VERIFY } else { "" })
                }
                agenda::SERVER => agenda::GUIDE.to_owned(),
                crossing::SERVER => crossing::GUIDE.to_owned(),
                computer::SERVER => computer::GUIDE.to_owned(),
                wake::SERVER => wake::GUIDE.to_owned(),
                lsp::SERVER => lsp::GUIDE.to_owned(),
                env_file::SERVER => env_file::GUIDE.to_owned(),
                extras::SERVER => extras::guide(std::env::var_os(extras::FOR).is_some()),
                // Read again for every session, so that each one begins with what the others found out.
                notebook::SERVER => notebook::guide(std::path::Path::new(&std::env::var_os("AIO_RELAY_NOTES").unwrap_or_default())),
                _ => team::guide(kind),
            },
        }),
        // Devin has a list of steps of its own.
        "tools/list" if std::env::var_os(extras::FOR).is_some() => json!({ "tools": tools(kind).as_array().into_iter().flatten().filter(|t| t["name"] != "set_steps").collect::<Vec<_>>() }),
        "tools/list" => json!({ "tools": tools(kind) }),
        "tools/call" => ask(&params["name"], &params["arguments"]).unwrap_or_else(|e| failure(&e)),
        "ping" => json!({}),
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Method not found" } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_server_speaks_mcp() {
        let ask = |tool: &Value, args: &Value| if tool == "click" { Ok(json!({ "content": [args] })) } else { Err("dead".to_owned()) };
        for (kind, count) in [("preview", 10), ("schedule", 3), ("sessions", 4), ("computer", 8), ("wake", 9), ("language", 5), ("forms", 2), ("app", 6), ("notes", 3), ("devin", 3), ("claude", 3), ("muse", 3)] {
            let say = |message: Value| respond(kind, &message, &ask);
            let hello = say(json!({ "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } })).unwrap();
            assert_eq!((&hello["result"]["protocolVersion"], &hello["result"]["serverInfo"]["name"]), (&json!("2025-03-26"), &json!(kind)));
            assert!(say(json!({ "method": "notifications/initialized" })).is_none());
            assert_eq!(say(json!({ "id": 2, "method": "tools/list" })).unwrap()["result"]["tools"].as_array().unwrap().len(), count);
            assert_eq!(names(kind).len(), count);
            assert_eq!(say(json!({ "id": "x", "method": "tools/call", "params": { "name": "click", "arguments": { "ref": "e1" } } })).unwrap()["result"]["content"][0]["ref"], "e1");
            assert_eq!(say(json!({ "id": 3, "method": "tools/call", "params": { "name": "other" } })).unwrap()["result"]["isError"], true);
            assert_eq!(say(json!({ "id": 4, "method": "server/discover" })).unwrap()["error"]["code"], -32601);
        }
        assert!(team::guide("devin").contains("Devin") && !team::guide("claude").contains("Devin"));
    }
}
