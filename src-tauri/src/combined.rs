//! Sesi gabungan: satu percakapan milik aplikasi yang menunjuk ke sesi Devin dan sesi Claude.
//! Bagian yang sudah selesai disimpan di catatan aplikasi; bagian yang sedang berjalan dibaca dari agent yang aktif.
//! Penyimpanan milik agent tidak pernah disentuh.

use crate::claude_sessions::{Sessions, own};
use crate::{Answer, Devin, handoff, snapshot};
use claude::store::Store;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct Combined {
    store: OnceLock<Store>,
    /// Catatan serah terima yang sedang dikirim, supaya pesan susulan tidak membawanya lagi.
    sending: Mutex<HashSet<String>>,
}

/// Agent yang dibuka untuk sesi ini: ID aslinya, riwayatnya, dan pilihannya.
struct Opened {
    session: String,
    history: Vec<Value>,
    options: Value,
    created: bool,
}

impl Combined {
    fn folder(app: &AppHandle) -> Result<PathBuf, String> {
        Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("combined"))
    }

    fn store(&self, app: &AppHandle) -> Result<&Store, String> {
        if let Some(store) = self.store.get() {
            return Ok(store);
        }
        let store = Store::open(Self::folder(app)?)?;
        Ok(self.store.get_or_init(|| store))
    }

    /// Catatan yang harus ikut pesan berikutnya, kalau belum terkirim.
    pub fn note(&self, app: &AppHandle, link: &str) -> Result<Option<(String, String)>, String> {
        let store = self.store(app)?;
        let mut about = store.about(link)?;
        let active = about["active"].as_str().unwrap_or_default().to_owned();
        about["used"][active] = true.into();
        store.describe(link, about.clone())?;
        let (Some(id), Some(text)) = (about["handoff"]["id"].as_str(), about["handoff"]["text"].as_str()) else { return Ok(None) };
        let first = self.sending.lock().unwrap().insert(id.to_owned());
        Ok(first.then(|| (id.to_owned(), text.to_owned())))
    }

    /// Kalau gagal, catatannya dibawa lagi oleh pesan berikutnya.
    pub fn delivered(&self, app: &AppHandle, link: &str, id: &str, good: bool) -> Result<(), String> {
        self.sending.lock().unwrap().remove(id);
        let store = self.store(app)?;
        let mut about = store.about(link)?;
        if good && about["handoff"]["id"] == id {
            about["handoff"]["text"] = Value::Null;
            store.describe(link, about)?;
        }
        Ok(())
    }
}

fn agent_of(session: &str) -> &'static str {
    if own(session).is_some() { "claude" } else { "devin" }
}

/// Untuk tampilan: tanpa isi catatan serah terimanya.
fn shown(mut about: Value) -> Value {
    let waiting = about["handoff"]["text"].is_string();
    about["pending"] = waiting.into();
    if let Some(note) = about["handoff"].as_object_mut() {
        note.remove("text");
    }
    about
}

fn strings(list: &Value) -> Vec<String> {
    list.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect()
}

async fn history(app: &AppHandle, devin: &Devin, claude: &Sessions, session: &str, about: &Value) -> Result<Vec<Value>, String> {
    match own(session) {
        Some(id) => claude.history(app, id),
        None => Ok(devin.replay(app, session, &about["cwd"], &about["folders"]).await?.0),
    }
}

async fn create(app: &AppHandle, devin: &Devin, claude: &Sessions, agent: &str, about: &Value) -> Result<Opened, String> {
    let cwd = about["cwd"].as_str().unwrap_or_default();
    let mut made = if agent == "claude" {
        claude.create(app, cwd, about["title"].as_str().unwrap_or_default(), strings(&about["folders"]), false).await?
    } else {
        devin.create(app, cwd, false).await?
    };
    let session = made["sessionId"].as_str().ok_or("The agent did not start a session")?.to_owned();
    Ok(Opened { session, history: Vec::new(), options: made["configOptions"].take(), created: true })
}

