//! Dikte: Google Chrome yang terpasang dijalankan tanpa jendela, dengan profil sendiri, untuk membuka satu halaman
//! milik aplikasi yang memakai Web Speech API. Chrome mengirim suaranya ke Google dan mengembalikan teksnya.
//! Halamannya dilayani dari komputer ini saja, dengan alamat acak yang berganti setiap kali dikte.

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
/// Halamannya harus membuka mikrofon dalam waktu ini.
const START: Duration = Duration::from_secs(20);
/// Setelah diminta berhenti, waktu untuk kata-kata terakhir.
const LAST_WORDS: Duration = Duration::from_secs(4);
/// Halaman bertanya lagi secepat ini, jadi ia segera tahu kalau aplikasinya sudah tidak ada.
const POLL: Duration = Duration::from_secs(10);
const MAX_REQUEST: usize = 256 * 1024;

struct Running {
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

#[derive(Default)]
pub struct Dictation(Mutex<Option<Running>>);

/// Transkrip panggilan: terpisah dari dikte, supaya keduanya bisa dipakai bersamaan.
#[derive(Default)]
pub struct Call(pub Dictation);

/// Suara komputer untuk halamannya, diambil sekali oleh permintaan pertama.
type Sound = std::sync::Arc<std::sync::Mutex<Option<mpsc::UnboundedReceiver<Vec<u8>>>>>;

impl Dictation {
    async fn finish(&self) {
        if let Some(running) = self.0.lock().await.as_ref() {
            let _ = running.stop.send(true);
        }
    }

    /// Menghentikan seketika; prosesnya ikut mati karena dimiliki tugas ini.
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

/// Mulai mendengarkan. `output` menerima `{listening}`, `{text, interim}`, `{error}`, dan selalu ditutup dengan `{ended}`.
#[tauri::command]
pub async fn start_dictation(app: AppHandle, dictation: State<'_, Dictation>, lang: String, output: Channel<Value>) -> Result<(), String> {
    start(&app, &dictation, "dictation", PAGE, &lang, None, output).await
}

/// Menulis ucapan di sebuah panggilan. `output` menerima `{who, line}`, `{who, interim}`, dan kabar yang sama seperti dikte.
#[tauri::command]
pub async fn start_call(app: AppHandle, call: State<'_, Call>, lang: String, microphone: bool, output: Channel<Value>) -> Result<(), String> {
    let (tx, rx) = mpsc::unbounded_channel();
    let page = CALL_PAGE.replace("{{microphone}}", &microphone.to_string());
    start(&app, &call.0, "call", &page, &lang, Some(rx), output).await?;
    crate::loopback::capture(tx);
    Ok(())
}

#[tauri::command]
pub async fn stop_call(call: State<'_, Call>) -> Result<(), String> {
    call.0.finish().await;
    Ok(())
}

/// Menyimpan transkrip di folder data aplikasi, dan mengembalikan lokasinya.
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

async fn start(app: &AppHandle, dictation: &Dictation, folder: &str, page: &str, lang: &str, sound: Option<mpsc::UnboundedReceiver<Vec<u8>>>, output: Channel<Value>) -> Result<(), String> {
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
    let page = page.replace("{{lang}}", lang);
    let sound = Sound::new(std::sync::Mutex::new(sound));
    let task = tokio::spawn(async move {
        // Dipegang sampai selesai: begitu tugas ini berakhir, Chrome dan mikrofonnya ikut berhenti.
        let _child = child;
        listen(listener, key, page, sound, stopped, |message| output.send(message).is_ok()).await;
        let _ = output.send(json!({ "ended": true }));
    });
    *dictation.0.lock().await = Some(Running { stop, task });
    Ok(())
}

/// Selesai bicara. Teks terakhir masih dikirim sebelum `{ended}`.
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
        // Pertanyaan izin mikrofon tidak bisa tampil tanpa jendela. Pengguna sudah menyetujuinya di aplikasi, dan profil ini
        // hanya pernah membuka halaman di atas.
        .arg("--use-fake-ui-for-media-stream")
        .arg(format!("--user-data-dir={}", profile.display()));
    // Untuk tes: suara dari berkas sebagai ganti mikrofon.
    if let Ok(extra) = std::env::var("AIO_CHROME_ARGS") {
        command.args(extra.split('|').filter(|arg| !arg.is_empty()));
    }
    command.arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    command.spawn().map_err(|e| format!("Could not start Google Chrome: {e}"))
}

/// Melayani halaman dikte sampai selesai, dihentikan, atau tidak ada kabar.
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
        let Some(mut sound) = sound.lock().unwrap().take() else { return };
        let head = "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        if stream.write_all(head.as_bytes()).await.is_err() {
            return;
        }
        loop {
            tokio::select! {
                part = sound.recv() => {
                    let Some(part) = part else { return };
                    if stream.write_all(&part).await.is_err() {
                        return;
                    }
                }
                () = async { let _ = stopped.wait_for(|stop| *stop).await; } => return,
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

/// Baris pertama permintaan dan isinya.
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
        let sound = Sound::new(Plain::new(Some(played)));
        let heard = Arc::new(Plain::new(Vec::new()));
        let copy = heard.clone();
        let task = tokio::spawn(listen(listener, "k1".into(), "halaman".into(), sound, stopped, move |m| { copy.lock().unwrap().push(m); true }));

        assert!(ask(port, "GET /k1/ HTTP/1.1\r\n\r\n").await.ends_with("halaman"));
        play.send(b"suara".to_vec()).unwrap();
        drop(play);
        assert!(ask(port, "GET /lain/sound HTTP/1.1\r\n\r\n").await.starts_with("HTTP/1.1 404"));
        assert!(ask(port, "GET /k1/sound HTTP/1.1\r\n\r\n").await.ends_with("suara"));
        assert!(ask(port, &post("/salah/say", r#"{"text":"penyusup"}"#)).await.starts_with("HTTP/1.1 404"));
        ask(port, &post("/k1/say", r#"{"listening":true}"#)).await;
        let waiting = tokio::spawn(async move { ask(port, "GET /k1/stop HTTP/1.1\r\n\r\n").await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        stop.send(true).unwrap();
        assert!(waiting.await.unwrap().ends_with("stop"));
        ask(port, &post("/k1/say", r#"{"text":"kata terakhir é"}"#)).await;
        ask(port, &post("/k1/say", r#"{"ended":true}"#)).await;
        tokio::time::timeout(Duration::from_secs(2), task).await.unwrap().unwrap();
        assert_eq!(*heard.lock().unwrap(), [json!({ "listening": true }), json!({ "text": "kata terakhir é" })]);
    }
}
