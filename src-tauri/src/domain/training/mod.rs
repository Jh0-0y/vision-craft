//! Training sets (B5/B6): a snapshot of a dataset's labels, split into train/val, later tiled and
//! written as a YOLO folder. ADR-004 decisions 6, 7, 10 and 14.

pub mod commands;
pub mod defaults;
pub mod files;
pub mod manage;
pub(crate) mod model;
pub(crate) mod repository;
pub mod tiling;

pub use model::{NewTrainingSet, Summary, TrainingSet, Warning};

use crate::domain::dataset::{new_id, now_ms};
use crate::domain::labeling;
use crate::shared::error::{AppError, AppResult};
use model::{ClassCount, ClassNo, EmptyTiles, SideCounts, Split, TileCounts};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

fn bad(msg: impl Into<String>) -> AppError {
    AppError::InvalidInput(msg.into())
}

/// val when the first 8 bytes of SHA-256("<seed>:<group>") mod 100 < val_pct. Adding data later
/// never moves an image that was already assigned (ADR-004 decision 7).
pub fn split_of(seed: u32, group: &str, val_pct: u32) -> Split {
    let h = Sha256::digest(format!("{seed}:{group}"));
    let v = u64::from_be_bytes(h[..8].try_into().expect("8 bytes"));
    if v % 100 < u64::from(val_pct) {
        Split::Val
    } else {
        Split::Train
    }
}

/// Video frames split by span of play time when there are few videos (ADR-004 decisions 7, 11).
/// Starting values, not measured (ADR-008, PM P6 decision 6).
pub const SPAN_MS: f64 = 30_000.0;
/// Frames this close to a span edge whose neighbour went the other way are left out.
pub const EDGE_MS: f64 = 1_000.0;

/// Each image's side, `None` for a frame dropped at a train/val edge. Images are their own group;
/// frames group by video when `videos × val share ≥ 3`, else by 30 s spans of each video.
pub fn assign(seed: u32, val_pct: u32, images: &[repository::SnapshotRow]) -> Vec<Option<Split>> {
    let videos: std::collections::HashSet<&str> =
        images.iter().filter_map(|i| i.video.as_deref()).collect();
    let by_video = videos.len() as u64 * u64::from(val_pct) >= 300;
    images
        .iter()
        .map(|img| {
            let (Some(v), Some(t)) = (img.video.as_deref(), img.time_ms) else {
                return Some(split_of(seed, &img.id, val_pct));
            };
            if by_video {
                return Some(split_of(seed, &format!("video:{v}"), val_pct));
            }
            let span = |k: i64| split_of(seed, &format!("video:{v}:{k}"), val_pct);
            let k = (t / SPAN_MS).floor() as i64;
            let own = span(k);
            let start = k as f64 * SPAN_MS;
            let near_prev = k > 0 && t - start < EDGE_MS && span(k - 1) != own;
            let has_next = img.video_ms.is_none_or(|end| start + SPAN_MS < end);
            let near_next = has_next && start + SPAN_MS - t < EDGE_MS && span(k + 1) != own;
            (!near_prev && !near_next).then_some(own)
        })
        .collect()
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
    if let Some(t) = &new.tile {
        if t.size % 32 != 0 || !(320..=1280).contains(&t.size) {
            return Err(bad("tile size must be a multiple of 32 in 320..=1280"));
        }
        if !(1..=t.size).contains(&t.stride) {
            return Err(bad("tile stride must be 1..=size"));
        }
        if !(5..=100).contains(&t.keep_pct) || !t.keep_pct.is_multiple_of(5) {
            return Err(bad("keep_pct must be 5..=100 in steps of 5"));
        }
        if let EmptyTiles::Some { target_pct } = t.empty
            && (!(5..=50).contains(&target_pct) || !target_pct.is_multiple_of(5))
        {
            return Err(bad("empty tile target must be 5..=50 in steps of 5"));
        }
    }
    Ok(())
}

