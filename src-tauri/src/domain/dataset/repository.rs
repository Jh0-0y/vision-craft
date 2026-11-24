//! SQL for `datasets` and `images` only.

use super::inspect::Inspected;
use super::model::{Dataset, ImageItem};
use crate::shared::error::AppResult;
use rusqlite::{Connection, OptionalExtension, params};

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
        "SELECT d.id, d.name, d.created_at, COUNT(i.id),
                COUNT(i.id) FILTER (WHERE i.label_state = 'labeled'),
                COUNT(i.id) FILTER (WHERE i.label_state = 'negative'),
                COUNT(i.id) FILTER (WHERE i.reviewed = 1)
         FROM datasets d LEFT JOIN images i ON i.dataset_id = d.id AND i.hidden_at IS NULL
         GROUP BY d.id ORDER BY d.created_at, d.rowid",
    )?;
    let rows = st.query_map([], |r| {
        Ok(Dataset {
            id: r.get(0)?,
            name: r.get(1)?,
            created_at: r.get(2)?,
            image_count: r.get(3)?,
            labeled_count: r.get(4)?,
            negative_count: r.get(5)?,
            reviewed_count: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn dataset_exists(conn: &Connection, id: &str) -> AppResult<bool> {
    Ok(conn
        .prepare_cached("SELECT 1 FROM datasets WHERE id = ?1")?
        .exists([id])?)
}

/// Training reads this to notice the dataset changed since a model was made.
pub fn bump_change_no(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE datasets SET change_no = change_no + 1 WHERE id = ?1",
        [id],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn insert_image(
    conn: &Connection,
    id: &str,
    dataset_id: &str,
    file: &str,
    original_name: &str,
    info: &Inspected,
    source: &str,
    sha256: Option<&str>,
) -> AppResult<()> {
    conn.prepare_cached(
        "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                             orientation, bytes, imported_at, source, sha256)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )?
    .execute(params![
        id,
        dataset_id,
        file,
        original_name,
        info.format.as_str(),
        info.width,
        info.height,
        info.orientation,
        info.bytes as i64,
        super::now_ms(),
        source,
        sha256
    ])?;
    Ok(())
}

/// An image of `dataset_id` with this content: `(id, hidden)`, a visible one first.
pub fn find_by_hash(
    conn: &Connection,
    dataset_id: &str,
    sha256: &str,
) -> AppResult<Option<(String, bool)>> {
    Ok(conn
        .prepare_cached(
            "SELECT id, hidden_at IS NOT NULL FROM images WHERE dataset_id = ?1 AND sha256 = ?2
             ORDER BY hidden_at IS NOT NULL, imported_at, rowid LIMIT 1",
        )?
        .query_row(params![dataset_id, sha256], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?)
}

/// Upright `(width, height)` of an image.
pub fn image_size(conn: &Connection, id: &str) -> AppResult<(u32, u32)> {
    Ok(conn
        .prepare_cached("SELECT width, height FROM images WHERE id = ?1")?
        .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))?)
}

/// `(id, file)` of images without a hash yet.
pub fn unhashed(conn: &Connection, dataset_id: Option<&str>) -> AppResult<Vec<(String, String)>> {
    let mut st = conn.prepare(
        "SELECT id, file FROM images WHERE sha256 IS NULL AND (?1 IS NULL OR dataset_id = ?1)",
    )?;
    let rows = st.query_map([dataset_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn set_hash(conn: &Connection, id: &str, sha256: &str) -> AppResult<()> {
    conn.prepare_cached("UPDATE images SET sha256 = ?2 WHERE id = ?1")?
        .execute(params![id, sha256])?;
    Ok(())
}

pub fn insert_import(conn: &Connection, id: &str, dataset_id: &str, folder: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO imports (id, dataset_id, folder, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, dataset_id, folder, super::now_ms()],
    )?;
    Ok(())
}

/// Records the YOLO folder a new image came in from (its source in the list).
pub fn set_image_import(conn: &Connection, image_id: &str, import_id: &str) -> AppResult<()> {
    conn.prepare_cached("UPDATE images SET import_id = ?2 WHERE id = ?1")?
        .execute(params![image_id, import_id])?;
    Ok(())
}

/// Drops an import row no label revision or image points at.
pub fn delete_import_if_unused(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "DELETE FROM imports WHERE id = ?1
           AND NOT EXISTS (SELECT 1 FROM label_revisions WHERE import_id = ?1)
           AND NOT EXISTS (SELECT 1 FROM images WHERE import_id = ?1)",
        [id],
    )?;
    Ok(())
}

/// Deletes a dataset with nothing in it, with its classes and import rows. Anything else that
/// points at it (images, videos, training sets …) makes a foreign key fail and nothing changes.
pub fn delete_empty_dataset(conn: &mut Connection, id: &str) -> AppResult<()> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute("DELETE FROM imports WHERE dataset_id = ?1", [id])?;
    tx.execute("DELETE FROM classes WHERE dataset_id = ?1", [id])?;
    tx.execute("DELETE FROM datasets WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

/// Returns how many images were newly hidden.
pub fn hide_image(
    conn: &Connection,
    dataset_id: &str,
    image_id: &str,
    now: i64,
) -> AppResult<usize> {
    Ok(conn
        .prepare_cached(
            "UPDATE images SET hidden_at = ?3
             WHERE id = ?2 AND dataset_id = ?1 AND hidden_at IS NULL",
        )?
        .execute(params![dataset_id, image_id, now])?)
}

/// Visible images in import order. `search` matches part of the original name (ASCII case
/// ignored).
pub fn list_images(
    conn: &Connection,
    dataset_id: &str,
    search: Option<&str>,
) -> AppResult<Vec<ImageItem>> {
    let mut st = conn.prepare_cached(
        "SELECT id, original_name, width, height, imported_at, label_state,
                (SELECT group_concat(class_id) FROM image_classes WHERE image_id = images.id),
                (SELECT COUNT(*) FROM annotations WHERE image_id = images.id AND rev = images.current_rev),
                reviewed,
                EXISTS (SELECT 1 FROM label_revisions WHERE image_id = images.id AND reason <> 'auto'),
                source,
                COALESCE((SELECT original_name FROM videos WHERE id = images.video_id),
                         (SELECT folder FROM imports WHERE id = images.import_id)),
                frame_no, time_ms
         FROM images
         WHERE dataset_id = ?1 AND hidden_at IS NULL
           AND (?2 IS NULL OR instr(lower(original_name), lower(?2)) > 0)
         ORDER BY imported_at, rowid",
    )?;
    let rows = st.query_map(params![dataset_id, search], |r| {
        Ok(ImageItem {
            id: r.get(0)?,
            original_name: r.get(1)?,
            width: r.get(2)?,
            height: r.get(3)?,
            imported_at: r.get(4)?,
            label_state: r.get(5)?,
            // IDs are hex, so a comma never appears inside one.
            class_ids: r
                .get::<_, Option<String>>(6)?
                .map(|s| s.split(',').map(str::to_owned).collect())
                .unwrap_or_default(),
            shape_count: r.get(7)?,
            reviewed: r.get(8)?,
            human: r.get(9)?,
            source: r.get(10)?,
            source_name: r.get(11)?,
            frame_no: r.get(12)?,
            time_ms: r.get(13)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}
