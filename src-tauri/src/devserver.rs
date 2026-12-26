//! The project's dev server for the Preview panel. The command comes from `.claude/launch.json` (the format Claude Code
//! Desktop uses), or from `package.json` when that file is missing. The address is read from what the server prints.

use crate::place::Place;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};

const KEEP: usize = 400;
const GROUP: &str = "aio-group:";

struct Server {
    pid: u32,
    /// The process group in WSL: ending `wsl.exe` alone would leave the server running.
    group: Option<(Place, u32)>,
    info: Value,
    log: Vec<String>,
}

#[derive(Default, Clone)]
pub struct Servers {
    all: Arc<Mutex<HashMap<u32, Server>>>,
    next: Arc<AtomicU32>,
}

/// Removes `//` and `/* */` comments outside of strings, because this file may have them.
pub fn plain_json(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.trim_start_matches('\u{feff}').chars().peekable();
    let mut inside = false;
    while let Some(c) = chars.next() {
        if inside {
            out.push(c);
            if c == '\\' {
                out.extend(chars.next());
            }
            inside = c != '"';
        } else if c == '"' {
            inside = true;
            out.push(c);
        } else if c == '/' && chars.peek() == Some(&'/') {
            while chars.peek().is_some_and(|c| *c != '\n') {
                chars.next();
            }
        } else if c == '/' && chars.peek() == Some(&'*') {
            chars.next();
            let mut last = ' ';
            for c in chars.by_ref() {
                if last == '*' && c == '/' {
                    break;
                }
                last = c;
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn read(path: PathBuf) -> Option<Value> {
    serde_json::from_str(&plain_json(&std::fs::read_to_string(path).ok()?)).ok()
}

/// Servers that can run in this folder: `{ name, command, args, cwd?, env?, port?, url? }`.
pub fn found(cwd: &Path) -> Vec<Value> {
    if let Some(launch) = read(cwd.join(".claude/launch.json")) {
        return launch["configurations"].as_array().into_iter().flatten().filter(|c| c["runtimeExecutable"].is_string() || c["url"].is_string()).map(|c| {
            json!({ "name": c["name"].as_str().unwrap_or("server"), "command": c["runtimeExecutable"], "args": c["runtimeArgs"].as_array().cloned().unwrap_or_default(), "cwd": c["cwd"], "env": c["env"], "port": c["port"], "url": c["url"] })
        }).collect();
    }
    let Some(package) = read(cwd.join("package.json")) else { return Vec::new() };
    let runner = [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lockb", "bun"), ("bun.lock", "bun")].iter().find(|(lock, _)| cwd.join(lock).is_file()).map_or("npm", |(_, name)| name);
    ["dev", "start", "serve"].iter().filter(|name| package["scripts"][**name].is_string()).take(1).map(|name| json!({ "name": name, "command": runner, "args": ["run", name] })).collect()
}

/// `"autoVerify": false` in launch.json turns off checking by itself for this project.
pub fn verifies(cwd: &Path) -> bool {
    read(cwd.join(".claude/launch.json")).is_none_or(|launch| launch["autoVerify"] != false) && !found(cwd).is_empty()
}

#[tauri::command]
pub fn dev_servers(servers: State<'_, Servers>, cwd: PathBuf) -> Value {
    let running: Vec<_> = servers.all.lock().unwrap().values().filter(|s| s.info["folder"] == json!(cwd)).map(|s| s.info.clone()).collect();
    json!({ "found": found(&cwd), "running": running })
}

/// The first local address in one line of output.
fn address(line: &str) -> Option<String> {
    let start = line.find("http://").or_else(|| line.find("https://"))?;
    let url: String = line[start..].chars().take_while(|c| !c.is_whitespace() && !"\"'`<>)]},".contains(*c) || *c == ']' && line[start..].contains("[::")).collect();
    let host = url.split("://").nth(1)?;
    let host = ["0.0.0.0", "[::1]", "[::]", "127.0.0.1", "localhost"].into_iter().find(|h| host.starts_with(h))?;
    Some(if ["0.0.0.0", "[::]", "[::1]"].contains(&host) { url.replacen(host, "localhost", 1) } else { url }.trim_end_matches('.').to_owned())
}

/// Without colors and terminal control codes.
fn clean(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            chars.by_ref().skip_while(|c| *c == '[' || *c == '(').find(|c| c.is_ascii_alphabetic());
        } else if !c.is_control() || c == '\t' {
            out.push(c);
        }
    }
    out
}

impl Servers {
    fn hear(&self, app: &AppHandle, id: u32, pipe: impl AsyncRead + Unpin + Send + 'static) {
        let (this, app) = (self.clone(), app.clone());
        tauri::async_runtime::spawn(async move {
            let mut reader = BufReader::new(pipe);
            let mut bytes = Vec::new();
            while matches!(reader.read_until(b'\n', &mut bytes).await, Ok(n) if n > 0) {
                let line = clean(&String::from_utf8_lossy(&bytes));
                bytes.clear();
                let mut all = this.all.lock().unwrap();
                let Some(server) = all.get_mut(&id) else { return };
                if let Some(group) = line.strip_prefix(GROUP).and_then(|n| n.trim().parse().ok()) {
                    server.group = Some((Place::of(server.info["folder"].as_str().unwrap_or_default()), group));
                    continue;
                }
                let fresh = server.info["url"].is_null().then(|| address(&line)).flatten();
                server.log.push(line);
                if server.log.len() > KEEP {
                    server.log.remove(0);
                }
                if let Some(url) = fresh {
                    server.info["url"] = url.into();
                    let _ = app.emit("dev-server", &server.info);
                }
            }
        });
    }

    pub async fn stop_all(&self) {
        let all: Vec<_> = self.all.lock().unwrap().drain().map(|(_, s)| (s.pid, s.group)).collect();
        for (pid, group) in all {
            kill(pid, group).await;
        }
    }
}

/// `npm run dev` starts other processes below it, so the whole tree is stopped.
pub async fn kill(pid: u32, group: Option<(Place, u32)>) {
    if let Some((place, group)) = group {
        let _ = place.shell(&format!("kill -- -{group}"), &[], 10).await;
    }
    let mut command = tokio::process::Command::new(if cfg!(windows) { "taskkill" } else { "kill" });
    if cfg!(windows) { command.args(["/T", "/F", "/PID", &pid.to_string()]) } else { command.arg(pid.to_string()) };
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let _ = tokio::time::timeout(Duration::from_secs(10), command.stdout(Stdio::null()).stderr(Stdio::null()).status()).await;
}

#[tauri::command]
pub async fn start_dev_server(app: AppHandle, servers: State<'_, Servers>, cwd: PathBuf, name: String) -> Result<Value, String> {
    let wanted = found(&cwd).into_iter().find(|c| c["name"] == name.as_str()).ok_or_else(|| format!("There is no server “{name}” in this project."))?;
    if let Some(running) = servers.all.lock().unwrap().values().find(|s| s.info["folder"] == json!(cwd) && s.info["name"] == name.as_str()) {
        return Ok(running.info.clone());
    }
    let Some(program) = wanted["command"].as_str() else { return Ok(json!({ "name": name, "url": wanted["url"], "folder": cwd })) };
    let args: Vec<_> = wanted["args"].as_array().into_iter().flatten().filter_map(|a| a.as_str().map(str::to_owned).or_else(|| a.is_number().then(|| a.to_string()))).collect();
    // `npm` and its relatives are .cmd files on Windows, which only cmd recognizes.
    let place = Place::of(&cwd);
    let mut command = if place.remote() {
        let inner = wanted["cwd"].as_str().map_or(cwd.clone(), |sub| cwd.join(sub));
        let env: Vec<(String, String)> = wanted["env"].as_object().into_iter().flatten().map(|(k, v)| (k.clone(), v.as_str().map_or_else(|| v.to_string(), str::to_owned))).collect();
        let env: Vec<_> = [("NO_COLOR", "1"), ("BROWSER", "none")].into_iter().chain(env.iter().map(|(k, v)| (k.as_str(), v.as_str()))).filter(|(k, _)| k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')).collect();
        let start = format!("echo {GROUP}$$; exec \"$@\"");
        let argv: Vec<_> = ["setsid", "sh", "-c", &start, "sh", program].into_iter().chain(args.iter().map(String::as_str)).collect();
        place.command(&inner.to_string_lossy(), &argv, &env)
    } else if cfg!(windows) {
        let mut c = tokio::process::Command::new("cmd");
        c.args(["/d", "/c", program]);
        c
    } else {
        tokio::process::Command::new(program)
    };
    if !place.remote() {
        command.args(&args).current_dir(wanted["cwd"].as_str().map_or(cwd.clone(), |sub| cwd.join(sub)));
    }
    command.env("NO_COLOR", "1").env("FORCE_COLOR", "0").env("BROWSER", "none");
    for (key, value) in wanted["env"].as_object().into_iter().flatten() {
        command.env(key, value.as_str().map_or_else(|| value.to_string(), str::to_owned));
    }
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|e| format!("Could not start {program}: {e}"))?;
    crate::tied::tie(&child);
    let id = servers.next.fetch_add(1, Ordering::Relaxed) + 1;
    let info = json!({ "id": id, "name": name, "folder": cwd, "command": format!("{program} {}", args.join(" ")).trim(), "url": null, "code": null });
    servers.all.lock().unwrap().insert(id, Server { pid: child.id().unwrap_or(0), group: None, info: info.clone(), log: Vec::new() });
    if let Some(out) = child.stdout.take() {
        servers.hear(&app, id, out);
    }
    if let Some(err) = child.stderr.take() {
        servers.hear(&app, id, err);
    }
    // Some servers do not print their address, but launch.json already names the port.
    if let Some(port) = wanted["port"].as_u64() {
        let (this, app) = (servers.inner().clone(), app.clone());
        tauri::async_runtime::spawn(async move {
            for _ in 0..240 {
                tokio::time::sleep(Duration::from_millis(500)).await;
                if !this.all.lock().unwrap().get(&id).is_some_and(|s| s.info["url"].is_null()) {
                    return;
                }
                if tokio::net::TcpStream::connect(("localhost", port as u16)).await.is_ok() {
                    if let Some(server) = this.all.lock().unwrap().get_mut(&id).filter(|s| s.info["url"].is_null()) {
                        server.info["url"] = format!("http://localhost:{port}").into();
                        let _ = app.emit("dev-server", &server.info);
                    }
                    return;
                }
            }
        });
    }
    let this = servers.inner().clone();
    tauri::async_runtime::spawn(async move {
        let code = child.wait().await.ok().and_then(|status| status.code());
        tokio::time::sleep(Duration::from_millis(200)).await;
        if let Some(mut server) = this.all.lock().unwrap().remove(&id) {
            server.info["code"] = code.unwrap_or(-1).into();
            server.info["log"] = server.log.join("\n").into();
            let _ = app.emit("dev-server", &server.info);
        }
    });
    Ok(info)
}

#[tauri::command]
pub async fn stop_dev_server(servers: State<'_, Servers>, id: u32) -> Result<(), String> {
    let found = servers.all.lock().unwrap().get(&id).map(|s| (s.pid, s.group.clone()));
    if let Some((pid, group)) = found {
        kill(pid, group).await;
    }
    Ok(())
}

#[tauri::command]
pub fn dev_server_log(servers: State<'_, Servers>, id: u32) -> Option<String> {
    servers.all.lock().unwrap().get(&id).map(|s| s.log.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn servers_come_from_launch_json_or_package_json() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        assert!(found(root).is_empty() && !verifies(root));
        std::fs::write(root.join("package.json"), r#"{ "scripts": { "build": "x", "start": "node a", "dev": "vite" } }"#).unwrap();
        std::fs::write(root.join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(found(root), [json!({ "name": "dev", "command": "pnpm", "args": ["run", "dev"] })]);
        assert!(verifies(root));
        std::fs::create_dir(root.join(".claude")).unwrap();
        std::fs::write(root.join(".claude/launch.json"), "{ // comment\n \"autoVerify\": false, /* two */ \"configurations\": [{ \"name\": \"api // not comment\", \"runtimeExecutable\": \"node\", \"runtimeArgs\": [\"s.js\"], \"port\": 81 }, { \"name\": \"broken\" }] }").unwrap();
        let list = found(root);
        assert_eq!((list.len(), &list[0]["name"], &list[0]["port"]), (1, &json!("api // not comment"), &json!(81)));
        assert!(!verifies(root));
    }

    #[test]
    fn addresses_are_found_in_what_servers_print() {
        assert_eq!(address(&clean("  \u{1b}[32m➜\u{1b}[39m  Local:   \u{1b}[36mhttp://localhost:\u{1b}[1m5173\u{1b}[22m/\u{1b}[39m")).unwrap(), "http://localhost:5173/");
        assert_eq!(address("Serving on http://0.0.0.0:8000/ (http://0.0.0.0:8000/) ...").unwrap(), "http://localhost:8000/");
        assert_eq!(address("listening at http://[::]:3000").unwrap(), "http://localhost:3000");
        assert_eq!(address("running (http://127.0.0.1:4000).").unwrap(), "http://127.0.0.1:4000");
        assert_eq!(address("docs: https://vitejs.dev/config"), None);
    }
}
