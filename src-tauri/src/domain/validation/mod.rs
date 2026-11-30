//! Validation scores (D3): the worker's `val` job on a model and a training set, plain or
//! sliced (ADR-007, ADR-009), and the finished scores kept in `val_scores` (PM decision 2).
//! Message shapes: ai plan `2026-11-23-p5-worker.md`, "주고받는 모양".

pub mod commands;
pub mod repository;

use crate::domain::run::{self, Model};
use crate::domain::training::{self, files};
use crate::domain::workspace::resolve_inside;
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

/// Ultralytics `val` defaults, so the score equals `yolo val` (ai plan "사용자 설정").
const VAL_BATCH: u32 = 16;
const VAL_CONF: f64 = 0.001;
const IOU: f64 = 0.7;
const MAX_DET: u32 = 300;

/// The slice settings the screen may change (ADR-009 decision 1; Tile Size and Overlap, P12).
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct SliceOpts {
    /// `iou` or `ios`.
    #[serde(rename = "match")]
    pub match_by: Match,
    /// 0.1–0.9 in steps of 0.05.
    pub threshold: f64,
    /// Tile Size: 320–1920 in 32s; `None` = the model's imgsz.
    #[serde(default)]
    pub size: Option<u32>,
    /// Overlap 0–0.5; `None` = the recorded or suggested stride.
    #[serde(default)]
    pub overlap: Option<f64>,
}

