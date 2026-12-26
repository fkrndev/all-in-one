//! Folders the app makes by itself: one for each session without a project, and one for long texts pasted into a message.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager};

/// The name also shows in the sidebar.
const LOOSE: &str = "No project";
const PASTED: &str = "pasted";

fn folder(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join(name))
}

/// Where pasted texts are, for agents that must be told what they may read.
pub fn pasted(app: &AppHandle) -> Option<PathBuf> {
    folder(app, PASTED).ok()
}

#[tauri::command]
pub fn loose_root(app: AppHandle) -> Result<PathBuf, String> {
    folder(&app, LOOSE)
}

/// A new, empty folder.
#[tauri::command]
pub fn loose_folder(app: AppHandle) -> Result<PathBuf, String> {
    let day = claude::store::now()[..10].to_owned();
    let made = folder(&app, LOOSE)?.join(format!("{day} {}", &uuid::Uuid::new_v4().simple().to_string()[..6]));
    std::fs::create_dir_all(&made).map_err(|e| format!("Could not make a folder: {e}"))?;
    Ok(made)
}

/// Deletes such a folder when nothing is in it.
#[tauri::command]
pub fn loose_drop(app: AppHandle, folder: PathBuf) -> Result<(), String> {
    drop_empty(&loose_root(app)?, &folder)
}

fn drop_empty(root: &Path, folder: &Path) -> Result<(), String> {
    if folder.parent() != Some(root) || folder.file_name().is_none() {
        return Err("This folder does not belong to the app.".into());
    }
    // This refuses a folder that has anything in it.
    std::fs::remove_dir(folder).map_err(|e| e.to_string())
}

/// Keeps a long pasted text as a file for the agent to read. Those older than a month are deleted.
#[tauri::command]
pub fn keep_paste(app: AppHandle, text: String) -> Result<PathBuf, String> {
    let folder = folder(&app, PASTED)?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let old = SystemTime::now() - Duration::from_secs(30 * 86_400);
    for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with("pasted-") && entry.metadata().and_then(|about| about.modified()).is_ok_and(|at| at < old) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    let path = folder.join(format!("pasted-{}.txt", &uuid::Uuid::new_v4().simple().to_string()[..8]));
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_empty_folders_of_the_app_are_deleted() {
        let room = tempfile::tempdir().unwrap();
        let (root, other) = (room.path().join("root"), room.path().join("other"));
        for path in [root.join("a"), root.join("b"), root.join("a2/deep"), other.clone()] {
            std::fs::create_dir_all(path).unwrap();
        }
        std::fs::write(root.join("b/file"), "x").unwrap();
        assert!(drop_empty(&root, &root.join("a")).is_ok() && !root.join("a").exists());
        for kept in [root.join("b"), root.join("a2/deep"), other, root.clone(), root.join("..")] {
            assert!(drop_empty(&root, &kept).is_err() && kept.exists(), "{kept:?}");
        }
    }
}
