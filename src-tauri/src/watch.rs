//! Watching a web page in ego lite, the browser the user shares with agents. The script is always the same and only reads.

use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

const SCRIPT: &str = include_str!("watch.js");
const API_SCRIPT: &str = include_str!("watch_api.js");
const DAY: u64 = 24 * 60 * 60;

fn program() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("AIO_EGO") {
        return Some(path.into());
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from)?;
    ["ego-browser.exe", "ego-browser"].map(|name| home.join(".local/share/ego/active_version_dir").join(name)).into_iter().find(|path| path.is_file())
}

/// The ID becomes part of a file name.
fn file(id: &str, kind: &str) -> Result<PathBuf, String> {
    let id = uuid::Uuid::parse_str(id).map_err(|_| "Unknown watch")?;
    Ok(std::env::temp_dir().join(format!("aio-watch-{id}.{kind}")))
}

fn script(code: &str, about: &Value) -> String {
    code.replacen("ABOUT;", &format!("{about};"), 1)
}

/// Starts watching. What happens comes as `page-watch` events: `{ id, kind: "started" | "changed" | "failed", text }`.
#[tauri::command]
pub async fn watch_page(app: AppHandle, id: String, url: String, selector: Option<String>, every: u64, reload: bool, since: Option<String>, until: Option<String>) -> Result<(), String> {
    let address = tauri::Url::parse(&url).map_err(|e| e.to_string())?;
    if !matches!(address.scheme(), "http" | "https") {
        return Err("Only web pages can be watched.".into());
    }
    let about = json!({
        "url": address.as_str(), "origin": address.origin().ascii_serialization(), "selector": selector, "every": every.clamp(5, 3600), "reload": reload, "since": since, "until": until, "most": DAY,
    });
    run(app, id, SCRIPT, about, &address).await
}

/// Asks an address of a site for JSON again and again, with the sign-in of a page of that site. Same events, and `news` for changes
/// after which it goes on. The interface has checked that both addresses belong to one site.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn watch_api(app: AppHandle, id: String, page: String, url: String, fields: Vec<String>, every: u64, repeat: bool, since: Option<String>, until: Option<String>) -> Result<(), String> {
    let (from, address) = (tauri::Url::parse(&page).map_err(|e| e.to_string())?, tauri::Url::parse(&url).map_err(|e| e.to_string())?);
    if !matches!(address.scheme(), "http" | "https") || from.origin() != address.origin() {
        return Err("The page and the address must belong to the same site.".into());
    }
    let about = json!({ "page": from.as_str(), "url": address.as_str(), "origin": address.origin().ascii_serialization(), "fields": fields, "every": every.clamp(10, 3600), "repeat": repeat, "since": since, "until": until, "most": 3 * DAY });
    run(app, id, API_SCRIPT, about, &address).await
}

async fn run(app: AppHandle, id: String, code: &'static str, mut about: Value, address: &tauri::Url) -> Result<(), String> {
    let program = program().ok_or("ego lite is not installed on this computer.")?;
    let (log, stop) = (file(&id, "log")?, file(&id, "stop")?);
    std::fs::write(&log, "").map_err(|e| e.to_string())?;
    about["app"] = std::process::id().into();
    about["log"] = json!(log);
    about["stop"] = json!(stop);
    about["name"] = format!("All in One Code watches {} ({})", address.host_str().unwrap_or("a page"), &id[..4]).into();
    let mut command = tokio::process::Command::new(program);
    command.arg("nodejs").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|e| format!("ego lite could not be started: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(script(code, &about).as_bytes()).await.map_err(|e| e.to_string())?;
    }
    tauri::async_runtime::spawn(async move {
        let ended = child.wait_with_output();
        tokio::pin!(ended);
        let (mut told, mut last) = (0, String::new());
        let output = loop {
            let output = tokio::select! {
                output = &mut ended => Some(output),
                () = tokio::time::sleep(Duration::from_millis(500)) => None,
            };
            let text = std::fs::read_to_string(&log).unwrap_or_default();
            // The last line may still be being written.
            let whole: Vec<_> = text.split_inclusive('\n').filter(|line| line.ends_with('\n')).collect();
            for line in whole.iter().skip(told) {
                if let Ok(mut said) = serde_json::from_str::<Value>(line) {
                    last = said["kind"].as_str().unwrap_or_default().to_owned();
                    said["id"] = json!(id);
                    let _ = app.emit("page-watch", said);
                }
            }
            told = whole.len();
            if let Some(output) = output {
                break output;
            }
        };
        if !matches!(last.as_str(), "changed" | "failed") {
            let why = output.map(|o| [o.stderr, o.stdout].map(|bytes| String::from_utf8_lossy(&bytes).trim().to_owned()).into_iter().find(|text| !text.is_empty()).unwrap_or_default()).unwrap_or_else(|e| e.to_string());
            let why = why.lines().next().filter(|_| !stop.exists()).unwrap_or("ego lite ended it.").chars().take(300).collect::<String>();
            let _ = app.emit("page-watch", json!({ "id": id, "kind": "failed", "text": why }));
        }
        let _ = std::fs::remove_file(&log);
        let _ = std::fs::remove_file(&stop);
    });
    Ok(())
}

/// The script looks for this file every second, and then closes its page. It also ends by itself when the app is gone.
#[tauri::command]
pub fn unwatch_page(id: String) -> Result<(), String> {
    if file(&id, "log")?.exists() {
        std::fs::write(file(&id, "stop")?, "").map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_stay_values_in_the_script() {
        let text = script(SCRIPT, &json!({ "url": "https://x.example/'\"`${1}", "selector": "ABOUT; process.exit()" }));
        let first = text.lines().find(|line| line.starts_with("const about = ")).unwrap();
        let value: Value = serde_json::from_str(first.trim_start_matches("const about = ").trim_end_matches(';')).unwrap();
        assert_eq!(value["selector"], "ABOUT; process.exit()");
        assert!(file("../x", "log").is_err() && file("6f9619ff-8b86-d011-b42d-00c04fc964ff", "log").is_ok());
    }
}
