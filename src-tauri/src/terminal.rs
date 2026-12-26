//! A real terminal (ConPTY on Windows) for the terminal panel.

use crate::place::Place;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, State};

/// The shell is held back when the interface falls this far behind, so that a flood of output does not fill the memory.
const MAX_BEHIND: usize = 1 << 20;

/// Bytes sent but not drawn yet; `None` means the terminal is closed.
type Behind = Arc<(Mutex<Option<usize>>, Condvar)>;

struct Terminal {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    behind: Behind,
}

#[derive(Default, Clone)]
pub struct Terminals {
    open: Arc<Mutex<HashMap<u32, Terminal>>>,
    next: Arc<AtomicU32>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

/// Some programs open others with Ctrl+C turned off, and that setting is inherited.
/// Without this, Ctrl+C in the terminal would stop nothing.
fn restore_ctrl_c() {
    #[cfg(windows)]
    {
        unsafe extern "system" {
            fn SetConsoleCtrlHandler(handler: *const std::ffi::c_void, add: i32) -> i32;
        }
        // SAFETY: an empty handler with `add = 0` only restores the default behavior of Ctrl+C.
        unsafe { SetConsoleCtrlHandler(std::ptr::null(), 0) };
    }
}

impl Terminals {
    fn start(
        &self,
        mut command: CommandBuilder,
        cwd: &Path,
        (cols, rows): (u16, u16),
        on_data: impl Fn(Vec<u8>) + Send + 'static,
        on_exit: impl FnOnce(u32, u32) + Send + 'static,
    ) -> Result<u32, String> {
        let text = |e: &dyn std::fmt::Display| format!("Could not open a terminal: {e}");
        restore_ctrl_c();
        command.cwd(cwd);
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| text(&e))?;
        let mut child = pair.slave.spawn_command(command).map_err(|e| text(&e))?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| text(&e))?;
        let writer = pair.master.take_writer().map_err(|e| text(&e))?;
        let behind: Behind = Arc::new((Mutex::new(Some(0)), Condvar::new()));
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.open.lock().unwrap().insert(
            id,
            Terminal { master: pair.master, writer: Arc::new(Mutex::new(writer)), killer: child.clone_killer(), behind: behind.clone() },
        );

        let reading = std::thread::spawn(move || {
            let mut buffer = vec![0; 1 << 16];
            while let Ok(n @ 1..) = reader.read(&mut buffer) {
                on_data(buffer[..n].to_vec());
                let (count, changed) = &*behind;
                let mut count = count.lock().unwrap();
                if let Some(count) = count.as_mut() {
                    *count += n;
                }
                // After closing, the remaining output is still read, so that ConPTY can finish.
                drop(changed.wait_while(count, |count| count.is_some_and(|n| n > MAX_BEHIND)).unwrap());
            }
        });
        let this = self.clone();
        std::thread::spawn(move || {
            let code = child.wait().map(|status| status.exit_code()).unwrap_or(1);
            this.release(id);
            let _ = reading.join();
            on_exit(id, code);
        });
        Ok(id)
    }

    /// Lets go of a terminal; ConPTY also stops programs still attached to it.
    fn release(&self, id: u32) {
        let terminal = self.open.lock().unwrap().remove(&id);
        if let Some(mut terminal) = terminal {
            *terminal.behind.0.lock().unwrap() = None;
            terminal.behind.1.notify_all();
            let _ = terminal.killer.kill();
        }
    }

    pub fn close_all(&self) {
        let ids: Vec<_> = self.open.lock().unwrap().keys().copied().collect();
        ids.into_iter().for_each(|id| self.release(id));
    }

    fn write(&self, id: u32, data: &str) -> Result<(), String> {
        // The lock on the list is released first, because writing can block when the program does not read.
        let writer = self.open.lock().unwrap().get(&id).map(|t| t.writer.clone());
        let Some(writer) = writer else { return Ok(()) };
        let mut writer = writer.lock().unwrap();
        writer.write_all(data.as_bytes()).and_then(|()| writer.flush()).map_err(|e| e.to_string())
    }

    fn drawn(&self, id: u32, bytes: usize) {
        if let Some(terminal) = self.open.lock().unwrap().get(&id) {
            if let Some(count) = terminal.behind.0.lock().unwrap().as_mut() {
                *count = count.saturating_sub(bytes);
            }
            terminal.behind.1.notify_all();
        }
    }
}

