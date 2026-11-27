//! Training sets (B5/B6): a snapshot of a dataset's labels, split into train/val, later tiled and
//! written as a YOLO folder. ADR-004 decisions 6, 7, 10 and 14.

pub mod background;
pub mod commands;
pub mod defaults;
pub mod files;
pub mod manage;
pub(crate) mod model;
pub(crate) mod repository;
pub mod tiling;

pub use model::{NewTrainingSet, Preview, SetImageItem, Summary, TrainingSet, Warning};

use crate::domain::dataset::{new_id, now_ms};
use crate::domain::labeling;
use crate::shared::error::{AppError, AppResult};
use model::{
    Candidate, ClassCount, ClassNo, SetBox, SetTile, SideCounts, Split, TileCounts, TileInput,
    TileSettings, ValShort,
};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

fn bad(msg: impl Into<String>) -> AppError {
    AppError::InvalidInput(msg.into())
}

/// The first 8 bytes of SHA-256("<seed>:<group>"): the order groups go to val in (ADR-015).
fn rank(seed: u32, group: &str) -> u64 {
    let h = Sha256::digest(format!("{seed}:{group}"));
    u64::from_be_bytes(h[..8].try_into().expect("8 bytes"))
}

/// Video frames split by span of play time when there are few videos (ADR-004 decisions 7, 11).
/// Starting values, not measured (ADR-008, PM P6 decision 6).
pub const SPAN_MS: f64 = 30_000.0;
/// Frames this close to a span edge whose neighbour went the other way are left out.
pub const EDGE_MS: f64 = 1_000.0;
/// Spans are halved while there are fewer groups than this (ADR-015 decision 3).
pub const MIN_GROUPS: usize = 5;
/// Spans are not halved below this.
pub const MIN_SPAN_MS: f64 = 1_000.0;

/// Each image's side (`None` for a frame dropped at a train/val edge) and why val is short, if
/// it is. `weight[i]` is what image i puts into training: its used tiles when tiled, else 1.
/// Images are their own group; frames group by video when `videos × val share ≥ 3`, else by
/// 30 s spans of each video, halved while there are fewer than 5 groups or val stays under half
/// its share. Groups go to val in rank order, skipping any that would take val past 1.25× its
/// share, until val reaches the share. Still under half: the smallest train group goes too,
/// unless val would then hold over half of everything (ADR-015 decisions 1 and 3).
pub fn assign(
    seed: u32,
    val_pct: u32,
    images: &[repository::SnapshotRow],
    weight: &[usize],
) -> (Vec<Option<Split>>, Option<ValShort>) {
    let videos: std::collections::HashSet<&str> =
        images.iter().filter_map(|i| i.video.as_deref()).collect();
    let by_video = videos.len() as u64 * u64::from(val_pct) >= 300;
    // (group, span index when grouped by span)
    let group = |img: &repository::SnapshotRow, span: f64| -> (String, Option<i64>) {
        match (img.video.as_deref(), img.time_ms) {
            (Some(v), Some(_)) if by_video => (format!("video:{v}"), None),
            (Some(v), Some(t)) => {
                let k = (t / span).floor() as i64;
                (format!("video:{v}:{k}"), Some(k))
            }
            _ => (img.id.clone(), None),
        }
    };
    let total: usize = weight.iter().sum();
    let pct = val_pct as usize;
    // val < half of (total × pct %), in integers.
    let under_half = |val: usize| val * 200 < total * pct;
    let mut span = SPAN_MS;
    let (keys, size, mut side, mut val) = loop {
        let keys: Vec<_> = images.iter().map(|i| group(i, span)).collect();
        let mut size: HashMap<String, usize> = HashMap::new();
        for ((g, _), w) in keys.iter().zip(weight) {
            *size.entry(g.clone()).or_default() += w;
        }
        let finer = !by_video && span / 2.0 >= MIN_SPAN_MS && keys.iter().any(|(_, k)| k.is_some());
        if finer && size.len() < MIN_GROUPS {
            span /= 2.0;
            continue;
        }
        let (side, val) = fill(seed, pct, total, &size);
        if finer && under_half(val) {
            span /= 2.0;
            continue;
        }
        break (keys, size, side, val);
    };
    let mut short = None;
    if under_half(val) {
        let smallest = side
            .iter()
            .filter(|(_, s)| **s == Split::Train)
            .map(|(g, _)| (size[g], rank(seed, g), g.clone()))
            .min();
        if let Some((w, _, g)) = smallest
            && (val + w) * 2 <= total
        {
            side.insert(g, Split::Val);
            val += w;
        }
        if under_half(val) {
            short = Some(match size.len() {
                1 => ValShort::OneGroup,
                n => ValShort::BigGroups { groups: n as u32 },
            });
        }
    }
    let edge = EDGE_MS.min(span / 4.0);

    let sides = images
        .iter()
        .zip(&keys)
        .map(|(img, (g, k))| {
            let own = side[g];
            let (Some(k), Some(v), Some(t)) = (k, img.video.as_deref(), img.time_ms) else {
                return Some(own);
            };
            // A neighbour span without frames has no side and drops nothing.
            let other = |k: i64| {
                side.get(&format!("video:{v}:{k}"))
                    .is_some_and(|s| *s != own)
            };
            let start = *k as f64 * span;
            let near_prev = t - start < edge && other(k - 1);
            let near_next = start + span - t < edge && other(k + 1);
            (!near_prev && !near_next).then_some(own)
        })
        .collect();
    (sides, short)
}

/// Groups to val in rank order, skipping one that would take val past 1.25× its share, until
/// val reaches the share. Each group's side and val's size.
fn fill(
    seed: u32,
    pct: usize,
    total: usize,
    size: &HashMap<String, usize>,
) -> (HashMap<String, Split>, usize) {
    let mut order: Vec<(u64, &String)> = size.keys().map(|g| (rank(seed, g), g)).collect();
    order.sort_unstable();
    let mut val = 0;
    let mut side = HashMap::new();
    for (_, g) in order {
        let w = size[g];
        // val < share, and val + w ≤ 1.25 × share (× 400 to stay in integers).
        let go = val * 100 < total * pct && (val + w) * 400 <= total * pct * 5;
        if go {
            val += w;
        }
        side.insert(g.clone(), if go { Split::Val } else { Split::Train });
    }
    (side, val)
}

/// [`assign`] with every image counted once.
#[cfg(test)]
pub(crate) fn assign1(
    seed: u32,
    val_pct: u32,
    images: &[repository::SnapshotRow],
) -> Vec<Option<Split>> {
    assign(seed, val_pct, images, &vec![1; images.len()]).0
}

fn check(new: &NewTrainingSet) -> AppResult<()> {
    if new.name.trim().is_empty() {
        return Err(bad("name is empty"));
    }
    if !(1..=50).contains(&new.val_pct) {
        return Err(bad("val_pct must be 1..=50"));
    }
    if !(10..=90).contains(&new.bg_warn_pct) || !new.bg_warn_pct.is_multiple_of(5) {
        return Err(bad("bg_warn_pct must be 10..=90 in steps of 5"));
    }
    if new.class_ids.is_empty() {
        return Err(bad("choose at least one class"));
    }
    if let Some(b) = &new.background
        && b.auto_pct > 100
    {
        return Err(bad("background auto_pct must be 0..=100"));
    }
    if let Some(t) = &new.tile {
        check_tile(*t)?;
    }
    Ok(())
}

fn check_tile(t: TileInput) -> AppResult<()> {
    if !t.size.is_multiple_of(32) || !(320..=1280).contains(&t.size) {
        return Err(bad("tile size must be a multiple of 32 in 320..=1280"));
    }
    // Overlap at most half the tile: a 1 px stride makes about a million tiles per photo and
    // the preview would never finish.
    if !(t.size / 2..=t.size).contains(&t.stride) {
        return Err(bad("tile stride must be tile size / 2 ..= tile size px"));
    }
    Ok(())
}

fn tile_settings(t: TileInput) -> TileSettings {
    TileSettings {
        size: t.size,
        stride: t.stride,
        keep_pct: defaults::defaults().keep_pct,
        overlap_pct: None,
    }
}

/// "W×H px → N tiles" under the sheet's tiling fields (rule `tiling-v1`).
pub fn tile_count(width: u32, height: u32, tile: TileInput) -> AppResult<u32> {
    check_tile(tile)?;
    let s = tile_settings(tile);
    Ok(tiling::tiles(width, height, s.size, s.stride)?.len() as u32)
}

/// A usable image with its labels split by the chosen classes.
struct Img {
    row: repository::SnapshotRow,
    /// YOLO text of the chosen-class boxes (set numbers).
    txt: String,
    /// Boxes of other classes, all numbered 0: only where they are matters.
    other_txt: String,
    chosen: usize,
}

impl Img {
    /// Source and time order, so an even pick spreads over videos, time and import.
    fn key(&self) -> (&str, i64, i64, &str) {
        let r = &self.row;
        (
            r.video.as_deref().unwrap_or(""),
            r.time_ms.map_or(r.imported_at, |t| t as i64),
            r.imported_at,
            &r.id,
        )
    }
}

struct Plan {
    classes: Vec<ClassNo>,
    unlabeled: u32,
    images: Vec<Img>,
}

