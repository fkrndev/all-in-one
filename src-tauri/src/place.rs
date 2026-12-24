//! Where a project lives: on this computer, in a WSL distribution, or on another computer over SSH.
//! Everywhere in the app a project is one Windows-style path, so `\\wsl.localhost\Ubuntu\home\me\app` and
//! `\\ssh\my-server\home\me\app` name remote folders. The first is a real Windows path; the second only exists here.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    Here,
    Wsl(String),
    Ssh(String),
}

/// What a remote command printed, and how it ended.
pub struct Output {
    pub code: i32,
    pub out: Vec<u8>,
    pub err: Vec<u8>,
}

/// Quotes one word for `sh`.
pub fn quote(word: &str) -> String {
    if !word.is_empty() && word.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./=:@%+,".contains(&b)) { word.to_owned() } else { format!("'{}'", word.replace('\'', r"'\''")) }
}

/// Programs installed for one user are often only on the PATH of an interactive login shell.
const FIND_PROGRAMS: &str = r#"p=$("${SHELL:-/bin/sh}" -lic 'echo "aio:$PATH"' 2>/dev/null </dev/null | sed -n 's/^aio://p' | tail -n 1); PATH="$HOME/.local/bin:$HOME/bin:${p:-$PATH}:/usr/local/bin"; export PATH; "#;

/// Runs one command after another and frames each answer, so that not every `git` call has to connect again.
const SERVE: &str = r#"t=$(mktemp -d) || exit 1; trap 'rm -rf "$t"' EXIT; echo ready
while IFS= read -r c && IFS= read -r i; do
printf %s "$c" | base64 -d > "$t/c"; printf %s "$i" | base64 -d > "$t/i"
sh "$t/c" < "$t/i" > "$t/o" 2> "$t/e"; echo "$?"
base64 < "$t/o" | tr -d '\n'; echo; base64 < "$t/e" | tr -d '\n'; echo
done"#;

struct Shell {
    _child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

/// Idle connections, per place.
fn idle() -> &'static tokio::sync::Mutex<HashMap<String, Vec<Shell>>> {
    static IDLE: OnceLock<tokio::sync::Mutex<HashMap<String, Vec<Shell>>>> = OnceLock::new();
    IDLE.get_or_init(Default::default)
}

fn parts(path: &str) -> Option<(Place, String)> {
    let path = path.replace('/', "\\");
    let mut rest = path.strip_prefix(r"\\")?.splitn(3, '\\');
    let (kind, name, inside) = (rest.next()?, rest.next()?, rest.next().unwrap_or_default());
    let valid = !name.is_empty() && !name.starts_with('-') && name.chars().all(|c| c.is_alphanumeric() || "-_.@".contains(c));
    let place = match kind.to_ascii_lowercase().as_str() {
        "wsl.localhost" | "wsl$" if valid => Place::Wsl(name.to_owned()),
        "ssh" if valid => Place::Ssh(name.to_owned()),
        _ => return None,
    };
    Some((place, format!("/{}", inside.trim_end_matches('\\').replace('\\', "/"))))
}

impl Place {
    pub fn of(path: impl AsRef<Path>) -> Place {
        parts(&path.as_ref().to_string_lossy()).map_or(Place::Here, |(place, _)| place)
    }

    pub fn remote(&self) -> bool {
        *self != Place::Here
    }

    /// Empty for this computer.
    pub fn key(&self) -> String {
        match self {
            Place::Here => String::new(),
            Place::Wsl(name) => format!("wsl/{name}"),
            Place::Ssh(name) => format!("ssh/{name}"),
        }
    }

    pub fn name(&self) -> &str {
        match self {
            Place::Here => "this computer",
            Place::Wsl(name) | Place::Ssh(name) => name,
        }
    }

    /// The path as programs in that place know it. A file on this computer is reachable from WSL, but not over SSH.
    pub fn inside(&self, path: &str) -> String {
        match parts(path) {
            Some((place, inside)) if place == *self => inside,
            _ => match (self, path.as_bytes()) {
                (Place::Wsl(_), [drive, b':', ..]) if drive.is_ascii_alphabetic() => format!("/mnt/{}{}", (*drive as char).to_ascii_lowercase(), path[2..].replace('\\', "/")),
                _ => path.to_owned(),
            },
        }
    }

