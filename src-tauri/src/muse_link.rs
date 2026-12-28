//! The way to Muse: the unofficial `muse-cli` in a folder of its own, signing in, and one connection per open conversation.
//! The sign-in is a cookie of muse.ai. It goes from the sign-in window straight into the file `muse-cli` reads, and is never shown or logged.

use crate::Answer;
use crate::download::{self, Archive};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot};

pub const VERSION: &str = "0.3.39";
/// Everything it needs, in the versions this was tested with.
const PACKAGES: [&str; 8] = ["muse-cli==0.3.39", "certifi==2026.11.20", "cffi==2.1.1", "cryptography==51.0.1", "curl-cffi==0.17.1", "noiseprotocol==0.3.1", "protobuf==7.37.1", "pycparser==3.12"];
const UV: Archive = Archive {
    url: "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip",
    name: "uv-x86_64-pc-windows-msvc.zip",
    checksum: "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f",
    members: &["uv.exe"],
};
const WINDOW: &str = "muse-login";
const SITE_WINDOW: &str = "muse-site";
/// The bridge of `muse-cli`, which the app extends so that files go to Muse as well.
const BRIDGE: &str = "muse_cli.bridge";
/// Files can be large, and a home connection slow.
pub const TRANSFER: u64 = 900;
const SESSION: &str = "hatch_sess";
const GONE: &str = "The connection to Muse ended";
pub const SIGNED_OUT: &str = "Muse is not connected. Open Settings → Providers → Muse and press Connect.";

fn data(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(folder) = std::env::var_os("AIO_MUSE_HOME") {
        return Ok(folder.into());
    }
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("muse"))
}

/// `muse-cli` takes the user's folder for its settings. With one of its own, a `muse-cli` the user installed is not touched.
fn settings(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data(app)?.join(".config/muse-cli"))
}

fn place(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("tools").join(format!("muse-{VERSION}")))
}

fn python(folder: &Path) -> PathBuf {
    folder.join(if cfg!(windows) { "Scripts/python.exe" } else { "bin/python" })
}

fn stand_in() -> Option<PathBuf> {
    std::env::var_os("AIO_MUSE").map(PathBuf::from)
}

pub fn installed(app: &AppHandle) -> bool {
    stand_in().is_some() || place(app).is_ok_and(|folder| folder.join("ready").exists())
}

pub fn connected(app: &AppHandle) -> bool {
    installed(app) && settings(app).is_ok_and(|folder| folder.join("cookies.txt").exists())
}

fn command(app: &AppHandle, module: &str) -> Result<Command, String> {
    let mut command = match stand_in() {
        Some(program) => Command::new(program),
        None => {
            let mut command = Command::new(python(&place(app)?));
            command.arg("-I");
            if module == BRIDGE { command.args(["-c", include_str!("muse_bridge.py")]) } else { command.args(["-m", module]) };
            command
        }
    };
    if stand_in().is_some() {
        command.arg(module);
    }
    let home = data(app)?;
    command.env("USERPROFILE", &home).env("HOME", &home).env("PYTHONUTF8", "1").env("MUSE_NO_UPDATE_CHECK", "1");
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    Ok(command)
}

pub fn on_path(names: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).flat_map(|dir| names.iter().map(move |name| dir.join(name)).collect::<Vec<_>>())
        // Without Python installed, Windows has a file here that only opens the Store.
        .find(|path| path.is_file() && !path.to_string_lossy().contains("WindowsApps"))
}

