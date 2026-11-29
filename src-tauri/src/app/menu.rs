//! App menu from the tables in native.md 1 (UI-72): macOS eight menus in the OS menu bar,
//! Windows five (File · View · Label · Train · Help) in the window's menu bar.
//!
//! Keys the page already handles (zoom, tools, classes, ⌘D, Delete, arrows, ⌘↵) get no
//! accelerator, so the menu does not take them from the page (Windows translates accelerators
//! before the webview sees the key); their labels show the key instead.

use crate::app::{i18n, window};
use std::sync::Mutex;
use tauri::menu::{
    IsMenuItem, Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu,
};
use tauri::{AppHandle, Emitter, Manager, Wry};

/// Menu commands sent to the main window, which knows the selection and the open screen.
pub const IMPORT_IMAGES: &str = "menu://import-images";
pub const IMPORT_YOLO: &str = "menu://import-yolo";
pub const IMPORT_VIDEO: &str = "menu://import-video";
/// Payload `"in"`, `"out"` or `"fit"`.
pub const ZOOM: &str = "menu://zoom";
/// Other commands; payload is the menu item id (`new_project`, `nav_images`, `class_3`, …).
pub const COMMAND: &str = "menu://command";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum E {
    /// Our item, with an accelerator or none.
    Cmd(&'static str, Option<&'static str>),
    /// Our item whose key the page handles: the label shows (macOS key, Windows key).
    Key(&'static str, &'static str, &'static str),
    /// An OS item (`about`, `hide`, `undo`, `minimize`, …).
    Os(&'static str),
    /// Class › 1~9.
    Classes,
    /// Import Labeled Data › Folder… / Zip File… (F11: one OS picker can't take both).
    Labeled,
    Sep,
}

use E::*;

const VIEW: &[E] = &[
    Key("zoom_in", "⌘+", "Ctrl++"),
    Key("zoom_out", "⌘−", "Ctrl+−"),
    Key("zoom_fit", "⌘0", "Ctrl+0"),
    Sep,
    Cmd("show_inspector", Some("CmdOrCtrl+Alt+I")),
    Sep,
    Cmd("nav_images", Some("CmdOrCtrl+1")),
    Cmd("nav_classes", Some("CmdOrCtrl+2")),
    Cmd("nav_sets", Some("CmdOrCtrl+3")),
    Cmd("nav_training", Some("CmdOrCtrl+4")),
    Cmd("nav_validation", Some("CmdOrCtrl+5")),
    Cmd("nav_compare", Some("CmdOrCtrl+6")),
    Cmd("nav_models", Some("CmdOrCtrl+7")),
    Cmd("nav_inference", Some("CmdOrCtrl+8")),
];

const LABEL: &[E] = &[
    Key("tool_select", "V", "V"),
    Key("tool_box", "B", "B"),
    Key("tool_hand", "H", "H"),
    Classes,
    Sep,
    Key("prev_image", "←", "←"),
    Key("next_image", "→", "→"),
    Key("duplicate_box", "⌘D", "Ctrl+D"),
    Key("delete_box", "⌫", "Delete"),
    Sep,
    Key("mark_reviewed_next", "⌘↵", "Ctrl+Enter"),
    Cmd("mark_not_reviewed", None),
    Sep,
    Cmd("manage_classes", None),
];

const TRAIN: &[E] = &[
    Cmd("new_training_set", None),
    Cmd("start_training", Some("CmdOrCtrl+R")),
    Cmd("auto_label", None),
];

const HELP: &[E] = &[
    Cmd("help_app", None),
    Cmd("copy_engine_status", None),
    Cmd("open_log_folder", None),
];

const FILE_TOP: &[E] = &[
    Cmd("new_project", Some("CmdOrCtrl+N")),
    Cmd("open_project", None),
    Cmd("start_from_yolo", None),
    Sep,
    Cmd("import_images", Some("CmdOrCtrl+I")),
    Cmd("import_video", Some("CmdOrCtrl+Shift+I")),
    Labeled,
    Cmd("export", None),
    Sep,
];

/// The menus of this OS: (title id, items).
pub fn spec(mac: bool) -> Vec<(&'static str, Vec<E>)> {
    let file = |end: &[E]| [FILE_TOP, end].concat();
    if mac {
        vec![
            (
                "app",
                vec![
                    Cmd("about", None),
                    Sep,
                    Cmd("settings", Some("CmdOrCtrl+,")),
                    Sep,
                    Os("hide"),
                    Os("hide_others"),
                    Sep,
                    // Not the OS Quit: that sends `terminate:`, which skips `ExitRequested` (quit.rs).
                    Cmd("quit_app", Some("CmdOrCtrl+Q")),
                ],
            ),
            (
                "file",
                file(&[
                    Cmd("reveal_project", None),
                    Cmd("close_window", Some("CmdOrCtrl+W")),
                ]),
            ),
            (
                "edit",
                vec![
                    Os("undo"),
                    Os("redo"),
                    Sep,
                    Os("cut"),
                    Os("copy"),
                    Os("paste"),
                    Os("select_all"),
                ],
            ),
            ("view", VIEW.to_vec()),
            ("label", LABEL.to_vec()),
            ("train", TRAIN.to_vec()),
            (
                "window",
                vec![Os("minimize"), Os("zoom"), Sep, Os("bring_all_to_front")],
            ),
            ("help", HELP.to_vec()),
        ]
    } else {
        // No Edit menu: its Ctrl+Z/C/V accelerators would take those keys from the page.
        vec![
            (
                "file",
                file(&[
                    Cmd("reveal_project_win", None),
                    Cmd("close_window", Some("CmdOrCtrl+W")),
                    Sep,
                    Cmd("settings", Some("CmdOrCtrl+,")),
                    Sep,
                    Cmd("exit", None),
                ]),
            ),
            ("view", VIEW.to_vec()),
            ("label", LABEL.to_vec()),
            ("train", TRAIN.to_vec()),
            ("help", HELP.to_vec()),
        ]
    }
}

/// Items with nothing behind them yet: greyed until their screen part ships
/// (help pages none yet).
const NOT_YET: &[&str] = &["help_app"];

/// Items that act on the open project; greyed on Welcome.
const NEEDS_PROJECT: &[&str] = &[
    "import_images",
    "import_video",
    "import_labeled",
    "reveal_project",
    "reveal_project_win",
    "nav_images",
    "nav_classes",
    "nav_sets",
    "nav_training",
    "nav_validation",
    "nav_compare",
    "nav_models",
    "nav_inference",
    "new_training_set",
    "start_training",
    "auto_label",
    "manage_classes",
    "export",
    // D3-18: images, labeling and training data detail each have a panel to show or hide.
    "show_inspector",
];

/// Items for the image detail (UI-72 ①); `class` is the Class submenu.
const NEEDS_DETAIL: &[&str] = &[
    "zoom_in",
    "zoom_out",
    "zoom_fit",
    "tool_select",
    "tool_box",
    "tool_hand",
    "class",
    "prev_image",
    "next_image",
    "duplicate_box",
    "delete_box",
    "mark_reviewed_next",
    "mark_not_reviewed",
];

/// What the main window shows, for greying (native.md 1).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Context {
    pub project: bool,
    pub detail: bool,
    /// A video pick or import runs (UI-72 ②).
    pub extracting: bool,
}

static CONTEXT: Mutex<Context> = Mutex::new(Context {
    project: false,
    detail: false,
    extracting: false,
});

pub fn enabled(id: &str, c: Context) -> bool {
    !(NOT_YET.contains(&id)
        || (NEEDS_PROJECT.contains(&id) && !c.project)
        || (NEEDS_DETAIL.contains(&id) && !c.detail)
        || (id == "import_video" && c.extracting))
}

fn with_key(label: &str, key: &str) -> String {
    format!("{label} ({key})")
}

fn os_item(app: &AppHandle, id: &str, text: &str) -> tauri::Result<PredefinedMenuItem<Wry>> {
    let t = Some(text);
    match id {
        "hide" => PredefinedMenuItem::hide(app, t),
        "hide_others" => PredefinedMenuItem::hide_others(app, t),
        "undo" => PredefinedMenuItem::undo(app, t),
        "redo" => PredefinedMenuItem::redo(app, t),
        "cut" => PredefinedMenuItem::cut(app, t),
        "copy" => PredefinedMenuItem::copy(app, t),
        "paste" => PredefinedMenuItem::paste(app, t),
        "select_all" => PredefinedMenuItem::select_all(app, t),
        "minimize" => PredefinedMenuItem::minimize(app, t),
        "zoom" => PredefinedMenuItem::maximize(app, t),
        "bring_all_to_front" => PredefinedMenuItem::bring_all_to_front(app, t),
        _ => PredefinedMenuItem::separator(app),
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let l = i18n::current(app);
    let mac = cfg!(target_os = "macos");
    let c = *CONTEXT.lock().unwrap();
    let menu = Menu::new(app)?;
    for (title, items) in spec(mac) {
        let mut kids: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();
        for e in items {
            kids.push(match e {
                Cmd(id, accel) => {
                    Box::new(MenuItem::with_id(app, id, l.t(id), enabled(id, c), accel)?)
                }
                Key(id, m, w) => Box::new(MenuItem::with_id(
                    app,
                    id,
                    with_key(l.t(id), if mac { m } else { w }),
                    enabled(id, c),
                    None::<&str>,
                )?),
                Os(id) => Box::new(os_item(app, id, l.t(id))?),
                Sep => Box::new(PredefinedMenuItem::separator(app)?),
                Labeled => {
                    let kids = ["import_labeled_folder", "import_labeled_zip"]
                        .map(|id| MenuItem::with_id(app, id, l.t(id), true, None::<&str>));
                    let [a, b] = kids;
                    let (a, b) = (a?, b?);
                    Box::new(Submenu::with_id_and_items(
                        app,
                        "import_labeled",
                        l.t("import_labeled"),
                        enabled("import_labeled", c),
                        &[&a, &b],
                    )?)
                }
                Classes => {
                    let classes = (1..=9)
                        .map(|n| {
                            MenuItem::with_id(
                                app,
                                format!("class_{n}"),
                                with_key(&format!("{} {n}", l.t("class")), &n.to_string()),
                                true,
                                None::<&str>,
                            )
                        })
                        .collect::<tauri::Result<Vec<_>>>()?;
                    let refs: Vec<&dyn IsMenuItem<Wry>> =
                        classes.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect();
                    Box::new(Submenu::with_id_and_items(
                        app,
                        "class",
                        l.t("class"),
                        enabled("class", c),
                        &refs,
                    )?)
                }
            });
        }
        let refs: Vec<&dyn IsMenuItem<Wry>> = kids.iter().map(|k| k.as_ref()).collect();
        // The macOS app menu takes the app's name whatever its title.
        let text = if title == "app" {
            "VisionCraft"
        } else {
            l.t(title)
        };
        let sub = Submenu::with_id_and_items(app, title, text, true, &refs)?;
        #[cfg(target_os = "macos")]
        match title {
            "window" => sub.set_as_windows_menu_for_nsapp()?,
            "help" => sub.set_as_help_menu_for_nsapp()?,
            _ => {}
        }
        menu.append(&sub)?;
    }
    Ok(menu)
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let send = |name: &str, payload: &str| {
        let _ = app.emit_to(window::MAIN, name, payload);
    };
    match event.id().as_ref() {
        "settings" => window::show_settings(app),
        "about" => window::show_settings_tab(app, "about"),
        "copy_engine_status" => {
            if let Err(e) = crate::domain::engine::commands::copy_engine_status(app.clone()) {
                log::warn!("copy engine status: {e}");
            }
        }
        "open_log_folder" => {
            let opened = app
                .path()
                .app_log_dir()
                .map(|d| crate::domain::workspace::reveal(&d));
            if !matches!(opened, Ok(Ok(()))) {
                log::warn!("open log folder failed");
            }
        }
        "reveal_project" | "reveal_project_win" => {
            let state = app.state::<crate::app::state::AppState>();
            if let Err(e) = crate::domain::workspace::commands::reveal_project(state) {
                log::warn!("reveal project: {e}");
            }
        }
        "close_window" => window::close_focused(app),
        "import_images" => send(IMPORT_IMAGES, ""),
        "import_labeled_folder" => send(IMPORT_YOLO, ""),
        "import_labeled_zip" => send(IMPORT_YOLO, "zip"),
        "import_video" => send(IMPORT_VIDEO, ""),
        "zoom_in" => send(ZOOM, "in"),
        "zoom_out" => send(ZOOM, "out"),
        "zoom_fit" => send(ZOOM, "fit"),
        "quit_app" | "exit" => app.exit(0),
        id => send(COMMAND, id),
    }
}

/// Greys out (or back) an item anywhere in the menu bar.
fn set_enabled(menu: &Menu<Wry>, id: &str, on: bool) {
    fn walk(items: Vec<MenuItemKind<Wry>>, id: &str, on: bool) {
        for item in items {
            match item {
                MenuItemKind::MenuItem(i) if i.id() == id => {
                    let _ = i.set_enabled(on);
                }
                MenuItemKind::Submenu(s) => {
                    if s.id() == id {
                        let _ = s.set_enabled(on);
                    } else if let Ok(kids) = s.items() {
                        walk(kids, id, on);
                    }
                }
                _ => {}
            }
        }
    }
    if let Ok(items) = menu.items() {
        walk(items, id, on);
    }
}

/// Changes what the main window shows and re-greys the items that depend on it.
pub fn update_context(app: &AppHandle, f: impl FnOnce(&mut Context)) {
    let c = {
        let mut c = CONTEXT.lock().unwrap();
        f(&mut c);
        *c
    };
    let Some(menu) = app.menu() else {
        return;
    };
    for id in NEEDS_PROJECT.iter().chain(NEEDS_DETAIL) {
        set_enabled(&menu, id, enabled(id, c));
    }
}

/// The main window tells which project screen it shows (`None` leaves a flag as it is).
#[tauri::command]
pub fn set_menu_context(app: AppHandle, project: Option<bool>, detail: Option<bool>) {
    update_context(&app, |c| {
        if let Some(p) = project {
            c.project = p;
        }
        if let Some(d) = detail {
            c.detail = d;
        }
    });
}

/// Rebuilds the app menu, e.g. after the language changed.
pub fn refresh(app: &AppHandle) {
    if let Ok(menu) = build(app) {
        let _ = app.set_menu(menu);
        window::remove_settings_menu(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// native.md 1 tables: (menu, items with their key; "-" is a separator, "(os)" an OS item).
    fn rows(mac: bool) -> Vec<String> {
        spec(mac)
            .into_iter()
            .map(|(title, items)| {
                let items: Vec<String> = items
                    .iter()
                    .map(|e| match *e {
                        Cmd(id, Some(a)) => format!("{id} {a}"),
                        Cmd(id, None) => id.to_owned(),
                        Key(id, m, w) => format!("{id} [{}]", if mac { m } else { w }),
                        Os(id) => format!("{id}(os)"),
                        Classes => "class›".into(),
                        Labeled => "import_labeled›".into(),
                        Sep => "-".into(),
                    })
                    .collect();
                format!("{title}: {}", items.join(" · "))
            })
            .collect()
    }

    #[test]
    fn mac_menus_match_the_board() {
        let file = "new_project CmdOrCtrl+N · open_project · start_from_yolo · - · import_images CmdOrCtrl+I · import_video CmdOrCtrl+Shift+I · import_labeled› · export · -";
        let view = "zoom_in [⌘+] · zoom_out [⌘−] · zoom_fit [⌘0] · - · show_inspector CmdOrCtrl+Alt+I · - · nav_images CmdOrCtrl+1 · nav_classes CmdOrCtrl+2 · nav_sets CmdOrCtrl+3 · nav_training CmdOrCtrl+4 · nav_validation CmdOrCtrl+5 · nav_compare CmdOrCtrl+6 · nav_models CmdOrCtrl+7 · nav_inference CmdOrCtrl+8";
        let train = "train: new_training_set · start_training CmdOrCtrl+R · auto_label";
        let help = "help: help_app · copy_engine_status · open_log_folder";
        assert_eq!(
            rows(true),
            vec![
                "app: about · - · settings CmdOrCtrl+, · - · hide(os) · hide_others(os) · - · quit_app CmdOrCtrl+Q".to_owned(),
                format!("file: {file} · reveal_project · close_window CmdOrCtrl+W"),
                "edit: undo(os) · redo(os) · - · cut(os) · copy(os) · paste(os) · select_all(os)".into(),
                format!("view: {view}"),
                "label: tool_select [V] · tool_box [B] · tool_hand [H] · class› · - · prev_image [←] · next_image [→] · duplicate_box [⌘D] · delete_box [⌫] · - · mark_reviewed_next [⌘↵] · mark_not_reviewed · - · manage_classes".into(),
                train.into(),
                "window: minimize(os) · zoom(os) · - · bring_all_to_front(os)".into(),
                help.into(),
            ]
        );
        let win = rows(false);
        assert_eq!(
            win[0],
            format!(
                "file: {file} · reveal_project_win · close_window CmdOrCtrl+W · - · settings CmdOrCtrl+, · - · exit"
            )
        );
        assert_eq!(
            win[1],
            format!(
                "view: {}",
                view.replace("[⌘+]", "[Ctrl++]")
                    .replace("[⌘−]", "[Ctrl+−]")
                    .replace("[⌘0]", "[Ctrl+0]")
            )
        );
        assert!(win[2].contains("duplicate_box [Ctrl+D] · delete_box [Delete]"));
        assert!(win[2].contains("mark_reviewed_next [Ctrl+Enter]"));
        assert_eq!(&win[3..], &[train.to_owned(), help.to_owned()]);
        // No Mark as Negative, no Services, no full screen (native.md 7).
        let all = [rows(true), win].concat().join(" ");
        for gone in ["negative", "services", "fullscreen", "tools"] {
            assert!(!all.contains(gone), "{gone}");
        }
    }

    #[test]
    fn every_item_has_text() {
        let l = i18n::labels("ko");
        for mac in [true, false] {
            for (title, items) in spec(mac) {
                assert!(title == "app" || !l.t(title).is_empty(), "{title}");
                for e in items {
                    if let Cmd(id, _) | Key(id, _, _) | Os(id) = e {
                        assert!(!l.t(id).is_empty(), "{id}");
                    }
                    if e == Labeled {
                        for id in [
                            "import_labeled",
                            "import_labeled_folder",
                            "import_labeled_zip",
                        ] {
                            assert!(!l.t(id).is_empty(), "{id}");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn greying() {
        let welcome = Context::default();
        let grid = Context {
            project: true,
            ..welcome
        };
        let detail = Context {
            detail: true,
            ..grid
        };
        let extracting = Context {
            extracting: true,
            ..grid
        };
        for (id, c, want) in [
            ("new_project", welcome, true),
            ("settings", welcome, true),
            ("import_images", welcome, false),
            ("nav_models", welcome, false),
            ("nav_models", grid, true),
            ("start_training", grid, true),
            ("tool_box", grid, false),
            ("class", grid, false),
            ("manage_classes", grid, true),
            ("manage_classes", welcome, false),
            ("tool_box", detail, true),
            ("duplicate_box", detail, true),
            ("import_video", grid, true),
            ("import_video", extracting, false),
            ("export", detail, true),
            ("export", welcome, false),
            ("mark_reviewed_next", detail, true),
            ("mark_reviewed_next", grid, false),
            ("help_app", detail, false),
            ("open_log_folder", welcome, true),
        ] {
            assert_eq!(enabled(id, c), want, "{id} {c:?}");
        }
    }
}
