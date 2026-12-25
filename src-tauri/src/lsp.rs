//! Code intelligence for agents: the language server of a project says where something is defined, where it is used and what is wrong.
//! Such programs use much memory, so one is only started when it is asked something, and stops after a few minutes without a question.

use crate::relay::tool;
use crate::tied;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, Url};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{Mutex, oneshot};

pub const SERVER: &str = "language";
pub const GUIDE: &str = "Precise answers about code from the project's language server: where a symbol is defined, every place that uses it, its type and documentation, the symbols of a file, and the problems in a file. \
Use it before renaming or changing something that is used in several places, and to check a file after editing it. Use your own search for plain text. \
The first question for a language takes longer, because the server has to read the project.";

const IDLE: Duration = Duration::from_secs(5 * 60);
/// Agents wait at most two minutes for an answer, and the user may have been asked something first.
const READY_WITHIN: Duration = Duration::from_secs(75);
const ANSWER_WITHIN: Duration = Duration::from_secs(30);
const AT_ONCE: usize = 2;
const SHOWN: usize = 80;

struct Language {
    name: &'static str,
    endings: &'static [(&'static str, &'static str)],
    /// Files that mark the folder of a project.
    marks: &'static [&'static str],
    servers: &'static [(&'static str, &'static [&'static str])],
    install: &'static str,
}

const LANGUAGES: &[Language] = &[
    Language {
        name: "TypeScript and JavaScript",
        endings: &[("ts", "typescript"), ("mts", "typescript"), ("cts", "typescript"), ("tsx", "typescriptreact"), ("js", "javascript"), ("mjs", "javascript"), ("cjs", "javascript"), ("jsx", "javascriptreact")],
        marks: &["tsconfig.json", "jsconfig.json", "package.json"],
        servers: &[("typescript-language-server", &["--stdio"])],
        install: "npm install -g typescript-language-server typescript",
    },
    Language { name: "Rust", endings: &[("rs", "rust")], marks: &["Cargo.toml"], servers: &[("rust-analyzer", &[])], install: "rustup component add rust-analyzer" },
    Language {
        name: "Python",
        endings: &[("py", "python"), ("pyi", "python")],
        marks: &["pyproject.toml", "setup.py", "requirements.txt"],
        servers: &[("basedpyright-langserver", &["--stdio"]), ("pyright-langserver", &["--stdio"]), ("pylsp", &[])],
        install: "npm install -g pyright",
    },
    Language { name: "Go", endings: &[("go", "go")], marks: &["go.work", "go.mod"], servers: &[("gopls", &[])], install: "go install golang.org/x/tools/gopls@latest" },
    Language {
        name: "C and C++",
        endings: &[("c", "c"), ("h", "c"), ("cc", "cpp"), ("cpp", "cpp"), ("cxx", "cpp"), ("hpp", "cpp")],
        marks: &["compile_commands.json", "CMakeLists.txt"],
        servers: &[("clangd", &[])],
        install: "winget install LLVM.LLVM",
    },
    Language { name: "PHP", endings: &[("php", "php")], marks: &["composer.json"], servers: &[("intelephense", &["--stdio"]), ("phpactor", &["language-server"])], install: "npm install -g intelephense" },
    Language { name: "C#", endings: &[("cs", "csharp")], marks: &[], servers: &[("csharp-ls", &[])], install: "dotnet tool install -g csharp-ls" },
    Language { name: "Luau", endings: &[("luau", "luau")], marks: &["default.project.json"], servers: &[("luau-lsp", &["lsp"])], install: "the program from https://github.com/JohnnyMorganz/luau-lsp/releases, in a folder on the PATH" },
    Language { name: "Lua", endings: &[("lua", "lua")], marks: &[".luarc.json"], servers: &[("lua-language-server", &[]), ("luau-lsp", &["lsp"])], install: "winget install LuaLS.lua-language-server" },
];

pub fn tools() -> Value {
    let file = json!({ "type": "string", "description": "The file, in the project or as a full path" });
    let place = json!({
        "file": file,
        "line": { "type": "integer", "minimum": 1, "description": "The line where the symbol is, counted from 1" },
        "symbol": { "type": "string", "description": "The symbol exactly as it is on that line" }
    });
    let at = ["file", "line", "symbol"];
    json!([
        tool("definition", "Where a symbol is defined, with its code.", place.clone(), &at, true),
        tool("references", "Every place in the project that uses a symbol, with the line of code. More reliable than a text search, because other things with the same name are left out.", place.clone(), &at, true),
        tool("describe", "The type or signature of a symbol and its documentation.", place, &at, true),
        tool("symbols", "The functions, classes and other symbols of a file with their lines. With query it searches the whole project by name, and file only says which language.", json!({ "file": file, "query": { "type": "string", "description": "Part of a name to find in the whole project" } }), &["file"], true),
        tool("problems", "Errors and warnings in a file as it is saved now, without building the project.", json!({ "file": file }), &["file"], true),
    ])
}

