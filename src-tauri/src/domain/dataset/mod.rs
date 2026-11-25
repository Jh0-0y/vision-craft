//! Dataset domain: datasets in the open workspace and the images imported into them.

pub mod active;
pub mod commands;
pub mod export;
pub mod import;
pub mod inspect;
mod model;
pub(crate) mod repository;
mod unzip;
pub mod yolo;

pub use model::{Dataset, ImageItem};

use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;

pub(crate) const MAX_NAME_CHARS: usize = 100;

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn clean_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
        return Err(AppError::InvalidInput(format!(
            "dataset name must be 1-{MAX_NAME_CHARS} characters"
        )));
    }
    Ok(name.to_owned())
}

pub fn create(conn: &Connection, name: &str) -> AppResult<Dataset> {
    let name = clean_name(name)?;
    let id = new_id();
    let now = now_ms();
    repository::insert_dataset(conn, &id, &name, now)?;
    Ok(Dataset {
        id,
        name,
        image_count: 0,
        labeled_count: 0,
        negative_count: 0,
        reviewed_count: 0,
        created_at: now,
    })
}

pub fn rename(conn: &Connection, id: &str, name: &str) -> AppResult<()> {
    let name = clean_name(name)?;
    if repository::rename_dataset(conn, id, &name)? == 0 {
        return Err(AppError::InvalidInput(format!("unknown dataset: {id}")));
    }
    Ok(())
}

/// Marks the dataset changed (training compares this number to spot stale models).
pub fn bump_change_no(conn: &Connection, id: &str) -> AppResult<()> {
    repository::bump_change_no(conn, id)
}

pub fn exists(conn: &Connection, id: &str) -> AppResult<bool> {
    repository::dataset_exists(conn, id)
}

pub fn list(conn: &Connection) -> AppResult<Vec<Dataset>> {
    repository::list_datasets(conn)
}

// shortcut: returns the whole list (a few hundred KB at 10k images); page it if datasets grow
// past ~50k images.
pub fn images(conn: &Connection, dataset_id: &str, search: &str) -> AppResult<Vec<ImageItem>> {
    let search = search.trim();
    repository::list_images(conn, dataset_id, (!search.is_empty()).then_some(search))
}

/// Hides images from lists and training. Files and labels stay so it can be undone later.
pub fn hide(conn: &mut Connection, dataset_id: &str, image_ids: &[String]) -> AppResult<usize> {
    let tx = conn.transaction()?;
    let now = now_ms();
    let mut n = 0;
    for id in image_ids {
        n += repository::hide_image(&tx, dataset_id, id, now)?;
    }
    if n > 0 {
        repository::bump_change_no(&tx, dataset_id)?;
    }
    tx.commit()?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared::db;

    fn ws_db() -> Connection {
        db::open_in_memory_with(db::WORKSPACE).unwrap()
    }

    #[test]
    fn create_rename_list() {
        let conn = ws_db();
        let a = create(&conn, "  Cars ").unwrap();
        assert_eq!(a.name, "Cars");
        create(&conn, "People").unwrap();
        rename(&conn, &a.id, "Vehicles").unwrap();
        let names: Vec<_> = list(&conn).unwrap().into_iter().map(|d| d.name).collect();
        assert_eq!(names, ["Vehicles", "People"]);
    }

    #[test]
    fn rejects_bad_names_and_unknown_id() {
        let conn = ws_db();
        assert!(create(&conn, "  ").is_err());
        assert!(create(&conn, &"x".repeat(101)).is_err());
        assert!(rename(&conn, "nope", "x").is_err());
    }

    #[test]
    fn hide_counts_once_and_bumps_change_no() {
        let mut conn = ws_db();
        let ds = create(&conn, "d").unwrap().id;
        for id in ["a", "b"] {
            conn.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                     bytes, imported_at, source)
                 VALUES (?1, ?2, 'f', 'n', 'png', 10, 10, 1, 0, 'files')",
                [id, &ds],
            )
            .unwrap();
        }
        let ids = ["a".to_string(), "zzz".to_string()];
        assert_eq!(hide(&mut conn, &ds, &ids).unwrap(), 1);
        assert_eq!(hide(&mut conn, &ds, &ids).unwrap(), 0);
        assert_eq!(hide(&mut conn, "other", &["b".to_string()]).unwrap(), 0);
        assert_eq!(list(&conn).unwrap()[0].image_count, 1);
        let change_no: i64 = conn
            .query_row("SELECT change_no FROM datasets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(change_no, 1);
    }

    #[test]
    fn images_lists_visible_in_order_with_search() {
        let mut conn = ws_db();
        let ds = create(&conn, "d").unwrap().id;
        let other = create(&conn, "o").unwrap().id;
        for (id, d, name, at) in [
            ("b", &ds, "Cat_2.png", 2),
            ("a", &ds, "cat_1.png", 1),
            ("c", &ds, "dog%.png", 3),
            ("x", &other, "cat_9.png", 0),
        ] {
            conn.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                     bytes, imported_at, source)
                 VALUES (?1, ?2, 'f', ?3, 'png', 10, 10, 1, ?4, 'files')",
                rusqlite::params![id, d, name, at],
            )
            .unwrap();
        }
        let ids = |s: &str, c: &Connection| -> Vec<String> {
            images(c, &ds, s)
                .unwrap()
                .into_iter()
                .map(|i| i.id)
                .collect()
        };
        assert_eq!(ids("", &conn), ["a", "b", "c"]);
        assert_eq!(ids(" CAT ", &conn), ["a", "b"]);
        // `%` and `_` are plain characters, not patterns.
        assert_eq!(ids("%", &conn), ["c"]);
        assert_eq!(ids("t_1", &conn), ["a"]);
        hide(&mut conn, &ds, &["a".to_string()]).unwrap();
        assert_eq!(ids("cat", &conn), ["b"]);
    }
}
