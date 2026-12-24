//! Isi folder proyek: daftar file, perubahan git, dan gambar lampiran.

use base64::Engine;
use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};
use tokio::process::Command;

const MAX_FILES: usize = 20_000;
const MAX_TEXT: u64 = 1_000_000;
const MAX_IMAGE: u64 = 10_000_000;

/// Semua file yang tidak diabaikan `.gitignore`, relatif terhadap `cwd`.
#[tauri::command]
pub async fn list_files(cwd: PathBuf) -> Result<Vec<String>, String> {
    let walk = move || {
        ignore::WalkBuilder::new(&cwd)
            .hidden(false)
            .require_git(false)
            .filter_entry(|e| !matches!(e.file_name().to_str(), Some(".git" | "node_modules")))
            .build()
            .flatten()
            .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
            .filter_map(|e| Some(e.path().strip_prefix(&cwd).ok()?.to_string_lossy().replace('\\', "/")))
            .take(MAX_FILES)
            .collect()
    };
    tauri::async_runtime::spawn_blocking(walk).await.map_err(|e| e.to_string())
}

async fn git(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut command = Command::new("git");
    command.arg("-C").arg(dir).args(args).env("GIT_OPTIONAL_LOCKS", "0").kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = command.output().await.map_err(|e| format!("Could not run git: {e}"))?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_owned())
    }
}

/// Perubahan yang belum di-commit, atau `null` kalau folder ini bukan repositori git.
#[tauri::command]
pub async fn changes(cwd: PathBuf) -> Result<Value, String> {
    let Ok(root) = git(&cwd, &["rev-parse", "--show-toplevel"]).await else { return Ok(Value::Null) };
    let root = String::from_utf8_lossy(&root).trim().to_owned();
    let branch = git(&cwd, &["branch", "--show-current"]).await.unwrap_or_default();
    let status = git(Path::new(&root), &["status", "--porcelain=v1", "-z", "--untracked-files=all"]).await?;
    let files = parse_status(&String::from_utf8_lossy(&status));
    let (added, removed) = count_lines(Path::new(&root), &files).await;
    Ok(json!({ "root": root, "branch": String::from_utf8_lossy(&branch).trim(), "files": files, "added": added, "removed": removed }))
}

/// Jumlah baris yang belum di-commit. File baru belum dikenal git, jadi dihitung sendiri; yang terlalu besar dilewati.
async fn count_lines(root: &Path, files: &[Value]) -> (usize, usize) {
    let numbers = git(root, &["diff", "HEAD", "--numstat"]).await.unwrap_or_default();
    let (mut added, mut removed) = (0, 0);
    for line in String::from_utf8_lossy(&numbers).lines() {
        let mut parts = line.split('\t').map(|n| n.parse::<usize>().unwrap_or(0));
        added += parts.next().unwrap_or(0);
        removed += parts.next().unwrap_or(0);
    }
    for path in files.iter().filter(|f| f["kind"] == "new").filter_map(|f| f["path"].as_str()).take(300) {
        if let Ok(Some(text)) = read_text(root.join(path)) {
            added += text.lines().count();
        }
    }
    (added, removed)
}

fn parse_status(status: &str) -> Vec<Value> {
    let mut parts = status.split('\0');
    let mut files = Vec::new();
    while let Some(entry) = parts.next() {
        let Some((code, path)) = entry.split_at_checked(3) else { continue };
        // Untuk file yang dipindah, nama lamanya ada di bagian berikutnya.
        let old = if code.contains(['R', 'C']) { parts.next() } else { None };
        let kind = match code.trim() {
            "??" => "new",
            c if c.contains('D') => "deleted",
            c if c.contains('R') => "renamed",
            c if c.contains('A') => "new",
            _ => "modified",
        };
        files.push(json!({ "path": path, "old": old, "kind": kind }));
    }
    files
}

/// Isi file di commit terakhir dan di folder kerja. `null` berarti biner atau terlalu besar.
#[tauri::command]
pub async fn file_versions(root: PathBuf, path: String, old: Option<String>) -> Result<Value, String> {
    let file = inside(&root, &path)?;
    let before = git(&root, &["show", &format!("HEAD:{}", old.as_ref().unwrap_or(&path))]).await.unwrap_or_default();
    let after = match std::fs::metadata(&file) {
        Ok(meta) if meta.len() > MAX_TEXT => return Ok(Value::Null),
        Ok(meta) if meta.is_file() => std::fs::read(&file).map_err(|e| e.to_string())?,
        _ => Vec::new(),
    };
    if before.len() as u64 > MAX_TEXT || before.contains(&0) || after.contains(&0) {
        return Ok(Value::Null);
    }
    Ok(json!({ "before": String::from_utf8_lossy(&before), "after": String::from_utf8_lossy(&after) }))
}

