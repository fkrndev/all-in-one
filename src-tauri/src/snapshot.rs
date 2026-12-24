//! Safe points: the state of the project's files at the moment of switching agents, stored as a commit outside any branch.
//! The user's git index, branches and history are not touched. Files git ignores are not included.

use crate::place::Place;
use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// A very large project must not make switching agents feel stuck.
const PATIENCE: Duration = Duration::from_secs(30);

/// A temporary index, deleted once it is no longer used.
struct Index(PathBuf);

impl Index {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("aio-index-{}", uuid::Uuid::new_v4())))
    }
}

impl Drop for Index {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
        let _ = std::fs::remove_file(self.0.with_extension("lock"));
    }
}

/// The temporary index of a project somewhere else lies in that place.
fn far_index(index: &Index) -> String {
    format!("/tmp/{}", index.0.file_name().unwrap_or_default().to_string_lossy())
}

async fn git(cwd: &Path, index: Option<&Index>, args: &[&str], input: Option<Vec<u8>>) -> Result<Vec<u8>, String> {
    let place = Place::of(cwd);
    if place.remote() {
        let file = index.map(far_index);
        let mut env = vec![("GIT_AUTHOR_NAME", "All in One Code"), ("GIT_COMMITTER_NAME", "All in One Code"), ("GIT_AUTHOR_EMAIL", "all-in-one-code@localhost"), ("GIT_COMMITTER_EMAIL", "all-in-one-code@localhost")];
        env.extend(file.as_deref().map(|file| ("GIT_INDEX_FILE", file)));
        let output = place.run(cwd, &[&["git"][..], args].concat(), &env, &input.unwrap_or_default(), PATIENCE.as_secs()).await?;
        return if output.code == 0 { Ok(output.out) } else { Err(String::from_utf8_lossy(&output.err).trim().to_owned()) };
    }
    let mut command = Command::new("git");
    command.arg("-C").arg(cwd).args(args).kill_on_drop(true).stdout(Stdio::piped()).stderr(Stdio::piped());
    command.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() });
    for role in ["AUTHOR", "COMMITTER"] {
        command.env(format!("GIT_{role}_NAME"), "All in One Code").env(format!("GIT_{role}_EMAIL"), "all-in-one-code@localhost");
    }
    if let Some(index) = index {
        command.env("GIT_INDEX_FILE", &index.0);
    }
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|e| format!("Could not run git: {e}"))?;
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(&input).await.map_err(|e| e.to_string())?;
    }
    let output = tokio::time::timeout(PATIENCE, child.wait_with_output()).await.map_err(|_| "git took too long".to_owned())?.map_err(|e| e.to_string())?;
    if output.status.success() { Ok(output.stdout) } else { Err(String::from_utf8_lossy(&output.stderr).trim().to_owned()) }
}

fn line(bytes: Vec<u8>) -> String {
    String::from_utf8_lossy(&bytes).trim().to_owned()
}

/// `session` only names the reference, so that it can be deleted along with the session.
pub async fn take(cwd: &Path, session: &str) -> Result<String, String> {
    let index = Index::new();
    // Copied from the real index, so git does not have to read every file again.
    let place = Place::of(cwd);
    let tree = if place.remote() {
        let folder = crate::place::quote(&place.inside(&cwd.to_string_lossy()));
        let script = format!("cd {folder} || exit 1; export GIT_INDEX_FILE={0}; trap 'rm -f {0} {0}.lock' EXIT; r=$(env -u GIT_INDEX_FILE git rev-parse --git-path index) || exit 1; [ -f \"$r\" ] && cp \"$r\" {0}; git add -A -- . && git write-tree", far_index(&index));
        let output = place.shell(&script, &[], PATIENCE.as_secs()).await?;
        if output.code != 0 {
            return Err(String::from_utf8_lossy(&output.err).trim().to_owned());
        }
        line(output.out)
    } else {
        let real = cwd.join(line(git(cwd, None, &["rev-parse", "--git-path", "index"], None).await?));
        if real.is_file() {
            std::fs::copy(&real, &index.0).map_err(|e| e.to_string())?;
        }
        git(cwd, Some(&index), &["add", "-A", "--", "."], None).await?;
        line(git(cwd, Some(&index), &["write-tree"], None).await?)
    };
    let point = line(git(cwd, None, &["commit-tree", &tree, "-m", "All in One Code safe point"], None).await?);
    git(cwd, None, &["update-ref", &format!("refs/all-in-one/{session}/{point}"), &point], None).await?;
    Ok(point)
}

