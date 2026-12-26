//! Commit, push and pull requests from the Changes panel. All of it uses the user's own `git` and `gh`, with their hooks and
//! sign-in. It never force-pushes, and never touches what was staged outside the user's choice.

use crate::place::Place;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

async fn tool(program: &str, cwd: &Path, args: &[&str], input: Option<&str>, seconds: u64) -> Result<String, String> {
    let place = Place::of(cwd);
    if place.remote() {
        let env = [("GIT_TERMINAL_PROMPT", "0"), ("GH_PROMPT_DISABLED", "1"), ("NO_COLOR", "1"), ("GIT_EDITOR", "true")];
        let output = place.run(cwd, &[&[program][..], args].concat(), &env, input.unwrap_or_default().as_bytes(), seconds).await?;
        let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim().to_owned();
        return match output.code {
            0 => Ok(text(&output.out)),
            127 => Err(format!("`{program}` is not installed on {}.", place.name())),
            _ => Err(Some(text(&output.err)).filter(|e| !e.is_empty()).unwrap_or_else(|| text(&output.out))),
        };
    }
    // `AIO_GH` is for another location, and for tests.
    let path = Some(program).filter(|p| *p == "gh").and_then(|_| std::env::var_os("AIO_GH")).unwrap_or_else(|| program.into());
    let mut command = Command::new(path);
    command.args(args).current_dir(cwd).kill_on_drop(true).stdout(Stdio::piped()).stderr(Stdio::piped());
    // There is no terminal to type a password in, so failing is better than waiting forever.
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
    // Hooks often write their reason to normal output.
    let (error, more) = (text(&output.stderr), text(&output.stdout));
    Err(match (error.is_empty(), more.is_empty()) { (true, _) => more, (_, true) => error, _ => format!("{error}\n{more}") })
}

async fn git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    tool("git", cwd, args, None, 30).await
}

/// The current branch compared with the one on the server.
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
        // A branch deleted on the server has no counts.
        "ahead": counts.first(), "behind": counts.get(1),
        "commits": find("oid").is_some_and(|oid| oid != "(initial)"),
    })
}

/// Commits only the chosen files. `files` holds paths from the root of the repository, including the old names of moved files.
#[tauri::command]
pub async fn git_commit(root: PathBuf, message: String, files: Vec<String>, branch: Option<String>) -> Result<(), String> {
    if message.trim().is_empty() || files.is_empty() {
        return Err("Write a message and choose at least one file.".into());
    }
    if let Some(branch) = branch.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        git(&root, &["check-ref-format", "--branch", branch]).await.map_err(|_| format!("“{branch}” is not a valid branch name."))?;
        git(&root, &["switch", "-c", branch]).await?;
    }
    // The list goes through the input: no limit on its length, and strange names are not read as patterns.
    let list = files.join("\0");
    let named = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    let paths: Vec<_> = existing(&root, &files).await?;
    if !paths.is_empty() {
        tool("git", &root, &["--literal-pathspecs", "add", "-A", named[0], named[1]], Some(&paths.join("\0")), 120).await?;
    }
    if Place::of(&root).remote() {
        return tool("git", &root, &["--literal-pathspecs", "commit", "--only", "-m", &message, named[0], named[1]], Some(&list), 600).await.map(drop);
    }
    // The message goes through a file, because the input is already used for the list of files.
    let note = std::env::temp_dir().join(format!("aio-commit-{}", uuid::Uuid::new_v4()));
    std::fs::write(&note, &message).map_err(|e| e.to_string())?;
    let done = tool("git", &root, &["--literal-pathspecs", "commit", "--only", "-F", &note.to_string_lossy(), named[0], named[1]], Some(&list), 600).await;
    let _ = std::fs::remove_file(&note);
    done.map(drop)
}

/// `git add` refuses names that exist nowhere, such as the old name of a move that is already staged.
async fn existing(root: &Path, files: &[String]) -> Result<Vec<String>, String> {
    // Elsewhere git names the new files too, instead of one question per file.
    let tracked = git(root, if Place::of(root).remote() { &["ls-files", "-z", "-co", "--exclude-standard"] } else { &["ls-files", "-z"] }).await?;
    let tracked: std::collections::HashSet<_> = tracked.split('\0').collect();
    Ok(files.iter().filter(|f| tracked.contains(f.as_str()) || !Place::of(root).remote() && root.join(f).symlink_metadata().is_ok()).cloned().collect())
}

#[tauri::command]
pub async fn git_push(cwd: PathBuf) -> Result<(), String> {
    let upstream = git(&cwd, &["rev-parse", "--abbrev-ref", "@{upstream}"]).await.is_ok();
    let args: &[&str] = if upstream { &["push"] } else { &["push", "-u", "origin", "HEAD"] };
    tool("git", &cwd, args, None, 300).await.map(drop)
}