/// Isi file teks untuk pratinjau. `null` berarti biner atau terlalu besar.
#[tauri::command(async)]
pub fn read_text(path: PathBuf) -> Result<Option<String>, String> {
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_TEXT {
        return Ok(None);
    }
    let data = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok((!data.contains(&0)).then(|| String::from_utf8_lossy(&data).replace("\r\n", "\n")))
}

/// Menyimpan suntingan pengguna. `before` adalah isi yang ia lihat saat mulai menyunting, atau `null` kalau berkasnya
/// memang sudah tidak ada. Jawabannya `false`, tanpa menulis apa pun, kalau isi di disk ternyata sudah lain.
#[tauri::command(async)]
pub fn save_text(path: PathBuf, text: String, before: Option<String>) -> Result<bool, String> {
    let fail = |e: std::io::Error| format!("Could not save {}: {e}", path.display());
    let data = match std::fs::read(&path) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if before.is_some() {
                return Ok(false);
            }
            let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(fail)?;
            return std::io::Write::write_all(&mut file, text.as_bytes()).map(|()| true).map_err(fail);
        }
        Err(e) => return Err(fail(e)),
    };
    let old = String::from_utf8(data).map_err(|_| "This file is not UTF-8 text, so saving it here could damage it.".to_owned())?;
    if before.is_none_or(|before| old.replace("\r\n", "\n") != before) {
        return Ok(false);
    }
    std::fs::write(&path, with_endings(&old, &text)).map(|()| true).map_err(fail)
}

/// Baris yang tidak disunting tetap memakai akhir barisnya sendiri; yang baru mengikuti kebanyakan baris di berkas itu.
fn with_endings(old: &str, new: &str) -> String {
    let crlf = old.matches("\r\n").count();
    let usual = if crlf * 2 > old.matches('\n').count() { "\r\n" } else { "\n" };
    let before: Vec<_> = old.split_inclusive('\n').collect();
    let after: Vec<_> = new.split_inclusive('\n').collect();
    let same = |a: &str, b: &str| a.strip_suffix("\r\n").map_or(a == b, |line| b.strip_suffix('\n') == Some(line));
    let head = before.iter().zip(&after).take_while(|(a, b)| same(a, b)).count();
    let tail = before[head..].iter().rev().zip(after[head..].iter().rev()).take_while(|(a, b)| same(a, b)).count();
    let middle = after[head..after.len() - tail].iter().map(|line| line.strip_suffix('\n').map_or((*line).to_owned(), |line| format!("{line}{usual}")));
    before[..head].iter().map(|line| (*line).to_owned()).chain(middle).chain(before[before.len() - tail..].iter().map(|line| (*line).to_owned())).collect()
}

fn inside(root: &Path, path: &str) -> Result<PathBuf, String> {
    if Path::new(path).components().all(|c| matches!(c, Component::Normal(_))) {
        Ok(root.join(path))
    } else {
        Err(format!("Invalid path: {path}"))
    }
}

/// Instruksi proyek untuk Devin.
#[tauri::command]
pub fn has_instructions(cwd: PathBuf, agent: String) -> bool {
    cwd.join(notes(&agent)).is_file()
}

/// Membuka `AGENTS.md` di editor bawaan, dan membuatnya dulu kalau belum ada.
#[tauri::command]
pub fn open_instructions(app: tauri::AppHandle, cwd: PathBuf, agent: String) -> Result<(), String> {
    open_notes(&app, cwd.join(notes(&agent)))
}

/// Nama berkas instruksi yang dibaca setiap agent.
fn notes(agent: &str) -> &'static str {
    if agent == "claude" { "CLAUDE.md" } else { "AGENTS.md" }
}

/// Instruksi global Devin, yang dibaca di semua proyek.
#[tauri::command]
pub fn open_memory(app: tauri::AppHandle, agent: String) -> Result<(), String> {
    use tauri::Manager;
    let path = app.path();
    let folder = match agent.as_str() {
        "claude" => std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).map_or_else(|| path.home_dir().map(|home| home.join(".claude")), Ok),
        _ => path.config_dir().map(|config| config.join("devin")),
    };
    let folder = folder.map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    open_notes(&app, folder.join(notes(&agent)))
}