/// Records a training set: snapshot of the visible labeled and negative images at their current
/// revision, split, and class numbers. Unlabeled images are left out and counted; unreviewed ones
/// are left out when `reviewed_only` (ADR-011 decision 3). Files come later.
pub fn create(conn: &mut Connection, new: &NewTrainingSet) -> AppResult<TrainingSet> {
    check(new)?;
    let tx = conn.transaction()?;
    let change_no =
        repository::change_no(&tx, &new.dataset_id)?.ok_or_else(|| bad("unknown dataset"))?;
    let images = repository::visible_images(&tx, &new.dataset_id)?;
    let (unlabeled, taken): (Vec<_>, Vec<_>) = images
        .into_iter()
        .partition(|i| i.label_state == "none" || i.rev.is_none());
    let taken: Vec<_> = taken
        .into_iter()
        .filter(|i| i.reviewed || !new.reviewed_only)
        .collect();
    if taken.is_empty() {
        return Err(bad("no labeled or negative images"));
    }
    // shortcut: frames dropped at span edges are not counted on the split screen; add a count
    // to `Summary` if people ask where they went.
    let sides = assign(new.seed, new.val_pct, &taken);
    let taken: Vec<_> = taken
        .into_iter()
        .zip(sides)
        .filter_map(|(img, side)| Some((img, side?)))
        .collect();
    let classes: Vec<ClassNo> = repository::live_classes(&tx, &new.dataset_id)?
        .into_iter()
        .zip(0..)
        .map(|((class_id, name), no)| ClassNo { no, class_id, name })
        .collect();
    let id = new_id();
    repository::insert_set(
        &tx,
        &id,
        new,
        change_no,
        &classes,
        unlabeled.len() as u32,
        now_ms(),
    )?;
    for (img, split) in &taken {
        let rev = img.rev.expect("partitioned");
        repository::insert_image(&tx, &id, &img.id, rev, &img.label_state, split.as_str())?;
    }
    if let Some(t) = new.tile {
        record_tiles(&tx, &id, new, t, &classes, &taken)?;
    }
    tx.commit()?;
    repository::get(conn, &id)?.ok_or_else(|| bad("training set vanished"))
}

/// Tile rows with their box counts (rule `tiling-v1` sections 3 and 5), then the train
/// empty-tile pick (section 6). Negative originals give only empty tiles.
fn record_tiles(
    conn: &Connection,
    set_id: &str,
    new: &NewTrainingSet,
    t: model::TileSettings,
    classes: &[ClassNo],
    images: &[(repository::SnapshotRow, Split)],
) -> AppResult<()> {
    let numbers: HashMap<&str, u32> = classes
        .iter()
        .map(|c| (c.class_id.as_str(), c.no))
        .collect();
    let mut train_empty: Vec<(&str, u32)> = Vec::new();
    let mut train_boxed = 0u64;
    for (img, split) in images {
        let shapes = labeling::shapes_at(conn, &img.id, img.rev.expect("snapshotted"))?;
        let txt = files::label_text(&shapes, &numbers, img.width, img.height)?;
        let is_train = *split == Split::Train;
        for (idx, tile) in tiling::tiles(img.width, img.height, t.size, t.stride)?
            .into_iter()
            .enumerate()
        {
            let idx = idx as u32;
            let boxes = tiling::tile_label(&txt, img.width, img.height, tile, t.keep_pct)
                .lines()
                .count() as u32;
            let whole = tile.w == img.width && tile.h == img.height;
            repository::insert_tile(conn, set_id, &img.id, idx, &tile, whole, boxes)?;
            if is_train {
                if boxes > 0 {
                    train_boxed += 1;
                } else {
                    train_empty.push((img.id.as_str(), idx));
                }
            }
        }
    }
    if let EmptyTiles::Some { target_pct } = t.empty {
        let keep = tiling::pick_empty(new.seed, &train_empty, train_boxed, target_pct);
        for e in train_empty.iter().filter(|e| !keep.contains(e)) {
            repository::set_unused(conn, set_id, e.0, e.1)?;
        }
    }
    Ok(())
}