    /// The reverse of `inside`, for paths that programs in that place report.
    pub fn outside(&self, path: &str) -> PathBuf {
        let tail = path.trim_start_matches('/').replace('/', "\\");
        match self {
            Place::Here => path.into(),
            Place::Wsl(name) => format!(r"\\wsl.localhost\{name}\{tail}").into(),
            Place::Ssh(name) => format!(r"\\ssh\{name}\{tail}").into(),
        }
    }

    /// Starts `script` with `sh`. `terminal` is for programs that need a real one.
    fn arguments(&self, script: &str, terminal: bool) -> (PathBuf, Vec<String>) {
        let own = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        match self {
            Place::Here => ("sh".into(), own(&["-c", script])),
            Place::Wsl(name) => {
                let program = std::env::var_os("AIO_WSL").map_or_else(|| system(r"wsl.exe"), PathBuf::from);
                (program, own(&["-d", name, "--exec", "sh", "-c", script]))
            }
            Place::Ssh(name) => {
                let program = std::env::var_os("AIO_SSH").map_or_else(|| Some(system(r"OpenSSH\ssh.exe")).filter(|p| p.is_file()).unwrap_or_else(|| "ssh".into()), PathBuf::from);
                let mut args = own(&["-o", "ConnectTimeout=12", "-o", "ServerAliveInterval=15"]);
                // Without a terminal nobody can answer a question about a password or an unknown host.
                args.extend(if terminal { own(&["-t"]) } else { own(&["-T", "-o", "BatchMode=yes"]) });
                args.extend([name.clone(), format!("sh -c {}", quote(script))]);
                if let Ok(first) = std::env::var("AIO_SSH_FIRST") {
                    args.insert(0, first);
                }
                (program, args)
            }
        }
    }

    fn script(cwd: Option<&str>, argv: &[&str], env: &[(&str, &str)]) -> String {
        let mut script = cwd.map(|cwd| format!("cd {} || exit 1; ", quote(cwd))).unwrap_or_default();
        for (key, value) in env {
            script.push_str(&format!("export {key}={}; ", quote(value)));
        }
        script.push_str("exec ");
        script.push_str(&argv.iter().map(|word| quote(word)).collect::<Vec<_>>().join(" "));
        script
    }

    /// A long-running program in that place, with its input and output connected to this process.
    pub fn command(&self, cwd: &str, argv: &[&str], env: &[(&str, &str)]) -> Command {
        let (program, args) = self.arguments(&format!("{FIND_PROGRAMS}{}", Self::script(Some(&self.inside(cwd)), argv, env)), false);
        let mut command = Command::new(program);
        command.args(args);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        command
    }

    /// The user's own shell in a folder of that place, for the terminal panel.
    pub fn terminal(&self, cwd: &str) -> (PathBuf, Vec<String>) {
        self.arguments(&format!("cd {}; exec \"${{SHELL:-/bin/sh}}\" -l", quote(&self.inside(cwd))), true)
    }

    async fn connect(&self) -> Result<Shell, String> {
        let (program, args) = self.arguments(&format!("{FIND_PROGRAMS}{SERVE}"), false);
        let mut command = Command::new(program);
        command.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command.spawn().map_err(|e| format!("Could not connect to {}: {e}", self.name()))?;
        let (stdin, mut stderr) = (child.stdin.take().expect("stdin is piped"), child.stderr.take().expect("stderr is piped"));
        let mut stdout = BufReader::new(child.stdout.take().expect("stdout is piped"));
        let ready = async {
            let mut line = String::new();
            // A login message may come first.
            while stdout.read_line(&mut line).await.is_ok_and(|n| n > 0) {
                if line.trim() == "ready" {
                    return true;
                }
                line.clear();
            }
            false
        };
        if tokio::time::timeout(Duration::from_secs(40), ready).await == Ok(true) {
            tokio::spawn(async move { let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await; });
            return Ok(Shell { _child: child, stdin, stdout });
        }
        let mut reason = Vec::new();
        let _ = tokio::time::timeout(Duration::from_secs(1), stderr.read_to_end(&mut reason)).await;
        Err(self.explain(&String::from_utf8_lossy(&reason).replace('\0', "")))
    }

