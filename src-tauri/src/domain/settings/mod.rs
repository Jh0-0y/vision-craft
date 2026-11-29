//! Settings domain: app-wide key/value preferences. Public API for other code.

pub mod commands;
mod model;
pub mod repository;

pub use model::{LocalePref, Theme};

use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;

const DEFAULT_GREETING: &str = "Hello, world";

pub fn greeting(conn: &Connection) -> AppResult<String> {
    Ok(repository::get(conn, "greeting")?.unwrap_or_else(|| DEFAULT_GREETING.into()))
}

/// A missing or unknown stored value means the user never picked one: follow the OS.
pub fn theme(conn: &Connection) -> AppResult<Theme> {
    Ok(repository::get(conn, "theme")?
        .as_deref()
        .and_then(Theme::parse)
        .unwrap_or(Theme::System))
}

pub fn set_theme(conn: &Connection, raw: &str) -> AppResult<Theme> {
    let theme =
        Theme::parse(raw).ok_or_else(|| AppError::InvalidInput(format!("unknown theme: {raw}")))?;
    repository::set(conn, "theme", theme.as_str())?;
    Ok(theme)
}

pub fn locale(conn: &Connection) -> AppResult<LocalePref> {
    Ok(repository::get(conn, "locale")?
        .as_deref()
        .and_then(LocalePref::parse)
        .unwrap_or(LocalePref::DEFAULT))
}

pub fn set_locale(conn: &Connection, raw: &str) -> AppResult<LocalePref> {
    let locale = LocalePref::parse(raw)
        .ok_or_else(|| AppError::InvalidInput(format!("unknown locale: {raw}")))?;
    repository::set(conn, "locale", locale.as_str())?;
    Ok(locale)
}

/// Whether the periodic update check runs. A missing row means on.
pub fn auto_update(conn: &Connection) -> AppResult<bool> {
    Ok(repository::get(conn, "auto_update")?.is_none_or(|v| v != "false"))
}

pub fn set_auto_update(conn: &Connection, enabled: bool) -> AppResult<bool> {
    repository::set(conn, "auto_update", if enabled { "true" } else { "false" })?;
    Ok(enabled)
}

/// On/off preferences: the settings window's switches (UI-61) and each screen's side panel, which
/// only the person opens or closes (D3-18). A missing row means on.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Flag {
    /// OS notification when a long task ends (UI-61 "Notify When Tasks Finish").
    NotifyFinish,
    /// Reopen the last project at launch (UI-61 "Open the Last Project at Launch").
    OpenLastProject,
    /// The images screen's inspector.
    InspectorImages,
    /// The labeling screen's panel.
    InspectorLabeling,
    /// The training data detail's panel.
    InspectorSet,
}

impl Flag {
    fn key(self) -> &'static str {
        match self {
            Flag::NotifyFinish => "notify_finish",
            Flag::OpenLastProject => "open_last_project",
            Flag::InspectorImages => "inspector_images",
            Flag::InspectorLabeling => "inspector_labeling",
            Flag::InspectorSet => "inspector_set",
        }
    }
}

pub fn flag(conn: &Connection, f: Flag) -> AppResult<bool> {
    Ok(repository::get(conn, f.key())?.is_none_or(|v| v != "false"))
}

pub fn set_flag(conn: &Connection, f: Flag, on: bool) -> AppResult<bool> {
    repository::set(conn, f.key(), if on { "true" } else { "false" })?;
    Ok(on)
}

/// True only the first time it is asked: the main window closed to the tray once (W5).
pub fn take_first_close(conn: &Connection) -> AppResult<bool> {
    if repository::get(conn, "closed_to_tray")?.is_some() {
        return Ok(false);
    }
    repository::set(conn, "closed_to_tray", "true")?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared::{db, error::AppError};

    #[test]
    fn flags_default_on_and_keep_what_was_set() {
        let conn = db::open_in_memory().unwrap();
        assert!(flag(&conn, Flag::NotifyFinish).unwrap());
        set_flag(&conn, Flag::NotifyFinish, false).unwrap();
        assert!(!flag(&conn, Flag::NotifyFinish).unwrap());
        assert!(flag(&conn, Flag::OpenLastProject).unwrap());
        assert!(flag(&conn, Flag::InspectorImages).unwrap());
        set_flag(&conn, Flag::InspectorSet, false).unwrap();
        assert!(!flag(&conn, Flag::InspectorSet).unwrap());
        assert!(flag(&conn, Flag::InspectorLabeling).unwrap());
    }

    #[test]
    fn first_close_is_told_once() {
        let conn = db::open_in_memory().unwrap();
        assert!(take_first_close(&conn).unwrap());
        assert!(!take_first_close(&conn).unwrap());
    }

    #[test]
    fn seeds_defaults() {
        let conn = db::open_in_memory().unwrap();
        assert_eq!(greeting(&conn).unwrap(), "Hello, world");
        assert_eq!(theme(&conn).unwrap(), Theme::System);
    }

    #[test]
    fn theme_falls_back_to_system_for_unknown_value() {
        let conn = db::open_in_memory().unwrap();
        repository::set(&conn, "theme", "blue").unwrap();
        assert_eq!(theme(&conn).unwrap(), Theme::System);
    }

    #[test]
    fn set_theme_rejects_unknown_value() {
        let conn = db::open_in_memory().unwrap();
        assert!(matches!(
            set_theme(&conn, "blue"),
            Err(AppError::InvalidInput(_))
        ));
        assert_eq!(
            repository::get(&conn, "theme").unwrap().as_deref(),
            Some("system")
        );
    }

    #[test]
    fn new_user_gets_korean() {
        let conn = db::open_in_memory().unwrap();
        assert_eq!(locale(&conn).unwrap(), LocalePref::Ko);
    }

    #[test]
    fn locale_falls_back_to_korean_for_unknown_value() {
        let conn = db::open_in_memory().unwrap();
        repository::set(&conn, "locale", "fr").unwrap();
        assert_eq!(locale(&conn).unwrap(), LocalePref::Ko);
    }

    #[test]
    fn set_locale_rejects_unknown_value() {
        let conn = db::open_in_memory().unwrap();
        assert!(matches!(
            set_locale(&conn, "fr"),
            Err(AppError::InvalidInput(_))
        ));
        assert_eq!(repository::get(&conn, "locale").unwrap(), None);
        assert_eq!(set_locale(&conn, "ko").unwrap(), LocalePref::Ko);
        assert_eq!(locale(&conn).unwrap(), LocalePref::Ko);
    }

    #[test]
    fn auto_update_defaults_to_true() {
        let conn = db::open_in_memory().unwrap();
        assert!(auto_update(&conn).unwrap());
    }

    #[test]
    fn set_auto_update_round_trips() {
        let conn = db::open_in_memory().unwrap();
        assert!(!set_auto_update(&conn, false).unwrap());
        assert!(!auto_update(&conn).unwrap());
        set_auto_update(&conn, true).unwrap();
        assert!(auto_update(&conn).unwrap());
    }

    #[test]
    fn set_theme_round_trips() {
        let conn = db::open_in_memory().unwrap();
        assert_eq!(set_theme(&conn, "dark").unwrap(), Theme::Dark);
        assert_eq!(theme(&conn).unwrap(), Theme::Dark);
    }
}