/// Classes chosen in YOLO order, and the usable images: labeled (reviewed when asked) with a
/// box of a chosen class, or reviewed without one (a Background candidate, ADR-012 decision 10).
fn classify(conn: &Connection, new: &NewTrainingSet) -> AppResult<Plan> {
    let live = repository::live_classes(conn, &new.dataset_id)?;
    if let Some(c) = new
        .class_ids
        .iter()
        .find(|c| !live.iter().any(|(id, _)| id == *c))
    {
        return Err(bad(format!("unknown class {c}")));
    }
    let classes: Vec<ClassNo> = live
        .into_iter()
        .filter(|(id, _)| new.class_ids.contains(id))
        .zip(0..)
        .map(|((class_id, name), no)| ClassNo { no, class_id, name })
        .collect();
    let numbers: HashMap<&str, u32> = classes
        .iter()
        .map(|c| (c.class_id.as_str(), c.no))
        .collect();
    let mut unlabeled = 0;
    let mut images = Vec::new();
    for row in repository::visible_images(conn, &new.dataset_id)? {
        let Some(rev) = row.rev.filter(|_| row.label_state != "none") else {
            unlabeled += 1;
            continue;
        };
        if new.reviewed_only && !row.reviewed {
            continue;
        }
        let (chosen, other): (Vec<_>, Vec<_>) = labeling::shapes_at(conn, &row.id, rev)?
            .into_iter()
            .partition(|s| numbers.contains_key(s.class_id.as_str()));
        if chosen.is_empty() && !row.reviewed {
            continue;
        }
        let zero: HashMap<&str, u32> = other.iter().map(|s| (s.class_id.as_str(), 0)).collect();
        let txt = files::label_text(&chosen, &numbers, row.width, row.height)?;
        let other_txt = files::label_text(&other, &zero, row.width, row.height)?;
        images.push(Img {
            txt,
            other_txt,
            chosen: chosen.len(),
            row,
        });
    }
    images.sort_by(|a, b| a.key().cmp(&b.key()));
    Ok(Plan {
        classes,
        unlabeled,
        images,
    })
}

/// One tile of a usable image (rule `tiling-v1` sections 3 and 5).
struct TileUnit {
    img: usize,
    idx: u32,
    tile: tiling::Tile,
    whole: bool,
    boxes: u32,
    /// A chosen-class box touched this tile but was cut away: never Background.
    cut: bool,
    other: bool,
}

fn tile_units(images: &[Img], t: TileSettings) -> AppResult<Vec<TileUnit>> {
    let mut out = Vec::new();
    for (i, img) in images.iter().enumerate() {
        let (w, h) = (img.row.width, img.row.height);
        for (idx, tile) in tiling::tiles(w, h, t.size, t.stride)?
            .into_iter()
            .enumerate()
        {
            let lines = |txt: &str, keep| tiling::tile_label(txt, w, h, tile, keep).lines().count();
            let boxes = lines(&img.txt, t.keep_pct) as u32;
            out.push(TileUnit {
                img: i,
                idx: idx as u32,
                tile,
                whole: tile.w == w && tile.h == h,
                boxes,
                // keep 0 keeps every box that overlaps the tile at all.
                cut: boxes == 0 && lines(&img.txt, 0) > 0,
                other: lines(&img.other_txt, 0) > 0,
            });
        }
    }
    Ok(out)
}

/// What goes in: per image `None` (left out), or `Some(bg)` with bg `None` for a training image,
/// "picked" or "auto"; per tile whether it is used. Counts for the preview come along.
struct Picked {
    bg: Vec<Option<Option<&'static str>>>,
    used: Vec<bool>,
    preview: Preview,
}

fn pick(plan: &Plan, new: &NewTrainingSet, units: Option<&[TileUnit]>) -> Picked {
    let bg = new.background.as_ref();
    let hand: Vec<&str> = bg.map_or(Vec::new(), |b| {
        b.picked.iter().map(String::as_str).collect()
    });
    let is_picked = |i: usize| {
        let img = &plan.images[i];
        img.chosen == 0 && hand.contains(&img.row.id.as_str())
    };
    let mut out = Picked {
        bg: vec![None; plan.images.len()],
        used: Vec::new(),
        preview: Preview::default(),
    };
    for img in &plan.images {
        if img.chosen == 0 {
            out.preview.candidates.push(Candidate {
                image_id: img.row.id.clone(),
                other: !img.other_txt.is_empty(),
            });
        }
    }
    let auto_pct = bg.filter(|b| b.auto_fill).map_or(0, |b| b.auto_pct);
    match units {
        None => {
            let mut other = Vec::new();
            let mut empty = Vec::new();
            let mut picked = 0;
            for (i, img) in plan.images.iter().enumerate() {
                if img.chosen > 0 {
                    out.bg[i] = Some(None);
                    out.preview.training += 1;
                } else if is_picked(i) {
                    out.bg[i] = Some(Some("picked"));
                    picked += 1;
                } else if img.other_txt.is_empty() {
                    empty.push(i);
                } else {
                    other.push(i);
                }
            }
            let k =
                background::target(auto_pct, out.preview.training as usize).saturating_sub(picked);
            let auto = background::fill(&other, &empty, k, new.seed);
            for &i in &auto {
                out.bg[i] = Some(Some("auto"));
            }
            out.preview.other = other.len() as u32;
            out.preview.empty = empty.len() as u32;
            out.preview.picked = picked as u32;
            out.preview.auto = auto.len() as u32;
        }
        Some(units) => {
            // ADR-012 decision 12: object tiles always, empty tiles only as Background, the
            // picked originals' tiles first (PM 16:28), cut tiles never.
            out.used = vec![false; units.len()];
            let mut other = Vec::new();
            let mut empty = Vec::new();
            let mut picked = 0;
            for (u, t) in units.iter().enumerate() {
                if t.boxes > 0 {
                    out.used[u] = true;
                    out.preview.training += 1;
                } else if t.cut || bg.is_none() {
                } else if is_picked(t.img) {
                    out.used[u] = true;
                    picked += 1;
                } else if t.other {
                    other.push(u);
                } else {
                    empty.push(u);
                }
            }
            let k =
                background::target(auto_pct, out.preview.training as usize).saturating_sub(picked);
            let auto = background::fill(&other, &empty, k, new.seed);
            for &u in &auto {
                out.used[u] = true;
            }
            for (_, t) in units.iter().enumerate().filter(|(u, _)| out.used[*u]) {
                out.bg[t.img] = Some(if plan.images[t.img].chosen > 0 {
                    None
                } else if is_picked(t.img) {
                    Some("picked")
                } else {
                    Some("auto")
                });
            }
            out.preview.other = other.len() as u32;
            out.preview.empty = empty.len() as u32;
            out.preview.picked = picked as u32;
            out.preview.auto = auto.len() as u32;
        }
    }
    out
}

/// The sheet's numbers before making a set (counted in tiles when tiled).
pub fn preview(conn: &Connection, new: &NewTrainingSet) -> AppResult<Preview> {
    if new.class_ids.is_empty() {
        return Ok(Preview::default());
    }
    if let Some(t) = new.tile {
        check_tile(t)?;
    }
    let plan = classify(conn, new)?;
    let units = match new.tile {
        Some(t) => Some(tile_units(&plan.images, tile_settings(t))?),
        None => None,
    };
    let picked = pick(&plan, new, units.as_deref());
    let (taken, sides, short) = split_taken(&plan, &picked, new, units.as_deref());
    let mut side = vec![None; plan.images.len()];
    for ((i, _), s) in taken.iter().zip(sides) {
        side[*i] = Some(s);
    }
    let mut out = picked.preview;
    out.val_short = short;
    let mut add = |s: Option<Option<Split>>| match s {
        Some(Some(Split::Train)) => out.train += 1,
        Some(Some(Split::Val)) => out.val += 1,
        Some(None) => out.dropped += 1,
        None => {}
    };
    match &units {
        None => side.iter().for_each(|s| add(*s)),
        Some(units) => units
            .iter()
            .enumerate()
            .filter(|(u, _)| picked.used[*u])
            .for_each(|(_, t)| add(side[t.img])),
    }
    Ok(out)
}

