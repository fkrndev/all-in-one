//! Commit, push, dan pull request dari panel perubahan. Semuanya memakai `git` dan `gh` milik pengguna, dengan hook dan
//! login-nya sendiri. Tidak pernah memaksa push, dan tidak pernah menimpa yang sudah di-stage di luar pilihan pengguna.

use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

async fn tool(program: &str, cwd: &Path, args: &[&str], input: Option<&str>, seconds: u64) -> Result<String, String> {
    // `AIO_GH` untuk lokasi lain, dan untuk tes.
    let path = Some(program).filter(|p| *p == "gh").and_then(|_| std::env::var_os("AIO_GH")).unwrap_or_else(|| program.into());
    let mut command = Command::new(path);
    command.args(args).current_dir(cwd).kill_on_drop(true).stdout(Stdio::piped()).stderr(Stdio::piped());
    // Tidak ada terminal untuk mengetik kata sandi, jadi lebih baik gagal daripada menunggu selamanya.
    command.env("GIT_TERMINAL_PROMPT", "0").env("GH_PROMPT_DISABLED", "1").env("NO_COLOR", "1").env("GIT_EDITOR", "true");
    command.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() });
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|e| if program == "gh" { "Pull requests need the GitHub CLI. Install it from cli.github.com, then run `gh auth login`.".to_owned() } else { format!("Could not run {program}: {e}") })?;
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(input.as_bytes()).await.map_err(|e| e.to_string())?;
    }
    let output = tokio::time::timeout(Duration::from_secs(seconds), child.wait_with_output()).await.map_err(|_| format!("{program} took too long"))?.map_err(|e| e.to_string())?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim().to_owned();
    if output.status.success() {
        return Ok(text(&output.stdout));
    }
    // Hook sering menulis alasannya ke keluaran biasa.
    let (error, more) = (text(&output.stderr), text(&output.stdout));
    Err(match (error.is_empty(), more.is_empty()) { (true, _) => more, (_, true) => error, _ => format!("{error}\n{more}") })
}

async fn git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    tool("git", cwd, args, None, 30).await
}

/// Cabang sekarang dibanding yang di server.
#[tauri::command]
pub async fn git_state(cwd: PathBuf) -> Result<Value, String> {
    let status = git(&cwd, &["status", "--porcelain=v2", "--branch", "--untracked-files=no"]).await?;
    let mut state = parse_branch(&status);
    state["remote"] = (!git(&cwd, &["remote"]).await.unwrap_or_default().is_empty()).into();
    let base = git(&cwd, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).await.ok().and_then(|b| b.split_once('/').map(|(_, name)| name.to_owned()));
    state["base"] = base.unwrap_or_else(|| "main".into()).into();
    Ok(state)
}

fn parse_branch(status: &str) -> Value {
    let find = |name: &str| status.lines().find_map(|line| line.strip_prefix(&format!("# branch.{name} ")));
    let counts = find("ab").map(|ab| ab.split(' ').map(|n| n[1..].parse::<u64>().unwrap_or(0)).collect::<Vec<_>>()).unwrap_or_default();
    json!({
        "branch": find("head").filter(|b| *b != "(detached)"),
        "upstream": find("upstream"),
        // Cabang di server yang sudah dihapus tidak punya hitungan.
        "ahead": counts.first(), "behind": counts.get(1),
        "commits": find("oid").is_some_and(|oid| oid != "(initial)"),
    })
}

