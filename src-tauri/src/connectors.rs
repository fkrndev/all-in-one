//! Menambah, menghapus, dan login ke konektor (server MCP) lewat CLI masing-masing agent.
//! Aplikasi ini tidak menyimpan token atau kata sandinya: isinya langsung diteruskan ke CLI, yang menaruhnya di
//! pengaturan milik agent itu sendiri.

use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

const GITHUB: &str = "https://api.githubcopilot.com/mcp/";
/// Server database resmi dari Google. Versinya dipatok supaya tidak berubah tanpa diperiksa.
const TOOLBOX: &str = "@toolbox-sdk/server@1.21.0";

struct Server {
    name: String,
    /// Bentuk yang sama dengan berkas `.mcp.json`.
    config: Value,
    client: Option<(String, String)>,
}

fn field<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input[key].as_str().map(str::trim).filter(|text| !text.is_empty())
}

fn need<'a>(input: &'a Value, key: &str, what: &str) -> Result<&'a str, String> {
    field(input, key).ok_or_else(|| format!("Fill in the {what}."))
}

fn checked(name: &str) -> Result<&str, String> {
    let good = !name.is_empty() && name.len() <= 40 && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if good { Ok(name) } else { Err("Use only letters, numbers, - and _ in the name.".into()) }
}

fn http(name: &str, url: &str, headers: Value) -> Server {
    let mut config = json!({ "type": "http", "url": url });
    if headers.as_object().is_some_and(|headers| !headers.is_empty()) {
        config["headers"] = headers;
    }
    Server { name: name.into(), config, client: None }
}

/// Isian formulir menjadi server yang akan dipasang.
fn servers(kind: &str, input: &Value) -> Result<Vec<Server>, String> {
    Ok(match kind {
        "github" => {
            let mut headers = json!({ "Authorization": format!("Bearer {}", need(input, "token", "token")?) });
            if input["readOnly"] == true {
                headers["X-MCP-Readonly"] = "true".into();
            }
            vec![http("github", GITHUB, headers)]
        }
        "google" => {
            let client = (need(input, "clientId", "client ID")?.to_owned(), need(input, "clientSecret", "client secret")?.to_owned());
            let chosen: Vec<_> = [("gmail", "gmail"), ("drive", "google-drive"), ("sheets", "google-sheets")].into_iter().filter(|(key, _)| input[*key] == true).collect();
            if chosen.is_empty() {
                return Err("Choose at least one of Gmail, Drive and Sheets.".into());
            }
            chosen.into_iter().map(|(key, name)| Server { client: Some(client.clone()), ..http(name, &format!("https://{key}mcp.googleapis.com/mcp/v1"), Value::Null) }).collect()
        }
        "database" => {
            let engine = need(input, "engine", "database type")?;
            let environment = match engine {
                "postgres" | "mysql" => {
                    let prefix = engine.to_uppercase();
                    let mut out = serde_json::Map::new();
                    for (key, name, what) in [("host", "HOST", "host"), ("port", "PORT", "port"), ("database", "DATABASE", "database name"), ("user", "USER", "user name")] {
                        out.insert(format!("{prefix}_{name}"), need(input, key, what)?.into());
                    }
                    // Spasinya bisa berarti, jadi tidak dipangkas. Server resminya menolak kata sandi kosong.
                    let password = input["password"].as_str().filter(|text| !text.is_empty()).ok_or("The connector needs a database account with a password.")?;
                    out.insert(format!("{prefix}_PASSWORD"), password.into());
                    out
                }
                // Berkas yang belum ada akan dibuat kosong begitu saja, dan itu hampir pasti salah ketik.
                "sqlite" if !field(input, "path").is_some_and(|path| PathBuf::from(path).is_file()) => return Err("That database file does not exist.".into()),
                "sqlite" => [("SQLITE_DATABASE".to_owned(), need(input, "path", "database file")?.into())].into_iter().collect(),
                _ => return Err("Choose PostgreSQL, MySQL or SQLite.".into()),
            };
            let set = if engine == "sqlite" { engine.to_owned() } else { format!("{engine}/data") };
            // Di Windows `npx` adalah berkas perintah, jadi harus lewat `cmd`.
            let (command, mut args) = if cfg!(windows) { ("cmd", vec!["/c", "npx"]) } else { ("npx", vec![]) };
            let prebuilt = format!("--prebuilt={set}");
            args.extend(["-y", TOOLBOX, &prebuilt, "--stdio"]);
            vec![Server { name: field(input, "name").unwrap_or("database").into(), config: json!({ "type": "stdio", "command": command, "args": args, "env": environment }), client: None }]
        }
        "other" => {
            let url = need(input, "url", "address")?;
            if !(url.starts_with("https://") || url.starts_with("http://localhost") || url.starts_with("http://127.0.0.1")) {
                return Err("The address has to start with https://".into());
            }
            let headers = field(input, "token").map_or(Value::Null, |token| json!({ "Authorization": format!("Bearer {token}") }));
            vec![http(need(input, "name", "name")?, url, headers)]
        }
        _ => return Err(format!("Unknown connector: {kind}")),
    })
}