    fn explain(&self, reason: &str) -> String {
        let name = self.name();
        let first = reason.trim().lines().last().unwrap_or_default().trim();
        match self {
            Place::Ssh(_) if reason.contains("Host key verification failed") => format!("This computer does not know {name} yet. Connect to it once in a terminal with `ssh {name}` and confirm its key, then try again."),
            Place::Ssh(_) if reason.contains("Permission denied") => format!("{name} did not accept the sign-in. All in One Code cannot type passwords for you, so set up an SSH key that works without a question, then try again."),
            _ if first.is_empty() => format!("{name} did not answer."),
            _ => format!("Could not connect to {name}: {first}"),
        }
    }

    async fn ask(shell: &mut Shell, script: &str, input: &[u8]) -> std::io::Result<Output> {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let gone = || std::io::Error::from(std::io::ErrorKind::BrokenPipe);
        shell.stdin.write_all(format!("{}\n{}\n", STANDARD.encode(script), STANDARD.encode(input)).as_bytes()).await?;
        shell.stdin.flush().await?;
        let mut lines = Vec::new();
        for _ in 0..3 {
            let mut line = String::new();
            if shell.stdout.read_line(&mut line).await? == 0 {
                return Err(gone());
            }
            lines.push(line.trim().to_owned());
        }
        let decode = |text: &str| STANDARD.decode(text).map_err(|_| gone());
        Ok(Output { code: lines[0].parse().map_err(|_| gone())?, out: decode(&lines[1])?, err: decode(&lines[2])? })
    }

    /// Runs a script in that place and waits for it.
    pub async fn shell(&self, script: &str, input: &[u8], seconds: u64) -> Result<Output, String> {
        let key = self.key();
        let kept = idle().lock().await.get_mut(&key).and_then(Vec::pop);
        let limit = Duration::from_secs(seconds);
        let late = || format!("{} took too long to answer", self.name());
        if let Some(mut shell) = kept {
            // A connection that broke while it was idle is replaced once.
            if let Ok(output) = tokio::time::timeout(limit, Self::ask(&mut shell, script, input)).await.map_err(|_| late())? {
                self.keep(key, shell).await;
                return Ok(output);
            }
        }
        let mut shell = self.connect().await?;
        let output = tokio::time::timeout(limit, Self::ask(&mut shell, script, input)).await.map_err(|_| late())?.map_err(|_| format!("The connection to {} was lost.", self.name()))?;
        self.keep(key, shell).await;
        Ok(output)
    }

    async fn keep(&self, key: String, shell: Shell) {
        let mut all = idle().lock().await;
        let list = all.entry(key).or_default();
        if list.len() < 3 {
            list.push(shell);
        }
    }

    /// Runs one program in `cwd`, a path as the app knows it.
    pub async fn run(&self, cwd: &Path, argv: &[&str], env: &[(&str, &str)], input: &[u8], seconds: u64) -> Result<Output, String> {
        self.shell(&Self::script(Some(&self.inside(&cwd.to_string_lossy())), argv, env), input, seconds).await
    }

    /// `Err` explains what is missing and how to get it.
    pub async fn needs(&self, program: &str, name: &str) -> Result<(), String> {
        match self.shell(&format!("command -v {}", quote(program)), &[], 30).await?.code {
            0 => Ok(()),
            _ => Err(format!("{name} is not installed on {}. Install it there, sign in, and try again.", self.name())),
        }
    }
}

fn system(name: &str) -> PathBuf {
    PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join("System32").join(name)
}

/// Closes every connection, so that WSL may go to sleep.
pub async fn close() {
    idle().lock().await.clear();
}

// ---- Files over SSH. In WSL, Windows reaches them itself. ----

/// The place and its own path, for files Windows cannot open.
fn far(path: &Path) -> Option<(Place, String)> {
    parts(&path.to_string_lossy()).filter(|(place, _)| matches!(place, Place::Ssh(_)))
}

fn failure(output: &Output) -> std::io::Error {
    let text = String::from_utf8_lossy(&output.err).trim().to_owned();
    let kind = if text.contains("No such file") { std::io::ErrorKind::NotFound } else { std::io::ErrorKind::Other };
    std::io::Error::new(kind, text)
}

