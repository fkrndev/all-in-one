//! Runs the commands of Devin on this computer (ACP `terminal/*`), so that the app sees each of them with its output,
//! also those a subagent leaves running in the background, which Devin itself does not report.

use crate::{devserver, tied};
use acp::Client;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::sync::watch;

const M: &str = "cognition.ai/";
const LIMIT: usize = 4 * 1024 * 1024;
/// What the conversation shows of an output.
const SHOWN: usize = 60_000;
/// How many ended commands are remembered.
const KEEP: usize = 200;
/// Longer commands do not fit in a command line of Windows and go through a file.
const LONG: usize = 24_000;

type Exit = Option<Value>;

/// The step of the conversation a command belongs to.
#[derive(Clone)]
struct Call {
    session: String,
    id: String,
    command: String,
    /// Which subagent it belongs to, as Devin marked it.
    owner: Value,
    shell: Option<String>,
}

struct Shell {
    session: String,
    command: String,
    call: Option<Call>,
    out: Vec<u8>,
    limit: usize,
    cut: bool,
    pid: u32,
    exit: watch::Receiver<Exit>,
    killed: bool,
    released: bool,
    /// Its step is over while the command goes on, and Devin did not say so.
    left: bool,
}

#[derive(Default)]
struct Inner {
    next: u64,
    shells: HashMap<String, Shell>,
    calls: Vec<Call>,
}

#[derive(Clone, Default)]
pub struct Shells(Arc<Mutex<Inner>>);

/// Devin writes its commands for bash. Without Git for Windows it runs them itself, as before.
pub fn bash() -> Option<&'static PathBuf> {
    static FOUND: OnceLock<Option<PathBuf>> = OnceLock::new();
    FOUND
        .get_or_init(|| {
            if !cfg!(windows) {
                return Some("/bin/bash".into()).filter(|path: &PathBuf| path.exists());
            }
            let path = std::env::var_os("PATH").unwrap_or_default();
            let near = std::env::split_paths(&path).filter(|dir| dir.join("git.exe").exists()).filter_map(|dir| dir.parent().map(|root| root.join("bin/bash.exe")));
            let usual = ["ProgramFiles", "ProgramW6432", "LOCALAPPDATA"].iter().filter_map(std::env::var_os).flat_map(|root| [PathBuf::from(&root).join("Git/bin/bash.exe"), PathBuf::from(&root).join("Programs/Git/bin/bash.exe")]);
            near.chain(usual).find(|path| path.exists())
        })
        .as_ref()
}

/// The end of `bytes` as text, from a whole character on.
fn text(bytes: &[u8], most: usize) -> String {
    let mut from = bytes.len().saturating_sub(most);
    while from > 0 && from < bytes.len() && bytes[from] & 0b1100_0000 == 0b1000_0000 {
        from += 1;
    }
    String::from_utf8_lossy(&bytes[from..]).into_owned()
}

fn content(text: &str) -> Value {
    json!([{ "type": "content", "content": { "type": "text", "text": text } }])
}

impl Inner {
    /// The step that asked for `command`: the oldest one waiting with the same text, otherwise, when the user
    /// changed the command, the latest one waiting in that session.
    fn claim(&mut self, session: &str, command: &str, shell: &str) -> Option<Call> {
        let same = |call: &Call| call.shell.is_none() && call.command == command;
        let at = self.calls.iter().position(|call| same(call) && call.session == session)
            .or_else(|| self.calls.iter().position(same))
            .or_else(|| self.calls.iter().rposition(|call| call.shell.is_none() && call.session == session))?;
        self.calls[at].shell = Some(shell.to_owned());
        Some(self.calls[at].clone())
    }

    fn update(call: &Call, mut update: Value) -> Value {
        update["sessionUpdate"] = "tool_call_update".into();
        update["toolCallId"] = call.id.clone().into();
        if !call.owner.is_null() {
            update["_meta"][format!("{M}subagent_context")] = call.owner.clone();
        }
        json!({ "sessionId": call.session, "update": update })
    }

    /// The command goes on without the step that started it, so it becomes a background task.
    fn leave(&mut self, name: &str) -> Option<Value> {
        let shell = self.shells.get_mut(name).filter(|shell| shell.exit.borrow().is_none() && !shell.killed && !shell.released && !shell.left)?;
        shell.left = true;
        let meta = json!({ format!("{M}background"): true, format!("{M}backgroundShellId"): name, format!("{M}backgroundCommand"): shell.command });
        Some(Self::update(shell.call.as_ref()?, json!({ "status": "in_progress", "_meta": meta })))
    }

