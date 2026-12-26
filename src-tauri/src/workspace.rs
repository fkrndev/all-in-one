//! The content of the project folder: files, git changes, and attached pictures.

use crate::place::{self, Place};
use base64::Engine;
use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};
use tokio::process::Command;

const MAX_FILES: usize = 20_000;
const MAX_TEXT: u64 = 1_000_000;
const MAX_IMAGE: u64 = 10_000_000;

/// All files not ignored by `.gitignore`, relative to `cwd`.
#[tauri::command]
pub async fn list_files(cwd: PathBuf) -> Result<Vec<String>, String> {
    let place = Place::of(&cwd);
    if place.remote() {
        let script = format!("cd {} || exit 1; if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git ls-files -z -co --exclude-standard | tr '\\0' '\\n'; else find . -name .git -prune -o -name node_modules -prune -o -type f -print | sed 's|^\\./||'; fi | head -n {MAX_FILES}", place::quote(&place.inside(&cwd.to_string_lossy())));
        let output = place.shell(&script, &[], 60).await?;
        return Ok(String::from_utf8_lossy(&output.out).lines().map(str::to_owned).collect());
    }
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

/// What is directly in one folder, folders first. Only read when the user opens it, so a large project stays light.
#[tauri::command]
pub async fn list_folder(path: PathBuf) -> Result<Vec<Value>, String> {
    let place = Place::of(&path);
    let mut list: Vec<(bool, String)> = if place.remote() {
        let output = place.run(&path, &["ls", "-1Ap"], &[], &[], 30).await?;
        if output.code != 0 {
            return Err(String::from_utf8_lossy(&output.err).trim().to_owned());
        }
        String::from_utf8_lossy(&output.out).lines().map(|name| name.strip_suffix('/').map_or((false, name.to_owned()), |name| (true, name.to_owned()))).collect()
    } else {
        let read = move || -> std::io::Result<Vec<_>> { Ok(std::fs::read_dir(path)?.flatten().map(|e| (e.path().is_dir(), e.file_name().to_string_lossy().into_owned())).collect()) };
        tauri::async_runtime::spawn_blocking(read).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?
    };
    list.retain(|(_, name)| name != ".git");
    list.sort_by_cached_key(|(folder, name)| (!folder, name.to_lowercase()));
    Ok(list.into_iter().take(MAX_FILES).map(|(folder, name)| json!({ "name": name, "folder": folder })).collect())
}

/// One plain name inside a folder of the project.
fn child(folder: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    let bad = name.is_empty() || name == "." || name == ".." || name.ends_with('.') || name.chars().any(|c| c.is_control() || r#"\/:*?"<>|"#.contains(c));
    if bad { Err(format!("“{name}” cannot be used as a name.")) } else { Ok(folder.join(name)) }
}

/// A new, empty file or folder. Nothing that exists is touched.
#[tauri::command]
pub async fn make_entry(folder: PathBuf, name: String, directory: bool) -> Result<PathBuf, String> {
    let path = child(&folder, &name)?;
    if Place::of(&folder).remote() {
        if directory {
            return Err("Make folders on another computer with the terminal.".into());
        }
        place::write(&path, b"", true).await.map_err(|e| e.to_string())?;
        return Ok(path);
    }
    let made = if directory { std::fs::create_dir(&path) } else { std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map(drop) };
    made.map(|()| path).map_err(|e| if e.kind() == std::io::ErrorKind::AlreadyExists { "That name is already in use.".into() } else { e.to_string() })
}

#[tauri::command]
pub async fn rename_entry(path: PathBuf, name: String) -> Result<PathBuf, String> {
    let next = child(path.parent().ok_or("This cannot be renamed.")?, &name)?;
    if Place::of(&path).remote() {
        return Err("Rename files on another computer with the terminal.".into());
    }
    // Only upper and lower case may differ from something that exists, because that is the file itself.
    if next.exists() && next.to_string_lossy().to_lowercase() != path.to_string_lossy().to_lowercase() {
        return Err("That name is already in use.".into());
    }
    std::fs::rename(&path, &next).map(|()| next).map_err(|e| e.to_string())
}

pub async fn git(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let place = Place::of(dir);
    if place.remote() {
        let output = place.run(dir, &[&["git"][..], args].concat(), &[("GIT_OPTIONAL_LOCKS", "0")], &[], 60).await?;
        return if output.code == 0 { Ok(output.out) } else { Err(String::from_utf8_lossy(&output.err).trim().to_owned()) };
    }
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

/// Uncommitted changes, or `null` when this folder is not a git repository.
#[tauri::command]
pub async fn changes(cwd: PathBuf) -> Result<Value, String> {
    let root = match git(&cwd, &["rev-parse", "--show-toplevel"]).await {
        Ok(root) => top(&cwd, &root),
        // Not a repository, or a place that cannot be reached right now; only the second is worth telling.
        Err(e) if Place::of(&cwd).remote() && !e.contains("not a git repository") => return Err(e),
        Err(_) => return Ok(Value::Null),
    };
    let branch = git(&cwd, &["branch", "--show-current"]).await.unwrap_or_default();
    let status = git(Path::new(&root), &["status", "--porcelain=v1", "-z", "--untracked-files=all"]).await?;
    let files = parse_status(&String::from_utf8_lossy(&status));
    let (added, removed) = count_lines(Path::new(&root), &files).await;
    Ok(json!({ "root": root, "branch": String::from_utf8_lossy(&branch).trim(), "files": files, "added": added, "removed": removed }))
}

/// The number of uncommitted lines. Git does not know new files yet, so they are counted here; those too large are skipped.
async fn count_lines(root: &Path, files: &[Value]) -> (usize, usize) {
    let numbers = git(root, &["diff", "HEAD", "--numstat"]).await.unwrap_or_default();
    let new: Vec<_> = files.iter().filter(|f| f["kind"] == "new").filter_map(|f| f["path"].as_str()).take(300).collect();
    let (mut added, mut removed) = (0, 0);
    for line in String::from_utf8_lossy(&numbers).lines() {
        let mut parts = line.split('\t').map(|n| n.parse::<usize>().unwrap_or(0));
        added += parts.next().unwrap_or(0);
        removed += parts.next().unwrap_or(0);
    }
    if let Some(known) = place::stamps(root, &new).await {
        return (added + known.values().map(|(_, lines)| *lines as usize).sum::<usize>(), removed);
    }
    for path in new {
        if let Ok(Some(text)) = read_text(root.join(path)).await {
            added += text.lines().count();
        }
    }
    (added, removed)
}

/// What `git rev-parse --show-toplevel` answered, as the app names that folder.
fn top(cwd: &Path, root: &[u8]) -> String {
    Place::of(cwd).outside(String::from_utf8_lossy(root).trim()).to_string_lossy().into_owned()
}

fn parse_status(status: &str) -> Vec<Value> {
    let mut parts = status.split('\0');
    let mut files = Vec::new();
    while let Some(entry) = parts.next() {
        let Some((code, path)) = entry.split_at_checked(3) else { continue };
        // For a moved file, the next part holds its old name.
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

/// Git's built-in empty tree: what the first commit is compared with.
const EMPTY: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// The commit ID behind a name. A strange name is never read by git as a command option.
async fn commit_of(cwd: &Path, name: &str) -> Result<String, String> {
    let id = git(cwd, &["rev-parse", "--verify", "--quiet", "--end-of-options", &format!("{name}^{{commit}}")]).await.map_err(|_| format!("“{name}” is not in this repository."))?;
    Ok(String::from_utf8_lossy(&id).trim().to_owned())
}

/// What "all changes" compares with: the main branch on the server if there is one, so commits not pushed yet show too.
async fn main_branch(cwd: &Path) -> Option<String> {
    let remote = git(cwd, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).await.ok().map(|b| String::from_utf8_lossy(&b).trim().to_owned());
    for name in remote.into_iter().chain(["origin/main", "origin/master", "main", "master"].map(str::to_owned)) {
        if commit_of(cwd, &name).await.is_ok() {
            return Some(name);
        }
    }
    None
}

/// What the Changes panel can compare with: the main branch, other branches, and commits not on the main branch yet.
#[tauri::command]
pub async fn compare_choices(cwd: PathBuf) -> Result<Value, String> {
    let text = |bytes: Vec<u8>| String::from_utf8_lossy(&bytes).into_owned();
    let base = main_branch(&cwd).await;
    let branches = text(git(&cwd, &["for-each-ref", "--sort=-committerdate", "--count=60", "--format=%(refname:short)", "refs/heads", "refs/remotes"]).await.unwrap_or_default());
    let range = base.as_ref().map_or_else(|| "HEAD".to_owned(), |base| format!("{base}..HEAD"));
    let commits = text(git(&cwd, &["log", "-z", "--max-count=50", "--format=%H%x1f%s%x1f%ct", &range, "--"]).await.unwrap_or_default());
    let commits: Vec<_> = commits
        .split('\0')
        .filter_map(|row| {
            let mut parts = row.split('\x1f');
            Some(json!({ "id": parts.next().filter(|id| !id.is_empty())?, "title": parts.next()?, "at": parts.next()?.trim().parse::<u64>().ok()? * 1000 }))
        })
        .collect();
    Ok(json!({ "base": base, "branches": branches.lines().filter(|b| !b.ends_with("/HEAD") && *b != "origin").collect::<Vec<_>>(), "commits": commits }))
}

/// Changes against something: since branching off from `base` until the folder's current content, or the content of one `commit`.
#[tauri::command]
pub async fn compare(cwd: PathBuf, base: Option<String>, commit: Option<String>) -> Result<Value, String> {
    let root = git(&cwd, &["rev-parse", "--show-toplevel"]).await?;
    let root = PathBuf::from(top(&cwd, &root));
    let (from, to) = match (&base, &commit) {
        (_, Some(commit)) => {
            let id = commit_of(&root, commit).await?;
            (commit_of(&root, &format!("{id}^")).await.unwrap_or_else(|_| EMPTY.to_owned()), Some(id))
        }
        (Some(base), None) => {
            let id = commit_of(&root, base).await?;
            let meet = git(&root, &["merge-base", &id, "HEAD"]).await.map(|m| String::from_utf8_lossy(&m).trim().to_owned()).unwrap_or(id);
            (meet, None)
        }
        (None, None) => (commit_of(&root, "HEAD").await.unwrap_or_else(|_| EMPTY.to_owned()), None),
    };
    let ask = |kind: &'static str| {
        let mut args = vec!["diff", kind, "-z", "-M", from.as_str()];
        args.extend(to.as_deref());
        args.push("--");
        let root = root.clone();
        async move { git(&root, &args).await }
    };
    let names = String::from_utf8_lossy(&ask("--name-status").await?).into_owned();
    let numbers = parse_numbers(&String::from_utf8_lossy(&ask("--numstat").await?));
    let mut files = Vec::new();
    let mut parts = names.split('\0').filter(|part| !part.is_empty());
    while let (Some(code), Some(path)) = (parts.next(), parts.next()) {
        let moved = code.starts_with(['R', 'C']);
        let (old, path) = if moved { (Some(path), parts.next().unwrap_or(path)) } else { (None, path) };
        let kind = match code.as_bytes()[0] { b'A' => "new", b'D' => "deleted", b'R' => "renamed", _ => "modified" };
        let (added, removed) = numbers.get(path).copied().unwrap_or_default();
        files.push(json!({ "path": path, "old": old, "kind": kind, "added": added, "removed": removed }));
    }
    if to.is_none() {
        // Files git does not know yet do not appear in `git diff`.
        let new = git(&root, &["ls-files", "-o", "-z", "--exclude-standard"]).await.unwrap_or_default();
        let new = String::from_utf8_lossy(&new).into_owned();
        let new: Vec<_> = new.split('\0').filter(|path| !path.is_empty()).take(2000).collect();
        let changed: Vec<_> = files.iter().filter_map(|f| f["path"].as_str().map(str::to_owned)).collect();
        let known = place::stamps(&root, &changed.iter().map(String::as_str).chain(new.iter().copied()).collect::<Vec<_>>()).await;
        for path in new {
            let added = match &known {
                Some(known) => known.get(path).map(|(_, lines)| *lines as usize),
                None => read_text(root.join(path)).await.ok().flatten().map(|text| text.lines().count()),
            };
            files.push(json!({ "path": path, "old": null, "kind": "new", "added": added, "removed": added.map(|_| 0) }));
        }
        for file in &mut files {
            // A mark for the content, so an unchanged diff is not drawn again and "reviewed" knows when to expire.
            if let Some(known) = &known {
                file["stamp"] = file["path"].as_str().and_then(|path| known.get(path)).map_or("0-0", |(stamp, _)| stamp).into();
                continue;
            }
            let meta = file["path"].as_str().and_then(|path| std::fs::metadata(root.join(path)).ok());
            let time = meta.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |t| t.as_millis() as u64);
            file["stamp"] = format!("{time}-{}", meta.map_or(0, |m| m.len())).into();
        }
    }
    files.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    Ok(json!({ "root": root, "from": from, "to": to, "files": files }))
}

/// `git diff --numstat -z`: binary files are written as "-", and moved ones put both names after it.
fn parse_numbers(text: &str) -> std::collections::HashMap<String, (Option<u64>, Option<u64>)> {
    let mut out = std::collections::HashMap::new();
    let mut parts = text.split('\0');
    while let Some(row) = parts.next() {
        let mut row = row.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) = (row.next(), row.next(), row.next()) else { continue };
        let path = if path.is_empty() { parts.next(); parts.next().unwrap_or_default() } else { path };
        out.insert(path.to_owned(), (added.parse().ok(), removed.parse().ok()));
    }
    out
}

/// The file's content at `from` (usually the last commit) and at `to`, or in the working folder. `null` means binary or too large.
#[tauri::command]
pub async fn file_versions(root: PathBuf, path: String, old: Option<String>, from: Option<String>, to: Option<String>) -> Result<Value, String> {
    let file = inside(&root, &path)?;
    for id in from.iter().chain(&to) {
        if !id.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(format!("Invalid commit: {id}"));
        }
    }
    let before = git(&root, &["show", &format!("{}:{}", from.as_deref().unwrap_or("HEAD"), old.as_ref().unwrap_or(&path))]).await.unwrap_or_default();
    let after = if to.is_some() {
        git(&root, &["show", &format!("{}:{path}", to.as_deref().unwrap_or_default())]).await.unwrap_or_default()
    } else {
        match place::read(&file, MAX_TEXT).await {
            Ok(Some(data)) => data,
            Ok(None) => return Ok(Value::Null),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound || !place::is_file(&file).await => Vec::new(),
            Err(e) => return Err(e.to_string()),
        }
    };
    if before.len().max(after.len()) as u64 > MAX_TEXT || before.contains(&0) || after.contains(&0) {
        return Ok(Value::Null);
    }
    Ok(json!({ "before": String::from_utf8_lossy(&before), "after": String::from_utf8_lossy(&after) }))
}

/// The content of a text file for viewing. `null` means binary or too large.
#[tauri::command]
pub async fn read_text(path: PathBuf) -> Result<Option<String>, String> {
    let Some(data) = place::read(&path, MAX_TEXT).await.map_err(|e| e.to_string())? else { return Ok(None) };
    Ok((!data.contains(&0)).then(|| String::from_utf8_lossy(&data).replace("\r\n", "\n")))
}

/// Saves the user's edits. `before` is the content they saw when they started, or `null` when the file
/// did not exist. The answer is `false`, with nothing written, when the content on disk turns out to be different.
#[tauri::command]
pub async fn save_text(path: PathBuf, text: String, before: Option<String>) -> Result<bool, String> {
    let fail = |e: std::io::Error| format!("Could not save {}: {e}", path.display());
    let data = match place::read(&path, MAX_TEXT).await {
        Ok(Some(data)) => data,
        Ok(None) => return Err("This file is too large to edit here.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if before.is_some() {
                return Ok(false);
            }
            return place::write(&path, text.as_bytes(), true).await.map(|()| true).map_err(fail);
        }
        Err(e) => return Err(fail(e)),
    };
    let old = String::from_utf8(data).map_err(|_| "This file is not UTF-8 text, so saving it here could damage it.".to_owned())?;
    if before.is_none_or(|before| old.replace("\r\n", "\n") != before) {
        return Ok(false);
    }
    place::write(&path, with_endings(&old, &text).as_bytes(), false).await.map(|()| true).map_err(fail)
}

