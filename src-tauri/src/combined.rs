//! Combined sessions: one conversation owned by the app that points to a Devin session and a Claude session.
//! Finished parts are kept in the app's record; the running part is read from the active agent.
//! The agents' own storage is never touched.

use crate::claude_sessions::{Sessions, own};
use crate::codex_sessions::{self, Codex};
use crate::muse_sessions::{self, Muse};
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
    /// Handover notes being sent, so that a follow-up message does not carry them again.
    sending: Mutex<HashSet<String>>,
}

/// A handover note about to be sent.
pub struct Due {
    pub id: String,
    pub text: String,
    /// The same as earlier messages, for Codex.
    pub messages: Vec<Value>,
}

/// The agent opened for this session: its own ID, its history and its choices.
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

    /// The note that has to go with the next message, if it was not sent yet. It is written only now, because the user may have
    /// chosen another model since the switch; `room` holds its `window` and what is `used` of it.
    pub fn note(&self, app: &AppHandle, link: &str, room: &Value, message: usize) -> Result<Option<Due>, String> {
        let store = self.store(app)?;
        let mut about = store.about(link)?;
        let active = about["active"].as_str().unwrap_or_default().to_owned();
        about["used"][active] = true.into();
        store.describe(link, about.clone())?;
        let (Some(id), Some(text)) = (about["handoff"]["id"].as_str(), about["handoff"]["text"].as_str()) else { return Ok(None) };
        let first = self.sending.lock().unwrap().insert(id.to_owned());
        if !first {
            return Ok(None);
        }
        let mut due = Due { id: id.to_owned(), text: text.to_owned(), messages: Vec::new() };
        let plan = &about["handoff"];
        // Notes of earlier versions have no plan.
        if let (Some(start), Some(end)) = (plan["start"].as_u64(), plan["end"].as_u64()) {
            let all = store.read(link)?;
            let end = (end as usize).min(all.len());
            let word = |key: &str| plan[key].as_str().unwrap_or_default();
            let note = handoff::Note {
                id, from: word("from"), to: word("to"), cwd: word("cwd"), returning: plan["returning"] == true, unfinished: plan["unfinished"] == true, transcript: word("transcript"),
                room: handoff::room(word("to"), room["window"].as_u64(), room["used"].as_u64().unwrap_or(0), message),
            };
            let news = &all[(start as usize).min(end)..end];
            due.text = handoff::compose(&note, news);
            if note.to == "codex" {
                due.messages = handoff::messages(&note, news);
            }
        }
        Ok(Some(due))
    }

    /// When it fails, the next message carries the note again.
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
    if own(session).is_some() { "claude" } else if codex_sessions::own(session).is_some() { "codex" } else if muse_sessions::own(session).is_some() { "muse" } else { "devin" }
}

/// For the interface: without the text of the handover note.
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
        None if codex_sessions::own(session).is_some() => app.state::<Codex>().history(app, codex_sessions::own(session).unwrap_or_default()),
        None if muse_sessions::own(session).is_some() => app.state::<Muse>().history(app, muse_sessions::own(session).unwrap_or_default()),
        None => Ok(devin.replay(app, session, &about["cwd"], &about["folders"]).await?.0),
    }
}

async fn create(app: &AppHandle, devin: &Devin, claude: &Sessions, agent: &str, about: &Value) -> Result<Opened, String> {
    let cwd = about["cwd"].as_str().unwrap_or_default();
    let mut made = if agent == "claude" {
        claude.create(app, cwd, about["title"].as_str().unwrap_or_default(), strings(&about["folders"]), false).await?
    } else if agent == "codex" {
        app.state::<Codex>().create(app, cwd, about["title"].as_str().unwrap_or_default(), strings(&about["folders"]), false).await?
    } else if agent == "muse" {
        app.state::<Muse>().create(app, cwd, about["title"].as_str().unwrap_or_default(), strings(&about["folders"]), false, false)?
    } else {
        devin.create(app, cwd, false).await?
    };
    let session = made["sessionId"].as_str().ok_or("The agent did not start a session")?.to_owned();
    Ok(Opened { session, history: Vec::new(), options: made["configOptions"].take(), created: true })
}

