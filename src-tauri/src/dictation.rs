//! Dictation: the installed Google Chrome runs without a window, with its own profile, to open one page
//! of this app that uses the Web Speech API. Chrome sends the sound to Google and returns the text.
//! The page is only served to this computer, at a random address that changes with every dictation.

use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, mpsc, watch};
use tokio::task::JoinHandle;

const PAGE: &str = include_str!("dictation.html");
const CALL_PAGE: &str = include_str!("call.html");
const NOTE_PAGE: &str = include_str!("note.html");
/// The page has to open the microphone within this time.
const START: Duration = Duration::from_secs(20);
/// Time for the last words after it was asked to stop.
const LAST_WORDS: Duration = Duration::from_secs(4);
/// The page asks again this often, so it soon knows when the app is gone.
const POLL: Duration = Duration::from_secs(10);
const MAX_REQUEST: usize = 256 * 1024;

struct Running {
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

#[derive(Default)]
pub struct Dictation(Mutex<Option<Running>>);

/// Call transcripts: separate from dictation, so both can be used at once.
#[derive(Default)]
pub struct Call(pub Dictation);

/// Voice messages that are written down, one at a time.
#[derive(Default)]
pub struct Notes(pub Dictation, Mutex<()>);

/// Open a selected device only after the dictation page requests the track.
enum Audio {
    Stream(mpsc::UnboundedReceiver<Vec<u8>>),
    Device(String),
}
type Sound = std::sync::Arc<std::sync::Mutex<Option<Audio>>>;

impl Dictation {
    async fn finish(&self) {
        if let Some(running) = self.0.lock().await.as_ref() {
            let _ = running.stop.send(true);
        }
    }

    pub async fn keep(&self, stop: watch::Sender<bool>, task: JoinHandle<()>) {
        *self.0.lock().await = Some(Running { stop, task });
    }

    /// Stops at once; the process dies with the task that owns it.
    pub async fn close(&self) {
        if let Some(running) = self.0.lock().await.take() {
            running.task.abort();
            let _ = running.task.await;
        }
    }
}

fn chrome() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("AIO_CHROME") {
        return Some(path.into());
    }
    ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|dir| PathBuf::from(dir).join(r"Google\Chrome\Application\chrome.exe"))
        .find(|path| path.is_file())
}

/// Starts listening. `output` receives `{listening}`, `{text, interim}`, `{error}`, and always ends with `{ended}`.
#[tauri::command]
pub async fn start_dictation(app: AppHandle, dictation: State<'_, Dictation>, lang: String, source: Option<String>, output: Channel<Value>) -> Result<(), String> {
    let audio = source.filter(|id| !id.is_empty()).map(Audio::Device);
    let page = PAGE.replace("{{selected}}", &audio.is_some().to_string());
    start(&app, &dictation, "dictation", &page, &lang, audio, move |message| output.send(message).is_ok()).await
}

/// Writes down what is said in a call. `output` receives `{who, line}`, `{who, interim}`, and the same news as dictation.
#[tauri::command]
pub async fn start_call(app: AppHandle, call: State<'_, Call>, lang: String, microphone: bool, output: Channel<Value>) -> Result<(), String> {
    let (tx, rx) = mpsc::unbounded_channel();
    let page = CALL_PAGE.replace("{{microphone}}", &microphone.to_string());
    start(&app, &call.0, "call", &page, &lang, Some(Audio::Stream(rx)), move |message| output.send(message).is_ok()).await?;
    crate::loopback::capture(tx);
    Ok(())
}

#[tauri::command]
pub async fn stop_call(call: State<'_, Call>) -> Result<(), String> {
    call.0.finish().await;
    Ok(())
}

