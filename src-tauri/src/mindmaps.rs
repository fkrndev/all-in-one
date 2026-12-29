//! The user's mind maps and slides: one JSON file each, in the app's data folder.

use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// Slides hold their pictures themselves.
const LARGEST: usize = 60_000_000;

fn folder(app: &AppHandle, slides: Option<bool>) -> Result<PathBuf, String> {
    let name = if slides == Some(true) { "slides" } else { "mindmaps" };
    if let Some(folder) = std::env::var_os("AIO_MINDMAPS") {
        return Ok(PathBuf::from(folder).join(name));
    }
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join(name))
}

fn file(folder: &Path, id: &str) -> Result<PathBuf, String> {
    let plain = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if plain { Ok(folder.join(format!("{id}.json"))) } else { Err("Unknown file".into()) }
}

fn all(folder: &Path) -> Vec<Value> {
    let files = std::fs::read_dir(folder).into_iter().flatten().flatten().map(|x| x.path()).filter(|x| x.extension().is_some_and(|end| end == "json"));
    files.filter_map(|path| serde_json::from_slice(&std::fs::read(path).ok()?).ok()).collect()
}

/// Written beside the old one first, so that a crash never leaves half a map.
fn save(folder: &Path, id: &str, map: &Value) -> Result<(), String> {
    let (path, text) = (file(folder, id)?, map.to_string());
    if text.len() > LARGEST {
        return Err("This is too large to keep. Use smaller pictures.".into());
    }
    let part = path.with_extension("part");
    std::fs::create_dir_all(folder).and_then(|()| std::fs::write(&part, text)).and_then(|()| std::fs::rename(&part, &path)).map_err(|e| format!("It could not be saved: {e}"))
}

#[tauri::command]
pub async fn mindmaps(app: AppHandle, slides: Option<bool>) -> Result<Vec<Value>, String> {
    Ok(all(&folder(&app, slides)?))
}

#[tauri::command]
pub async fn mindmap_save(app: AppHandle, id: String, map: Value, slides: Option<bool>) -> Result<(), String> {
    save(&folder(&app, slides)?, &id, &map)
}

#[tauri::command]
pub async fn mindmap_delete(app: AppHandle, id: String, slides: Option<bool>) -> Result<(), String> {
    std::fs::remove_file(file(&folder(&app, slides)?, &id)?).map_err(|e| format!("It could not be deleted: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn maps_are_kept_and_names_stay_in_the_folder() {
        let room = tempfile::tempdir().unwrap();
        save(room.path(), "a-1", &json!({ "title": "x" })).unwrap();
        save(room.path(), "a-1", &json!({ "title": "y" })).unwrap();
        assert_eq!(all(room.path()), [json!({ "title": "y" })]);
        for bad in ["", "../a", "a/b", "a.b", "c:x"] { assert!(file(room.path(), bad).is_err(), "{bad}"); }
    }
}
