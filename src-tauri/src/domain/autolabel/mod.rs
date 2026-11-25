//! Autolabel (ADR-011): which images a run takes, the worker's `autolabel` start message, and
//! writing its JSON Lines results as `auto` revisions while the job runs and once more after.
//! Message shapes: `docs/heygent/engineering/vc-ai/ai-spec.md` (autolabel).

pub mod commands;
mod repository;

use crate::domain::labeling::{self, AutoWrite, ClassTarget, Geom, Shape};
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Fixed per-model settings (ADR-011 decision 9; PM 13:51: NMS IoU is not a screen setting).
const MODEL_IOU: f64 = 0.7;
const MAX_DET: u32 = 300;
/// shortcut: "Auto" batch is a fixed 8, the worker has no memory fitting; upgrade when it does.
const AUTO_BATCH: u32 = 8;

/// Class names of the official weights: all are trained on COCO (PM 13:51).
pub const COCO: [&str; 80] = [
    "person",
    "bicycle",
    "car",
    "motorcycle",
    "airplane",
    "bus",
    "train",
    "truck",
    "boat",
    "traffic light",
    "fire hydrant",
    "stop sign",
    "parking meter",
    "bench",
    "bird",
    "cat",
    "dog",
    "horse",
    "sheep",
    "cow",
    "elephant",
    "bear",
    "zebra",
    "giraffe",
    "backpack",
    "umbrella",
    "handbag",
    "tie",
    "suitcase",
    "frisbee",
    "skis",
    "snowboard",
    "sports ball",
    "kite",
    "baseball bat",
    "baseball glove",
    "skateboard",
    "surfboard",
    "tennis racket",
    "bottle",
    "wine glass",
    "cup",
    "fork",
    "knife",
    "spoon",
    "bowl",
    "banana",
    "apple",
    "sandwich",
    "orange",
    "broccoli",
    "carrot",
    "hot dog",
    "pizza",
    "donut",
    "cake",
    "chair",
    "couch",
    "potted plant",
    "bed",
    "dining table",
    "toilet",
    "tv",
    "laptop",
    "mouse",
    "remote",
    "keyboard",
    "cell phone",
    "microwave",
    "oven",
    "toaster",
    "sink",
    "refrigerator",
    "book",
    "clock",
    "vase",
    "scissors",
    "teddy bear",
    "hair drier",
    "toothbrush",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Selected,
    Unlabeled,
    /// UI-16 default: the images not reviewed yet.
    #[serde(rename = "notReviewed")]
    NotReviewed,
    All,
}

/// Where a model comes from: an official weight file or a trained/imported model record.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ModelRef {
    Pretrained { file: String },
    Model { id: String },
}

/// Tile mode of one model (sheet "Tile"): the tile is the model's input size.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileOpts {
    pub size: u32,
    /// 0–0.5 of the tile.
    pub overlap: f64,
    /// merge-v1 threshold, 0.1–0.9.
    pub merge_iou: f64,
    /// Edge Margin in tile pixels, 0–64 (merge-v2); `None` = off (merge-v1).
    #[serde(default)]
    pub edge_margin: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedModel {
    pub weights: ModelRef,
    pub tile: Option<TileOpts>,
    /// Full mode's Image Size (UI-16); `None` = the model's trained size.
    #[serde(default)]
    pub imgsz: Option<u32>,
    /// One per model class, by class number; `None` drops that class.
    pub classes: Vec<Option<ClassTarget>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAutolabel {
    pub dataset_id: String,
    pub scope: Scope,
    /// The selection, for `Scope::Selected`.
    #[serde(default)]
    pub image_ids: Vec<String>,
    /// "Add" on images with human labels.
    pub add_to_human: bool,
    /// "Redo Reviewed" on reviewed machine labels.
    pub redo_reviewed: bool,
    pub models: Vec<PickedModel>,
    pub conf: f64,
    pub wbf_iou: f64,
    pub per_class_max: Option<u32>,
    /// `None` = Auto.
    pub batch: Option<u32>,
}

/// Sheet counts of one scope; the button and the run use the same split ([`targets`]).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Groups {
    pub none: usize,
    /// Machine labels, unreviewed.
    pub auto: usize,
    /// Machine labels a person marked reviewed.
    pub auto_reviewed: usize,
    /// Any human revision (save, negative, import), reviewed or not.
    pub human: usize,
    /// Of `human`: also has machine boxes ("Add" earlier).
    pub human_mixed: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Group {
    None,
    Auto,
    AutoReviewed,
    Human,
}

fn group(r: &repository::PoolRow) -> Group {
    if r.human {
        Group::Human
    } else if r.state == "labeled" {
        if r.reviewed {
            Group::AutoReviewed
        } else {
            Group::Auto
        }
    } else {
        Group::None
    }
}

fn scoped(
    conn: &Connection,
    dataset_id: &str,
    scope: Scope,
    ids: &[String],
) -> AppResult<Vec<repository::PoolRow>> {
    let picked: HashSet<&str> = ids.iter().map(String::as_str).collect();
    Ok(repository::pool(conn, dataset_id)?
        .into_iter()
        .filter(|r| match scope {
            Scope::Selected => picked.contains(r.id.as_str()),
            Scope::Unlabeled => r.state == "none",
            Scope::NotReviewed => !r.reviewed,
            Scope::All => true,
        })
        .collect())
}

pub fn groups(
    conn: &Connection,
    dataset_id: &str,
    scope: Scope,
    ids: &[String],
) -> AppResult<Groups> {
    let mut g = Groups::default();
    for r in scoped(conn, dataset_id, scope, ids)? {
        match group(&r) {
            Group::None => g.none += 1,
            Group::Auto => g.auto += 1,
            Group::AutoReviewed => g.auto_reviewed += 1,
            Group::Human => {
                g.human += 1;
                g.human_mixed += usize::from(r.has_auto);
            }
        }
    }
    Ok(g)
}

/// One image the run takes: its revision at the start and whether its boxes are added to.
#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    pub image_id: String,
    pub base_rev: Option<i64>,
    pub add: bool,
}

