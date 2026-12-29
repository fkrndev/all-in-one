//! WhatsApp as a linked device, through the unofficial `whatsapp-rust`. It keeps the history on this computer and does what the app asks.
//! Codes, keys and the content of messages are never printed.

mod bots;
pub mod book;
mod calls;
mod deeds;
mod talk;

pub use calls::{Ends, PIECE, Sound};
pub use deeds::{DEEDS, safe};

use book::{Book, Outcome};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use whatsapp_rust::pair_code::PairCodeOptions;
use whatsapp_rust::prelude::*;
use whatsapp_rust::wacore::store::DevicePropsOverride;
use whatsapp_rust::{PresencePolicy, waproto};

// Channel metadata uses a CDN path, contacts generally return an absolute URL.
fn portrait_url(value: &str) -> Option<String> {
    let address = if value.starts_with('/') { format!("https://mmg.whatsapp.net{value}") } else { value.to_owned() };
    let url = url::Url::parse(&address).ok()?;
    let host = url.domain()?;
    let known = ["whatsapp.net", "whatsapp.com", "fbcdn.net"].iter().any(|domain| host == *domain || host.strip_suffix(domain).is_some_and(|prefix| prefix.ends_with('.')));
    (known && url.scheme() == "https" && url.port().is_none() && url.username().is_empty() && url.password().is_none()).then(|| url.to_string())
}

#[test]
fn portrait_addresses() {
    assert_eq!(portrait_url("/v/p.jpg?x=1").as_deref(), Some("https://mmg.whatsapp.net/v/p.jpg?x=1"));
    assert!(portrait_url("https://pps.whatsapp.net/v/photo").is_some());
    for bad in ["http://pps.whatsapp.net/x", "https://notwhatsapp.net/x", "https://whatsapp.net.example.org/", "file:///a"] {
        assert!(portrait_url(bad).is_none());
    }
}

/// Told about everything the interface shows: `state`, `message`, `chat`, `typing`, `line` (the call), `call` and `alert`.
pub type Tell = Arc<dyn Fn(Value) + Send + Sync>;

#[derive(Default)]
struct Now {
    /// `off`, `connecting`, `pairing`, `on`, `lost` or `blocked`.
    state: &'static str,
    qr: String,
    code: String,
    note: String,
    /// Goes up with each connection, so that news of an earlier one is ignored.
    turn: u64,
}

pub(crate) struct Shared {
    pub book: Book,
    pub folder: PathBuf,
    now: Mutex<Now>,
    call: Mutex<Option<calls::Call>>,
    tell: Tell,
}

pub struct WhatsApp {
    pub(crate) shared: Arc<Shared>,
    running: tokio::sync::Mutex<Option<BotHandle>>,
    /// For tests: where actions are written down instead of being done. Nothing reaches WhatsApp then.
    pretend: Option<PathBuf>,
}

impl Shared {
    pub(crate) fn tell(&self, news: Value) {
        (self.tell)(news);
    }

    fn change(&self, turn: u64, edit: impl FnOnce(&mut Now)) {
        {
            let mut now = self.now.lock().unwrap();
            if now.turn != turn {
                return;
            }
            edit(&mut now);
        }
        self.tell(json!({ "news": "state" }));
    }
}

fn picture(code: &str) -> String {
    qrcode::QrCode::new(code.as_bytes()).map(|qr| qr.render::<qrcode::render::svg::Color>().min_dimensions(260, 260).build()).unwrap_or_default()
}

impl WhatsApp {
    pub fn open(folder: &Path, tell: Tell) -> Outcome<Self> {
        std::fs::create_dir_all(folder).map_err(|e| format!("The WhatsApp folder could not be made: {e}"))?;
        let book = Book::open(&folder.join("chats.db"))?;
        let now = Mutex::new(Now { state: "off", ..Now::default() });
        Ok(Self { shared: Arc::new(Shared { book, folder: folder.to_owned(), now, call: Mutex::default(), tell }), running: tokio::sync::Mutex::default(), pretend: std::env::var_os("AIO_WHATSAPP_PRETEND").map(PathBuf::from) })
    }

    pub fn book(&self) -> &Book {
        &self.shared.book
    }

    /// WhatsApp does not tell what the user calls their Muse, so they can write it here.
    pub fn rename_bot(&self, chat: &str, name: &str) -> Outcome<()> {
        if !bots::is_bot(chat) { return Err("Only bots are renamed here.".into()); }
        self.shared.book.call(chat, name, book::Sure::Saved)
    }

    /// Whether this computer was linked before.
    pub fn linked(&self) -> bool {
        self.shared.folder.join("linked").exists()
    }

