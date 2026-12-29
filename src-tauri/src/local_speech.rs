//! Dictation without the internet: whisper.cpp runs on this computer as a small server that only this app can reach, and gets what
//! was said piece by piece, cut where the speaker pauses. The voice is never written to a file and never leaves the computer.

use crate::dictation::Dictation;
use crate::download::{self, Archive};
use crate::{loopback, tied};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::Child;
use tokio::sync::{mpsc, watch};

const PROGRAM: Archive = Archive {
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5130/whisper-bin-x64.zip",
    name: "whisper-bin-x64.zip",
    checksum: "f9ec6c52a2e949b62ab51fa21d0d497958f9e41c3010c157c4e42932d5316f3c",
    members: &[],
};
const MODEL: &str = "ggml-small-q8_0.bin";
const MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q8_0.bin";
const MODEL_SUM: &str = "49c8fb02b65e6049d5fa6c04f81f53b867b5ec9540406812c643f177317f779f";
const MODEL_SIZE: u64 = 264_464_607;
/// The model takes almost 1 GB of memory, so it is let go of when nobody has dictated for this long.
const IDLE: Duration = Duration::from_secs(120);
/// Nobody speaks: the microphone is turned off, as with the other recognizer.
const SILENCE: Duration = Duration::from_secs(30);

/// Samples in 30 ms.
const FRAME: usize = loopback::RATE as usize * 30 / 1000;
const SECOND: usize = loopback::RATE as usize;

struct Engine {
    child: Child,
    port: u16,
    key: String,
    used: Instant,
}

#[derive(Default)]
struct Inner {
    engine: tokio::sync::Mutex<Option<Engine>>,
    /// Whether it is being downloaded, and why that failed the last time.
    fetching: Mutex<(bool, Option<String>)>,
}

#[derive(Clone, Default)]
pub struct Speech(Arc<Inner>);

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("tools").join("whisper-b5130"))
}

/// The program and its model, once both are there. `AIO_SPEECH` is a stand-in for tests, which needs no model.
fn parts(app: &AppHandle) -> Option<(PathBuf, PathBuf)> {
    if let Some(program) = std::env::var_os("AIO_SPEECH") {
        return Some((program.into(), MODEL.into()));
    }
    let folder = folder(app).ok()?;
    let found = (folder.join("program/Release/whisper-server.exe"), folder.join(MODEL));
    (found.0.is_file() && found.1.is_file()).then_some(found)
}

/// `{ ready, fetching, percent, error }`.
#[tauri::command]
pub fn speech_status(app: AppHandle, speech: State<'_, Speech>) -> Result<Value, String> {
    let (fetching, error) = speech.0.fetching.lock().unwrap().clone();
    let size = std::fs::metadata(folder(&app)?.join(MODEL).with_extension("part")).map_or(0, |about| about.len());
    Ok(json!({ "ready": parts(&app).is_some(), "fetching": fetching, "percent": (size * 100 / MODEL_SIZE).min(99), "error": error }))
}

/// Downloads the program (8 MB) and the model (252 MB), after the user asked for it.
#[tauri::command]
pub async fn speech_download(app: AppHandle, speech: State<'_, Speech>) -> Result<(), String> {
    {
        let mut fetching = speech.0.fetching.lock().unwrap();
        if fetching.0 {
            return Ok(());
        }
        *fetching = (true, None);
    }
    let result = async {
        let folder = folder(&app)?;
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        if !folder.join("program").is_dir() {
            download::install(&PROGRAM, &folder.join("program")).await?;
        }
        if !folder.join(MODEL).is_file() {
            download::file(MODEL_URL, MODEL_SUM, &folder.join(MODEL)).await?;
        }
        Ok::<_, String>(())
    }
    .await;
    *speech.0.fetching.lock().unwrap() = (false, result.as_ref().err().cloned());
    result
}

#[tauri::command]
pub async fn speech_remove(app: AppHandle, speech: State<'_, Speech>) -> Result<(), String> {
    if speech.0.fetching.lock().unwrap().0 {
        return Err("Wait until the download is done.".into());
    }
    speech.close().await;
    let folder = folder(&app)?;
    if folder.is_dir() { std::fs::remove_dir_all(folder).map_err(|e| format!("It could not be deleted: {e}")) } else { Ok(()) }
}

