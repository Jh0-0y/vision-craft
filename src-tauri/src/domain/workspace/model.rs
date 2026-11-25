use rusqlite::Connection;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;

/// The open workspace folder. Dropped (closing its DB) when another one is opened.
pub struct Workspace {
    /// Canonical absolute path.
    pub root: PathBuf,
    pub conn: Mutex<Connection>,
    /// Random per open; media URLs carry it so old URLs stop working after a switch.
    pub session_id: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WorkspaceStatus {
    /// Never chosen: show the first-run picker.
    None,
    Open {
        path: String,
        /// Goes into `vcmedia` URLs; changes every time a workspace is opened.
        media_session: String,
    },
    /// The remembered folder could not be opened; `code` is an `AppError` code.
    Unavailable { path: String, code: String },
}

/// A project in the Recent list.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub path: String,
    /// Folder name.
    pub name: String,
    /// The folder or its DB is gone (moved drive, deleted).
    pub missing: bool,
}
