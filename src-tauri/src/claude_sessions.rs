//! Sesi Claude: satu proses CLI per sesi, dengan catatan percakapan milik aplikasi.
//! Di tampilan, ID-nya diberi awalan supaya setiap perintah tahu agent mana yang dituju.

use acp::Event;
use claude::store::Store;
use claude::{Claude, Options};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex;

const PREFIX: &str = "claude:";
const DEFAULT: &str = "default";

type Answer = Result<Value, String>;

/// UUID sesi kalau sesi ini milik Claude.
pub fn own(session: &str) -> Option<&str> {
    session.strip_prefix(PREFIX)
}

#[derive(Default)]
pub struct Sessions {
    running: Mutex<HashMap<String, Arc<Claude>>>,
    store: OnceLock<Store>,
    /// Apakah pengguna login dengan langganannya. Diingat supaya CLI tidak ditanya setiap kali sesi dibuka.
    own_login: Mutex<Option<bool>>,
}

impl Sessions {
    fn store(&self, app: &AppHandle) -> Result<&Store, String> {
        if let Some(store) = self.store.get() {
            return Ok(store);
        }
        let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("sessions");
        let store = Store::open(folder)?;
        Ok(self.store.get_or_init(|| store))
    }

    fn change(&self, app: &AppHandle, id: &str, edit: impl FnOnce(&mut Value)) -> Result<Value, String> {
        let store = self.store(app)?;
        let mut about = store.about(id)?;
        edit(&mut about);
        store.describe(id, about.clone())?;
        Ok(about)
    }

    /// Status akun menurut CLI. Login langganan didahulukan; kunci API di lingkungan hanya dipakai kalau login itu tidak ada.
    pub async fn account(&self) -> Result<Value, String> {
        let status = |own_login| async move {
            let text = crate::run_clean(program(), &["auth", "status"], 30, &claude::unwanted(own_login)).await?;
            serde_json::from_str::<Value>(&text).map_err(|e| e.to_string())
        };
        let own = status(true).await;
        let signed_in = own.as_ref().is_ok_and(|account| account["loggedIn"] == true);
        *self.own_login.lock().await = Some(signed_in);
        let has_key = std::env::var_os("ANTHROPIC_API_KEY").is_some_and(|key| !key.is_empty());
        let mut account = if signed_in || !has_key { own? } else { status(false).await? };
        account["hasKey"] = has_key.into();
        Ok(account)
    }

    async fn uses_own_login(&self) -> bool {
        let known = *self.own_login.lock().await;
        match known {
            Some(known) => known,
            None => {
                let _ = self.account().await;
                self.own_login.lock().await.unwrap_or(false)
            }
        }
    }

    async fn live(&self, id: &str) -> Option<Arc<Claude>> {
        self.running.lock().await.get(id).filter(|c| !c.client.is_closed()).cloned()
    }

    /// Proses yang hidup untuk sesi ini; dijalankan lagi kalau belum ada atau sudah berhenti.
    async fn ensure(&self, app: &AppHandle, id: &str) -> Result<Arc<Claude>, String> {
        let own_login = self.uses_own_login().await;
        let mut running = self.running.lock().await;
        if let Some(claude) = running.get(id).filter(|c| !c.client.is_closed()) {
            return Ok(claude.clone());
        }
        let store = self.store(app)?.clone();
        let about = store.about(id)?;
        let choice = |key: &str| about[key].as_str().map(str::to_owned);
        let mut options = Options {
            id: id.to_owned(),
            resume: about["started"] == true,
            cwd: choice("cwd").unwrap_or_default().into(),
            folders: folders(&about),
            model: choice("model"),
            effort: choice("effort"),
            mode: choice("mode"),
            own_login,
            extra: crate::code_map::for_claude(app),
        };
        let claude = match start(app, &store, &options).await {
            // Pesan pertama yang gagal, misalnya karena belum login, bisa membuat Claude tidak menyimpan sesinya.
            Err(e) if options.resume && e.contains("No conversation found") => {
                options.resume = false;
                start(app, &store, &options).await?
            }
            other => other?,
        };
        let claude = Arc::new(claude);
        running.insert(id.to_owned(), claude.clone());
        drop(running);
        let _ = app.emit("update", json!({ "sessionId": format!("{PREFIX}{id}"), "update": claude::translate::commands(&claude.hello["commands"]) }));
        Ok(claude)
    }