/// Default: no human revision and not reviewed; the two choices add their groups.
pub fn targets(conn: &Connection, new: &NewAutolabel) -> AppResult<Vec<Target>> {
    Ok(scoped(conn, &new.dataset_id, new.scope, &new.image_ids)?
        .into_iter()
        .filter_map(|r| {
            let take = match group(&r) {
                Group::None | Group::Auto => true,
                Group::AutoReviewed => new.redo_reviewed,
                Group::Human => new.add_to_human,
            };
            take.then(|| Target {
                add: group(&r) == Group::Human,
                image_id: r.id,
                base_rev: r.current_rev,
            })
        })
        .collect())
}

/// The class names a model gives, by class number.
pub fn model_classes(conn: &Connection, root: &Path, weights: &ModelRef) -> AppResult<Vec<String>> {
    Ok(match weights {
        ModelRef::Pretrained { .. } => COCO.iter().map(|s| s.to_string()).collect(),
        ModelRef::Model { id } => {
            crate::domain::validation::model_file(conn, root, id)?
                .0
                .classes
        }
    })
}

fn check(new: &NewAutolabel) -> AppResult<()> {
    let bad = |m: &str| Err(AppError::InvalidInput(m.into()));
    if new.models.is_empty() {
        return bad("pick a model");
    }
    if !(0.0..=1.0).contains(&new.conf) || !(0.0..=1.0).contains(&new.wbf_iou) {
        return bad("conf and wbf iou are 0-1");
    }
    if new.per_class_max == Some(0) || new.batch.is_some_and(|b| !(1..=256).contains(&b)) {
        return bad("per class max >= 1, batch 1-256");
    }
    let size_ok = |s: u32| (320..=1920).contains(&s) && s.is_multiple_of(32);
    for m in &new.models {
        if m.imgsz.is_some_and(|s| !size_ok(s)) {
            return bad("image size 320-1920 in 32s");
        }
        if let Some(t) = m.tile {
            let ok = size_ok(t.size)
                && (0.0..=0.5).contains(&t.overlap)
                && (0.1..=0.9).contains(&t.merge_iou)
                && t.edge_margin.is_none_or(|m| m <= 64);
            if !ok {
                return bad(
                    "tile: size 320-1920 in 32s, overlap 0-0.5, merge iou 0.1-0.9, edge margin 0-64",
                );
            }
        }
    }
    Ok(())
}

/// The worker's `slice` for a tile: stride = tile less the overlap, at least 1 pixel.
pub fn slice_of(t: &TileOpts) -> Value {
    let stride = ((f64::from(t.size) * (1.0 - t.overlap)).round() as u32).clamp(1, t.size);
    let mut s = json!({ "tile": t.size, "stride": stride, "match": "iou",
            "threshold": (t.merge_iou * 100.0).round() / 100.0 });
    if let Some(m) = t.edge_margin {
        s["edge_margin"] = json!(m);
    }
    s
}

/// A started run's fixed inputs, made under the workspace lock.
pub struct Prepared {
    pub targets: Vec<Target>,
    /// Dataset class name -> class ID, for reading the results.
    pub names: HashMap<String, String>,
    /// The start message without `images`, `out` and `max_bytes`.
    pub start: Map<String, Value>,
    /// Image paths, in target order.
    pub paths: Vec<PathBuf>,
}

