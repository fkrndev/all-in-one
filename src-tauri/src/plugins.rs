//! Devin and Claude plugins, through each CLI. A plugin can run commands on the user's computer, so installing one
//! always goes through a confirmation in the interface that names its source.

use serde_json::{Value, json};

async fn run(agent: &str, args: &[&str], seconds: u64) -> Result<String, String> {
    let program = if agent == "claude" { crate::claude_sessions::program() } else { crate::program() };
    crate::run(program, args, seconds).await
}

fn checked(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() || name.starts_with('-') || name.contains(['\n', '\r', '\0']) { Err("That is not a valid plugin.".into()) } else { Ok(name) }
}

/// `devin plugins list`: "  name  v1.0.0  source".
fn parse_devin(text: &str) -> Vec<Value> {
    text.lines()
        .filter_map(|line| line.strip_prefix("  ").filter(|rest| !rest.starts_with(' ')))
        .map(|line| {
            let mut parts = line.splitn(3, "  ").map(str::trim);
            let (name, version, source) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
            json!({ "id": name, "name": name, "version": version.trim_start_matches('v'), "detail": source, "enabled": true, "removable": true })
        })
        .collect()
}

fn parse_claude(all: &Value) -> Value {
    let short = |text: &Value, max: usize| text.as_str().unwrap_or_default().chars().take(max).collect::<String>();
    let list = |key: &str| all[key].as_array().into_iter().flatten();
    let name = |id: &Value| id.as_str().unwrap_or_default().split('@').next().unwrap_or_default().to_owned();
    let installed: Vec<_> = list("installed")
        .map(|p| {
            // What is synced from the account or the project cannot be removed from here.
            json!({ "id": p["id"], "name": p["displayName"].as_str().map_or_else(|| name(&p["id"]), str::to_owned), "version": p["version"], "detail": short(&p["summary"], 200), "scope": p["scope"], "enabled": p["enabled"] == true, "removable": p["scope"] == "user" })
        })
        .collect();
    let mut available: Vec<_> = list("available").map(|p| json!({ "id": p["pluginId"], "name": p["name"], "detail": short(&p["description"], 200), "from": p["marketplaceName"], "count": p["installCount"].as_u64().unwrap_or(0) })).collect();
    available.sort_by_key(|p| std::cmp::Reverse(p["count"].as_u64()));
    json!({ "installed": installed, "available": available })
}

#[tauri::command]
pub async fn list_plugins(agent: String) -> Result<Value, String> {
    if agent == "claude" {
        let text = run("claude", &["plugin", "list", "--available", "--json"], 90).await?;
        return Ok(parse_claude(&serde_json::from_str(&text).map_err(|e| e.to_string())?));
    }
    Ok(json!({ "installed": parse_devin(&run("devin", &["plugins", "list"], 60).await?), "available": [] }))
}

/// What would be added, according to Devin itself. Without `-y` it shows this and then stops.
#[tauri::command]
pub async fn preview_plugin(source: String) -> Result<String, String> {
    let program = crate::program();
    let mut command = tokio::process::Command::new(program);
    command.args(["plugins", "install", checked(&source)?, "--local"]).env("NO_COLOR", "1").stdin(std::process::Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(std::time::Duration::from_secs(120), command.output()).await.map_err(|_| "It took too long to answer.".to_owned())?.map_err(|e| e.to_string())?;
    let shown = String::from_utf8_lossy(&output.stdout);
    match shown.split_once("This install will add:") {
        Some((_, list)) => Ok(list.split("Proceed with install").next().unwrap_or_default().trim().to_owned()),
        None => Err(String::from_utf8_lossy(&output.stderr).trim().to_owned()),
    }
}

/// `install`, `remove`, `enable`, `disable`, or `marketplace`.
#[tauri::command]
pub async fn change_plugin(agent: String, action: String, name: String) -> Result<(), String> {
    let name = checked(&name)?;
    let args: Vec<&str> = match (agent.as_str(), action.as_str()) {
        // Only on this computer, so the personal plugins in the Devin account do not change along with it.
        ("devin", "install") => vec!["plugins", "install", name, "--local", "-y"],
        ("devin", "remove") => vec!["plugins", "remove", name, "--local", "-y"],
        ("claude", "install") => vec!["plugin", "install", name, "--scope", "user"],
        ("claude", "remove") => vec!["plugin", "uninstall", name, "--scope", "user", "-y"],
        ("claude", "enable" | "disable") => vec!["plugin", &action, name],
        ("claude", "marketplace") => vec!["plugin", "marketplace", "add", name],
        _ => return Err(format!("Unknown: {agent} {action}")),
    };
    run(&agent, &args, 300).await.map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_are_understood() {
        let devin = parse_devin("Plugins  1 installed\n\n  aio-trial  v1.0.0  C:\\a b\\aio-trial\n\n");
        assert_eq!(devin, [json!({ "id": "aio-trial", "name": "aio-trial", "version": "1.0.0", "detail": "C:\\a b\\aio-trial", "enabled": true, "removable": true })]);
        assert!(parse_devin("No plugins installed.").is_empty());
        let claude = parse_claude(&json!({
            "installed": [{ "id": "a@x", "version": "1", "scope": "user", "enabled": true }, { "id": "b@synced", "scope": "synced", "enabled": false, "displayName": "B" }],
            "available": [{ "pluginId": "c@x", "name": "c", "description": "one", "marketplaceName": "x", "installCount": 1 }, { "pluginId": "d@x", "name": "d", "installCount": 9 }],
        }));
        assert_eq!((&claude["installed"][0]["name"], &claude["installed"][0]["removable"], &claude["installed"][1]["name"], &claude["installed"][1]["removable"]), (&json!("a"), &json!(true), &json!("B"), &json!(false)));
        assert_eq!(claude["available"][0]["id"], "d@x");
        assert!(checked("--yes").is_err() && checked(" owner/repo ").is_ok());
    }
}