    pub fn state(&self) -> Value {
        let now = self.shared.now.lock().unwrap();
        json!({ "state": now.state, "qr": now.qr, "code": now.code, "note": now.note, "linked": self.linked() })
    }

    /// Connects. When not linked yet, a QR code follows, or a code to type in for `phone`.
    pub async fn connect(&self, phone: Option<String>) -> Outcome<()> {
        let mut running = self.running.lock().await;
        if let Some(old) = running.take() {
            let _ = tokio::time::timeout(Duration::from_secs(8), old.shutdown()).await;
        }
        let turn = {
            let mut now = self.shared.now.lock().unwrap();
            *now = Now { state: "connecting", turn: now.turn + 1, ..Now::default() };
            now.turn
        };
        self.shared.tell(json!({ "news": "state" }));
        if self.pretend.is_some() {
            self.shared.change(turn, |now| now.state = "on");
            return Ok(());
        }
        let started = self.start(turn, phone).await;
        match started {
            Ok(handle) => *running = Some(handle),
            Err(e) => {
                self.shared.change(turn, |now| { now.state = "off"; now.note = e.clone(); });
                return Err(e);
            }
        }
        Ok(())
    }

    async fn start(&self, turn: u64, phone: Option<String>) -> Outcome<BotHandle> {
        let path = self.shared.folder.join("session.db");
        let store = SqliteStore::open(path.to_string_lossy().as_ref()).await.map_err(|e| format!("The WhatsApp session could not be opened: {e}"))?;
        let (a, b, c) = (self.shared.clone(), self.shared.clone(), self.shared.clone());
        let device = DevicePropsOverride::new().with_os("All in One Code").with_platform_type(waproto::whatsapp::device_props::PlatformType::DESKTOP);
        let mut bot = Bot::builder()
            .with_backend(store)
            .with_device_props(device)
            .on_qr_code(move |code, _| { let a = a.clone(); async move { a.change(turn, |now| { now.state = "pairing"; now.qr = picture(&code); }); } })
            .on_pair_code(move |code, _| { let b = b.clone(); async move { b.change(turn, |now| { now.state = "pairing"; now.code = code.to_string(); }); } })
            .on_event(move |event, client| { let c = c.clone(); async move { talk::heed(&c, turn, &event, &client).await; } });
        if let Some(phone) = phone {
            let digits: String = phone.chars().filter(char::is_ascii_digit).collect();
            if digits.len() < 8 || digits.starts_with('0') {
                return Err("Write your number with its country code, for example 62812….".into());
            }
            bot = bot.with_pair_code(PairCodeOptions { phone_number: digits, ..Default::default() });
        }
        let handle = bot.build().await.map_err(|e| format!("WhatsApp could not start: {e}"))?.spawn();
        // Otherwise the phone stops ringing for new messages as long as this app is open.
        handle.client().set_presence_policy(PresencePolicy::Manual);
        Ok(handle)
    }

    pub async fn stop(&self) {
        {
            let mut now = self.shared.now.lock().unwrap();
            *now = Now { state: "off", turn: now.turn + 1, ..Now::default() };
        }
        if let Some(old) = self.running.lock().await.take() {
            let _ = tokio::time::timeout(Duration::from_secs(8), old.shutdown()).await;
        }
        self.shared.tell(json!({ "news": "state" }));
    }