/// Whisper's name for a language of the interface.
fn language(lang: &str) -> &str {
    match lang.split('-').next().unwrap_or_default() {
        "jv" => "jw",
        "cmn" => "zh",
        other => other,
    }
}

impl Speech {
    pub async fn close(&self) {
        if let Some(mut engine) = self.0.engine.lock().await.take() {
            let _ = engine.child.kill().await;
        }
    }

    /// The address of the running server; it is started when there is none.
    async fn engine(&self, app: &AppHandle) -> Result<(u16, String), String> {
        let mut engine = self.0.engine.lock().await;
        if let Some(running) = engine.as_mut() {
            if matches!(running.child.try_wait(), Ok(None)) {
                running.used = Instant::now();
                return Ok((running.port, running.key.clone()));
            }
        }
        let (program, model) = parts(app).ok_or("The speech model is not on this computer yet. Download it in Settings.")?;
        // Free a moment ago; the server itself cannot tell which one it took.
        let port = TcpListener::bind(("127.0.0.1", 0)).await.and_then(|x| x.local_addr()).map_err(|e| e.to_string())?.port();
        let key = uuid::Uuid::new_v4().simple().to_string();
        let threads = (std::thread::available_parallelism().map_or(4, usize::from) / 2).clamp(2, 8).to_string();
        let mut command = tokio::process::Command::new(program);
        command.arg("-m").arg(model).args(["-t", &threads, "--host", "127.0.0.1", "--port", &port.to_string(), "--request-path", &format!("/{key}"), "-nt", "-sns"]);
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command.spawn().map_err(|e| format!("The speech model could not start: {e}"))?;
        tied::tie(&child);
        // It listens once the model is loaded.
        let deadline = Instant::now() + Duration::from_secs(60);
        while TcpStream::connect(("127.0.0.1", port)).await.is_err() {
            if !matches!(child.try_wait(), Ok(None)) || Instant::now() > deadline {
                return Err("The speech model could not start. There may be too little free memory: it needs about 1 GB.".into());
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        *engine = Some(Engine { child, port, key: key.clone(), used: Instant::now() });
        drop(engine);
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(20)).await;
                let mut engine = this.0.engine.lock().await;
                match engine.as_mut() {
                    Some(running) if running.port == port => {
                        if running.used.elapsed() > IDLE {
                            let _ = running.child.kill().await;
                            *engine = None;
                            return;
                        }
                    }
                    _ => return,
                }
            }
        });
        Ok((port, key))
    }

    /// All that is said in a recording, in whatever language it is. Long ones go in pieces, cut where it is quiet.
    pub async fn whole(&self, app: &AppHandle, samples: &[i16]) -> Result<String, String> {
        let mut out = Vec::new();
        let mut rest = samples;
        while !rest.is_empty() {
            let at = cut(rest);
            // Whisper makes something up when it hears nothing.
            if loudness(&rest[..at]) > 0.002 {
                out.push(self.text(app, &rest[..at], "auto").await?);
            }
            rest = &rest[at..];
        }
        Ok(out.into_iter().filter(|text| !text.is_empty()).collect::<Vec<_>>().join(" "))
    }

    async fn text(&self, app: &AppHandle, samples: &[i16], lang: &str) -> Result<String, String> {
        let (port, key) = self.engine(app).await?;
        let request = request(&key, samples, language(lang));
        let ask = async {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).await?;
            stream.write_all(&request).await?;
            let mut reply = Vec::new();
            stream.read_to_end(&mut reply).await?;
            Ok::<_, std::io::Error>(reply)
        };
        let reply = tokio::time::timeout(Duration::from_secs(90), ask).await.map_err(|_| "The speech model took too long".to_owned())?.map_err(|e| format!("The speech model stopped: {e}"))?;
        if let Some(engine) = self.0.engine.lock().await.as_mut() {
            engine.used = Instant::now();
        }
        answer(&reply).ok_or_else(|| "The speech model gave no answer".into())
    }
}