/// Opens the agent session that exists, or creates it if there never was one.
async fn open(app: &AppHandle, devin: &Devin, claude: &Sessions, agent: &str, about: &Value) -> Result<Opened, String> {
    let Some(session) = about["parts"][agent].as_str().map(str::to_owned) else { return create(app, devin, claude, agent, about).await };
    let opened = match own(&session) {
        Some(id) => claude.reopen(app, id, strings(&about["folders"])).await,
        None if codex_sessions::own(&session).is_some() => app.state::<Codex>().reopen(app, codex_sessions::own(&session).unwrap_or_default(), strings(&about["folders"])).await,
        None if muse_sessions::own(&session).is_some() => app.state::<Muse>().reopen(app, muse_sessions::own(&session).unwrap_or_default(), strings(&about["folders"])),
        None => devin.replay(app, &session, &about["cwd"], &about["folders"]).await,
    };
    match opened {
        Ok((history, mut answer)) => Ok(Opened { session, history, options: answer["configOptions"].take(), created: false }),
        // Agents do not store sessions that never received a message.
        Err(_) if about["used"][agent] != true => create(app, devin, claude, agent, about).await,
        Err(e) => Err(e),
    }
}

/// The part of the conversation held by the active agent that is not in the app's record yet.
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

/// Moves the session to the other agent. `about` holds `cwd`, `title` and `folders`; `unfinished` is a message not dealt with yet.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn switch_agent(
    app: AppHandle, combined: State<'_, Combined>, devin: State<'_, Devin>, claude: State<'_, Sessions>,
    session: String, link: Option<String>, to: String, about: Value, unfinished: Option<String>,
) -> Answer {
    let store = combined.store(&app)?;
    let from = agent_of(&session);
    if !["devin", "claude", "codex", "muse"].contains(&to.as_str()) || from == to {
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
    // The other agent is prepared before anything is written down, so a failure here leaves no half-moved session.
    let target = match open(&app, &devin, &claude, &to, &state).await {
        Ok(target) => target,
        // Its earlier session is gone, for example deleted elsewhere. A new one is told everything instead.
        Err(e) if state["parts"][&to].is_string() => {
            let made = create(&app, &devin, &claude, &to, &state).await.map_err(|_| e)?;
            state["seen"][&to] = Value::Null;
            made
        }
        Err(e) => return Err(e),
    };
    // A folder that is not a git repository has no safe point; the switch happens anyway.
    let point = snapshot::take(&cwd, &id).await.ok();
    let divider = json!({ "sessionUpdate": "agent_switch", "from": from, "to": to, "point": point });
    done.push(divider.clone());
    store.append_all(&id, &done)?;

    let all = store.read(&id)?;
    let returning = state["seen"][&to].as_u64();
    let start = (returning.unwrap_or(0) as usize).min(all.len());
    let news = &all[start..];
    let transcript = Combined::folder(&app)?.join(format!("{id}.md"));
    std::fs::write(&transcript, handoff::transcript(&all)).map_err(|e| format!("Could not save the transcript: {e}"))?;
    let place = crate::place::Place::of(&cwd);
    let reachable = crate::place::hand_over(&place, &transcript).await?;
    let mark = uuid::Uuid::new_v4().simple().to_string()[..8].to_owned();
    let inside = place.inside(&cwd.to_string_lossy());
    let note = handoff::compose(
        &handoff::Note {
            id: &mark, from, to: &to, cwd: &inside, returning: returning.is_some(), unfinished: unfinished.is_some(), transcript: &reachable,
            room: handoff::room(&to, None, 0, 0),
        },
        news,
    );
    handoff::seen(&mut state, from, all.len());
    state["parts"][&to] = target.session.clone().into();
    state["active"] = to.clone().into();
    state["handoff"] = json!({
        "id": mark, "text": note, "from": from, "to": to, "cwd": inside, "returning": returning.is_some(), "unfinished": unfinished.is_some(),
        "transcript": reachable, "start": start, "end": all.len(),
    });
    store.describe(&id, state)?;
    // Only one agent may work, and Claude can start turns by itself as long as its process lives.
    if let Some(id) = own(&session) {
        claude.keep(&app, id)?;
        claude.close(id).await;
    } else if let Some(id) = codex_sessions::own(&session) {
        app.state::<Codex>().keep(&app, id)?;
        app.state::<Codex>().close(id).await;
    } else if let Some(id) = muse_sessions::own(&session) {
        app.state::<Muse>().keep(&app, id)?;
        app.state::<Muse>().close(id).await;
    }
    Ok(json!({ "link": shown(store.about(&id)?), "session": target.session, "configOptions": target.options, "created": target.created, "divider": divider }))
}

/// The whole conversation of a combined session, with its active agent ready to use.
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
            None if codex_sessions::own(session).is_some() => app.state::<Codex>().delete(&app, codex_sessions::own(session).unwrap_or_default()).await,
            None if muse_sessions::own(session).is_some() => app.state::<Muse>().delete(&app, muse_sessions::own(session).unwrap_or_default()).await,
            None => devin.request(&app, "session/delete", json!({ "sessionId": session })).await,
        };
        // Agents do not store a session that never received a message.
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
