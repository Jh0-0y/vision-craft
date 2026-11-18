//! SQL for reading media file locations only.

use crate::shared::error::AppResult;
use rusqlite::{Connection, OptionalExtension};

/// Workspace-relative file and checked format of an image.
pub fn image_file(conn: &Connection, id: &str) -> AppResult<Option<(String, String)>> {
    Ok(conn
        .query_row("SELECT file, format FROM images WHERE id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?)
}