/// A copy of the project on a new branch, next to the original folder, so that sessions do not fight over files.
/// The result is the working folder that matches `cwd`, the root of the copy, and the name of its branch.
#[tauri::command]
pub async fn worktree_add(cwd: PathBuf, name: String) -> Result<Value, String> {
    let home = Place::of(&cwd);
    let root = home.outside(&git(&cwd, &["rev-parse", "--show-toplevel"]).await.map_err(|_| "A worktree needs a git repository.")?);
    git(&cwd, &["rev-parse", "--verify", "HEAD"]).await.map_err(|_| "Commit something first; a worktree starts from your latest commit.")?;
    let inner = git(&cwd, &["rev-parse", "--show-prefix"]).await?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let slug = format!("{}-{}", slug(&name), &id[..4]);
    let folder = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let place = root.parent().ok_or("The project folder has no parent folder.")?.join(format!("{folder}.worktrees")).join(&slug);
    let branch = format!("aio/{slug}");
    tool("git", &cwd, &["worktree", "add", "-b", &branch, &home.inside(&place.to_string_lossy()), "HEAD"], None, 300).await?;
    let work = if inner.is_empty() { place.clone() } else { place.join(inner.trim_end_matches('/')) };
    let native = |p: &Path| p.to_string_lossy().replace('/', std::path::MAIN_SEPARATOR_STR);
    Ok(json!({ "path": native(&work), "root": native(&place), "branch": branch }))
}

/// Only letters and digits, short enough to keep paths within the Windows limit.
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

/// Work that exists only in this worktree: uncommitted changes, and commits on no other branch.
#[tauri::command]
pub async fn worktree_state(root: PathBuf, branch: String) -> Result<Value, String> {
    let dirty = git(&root, &["status", "--porcelain", "--untracked-files=all"]).await?.lines().count();
    let own = git(&root, &["rev-list", "--count", "HEAD", "--not", &format!("--exclude={branch}"), "--branches", "--remotes"]).await?;
    Ok(json!({ "dirty": dirty, "commits": own.parse::<u64>().unwrap_or(0) }))
}

/// Only deletes a copy that holds no work; git itself refuses one that still has changes.
#[tauri::command]
pub async fn worktree_remove(home: PathBuf, root: PathBuf, branch: String) -> Result<(), String> {
    let state = worktree_state(root.clone(), branch.clone()).await?;
    if state["dirty"] != 0 || state["commits"] != 0 {
        return Err(format!("The worktree still has work in it, so it was kept: {}", root.display()));
    }
    git(&home, &["worktree", "remove", &Place::of(&root).inside(&root.to_string_lossy())]).await?;
    // Its content is already on another branch, so only the name goes.
    let _ = git(&home, &["branch", "-D", &branch]).await;
    if let Some(parent) = root.parent() {
        let _ = std::fs::remove_dir(parent);
    }
    Ok(())
}

/// This branch's pull request with the results of its checks, or `null` when there is none.
#[tauri::command]
pub async fn pr_view(cwd: PathBuf, number: Option<u64>) -> Result<Value, String> {
    let number = number.map(|n| n.to_string());
    let mut args = vec!["pr", "view"];
    args.extend(number.as_deref());
    args.extend(["--json", "number,title,url,state,isDraft,statusCheckRollup,reviewDecision,mergeable,headRefOid,headRefName,autoMergeRequest"]);
    match tool("gh", &cwd, &args, None, 40).await {
        Ok(text) => serde_json::from_str(&text).map(summary).map_err(|e| e.to_string()),
        Err(e) if e.contains("no pull requests found") => Ok(Value::Null),
        Err(e) => Err(e),
    }
}

/// The latest issues or pull requests of the project on GitHub: `{ number, title, url, author, at, trusted }`, the oldest first.
#[tauri::command]
pub async fn newest_items(cwd: PathBuf, kind: String) -> Result<Vec<Value>, String> {
    let text = tool("gh", &cwd, &["api", "repos/{owner}/{repo}/issues?state=open&sort=created&direction=desc&per_page=30"], None, 40).await?;
    let all: Vec<Value> = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    // GitHub lists pull requests among the issues.
    let mut found: Vec<_> = all.iter().filter(|x| x["pull_request"].is_object() == (kind == "pull")).map(|x| {
        let trusted = matches!(x["author_association"].as_str(), Some("OWNER" | "MEMBER" | "COLLABORATOR"));
        json!({ "number": x["number"], "title": x["title"], "url": x["html_url"], "author": x["user"]["login"], "at": x["created_at"], "trusted": trusted })
    }).collect();
    found.reverse();
    Ok(found)
}

