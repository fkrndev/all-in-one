//! Updating the installed CLIs in the background, with their own official commands.

use std::{path::PathBuf, process::Stdio, time::Duration};

use tauri::State;

use crate::Devin;

/// The bundle is large, and a slow connection may need its time.
const PATIENCE: Duration = Duration::from_secs(20 * 60);

struct Said {
    ok: bool,
    out: String,
    err: String,
}

async fn say(program: PathBuf, args: &[&str]) -> Result<Said, String> {
    let mut command = tokio::process::Command::new(program);
    // PowerShell 7 leaves a module path behind that Windows PowerShell cannot use; without one it takes its own.
    command.args(args).env("NO_COLOR", "1").env_remove("PSModulePath").stdin(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(PATIENCE, command.output()).await.map_err(|_| "The update took too long and was stopped.".to_owned())?.map_err(|e| e.to_string())?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim().to_owned();
    Ok(Said { ok: output.status.success(), out: text(&output.stdout), err: text(&output.stderr) })
}

/// On Windows `devin update` changes nothing: it only names the command to run, `irm <address> | iex`.
/// The answer is that address, and only when it is on Devin's own site.
fn installer(text: &str, extra: Option<&str>) -> Option<String> {
    let address = text.lines().find_map(|line| line.split_once("irm ")?.1.trim().strip_suffix("| iex").map(str::trim))?;
    let known = ["https://cli.devin.ai/", "https://static.devin.ai/"].into_iter().chain(extra).any(|site| address.starts_with(site));
    let plain = address.chars().all(|c| c.is_ascii_alphanumeric() || ":/.-_".contains(c));
    (known && plain).then(|| address.to_owned())
}

/// Runs the official script without its last step, a sign-in wizard that needs a terminal and is only useful the first time.
/// The name of an error is the same in every language of Windows, its text is not.
fn script(address: &str) -> String {
    format!(
        "$ProgressPreference = 'SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
         try {{ $text = [string](Invoke-RestMethod -UseBasicParsing '{address}'); Invoke-Expression ($text -replace '(?m)^& \\$EntryExe setup\\s*$', '') }} \
         catch {{ [Console]::Error.WriteLine($_.FullyQualifiedErrorId); [Console]::Error.WriteLine($_.Exception.Message); exit 1 }}"
    )
}

fn reason(err: &str) -> String {
    if err.contains("CopyItemCommand") || err.contains("MoveItemCommand") {
        return "Devin is still open somewhere else, for example in a terminal. Close it there and try again.".into();
    }
    err.lines().next_back().filter(|line| !line.is_empty()).unwrap_or("The update failed without saying why.").to_owned()
}

/// Updates one CLI. The answer is what it said. Devin's file cannot be replaced while it is used, so the caller waits until Devin is not working.
#[tauri::command]
pub async fn update_agent(devin: State<'_, Devin>, agent: String) -> Result<String, String> {
    if agent == "muse" {
        return Ok("The connection to Muse is updated together with All in One Code.".into());
    }
    if agent == "codex" {
        return Err("The Codex app updates it by itself. If you installed it with npm, run `npm install -g @openai/codex`.".into());
    }
    let program = if agent == "claude" { crate::claude_sessions::program() } else { crate::program() };
    let said = say(program, &["update"]).await?;
    let all = format!("{}\n{}", said.out, said.err);
    let extra = std::env::var("AIO_DEVIN_SITE").ok();
    if agent != "claude" && let Some(address) = installer(&all, extra.as_deref()) {
        // Nothing starts Devin on this computer while its file is replaced; new messages wait here.
        let _closed = devin.updating.lock().await;
        devin.stop_here().await;
        let said = say("powershell.exe".into(), &["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script(&address)]).await?;
        return if said.ok { Ok(said.out) } else { Err(reason(&said.err)) };
    }
    if said.ok { Ok(all.trim().to_owned()) } else { Err(if said.err.is_empty() { said.out } else { said.err }) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_command_devin_names() {
        assert_eq!(installer("\n ◆ To update, run: irm https://cli.devin.ai/install.ps1 | iex\n", None).as_deref(), Some("https://cli.devin.ai/install.ps1"));
        for other in ["Already on the latest version", "run: irm https://example.com/install.ps1 | iex", "run: irm https://cli.devin.ai/a'; calc; ' | iex", "run: irm https://cli.devin.ai.example.com/x | iex", "run: winget upgrade devin"] {
            assert_eq!(installer(other, None), None, "{other}");
        }
        assert_eq!(installer("run: irm http://127.0.0.1:9/x | iex", Some("http://127.0.0.1:9/")).as_deref(), Some("http://127.0.0.1:9/x"));
    }

    #[test]
    fn says_why_it_failed() {
        assert!(reason("System.IO.IOException,Microsoft.PowerShell.Commands.CopyItemCommand\nin use").starts_with("Devin is still open"));
        assert_eq!(reason("Checksum mismatch\nChecksum mismatch. Expected a, got b"), "Checksum mismatch. Expected a, got b");
        assert_eq!(reason(""), "The update failed without saying why.");
    }
}