/// Meng-commit hanya file yang dipilih. `files` berisi jalur dari akar repositori, termasuk nama lama file yang dipindah.
#[tauri::command]
pub async fn git_commit(root: PathBuf, message: String, files: Vec<String>, branch: Option<String>) -> Result<(), String> {
    if message.trim().is_empty() || files.is_empty() {
        return Err("Write a message and choose at least one file.".into());
    }
    if let Some(branch) = branch.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        git(&root, &["check-ref-format", "--branch", branch]).await.map_err(|_| format!("“{branch}” is not a valid branch name."))?;
        git(&root, &["switch", "-c", branch]).await?;
    }
    // Daftar lewat masukan: tidak terbatas panjang baris perintah, dan nama aneh tidak diartikan sebagai pola.
    let list = files.join("\0");
    let named = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    let paths: Vec<_> = existing(&root, &files).await?;
    if !paths.is_empty() {
        tool("git", &root, &["--literal-pathspecs", "add", "-A", named[0], named[1]], Some(&paths.join("\0")), 120).await?;
    }
    // Pesannya lewat berkas, karena masukannya sudah dipakai untuk daftar file.
    let note = std::env::temp_dir().join(format!("aio-commit-{}", uuid::Uuid::new_v4()));
    std::fs::write(&note, &message).map_err(|e| e.to_string())?;
    let done = tool("git", &root, &["--literal-pathspecs", "commit", "--only", "-F", &note.to_string_lossy(), named[0], named[1]], Some(&list), 600).await;
    let _ = std::fs::remove_file(&note);
    done.map(drop)
}

/// `git add` menolak nama yang tidak ada di mana pun, misalnya nama lama yang pemindahannya sudah di-stage.
async fn existing(root: &Path, files: &[String]) -> Result<Vec<String>, String> {
    let tracked = git(root, &["ls-files", "-z"]).await?;
    let tracked: std::collections::HashSet<_> = tracked.split('\0').collect();
    Ok(files.iter().filter(|f| tracked.contains(f.as_str()) || root.join(f).symlink_metadata().is_ok()).cloned().collect())
}

#[tauri::command]
pub async fn git_push(cwd: PathBuf) -> Result<(), String> {
    let upstream = git(&cwd, &["rev-parse", "--abbrev-ref", "@{upstream}"]).await.is_ok();
    let args: &[&str] = if upstream { &["push"] } else { &["push", "-u", "origin", "HEAD"] };
    tool("git", &cwd, args, None, 300).await.map(drop)
}

/// Salinan proyek di cabang baru, di sebelah folder aslinya, supaya beberapa sesi tidak berebut file.
/// Hasilnya folder kerja yang setara dengan `cwd`, akar salinannya, dan nama cabangnya.
#[tauri::command]
pub async fn worktree_add(cwd: PathBuf, name: String) -> Result<Value, String> {
    let root = PathBuf::from(git(&cwd, &["rev-parse", "--show-toplevel"]).await.map_err(|_| "A worktree needs a git repository.")?);
    git(&cwd, &["rev-parse", "--verify", "HEAD"]).await.map_err(|_| "Commit something first; a worktree starts from your latest commit.")?;
    let inner = git(&cwd, &["rev-parse", "--show-prefix"]).await?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let slug = format!("{}-{}", slug(&name), &id[..4]);
    let folder = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let place = root.parent().ok_or("The project folder has no parent folder.")?.join(format!("{folder}.worktrees")).join(&slug);
    let branch = format!("aio/{slug}");
    tool("git", &cwd, &["worktree", "add", "-b", &branch, &place.to_string_lossy(), "HEAD"], None, 300).await?;
    let work = if inner.is_empty() { place.clone() } else { place.join(inner.trim_end_matches('/')) };
    let native = |p: &Path| p.to_string_lossy().replace('/', std::path::MAIN_SEPARATOR_STR);
    Ok(json!({ "path": native(&work), "root": native(&place), "branch": branch }))
}

/// Huruf dan angka saja, cukup pendek supaya jalurnya tidak melewati batas Windows.
fn slug(name: &str) -> String {
    let words: Vec<String> = name.to_lowercase().split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_owned).collect();
    let mut out = String::new();
    for word in words {
        if out.len() + word.len() > 28 {
            break;
        }
        if !out.is_empty() {
            out.push('-');
        }
        out.push_str(&word);
    }
    if out.is_empty() { "session".into() } else { out }
}

/// Pekerjaan yang hanya ada di worktree ini: perubahan yang belum di-commit, dan commit yang tidak ada di cabang lain.
#[tauri::command]
pub async fn worktree_state(root: PathBuf, branch: String) -> Result<Value, String> {
    let dirty = git(&root, &["status", "--porcelain", "--untracked-files=all"]).await?.lines().count();
    let own = git(&root, &["rev-list", "--count", "HEAD", "--not", &format!("--exclude={branch}"), "--branches", "--remotes"]).await?;
    Ok(json!({ "dirty": dirty, "commits": own.parse::<u64>().unwrap_or(0) }))
}