    pub fn list(&self, app: &AppHandle) -> Answer {
        let store = self.store(app)?;
        let (used, empty): (Vec<_>, Vec<_>) = store.list().into_iter().partition(|about| about["started"] == true);
        // Sesi yang dibuat tapi tidak pernah dipakai, misalnya karena aplikasi ditutup.
        for about in empty {
            let id = about["id"].as_str().unwrap_or_default();
            if self.running.try_lock().is_ok_and(|running| !running.contains_key(id)) {
                let _ = store.delete(id);
            }
        }
        let shown = used.iter().map(|about| {
            json!({
                "sessionId": format!("{PREFIX}{}", about["id"].as_str().unwrap_or_default()),
                "cwd": about["cwd"], "title": about["title"], "updatedAt": about["updatedAt"], "additionalDirectories": about["folders"],
            })
        });
        Ok(shown.collect())
    }

    pub async fn create(&self, app: &AppHandle, cwd: &str, title: &str, folders: Vec<String>) -> Answer {
        let id = uuid::Uuid::new_v4().to_string();
        let about = json!({ "cwd": cwd, "title": title, "folders": folders, "model": DEFAULT, "effort": DEFAULT, "mode": DEFAULT, "started": false });
        self.store(app)?.describe(&id, about.clone())?;
        match self.ensure(app, &id).await {
            Ok(claude) => Ok(json!({ "sessionId": format!("{PREFIX}{id}"), "configOptions": options(&about, &claude.hello) })),
            Err(e) => {
                let _ = self.store(app)?.delete(&id);
                Err(e)
            }
        }
    }

    /// Menampilkan lagi percakapan dari catatan aplikasi, lalu menyiapkan prosesnya.
    pub async fn load(&self, app: &AppHandle, id: &str) -> Answer {
        let store = self.store(app)?;
        for update in store.read(id)? {
            let _ = app.emit("update", json!({ "sessionId": format!("{PREFIX}{id}"), "update": update }));
        }
        let claude = self.ensure(app, id).await?;
        Ok(json!({ "configOptions": options(&store.about(id)?, &claude.hello) }))
    }

    pub fn history(&self, app: &AppHandle, id: &str) -> Result<Vec<Value>, String> {
        self.store(app)?.read(id)
    }

