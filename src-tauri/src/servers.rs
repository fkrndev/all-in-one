//! Server MCP bawaan aplikasi yang ikut di setiap sesi, dalam bentuk yang diminta masing-masing agent.
//! Pengaturan MCP milik pengguna tidak disentuh.

use crate::relay::{self, Relay};
use crate::team::Team;
use crate::{agenda, code_map, crossing, preview};
use serde_json::{Value, json};
use std::ffi::OsString;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

type Entry = (&'static str, PathBuf, Vec<String>, Vec<(&'static str, String)>);

/// `caller` adalah sesi yang meminta; `team` nama agent lain yang boleh dimintai bantuan.
async fn entries(app: &AppHandle, cwd: &str, caller: &str, team: Option<&'static str>) -> Vec<Entry> {
    let mut out: Vec<Entry> = code_map::ready(app).map(|(program, environment)| (code_map::SERVER, program, Vec::new(), environment)).into_iter().collect();
    let page = app.state::<preview::Preview>().usable().then_some(preview::SERVER);
    // Sesi pembantu tidak bisa memanggil agent lain, tidak mengusulkan jadwal, dan tidak tahu tentang sesi lain.
    let agenda = team.map(|_| agenda::SERVER);
    let crossing = team.filter(|_| app.state::<crossing::Crossing>().on()).map(|_| crossing::SERVER);
    for kind in page.into_iter().chain(agenda).chain(crossing).chain(team.filter(|_| app.state::<Team>().on())) {
        if let Some((program, args, environment)) = app.state::<Relay>().entry(app, kind, cwd, caller).await {
            out.push((kind, program, args, environment));
        }
    }
    out
}

/// Untuk `session/new` dan `session/load`.
pub async fn for_devin(app: &AppHandle, cwd: &str, caller: &str, helper: bool) -> Value {
    entries(app, cwd, caller, (!helper).then_some("claude"))
        .await
        .into_iter()
        .map(|(name, program, args, environment)| {
            let environment: Vec<_> = environment.iter().map(|(name, value)| json!({ "name": name, "value": value })).collect();
            json!({ "name": name, "command": program, "args": args, "env": environment })
        })
        .collect()
}

/// Argumen tambahan untuk Claude Code. Daftarnya lewat berkas, karena tanda kutip di baris perintah Windows mudah rusak.
pub async fn for_claude(app: &AppHandle, cwd: &str, caller: &str, helper: bool) -> Vec<OsString> {
    let entries = entries(app, cwd, caller, (!helper).then_some("devin")).await;
    if entries.is_empty() {
        return Vec::new();
    }
    let mut allowed = Vec::new();
    let mut servers = serde_json::Map::new();
    for (name, program, args, environment) in entries {
        let tools = if name == code_map::SERVER { code_map::HARMLESS.map(str::to_owned).to_vec() } else { relay::names(name) };
        allowed.extend(tools.iter().map(|tool| format!("mcp__{name}__{tool}")));
        let environment: serde_json::Map<_, _> = environment.into_iter().map(|(name, value)| (name.to_owned(), value.into())).collect();
        servers.insert(name.to_owned(), json!({ "command": program, "args": args, "env": environment }));
    }
    let mut hash = DefaultHasher::new();
    // Tes dan aplikasi yang sedang dipakai tidak boleh saling menimpa.
    (caller, std::env::current_exe().ok()).hash(&mut hash);
    let Ok(folder) = app.path().app_local_data_dir().map(|dir| dir.join("servers")) else { return Vec::new() };
    let path = folder.join(format!("{:016x}.json", hash.finish()));
    if std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&path, json!({ "mcpServers": servers }).to_string())).is_err() {
        return Vec::new();
    }
    vec!["--mcp-config".into(), path.into(), "--allowedTools".into(), allowed.join(",").into()]
}