/// One piece of speech as a WAV file in a form, the way whisper.cpp's server wants it.
fn request(key: &str, samples: &[i16], lang: &str) -> Vec<u8> {
    const EDGE: &str = "aio-7f1c40";
    let bytes = samples.len() as u32 * 2;
    let mut body = Vec::with_capacity(bytes as usize + 1000);
    for (name, value) in [("language", lang), ("response_format", "json"), ("temperature", "0")] {
        body.extend(format!("--{EDGE}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").bytes());
    }
    body.extend(format!("--{EDGE}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.wav\"\r\nContent-Type: audio/wav\r\n\r\n").bytes());
    body.extend(b"RIFF");
    body.extend((36 + bytes).to_le_bytes());
    body.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    body.extend(loopback::RATE.to_le_bytes());
    body.extend((loopback::RATE * 2).to_le_bytes());
    body.extend(b"\x02\0\x10\0data");
    body.extend(bytes.to_le_bytes());
    samples.iter().for_each(|sample| body.extend(sample.to_le_bytes()));
    body.extend(format!("\r\n--{EDGE}--\r\n").bytes());
    let mut all = format!("POST /{key}/inference HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: multipart/form-data; boundary={EDGE}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
    all.extend(body);
    all
}

/// What was said, from the server's answer. Descriptions of sounds, such as "[Music]", are not speech.
fn answer(reply: &[u8]) -> Option<String> {
    let start = reply.windows(4).position(|w| w == b"\r\n\r\n")? + 4;
    let body = &reply[start..];
    let (from, to) = (body.iter().position(|b| *b == b'{')?, body.iter().rposition(|b| *b == b'}')?);
    let text = serde_json::from_slice::<Value>(body.get(from..=to)?).ok()?["text"].as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
    let sound = [('[', ']'), ('(', ')'), ('*', '*')].iter().any(|(open, close)| text.starts_with(*open) && text.ends_with(*close));
    Some(if sound { String::new() } else { text })
}

/// Where the next piece ends: at most 50 seconds, at the quietest moment of the last ten.
fn cut(samples: &[i16]) -> usize {
    let (most, step) = (50 * SECOND, SECOND / 5);
    if samples.len() <= most {
        return samples.len();
    }
    (0..50).map(|i| most - 10 * SECOND + i * step).min_by(|a, b| loudness(&samples[*a..a + step]).total_cmp(&loudness(&samples[*b..b + step]))).unwrap_or(most) + step / 2
}

fn loudness(samples: &[i16]) -> f32 {
    let sum: f32 = samples.iter().map(|s| (f32::from(*s) / 32768.0).powi(2)).sum();
    (sum / samples.len().max(1) as f32).sqrt()
}

/// Cuts the sound into pieces where the speaker pauses, and leaves out silence, in which the model would hear things nobody said.
struct Cutter {
    rest: Vec<i16>,
    /// A little of what came before, so that the first sound of a word is not lost.
    lead: VecDeque<i16>,
    piece: Vec<i16>,
    /// How loud it is while nobody speaks.
    floor: f32,
    loud: usize,
    quiet: usize,
}

impl Default for Cutter {
    fn default() -> Self {
        Cutter { rest: Vec::new(), lead: VecDeque::new(), piece: Vec::new(), floor: 0.01, loud: 0, quiet: 0 }
    }
}

impl Cutter {
    fn feed(&mut self, samples: impl Iterator<Item = i16>) -> Vec<Vec<i16>> {
        self.rest.extend(samples);
        let mut out = Vec::new();
        let whole = self.rest.len() / FRAME * FRAME;
        let rest = self.rest.split_off(whole);
        for frame in std::mem::replace(&mut self.rest, rest).chunks_exact(FRAME) {
            let level = loudness(frame);
            // It follows a quieter room at once, and a louder one slowly.
            self.floor = if level < self.floor { level.max(0.0005) } else { (self.floor * 1.004).min(0.03) };
            let speech = level > (self.floor * 3.0).max(0.004);
            if self.piece.is_empty() && !speech {
                self.lead.extend(frame);
                let extra = self.lead.len().saturating_sub(FRAME * 10);
                self.lead.drain(..extra);
                continue;
            }
            if self.piece.is_empty() {
                self.piece.extend(self.lead.drain(..));
            }
            self.piece.extend(frame);
            if speech { (self.loud, self.quiet) = (self.loud + 1, 0) } else { self.quiet += 1 }
            // Every piece takes about as long to recognize as a long one, so a short breath does not end it.
            let pause = if self.piece.len() > 5 * SECOND { 17 } else { 35 };
            if self.quiet >= pause || self.piece.len() >= 26 * SECOND {
                out.extend(self.finish());
            }
        }
        out
    }

    /// The last piece, if somebody spoke in it.
    fn finish(&mut self) -> Option<Vec<i16>> {
        let piece = std::mem::take(&mut self.piece);
        let loud = std::mem::take(&mut self.loud);
        self.quiet = 0;
        // Less than 150 ms is a click or a knock.
        (loud >= 5).then_some(piece)
    }
}

/// Starts listening. `output` gets the same news as from the other recognizer, and always ends with `{ended}`.
#[tauri::command]
pub async fn start_local_dictation(app: AppHandle, dictation: State<'_, Dictation>, speech: State<'_, Speech>, lang: String, source: Option<String>, output: Channel<Value>) -> Result<(), String> {
    if lang.is_empty() || !lang.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("Unknown language: {lang}"));
    }
    if parts(&app).is_none() {
        return Err("The speech model is not on this computer yet. Download it in Settings → Dictation, or choose Google there.".into());
    }
    dictation.close().await;
    let (stop, stopped) = watch::channel(false);
    let speech = speech.inner().clone();
    let task = tokio::spawn(async move {
        if let Err(error) = hear(&app, &speech, &lang, source.unwrap_or_default(), stopped, &output).await {
            let _ = output.send(json!({ "error": error }));
        }
        let _ = output.send(json!({ "ended": true }));
    });
    dictation.keep(stop, task).await;
    Ok(())
}