/// The words of a voice message, given as 16 kHz PCM in Base64. `local` leaves it on this computer; otherwise Chrome sends it to Google.
#[tauri::command]
pub async fn write_down(app: AppHandle, notes: State<'_, Notes>, speech: State<'_, crate::local_speech::Speech>, sound: String, lang: String, local: bool) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(sound).map_err(|e| e.to_string())?;
    if local {
        let samples: Vec<i16> = bytes.chunks_exact(2).map(|x| i16::from_le_bytes([x[0], x[1]])).collect();
        return speech.whole(&app, &samples).await;
    }
    let _alone = notes.1.lock().await;
    let length = Duration::from_millis(bytes.len() as u64 / 32);
    let (tx, rx) = mpsc::unbounded_channel();
    bytes.chunks(64 * 1024).for_each(|part| drop(tx.send(part.to_vec())));
    drop(tx);
    let (tell, mut news) = mpsc::unbounded_channel();
    start(&app, &notes.0, "voice-notes", NOTE_PAGE, &lang, Some(Audio::Stream(rx)), move |message| tell.send(message).is_ok()).await?;
    let mut lines = Vec::new();
    let read = async {
        while let Some(message) = news.recv().await {
            if let Some(line) = message["line"].as_str() {
                lines.push(line.to_owned());
            }
            if let Some(error) = message["error"].as_str() {
                return Err(match error {
                    "network" => "Google could not be reached.".to_owned(),
                    "old-chrome" => "Your Google Chrome is too old for this. Update it.".to_owned(),
                    other => format!("Google Chrome could not write it down ({other})."),
                } + " You can also choose “This computer” in Settings → Voice.");
            }
            if message["ended"] == true {
                break;
            }
        }
        Ok(())
    };
    let result = tokio::time::timeout(length + Duration::from_secs(45), read).await;
    notes.0.close().await;
    match result {
        Ok(Err(e)) if lines.is_empty() => Err(e),
        Err(_) if lines.is_empty() => Err("Google Chrome took too long to write it down.".into()),
        _ => Ok(lines.join(" ")),
    }
}

/// Saves the transcript in the app's data folder, and returns its path.
#[tauri::command]
pub fn save_transcript(app: AppHandle, name: String, text: String) -> Result<PathBuf, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || " -.".contains(c)) || name.contains("..") {
        return Err("Unknown name".into());
    }
    let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("transcripts");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = folder.join(format!("{name}.md"));
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path)
}

#[tauri::command]
pub fn delete_transcript(app: AppHandle, name: String) -> Result<(), String> {
    let path = save_transcript(app, name, String::new())?;
    std::fs::remove_file(path).map_err(|e| e.to_string())
}

async fn start(app: &AppHandle, dictation: &Dictation, folder: &str, page: &str, lang: &str, sound: Option<Audio>, mut output: impl FnMut(Value) -> bool + Send + 'static) -> Result<(), String> {
    if lang.is_empty() || !lang.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("Unknown language: {lang}"));
    }
    let program = chrome().ok_or("Dictation needs Google Chrome. Install it, then try again.")?;
    dictation.close().await;
    let profile = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join(folder);
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let key = uuid::Uuid::new_v4().simple().to_string();
    let child = launch(&program, &profile, &format!("http://127.0.0.1:{port}/{key}/"))?;
    let (stop, stopped) = watch::channel(false);
    let page = page.replace("{{lang}}", lang).replace("/* PCM stream */", include_str!("stream.js"));
    let sound = Sound::new(std::sync::Mutex::new(sound));
    let task = tokio::spawn(async move {
        // Held until the end: when this task is over, Chrome and its microphone stop too.
        let _child = child;
        listen(listener, key, page, sound, stopped, &mut output).await;
        output(json!({ "ended": true }));
    });
    *dictation.0.lock().await = Some(Running { stop, task });
    Ok(())
}

/// Done speaking. The last text still arrives before `{ended}`.
#[tauri::command]
pub async fn stop_dictation(dictation: State<'_, Dictation>) -> Result<(), String> {
    dictation.finish().await;
    Ok(())
}

