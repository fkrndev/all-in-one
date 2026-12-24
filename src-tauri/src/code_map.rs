//! Peta kode: server MCP `codebase-memory-mcp` (MIT) yang disertakan di setiap sesi, supaya agent bisa mencari di proyek
//! besar tanpa membaca file satu per satu. Agent sendiri yang memutuskan kapan memakainya.
//! Pemasang resminya tidak dipakai, karena ia mengubah pengaturan semua agent di komputer. Di sini programnya hanya
//! diunduh sekali, dicocokkan dengan checksum di bawah, lalu disebut saat sesi dibuka.

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};

const VERSION: &str = "0.13.0";
const ARCHIVE: &str = "codebase-memory-mcp-windows-amd64.zip";
const CHECKSUM: &str = "8b73424bf60e94f74ab8a87476d69f999c6285400ef9e3e42cf391e7ad5f5f1e";
const PROGRAM: &str = "codebase-memory-mcp.exe";
const SERVER: &str = "code-map";
/// Hanya membaca, atau hanya menulis ke indeksnya sendiri, jadi tidak perlu ditanyakan setiap kali.
const HARMLESS: [&str; 13] = [
    "index_repository", "index_status", "list_projects", "search_graph", "search_code", "query_graph", "trace_path",
    "get_code_snippet", "get_file_outline", "get_graph_schema", "get_architecture", "check_index_coverage", "detect_changes",
];

#[derive(Clone, Default)]
enum Status {
    #[default]
    Missing,
    Downloading,
    Failed(String),
}

#[derive(Default)]
pub struct CodeMap {
    on: AtomicBool,
    status: Mutex<Status>,
}

fn data(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| e.to_string())
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data(app)?.join("tools").join(format!("codebase-memory-mcp-{VERSION}")))
}

fn program(app: &AppHandle) -> Result<PathBuf, String> {
    match std::env::var_os("AIO_CODE_MAP") {
        Some(path) => Ok(path.into()),
        None => Ok(folder(app)?.join(PROGRAM)),
    }
}

/// Indeks dan pertemuan prosesnya di folder aplikasi ini, supaya tidak bercampur dengan pemasangan lain.
fn environment(app: &AppHandle) -> Result<Vec<(&'static str, String)>, String> {
    let home = data(app)?.join("code-map");
    let cache = home.join("indexes");
    let runtime = home.join("run");
    for path in [&cache, &runtime] {
        std::fs::create_dir_all(path).map_err(|e| format!("Could not create {}: {e}", path.display()))?;
    }
    Ok(vec![
        ("CBM_CACHE_DIR", cache.display().to_string()),
        ("CBM_RUNTIME_DIR", runtime.display().to_string()),
        // Mengindeks proyek besar bisa memakan lebih dari 1 GB kalau dibiarkan.
        ("CBM_MEM_BUDGET_MB", "1024".to_owned()),
    ])
}

/// Program dan lingkungannya, kalau dinyalakan dan sudah terpasang.
fn ready(app: &AppHandle) -> Option<(PathBuf, Vec<(&'static str, String)>)> {
    let program = program(app).ok().filter(|path| path.is_file())?;
    app.state::<CodeMap>().on.load(Ordering::Relaxed).then(|| environment(app).ok()).flatten().map(|environment| (program, environment))
}

/// Daftar server untuk `session/new` dan `session/load` Devin.
pub fn for_devin(app: &AppHandle) -> Value {
    let Some((program, environment)) = ready(app) else { return json!([]) };
    let environment: Vec<_> = environment.iter().map(|(name, value)| json!({ "name": name, "value": value })).collect();
    json!([{ "name": SERVER, "command": program, "args": [], "env": environment }])
}

/// Argumen tambahan untuk Claude Code.
pub fn for_claude(app: &AppHandle) -> Vec<OsString> {
    let Some((program, environment)) = ready(app) else { return Vec::new() };
    let environment: serde_json::Map<_, _> = environment.into_iter().map(|(name, value)| (name.to_owned(), value.into())).collect();
    let config = json!({ "mcpServers": { SERVER: { "command": program, "args": [], "env": environment } } });
    // Lewat berkas, karena tanda kutip di baris perintah Windows mudah rusak.
    // Program pengganti saat tes punya berkas sendiri, supaya tidak menimpa milik aplikasi yang sedang dipakai.
    let name = if std::env::var_os("AIO_CODE_MAP").is_some() { "claude-test.json" } else { "claude.json" };
    let Ok(path) = data(app).map(|dir| dir.join("code-map").join(name)) else { return Vec::new() };
    if std::fs::write(&path, config.to_string()).is_err() {
        return Vec::new();
    }
    let allowed = HARMLESS.map(|tool| format!("mcp__{SERVER}__{tool}")).join(",");
    vec!["--mcp-config".into(), path.into(), "--allowedTools".into(), allowed.into()]
}

fn report(app: &AppHandle) -> Value {
    let map = app.state::<CodeMap>();
    let installed = program(app).is_ok_and(|path| path.is_file());
    let (status, error) = match &*map.status.lock().unwrap() {
        _ if installed => ("ready", None),
        Status::Missing => ("missing", None),
        Status::Downloading => ("downloading", None),
        Status::Failed(error) => ("failed", Some(error.clone())),
    };
    json!({ "on": map.on.load(Ordering::Relaxed), "status": status, "error": error, "harmless": HARMLESS })
}

/// Menyalakan atau mematikan, dan mengunduh programnya di latar kalau belum ada. Berlaku untuk sesi yang dibuka sesudahnya.
#[tauri::command]
pub fn code_map(app: AppHandle, map: State<'_, CodeMap>, on: Option<bool>) -> Value {
    if let Some(on) = on {
        map.on.store(on, Ordering::Relaxed);
        let missing = !program(&app).is_ok_and(|path| path.is_file());
        let mut status = map.status.lock().unwrap();
        if on && missing && !matches!(*status, Status::Downloading) {
            *status = Status::Downloading;
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let result = install(&app).await;
                *app.state::<CodeMap>().status.lock().unwrap() = result.map_or_else(Status::Failed, |()| Status::Missing);
                let _ = app.emit("code-map", report(&app));
            });
        }
    }
    report(&app)
}

