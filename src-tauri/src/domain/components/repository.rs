//! SQL for the `components` table only.

use crate::shared::error::AppResult;
use rusqlite::{Connection, OptionalExtension, params};

/// sha256 recorded for `name`, if installed.
pub fn sha256(conn: &Connection, name: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT sha256 FROM components WHERE name = ?1",
            [name],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn record(
    conn: &Connection,
    name: &str,
    version: &str,
    bytes: u64,
    sha256: &str,
    now: i64,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO components (name, version, bytes, sha256, installed_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(name) DO UPDATE SET version = excluded.version, bytes = excluded.bytes,
           sha256 = excluded.sha256, installed_at = excluded.installed_at",
        params![name, version, bytes as i64, sha256, now],
    )?;
    Ok(())
}

pub fn forget(conn: &Connection, name: &str) -> AppResult<()> {
    conn.execute("DELETE FROM components WHERE name = ?1", [name])?;
    Ok(())
}
