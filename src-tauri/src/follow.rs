//! Follows a text file that something else writes to, for the agents' tool `monitor`. It only reads.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

/// What is added faster than this per look is skipped up to the end.
const MOST: u64 = 1024 * 1024;

#[derive(Default)]
pub struct Followed(std::sync::Mutex<HashMap<String, Arc<AtomicBool>>>);

struct Target {
    path: PathBuf,
    exists: bool,
    /// Not in the project or the temporary folder, so the user is asked first.
    outside: bool,
}

/// Devin's shell is Git Bash, so it also names files as `/d/project/x.log` or `/tmp/x.log`.
pub fn windows_path(file: &str) -> PathBuf {
    if cfg!(windows) && let Some(rest) = file.strip_prefix('/') {
        let (first, others) = rest.split_once('/').unwrap_or((rest, ""));
        if first == "tmp" {
            return std::env::temp_dir().join(others);
        }
        if first.len() == 1 && first.chars().all(|c| c.is_ascii_alphabetic()) {
            return PathBuf::from(format!("{first}:/{others}"));
        }
    }
    file.into()
}

/// Links and `..` are followed first, also when the file itself does not exist yet.
fn real(path: &Path) -> Option<PathBuf> {
    if let Ok(path) = std::fs::canonicalize(path) {
        return Some(path);
    }
    let name = path.components().next_back().filter(|c| matches!(c, Component::Normal(_)))?;
    Some(std::fs::canonicalize(path.parent()?).ok()?.join(name))
}

fn target(folders: &[PathBuf], file: &str) -> Result<Target, String> {
    let home = folders.first().ok_or("There is no folder")?;
    let path = real(&home.join(windows_path(file))).ok_or("The folder of that file does not exist.")?;
    if path.is_dir() {
        return Err("That is a folder. Give a file.".into());
    }
    let temporary = std::env::temp_dir();
    let outside = !folders.iter().chain([&temporary]).filter_map(|folder| std::fs::canonicalize(folder).ok()).any(|folder| path.starts_with(folder));
    Ok(Target { exists: path.is_file(), outside, path })
}

#[tauri::command(async)]
pub fn follow_target(folders: Vec<PathBuf>, file: String) -> Result<Value, String> {
    if folders.first().is_some_and(|folder| crate::place::Place::of(folder).remote()) {
        return Err("Files on another computer cannot be monitored.".into());
    }
    let found = target(&folders, &file)?;
    Ok(json!({ "path": found.path, "exists": found.exists, "outside": found.outside }))
}

/// Turns what was read into whole lines; an unfinished one stays in `rest` until its end arrives.
struct Lines {
    wide: bool,
    rest: Vec<u8>,
}

impl Lines {
    fn take(&mut self, bytes: &[u8]) -> Vec<String> {
        self.rest.extend_from_slice(bytes);
        let end = if self.wide {
            self.rest.chunks_exact(2).rposition(|pair| pair == [b'\n', 0]).map(|at| (at + 1) * 2)
        } else {
            self.rest.iter().rposition(|byte| *byte == b'\n').map(|at| at + 1)
        };
        // Something that never ends its line, such as a progress bar, must not grow forever.
        let end = end.or_else(|| (self.rest.len() > MOST as usize).then_some(self.rest.len() & !1));
        let Some(end) = end else { return Vec::new() };
        let whole: Vec<u8> = self.rest.drain(..end).collect();
        let text = if self.wide {
            String::from_utf16_lossy(&whole.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect::<Vec<_>>())
        } else {
            String::from_utf8_lossy(&whole).into_owned()
        };
        // Of a line that was written over with carriage returns, the last state counts.
        text.lines().map(|line| plain(line.trim_end_matches('\r').rsplit('\r').next().unwrap_or_default())).collect()
    }
}

/// Without the color codes of terminals.
fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
        } else if chars.next_if_eq(&'[').is_some() {
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        }
    }
    out
}