/// Image Size and Tile Size on the screen: 320–1920 in 32s (same as auto-label).
pub fn size_ok(s: u32) -> bool {
    (320..=1920).contains(&s) && s.is_multiple_of(32)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Match {
    Iou,
    Ios,
}

/// The `slice` object of a `val`/`predict-image` start message: tile = Tile Size, else the
/// model's imgsz; stride = the tile less the Overlap, else the recorded one for a model trained
/// on tiles of that size, else 80% of the tile rounded down to 32 (ADR-009 decision 4).
pub fn slice_message(model: &Model, o: &SliceOpts) -> AppResult<Value> {
    let steps = o.threshold * 20.0;
    if !(0.1..=0.9).contains(&o.threshold) || (steps - steps.round()).abs() > 1e-6 {
        return Err(AppError::InvalidInput(
            "threshold is 0.1-0.9 in steps of 0.05".into(),
        ));
    }
    if o.size.is_some_and(|s| !size_ok(s)) || o.overlap.is_some_and(|v| !(0.0..=0.5).contains(&v)) {
        return Err(AppError::InvalidInput(
            "tile size 320-1920 in 32s, overlap 0-0.5".into(),
        ));
    }
    let tile = o.size.unwrap_or(model.imgsz);
    let stride = match (o.overlap, model.tile_size, model.tile_stride) {
        (Some(v), ..) => ((f64::from(tile) * (1.0 - v)).round() as u32).clamp(1, tile),
        (None, Some(t), Some(s)) if t == tile => s,
        _ => (tile * 4 / 5 / 32 * 32).max(32),
    };
    Ok(json!({
        "tile": tile, "stride": stride, "match": o.match_by,
        "threshold": (steps.round() / 20.0),
    }))
}

/// The start message's `imgsz` and `slice`: the worker needs imgsz = tile when sliced, else
/// Image Size (`imgsz`) or the model's.
pub fn sizes(
    model: &Model,
    imgsz: Option<u32>,
    slice: Option<&SliceOpts>,
) -> AppResult<(u32, Value)> {
    match slice {
        Some(o) => {
            let m = slice_message(model, o)?;
            Ok((o.size.unwrap_or(model.imgsz), m))
        }
        None if imgsz.is_some_and(|s| !size_ok(s)) => {
            Err(AppError::InvalidInput("image size 320-1920 in 32s".into()))
        }
        None => Ok((imgsz.unwrap_or(model.imgsz), Value::Null)),
    }
}

/// A model usable by a job: the record, its file, and whether the file was scrubbed.
pub fn model_file(conn: &Connection, root: &Path, id: &str) -> AppResult<(Model, PathBuf, bool)> {
    let (m, cleaned) = run::repository::detect_model(conn, id)?.ok_or(AppError::ModelMissing)?;
    let p = resolve_inside(root, &m.file).map_err(|_| AppError::ModelMissing)?;
    if !p.is_file() {
        return Err(AppError::ModelMissing);
    }
    Ok((m, p, cleaned))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewVal {
    pub model_id: String,
    pub set_id: String,
    /// Full: Image Size; `None` = the model's imgsz. Ignored when sliced (tile = imgsz).
    #[serde(default)]
    pub imgsz: Option<u32>,
    pub slice: Option<SliceOpts>,
}

/// The `val` start message (without `max_bytes`) after the checks Rust can make first.
pub fn start_message(
    conn: &Connection,
    root: &Path,
    id: &str,
    new: &NewVal,
    device: &str,
) -> AppResult<Map<String, Value>> {
    let (model, weights, cleaned) = model_file(conn, root, &new.model_id)?;
    let set = training::repository::get(conn, &new.set_id)?
        .ok_or_else(|| AppError::InvalidInput("unknown training set".into()))?;
    let dir = root.join(files::DIR).join(&set.id);
    // Slice scores of a tiled set need the whole val originals (sets built before P5 lack them).
    let yaml = if new.slice.is_some() && set.tile.is_some() {
        files::FULL_YAML
    } else {
        "data.yaml"
    };
    let data = dir.join(yaml);
    if set.files != "ready" || !data.is_file() {
        return Err(AppError::SetFilesMissing);
    }
    if model.classes.len() != set.classes.len() {
        return Err(AppError::ClassMismatch {
            model_nc: model.classes.len(),
            data_nc: set.classes.len(),
        });
    }
    let (imgsz, slice) = sizes(&model, new.imgsz, new.slice.as_ref())?;
    let v = json!({
        "kind": "val", "weights": weights, "cleaned": cleaned, "data": data,
        "out": out_dir(root, id),
        "imgsz": imgsz, "batch": VAL_BATCH, "conf": VAL_CONF, "iou": IOU, "max_det": MAX_DET,
        "device": device, "slice": slice,
    });
    let Value::Object(m) = v else { unreachable!() };
    Ok(m)
}

/// [`start_message`], then holds the set's files for the job ([`files::release`] when it ends).
/// Call it under the workspace lock: a delete or rebuild can't slip in after the files check.
pub fn begin(
    conn: &Connection,
    root: &Path,
    id: &str,
    new: &NewVal,
    device: &str,
) -> AppResult<Map<String, Value>> {
    let m = start_message(conn, root, id, new, device)?;
    if !files::hold(&new.set_id) {
        return Err(AppError::JobBusy);
    }
    Ok(m)
}

/// Where Ultralytics writes during a job; Rust deletes it after.
pub fn out_dir(root: &Path, job: &str) -> PathBuf {
    root.join("jobs").join(job)
}

/// Inference defaults (Ultralytics `predict`).
pub const PREDICT_CONF: f64 = 0.25;

pub fn predict_settings() -> Value {
    json!({ "conf": PREDICT_CONF, "iou": IOU, "max_det": MAX_DET })
}

/// One finished validation, as kept and shown.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValScore {
    pub id: String,
    pub model_id: String,
    pub set_id: String,
    /// `plain` or `slice`.
    pub mode: String,
    /// The worker's `settings` (imgsz, batch, conf, iou, max_det, split, slice).
    pub settings: Value,
    /// precision, recall, mAP50, mAP50-95.
    pub metrics: Value,
    pub per_class: Value,
    pub images: u32,
    pub instances: u32,
    pub names_differ: bool,
    /// Slice only: boxes wider or taller than the tile overlap.
    pub wide_objects: Option<u32>,
    pub ultralytics: Option<String>,
    pub device: String,
    pub created_at: i64,
    /// UI-51·52: the worker's `DETAIL` fields; `None` for scores from before P15a.
    pub detail: Option<Value>,
}

/// The `done.result` fields kept in `detail` (A1 worker report).
const DETAIL: [&str; 7] = [
    "size_ap",
    "ms_per_image",
    "params",
    "curves",
    "confusion",
    "wrong_images",
    "wrong_images_total",
];

/// Turns a `val` `done.result` into a row. `None` when it was stopped (nothing is kept).
pub fn score_of(
    id: &str,
    new: &NewVal,
    result: &Value,
    ultralytics: &str,
    device: &str,
    now: i64,
) -> AppResult<Option<ValScore>> {
    if result.get("stopped").and_then(Value::as_bool) != Some(false) {
        return Ok(None);
    }
    let bad = |k: &str| AppError::JobFailed(format!("val result has no {k}"));
    let obj = |k: &str| {
        result
            .get(k)
            .filter(|v| v.is_object())
            .cloned()
            .ok_or_else(|| bad(k))
    };
    let n = |k: &str| {
        result
            .get(k)
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
    };
    let mode = if new.slice.is_some() {
        "slice"
    } else {
        "plain"
    };
    Ok(Some(ValScore {
        id: id.into(),
        model_id: new.model_id.clone(),
        set_id: new.set_id.clone(),
        mode: mode.into(),
        settings: obj("settings")?,
        metrics: obj("metrics")?,
        per_class: result
            .get("per_class")
            .filter(|v| v.is_array())
            .cloned()
            .ok_or_else(|| bad("per_class"))?,
        images: n("images").ok_or_else(|| bad("images"))?,
        instances: n("instances").ok_or_else(|| bad("instances"))?,
        names_differ: result.get("names_differ").and_then(Value::as_bool) == Some(true),
        wide_objects: n("wide_objects"),
        ultralytics: Some(ultralytics.into()),
        device: device.into(),
        created_at: now,
        detail: detail_of(result),
    }))
}

fn detail_of(result: &Value) -> Option<Value> {
    let d: Map<String, Value> = DETAIL
        .iter()
        .filter_map(|k| result.get(*k).map(|v| ((*k).to_owned(), v.clone())))
        .collect();
    (!d.is_empty()).then_some(Value::Object(d))
}

/// Swaps each wrong image's absolute path for its image (`image_id`, `name`, `width`, `height`):
/// set files are named `<image id>.<ext>` or `<image id>_<tile>.<ext>`. The screen reads images
/// by ID only (media protocol); a path that names no image keeps just the file name.
fn wrong_images_by_id(conn: &Connection, detail: &mut Value) -> AppResult<()> {
    let Some(list) = detail.get_mut("wrong_images").and_then(Value::as_array_mut) else {
        return Ok(());
    };
    for w in list.iter_mut().filter_map(Value::as_object_mut) {
        let file = w.remove("file").and_then(|f| f.as_str().map(PathBuf::from));
        let stem = file
            .as_ref()
            .and_then(|f| f.file_stem())
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        let id = stem.split('_').next().unwrap_or_default();
        let found: Option<(String, u32, u32)> = conn
            .query_row(
                "SELECT original_name, width, height FROM images WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        match found {
            Some((name, width, height)) => {
                w.insert("image_id".into(), json!(id));
                w.insert("name".into(), json!(name));
                w.insert("width".into(), json!(width));
                w.insert("height".into(), json!(height));
            }
            None => {
                w.insert("image_id".into(), Value::Null);
            }
        }
    }
    Ok(())
}

/// A job result that says `cleaned` scrubbed an imported model's file; later jobs skip that step.
pub fn note_cleaned(conn: &Connection, model_id: &str, result: &Value) -> AppResult<()> {
    if result.get("cleaned").and_then(Value::as_bool) == Some(true) {
        run::repository::set_model_cleaned(conn, model_id)?;
    }
    Ok(())
}

/// Records a finished job: the score (unless stopped) and the model's scrubbed flag.
pub fn record(
    conn: &Connection,
    score: Option<&ValScore>,
    lock_sha256: &str,
    model_id: &str,
    result: &Value,
) -> AppResult<()> {
    note_cleaned(conn, model_id, result)?;
    if let Some(s) = score {
        let mut s = s.clone();
        if let Some(d) = s.detail.as_mut() {
            wrong_images_by_id(conn, d)?;
        }
        repository::insert(conn, &s, lock_sha256)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::training::files::tests as ft;

    fn opts(t: f64) -> SliceOpts {
        SliceOpts {
            match_by: Match::Ios,
            threshold: t,
            size: None,
            overlap: None,
        }
    }

    fn model(imgsz: u32, tile: Option<(u32, u32)>) -> Model {
        Model {
            id: "m".into(),
            run_id: None,
            set_id: None,
            source: "imported".into(),
            kind: "imported".into(),
            file: "models/m.pt".into(),
            classes: vec!["car".into()],
            imgsz,
            task: "detect".into(),
            tile_size: tile.map(|t| t.0),
            tile_stride: tile.map(|t| t.1),
            original_name: None,
            ultralytics: None,
            created_at: 0,
            name: None,
            bytes: None,
        }
    }

    #[test]
    fn slice_stride_and_threshold() {
        let s = slice_message(&model(640, None), &opts(0.5)).unwrap();
        assert_eq!(
            s,
            json!({"tile": 640, "stride": 512, "match": "ios", "threshold": 0.5})
        );
        // Trained on 320 tiles with stride 256, validated at 320: the recorded stride.
        let s = slice_message(&model(320, Some((320, 200))), &opts(0.35)).unwrap();
        assert_eq!(
            (s["stride"].clone(), s["threshold"].clone()),
            (json!(200), json!(0.35))
        );
        // Tiles of another size: the suggestion for this tile.
        assert_eq!(
            slice_message(&model(640, Some((320, 256))), &opts(0.5)).unwrap()["stride"],
            512
        );
        assert_eq!(
            slice_message(&model(32, None), &opts(0.5)).unwrap()["stride"],
            32
        );
        for bad in [0.05, 0.95, 0.33, f64::NAN] {
            assert!(
                slice_message(&model(640, None), &opts(bad)).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn tile_size_overlap_and_image_size() {
        let m = model(640, Some((640, 448)));
        let o = |size, overlap| SliceOpts {
            size,
            overlap,
            ..opts(0.5)
        };
        // Tile Size and Overlap: tile less the overlap, and imgsz = tile for the worker.
        let (imgsz, s) = sizes(&m, Some(1280), Some(&o(Some(960), Some(0.25)))).unwrap();
        assert_eq!(
            (imgsz, &s["tile"], &s["stride"]),
            (960, &json!(960), &json!(720))
        );
        assert_eq!(
            sizes(&m, None, Some(&o(None, Some(0.0)))).unwrap().1["stride"],
            640
        );
        assert_eq!(
            sizes(&m, None, Some(&o(None, Some(0.5)))).unwrap().1["stride"],
            320
        );
        // The screen sends px / size (PM H12): every px comes back as stride = size − px.
        for (size, px) in [(640u32, 213u32), (1024, 333), (512, 255), (1920, 960)] {
            let share = f64::from(px) / f64::from(size);
            let s = sizes(&m, None, Some(&o(Some(size), Some(share))))
                .unwrap()
                .1;
            assert_eq!(s["stride"], json!(size - px), "{size}/{px}");
        }
        // No Overlap: the recorded stride for the trained tile, as before.
        assert_eq!(
            sizes(&m, None, Some(&o(None, None))).unwrap().1["stride"],
            448
        );
        // Full: Image Size, else the model's.
        assert_eq!(sizes(&m, Some(1280), None).unwrap(), (1280, Value::Null));
        assert_eq!(sizes(&m, None, None).unwrap(), (640, Value::Null));
        for bad in [Some(300), Some(1000), Some(1952)] {
            assert!(sizes(&m, bad, None).is_err(), "{bad:?}");
            assert!(sizes(&m, None, Some(&o(bad, None))).is_err(), "{bad:?}");
        }
        for bad in [-0.1, 0.55, f64::NAN] {
            assert!(sizes(&m, None, Some(&o(None, Some(bad)))).is_err(), "{bad}");
        }
    }

    /// A built tiled set (car, bus) and an imported model of `classes`.
    fn env(classes: &[&str]) -> (ft::Env, String) {
        let (e, set) = ft::tiled_env();
        files::build(&e.root(), &e.db, &set, false, &ft::fake_tiler).unwrap();
        std::fs::create_dir_all(e.root().join("models")).unwrap();
        std::fs::write(e.root().join("models/m.pt"), "pt").unwrap();
        let names: Vec<String> = classes.iter().map(|s| s.to_string()).collect();
        run::repository::insert_imported(
            &e.db.lock().unwrap(),
            &run::repository::Imported {
                id: "m",
                file: "models/m.pt",
                names: &names,
                imgsz: 640,
                original_name: "m.pt",
                ultralytics: None,
                created_at: 1,
            },
        )
        .unwrap();
        (e, set)
    }

    fn new(set: &str, slice: Option<SliceOpts>) -> NewVal {
        NewVal {
            model_id: "m".into(),
            set_id: set.into(),
            imgsz: None,
            slice,
        }
    }

    #[test]
    fn start_messages_for_plain_and_slice() {
        let (e, set) = env(&["car", "other name"]);
        let c = e.db.lock().unwrap();
        let root = e.root();
        let m = start_message(&c, &root, "j1", &new(&set, None), "mps").unwrap();
        let dir = root.join(files::DIR).join(&set);
        assert_eq!(m["kind"], "val");
        assert_eq!(m["data"], json!(dir.join("data.yaml")));
        assert_eq!(m["weights"], json!(root.join("models/m.pt")));
        assert_eq!(m["cleaned"], false);
        assert_eq!(m["out"], json!(root.join("jobs/j1")));
        assert_eq!(
            (
                m["imgsz"].clone(),
                m["batch"].clone(),
                m["conf"].clone(),
                m["iou"].clone()
            ),
            (json!(640), json!(16), json!(0.001), json!(0.7))
        );
        assert_eq!(
            (m["max_det"].clone(), m["slice"].clone()),
            (json!(300), Value::Null)
        );
        let m = start_message(&c, &root, "j1", &new(&set, Some(opts(0.5))), "mps").unwrap();
        assert_eq!(
            m["data"],
            json!(dir.join(files::FULL_YAML)),
            "whole val originals"
        );
        assert_eq!(m["slice"]["tile"], 640);
        // The screen's Image Size and Tile Size reach the worker as imgsz.
        let full = NewVal {
            imgsz: Some(1280),
            ..new(&set, None)
        };
        assert_eq!(
            start_message(&c, &root, "j1", &full, "mps").unwrap()["imgsz"],
            1280
        );
        let tiled = new(
            &set,
            Some(SliceOpts {
                size: Some(960),
                overlap: Some(0.2),
                ..opts(0.5)
            }),
        );
        let m = start_message(&c, &root, "j1", &tiled, "mps").unwrap();
        assert_eq!(
            (m["imgsz"].clone(), m["slice"]["stride"].clone()),
            (json!(960), json!(768))
        );
    }

    #[test]
    fn refusals_before_the_worker() {
        let (e, set) = env(&["car", "bus", "van"]);
        let root = e.root();
        let c = e.db.lock().unwrap();
        assert!(matches!(
            start_message(&c, &root, "j", &new(&set, None), "mps"),
            Err(AppError::ClassMismatch {
                model_nc: 3,
                data_nc: 2
            })
        ));
        c.execute(
            "UPDATE models SET classes = '[{\"no\":0,\"name\":\"car\"},{\"no\":1,\"name\":\"bus\"}]'",
            [],
        )
        .unwrap();
        // A tiled set built before val-full existed: build it again.
        std::fs::remove_file(root.join(files::DIR).join(&set).join(files::FULL_YAML)).unwrap();
        assert!(start_message(&c, &root, "j", &new(&set, None), "mps").is_ok());
        assert!(matches!(
            start_message(&c, &root, "j", &new(&set, Some(opts(0.5))), "mps"),
            Err(AppError::SetFilesMissing)
        ));
        std::fs::remove_file(root.join("models/m.pt")).unwrap();
        assert!(matches!(
            start_message(&c, &root, "j", &new(&set, None), "mps"),
            Err(AppError::ModelMissing)
        ));
    }

    #[test]
    fn begin_holds_the_set_only_when_the_job_can_start() {
        let (e, set) = env(&["car", "bus"]);
        let root = e.root();
        let rebuild = || files::build(&root, &e.db, &set, false, &ft::fake_tiler);
        // Refused before the hold: the set stays free to rebuild.
        std::fs::rename(root.join("models/m.pt"), root.join("models/x")).unwrap();
        let refused = begin(&e.db.lock().unwrap(), &root, "j", &new(&set, None), "mps");
        assert!(matches!(refused, Err(AppError::ModelMissing)));
        assert!(rebuild().is_ok());
        std::fs::rename(root.join("models/x"), root.join("models/m.pt")).unwrap();
        // Started: no rebuild until the job releases it.
        begin(&e.db.lock().unwrap(), &root, "j", &new(&set, None), "mps").unwrap();
        assert!(matches!(rebuild(), Err(AppError::TrainingSetInUse)));
        files::release(&set);
        // While its files are being built, a validation can't start on them (the DB says
        // `building` first; `hold` refuses too if a build slips in after that check).
        let during = |_: &Path| {
            let r = begin(&e.db.lock().unwrap(), &root, "j", &new(&set, None), "mps");
            assert!(matches!(r, Err(AppError::SetFilesMissing)), "{r:?}");
            assert!(!files::hold(&set), "hold refuses a set being built");
            assert!(!files::held(&set));
            Ok::<(), AppError>(())
        };
        files::build(&root, &e.db, &set, false, &|l: &Path| {
            during(l)?;
            ft::fake_tiler(l)
        })
        .unwrap();
    }

    fn result(stopped: bool) -> Value {
        json!({"stopped": stopped, "cleaned": true,
               "metrics": {"precision": 0.7, "recall": 0.6, "mAP50": 0.7, "mAP50-95": 0.5},
               "per_class": [{"cls": 0, "images": 2, "instances": 3, "mAP50-95": 0.5}],
               "images": 2, "instances": 3, "names": ["car"], "data_names": ["car"],
               "names_differ": false,
               "settings": {"imgsz": 640, "batch": 16, "conf": 0.001, "iou": 0.7, "max_det": 300,
                            "split": "val", "slice": null},
               "timing": {"load_secs": 0.2, "run_secs": 1.0}})
    }

    /// P15a on the real engine: a real `val` result keeps its detail and finds its wrong images.
    /// `VC_ENGINE_PYTHON=… VC_WEIGHTS=<yolo26n.pt> VC_VAL_YAML=<data.yaml of b0.png, b1.png>
    /// cargo test -- --ignored real_val_detail --nocapture`.
    #[test]
    #[ignore]
    fn real_val_detail() {
        use crate::domain::job::{Event, Runner, Status};
        let engine = ft::Real::new();
        let weights = std::env::var("VC_WEIGHTS").expect("set VC_WEIGHTS");
        let yaml = std::env::var("VC_VAL_YAML").expect("set VC_VAL_YAML");
        let (e, set) = env(&["car", "bus"]);
        let c = e.db.lock().unwrap();
        for id in ["b0", "b1"] {
            c.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                     bytes, imported_at, source)
                 VALUES (?1, ?2, 'media/x.png', ?3, 'png', 640, 640, 1, 0, 'files')",
                rusqlite::params![id, e.ds, format!("{id}-original.png")],
            )
            .unwrap();
        }
        let out = e.root().join("jobs/v");
        let Value::Object(start) = json!({
            "kind": "val", "weights": weights, "cleaned": true, "data": yaml, "out": out,
            "imgsz": 640, "batch": VAL_BATCH, "conf": VAL_CONF, "iou": IOU, "max_det": MAX_DET,
            "device": "cpu", "slice": null,
        }) else {
            unreachable!()
        };
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = std::sync::Mutex::new(tx);
        Runner::default()
            .start(engine.spec("v", start), move |ev| {
                let _ = tx.lock().unwrap().send(ev);
            })
            .unwrap();
        let mut done = None;
        let status = loop {
            match rx.recv().unwrap() {
                Event::Done(r) => done = Some(r),
                Event::Status(s) if s.is_final() => break s,
                _ => {}
            }
        };
        assert_eq!(status, Status::Done);
        let r = done.unwrap();
        let s = score_of("v1", &new(&set, None), &r, "x", "cpu", 1)
            .unwrap()
            .unwrap();
        record(&c, Some(&s), "lock", "m", &r).unwrap();
        let row = &repository::list(&c, "m").unwrap()[0];
        let d = row.detail.as_ref().unwrap();
        eprintln!(
            "mAP75 {} params {} ms {} labels {} wrong {} total {} first {}",
            row.metrics["mAP75"],
            d["params"],
            d["ms_per_image"],
            d["confusion"]["labels"].as_array().unwrap().len(),
            d["wrong_images"].as_array().unwrap().len(),
            d["wrong_images_total"],
            d["wrong_images"][0]
        );
        assert_eq!(d["curves"]["f1"].as_array().unwrap().len(), 101);
        assert!(row.per_class[0].get("tp").is_some());
        for w in d["wrong_images"].as_array().unwrap() {
            assert!(w.get("file").is_none());
            assert!(w["image_id"] == "b0" || w["image_id"] == "b1", "{w}");
            assert!(w["name"].as_str().unwrap().ends_with("-original.png"));
        }
    }

    /// P15a: the worker's detail is kept with the score, wrong images by image ID (no paths).
    #[test]
    fn detail_is_kept_with_wrong_images_by_id() {
        let (e, set) = env(&["car", "bus"]);
        let c = e.db.lock().unwrap();
        let mut r = result(false);
        r["ms_per_image"] = json!(30.6);
        r["params"] = json!(2_572_280);
        r["confusion"] = json!({"conf": 0.25, "iou": 0.45, "labels": ["car", "background"],
                                "matrix": [[1, 1], [2, 0]]});
        r["wrong_images"] = json!([
            {"file": "/w/sets/x/images/val_full/small.png", "name": "small.png", "fp": 1, "fn": 0,
             "boxes": [{"kind": "fp", "cls": 0, "xyxy": [1.0, 2.0, 3.0, 4.0]}]},
            {"file": "/w/sets/x/images/val/small_3.png", "name": "small_3.png", "fp": 0, "fn": 1,
             "boxes": []},
            {"file": "/elsewhere/gone.png", "name": "gone.png", "fp": 1, "fn": 0, "boxes": []}
        ]);
        r["wrong_images_total"] = json!(3);
        let s = score_of("v1", &new(&set, None), &r, "8.4.215", "cpu", 5)
            .unwrap()
            .unwrap();
        record(&c, Some(&s), "lock", "m", &r).unwrap();
        let d = repository::list(&c, "m").unwrap()[0]
            .detail
            .clone()
            .unwrap();
        assert_eq!(d["params"], 2_572_280);
        assert_eq!(d["confusion"]["matrix"][1][0], 2);
        assert_eq!(d["wrong_images_total"], 3);
        let w = d["wrong_images"].as_array().unwrap();
        assert!(w.iter().all(|x| x.get("file").is_none()), "no paths kept");
        for x in &w[..2] {
            assert_eq!(x["image_id"], "small");
            assert_eq!(
                (x["name"].as_str(), x["width"].as_u64()),
                (Some("n"), Some(200))
            );
        }
        assert_eq!(w[0]["boxes"][0]["xyxy"], json!([1.0, 2.0, 3.0, 4.0]));
        assert_eq!(
            (w[2]["image_id"].clone(), w[2]["name"].clone()),
            (Value::Null, json!("gone.png"))
        );
        // A result from before A1 keeps no detail.
        assert!(s.detail.is_some());
        let old = score_of("v2", &new(&set, None), &result(false), "x", "cpu", 6)
            .unwrap()
            .unwrap();
        assert_eq!(old.detail, None);
    }

    #[test]
    fn a_finished_validation_adds_a_row_and_a_stopped_one_none() {
        let (e, set) = env(&["car", "bus"]);
        let c = e.db.lock().unwrap();
        let n = new(&set, None);
        let s = score_of("v1", &n, &result(false), "8.4.215", "mps", 5)
            .unwrap()
            .unwrap();
        record(&c, Some(&s), "lock", "m", &result(false)).unwrap();
        let s2 = score_of("v2", &n, &result(false), "8.4.215", "mps", 6)
            .unwrap()
            .unwrap();
        record(&c, Some(&s2), "lock", "m", &result(false)).unwrap();
        assert_eq!(
            score_of("v3", &n, &result(true), "x", "mps", 7).unwrap(),
            None
        );
        let rows = repository::list(&c, "m").unwrap();
        assert_eq!(
            rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["v2", "v1"]
        );
        assert_eq!(rows[0], s2);
        assert_eq!(rows[0].metrics["mAP50-95"], 0.5);
        assert!(
            run::repository::detect_model(&c, "m").unwrap().unwrap().1,
            "scrubbed"
        );
        assert!(score_of("v4", &n, &json!({"stopped": false}), "x", "mps", 8).is_err());
        drop(c);
        // Deleting the set record takes its scores with it.
        let mut c = e.db.lock().unwrap();
        c.execute("UPDATE training_sets SET files = 'ready'", [])
            .unwrap();
        training::manage::delete_set(&mut c, &e.root(), &set, false).unwrap();
        assert!(repository::list(&c, "m").unwrap().is_empty());
    }
}