    fn fill(&mut self, params: &mut Value) -> Option<Value> {
        let session = params["sessionId"].as_str()?.to_owned();
        let update = &mut params["update"];
        let id = update["toolCallId"].as_str()?.to_owned();
        if update["sessionUpdate"] == "tool_call" {
            let command = update["rawInput"]["command"].as_str().filter(|_| update["kind"] == "execute" && !matches!(update["status"].as_str(), Some("completed" | "failed")))?;
            let owner = update["_meta"][format!("{M}subagent_context")].clone();
            let call = Call { session, id, command: command.to_owned(), owner, shell: None };
            self.calls.push(call);
            self.forget();
            return None;
        }
        let name = self.calls.iter().rev().find(|call| call.id == id && call.session == session)?.shell.clone()?;
        let shell = self.shells.get_mut(&name)?;
        if update["_meta"][format!("{M}backgroundShellId")] == name.as_str() {
            update["_meta"][format!("{M}backgroundCommand")] = shell.command.clone().into();
        }
        if !matches!(update["status"].as_str(), Some("completed" | "failed")) {
            return None;
        }
        let exit = shell.exit.borrow().clone();
        let Some(exit) = exit else { return self.leave(&name) };
        let code = exit["exitCode"].as_i64();
        let mut printed = text(&shell.out, SHOWN);
        if let Some(code) = code.filter(|code| *code != 0) {
            printed = format!("{}{}Exited with code {code}", printed.trim_end(), if printed.trim().is_empty() { "" } else { "\n" });
        }
        update["content"] = content(&printed);
        update["_meta"]["terminal_exit"] = json!({ "terminal_id": name, "exit_code": code, "signal": exit["signal"] });
        None
    }

    fn forget(&mut self) {
        while self.shells.len() > KEEP {
            let oldest = self.shells.iter().filter(|(_, shell)| shell.released && !shell.left).filter_map(|(id, _)| Some((id.strip_prefix("aio-")?.parse::<u64>().ok()?, id.clone()))).min();
            let Some((_, id)) = oldest else { break };
            self.shells.remove(&id);
        }
        let excess = self.calls.len().saturating_sub(4 * KEEP);
        self.calls.drain(..excess);
    }
}

impl Shells {
    /// Adds what Devin leaves out now that it does not run the commands: their output and exit code.
    /// Answers with more updates when a step or a subagent is over while its commands go on.
    pub fn complete(&self, params: &mut Value) -> Vec<Value> {
        let mut inner = self.0.lock().unwrap();
        // The steps of a subagent are not closed when it leaves something running; only its own end is reported.
        if let Some(agent) = params["update"]["_meta"][format!("{M}subagent_completed")]["agentId"].as_str() {
            let of = |shell: &Shell| shell.call.as_ref().is_some_and(|call| call.owner["parentAgentId"] == agent);
            let names: Vec<_> = inner.shells.iter().filter(|(_, shell)| of(shell)).map(|(name, _)| name.clone()).collect();
            return names.iter().filter_map(|name| inner.leave(name)).collect();
        }
        inner.fill(params).into_iter().collect()
    }

    /// Answers one `terminal/*` request.
    pub fn answer(&self, app: &AppHandle, client: Client, id: Value, method: &str, params: Value) {
        let session = params["sessionId"].as_str().unwrap_or_default().to_owned();
        if method == "terminal/create" {
            return client.reply(id, self.create(app, &session, &params).map(|name| json!({ "terminalId": name })));
        }
        let name = params["terminalId"].as_str().unwrap_or_default().to_owned();
        let mut inner = self.0.lock().unwrap();
        let Some(shell) = inner.shells.get_mut(&name).filter(|shell| shell.session == session && !shell.released) else {
            return client.reply(id, Err(format!("Unknown terminal: {name}")));
        };
        match method {
            "terminal/output" => {
                let mut answer = json!({ "output": text(&shell.out, shell.limit), "truncated": shell.cut });
                if let Some(exit) = shell.exit.borrow().clone() {
                    answer["exitStatus"] = exit;
                }
                client.reply(id, Ok(answer));
            }
            "terminal/wait_for_exit" => {
                let mut exit = shell.exit.clone();
                tauri::async_runtime::spawn(async move {
                    let ended = exit.wait_for(Option::is_some).await.map(|exit| exit.clone().unwrap_or_default());
                    client.reply(id, ended.map_err(|_| "The command was lost".into()));
                });
            }
            "terminal/kill" | "terminal/release" => {
                let over = shell.exit.borrow().is_some();
                shell.released = method == "terminal/release";
                let pid = shell.pid;
                if !over {
                    shell.killed = true;
                }
                drop(inner);
                tauri::async_runtime::spawn(async move {
                    if !over {
                        devserver::kill(pid, None).await;
                    }
                    client.reply(id, Ok(json!({})));
                });
            }
            _ => client.reply(id, Err(format!("{method} is not supported"))),
        }
    }