/// The file's content, or `None` when it is larger than `most`.
pub async fn read(path: &Path, most: u64) -> std::io::Result<Option<Vec<u8>>> {
    if let Some((place, inside)) = far(path) {
        let name = quote(&inside);
        let output = place.shell(&format!("[ -d {name} ] && exit 3; s=$(wc -c < {name}) || exit 1; [ \"$s\" -gt {most} ] && exit 9; cat < {name}"), &[], 60).await.map_err(std::io::Error::other)?;
        return match output.code {
            0 => Ok(Some(output.out)),
            9 => Ok(None),
            _ => Err(failure(&output)),
        };
    }
    let path = path.to_owned();
    tauri::async_runtime::spawn_blocking(move || if std::fs::metadata(&path)?.len() > most { Ok(None) } else { std::fs::read(&path).map(Some) }).await.map_err(std::io::Error::other)?
}

/// Overwrites the file, or creates it when `new`; an existing file is then left alone.
pub async fn write(path: &Path, data: &[u8], new: bool) -> std::io::Result<()> {
    if let Some((place, inside)) = far(path) {
        let name = quote(&inside);
        let script = if new { format!("set -C; cat > {name}") } else { format!("cat > {name}") };
        let output = place.shell(&script, data, 60).await.map_err(std::io::Error::other)?;
        return if output.code == 0 { Ok(()) } else { Err(failure(&output)) };
    }
    if new { std::io::Write::write_all(&mut std::fs::OpenOptions::new().write(true).create_new(true).open(path)?, data) } else { std::fs::write(path, data) }
}

pub async fn is_file(path: &Path) -> bool {
    match far(path) {
        Some((place, inside)) => place.shell(&format!("[ -f {} ]", quote(&inside)), &[], 30).await.is_ok_and(|output| output.code == 0),
        None => path.is_file(),
    }
}

/// A mark that changes with the content, and the number of lines, for many files at once.
pub async fn stamps(root: &Path, paths: &[&str]) -> Option<HashMap<String, (String, u64)>> {
    let place = Place::of(root);
    if !place.remote() {
        return None;
    }
    let script = r#"tr '\0' '\n' | while IFS= read -r f; do [ -f "$f" ] || continue; m=$(stat -c %Y-%s -- "$f" 2>/dev/null || stat -f %m-%z -- "$f"); n=0; [ "${m#*-}" -lt 1000000 ] && n=$(wc -l < "$f"); printf '%s\t%s\t%s\n' "$m" "$n" "$f"; done"#;
    let script = format!("cd {} || exit 1; {script}", quote(&place.inside(&root.to_string_lossy())));
    // The last name needs its end mark too, or `read` drops it.
    let list: Vec<u8> = paths.iter().flat_map(|path| path.bytes().chain([0])).collect();
    let output = place.shell(&script, &list, 60).await.ok()?;
    Some(String::from_utf8_lossy(&output.out).lines().filter_map(|line| {
        let mut parts = line.splitn(3, '\t');
        let (stamp, lines, name) = (parts.next()?, parts.next()?.trim().parse().ok()?, parts.next()?);
        Some((name.to_owned(), (stamp.to_owned(), lines)))
    }).collect())
}

/// A file of this app that an agent in that place has to read.
pub async fn hand_over(place: &Place, path: &Path) -> Result<String, String> {
    let Place::Ssh(_) = place else { return Ok(place.inside(&path.to_string_lossy())) };
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let output = place.shell(&format!("d=\"$HOME/.cache/all-in-one-code\"; umask 077; mkdir -p \"$d\" && cat > \"$d\"/{0} && printf %s \"$d\"/{0}", quote(&name)), &data, 60).await?;
    if output.code == 0 { Ok(String::from_utf8_lossy(&output.out).into_owned()) } else { Err(failure(&output).to_string()) }
}

// ---- For the interface ----

/// WSL distributions, and hosts from the user's own SSH configuration.
#[tauri::command]
pub async fn places() -> Value {
    let program = std::env::var_os("AIO_WSL").map_or_else(|| system("wsl.exe"), PathBuf::from);
    let mut command = Command::new(program);
    command.args(["-l", "-q"]).env("WSL_UTF8", "1").stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let listed = match tokio::time::timeout(Duration::from_secs(10), command.output()).await {
        Ok(Ok(output)) if output.status.success() => String::from_utf8_lossy(&output.stdout).replace('\0', ""),
        _ => String::new(),
    };
    let distros: Vec<_> = listed.lines().map(|l| l.trim_matches(['\u{feff}', '\r', ' '])).filter(|l| !l.is_empty() && !l.starts_with("docker-desktop")).collect();
    let config = std::env::var_os("AIO_SSH_CONFIG").map(PathBuf::from).or_else(|| Some(PathBuf::from(std::env::var_os("USERPROFILE")?).join(r".ssh\config")));
    let config = config.and_then(|path| std::fs::read_to_string(path).ok()).unwrap_or_default();
    json!({ "wsl": distros, "ssh": hosts(&config) })
}