/// Checks the request, creates the "New Class" classes and builds the start message.
/// `pretrained` gives an official weight's path. Call inside a transaction.
pub fn prepare(
    conn: &Connection,
    root: &Path,
    new: &NewAutolabel,
    device: &str,
    pretrained: &dyn Fn(&str) -> Option<PathBuf>,
) -> AppResult<Prepared> {
    check(new)?;
    let targets = targets(conn, new)?;
    if targets.is_empty() {
        return Err(AppError::InvalidInput("no images to label".into()));
    }
    let mut models = Vec::new();
    for (i, m) in new.models.iter().enumerate() {
        let (path, imgsz, cleaned) = match &m.weights {
            ModelRef::Pretrained { file } => {
                let p = pretrained(file)
                    .filter(|p| p.is_file())
                    .ok_or(AppError::ModelMissing)?;
                (p, 640, None)
            }
            ModelRef::Model { id } => {
                let (model, p, cleaned) = crate::domain::validation::model_file(conn, root, id)?;
                (p, model.imgsz, Some(cleaned))
            }
        };
        let names = model_classes(conn, root, &m.weights)?;
        if m.classes.len() != names.len() {
            return Err(AppError::InvalidInput(format!(
                "models[{i}]: one choice per class"
            )));
        }
        // A "New Class" an earlier model already made (same name) is that class now.
        let have: HashMap<String, String> = labeling::classes(conn, &new.dataset_id)?
            .into_iter()
            .map(|c| (c.name, c.id))
            .collect();
        let picked: Vec<(usize, ClassTarget)> = m
            .classes
            .iter()
            .enumerate()
            .filter_map(|(n, c)| {
                let c = match c.clone()? {
                    ClassTarget::New { name } => match have.get(name.trim()) {
                        Some(id) => ClassTarget::Existing {
                            class_id: id.clone(),
                        },
                        None => ClassTarget::New { name },
                    },
                    c => c,
                };
                Some((n, c))
            })
            .collect();
        if picked.is_empty() {
            return Err(AppError::InvalidInput(format!(
                "models[{i}]: every class is dropped"
            )));
        }
        let ids = labeling::resolve_targets(
            conn,
            &new.dataset_id,
            &picked.iter().map(|(_, c)| c.clone()).collect::<Vec<_>>(),
        )?;
        let by_id: HashMap<String, String> = labeling::classes(conn, &new.dataset_id)?
            .into_iter()
            .map(|c| (c.id, c.name))
            .collect();
        let map: Map<String, Value> = picked
            .iter()
            .zip(&ids)
            .map(|((n, _), id)| (n.to_string(), Value::from(by_id[id].clone())))
            .collect();
        let imgsz = m.tile.map_or(m.imgsz.unwrap_or(imgsz), |t| t.size);
        models.push(json!({
            "weights": path, "imgsz": imgsz, "iou": MODEL_IOU, "max_det": MAX_DET, "map": map,
            "slice": m.tile.as_ref().map(slice_of), "cleaned": cleaned,
        }));
    }
    let names: HashMap<String, String> = labeling::classes(conn, &new.dataset_id)?
        .into_iter()
        .map(|c| (c.name, c.id))
        .collect();
    let per_class_max: Map<String, Value> = match new.per_class_max {
        Some(n) => names.keys().map(|k| (k.clone(), n.into())).collect(),
        None => Map::new(),
    };
    let paths = targets
        .iter()
        .map(|t| crate::domain::inference::image_path(conn, root, &t.image_id))
        .collect::<AppResult<Vec<_>>>()?;
    let v = json!({
        "kind": "autolabel", "device": device, "models": models, "conf": new.conf,
        "batch": new.batch.unwrap_or(AUTO_BATCH),
        "fuse": { "method": "wbf", "iou": new.wbf_iou, "weights": null },
        "per_class_max": per_class_max,
    });
    let Value::Object(start) = v else {
        unreachable!()
    };
    Ok(Prepared {
        targets,
        names,
        start,
        paths,
    })
}

/// Running totals of written results.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tally {
    /// Result lines read (one per finished image).
    pub done: usize,
    /// Images given a new `auto` revision.
    pub written: usize,
    pub boxes: usize,
    /// Finished images the models found no box in (written or left as they were).
    pub empty: usize,
    /// Images whose labels changed during the run; left alone.
    pub stale: usize,
    /// Images the worker could not read.
    pub errors: usize,
}

#[derive(Deserialize)]
struct Line {
    id: usize,
    #[serde(default)]
    boxes: Vec<LineBox>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Deserialize)]
struct LineBox {
    cls: String,
    xyxy: [f64; 4],
}

/// Reads the worker's `out` file as it grows and writes each finished image once.
pub struct Applier {
    out: PathBuf,
    /// Bytes already read.
    offset: u64,
    targets: Vec<Target>,
    names: HashMap<String, String>,
    pub tally: Tally,
}

impl Applier {
    pub fn new(out: PathBuf, targets: Vec<Target>, names: HashMap<String, String>) -> Self {
        Self {
            out,
            offset: 0,
            targets,
            names,
            tally: Tally::default(),
        }
    }

