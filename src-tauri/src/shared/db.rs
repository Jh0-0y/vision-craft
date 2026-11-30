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
    include_str!("migrations/workspace/0009_review.sql"),
    include_str!("migrations/workspace/0010_extract_options.sql"),
    include_str!("migrations/workspace/0011_background.sql"),
    include_str!("migrations/workspace/0012_run_advanced.sql"),
    include_str!("migrations/workspace/0013_model_name.sql"),
    include_str!("migrations/workspace/0014_val_detail.sql"),
    include_str!("migrations/workspace/0015_delete_images.sql"),
    include_str!("migrations/workspace/0016_run_usage.sql"),
    include_str!("migrations/workspace/0017_delete_runs.sql"),
    include_str!("migrations/workspace/0018_run_mem_total.sql"),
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

    /// ADR-011 decision 1: a workspace from before review marks opens with every labeled or
    /// negative image reviewed and YOLO images knowing their folder.
    #[test]
    fn review_migration_marks_existing_labels_reviewed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("visioncraft.db");
        let before = &WORKSPACE[..8];
        let conn = open(&path, before).unwrap();
        conn.execute_batch(
            "INSERT INTO datasets (id, name, created_at) VALUES ('d', 'd', 0);
             INSERT INTO imports (id, dataset_id, folder, created_at) VALUES ('i', 'd', '/y', 0);
             INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                 bytes, imported_at, source, current_rev, label_state)
             VALUES ('saved', 'd', 'f', 'n', 'png', 1, 1, 1, 0, 'files', 1, 'labeled'),
                    ('imported', 'd', 'f', 'n', 'png', 1, 1, 1, 0, 'yolo', 2, 'labeled'),
                    ('negative', 'd', 'f', 'n', 'png', 1, 1, 1, 0, 'files', 1, 'negative'),
                    ('emptied', 'd', 'f', 'n', 'png', 1, 1, 1, 0, 'files', 2, 'none'),
                    ('new', 'd', 'f', 'n', 'png', 1, 1, 1, 0, 'files', NULL, 'none');
             INSERT INTO label_revisions (image_id, rev, negative, reason, created_at, import_id)
             VALUES ('saved', 1, 0, 'edit', 0, NULL),
                    ('imported', 1, 0, 'import', 0, 'i'),
                    ('imported', 2, 0, 'edit', 0, NULL),
                    ('negative', 1, 1, 'negative', 0, NULL),
                    ('emptied', 1, 0, 'import', 0, 'i'),
                    ('emptied', 2, 0, 'edit', 0, NULL);",
        )
        .unwrap();
        drop(conn);

        let conn = open(&path, WORKSPACE).unwrap();
        let rows: Vec<(String, bool, Option<String>)> = conn
            .prepare("SELECT id, reviewed, import_id FROM images ORDER BY rowid")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let want = [
            ("saved", true, None),
            ("imported", true, Some("i")),
            ("negative", true, None),
            ("emptied", false, Some("i")),
            ("new", false, None),
        ];
        let got: Vec<_> = rows
            .iter()
            .map(|(id, r, i)| (id.as_str(), *r, i.as_deref()))
            .collect();
        assert_eq!(got, want);
    }

    /// ADR-014 decision 4: images hidden before 0015 show again, nothing is deleted.
    #[test]
    fn delete_migration_shows_hidden_images_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("visioncraft.db");
        let conn = open(&path, &WORKSPACE[..14]).unwrap();
        conn.execute_batch(
            "INSERT INTO datasets (id, name, created_at) VALUES ('d', 'd', 0);
             INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                 bytes, imported_at, source, hidden_at)
             VALUES ('shown', 'd', 'f', 'n', 'png', 1, 1, 1, 0, 'files', NULL),
                    ('hidden', 'd', 'f', 'n', 'png', 1, 1, 1, 1, 'files', 5);",
        )
        .unwrap();
        drop(conn);

        let conn = open(&path, WORKSPACE).unwrap();
        let listed: Vec<String> = crate::domain::dataset::images(&conn, "d", "")
            .unwrap()
            .into_iter()
            .map(|i| i.id)
            .collect();
        assert_eq!(listed, ["shown", "hidden"]);
        let col: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('images') WHERE name = 'hidden_at'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(col, 0);
    }

    /// 0010 only adds columns: a workspace with a video from before extraction options opens,
    /// keeps its row and reads NULL (= whole video, nothing skipped).
    #[test]
    fn extract_options_migration_keeps_old_videos() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("visioncraft.db");
        let conn = open(&path, &WORKSPACE[..9]).unwrap();
        conn.execute_batch(
            "INSERT INTO datasets (id, name, created_at) VALUES ('d', 'd', 0);
             INSERT INTO videos (id, dataset_id, file, original_name, bytes, format_name, codec,
                                 pix_fmt, width, height, rotation, avg_frame_rate, r_frame_rate,
                                 packets, duration, every, imported_at)
             VALUES ('v', 'd', 'media/videos/v.mp4', 'a.mp4', 1, 'mov', 'h264', 'yuv420p',
                     2, 2, 0, '30/1', '30/1', 300, 10.0, 5, 0);",
        )
        .unwrap();
        drop(conn);

        let conn = open(&path, WORKSPACE).unwrap();
        let row: (u32, Option<i64>, Option<i64>, Option<String>, Option<i64>) = conn
            .query_row(
                "SELECT every, range_start, range_end, dedup, skipped_similar FROM videos",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();
        assert_eq!(row, (5, None, None, None, None));
    }
}