fn tile_counts(conn: &Connection, set_id: &str) -> AppResult<[TileCounts; 2]> {
    let mut c = [TileCounts::default(), TileCounts::default()];
    for r in repository::tile_rows(conn, set_id)? {
        let side = &mut c[usize::from(r.split == "val")];
        match (r.used, r.boxes) {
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
        if img.label_state == "negative" {
            side.negatives += 1;
        }
        if !img.class_ids.is_empty() {
            side.with_boxes += 1;
        }
        side.boxes += img.class_ids.len() as u32;
        let mut seen: Vec<&str> = Vec::new();
        for c in &img.class_ids {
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
        if val.negatives == 0 {
            warnings.push(Warning::NoValNegatives);
        }
    }
    for (split, side) in [(Split::Train, &train), (Split::Val, &val)] {
        // Background share on originals = negatives / images; integer compare, no rounding.
        if side.images > 0 && side.negatives * 100 > set.bg_warn_pct * side.images {
            let pct = side.negatives * 100 / side.images;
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
    use model::TileSettings;

    struct Env {
        conn: Connection,
        ds: String,
        car: String,
        bus: String,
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

    fn new(ds: &str, seed: u32) -> NewTrainingSet {
        NewTrainingSet {
            name: "set".into(),
            dataset_id: ds.into(),
            seed,
            val_pct: 20,
            tile: None,
            bg_warn_pct: 50,
            reviewed_only: true,
        }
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
        }
    }

    #[test]
    fn many_videos_split_whole_videos() {
        // 15 videos × 20% = 3: every frame of a video goes one way, nothing dropped.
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
        let sides = assign(7, 20, &rows);
        for (row, side) in rows.iter().zip(&sides) {
            assert_eq!(
                *side,
                Some(split_of(
                    7,
                    &format!("video:{}", row.video.as_ref().unwrap()),
                    20
                ))
            );
        }
    }

    #[test]
    fn few_videos_split_30s_spans_and_drop_frames_at_mixed_edges() {
        // 14 videos × 20% < 3: spans of 30 s. One 10-minute video, a frame every 100 ms.
        let rows: Vec<_> = (0..6000)
            .map(|f| frame(&f.to_string(), "v", f as f64 * 100.0, 600_000.0))
            .collect();
        let sides = assign(3, 20, &rows);
        let span = |k: i64| split_of(3, &format!("video:v:{k}"), 20);
        let mut dropped = 0;
        for (row, side) in rows.iter().zip(&sides) {
            let t = row.time_ms.unwrap();
            let k = (t / SPAN_MS).floor() as i64;
            let start = k as f64 * SPAN_MS;
            let mixed_before = k > 0 && span(k - 1) != span(k) && t - start < EDGE_MS;
            let mixed_after = k < 19 && span(k + 1) != span(k) && start + SPAN_MS - t < EDGE_MS;
            if mixed_before || mixed_after {
                assert_eq!(*side, None, "t={t}");
                dropped += 1;
            } else {
                assert_eq!(*side, Some(span(k)), "t={t}");
            }
        }
        assert!(dropped > 0, "seed 3 has at least one train/val edge");
        // The last span has no neighbour after it: its end frames stay.
        assert_eq!(sides[5999], Some(span(19)));
        // Images that are not frames keep their own group.
        let mut img = frame("solo", "v", 0.0, 0.0);
        (img.video, img.time_ms) = (None, None);
        assert_eq!(assign(3, 20, &[img]), [Some(split_of(3, "solo", 20))]);
    }

    #[test]
    fn split_is_fixed_by_the_hash() {
        // v = SHA-256("0:a")[..8] as u64 % 100; "a" goes to val only when val_pct > v.
        let h = Sha256::digest("0:a");
        let v = u64::from_be_bytes(h[..8].try_into().unwrap()) % 100;
        assert_eq!(split_of(0, "a", v as u32), Split::Train);
        assert_eq!(split_of(0, "a", v as u32 + 1), Split::Val);
    }

    #[test]
    fn same_seed_same_split_and_adding_images_keeps_assignments() {
        let mut e = env();
        many(&mut e, 0, 40);
        let a = create(&mut e.conn, &new(&e.ds, 7)).unwrap();
        let b = create(&mut e.conn, &new(&e.ds, 7)).unwrap();
        let first = splits(&e.conn, &a.id);
        assert_eq!(first, splits(&e.conn, &b.id));
        let vals = first.iter().filter(|(_, s)| s == "val").count();
        assert!((2..=16).contains(&vals), "{vals} of 40 in val at 20%");

        many(&mut e, 40, 80);
        let c = create(&mut e.conn, &new(&e.ds, 7)).unwrap();
        let later = splits(&e.conn, &c.id);
        assert_eq!(later.len(), 80);
        for (id, split) in &first {
            assert!(later.contains(&(id.clone(), split.clone())), "{id} moved");
        }

        let d = create(&mut e.conn, &new(&e.ds, 8)).unwrap();
        assert_ne!(
            splits(&e.conn, &d.id),
            later,
            "another seed splits differently"
        );
    }

    #[test]
    fn unlabeled_and_hidden_images_are_left_out_and_counted() {
        let mut e = env();
        let car = e.car.clone();
        for id in ["a", "b", "c", "d"] {
            add_image(&e, id);
        }
        label(&mut e, "a", &[&car]);
        negative(&mut e, "b");
        label(&mut e, "d", &[&car]);
        dataset::hide(&mut e.conn, &e.ds, &["d".into()]).unwrap();
        let set = create(&mut e.conn, &new(&e.ds, 0)).unwrap();
        let ids: Vec<String> = splits(&e.conn, &set.id)
            .into_iter()
            .map(|(i, _)| i)
            .collect();
        assert_eq!(ids, ["a", "b"]);
        assert_eq!(set.excluded_unlabeled, 1); // c; d is hidden, not unlabeled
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
        let set = create(&mut e.conn, &new(&e.ds, 0)).unwrap();
        let ids: Vec<String> = splits(&e.conn, &set.id)
            .into_iter()
            .map(|(i, _)| i)
            .collect();
        assert_eq!(ids, ["a", "c"]);
        assert!(set.reviewed_only);
        assert_eq!(set.excluded_unlabeled, 0);

        let all = NewTrainingSet {
            reviewed_only: false,
            ..new(&e.ds, 0)
        };
        let set = create(&mut e.conn, &all).unwrap();
        assert_eq!(splits(&e.conn, &set.id).len(), 3);
        assert!(!set.reviewed_only);

        // Nothing reviewed: refused, like a dataset without labels.
        let ids: Vec<String> = ["a", "c"].map(String::from).into();
        labeling::set_reviewed(&mut e.conn, &e.ds, &ids, false).unwrap();
        assert!(create(&mut e.conn, &new(&e.ds, 0)).is_err());
    }

    #[test]
    fn snapshot_keeps_the_revision_it_saw() {
        let mut e = env();
        let car = e.car.clone();
        add_image(&e, "a");
        label(&mut e, "a", &[&car]);
        let set = create(&mut e.conn, &new(&e.ds, 0)).unwrap();
        labeling::save(&mut e.conn, "a", Some(1), &[], true).unwrap(); // now negative
        let s = summary(&e.conn, &set.id).unwrap();
        assert_eq!(s.train.boxes + s.val.boxes, 1);
        assert_eq!(s.train.negatives + s.val.negatives, 0);
    }

    #[test]
    fn class_numbers_rule_version_and_change_no_are_recorded() {
        let mut e = env();
        let car = e.car.clone();
        add_image(&e, "a");
        label(&mut e, "a", &[&car]);
        let mut n = new(&e.ds, 0);
        n.tile = Some(TileSettings {
            size: 640,
            stride: 512,
            keep_pct: 10,
            empty: EmptyTiles::Some { target_pct: 10 },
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
        assert_eq!(set.tile, n.tile);
        assert_eq!(set.bg_warn_pct, 50);
        assert_eq!(set.files, "none");
        let change_no: i64 = e
            .conn
            .query_row("SELECT change_no FROM datasets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(set.dataset_change_no, change_no);

        let plain = create(&mut e.conn, &new(&e.ds, 0)).unwrap();
        assert_eq!((plain.tile, plain.tile_rule), (None, None));
    }

    #[test]
    fn counts_and_warnings() {
        let mut e = env();
        let (car, bus) = (e.car.clone(), e.bus.clone());
        // Find ids that land in train and val for seed 0 at 20%.
        let (mut tr, mut va) = (Vec::new(), Vec::new());
        for i in 0..200 {
            let id = format!("i{i}");
            match split_of(0, &id, 20) {
                Split::Train if tr.len() < 4 => tr.push(id),
                Split::Val if va.len() < 2 => va.push(id),
                _ => {}
            }
        }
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
        let set = create(&mut e.conn, &new(&e.ds, 0)).unwrap();
        let s = summary(&e.conn, &set.id).unwrap();
        assert_eq!(
            s.train,
            SideCounts {
                images: 4,
                with_boxes: 1,
                negatives: 3,
                boxes: 3
            }
        );
        assert_eq!(
            s.val,
            SideCounts {
                images: 2,
                with_boxes: 2,
                negatives: 0,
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
                Warning::NoValNegatives,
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
        let id = (0..100)
            .map(|i| format!("n{i}"))
            .find(|i| split_of(0, i, 20) == Split::Train)
            .unwrap();
        add_image(&e, &id);
        negative(&mut e, &id);
        let mut n = new(&e.ds, 0);
        n.bg_warn_pct = 90;
        let set = create(&mut e.conn, &n).unwrap();
        let w = summary(&e.conn, &set.id).unwrap().warnings;
        assert_eq!(
            w,
            [
                Warning::NoTrainBoxes,
                Warning::ValEmpty,
                Warning::BackgroundHigh {
                    split: Split::Train,
                    pct: 100
                }
            ]
        );
    }

    #[test]
    fn bad_settings_and_empty_snapshots_are_refused() {
        let mut e = env();
        add_image(&e, "a");
        assert!(
            create(&mut e.conn, &new(&e.ds, 0)).is_err(),
            "only unlabeled images"
        );
        let car = e.car.clone();
        label(&mut e, "a", &[&car]);
        let tile = |size, stride, keep_pct, empty| {
            Some(TileSettings {
                size,
                stride,
                keep_pct,
                empty,
            })
        };
        for broken in [
            NewTrainingSet {
                name: " ".into(),
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                val_pct: 0,
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                val_pct: 51,
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                bg_warn_pct: 95,
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                bg_warn_pct: 52,
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                tile: tile(640, 512, 12, EmptyTiles::All),
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                tile: tile(640, 512, 10, EmptyTiles::Some { target_pct: 7 }),
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                tile: tile(600, 600, 10, EmptyTiles::All),
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                tile: tile(640, 641, 10, EmptyTiles::All),
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                tile: tile(640, 512, 0, EmptyTiles::All),
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                tile: tile(640, 512, 10, EmptyTiles::Some { target_pct: 60 }),
                ..new(&e.ds, 0)
            },
            NewTrainingSet {
                dataset_id: "nope".into(),
                ..new(&e.ds, 0)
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

    fn tile_set(e: &mut Env, empty: EmptyTiles) -> TrainingSet {
        let car = e.car.clone();
        // 30 images of 1000x500 -> T=320, S=256: x [0, 256, 512, 680], y [0, 180] = 8 tiles each.
        for i in 0..30 {
            let id = format!("t{i:02}");
            add_image(e, &id);
            e.conn
                .execute(
                    "UPDATE images SET width = 1000, height = 500 WHERE id = ?1",
                    [&id],
                )
                .unwrap();
            if i % 3 == 0 {
                negative(e, &id);
            } else {
                label(e, &id, &[&car]); // box 1..6 -> only tile 0
            }
        }
        tile_only(e, empty)
    }

    fn tile_only(e: &mut Env, empty: EmptyTiles) -> TrainingSet {
        let mut n = new(&e.ds, 3);
        n.tile = Some(TileSettings {
            size: 320,
            stride: 256,
            keep_pct: 10,
            empty,
        });
        create(&mut e.conn, &n).unwrap()
    }

    #[test]
    fn tiles_are_recorded_and_empty_ones_picked_in_train_only() {
        let mut e = env();
        let all = tile_set(&mut e, EmptyTiles::All);
        let rows = repository::tile_rows(&e.conn, &all.id).unwrap();
        assert_eq!(rows.len(), 240);
        assert!(rows.iter().all(|r| r.used && !r.whole));
        assert_eq!(
            rows.iter().filter(|r| r.boxes > 0).count(),
            20,
            "tile 0 of the 20 labeled images"
        );
        let s = summary(&e.conn, &all.id).unwrap();
        let (tt, vt) = (s.train_tiles.clone().unwrap(), s.val_tiles.clone().unwrap());
        assert_eq!(tt.used + vt.used, 240);
        assert_eq!((tt.dropped, vt.dropped), (0, 0));
        assert!(s.warnings.iter().any(|w| matches!(
            w,
            Warning::TileBackgroundHigh {
                split: Split::Train,
                ..
            }
        )));

        let some = tile_only(&mut e, EmptyTiles::Some { target_pct: 10 });
        let rows = repository::tile_rows(&e.conn, &some.id).unwrap();
        let train: Vec<_> = rows.iter().filter(|r| r.split == "train").collect();
        let boxed = train.iter().filter(|r| r.boxes > 0).count() as u64;
        let empty: Vec<(&str, u32)> = train
            .iter()
            .filter(|r| r.boxes == 0)
            .map(|r| (r.image_id.as_str(), r.idx))
            .collect();
        let mut want = tiling::pick_empty(3, &empty, boxed, 10);
        want.sort();
        let mut got: Vec<(&str, u32)> = train
            .iter()
            .filter(|r| r.boxes == 0 && r.used)
            .map(|r| (r.image_id.as_str(), r.idx))
            .collect();
        got.sort();
        assert_eq!(got, want);
        assert_eq!(got.len() as u64, 10 * boxed / 90);
        assert!(
            rows.iter().filter(|r| r.split == "val").all(|r| r.used),
            "val keeps every tile"
        );
        let s = summary(&e.conn, &some.id).unwrap();
        let tt = s.train_tiles.unwrap();
        assert_eq!(
            (tt.used, tt.empty, tt.dropped as usize),
            (
                boxed as u32 + got.len() as u32,
                got.len() as u32,
                empty.len() - got.len()
            )
        );
        assert!(!s.warnings.iter().any(|w| matches!(
            w,
            Warning::TileBackgroundHigh {
                split: Split::Train,
                ..
            }
        )));
        let plain = e_plain(&mut e);
        assert_eq!(summary(&e.conn, &plain).unwrap().train_tiles, None);
    }

    fn e_plain(e: &mut Env) -> String {
        create(&mut e.conn, &new(&e.ds, 0)).unwrap().id
    }
}
