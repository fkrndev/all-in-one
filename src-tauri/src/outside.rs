//! Claude sessions made outside this app, for example in Claude Desktop or a terminal.
//! The shape of their files is Claude's internal business and can change, so they are read through its official Agent SDK. The SDK is
//! not part of this app: the user downloads it from npm, with a pinned version and a checked checksum.
//! Continuing an outside session makes a copy, so the original does not change. The original is only deleted when the user asks for it.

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

/// A lock, so the SDK is not downloaded twice at the same time.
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

/// Deletes the record Claude Code itself keeps of a conversation.
pub async fn erase(app: &AppHandle, id: &str, cwd: &str) -> Result<(), String> {
    read(app, &["delete", id, cwd]).await.map(drop)
}

/// Deletes an outside session where it came from, so it also disappears from Claude Desktop and the terminal.
#[tauri::command]
pub async fn delete_outside(app: AppHandle, claude: State<'_, Sessions>, session: String, cwd: String) -> Result<(), String> {
    let id = own(&session).ok_or("Not a Claude session")?;
    if claude.known(&app)?.contains(id) {
        return Err("This session continues in All in One Code. Delete it there first.".into());
    }
    claude.forget_copy(&app, id).await?;
    erase(&app, id, &cwd).await
}

/// Sessions whose folder still exists and that were not continued in this app yet.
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

/// Copies the conversation into the app's record, so it can be opened like any other session.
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
