//! Built-in MCP servers. Agents reach them in this running app, over HTTP on this computer, so that no session needs programs of its own.
//! Only in WSL, from where that address cannot be reached, they run this very program with `--mcp`, and it passes the requests on.
//! The interface does the work, because the sessions, the permissions and the browser are there.

use crate::{agenda, chats, computer, crossing, devserver, env_file, extras, lsp, notebook, preview, team, wake};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};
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
    /// The address for agents that ask over HTTP, and who may: each server of each session has a key of its own.
    web: OnceCell<String>,
    seats: std::sync::Mutex<HashMap<String, Seat>>,
}

/// One server as one session sees it.
#[derive(Clone, Default)]
pub struct Seat {
    kind: String,
    folder: String,
    caller: String,
    /// Asks the agent to look at its changes in the preview.
    verify: bool,
    notes: PathBuf,
    /// For agents that show their steps by themselves.
    pub steps: bool,
    /// What to say about the code map of this project.
    pub map: String,
}

impl Seat {
    fn new(app: &AppHandle, kind: &str, folder: &str, caller: &str) -> Option<Self> {
        Some(Self {
            kind: kind.into(), folder: folder.into(), caller: caller.into(),
            verify: kind == preview::SERVER && app.state::<preview::Preview>().verify.load(Ordering::Relaxed),
            notes: if kind == notebook::SERVER { notebook::path(app, folder)? } else { PathBuf::new() },
            ..Self::default()
        })
    }
}

impl Relay {
    /// The address and the key of one server.
    pub async fn visit(&self, app: &AppHandle, kind: &str, folder: &str, caller: &str, fill: impl FnOnce(&mut Seat)) -> Option<(String, String)> {
        let address = self.web.get_or_try_init(|| open_web(app.clone())).await.ok()?;
        let mut seat = Seat::new(app, kind, folder, caller)?;
        fill(&mut seat);
        let key = uuid::Uuid::new_v4().simple().to_string();
        self.seats.lock().unwrap().insert(key.clone(), seat);
        // The name of the project is only there for people who look at a configuration.
        let project = std::path::Path::new(folder).file_name().unwrap_or_default().to_string_lossy().bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
        Some((format!("http://{address}/mcp/{kind}?project={project}"), key))
    }

    /// Program, arguments and environment for one server. `kind` is the name of the server.
    pub async fn entry(&self, app: &AppHandle, kind: &str, folder: &str, caller: &str, fill: impl FnOnce(&mut Seat)) -> Option<(PathBuf, Vec<String>, Vec<(&'static str, String)>)> {
        let (address, key) = self.door.get_or_try_init(|| open_door(app.clone())).await.ok()?;
        let mut seat = Seat::new(app, kind, folder, caller)?;
        fill(&mut seat);
        let mut environment = vec![("AIO_RELAY", address.clone()), ("AIO_RELAY_KEY", key.clone()), ("AIO_RELAY_KIND", seat.kind), ("AIO_RELAY_FOLDER", seat.folder), ("AIO_RELAY_CALLER", seat.caller)];
        if seat.verify {
            environment.push(("AIO_RELAY_VERIFY", "1".into()));
        }
        if kind == notebook::SERVER {
            environment.push(("AIO_RELAY_NOTES", seat.notes.to_string_lossy().into_owned()));
        }
        if seat.steps {
            environment.push(("AIO_RELAY_FOR", "1".into()));
        }
        if !seat.map.is_empty() {
            environment.push(("AIO_RELAY_MAP", seat.map));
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
        let caller = call["caller"].as_str().unwrap_or_default().to_owned();
        let result = pass(&app, call["kind"].take(), call["folder"].take(), &caller, call["tool"].take(), call["args"].take()).await;
        if write.write_all(format!("{result}\n").as_bytes()).await.is_err() {
            return;
        }
    }
}

/// Has the interface do one tool request.
pub async fn pass(app: &AppHandle, kind: Value, folder: Value, caller: &str, tool: Value, args: Value) -> Value {
    let relay = app.state::<Relay>();
    let id = relay.next.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    relay.waiting.lock().unwrap().insert(id, tx);
    let caller = relay.callers.lock().unwrap().get(caller).cloned().unwrap_or(caller.to_owned());
    let _ = app.emit("agent-call", json!({ "id": id, "kind": kind, "folder": folder, "caller": caller, "tool": tool, "args": args }));
    let result = match tokio::time::timeout(PATIENCE, rx).await {
        Ok(Ok(result)) => result,
        _ => failure("All in One Code did not answer in time."),
    };
    relay.waiting.lock().unwrap().remove(&id);
    result
}

async fn open_web(app: AppHandle) -> Result<String, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
    let address = listener.local_addr().map_err(|e| e.to_string())?.to_string();
    tauri::async_runtime::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = serve_web(&app, stream).await;
            });
        }
    });
    Ok(address)
}