async fn hear(app: &AppHandle, speech: &Speech, lang: &str, source: String, mut stopped: watch::Receiver<bool>, output: &Channel<Value>) -> Result<(), String> {
    let (sound, mut heard) = mpsc::unbounded_channel::<Vec<u8>>();
    let (trouble, mut troubles) = mpsc::unbounded_channel::<&'static str>();
    loopback::record(sound, trouble, source);
    let (pieces, mut waiting) = mpsc::unbounded_channel::<Vec<i16>>();
    let (texts, mut said) = mpsc::unbounded_channel::<(usize, Result<String, String>)>();
    let work = {
        let (app, speech, lang) = (app.clone(), speech.clone(), lang.to_owned());
        async move {
            // Loaded while the user begins to speak.
            if let Err(e) = speech.engine(&app).await {
                let _ = texts.send((0, Err(e)));
                return;
            }
            let mut next = None;
            loop {
                let Some(mut piece) = (match next.take() { Some(piece) => Some(piece), None => waiting.recv().await }) else { return };
                let mut count = 1;
                // What has piled up meanwhile goes along, because one long piece is quicker than two short ones.
                while let Ok(more) = waiting.try_recv() {
                    if piece.len() + more.len() > 28 * SECOND {
                        next = Some(more);
                        break;
                    }
                    piece.extend(more);
                    count += 1;
                }
                let text = speech.text(&app, &piece, &lang).await;
                let failed = text.is_err();
                if texts.send((count, text)).is_err() || failed {
                    return;
                }
            }
        }
    };
    let working = tokio::spawn(work);
    // Ends together with this function, also when the whole dictation is aborted.
    let _end = Abort(working.abort_handle());

    let (mut cutter, mut pieces, mut text, mut open) = (Cutter::default(), Some(pieces), String::new(), 0_usize);
    let (mut listening, mut spoke) = (false, Instant::now());
    let mut level = Vec::new();
    loop {
        tokio::select! {
            biased;
            Some(what) = troubles.recv() => return Err(what.into()),
            Ok(()) = stopped.changed(), if pieces.is_some() => {
                heard.close();
                if let (Some(piece), Some(pieces)) = (cutter.finish(), &pieces) {
                    open += 1;
                    let _ = pieces.send(piece);
                }
                pieces = None;
            }
            result = said.recv() => {
                let Some((count, result)) = result else { return Ok(()) };
                open = open.saturating_sub(count);
                if result.is_err() {
                    let _ = output.send(json!({ "text": text, "interim": "" }));
                }
                let part = result?;
                if !part.is_empty() {
                    if !text.is_empty() { text.push(' '); }
                    text += &part;
                }
                let _ = output.send(json!({ "text": text, "interim": if open > 0 { "…" } else { "" } }));
            }
            Some(part) = heard.recv(), if pieces.is_some() => {
                if !listening {
                    listening = true;
                    spoke = Instant::now();
                    let _ = output.send(json!({ "listening": true }));
                }
                let samples: Vec<i16> = part.chunks_exact(2).map(|x| i16::from_le_bytes([x[0], x[1]])).collect();
                level.extend_from_slice(&samples);
                if level.len() >= SECOND / 10 {
                    let _ = output.send(json!({ "level": loudness(&level) }));
                    level.clear();
                }
                for piece in cutter.feed(samples.into_iter()) {
                    open += 1;
                    if let Some(pieces) = &pieces { let _ = pieces.send(piece); }
                    let _ = output.send(json!({ "text": text, "interim": "…" }));
                }
                if cutter.loud > 0 || open > 0 {
                    spoke = Instant::now();
                } else if spoke.elapsed() > SILENCE {
                    pieces = None;
                    heard.close();
                }
            }
        }
    }
}