pub async fn install(app: &AppHandle) -> Result<(), String> {
    if installed(app) {
        return Ok(());
    }
    let folder = place(app)?;
    let program = python(&folder).display().to_string();
    let target = folder.display().to_string();
    let failed = |e: String| format!("Muse could not be set up: {e}");
    let packages = |args: &[&'static str]| -> Vec<String> { args.iter().map(|arg| (*arg).to_owned()).collect() };
    // Without uv, the app gets its own copy, which also brings Python along if there is none.
    let uv = match on_path(&["uv.exe", "uv"]) {
        None if cfg!(windows) => {
            let own = folder.with_file_name("uv-0.14.0");
            if !own.join("uv.exe").is_file() {
                download::install(&UV, &own).await.map_err(failed)?;
            }
            Some(own.join("uv.exe"))
        }
        found => found,
    };
    if let Some(uv) = uv {
        crate::run(uv.clone(), &["venv", "--quiet", "--clear", "--python", ">=3.10", &target], 600).await.map_err(failed)?;
        let mut args = packages(&["pip", "install", "--quiet", "--only-binary", ":all:", "--no-deps", "--python"]);
        args.push(program);
        args.extend(PACKAGES.map(str::to_owned));
        crate::run(uv, &args.iter().map(String::as_str).collect::<Vec<_>>(), 600).await.map_err(failed)?;
    } else {
        let python = on_path(&["python.exe", "python3"]).ok_or("Muse needs Python 3.10 or later, or uv. Install one of them, for example with `winget install astral-sh.uv`, then restart the app and try again.")?;
        crate::run(python, &["-m", "venv", "--clear", &target], 600).await.map_err(failed)?;
        let mut args = packages(&["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--only-binary", ":all:", "--no-deps"]);
        args.extend(PACKAGES.map(str::to_owned));
        crate::run(program.into(), &args.iter().map(String::as_str).collect::<Vec<_>>(), 600).await.map_err(failed)?;
    }
    // Only now is it complete.
    std::fs::write(folder.join("ready"), VERSION).map_err(|e| failed(e.to_string()))
}

/// The cookies in the format of `curl`, which `muse-cli` reads.
fn jar(cookies: &[tauri::webview::Cookie<'static>], host: &str) -> Option<String> {
    let mine: Vec<_> = cookies.iter().filter(|cookie| cookie.domain().is_none_or(|domain| domain.trim_start_matches('.') == host)).collect();
    mine.iter().find(|cookie| cookie.name() == SESSION && !cookie.value().is_empty())?;
    let yes = |yes: bool| if yes { "TRUE" } else { "FALSE" };
    let mut out = String::from("# Netscape HTTP Cookie File\n");
    for cookie in mine.iter().filter(|cookie| !cookie.value().contains(['\t', '\n', '\r'])) {
        let expires = cookie.expires_datetime().map_or(0, |at| at.unix_timestamp());
        out += &format!("muse.ai\tFALSE\t{}\t{}\t{expires}\t{}\t{}\n", cookie.path().unwrap_or("/"), yes(cookie.secure() == Some(true)), cookie.name(), cookie.value());
    }
    Some(out)
}

fn address() -> Result<tauri::Url, String> {
    std::env::var("AIO_MUSE_SITE").unwrap_or_else(|_| "https://muse.ai/".into()).parse().map_err(|_| "Unknown address".to_owned())
}

/// A window on muse.ai. All of them share one profile, so signing in counts for each.
fn window(app: &AppHandle, label: &str, title: &str) -> Result<(), String> {
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(address()?)).title(title).inner_size(1000.0, 760.0).data_directory(data(app)?.join("browser")).content_protected(crate::windows::hidden());
    // Tests run outside the screen.
    if let Some(main) = app.config().app.windows.first().filter(|main| main.x.is_some_and(|x| x < 0.0)) {
        builder = builder.position(main.x.unwrap_or_default(), 0.0).focused(false).skip_taskbar(true);
        // There, all windows share one browser, which only accepts equal arguments.
        if let Some(args) = &main.additional_browser_args {
            builder = builder.additional_browser_args(args);
        }
    }
    builder.build().map(drop).map_err(|e| e.to_string())
}

/// muse.ai itself, for what only works there, such as connecting an account or approving an action.
#[tauri::command]
pub async fn muse_window(app: AppHandle) -> Result<(), String> {
    match app.get_webview_window(SITE_WINDOW) {
        Some(open) => open.unminimize().and_then(|()| open.set_focus()).map_err(|e| e.to_string()),
        None => window(&app, SITE_WINDOW, "Muse"),
    }
}

/// Whether a link leads to muse.ai, where the user is signed in with the window of this app.
pub fn leads_there(url: &str) -> bool {
    url.parse::<tauri::Url>().is_ok_and(|url| url.host_str().is_some_and(|host| host.trim_start_matches("www.") == "muse.ai"))
}

/// Opens muse.ai in a window of its own and waits until the user has signed in there. `false` when they closed it.
async fn sign_in(app: &AppHandle) -> Result<bool, String> {
    let address = address()?;
    let host = address.host_str().unwrap_or_default().to_owned();
    if let Some(old) = app.get_webview_window(WINDOW) {
        let _ = old.set_focus();
        return Err("The sign-in window is already open.".into());
    }
    window(app, WINDOW, "Sign in to Muse")?;
    let mut seen = 0;
    loop {
        tokio::time::sleep(Duration::from_millis(700)).await;
        let Some(window) = app.get_webview_window(WINDOW) else { return Ok(false) };
        let Some(text) = window.cookies_for_url(address.clone()).ok().and_then(|cookies| jar(&cookies, &host)) else { continue };
        // The page sets more cookies right after signing in.
        seen += 1;
        if seen < 4 {
            continue;
        }
        let folder = settings(app)?;
        std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(folder.join("cookies.txt"), text)).map_err(|e| format!("The sign-in could not be kept: {e}"))?;
        // `config.json` holds the full path of the cookies, which is wrong once the folder was moved. It is made anew.
        for old in ["tokens.json", "config.json"] {
            let _ = std::fs::remove_file(folder.join(old));
        }
        let _ = window.destroy();
        return Ok(true);
    }
}