    /// Writes the lines finished since the last call in one transaction. `last`: the job ended,
    /// so a line without its newline is read too (and dropped when it is not JSON).
    pub fn apply(&mut self, conn: &mut Connection, last: bool) -> AppResult<()> {
        let mut buf = Vec::new();
        match std::fs::File::open(&self.out) {
            Ok(mut f) => {
                f.seek(SeekFrom::Start(self.offset))?;
                f.read_to_end(&mut buf)?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e.into()),
        }
        let used = if last {
            buf.len()
        } else {
            buf.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1)
        };
        let tx = conn.transaction()?;
        for raw in buf[..used].split(|&b| b == b'\n').filter(|l| !l.is_empty()) {
            let Ok(line) = serde_json::from_slice::<Line>(raw) else {
                log::warn!("autolabel: skipping a line that is not a result");
                continue;
            };
            let Some(t) = self.targets.get(line.id) else {
                continue;
            };
            self.tally.done += 1;
            if line.error.is_some() {
                self.tally.errors += 1;
                continue;
            }
            let shapes: Vec<Shape> = line
                .boxes
                .iter()
                .filter_map(|b| {
                    let [x1, y1, x2, y2] = b.xyxy;
                    Some(Shape {
                        class_id: self.names.get(&b.cls)?.clone(),
                        geom: Geom::Box {
                            x: x1,
                            y: y1,
                            w: x2 - x1,
                            h: y2 - y1,
                        },
                    })
                })
                .collect();
            let n = shapes.len();
            match labeling::write_auto(&tx, &t.image_id, t.base_rev, shapes, t.add)? {
                AutoWrite::Written => {
                    self.tally.written += 1;
                    self.tally.boxes += n;
                    self.tally.empty += usize::from(n == 0);
                }
                AutoWrite::Stale => self.tally.stale += 1,
                AutoWrite::Unchanged => self.tally.empty += usize::from(n == 0),
            }
        }
        tx.commit()?;
        self.offset += used as u64;
        Ok(())
    }
}

/// Classes in `dataset_id` now, to tell which ones `prepare` made.
pub fn class_ids(conn: &Connection, dataset_id: &str) -> AppResult<HashSet<String>> {
    Ok(labeling::classes(conn, dataset_id)?
        .into_iter()
        .map(|c| c.id)
        .collect())
}

/// The run wrote nothing: the "New Class" classes `prepare` made go again (V3 review 2, V4
/// review 3), marked deleted as labels.md says. A class something uses stays.
pub fn undo_new_classes(conn: &mut Connection, ids: &[String]) {
    for id in ids {
        match labeling::delete_unused_class(conn, id) {
            Ok(true) => {}
            Ok(false) => log::info!("autolabel: new class {id} is used and stays"),
            Err(e) => log::warn!("autolabel: keeping new class {id}: {e}"),
        }
    }
}

/// The applier and its own connection, shared by the progress handler and [`finish`].
pub type Shared = std::sync::Arc<std::sync::Mutex<(Applier, Connection)>>;

/// A progress message came: when it says a batch was flushed, write it now so a crash or a
/// stop keeps it (PM 13:51).
pub fn on_progress(shared: &Shared, m: &Map<String, Value>) -> Tally {
    let mut a = shared.lock().unwrap();
    let (applier, c) = &mut *a;
    if m.get("stage").and_then(|s| s.as_str()) == Some("write")
        && let Err(e) = applier.apply(c, false)
    {
        log::error!("autolabel: writing results failed: {e}");
    }
    applier.tally
}

