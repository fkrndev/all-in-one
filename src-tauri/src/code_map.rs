//! Code map: the MCP server `codebase-memory-mcp` (MIT), included in every session, so that agents can search a large
//! project without reading file after file. The agent decides when to use it.
//! Its official installer is not used, because it changes the settings of every agent on the computer. Here the program is only
//! downloaded once, checked against the checksum below, and named when a session starts.

use crate::download::{self, Archive};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};

const VERSION: &str = "0.13.0";
const ARCHIVE: Archive = Archive {
    url: "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.13.0/codebase-memory-mcp-windows-amd64.zip",
    name: "codebase-memory-mcp-windows-amd64.zip",
    checksum: "8b73424bf60e94f74ab8a87476d69f999c6285400ef9e3e42cf391e7ad5f5f1e",
    members: &[PROGRAM, "LICENSE", "THIRD_PARTY_NOTICES.md"],
};
const PROGRAM: &str = "codebase-memory-mcp.exe";
pub const SERVER: &str = "code-map";
/// Only read, or only write to its own index, so there is no need to ask every time.
pub const HARMLESS: [&str; 13] = [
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
    /// Projects indexed since the app started; from then on the map follows their changes by itself.
    prepared: Mutex<HashSet<PathBuf>>,
}

/// Below this, reading the files is just as quick; above it, indexing takes too long to do unasked.
const WORTH: std::ops::RangeInclusive<usize> = 40..=30_000;
const CODE: [&str; 33] = [
    "js", "mjs", "cjs", "jsx", "ts", "tsx", "vue", "svelte", "py", "rs", "go", "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "rb", "php", "lua", "luau", "scala", "dart", "ex", "exs", "sh", "ps1", "sql", "zig", "m",
];

fn worth(files: &str) -> bool {
    WORTH.contains(&files.lines().filter(|line| Path::new(line).extension().is_some_and(|x| CODE.contains(&x.to_string_lossy().to_lowercase().as_str()))).count())
}

/// How the map names a project, where that is certain: `D:\work\shop` becomes `D-work-shop`.
fn project(root: &str) -> Option<String> {
    let plain = root.chars().all(|c| c.is_ascii_alphanumeric() || "-_./\\:".contains(c));
    plain.then(|| root.split(['/', '\\', ':']).filter(|part| !part.is_empty()).collect::<Vec<_>>().join("-"))
}

/// Indexes the Git project around `cwd` in the background if a map helps there, and gives what agents are told about it.
pub async fn prepare(app: &AppHandle, cwd: &str) -> Option<String> {
    let (program, environment) = ready(app)?;
    let git = |args: &'static [&'static str]| {
        let mut all = vec!["-C", cwd];
        all.extend(args);
        async move { crate::run("git".into(), &all, 5).await.ok() }
    };
    let root = git(&["rev-parse", "--show-toplevel"]).await?;
    if !worth(&git(&["ls-files", "--full-name", ":/"]).await?) {
        return None;
    }
    if app.state::<CodeMap>().prepared.lock().unwrap().insert(PathBuf::from(&root)) {
        let (app, root) = (app.clone(), root.clone());
        tauri::async_runtime::spawn(async move {
            let about = json!({ "repo_path": root, "mode": "moderate" }).to_string();
            if let Err(e) = call(&program, &environment, &["cli", "--quiet", "index_repository", &about], 900).await {
                eprintln!("code map: {root}: {e}");
                // The next session may try again.
                app.state::<CodeMap>().prepared.lock().unwrap().remove(Path::new(&root));
            }
        });
    }
    Some(guide(project(&root).as_deref()))
}

/// Only what helped in tests with real agents: an overview came quicker, while lists of callers were partly wrong and cost more.
fn guide(project: Option<&str>) -> String {
    let name = project.map_or_else(|| "list_projects gives its name".to_owned(), |name| format!("project \"{name}\""));
    format!(
        " This project has a code map: an index of its functions, already made and kept up to date (server code-map, {name}). \
Start with its get_architecture when you do not know the project yet or are asked how it fits together, and use search_graph to find functions when you do not know their name. \
Its lists of callers from trace_path can miss some and mix up functions with the same name, so check them with a text search before you rely on them. When you know the name, search the files directly."
    )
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

/// The index and its process rendezvous live in this app's folder, so they do not mix with another installation.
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
        // Indexing a large project can take more than 1 GB when nothing limits it.
        ("CBM_MEM_BUDGET_MB", "1024".to_owned()),
    ])
}

/// The program and its environment, when it is on and installed.
pub fn ready(app: &AppHandle) -> Option<(PathBuf, Vec<(&'static str, String)>)> {
    let program = program(app).ok().filter(|path| path.is_file())?;
    app.state::<CodeMap>().on.load(Ordering::Relaxed).then(|| environment(app).ok()).flatten().map(|environment| (program, environment))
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

/// Turns it on or off, and downloads the program in the background if needed. Applies to sessions opened afterwards.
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

/// Sizes of files the map named, 0 for those that are not there. Their paths begin at the project's root, which can be above `cwd`.
#[tauri::command]
pub async fn file_sizes(cwd: PathBuf, files: Vec<String>) -> Vec<u64> {
    let size = |file: &String| cwd.ancestors().take(6).filter_map(|root| std::fs::metadata(root.join(file)).ok()).find(|about| about.is_file()).map_or(0, |about| about.len());
    files.iter().take(20).map(size).collect()
}

async fn install(app: &AppHandle) -> Result<(), String> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("The code map is only available on 64-bit Windows for now.".into());
    }
    let place = folder(app)?;
    download::install(&ARCHIVE, &place).await?;
    // A limit, so the index cannot fill the disk. If this fails, the default still works.
    for (name, value) in [("index_min_free_disk_mb", "4096"), ("index_cache_max_mb", "8192")] {
        if let Err(e) = configure(&place.join(PROGRAM), &environment(app)?, name, value).await {
            eprintln!("code map: {name}: {e}");
        }
    }
    Ok(())
}

async fn configure(program: &Path, environment: &[(&str, String)], name: &str, value: &str) -> Result<(), String> {
    call(program, environment, &["config", "set", name, value], 30).await
}

async fn call(program: &Path, environment: &[(&str, String)], args: &[&str], seconds: u64) -> Result<(), String> {
    let mut command = tokio::process::Command::new(program);
    command.args(args).envs(environment.iter().map(|(name, value)| (name, value))).stdin(std::process::Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(std::time::Duration::from_secs(seconds), command.output()).await.map_err(|_| "took too long".to_owned())?.map_err(|e| e.to_string())?;
    if output.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&output.stderr).trim().to_owned()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_download_matches_its_version_and_deleting_is_never_harmless() {
        assert!(ARCHIVE.url.contains(&format!("/v{VERSION}/")) && ARCHIVE.url.ends_with(ARCHIVE.name));
        assert!(!HARMLESS.contains(&"delete_project"));
    }

    #[test]
    fn only_projects_of_some_size_get_a_map() {
        let files = |n: usize, end: &str| (0..n).map(|i| format!("src/a{i}.{end}\n")).collect::<String>();
        assert!(worth(&files(40, "ts")) && worth(&files(500, "RS")));
        assert!(!worth(&files(39, "ts")) && !worth(&files(900, "png")) && !worth(&files(30_001, "js")));
        assert_eq!(project("D:/project/duet").as_deref(), Some("D-project-duet"));
        assert_eq!(project("D:/my project/x"), None);
        assert!(guide(Some("D-x")).contains("project \"D-x\"") && guide(None).contains("list_projects"));
    }
}
