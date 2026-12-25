//! Forms that agents show in the conversation. Secret values are typed by the user in the app and go from the form into an `.env` file;
//! agents only hear their names.

use crate::place;
use crate::relay::tool;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

pub const SERVER: &str = "forms";
pub const GUIDE: &str = "When the project needs a value that only the user has, such as an API key, a password or a connection string, use ask_env. \
The user fills it in on a card in this conversation, and the app writes it into the .env file. You get to know which names were filled in, never the values. \
Do not ask the user to paste secrets into the chat or to edit the file themselves, and do not open the file to look at the values afterwards. \
Use ask_form when you need several pieces of information at once that are easier to fill in than to type in a message, such as the details of a customer, a product or a configuration. Anything secret in it must be a field of type secret. For one simple question, just ask it.";

const MOST: u64 = 1_000_000;

pub fn tools() -> Value {
    json!([tool(
        "ask_env",
        "Ask the user to fill in environment variables. They get a card with a form, and what they type goes straight into the .env file of the project. You are told the names that were saved, not the values. Call it, then end your turn: you get a message in this conversation when the user has saved or declined.",
        json!({
            "variables": {
                "type": "array", "minItems": 1, "maxItems": 20,
                "items": {
                    "type": "object",
                    "properties": {
                        "name": { "type": "string", "description": "Such as OPENAI_API_KEY" },
                        "description": { "type": "string", "description": "What it is and where the user finds it, in one sentence" },
                        "secret": { "type": "boolean", "description": "false when it may be shown while typing, such as a port. Default true" }
                    },
                    "required": ["name"]
                }
            },
            "file": { "type": "string", "description": "The file, inside the project. Default .env" },
            "reason": { "type": "string", "description": "What it is needed for, in one sentence" }
        }),
        &["variables", "reason"],
        true
    ), tool(
        "ask_form",
        "Show the user a form with fields that you design, on a card in this conversation. You get the answers as a message when the user has sent it, except fields of type secret: those go straight into the .env file under their name, and you are only told that they were saved. Call it, then end your turn.",
        json!({
            "title": { "type": "string", "description": "What the form is about, in a few words" },
            "reason": { "type": "string", "description": "What it is needed for, in one sentence" },
            "fields": {
                "type": "array", "minItems": 1, "maxItems": 20,
                "items": {
                    "type": "object",
                    "properties": {
                        "name": { "type": "string", "description": "Short name for the answer, with letters, digits and _. For a secret, the name of the environment variable" },
                        "label": { "type": "string", "description": "What the user sees, in their language" },
                        "type": { "type": "string", "enum": ["text", "long", "number", "date", "choice", "check", "secret"], "description": "long is text over several lines, choice needs options, check is yes or no. Default text" },
                        "options": { "type": "array", "items": { "type": "string" }, "description": "For choice" },
                        "description": { "type": "string", "description": "Help in one sentence, if needed" },
                        "value": { "type": ["string", "number", "boolean"], "description": "What is filled in at first" },
                        "required": { "type": "boolean" }
                    },
                    "required": ["name", "label"]
                }
            },
            "file": { "type": "string", "description": "Where secrets are saved, inside the project. Default .env" }
        }),
        &["title", "reason", "fields"],
        true
    )])
}

