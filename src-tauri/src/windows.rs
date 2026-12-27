//! The main window, and empty windows for panels detached from it. The interface moves the panel's content there.

use tauri::webview::NewWindowResponse;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// Whether the windows of this app are left out of what others see when the user shares the screen.
static HIDDEN: AtomicBool = AtomicBool::new(false);

pub fn hidden() -> bool {
    HIDDEN.load(Ordering::Relaxed)
}

pub fn open(app: &AppHandle) -> tauri::Result<()> {
    let config = app.config().app.windows.first().cloned().unwrap_or_default();
    let (handle, main) = (app.clone(), config.clone());
    WebviewWindowBuilder::from_config(app, &config)?
        .on_new_window(move |url, features| {
            // Only empty windows the interface asks for itself; ordinary links open in the user's browser.
            let label = url.fragment().unwrap_or_default().to_owned();
            if url.scheme() != "about" || !label.starts_with("panel-") {
                return NewWindowResponse::Deny;
            }
            let mut builder = WebviewWindowBuilder::new(&handle, label, WebviewUrl::External("about:blank".parse().expect("a constant address")))
                .window_features(features)
                .title("All in One Code")
                .min_inner_size(360.0, 260.0)
                .content_protected(HIDDEN.load(Ordering::Relaxed))
                .on_document_title_changed(|window, title| {
                    let _ = window.set_title(&title);
                });
            if let Some(color) = main.background_color {
                builder = builder.background_color(color);
            }
            // Tests run outside the screen, and a panel's window must not appear in front of someone at work.
            if let (Some(x), Some(y)) = (main.x, main.y) {
                builder = builder.position(x, y).focused(false).skip_taskbar(main.skip_taskbar);
            }
            match builder.build() {
                Ok(window) => NewWindowResponse::Create { window },
                Err(_) => NewWindowResponse::Deny,
            }
        })
        .build()
        .map(drop)
}

/// Leaves all windows of this app out of screen sharing, recordings and screenshots, or shows them there again. The answer is what
/// Windows says about it afterwards, because older versions show a black area instead or cannot do it.
#[tauri::command]
pub async fn hide_from_sharing(app: AppHandle, on: bool) -> Result<bool, String> {
    HIDDEN.store(on, Ordering::Relaxed);
    let mut hidden = true;
    for window in app.webview_windows().values() {
        window.set_content_protected(on).map_err(|e| e.to_string())?;
        hidden &= left_out(window);
    }
    Ok(on && hidden)
}

#[cfg(windows)]
fn left_out(window: &tauri::WebviewWindow) -> bool {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE};
    let Ok(handle) = window.hwnd() else { return false };
    let mut now = 0;
    // SAFETY: the window exists, and the answer goes into a number of the right size.
    unsafe { GetWindowDisplayAffinity(HWND(handle.0), &raw mut now) }.is_ok() && now == WDA_EXCLUDEFROMCAPTURE.0
}

#[cfg(not(windows))]
fn left_out(_: &tauri::WebviewWindow) -> bool {
    false
}

/// Keeps a detached window above all others and out of the taskbar.
#[tauri::command]
pub async fn keep_on_top(app: AppHandle, label: String) -> Result<(), String> {
    let window = app.get_webview_window(&label).filter(|_| label.starts_with("panel-")).ok_or("This window is gone")?;
    window.set_always_on_top(true).and_then(|()| window.set_skip_taskbar(true)).map_err(|e| e.to_string())
}