fn checked(point: &str) -> Result<&str, String> {
    if point.len() >= 40 && point.chars().all(|c| c.is_ascii_hexdigit()) { Ok(point) } else { Err("Invalid safe point".into()) }
}

/// Files that differ between the safe point and now, with what has to be done to bring them back.
async fn difference(cwd: &Path, point: &str, now: &str) -> Result<Vec<(&'static str, String)>, String> {
    let raw = git(cwd, None, &["diff-tree", "-r", "-z", "--no-renames", "--name-status", "--relative", checked(point)?, now], None).await?;
    let raw = String::from_utf8_lossy(&raw).into_owned();
    let mut parts = raw.split('\0').filter(|part| !part.is_empty());
    let mut out = Vec::new();
    while let (Some(status), Some(path)) = (parts.next(), parts.next()) {
        out.push((match status { "A" => "delete", "D" => "recreate", _ => "restore" }, path.to_owned()));
    }
    Ok(out)
}

pub async fn preview(cwd: &Path, session: &str, point: &str) -> Result<Value, String> {
    let now = take(cwd, session).await?;
    let files = difference(cwd, point, &now).await?;
    Ok(files.into_iter().map(|(kind, path)| json!({ "kind": kind, "path": path })).collect())
}

/// Brings the files back to a safe point. The result is a new safe point of the state just before, so this can be undone.
pub async fn restore(cwd: &Path, session: &str, point: &str) -> Result<String, String> {
    let now = take(cwd, session).await?;
    let files = difference(cwd, point, &now).await?;
    put_back(cwd, point, files).await?;
    Ok(now)
}

fn only_lf(data: &[u8]) -> bool {
    data.contains(&b'\n') && !data.contains(&0) && !data.windows(2).any(|pair| pair == b"\r\n")
}