/// One request: the method, the headers in lower case, and the body.
struct Asked {
    method: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

async fn receive(stream: &mut (impl tokio::io::AsyncBufRead + Unpin)) -> std::io::Result<Option<Asked>> {
    const HEAD: u64 = 64 * 1024;
    const BODY: usize = 32 * 1024 * 1024;
    let mut head = Vec::new();
    let mut limited = (&mut *stream).take(HEAD);
    while !head.ends_with(b"\r\n\r\n") {
        if limited.read_until(b'\n', &mut head).await? == 0 {
            return Ok(None);
        }
    }
    let head = String::from_utf8_lossy(&head).into_owned();
    let mut lines = head.split("\r\n");
    let method = lines.next().and_then(|line| line.split(' ').next()).unwrap_or_default().to_owned();
    let headers: HashMap<_, _> = lines.filter_map(|line| line.split_once(':')).map(|(name, value)| (name.trim().to_lowercase(), value.trim().to_owned())).collect();
    let mut body = Vec::new();
    if headers.get("transfer-encoding").is_some_and(|how| how.eq_ignore_ascii_case("chunked")) {
        loop {
            let mut size = String::new();
            stream.read_line(&mut size).await?;
            let size = usize::from_str_radix(size.split(';').next().unwrap_or_default().trim(), 16).unwrap_or(0);
            if size == 0 || body.len() + size > BODY {
                break;
            }
            let from = body.len();
            body.resize(from + size, 0);
            stream.read_exact(&mut body[from..]).await?;
            stream.read_exact(&mut [0; 2]).await?;
        }
    } else {
        let size = headers.get("content-length").and_then(|size| size.parse().ok()).unwrap_or(0);
        if size > BODY {
            return Ok(None);
        }
        body.resize(size, 0);
        stream.read_exact(&mut body).await?;
    }
    Ok(Some(Asked { method, headers, body }))
}

fn plain(status: &str, kind: &str, body: &str) -> String {
    format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

async fn serve_web(app: &AppHandle, stream: TcpStream) -> std::io::Result<()> {
    let (read, mut write) = stream.into_split();
    let mut read = tokio::io::BufReader::new(read);
    let Some(asked) = tokio::time::timeout(Duration::from_secs(30), receive(&mut read)).await.unwrap_or(Ok(None))? else { return Ok(()) };
    let key = asked.headers.get("authorization").and_then(|value| value.strip_prefix("Bearer ")).unwrap_or_default();
    let seat = app.state::<Relay>().seats.lock().unwrap().get(key).cloned();
    // A web page in a browser always names where it comes from; agents do not.
    let Some(seat) = seat.filter(|_| !asked.headers.contains_key("origin")) else {
        return write.write_all(plain("403 Forbidden", "text/plain", "").as_bytes()).await;
    };
    if asked.method != "POST" {
        return write.write_all(plain("405 Method Not Allowed", "text/plain", "").as_bytes()).await;
    }
    let Ok(message) = serde_json::from_slice::<Value>(&asked.body) else {
        return write.write_all(plain("400 Bad Request", "text/plain", "").as_bytes()).await;
    };
    if message["method"] != "tools/call" {
        // Only tools have to be asked for elsewhere.
        let reply = match respond(&seat, &message, &|_, _| Err(String::new())) {
            Some(reply) => plain("200 OK", "application/json", &reply.to_string()),
            None => plain("202 Accepted", "text/plain", ""),
        };
        return write.write_all(reply.as_bytes()).await;
    }
    // The user may have to answer first. The beginning is sent at once, because agents give up on an address that stays silent.
    write.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n: working\n\n").await?;
    let mut params = message["params"].clone();
    let doing = pass(app, seat.kind.clone().into(), seat.folder.clone().into(), &seat.caller, params["name"].take(), params["arguments"].take());
    tokio::pin!(doing);
    let result = loop {
        tokio::select! {
            result = &mut doing => break result,
            () = tokio::time::sleep(Duration::from_secs(10)) => write.write_all(b": working\n\n").await?,
        }
    };
    let reply = json!({ "jsonrpc": "2.0", "id": message["id"], "result": result });
    write.write_all(format!("event: message\ndata: {reply}\n\n").as_bytes()).await?;
    write.shutdown().await
}

fn failure(text: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": true })
}

pub fn tool(name: &str, description: &str, properties: Value, required: &[&str], safe: bool) -> Value {
    json!({ "name": name, "description": description, "inputSchema": { "type": "object", "properties": properties, "required": required }, "annotations": { "readOnlyHint": safe } })
}

pub(crate) fn tools(kind: &str) -> Value {
    match kind {
        preview::SERVER => preview::tools(),
        agenda::SERVER => agenda::tools(),
        crossing::SERVER => crossing::tools(),
        chats::SERVER => chats::tools(),
        computer::SERVER => computer::tools(),
        wake::SERVER => wake::tools(),
        lsp::SERVER => lsp::tools(),
        env_file::SERVER => env_file::tools(),
        extras::SERVER => extras::tools(),
        notebook::SERVER => notebook::tools(),
        _ => team::tools(kind),
    }
}

/// What one server tells an agent about itself, and its tools. For agents that cannot speak MCP.
pub fn describe(app: &AppHandle, kind: &str, folder: &str) -> Option<(String, Value)> {
    let seat = Seat::new(app, kind, folder, "")?;
    let hello = respond(&seat, &json!({ "id": 1, "method": "initialize" }), &|_, _| Err(String::new()))?;
    Some((hello["result"]["instructions"].as_str().unwrap_or_default().to_owned(), tools(kind)))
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
    let seat = std::sync::Arc::new(Seat {
        kind: setting("AIO_RELAY_KIND"), folder: setting("AIO_RELAY_FOLDER"), caller: String::new(), verify: std::env::var_os("AIO_RELAY_VERIFY").is_some(),
        notes: setting("AIO_RELAY_NOTES").into(), steps: std::env::var_os("AIO_RELAY_FOR").is_some(), map: setting("AIO_RELAY_MAP"),
    });
    let ask = std::sync::Arc::new(ask);
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
        let (ask, seat) = (ask.clone(), seat.clone());
        let reply = move || {
            let Some(reply) = respond(&seat, &message, &*ask) else { return };
            let mut out = std::io::stdout().lock();
            let _ = writeln!(out, "{reply}").and_then(|()| out.flush());
        };
        // Tools can take long, and agents may use several at once.
        std::thread::spawn(reply);
    }
}

fn respond(seat: &Seat, message: &Value, ask: &dyn Fn(&Value, &Value) -> Result<Value, String>) -> Option<Value> {
    let kind = seat.kind.as_str();
    // Notifications get no answer.
    let id = message.get("id")?.clone();
    let params = &message["params"];
    let result = match message["method"].as_str()? {
        "initialize" => json!({
            "protocolVersion": params["protocolVersion"].as_str().unwrap_or("2025-06-18"), "capabilities": { "tools": {} },
            "serverInfo": { "name": kind, "version": env!("CARGO_PKG_VERSION") },
            "instructions": match kind {
                preview::SERVER => format!("{}{}", preview::GUIDE, if seat.verify && devserver::verifies(seat.folder.as_ref()) { preview::VERIFY } else { "" }),
                agenda::SERVER => agenda::GUIDE.to_owned(),
                crossing::SERVER => crossing::GUIDE.to_owned(),
                chats::SERVER => chats::GUIDE.to_owned(),
                computer::SERVER => computer::GUIDE.to_owned(),
                wake::SERVER => wake::GUIDE.to_owned(),
                lsp::SERVER => lsp::GUIDE.to_owned(),
                env_file::SERVER => env_file::GUIDE.to_owned(),
                extras::SERVER => extras::guide(seat.steps, &seat.map),
                // Read again for every session, so that each one begins with what the others found out.
                notebook::SERVER => notebook::guide(&seat.notes),
                _ => team::guide(kind),
            },
        }),
        // Devin has a list of steps of its own.
        "tools/list" if seat.steps => json!({ "tools": tools(kind).as_array().into_iter().flatten().filter(|t| t["name"] != "set_steps").collect::<Vec<_>>() }),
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
        for (kind, count) in [("preview", 10), ("schedule", 3), ("sessions", 4), ("computer", 8), ("wake", 9), ("language", 5), ("forms", 2), ("app", 7), ("notes", 3), ("devin", 3), ("claude", 3), ("muse", 3), ("whatsapp", 9)] {
            let seat = Seat { kind: kind.into(), ..Seat::default() };
            let say = |message: Value| respond(&seat, &message, &ask);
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

    #[test]
    fn requests_arrive_whole() {
        let get = |text: &str| tauri::async_runtime::block_on(async { receive(&mut tokio::io::BufReader::new(text.as_bytes())).await.ok().flatten() });
        let one = get("POST /mcp/app HTTP/1.1\r\nHost: x\r\nAUTHORIZATION: Bearer k\r\nContent-Length: 5\r\n\r\nhello").unwrap();
        assert_eq!((one.method.as_str(), one.headers["authorization"].as_str(), one.body.as_slice()), ("POST", "Bearer k", b"hello".as_slice()));
        assert_eq!(get("POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n").unwrap().body, b"abcde");
        assert!(get("POST / HTTP/1.1\r\nContent-Length: 9\r\n\r\nshort").is_none() && get("").is_none() && get("POST / HTTP/1.1\r\nContent-Length: 99999999999\r\n\r\n").is_none());
    }
}
