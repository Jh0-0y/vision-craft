//! Opens the SQLite database and applies migrations tracked by `PRAGMA user_version`.

use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, TransactionBehavior};
use std::path::Path;

/// One entry per schema version, applied in order. Never edit a shipped entry; append a new file.
/// App DB (`<app data>/app.db`): app-wide settings.
pub const APP: &[&str] = &[
    include_str!("migrations/app/0001_init.sql"),
    include_str!("migrations/app/0002_components.sql"),
    include_str!("migrations/app/0003_component_stamp.sql"),
];
/// Workspace DB (`<workspace>/visioncraft.db`): datasets, images, labels, training sets.
pub const WORKSPACE: &[&str] = &[
    include_str!("migrations/workspace/0001_init.sql"),
    include_str!("migrations/workspace/0002_training.sql"),
    include_str!("migrations/workspace/0003_runs.sql"),
    include_str!("migrations/workspace/0004_run_epochs.sql"),
    include_str!("migrations/workspace/0005_import_val.sql"),
    include_str!("migrations/workspace/0006_videos.sql"),
    include_str!("migrations/workspace/0007_probe_videos.sql"),
    include_str!("migrations/workspace/0008_import_dedup.sql"),
];

pub fn open(path: &Path, migrations: &[&str]) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut conn = Connection::open(path)?;
    // Every `transaction()` takes the write lock up front: a deferred one that reads first and
    // writes after another connection committed fails at once with SQLITE_BUSY, without waiting.
    conn.set_transaction_behavior(TransactionBehavior::Immediate);
    conn.pragma_update(None, "foreign_keys", true)?;
    migrate(&mut conn, migrations)?;
    Ok(conn)
}

#[cfg(test)]
pub fn open_in_memory() -> AppResult<Connection> {
    open_in_memory_with(APP)
}

#[cfg(test)]
pub fn open_in_memory_with(migrations: &[&str]) -> AppResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    conn.set_transaction_behavior(TransactionBehavior::Immediate);
    conn.pragma_update(None, "foreign_keys", true)?;
    migrate(&mut conn, migrations)?;
    Ok(conn)
}

fn migrate(conn: &mut Connection, migrations: &[&str]) -> AppResult<()> {
    let current: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let supported = migrations.len() as i64;
    if current > supported {
        // Running against a schema we don't know could corrupt user data: stop instead.
        return Err(AppError::SchemaTooNew {
            found: current,
            supported,
        });
    }
    for (i, sql) in migrations.iter().enumerate().skip(current as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::settings::repository;

    #[test]
    fn refuses_a_database_from_a_newer_app() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.db");
        open(&path, APP)
            .unwrap()
            .pragma_update(None, "user_version", 99)
            .unwrap();
        let err = open(&path, APP).unwrap_err();
        assert!(
            matches!(err, AppError::SchemaTooNew { found: 99, .. }),
            "{err:?}"
        );
        assert_eq!(err.code(), "SCHEMA_TOO_NEW");
    }

    #[test]
    fn open_creates_missing_parent_dirs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a/b/app.db");
        open(&path, APP).unwrap();
        assert!(path.exists());
    }

    #[test]
    fn reopen_keeps_user_values() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.db");
        repository::set(&open(&path, APP).unwrap(), "greeting", "Hi").unwrap();

        let conn = open(&path, APP).unwrap();
        assert_eq!(
            repository::get(&conn, "greeting").unwrap().as_deref(),
            Some("Hi")
        );
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, APP.len() as i64);
    }

    #[test]
    fn workspace_db_has_its_own_versioning() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("visioncraft.db");
        let conn = open(&path, WORKSPACE).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, WORKSPACE.len() as i64);
        conn.pragma_update(None, "user_version", 99).unwrap();
        drop(conn);
        assert!(matches!(
            open(&path, WORKSPACE).unwrap_err(),
            AppError::SchemaTooNew { found: 99, .. }
        ));
    }
}
