//! SQL for reading media file locations only.

use crate::shared::error::AppResult;
use rusqlite::{Connection, OptionalExtension};

/// Workspace-relative file and checked format of a dataset image, an inference image
/// (`probe_images`, checked the same way when it was copied in) or an inference video
/// (`probe_videos`, ffprobe-checked mp4).
pub fn image_file(conn: &Connection, id: &str) -> AppResult<Option<(String, String)>> {
    Ok(conn
        .query_row(
            "SELECT file, format FROM images WHERE id = ?1
             UNION ALL SELECT file, format FROM probe_images WHERE id = ?1
             UNION ALL SELECT file, format FROM probe_videos WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}
