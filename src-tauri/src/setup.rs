//! Installs the programs of the agents that are missing on this computer, with the installers their makers publish.

use crate::{claude_sessions, codex_sessions, muse_link};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

/// Each of these scripts downloads the newest version, checks it against its published checksum and puts it in the user's own folders.
fn script(agent: &str) -> Option<&'static str> {
    Some(match agent {
        "devin" => "https://cli.devin.ai/install.ps1",
        "claude" => "https://claude.ai/install.ps1",
        "codex" => "https://chatgpt.com/codex/install.ps1",
        _ => return None,
    })
}

fn present(app: &AppHandle, agent: &str) -> bool {
    let there = |path: PathBuf| path.is_file() || (path.components().count() == 1 && muse_link::on_path(&[&format!("{}.exe", path.display()), &format!("{}.cmd", path.display())]).is_some());
    match agent {
        "devin" => there(crate::program()),
        "claude" => there(claude_sessions::program()),
        "codex" => codex_sessions::program().is_some_and(there),
        "muse" => muse_link::installed(app),
        _ => false,
    }
}

/// The agents whose program is not on this computer.
#[tauri::command]
pub fn agents_missing(app: AppHandle) -> Vec<&'static str> {
    ["devin", "claude", "codex", "muse"].into_iter().filter(|agent| !present(&app, agent)).collect()
}

/// What PowerShell runs. The installer of Devin ends by asking questions in a terminal, which nobody could answer here;
/// signing in happens later, in the app.
fn command(address: &str) -> String {
    format!(
        "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol = 'Tls12'; \
         $env:CODEX_NON_INTERACTIVE = '1'; $script = (Invoke-RestMethod -UseBasicParsing '{address}') -replace '(?m)^& \\$EntryExe setup\\s*$', ''; \
         & ([scriptblock]::Create($script))"
    )
}

/// Two installers at once would only make each other slower.
static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[tauri::command]
pub async fn agent_install(app: AppHandle, agent: String) -> Result<(), String> {
    let _turn = ONE.lock().await;
    if present(&app, &agent) {
        return Ok(());
    }
    if agent == "muse" {
        return muse_link::install(&app).await;
    }
    let address = script(&agent).ok_or("Unknown agent")?;
    // Tests put a file in place of the installers.
    let result = match std::env::var_os("AIO_SETUP") {
        Some(program) => crate::run(program.into(), &[&agent], 60).await,
        None => {
            let system = std::env::var_os("SystemRoot").ok_or("Windows folder not found")?;
            let shell = Path::new(&system).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
            crate::run(shell, &["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &command(address)], 1800).await
        }
    };
    // Whether the program is there counts, not what the installer says.
    if present(&app, &agent) {
        return Ok(());
    }
    Err(match result {
        Ok(_) => "The installer finished, but the program is not there.".into(),
        Err(e) => reason(&e),
    })
}

/// PowerShell adds where in the script it happened; the first line says what happened.
fn reason(error: &str) -> String {
    error.lines().map(str::trim).find(|line| !line.is_empty()).unwrap_or("The installer did not say why it failed.").chars().take(300).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_agents_have_an_installer() {
        assert!(["devin", "claude", "codex"].iter().all(|agent| script(agent).unwrap().starts_with("https://")));
        assert_eq!(script("muse"), None);
        assert_eq!(script("other"), None);
    }

    #[test]
    fn the_first_line_is_the_reason() {
        assert_eq!(reason("\n  No connection.\nAt line:1 char:5\n+ x"), "No connection.");
        assert!(!reason("").is_empty());
    }
}