    fn create(&self, app: &AppHandle, session: &str, params: &Value) -> Result<String, String> {
        let command = params["command"].as_str().ok_or("There is no command")?;
        let args: Vec<_> = params["args"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let mut long = None;
        let mut process = if args.is_empty() {
            let mut process = tokio::process::Command::new(bash().ok_or("Git Bash was not found")?);
            // Windows programs write in the code page of their console, which is a hidden one of their own here.
            let source = format!("{}{command}", if cfg!(windows) { "chcp.com 65001 >/dev/null 2>&1\n" } else { "" });
            if source.len() > LONG {
                let path = std::env::temp_dir().join(format!("aio-command-{}.sh", uuid::Uuid::new_v4()));
                std::fs::write(&path, source).map_err(|e| e.to_string())?;
                process.arg(&path);
                long = Some(path);
            } else {
                process.args(["-c", &source]);
            }
            process
        } else {
            let mut process = tokio::process::Command::new(command);
            process.args(&args);
            process
        };
        if let Some(cwd) = params["cwd"].as_str() {
            process.current_dir(cwd);
        }
        for pair in params["env"].as_array().into_iter().flatten() {
            if let (Some(name), Some(value)) = (pair["name"].as_str(), pair["value"].as_str()) {
                process.env(name, value);
            }
        }
        #[cfg(windows)]
        process.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = process.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("Could not start the command: {e}"))?;
        tied::tie(&child);
        crate::machine::agent(&child, "devin");
        let (ended, exit) = watch::channel(None);
        let (out, err) = (child.stdout.take().expect("piped"), child.stderr.take().expect("piped"));
        let name = {
            let mut inner = self.0.lock().unwrap();
            inner.next += 1;
            let name = format!("aio-{}", inner.next);
            let call = inner.claim(session, command, &name);
            let limit = params["outputByteLimit"].as_u64().map_or(LIMIT, |limit| (limit as usize).min(LIMIT));
            let shell = Shell { session: session.to_owned(), command: command.to_owned(), call, out: Vec::new(), limit, cut: false, pid: child.id().unwrap_or_default(), exit, killed: false, released: false, left: false };
            inner.shells.insert(name.clone(), shell);
            inner.forget();
            name
        };
        let (this, app, key) = (self.clone(), app.clone(), name.clone());
        let reading = [tauri::async_runtime::spawn(self.clone().read(name.clone(), out)), tauri::async_runtime::spawn(self.clone().read(name.clone(), err))];
        let showing = tauri::async_runtime::spawn(self.clone().show(app.clone(), name.clone()));
        tauri::async_runtime::spawn(async move {
            let status = child.wait().await.ok();
            // A program it left running can hold the pipes open for ever.
            let _ = tokio::time::timeout(Duration::from_secs(1), async { for part in reading { let _ = part.await; } }).await;
            showing.abort();
            if let Some(path) = long {
                let _ = std::fs::remove_file(path);
            }
            let last = {
                let mut inner = this.0.lock().unwrap();
                let Some(shell) = inner.shells.get_mut(&key) else { return };
                let exit = if shell.killed { json!({ "exitCode": null, "signal": "SIGTERM" }) } else { json!({ "exitCode": status.and_then(|s| s.code()), "signal": null }) };
                let last = std::mem::take(&mut shell.left).then(|| shell.call.clone()).flatten().map(|call| {
                    let meta = json!({ "terminal_exit": { "terminal_id": key, "exit_code": exit["exitCode"], "signal": exit["signal"] } });
                    Inner::update(&call, json!({ "status": "completed", "content": content(&text(&shell.out, SHOWN)), "_meta": meta }))
                });
                ended.send_replace(Some(exit));
                last
            };
            if let Some(update) = last {
                let _ = app.emit("update", update);
            }
        });
        Ok(name)
    }

    async fn read(self, name: String, mut pipe: impl AsyncRead + Unpin) {
        let mut part = vec![0; 16 * 1024];
        while let Ok(n @ 1..) = pipe.read(&mut part).await {
            let mut inner = self.0.lock().unwrap();
            let Some(shell) = inner.shells.get_mut(&name) else { return };
            shell.out.extend_from_slice(&part[..n]);
            // Cut in larger pieces, because moving all bytes for each part would be slow.
            if shell.out.len() > shell.limit + shell.limit / 4 {
                let extra = shell.out.len() - shell.limit;
                shell.out.drain(..extra);
                shell.cut = true;
            }
        }
    }