fn valid(name: &str) -> bool {
    name.len() <= 200 && name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Only files that are made for this, and only inside the project, also when a folder is a link.
fn target(folder: &Path, file: &str) -> Result<PathBuf, String> {
    let relative = PathBuf::from(file.trim().replace('\\', "/"));
    let name = relative.file_name().and_then(|name| name.to_str()).unwrap_or_default().to_lowercase();
    let plain = relative.components().all(|c| matches!(c, Component::Normal(_)));
    if !plain || !(name == ".env" || name.starts_with(".env.") || name.ends_with(".env")) {
        return Err("Only .env files inside the project can be filled in, such as .env, .env.local or apps/api/.env.".into());
    }
    let path = folder.join(&relative);
    if !place::Place::of(folder).remote() {
        let (home, parent) = (std::fs::canonicalize(folder), path.parent().map(std::fs::canonicalize));
        let (Ok(home), Some(Ok(parent))) = (home, parent) else { return Err("The folder of that file does not exist.".into()) };
        if !parent.starts_with(&home) || std::fs::canonicalize(&path).is_ok_and(|real| !real.starts_with(&home)) {
            return Err("That file is outside the project.".into());
        }
    }
    Ok(path)
}

/// The name a line sets, and what stands behind the `=`.
fn setting(line: &str) -> Option<(&str, &str)> {
    let line = line.trim_start();
    let line = line.strip_prefix("export ").map_or(line, str::trim_start);
    let (name, value) = line.split_once('=')?;
    Some((name.trim_end(), value.trim())).filter(|(name, _)| valid(name))
}

/// Whether a value goes on in the next line.
fn open_ended(value: &str) -> bool {
    value.chars().next().filter(|c| matches!(c, '"' | '\'' | '`')).is_some_and(|quote| !value[1..].replace("\\\\", "").replace("\\\"", "").contains(quote))
}

fn quoted(value: &str) -> String {
    if value.chars().all(|c| c.is_ascii_alphanumeric() || "_./:@%+,=-?&~".contains(c)) {
        value.to_owned()
    } else if !value.contains(['\'', '\n', '\r']) {
        // Taken as it is by every reader, also with $ in it.
        format!("'{value}'")
    } else {
        format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\"").replace('$', "\\$").replace("\r\n", "\n").replace('\n', "\\n"))
    }
}

/// The text of the file with these values. Everything else in it stays as it is.
fn filled(old: &str, values: &BTreeMap<String, String>) -> Result<String, String> {
    let end = if old.contains("\r\n") { "\r\n" } else { "\n" };
    let mut left: BTreeMap<&str, &str> = values.iter().map(|(name, value)| (name.as_str(), value.as_str())).collect();
    let mut out: Vec<String> = Vec::new();
    let mut inside: Option<char> = None;
    for line in old.lines() {
        if let Some(quote) = inside {
            if line.contains(quote) {
                inside = None;
            }
            out.push(line.to_owned());
            continue;
        }
        match setting(line) {
            Some((name, value)) if values.contains_key(name) => {
                if open_ended(value) {
                    return Err(format!("{name} has a value over several lines in this file. Change it by hand."));
                }
                let lead = &line[..line.find(name).unwrap_or(0)];
                out.push(format!("{lead}{name}={}", quoted(&values[name])));
                left.remove(name);
            }
            Some((_, value)) if open_ended(value) => {
                inside = value.chars().next();
                out.push(line.to_owned());
            }
            _ => out.push(line.to_owned()),
        }
    }
    out.extend(left.into_iter().map(|(name, value)| format!("{name}={}", quoted(value))));
    Ok(out.join(end) + end)
}