    /// Untuk sesi gabungan: riwayatnya dikembalikan, bukan dikirim ke tampilan.
    pub async fn reopen(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(Vec<Value>, Value), String> {
        if folders(&self.store(app)?.about(id)?) != list {
            self.set_folders(app, id, list).await?;
        }
        let claude = self.ensure(app, id).await?;
        let about = self.store(app)?.about(id)?;
        Ok((self.history(app, id)?, json!({ "configOptions": options(&about, &claude.hello) })))
    }

    pub async fn prompt(&self, app: &AppHandle, id: &str, blocks: &[Value]) -> Answer {
        let claude = self.ensure(app, id).await?;
        let store = self.store(app)?;
        let mark = uuid::Uuid::new_v4().to_string();
        for block in blocks.iter().filter(|b| b["type"] != "resource_link") {
            store.append(id, &json!({ "sessionUpdate": "user_message_chunk", "content": block, "_meta": { "cognition.ai/clientMessageId": mark } }))?;
        }
        self.change(app, id, |about| {
            if about["title"].as_str().is_none_or(str::is_empty) {
                let text = blocks.iter().find_map(|b| b["text"].as_str()).unwrap_or("Attachment");
                about["title"] = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect::<String>().into();
            }
            about["started"] = true.into();
        })?;
        let reason = claude.client.prompt(content(blocks)).await.map_err(explain)?;
        Ok(json!({ "stopReason": reason }))
    }

    pub async fn set_option(&self, app: &AppHandle, id: &str, option: &str, value: &str) -> Answer {
        let claude = self.ensure(app, id).await?;
        let chosen = if value == DEFAULT { Value::Null } else { value.into() };
        let (key, request) = match option {
            "model" => ("model", json!({ "subtype": "set_model", "model": chosen })),
            "thought_level" => ("effort", json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": chosen } })),
            "mode" => ("mode", json!({ "subtype": "set_permission_mode", "mode": value })),
            _ => return Err(format!("Unknown option: {option}")),
        };
        claude.client.control(request).await?;
        let about = self.change(app, id, |about| about[key] = value.into())?;
        Ok(json!({ "configOptions": options(&about, &claude.hello) }))
    }

    /// Mode bisa berubah dari dalam, misalnya setelah rencana disetujui.
    pub async fn mode_changed(&self, app: &AppHandle, id: &str, mode: &str) {
        let Some(claude) = self.live(id).await else { return };
        if let Ok(about) = self.change(app, id, |about| about["mode"] = mode.into()) {
            let update = json!({ "sessionUpdate": "config_option_update", "configOptions": options(&about, &claude.hello) });
            let _ = app.emit("update", json!({ "sessionId": format!("{PREFIX}{id}"), "update": update }));
        }
    }

    /// Folder tambahan hanya bisa diatur saat prosesnya mulai, jadi prosesnya diganti.
    pub async fn set_folders(&self, app: &AppHandle, id: &str, list: Vec<String>) -> Result<(), String> {
        self.change(app, id, |about| about["folders"] = list.into())?;
        self.close(id).await;
        self.ensure(app, id).await.map(drop)
    }

    pub async fn rename(&self, app: &AppHandle, id: &str, title: &str) -> Answer {
        self.change(app, id, |about| about["title"] = title.into())?;
        if let Some(claude) = self.live(id).await {
            claude.client.control(json!({ "subtype": "rename_session", "title": title })).await?;
        }
        Ok(Value::Null)
    }

    pub async fn delete(&self, app: &AppHandle, id: &str) -> Answer {
        self.close(id).await;
        self.store(app)?.delete(id)?;
        Ok(json!({}))
    }

    pub async fn interrupt(&self, id: &str) -> Result<(), String> {
        match self.live(id).await {
            Some(claude) => claude.client.interrupt().await,
            None => Ok(()),
        }
    }

    pub async fn answer(&self, id: &str, ask: &str, reply: Reply) -> Result<(), String> {
        let claude = self.live(id).await.ok_or("Claude is not running")?;
        match reply {
            Reply::Permission { option, command } => claude.client.answer_permission(ask, option.as_deref(), command),
            Reply::Question(answer) => claude.client.answer_question(ask, &answer),
        }
        Ok(())
    }

    pub async fn control(&self, app: &AppHandle, id: &str, request: Value) -> Answer {
        self.ensure(app, id).await?.client.control(request).await
    }

    pub async fn close(&self, id: &str) {
        let claude = self.running.lock().await.remove(id);
        if let Some(claude) = claude {
            claude.stop().await;
        }
    }

    pub async fn close_all(&self) {
        // Akunnya mungkin baru berganti.
        *self.own_login.lock().await = None;
        let all: Vec<_> = self.running.lock().await.drain().map(|(_, claude)| claude).collect();
        for claude in &all {
            claude.hang_up();
        }
        for claude in all {
            claude.stop().await;
        }
    }
}

pub enum Reply {
    Permission { option: Option<String>, command: Option<String> },
    Question(Value),
}

async fn start(app: &AppHandle, store: &Store, options: &Options) -> Result<Claude, String> {
    let session = format!("{PREFIX}{}", options.id);
    let (events, records) = (app.clone(), store.clone());
    let (label, id) = (session.clone(), options.id.clone());
    let on_event = move |event| {
        let _ = match event {
            Event::Update(params) => events.emit("update", params),
            Event::Permission { id, params } => events.emit("permission", json!({ "id": id, "params": params })),
            Event::Question { id, params } => events.emit("question", json!({ "id": id, "params": params })),
            Event::Notice { name, params } => events.emit("notice", json!({ "name": format!("claude/{name}"), "params": params })),
            Event::Closed => events.emit("closed", &label),
        };
    };
    let on_record = move |update| {
        if let Err(e) = records.append(&id, &update) {
            eprintln!("{e}");
        }
    };
    Claude::start(program(), &session, options, on_event, on_record).await
}

/// `AIO_CLAUDE`, lalu PATH, lalu lokasi pemasangan bawaan.
pub fn program() -> PathBuf {
    if let Some(path) = std::env::var_os("AIO_CLAUDE") {
        return path.into();
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|home| PathBuf::from(home).join(".local/bin"));
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .chain(home)
        .flat_map(|dir| ["claude.exe", "claude.cmd", "claude"].map(|name| dir.join(name)))
        .find(|path| path.is_file())
        .unwrap_or_else(|| "claude".into())
}

fn folders(about: &Value) -> Vec<String> {
    about["folders"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect()
}

fn explain(error: String) -> String {
    let lower = error.to_lowercase();
    if lower.contains("not logged in") || lower.contains("/login") || lower.contains("authentication") {
        format!("{error}\nSign in by running `claude auth login` in a terminal, then try again.")
    } else {
        error
    }
}

/// Blok ACP menjadi isi pesan Claude. Berkas yang ditautkan disebut dengan jalurnya, dan Claude membacanya sendiri.
fn content(blocks: &[Value]) -> Value {
    let mut out = Vec::new();
    let mut files = Vec::new();
    for block in blocks {
        match block["type"].as_str() {
            Some("image") => out.push(json!({ "type": "image", "source": { "type": "base64", "media_type": block["mimeType"], "data": block["data"] } })),
            Some("resource_link") => files.push(path(block["uri"].as_str().unwrap_or_default())),
            _ => out.push(json!({ "type": "text", "text": block["text"] })),
        }
    }
    if !files.is_empty() {
        out.push(json!({ "type": "text", "text": format!("Files mentioned above:\n{}", files.join("\n")) }));
    }
    out.into()
}

fn path(uri: &str) -> String {
    let text = uri.strip_prefix("file:///").unwrap_or(uri);
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&byte, tail)) = rest.split_first() {
        let code = (byte == b'%').then(|| tail.get(..2)).flatten().and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        bytes.push(code.unwrap_or(byte));
        rest = if code.is_some() { &tail[2..] } else { tail };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Pilihan mode, model, dan effort, dalam bentuk yang sama dengan milik Devin.
fn options(about: &Value, hello: &Value) -> Value {
    let choice = |value: &str, name: &str, description: &str| json!({ "value": value, "name": name, "description": description });
    let modes = [
        choice("default", "Ask", "Asks before editing files and running commands"),
        choice("acceptEdits", "Accept edits", "Edits files on its own, asks before other actions"),
        choice("plan", "Plan", "Explores and proposes a plan before changing anything"),
        choice("auto", "Auto", "Decides which actions are safe to run without asking"),
        choice("bypassPermissions", "Bypass permissions", "Runs everything without asking"),
    ];
    let models: Vec<_> = hello["models"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|m| json!({ "value": m["value"], "name": m["displayName"], "description": m["description"] }))
        .collect();
    let now = |key: &str| about[key].as_str().unwrap_or(DEFAULT).to_owned();
    let efforts = hello["models"].as_array().into_iter().flatten().find(|m| m["value"] == now("model"));
    let mut levels = vec![choice(DEFAULT, "Default", "What Claude Code uses for this model")];
    levels.extend(efforts.and_then(|m| m["supportedEffortLevels"].as_array()).into_iter().flatten().filter_map(Value::as_str).map(|level| {
        let name = if level == "xhigh" { "Extra high".to_owned() } else { level[..1].to_uppercase() + &level[1..] };
        choice(level, &name, "")
    }));
    json!([
        { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": now("mode"), "options": modes },
        { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": now("model"), "options": models },
        { "id": "thought_level", "name": "Effort", "category": "thought_level", "type": "select", "currentValue": now("effort"), "options": levels },
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_named_by_their_real_path() {
        assert_eq!(path("file:///D:/a%20b/%C3%A9%231.txt"), "D:/a b/é#1.txt");
        assert_eq!(path("file:///D:/100%"), "D:/100%");
        let blocks = [json!({ "type": "text", "text": "lihat" }), json!({ "type": "resource_link", "uri": "file:///D:/x.txt" })];
        assert_eq!(content(&blocks)[1]["text"], "Files mentioned above:\nD:/x.txt");
    }

    #[test]
    fn effort_follows_the_chosen_model() {
        let hello = json!({ "models": [{ "value": "opus", "displayName": "Opus", "supportedEffortLevels": ["low", "xhigh"] }, { "value": "tiny", "displayName": "Tiny" }] });
        let levels = |model: &str| options(&json!({ "model": model }), &hello)[2]["options"].as_array().unwrap().iter().map(|o| o["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(levels("opus"), ["Default", "Low", "Extra high"]);
        assert_eq!(levels("tiny"), ["Default"]);
    }

    #[test]
    fn sign_in_errors_say_what_to_do() {
        assert!(explain("Not logged in · Please run /login".into()).contains("claude auth login"));
        assert_eq!(explain("boom".into()), "boom");
    }
}