fn open_notes(app: &tauri::AppHandle, path: PathBuf) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    match std::fs::File::create_new(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(e.to_string()),
        _ => {}
    }
    app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// Hanya menunjukkan file di Explorer; membukanya bisa menjalankan program.
#[tauri::command]
pub fn reveal(app: tauri::AppHandle, path: PathBuf) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_image(path: PathBuf) -> Result<Value, String> {
    let extension = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return Err("Not an image".into()),
    };
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_IMAGE {
        return Err("Image is larger than 10 MB".into());
    }
    let data = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok(json!({ "mimeType": mime, "data": base64::engine::general_purpose::STANDARD.encode(data) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saving_changes_only_what_was_edited() {
        assert_eq!(with_endings("a\r\nb\r\nc", "a\nB\nbaru\nc"), "a\r\nB\r\nbaru\r\nc");
        assert_eq!(with_endings("a\nb\r\nc\n", "a\nb\nX\nc\n"), "a\nb\r\nX\nc\n");
        assert_eq!(with_endings("a\r\na\r\n", "a\n"), "a\r\n");
        assert_eq!(with_endings("", "x\ny"), "x\ny");
        assert_eq!(with_endings("x\r\n", ""), "");
    }

    #[test]
    fn saving_never_overwrites_what_the_user_has_not_seen() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a.txt");
        let save = |text: &str, before: Option<&str>| save_text(path.clone(), text.into(), before.map(str::to_owned));
        std::fs::write(&path, "\u{feff}satu\r\ndua\r\n").unwrap();
        assert_eq!(save("\u{feff}satu\ntiga\n", Some("\u{feff}satu\ndua\n")), Ok(true));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "\u{feff}satu\r\ntiga\r\n");
        assert_eq!((save("x", Some("lama")), save("x", None)), (Ok(false), Ok(false)));
        std::fs::write(&path, [b'a', 0xe9]).unwrap();
        assert!(save("x", Some("a\u{fffd}")).is_err() && std::fs::read(&path).unwrap() == [b'a', 0xe9]);
        std::fs::remove_file(&path).unwrap();
        assert_eq!((save("x", Some("a")), path.exists()), (Ok(false), false));
        assert_eq!((save("x", None), std::fs::read_to_string(&path).unwrap()), (Ok(true), "x".into()));
    }

    #[test]
    fn status_covers_every_kind_of_change() {
        let files = parse_status(" M a b.txt\0?? new.txt\0R  now.rs\0before.rs\0 D gone\0A  added\0");
        let short: Vec<_> = files.iter().map(|f| (f["path"].as_str().unwrap(), f["kind"].as_str().unwrap(), f["old"].as_str())).collect();
        assert_eq!(short, [
            ("a b.txt", "modified", None),
            ("new.txt", "new", None),
            ("now.rs", "renamed", Some("before.rs")),
            ("gone", "deleted", None),
            ("added", "new", None),
        ]);
    }

    #[test]
    fn paths_cannot_leave_the_repository() {
        let root = Path::new("repo");
        assert!(inside(root, "src/a.rs").is_ok());
        for bad in ["../x", "/etc/passwd", r"C:\x", "a/../../x"] {
            assert!(inside(root, bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn a_real_repository_reports_its_changes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        assert_eq!(changes(root.clone()).await.unwrap(), Value::Null);
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        std::fs::write(root.join(".gitignore"), "skip.txt\n").unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["add", "."],
            &["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "x"],
        ] {
            git(&root, args).await.unwrap();
        }
        std::fs::write(root.join("a.txt"), "two\n").unwrap();
        std::fs::write(root.join("skip.txt"), "").unwrap();
        std::fs::write(root.join("bin"), [0, 1]).unwrap();

        let found = changes(root.clone()).await.unwrap();
        assert_eq!(found["branch"], "main");
        let paths: Vec<_> = found["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["a.txt", "bin"]);
        let diff = file_versions(root.clone(), "a.txt".into(), None).await.unwrap();
        assert_eq!(diff["before"].as_str().unwrap().trim(), "one");
        assert_eq!(diff["after"], "two\n");
        assert_eq!(file_versions(root.clone(), "bin".into(), None).await.unwrap(), Value::Null);
        let mut files = list_files(root).await.unwrap();
        files.sort();
        assert_eq!(files, [".gitignore", "a.txt", "bin"]);
    }
}