/// Membuka sesi agent yang sudah ada, atau membuatnya kalau belum pernah dipakai.
async fn open(app: &AppHandle, devin: &Devin, claude: &Sessions, agent: &str, about: &Value) -> Result<Opened, String> {
    let Some(session) = about["parts"][agent].as_str().map(str::to_owned) else { return create(app, devin, claude, agent, about).await };
    let opened = match own(&session) {
        Some(id) => claude.reopen(app, id, strings(&about["folders"])).await,
        None => devin.replay(app, &session, &about["cwd"], &about["folders"]).await,
    };
    match opened {
        Ok((history, mut answer)) => Ok(Opened { session, history, options: answer["configOptions"].take(), created: false }),
        // Agent tidak menyimpan sesi yang belum pernah menerima pesan.
        Err(_) if about["used"][agent] != true => create(app, devin, claude, agent, about).await,
        Err(e) => Err(e),
    }
}

/// Bagian percakapan milik agent yang sedang aktif, yang belum masuk catatan aplikasi.
fn tail(history: Vec<Value>, about: &Value) -> Vec<Value> {
    let updates = handoff::join(history);
    let updates = match about["handoff"]["id"].as_str() {
        Some(id) => handoff::since(updates, id, about["handoff"]["text"].is_string()),
        None => updates,
    };
    handoff::hide(updates)
}

#[tauri::command]
pub async fn list_links(app: AppHandle, combined: State<'_, Combined>) -> Answer {
    Ok(combined.store(&app)?.list().into_iter().map(shown).collect())
}

/// Memindahkan sesi ke agent lain. `about` berisi `cwd`, `title`, dan `folders`; `unfinished` adalah pesan yang belum selesai dikerjakan.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn switch_agent(
    app: AppHandle, combined: State<'_, Combined>, devin: State<'_, Devin>, claude: State<'_, Sessions>,
    session: String, link: Option<String>, to: String, about: Value, unfinished: Option<String>,
) -> Answer {
    let store = combined.store(&app)?;
    let from = agent_of(&session);
    if !["devin", "claude"].contains(&to.as_str()) || from == to {
        return Err(format!("Cannot switch from {from} to {to}"));
    }
    let id = link.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let mut state = match &link {
        Some(link) => store.about(link)?,
        None => json!({ "cwd": about["cwd"], "parts": { from: session }, "used": { from: true }, "seen": {} }),
    };
    state["title"] = about["title"].clone();
    state["folders"] = about["folders"].clone();
    let cwd = PathBuf::from(state["cwd"].as_str().unwrap_or_default());

    let mut done = tail(history(&app, &devin, &claude, &session, &state).await?, &state);
    if let Some(message) = &unfinished {
        handoff::keep_unfinished(&mut done, message);
    }
    // Agent tujuan disiapkan sebelum apa pun dicatat, supaya kegagalan di sini tidak meninggalkan sesi setengah pindah.
    let target = open(&app, &devin, &claude, &to, &state).await?;
    // Folder yang bukan repositori git tidak punya titik aman; pindahnya tetap jalan.
    let point = snapshot::take(&cwd, &id).await.ok();
    let divider = json!({ "sessionUpdate": "agent_switch", "from": from, "to": to, "point": point });
    done.push(divider.clone());
    store.append_all(&id, &done)?;

    let all = store.read(&id)?;
    let returning = state["seen"][&to].as_u64();
    let news = &all[(returning.unwrap_or(0) as usize).min(all.len())..];
    let transcript = Combined::folder(&app)?.join(format!("{id}.md"));
    std::fs::write(&transcript, handoff::transcript(&all)).map_err(|e| format!("Could not save the transcript: {e}"))?;
    let place = crate::place::Place::of(&cwd);
    let reachable = crate::place::hand_over(&place, &transcript).await?;
    let mark = uuid::Uuid::new_v4().simple().to_string()[..8].to_owned();
    let note = handoff::compose(
        &handoff::Note {
            id: &mark, from, to: &to, cwd: &place.inside(&cwd.to_string_lossy()), returning: returning.is_some(),
            unfinished: unfinished.is_some(), transcript: &reachable,
        },
        news,
    );
    state["seen"][from] = all.len().into();
    state["parts"][&to] = target.session.clone().into();
    state["active"] = to.clone().into();
    state["handoff"] = json!({ "id": mark, "text": note });
    store.describe(&id, state)?;
    // Hanya satu agent yang boleh bekerja, dan Claude bisa memulai giliran sendiri selama prosesnya hidup.
    if let Some(id) = own(&session) {
        claude.keep(&app, id)?;
        claude.close(id).await;
    }
    Ok(json!({ "link": shown(store.about(&id)?), "session": target.session, "configOptions": target.options, "created": target.created, "divider": divider }))
}

