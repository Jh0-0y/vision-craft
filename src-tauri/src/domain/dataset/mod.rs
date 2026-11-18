//! Dataset domain: datasets in the open workspace and the images imported into them.

pub mod commands;
mod model;
mod repository;

pub use model::Dataset;

use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;

const MAX_NAME_CHARS: usize = 100;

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

pub fn list(conn: &Connection) -> AppResult<Vec<Dataset>> {
    repository::list_datasets(conn)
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
}