fn texts(value: &Value) -> impl Iterator<Item = String> {
    value.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned)
}

/// Argumen, masukan, dan lingkungan untuk CLI. Claude membaca isinya lewat masukan, jadi rahasianya tidak tampil di daftar
/// proses. Devin hanya menerimanya sebagai argumen.
fn command(agent: &str, server: &Server) -> (Vec<String>, Option<String>, Option<(&'static str, String)>) {
    let mut args: Vec<String> = Vec::new();
    let config = &server.config;
    if agent == "claude" {
        args.extend(["mcp", "add-json", &server.name, "-", "--scope", "user"].map(str::to_owned));
        let mut config = config.clone();
        let secret = server.client.as_ref().map(|(id, secret)| {
            config["oauth"] = json!({ "clientId": id });
            args.push("--client-secret".into());
            ("MCP_CLIENT_SECRET", secret.clone())
        });
        return (args, Some(config.to_string()), secret);
    }
    args.extend(["mcp", "add", &server.name, "--scope", "user"].map(str::to_owned));
    if let Some(url) = config["url"].as_str() {
        args.extend(["--transport", "http", "--url", url].map(str::to_owned));
        for (name, value) in config["headers"].as_object().into_iter().flatten() {
            args.extend(["-H".to_owned(), format!("{name}: {}", value.as_str().unwrap_or_default())]);
        }
        if let Some((id, secret)) = &server.client {
            args.extend(["--oauth-client-id", id, "--oauth-client-secret", secret].map(str::to_owned));
        }
    } else {
        for (name, value) in config["env"].as_object().into_iter().flatten() {
            args.extend(["-e".to_owned(), format!("{name}={}", value.as_str().unwrap_or_default())]);
        }
        args.push("--".into());
        args.extend(config["command"].as_str().map(str::to_owned));
        args.extend(texts(&config["args"]));
    }
    (args, None, None)
}

fn program(agent: &str) -> PathBuf {
    if agent == "claude" { crate::claude_sessions::program() } else { crate::program() }
}

async fn run(agent: &str, args: Vec<String>, input: Option<String>, secret: Option<(&'static str, String)>, seconds: u64) -> Result<String, String> {
    let mut command = Command::new(program(agent));
    command.args(args).env("NO_COLOR", "1").kill_on_drop(true).stdout(Stdio::piped()).stderr(Stdio::piped());
    command.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).envs(secret);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(input.as_bytes()).await.map_err(|e| e.to_string())?;
    }
    let output = tokio::time::timeout(Duration::from_secs(seconds), child.wait_with_output()).await.map_err(|_| "It took too long to answer.".to_owned())?.map_err(|e| e.to_string())?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim().to_owned();
    if output.status.success() {
        return Ok(text(&output.stdout));
    }
    let error = text(&output.stderr);
    Err(if error.is_empty() { text(&output.stdout) } else { error })
}

