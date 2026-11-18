//! App menu. macOS: the default menu plus Settings (Cmd+,) in the app submenu, import items in
//! File, sidebar and zoom in View, and a Label menu. Windows: a menu bar in the main window with
//! File, View and Label only (see `build`).
//!
//! Keys the page already handles (zoom, sidebar, ⇧N) get no accelerator, so the menu does not
//! take them from the page; their labels show the key instead.

use crate::app::{i18n, window};
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Wry};

/// Menu commands sent to the main window, which knows the selection and the open screen.
pub const MARK_NEGATIVE: &str = "menu://mark-negative";
pub const IMPORT_IMAGES: &str = "menu://import-images";
pub const IMPORT_YOLO: &str = "menu://import-yolo";
pub const TOGGLE_SIDEBAR: &str = "menu://toggle-sidebar";
/// Payload `"in"`, `"out"` or `"fit"`.
pub const ZOOM: &str = "menu://zoom";

/// The key a page shortcut uses on this OS, appended to a menu label.
fn with_key(label: &str, mac: &str, win: &str) -> String {
    let key = if cfg!(target_os = "macos") { mac } else { win };
    if key.is_empty() {
        label.to_owned()
    } else {
        format!("{label} ({key})")
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let l = i18n::current(app);
    let item =
        |id: &str, text: String, accel: Option<&str>| MenuItem::with_id(app, id, text, true, accel);
    let settings = item("settings", l.settings_menu.into(), Some("CmdOrCtrl+,"))?;
    let import_images = item("import_images", l.import_images.into(), Some("CmdOrCtrl+I"))?;
    let import_yolo = item("import_yolo", l.import_yolo.into(), None)?;
    // The page's sidebar key is ⌃⌘S, a Mac convention with no Windows counterpart.
    let sidebar = item(
        "toggle_sidebar",
        with_key(l.toggle_sidebar, "⌃⌘S", ""),
        None,
    )?;
    let zoom_in = item("zoom_in", with_key(l.zoom_in, "⌘+", "Ctrl++"), None)?;
    let zoom_out = item("zoom_out", with_key(l.zoom_out, "⌘−", "Ctrl+−"), None)?;
    let zoom_fit = item("zoom_fit", with_key(l.zoom_fit, "⌘0", "Ctrl+0"), None)?;
    let negative = item("mark_negative", l.mark_negative.into(), None)?;
    let label = Submenu::with_items(app, l.label_menu, true, &[&negative])?;
    let sep = || PredefinedMenuItem::separator(app);

    #[cfg(target_os = "macos")]
    {
        use tauri::menu::MenuItemKind;

        let menu = Menu::default(app)?;
        // Tauri's default macOS menu: App, File, Edit, View, Window, Help.
        let items = menu.items()?;
        if let Some(MenuItemKind::Submenu(app_menu)) = items.first() {
            // After "About" and its separator.
            app_menu.insert(&settings, 2)?;
        }
        if let Some(MenuItemKind::Submenu(file)) = items.get(1) {
            file.prepend_items(&[&import_images, &import_yolo, &sep()?])?;
        }
        if let Some(MenuItemKind::Submenu(view)) = items.get(3) {
            view.prepend_items(&[&sidebar, &sep()?, &zoom_in, &zoom_out, &zoom_fit, &sep()?])?;
        }
        // Before Window and Help.
        menu.insert(&label, items.len().saturating_sub(2))?;
        Ok(menu)
    }

    #[cfg(not(target_os = "macos"))]
    {
        // No Edit menu: its Ctrl+Z/C/V accelerators would take those keys from the page.
        let file = Submenu::with_items(
            app,
            l.file_menu,
            true,
            &[&import_images, &import_yolo, &sep()?, &settings],
        )?;
        let view = Submenu::with_items(
            app,
            l.view_menu,
            true,
            &[&sidebar, &sep()?, &zoom_in, &zoom_out, &zoom_fit],
        )?;
        Menu::with_items(app, &[&file, &view, &label])
    }
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let send = |name: &str, payload: &str| {
        let _ = app.emit_to(window::MAIN, name, payload);
    };
    match event.id().as_ref() {
        "settings" => window::show_settings(app),
        "mark_negative" => send(MARK_NEGATIVE, ""),
        "import_images" => send(IMPORT_IMAGES, ""),
        "import_yolo" => send(IMPORT_YOLO, ""),
        "toggle_sidebar" => send(TOGGLE_SIDEBAR, ""),
        "zoom_in" => send(ZOOM, "in"),
        "zoom_out" => send(ZOOM, "out"),
        "zoom_fit" => send(ZOOM, "fit"),
        _ => {}
    }
}

/// Rebuilds the app menu, e.g. after the language changed.
pub fn refresh(app: &AppHandle) {
    if let Ok(menu) = build(app) {
        let _ = app.set_menu(menu);
        window::remove_settings_menu(app);
    }
}
