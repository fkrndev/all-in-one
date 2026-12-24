//! Permission rules and hooks in the settings files of Devin and Claude themselves. Only the entry the user picked changes;
//! everything else keeps its content and order. Files with comments are not rewritten, because the comments would be lost.

use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const SCOPES: [&str; 3] = ["user", "project", "local"];
const DECISIONS: [&str; 3] = ["allow", "ask", "deny"];

/// The folder where an agent keeps its settings and sessions.
pub fn home(app: &AppHandle, agent: &str) -> Result<PathBuf, String> {
    let fixed = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let path = app.path();
    if agent == "claude" {
        // `AIO_*` is only for tests.
        return fixed("AIO_CLAUDE_CONFIG").or_else(|| fixed("CLAUDE_CONFIG_DIR")).map_or_else(|| path.home_dir().map(|home| home.join(".claude")).map_err(|e| e.to_string()), Ok);
    }
    fixed("AIO_DEVIN_CONFIG").map_or_else(|| path.config_dir().map(|config| config.join("devin")).map_err(|e| e.to_string()), Ok)
}

fn place(home: &Path, agent: &str, scope: &str, cwd: &Path) -> Result<PathBuf, String> {
    Ok(match (agent, scope) {
        ("claude", "user") => home.join("settings.json"),
        ("claude", "project") => cwd.join(".claude/settings.json"),
        ("claude", "local") => cwd.join(".claude/settings.local.json"),
        ("devin", "user") => home.join("config.json"),
        ("devin", "project") => cwd.join(".devin/config.json"),
        ("devin", "local") => cwd.join(".devin/config.local.json"),
        _ => return Err("Unknown place".into()),
    })
}

/// The content of a file, and whether it can safely be rewritten. A missing file counts as empty.
fn read(path: &Path) -> Result<(Value, bool), String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((json!({}), true)),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Ok((json!({}), true));
    }
    if let Ok(value) = serde_json::from_str::<Value>(text) {
        return if value.is_object() { Ok((value, true)) } else { Err(format!("{} is not a settings file.", path.display())) };
    }
    serde_json::from_str(&crate::devserver::plain_json(text)).map(|value| (value, false)).map_err(|e| format!("{} could not be read: {e}", path.display()))
}

fn write(path: &Path, value: &Value) -> Result<(), String> {
    let folder = path.parent().ok_or("Unknown place")?;
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let mut text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    text.push('\n');
    // Written next to it first, so the file is never half finished.
    let mut file = tempfile::NamedTempFile::new_in(folder).map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut file, text.as_bytes()).map_err(|e| e.to_string())?;
    file.persist(path).map(drop).map_err(|e| e.to_string())
}

/// Changes one file. `edit` returns `false` when nothing changed.
fn change(path: &Path, edit: impl FnOnce(&mut Map<String, Value>) -> bool) -> Result<(), String> {
    let (mut value, safe) = read(path)?;
    let map = value.as_object_mut().ok_or("Unknown settings")?;
    if !edit(map) {
        return Ok(());
    }
    if !safe {
        return Err(format!("{} contains comments that would be lost, so it was not changed. Open it and edit it yourself.", path.display()));
    }
    write(path, &value)
}

fn rules_in(value: &Value, scope: &str) -> Vec<Value> {
    DECISIONS.iter().flat_map(|decision| value["permissions"][*decision].as_array().into_iter().flatten().filter_map(Value::as_str).map(move |rule| json!({ "scope": scope, "decision": decision, "rule": rule }))).collect()
}

fn hooks_in(hooks: &Value, scope: &str) -> Vec<Value> {
    hooks.as_object().into_iter().flatten().flat_map(|(event, groups)| {
        groups.as_array().into_iter().flatten().flat_map(move |group| {
            group["hooks"].as_array().into_iter().flatten().map(move |hook| {
                let text = ["command", "prompt", "url"].iter().find_map(|key| hook[*key].as_str()).unwrap_or_default();
                json!({ "scope": scope, "event": event, "matcher": group["matcher"].as_str().unwrap_or_default(), "kind": hook["type"], "text": text })
            })
        })
    }).collect()
}

#[tauri::command]
pub fn agent_rules(app: AppHandle, agent: String, cwd: PathBuf) -> Result<Value, String> {
    let home = home(&app, &agent)?;
    let (mut rules, mut hooks, mut files, mut errors) = (Vec::new(), Vec::new(), Map::new(), Vec::new());
    for scope in SCOPES {
        let path = place(&home, &agent, scope, &cwd)?;
        match read(&path) {
            Ok((value, _)) => {
                rules.extend(rules_in(&value, scope));
                hooks.extend(hooks_in(&value["hooks"], scope));
            }
            Err(e) => errors.push(e),
        }
        files.insert(scope.into(), json!({ "path": path, "exists": path.is_file() }));
    }
    if agent == "devin" {
        // Devin's separate file for hooks, and Claude's, which Devin reads as well. Only shown.
        let claude = cwd.join(".claude");
        for (path, inner) in [(cwd.join(".devin/hooks.v1.json"), false), (claude.join("settings.json"), true), (claude.join("settings.local.json"), true)] {
            if let Ok((value, _)) = read(&path) {
                let mut more = hooks_in(if inner { &value["hooks"] } else { &value }, "other");
                more.iter_mut().for_each(|hook| hook["path"] = json!(path));
                hooks.extend(more);
            }
        }
    }
    Ok(json!({ "rules": rules, "hooks": hooks, "files": files, "errors": errors }))
}

