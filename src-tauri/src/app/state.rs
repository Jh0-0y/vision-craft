use crate::domain::workspace;
use rusqlite::Connection;
use std::sync::Mutex;

pub struct AppState {
    /// App DB: app-wide settings.
    pub db: Mutex<Connection>,
    /// The open workspace (its own DB and media). `None` until the user picks one.
    pub workspace: workspace::Slot,
}
