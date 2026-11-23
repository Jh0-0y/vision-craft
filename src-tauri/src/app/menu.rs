//! App menu. macOS: the default menu plus Settings (Cmd+,) in the app submenu, import items in
//! File, sidebar and zoom in View, and a Label menu. Windows: a menu bar in the main window with
//! File, View and Label only (see `build`).
//!
//! Keys the page already handles (zoom, sidebar, tools, classes, ⌘D, ⇧N) get no accelerator, so the menu does not
//! take them from the page; their labels show the key instead.

use crate::app::{i18n, window};
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Wry};

/// Menu commands sent to the main window, which knows the selection and the open screen.
pub const MARK_NEGATIVE: &str = "menu://mark-negative";
pub const IMPORT_IMAGES: &str = "menu://import-images";
pub const IMPORT_YOLO: &str = "menu://import-yolo";
pub const IMPORT_VIDEO: &str = "menu://import-video";
pub const TOGGLE_SIDEBAR: &str = "menu://toggle-sidebar";
/// Payload `"in"`, `"out"` or `"fit"`.
pub const ZOOM: &str = "menu://zoom";
/// Other commands; payload is the menu item id (`new_dataset`, `tool_box`, `class_3`, …).
pub const COMMAND: &str = "menu://command";

/// Items forwarded as `COMMAND` with their id as payload.
const COMMANDS: &[&str] = &[
    "new_dataset",
    "change_workspace",
    "toggle_inspector",
    "tool_select",
    "tool_box",
    "tool_hand",
    "prev_image",
    "next_image",
    "duplicate",
    "delete_box",
    "manage_classes",
    "new_train_data",
    "start_training",
];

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
    let import_video = item(
        "import_video",
        l.import_video.into(),
        Some("CmdOrCtrl+Shift+I"),
    )?;
    // The page's sidebar key is ⌃⌘S, a Mac convention with no Windows counterpart.
    let sidebar = item(
        "toggle_sidebar",
        with_key(l.toggle_sidebar, "⌃⌘S", ""),
        None,
    )?;
    let zoom_in = item("zoom_in", with_key(l.zoom_in, "⌘+", "Ctrl++"), None)?;
    let zoom_out = item("zoom_out", with_key(l.zoom_out, "⌘−", "Ctrl+−"), None)?;
    let zoom_fit = item("zoom_fit", with_key(l.zoom_fit, "⌘0", "Ctrl+0"), None)?;
    let new_dataset = item("new_dataset", l.new_dataset.into(), Some("CmdOrCtrl+N"))?;
    let change_ws = item("change_workspace", l.change_workspace.into(), None)?;
    let inspector = item(
        "toggle_inspector",
        l.toggle_inspector.into(),
        Some("CmdOrCtrl+Alt+I"),
    )?;
    let sep = || PredefinedMenuItem::separator(app);

    let tool_select = item("tool_select", with_key(l.tool_select, "V", "V"), None)?;
    let tool_box = item("tool_box", with_key(l.tool_box, "B", "B"), None)?;
    let tool_hand = item("tool_hand", with_key(l.tool_hand, "H", "H"), None)?;
    let tools = Submenu::with_items(
        app,
        l.tools_menu,
        true,
        &[&tool_select, &tool_box, &tool_hand],
    )?;
    let class_items = (1..=9)
        .map(|n| {
            let text = with_key(
                &format!("{} {n}", l.class_item),
                &n.to_string(),
                &n.to_string(),
            );
            item(&format!("class_{n}"), text, None)
        })
        .collect::<tauri::Result<Vec<_>>>()?;
    let class_refs: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = class_items
        .iter()
        .map(|i| i as &dyn tauri::menu::IsMenuItem<Wry>)
        .collect();
    let class_menu = Submenu::with_items(app, l.class_menu, true, &class_refs)?;
    let prev = item("prev_image", with_key(l.prev_image, "A, ←", "A, ←"), None)?;
    let next = item("next_image", with_key(l.next_image, "D, →", "D, →"), None)?;
    let duplicate = item("duplicate", with_key(l.duplicate, "⌘D", "Ctrl+D"), None)?;
    let delete = item("delete_box", with_key(l.delete_box, "⌫", "Delete"), None)?;
    let negative = item(
        "mark_negative",
        with_key(l.mark_negative, "⇧N", "Shift+N"),
        None,
    )?;
    let manage = item("manage_classes", l.manage_classes.into(), None)?;
    let label = Submenu::with_items(
        app,
        l.label_menu,
        true,
        &[
            &tools,
            &class_menu,
            &sep()?,
            &prev,
            &next,
            &sep()?,
            &duplicate,
            &delete,
            &negative,
            &sep()?,
            &manage,
        ],
    )?;

    // Only the way in for now: without an engine both lead to the install page (S18a).
    let new_train_data = item("new_train_data", l.new_train_data.into(), None)?;
    let start_training = item(
        "start_training",
        l.start_training.into(),
        Some("CmdOrCtrl+R"),
    )?;
    let train = Submenu::with_items(app, l.train_menu, true, &[&new_train_data, &start_training])?;
    let copy_engine = item("copy_engine_status", l.copy_engine_status.into(), None)?;

    #[cfg(target_os = "macos")]
    {
        use tauri::menu::MenuItemKind;

        let menu = Menu::default(app)?;
        // Tauri's default macOS menu: App, File, Edit, View, Window, Help.
        let items = menu.items()?;
        if let Some(MenuItemKind::Submenu(app_menu)) = items.first() {
            // After "About" and its separator.
            app_menu.insert(&settings, 2)?;
            // The default Quit sends `terminate:`, which skips `ExitRequested`; ours asks while training (quit.rs).
            let last = app_menu.items()?.len().saturating_sub(1);
            app_menu.remove_at(last)?;
            app_menu.append(&item("quit", l.quit_app.into(), Some("CmdOrCtrl+Q"))?)?;
        }
        if let Some(MenuItemKind::Submenu(file)) = items.get(1) {
            file.prepend_items(&[
                &new_dataset,
                &sep()?,
                &import_images,
                &import_yolo,
                &import_video,
                &sep()?,
                &change_ws,
                &sep()?,
            ])?;
        }
        if let Some(MenuItemKind::Submenu(view)) = items.get(3) {
            view.prepend_items(&[
                &sidebar,
                &inspector,
                &sep()?,
                &zoom_in,
                &zoom_out,
                &zoom_fit,
                &sep()?,
            ])?;
        }
        if let Some(MenuItemKind::Submenu(help)) = items.last() {
            help.append(&copy_engine)?;
        }
        // Before Window and Help.
        menu.insert(&label, items.len().saturating_sub(2))?;
        menu.insert(&train, items.len().saturating_sub(1))?;
        Ok(menu)
    }

    #[cfg(not(target_os = "macos"))]
    {
        // No Edit menu: its Ctrl+Z/C/V accelerators would take those keys from the page.
        let file = Submenu::with_items(
            app,
            l.file_menu,
            true,
            &[
                &new_dataset,
                &sep()?,
                &import_images,
                &import_yolo,
                &import_video,
                &sep()?,
                &change_ws,
                &settings,
            ],
        )?;
        let view = Submenu::with_items(
            app,
            l.view_menu,
            true,
            &[
                &sidebar,
                &inspector,
                &sep()?,
                &zoom_in,
                &zoom_out,
                &zoom_fit,
            ],
        )?;
        let help = Submenu::with_items(app, l.help_menu, true, &[&copy_engine])?;
        Menu::with_items(app, &[&file, &view, &label, &train, &help])
    }
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let send = |name: &str, payload: &str| {
        let _ = app.emit_to(window::MAIN, name, payload);
    };
    match event.id().as_ref() {
        "settings" => window::show_settings(app),
        "copy_engine_status" => {
            if let Err(e) = crate::domain::engine::commands::copy_engine_status(app.clone()) {
                log::warn!("copy engine status: {e}");
            }
        }
        "mark_negative" => send(MARK_NEGATIVE, ""),
        "import_images" => send(IMPORT_IMAGES, ""),
        "import_yolo" => send(IMPORT_YOLO, ""),
        "import_video" => send(IMPORT_VIDEO, ""),
        "toggle_sidebar" => send(TOGGLE_SIDEBAR, ""),
        "zoom_in" => send(ZOOM, "in"),
        "zoom_out" => send(ZOOM, "out"),
        "zoom_fit" => send(ZOOM, "fit"),
        "quit" => app.exit(0),
        id if COMMANDS.contains(&id) || id.starts_with("class_") => send(COMMAND, id),
        _ => {}
    }
}

/// Greys out (or back) an item of a top-level submenu, e.g. "Import Video" while one runs.
pub fn set_enabled(app: &AppHandle, id: &str, on: bool) {
    use tauri::menu::MenuItemKind;
    let Some(Ok(items)) = app.menu().map(|m| m.items()) else {
        return;
    };
    for sub in items {
        if let MenuItemKind::Submenu(sub) = sub
            && let Some(MenuItemKind::MenuItem(item)) = sub.get(id)
        {
            let _ = item.set_enabled(on);
        }
    }
}

/// Rebuilds the app menu, e.g. after the language changed.
pub fn refresh(app: &AppHandle) {
    if let Ok(menu) = build(app) {
        let _ = app.set_menu(menu);
        window::remove_settings_menu(app);
    }
}