/// Names after `Host`, without patterns.
fn hosts(config: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in config.lines() {
        let mut words = line.trim().split(|c: char| c.is_whitespace() || c == '=').filter(|w| !w.is_empty());
        if words.next().is_some_and(|key| key.eq_ignore_ascii_case("host")) {
            for name in words.map(|w| w.trim_matches('"')).take_while(|w| !w.starts_with('#')) {
                if !name.contains(['*', '?', '!']) && !out.iter().any(|known| known == name) {
                    out.push(name.to_owned());
                }
            }
        }
    }
    out
}

/// Folders inside `path`, or inside the home folder when it is only a place: `{ path, folders }`.
#[tauri::command]
pub async fn remote_folders(path: String) -> Result<Value, String> {
    let (place, inside) = parts(&path).ok_or("That is not a valid name.")?;
    let start = if inside == "/" && !path.ends_with(['\\', '/']) { "\"$HOME\"".to_owned() } else { quote(&inside) };
    let output = place.shell(&format!("cd {start} || exit 1; pwd; for d in */; do [ -d \"$d\" ] && printf '%s\\n' \"${{d%/}}\"; done | head -n 500"), &[], 45).await?;
    if output.code != 0 {
        return Err(failure(&output).to_string());
    }
    let text = String::from_utf8_lossy(&output.out).into_owned();
    let mut lines = text.lines();
    let here = place.outside(lines.next().unwrap_or("/"));
    Ok(json!({ "path": here, "folders": lines.collect::<Vec<_>>() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_paths_can_be_told_apart_and_translated() {
        let wsl = Place::of(r"\\wsl.localhost\Ubuntu-24.04\home\me\a b");
        assert_eq!((wsl.clone(), wsl.key().as_str()), (Place::Wsl("Ubuntu-24.04".into()), "wsl/Ubuntu-24.04"));
        assert_eq!(wsl.inside(r"\\wsl.localhost\Ubuntu-24.04\home\me\a b"), "/home/me/a b");
        assert_eq!(wsl.inside("//wsl$/Ubuntu-24.04"), "/");
        assert_eq!((wsl.inside(r"D:\x\y.md").as_str(), wsl.inside("/etc").as_str()), ("/mnt/d/x/y.md", "/etc"));
        assert_eq!(wsl.outside("/home/me"), PathBuf::from(r"\\wsl.localhost\Ubuntu-24.04\home\me"));
        let ssh = Place::of(r"\\ssh\me@server.example\srv\app");
        assert_eq!((ssh.clone(), ssh.inside(r"\\ssh\me@server.example\srv\app\x")), (Place::Ssh("me@server.example".into()), "/srv/app/x".into()));
        for local in [r"D:\project", r"\\server\share\x", r"\\ssh\-oProxyCommand=x\y", r"\\ssh\a b\c", "/home"] {
            assert_eq!(Place::of(local), Place::Here, "{local}");
        }
    }

    /// Needs a real Linux: `AIO_TEST_PLACE=\\\\wsl.localhost\\Ubuntu\\tmp cargo test elsewhere -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn elsewhere_works_like_here() {
        use crate::{git as commits, snapshot, workspace};
        let parent = std::env::var("AIO_TEST_PLACE").expect("AIO_TEST_PLACE");
        let cwd = PathBuf::from(format!(r"{parent}\aio-{}\a project", uuid::Uuid::new_v4().simple()));
        let place = Place::of(&cwd);
        let inside = quote(&place.inside(&cwd.to_string_lossy()));
        let sh = async |script: &str| {
            let output = place.shell(&format!("cd {inside} && {script}"), &[], 60).await.unwrap();
            assert_eq!(output.code, 0, "{script}: {}", String::from_utf8_lossy(&output.err));
            String::from_utf8_lossy(&output.out).into_owned()
        };
        place.shell(&format!("mkdir -p {inside}"), &[], 60).await.unwrap();
        assert_eq!(workspace::changes(cwd.clone()).await.unwrap(), Value::Null);
        sh("git init -q -b main; git config user.name t; git config user.email t@t; mkdir src; printf 'one\\ntwo\\n' > src/a.txt; printf x > 'é b.txt'; git add .; git commit -qm first").await;
        let start = std::time::Instant::now();
        let from = snapshot::turn_start(cwd.clone(), "s".into()).await.unwrap();
        sh("printf 'one\\nTWO\\n' > src/a.txt; printf 'n\\nm\\n' > new.txt; rm 'é b.txt'").await;

        let end = snapshot::turn_end(cwd.clone(), "s".into(), from.clone()).await.unwrap();
        assert_eq!(end["files"].as_array().unwrap().len(), 3, "{end}");
        let found = workspace::changes(cwd.clone()).await.unwrap();
        assert_eq!((&found["root"], &found["branch"], &found["added"], &found["removed"]), (&json!(cwd), &json!("main"), &json!(3), &json!(2)));
        let compared = workspace::compare(cwd.clone(), None, None).await.unwrap();
        assert_eq!(compared["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect::<Vec<_>>(), ["new.txt", "src/a.txt", "é b.txt"]);
        assert!(compared["files"][0]["added"] == 2 && compared["files"][1]["stamp"] != "0-0");
        let versions = workspace::file_versions(cwd.clone(), "src/a.txt".into(), None, None, None).await.unwrap();
        assert_eq!((&versions["before"], &versions["after"]), (&json!("one\ntwo\n"), &json!("one\nTWO\n")));
        assert_eq!(workspace::file_versions(cwd.clone(), "é b.txt".into(), None, None, None).await.unwrap()["after"], "");

        let file = cwd.join(r"src\a.txt");
        assert_eq!(workspace::read_text(file.clone()).await.unwrap().as_deref(), Some("one\nTWO\n"));
        assert_eq!(workspace::save_text(file.clone(), "edited $HOME 'x'\n".into(), Some("one\nTWO\n".into())).await, Ok(true));
        assert_eq!((sh("cat src/a.txt").await, workspace::save_text(file, "no".into(), Some("old".into())).await), ("edited $HOME 'x'\n".into(), Ok(false)));
        assert_eq!(workspace::save_text(cwd.join("made.txt"), "m".into(), None).await, Ok(true));
        assert!(workspace::list_files(cwd.clone()).await.unwrap().contains(&"src/a.txt".to_owned()));
        assert!(workspace::read_text(cwd.join("missing")).await.is_err());

        snapshot::turn_swap(cwd.clone(), "s".into(), end["to"].as_str().unwrap().into(), from, true).await.unwrap();
        assert_eq!((sh("cat src/a.txt 'é b.txt'").await, is_file(&cwd.join("new.txt")).await), ("one\ntwo\nx".into(), false));
        commits::git_commit(cwd.clone(), "Add it's $made".into(), vec!["made.txt".into()], None).await.unwrap();
        assert_eq!(sh("git show --name-only --format=%s HEAD").await, "Add it's $made\n\nmade.txt\n");
        let tree = commits::worktree_add(cwd.clone(), "New idea".into()).await.unwrap();
        assert!(is_file(&PathBuf::from(tree["path"].as_str().unwrap()).join("made.txt")).await, "{tree}");
        commits::worktree_remove(cwd.clone(), tree["root"].as_str().unwrap().into(), tree["branch"].as_str().unwrap().into()).await.unwrap();
        let listed = remote_folders(cwd.to_string_lossy().into_owned()).await.unwrap();
        assert_eq!((&listed["path"], &listed["folders"]), (&json!(cwd), &json!(["src"])));
        assert!(place.needs("no-such-program", "It").await.unwrap_err().contains("not installed"));
        println!("everything in {} ms", start.elapsed().as_millis());
        place.shell(&format!("rm -rf \"$(dirname {inside})\""), &[], 30).await.unwrap();
        close().await;
    }

    #[test]
    fn words_are_quoted_and_hosts_are_read() {
        assert_eq!((quote("a-b/c.d"), quote("it's $HOME"), quote("")), ("a-b/c.d".into(), r"'it'\''s $HOME'".into(), "''".into()));
        assert_eq!(hosts("Host a b *.x\n  HostName 1\nhost=\"c\" # note\nMatch host d\nHost a"), ["a", "b", "c"]);
    }
}
