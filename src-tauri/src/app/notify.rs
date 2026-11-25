//! OS notifications when a long job ends. Only when the main window is not in front:
//! hidden to the tray, minimized or behind another app (in front the toast is enough), and
//! only while Settings › General "Notify When Tasks Finish" is on.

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
    let wanted = app
        .try_state::<crate::app::state::AppState>()
        .is_none_or(|s| {
            crate::domain::settings::flag(
                &s.db.lock().unwrap(),
                crate::domain::settings::Flag::NotifyFinish,
            )
            .unwrap_or(true)
        });
    if in_front || !wanted {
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