fn launch(program: &Path, profile: &Path, url: &str) -> Result<tokio::process::Child, String> {
    let mut command = tokio::process::Command::new(program);
    command
        .arg("--autoplay-policy=no-user-gesture-required")
        .args(["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--mute-audio"])
        // The question about the microphone cannot appear without a window. The user agreed in the app, and this profile
        // only ever opens the page above.
        .arg("--use-fake-ui-for-media-stream")
        .arg(format!("--user-data-dir={}", profile.display()));
    // For tests: sound from a file instead of the microphone.
    if let Ok(extra) = std::env::var("AIO_CHROME_ARGS") {
        command.args(extra.split('|').filter(|arg| !arg.is_empty()));
    }
    command.arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    command.spawn().map_err(|e| format!("Could not start Google Chrome: {e}"))
}

/// Serves the dictation page until it is done, stopped, or silent.
async fn listen(listener: TcpListener, key: String, page: String, sound: Sound, mut stopped: watch::Receiver<bool>, mut tell: impl FnMut(Value) -> bool) {
    let (said, mut hear) = mpsc::unbounded_channel();
    let (mut started, mut stopping) = (false, false);
    let deadline = tokio::time::sleep(START);
    tokio::pin!(deadline);
    loop {
        tokio::select! {
            Ok((stream, _)) = listener.accept() => {
                tokio::spawn(serve(stream, key.clone(), page.clone(), sound.clone(), stopped.clone(), said.clone()));
            }
            Some(message) = hear.recv() => {
                let message: Value = message;
                if message["ended"] == true {
                    return;
                }
                started |= message["listening"] == true;
                if !tell(message) {
                    return;
                }
            }
            Ok(()) = stopped.changed(), if !stopping => {
                stopping = true;
                deadline.as_mut().reset(tokio::time::Instant::now() + LAST_WORDS);
            }
            () = &mut deadline, if stopping || !started => {
                if !stopping {
                    tell(json!({ "error": "start" }));
                }
                return;
            }
        }
    }
}

async fn serve(mut stream: TcpStream, key: String, page: String, sound: Sound, mut stopped: watch::Receiver<bool>, said: mpsc::UnboundedSender<Value>) {
    let Some((request, body)) = read(&mut stream).await else { return };
    if request.starts_with(&format!("GET /{key}/sound ")) {
        let Some(audio) = sound.lock().unwrap().take() else { return };
        let (trouble, mut troubles) = mpsc::unbounded_channel();
        let mut sound = match audio {
            Audio::Stream(rx) => rx,
            Audio::Device(source) => {
                let (tx, rx) = mpsc::unbounded_channel();
                crate::loopback::record(tx, trouble, source);
                rx
            }
        };
        let head = "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        if stream.write_all(head.as_bytes()).await.is_err() {
            return;
        }
        loop {
            tokio::select! {
                biased;
                () = async { let _ = stopped.wait_for(|stop| *stop).await; } => return,
                Some(error) = troubles.recv() => {
                    let _ = said.send(json!({ "error": error }));
                    let _ = said.send(json!({ "ended": true }));
                    return;
                }
                part = sound.recv() => {
                    let Some(part) = part else { return };
                    if stream.write_all(&part).await.is_err() {
                        return;
                    }
                }
            }
        }
    }
    let (status, kind, reply) = match request.strip_prefix(&format!("GET /{key}/")).map(|rest| ("GET", rest)).or_else(|| request.strip_prefix(&format!("POST /{key}/")).map(|rest| ("POST", rest))) {
        Some(("GET", rest)) if rest.starts_with(' ') => ("200 OK", "text/html; charset=utf-8", page),
        Some(("GET", rest)) if rest.starts_with("stop ") => {
            let _ = tokio::time::timeout(POLL, stopped.wait_for(|stop| *stop)).await;
            let answer = if *stopped.borrow() { "stop" } else { "go" };
            ("200 OK", "text/plain", answer.to_owned())
        }
        Some(("POST", rest)) if rest.starts_with("say ") => {
            if let Ok(message) = serde_json::from_slice(&body) {
                let _ = said.send(message);
            }
            ("204 No Content", "text/plain", String::new())
        }
        _ => ("404 Not Found", "text/plain", String::new()),
    };
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", reply.len());
    let _ = stream.write_all(format!("{head}{reply}").as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// The first line of the request, and its body.
async fn read(stream: &mut TcpStream) -> Option<(String, Vec<u8>)> {
    let mut data = Vec::new();
    let mut chunk = [0; 8192];
    loop {
        if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&data[..end]).into_owned();
            let length = head.lines().filter_map(|line| line.split_once(':')).find(|(name, _)| name.eq_ignore_ascii_case("content-length")).and_then(|(_, value)| value.trim().parse().ok()).unwrap_or(0);
            if data.len() >= end + 4 + length {
                return Some((head.lines().next()?.to_owned(), data[end + 4..end + 4 + length].to_vec()));
            }
        }
        let count = stream.read(&mut chunk).await.ok().filter(|count| *count > 0)?;
        data.extend_from_slice(&chunk[..count]);
        if data.len() > MAX_REQUEST {
            return None;
        }
    }
}