/// Sets Muse up and signs in. The interface shows the step it is told about.
#[tauri::command]
pub async fn muse_connect(app: AppHandle, again: bool) -> Answer {
    let tell = |step: &str| drop(app.emit("muse-connect", step));
    if !installed(&app) {
        tell("Setting up…");
        install(&app).await?;
    }
    if let Some(open) = app.get_webview_window(SITE_WINDOW).filter(|_| again) {
        let _ = open.destroy();
        // Its profile is only free once the window is really gone.
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }
    if again && app.get_webview_window(WINDOW).is_none() {
        let _ = std::fs::remove_dir_all(data(&app)?.join("browser"));
    }
    tell("Waiting for you to sign in…");
    if !sign_in(&app).await? {
        return Ok(json!({ "signedIn": false }));
    }
    app.state::<crate::muse_sessions::Muse>().stop().await;
    tell("Checking…");
    let about = account(&app).await?;
    Ok(json!({ "signedIn": about["loggedIn"] }))
}

/// Only the name the user gave their Muse; nothing of the sign-in.
pub async fn account(app: &AppHandle) -> Answer {
    if !connected(app) {
        return Ok(json!({ "loggedIn": false }));
    }
    let (line, _news) = Line::open(app).await?;
    let answer = line.call("connect", json!({})).await;
    line.close().await;
    match answer {
        Ok(about) => Ok(json!({ "loggedIn": true, "authMethod": "claude.ai", "email": about["identity"]["name"].as_str().filter(|name| !name.is_empty()).unwrap_or("Muse"), "subscriptionType": "", "hasKey": false })),
        Err(e) if e == SIGNED_OUT => Ok(json!({ "loggedIn": false })),
        Err(e) => Err(e),
    }
}

/// Forgets the sign-in on this computer.
pub async fn sign_out(app: &AppHandle) -> Result<(), String> {
    // A site window left open would retain access even after signing out of the provider.
    for label in [SITE_WINDOW, WINDOW] {
        if let Some(window) = app.get_webview_window(label) {
            window.destroy().map_err(|e| e.to_string())?;
        }
    }
    let folder = settings(app)?;
    for name in ["cookies.txt", "cookies.txt.bak", "tokens.json"] {
        match std::fs::remove_file(folder.join(name)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    let profile = data(app)?.join("browser");
    // WebView2 releases the profile asynchronously.
    for attempt in 0..=15 {
        match std::fs::remove_dir_all(&profile) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) if attempt == 15 => return Err(format!("Could not clear the Muse window profile. Close Muse and try again. {e}")),
            Err(_) => tokio::time::sleep(Duration::from_millis(200)).await,
        }
    }
    Ok(())
}

/// Stops what Muse is doing in this chat. It works on another computer, so ending the connection would not.
pub async fn halt(app: &AppHandle, chat: &str) {
    let Ok(mut command) = command(app, "muse_cli") else { return };
    command.args(["raw", "chat.cancel", "--body", &json!({ "session_id": chat }).to_string()]);
    let _ = tokio::time::timeout(Duration::from_secs(30), command.output()).await;
}

#[derive(Default)]
struct Calls {
    next: u64,
    closed: bool,
    waiting: HashMap<u64, oneshot::Sender<Answer>>,
}

/// A running connection. It shows one chat at a time.
pub struct Line {
    out: mpsc::UnboundedSender<String>,
    calls: Arc<Mutex<Calls>>,
    child: tokio::sync::Mutex<Child>,
}

pub type News = mpsc::UnboundedReceiver<(String, Value)>;