/// Hanya menghapus salinan yang tidak menyimpan pekerjaan; git sendiri menolak yang masih berisi perubahan.
#[tauri::command]
pub async fn worktree_remove(home: PathBuf, root: PathBuf, branch: String) -> Result<(), String> {
    let state = worktree_state(root.clone(), branch.clone()).await?;
    if state["dirty"] != 0 || state["commits"] != 0 {
        return Err(format!("The worktree still has work in it, so it was kept: {}", root.display()));
    }
    git(&home, &["worktree", "remove", &root.to_string_lossy()]).await?;
    // Isinya sudah ada di cabang lain, jadi namanya saja yang dihapus.
    let _ = git(&home, &["branch", "-D", &branch]).await;
    if let Some(parent) = root.parent() {
        let _ = std::fs::remove_dir(parent);
    }
    Ok(())
}

/// Pull request cabang ini beserta hasil pemeriksaannya, atau `null` kalau belum ada.
#[tauri::command]
pub async fn pr_view(cwd: PathBuf) -> Result<Value, String> {
    match tool("gh", &cwd, &["pr", "view", "--json", "number,title,url,state,isDraft,statusCheckRollup,reviewDecision,mergeable"], None, 40).await {
        Ok(text) => serde_json::from_str(&text).map(summary).map_err(|e| e.to_string()),
        Err(e) if e.contains("no pull requests found") => Ok(Value::Null),
        Err(e) => Err(e),
    }
}

fn summary(mut pr: Value) -> Value {
    let checks: Vec<_> = pr["statusCheckRollup"].take().as_array().into_iter().flatten().map(|check| {
        // Dua bentuk: hasil GitHub Actions, dan status dari layanan lain.
        let result = check["conclusion"].as_str().filter(|c| !c.is_empty()).or(check["state"].as_str()).unwrap_or("");
        let result = match result {
            "SUCCESS" | "NEUTRAL" | "SKIPPED" => "passed",
            "" | "PENDING" | "EXPECTED" => "running",
            _ => "failed",
        };
        json!({ "name": check["name"].as_str().or(check["context"].as_str()).unwrap_or("check"), "result": result, "url": check["detailsUrl"].as_str().or(check["targetUrl"].as_str()) })
    }).collect();
    pr["checks"] = checks.into();
    pr
}

