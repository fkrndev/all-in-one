//! The website of Simplenote inside the main window. It has a browser profile of its own and cannot reach this app: nothing here reads what
//! is on it, and no agent has a tool for it, because people keep secrets in their notes.

use serde::Deserialize;
use tauri::webview::{NewWindowResponse, WebviewBuilder};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl};
use tauri_plugin_opener::OpenerExt;

const LABEL: &str = "simplenote";
const SITE: &str = "https://app.simplenote.com/";

/// Where the page is, in pixels of the window before scaling by Windows.
#[derive(Deserialize)]
pub struct Spot {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Shows the site at `spot`. Without one it is hidden, and with `close` it is closed as well, which frees its memory.
#[tauri::command]
pub async fn simplenote(app: AppHandle, spot: Option<Spot>, close: bool) -> Result<(), String> {
    let told = |e: tauri::Error| format!("Simplenote could not be shown: {e}");
    let known = app.get_webview(LABEL);
    let Some(spot) = spot else {
        return match known {
            Some(view) if close => view.close().map_err(told),
            Some(view) => view.hide().map_err(told),
            None => Ok(()),
        };
    };
    let (at, size) = (LogicalPosition::new(spot.x, spot.y), LogicalSize::new(spot.width.max(1.0), spot.height.max(1.0)));
    if let Some(view) = known {
        return view.set_position(at).and_then(|()| view.set_size(size)).and_then(|()| view.show()).map_err(told);
    }
    let site = std::env::var("AIO_NOTE_SITE").unwrap_or_else(|_| SITE.into());
    let folder = app.path().app_local_data_dir().map_err(told)?.join("simplenote");
    let opener = app.clone();
    let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(site.parse().map_err(|_| "Unknown address".to_owned())?)).data_directory(folder).on_new_window(move |url, _| {
        // Links in notes open in the user's browser.
        if matches!(url.scheme(), "http" | "https") {
            let _ = opener.opener().open_url(url.as_str(), None::<&str>);
        }
        NewWindowResponse::Deny
    });
    // In tests all views share one browser, which only accepts equal arguments.
    if let Some(args) = app.config().app.windows.first().and_then(|main| main.additional_browser_args.as_ref()) {
        builder = builder.additional_browser_args(args);
    }
    app.get_window("main").ok_or("The window is gone")?.add_child(builder, at, size).map(drop).map_err(told)
}
