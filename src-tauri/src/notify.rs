//! Tells the user something while they are not looking at the All in One Code window.

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, UserAttentionType, WebviewWindow};

/// The alarm stops by itself after about five minutes.
const GIVE_UP: f64 = 300.0;

/// The number of the alarm that is ringing; an older one stops as soon as the number changes.
#[derive(Default)]
pub struct Alarm(Arc<AtomicU32>);

/// Asks the interface to ring every `seconds` seconds. The time is kept here, because timers in a minimized
/// window are slowed down to once a minute.
#[tauri::command]
pub fn start_ring(app: AppHandle, alarm: State<'_, Alarm>, seconds: f64) {
    let seconds = seconds.clamp(4.0, 60.0);
    let current = alarm.0.clone();
    let mine = current.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn(async move {
        for _ in 0..(GIVE_UP / seconds) as u32 {
            tokio::time::sleep(Duration::from_secs_f64(seconds)).await;
            if current.load(Ordering::Relaxed) != mine || app.emit("ring", ()).is_err() {
                break;
            }
        }
    });
}

#[tauri::command]
pub fn stop_ring(alarm: State<'_, Alarm>) {
    alarm.0.fetch_add(1, Ordering::Relaxed);
}

/// The Windows notification and the flashing taskbar button. The interface plays the sound, so the notification itself is silent.
#[tauri::command(async)]
pub fn notify(window: WebviewWindow, session: String, title: String, body: String, urgent: bool, toast: bool) -> Result<(), String> {
    let kind = if urgent { UserAttentionType::Critical } else { UserAttentionType::Informational };
    let _ = window.request_user_attention(Some(kind));
    if toast { show(window.app_handle(), session, &title, &body, urgent) } else { Ok(()) }
}

/// Stops the flashing and takes the notifications away, once the user is back or nothing is waiting anymore.
#[tauri::command(async)]
pub fn calm(window: WebviewWindow) {
    let _ = window.request_user_attention(None);
    #[cfg(windows)]
    {
        use windows::UI::Notifications::ToastNotificationManager;
        let id = windows::core::HSTRING::from(&window.app_handle().config().identifier);
        // This fails when there never was one, which is fine.
        let _ = ToastNotificationManager::History().and_then(|all| all.ClearWithId(&id));
    }
}

fn open_session(app: &AppHandle, session: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("open-session", session);
    }
}

#[cfg(windows)]
fn show(app: &AppHandle, session: String, title: &str, body: &str, urgent: bool) -> Result<(), String> {
    use tauri_winrt_notification::{Duration, Toast};
    let id = register(app).map_err(|e| format!("Could not register notifications: {e}"))?;
    let app = app.clone();
    let toast = Toast::new(&id).title(title).text1(body).sound(None).on_activated(move |_| {
        open_session(&app, &session);
        Ok(())
    });
    // Both close by themselves: after about 25 seconds when the agent needs the user, otherwise after about 5.
    let toast = if urgent { toast.duration(Duration::Long).add_button("Open All in One Code", "open") } else { toast };
    toast.show().map_err(|e| format!("Could not show a notification: {e}"))
}

#[cfg(not(windows))]
fn show(_: &AppHandle, _: String, _: &str, _: &str, _: bool) -> Result<(), String> {
    Ok(())
}

/// Windows only shows notifications from applications it knows. Registering here makes
/// All in One Code appear with its own name and icon, without an installer.
#[cfg(windows)]
fn register(app: &AppHandle) -> Result<String, Box<dyn std::error::Error>> {
    // The identifier keeps the old name on purpose: changing it would lose the settings already stored.
    let id = app.config().identifier.clone();
    let folder = app.path().app_local_data_dir()?;
    std::fs::create_dir_all(&folder)?;
    // Windows remembers pictures by file name, so a new icon needs a new name.
    let icon = folder.join("notification-2.png");
    if !icon.is_file() {
        let _ = std::fs::remove_file(folder.join("notification.png"));
        std::fs::write(&icon, include_bytes!("../icons/128x128.png"))?;
    }
    let key = windows_registry::CURRENT_USER.create(format!(r"Software\Classes\AppUserModelId\{id}"))?;
    key.set_string("DisplayName", "All in One Code")?;
    key.set_string("IconUri", icon.to_string_lossy().as_ref())?;
    Ok(id)
}