async fn install(app: &AppHandle) -> Result<(), String> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("The code map is only available on 64-bit Windows for now.".into());
    }
    let place = folder(app)?;
    let draft = place.with_extension("part");
    // Sisa unduhan yang terputus.
    let _ = std::fs::remove_dir_all(&draft);
    std::fs::create_dir_all(&draft).map_err(|e| e.to_string())?;
    let result = fetch(app, &draft, &place).await;
    let _ = std::fs::remove_dir_all(&draft);
    result
}

async fn fetch(app: &AppHandle, draft: &Path, place: &Path) -> Result<(), String> {
    // `curl` dan `tar` bawaan Windows, dengan jalur lengkap supaya tidak tertukar dengan program lain di PATH.
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows folder not found")?).join("System32");
    let archive = draft.join(ARCHIVE);
    let url = format!("https://github.com/DeusData/codebase-memory-mcp/releases/download/v{VERSION}/{ARCHIVE}");
    let (archive_text, draft_text) = (archive.display().to_string(), draft.display().to_string());
    crate::run(system.join("curl.exe"), &["-fsSL", "--proto", "=https", "--proto-redir", "=https", "--retry", "2", "-o", &archive_text, &url], 1800)
        .await
        .map_err(|e| format!("The download failed: {e}"))?;
    let path = archive.clone();
    let sum = tauri::async_runtime::spawn_blocking(move || checksum(&path)).await.map_err(|e| e.to_string())??;
    if sum != CHECKSUM {
        return Err("The downloaded file is not the expected one, so it was deleted.".into());
    }
    crate::run(system.join("tar.exe"), &["-xf", &archive_text, "-C", &draft_text, PROGRAM, "LICENSE", "THIRD_PARTY_NOTICES.md"], 300)
        .await
        .map_err(|e| format!("The download could not be unpacked: {e}"))?;
    std::fs::remove_file(&archive).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(place);
    std::fs::rename(draft, place).map_err(|e| format!("The code map could not be put in place: {e}"))?;
    // Batas supaya indeks tidak menghabiskan disk. Kalau gagal, bawaannya tetap bisa dipakai.
    for (name, value) in [("index_min_free_disk_mb", "4096"), ("index_cache_max_mb", "8192")] {
        if let Err(e) = configure(&place.join(PROGRAM), &environment(app)?, name, value).await {
            eprintln!("code map: {name}: {e}");
        }
    }
    Ok(())
}

async fn configure(program: &Path, environment: &[(&str, String)], name: &str, value: &str) -> Result<(), String> {
    let mut command = tokio::process::Command::new(program);
    command.args(["config", "set", name, value]).envs(environment.iter().map(|(name, value)| (name, value))).stdin(std::process::Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(std::time::Duration::from_secs(30), command.output()).await.map_err(|_| "took too long".to_owned())?.map_err(|e| e.to_string())?;
    if output.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&output.stderr).trim().to_owned()) }
}

fn checksum(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut chunk = vec![0; 1 << 20];
    loop {
        match file.read(&mut chunk).map_err(|e| e.to_string())? {
            0 => break,
            count => hash.update(&chunk[..count]),
        }
    }
    Ok(hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_changed_download_is_noticed() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("x");
        std::fs::write(&path, "abc").unwrap();
        assert_eq!(checksum(&path).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_ne!(checksum(&path).unwrap(), CHECKSUM);
        assert!(CHECKSUM.len() == 64 && !HARMLESS.contains(&"delete_project"));
    }
}