async fn content(path: &Path) -> Result<Option<String>, String> {
    match place::read(path, MOST).await {
        Ok(Some(data)) => String::from_utf8(data).map(Some).map_err(|_| "This file is not UTF-8 text, so it is left alone.".into()),
        Ok(None) => Err("This file is too large.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// What the form needs to know: `{ exists, set, ignored, tracked }`. `set` are the asked names that have a value already.
#[tauri::command]
pub async fn env_about(folder: PathBuf, file: String, names: Vec<String>) -> Result<Value, String> {
    let path = target(&folder, &file)?;
    if let Some(name) = names.iter().find(|name| !valid(name)) {
        return Err(format!("“{name}” is not a name for an environment variable."));
    }
    let text = content(&path).await?;
    let set: Vec<_> = names.iter().filter(|name| text.as_deref().unwrap_or_default().lines().filter_map(setting).any(|(known, value)| known == *name && !matches!(value, "" | "\"\"" | "''"))).collect();
    let git = async |args: &[&str]| crate::workspace::git(&folder, args).await;
    let repository = git(&["rev-parse", "--git-dir"]).await.is_ok();
    let ignored = !repository || git(&["check-ignore", "-q", "--no-index", "--", &file]).await.is_ok();
    let tracked = repository && git(&["ls-files", "--error-unmatch", "--", &file]).await.is_ok();
    Ok(json!({ "path": path, "exists": text.is_some(), "set": set, "ignored": ignored, "tracked": tracked }))
}

/// Writes the values. Neither the answer nor an error contains one.
#[tauri::command]
pub async fn env_save(folder: PathBuf, file: String, values: BTreeMap<String, String>, ignore: bool) -> Result<(), String> {
    let path = target(&folder, &file)?;
    if values.is_empty() || values.len() > 50 || values.keys().any(|name| !valid(name)) || values.values().any(|value| value.contains('\0') || value.len() > 100_000) {
        return Err("These values cannot be saved.".into());
    }
    if ignore {
        // First, so that the values are never in a file that git would pick up.
        let list = folder.join(".gitignore");
        let old = content(&list).await?;
        let line = format!("/{}", file.trim().replace('\\', "/"));
        if !old.as_deref().unwrap_or_default().lines().any(|known| known.trim() == line) {
            let end = if old.as_deref().is_some_and(|text| text.contains("\r\n")) { "\r\n" } else { "\n" };
            let mut text = old.clone().unwrap_or_default();
            if !text.is_empty() && !text.ends_with('\n') {
                text += end;
            }
            text += &format!("{line}{end}");
            place::write(&list, text.as_bytes(), old.is_none()).await.map_err(|e| format!("Could not change .gitignore: {e}"))?;
        }
    }
    let old = content(&path).await?;
    let text = filled(old.as_deref().unwrap_or_default(), &values)?;
    place::write(&path, text.as_bytes(), old.is_none()).await.map_err(|e| format!("Could not save {file}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(old: &str, values: &[(&str, &str)]) -> Result<String, String> {
        filled(old, &values.iter().map(|(name, value)| ((*name).to_owned(), (*value).to_owned())).collect())
    }

    #[test]
    fn values_are_put_in_place_and_the_rest_stays() {
        assert_eq!(with("", &[("B", "2"), ("A", "x y")]).unwrap(), "A='x y'\nB=2\n");
        assert_eq!(with("# keys\r\nexport A = old # note\r\n\r\nB=1", &[("A", "new"), ("C", "")]).unwrap(), "# keys\r\nexport A=new\r\n\r\nB=1\r\nC=\r\n");
        assert_eq!(with("# A=1\nAB=1\nA=1\nA=2\n", &[("A", "3")]).unwrap(), "# A=1\nAB=1\nA=3\nA=3\n");
        assert_eq!(with("K=\"one\nA=not a setting\ntwo\"\nA=1\n", &[("A", "2")]).unwrap(), "K=\"one\nA=not a setting\ntwo\"\nA=2\n");
        assert!(with("A=\"one\ntwo\"\n", &[("A", "2")]).is_err());
    }

    #[test]
    fn values_are_quoted_only_when_needed() {
        for (value, written) in [("sk-a_1.b", "sk-a_1.b"), ("postgres://u:p@h:5/d?x=1&y=2", "postgres://u:p@h:5/d?x=1&y=2"), ("a#b", "'a#b'"), ("$HOME", "'$HOME'"), ("it's $5 \\ \"q\"", "\"it's \\$5 \\\\ \\\"q\\\"\""), ("a\r\nb", "\"a\\nb\""), ("", "")] {
            assert_eq!(quoted(value), written);
        }
    }

    #[test]
    fn only_env_files_inside_the_project() {
        let root = std::env::temp_dir().join(format!("aio-env-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("app")).unwrap();
        for good in [".env", ".env.local", "app/.env", "app\\prod.env"] {
            assert!(target(&root, good).is_ok(), "{good}");
        }
        for bad in ["../.env", "C:/x/.env", "/etc/.env", "app", ".envrc", "a.js", "no/.env", "", ".env/x"] {
            assert!(target(&root, bad).is_err(), "{bad}");
        }
        std::fs::remove_dir_all(root).unwrap();
        assert!(valid("_A1") && !valid("1A") && !valid("A-B") && !valid("") && !valid("A B"));
    }
}