struct Abort(tokio::task::AbortHandle);
impl Drop for Abort {
    fn drop(&mut self) {
        self.0.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(seconds: f32, volume: f32) -> Vec<i16> {
        (0..(seconds * SECOND as f32) as usize).map(|i| ((i as f32 * 0.2).sin() * volume * 32767.0) as i16).collect()
    }

    #[test]
    fn long_recordings_are_cut_where_it_is_quiet() {
        let mut samples = vec![8000i16; 120 * SECOND];
        samples[45 * SECOND..46 * SECOND].fill(0);
        let at = cut(&samples);
        assert!((45 * SECOND..=46 * SECOND).contains(&at), "{at}");
        assert_eq!(cut(&samples[..10 * SECOND]), 10 * SECOND);
    }

    #[test]
    fn speech_is_cut_at_pauses_and_silence_is_left_out() {
        let mut cutter = Cutter::default();
        let mut cut = |parts: &[(f32, f32)]| -> Vec<f32> {
            let sound: Vec<i16> = parts.iter().flat_map(|(seconds, volume)| tone(*seconds, *volume)).collect();
            // In odd pieces, as a microphone delivers them.
            sound.chunks(441).flat_map(|part| cutter.feed(part.iter().copied())).map(|piece| piece.len() as f32 / SECOND as f32).collect()
        };
        assert!(cut(&[(5.0, 0.001)]).is_empty(), "silence");
        let one = cut(&[(2.0, 0.2), (0.4, 0.001), (2.0, 0.2), (1.5, 0.001)]);
        assert!(one.len() == 1 && one[0] > 4.4 && one[0] < 6.0, "a short breath does not cut: {one:?}");
        assert_eq!(cut(&[(6.0, 0.2), (0.8, 0.001), (2.0, 0.2), (1.5, 0.001)]).len(), 2);
        assert!(cut(&[(0.06, 0.5), (2.0, 0.001)]).is_empty(), "a click");
        assert!(cut(&[(60.0, 0.2)]).iter().all(|seconds| *seconds <= 26.1), "never longer than the model can take");
    }

    #[tokio::test]
    #[ignore = "needs internet"]
    async fn a_file_arrives_whole_or_not_at_all() {
        let room = tempfile::tempdir().unwrap();
        let place = room.path().join("a.bin");
        assert!(download::file(PROGRAM.url, "0000", &place).await.is_err() && std::fs::read_dir(room.path()).unwrap().count() == 0);
        download::file(PROGRAM.url, PROGRAM.checksum, &place).await.unwrap();
        assert!(place.is_file());
        download::install(&PROGRAM, &room.path().join("program")).await.unwrap();
        assert!(room.path().join("program/Release/whisper-server.exe").is_file());
    }

    #[test]
    fn answers_are_read_and_sounds_are_no_words() {
        let reply = |text: &str| format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{}", json!({ "text": text })).into_bytes();
        assert_eq!(answer(&reply(" Halo,\n dunia é ")).as_deref(), Some("Halo, dunia é"));
        assert_eq!(answer(&reply(" [Musik]")).as_deref(), Some(""));
        assert_eq!(answer(b"HTTP/1.1 500 no\r\n\r\n"), None);
        assert_eq!((language("id-ID"), language("cmn-Hans-CN"), language("jv-ID")), ("id", "zh", "jw"));
    }

    #[test]
    fn the_request_holds_a_whole_wav_file() {
        let all = request("k", &[1, -1], "id");
        let head = all.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
        let text = String::from_utf8_lossy(&all[..head]).into_owned();
        assert!(text.starts_with("POST /k/inference ") && text.contains(&format!("Content-Length: {}\r\n", all.len() - head)));
        let wav = all.windows(4).position(|w| w == b"RIFF").unwrap();
        assert_eq!(&all[wav + 40..wav + 48], [4, 0, 0, 0, 1, 0, 255, 255]);
    }
}