fn summary(mut pr: Value) -> Value {
    let checks: Vec<_> = pr["statusCheckRollup"].take().as_array().into_iter().flatten().map(|check| {
        // Two shapes: GitHub Actions results, and statuses from other services.
        let result = check["conclusion"].as_str().filter(|c| !c.is_empty()).or(check["state"].as_str()).unwrap_or("");
        let result = match result {
            "SUCCESS" | "NEUTRAL" | "SKIPPED" => "passed",
            "" | "PENDING" | "EXPECTED" => "running",
            _ => "failed",
        };
        json!({ "name": check["name"].as_str().or(check["context"].as_str()).unwrap_or("check"), "result": result, "url": check["detailsUrl"].as_str().or(check["targetUrl"].as_str()) })
    }).collect();
    pr["checks"] = checks.into();
    pr["autoMerge"] = pr["autoMergeRequest"].take().is_object().into();
    pr
}

/// New comments from other people who may push to this repository. The agent will act on them, so comments from outsiders and
/// bots are never included.
#[tauri::command]
pub async fn pr_comments(cwd: PathBuf, number: u64, since: String) -> Result<Value, String> {
    let api = async |path: String| -> Result<Value, String> { serde_json::from_str(&tool("gh", &cwd, &["api", &path], None, 40).await?).map_err(|e| e.to_string()) };
    let pull = format!("repos/{{owner}}/{{repo}}/pulls/{number}");
    if !since.bytes().all(|b| b.is_ascii_alphanumeric() || b"-:.".contains(&b)) {
        return Err("Unknown time".into());
    }
    let me = api("user".into()).await?["login"].take();
    let mut found = Vec::new();
    for (kind, path) in [("i", format!("repos/{{owner}}/{{repo}}/issues/{number}/comments?per_page=100&since={since}")), ("l", format!("{pull}/comments?per_page=100&since={since}")), ("r", format!("{pull}/reviews?per_page=100"))] {
        found.extend(comments(kind, api(path).await?, &me, &since));
    }
    let mut trusted = std::collections::HashMap::new();
    let mut out = Vec::new();
    for comment in found {
        let who = comment["who"].as_str().unwrap_or_default().to_owned();
        if !trusted.contains_key(&who) {
            let role = api(format!("repos/{{owner}}/{{repo}}/collaborators/{who}/permission")).await.unwrap_or_default();
            trusted.insert(who.clone(), matches!(role["permission"].as_str(), Some("admin" | "write")));
        }
        if trusted[&who] {
            out.push(comment);
        }
    }
    Ok(out.into())
}

