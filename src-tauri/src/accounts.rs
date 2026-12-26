//! More than one Claude account. Each has a configuration folder of its own that holds only its sign-in; conversations, skills
//! and plugins are those of the usual folder, so a session can go on with another account. Signing in is left to Claude's CLI.

use crate::rules;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// Shared with the usual folder.
const FOLDERS: [&str; 7] = ["projects", "file-history", "skills", "plugins", "commands", "agents", "output-styles"];
/// Copied from it each time Claude starts, because Claude replaces these files instead of changing them.
const FILES: [&str; 2] = ["settings.json", "CLAUDE.md"];

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("claude-accounts"))
}

fn checked(id: &str) -> Result<&str, String> {
    uuid::Uuid::parse_str(id).map(|_| id).map_err(|_| format!("Unknown account: {id}"))
}

/// The folder of this account; `None` stands for the usual one.
pub fn folder(app: &AppHandle, account: Option<&str>) -> Result<Option<PathBuf>, String> {
    let Some(id) = account else { return Ok(None) };
    let folder = root(app)?.join(checked(id)?);
    if folder.is_dir() { Ok(Some(folder)) } else { Err("This Claude account was removed. Choose another one from the menu at the bottom left.".into()) }
}

/// Brings the shared parts up to date before Claude uses the folder.
pub fn prepare(app: &AppHandle, folder: &Path) -> Result<(), String> {
    let main = rules::home(app, "claude")?;
    // Next to the usual folder, but inside one that was chosen.
    let settings = if std::env::var_os("CLAUDE_CONFIG_DIR").is_some() || std::env::var_os("AIO_CLAUDE_CONFIG").is_some() { main.join(".claude.json") } else { main.with_file_name(".claude.json") };
    share(&main, &settings, folder).map_err(|e| format!("Could not prepare the Claude account: {e}"))
}

fn share(main: &Path, settings: &Path, folder: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(folder)?;
    for name in FOLDERS {
        let (from, to) = (main.join(name), folder.join(name));
        // Conversations go into the shared folder from the first one on.
        if matches!(name, "projects" | "file-history") {
            std::fs::create_dir_all(&from)?;
        }
        if from.is_dir() && std::fs::symlink_metadata(&to).is_err() {
            link(&from, &to)?;
        }
    }
    for name in FILES {
        match std::fs::read(main.join(name)) {
            Ok(data) if std::fs::read(folder.join(name)).ok().as_ref() != Some(&data) => std::fs::write(folder.join(name), data)?,
            _ => {}
        }
    }
    // The user's own connectors are in the same file as the account, so only they are taken over.
    let read = |path: &Path| std::fs::read(path).ok().and_then(|data| serde_json::from_slice::<Value>(&data).ok());
    let servers = read(settings).map(|all| all["mcpServers"].clone()).unwrap_or_default();
    let own = folder.join(".claude.json");
    let mut known = read(&own).unwrap_or_else(|| json!({}));
    if servers.is_object() && known["mcpServers"] != servers {
        known["mcpServers"] = servers;
        let draft = own.with_extension("aio");
        std::fs::write(&draft, serde_json::to_vec_pretty(&known)?)?;
        std::fs::rename(draft, own)?;
    }
    Ok(())
}

#[cfg(windows)]
fn link(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    // Unlike a symbolic link, a junction needs no special rights.
    let made = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(to).arg(from).creation_flags(0x0800_0000).output()?;
    if made.status.success() { Ok(()) } else { Err(std::io::Error::other(String::from_utf8_lossy(&made.stderr).trim().to_owned())) }
}

#[cfg(not(windows))]
fn link(from: &Path, to: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(from, to)
}

