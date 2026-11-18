//! SQL for `datasets` and `images` only.

use super::model::Dataset;
use crate::shared::error::AppResult;
use rusqlite::{Connection, params};

pub fn insert_dataset(conn: &Connection, id: &str, name: &str, now: i64) -> AppResult<()> {
    conn.execute(
        "INSERT INTO datasets (id, name, created_at) VALUES (?1, ?2, ?3)",
        params![id, name, now],
    )?;
    Ok(())
}

/// Returns the number of rows changed (0 when `id` is unknown).
pub fn rename_dataset(conn: &Connection, id: &str, name: &str) -> AppResult<usize> {
    Ok(conn.execute(
        "UPDATE datasets SET name = ?2 WHERE id = ?1",
        params![id, name],
    )?)
}

pub fn list_datasets(conn: &Connection) -> AppResult<Vec<Dataset>> {
    let mut st = conn.prepare(
        "SELECT d.id, d.name, d.created_at,
                (SELECT COUNT(*) FROM images i WHERE i.dataset_id = d.id AND i.hidden_at IS NULL)
         FROM datasets d ORDER BY d.created_at, d.rowid",
    )?;
    let rows = st.query_map([], |r| {
        Ok(Dataset {
            id: r.get(0)?,
            name: r.get(1)?,
            created_at: r.get(2)?,
            image_count: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}
