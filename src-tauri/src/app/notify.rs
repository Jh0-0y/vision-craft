//! OS notifications when a long job ends. Only when the main window is not in front:
//! hidden to the tray, minimized or behind another app (in front the toast is enough).

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

/// Returns whether a notification went out.
#[tauri::command]
pub fn notify_os(app: AppHandle, title: String, body: String) -> Result<bool, String> {
    let in_front = app.get_webview_window("main").is_some_and(|w| {
        w.is_visible().unwrap_or(false)
            && !w.is_minimized().unwrap_or(false)
            && w.is_focused().unwrap_or(false)
    });
    if in_front {
        return Ok(false);
    }
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())?;
    Ok(true)
}
