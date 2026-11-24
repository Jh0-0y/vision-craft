//! SQL for `classes`, `label_revisions`, `annotations`, `image_classes` and the label columns
//! of `images`.

use super::model::{Class, Geom, LabelState, Shape};
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashSet;

pub struct ImageRow {
    pub dataset_id: String,
    pub width: f64,
    pub height: f64,
    pub current_rev: Option<i64>,
    pub state: String,
    pub reviewed: bool,
}

pub fn image(conn: &Connection, image_id: &str) -> AppResult<Option<ImageRow>> {
    Ok(conn
        .prepare_cached(
            "SELECT dataset_id, width, height, current_rev, label_state, reviewed FROM images WHERE id = ?1",
        )?
        .query_row([image_id], |r| {
            Ok(ImageRow {
                dataset_id: r.get(0)?,
                width: r.get(1)?,
                height: r.get(2)?,
                current_rev: r.get(3)?,
                state: r.get(4)?,
                reviewed: r.get(5)?,
            })
        })
        .optional()?)
}

pub fn set_revision_import(
    conn: &Connection,
    image_id: &str,
    rev: i64,
    import_id: &str,
) -> AppResult<()> {
    conn.prepare_cached(
        "UPDATE label_revisions SET import_id = ?3 WHERE image_id = ?1 AND rev = ?2",
    )?
    .execute(params![image_id, rev, import_id])?;
    Ok(())
}

pub fn insert_revision(
    conn: &Connection,
    image_id: &str,
    rev: i64,
    negative: bool,
    reason: &str,
    now: i64,
) -> AppResult<()> {
    conn.prepare_cached(
        "INSERT INTO label_revisions (image_id, rev, negative, reason, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?
    .execute(params![image_id, rev, negative, reason, now])?;
    Ok(())
}

pub fn insert_annotation(
    conn: &Connection,
    image_id: &str,
    rev: i64,
    idx: usize,
    shape: &Shape,
) -> AppResult<()> {
    let data =
        serde_json::to_string(&shape.geom).map_err(|e| AppError::InvalidInput(e.to_string()))?;
    conn.prepare_cached(
        "INSERT INTO annotations (image_id, rev, idx, class_id, kind, data)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?
    .execute(params![
        image_id,
        rev,
        idx as i64,
        shape.class_id,
        shape.geom.kind(),
        data
    ])?;
    Ok(())
}

/// Points the image at `rev` and rebuilds its `image_classes` rows.
pub fn set_current(
    conn: &Connection,
    image_id: &str,
    rev: i64,
    state: LabelState,
    reviewed: bool,
    class_ids: &HashSet<&str>,
) -> AppResult<()> {
    conn.prepare_cached(
        "UPDATE images SET current_rev = ?2, label_state = ?3, reviewed = ?4 WHERE id = ?1",
    )?
    .execute(params![image_id, rev, state.as_str(), reviewed])?;
    conn.prepare_cached("DELETE FROM image_classes WHERE image_id = ?1")?
        .execute([image_id])?;
    let mut ins =
        conn.prepare_cached("INSERT INTO image_classes (image_id, class_id) VALUES (?1, ?2)")?;
    for c in class_ids {
        ins.execute([image_id, c])?;
    }
    Ok(())
}

pub fn revision_negative(conn: &Connection, image_id: &str, rev: i64) -> AppResult<bool> {
    Ok(conn
        .prepare_cached("SELECT negative FROM label_revisions WHERE image_id = ?1 AND rev = ?2")?
        .query_row(params![image_id, rev], |r| r.get(0))?)
}

pub fn shapes(conn: &Connection, image_id: &str, rev: i64) -> AppResult<Vec<Shape>> {
    let mut st = conn.prepare_cached(
        "SELECT class_id, data FROM annotations WHERE image_id = ?1 AND rev = ?2 ORDER BY idx",
    )?;
    let rows = st.query_map(params![image_id, rev], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (class_id, data) = row?;
        // The DB file sits in a user folder; a hand-edited row is reported, not trusted.
        let geom: Geom = serde_json::from_str(&data)
            .map_err(|e| AppError::InvalidInput(format!("bad annotation in {image_id}: {e}")))?;
        out.push(Shape { class_id, geom });
    }
    Ok(out)
}

pub fn live_class_ids(conn: &Connection, dataset_id: &str) -> AppResult<HashSet<String>> {
    let mut st =
        conn.prepare_cached("SELECT id FROM classes WHERE dataset_id = ?1 AND deleted_at IS NULL")?;
    let rows = st.query_map([dataset_id], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn class_name_taken(
    conn: &Connection,
    dataset_id: &str,
    name: &str,
    except_id: &str,
) -> AppResult<bool> {
    Ok(conn
        .prepare_cached(
            "SELECT 1 FROM classes
             WHERE dataset_id = ?1 AND name = ?2 AND deleted_at IS NULL AND id <> ?3",
        )?
        .exists([dataset_id, name, except_id])?)
}

/// Classes ever made in the dataset (deleted too), so a new class gets the next palette slot.
pub fn class_count(conn: &Connection, dataset_id: &str) -> AppResult<i64> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM classes WHERE dataset_id = ?1",
        [dataset_id],
        |r| r.get(0),
    )?)
}

pub fn insert_class(
    conn: &Connection,
    id: &str,
    dataset_id: &str,
    name: &str,
    color: i64,
    now: i64,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO classes (id, dataset_id, name, color, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, dataset_id, name, color, now],
    )?;
    Ok(())
}

