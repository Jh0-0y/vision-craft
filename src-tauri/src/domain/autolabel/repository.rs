//! SQL for picking autolabel targets.

use crate::shared::error::AppResult;
use rusqlite::{Connection, params};

/// One shown image with what the target groups need.
pub struct PoolRow {
    pub id: String,
    pub current_rev: Option<i64>,
    pub state: String,
    pub reviewed: bool,
    /// A non-`auto` revision exists (ADR-011 decision 4 supplement).
    pub human: bool,
    /// An `auto` revision exists too.
    pub has_auto: bool,
}

/// The dataset's shown images, in list order.
pub fn pool(conn: &Connection, dataset_id: &str) -> AppResult<Vec<PoolRow>> {
    let mut st = conn.prepare_cached(
        "SELECT id, current_rev, label_state, reviewed,
                EXISTS (SELECT 1 FROM label_revisions WHERE image_id = images.id AND reason <> 'auto'),
                EXISTS (SELECT 1 FROM label_revisions WHERE image_id = images.id AND reason = 'auto')
         FROM images
         WHERE dataset_id = ?1 AND hidden_at IS NULL
         ORDER BY imported_at, rowid",
    )?;
    let rows = st.query_map(params![dataset_id], |r| {
        Ok(PoolRow {
            id: r.get(0)?,
            current_rev: r.get(1)?,
            state: r.get(2)?,
            reviewed: r.get(3)?,
            human: r.get(4)?,
            has_auto: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}
