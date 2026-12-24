//! Memberi tahu pengguna saat jendela All in One Code tidak sedang dilihat.

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, UserAttentionType, WebviewWindow};

/// Alarm berhenti sendiri setelah sekitar lima menit.
const GIVE_UP: f64 = 300.0;

/// Nomor alarm yang sedang berbunyi; alarm lama berhenti begitu nomornya berubah.
#[derive(Default)]
pub struct Alarm(Arc<AtomicU32>);

/// Meminta tampilan berbunyi setiap `seconds` detik. Waktunya dihitung di sini karena timer di jendela yang
/// diperkecil diperlambat sampai sekali semenit.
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

/// Notifikasi Windows dan kedipan taskbar. Suaranya dimainkan tampilan, jadi notifikasinya sendiri senyap.
#[tauri::command(async)]
pub fn notify(window: WebviewWindow, session: String, title: String, body: String, urgent: bool, toast: bool) -> Result<(), String> {
    let kind = if urgent { UserAttentionType::Critical } else { UserAttentionType::Informational };
    let _ = window.request_user_attention(Some(kind));
    if toast { show(window.app_handle(), session, &title, &body, urgent) } else { Ok(()) }
}

/// Menghentikan kedipan setelah pengguna kembali.
#[tauri::command]
pub fn calm(window: WebviewWindow) {
    let _ = window.request_user_attention(None);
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
    use tauri_winrt_notification::{Scenario, Toast};
    let id = register(app).map_err(|e| format!("Could not register notifications: {e}"))?;
    let app = app.clone();
    let toast = Toast::new(&id).title(title).text1(body).sound(None).on_activated(move |_| {
        open_session(&app, &session);
        Ok(())
    });
    // Skenario pengingat tetap di layar sampai ditutup, tapi Windows mensyaratkan sebuah tombol.
    let toast = if urgent { toast.scenario(Scenario::Reminder).add_button("Open All in One Code", "open") } else { toast };
    toast.show().map_err(|e| format!("Could not show a notification: {e}"))
}

#[cfg(not(windows))]
fn show(_: &AppHandle, _: String, _: &str, _: &str, _: bool) -> Result<(), String> {
    Ok(())
}

/// Windows hanya menampilkan notifikasi dari aplikasi yang dikenalnya. Mendaftar di sini membuat
/// All in One Code muncul dengan nama dan ikonnya sendiri tanpa perlu dipasang lewat installer.
#[cfg(windows)]
fn register(app: &AppHandle) -> Result<String, Box<dyn std::error::Error>> {
    // Pengenalnya sengaja tetap memakai nama lama: mengubahnya menghapus pengaturan yang sudah disimpan.
    let id = app.config().identifier.clone();
    let folder = app.path().app_local_data_dir()?;
    std::fs::create_dir_all(&folder)?;
    // Windows mengingat gambar menurut nama berkasnya, jadi ikon baru perlu nama baru.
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