    /// Shows the output while the command still runs.
    async fn show(self, app: AppHandle, name: String) {
        let mut seen = 0;
        loop {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            let update = {
                let inner = self.0.lock().unwrap();
                let Some(shell) = inner.shells.get(&name) else { return };
                let Some(call) = shell.call.as_ref().filter(|_| shell.out.len() != seen) else { continue };
                seen = shell.out.len();
                Inner::update(call, json!({ "status": "in_progress", "content": content(&text(&shell.out, 12_000)), "_meta": { format!("{M}terminalPreview"): true } }))
            };
            let _ = app.emit("update", update);
        }
    }

    /// Stops a command the user no longer wants. `false` when Devin runs it itself.
    pub async fn stop(&self, name: &str) -> bool {
        let pid = {
            let mut inner = self.0.lock().unwrap();
            let Some(shell) = inner.shells.get_mut(name) else { return false };
            if shell.exit.borrow().is_some() {
                return true;
            }
            shell.killed = true;
            shell.pid
        };
        devserver::kill(pid, None).await;
        true
    }

    /// Devin is gone, and nobody is left to look after its commands.
    pub fn stop_all(&self) {
        let pids: Vec<_> = self.0.lock().unwrap().shells.values_mut().filter(|shell| shell.exit.borrow().is_none()).map(|shell| { shell.killed = true; shell.pid }).collect();
        for pid in pids {
            tauri::async_runtime::spawn(devserver::kill(pid, None));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(id: &str, command: &str) -> Value {
        json!({ "sessionId": "s", "update": { "sessionUpdate": "tool_call", "toolCallId": id, "kind": "execute", "rawInput": { "command": command } } })
    }

    fn shell(inner: &mut Inner, name: &str, command: &str, out: &str, exit: Exit) {
        let call = inner.claim("s", command, name);
        inner.shells.insert(name.into(), Shell { session: "s".into(), command: command.into(), call, out: out.into(), limit: LIMIT, cut: false, pid: 0, exit: watch::channel(exit).1, killed: false, released: false, left: false });
    }

    #[test]
    fn a_step_gets_the_output_and_exit_code_of_its_command() {
        let shells = Shells::default();
        for (id, command) in [("a", "ls"), ("b", "ls"), ("c", "make")] {
            assert!(shells.complete(&mut call(id, command)).is_empty());
        }
        shell(&mut shells.0.lock().unwrap(), "aio-1", "ls", "one\n", Some(json!({ "exitCode": 0, "signal": null })));
        // The user changed this one, so its text is not found.
        shell(&mut shells.0.lock().unwrap(), "aio-2", "make test", "bad\n", Some(json!({ "exitCode": 2, "signal": null })));
        let done = |id: &str| json!({ "sessionId": "s", "update": { "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed" } });
        let (mut a, mut c) = (done("a"), done("c"));
        assert!(shells.complete(&mut a).is_empty() && shells.complete(&mut c).is_empty());
        assert_eq!(a["update"]["content"][0]["content"]["text"], "one\n");
        assert_eq!(c["update"]["content"][0]["content"]["text"], "bad\nExited with code 2");
        assert_eq!(c["update"]["_meta"]["terminal_exit"]["exit_code"], 2);
    }

    #[test]
    fn a_command_that_outlives_its_step_becomes_a_background_task() {
        let shells = Shells::default();
        let mut start = call("a", "npm run dev");
        start["update"]["_meta"] = json!({ "cognition.ai/subagent_context": { "parentAgentId": "x" } });
        shells.complete(&mut start);
        shell(&mut shells.0.lock().unwrap(), "aio-1", "npm run dev", "", None);
        let mut over = json!({ "sessionId": "s", "update": { "sessionUpdate": "tool_call_update", "toolCallId": "x", "status": "completed", "_meta": { "cognition.ai/subagent_completed": { "agentId": "x" } } } });
        let more = shells.complete(&mut over).remove(0);
        assert!(shells.complete(&mut over).is_empty(), "only told once");
        let meta = &more["update"]["_meta"];
        assert_eq!((&more["update"]["status"], &meta["cognition.ai/backgroundShellId"], &meta["cognition.ai/subagent_context"]["parentAgentId"]), (&json!("in_progress"), &json!("aio-1"), &json!("x")));
    }

    #[test]
    fn text_starts_at_a_whole_character() {
        assert_eq!(text("aé".as_bytes(), 1), "");
        assert_eq!(text("éa".as_bytes(), 2), "a");
        assert_eq!(text("abc".as_bytes(), 2), "bc");
    }
}