fn comments(kind: &str, list: Value, me: &Value, since: &str) -> Vec<Value> {
    let Value::Array(list) = list else { return Vec::new() };
    list.iter()
        .filter(|c| {
            let (user, at) = (&c["user"], c["created_at"].as_str().or(c["submitted_at"].as_str()).unwrap_or_default());
            let login = user["login"].as_str().unwrap_or_default();
            user["type"] == "User" && user["login"] != *me && at >= since && !login.is_empty() && login.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
        .filter_map(|c| {
            let text = c["body"].as_str().filter(|t| !t.trim().is_empty())?;
            Some(json!({ "id": format!("{kind}{}", c["id"]), "who": c["user"]["login"], "path": c["path"], "line": c["line"].as_u64().or(c["original_line"].as_u64()), "text": text }))
        })
        .collect()
}

/// Asks GitHub to merge the pull request once all its requirements are met, or takes that back.
#[tauri::command]
pub async fn pr_auto_merge(cwd: PathBuf, number: u64, on: bool) -> Result<(), String> {
    let number = number.to_string();
    if !on {
        return tool("gh", &cwd, &["pr", "merge", &number, "--disable-auto"], None, 60).await.map(drop);
    }
    let allowed = tool("gh", &cwd, &["repo", "view", "--json", "squashMergeAllowed,mergeCommitAllowed"], None, 40).await?;
    let allowed: Value = serde_json::from_str(&allowed).map_err(|e| e.to_string())?;
    let how = if allowed["squashMergeAllowed"] == true { "--squash" } else if allowed["mergeCommitAllowed"] == true { "--merge" } else { "--rebase" };
    tool("gh", &cwd, &["pr", "merge", &number, "--auto", how], None, 60).await.map(drop)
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
        let state = parse_branch("# branch.oid abc\n# branch.head feature\n# branch.upstream origin/feature\n# branch.ab +2 -1\n1 .M N... x");
        assert_eq!((&state["branch"], &state["ahead"], &state["behind"], &state["commits"]), (&json!("feature"), &json!(2), &json!(1), &json!(true)));
        assert_eq!(parse_branch("# branch.oid (initial)\n# branch.head (detached)")["branch"], Value::Null);
        let pr = summary(json!({ "number": 1, "statusCheckRollup": [{ "name": "test", "conclusion": "FAILURE", "detailsUrl": "u" }, { "name": "build", "conclusion": "", "status": "IN_PROGRESS" }, { "context": "outside", "state": "SUCCESS" }] }));
        assert_eq!(pr["checks"].as_array().unwrap().iter().map(|c| c["result"].as_str().unwrap()).collect::<Vec<_>>(), ["failed", "running", "passed"]);
    }

    #[test]
    fn only_new_comments_from_other_people_count() {
        let by = |id: u64, login: &str, kind: &str, at: &str, body: &str| json!({ "id": id, "user": { "login": login, "type": kind }, "created_at": at, "body": body, "path": "a.rs", "line": null, "original_line": 4 });
        let list = json!([by(1, "alex", "User", "2026-12-24T10:00:00Z", "edit this"), by(2, "me", "User", "2026-12-24T10:00:00Z", "x"), by(3, "helper[bot]", "Bot", "2026-12-24T10:00:00Z", "x"), by(4, "alex", "User", "2026-12-23T10:00:00Z", "old"), by(5, "alex", "User", "2026-12-24T11:00:00Z", " ")]);
        assert_eq!(comments("l", list, &json!("me"), "2026-12-24T09:00:00.000Z"), [json!({ "id": "l1", "who": "alex", "path": "a.rs", "line": 4, "text": "edit this" })]);
        assert!(comments("l", json!({ "message": "Not Found" }), &json!("me"), "").is_empty());
        assert_eq!(summary(json!({ "autoMergeRequest": { "mergeMethod": "SQUASH" } }))["autoMerge"], true);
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
        fs::write(root.join("sub/a.txt"), "one\n").unwrap();
        git_commit(root.clone(), "initial".into(), vec!["sub/a.txt".into()], None).await.unwrap();

        let made = worktree_add(root.join("sub"), "Repair Login! and other very long things to do".into()).await.unwrap();
        let (path, place, branch) = (PathBuf::from(made["path"].as_str().unwrap()), PathBuf::from(made["root"].as_str().unwrap()), made["branch"].as_str().unwrap().to_owned());
        assert!(path.ends_with("sub") && path.join("a.txt").is_file() && branch.starts_with("aio/repair-login-and-other-very-"), "{made}");
        fs::write(path.join("a.txt"), "two\n").unwrap();
        assert!(worktree_remove(root.clone(), place.clone(), branch.clone()).await.unwrap_err().contains("was kept"));
        git_commit(place.clone(), "work".into(), vec!["sub/a.txt".into()], None).await.unwrap();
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
        for name in ["old.txt", "edit.txt", "gone.txt", "still.txt"] {
            fs::write(root.join(name), "enough content to be recognized as moved\n").unwrap();
        }
        let all = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        git_commit(root.clone(), "initial".into(), all(&["old.txt", "edit.txt", "gone.txt", "still.txt"]), None).await.unwrap();

        git(&root, &["mv", "old.txt", "added.txt"]).await.unwrap();
        fs::remove_file(root.join("gone.txt")).unwrap();
        fs::write(root.join("edit.txt"), "x\n").unwrap();
        fs::write(root.join("[u]bah.txt"), "name odd\n").unwrap();
        fs::write(root.join("still.txt"), "already di-stage user\n").unwrap();
        git(&root, &["add", "still.txt"]).await.unwrap();
        git_commit(root.clone(), "Title \"quote\"\n\nContent".into(), all(&["old.txt", "added.txt", "gone.txt", "[u]bah.txt"]), Some("feature/one".into())).await.unwrap();

        let changed = git(&root, &["show", "--no-renames", "--name-status", "--format=%s", "HEAD"]).await.unwrap();
        for line in ["Title \"quote\"", "D\told.txt", "A\tadded.txt", "D\tgone.txt", "[u]bah.txt"] {
            assert!(changed.contains(line), "{line}: {changed}");
        }
        assert!(!changed.contains("edit.txt") && !changed.contains("still.txt"), "{changed}");
        assert_eq!(git(&root, &["diff", "--cached", "--name-only"]).await.unwrap(), "still.txt");
        assert_eq!(git_state(root.clone()).await.unwrap()["branch"], "feature/one");
        assert!(git_commit(root.clone(), "x".into(), all(&["edit.txt"]), Some("name bad..".into())).await.unwrap_err().contains("not a valid"));
        assert!(git_push(root).await.is_err());
    }
}