/// Run once when PowerShell starts, after the user's own profile. Windows PowerShell's default code page drops characters such as "✓", so it
/// is set to UTF-8. The rest tells the panel where commands begin and end, with the marks other terminals use too (OSC 133): `A` a prompt,
/// `C` a command begins, with its text in Base64, and `D` it ended, with its exit code. The user's own prompt stays as it is.
const START: &str = r"[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [Text.UTF8Encoding]::new($false);
$global:__aio = @{ prompt = $function:prompt; read = $null; last = -1 };
function global:prompt {
  $good = $global:?; $code = $global:LASTEXITCODE; $e = [char]27; $end = [char]7; $id = [int](Get-History -Count 1).Id; $out = '';
  if ($global:__aio.last -ge 0) { $out = if ($id -eq $global:__aio.last) { $e + ']133;D' + $end } else { $e + ']133;D;' + $(if ($good) { 0 } elseif ($code) { $code } else { 1 }) + $end } };
  $global:__aio.last = $id;
  if (-not $good) { Write-Error 'failed' -ErrorAction Ignore };
  $out + $e + ']133;A' + $end + (& $global:__aio.prompt)
};
if (-not (Test-Path Function:\PSConsoleHostReadLine)) { Import-Module PSReadLine -ErrorAction Ignore };
if (Test-Path Function:\PSConsoleHostReadLine) {
  $global:__aio.read = $function:PSConsoleHostReadLine;
  function global:PSConsoleHostReadLine {
    $line = & $global:__aio.read;
    [Console]::Write([char]27 + ']133;C;' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$line)) + [char]7);
    $line
  }
}";

