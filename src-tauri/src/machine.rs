//! What this computer is doing: processor, memory, disks, network, graphics and processes, for the page that shows them.
//! Nothing is measured unless the interface asks, and everything stays on this computer.

use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::State;

/// An accounting job includes descendants whose launcher exits between samples.
/// It has no shutdown policy: only the separate job in tied.rs ends children.
pub fn watch_children() {
    #[cfg(windows)]
    imp::watch_children();
}

pub fn agent(_child: &tokio::process::Child, _name: &'static str) {
    #[cfg(windows)]
    imp::register(_child, _name);
}

#[derive(Clone, Default)]
pub struct Machine(Arc<Mutex<Option<imp::Meter>>>);

/// The numbers since the last time this was asked. `processes` adds the list of processes, which takes longer.
#[tauri::command]
pub async fn machine(machine: State<'_, Machine>, processes: bool) -> Result<Value, String> {
    let kept = machine.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut kept = kept.lock().unwrap_or_else(|e| e.into_inner());
        if kept.is_none() {
            *kept = Some(imp::Meter::new()?);
        }
        kept.as_mut().expect("made above").read(processes)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The file of a program and its icon as a PNG, asked by one of its processes. Windows keeps those of some system processes to itself.
#[tauri::command]
pub async fn program_look(id: u32, started: String) -> Value {
    tauri::async_runtime::spawn_blocking(move || imp::look(id, started.parse().unwrap_or_default()).unwrap_or(Value::Null)).await.unwrap_or(Value::Null)
}

/// Ends processes, each named with the time it started, because Windows gives the number of an ended process to a new one.
/// The time comes as text, because it is too large for a number in JavaScript. The answer lists what could not be ended.
#[tauri::command]
pub async fn end_processes(list: Vec<(u32, String)>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || list.into_iter().filter_map(|(id, started)| imp::end(id, started.parse().unwrap_or_default()).err()).collect()).await.map_err(|e| e.to_string())
}

#[cfg(not(windows))]
mod imp {
    use serde_json::Value;

    pub struct Meter;
    impl Meter {
        pub fn new() -> Result<Self, String> {
            Err("This page only works on Windows.".into())
        }
        pub fn read(&mut self, _: bool) -> Result<Value, String> {
            Err("This page only works on Windows.".into())
        }
    }
    pub fn look(_: u32, _: i64) -> Option<Value> {
        None
    }
    pub fn end(_: u32, _: i64) -> Result<(), String> {
        Err("This only works on Windows.".into())
    }
}