fn list<'a>(map: &'a mut Map<String, Value>, outer: &str, inner: &str) -> Option<&'a mut Vec<Value>> {
    map.entry(outer).or_insert_with(|| json!({})).as_object_mut()?.entry(inner).or_insert_with(|| json!([])).as_array_mut()
}

#[tauri::command]
pub fn change_rule(app: AppHandle, agent: String, cwd: PathBuf, scope: String, decision: String, rule: String, on: bool) -> Result<(), String> {
    if !DECISIONS.contains(&decision.as_str()) || rule.trim().is_empty() || rule.chars().any(char::is_control) {
        return Err("Unknown rule".into());
    }
    change(&place(&home(&app, &agent)?, &agent, &scope, &cwd)?, |map| edit_rule(map, &decision, &rule, on))
}

fn edit_rule(map: &mut Map<String, Value>, decision: &str, rule: &str, on: bool) -> bool {
    let Some(rules) = list(map, "permissions", decision) else { return false };
    let had = rules.iter().any(|r| r == rule);
    if on { rules.push(rule.into()) } else { rules.retain(|r| r != rule) }
    if on && had {
        rules.pop();
    }
    on != had
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn change_hook(app: AppHandle, agent: String, cwd: PathBuf, scope: String, event: String, matcher: String, text: String, on: bool) -> Result<(), String> {
    if text.trim().is_empty() || event.is_empty() || !event.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Choose when it runs and write a command.".into());
    }
    change(&place(&home(&app, &agent)?, &agent, &scope, &cwd)?, |map| edit_hook(map, &event, &matcher, &text, on))
}

fn edit_hook(map: &mut Map<String, Value>, event: &str, matcher: &str, text: &str, on: bool) -> bool {
    let Some(groups) = list(map, "hooks", event) else { return false };
    if on {
        let mut group = json!({ "hooks": [{ "type": "command", "command": text }] });
        if !matcher.is_empty() {
            group["matcher"] = matcher.into();
        }
        groups.push(group);
        return true;
    }
    let mut done = false;
    for group in groups.iter_mut().filter(|group| group["matcher"].as_str().unwrap_or_default() == matcher) {
        if let Some(hooks) = group["hooks"].as_array_mut().filter(|_| !done) {
            if let Some(at) = hooks.iter().position(|hook| ["command", "prompt", "url"].iter().any(|key| hook[*key] == text)) {
                hooks.remove(at);
                done = true;
            }
        }
    }
    groups.retain(|group| group["hooks"].as_array().is_none_or(|hooks| !hooks.is_empty()));
    let empty = groups.is_empty();
    if let Some(all) = map.get_mut("hooks").and_then(Value::as_object_mut) {
        if empty {
            all.shift_remove(event);
        }
        if all.is_empty() {
            map.shift_remove("hooks");
        }
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_chosen_entry_changes() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a/settings.json");
        change(&path, |map| edit_rule(map, "allow", "Bash(git:*)", true)).unwrap();
        assert_eq!(read(&path).unwrap().0, json!({ "permissions": { "allow": ["Bash(git:*)"] } }));
        std::fs::write(&path, r#"{ "z": 1, "permissions": { "defaultMode": "x", "deny": ["A", "B"] }, "a": 2 }"#).unwrap();
        change(&path, |map| edit_rule(map, "deny", "A", false)).unwrap();
        change(&path, |map| edit_rule(map, "deny", "B", true)).unwrap();
        change(&path, |map| edit_hook(map, "PreToolUse", "Bash", "check.sh", true)).unwrap();
        let (value, _) = read(&path).unwrap();
        assert_eq!(value.as_object().unwrap().keys().collect::<Vec<_>>(), ["z", "permissions", "a", "hooks"]);
        assert_eq!(rules_in(&value, "user"), [json!({ "scope": "user", "decision": "deny", "rule": "B" })]);
        assert_eq!(hooks_in(&value["hooks"], "user"), [json!({ "scope": "user", "event": "PreToolUse", "matcher": "Bash", "kind": "command", "text": "check.sh" })]);
        change(&path, |map| edit_hook(map, "PreToolUse", "Bash", "check.sh", false)).unwrap();
        assert!(read(&path).unwrap().0.get("hooks").is_none());
    }

    #[test]
    fn files_with_comments_are_read_but_not_rewritten() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("config.json");
        let text = "{ // note\n \"permissions\": { \"allow\": [\"Exec(git)\"] } }";
        std::fs::write(&path, text).unwrap();
        assert_eq!(rules_in(&read(&path).unwrap().0, "user").len(), 1);
        assert!(change(&path, |map| edit_rule(map, "allow", "Exec(ls)", true)).unwrap_err().contains("comments"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
        std::fs::write(&path, "{ broken").unwrap();
        assert!(change(&path, |map| edit_rule(map, "allow", "x", true)).is_err() && std::fs::read_to_string(&path).unwrap() == "{ broken");
    }
}