/// PowerShell 7 when it is installed, otherwise the one that comes with Windows.
/// The same marks for bash, through variables it reads by itself. The user's own prompt stays as it is.
const BASH: [(&str, &str); 2] = [
    ("PROMPT_COMMAND", r#"__aio=$?; printf '\033]133;D;%s\007\033]133;A\007' "$__aio""#),
    ("PS0", r#"$(printf '\033]133;C;%s\007' "$(HISTTIMEFORMAT= history 1 | sed 's/^ *[0-9]* *//' | base64 -w0)")"#),
];

fn on_path(program: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|path| std::env::split_paths(&path).any(|dir| dir.join(program).is_file()))
}

/// The shells of this computer: `[id, name]`, the usual one first.
#[tauri::command(async)]
pub fn terminal_shells() -> Vec<(&'static str, &'static str)> {
    if !cfg!(windows) {
        return vec![("", "Shell")];
    }
    let mut all = Vec::new();
    if on_path("pwsh.exe") {
        all.push(("pwsh", "PowerShell 7"));
    }
    all.push(("powershell", "Windows PowerShell"));
    if crate::shells::bash().is_some() {
        all.push(("bash", "Git Bash"));
    }
    all.push(("cmd", "Command Prompt"));
    all
}

fn shell(kind: &str) -> CommandBuilder {
    if cfg!(windows) {
        if let Some(bash) = crate::shells::bash().filter(|_| kind == "bash") {
            let mut command = CommandBuilder::new(bash);
            command.args(["--login", "-i"]);
            BASH.iter().for_each(|(name, value)| command.env(name, value));
            // Otherwise its profile goes to the home folder.
            command.env("CHERE_INVOKING", "1");
            return command;
        }
        if kind == "cmd" {
            return CommandBuilder::new("cmd.exe");
        }
        let mut command = CommandBuilder::new(if kind != "powershell" && on_path("pwsh.exe") { "pwsh.exe" } else { "powershell.exe" });
        command.args(["-NoLogo", "-NoExit", "-Command", START]);
        command
    } else {
        CommandBuilder::new_default_prog()
    }
}

#[tauri::command(async)]
pub fn open_terminal(app: AppHandle, terminals: State<'_, Terminals>, cwd: String, cols: u16, rows: u16, shell_kind: Option<String>, output: Channel<InvokeResponseBody>) -> Result<u32, String> {
    let on_data = move |bytes| { let _ = output.send(InvokeResponseBody::Raw(bytes)); };
    let on_exit = move |id, code| { let _ = app.emit("terminal-exit", (id, code)); };
    let place = Place::of(&cwd);
    if place.remote() {
        let (program, args) = place.terminal(&cwd);
        let mut command = CommandBuilder::new(program);
        command.args(args);
        return terminals.start(command, &std::env::temp_dir(), (cols, rows), on_data, on_exit);
    }
    terminals.start(shell(shell_kind.as_deref().unwrap_or_default()), Path::new(&cwd), (cols, rows), on_data, on_exit)
}

#[tauri::command(async)]
pub fn write_terminal(terminals: State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
    terminals.write(id, &data)
}

#[tauri::command(async)]
pub fn terminal_drawn(terminals: State<'_, Terminals>, id: u32, bytes: usize) {
    terminals.drawn(id, bytes);
}

#[tauri::command(async)]
pub fn resize_terminal(terminals: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    match terminals.open.lock().unwrap().get(&id) {
        Some(terminal) => terminal.master.resize(size(cols, rows)).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command(async)]
pub fn close_terminal(terminals: State<'_, Terminals>, id: u32) {
    terminals.release(id);
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    const WAIT: Duration = Duration::from_secs(15);

    fn run(terminals: &Terminals, args: &[&str]) -> (u32, mpsc::Receiver<Vec<u8>>, mpsc::Receiver<u32>) {
        let (data, output) = mpsc::channel();
        let (done, exit) = mpsc::channel();
        let mut command = CommandBuilder::new("cmd.exe");
        command.args(args);
        let id = terminals
            .start(command, &std::env::temp_dir(), (80, 24), move |d| { let _ = data.send(d); }, move |_, code| { let _ = done.send(code); })
            .unwrap();
        // ConPTY first asks for the cursor position; in the app xterm.js answers that.
        terminals.write(id, "\x1b[1;1R").unwrap();
        (id, output, exit)
    }

    #[test]
    fn output_and_exit_code_arrive() {
        let terminals = Terminals::default();
        let (_, output, exit) = run(&terminals, &["/c", "echo hello-world& exit 7"]);
        assert_eq!(exit.recv_timeout(WAIT), Ok(7));
        let text: Vec<u8> = output.try_iter().flatten().collect();
        assert!(String::from_utf8_lossy(&text).contains("hello-world"));
        assert!(terminals.open.lock().unwrap().is_empty());
    }

    #[test]
    fn typing_reaches_the_shell_and_closing_ends_it() {
        let terminals = Terminals::default();
        let (id, output, exit) = run(&terminals, &["/q"]);
        terminals.write(id, "set /a 40+2\r").unwrap();
        let mut text = String::new();
        while !text.contains("42") {
            text += &String::from_utf8_lossy(&output.recv_timeout(WAIT).expect("no output"));
        }
        terminals.close_all();
        assert!(exit.recv_timeout(WAIT).is_ok());
    }

    #[test]
    fn ctrl_c_stops_a_program() {
        let terminals = Terminals::default();
        let (id, output, exit) = run(&terminals, &["/q", "/c", "ping -t 127.0.0.1"]);
        assert!(output.recv_timeout(WAIT).is_ok());
        std::thread::sleep(Duration::from_secs(2));
        terminals.write(id, "\x03").unwrap();
        assert!(exit.recv_timeout(WAIT).is_ok());
    }

    #[test]
    fn a_flood_waits_for_the_screen() {
        let terminals = Terminals::default();
        let (id, output, exit) = run(&terminals, &["/q", "/c", "for /l %i in (1,1,60000) do @echo 0123456789012345678901234567890123456789012345678901234567890123456789"]);
        let mut total = 0;
        while let Ok(data) = output.recv_timeout(Duration::from_secs(3)) {
            total += data.len();
        }
        assert!((MAX_BEHIND..MAX_BEHIND + (1 << 17)).contains(&total), "{total}");
        assert!(exit.try_recv().is_err());
        terminals.drawn(id, total);
        assert!(output.recv_timeout(WAIT).is_ok());
        terminals.close_all();
        assert!(exit.recv_timeout(WAIT).is_ok());
    }
}