/// The worker ended: the last write (also after a stop or a kill), then the "New Class"
/// classes go again when the run wrote nothing and did not finish. Returns the final status,
/// whether it was stopped and the tally.
pub fn finish(
    ending: crate::domain::job::Ending,
    shared: &Shared,
    made: &[String],
) -> (crate::domain::job::Status, bool, Tally) {
    use crate::domain::job::Status;
    let (mut status, result) = ending.wait();
    let stopped = matches!(status, Status::Killed) || result.is_some_and(|r| r["stopped"] == true);
    let mut a = shared.lock().unwrap();
    let (applier, c) = &mut *a;
    if let Err(e) = applier.apply(c, true) {
        log::error!("autolabel: writing results failed: {e}");
        status = Status::Failed {
            code: "internal".into(),
            message: e.to_string(),
            fields: Default::default(),
        };
    }
    if status != Status::Done && applier.tally.written == 0 {
        undo_new_classes(c, made);
    }
    (status, stopped, applier.tally)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset;
    use crate::shared::db;
    use std::io::Write;

    fn env() -> (Connection, String, String) {
        let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        let ds = dataset::create(&conn, "d").unwrap().id;
        for id in ["none", "auto", "rev", "human"] {
            conn.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                     bytes, imported_at, source)
                 VALUES (?1, ?2, 'f', 'n', 'png', 100, 50, 1, 0, 'files')",
                [id, &ds],
            )
            .unwrap();
        }
        let car = labeling::create_class(&conn, &ds, "car").unwrap().id;
        (conn, ds, car)
    }

    fn bx(cls: &str, x: f64) -> Shape {
        Shape {
            class_id: cls.into(),
            geom: Geom::Box {
                x,
                y: 0.0,
                w: 10.0,
                h: 10.0,
            },
        }
    }

    fn new(ds: &str, add: bool, redo: bool) -> NewAutolabel {
        NewAutolabel {
            dataset_id: ds.into(),
            scope: Scope::All,
            image_ids: vec![],
            add_to_human: add,
            redo_reviewed: redo,
            models: vec![],
            conf: 0.25,
            wbf_iou: 0.55,
            per_class_max: None,
            batch: None,
        }
    }

    fn revs(conn: &Connection, id: &str) -> Vec<String> {
        conn.prepare("SELECT reason FROM label_revisions WHERE image_id = ?1 ORDER BY rev")
            .unwrap()
            .query_map([id], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    /// none / auto unreviewed / auto reviewed / human.
    fn seed(conn: &mut Connection, ds: &str, car: &str) {
        for id in ["auto", "rev"] {
            labeling::write_auto(conn, id, None, vec![bx(car, 0.0)], false).unwrap();
        }
        labeling::set_reviewed(conn, ds, &["rev".into()], true).unwrap();
        labeling::save(conn, "human", None, &[bx(car, 0.0)], false).unwrap();
    }

    #[test]
    fn groups_and_targets_agree() {
        let (mut conn, ds, car) = env();
        seed(&mut conn, &ds, &car);
        let g = groups(&conn, &ds, Scope::All, &[]).unwrap();
        assert_eq!(
            g,
            Groups {
                none: 1,
                auto: 1,
                auto_reviewed: 1,
                human: 1,
                human_mixed: 0
            }
        );
        let ids = |n: &NewAutolabel| -> Vec<String> {
            targets(&conn, n)
                .unwrap()
                .into_iter()
                .map(|t| t.image_id)
                .collect()
        };
        // Default: the human and the reviewed ones are skipped.
        assert_eq!(ids(&new(&ds, false, false)), ["none", "auto"]);
        assert_eq!(ids(&new(&ds, true, true)), ["none", "auto", "rev", "human"]);
        let t = targets(&conn, &new(&ds, true, false)).unwrap();
        assert!(t.iter().find(|t| t.image_id == "human").unwrap().add);
        // Unlabeled scope and a selection.
        assert_eq!(groups(&conn, &ds, Scope::Unlabeled, &[]).unwrap().none, 1);
        // Not Reviewed scope: the reviewed one is not even counted.
        assert_eq!(
            groups(&conn, &ds, Scope::NotReviewed, &[])
                .unwrap()
                .auto_reviewed,
            0
        );
        let g = groups(&conn, &ds, Scope::Selected, &["rev".into(), "x".into()]).unwrap();
        assert_eq!((g.auto_reviewed, g.none + g.auto + g.human), (1, 0));
    }

    #[test]
    fn results_are_written_once_as_they_arrive_and_cut_lines_are_dropped() {
        let (mut conn, ds, car) = env();
        seed(&mut conn, &ds, &car);
        let t = targets(&conn, &new(&ds, false, false)).unwrap(); // none, auto
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("out.jsonl");
        let names = HashMap::from([("car".to_string(), car.clone())]);
        let mut a = Applier::new(out.clone(), t, names);
        a.apply(&mut conn, false).unwrap(); // no file yet
        let mut f = std::fs::File::create(&out).unwrap();
        // First batch, plus half a line the worker is still writing.
        let first = r#"{"id":0,"boxes":[{"cls":"car","xyxy":[1,2,11,12]},{"cls":"dog","xyxy":[0,0,5,5]}],"n":2}"#;
        write!(f, "{first}\n{{\"id\":1,\"bo").unwrap();
        a.apply(&mut conn, false).unwrap();
        assert_eq!((a.tally.done, a.tally.written, a.tally.boxes), (1, 1, 1));
        a.apply(&mut conn, false).unwrap(); // nothing new: nothing written twice
        assert_eq!(revs(&conn, "none"), ["auto"]);
        // The job ended with the line still cut: it is dropped.
        a.apply(&mut conn, true).unwrap();
        assert_eq!(a.tally.done, 1);
        assert_eq!(revs(&conn, "auto"), ["auto"]);
        let l = labeling::get(&conn, "none").unwrap();
        assert_eq!(
            l.shapes,
            vec![Shape {
                class_id: car.clone(),
                geom: Geom::Box {
                    x: 1.0,
                    y: 2.0,
                    w: 10.0,
                    h: 10.0
                }
            }]
        );
        // Human labels were never touched.
        assert_eq!(revs(&conn, "human"), ["edit"]);
    }

    /// A fake worker through the same handlers `start_autolabel` uses.
    fn fake_run(
        conn: Connection,
        dir: &Path,
        t: Vec<Target>,
        names: HashMap<String, String>,
        body: &str,
        stop_on_write: bool,
    ) -> (
        crate::domain::job::Ending,
        Shared,
        crate::domain::job::Runner,
    ) {
        use crate::domain::job::Event;
        use crate::domain::job::tests::{fast_runner, script, spec_in};
        let out = dir.join("out.jsonl");
        let shared: Shared = std::sync::Arc::new(std::sync::Mutex::new((
            Applier::new(out.clone(), t, names),
            conn,
        )));
        let runner = fast_runner();
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = std::sync::Mutex::new(tx);
        let on = shared.clone();
        let ending = runner
            .start_waiting(
                spec_in(
                    dir,
                    &script(&body.replace("OUT", &out.display().to_string())),
                ),
                move |e| {
                    if let Event::Progress(m) = e {
                        on_progress(&on, m);
                        if m["stage"] == "write" {
                            let _ = tx.lock().unwrap().send(());
                        }
                    }
                },
            )
            .unwrap();
        if stop_on_write {
            rx.recv().unwrap(); // the batch is written; now the user stops
            runner.stop();
        }
        (ending, shared, runner)
    }

    /// V3 review 4, V4 review 2: a fake worker writes one batch, says so, and is stopped; the
    /// batch stays as unreviewed auto revisions and the last write after the kill runs too.
    #[cfg(unix)]
    #[test]
    fn a_batch_written_before_a_stop_stays() {
        use crate::domain::job::Status;
        let (mut conn, ds, car) = env();
        seed(&mut conn, &ds, &car);
        let t = targets(&conn, &new(&ds, false, false)).unwrap(); // none, auto
        let dir = tempfile::tempdir().unwrap();
        let first = r#"{"id":0,"boxes":[{"cls":"car","xyxy":[1,2,11,12]}],"n":1}"#;
        // The second result is cut (no newline yet): only the last write after the kill reads it.
        let second = r#"{"id":1,"boxes":[{"cls":"car","xyxy":[1,2,11,12]}],"n":1}"#;
        let body = format!(
            "printf '%s\\n%s' '{first}' '{second}' > 'OUT'\necho '{{\"type\":\"progress\",\"job\":\"j\",\"seq\":1,\"stage\":\"write\"}}'\nexec /bin/sleep 30"
        );
        let (ending, shared, _runner) = fake_run(
            conn,
            dir.path(),
            t,
            HashMap::from([("car".into(), car)]),
            &body,
            true,
        );
        let (status, stopped, tally) = finish(ending, &shared, &[]);
        assert_eq!((status, stopped), (Status::Killed, true));
        assert_eq!((tally.done, tally.written), (2, 2));
        let conn = &shared.lock().unwrap().1;
        assert_eq!(revs(conn, "none"), ["auto"]);
        let reviewed: bool = conn
            .query_row("SELECT reviewed FROM images WHERE id = 'none'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert!(!reviewed);
        assert_eq!(
            revs(conn, "auto"),
            ["auto", "auto"],
            "written after the kill"
        );
    }

    /// V4 review 3: a worker that starts and fails at once takes its "New Class" back (marked
    /// deleted, row kept); one that finished keeps it.
    #[cfg(unix)]
    #[test]
    fn a_failed_start_takes_new_classes_back() {
        use crate::domain::job::Status;
        for (body, kept) in [
            (
                r#"echo '{"type":"failed","job":"j","seq":1,"code":"bad_start","message":"weights refused"}'"#,
                false,
            ),
            (
                r#"echo '{"type":"done","job":"j","seq":1,"result":{}}'"#,
                true,
            ),
        ] {
            let (conn, ds, _) = env();
            let person = labeling::create_class(&conn, &ds, "person").unwrap().id;
            let t = targets(&conn, &new(&ds, false, false)).unwrap();
            let dir = tempfile::tempdir().unwrap();
            let names = HashMap::from([("person".into(), person.clone())]);
            let (ending, shared, _r) = fake_run(conn, dir.path(), t, names, body, false);
            let (status, _, _) = finish(ending, &shared, std::slice::from_ref(&person));
            assert_eq!(status == Status::Done, kept, "{status:?}");
            let conn = &shared.lock().unwrap().1;
            let live: Vec<String> = labeling::classes(conn, &ds)
                .unwrap()
                .into_iter()
                .map(|c| c.name)
                .collect();
            assert_eq!(live.contains(&"person".to_string()), kept);
            let rows: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM classes WHERE id = ?1",
                    [&person],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(rows, 1, "deleted_at only, the row stays");
        }
    }

    /// V3 review 2: "New Class" classes go again when the worker can't start; used ones stay.
    #[test]
    fn new_classes_are_undone() {
        let (mut conn, ds, car) = env();
        let before = class_ids(&conn, &ds).unwrap();
        let person = labeling::create_class(&conn, &ds, "person").unwrap().id;
        let made: Vec<String> = class_ids(&conn, &ds)
            .unwrap()
            .difference(&before)
            .cloned()
            .collect();
        assert_eq!(made, std::slice::from_ref(&person));
        labeling::save(&mut conn, "human", None, &[bx(&car, 0.0)], false).unwrap();
        undo_new_classes(&mut conn, &[person, car.clone()]);
        let left: Vec<String> = labeling::classes(&conn, &ds)
            .unwrap()
            .into_iter()
            .map(|c| c.name)
            .collect();
        assert_eq!(left, ["car"], "car has a shape and stays");
    }

    #[test]
    fn error_lines_count_and_stale_images_are_left() {
        let (mut conn, ds, car) = env();
        let t = targets(&conn, &new(&ds, false, false)).unwrap(); // all four unlabeled
        // "auto" is saved by a person during the run.
        labeling::save(&mut conn, "auto", None, &[bx(&car, 0.0)], false).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("out.jsonl");
        std::fs::write(
            &out,
            "{\"id\":0,\"error\":\"unreadable\"}\n{\"id\":1,\"boxes\":[{\"cls\":\"car\",\"xyxy\":[0,0,5,5]}],\"n\":1}\n{\"id\":2,\"boxes\":[],\"n\":0}\n",
        )
        .unwrap();
        let mut a = Applier::new(out, t, HashMap::from([("car".into(), car)]));
        a.apply(&mut conn, true).unwrap();
        assert_eq!(
            a.tally,
            Tally {
                done: 3,
                written: 0,
                boxes: 0,
                empty: 1,
                stale: 1,
                errors: 1
            }
        );
        assert_eq!(revs(&conn, "auto"), ["edit"]);
        // n:0 never makes an image negative.
        assert_eq!(labeling::get(&conn, "rev").unwrap().rev, None);
    }

    #[test]
    fn sizes_are_320_to_1920_in_32s() {
        let (_conn, ds, car) = env();
        let mut n = new(&ds, false, false);
        let pick = |imgsz: Option<u32>, size: Option<u32>| PickedModel {
            weights: ModelRef::Pretrained {
                file: "yolo26n.pt".into(),
            },
            tile: size.map(|size| TileOpts {
                size,
                overlap: 0.2,
                merge_iou: 0.5,
                edge_margin: None,
            }),
            imgsz,
            classes: vec![Some(ClassTarget::Existing {
                class_id: car.clone(),
            })],
        };
        for (imgsz, tile, ok) in [
            (Some(1920), None, true),
            (Some(1952), None, false),
            (Some(650), None, false),
            (None, Some(1920), true),
            (None, Some(288), false),
        ] {
            n.models = vec![pick(imgsz, tile)];
            assert_eq!(check(&n).is_ok(), ok, "{imgsz:?} {tile:?}");
        }
        for (margin, ok) in [(64, true), (65, false)] {
            let mut p = pick(None, Some(640));
            p.tile.as_mut().unwrap().edge_margin = Some(margin);
            n.models = vec![p];
            assert_eq!(check(&n).is_ok(), ok, "edge margin {margin}");
        }
    }

    #[test]
    fn slice_stride_and_threshold() {
        let s = slice_of(&TileOpts {
            size: 640,
            overlap: 0.2,
            merge_iou: 0.5,
            edge_margin: None,
        });
        assert_eq!(
            s,
            json!({"tile": 640, "stride": 512, "match": "iou", "threshold": 0.5})
        );
        let t = TileOpts {
            size: 640,
            overlap: 0.2,
            merge_iou: 0.5,
            edge_margin: Some(8),
        };
        assert_eq!(slice_of(&t)["edge_margin"], 8);
    }

    /// The whole run on the real engine: two models (one sliced) fused, every batch written as
    /// it arrives and the end read once more without writing anything twice.
    /// `VC_ENGINE_PYTHON=… VC_WEIGHTS_DIR=<yolo26n.pt, yolo11n.pt> VC_SAMPLES=<bus.jpg, zidane.jpg>
    /// cargo test -- --ignored real_autolabel --nocapture`.
    #[test]
    #[ignore]
    fn real_autolabel_writes_auto_revisions() {
        use crate::domain::job::{Event, Runner, Status};
        use crate::domain::workspace;
        use std::sync::{Arc, Mutex};
        let wdir = PathBuf::from(std::env::var_os("VC_WEIGHTS_DIR").expect("set VC_WEIGHTS_DIR"));
        let samples = PathBuf::from(std::env::var_os("VC_SAMPLES").expect("set VC_SAMPLES"));
        let engine = crate::domain::training::files::tests::Real::new();
        let dir = tempfile::tempdir().unwrap();
        let root = &dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("media")).unwrap();
        let mut conn = workspace::open_conn(root).unwrap();
        let ds = dataset::create(&conn, "d").unwrap().id;
        for (id, f, w, h) in [
            ("bus", "bus.jpg", 810, 1080),
            ("zid", "zidane.jpg", 1280, 720),
        ] {
            std::fs::copy(samples.join(f), root.join("media").join(f)).unwrap();
            conn.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                     bytes, imported_at, source)
                 VALUES (?1, ?2, ?3, ?4, 'jpg', ?5, ?6, 1, 0, 'files')",
                rusqlite::params![id, ds, format!("media/{f}"), f, w, h],
            )
            .unwrap();
        }
        let all: Vec<Option<ClassTarget>> = COCO
            .iter()
            .map(|n| {
                Some(ClassTarget::New {
                    name: n.to_string(),
                })
            })
            .collect();
        let mut n = new(&ds, false, false);
        n.batch = Some(1);
        n.models = vec![
            PickedModel {
                weights: ModelRef::Pretrained {
                    file: "yolo26n.pt".into(),
                },
                tile: None,
                imgsz: Some(320),
                classes: all.clone(),
            },
            PickedModel {
                weights: ModelRef::Pretrained {
                    file: "yolo11n.pt".into(),
                },
                tile: Some(TileOpts {
                    size: 640,
                    overlap: 0.2,
                    merge_iou: 0.5,
                    edge_margin: None,
                }),
                imgsz: None,
                classes: all,
            },
        ];
        let tx = conn.transaction().unwrap();
        let p = prepare(&tx, root, &n, "cpu", &|f: &str| Some(wdir.join(f))).unwrap();
        tx.commit().unwrap();
        let job = root.join("jobs").join("al");
        std::fs::create_dir_all(&job).unwrap();
        let images: Vec<Value> = p
            .paths
            .iter()
            .enumerate()
            .map(|(i, x)| json!({"id": i, "path": x}))
            .collect();
        std::fs::write(job.join("images.json"), Value::Array(images).to_string()).unwrap();
        let out = job.join("out.jsonl");
        let mut start = p.start;
        start.insert("images".into(), json!(job.join("images.json")));
        start.insert("out".into(), json!(out));

        let applier = Arc::new(Mutex::new((
            Applier::new(out, p.targets, p.names),
            workspace::open_conn(root).unwrap(),
        )));
        let (txe, rx) = std::sync::mpsc::channel();
        let txe = Mutex::new(txe);
        let a2 = applier.clone();
        let writes = Arc::new(Mutex::new(0));
        let w2 = writes.clone();
        Runner::default()
            .start(engine.spec("al", start), move |e| {
                if let Event::Progress(m) = &e
                    && m.get("stage").and_then(|s| s.as_str()) == Some("write")
                {
                    let mut g = a2.lock().unwrap();
                    let (a, c) = &mut *g;
                    a.apply(c, false).unwrap();
                    *w2.lock().unwrap() += 1;
                }
                txe.lock().unwrap().send(e).unwrap()
            })
            .unwrap();
        let status = loop {
            if let Event::Status(s) = rx.recv().unwrap()
                && s.is_final()
            {
                break s;
            }
        };
        assert_eq!(status, Status::Done);
        let mut g = applier.lock().unwrap();
        let (a, c) = &mut *g;
        let before = a.tally.written;
        a.apply(c, true).unwrap();
        let t = &a.tally;
        eprintln!(
            "writes during run: {}, tally {:?}",
            writes.lock().unwrap(),
            t
        );
        assert!(
            *writes.lock().unwrap() >= 1,
            "a batch was written before the end"
        );
        assert_eq!((t.done, t.written, t.errors), (2, 2, 0));
        assert_eq!(before, 2, "the end read adds nothing twice");
        for id in ["bus", "zid"] {
            assert_eq!(revs(&conn, id), vec![labeling::REASON_AUTO]);
            assert!(!labeling::get(&conn, id).unwrap().shapes.is_empty(), "{id}");
        }
        let rows = repository::pool(&conn, &ds).unwrap();
        assert!(rows.iter().all(|r| !r.reviewed && !r.human && r.has_auto));
        let person = labeling::classes(&conn, &ds).unwrap();
        assert!(person.iter().any(|c| c.name == "person"));
        eprintln!(
            "boxes {} in classes {:?}",
            t.boxes,
            person.iter().map(|c| &c.name).collect::<Vec<_>>()
        );
    }
}