impl Line {
    pub async fn open(app: &AppHandle) -> Result<(Self, News), String> {
        let mut child = command(app, BRIDGE)?.stdin(Stdio::piped()).spawn().map_err(|e| format!("Could not start the connection to Muse: {e}"))?;
        crate::tied::tie(&child);
        crate::machine::agent(&child, "muse");
        let (mut stdin, stdout) = (child.stdin.take().expect("piped"), child.stdout.take().expect("piped"));
        let (out, mut lines) = mpsc::unbounded_channel::<String>();
        tauri::async_runtime::spawn(async move {
            while let Some(line) = lines.recv().await {
                if stdin.write_all(format!("{line}\n").as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });
        let calls = Arc::<Mutex<Calls>>::default();
        let (tell, news) = mpsc::unbounded_channel();
        let known = calls.clone();
        tauri::async_runtime::spawn(async move {
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::new();
            while matches!(reader.read_until(b'\n', &mut line).await, Ok(n) if n > 0) {
                if let Ok(mut message) = serde_json::from_slice::<Value>(&line) {
                    if let Some(event) = message["event"].as_str().map(str::to_owned) {
                        let _ = tell.send((event, message["data"].take()));
                    } else if let Some(waiting) = message["id"].as_u64().and_then(|id| known.lock().unwrap().waiting.remove(&id)) {
                        let _ = waiting.send(answered(message));
                    }
                }
                line.clear();
            }
            let left = {
                let mut calls = known.lock().unwrap();
                calls.closed = true;
                std::mem::take(&mut calls.waiting)
            };
            left.into_values().for_each(|tx| drop(tx.send(Err(GONE.into()))));
        });
        Ok((Line { out, calls, child: tokio::sync::Mutex::new(child) }, news))
    }

    pub async fn call(&self, method: &str, params: Value) -> Answer {
        self.call_within(method, params, 90).await
    }

    pub async fn call_within(&self, method: &str, params: Value, seconds: u64) -> Answer {
        let (tx, rx) = oneshot::channel();
        {
            let mut calls = self.calls.lock().unwrap();
            if calls.closed {
                return Err(GONE.into());
            }
            calls.next += 1;
            let id = calls.next;
            calls.waiting.insert(id, tx);
            let _ = self.out.send(json!({ "id": id, "method": method, "params": params }).to_string());
        }
        match tokio::time::timeout(Duration::from_secs(seconds), rx).await {
            Ok(answer) => answer.unwrap_or_else(|_| Err(GONE.into())),
            Err(_) => Err(format!("Muse did not answer within {seconds} seconds.")),
        }
    }

    pub fn closed(&self) -> bool {
        self.calls.lock().unwrap().closed
    }

    pub async fn close(&self) {
        let _ = self.child.lock().await.kill().await;
    }
}

fn answered(mut message: Value) -> Answer {
    let error = &message["error"];
    if error.is_null() {
        return Ok(message["result"].take());
    }
    let said = error["message"].as_str().unwrap_or("Muse reported an error");
    Err(match error["kind"].as_str() {
        Some("auth") => SIGNED_OUT.into(),
        Some("not_found") => "This chat no longer exists on muse.ai. Start a new session.".into(),
        Some("timeout") => "Muse did not answer in time. Try again.".into(),
        _ if error["status"] == 429 => format!("Muse says there were too many requests. Wait a while and try again. ({said})"),
        _ => format!("Muse: {said}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::webview::Cookie;

    #[test]
    fn only_a_real_sign_in_is_kept() {
        let one = |name: &'static str, value: &'static str, domain: &'static str| Cookie::build((name, value)).domain(domain).path("/").secure(true).build();
        assert_eq!(jar(&[one("theme", "dark", "muse.ai")], "muse.ai"), None);
        assert_eq!(jar(&[one(SESSION, "", "muse.ai")], "muse.ai"), None);
        assert_eq!(jar(&[one(SESSION, "x", "muse.ai.example.com")], "muse.ai"), None);
        let text = jar(&[one(SESSION, "x", ".muse.ai"), one("other", "y", "example.com")], "muse.ai").unwrap();
        assert_eq!(text, "# Netscape HTTP Cookie File\nmuse.ai\tFALSE\t/\tTRUE\t0\thatch_sess\tx\n");
    }

    #[test]
    fn only_links_to_muse_open_its_window() {
        assert!(leads_there("https://muse.ai/") && leads_there("https://www.muse.ai/x"));
        assert!(!leads_there("https://muse.ai.example.com/") && !leads_there("https://example.com/?muse.ai") && !leads_there("muse.ai"));
    }

    #[test]
    fn errors_say_what_to_do() {
        assert_eq!(answered(json!({ "id": 1, "error": { "kind": "auth", "message": "cookies expired" } })), Err(SIGNED_OUT.into()));
        assert!(answered(json!({ "error": { "kind": "gateway", "status": 429, "message": "slow down" } })).unwrap_err().contains("too many"));
        assert_eq!(answered(json!({ "result": { "sent": true } })), Ok(json!({ "sent": true })));
    }
}