#[tauri::command]
pub async fn pr_create(cwd: PathBuf, title: String, body: String, draft: bool) -> Result<String, String> {
    if title.trim().is_empty() {
        return Err("Write a title for the pull request.".into());
    }
    let mut args = vec!["pr", "create", "--title", title.trim(), "--body-file", "-"];
    if draft {
        args.push("--draft");
    }
    tool("gh", &cwd, &args, Some(&body), 90).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn branches_and_checks_are_understood() {
        let state = parse_branch("# branch.oid abc\n# branch.head fitur\n# branch.upstream origin/fitur\n# branch.ab +2 -1\n1 .M N... x");
        assert_eq!((&state["branch"], &state["ahead"], &state["behind"], &state["commits"]), (&json!("fitur"), &json!(2), &json!(1), &json!(true)));
        assert_eq!(parse_branch("# branch.oid (initial)\n# branch.head (detached)")["branch"], Value::Null);
        let pr = summary(json!({ "number": 1, "statusCheckRollup": [{ "name": "tes", "conclusion": "FAILURE", "detailsUrl": "u" }, { "name": "build", "conclusion": "", "status": "IN_PROGRESS" }, { "context": "luar", "state": "SUCCESS" }] }));
        assert_eq!(pr["checks"].as_array().unwrap().iter().map(|c| c["result"].as_str().unwrap()).collect::<Vec<_>>(), ["failed", "running", "passed"]);
    }

    #[tokio::test]
    async fn worktrees_are_removed_only_when_nothing_would_be_lost() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().join("pro yek");
        fs::create_dir_all(root.join("sub")).unwrap();
        for args in [&["init", "-q", "-b", "main"][..], &["config", "user.name", "t"], &["config", "user.email", "t@t"], &["config", "commit.gpgsign", "false"]] {
            git(&root, args).await.unwrap();
        }
        assert!(worktree_add(root.clone(), "x".into()).await.unwrap_err().contains("Commit something first"));
        fs::write(root.join("sub/a.txt"), "satu\n").unwrap();
        git_commit(root.clone(), "awal".into(), vec!["sub/a.txt".into()], None).await.unwrap();

        let made = worktree_add(root.join("sub"), "Perbaiki Login! dan hal lain yang sangat panjang sekali".into()).await.unwrap();
        let (path, place, branch) = (PathBuf::from(made["path"].as_str().unwrap()), PathBuf::from(made["root"].as_str().unwrap()), made["branch"].as_str().unwrap().to_owned());
        assert!(path.ends_with("sub") && path.join("a.txt").is_file() && branch.starts_with("aio/perbaiki-login-dan-hal-lain-"), "{made}");
        fs::write(path.join("a.txt"), "dua\n").unwrap();
        assert!(worktree_remove(root.clone(), place.clone(), branch.clone()).await.unwrap_err().contains("was kept"));
        git_commit(place.clone(), "kerja".into(), vec!["sub/a.txt".into()], None).await.unwrap();
        assert_eq!(worktree_state(place.clone(), branch.clone()).await.unwrap(), json!({ "dirty": 0, "commits": 1 }));
        assert!(worktree_remove(root.clone(), place.clone(), branch.clone()).await.is_err() && path.is_dir());
        git(&root, &["merge", "-q", &branch]).await.unwrap();
        worktree_remove(root.clone(), place.clone(), branch.clone()).await.unwrap();
        assert!(!place.exists() && git(&root, &["branch", "--list", &branch]).await.unwrap().is_empty());
        assert_eq!(slug("日本 !!"), "session");
    }

    #[tokio::test]
    async fn only_the_chosen_files_are_committed() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().to_path_buf();
        for args in [&["init", "-q", "-b", "main"][..], &["config", "user.name", "t"], &["config", "user.email", "t@t"], &["config", "commit.gpgsign", "false"], &["config", "core.autocrlf", "false"]] {
            git(&root, args).await.unwrap();
        }
        for name in ["lama.txt", "ubah.txt", "hapus.txt", "diam.txt"] {
            fs::write(root.join(name), "isi yang cukup panjang supaya terbaca sebagai pindah\n").unwrap();
        }
        let all = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        git_commit(root.clone(), "awal".into(), all(&["lama.txt", "ubah.txt", "hapus.txt", "diam.txt"]), None).await.unwrap();

        git(&root, &["mv", "lama.txt", "baru.txt"]).await.unwrap();
        fs::remove_file(root.join("hapus.txt")).unwrap();
        fs::write(root.join("ubah.txt"), "x\n").unwrap();
        fs::write(root.join("[u]bah.txt"), "nama aneh\n").unwrap();
        fs::write(root.join("diam.txt"), "sudah di-stage pengguna\n").unwrap();
        git(&root, &["add", "diam.txt"]).await.unwrap();
        git_commit(root.clone(), "Judul \"kutip\"\n\nIsi".into(), all(&["lama.txt", "baru.txt", "hapus.txt", "[u]bah.txt"]), Some("fitur/satu".into())).await.unwrap();

        let changed = git(&root, &["show", "--no-renames", "--name-status", "--format=%s", "HEAD"]).await.unwrap();
        for line in ["Judul \"kutip\"", "D\tlama.txt", "A\tbaru.txt", "D\thapus.txt", "[u]bah.txt"] {
            assert!(changed.contains(line), "{line}: {changed}");
        }
        assert!(!changed.contains("ubah.txt") && !changed.contains("diam.txt"), "{changed}");
        assert_eq!(git(&root, &["diff", "--cached", "--name-only"]).await.unwrap(), "diam.txt");
        assert_eq!(git_state(root.clone()).await.unwrap()["branch"], "fitur/satu");
        assert!(git_commit(root.clone(), "x".into(), all(&["ubah.txt"]), Some("nama buruk..".into())).await.unwrap_err().contains("not a valid"));
        assert!(git_push(root).await.is_err());
    }
}
