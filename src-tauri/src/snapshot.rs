//! Titik aman: kondisi file proyek saat pindah agent, disimpan sebagai commit di luar cabang mana pun.
//! Indeks, cabang, dan riwayat git pengguna tidak disentuh. File yang diabaikan git tidak ikut.

use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// Proyek yang sangat besar tidak boleh membuat pindah agent terasa macet.
const PATIENCE: Duration = Duration::from_secs(30);

/// Indeks sementara, dihapus begitu selesai dipakai.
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

async fn git(cwd: &Path, index: Option<&Index>, args: &[&str], input: Option<Vec<u8>>) -> Result<Vec<u8>, String> {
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

/// `session` hanya untuk memberi nama rujukannya, supaya bisa dihapus bersama sesinya.
pub async fn take(cwd: &Path, session: &str) -> Result<String, String> {
    let index = Index::new();
    // Disalin dari indeks asli supaya git tidak perlu membaca ulang semua file.
    let real = cwd.join(line(git(cwd, None, &["rev-parse", "--git-path", "index"], None).await?));
    if real.is_file() {
        std::fs::copy(&real, &index.0).map_err(|e| e.to_string())?;
    }
    git(cwd, Some(&index), &["add", "-A", "--", "."], None).await?;
    let tree = line(git(cwd, Some(&index), &["write-tree"], None).await?);
    let point = line(git(cwd, None, &["commit-tree", &tree, "-m", "All in One Code safe point"], None).await?);
    git(cwd, None, &["update-ref", &format!("refs/all-in-one/{session}/{point}"), &point], None).await?;
    Ok(point)
}

fn checked(point: &str) -> Result<&str, String> {
    if point.len() >= 40 && point.chars().all(|c| c.is_ascii_hexdigit()) { Ok(point) } else { Err("Invalid safe point".into()) }
}

/// File yang berbeda antara titik aman dan sekarang, dengan apa yang perlu dilakukan untuk mengembalikannya.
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

/// Mengembalikan file ke titik aman. Hasilnya titik aman baru dari kondisi tepat sebelum ini, supaya bisa dibatalkan.
pub async fn restore(cwd: &Path, session: &str, point: &str) -> Result<String, String> {
    let now = take(cwd, session).await?;
    let files = difference(cwd, point, &now).await?;
    let (extra, missing): (Vec<_>, Vec<_>) = files.into_iter().partition(|(kind, _)| *kind == "delete");
    if !missing.is_empty() {
        let index = Index::new();
        git(cwd, Some(&index), &["read-tree", point], None).await?;
        let list: Vec<u8> = missing.iter().flat_map(|(_, path)| path.bytes().chain([0])).collect();
        git(cwd, Some(&index), &["checkout-index", "-f", "-z", "--stdin"], Some(list)).await?;
    }
    for (_, path) in extra {
        let path = Path::new(&path);
        if path.components().all(|part| matches!(part, Component::Normal(_))) {
            std::fs::remove_file(cwd.join(path)).map_err(|e| format!("Could not remove {}: {e}", path.display()))?;
        }
    }
    Ok(now)
}

/// Menghapus semua titik aman satu sesi.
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
