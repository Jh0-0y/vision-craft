//! SQL for training sets.

use crate::domain::training::model::{
    Background, ClassNo, NewTrainingSet, SetImageItem, Split, TILE_RULE, TileSettings, TrainingSet,
};
use crate::domain::training::tiling::Tile;
use crate::shared::error::AppResult;
use rusqlite::{Connection, OptionalExtension, params};

/// A visible image of a dataset as the snapshot needs it.
pub struct SnapshotRow {
    pub id: String,
    pub rev: Option<i64>,
    pub label_state: String,
    pub width: u32,
    pub height: u32,
    /// Frames only: the video, playback time and the video's length in milliseconds.
    pub video: Option<String>,
    pub time_ms: Option<f64>,
    pub video_ms: Option<f64>,
    pub reviewed: bool,
    pub imported_at: i64,
}

pub fn visible_images(conn: &Connection, dataset_id: &str) -> AppResult<Vec<SnapshotRow>> {
    let mut stmt = conn.prepare(
        "SELECT i.id, i.current_rev, i.label_state, i.width, i.height, i.video_id, i.time_ms,
                v.duration * 1000.0, i.reviewed, i.imported_at
         FROM images i LEFT JOIN videos v ON v.id = i.video_id
         WHERE i.dataset_id = ?1 AND i.hidden_at IS NULL ORDER BY i.id",
    )?;
    let rows = stmt.query_map([dataset_id], |r| {
        Ok(SnapshotRow {
            id: r.get(0)?,
            rev: r.get(1)?,
            label_state: r.get(2)?,
            width: r.get(3)?,
            height: r.get(4)?,
            video: r.get(5)?,
            time_ms: r.get(6)?,
            video_ms: r.get(7)?,
            reviewed: r.get(8)?,
            imported_at: r.get(9)?,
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
    tile: Option<TileSettings>,
    picked: Option<&[String]>,
    change_no: i64,
    classes: &[ClassNo],
    excluded_unlabeled: u32,
    now: i64,
) -> AppResult<()> {
    let bg = new.background.as_ref();
    conn.execute(
        "INSERT INTO training_sets (id, name, dataset_id, dataset_change_no, seed, val_pct,
           tile_size, tile_stride, tile_rule, keep_pct, tile_overlap_pct, bg_warn_pct, classes,
           excluded_unlabeled, created_at, reviewed_only, bg_picked, bg_auto, bg_auto_pct)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                 ?18, ?19)",
        params![
            id,
            new.name.trim(),
            new.dataset_id,
            change_no,
            new.seed,
            new.val_pct,
            tile.map(|t| t.size),
            tile.map(|t| t.stride),
            tile.map(|_| TILE_RULE),
            tile.map(|t| t.keep_pct),
            tile.and_then(|t| t.overlap_pct),
            new.bg_warn_pct,
            serde_json::to_string(classes).expect("plain data"),
            excluded_unlabeled,
            now,
            new.reviewed_only,
            picked.map(|p| serde_json::to_string(p).expect("plain data")),
            bg.map(|b| b.auto_fill),
            bg.map(|b| b.auto_pct),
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
    bg: Option<&str>,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO training_set_images (set_id, image_id, rev, label_state, split, grp, bg)
         VALUES (?1, ?2, ?3, ?4, ?5, ?2, ?6)",
        params![set_id, image_id, rev, label_state, split, bg],
    )?;
    Ok(())
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Option<TrainingSet>> {
    Ok(conn
        .query_row(
            "SELECT id, name, dataset_id, dataset_change_no, seed, val_pct, tile_size, tile_stride,
               tile_rule, keep_pct, tile_overlap_pct, bg_warn_pct, classes,
               excluded_unlabeled, files, created_at, reviewed_only, bg_picked, bg_auto,
               bg_auto_pct
             FROM training_sets WHERE id = ?1",
            [id],
            |r| {
                let size: Option<u32> = r.get(6)?;
                let tile = match size {
                    None => None,
                    Some(size) => Some(TileSettings {
                        size,
                        stride: r.get(7)?,
                        keep_pct: r.get(9)?,
                        overlap_pct: r.get(10)?,
                    }),
                };
                let picked: Option<String> = r.get(17)?;
                let background = match picked {
                    None => None,
                    Some(p) => Some(Background {
                        picked: serde_json::from_str(&p).unwrap_or_default(),
                        auto_fill: r.get::<_, Option<bool>>(18)?.unwrap_or(false),
                        auto_pct: r.get::<_, Option<u32>>(19)?.unwrap_or(0),
                    }),
                };
                let classes: String = r.get(12)?;
                Ok(TrainingSet {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    dataset_id: r.get(2)?,
                    dataset_change_no: r.get(3)?,
                    seed: r.get(4)?,
                    val_pct: r.get(5)?,
                    tile,
                    tile_rule: r.get(8)?,
                    background,
                    bg_warn_pct: r.get(11)?,
                    classes: serde_json::from_str(&classes).unwrap_or_default(),
                    excluded_unlabeled: r.get(13)?,
                    files: r.get(14)?,
                    created_at: r.get(15)?,
                    reviewed_only: r.get(16)?,
                })
            },
        )
        .optional()?)
}

/// (split, label_state, boxes per class_id) per image of a set.
pub struct SetImage {
    pub split: String,
    pub class_ids: Vec<String>,
}

pub fn set_images(conn: &Connection, set_id: &str) -> AppResult<Vec<SetImage>> {
    let mut stmt = conn.prepare(
        "SELECT s.image_id, s.split, a.class_id
         FROM training_set_images s
         LEFT JOIN annotations a ON a.image_id = s.image_id AND a.rev = s.rev
         WHERE s.set_id = ?1 ORDER BY s.image_id, a.idx",
    )?;
    let mut out: Vec<(String, SetImage)> = Vec::new();
    let mut rows = stmt.query([set_id])?;
    while let Some(r) = rows.next()? {
        let image_id: String = r.get(0)?;
        let class_id: Option<String> = r.get(2)?;
        if out.last().is_none_or(|(id, _)| *id != image_id) {
            out.push((
                image_id,
                SetImage {
                    split: r.get(1)?,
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

#[allow(clippy::too_many_arguments)]
pub fn insert_tile(
    conn: &Connection,
    set_id: &str,
    image_id: &str,
    idx: u32,
    t: &Tile,
    whole: bool,
    boxes: u32,
    used: bool,
    cut: bool,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO training_set_tiles (set_id, image_id, idx, x, y, w, h, whole, boxes, used, cut)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![set_id, image_id, idx, t.x, t.y, t.w, t.h, whole, boxes, used, cut],
    )?;
    Ok(())
}

/// The snapshot in image order with each image's used tile count (`None` when not tiled).
pub fn set_items(conn: &Connection, set_id: &str, tiled: bool) -> AppResult<Vec<SetImageItem>> {
    let mut stmt = conn.prepare(
        "SELECT s.image_id, s.split, s.bg,
           (SELECT count(*) FROM training_set_tiles t
            WHERE t.set_id = s.set_id AND t.image_id = s.image_id AND t.used = 1)
         FROM training_set_images s WHERE s.set_id = ?1 ORDER BY s.image_id",
    )?;
    let rows = stmt.query_map([set_id], |r| {
        let split: String = r.get(1)?;
        Ok(SetImageItem {
            image_id: r.get(0)?,
            split: if split == "val" {
                Split::Val
            } else {
                Split::Train
            },
            background: r.get(2)?,
            tiles: tiled.then_some(r.get(3)?),
            class_ids: Vec::new(),
            width: 0,
            height: 0,
            file: None,
            boxes: Vec::new(),
            tile_list: None,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub struct TileRow {
    pub image_id: String,
    pub idx: u32,
    pub tile: Tile,
    pub whole: bool,
    pub boxes: u32,
    pub used: bool,
    pub cut: bool,
    pub split: String,
}

pub fn tile_rows(conn: &Connection, set_id: &str) -> AppResult<Vec<TileRow>> {
    let mut stmt = conn.prepare(
        "SELECT t.image_id, t.idx, t.x, t.y, t.w, t.h, t.whole, t.boxes, t.used, s.split, t.cut
         FROM training_set_tiles t
         JOIN training_set_images s ON s.set_id = t.set_id AND s.image_id = t.image_id
         WHERE t.set_id = ?1 ORDER BY t.image_id, t.idx",
    )?;
    let rows = stmt.query_map([set_id], |r| {
        Ok(TileRow {
            image_id: r.get(0)?,
            idx: r.get(1)?,
            tile: Tile {
                x: r.get(2)?,
                y: r.get(3)?,
                w: r.get(4)?,
                h: r.get(5)?,
            },
            whole: r.get(6)?,
            boxes: r.get(7)?,
            used: r.get(8)?,
            cut: r.get(10)?,
            split: r.get(9)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// A ready tile PNG of the same original and rectangle in another training set
/// (ADR-004 decision 8: tile pixels depend only on the original and the rectangle).
/// Returns `training-sets/<set>/images/<split>/<image>_<idx>.png`, workspace-relative.
// shortcut: no index on (image_id, x, y, w, h), so this scans the tile table; add one when sets grow large.
pub fn ready_tile(
    conn: &Connection,
    set_id: &str,
    image_id: &str,
    t: &Tile,
) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT t.set_id, s.split, t.idx FROM training_set_tiles t
             JOIN training_sets ts ON ts.id = t.set_id
             JOIN training_set_images s ON s.set_id = t.set_id AND s.image_id = t.image_id
             WHERE t.image_id = ?1 AND t.x = ?2 AND t.y = ?3 AND t.w = ?4 AND t.h = ?5
               AND t.whole = 0 AND t.used = 1 AND ts.files = 'ready' AND t.set_id <> ?6
             LIMIT 1",
            params![image_id, t.x, t.y, t.w, t.h, set_id],
            |r| {
                let (set, split, idx): (String, String, u32) = (r.get(0)?, r.get(1)?, r.get(2)?);
                Ok(format!(
                    "training-sets/{set}/images/{split}/{image_id}_{idx}.png"
                ))
            },
        )
        .optional()?)
}
