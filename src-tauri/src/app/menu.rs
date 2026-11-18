//! macOS app menu: the default menu plus i18n::current(app).settings_menu (Cmd+,) in the app submenu
//! and a Label menu.
//! Windows has no app menu; Ctrl+, is handled by the frontend (`open_settings` command).

use crate::app::{i18n, window};
use tauri::menu::{Menu, MenuEvent, MenuItem, MenuItemKind, Submenu};
use tauri::{AppHandle, Emitter, Wry};

/// "Mark as negative" was picked in the menu; sent to the main window, which knows the selection.
pub const MARK_NEGATIVE: &str = "menu://mark-negative";

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let labels = i18n::current(app);
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.first() {
        let settings = MenuItem::with_id(
            app,
            "settings",
            labels.settings_menu,
            true,
            Some("CmdOrCtrl+,"),
        )?;
        // After "About" and its separator.
        app_menu.insert(&settings, 2)?;
    }
    // No accelerator: a bare Shift+N key equivalent could take capital N from text fields.
    // The page handles the key itself; the label shows it.
    let negative = MenuItem::with_id(
        app,
        "mark_negative",
        labels.mark_negative,
        true,
        None::<&str>,
    )?;
    let label = Submenu::with_items(app, labels.label_menu, true, &[&negative])?;
    // Before Window and Help.
    let at = menu.items()?.len().saturating_sub(2);
    menu.insert(&label, at)?;
    Ok(menu)
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "settings" => window::show_settings(app),
        "mark_negative" => {
            let _ = app.emit_to(window::MAIN, MARK_NEGATIVE, ());
        }
        _ => {}
    }
}

/// Rebuilds the app menu, e.g. after the language changed. No-op off macOS.
pub fn refresh(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if let Ok(menu) = build(app) {
        let _ = app.set_menu(menu);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
