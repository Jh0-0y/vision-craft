//! SQL for validation scores.

use super::ValScore;
use crate::shared::error::AppResult;
use rusqlite::{Connection, Row, params};
use serde_json::Value;

pub fn insert(conn: &Connection, s: &ValScore, lock_sha256: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO val_scores (id, model_id, set_id, mode, settings, metrics, per_class, images,
           instances, names_differ, wide_objects, ultralytics, lock_sha256, device, created_at, detail)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        params![
            s.id,
            s.model_id,
            s.set_id,
            s.mode,
            s.settings.to_string(),
            s.metrics.to_string(),
            s.per_class.to_string(),
            s.images,
            s.instances,
            s.names_differ,
            s.wide_objects,
            s.ultralytics,
            lock_sha256,
            s.device,
            s.created_at,
            s.detail.as_ref().map(Value::to_string)
        ],
    )?;
    Ok(())
}

fn row(r: &Row) -> rusqlite::Result<ValScore> {
    let json = |i: usize| -> rusqlite::Result<serde_json::Value> {
        Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or_default())
    };
    Ok(ValScore {
        id: r.get(0)?,
        model_id: r.get(1)?,
        set_id: r.get(2)?,
        mode: r.get(3)?,
        settings: json(4)?,
        metrics: json(5)?,
        per_class: json(6)?,
        images: r.get(7)?,
        instances: r.get(8)?,
        names_differ: r.get(9)?,
        wide_objects: r.get(10)?,
        ultralytics: r.get(11)?,
        device: r.get(12)?,
        created_at: r.get(13)?,
        detail: r
            .get::<_, Option<String>>(14)?
            .and_then(|d| serde_json::from_str(&d).ok()),
    })
}

/// A model's scores, newest first (the screen shows the newest per set and mode).
pub fn list(conn: &Connection, model_id: &str) -> AppResult<Vec<ValScore>> {
    let mut st = conn.prepare(
        "SELECT id, model_id, set_id, mode, settings, metrics, per_class, images, instances,
           names_differ, wide_objects, ultralytics, device, created_at, detail
         FROM val_scores WHERE model_id = ?1 ORDER BY created_at DESC, rowid DESC",
    )?;
    Ok(st.query_map([model_id], row)?.collect::<Result<_, _>>()?)
}