#[cfg(windows)]
mod imp {
    use serde_json::{Value, json};
    use std::collections::{BTreeMap, HashMap, HashSet};
    use std::time::{Duration, Instant};
    use std::sync::{Mutex, OnceLock};
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
    };
    use windows::Win32::System::Threading::GetCurrentProcess;
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible};
    use windows::Wdk::System::SystemInformation::{NtQuerySystemInformation, SYSTEM_INFORMATION_CLASS};
    use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
    use windows::Win32::System::Performance::{
        PDH_FMT, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY, PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
    };
    use windows::Win32::System::ProcessStatus::{GetPerformanceInfo, PERFORMANCE_INFORMATION};
    use windows::Win32::System::SystemInformation::{GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::{GetProcessTimes, IsProcessCritical, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE, QueryFullProcessImageNameW, TerminateProcess};
    use windows::Win32::Graphics::Gdi::{BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, GdiFlush, SelectObject};
    use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
    use windows::Win32::UI::Shell::ExtractIconExW;
    use windows::Win32::UI::WindowsAndMessaging::{DI_NORMAL, DestroyIcon, DrawIconEx, HICON};
    use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR};

    static JOB: OnceLock<usize> = OnceLock::new();
    type Identity = (u32, i64);
    static AGENTS: Mutex<Vec<(Identity, &'static str)>> = Mutex::new(Vec::new());

    pub(super) fn watch_children() {
        // SAFETY: the handle is kept for the life of the app. If Windows won't allow
        // a nested job, the process tree and the registered roots still work.
        unsafe {
            let Ok(job) = CreateJobObjectW(None, None) else { return };
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_BREAKAWAY_OK;
            if SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size_of_val(&limits) as u32).is_err()
                || AssignProcessToJobObject(job, GetCurrentProcess()).is_err() || JOB.set(job.0 as usize).is_err() {
                let _ = CloseHandle(job);
            }
        }
    }

    fn members(count: usize) -> HashSet<u32> {
        let Some(job) = JOB.get() else { return HashSet::new() };
        // JOBOBJECT_BASIC_PROCESS_ID_LIST: two DWORD counts, then pointer-sized IDs.
        let header = 8 / size_of::<usize>();
        let mut data = vec![0usize; header + count + 64];
        // SAFETY: the buffer is aligned for the header and the array and sized in bytes.
        unsafe {
            if QueryInformationJobObject(Some(HANDLE(*job as _)), JobObjectBasicProcessIdList, data.as_mut_ptr().cast(), size_of_val(data.as_slice()) as u32, None).is_err() {
                return HashSet::new();
            }
        }
        data[header..].iter().filter(|&&id| id != 0).map(|&id| id as u32).collect()
    }

    pub(super) fn register(child: &tokio::process::Child, name: &'static str) {
        let (Some(id), Some(raw)) = (child.id(), child.raw_handle()) else { return };
        let mut times = [FILETIME::default(); 4];
        let [made, exit, kernel, user] = &mut times;
        // SAFETY: child owns the handle and all four output slots are distinct.
        if unsafe { GetProcessTimes(HANDLE(raw.cast()), made, exit, kernel, user) }.is_ok() {
            let started = (made.dwHighDateTime as i64) << 32 | made.dwLowDateTime as i64;
            let mut roots = AGENTS.lock().unwrap();
            if roots.len() >= 256 && roots.len().is_multiple_of(128) {
                if let Ok(list) = all() {
                    let live: HashSet<_> = list.iter().map(|p| (p.id, p.started)).collect();
                    roots.retain(|(key, _)| live.contains(key));
                }
            }
            roots.push(((id, started), name));
        }
    }

    fn windows_with_ui() -> HashSet<u32> {
        unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> BOOL {
            // SAFETY: EnumWindows calls us synchronously with the set below.
            unsafe {
                if IsWindowVisible(hwnd).as_bool() {
                    let mut pid = 0;
                    GetWindowThreadProcessId(hwnd, Some(&mut pid));
                    (*(data.0 as *mut HashSet<u32>)).insert(pid);
                }
            }
            BOOL(1)
        }
        let mut pids = HashSet::new();
        // SAFETY: the callback borrows this local for this call only.
        let _ = unsafe { EnumWindows(Some(visit), LPARAM((&raw mut pids) as isize)) };
        pids
    }

    /// Values above 100 percent are kept; without this, Windows cuts them off, also for the speed of the processor.
    const NOCAP: u32 = 0x8000;
    /// The first numbers need two looks with some time between them.
    const FIRST: Duration = Duration::from_millis(500);

    /// The counters, by the name they are looked up with. English names work in every language of Windows.
    const COUNTERS: [(&str, &str); 12] = [
        ("cpu", r"\Processor Information(*)\% Processor Utility"),
        ("speed", r"\Processor Information(_Total)\% Processor Performance"),
        ("idle", r"\PhysicalDisk(*)\% Idle Time"),
        ("read", r"\PhysicalDisk(*)\Disk Read Bytes/sec"),
        ("write", r"\PhysicalDisk(*)\Disk Write Bytes/sec"),
        ("wait", r"\PhysicalDisk(*)\Avg. Disk sec/Transfer"),
        ("in", r"\Network Interface(*)\Bytes Received/sec"),
        ("out", r"\Network Interface(*)\Bytes Sent/sec"),
        ("width", r"\Network Interface(*)\Current Bandwidth"),
        ("gpu", r"\GPU Engine(*)\Utilization Percentage"),
        ("gpu-memory", r"\GPU Adapter Memory(*)\Dedicated Usage"),
        ("gpu-shared", r"\GPU Adapter Memory(*)\Shared Usage"),
    ];

    pub struct Meter {
        query: PDH_HQUERY,
        counters: HashMap<&'static str, PDH_HCOUNTER>,
        cores: u32,
        name: String,
        base: u32,
        /// Processor time and bytes moved of every process at the last look at them.
        before: Option<(Instant, HashMap<(u32, i64), (i64, u64)>)>,
        looked: Option<Instant>,
        origins: HashMap<Identity, &'static str>,
    }
    // SAFETY: the handles belong to no thread, and the mutex around the meter lets one thread use them at a time.
    unsafe impl Send for Meter {}

    impl Drop for Meter {
        fn drop(&mut self) {
            // SAFETY: the query was opened in `new` and is closed once.
            unsafe { PdhCloseQuery(self.query) };
        }
    }

    impl Meter {
        pub fn new() -> Result<Self, String> {
            let mut query = PDH_HQUERY::default();
            // SAFETY: `query` is written before it is used.
            let code = unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut query) };
            if code != 0 {
                return Err(format!("Windows did not open its performance counters (0x{code:x})."));
            }
            let mut counters = HashMap::new();
            for (name, path) in COUNTERS {
                let mut counter = PDH_HCOUNTER::default();
                // One that is missing, as on a computer without graphics, leaves only its own numbers out.
                // SAFETY: the query is open, and the path lives until the call is over.
                if unsafe { PdhAddEnglishCounterW(query, &HSTRING::from(path), 0, &mut counter) } == 0 {
                    counters.insert(name, counter);
                }
            }
            let about = windows_registry::LOCAL_MACHINE.open(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0").ok();
            Ok(Meter {
                query,
                counters,
                cores: std::thread::available_parallelism().map_or(1, |n| n.get() as u32),
                name: about.as_ref().and_then(|key| key.get_string("ProcessorNameString").ok()).unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" "),
                base: about.as_ref().and_then(|key| key.get_u32("~MHz").ok()).unwrap_or_default(),
                before: None,
                looked: None,
                origins: HashMap::new(),
            })
        }

        fn values(&self, name: &str) -> Vec<(String, f64)> {
            let Some(counter) = self.counters.get(name) else { return Vec::new() };
            let format = PDH_FMT(PDH_FMT_DOUBLE.0 | NOCAP);
            let (mut size, mut count) = (0u32, 0u32);
            // SAFETY: without a buffer, the call only tells the size it needs.
            unsafe { PdhGetFormattedCounterArrayW(*counter, format, &mut size, &mut count, None) };
            if size == 0 {
                return Vec::new();
            }
            // The names follow the items in the same buffer; `u64` gives the alignment the items need.
            let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
            let items = buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
            // SAFETY: the buffer has the size the call asked for.
            if unsafe { PdhGetFormattedCounterArrayW(*counter, format, &mut size, &mut count, Some(items)) } != 0 {
                return Vec::new();
            }
            // SAFETY: the call wrote `count` items, and their names point into the buffer, which is still alive.
            unsafe { std::slice::from_raw_parts(items, count as usize) }
                .iter()
                .filter(|item| item.FmtValue.CStatus <= 1)
                // SAFETY: as above; the format asked for makes the value a double.
                .map(|item| unsafe { (item.szName.to_string().unwrap_or_default(), item.FmtValue.Anonymous.doubleValue) })
                .filter(|(_, value)| value.is_finite())
                .collect()
        }

        pub fn read(&mut self, processes: bool) -> Result<Value, String> {
            // After a pause the averages would be those of the whole pause.
            let stale = self.looked.is_none_or(|at| at.elapsed() > Duration::from_secs(15));
            if stale {
                // SAFETY: the query is open.
                unsafe { PdhCollectQueryData(self.query) };
                self.before = None;
            }
            if processes && self.before.is_none() {
                self.before = Some((Instant::now(), all()?.iter().map(|p| ((p.id, p.started), (p.time, p.moved))).collect()));
            }
            if stale || (processes && self.before.as_ref().is_some_and(|(at, _)| at.elapsed() < FIRST)) {
                std::thread::sleep(FIRST);
            }
            // SAFETY: the query is open.
            unsafe { PdhCollectQueryData(self.query) };
            self.looked = Some(Instant::now());

            let gpu = self.values("gpu");
            let mut answer = json!({ "cpu": self.cpu(), "memory": memory()?, "disks": self.disks(), "networks": self.networks(), "gpus": self.gpus(&gpu), "up": unsafe { GetTickCount64() } / 1000 });
            if processes {
                let mut agents = AGENTS.lock().unwrap();
                let (now, list) = (Instant::now(), all()?);
                let (then, old) = self.before.take().unwrap_or_else(|| (now, HashMap::new()));
                let seconds = now.duration_since(then).as_secs_f64().max(0.001);
                let live: HashSet<_> = list.iter().map(|p| (p.id, p.started)).collect();
                agents.retain(|(key, _)| live.contains(key));
                let roots = agents.clone();
                drop(agents);
                let (own, gui) = classify(std::process::id(), &list, members(list.len()), &roots, &windows_with_ui(), &mut self.origins);
                let mut graphics: HashMap<u32, f64> = HashMap::new();
                for (id, _, _, value) in gpu.iter().filter_map(|(name, value)| engine(name).map(|(id, card, part)| (id, card, part, *value))) {
                    let most = graphics.entry(id).or_default();
                    *most = most.max(value);
                }
                answer["threads"] = list.iter().map(|p| p.threads as u64).sum::<u64>().into();
                answer["processes"] = list.iter().filter(|p| p.id != 0).map(|p| {
                    let (time, moved) = old.get(&(p.id, p.started)).copied().unwrap_or((p.time, p.moved));
                    json!({
                        "id": p.id, "parent": p.parent, "started": p.started.to_string(), "name": p.name, "own": own.contains(&p.id), "memory": p.memory,
                        "agent": self.origins.get(&(p.id, p.started)).filter(|&&tag| tag != "app"), "gui": gui.get(&p.id),
                        "cpu": (p.time - time).max(0) as f64 / 1e7 / seconds / f64::from(self.cores) * 100.0,
                        "disk": p.moved.saturating_sub(moved) as f64 / seconds, "gpu": graphics.get(&p.id).copied().unwrap_or_default().min(100.0),
                    })
                }).collect();
                self.before = Some((now, list.iter().map(|p| ((p.id, p.started), (p.time, p.moved))).collect()));
            }
            Ok(answer)
        }

        fn cpu(&self) -> Value {
            let all = self.values("cpu");
            let total = all.iter().find(|(name, _)| name == "_Total").map_or(0.0, |(_, value)| value.min(100.0));
            let mut cores: Vec<_> = all.iter().filter_map(|(name, value)| { let (group, core) = name.split_once(',')?; Some(((group.parse::<u32>().ok()?, core.parse::<u32>().ok()?), value.min(100.0))) }).collect();
            cores.sort_by_key(|(place, _)| *place);
            let speed = self.values("speed").first().map_or(0.0, |(_, percent)| percent / 100.0 * f64::from(self.base));
            json!({ "percent": total, "cores": cores.into_iter().map(|(_, value)| value).collect::<Vec<_>>(), "name": self.name, "mhz": speed, "base": self.base })
        }

        fn disks(&self) -> Vec<Value> {
            let by = |name: &str| self.values(name).into_iter().collect::<HashMap<_, _>>();
            let (read, write, wait) = (by("read"), by("write"), by("wait"));
            let mut idle = self.values("idle");
            idle.retain(|(name, _)| name != "_Total");
            idle.sort_by(|a, b| a.0.cmp(&b.0));
            // The name is the number of the disk and its letters: "0 C: D:".
            idle.into_iter().map(|(name, idle)| {
                let at = |of: &HashMap<String, f64>| of.get(&name).copied().unwrap_or_default();
                json!({ "name": name, "percent": (100.0 - idle).clamp(0.0, 100.0), "read": at(&read), "write": at(&write), "wait": at(&wait) * 1000.0 })
            }).collect()
        }

        fn networks(&self) -> Vec<Value> {
            let (out, width) = (self.values("out").into_iter().collect::<HashMap<_, _>>(), self.values("width").into_iter().collect::<HashMap<_, _>>());
            self.values("in").into_iter().filter(|(name, _)| !name.to_lowercase().contains("loopback") && !name.starts_with("isatap") && !name.contains("Teredo")).map(|(name, into)| {
                let (out, width) = (out.get(&name).copied().unwrap_or_default(), width.get(&name).copied().unwrap_or_default());
                json!({ "name": name, "in": into, "out": out, "width": width, "percent": if width > 0.0 { ((into + out) * 8.0 / width * 100.0).min(100.0) } else { 0.0 } })
            }).collect()
        }

        /// How busy each card is: its busiest part, as in the Task Manager, because the parts work next to each other.
        fn gpus(&self, engines: &[(String, f64)]) -> Vec<Value> {
            let mut cards: BTreeMap<String, HashMap<String, f64>> = BTreeMap::new();
            for (name, value) in engines {
                if let Some((_, card, part)) = engine(name) {
                    *cards.entry(card.to_owned()).or_default().entry(part.to_owned()).or_default() += value;
                }
            }
            let (own, shared) = (self.values("gpu-memory"), self.values("gpu-shared"));
            let on = |all: &[(String, f64)], card: &str| all.iter().filter(|(name, _)| name.starts_with(card)).map(|(_, value)| value).sum::<f64>();
            cards.into_iter().map(|(card, parts)| json!({ "percent": parts.values().copied().fold(0.0, f64::max).min(100.0), "memory": on(&own, &card), "shared": on(&shared, &card) })).collect()
        }
    }

    /// "pid_12_luid_0x0_0x1_phys_0_eng_3_engtype_3D" → the process, the card and its part.
    fn engine(name: &str) -> Option<(u32, &str, &str)> {
        let (id, rest) = name.strip_prefix("pid_")?.split_once('_')?;
        let at = rest.find("_eng_")?;
        Some((id.parse().ok()?, &rest[..at], &rest[at + 1..]))
    }

    fn memory() -> Result<Value, String> {
        let mut about = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        // SAFETY: the size is filled in, as the call demands.
        unsafe { GlobalMemoryStatusEx(&mut about) }.map_err(|e| e.message())?;
        let mut more = PERFORMANCE_INFORMATION::default();
        // SAFETY: the size given is that of the structure.
        let _ = unsafe { GetPerformanceInfo(&mut more, size_of::<PERFORMANCE_INFORMATION>() as u32) };
        let used = about.ullTotalPhys - about.ullAvailPhys;
        Ok(json!({
            "total": about.ullTotalPhys, "used": used, "percent": used as f64 / about.ullTotalPhys.max(1) as f64 * 100.0, "committed": about.ullTotalPageFile - about.ullAvailPageFile, "limit": about.ullTotalPageFile,
            "cached": more.SystemCache as u64 * more.PageSize as u64, "handles": more.HandleCount,
        }))
    }

    struct Process {
        id: u32,
        parent: u32,
        name: String,
        threads: u32,
        /// In steps of 100 ns, as Windows counts.
        started: i64,
        time: i64,
        memory: u64,
        moved: u64,
    }

    /// All processes at once. Opening each of them would take longer and fail for those of the system.
    fn all() -> Result<Vec<Process>, String> {
        const PROCESSES: SYSTEM_INFORMATION_CLASS = SYSTEM_INFORMATION_CLASS(5);
        const TOO_SMALL: i32 = 0xC000_0004_u32 as i32;
        let mut buffer = vec![0u64; 1 << 17];
        loop {
            let mut needed = 0;
            let size = (buffer.len() * 8) as u32;
            // SAFETY: the size given is that of the buffer.
            let status = unsafe { NtQuerySystemInformation(PROCESSES, buffer.as_mut_ptr().cast(), size, &mut needed) };
            if status.0 == TOO_SMALL && buffer.len() < 1 << 24 {
                // Some room, because new ones can start in between.
                buffer = vec![0u64; needed.max(size) as usize / 8 + (1 << 14)];
                continue;
            }
            if status.is_err() {
                return Err(format!("Windows did not list the processes (0x{:x}).", status.0));
            }
            break;
        }
        // SAFETY: a plain look at the same memory as bytes.
        let bytes = unsafe { std::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), buffer.len() * 8) };
        Ok(parse(bytes, bytes.as_ptr() as usize))
    }

    /// Reads the entries of `SYSTEM_PROCESS_INFORMATION` (64-bit). `base` is where the bytes are in memory, because names are given by address.
    fn parse(bytes: &[u8], base: usize) -> Vec<Process> {
        let (mut out, mut at) = (Vec::new(), 0usize);
        let u32_at = |at: usize| bytes.get(at..at + 4).map(|x| u32::from_le_bytes(x.try_into().expect("four bytes")));
        let u64_at = |at: usize| bytes.get(at..at + 8).map(|x| u64::from_le_bytes(x.try_into().expect("eight bytes")));
        let entry = |at: usize| -> Option<(Process, u32)> {
            let (length, address) = ((u32_at(at + 56)? & 0xffff) as usize, u64_at(at + 64)? as usize);
            let name = address.checked_sub(base).and_then(|from| bytes.get(from..from + length)).map(|name| String::from_utf16_lossy(&name.chunks_exact(2).map(|x| u16::from_le_bytes([x[0], x[1]])).collect::<Vec<_>>())).unwrap_or_default();
            let id = u64_at(at + 80)? as u32;
            Some((Process {
                id, parent: u64_at(at + 88)? as u32, name: if name.is_empty() { "System".into() } else { name }, threads: u32_at(at + 4)?, started: u64_at(at + 32)? as i64,
                time: u64_at(at + 40)? as i64 + u64_at(at + 48)? as i64, memory: u64_at(at + 8)?, moved: u64_at(at + 232)? + u64_at(at + 240)?,
            }, u32_at(at)?))
        };
        while let Some((process, next)) = entry(at) {
            out.push(process);
            if next == 0 {
                break;
            }
            at += next as usize;
        }
        out
    }

    /// A process and everything it started. A child is never older than its parent; if it is, the number was given to a new process since.
    fn family(root: u32, list: &[Process]) -> HashSet<u32> {
        let started: HashMap<u32, i64> = list.iter().map(|p| (p.id, p.started)).collect();
        let mut found = HashSet::from([root]);
        loop {
            let before = found.len();
            found.extend(list.iter().filter(|p| p.id != 0 && found.contains(&p.parent) && started.get(&p.parent).is_some_and(|at| *at <= p.started)).map(|p| p.id).collect::<Vec<_>>());
            if found.len() == before {
                return found;
            }
        }
    }

    // Process names alone cannot distinguish a desktop window from a CLI.
    fn desktop(name: &str) -> Option<&'static str> {
        match name.to_ascii_lowercase().as_str() {
            "devin.exe" | "devin desktop.exe" => Some("devin"),
            "codex.exe" | "codex desktop.exe" => Some("codex"),
            "claude.exe" | "claude code.exe" | "claude desktop.exe" => Some("claude"),
            _ => None,
        }
    }

    fn classify(
        root: u32, list: &[Process], mut own: HashSet<u32>, roots: &[(Identity, &'static str)],
        windows: &HashSet<u32>, previous: &mut HashMap<Identity, &'static str>,
    ) -> (HashSet<u32>, HashMap<u32, &'static str>) {
        let mut names = HashMap::new();
        let current: HashMap<_, _> = list.iter().map(|p| (p.id, p.started)).collect();
        own.extend(family(root, list));
        for p in list {
            if let Some(&name) = previous.get(&(p.id, p.started)) {
                own.insert(p.id);
                if name != "app" { names.insert(p.id, name); }
            }
        }
        for &((pid, start), name) in roots {
            if current.get(&pid) == Some(&start) {
                own.insert(pid);
                names.insert(pid, name);
            }
        }
        // Propagate ownership and agent labels separately, including through shells.
        loop {
            let before = (own.len(), names.len());
            for p in list {
                if p.id == 0 || !own.contains(&p.parent) || !current.get(&p.parent).is_some_and(|&at| at <= p.started) { continue; }
                own.insert(p.id);
                if let Some(&tag) = names.get(&p.parent) { names.entry(p.id).or_insert(tag); }
            }
            if before == (own.len(), names.len()) { break; }
        }
        *previous = list.iter().filter(|p| own.contains(&p.id)).map(|p| ((p.id, p.started), names.get(&p.id).copied().unwrap_or("app"))).collect();
        let mut gui = HashMap::new();
        for p in list.iter().filter(|p| !own.contains(&p.id) && windows.contains(&p.id)) {
            if let Some(name) = desktop(&p.name) {
                for id in family(p.id, list) {
                    if !own.contains(&id) { gui.entry(id).or_insert(name); }
                }
            }
        }
        (own, gui)
    }

    struct Open(HANDLE);
    impl Drop for Open {
        fn drop(&mut self) {
            // SAFETY: opened once by whoever made this, and closed once.
            let _ = unsafe { CloseHandle(self.0) };
        }
    }

    pub fn look(id: u32, started: i64) -> Option<Value> {
        let mut name = [0u16; 1024];
        let mut length = name.len() as u32;
        // SAFETY: every pointer is to a local that outlives the call, and the handle is open until the end.
        let path = unsafe {
            let process = Open(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id).ok()?);
            let mut times = [FILETIME::default(); 4];
            let [made, exit, kernel, user] = &mut times;
            GetProcessTimes(process.0, made, exit, kernel, user).ok()?;
            if ((made.dwHighDateTime as i64) << 32 | made.dwLowDateTime as i64) != started {
                return None;
            }
            QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut length).ok()?;
            String::from_utf16_lossy(&name[..length as usize])
        };
        let icon = icon(&path).map(|data| base64::Engine::encode(&base64::engine::general_purpose::STANDARD, data));
        Some(json!({ "title": title(&path), "path": path, "icon": icon }))
    }

    /// What a program calls itself, such as "Windows Explorer" for explorer.exe. The Task Manager of Windows shows the same.
    fn title(path: &str) -> Option<String> {
        let wide = HSTRING::from(path);
        // SAFETY: the buffer has the size Windows asked for, and what is found points into it with the length Windows gives.
        unsafe {
            let size = GetFileVersionInfoSizeW(&wide, None);
            if size == 0 { return None; }
            let mut data = vec![0u8; size as usize];
            GetFileVersionInfoW(&wide, None, size, data.as_mut_ptr().cast()).ok()?;
            let find = |what: &str| {
                let (mut at, mut length) = (std::ptr::null_mut(), 0u32);
                (VerQueryValueW(data.as_ptr().cast(), &HSTRING::from(what), &mut at, &mut length).as_bool() && !at.is_null() && length > 0).then_some((at as *const u16, length as usize))
            };
            let (languages, bytes) = find(r"\VarFileInfo\Translation")?;
            let languages = std::slice::from_raw_parts(languages, bytes / 2);
            languages.chunks_exact(2).find_map(|pair| {
                let (text, length) = find(&format!(r"\StringFileInfo\{:04x}{:04x}\FileDescription", pair[0], pair[1]))?;
                let text = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
                let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
                (!text.is_empty()).then(|| text.chars().take(80).collect())
            })
        }
    }

    /// The icon a program shows in the Explorer, 32 pixels wide.
    fn icon(path: &str) -> Option<Vec<u8>> {
        let (mut large, wide) = (HICON::default(), HSTRING::from(path));
        // SAFETY: the path ends with a zero and lives until the call is over; one icon is asked for, and there is room for one.
        if unsafe { ExtractIconExW(&wide, 0, Some(&mut large), None, 1) } == 0 || large.is_invalid() {
            return None;
        }
        // SAFETY: the icon was just made for this process.
        let data = unsafe { pixels(large) };
        // SAFETY: as above; it is not used after this.
        let _ = unsafe { DestroyIcon(large) };
        let (size, data) = data?;
        let mut out = Vec::new();
        let mut png = png::Encoder::new(&mut out, size, size);
        png.set_color(png::ColorType::Rgba);
        png.set_depth(png::BitDepth::Eight);
        png.write_header().ok()?.write_image_data(&data).ok()?;
        Some(out)
    }

    /// Draws the icon onto black and onto white: where both are the same, it is solid. That also works for old icons without transparency of
    /// their own.
    ///
    /// # Safety
    /// `icon` has to be a valid icon.
    unsafe fn pixels(icon: HICON) -> Option<(u32, Vec<u8>)> {
        const SIZE: i32 = 32;
        const COUNT: usize = (SIZE * SIZE * 4) as usize;
        let about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: SIZE, biHeight: -SIZE, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        // SAFETY: the canvas and the picture are made here, used only here, and released below; the picture has COUNT bytes.
        unsafe {
            let canvas = CreateCompatibleDC(None);
            let mut bytes = std::ptr::null_mut();
            let Ok(picture) = CreateDIBSection(Some(canvas), &about, DIB_RGB_COLORS, &mut bytes, None, 0) else {
                let _ = DeleteDC(canvas);
                return None;
            };
            let old = SelectObject(canvas, picture.into());
            let on = |shade: u8| {
                std::ptr::write_bytes(bytes.cast::<u8>(), shade, COUNT);
                let drawn = DrawIconEx(canvas, 0, 0, icon, SIZE, SIZE, 0, None, DI_NORMAL).is_ok();
                let _ = GdiFlush();
                drawn.then(|| std::slice::from_raw_parts(bytes.cast::<u8>(), COUNT).to_vec())
            };
            let both = on(0).zip(on(255));
            SelectObject(canvas, old);
            let _ = DeleteObject(picture.into());
            let _ = DeleteDC(canvas);
            let (black, white) = both?;
            let mut out = Vec::with_capacity(COUNT);
            for (b, w) in black.chunks_exact(4).zip(white.chunks_exact(4)) {
                let clear = (0..3).map(|i| w[i].saturating_sub(b[i])).max().unwrap_or_default();
                let solid = 255 - clear;
                let full = |x: u8| if solid == 0 { 0 } else { (u32::from(x) * 255 / u32::from(solid)).min(255) as u8 };
                out.extend([full(b[2]), full(b[1]), full(b[0]), solid]);
            }
            Some((SIZE as u32, out))
        }
    }

    pub fn end(id: u32, started: i64) -> Result<(), String> {
        if id == std::process::id() {
            return Err("This is All in One Code itself. Close its window instead.".into());
        }
        // SAFETY: every pointer is to a local that outlives the call, and the handle is open until the end.
        unsafe {
            let process = Open(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, false, id).map_err(|e| format!("{id}: Windows does not allow it, or it has already ended ({})", e.message()))?);
            let mut times = [FILETIME::default(); 4];
            let [made, exit, kernel, user] = &mut times;
            GetProcessTimes(process.0, made, exit, kernel, user).map_err(|e| format!("{id}: {}", e.message()))?;
            if ((made.dwHighDateTime as i64) << 32 | made.dwLowDateTime as i64) != started {
                return Err(format!("{id}: it has already ended"));
            }
            let mut critical = BOOL(0);
            // Ending one of these stops Windows itself. When in doubt, it is left alone.
            if IsProcessCritical(process.0, &mut critical).is_err() || critical.as_bool() {
                return Err(format!("{id}: Windows cannot run without it"));
            }
            TerminateProcess(process.0, 1).map_err(|e| format!("{id}: {}", e.message()))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn numbers_come_out() {
            let mut meter = Meter::new().unwrap();
            let x = meter.read(true).unwrap();
            assert!(x["memory"]["percent"].as_f64().is_some_and(|n| n > 0.0 && n <= 100.0), "{}", x["memory"]);
            assert!(!x["cpu"]["cores"].as_array().unwrap().is_empty() && !x["disks"].as_array().unwrap().is_empty());
            let me = x["processes"].as_array().unwrap().iter().find(|p| p["id"] == std::process::id()).unwrap();
            assert!(me["own"] == true && me["memory"].as_u64().unwrap() > 100_000 && me["name"].as_str().unwrap().ends_with(".exe"), "{me}");
            assert!(meter.read(false).unwrap()["processes"].is_null());
        }

        #[test]
        fn programs_have_their_own_icon() {
            let path = format!(r"{}\explorer.exe", std::env::var("SystemRoot").unwrap());
            assert_eq!(title(&path).as_deref(), Some("Windows Explorer"));
            assert!(title(r"C:\nothing.exe").is_none());
            let data = icon(&path).unwrap();
            let mut image = png::Decoder::new(std::io::Cursor::new(data)).read_info().unwrap();
            let mut pixels = vec![0; image.output_buffer_size().unwrap()];
            image.next_frame(&mut pixels).unwrap();
            // Something is there, and something around it is clear.
            assert!(pixels.chunks(4).any(|p| p[3] == 255) && pixels.chunks(4).any(|p| p[3] == 0));
            assert!(look(std::process::id(), 1).is_none());
        }

        #[test]
        fn only_the_right_process_is_ended() {
            let mut child = std::process::Command::new("ping").args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
            let found = all().unwrap().into_iter().find(|p| p.id == child.id()).unwrap();
            assert!(family(std::process::id(), &all().unwrap()).contains(&found.id));
            assert!(end(found.id, found.started + 1).unwrap_err().contains("already ended"));
            assert!(child.try_wait().unwrap().is_none());
            end(found.id, found.started).unwrap();
            assert_eq!(child.wait().unwrap().code(), Some(1));
            assert!(end(std::process::id(), 0).is_err());
        }

        #[test]
        fn tracks_agents_orphans_and_separate_windows() {
            let process = |id, parent, started, name: &str| Process {
                id, parent, started, name: name.into(), threads: 1, time: 0, memory: 0, moved: 0,
            };
            let mut list = vec![
                process(1, 0, 1, "aio.exe"), process(2, 1, 2, "cmd.exe"), process(3, 2, 3, "node.exe"),
                process(4, 0, 4, "Codex.exe"), process(5, 4, 5, "helper.exe"), process(6, 0, 6, "claude.exe"),
                process(7, 99, 7, "server.exe"), process(8, 7, 8, "worker.exe"),
            ];
            let mut history = HashMap::new();
            let (own, gui) = classify(1, &list, HashSet::from([7]), &[((2, 2), "devin")], &HashSet::from([4]), &mut history);
            assert_eq!(own, HashSet::from([1, 2, 3, 7, 8]));
            assert_eq!(gui, HashMap::from([(4, "codex"), (5, "codex")]));
            assert_eq!(history[&(3, 3)], "devin");
            list[1] = process(2, 0, 10, "claude.exe");
            let (own, _) = classify(1, &list, HashSet::new(), &[((2, 2), "devin")], &HashSet::new(), &mut history);
            assert!(!own.contains(&2));
            assert_eq!(history[&(3, 3)], "devin");
        }

        #[test]
        fn names_of_graphics_parts() {
            assert_eq!(engine("pid_12_luid_0x0_0x1_phys_0_eng_3_engtype_3D"), Some((12, "luid_0x0_0x1_phys_0", "eng_3_engtype_3D")));
            assert_eq!(engine("other"), None);
        }
    }
}