/// Lines that were not edited keep their own line ending; new ones follow most lines of the file.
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

/// Project instructions for Devin.
#[tauri::command]
pub async fn has_instructions(cwd: PathBuf, agent: String) -> bool {
    place::is_file(&cwd.join(notes(&agent))).await
}

/// Opens `AGENTS.md` in the default editor, creating it first when it does not exist.
#[tauri::command]
pub async fn open_instructions(app: tauri::AppHandle, cwd: PathBuf, agent: String) -> Result<Option<PathBuf>, String> {
    let path = cwd.join(notes(&agent));
    if Place::of(&cwd).remote() {
        // No Windows program can be trusted with that path, so the app opens it in its own editor.
        if !place::is_file(&path).await {
            place::write(&path, b"", true).await.map_err(|e| e.to_string())?;
        }
        return Ok(Some(path));
    }
    open_notes(&app, path).map(|()| None)
}

/// The name of the instructions file each agent reads.
fn notes(agent: &str) -> &'static str {
    if agent == "claude" { "CLAUDE.md" } else { "AGENTS.md" }
}

/// Devin's global instructions, read in every project.
#[tauri::command]
pub fn open_memory(app: tauri::AppHandle, agent: String) -> Result<(), String> {
    use tauri::Manager;
    let path = app.path();
    if agent == "muse" {
        return Err("Muse keeps its memory on muse.ai. In a project it follows AGENTS.md.".into());
    }
    let folder = match agent.as_str() {
        "claude" => std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).map_or_else(|| path.home_dir().map(|home| home.join(".claude")), Ok),
        "codex" => std::env::var_os("CODEX_HOME").map(PathBuf::from).map_or_else(|| path.home_dir().map(|home| home.join(".codex")), Ok),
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

/// Only shows the file in Explorer; opening it could run a program.
#[tauri::command]
pub fn reveal(app: tauri::AppHandle, path: PathBuf) -> Result<(), String> {
    if let Place::Ssh(host) = Place::of(&path) {
        return Err(format!("Windows cannot show files on {host}."));
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn read_image(path: PathBuf) -> Result<Value, String> {
    let extension = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return Err("Not an image".into()),
    };
    let data = place::read(&path, MAX_IMAGE).await.map_err(|e| e.to_string())?.ok_or("Image is larger than 10 MB")?;
    Ok(json!({ "mimeType": mime, "data": base64::engine::general_purpose::STANDARD.encode(data) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saving_changes_only_what_was_edited() {
        assert_eq!(with_endings("a\r\nb\r\nc", "a\nB\nadded\nc"), "a\r\nB\r\nadded\r\nc");
        assert_eq!(with_endings("a\nb\r\nc\n", "a\nb\nX\nc\n"), "a\nb\r\nX\nc\n");
        assert_eq!(with_endings("a\r\na\r\n", "a\n"), "a\r\n");
        assert_eq!(with_endings("", "x\ny"), "x\ny");
        assert_eq!(with_endings("x\r\n", ""), "");
    }

    #[tokio::test]
    async fn saving_never_overwrites_what_the_user_has_not_seen() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a.txt");
        let save = async |text: &str, before: Option<&str>| save_text(path.clone(), text.into(), before.map(str::to_owned)).await;
        std::fs::write(&path, "\u{feff}one\r\ntwo\r\n").unwrap();
        assert_eq!(save("\u{feff}one\nthree\n", Some("\u{feff}one\ntwo\n")).await, Ok(true));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "\u{feff}one\r\nthree\r\n");
        assert_eq!((save("x", Some("old")).await, save("x", None).await), (Ok(false), Ok(false)));
        std::fs::write(&path, [b'a', 0xe9]).unwrap();
        assert!(save("x", Some("a\u{fffd}")).await.is_err() && std::fs::read(&path).unwrap() == [b'a', 0xe9]);
        std::fs::remove_file(&path).unwrap();
        assert_eq!((save("x", Some("a")).await, path.exists()), (Ok(false), false));
        assert_eq!((save("x", None).await, std::fs::read_to_string(&path).unwrap()), (Ok(true), "x".into()));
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
    async fn changes_can_be_compared_with_a_branch_or_one_commit() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let save = |name: &str, text: &str| std::fs::write(root.join(name), text).unwrap();
        let commit = async |title: &str| {
            git(&root, &["add", "."]).await.unwrap();
            git(&root, &["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", title]).await.unwrap();
        };
        git(&root, &["init", "-q", "-b", "main"]).await.unwrap();
        save("a b.txt", "1\n2\n3\n4\n5\n");
        commit("initial").await;
        git(&root, &["switch", "-qc", "feature"]).await.unwrap();
        git(&root, &["mv", "a b.txt", "moved.txt"]).await.unwrap();
        save("added.txt", "x\n");
        commit("second | part").await;
        save("added.txt", "x\ny\n");
        save("extra.txt", "z\n");

        let choices = compare_choices(root.clone()).await.unwrap();
        assert_eq!((&choices["base"], choices["branches"].as_array().unwrap().len(), &choices["commits"][0]["title"], choices["commits"].as_array().unwrap().len()), (&json!("main"), 2, &json!("second | part"), 1));
        let brief = |found: &Value| found["files"].as_array().unwrap().iter().map(|f| format!("{} {} {} {}", f["kind"].as_str().unwrap(), f["path"].as_str().unwrap(), f["added"], f["removed"])).collect::<Vec<_>>();
        let all = compare(root.clone(), Some("main".into()), None).await.unwrap();
        assert_eq!(brief(&all), ["new added.txt 2 0", "new extra.txt 1 0", "renamed moved.txt 0 0"]);
        assert!(all["to"].is_null() && all["files"][2]["old"] == "a b.txt" && all["files"][0]["stamp"].is_string());
        assert_eq!(brief(&compare(root.clone(), None, None).await.unwrap()), ["modified added.txt 1 0", "new extra.txt 1 0"]);
        let one = compare(root.clone(), None, choices["commits"][0]["id"].as_str().map(str::to_owned)).await.unwrap();
        assert_eq!(brief(&one), ["new added.txt 1 0", "renamed moved.txt 0 0"]);
        let id = |key: &str| one[key].as_str().map(str::to_owned);
        assert_eq!(file_versions(root.clone(), "added.txt".into(), None, id("from"), id("to")).await.unwrap()["after"].as_str().unwrap().trim(), "x");
        assert_eq!(brief(&compare(root.clone(), None, Some("main".into())).await.unwrap()), ["new a b.txt 5 0"]);
        assert!(compare(root.clone(), Some("--output=x".into()), None).await.is_err() && !root.join("x").exists());
        assert!(file_versions(root, "added.txt".into(), None, Some("HEAD --x".into()), None).await.is_err());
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
        let diff = file_versions(root.clone(), "a.txt".into(), None, None, None).await.unwrap();
        assert_eq!(diff["before"].as_str().unwrap().trim(), "one");
        assert_eq!(diff["after"], "two\n");
        assert_eq!(file_versions(root.clone(), "bin".into(), None, None, None).await.unwrap(), Value::Null);
        let mut files = list_files(root).await.unwrap();
        files.sort();
        assert_eq!(files, [".gitignore", "a.txt", "bin"]);
    }
}
