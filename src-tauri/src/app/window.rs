//! Main window lifecycle: built after state is managed, hidden on close, reopened from Dock/tray.

use crate::app::i18n;
use tauri::{App, AppHandle, Emitter, Manager, Url, Window, WindowEvent};

pub const MAIN: &str = "main";
pub const SETTINGS: &str = "settings";

/// Tells the settings page to start over on its first tab.
pub const SETTINGS_OPENED: &str = "settings://opened";

/// Windows are `create: false` in tauri.conf.json so no webview can call a command
/// before `AppState` is managed. Call this at the end of `setup`.
pub fn build_all(app: &App) -> tauri::Result<()> {
    for config in app.config().app.windows.clone() {
        tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
            .on_navigation(allowed_navigation)
            .build()?;
    }
    refresh_titles(app.handle());
    remove_settings_menu(app.handle());
    Ok(())
}

/// The webview may only show the app's own pages (macOS/Linux, Windows, and the dev server).
fn allowed_navigation(url: &Url) -> bool {
    let at = (url.scheme(), url.host_str(), url.port());
    matches!(
        at,
        ("tauri", Some("localhost"), None) | ("http", Some("tauri.localhost"), None)
    ) || (cfg!(debug_assertions) && at == ("http", Some("localhost"), Some(1420)))
}

/// On Windows the app menu shows as a bar in every window; the settings window has no use for it.
pub fn remove_settings_menu(app: &AppHandle) {
    #[cfg(not(target_os = "macos"))]
    if let Some(window) = app.get_webview_window(SETTINGS) {
        let _ = window.remove_menu();
    }
    #[cfg(target_os = "macos")]
    let _ = app;
}

/// Native window titles follow the stored language. The main window keeps the product name.
pub fn refresh_titles(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETTINGS) {
        let _ = window.set_title(i18n::current(app).settings);
    }
}

pub fn show_main(app: &AppHandle) {
    show(app, MAIN);
}

pub fn show_settings(app: &AppHandle) {
    // Hidden, not destroyed, on close; tell the page to start over on the general tab.
    let _ = app.emit_to(SETTINGS, SETTINGS_OPENED, ());
    show(app, SETTINGS);
}

fn show(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Closing a window hides it; the app keeps running in the tray.
pub fn hide_on_close(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = window.hide();
    }
}

#[tauri::command]
pub fn open_settings(app: AppHandle) {
    show_settings(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_app_origins_are_navigable() {
        let ok = |s: &str| allowed_navigation(&Url::parse(s).unwrap());
        for s in [
            "tauri://localhost",
            "tauri://localhost/index.html#/labeling",
            "http://tauri.localhost/",
            "http://localhost:1420/settings.html",
        ] {
            assert!(ok(s), "{s}");
        }
        for s in [
            "https://example.com",
            "http://localhost:9999/",
            "http://localhost/",
            "file:///etc/passwd",
            "vcmedia://localhost/a/b",
            "https://tauri.localhost/",
            "http://tauri.localhost.evil.com/",
            "http://tauri.localhost:8080/",
            "tauri://evil",
            "javascript:alert(1)",
            "data:text/html,hi",
            "about:blank",
        ] {
            assert!(!ok(s), "{s}");
        }
    }
}
