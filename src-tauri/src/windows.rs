//! The main window, and empty windows for panels detached from it. The interface moves the panel's content there.

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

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
