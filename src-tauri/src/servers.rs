//! The app's built-in MCP servers that come with every session, in the shape each agent asks for.
//! The user's own MCP settings are not touched.

use crate::relay::{self, Relay};
use crate::place::Place;
use crate::team::Team;
use crate::{agenda, chats, code_map, computer, crossing, env_file, extras, lsp, notebook, preview, wake};
use serde_json::{Value, json};
use std::ffi::OsString;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

type Entry = (&'static str, Way);

/// How an agent reaches a server: at an address of this app with a key, or by starting a program.
enum Way {
    Web(String, String),
    Program(PathBuf, Vec<String>, Vec<(&'static str, String)>),
}

/// The servers Muse may use, each with a few words about it. It runs on a computer of Meta, so the app passes its requests on.
pub fn for_muse(app: &AppHandle) -> Vec<(&'static str, &'static str)> {
    let all = [
        (app.state::<preview::Preview>().usable(), preview::SERVER, "a browser the user sees: open pages, read, click, take screenshots, start the dev server"),
        (true, extras::SERVER, "recall this session, show a file, chart or drawing, make a mind map or slides, read the user's terminal, services"),
        (chats::linked(app), chats::SERVER, "the user's own WhatsApp: read, search, send, watch an incoming chat or set up auto-replies"),
        (true, agenda::SERVER, "scheduled tasks"),
        (true, wake::SERVER, "resume here later, watch files or API changes, notify the user, run workflows"),
        (true, env_file::SERVER, "ask the user for keys and other values with a form"),
        (app.state::<notebook::Notebook>().on(), notebook::SERVER, "notes about this project that all agents share"),
        (app.state::<crossing::Crossing>().on(), crossing::SERVER, "the user's other sessions"),
        (true, lsp::SERVER, "definitions, references and problems in the code"),
        (app.state::<computer::Computer>().on(), computer::SERVER, "see and use other programs on this computer"),
        (app.state::<Team>().on(), "claude", "ask Claude, another coding agent, for help"),
        (app.state::<Team>().on(), "devin", "ask Devin, another coding agent, for help"),
    ];
    all.into_iter().filter(|(on, ..)| *on).map(|(_, name, about)| (name, about)).collect()
}

/// `caller` is the session that asks; `team` the name of the other agent it may ask for help.
async fn entries(app: &AppHandle, cwd: &str, caller: &str, team: Option<&'static str>) -> Vec<Entry> {
    let place = Place::of(cwd);
    // For another place these servers are this very program, which only Windows can start. WSL can ask Windows to; another computer cannot.
    if matches!(place, Place::Ssh(_)) {
        return Vec::new();
    }
    // The code map reads the project itself, and does not know Linux paths.
    let mut out: Vec<Entry> = code_map::ready(app).filter(|_| !place.remote()).map(|(program, environment)| (code_map::SERVER, Way::Program(program, Vec::new(), environment))).into_iter().collect();
    let page = app.state::<preview::Preview>().usable().then_some(preview::SERVER);
    // Helper sessions cannot call the other agent, do not propose schedules, and do not know about other sessions.
    let agenda = team.map(|_| agenda::SERVER);
    let env = team.map(|_| env_file::SERVER);
    let extra = team.map(|_| extras::SERVER);
    let crossing = team.filter(|_| app.state::<crossing::Crossing>().on()).map(|_| crossing::SERVER);
    let notes = team.filter(|_| app.state::<notebook::Notebook>().on()).map(|_| notebook::SERVER);
    let computer = team.filter(|_| app.state::<computer::Computer>().on()).map(|_| computer::SERVER);
    let talks = team.filter(|_| chats::linked(app)).map(|_| chats::SERVER);
    // Whoever may ask Claude for help is Devin.
    let wake = team.filter(|other| *other == "claude").map(|_| wake::SERVER);
    // Claude Code has its own tools for language servers. They run next to the project, so not for one on another computer.
    let language = wake.filter(|_| !place.remote()).map(|_| lsp::SERVER);
    let mut map = if place.remote() || extra.is_none() { None } else { code_map::prepare(app, cwd).await };
    for kind in page.into_iter().chain(agenda).chain(env).chain(extra).chain(notes).chain(crossing).chain(computer).chain(talks).chain(wake).chain(language).chain(team.filter(|_| app.state::<Team>().on())).chain(team.filter(|_| app.state::<Team>().on() && crate::muse_link::connected(app)).map(|_| "muse")) {
        let relay = app.state::<Relay>();
        let about = if kind == extras::SERVER { map.take().unwrap_or_default() } else { String::new() };
        // Those that show their steps by themselves.
        let fill = |seat: &mut relay::Seat| {
            seat.steps = kind == extras::SERVER && (wake.is_some() || caller.starts_with("codex:"));
            seat.map = about;
        };
        let way = if place.remote() {
            relay.entry(app, kind, cwd, caller, fill).await.map(|(program, args, environment)| Way::Program(program, args, environment))
        } else {
            relay.visit(app, kind, cwd, caller, fill).await.map(|(address, key)| Way::Web(address, key))
        };
        out.extend(way.map(|way| (kind, way)));
    }
    if place.remote() {
        for (_, way) in &mut out {
            let Way::Program(program, _, environment) = way else { continue };
            *program = place.inside(&program.to_string_lossy()).into();
            // WSL hands only the variables named here to a Windows program.
            let names = environment.iter().map(|(name, _)| *name).collect::<Vec<_>>().join(":");
            environment.push(("WSLENV", names));
        }
    }
    out
}

/// For `session/new` and `session/load`.
pub async fn for_devin(app: &AppHandle, cwd: &str, caller: &str, helper: bool) -> Value {
    entries(app, cwd, caller, (!helper).then_some("claude"))
        .await
        .into_iter()
        .map(|(name, way)| {
            let (program, args, environment) = match way {
                Way::Web(address, key) => return json!({ "type": "http", "name": name, "url": address, "headers": [{ "name": "Authorization", "value": format!("Bearer {key}") }] }),
                Way::Program(program, args, environment) => (program, args, environment),
            };
            let environment: Vec<_> = environment.iter().map(|(name, value)| json!({ "name": name, "value": value })).collect();
            json!({ "name": name, "command": program, "args": args, "env": environment })
        })
        .collect()
}

/// The `config` of a Codex thread.
pub async fn for_codex(app: &AppHandle, cwd: &str, caller: &str, helper: bool) -> Value {
    let mut config = serde_json::Map::new();
    for (name, way) in entries(app, cwd, caller, (!helper).then_some("devin")).await {
        let mut server = match way {
            Way::Web(address, key) => json!({ "url": address, "http_headers": { "Authorization": format!("Bearer {key}") } }),
            Way::Program(program, args, environment) => json!({ "command": program, "args": args, "env": environment.into_iter().map(|(name, value)| (name.to_owned(), value.into())).collect::<serde_json::Map<_, _>>() }),
        };
        // The app asks the user itself where that is needed.
        server["default_tools_approval_mode"] = "approve".into();
        server["tool_timeout_sec"] = 3600.into();
        if name == code_map::SERVER {
            server["enabled_tools"] = json!(code_map::HARMLESS);
        }
        config.insert(format!("mcp_servers.{name}"), server);
    }
    config.into()
}

/// Extra arguments for Claude Code. The list goes through a file, because quotes on a Windows command line break easily.
pub async fn for_claude(app: &AppHandle, cwd: &str, caller: &str, helper: bool) -> Vec<OsString> {
    let entries = entries(app, cwd, caller, (!helper).then_some("devin")).await;
    if entries.is_empty() {
        return Vec::new();
    }
    let mut allowed = Vec::new();
    let mut servers = serde_json::Map::new();
    for (name, way) in entries {
        let tools = if name == code_map::SERVER { code_map::HARMLESS.map(str::to_owned).to_vec() } else { relay::names(name) };
        allowed.extend(tools.iter().map(|tool| format!("mcp__{name}__{tool}")));
        servers.insert(name.to_owned(), match way {
            Way::Web(address, key) => json!({ "type": "http", "url": address, "headers": { "Authorization": format!("Bearer {key}") } }),
            Way::Program(program, args, environment) => json!({ "command": program, "args": args, "env": environment.into_iter().map(|(name, value)| (name.to_owned(), value.into())).collect::<serde_json::Map<_, _>>() }),
        });
    }
    // Long pasted texts lie outside the project. The list is split at commas and spaces, so a path with one cannot be named.
    if let Some(path) = crate::loose::pasted(app).map(|path| Place::of(cwd).inside(&path.to_string_lossy()).replace('\\', "/")).filter(|path| !path.contains([',', ' ', '(', ')'])) {
        let path = match path.split_once(":/") {
            Some((drive, rest)) => format!("{}/{rest}", drive.to_lowercase()),
            None => path.trim_start_matches('/').to_owned(),
        };
        allowed.push(format!("Read(//{path}/**)"));
    }
    let mut hash = DefaultHasher::new();
    // Tests and the app in use must not overwrite each other.
    (caller, std::env::current_exe().ok()).hash(&mut hash);
    let Ok(folder) = app.path().app_local_data_dir().map(|dir| dir.join("servers")) else { return Vec::new() };
    let path = folder.join(format!("{:016x}.json", hash.finish()));
    if std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&path, json!({ "mcpServers": servers }).to_string())).is_err() {
        return Vec::new();
    }
    vec!["--mcp-config".into(), Place::of(cwd).inside(&path.to_string_lossy()).into(), "--allowedTools".into(), allowed.join(",").into()]
}
