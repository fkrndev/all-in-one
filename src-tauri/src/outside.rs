//! Sesi Claude yang dibuat di luar aplikasi ini, misalnya di Claude Desktop atau terminal.
//! Bentuk berkasnya urusan dalam Claude dan bisa berubah, jadi dibaca lewat Agent SDK resminya. SDK itu bukan bagian
//! dari aplikasi ini: pengguna mengunduhnya dari npm, versinya dipatok, dan isinya dicocokkan dengan checksum.
//! Melanjutkan sesi luar membuat salinan, jadi yang asli tidak berubah. Yang asli hanya dihapus kalau pengguna memintanya.

use crate::claude_sessions::{Sessions, own};
use crate::download::{self, Archive};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;

const VERSION: &str = "0.3.357";
const SDK: Archive = Archive {
    url: "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-0.3.357.tgz",
    name: "sdk.tgz",
    checksum: "ec48ec3e3181c1bbadcca7cbb4c245adab05286c071a98351f76aedfa81531dc",
    members: &[],
};
const READER: &str = include_str!("outside.mjs");

/// Kuncinya supaya SDK tidak diunduh dua kali bersamaan.
#[derive(Default)]
pub struct Outside(Mutex<()>);

fn node() -> Result<PathBuf, String> {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
        .ok_or_else(|| "Node.js is needed to read them. Install it from nodejs.org, then restart All in One Code.".into())
}

async fn sdk(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("AIO_SDK") {
        return Ok(path.into());
    }
    let place = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("tools").join(format!("claude-agent-sdk-{VERSION}"));
    let file = place.join("package").join("sdk.mjs");
    let _one = app.state::<Outside>().inner().0.lock().await;
    if !file.is_file() {
        download::install(&SDK, &place).await?;
    }
    Ok(file)
}

async fn read(app: &AppHandle, args: &[&str]) -> Result<Value, String> {
    let node = node()?;
    let sdk = tauri::Url::from_file_path(sdk(app).await?).map_err(|()| "The Agent SDK is in an unusual folder")?;
    let mut all = vec!["--input-type=module", "-e", READER, "--", sdk.as_str()];
    all.extend(args);
    let text = crate::run(node, &all, 60).await.map_err(|e| format!("Claude's sessions could not be read: {e}"))?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Menghapus catatan percakapan milik Claude Code sendiri.
pub async fn erase(app: &AppHandle, id: &str, cwd: &str) -> Result<(), String> {
    read(app, &["delete", id, cwd]).await.map(drop)
}

/// Menghapus sesi luar dari tempat asalnya, jadi juga hilang dari Claude Desktop dan terminal.
#[tauri::command]
pub async fn delete_outside(app: AppHandle, claude: State<'_, Sessions>, session: String, cwd: String) -> Result<(), String> {
    let id = own(&session).ok_or("Not a Claude session")?;
    if claude.known(&app)?.contains(id) {
        return Err("This session continues in All in One Code. Delete it there first.".into());
    }
    claude.forget_copy(&app, id).await?;
    erase(&app, id, &cwd).await
}

/// Sesi yang foldernya masih ada dan belum dilanjutkan di aplikasi ini.
#[tauri::command]
pub async fn list_outside(app: AppHandle, claude: State<'_, Sessions>) -> Result<Vec<Value>, String> {
    let all = read(&app, &["list"]).await?;
    let known = claude.known(&app)?;
    Ok(all
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| s["id"].as_str().is_some_and(|id| !known.contains(id)) && Path::new(s["cwd"].as_str().unwrap_or_default()).is_dir())
        .map(|s| json!({ "sessionId": crate::claude_sessions::named(s["id"].as_str().unwrap_or_default()), "cwd": s["cwd"], "title": s["title"], "updatedAt": s["updatedAt"] }))
        .collect())
}

/// Menyalin percakapannya ke catatan aplikasi, supaya bisa dibuka seperti sesi lain.
#[tauri::command]
pub async fn open_outside(app: AppHandle, claude: State<'_, Sessions>, session: String, cwd: String, title: String) -> Result<(), String> {
    let id = own(&session).ok_or("Not a Claude session")?;
    if !claude.refreshable(&app, id)? {
        return Ok(());
    }
    let messages = read(&app, &["read", id, &cwd]).await?;
    let messages = messages.as_array().filter(|list| !list.is_empty()).ok_or("This session has no messages that can be read.")?;
    claude.copy_in(&app, id, &cwd, &title, &claude::translate::replay(messages)).await
}