/// Deletes the folder of an account, never what is shared.
fn erase(folder: &Path) -> std::io::Result<()> {
    // The links first, by themselves: whatever happens afterwards cannot reach what is behind them.
    for name in FOLDERS {
        let path = folder.join(name);
        let Ok(about) = std::fs::symlink_metadata(&path) else { continue };
        if !about.file_type().is_symlink() {
            return Err(std::io::Error::other(format!("{name} is not a link, so nothing was deleted")));
        }
        if cfg!(windows) { std::fs::remove_dir(&path)? } else { std::fs::remove_file(&path)? }
    }
    std::fs::remove_dir_all(folder)
}

/// The IDs of the added accounts, the oldest first.
#[tauri::command]
pub fn list_claude_accounts(app: AppHandle) -> Result<Vec<String>, String> {
    let Ok(entries) = std::fs::read_dir(root(&app)?) else { return Ok(Vec::new()) };
    let mut all: Vec<_> = entries.flatten().filter(|e| e.path().is_dir()).filter_map(|e| Some((e.metadata().ok()?.created().ok()?, e.file_name().into_string().ok()?))).filter(|(_, id)| checked(id).is_ok()).collect();
    all.sort();
    Ok(all.into_iter().map(|(_, id)| id).collect())
}

/// Makes room for another account; the user signs in to it afterwards.
#[tauri::command]
pub fn add_claude_account(app: AppHandle) -> Result<String, String> {
    let id = uuid::Uuid::new_v4().to_string();
    prepare(&app, &root(&app)?.join(&id))?;
    Ok(id)
}

/// Signs out and forgets the account. Its conversations stay, and go on with the usual account.
#[tauri::command]
pub async fn remove_claude_account(app: AppHandle, claude: tauri::State<'_, crate::claude_sessions::Sessions>, account: String) -> Result<(), String> {
    let folder = folder(&app, Some(&account))?.ok_or("Unknown account")?;
    claude.leave_account(&app, &account).await?;
    let _ = crate::run_with(crate::claude_sessions::program(), &["auth", "logout"], 30, &claude::unwanted(true), Some(&folder)).await;
    // Files of a process that has just ended can stay locked for a moment.
    for wait in [0, 500, 1500] {
        tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
        if erase(&folder).is_ok() {
            return Ok(());
        }
    }
    erase(&folder).map_err(|e| format!("The account is signed out, but its folder could not be deleted: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_share_conversations_and_removing_one_deletes_nothing_shared() {
        let room = tempfile::tempdir().unwrap();
        let (main, one) = (room.path().join("main"), room.path().join("one"));
        std::fs::create_dir_all(main.join("skills/mine")).unwrap();
        std::fs::write(main.join("settings.json"), "{\"a\":1}").unwrap();
        std::fs::write(main.join(".claude.json"), "{\"oauthAccount\":{\"x\":1},\"mcpServers\":{\"db\":{}}}").unwrap();
        share(&main, &main.join(".claude.json"), &one).unwrap();
        std::fs::write(one.join("projects/chat.jsonl"), "said").unwrap();
        assert!(main.join("projects/chat.jsonl").is_file() && one.join("skills/mine").is_dir());
        let own: Value = serde_json::from_slice(&std::fs::read(one.join(".claude.json")).unwrap()).unwrap();
        assert_eq!(own, json!({ "mcpServers": { "db": {} } }), "never the account itself");
        std::fs::write(main.join("settings.json"), "{\"a\":2}").unwrap();
        share(&main, &main.join(".claude.json"), &one).unwrap();
        assert_eq!(std::fs::read_to_string(one.join("settings.json")).unwrap(), "{\"a\":2}");
        erase(&one).unwrap();
        assert!(!one.exists() && main.join("projects/chat.jsonl").is_file() && main.join("skills/mine").is_dir());
    }

    #[test]
    fn a_folder_that_is_no_link_is_left_alone() {
        let room = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(room.path().join("one/projects")).unwrap();
        std::fs::write(room.path().join("one/projects/only.jsonl"), "x").unwrap();
        assert!(erase(&room.path().join("one")).is_err() && room.path().join("one/projects/only.jsonl").is_file());
    }
}
