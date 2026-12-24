//! Membuka file proyek di editor kode yang terpasang. Hanya editor yang dikenal yang dijalankan, dan file selalu diberikan
//! sebagai lokasi untuk dibuka, bukan sebagai program.

use crate::place::{self, Place};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::process::Stdio;

/// Nama, dan letaknya di bawah folder program.
const KNOWN: [(&str, &str, &str); 7] = [
    ("vscode", "VS Code", r"Microsoft VS Code\Code.exe"),
    ("insiders", "VS Code Insiders", r"Microsoft VS Code Insiders\Code - Insiders.exe"),
    ("cursor", "Cursor", r"cursor\Cursor.exe"),
    ("kiro", "Kiro", r"Kiro\Kiro.exe"),
    ("zed", "Zed", r"Zed\Zed.exe"),
    ("sublime", "Sublime Text", r"Sublime Text\sublime_text.exe"),
    ("notepadpp", "Notepad++", r"Notepad++\notepad++.exe"),
];

fn program(id: &str) -> Option<PathBuf> {
    // Untuk tes.
    if let Some(path) = std::env::var_os("AIO_EDITOR") {
        return (id == "vscode").then(|| path.into());
    }
    let (_, _, tail) = KNOWN.iter().find(|(known, ..)| *known == id)?;
    let user = std::env::var_os("LOCALAPPDATA").map(|dir| PathBuf::from(dir).join("Programs"));
    user.into_iter().chain(["ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(std::env::var_os).map(PathBuf::from)).map(|dir| dir.join(tail)).find(|path| path.is_file())
}

#[tauri::command]
pub fn editors() -> Vec<Value> {
    KNOWN.iter().filter(|(id, ..)| program(id).is_some()).map(|(id, name, _)| json!({ "id": id, "name": name })).collect()
}

fn arguments(editor: &str, path: &str, line: Option<u32>) -> Vec<String> {
    match (editor, line) {
        (_, None) => vec![path.into()],
        ("zed" | "sublime", Some(n)) => vec![format!("{path}:{n}")],
        ("notepadpp", Some(n)) => vec![format!("-n{n}"), path.into()],
        (_, Some(n)) => vec!["--goto".into(), format!("{path}:{n}")],
    }
}

#[tauri::command]
pub fn open_in_editor(editor: String, path: PathBuf, line: Option<u32>) -> Result<(), String> {
    let program = program(&editor).ok_or("That editor is not installed.")?;
    // Lokasi lengkap tidak pernah dimulai dengan tanda pilihan perintah.
    let place = Place::of(&path);
    let family = ["vscode", "insiders", "cursor", "kiro"].contains(&editor.as_str());
    let (path, before) = match &place {
        // These editors open the folder in that place themselves.
        Place::Wsl(name) if family => (place.inside(&path.to_string_lossy()), vec!["--remote".to_owned(), format!("wsl+{name}")]),
        Place::Ssh(name) if family => (place.inside(&path.to_string_lossy()), vec!["--remote".to_owned(), format!("ssh-remote+{name}")]),
        Place::Ssh(name) => return Err(format!("This editor cannot open files on {name}.")),
        _ if !path.is_absolute() || !path.exists() => return Err(format!("{} is not there any more.", path.display())),
        _ => (path.to_string_lossy().into_owned(), Vec::new()),
    };
    let mut command = std::process::Command::new(program);
    command.args(before).args(arguments(&editor, &path, line)).env_remove("ELECTRON_RUN_AS_NODE").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // CREATE_NO_WINDOW
    command.spawn().map(drop).map_err(|e| e.to_string())
}

/// Lokasi lengkap sebuah nama file yang disebut di percakapan, atau `None` kalau tidak ada. "a.js:12" berarti baris 12.
#[tauri::command]
pub async fn find_file(cwd: PathBuf, text: String) -> Option<Value> {
    let place = Place::of(&cwd);
    let whole = async |text: &str| {
        let text = text.trim();
        let path = if place.remote() && text.starts_with('/') { place.outside(text) } else { cwd.join(Path::new(text)) };
        place::is_file(&path).await.then(|| path.components().collect::<PathBuf>())
    };
    if let Some(path) = whole(&text).await {
        return Some(json!({ "path": path, "line": null }));
    }
    let mut parts = text.trim().split(':').collect::<Vec<_>>();
    let mut line = None;
    while parts.len() > 1 && parts.last().is_some_and(|p| !p.is_empty() && p.split('-').all(|n| n.parse::<u32>().is_ok())) {
        line = parts.pop().and_then(|p| p.split('-').next()?.parse::<u32>().ok());
    }
    whole(&parts.join(":")).await.map(|path| json!({ "path": path, "line": line }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn files_named_in_text_are_found_with_their_line() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::create_dir(folder.path().join("src")).unwrap();
        std::fs::write(folder.path().join("src/a b.js"), "x").unwrap();
        let find = async |text: &str| find_file(folder.path().into(), text.into()).await.map(|f| f["line"].as_u64());
        assert_eq!((find("src/a b.js").await, find("src\\a b.js:12").await, find("src/a b.js:7:3").await, find("src/a b.js:4-9").await), (Some(None), Some(Some(12)), Some(Some(7)), Some(Some(4))));
        assert_eq!((find("src").await, find("tidak.js").await, find("").await), (None, None, None));
        assert_eq!(arguments("vscode", r"D:\a.js", Some(3)), ["--goto", r"D:\a.js:3"]);
        assert_eq!(arguments("notepadpp", r"D:\a.js", Some(3)), ["-n3", r"D:\a.js"]);
    }
}