/// Memasang ke setiap agent yang dipilih. Jawabannya `[{ agent, name, error }]`, karena yang satu bisa gagal sendiri.
#[tauri::command]
pub async fn add_connector(kind: String, input: Value, agents: Vec<String>) -> Result<Vec<Value>, String> {
    let servers = servers(&kind, &input)?;
    for server in &servers {
        checked(&server.name)?;
    }
    if agents.is_empty() {
        return Err("Choose Devin, Claude or both.".into());
    }
    if kind == "database" {
        check(&servers[0].config).await?;
    }
    let mut out = Vec::new();
    for agent in &agents {
        for server in &servers {
            let (args, input, secret) = command(agent, server);
            let error = run(agent, args, input, secret, 60).await.err();
            out.push(json!({ "agent": agent, "name": server.name, "signIn": server.client.is_some(), "error": error }));
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn remove_connector(agent: String, name: String) -> Result<(), String> {
    let name = name.strip_prefix('-').map_or(Ok(name.as_str()), |_| Err(format!("Invalid name: {name}")))?;
    run(&agent, ["mcp", "remove", name, "--scope", "user"].map(str::to_owned).to_vec(), None, None, 60).await.map(drop)
}

/// Membuka halaman login di browser dan menunggu sampai selesai. Loginnya disimpan CLI, bukan aplikasi ini.
#[tauri::command]
pub async fn sign_in_connector(agent: String, name: String) -> Result<(), String> {
    if name.starts_with('-') {
        return Err(format!("Invalid name: {name}"));
    }
    run(&agent, ["mcp", "login", &name].map(str::to_owned).to_vec(), None, None, 300).await.map(drop)
}

/// Menyalakan server databasenya sebentar, supaya alamat atau kata sandi yang salah ketahuan sebelum disimpan.
async fn check(config: &Value) -> Result<(), String> {
    let mut command = Command::new(config["command"].as_str().unwrap_or_default());
    command.args(texts(&config["args"])).kill_on_drop(true).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    command.envs(config["env"].as_object().into_iter().flatten().map(|(name, value)| (name, value.as_str().unwrap_or_default())));
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|e| format!("Node.js is needed for the database connector: {e}"))?;
    let (Some(mut stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else { return Err("The connector did not start.".into()) };
    let talk = async {
        let hello = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "all-in-one-code", "version": env!("CARGO_PKG_VERSION") } } });
        let look = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "execute_sql", "arguments": { "sql": "SELECT 1" } } });
        let ready = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        for message in [hello, ready, look] {
            stdin.write_all(format!("{message}\n").as_bytes()).await.ok()?;
        }
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(answer) = serde_json::from_str::<Value>(&line) else { continue };
            if answer["id"] == 2 {
                let failed = answer["error"].is_object() || answer["result"]["isError"] == true;
                let text = answer["error"]["message"].as_str().or(answer["result"]["content"][0]["text"].as_str()).unwrap_or("Unknown error");
                return Some(if failed { Err(text.to_owned()) } else { Ok(()) });
            }
        }
        None
    };
    // Pesan terakhirnya biasanya menjelaskan kenapa servernya berhenti.
    let last = Arc::new(Mutex::new(String::new()));
    let log = last.clone();
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if !line.trim().is_empty() {
                *log.lock().unwrap() = line;
            }
        }
    });
    // Yang pertama kali mengunduh servernya dulu.
    let answer = tokio::time::timeout(Duration::from_secs(120), talk).await;
    // Servernya berhenti sendiri begitu masukannya ditutup.
    drop(stdin);
    let why = match answer {
        Ok(Some(Ok(()))) => return Ok(()),
        Ok(Some(Err(e))) => e,
        Ok(None) => {
            tokio::time::sleep(Duration::from_millis(200)).await;
            last.lock().unwrap().clone()
        }
        Err(_) => "it did not answer in time".into(),
    };
    Err(format!("The database could not be reached: {why}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Dengan server yang sungguhan: `cargo test -- --ignored database`. Mengunduhnya kalau belum ada.
    #[tokio::test]
    #[ignore = "perlu Node.js dan internet"]
    async fn a_real_database_is_checked() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("toko.db");
        std::fs::write(&path, "").unwrap();
        let good = servers("database", &json!({ "engine": "sqlite", "path": path })).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(check(&good[0].config).await, Ok(()));
        let bad = servers("database", &json!({ "engine": "mysql", "host": "127.0.0.1", "port": "1", "database": "x", "user": "x", "password": "x" })).unwrap_or_else(|e| panic!("{e}"));
        let error = check(&bad[0].config).await.unwrap_err();
        println!("{error}");
        assert!(error.contains("could not be reached"));
    }

    #[test]
    fn forms_become_servers() {
        let made = servers("google", &json!({ "clientId": " id ", "clientSecret": "s", "gmail": true, "sheets": true })).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(made.iter().map(|s| (s.name.as_str(), s.config["url"].as_str().unwrap())).collect::<Vec<_>>(), [("gmail", "https://gmailmcp.googleapis.com/mcp/v1"), ("google-sheets", "https://sheetsmcp.googleapis.com/mcp/v1")]);
        let (args, input, secret) = command("claude", &made[0]);
        assert_eq!(args, ["mcp", "add-json", "gmail", "-", "--scope", "user", "--client-secret"]);
        assert_eq!((serde_json::from_str::<Value>(&input.unwrap()).unwrap()["oauth"]["clientId"].clone(), secret), (json!("id"), Some(("MCP_CLIENT_SECRET", "s".into()))));
        assert_eq!(command("devin", &made[0]).0[3..], ["--scope", "user", "--transport", "http", "--url", "https://gmailmcp.googleapis.com/mcp/v1", "--oauth-client-id", "id", "--oauth-client-secret", "s"]);

        let made = servers("database", &json!({ "engine": "mysql", "host": "localhost", "port": "3306", "database": "toko", "user": "root", "password": " p" })).unwrap_or_else(|e| panic!("{e}"));
        let args = command("devin", &made[0]).0.join(" ");
        assert!(args.starts_with("mcp add database --scope user -e ") && args.contains("-e MYSQL_PASSWORD= p ") && args.ends_with("@toolbox-sdk/server@1.21.0 --prebuilt=mysql/data --stdio"), "{args}");

        let made = servers("github", &json!({ "token": "t", "readOnly": true })).unwrap_or_else(|e| panic!("{e}"));
        let (args, input, _) = command("claude", &made[0]);
        // Tokennya tidak boleh terlihat di daftar proses.
        assert!(!args.join(" ").contains("Bearer") && input.unwrap().contains("Bearer t"));
        for (kind, input) in [("github", json!({ "token": " " })), ("google", json!({ "clientId": "a", "clientSecret": "b" })), ("other", json!({ "name": "x", "url": "http://contoh.com" })), ("database", json!({ "engine": "mysql", "host": "h" })), ("lain", json!({}))] {
            assert!(servers(kind, &input).is_err(), "{kind}");
        }
        assert!(checked("a-b_1").is_ok() && checked("-x").is_err() && checked("a b").is_err());
    }
}