    /// Unlinks this computer and forgets everything of the account.
    pub async fn leave(&self) -> Outcome<()> {
        if let Some(handle) = self.running.lock().await.as_ref() {
            let _ = tokio::time::timeout(Duration::from_secs(15), handle.client().logout()).await;
        }
        self.stop().await;
        let _ = std::fs::remove_file(self.shared.folder.join("linked"));
        for end in ["", "-wal", "-shm"] {
            let path = self.shared.folder.join(format!("session.db{end}"));
            for _ in 0..20 {
                if !path.exists() || std::fs::remove_file(&path).is_ok() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            if path.exists() {
                return Err("The sign-in could not be deleted from this computer. Close the app and try again.".into());
            }
        }
        for kept in ["files", "outgoing"] { let _ = std::fs::remove_dir_all(self.shared.folder.join(kept)); }
        self.shared.book.clear()
    }

    fn pretend(&self, file: &Path, name: &str, args: &Value) -> Outcome<Value> {
        use std::io::Write;
        let note = std::fs::OpenOptions::new().append(true).create(true).open(file).and_then(|mut file| file.write_all(format!("{}\n", json!({ "name": name, "args": args })).as_bytes()));
        note.map_err(|e| e.to_string())?;
        if let Some(chat) = args["chat"].as_str().filter(|_| name == "read") {
            self.book().mark(chat, "unread", 0)?;
            self.shared.tell(json!({ "news": "chat", "chat": chat }));
        }
        if name == "file" {
            let kept = self.book().message(args["chat"].as_str().unwrap_or_default(), args["id"].as_str().unwrap_or_default())?;
            return Ok(json!({ "path": self.shared.folder.join("files").join(format!("{} {}", kept.id, kept.file)), "kind": kept.kind }));
        }
        if name != "send" {
            return Ok(json!({ "done": true }));
        }
        let chat = self.shared.book.find(args["to"].as_str().unwrap_or_default())?;
        let id = format!("sent-{}", self.shared.book.messages(&chat, 500, None)?.len());
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
        let text = args["text"].as_str().unwrap_or_default().to_owned();
        self.shared.book.add(&book::Message { chat: chat.clone(), id: id.clone(), sender: "me".into(), me: true, at: now, kind: "text".into(), text, quote: args["reply_to"].as_str().unwrap_or_default().into(), ..Default::default() })?;
        self.shared.tell(json!({ "news": "chat", "chat": chat }));
        Ok(json!({ "sent": true, "to": self.shared.book.name(&chat), "chat": chat, "id": id }))
    }

    pub(crate) async fn client(&self) -> Outcome<Arc<Client>> {
        let client = self.running.lock().await.as_ref().map(BotHandle::client).ok_or("WhatsApp is not connected. The user can connect it on the WhatsApp page of All in One Code.")?;
        if !client.is_logged_in() {
            return Err("WhatsApp is not connected right now. Try again in a moment.".into());
        }
        Ok(client)
    }

    /// The stickers that were sent or received here, each once, the newest first: `{ chat, id }` of a message that has it.
    pub fn stickers(&self, limit: usize) -> Outcome<Vec<Value>> {
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for row in self.book().stickers()? {
            let (chat, id) = (row["chat"].as_str().unwrap_or_default(), row["id"].as_str().unwrap_or_default());
            let sum = talk::decode(&self.book().message(chat, id)?.raw).ok().and_then(|message| deeds::sticker_in(&message)?.file_sha256.clone());
            if seen.insert(sum.unwrap_or_else(|| id.as_bytes().to_vec())) {
                out.push(json!({ "chat": chat, "id": id, "kind": "sticker" }));
                if out.len() == limit {
                    break;
                }
            }
        }
        Ok(out)
    }

    /// What a message tells about its file without loading it, and the small picture that comes with it.
    pub fn glance(&self, chat: &str, id: &str) -> Outcome<(Value, Option<Vec<u8>>)> {
        Ok(deeds::glance(&talk::decode(&self.book().message(chat, id)?.raw)?))
    }

    /// The profile photo, small unless `full`. The URL stays out of the webview.
    pub async fn portrait(&self, who: &str, full: bool) -> Outcome<Option<Vec<u8>>> {
        if self.pretend.is_some() {
            let key: String = who.chars().filter(char::is_ascii_alphanumeric).collect();
            return Ok(std::fs::read(self.shared.folder.join(format!("face-{key}.jpg"))).ok());
        }
        let client = self.client().await?;
        let found = self.act("picture", &json!({ "who": who, "preview": !full })).await?;
        let Some(url) = found["url"].as_str().and_then(portrait_url) else { return Ok(None) };
        let request = whatsapp_rust::http::HttpRequest::get(url);
        let reply = tokio::time::timeout(Duration::from_secs(10), client.http_client().execute(request)).await
            .map_err(|_| "Photo timed out")?.map_err(|_| "Photo unavailable")?;
        if reply.status_code == 429 { return Err("429".into()) }
        Ok((reply.status_code == 200 && (1..=if full { 8 << 20 } else { 512 * 1024 }).contains(&reply.body.len())).then_some(reply.body))
    }

    /// Does one thing on WhatsApp; [`DEEDS`] lists them.
    pub async fn act(&self, name: &str, args: &Value) -> Outcome<Value> {
        // The others are told once; here it counts as seen even without a connection.
        if name == "status_seen" {
            let new = self.book().see(args["id"].as_str().unwrap_or_default())?;
            if !new { return Ok(json!({ "done": true })) }
        }
        if let Some(file) = &self.pretend {
            return self.pretend(file, name, args);
        }
        let seconds = match name { "file" => 900, "picture" if args["preview"] == true => 18, _ => 100 };
        match tokio::time::timeout(Duration::from_secs(seconds), deeds::act(self, name, args)).await {
            Ok(result) => result,
            Err(_) => Err("WhatsApp did not answer in time. Look at the chat before you try again, because it may have worked.".into()),
        }
    }
}