fn language(file: &Path) -> Option<(&'static Language, &'static str)> {
    let ending = file.extension()?.to_str()?.to_lowercase();
    LANGUAGES.iter().find_map(|language| language.endings.iter().find(|(known, _)| *known == ending).map(|(_, id)| (language, *id)))
}

/// Without the `\\?\` that Windows puts in front of paths, which language servers do not understand.
fn simple(path: &Path) -> PathBuf {
    path.to_str().and_then(|text| text.strip_prefix(r"\\?\")).filter(|text| text.as_bytes().get(1) == Some(&b':')).map_or_else(|| path.to_owned(), PathBuf::from)
}

struct Place {
    file: PathBuf,
    folder: PathBuf,
    /// The outermost folder in the session's folder that looks like a project of this language.
    root: PathBuf,
    language: &'static Language,
    id: &'static str,
}

fn locate(folders: &[PathBuf], file: &str) -> Result<Place, String> {
    if folders.first().is_none_or(|folder| crate::place::Place::of(folder).remote()) {
        return Err("This only works for projects on this computer.".into());
    }
    let path = std::fs::canonicalize(folders[0].join(crate::follow::windows_path(file))).map(|path| simple(&path)).map_err(|_| format!("There is no file {file}."))?;
    let folder = folders.iter().filter_map(|folder| std::fs::canonicalize(folder).ok()).map(|folder| simple(&folder)).find(|folder| path.starts_with(folder)).ok_or("That file is not in this project.")?;
    let (language, id) = language(&path).ok_or("No language server is known for this kind of file. Use your own search instead.")?;
    let root = path.ancestors().skip(1).take_while(|dir| dir.starts_with(&folder)).filter(|dir| language.marks.iter().any(|mark| dir.join(mark).is_file())).last().unwrap_or(&folder).to_owned();
    Ok(Place { file: path, folder, root, language, id })
}

fn find(place: &Place) -> Option<(PathBuf, &'static [&'static str])> {
    if let Some(path) = std::env::var_os("AIO_LSP") {
        return Some((path.into(), &[]));
    }
    let local = place.file.ancestors().skip(1).take_while(|dir| dir.starts_with(&place.folder)).map(|dir| dir.join("node_modules/.bin"));
    let path = std::env::var_os("PATH").unwrap_or_default();
    let folders: Vec<_> = local.chain(std::env::split_paths(&path)).collect();
    let endings: &[&str] = if cfg!(windows) { &[".exe", ".cmd"] } else { &[""] };
    place.language.servers.iter().find_map(|(name, args)| folders.iter().flat_map(|dir| endings.iter().map(move |ending| dir.join(format!("{name}{ending}")))).find(|file| file.is_file()).map(|file| (file, *args)))
}

type Waiting = std::sync::Mutex<HashMap<i64, oneshot::Sender<Result<Value, (i64, String)>>>>;

struct Running {
    child: Mutex<Child>,
    input: Mutex<ChildStdin>,
    next: AtomicI64,
    waiting: Waiting,
    /// What the server is busy with, such as reading the project.
    busy: std::sync::Mutex<HashSet<String>>,
    /// By file: how often its problems were told, and the last ones.
    problems: std::sync::Mutex<HashMap<PathBuf, (u64, Vec<Value>)>>,
    told: AtomicU64,
    open: Mutex<HashMap<PathBuf, (i64, u64)>>,
    abilities: std::sync::OnceLock<Value>,
    used: std::sync::Mutex<Instant>,
    started: Instant,
    ended: AtomicBool,
    last_words: std::sync::Mutex<String>,
}

#[derive(Default)]
pub struct Servers(Mutex<HashMap<(PathBuf, &'static str), Arc<Running>>>);

/// The key for a file, however a server writes its address.
fn key(path: &Path) -> PathBuf {
    if cfg!(windows) { path.to_string_lossy().replace('/', "\\").to_lowercase().into() } else { path.to_owned() }
}

fn path_of(uri: &str) -> Option<PathBuf> {
    Url::parse(&uri.replace("%3A", ":").replace("%3a", ":")).ok()?.to_file_path().ok()
}

/// Lighter than usual, and without running the project's own code: no build scripts, no macros as plugins, no `cargo check` after every change.
fn options(language: &Language) -> Value {
    if language.name != "Rust" {
        return Value::Null;
    }
    json!({ "cargo": { "buildScripts": { "enable": false } }, "procMacro": { "enable": false }, "checkOnSave": false, "cachePriming": { "enable": false } })
}

impl Running {
    async fn start(program: PathBuf, args: &[&str], root: &Path, language: &'static Language) -> Result<Arc<Self>, String> {
        let mut command = Command::new(&program);
        command.args(args.iter().map(OsString::from)).current_dir(root).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command.spawn().map_err(|e| format!("The language server could not be started: {e}"))?;
        tied::tie(&child);
        let (input, output, errors) = (child.stdin.take().ok_or("No input")?, child.stdout.take().ok_or("No output")?, child.stderr.take().ok_or("No errors")?);
        let now = Instant::now();
        let server = Arc::new(Self {
            child: Mutex::new(child),
            input: Mutex::new(input),
            next: AtomicI64::new(1),
            waiting: Waiting::default(),
            busy: Default::default(),
            problems: Default::default(),
            told: AtomicU64::new(0),
            open: Default::default(),
            abilities: Default::default(),
            used: std::sync::Mutex::new(now),
            started: now,
            ended: AtomicBool::new(false),
            last_words: Default::default(),
        });
        let mine = server.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(errors).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let mut last = mine.last_words.lock().unwrap();
                *last = format!("{}{}\n", last.chars().rev().take(600).collect::<Vec<_>>().into_iter().rev().collect::<String>(), line);
            }
        });
        tauri::async_runtime::spawn(listen(server.clone(), output, language));
        let address = Url::from_directory_path(root).map_err(|()| "That folder has no address.")?;
        let hello = json!({
            "processId": std::process::id(), "rootUri": address, "initializationOptions": options(language),
            "workspaceFolders": [{ "uri": address, "name": root.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default() }],
            "capabilities": {
                "general": { "positionEncodings": ["utf-16"] },
                "window": { "workDoneProgress": true },
                "workspace": { "configuration": true, "workspaceFolders": true, "symbol": {} },
                "textDocument": {
                    "synchronization": { "didSave": true }, "definition": { "linkSupport": true }, "references": {}, "hover": { "contentFormat": ["markdown", "plaintext"] },
                    "documentSymbol": { "hierarchicalDocumentSymbolSupport": true }, "publishDiagnostics": { "relatedInformation": false }, "diagnostic": {}
                }
            }
        });
        let answer = server.request("initialize", hello).await?;
        let _ = server.abilities.set(answer["capabilities"].clone());
        server.notify("initialized", json!({})).await?;
        // Some servers, such as Pyright, only begin once they were told the settings.
        server.notify("workspace/didChangeConfiguration", json!({ "settings": {} })).await?;
        Ok(server)
    }

    async fn write(&self, message: Value) -> Result<(), String> {
        let body = message.to_string();
        let mut input = self.input.lock().await;
        input.write_all(format!("Content-Length: {}\r\n\r\n{body}", body.len()).as_bytes()).await.map_err(|_| self.gone())
    }

    fn gone(&self) -> String {
        let last = self.last_words.lock().unwrap();
        let last = last.trim();
        format!("The language server stopped.{}", if last.is_empty() { String::new() } else { format!(" Its last words: {last}") })
    }

    async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        self.write(json!({ "jsonrpc": "2.0", "method": method, "params": params })).await
    }

    async fn once(&self, method: &str, params: &Value) -> Result<Value, (i64, String)> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.waiting.lock().unwrap().insert(id, tx);
        // Set before the list is emptied for the last time, so a question that comes too late is not left waiting.
        if self.ended.load(Ordering::SeqCst) {
            return Err((0, self.gone()));
        }
        self.write(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })).await.map_err(|e| (0, e))?;
        let answer = tokio::time::timeout(ANSWER_WITHIN, rx).await;
        self.waiting.lock().unwrap().remove(&id);
        match answer {
            Ok(Ok(answer)) => answer,
            Ok(Err(_)) => Err((0, self.gone())),
            Err(_) => Err((0, "The language server took too long to answer. Try again in a moment.".into())),
        }
    }

    /// Asked again when the server says that something changed while it was thinking.
    async fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        for _ in 0..5 {
            match self.once(method, &params).await {
                Err((-32801 | -32802, _)) => tokio::time::sleep(Duration::from_millis(800)).await,
                answer => return answer.map_err(|(_, text)| text),
            }
        }
        Err("The language server is still busy. Try again in a moment.".into())
    }

    /// Waits until the project has been read. The answer is whether it has.
    async fn ready(&self) -> bool {
        let begun = Instant::now();
        let mut calm = Instant::now();
        loop {
            if self.ended.load(Ordering::SeqCst) {
                return true;
            }
            if !self.busy.lock().unwrap().is_empty() {
                calm = Instant::now();
            }
            // Right after the start, it has not said yet what it is going to do.
            if calm.elapsed() > Duration::from_millis(600) && self.started.elapsed() > Duration::from_millis(2500) {
                return true;
            }
            if begun.elapsed() > READY_WITHIN {
                return false;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    /// Tells the server what is in the file now. The answer is whether that was new.
    async fn show(&self, file: &Path, id: &str) -> Result<(String, bool), String> {
        let text = tokio::fs::read(file).await.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).map_err(|e| e.to_string())?;
        let uri = Url::from_file_path(file).map_err(|()| "That file has no address.")?;
        let mut hash = DefaultHasher::new();
        text.hash(&mut hash);
        let hash = hash.finish();
        let mut open = self.open.lock().await;
        let known = open.get(&key(file)).copied();
        match known {
            Some((_, old)) if old == hash => return Ok((text, false)),
            Some((version, _)) => {
                self.notify("textDocument/didChange", json!({ "textDocument": { "uri": uri, "version": version + 1 }, "contentChanges": [{ "text": text }] })).await?;
                open.insert(key(file), (version + 1, hash));
            }
            None => {
                self.notify("textDocument/didOpen", json!({ "textDocument": { "uri": uri, "languageId": id, "version": 1, "text": text } })).await?;
                open.insert(key(file), (1, hash));
            }
        }
        Ok((text, true))
    }

    async fn stop(&self) {
        if !self.ended.load(Ordering::SeqCst) && tokio::time::timeout(Duration::from_secs(3), self.once("shutdown", &Value::Null)).await.is_ok() {
            let _ = self.notify("exit", Value::Null).await;
        }
        let mut child = self.child.lock().await;
        if tokio::time::timeout(Duration::from_secs(2), child.wait()).await.is_err() {
            let _ = child.kill().await;
        }
    }
}

async fn listen(server: Arc<Running>, output: ChildStdout, language: &'static Language) {
    let mut output = BufReader::new(output);
    while let Some(message) = read(&mut output).await {
        let id = &message["id"];
        let Some(method) = message["method"].as_str() else {
            if let Some(waiting) = id.as_i64().and_then(|id| server.waiting.lock().unwrap().remove(&id)) {
                let error = &message["error"];
                let _ = waiting.send(if error.is_null() { Ok(message["result"].clone()) } else { Err((error["code"].as_i64().unwrap_or(0), error["message"].as_str().unwrap_or("Unknown error").to_owned())) });
            }
            continue;
        };
        let params = &message["params"];
        match method {
            "$/progress" => {
                let token = params["token"].to_string();
                match params["value"]["kind"].as_str() {
                    Some("begin") => server.busy.lock().unwrap().insert(token),
                    Some("end") => server.busy.lock().unwrap().remove(&token),
                    _ => false,
                };
            }
            "textDocument/publishDiagnostics" => {
                if let Some(file) = params["uri"].as_str().and_then(path_of) {
                    let count = server.told.fetch_add(1, Ordering::Relaxed) + 1;
                    server.problems.lock().unwrap().insert(key(&file), (count, params["diagnostics"].as_array().cloned().unwrap_or_default()));
                }
            }
            _ => {}
        }
        if !id.is_null() {
            let result = match method {
                "workspace/configuration" => params["items"].as_array().into_iter().flatten().map(|item| if item["section"] == "rust-analyzer" { options(language) } else { Value::Null }).collect(),
                _ => Value::Null,
            };
            let _ = server.write(json!({ "jsonrpc": "2.0", "id": id, "result": result })).await;
        }
    }
    server.ended.store(true, Ordering::SeqCst);
    // Whoever is still waiting hears that it is over.
    server.waiting.lock().unwrap().clear();
}

async fn read(output: &mut BufReader<ChildStdout>) -> Option<Value> {
    let mut length = 0;
    loop {
        let mut line = String::new();
        if output.read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        let line = line.trim();
        if line.is_empty() && length > 0 {
            break;
        }
        if let Some((name, value)) = line.split_once(':') && name.eq_ignore_ascii_case("content-length") {
            length = value.trim().parse().ok()?;
        }
    }
    let mut body = vec![0; length];
    output.read_exact(&mut body).await.ok()?;
    serde_json::from_slice(&body).ok().or(Some(Value::Null))
}

/// Which server would answer, for the question to the user: `{ language, server, running, install }`.
#[tauri::command]
pub async fn lsp_about(servers: State<'_, Servers>, folders: Vec<PathBuf>, file: String) -> Result<Value, String> {
    let place = locate(&folders, &file)?;
    let found = find(&place);
    let running = servers.0.lock().await.get(&(key(&place.root), place.language.name)).is_some_and(|server| !server.ended.load(Ordering::SeqCst));
    Ok(json!({ "language": place.language.name, "server": found.as_ref().and_then(|(path, _)| path.file_stem()).map(|name| name.to_string_lossy().into_owned()), "path": found.map(|(path, _)| path), "root": place.root, "running": running, "install": place.language.install }))
}

async fn server_for(app: &AppHandle, place: &Place) -> Result<Arc<Running>, String> {
    let state = app.state::<Servers>();
    let mut all = state.0.lock().await;
    let key = (key(&place.root), place.language.name);
    all.retain(|_, server| !server.ended.load(Ordering::SeqCst));
    if let Some(server) = all.get(&key) {
        *server.used.lock().unwrap() = Instant::now();
        return Ok(server.clone());
    }
    let (program, args) = find(place).ok_or_else(|| format!("The language server for {} is not installed. It can be installed with: {}", place.language.name, place.language.install))?;
    while all.len() >= AT_ONCE {
        let oldest = all.iter().min_by_key(|(_, server)| *server.used.lock().unwrap()).map(|(key, _)| key.clone());
        if let Some(server) = oldest.and_then(|key| all.remove(&key)) {
            server.stop().await;
        }
    }
    let first = all.is_empty();
    let server = Running::start(program, args, &place.root, place.language).await?;
    all.insert(key, server.clone());
    if first {
        tauri::async_runtime::spawn(rest(app.clone()));
    }
    Ok(server)
}

/// Stops servers that nobody asked anything for a while, and ends itself when none is left.
async fn rest(app: AppHandle) {
    loop {
        tokio::time::sleep(Duration::from_secs(15)).await;
        let state = app.state::<Servers>();
        let mut all = state.0.lock().await;
        let idle: Vec<_> = all.iter().filter(|(_, server)| server.used.lock().unwrap().elapsed() > IDLE).map(|(key, _)| key.clone()).collect();
        for key in idle {
            if let Some(server) = all.remove(&key) {
                server.stop().await;
            }
        }
        if all.is_empty() {
            return;
        }
    }
}

pub async fn close(app: &AppHandle) {
    let all: Vec<_> = app.state::<Servers>().0.lock().await.drain().map(|(_, server)| server).collect();
    for server in all {
        let _ = server.child.lock().await.kill().await;
    }
}

/// Where the symbol is on that line, counted the way language servers do.
fn column(text: &str, line: usize, symbol: &str) -> Result<usize, String> {
    let lines: Vec<_> = text.lines().collect();
    let this = line.checked_sub(1).and_then(|at| lines.get(at)).ok_or_else(|| format!("The file has {} lines.", lines.len()))?;
    let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
    let on = |line: &str| {
        let whole = line.match_indices(symbol).find(|(at, _)| !(word(line[..*at].chars().next_back()) && word(symbol.chars().next())) && !(word(line[at + symbol.len()..].chars().next()) && word(symbol.chars().next_back())));
        whole.map(|(at, _)| line[..at].encode_utf16().count())
    };
    if symbol.trim().is_empty() {
        return Err("Say which symbol.".into());
    }
    on(this).ok_or_else(|| {
        let others: Vec<_> = lines.iter().enumerate().filter(|(_, line)| on(line).is_some()).take(8).map(|(at, _)| (at + 1).to_string()).collect();
        format!("“{symbol}” is not on line {line}, which is: {}\n{}", this.trim(), if others.is_empty() { "It is nowhere in this file.".to_owned() } else { format!("It is on line {}.", others.join(", ")) })
    })
}

/// `(file, first line, last line)`, counted from 0.
fn places(answer: &Value) -> Vec<(PathBuf, u64, u64)> {
    let list = answer.as_array().cloned().unwrap_or_else(|| if answer.is_null() { Vec::new() } else { vec![answer.clone()] });
    let mut out: Vec<_> = list
        .iter()
        .filter_map(|x| {
            let (uri, range) = if x["targetUri"].is_string() { (&x["targetUri"], &x["targetRange"]) } else { (&x["uri"], &x["range"]) };
            Some((path_of(uri.as_str()?)?, range["start"]["line"].as_u64()?, range["end"]["line"].as_u64()?))
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

fn name(folder: &Path, file: &Path) -> String {
    let (short, base) = (key(file), key(folder));
    if short.starts_with(&base) { file.components().skip(folder.components().count()).collect::<PathBuf>().to_string_lossy().replace('\\', "/") } else { file.to_string_lossy().into_owned() }
}

fn lines_of(file: &Path) -> Vec<String> {
    std::fs::read(file).map(|bytes| String::from_utf8_lossy(&bytes).lines().map(|line| line.chars().take(240).collect()).collect()).unwrap_or_default()
}

fn usage(folder: &Path, found: &[(PathBuf, u64, u64)]) -> String {
    let mut out = format!("{} in {} files\n", found.len(), found.iter().map(|(file, ..)| file).collect::<HashSet<_>>().len());
    let mut last: Option<(&PathBuf, Vec<String>)> = None;
    for (file, line, _) in found.iter().take(SHOWN) {
        if last.as_ref().is_none_or(|(known, _)| *known != file) {
            out += &format!("\n{}\n", name(folder, file));
            last = Some((file, lines_of(file)));
        }
        let code = last.as_ref().and_then(|(_, lines)| lines.get(*line as usize)).map(|line| line.trim()).unwrap_or_default();
        out += &format!("  {}: {code}\n", line + 1);
    }
    if found.len() > SHOWN {
        out += &format!("\n… and {} more", found.len() - SHOWN);
    }
    out
}

fn code(folder: &Path, (file, first, last): &(PathBuf, u64, u64)) -> String {
    let lines = lines_of(file);
    let last = (*last).min(first + 39);
    let body: Vec<_> = (*first..=last).filter_map(|at| lines.get(at as usize).map(|line| format!("{}: {line}", at + 1))).collect();
    format!("{}:{}\n{}", name(folder, file), first + 1, body.join("\n"))
}

fn words(contents: &Value) -> String {
    match contents {
        Value::String(text) => text.clone(),
        Value::Array(list) => list.iter().map(words).filter(|text| !text.is_empty()).collect::<Vec<_>>().join("\n\n"),
        Value::Object(_) => contents["value"].as_str().unwrap_or_default().to_owned(),
        _ => String::new(),
    }
}

fn kind(number: &Value) -> &'static str {
    const KINDS: [&str; 26] = [
        "file", "module", "namespace", "package", "class", "method", "property", "field", "constructor", "enum", "interface", "function", "variable", "constant", "string", "number", "boolean", "array", "object", "key", "null", "enum member",
        "struct", "event", "operator", "type parameter",
    ];
    number.as_u64().and_then(|n| KINDS.get((n as usize).wrapping_sub(1))).copied().unwrap_or("symbol")
}

fn outline(list: &Value, depth: usize, out: &mut Vec<String>) {
    for x in list.as_array().into_iter().flatten() {
        let range = if x["location"].is_object() { &x["location"]["range"] } else { &x["range"] };
        out.push(format!("{}{}: {} {}", "  ".repeat(depth), range["start"]["line"].as_u64().unwrap_or(0) + 1, kind(&x["kind"]), x["name"].as_str().unwrap_or_default()));
        // Variables inside functions are not worth the space.
        if depth < 2 && !matches!(kind(&x["kind"]), "function" | "method" | "constructor") {
            outline(&x["children"], depth + 1, out);
        }
    }
}

fn wrong(list: &[Value]) -> String {
    let mut list: Vec<_> = list.iter().filter(|x| x["severity"].as_u64().unwrap_or(1) <= 2).collect();
    list.sort_by_key(|x| (x["severity"].as_u64().unwrap_or(1), x["range"]["start"]["line"].as_u64()));
    let mut out: Vec<_> = list.iter().take(SHOWN).map(|x| format!("{} on line {}: {}", if x["severity"].as_u64().unwrap_or(1) == 1 { "Error" } else { "Warning" }, x["range"]["start"]["line"].as_u64().unwrap_or(0) + 1, x["message"].as_str().unwrap_or_default())).collect();
    if list.len() > SHOWN {
        out.push(format!("… and {} more", list.len() - SHOWN));
    }
    out.join("\n")
}

async fn problems(server: &Running, place: &Place, new: bool, before: u64) -> Result<String, String> {
    if server.abilities.get().is_some_and(|x| !x["diagnosticProvider"].is_null()) {
        let uri = Url::from_file_path(&place.file).map_err(|()| "That file has no address.")?;
        let answer = server.request("textDocument/diagnostic", json!({ "textDocument": { "uri": uri } })).await?;
        return Ok(wrong(answer["items"].as_array().map_or(&[], Vec::as_slice)));
    }
    let begun = Instant::now();
    let mut seen = (0, Instant::now());
    loop {
        let (count, list) = server.problems.lock().unwrap().get(&key(&place.file)).cloned().unwrap_or_default();
        if count != seen.0 {
            seen = (count, Instant::now());
        }
        // Servers often tell the simple problems first and the rest a moment later.
        if count > 0 && (!new || count > before) && seen.1.elapsed() > Duration::from_millis(1500) {
            return Ok(wrong(&list));
        }
        if begun.elapsed() > Duration::from_secs(20) {
            return if count > 0 { Ok(wrong(&list)) } else { Err("The language server said nothing about this file. Try again in a moment.".into()) };
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Answers one question. The interface has asked the user before the server was started.
#[tauri::command]
pub async fn lsp_ask(app: AppHandle, folders: Vec<PathBuf>, action: String, file: String, line: Option<usize>, symbol: Option<String>, query: Option<String>) -> Result<String, String> {
    let place = locate(&folders, &file)?;
    let server = server_for(&app, &place).await?;
    let before = server.told.load(Ordering::Relaxed);
    let (text, new) = server.show(&place.file, place.id).await?;
    if !server.ready().await {
        return Err("The language server is still reading the project. Go on with something else and ask again in a minute.".into());
    }
    let uri = Url::from_file_path(&place.file).map_err(|()| "That file has no address.")?;
    let document = json!({ "uri": uri });
    let result = match action.as_str() {
        "symbols" => {
            if let Some(query) = query.filter(|query| !query.trim().is_empty()) {
                let answer = server.request("workspace/symbol", json!({ "query": query.trim() })).await?;
                let list = answer.as_array().cloned().unwrap_or_default();
                let shown = list.iter().take(SHOWN).filter_map(|x| Some(format!("{}:{}: {} {}", name(&place.folder, &path_of(x["location"]["uri"].as_str()?)?), x["location"]["range"]["start"]["line"].as_u64().unwrap_or(0) + 1, kind(&x["kind"]), x["name"].as_str()?)));
                shown.collect::<Vec<_>>().join("\n")
            } else {
                let mut out = Vec::new();
                outline(&server.request("textDocument/documentSymbol", json!({ "textDocument": document })).await?, 0, &mut out);
                let more = out.len().saturating_sub(300);
                out.truncate(300);
                if more > 0 {
                    out.push(format!("… and {more} more"));
                }
                out.join("\n")
            }
        }
        "problems" => {
            let found = problems(&server, &place, new, before).await?;
            let rust = if place.language.name == "Rust" { " For everything the compiler finds, run cargo check." } else { "" };
            return Ok(if found.is_empty() { format!("No problems found in this file.{rust}") } else { format!("{found}\n{rust}").trim().to_owned() });
        }
        "definition" | "references" | "describe" => {
            let line = line.ok_or("Give the line.")?;
            let at = json!({ "textDocument": document, "position": { "line": line - 1.min(line), "character": column(&text, line, symbol.as_deref().unwrap_or_default().trim())? }, "context": { "includeDeclaration": true } });
            match action.as_str() {
                "definition" => places(&server.request("textDocument/definition", at).await?).iter().take(5).map(|found| code(&place.folder, found)).collect::<Vec<_>>().join("\n\n"),
                "references" => {
                    let found = places(&server.request("textDocument/references", at).await?);
                    if found.is_empty() { String::new() } else { usage(&place.folder, &found) }
                }
                _ => words(&server.request("textDocument/hover", at).await?["contents"]).chars().take(6000).collect(),
            }
        }
        _ => return Err(format!("Unknown tool: {action}")),
    };
    *server.used.lock().unwrap() = Instant::now();
    Ok(if result.trim().is_empty() { "Nothing found.".into() } else { result })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn symbols_are_found_as_whole_words() {
        let text = "let é = foobar(foo);\nnone\n";
        assert_eq!(column(text, 1, "foo"), Ok(15));
        assert_eq!(column(text, 1, "foobar"), Ok(8));
        assert!(column(text, 2, "foo").unwrap_err().ends_with("It is on line 1."));
        assert!(column(text, 1, "bar").unwrap_err().ends_with("It is nowhere in this file."));
        assert!(column(text, 9, "foo").is_err() && column(text, 0, "foo").is_err() && column(text, 1, " ").is_err());
    }

    #[test]
    fn answers_become_short_text() {
        let range = |a: u64, b: u64| json!({ "start": { "line": a, "character": 0 }, "end": { "line": b, "character": 1 } });
        let uri = if cfg!(windows) { "file:///d%3A/x/a.ts" } else { "file:///x/a.ts" };
        let file = PathBuf::from(if cfg!(windows) { r"d:\x\a.ts" } else { "/x/a.ts" });
        assert_eq!(places(&json!([{ "uri": uri, "range": range(3, 3) }, { "targetUri": uri, "targetRange": range(1, 2) }, { "uri": uri, "range": range(3, 3) }])), [(file.clone(), 1, 2), (file.clone(), 3, 3)]);
        assert!(places(&Value::Null).is_empty());
        let mut out = Vec::new();
        outline(&json!([{ "name": "A", "kind": 5, "range": range(0, 9), "children": [{ "name": "go", "kind": 6, "range": range(1, 3), "children": [{ "name": "x", "kind": 13, "range": range(2, 2) }] }] }]), 0, &mut out);
        assert_eq!(out, ["1: class A", "  2: method go"]);
        assert_eq!(wrong(&[json!({ "severity": 2, "message": "b", "range": range(0, 0) }), json!({ "severity": 1, "message": "a", "range": range(4, 4) }), json!({ "severity": 4, "message": "c", "range": range(1, 1) })]), "Error on line 5: a\nWarning on line 1: b");
        assert_eq!(words(&json!([{ "language": "ts", "value": "let a" }, "text"])), "let a\n\ntext");
        assert_eq!(name(file.parent().unwrap(), &file), "a.ts");
    }

    /// With a real server: `REAL_LSP="path" cargo test -- --ignored --nocapture real_server`, for a server for Python.
    #[test]
    #[ignore = "needs a language server"]
    fn real_server() {
        let root = simple(&std::fs::canonicalize(std::env::temp_dir()).unwrap()).join(format!("aio-lsp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("shop.py"), "def price(total: int) -> int:\n    return total * 2\n\nprint(price(3))\n").unwrap();
        std::fs::write(root.join("bill.py"), "from shop import price\n\nresult: str = price(4)\n").unwrap();
        let program = std::env::var_os("REAL_LSP").unwrap().into();
        tauri::async_runtime::block_on(async {
            let begun = Instant::now();
            let place = locate(std::slice::from_ref(&root), "shop.py").unwrap();
            let server = Running::start(program, &["--stdio"], &place.root, place.language).await.unwrap();
            eprintln!("started {:?}", begun.elapsed());
            let (text, _) = server.show(&place.file, place.id).await.unwrap();
            eprintln!("ready {} {:?} busy {:?}", server.ready().await, begun.elapsed(), server.busy.lock().unwrap());
            let at = json!({ "textDocument": { "uri": Url::from_file_path(&place.file).unwrap() }, "position": { "line": 0, "character": column(&text, 1, "price").unwrap() }, "context": { "includeDeclaration": true } });
            let found = places(&server.request("textDocument/references", at).await.unwrap());
            eprintln!("{} {:?}", usage(&root, &found), begun.elapsed());
            assert_eq!(found.len(), 4);
            let place = locate(std::slice::from_ref(&root), "bill.py").unwrap();
            let before = server.told.load(Ordering::Relaxed);
            let (_, new) = server.show(&place.file, place.id).await.unwrap();
            let wrong = problems(&server, &place, new, before).await;
            eprintln!("{wrong:?} {:?}", begun.elapsed());
            assert!(wrong.unwrap().contains("str"));
            server.stop().await;
        });
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finds_the_project_of_a_file() {
        let root = std::env::temp_dir().join(format!("aio-lsp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("app/src")).unwrap();
        std::fs::write(root.join("app/Cargo.toml"), "").unwrap();
        std::fs::write(root.join("app/src/a.rs"), "").unwrap();
        std::fs::write(root.join("a.txt"), "").unwrap();
        let place = locate(std::slice::from_ref(&root), "app/src/a.rs").unwrap();
        assert!(place.root.ends_with("app") && place.id == "rust");
        assert!(locate(std::slice::from_ref(&root), "a.txt").is_err() && locate(&[root.join("app")], "../a.txt").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