async fn put_back(cwd: &Path, point: &str, files: Vec<(&'static str, String)>) -> Result<(), String> {
    let (extra, missing): (Vec<_>, Vec<_>) = files.into_iter().partition(|(kind, _)| *kind == "delete");
    let place = Place::of(cwd);
    if place.remote() {
        let folder = crate::place::quote(&place.inside(&cwd.to_string_lossy()));
        let names = |list: &[(&str, String)]| list.iter().flat_map(|(_, path)| path.bytes().chain([0])).collect::<Vec<u8>>();
        let index = Index::new();
        let bring = format!("cd {folder} || exit 1; export GIT_INDEX_FILE={0}; trap 'rm -f {0} {0}.lock' EXIT; git read-tree {point} && git checkout-index -f -z --stdin", far_index(&index));
        for (list, script) in [(&missing, bring), (&extra, format!("cd {folder} || exit 1; xargs -0 rm -f --"))] {
            if !list.is_empty() {
                let output = place.shell(&script, &names(list), PATIENCE.as_secs()).await?;
                if output.code != 0 {
                    return Err(String::from_utf8_lossy(&output.err).trim().to_owned());
                }
            }
        }
        return Ok(());
    }
    if !missing.is_empty() {
        let index = Index::new();
        git(cwd, Some(&index), &["read-tree", point], None).await?;
        // With `core.autocrlf` git writes CRLF, although the file may have used LF.
        let plain: Vec<_> = missing.iter().map(|(_, path)| cwd.join(path)).filter(|path| std::fs::read(path).is_ok_and(|data| only_lf(&data))).collect();
        let list: Vec<u8> = missing.iter().flat_map(|(_, path)| path.bytes().chain([0])).collect();
        git(cwd, Some(&index), &["checkout-index", "-f", "-z", "--stdin"], Some(list)).await?;
        for path in plain {
            if let Ok(text) = std::fs::read(&path).map_err(drop).and_then(|data| String::from_utf8(data).map_err(drop)) {
                if text.contains("\r\n") {
                    std::fs::write(&path, text.replace("\r\n", "\n")).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
                }
            }
        }
    }
    for (_, path) in extra {
        let path = Path::new(&path);
        if path.components().all(|part| matches!(part, Component::Normal(_))) {
            match std::fs::remove_file(cwd.join(path)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Could not remove {}: {e}", path.display())),
                _ => {}
            }
        }
    }
    Ok(())
}

// ---- Perubahan per giliran ----

/// New files of this size, such as videos, are not copied into git just for a card about changes.
const MAX_NEW: u64 = 50_000_000;
/// Points kept per session; two for every turn.
const KEEP: usize = 40;

/// The session's name for a git reference, which must not contain a colon.
fn room(session: &str) -> String {
    format!("turn-{}", session.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>())
}

/// Records the project before the agent works. `null` when it is not a git repository, or too heavy.
#[tauri::command]
pub async fn turn_start(cwd: PathBuf, session: String) -> Option<String> {
    let new = git(&cwd, None, &["ls-files", "-o", "-z", "--exclude-standard"], None).await.ok()?;
    if Place::of(&cwd).remote() {
        let paths = String::from_utf8_lossy(&new).into_owned();
        let paths: Vec<_> = paths.split('\0').filter(|path| !path.is_empty()).collect();
        let stamps = if paths.is_empty() { Default::default() } else { crate::place::stamps(&cwd, &paths).await? };
        let size: u64 = stamps.values().filter_map(|(stamp, _)| stamp.rsplit('-').next()?.parse::<u64>().ok()).sum();
        return if size > MAX_NEW { None } else { take(&cwd, &room(&session)).await.ok() };
    }
    let size: u64 = String::from_utf8_lossy(&new).split('\0').filter(|path| !path.is_empty()).filter_map(|path| std::fs::metadata(cwd.join(path)).ok()).map(|m| m.len()).sum();
    if size > MAX_NEW { None } else { take(&cwd, &room(&session)).await.ok() }
}

/// What changed since `from`, also through commands: `{ to, files: [{ path, kind, added, removed }] }`.
#[tauri::command]
pub async fn turn_end(cwd: PathBuf, session: String, from: String) -> Result<Value, String> {
    let room = room(&session);
    let to = take(&cwd, &room).await?;
    let kinds = difference(&cwd, &from, &to).await?;
    let raw = git(&cwd, None, &["diff-tree", "-r", "-z", "--no-renames", "--numstat", "--relative", checked(&from)?, &to], None).await?;
    let raw = String::from_utf8_lossy(&raw).into_owned();
    // Git writes "-" for binary files.
    let counts: std::collections::HashMap<_, _> = raw
        .split('\0')
        .filter_map(|row| {
            let mut parts = row.splitn(3, '\t');
            let (added, removed) = (parts.next()?.parse::<u64>().ok(), parts.next()?.parse::<u64>().ok());
            Some((parts.next()?, (added, removed)))
        })
        .collect();
    let files: Vec<_> = kinds
        .iter()
        .map(|(kind, path)| {
            let (added, removed) = counts.get(path.as_str()).copied().unwrap_or_default();
            json!({ "path": path, "kind": match *kind { "delete" => "new", "recreate" => "deleted", _ => "modified" }, "added": added, "removed": removed })
        })
        .collect();
    prune(&cwd, &room).await;
    Ok(json!({ "to": to, "files": files }))
}

async fn prune(cwd: &Path, room: &str) {
    let Ok(refs) = git(cwd, None, &["for-each-ref", "--sort=-creatordate", "--format=%(refname)", &format!("refs/all-in-one/{room}/")], None).await else { return };
    for name in line(refs).lines().skip(KEEP) {
        let _ = git(cwd, None, &["update-ref", "-d", name], None).await;
    }
}

/// Brings files that differ between `now` and `back` to their content in `back`; other files are not touched.
/// The answer lists files that changed again since `now`. As long as there are any, nothing is written without `force`.
#[tauri::command]
pub async fn turn_swap(cwd: PathBuf, session: String, now: String, back: String, force: bool) -> Result<Vec<String>, String> {
    let files = difference(&cwd, &back, &now).await?;
    let current = take(&cwd, &room(&session)).await?;
    let touched: std::collections::HashSet<_> = difference(&cwd, &now, &current).await?.into_iter().map(|(_, path)| path).collect();
    let conflicts: Vec<_> = files.iter().filter(|(_, path)| touched.contains(path)).map(|(_, path)| path.clone()).collect();
    if conflicts.is_empty() || force {
        put_back(&cwd, &back, files).await?;
    }
    Ok(conflicts)
}

/// The recorded turns of a session are thrown away along with it.
#[tauri::command]
pub async fn turn_forget(cwd: PathBuf, session: String) {
    forget(&cwd, &room(&session)).await;
}

/// Deletes all safe points of a session.
pub async fn forget(cwd: &Path, session: &str) {
    let Ok(refs) = git(cwd, None, &["for-each-ref", "--format=%(refname)", &format!("refs/all-in-one/{session}/")], None).await else { return };
    for name in line(refs).lines() {
        let _ = git(cwd, None, &["update-ref", "-d", name], None).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[tokio::test]
    async fn a_turn_is_counted_undone_and_redone() {
        let folder = tempfile::tempdir().unwrap();
        let cwd = folder.path().to_path_buf();
        let read = |name: &str| fs::read_to_string(cwd.join(name)).ok();
        assert_eq!(turn_start(cwd.clone(), "claude:x".into()).await, None);
        for args in [&["init", "-q"][..], &["config", "core.autocrlf", "false"]] {
            git(&cwd, None, args, None).await.unwrap();
        }
        fs::write(cwd.join("a b.txt"), "satu\ndua\n").unwrap();
        fs::write(cwd.join("hapus.txt"), "x\n").unwrap();
        fs::write(cwd.join("lain.txt"), "tetap\n").unwrap();
        let from = turn_start(cwd.clone(), "claude:x".into()).await.unwrap();
        fs::write(cwd.join("a b.txt"), "satu\nDUA\ntiga\n").unwrap();
        fs::remove_file(cwd.join("hapus.txt")).unwrap();
        fs::write(cwd.join("baru.bin"), [0, 1, 2]).unwrap();
        let end = turn_end(cwd.clone(), "claude:x".into(), from.clone()).await.unwrap();
        let to = end["to"].as_str().unwrap().to_owned();
        assert_eq!(end["files"], json!([
            { "path": "a b.txt", "kind": "modified", "added": 2, "removed": 1 }, { "path": "baru.bin", "kind": "new", "added": null, "removed": null }, { "path": "hapus.txt", "kind": "deleted", "added": 0, "removed": 1 },
        ]));
        // The user's edits in other files neither get in the way nor go back.
        fs::write(cwd.join("lain.txt"), "suntinganku\n").unwrap();
        let swap = |now: &String, back: &String, force| turn_swap(cwd.clone(), "claude:x".into(), now.clone(), back.clone(), force);
        assert_eq!(swap(&to, &from, false).await, Ok(vec![]));
        assert_eq!((read("a b.txt"), read("hapus.txt"), read("baru.bin"), read("lain.txt")), (Some("satu\ndua\n".into()), Some("x\n".into()), None, Some("suntinganku\n".into())));
        assert_eq!(swap(&from, &to, false).await, Ok(vec![]));
        assert_eq!((read("a b.txt"), read("hapus.txt")), (Some("satu\nDUA\ntiga\n".into()), None));
        // In the same file: nothing is written until the user confirms.
        fs::write(cwd.join("a b.txt"), "punyaku\n").unwrap();
        assert_eq!(swap(&to, &from, false).await, Ok(vec!["a b.txt".into()]));
        assert_eq!((read("a b.txt"), read("hapus.txt")), (Some("punyaku\n".into()), None));
        assert_eq!(swap(&to, &from, true).await, Ok(vec!["a b.txt".into()]));
        assert_eq!((read("a b.txt"), read("hapus.txt")), (Some("satu\ndua\n".into()), Some("x\n".into())));
        assert!(!line(git(&cwd, None, &["for-each-ref", "refs/all-in-one"], None).await.unwrap()).is_empty());
        turn_forget(cwd.clone(), "claude:x".into()).await;
        assert!(line(git(&cwd, None, &["for-each-ref", "refs/all-in-one"], None).await.unwrap()).is_empty());
        assert!(line(git(&cwd, None, &["diff", "--cached", "--name-only"], None).await.unwrap()).is_empty());
    }

    #[tokio::test]
    async fn line_endings_survive_autocrlf() {
        let folder = tempfile::tempdir().unwrap();
        let cwd = folder.path().to_path_buf();
        for args in [&["init", "-q"][..], &["config", "core.autocrlf", "true"]] {
            git(&cwd, None, args, None).await.unwrap();
        }
        let (unix, dos) = (cwd.join("unix.txt"), cwd.join("dos.txt"));
        fs::write(&unix, "a\nb\n").unwrap();
        fs::write(&dos, "a\r\nb\r\n").unwrap();
        let from = turn_start(cwd.clone(), "s".into()).await.unwrap();
        fs::write(&unix, "a\nB\n").unwrap();
        fs::write(&dos, "a\r\nB\r\n").unwrap();
        let end = turn_end(cwd.clone(), "s".into(), from.clone()).await.unwrap();
        assert_eq!((&end["files"][0]["added"], &end["files"][1]["added"]), (&json!(1), &json!(1)));
        turn_swap(cwd.clone(), "s".into(), end["to"].as_str().unwrap().into(), from, false).await.unwrap();
        assert_eq!((fs::read_to_string(&unix).unwrap(), fs::read_to_string(&dos).unwrap()), ("a\nb\n".into(), "a\r\nb\r\n".into()));
    }

    #[tokio::test]
    async fn files_go_back_and_forth_without_touching_git() {
        let folder = tempfile::tempdir().unwrap();
        let cwd = folder.path();
        let read = |name: &str| fs::read_to_string(cwd.join(name)).ok();
        for args in [&["init", "-q"][..], &["config", "core.autocrlf", "false"]] {
            git(cwd, None, args, None).await.unwrap();
        }
        fs::write(cwd.join(".gitignore"), "rahasia\n").unwrap();
        fs::write(cwd.join("a b.txt"), "satu\n").unwrap();
        fs::write(cwd.join("hapus.txt"), "ada\n").unwrap();
        git(cwd, None, &["add", "a b.txt"], None).await.unwrap();
        let status = git(cwd, None, &["status", "--porcelain"], None).await.unwrap();

        let point = take(cwd, "s1").await.unwrap();
        assert_eq!(git(cwd, None, &["status", "--porcelain"], None).await.unwrap(), status);
        fs::write(cwd.join("a b.txt"), "dua\n").unwrap();
        fs::write(cwd.join("baru.txt"), "x\n").unwrap();
        fs::write(cwd.join("rahasia"), "tetap\n").unwrap();
        fs::remove_file(cwd.join("hapus.txt")).unwrap();
        let mut kinds: Vec<_> = preview(cwd, "s1", &point).await.unwrap().as_array().unwrap().iter().map(|f| format!("{} {}", f["kind"].as_str().unwrap(), f["path"].as_str().unwrap())).collect();
        kinds.sort();
        assert_eq!(kinds, ["delete baru.txt", "recreate hapus.txt", "restore a b.txt"]);

        let undo = restore(cwd, "s1", &point).await.unwrap();
        assert_eq!((read("a b.txt"), read("baru.txt"), read("hapus.txt"), read("rahasia")), (Some("satu\n".into()), None, Some("ada\n".into()), Some("tetap\n".into())));
        restore(cwd, "s1", &undo).await.unwrap();
        assert_eq!((read("a b.txt"), read("baru.txt"), read("hapus.txt")), (Some("dua\n".into()), Some("x\n".into()), None));
        assert!(git(cwd, None, &["branch", "-a"], None).await.unwrap().is_empty());

        forget(cwd, "s1").await;
        assert!(git(cwd, None, &["for-each-ref"], None).await.unwrap().is_empty());
        assert!(restore(cwd, "s1", "--all").await.is_err());
    }

    #[tokio::test]
    async fn a_plain_folder_has_no_safe_point() {
        let folder = tempfile::tempdir().unwrap();
        assert!(take(folder.path(), "s1").await.is_err());
    }
}
