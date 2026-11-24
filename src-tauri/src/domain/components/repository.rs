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

/// `(sha256, stamp)` of an installed component.
pub fn sha256_and_stamp(
    conn: &Connection,
    name: &str,
) -> AppResult<Option<(String, Option<String>)>> {
    Ok(conn
        .query_row(
            "SELECT sha256, stamp FROM components WHERE name = ?1",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

/// Stamps the install whose sha256 is `sha256` (a reinstall in between keeps its own stamp).
pub fn set_stamp(conn: &Connection, name: &str, sha256: &str, stamp: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE components SET stamp = ?3 WHERE name = ?1 AND sha256 = ?2",
        params![name, sha256, stamp],
    )?;
    Ok(())
}

pub fn forget(conn: &Connection, name: &str) -> AppResult<()> {
    conn.execute("DELETE FROM components WHERE name = ?1", [name])?;
    Ok(())
}