/// Seluruh percakapan sesi gabungan, dan agent aktifnya siap dipakai.
#[tauri::command]
pub async fn load_link(app: AppHandle, combined: State<'_, Combined>, devin: State<'_, Devin>, claude: State<'_, Sessions>, link: String) -> Answer {
    let store = combined.store(&app)?;
    let mut about = store.about(&link)?;
    let active = about["active"].as_str().unwrap_or_default().to_owned();
    let opened = open(&app, &devin, &claude, &active, &about).await?;
    if opened.created {
        about["parts"][&active] = opened.session.clone().into();
        store.describe(&link, about.clone())?;
    }
    let mut updates = store.read(&link)?;
    updates.extend(tail(opened.history, &about));
    Ok(json!({ "link": shown(about), "session": opened.session, "configOptions": opened.options, "created": opened.created, "updates": updates }))
}

#[tauri::command]
pub async fn update_link(app: AppHandle, combined: State<'_, Combined>, link: String, title: Option<String>, folders: Option<Vec<String>>) -> Result<(), String> {
    let store = combined.store(&app)?;
    let mut about = store.about(&link)?;
    if let Some(title) = title {
        about["title"] = title.into();
    }
    if let Some(folders) = folders {
        about["folders"] = folders.into();
    }
    store.describe(&link, about)
}

#[tauri::command]
pub async fn delete_link(app: AppHandle, combined: State<'_, Combined>, devin: State<'_, Devin>, claude: State<'_, Sessions>, link: String) -> Result<(), String> {
    let store = combined.store(&app)?;
    let about = store.about(&link)?;
    for (agent, session) in about["parts"].as_object().into_iter().flatten() {
        let Some(session) = session.as_str() else { continue };
        let deleted = match own(session) {
            Some(id) => claude.delete(&app, id).await,
            None => devin.request(&app, "session/delete", json!({ "sessionId": session })).await,
        };
        // Sesi yang belum pernah menerima pesan memang tidak disimpan agent-nya.
        if about["used"][agent] == true {
            deleted?;
        }
    }
    snapshot::forget(&PathBuf::from(about["cwd"].as_str().unwrap_or_default()), &link).await;
    let _ = std::fs::remove_file(Combined::folder(&app)?.join(format!("{link}.md")));
    store.delete(&link)
}

#[tauri::command]
pub async fn preview_restore(app: AppHandle, combined: State<'_, Combined>, link: String, point: String) -> Answer {
    let about = combined.store(&app)?.about(&link)?;
    snapshot::preview(&PathBuf::from(about["cwd"].as_str().unwrap_or_default()), &link, &point).await
}

#[tauri::command]
pub async fn restore_files(app: AppHandle, combined: State<'_, Combined>, link: String, point: String) -> Result<String, String> {
    let about = combined.store(&app)?.about(&link)?;
    snapshot::restore(&PathBuf::from(about["cwd"].as_str().unwrap_or_default()), &link, &point).await
}