pub fn list_classes(conn: &Connection, dataset_id: &str) -> AppResult<Vec<Class>> {
    let mut st = conn.prepare_cached(
        "SELECT c.id, c.name, c.color,
                (SELECT COUNT(*) FROM image_classes ic JOIN images i ON i.id = ic.image_id
                 WHERE ic.class_id = c.id AND i.hidden_at IS NULL),
                (SELECT COUNT(*) FROM annotations a JOIN images i
                   ON i.id = a.image_id AND a.rev = i.current_rev
                 WHERE a.class_id = c.id AND i.hidden_at IS NULL)
         FROM classes c WHERE c.dataset_id = ?1 AND c.deleted_at IS NULL
         ORDER BY c.created_at, c.rowid",
    )?;
    let rows = st.query_map([dataset_id], |r| {
        Ok(Class {
            id: r.get(0)?,
            name: r.get(1)?,
            color: r.get(2)?,
            image_count: r.get(3)?,
            box_count: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Dataset of a live (not deleted) class.
pub fn live_class_dataset(conn: &Connection, class_id: &str) -> AppResult<Option<String>> {
    Ok(conn
        .prepare_cached("SELECT dataset_id FROM classes WHERE id = ?1 AND deleted_at IS NULL")?
        .query_row([class_id], |r| r.get(0))
        .optional()?)
}

/// Returns 0 when the name was already `name`.
pub fn rename_class(conn: &Connection, class_id: &str, name: &str) -> AppResult<usize> {
    Ok(conn.execute(
        "UPDATE classes SET name = ?2 WHERE id = ?1 AND name <> ?2",
        params![class_id, name],
    )?)
}

pub fn set_class_color(conn: &Connection, class_id: &str, color: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE classes SET color = ?2 WHERE id = ?1",
        params![class_id, color],
    )?;
    Ok(())
}

pub fn mark_class_deleted(conn: &Connection, class_id: &str, now: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE classes SET deleted_at = ?2 WHERE id = ?1",
        params![class_id, now],
    )?;
    Ok(())
}

/// Images (hidden too) whose current revision uses the class.
pub fn images_with_class(conn: &Connection, class_id: &str) -> AppResult<Vec<String>> {
    let mut st =
        conn.prepare_cached("SELECT image_id FROM image_classes WHERE class_id = ?1 ORDER BY 1")?;
    let rows = st.query_map([class_id], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Sets the review mark of labeled images in `dataset_id`. Returns (changed, without labels).
pub fn set_reviewed(
    conn: &Connection,
    dataset_id: &str,
    image_ids: &[String],
    reviewed: bool,
) -> AppResult<(usize, usize)> {
    let mut set = conn.prepare_cached(
        "UPDATE images SET reviewed = ?3
         WHERE id = ?2 AND dataset_id = ?1 AND hidden_at IS NULL AND label_state <> 'none'
           AND reviewed <> ?3",
    )?;
    let mut unlabeled = conn.prepare_cached(
        "SELECT COUNT(*) FROM images
         WHERE id = ?2 AND dataset_id = ?1 AND hidden_at IS NULL AND label_state = 'none'",
    )?;
    let (mut changed, mut skipped) = (0, 0);
    for id in image_ids {
        changed += set.execute(params![dataset_id, id, reviewed])?;
        skipped += unlabeled.query_row(params![dataset_id, id], |r| r.get::<_, i64>(0))? as usize;
    }
    Ok((changed, skipped))
}