/// An image a set takes, by index, with how Background got it.
type Taken = (usize, Option<&'static str>);

/// The images a set takes and their sides, as `create` records.
fn split_taken(
    plan: &Plan,
    picked: &Picked,
    new: &NewTrainingSet,
    units: Option<&[TileUnit]>,
) -> (Vec<Taken>, Vec<Option<Split>>, Option<ValShort>) {
    let taken: Vec<Taken> = picked
        .bg
        .iter()
        .enumerate()
        .filter_map(|(i, b)| Some((i, (*b)?)))
        .collect();
    let rows: Vec<repository::SnapshotRow> = taken
        .iter()
        .map(|(i, _)| {
            let r = &plan.images[*i].row;
            repository::SnapshotRow {
                id: r.id.clone(),
                rev: r.rev,
                label_state: r.label_state.clone(),
                width: r.width,
                height: r.height,
                video: r.video.clone(),
                time_ms: r.time_ms,
                video_ms: r.video_ms,
                reviewed: r.reviewed,
                imported_at: r.imported_at,
            }
        })
        .collect();
    // ADR-015: val is counted in what goes into training, the used tiles when tiled.
    let weight: Vec<usize> = match units {
        None => vec![1; taken.len()],
        Some(units) => {
            let mut n = vec![0; plan.images.len()];
            for (u, t) in units.iter().enumerate() {
                n[t.img] += usize::from(picked.used[u]);
            }
            taken.iter().map(|(i, _)| n[*i]).collect()
        }
    };
    let (sides, short) = assign(new.seed, new.val_pct, &rows, &weight);
    (taken, sides, short)
}

/// Records a training set (ADR-012 decisions 10-13): the chosen classes' images at their current
/// revision, Background only when asked, the split, and how Background was picked. Unlabeled
/// images are left out and counted. Files come later.
pub fn create(conn: &mut Connection, new: &NewTrainingSet) -> AppResult<TrainingSet> {
    check(new)?;
    let tx = conn.transaction()?;
    let change_no =
        repository::change_no(&tx, &new.dataset_id)?.ok_or_else(|| bad("unknown dataset"))?;
    let plan = classify(&tx, new)?;
    let tile = new.tile.map(tile_settings);
    let units = match tile {
        Some(t) => Some(tile_units(&plan.images, t)?),
        None => None,
    };
    let picked = pick(&plan, new, units.as_deref());
    if picked.preview.training == 0 {
        return Err(bad("no images with the chosen classes"));
    }
    let (taken, sides, _) = split_taken(&plan, &picked, new, units.as_deref());
    // The hand-picked list as it was used: ids that are no longer candidates drop out.
    let hand: Option<Vec<String>> = new.background.as_ref().map(|_| {
        taken
            .iter()
            .filter(|(_, b)| *b == Some("picked"))
            .map(|(i, _)| plan.images[*i].row.id.clone())
            .collect()
    });
    let id = new_id();
    repository::insert_set(
        &tx,
        &id,
        new,
        tile,
        hand.as_deref(),
        change_no,
        &plan.classes,
        plan.unlabeled,
        now_ms(),
    )?;
    let mut kept = vec![false; plan.images.len()];
    for ((i, bg), side) in taken.iter().zip(sides) {
        let Some(split) = side else { continue };
        let img = &plan.images[*i].row;
        let rev = img.rev.expect("classified");
        repository::insert_image(
            &tx,
            &id,
            &img.id,
            rev,
            &img.label_state,
            split.as_str(),
            *bg,
        )?;
        kept[*i] = true;
    }
    for (u, t) in units.iter().flatten().enumerate() {
        if kept[t.img] {
            let id_img = &plan.images[t.img].row.id;
            let used = picked.used[u];
            repository::insert_tile(
                &tx, &id, id_img, t.idx, &t.tile, t.whole, t.boxes, used, t.cut,
            )?;
        }
    }
    tx.commit()?;
    repository::get(conn, &id)?.ok_or_else(|| bad("training set vanished"))
}

/// The snapshot as the read-only result view shows it: train and val lists, each image with its
/// boxes and used tiles as written to the folder (same text as `files::prepare`).
pub fn items(conn: &Connection, set_id: &str) -> AppResult<Vec<SetImageItem>> {
    let set = repository::get(conn, set_id)?.ok_or_else(|| bad("unknown training set"))?;
    let numbers: HashMap<&str, u32> = set
        .classes
        .iter()
        .map(|c| (c.class_id.as_str(), c.no))
        .collect();
    let mut tiles: HashMap<String, Vec<repository::TileRow>> = HashMap::new();
    for t in repository::tile_rows(conn, set_id)?
        .into_iter()
        .filter(|t| t.used)
    {
        tiles.entry(t.image_id.clone()).or_default().push(t);
    }
    let mut items = repository::set_items(conn, set_id, set.tile.is_some())?;
    // Both lists are in image order, one row per image.
    for (item, r) in items.iter_mut().zip(repository::build_rows(conn, set_id)?) {
        let ext = files::ext_of(&r.file);
        let shapes = labeling::shapes_at(conn, &r.image_id, r.rev)?;
        let label = files::label_text(&shapes, &numbers, r.width, r.height)?;
        item.boxes = boxes_of(&label, &set.classes);
        item.class_ids = item.boxes.iter().map(|b| b.class_id.clone()).collect();
        (item.width, item.height) = (r.width, r.height);
        item.file = match (set.tile, r.split.as_str()) {
            (None, split) => Some(format!("images/{split}/{}.{ext}", r.image_id)),
            (Some(_), "val") => Some(format!("images/{}/{}.{ext}", files::FULL_VAL, r.image_id)),
            (Some(_), _) => None,
        };
        item.tile_list = set.tile.map(|t| {
            tiles
                .remove(&r.image_id)
                .unwrap_or_default()
                .into_iter()
                .map(|u| SetTile {
                    idx: u.idx,
                    x: u.tile.x,
                    y: u.tile.y,
                    w: u.tile.w,
                    h: u.tile.h,
                    file: format!(
                        "images/{}/{}_{}.{}",
                        r.split,
                        r.image_id,
                        u.idx,
                        if u.whole { ext.as_str() } else { "png" }
                    ),
                    boxes: boxes_of(
                        &tiling::tile_label(&label, r.width, r.height, u.tile, t.keep_pct),
                        &set.classes,
                    ),
                })
                .collect()
        });
    }
    Ok(items)
}

/// YOLO lines back to boxes with their class ids (top-left corner, 0..1).
fn boxes_of(txt: &str, classes: &[ClassNo]) -> Vec<SetBox> {
    txt.lines()
        .filter_map(|l| {
            let v: Vec<f64> = l
                .split_whitespace()
                .filter_map(|s| s.parse().ok())
                .collect();
            let [no, cx, cy, w, h] = v[..] else {
                return None;
            };
            let c = classes.iter().find(|c| f64::from(c.no) == no)?;
            Some(SetBox {
                class_id: c.class_id.clone(),
                x: cx - w / 2.0,
                y: cy - h / 2.0,
                w,
                h,
            })
        })
        .collect()
}

fn tile_counts(conn: &Connection, set_id: &str) -> AppResult<[TileCounts; 2]> {
    let mut c = [TileCounts::default(), TileCounts::default()];
    for r in repository::tile_rows(conn, set_id)? {
        let side = &mut c[usize::from(r.split == "val")];
        match (r.used, r.boxes) {
            (false, _) if r.cut => side.cut += 1,
            (false, _) => side.dropped += 1,
            (true, 0) => {
                side.used += 1;
                side.empty += 1;
            }
            (true, _) => side.used += 1,
        }
    }
    Ok(c)
}

/// Tests made before ADR-012: every live class, and the negative images picked by hand as
/// Background (no auto fill).
#[cfg(test)]
pub(crate) fn like_before(
    conn: &Connection,
    dataset_id: &str,
    name: &str,
    seed: u32,
    val_pct: u32,
    tile: Option<TileInput>,
) -> NewTrainingSet {
    let ids = |sql: &str| -> Vec<String> {
        conn.prepare(sql)
            .unwrap()
            .query_map([dataset_id], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    NewTrainingSet {
        name: name.into(),
        dataset_id: dataset_id.into(),
        seed,
        val_pct,
        class_ids: ids("SELECT id FROM classes WHERE dataset_id = ?1 AND deleted_at IS NULL"),
        background: Some(model::Background {
            picked: ids("SELECT id FROM images WHERE dataset_id = ?1 AND label_state = 'negative'"),
            auto_fill: false,
            auto_pct: 0,
        }),
        tile,
        bg_warn_pct: 50,
        reviewed_only: true,
    }
}

/// Counts on originals and the warnings the split screen shows.
pub fn summary(conn: &Connection, set_id: &str) -> AppResult<Summary> {
    let set = repository::get(conn, set_id)?.ok_or_else(|| bad("unknown training set"))?;
    let mut train = SideCounts::default();
    let mut val = SideCounts::default();
    let mut per_class: HashMap<&str, [u32; 4]> = HashMap::new(); // train/val boxes, train/val images
    let images = repository::set_images(conn, &set.id)?;
    for img in &images {
        let is_val = img.split == "val";
        let side = if is_val { &mut val } else { &mut train };
        side.images += 1;
        // Boxes of classes outside the set are not written (ADR-012 decision 10).
        let class_ids: Vec<&String> = img
            .class_ids
            .iter()
            .filter(|c| set.classes.iter().any(|k| k.class_id == **c))
            .collect();
        if class_ids.is_empty() {
            side.background += 1;
        } else {
            side.with_boxes += 1;
        }
        side.boxes += class_ids.len() as u32;
        let mut seen: Vec<&str> = Vec::new();
        for c in class_ids {
            let e = per_class.entry(c.as_str()).or_default();
            e[usize::from(is_val)] += 1;
            if !seen.contains(&c.as_str()) {
                seen.push(c);
                e[2 + usize::from(is_val)] += 1;
            }
        }
    }
    let classes: Vec<ClassCount> = set
        .classes
        .iter()
        .map(|c| {
            let [tb, vb, ti, vi] = per_class
                .get(c.class_id.as_str())
                .copied()
                .unwrap_or_default();
            ClassCount {
                no: c.no,
                class_id: c.class_id.clone(),
                name: c.name.clone(),
                train_boxes: tb,
                val_boxes: vb,
                train_images: ti,
                val_images: vi,
            }
        })
        .collect();

    let mut warnings = Vec::new();
    if train.boxes == 0 {
        warnings.push(Warning::NoTrainBoxes);
    }
    if val.images == 0 {
        warnings.push(Warning::ValEmpty);
    } else {
        for c in &classes {
            if c.train_boxes > 0 && c.val_boxes == 0 {
                warnings.push(Warning::ClassMissingInVal {
                    class_id: c.class_id.clone(),
                });
            }
        }
    }
    for (split, side) in [(Split::Train, &train), (Split::Val, &val)] {
        // Background share on originals = background / images; integer compare, no rounding.
        if side.images > 0 && side.background * 100 > set.bg_warn_pct * side.images {
            let pct = side.background * 100 / side.images;
            warnings.push(Warning::BackgroundHigh { split, pct });
        }
    }
    let tiles = match set.tile {
        Some(_) => Some(tile_counts(conn, &set.id)?),
        None => None,
    };
    if let Some(t) = &tiles {
        for (split, side) in [(Split::Train, &t[0]), (Split::Val, &t[1])] {
            if side.used > 0 && side.empty * 100 > set.bg_warn_pct * side.used {
                let pct = side.empty * 100 / side.used;
                warnings.push(Warning::TileBackgroundHigh { split, pct });
            }
        }
    }
    let [train_tiles, val_tiles] = tiles.map_or([None, None], |[a, b]| [Some(a), Some(b)]);
    Ok(Summary {
        train,
        val,
        classes,
        train_tiles,
        val_tiles,
        excluded_unlabeled: set.excluded_unlabeled,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset;
    use crate::domain::labeling::{self, Geom, Shape};
    use crate::shared::db;
    use model::{TileInput, TileSettings};

    struct Env {
        conn: Connection,
        ds: String,
        car: String,
        bus: String,
    }

    fn list_row(e: &Env, id: &str) -> manage::SetItem {
        manage::list(&e.conn, std::path::Path::new("/nonexistent"))
            .unwrap()
            .into_iter()
            .find(|i| i.set.id == id)
            .unwrap()
    }

    /// Deletes images (their files are not on disk here, so only rows go).
    fn gone(e: &mut Env, ids: &[String]) {
        let root = tempfile::tempdir().unwrap();
        dataset::delete::delete(
            &mut e.conn,
            &root.path().canonicalize().unwrap(),
            &e.ds,
            ids,
        )
        .unwrap();
    }

    fn env() -> Env {
        let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        let ds = dataset::create(&conn, "d").unwrap().id;
        let car = labeling::create_class(&conn, &ds, "car").unwrap().id;
        let bus = labeling::create_class(&conn, &ds, "bus").unwrap().id;
        Env { conn, ds, car, bus }
    }

    fn add_image(e: &Env, id: &str) {
        e.conn
            .execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                     bytes, imported_at, source)
                 VALUES (?1, ?2, 'f', 'n', 'png', 100, 50, 1, 0, 'files')",
                [id, &e.ds],
            )
            .unwrap();
    }

    fn label(e: &mut Env, id: &str, classes: &[&str]) {
        let shapes: Vec<Shape> = classes
            .iter()
            .map(|c| Shape {
                class_id: (*c).into(),
                geom: Geom::Box {
                    x: 1.0,
                    y: 1.0,
                    w: 5.0,
                    h: 5.0,
                },
            })
            .collect();
        labeling::save(&mut e.conn, id, None, &shapes, false).unwrap();
    }

    fn negative(e: &mut Env, id: &str) {
        labeling::save(&mut e.conn, id, None, &[], true).unwrap();
    }

    fn new(e: &Env, seed: u32) -> NewTrainingSet {
        like_before(&e.conn, &e.ds, "set", seed, 20, None)
    }

    fn splits(conn: &Connection, set: &str) -> Vec<(String, String)> {
        conn.prepare("SELECT image_id, split FROM training_set_images WHERE set_id = ?1 ORDER BY 1")
            .unwrap()
            .query_map([set], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    /// 40 labeled images img00..img39.
    fn many(e: &mut Env, from: usize, to: usize) {
        let car = e.car.clone();
        for i in from..to {
            let id = format!("img{i:02}");
            add_image(e, &id);
            label(e, &id, &[&car]);
        }
    }

    fn frame(id: &str, video: &str, t: f64, video_ms: f64) -> repository::SnapshotRow {
        repository::SnapshotRow {
            id: id.into(),
            rev: Some(1),
            label_state: "labeled".into(),
            width: 10,
            height: 10,
            video: Some(video.into()),
            time_ms: Some(t),
            video_ms: Some(video_ms),
            reviewed: true,
            imported_at: 0,
        }
    }

    #[test]
    fn many_videos_split_whole_videos() {
        // 15 videos × 20% = 3: every frame of a video goes one way, nothing dropped, and the
        // 3 videos first in rank order fill the 20 %.
        let rows: Vec<_> = (0..15)
            .flat_map(|v| {
                (0..100).map(move |f| {
                    frame(
                        &format!("{v}-{f}"),
                        &format!("v{v}"),
                        f as f64 * 1000.0,
                        100_000.0,
                    )
                })
            })
            .collect();
        let sides = assign1(7, 20, &rows);
        let mut by_rank: Vec<_> = (0..15)
            .map(|v| (rank(7, &format!("video:v{v}")), v))
            .collect();
        by_rank.sort();
        let val: Vec<_> = by_rank[..3].iter().map(|(_, v)| format!("v{v}")).collect();
        for (row, side) in rows.iter().zip(&sides) {
            let v = row.video.as_ref().unwrap();
            let want = if val.contains(v) {
                Split::Val
            } else {
                Split::Train
            };
            assert_eq!(*side, Some(want), "{v}");
        }
    }

    /// Plain images split as `create` would: (train ids, val ids).
    fn sides(seed: u32, val_pct: u32, ids: &[&str]) -> (Vec<String>, Vec<String>) {
        let rows: Vec<_> = ids
            .iter()
            .map(|id| {
                let mut r = frame(id, "v", 0.0, 0.0);
                (r.video, r.time_ms) = (None, None);
                r
            })
            .collect();
        let (mut tr, mut va) = (vec![], vec![]);
        for (id, s) in ids.iter().zip(assign1(seed, val_pct, &rows)) {
            match s.unwrap() {
                Split::Train => tr.push(id.to_string()),
                Split::Val => va.push(id.to_string()),
            }
        }
        (tr, va)
    }

    fn counts(sides: &[Option<Split>]) -> (usize, usize, usize) {
        let n = |s| sides.iter().filter(|x| **x == s).count();
        (n(Some(Split::Train)), n(Some(Split::Val)), n(None))
    }

    #[test]
    fn few_videos_split_30s_spans_and_drop_frames_at_mixed_edges() {
        // 14 videos × 20% < 3: spans of 30 s. One 10-minute video, a frame every 100 ms.
        let rows: Vec<_> = (0..6000)
            .map(|f| frame(&f.to_string(), "v", f as f64 * 100.0, 600_000.0))
            .collect();
        let sides = assign1(3, 20, &rows);
        let k_of = |i: usize| i / 300;
        // Every kept frame of a span goes the same way.
        let mut span_side = [None; 20];
        for (i, s) in sides.iter().enumerate() {
            if let Some(s) = s {
                assert!(
                    span_side[k_of(i)].is_none_or(|x| x == *s),
                    "span {}",
                    k_of(i)
                );
                span_side[k_of(i)] = Some(*s);
            }
        }
        // 4 spans of 20 are val: 20 %.
        assert_eq!(
            span_side.iter().filter(|s| **s == Some(Split::Val)).count(),
            4
        );
        // Dropped frames sit within 1 s of an edge between spans that went different ways.
        let (_, _, dropped) = counts(&sides);
        assert!(dropped > 0);
        for (i, s) in sides.iter().enumerate() {
            if s.is_none() {
                let (k, at) = (k_of(i), i % 300);
                let edge = if at < 10 {
                    k - 1
                } else {
                    assert!(at >= 290);
                    k + 1
                };
                assert_ne!(span_side[k], span_side[edge], "frame {i}");
            }
        }
        // Images that are not frames keep their own group; one group alone stays train.
        let mut img = frame("solo", "v", 0.0, 0.0);
        (img.video, img.time_ms) = (None, None);
        assert_eq!(assign1(3, 20, &[img]), [Some(Split::Train)]);
    }

    #[test]
    fn one_video_with_hashes_all_over_20_still_gets_val() {
        // The reported set (H7): 170 frames of one video, 24–255 s, 9 spans of 30 s whose
        // ranks mod 100 were all ≥ 20 at seed 0, so the threshold rule put none in val.
        let rows: Vec<_> = (0..170)
            .map(|f| frame(&f.to_string(), "v", 24_000.0 + f as f64 * 1366.0, 300_000.0))
            .collect();
        let spans: std::collections::HashSet<_> = rows
            .iter()
            .map(|r| (r.time_ms.unwrap() / SPAN_MS) as i64)
            .collect();
        let (train, val, dropped) = counts(&assign1(0, 20, &rows));
        assert!(spans.len() >= MIN_GROUPS, "30 s spans, not halved");
        assert_eq!(train + val + dropped, 170);
        assert!(
            (25..=43).contains(&val),
            "val {val} near 20 % of 170, ≤ 1.25×"
        );
        assert!(train > 100);
    }

    #[test]
    fn a_short_video_is_cut_into_smaller_spans() {
        // 10 s at 10 fps: one 30 s span; halved down to 1.875 s spans (6 groups) so val is not empty.
        let rows: Vec<_> = (0..100)
            .map(|f| frame(&f.to_string(), "v", f as f64 * 100.0, 10_000.0))
            .collect();
        for seed in 0..20 {
            let (train, val, _) = counts(&assign1(seed, 20, &rows));
            assert!(val > 0 && train > 0, "seed {seed}: train {train} val {val}");
        }
    }

    fn plain(id: &str) -> repository::SnapshotRow {
        let mut r = frame(id, "v", 0.0, 0.0);
        (r.video, r.time_ms) = (None, None);
        r
    }

    /// val's share of the weight, in %.
    fn val_pct(sides: &[Option<Split>], weight: &[usize]) -> f64 {
        let w = |s| -> usize {
            sides
                .iter()
                .zip(weight)
                .filter(|(x, _)| **x == s)
                .map(|(_, w)| w)
                .sum()
        };
        let (v, all) = (w(Some(Split::Val)), weight.iter().sum::<usize>());
        v as f64 * 100.0 / all as f64
    }

    #[test]
    fn a_big_group_does_not_take_val() {
        // ADR-015 decision 1 (18:22): a group that would put val over 1.25 × its share is
        // skipped. Every case at 20 %, seeds 0..20; the shares are in the H7b report.
        for seed in 0..20 {
            // 15 videos, one holding 90 % of the frames (900 of 998).
            let rows: Vec<_> = (0..15)
                .flat_map(|v| {
                    let n = if v == 0 { 900 } else { 7 };
                    (0..n).map(move |f| {
                        frame(
                            &format!("{v}-{f}"),
                            &format!("v{v}"),
                            f as f64 * 1000.0,
                            1e6,
                        )
                    })
                })
                .collect();
            let one = vec![1; rows.len()];
            let (sides, short) = assign(seed, 20, &rows, &one);
            assert!(
                rows.iter()
                    .zip(&sides)
                    .all(|(r, s)| r.video.as_deref() != Some("v0") || *s == Some(Split::Train))
            );
            let p = val_pct(&sides, &one);
            // The 14 small videos hold 9.8 % < half of 20 %, and the big one would pass half.
            assert!(
                p <= 25.0 && short == Some(ValShort::BigGroups { groups: 15 }),
                "{p}"
            );

            // One video: 150 frames in its first 30 s span, then 5 spans of 4 frames.
            let rows: Vec<_> = (0..150)
                .map(|f| f as f64 * 190.0)
                .chain((1..=5).flat_map(|k| {
                    (0..4).map(move |f| k as f64 * 30_000.0 + 10_000.0 + f as f64 * 2_000.0)
                }))
                .enumerate()
                .map(|(i, t)| frame(&i.to_string(), "v", t, 180_000.0))
                .collect();
            let one = vec![1; rows.len()];
            let (sides, _) = assign(seed, 20, &rows, &one);
            let p = val_pct(&sides, &one);
            assert!(p > 0.0 && p <= 25.0, "seed {seed}: {p}");

            // Tiled originals: one with 100 tiles, nine with 4.
            let rows: Vec<_> = (0..10).map(|i| plain(&format!("o{i}"))).collect();
            let w: Vec<usize> = (0..10).map(|i| if i == 0 { 100 } else { 4 }).collect();
            let (sides, short) = assign(seed, 20, &rows, &w);
            assert_eq!(sides[0], Some(Split::Train));
            let p = val_pct(&sides, &w);
            // 136 tiles, share 27.2: nine 4-tile originals give up to 32 (≤ 34 = 1.25×).
            assert!(
                (20.0..=25.0).contains(&p) && short.is_none(),
                "seed {seed}: {p}"
            );
        }
    }

    #[test]
    fn val_short_says_why() {
        let rows: Vec<_> = (0..3).map(|i| plain(&format!("i{i}"))).collect();
        // Two groups, two images: the smaller goes so val is not empty (1 of 2 is not over half).
        assert_eq!(assign(0, 20, &rows[..2], &[1, 1]).1, None);
        assert_eq!(counts(&assign(0, 20, &rows[..2], &[1, 1]).0), (1, 1, 0));
        // One group: nothing to split.
        let (sides, short) = assign(0, 20, &rows[..1], &[5]);
        assert_eq!(
            (sides, short),
            (vec![Some(Split::Train)], Some(ValShort::OneGroup))
        );
        // Tiles 10, 10, 1 at 20 %: the 1 fits, a 10 would put 11 of 21 in val.
        let (sides, short) = assign(0, 20, &rows, &[10, 10, 1]);
        assert_eq!(sides[2], Some(Split::Val));
        assert_eq!(short, Some(ValShort::BigGroups { groups: 3 }));
        // Tiles 10, 10 at 20 %: none fits, the smaller is half and goes.
        let (_, short) = assign(0, 20, &rows[..2], &[10, 10]);
        assert_eq!(short, None);
    }

    #[test]
    fn val_fills_to_the_share_in_rank_order() {
        let ids: Vec<String> = (0..100).map(|i| format!("i{i}")).collect();
        let rows: Vec<_> = ids
            .iter()
            .map(|id| {
                let mut r = frame(id, "v", 0.0, 0.0);
                (r.video, r.time_ms) = (None, None);
                r
            })
            .collect();
        for pct in [1, 5, 20, 50] {
            let (train, val, _) = counts(&assign1(9, pct, &rows));
            assert_eq!((train, val), (100 - pct as usize, pct as usize));
        }
        // Two images at 50 %: one each; at 1 %: one still goes to val.
        let two = &rows[..2];
        assert_eq!(counts(&assign1(9, 50, two)), (1, 1, 0));
        assert_eq!(counts(&assign1(9, 1, two)), (1, 1, 0));
    }

    #[test]
    fn same_seed_same_split_and_adding_images_keeps_the_share() {
        let mut e = env();
        many(&mut e, 0, 40);
        let a = {
            let n = new(&e, 7);
            create(&mut e.conn, &n)
        }
        .unwrap();
        let b = {
            let n = new(&e, 7);
            create(&mut e.conn, &n)
        }
        .unwrap();
        let first = splits(&e.conn, &a.id);
        assert_eq!(first, splits(&e.conn, &b.id));
        let vals = |s: &[(String, String)]| s.iter().filter(|(_, s)| s == "val").count();
        assert_eq!(vals(&first), 8, "20 % of 40");

        // ADR-015 decision 4: a new set over more data may move some; the share holds.
        many(&mut e, 40, 80);
        let c = {
            let n = new(&e, 7);
            create(&mut e.conn, &n)
        }
        .unwrap();
        let later = splits(&e.conn, &c.id);
        assert_eq!(later.len(), 80);
        assert_eq!(vals(&later), 16);
        // The first set did not change.
        assert_eq!(splits(&e.conn, &a.id), first);

        let d = {
            let n = new(&e, 8);
            create(&mut e.conn, &n)
        }
        .unwrap();
        assert_ne!(
            splits(&e.conn, &d.id),
            later,
            "another seed splits differently"
        );
    }

    #[test]
    fn unlabeled_and_deleted_images_are_left_out_and_counted() {
        let mut e = env();
        let car = e.car.clone();
        for id in ["a", "b", "c", "d"] {
            add_image(&e, id);
        }
        label(&mut e, "a", &[&car]);
        negative(&mut e, "b");
        label(&mut e, "d", &[&car]);
        gone(&mut e, &["d".into()]);
        let set = {
            let n = new(&e, 0);
            create(&mut e.conn, &n)
        }
        .unwrap();
        let ids: Vec<String> = splits(&e.conn, &set.id)
            .into_iter()
            .map(|(i, _)| i)
            .collect();
        assert_eq!(ids, ["a", "b"]);
        assert_eq!(set.excluded_unlabeled, 1); // c; d is deleted, not unlabeled
        assert_eq!(summary(&e.conn, &set.id).unwrap().excluded_unlabeled, 1);
    }

    #[test]
    fn reviewed_only_leaves_unreviewed_images_out() {
        let mut e = env();
        let car = e.car.clone();
        for id in ["a", "b", "c"] {
            add_image(&e, id);
            label(&mut e, id, &[&car]);
        }
        labeling::set_reviewed(&mut e.conn, &e.ds, &["b".into()], false).unwrap();
        let set = {
            let n = new(&e, 0);
            create(&mut e.conn, &n)
        }
        .unwrap();
        let ids: Vec<String> = splits(&e.conn, &set.id)
            .into_iter()
            .map(|(i, _)| i)
            .collect();
        assert_eq!(ids, ["a", "c"]);
        assert!(set.reviewed_only);
        assert_eq!(set.excluded_unlabeled, 0);

        let all = NewTrainingSet {
            reviewed_only: false,
            ..new(&e, 0)
        };
        let set = create(&mut e.conn, &all).unwrap();
        assert_eq!(splits(&e.conn, &set.id).len(), 3);
        assert!(!set.reviewed_only);

        // Nothing reviewed: refused, like a dataset without labels.
        let ids: Vec<String> = ["a", "c"].map(String::from).into();
        labeling::set_reviewed(&mut e.conn, &e.ds, &ids, false).unwrap();
        assert!(
            {
                let n = new(&e, 0);
                create(&mut e.conn, &n)
            }
            .is_err()
        );
    }

    #[test]
    fn snapshot_keeps_the_revision_it_saw() {
        let mut e = env();
        let car = e.car.clone();
        add_image(&e, "a");
        label(&mut e, "a", &[&car]);
        let set = {
            let n = new(&e, 0);
            create(&mut e.conn, &n)
        }
        .unwrap();
        labeling::save(&mut e.conn, "a", Some(1), &[], true).unwrap(); // now negative
        let s = summary(&e.conn, &set.id).unwrap();
        assert_eq!(s.train.boxes + s.val.boxes, 1);
        assert_eq!(s.train.background + s.val.background, 0);
    }

    #[test]
    fn class_numbers_rule_version_and_change_no_are_recorded() {
        let mut e = env();
        let car = e.car.clone();
        add_image(&e, "a");
        label(&mut e, "a", &[&car]);
        let mut n = new(&e, 0);
        n.tile = Some(TileInput {
            size: 640,
            stride: 500,
        });
        let set = create(&mut e.conn, &n).unwrap();
        assert_eq!(
            set.classes
                .iter()
                .map(|c| (c.no, c.name.as_str()))
                .collect::<Vec<_>>(),
            [(0, "car"), (1, "bus")]
        );
        assert_eq!(set.tile_rule.as_deref(), Some("tiling-v1"));
        assert_eq!(
            set.tile,
            Some(TileSettings {
                size: 640,
                stride: 500,
                keep_pct: 10,
                overlap_pct: None
            })
        );
        assert_eq!(set.bg_warn_pct, 50);
        assert_eq!(set.files, "none");
        let change_no: i64 = e
            .conn
            .query_row("SELECT change_no FROM datasets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(set.dataset_change_no, change_no);

        let plain = {
            let n = new(&e, 0);
            create(&mut e.conn, &n)
        }
        .unwrap();
        assert_eq!((plain.tile, plain.tile_rule), (None, None));
    }

    #[test]
    fn counts_and_warnings() {
        let mut e = env();
        let (car, bus) = (e.car.clone(), e.bus.clone());
        // Six images at 30 %: the two first in rank order go to val (at 20 % a second would
        // pass 1.25 × the 1.2-image share).
        let (tr, va) = sides(0, 30, &["i0", "i1", "i2", "i3", "i4", "i5"]);
        assert_eq!((tr.len(), va.len()), (4, 2));
        for id in tr.iter().chain(&va) {
            add_image(&e, id);
        }
        // train: 1 image car+car+bus, 3 negatives; val: 1 car, 1 car.
        label(&mut e, &tr[0], &[&car, &car, &bus]);
        for id in &tr[1..] {
            negative(&mut e, id);
        }
        label(&mut e, &va[0], &[&car]);
        label(&mut e, &va[1], &[&car]);
        let set = {
            let n = like_before(&e.conn, &e.ds, "set", 0, 30, None);
            create(&mut e.conn, &n)
        }
        .unwrap();
        let s = summary(&e.conn, &set.id).unwrap();
        assert_eq!(
            s.train,
            SideCounts {
                images: 4,
                with_boxes: 1,
                background: 3,
                boxes: 3
            }
        );
        assert_eq!(
            s.val,
            SideCounts {
                images: 2,
                with_boxes: 2,
                background: 0,
                boxes: 2
            }
        );
        assert_eq!(
            (
                s.classes[0].train_boxes,
                s.classes[0].train_images,
                s.classes[0].val_boxes
            ),
            (2, 1, 2)
        );
        assert_eq!((s.classes[1].train_boxes, s.classes[1].val_boxes), (1, 0));
        assert_eq!(
            s.warnings,
            [
                Warning::ClassMissingInVal {
                    class_id: bus.clone()
                },
                Warning::BackgroundHigh {
                    split: Split::Train,
                    pct: 75
                },
            ]
        );
    }

    #[test]
    fn no_train_boxes_and_empty_val_are_pointed_out() {
        let mut e = env();
        let car = e.car.clone();
        // Two images at 20 %: the first in rank order goes to val, the other stays in train.
        let (tr, va) = sides(0, 20, &["n0", "n1"]);
        let (tr, va) = (tr[0].clone(), va[0].clone());
        // The only car image lands in val; the picked empty one in train.
        add_image(&e, &tr);
        negative(&mut e, &tr);
        add_image(&e, &va);
        label(&mut e, &va, &[&car]);
        let mut n = new(&e, 0);
        n.bg_warn_pct = 90;
        let set = create(&mut e.conn, &n).unwrap();
        let w = summary(&e.conn, &set.id).unwrap().warnings;
        assert_eq!(
            w,
            [
                Warning::NoTrainBoxes,
                Warning::BackgroundHigh {
                    split: Split::Train,
                    pct: 100
                }
            ]
        );
        // Only empty images: refused, nothing to learn.
        gone(&mut e, std::slice::from_ref(&va));
        assert!(
            {
                let n = new(&e, 0);
                create(&mut e.conn, &n)
            }
            .is_err()
        );
        // One image alone: train only, val empty (ADR-015 decision 3).
        gone(&mut e, std::slice::from_ref(&tr));
        add_image(&e, "m0");
        label(&mut e, "m0", &[&car]);
        let set = {
            let n = new(&e, 0);
            create(&mut e.conn, &n).unwrap()
        };
        let w = summary(&e.conn, &set.id).unwrap().warnings;
        assert!(w.contains(&Warning::ValEmpty), "{w:?}");
    }

    #[test]
    fn bad_settings_and_empty_snapshots_are_refused() {
        let mut e = env();
        add_image(&e, "a");
        assert!(
            {
                let n = new(&e, 0);
                create(&mut e.conn, &n)
            }
            .is_err(),
            "only unlabeled images"
        );
        let car = e.car.clone();
        label(&mut e, "a", &[&car]);
        let tile = |size, stride| Some(TileInput { size, stride });
        let bg = |auto_pct| {
            Some(model::Background {
                picked: vec![],
                auto_fill: true,
                auto_pct,
            })
        };
        for broken in [
            NewTrainingSet {
                name: " ".into(),
                ..new(&e, 0)
            },
            NewTrainingSet {
                val_pct: 0,
                ..new(&e, 0)
            },
            NewTrainingSet {
                val_pct: 51,
                ..new(&e, 0)
            },
            NewTrainingSet {
                bg_warn_pct: 95,
                ..new(&e, 0)
            },
            NewTrainingSet {
                bg_warn_pct: 52,
                ..new(&e, 0)
            },
            NewTrainingSet {
                tile: tile(600, 480),
                ..new(&e, 0)
            },
            NewTrainingSet {
                tile: tile(1312, 1024),
                ..new(&e, 0)
            },
            NewTrainingSet {
                tile: tile(640, 0),
                ..new(&e, 0)
            },
            NewTrainingSet {
                background: bg(101),
                ..new(&e, 0)
            },
            NewTrainingSet {
                class_ids: vec![],
                ..new(&e, 0)
            },
            NewTrainingSet {
                class_ids: vec!["nope".into()],
                ..new(&e, 0)
            },
            NewTrainingSet {
                class_ids: vec![e.bus.clone()],
                ..new(&e, 0)
            },
            NewTrainingSet {
                dataset_id: "nope".into(),
                ..new(&e, 0)
            },
        ] {
            assert!(
                matches!(create(&mut e.conn, &broken), Err(AppError::InvalidInput(_))),
                "{broken:?}"
            );
        }
        let count: i64 = e
            .conn
            .query_row("SELECT count(*) FROM training_sets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    fn sized(e: &Env, id: &str, w: u32, h: u32) {
        add_image(e, id);
        e.conn
            .execute(
                "UPDATE images SET width = ?2, height = ?3 WHERE id = ?1",
                rusqlite::params![id, w, h],
            )
            .unwrap();
    }

    fn boxed(e: &mut Env, id: &str, class: &str, x: f64, y: f64, w: f64, h: f64) {
        let s = Shape {
            class_id: class.into(),
            geom: Geom::Box { x, y, w, h },
        };
        labeling::save(&mut e.conn, id, None, &[s], false).unwrap();
    }

    fn bg(picked: &[&str], auto_fill: bool, auto_pct: u32) -> Option<model::Background> {
        Some(model::Background {
            picked: picked.iter().map(|p| (*p).to_string()).collect(),
            auto_fill,
            auto_pct,
        })
    }

    /// 40 car images, 10 empty (reviewed, no boxes) and 10 with a bus only.
    fn mixed(e: &mut Env) {
        let (car, bus) = (e.car.clone(), e.bus.clone());
        for i in 0..40 {
            let id = format!("c{i:02}");
            add_image(e, &id);
            label(e, &id, &[&car, &bus]);
        }
        for i in 0..10 {
            let (em, bu) = (format!("e{i}"), format!("b{i}"));
            add_image(e, &em);
            negative(e, &em);
            add_image(e, &bu);
            label(e, &bu, &[&bus]);
        }
    }

    fn car_only(e: &Env, background: Option<model::Background>) -> NewTrainingSet {
        NewTrainingSet {
            class_ids: vec![e.car.clone()],
            background,
            ..new(e, 5)
        }
    }

    #[test]
    fn items_carry_boxes_and_files_as_written() {
        let mut e = env();
        mixed(&mut e);
        let n = car_only(&e, None);
        let set = create(&mut e.conn, &n).unwrap();
        let all = items(&e.conn, &set.id).unwrap();
        let c = all.iter().find(|i| i.image_id == "c00").unwrap();
        let side = if c.split == Split::Val {
            "val"
        } else {
            "train"
        };
        // The bus box is not in a car-only set; the car box is at (1,1) 5×5 on a 100×50 image.
        assert_eq!(
            c.file.as_deref(),
            Some(format!("images/{side}/c00.png").as_str())
        );
        assert_eq!((c.width, c.height, c.tile_list.is_none()), (100, 50, true));
        assert_eq!(c.boxes.len(), 1);
        let b = &c.boxes[0];
        assert_eq!(b.class_id, e.car);
        assert!((b.x - 0.01).abs() < 1e-6 && (b.y - 0.02).abs() < 1e-6);
        assert!((b.w - 0.05).abs() < 1e-6 && (b.h - 0.1).abs() < 1e-6);
        assert_eq!(c.class_ids, vec![e.car.clone()]);
    }

    /// `VC_WS_COPY=<copy of a real workspace> VC_DUMP=<out.json> cargo test real_training_numbers
    /// -- --ignored --nocapture`: makes four sets on the copy (plain, tiled, tiled with
    /// Background, plain with Background), checks what Rust hands the screen against counts taken
    /// straight from the tables, and writes the command answers for the screen harness.
    #[test]
    #[ignore]
    fn real_training_numbers() {
        use serde_json::{Value, json};
        let dir = std::path::PathBuf::from(std::env::var("VC_WS_COPY").unwrap());
        let ws = crate::domain::workspace::open_existing(&dir).unwrap();
        let mut conn = ws.conn.lock().unwrap();
        let ds: String = conn
            .query_row(
                "SELECT value FROM workspace WHERE key = 'dataset_id'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let class_ids: Vec<String> = labeling::classes(&conn, &ds)
            .unwrap()
            .into_iter()
            .map(|c| c.id)
            .collect();
        let tile = TileInput {
            size: 640,
            stride: 512,
        };
        let auto = |pct| {
            Some(model::Background {
                picked: Vec::new(),
                auto_fill: true,
                auto_pct: pct,
            })
        };
        let configs = [
            ("p10c plain", None, None),
            ("p10c tile", Some(tile), None),
            ("p10c tile bg30", Some(tile), auto(30)),
            ("p10c plain bg30", None, auto(30)),
        ];
        let mut previews = Vec::new();
        for (name, tile, background) in configs {
            let n = NewTrainingSet {
                name: name.into(),
                dataset_id: ds.clone(),
                seed: 4821,
                val_pct: 20,
                class_ids: class_ids.clone(),
                background,
                tile,
                bg_warn_pct: 50,
                reviewed_only: true,
            };
            let pv = preview(&conn, &n).unwrap();
            let set = create(&mut conn, &n).unwrap();
            let s = summary(&conn, &set.id).unwrap();
            // The sheet's numbers are the made set's numbers.
            if let (Some(t), Some(v)) = (&s.train_tiles, &s.val_tiles) {
                assert_eq!(pv.training + pv.picked + pv.auto, t.used + v.used, "{name}");
                assert_eq!(pv.picked + pv.auto, t.empty + v.empty, "{name}");
            } else {
                assert_eq!(pv.training, s.train.with_boxes + s.val.with_boxes, "{name}");
                assert_eq!(
                    pv.picked + pv.auto,
                    s.train.background + s.val.background,
                    "{name}"
                );
            }
            println!("{name}: preview {pv:?}");
            previews.push(
                json!({ "tile": tile.map(|t| json!({"size": t.size, "stride": t.stride})),
                "background": n.background, "preview": pv }),
            );
        }
        let list = manage::list(&conn, &ws.root).unwrap();
        let q = |sql: &str, id: &str| -> u32 { conn.query_row(sql, [id], |r| r.get(0)).unwrap() };
        let mut summaries = serde_json::Map::new();
        let mut all_items = serde_json::Map::new();
        for it in &list {
            let id = it.set.id.as_str();
            let s = summary(&conn, id).unwrap();
            let items = items(&conn, id).unwrap();
            let img = |split: &str, bg: bool| {
                q(
                    &format!(
                        "SELECT count(*) FROM training_set_images WHERE set_id = ?1 AND split = '{split}' AND bg IS {}NULL",
                        if bg { "NOT " } else { "" }
                    ),
                    id,
                )
            };
            let boxes = |split: &str| {
                q(&format!("SELECT count(*) FROM training_set_images s JOIN annotations a ON a.image_id = s.image_id AND a.rev = s.rev
                     WHERE s.set_id = ?1 AND s.split = '{split}'
                       AND a.class_id IN (SELECT value ->> '$.classId' FROM json_each((SELECT classes FROM training_sets WHERE id = ?1)))"), id)
            };
            let tiles = |split: &str, extra: &str| {
                q(&format!("SELECT count(*) FROM training_set_tiles t JOIN training_set_images s USING (set_id, image_id)
                     WHERE t.set_id = ?1 AND s.split = '{split}' AND t.used = 1 {extra}"), id)
            };
            for (split, side) in [("train", &s.train), ("val", &s.val)] {
                assert_eq!(
                    side.images,
                    img(split, false) + img(split, true),
                    "{id} {split} images"
                );
                assert_eq!(side.background, img(split, true), "{id} {split} background");
                assert_eq!(side.boxes, boxes(split), "{id} {split} boxes");
            }
            assert_eq!(
                (it.train_images, it.val_images),
                (s.train.images, s.val.images)
            );
            let item_boxes: usize = items.iter().map(|i| i.boxes.len()).sum();
            assert_eq!(item_boxes as u32, s.train.boxes + s.val.boxes);
            if let (Some(t), Some(v)) = (&s.train_tiles, &s.val_tiles) {
                assert_eq!(t.used, tiles("train", ""), "{id} train tiles");
                assert_eq!(v.used, tiles("val", ""), "{id} val tiles");
                assert_eq!(t.empty, tiles("train", "AND t.boxes = 0"));
                assert_eq!(v.empty, tiles("val", "AND t.boxes = 0"));
                assert_eq!(it.tiles, Some(t.used + v.used));
                assert_eq!(it.background, t.empty + v.empty);
                let listed: usize = items
                    .iter()
                    .map(|i| i.tile_list.as_ref().unwrap().len())
                    .sum();
                assert_eq!(listed as u32, t.used + v.used);
                // 1920×1080, 640 with 20 % overlap: stride 512, x 0 512 1024 1280, y 0 440 (by hand).
                let all: u32 = q(
                    "SELECT count(*) FROM training_set_tiles WHERE set_id = ?1",
                    id,
                );
                assert_eq!(all, 8 * (s.train.images + s.val.images));
                let xs: Vec<u32> = conn
                    .prepare(
                        "SELECT DISTINCT x FROM training_set_tiles WHERE set_id = ?1 ORDER BY 1",
                    )
                    .unwrap()
                    .query_map([id], |r| r.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap();
                let ys: Vec<u32> = conn
                    .prepare(
                        "SELECT DISTINCT y FROM training_set_tiles WHERE set_id = ?1 ORDER BY 1",
                    )
                    .unwrap()
                    .query_map([id], |r| r.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap();
                assert_eq!((xs, ys), (vec![0, 512, 1024, 1280], vec![0, 440]));
                println!(
                    "{} ({}): train {} tiles (bg {}), val {} tiles (bg {}), boxes {}, originals {}",
                    it.set.name,
                    id,
                    t.used,
                    t.empty,
                    v.used,
                    v.empty,
                    s.train.boxes + s.val.boxes,
                    s.train.images + s.val.images
                );
            } else {
                assert_eq!(it.background, s.train.background + s.val.background);
                println!(
                    "{} ({}): train {} (bg {}), val {} (bg {}), boxes {}",
                    it.set.name,
                    id,
                    s.train.images,
                    s.train.background,
                    s.val.images,
                    s.val.background,
                    s.train.boxes + s.val.boxes
                );
            }
            summaries.insert(id.into(), serde_json::to_value(&s).unwrap());
            all_items.insert(id.into(), serde_json::to_value(&items).unwrap());
        }
        if let Ok(out) = std::env::var("VC_DUMP") {
            let dump: Value = json!({
                "datasets": crate::domain::dataset::list(&conn).unwrap(),
                "datasetId": ds,
                "images": crate::domain::dataset::images(&conn, &ds, "").unwrap(),
                "classes": labeling::classes(&conn, &ds).unwrap(),
                "sets": list,
                "summaries": summaries,
                "items": all_items,
                "previews": previews,
            });
            std::fs::write(out, serde_json::to_vec_pretty(&dump).unwrap()).unwrap();
        }
    }

    fn objects_of(items: &[SetImageItem]) -> Vec<&SetImageItem> {
        items.iter().filter(|i| i.background.is_none()).collect()
    }

    fn kinds(conn: &Connection, set: &str) -> Vec<(String, Option<String>)> {
        items(conn, set)
            .unwrap()
            .into_iter()
            .map(|i| (i.image_id, i.background))
            .collect()
    }

    #[test]
    fn only_the_chosen_classes_and_no_background_unless_asked() {
        let mut e = env();
        mixed(&mut e);
        let set = {
            let n = car_only(&e, None);
            create(&mut e.conn, &n).unwrap()
        };
        assert_eq!(
            set.classes
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            ["car"]
        );
        assert_eq!(set.background, None);
        let k = kinds(&e.conn, &set.id);
        assert_eq!(k.len(), 40, "bus-only and empty images are only candidates");
        assert!(k.iter().all(|(id, b)| id.starts_with('c') && b.is_none()));
        let s = summary(&e.conn, &set.id).unwrap();
        assert_eq!(s.train.boxes + s.val.boxes, 40, "bus boxes are not counted");
        assert_eq!(s.train.background + s.val.background, 0);
        assert!(s.classes.iter().all(|c| c.name == "car"));
    }

    #[test]
    fn auto_fill_takes_a_share_of_the_training_images_half_from_each_kind() {
        let mut e = env();
        mixed(&mut e);
        // 10 % of 40 = 4: e0 by hand, 3 auto (1 bus-only, 2 empty). c01 and "zz" are not
        // candidates and drop out of the stored list.
        let n = car_only(&e, bg(&["e0", "c01", "zz"], true, 10));
        let p = preview(&e.conn, &n).unwrap();
        assert_eq!(
            (p.training, p.other, p.empty, p.picked, p.auto),
            (40, 10, 9, 1, 3)
        );
        assert_eq!(p.candidates.len(), 20);
        assert_eq!(p.candidates.iter().filter(|c| c.other).count(), 10);
        let set = create(&mut e.conn, &n).unwrap();
        assert_eq!(set.background, bg(&["e0"], true, 10));
        let k = kinds(&e.conn, &set.id);
        let of = |kind: &str, prefix: char| {
            k.iter()
                .filter(|(id, b)| b.as_deref() == Some(kind) && id.starts_with(prefix))
                .count()
        };
        assert_eq!(
            (of("picked", 'e'), of("auto", 'b'), of("auto", 'e')),
            (1, 1, 2)
        );
        assert_eq!(k.len(), 44);
        let s = summary(&e.conn, &set.id).unwrap();
        assert_eq!(s.train.background + s.val.background, 4);
        // The sheet's train/val are the made set's (F21).
        let sp = splits(&e.conn, &set.id);
        let side = |x: &str| sp.iter().filter(|(_, v)| v == x).count() as u32;
        assert_eq!((p.train, p.val), (side("train"), side("val")));
        assert!(p.val > 0 && p.train > p.val, "{p:?}");
        let row = list_row(&e, &set.id);
        assert_eq!((row.background, row.tiles), (4, None));

        // The same seed and list give the same set; the stored list brings it back.
        let again = create(&mut e.conn, &n).unwrap();
        assert_eq!(kinds(&e.conn, &again.id), k);
        assert_eq!(splits(&e.conn, &again.id), splits(&e.conn, &set.id));
        let from_last = NewTrainingSet {
            background: set.background.clone(),
            ..car_only(&e, None)
        };
        let last = create(&mut e.conn, &from_last).unwrap();
        assert_eq!(kinds(&e.conn, &last.id), k);

        // Auto fill off: only the hand-picked one.
        let set = {
            let n = car_only(&e, bg(&["e0"], false, 10));
            create(&mut e.conn, &n).unwrap()
        };
        assert_eq!(kinds(&e.conn, &set.id).len(), 41);
        // More picked than the share: no auto fill.
        let many = ["e0", "e1", "e2", "e3", "e4"];
        let set = {
            let n = car_only(&e, bg(&many, true, 10));
            create(&mut e.conn, &n).unwrap()
        };
        assert_eq!(kinds(&e.conn, &set.id).len(), 45);
    }

    #[test]
    fn auto_fill_moves_the_share_to_the_other_kind_when_one_is_short() {
        let mut e = env();
        mixed(&mut e);
        // 25 % of 40 = 10: 5 bus-only and 5 empty.
        let k = |e: &mut Env| {
            let n = car_only(e, bg(&[], true, 25));
            let set = create(&mut e.conn, &n).unwrap();
            let k = kinds(&e.conn, &set.id);
            let n = |p: char| k.iter().filter(|(id, _)| id.starts_with(p)).count();
            (n('b'), n('e'))
        };
        assert_eq!(k(&mut e), (5, 5));
        // Only 2 empty left: the other 3 come from bus-only images.
        let left_out: Vec<String> = (2..10).map(|i| format!("e{i}")).collect();
        gone(&mut e, &left_out);
        assert_eq!(k(&mut e), (8, 2));
    }

    #[test]
    fn tile_counts_follow_tiling_v1() {
        let t = |w, h, size, stride| tile_count(w, h, TileInput { size, stride }).unwrap();
        // 1920: starts 0, 512, 1024, 1280; 1080: 0, 440 (vc-ai 2026-11-24 answer).
        assert_eq!(t(1920, 1080, 640, 512), 8);
        assert_eq!(t(1920, 1080, 640, 640), 6);
        assert_eq!(t(1920, 1080, 1280, 1024), 2);
        assert_eq!(t(640, 640, 640, 512), 1);
        assert_eq!(t(500, 300, 640, 512), 1);
        assert_eq!(t(1280, 720, 640, 320), 6);
        // 1920 at stride 320: starts 0, 320, … 1280 = 5 across; 1080: 0, 320, 440 = 3.
        assert_eq!(t(1920, 1080, 640, 320), 5 * 3);
        for bad in [0, 1, 319, 641] {
            assert!(
                tile_count(
                    1920,
                    1080,
                    TileInput {
                        size: 640,
                        stride: bad
                    }
                )
                .is_err()
            );
        }
        assert!(
            tile_count(
                1920,
                1080,
                TileInput {
                    size: 600,
                    stride: 480
                }
            )
            .is_err()
        );
    }

    #[test]
    fn tiled_sets_apply_the_rule_per_tile_and_never_use_cut_tiles() {
        let mut e = env();
        let (car, bus) = (e.car.clone(), e.bus.clone());
        // 1000x500, T=320, overlap 20 % -> S=256: x [0, 256, 512, 680], y [0, 180] = 8 tiles.
        // A car at x 826..906 is whole in tile 3 and 7.5 % in tile 2 (< keep 10 %): cut.
        for i in 0..10 {
            let id = format!("o{i}");
            sized(&e, &id, 1000, 500);
            boxed(&mut e, &id, &car, 826.0, 1.0, 80.0, 5.0);
        }
        sized(&e, "q", 1000, 500);
        boxed(&mut e, "q", &bus, 1.0, 1.0, 5.0, 5.0); // tile 0 has another class
        sized(&e, "p", 1000, 500);
        negative(&mut e, "p");
        let tiled = |e: &Env, background| NewTrainingSet {
            tile: Some(TileInput {
                size: 320,
                stride: 256,
            }),
            ..car_only(e, background)
        };
        let used = |e: &Env, set: &str| -> Vec<(String, u32)> {
            repository::tile_rows(&e.conn, set)
                .unwrap()
                .into_iter()
                .filter(|r| r.used)
                .map(|r| (r.image_id, r.idx))
                .collect()
        };

        // No Background: the object tiles only; the empty and cut ones are recorded unused.
        let set = {
            let n = tiled(&e, None);
            create(&mut e.conn, &n).unwrap()
        };
        let u = used(&e, &set.id);
        assert_eq!(u.len(), 10);
        assert!(u.iter().all(|(id, idx)| id.starts_with('o') && *idx == 3));
        assert_eq!(
            kinds(&e.conn, &set.id).len(),
            10,
            "q and p have no used tile"
        );
        let s = summary(&e.conn, &set.id).unwrap();
        let (tt, vt) = (s.train_tiles.unwrap(), s.val_tiles.unwrap());
        assert_eq!((tt.used + vt.used, tt.cut + vt.cut), (10, 10));
        assert_eq!(tt.dropped + vt.dropped, 60);
        let row = list_row(&e, &set.id);
        assert_eq!((row.background, row.tiles), (tt.empty + vt.empty, Some(10)));

        // 40 % of 10 object tiles = 4: one tile with a bus (the only one), 3 empty, never cut.
        let n = tiled(&e, bg(&[], true, 40));
        let p = preview(&e.conn, &n).unwrap();
        assert_eq!((p.training, p.other, p.auto), (10, 1, 4));
        let set = create(&mut e.conn, &n).unwrap();
        let s = summary(&e.conn, &set.id).unwrap();
        let (tt, vt) = (s.train_tiles.unwrap(), s.val_tiles.unwrap());
        assert_eq!((p.train, p.val), (tt.used, vt.used), "counted in tiles");
        let u = used(&e, &set.id);
        assert_eq!(u.len(), 14);
        assert!(u.contains(&("q".into(), 0)));
        let rows = repository::tile_rows(&e.conn, &set.id).unwrap();
        assert!(rows.iter().all(|r| !(r.used && r.cut)));
        assert_eq!(rows.iter().filter(|r| r.cut).count(), 10);
        assert!(
            kinds(&e.conn, &set.id).contains(&("q".into(), Some("auto".into()))),
            "an image in only for Background tiles is marked auto"
        );

        // A picked original gives all its tiles first; they fill the share, so no auto.
        let set = {
            let n = tiled(&e, bg(&["p"], true, 40));
            create(&mut e.conn, &n).unwrap()
        };
        let u = used(&e, &set.id);
        assert_eq!(u.iter().filter(|(id, _)| id == "p").count(), 8);
        assert_eq!(u.len(), 18);
        let items = items(&e.conn, &set.id).unwrap();
        let p = items.iter().find(|i| i.image_id == "p").unwrap();
        assert_eq!(
            (p.background.as_deref(), p.tiles),
            (Some("picked"), Some(8))
        );
        // Only chosen-class boxes as of the snapshot; Background has none.
        assert!(p.class_ids.is_empty());
        // The tiles as written: files where `files::prepare` puts them, boxes the tile's labels.
        let pt = p.tile_list.as_ref().unwrap();
        assert_eq!(pt.len(), 8);
        let side = if p.split == Split::Val {
            "val"
        } else {
            "train"
        };
        assert_eq!(pt[0].file, format!("images/{side}/p_{}.png", pt[0].idx));
        assert!(pt.iter().all(|t| t.boxes.is_empty()));
        assert_eq!(p.file.is_some(), p.split == Split::Val);
        for i in &objects_of(&items) {
            let tl = i.tile_list.as_ref().unwrap();
            assert_eq!(tl.len() as u32, i.tiles.unwrap());
            assert_eq!(i.boxes.len(), i.class_ids.len());
            let mut tb = tl.iter().flat_map(|t| &t.boxes);
            assert!(
                tb.clone().count() > 0,
                "an object image has a tile with a box"
            );
            assert!(tb.all(|b| b.x >= -1e-9 && b.y >= -1e-9 && b.x + b.w <= 1.0 + 1e-6));
        }
        let objects: Vec<_> = items.iter().filter(|i| i.background.is_none()).collect();
        assert!(!objects.is_empty());
        assert!(
            objects
                .iter()
                .all(|i| !i.class_ids.is_empty() && i.class_ids.iter().all(|c| *c == e.car))
        );
    }

    #[test]
    fn label_text_leaves_other_classes_out() {
        let numbers: HashMap<&str, u32> = [("car", 0)].into();
        let shapes = [
            Shape {
                class_id: "car".into(),
                geom: Geom::Box {
                    x: 0.0,
                    y: 0.0,
                    w: 10.0,
                    h: 10.0,
                },
            },
            Shape {
                class_id: "bus".into(),
                geom: Geom::Box {
                    x: 0.0,
                    y: 0.0,
                    w: 10.0,
                    h: 10.0,
                },
            },
        ];
        let txt = files::label_text(&shapes, &numbers, 100, 100).unwrap();
        assert_eq!(txt, "0 0.050000 0.050000 0.100000 0.100000\n");
    }
}
