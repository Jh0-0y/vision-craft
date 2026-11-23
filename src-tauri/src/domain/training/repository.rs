//! SQL for training sets.

use crate::domain::training::model::{
    ClassNo, EmptyTiles, NewTrainingSet, TILE_RULE, TileSettings, TrainingSet,
};
use crate::shared::error::AppResult;
use rusqlite::{Connection, OptionalExtension, params};

/// A visible image of a dataset as the snapshot needs it.
pub struct SnapshotRow {
    pub id: String,
    pub rev: Option<i64>,
    pub label_state: String,
}

pub fn visible_images(conn: &Connection, dataset_id: &str) -> AppResult<Vec<SnapshotRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, current_rev, label_state FROM images
         WHERE dataset_id = ?1 AND hidden_at IS NULL ORDER BY id",
    )?;
    let rows = stmt.query_map([dataset_id], |r| {
        Ok(SnapshotRow {
            id: r.get(0)?,
            rev: r.get(1)?,
            label_state: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Live classes in YOLO number order (oldest first).
pub fn live_classes(conn: &Connection, dataset_id: &str) -> AppResult<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT id, name FROM classes WHERE dataset_id = ?1 AND deleted_at IS NULL
         ORDER BY created_at, rowid",
    )?;
    let rows = stmt.query_map([dataset_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn change_no(conn: &Connection, dataset_id: &str) -> AppResult<Option<i64>> {
    Ok(conn
        .query_row(
            "SELECT change_no FROM datasets WHERE id = ?1",
            [dataset_id],
            |r| r.get(0),
        )
        .optional()?)
}

#[allow(clippy::too_many_arguments)]
pub fn insert_set(
    conn: &Connection,
    id: &str,
    new: &NewTrainingSet,
    change_no: i64,
    classes: &[ClassNo],
    excluded_unlabeled: u32,
    now: i64,
) -> AppResult<()> {
    let t = new.tile.as_ref();
    let (empty, target) = match t.map(|t| t.empty) {
        None => (None, None),
        Some(EmptyTiles::All) => (Some("all"), None),
        Some(EmptyTiles::Some { target_pct }) => (Some("some"), Some(target_pct)),
    };
    conn.execute(
        "INSERT INTO training_sets (id, name, dataset_id, dataset_change_no, seed, val_pct,
           tile_size, tile_stride, tile_rule, keep_pct, empty_tiles, empty_target_pct,
           bg_warn_pct, classes, excluded_unlabeled, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        params![
            id,
            new.name.trim(),
            new.dataset_id,
            change_no,
            new.seed,
            new.val_pct,
            t.map(|t| t.size),
            t.map(|t| t.stride),
            t.map(|_| TILE_RULE),
            t.map(|t| t.keep_pct),
            empty,
            target,
            new.bg_warn_pct,
            serde_json::to_string(classes).expect("plain data"),
            excluded_unlabeled,
            now,
        ],
    )?;
    Ok(())
}

pub fn insert_image(
    conn: &Connection,
    set_id: &str,
    image_id: &str,
    rev: i64,
    label_state: &str,
    split: &str,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO training_set_images (set_id, image_id, rev, label_state, split, grp)
         VALUES (?1, ?2, ?3, ?4, ?5, ?2)",
        params![set_id, image_id, rev, label_state, split],
    )?;
    Ok(())
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Option<TrainingSet>> {
    Ok(conn
        .query_row(
            "SELECT id, name, dataset_id, dataset_change_no, seed, val_pct, tile_size, tile_stride,
               tile_rule, keep_pct, empty_tiles, empty_target_pct, bg_warn_pct, classes,
               excluded_unlabeled, files, created_at
             FROM training_sets WHERE id = ?1",
            [id],
            |r| {
                let size: Option<u32> = r.get(6)?;
                let empty: Option<String> = r.get(10)?;
                let tile = match size {
                    None => None,
                    Some(size) => Some(TileSettings {
                        size,
                        stride: r.get(7)?,
                        keep_pct: r.get(9)?,
                        empty: match empty.as_deref() {
                            Some("some") => EmptyTiles::Some {
                                target_pct: r.get(11)?,
                            },
                            _ => EmptyTiles::All,
                        },
                    }),
                };
                let classes: String = r.get(13)?;
                Ok(TrainingSet {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    dataset_id: r.get(2)?,
                    dataset_change_no: r.get(3)?,
                    seed: r.get(4)?,
                    val_pct: r.get(5)?,
                    tile,
                    tile_rule: r.get(8)?,
                    bg_warn_pct: r.get(12)?,
                    classes: serde_json::from_str(&classes).unwrap_or_default(),
                    excluded_unlabeled: r.get(14)?,
                    files: r.get(15)?,
                    created_at: r.get(16)?,
                })
            },
        )
        .optional()?)
}

/// (split, label_state, boxes per class_id) per image of a set.
pub struct SetImage {
    pub split: String,
    pub label_state: String,
    pub class_ids: Vec<String>,
}

pub fn set_images(conn: &Connection, set_id: &str) -> AppResult<Vec<SetImage>> {
    let mut stmt = conn.prepare(
        "SELECT s.image_id, s.split, s.label_state, a.class_id
         FROM training_set_images s
         LEFT JOIN annotations a ON a.image_id = s.image_id AND a.rev = s.rev
         WHERE s.set_id = ?1 ORDER BY s.image_id, a.idx",
    )?;
    let mut out: Vec<(String, SetImage)> = Vec::new();
    let mut rows = stmt.query([set_id])?;
    while let Some(r) = rows.next()? {
        let image_id: String = r.get(0)?;
        let class_id: Option<String> = r.get(3)?;
        if out.last().is_none_or(|(id, _)| *id != image_id) {
            out.push((
                image_id,
                SetImage {
                    split: r.get(1)?,
                    label_state: r.get(2)?,
                    class_ids: Vec::new(),
                },
            ));
        }
        if let Some(c) = class_id {
            out.last_mut().expect("pushed").1.class_ids.push(c);
        }
    }
    Ok(out.into_iter().map(|(_, i)| i).collect())
}

/// What building the YOLO folder needs per image.
pub struct BuildRow {
    pub image_id: String,
    pub file: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
    pub rev: i64,
    pub split: String,
}

pub fn build_rows(conn: &Connection, set_id: &str) -> AppResult<Vec<BuildRow>> {
    let mut stmt = conn.prepare(
        "SELECT s.image_id, i.file, i.width, i.height, i.bytes, s.rev, s.split
         FROM training_set_images s JOIN images i ON i.id = s.image_id
         WHERE s.set_id = ?1 ORDER BY s.image_id",
    )?;
    let rows = stmt.query_map([set_id], |r| {
        Ok(BuildRow {
            image_id: r.get(0)?,
            file: r.get(1)?,
            width: r.get(2)?,
            height: r.get(3)?,
            bytes: r.get::<_, i64>(4)?.max(0) as u64,
            rev: r.get(5)?,
            split: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn set_files(
    conn: &Connection,
    id: &str,
    files: &str,
    link_mode: Option<&str>,
) -> AppResult<()> {
    conn.execute(
        "UPDATE training_sets SET files = ?2, link_mode = coalesce(?3, link_mode) WHERE id = ?1",
        params![id, files, link_mode],
    )?;
    Ok(())
}
