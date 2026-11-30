//! Main window lifecycle: built after state is managed, hidden on close, reopened from Dock/tray.

use crate::app::i18n;
use tauri::{App, AppHandle, Emitter, Manager, Url, Window, WindowEvent};

pub const MAIN: &str = "main";
pub const SETTINGS: &str = "settings";
/// Sent to the settings window with the tab to show (`components`, `updates`, `about`, …).
pub const SETTINGS_TAB: &str = "settings://open-tab";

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
        let _ = window.set_title(i18n::current(app).t("settings_title"));
    }
}

pub fn show_main(app: &AppHandle) {
    show(app, MAIN);
}

pub fn show_settings(app: &AppHandle) {
    show(app, SETTINGS);
}

/// Opens the settings window on one tab (UI-61): Components from the main window, Updates from
/// the tray, About from the app menu.
pub fn show_settings_tab(app: &AppHandle, tab: &str) {
    let _ = app.emit_to(SETTINGS, SETTINGS_TAB, tab);
    show(app, SETTINGS);
}

/// File › Close Window: the window in front closes (the main one hides, see `hide_on_close`).
pub fn close_focused(app: &AppHandle) {
    if let Some(w) = app
        .webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false))
    {
        let _ = w.close();
    }
}

fn show(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Closing a window hides it; the app keeps running in the tray. The first time the main
/// window closes, an OS notification says so (UI-73, W5), once ever.
pub fn hide_on_close(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = window.hide();
        if window.label() == MAIN {
            tell_still_running(window.app_handle());
        }
    }
}

fn tell_still_running(app: &AppHandle) {
    use tauri_plugin_notification::NotificationExt;
    let first = app
        .try_state::<crate::app::state::AppState>()
        .and_then(|s| crate::domain::settings::take_first_close(&s.db.lock().unwrap()).ok())
        .unwrap_or(false);
    if first {
        let l = i18n::current(app);
        let _ = app
            .notification()
            .builder()
            .title("VisionCraft")
            .body(l.t("still_running"))
            .show();
    }
}

#[tauri::command]
pub fn open_settings(app: AppHandle, tab: Option<String>) {
    match tab.as_deref() {
        // "weights": Components, scrolled to the base models group (D9b-04, from the Models page).
        Some(
            t @ ("general" | "project" | "device" | "components" | "updates" | "about" | "weights"),
        ) => show_settings_tab(&app, t),
        _ => show_settings(&app),
    }
}

/// The settings window is a fixed 720×520 (tauri.conf, D3-17 ③: tabs no longer resize it). macOS
/// shows the tab's name in the title bar; Windows keeps "Settings" (UI-61 ②).
#[tauri::command]
pub fn title_settings(app: AppHandle, title: String) {
    #[cfg(target_os = "macos")]
    if let Some(w) = app.get_webview_window(SETTINGS) {
        let _ = w.set_title(&title);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, title);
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