/// Whether Windows keeps the microphone from desktop programs. It only looks: that choice stays with the user.
#[tauri::command]
pub fn microphone_blocked() -> bool {
    if let Some(file) = std::env::var_os("AIO_MICROPHONE") {
        return std::fs::read_to_string(file).is_ok_and(|text| text.starts_with("Deny"));
    }
    #[cfg(windows)]
    {
        const STORE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
        let denied = |root: &windows_registry::Key, path: &str| root.open(path).and_then(|key| key.get_string("Value")).is_ok_and(|value| value == "Deny");
        denied(windows_registry::LOCAL_MACHINE, STORE) || denied(windows_registry::CURRENT_USER, STORE) || denied(windows_registry::CURRENT_USER, &format!(r"{STORE}\NonPackaged"))
    }
    #[cfg(not(windows))]
    false
}

/// The page in Windows Settings with the switch.
#[tauri::command]
pub fn open_microphone_settings(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if let Some(file) = std::env::var_os("AIO_MICROPHONE") {
        return std::fs::write(file, "Deny, opened").map_err(|e| e.to_string());
    }
    app.opener().open_url("ms-settings:privacy-microphone", None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as Plain};

    async fn ask(port: u16, request: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut reply = String::new();
        stream.read_to_string(&mut reply).await.unwrap();
        reply
    }

    fn post(path: &str, body: &str) -> String {
        format!("POST {path} HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n{body}", body.len())
    }

    #[tokio::test]
    async fn only_the_page_with_the_key_is_heard_and_last_words_arrive() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (stop, stopped) = watch::channel(false);
        let (play, played) = mpsc::unbounded_channel();
        let sound = Sound::new(Plain::new(Some(Audio::Stream(played))));
        let heard = Arc::new(Plain::new(Vec::new()));
        let copy = heard.clone();
        let task = tokio::spawn(listen(listener, "k1".into(), "page".into(), sound, stopped, move |m| { copy.lock().unwrap().push(m); true }));

        assert!(ask(port, "GET /k1/ HTTP/1.1\r\n\r\n").await.ends_with("page"));
        play.send(b"sound".to_vec()).unwrap();
        drop(play);
        assert!(ask(port, "GET /other/sound HTTP/1.1\r\n\r\n").await.starts_with("HTTP/1.1 404"));
        assert!(ask(port, "GET /k1/sound HTTP/1.1\r\n\r\n").await.ends_with("sound"));
        assert!(ask(port, &post("/wrong/say", r#"{"text":"intruder"}"#)).await.starts_with("HTTP/1.1 404"));
        ask(port, &post("/k1/say", r#"{"listening":true}"#)).await;
        let waiting = tokio::spawn(async move { ask(port, "GET /k1/stop HTTP/1.1\r\n\r\n").await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        stop.send(true).unwrap();
        assert!(waiting.await.unwrap().ends_with("stop"));
        ask(port, &post("/k1/say", r#"{"text":"word last é"}"#)).await;
        ask(port, &post("/k1/say", r#"{"ended":true}"#)).await;
        tokio::time::timeout(Duration::from_secs(2), task).await.unwrap().unwrap();
        assert_eq!(*heard.lock().unwrap(), [json!({ "listening": true }), json!({ "text": "word last é" })]);
    }
}