/// What was added since `at`. A file that became shorter was started over.
fn added(path: &Path, at: &mut u64, lines: &mut Lines) -> Vec<String> {
    let Ok(mut file) = std::fs::File::open(path) else { return Vec::new() };
    let Ok(size) = file.metadata().map(|m| m.len()) else { return Vec::new() };
    if size < *at {
        *at = 0;
        lines.rest.clear();
    }
    if size == *at {
        return Vec::new();
    }
    if *at == 0 {
        // Windows PowerShell writes `>` as UTF-16.
        let mut mark = [0; 2];
        lines.wide = file.read_exact(&mut mark).is_ok() && mark == [0xff, 0xfe];
        *at = if lines.wide { 2 } else { 0 };
    }
    if size - *at > MOST {
        *at = (size - MOST) & !1;
        lines.rest.clear();
    }
    let mut bytes = Vec::new();
    if file.seek(SeekFrom::Start(*at)).is_err() || file.take(MOST).read_to_end(&mut bytes).is_err() {
        return Vec::new();
    }
    *at += bytes.len() as u64;
    lines.take(&bytes)
}

/// New lines come as `file-lines` events: `{ id, lines }`.
#[tauri::command(async)]
pub fn follow_file(app: AppHandle, followed: State<'_, Followed>, id: String, path: PathBuf) {
    let stop = Arc::new(AtomicBool::new(false));
    followed.0.lock().unwrap().insert(id.clone(), stop.clone());
    let mut at = std::fs::metadata(&path).map_or(0, |m| m.len());
    let mut mark = [0; 2];
    let wide = std::fs::File::open(&path).is_ok_and(|mut file| file.read_exact(&mut mark).is_ok()) && mark == [0xff, 0xfe];
    let mut lines = Lines { wide, rest: Vec::new() };
    tauri::async_runtime::spawn(async move {
        while !stop.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let new = added(&path, &mut at, &mut lines);
            if !new.is_empty() && !stop.load(Ordering::Relaxed) {
                let _ = app.emit("file-lines", json!({ "id": id, "lines": new }));
            }
        }
    });
}

#[tauri::command]
pub fn unfollow_file(followed: State<'_, Followed>, id: String) {
    if let Some(stop) = followed.0.lock().unwrap().remove(&id) {
        stop.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_whole_new_lines() {
        let path = std::env::temp_dir().join(format!("aio-follow-{}.log", uuid::Uuid::new_v4()));
        let (mut at, mut lines) = (0, Lines { wide: false, rest: Vec::new() });
        assert!(added(&path, &mut at, &mut lines).is_empty());
        std::fs::write(&path, "one\r\n\u{1b}[31mtwo\u{1b}[0m\nhal").unwrap();
        assert_eq!(added(&path, &mut at, &mut lines), ["one", "two"]);
        std::fs::write(&path, "one\r\n\u{1b}[31mtwo\u{1b}[0m\nhalf\n10%\r90%\n").unwrap();
        assert_eq!(added(&path, &mut at, &mut lines), ["half", "90%"]);
        std::fs::write(&path, "new\n").unwrap();
        assert_eq!(added(&path, &mut at, &mut lines), ["new"]);
        let wide: Vec<u8> = [0xff, 0xfe].into_iter().chain("é\r\nab\n".encode_utf16().flat_map(u16::to_le_bytes)).collect();
        std::fs::write(&path, "").unwrap();
        assert!(added(&path, &mut at, &mut lines).is_empty());
        std::fs::write(&path, wide).unwrap();
        assert_eq!(added(&path, &mut at, &mut lines), ["é", "ab"]);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn knows_what_is_outside_the_project() {
        let root = std::env::temp_dir().join(format!("aio-follow-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("a")).unwrap();
        let home = [root.join("a")];
        let inside = target(&home, "x.log").unwrap();
        assert!(!inside.exists && !inside.outside);
        assert!(target(&home, "no/x.log").is_err() && target(&home, ".").is_err());
        let program = std::env::current_exe().unwrap();
        assert!(target(&home, &program.to_string_lossy()).unwrap().outside);
        #[cfg(windows)]
        assert_eq!((windows_path("/d/x/y.log"), windows_path("/tmp/y.log")), (PathBuf::from("d:/x/y.log"), std::env::temp_dir().join("y.log")));
        std::fs::remove_dir_all(root).unwrap();
    }
}
