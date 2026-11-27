//! Image inference (D4): images picked from outside are copied into `media/probe/` first (PM
//! decision 1), then the worker's `predict-image` runs on a dataset or probe image by ID.
//! Results stay on the screen only (PM decision 2).

pub mod commands;
pub mod result;
pub mod video;

use crate::domain::dataset::inspect;
use crate::domain::validation::{self, SliceOpts};
use crate::domain::workspace::{MEDIA_DIR, resolve_inside};
use crate::shared::copy_in::{self, Refused};
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

pub const PROBE_DIR: &str = "probe";
/// Probe images kept; older ones go when a new one comes in.
const KEEP: usize = 20;
/// Larger files can't be served whole by `vcmedia`.
const MAX_BYTES: u64 = crate::domain::media::FULL_CAP;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeImage {
    pub id: String,
    pub width: u32,
    pub height: u32,
    /// The picked file's name (outside text: render as text only).
    pub original_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Picked {
    Image {
        image: ProbeImage,
    },
    /// Dataset import's codes (`UNSUPPORTED_FORMAT`, `TOO_SMALL`, `TOO_LARGE`, `FILE_TOO_BIG`,
    /// `TRUNCATED_JPEG`, `CMYK_JPEG`, `CORRUPT`, `UNREADABLE`) plus `SYMLINK` and `NOT_FILE`.
    Rejected {
        reason: String,
    },
}

fn rejected(r: &str) -> Picked {
    Picked::Rejected { reason: r.into() }
}

/// Copies `src` in as a probe image: no links, at most `MAX_BYTES`, then the dataset image checks.
pub fn add_probe(conn: &Connection, root: &Path, src: &Path, id: &str) -> AppResult<Picked> {
    let dir = root.join(MEDIA_DIR).join(PROBE_DIR);
    std::fs::create_dir_all(&dir)?;
    let part = copy_in::Scratch::temp(dir.join(format!(".{id}.part")));
    match copy_in::copy_in(src, part.path(), MAX_BYTES) {
        Ok(_) => {}
        Err(Refused::Link) => return Ok(rejected("SYMLINK")),
        Err(Refused::NotFile) => return Ok(rejected("NOT_FILE")),
        Err(Refused::TooLarge) => return Ok(rejected("FILE_TOO_BIG")),
        Err(Refused::Io(_)) => return Ok(rejected("UNREADABLE")),
    }
    let info = match inspect::inspect(part.path()) {
        Ok(i) => i,
        Err(r) => {
            let code = serde_json::to_value(r).expect("unit enum");
            return Ok(rejected(code.as_str().unwrap_or("UNREADABLE")));
        }
    };
    let rel = format!("{MEDIA_DIR}/{PROBE_DIR}/{id}.{}", info.format.ext());
    let file = copy_in::Scratch::temp(root.join(&rel));
    std::fs::rename(part.path(), file.path())?;
    let name = src
        .file_name()
        .map_or_else(|| src.to_string_lossy(), |n| n.to_string_lossy())
        .into_owned();
    conn.execute(
        "INSERT INTO probe_images (id, file, format, width, height, original_name, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            id,
            rel,
            info.format.as_str(),
            info.width,
            info.height,
            name,
            crate::domain::dataset::now_ms()
        ],
    )?;
    file.keep();
    prune(conn, root, KEEP)?;
    Ok(Picked::Image {
        image: ProbeImage {
            id: id.into(),
            width: info.width,
            height: info.height,
            original_name: name,
        },
    })
}

/// Keeps the newest `keep` probe images.
fn prune(conn: &Connection, root: &Path, keep: usize) -> AppResult<()> {
    let old: Vec<(String, String)> = conn
        .prepare(
            "SELECT id, file FROM probe_images ORDER BY created_at DESC, rowid DESC
             LIMIT -1 OFFSET ?1",
        )?
        .query_map([keep as i64], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (id, file) in old {
        conn.execute("DELETE FROM probe_images WHERE id = ?1", [&id])?;
        if let Ok(p) = resolve_inside(root, &file) {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(())
}

/// On workspace open: probe images go (results were never kept); files in use stay.
pub fn recover(conn: &Connection, root: &Path) -> AppResult<()> {
    conn.execute("DELETE FROM probe_images", [])?;
    conn.execute("DELETE FROM probe_videos", [])?;
    copy_in::sweep(&root.join(MEDIA_DIR).join(PROBE_DIR), |_| false);
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPredict {
    /// A model's ID, or `pretrained:<file>` for an official weight (UI-58 Official Weights).
    pub model_id: String,
    /// A dataset image or a probe image, by ID; never a path.
    pub image_id: String,
    pub slice: Option<SliceOpts>,
    /// UI-58 Full Image Size; `None` = the model's. Ignored when sliced (tile = imgsz).
    #[serde(default)]
    pub imgsz: Option<u32>,
    /// UI-58 More › Confidence, 0.05–0.95; `None` = 0.25.
    #[serde(default)]
    pub conf: Option<f64>,
}

/// Finds an official weight's file by its file name (`components.json`).
pub type Pretrained<'a> = &'a dyn Fn(&str) -> Option<PathBuf>;

/// The weights a predict job opens: a model, or an official weight (80 COCO classes, 640,
/// never scrubbed: `cleaned` stays null like auto-label's official weights).
pub fn weights_of(
    conn: &Connection,
    root: &Path,
    id: &str,
    pretrained: Pretrained,
) -> AppResult<(crate::domain::run::Model, PathBuf, Option<bool>)> {
    if let Some(file) = id.strip_prefix("pretrained:") {
        let p = pretrained(file)
            .filter(|p| p.is_file())
            .ok_or(AppError::ModelMissing)?;
        let model = crate::domain::run::Model {
            id: id.into(),
            run_id: None,
            set_id: None,
            source: "official".into(),
            kind: "official".into(),
            file: file.into(),
            classes: crate::domain::autolabel::COCO.map(String::from).to_vec(),
            imgsz: 640,
            task: "detect".into(),
            tile_size: None,
            tile_stride: None,
            original_name: None,
            ultralytics: None,
            created_at: 0,
            name: None,
            bytes: None,
        };
        return Ok((model, p, None));
    }
    if let Some(run_id) = id.strip_prefix("run:") {
        let (m, cleaned) = crate::domain::run::repository::partial_model(conn, run_id)?
            .ok_or(AppError::ModelMissing)?;
        let p = crate::domain::run::best(root, run_id);
        if !p.is_file() {
            return Err(AppError::ModelMissing);
        }
        // shortcut: a cut run's scrub isn't recorded (no model row), so each predict scrubs
        // best.pt again (idempotent, a second or so); record it if that ever shows.
        return Ok((m, p, Some(cleaned)));
    }
    let (m, p, cleaned) = validation::model_file(conn, root, id)?;
    Ok((m, p, Some(cleaned)))
}

/// `imgsz`, `slice` and `conf` of a predict start message from the screen's choices.
pub fn predict_args(
    model: &crate::domain::run::Model,
    imgsz: Option<u32>,
    slice: Option<&SliceOpts>,
    conf: Option<f64>,
) -> AppResult<(u32, Value, Value)> {
    let (imgsz, slice) = validation::sizes(model, imgsz, slice)?;
    let conf = match conf {
        None => validation::predict_settings()["conf"].clone(),
        Some(c) if (0.05..=0.95).contains(&c) => json!(c),
        Some(_) => return Err(AppError::InvalidInput("confidence 0.05-0.95".into())),
    };
    Ok((imgsz, slice, conf))
}

/// One box in original pixels, top-left origin, `[x1, y1, x2, y2]` (EXIF applied).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PredBox {
    pub cls: u32,
    pub conf: f64,
    pub xyxy: [f64; 4],
}

/// The worker's `predict-image` result: model class names + original-coordinate boxes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Prediction {
    pub width: u32,
    pub height: u32,
    pub names: Vec<String>,
    pub boxes: Vec<PredBox>,
    pub settings: Value,
    pub tiles: u32,
    #[serde(default)]
    pub timing: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PredictOutcome {
    Done {
        prediction: Box<Prediction>,
    },
    Stopped,
    Failed {
        failure: crate::domain::job::Failure,
    },
}

/// The image file for `id` (dataset or probe), checked to be inside `media/`.
pub fn image_path(conn: &Connection, root: &Path, id: &str) -> AppResult<PathBuf> {
    let unknown = || AppError::InvalidInput("unknown image".into());
    let (file, _) = crate::domain::media::repository::image_file(conn, id)?.ok_or_else(unknown)?;
    if !Path::new(&file).starts_with(MEDIA_DIR) {
        return Err(unknown());
    }
    let p = resolve_inside(root, &file)?;
    if !p.is_file() {
        return Err(unknown());
    }
    Ok(p)
}

/// The `predict-image` start message (without `max_bytes`).
pub fn start_message(
    conn: &Connection,
    root: &Path,
    job: &str,
    new: &NewPredict,
    device: &str,
    pretrained: Pretrained,
) -> AppResult<(Map<String, Value>, PathBuf)> {
    let (model, weights, cleaned) = weights_of(conn, root, &new.model_id, pretrained)?;
    let image = image_path(conn, root, &new.image_id)?;
    let (imgsz, slice, conf) = predict_args(&model, new.imgsz, new.slice.as_ref(), new.conf)?;
    let s = validation::predict_settings();
    let v = json!({
        "kind": "predict-image", "weights": weights, "cleaned": cleaned, "image": image,
        "out": validation::out_dir(root, job),
        "imgsz": imgsz, "conf": conf, "iou": s["iou"], "max_det": s["max_det"],
        "device": device, "slice": slice,
    });
    let Value::Object(m) = v else { unreachable!() };
    Ok((m, image))
}

/// After the job: remembers a scrub it did (`cleaned`) in the workspace at `root`, then its
/// outcome. Not recording only costs a repeat scrub next time, so the prediction still goes out.
pub fn finish(
    root: &Path,
    model_id: &str,
    status: &crate::domain::job::Status,
    done: Option<&Value>,
) -> PredictOutcome {
    note_cleaned(root, model_id, status, done);
    outcome(status, done)
}

/// Remembers a scrub the job did (`cleaned`); failing only costs a repeat scrub next time.
pub fn note_cleaned(
    root: &Path,
    model_id: &str,
    status: &crate::domain::job::Status,
    done: Option<&Value>,
) {
    if let (crate::domain::job::Status::Done, Some(r)) = (status, done) {
        let noted = crate::domain::workspace::open_conn(root)
            .and_then(|c| validation::note_cleaned(&c, model_id, r));
        if let Err(e) = noted {
            log::warn!("predict {model_id}: recording cleaned failed: {e}");
        }
    }
}

/// The job's end as the screen gets it; a result that doesn't parse is a protocol error.
pub fn outcome(status: &crate::domain::job::Status, done: Option<&Value>) -> PredictOutcome {
    use crate::domain::job::{Failure, Status};
    if let Some(failure) = status.failure() {
        return PredictOutcome::Failed { failure };
    }
    let bad = PredictOutcome::Failed {
        failure: Failure {
            code: "protocol_error".into(),
            fields: Default::default(),
        },
    };
    match (status, done) {
        (Status::Done, Some(r)) if r.get("stopped").and_then(Value::as_bool) == Some(true) => {
            PredictOutcome::Stopped
        }
        (Status::Done, Some(r)) => match Prediction::deserialize(r) {
            Ok(p) => PredictOutcome::Done {
                prediction: Box::new(p),
            },
            Err(e) => {
                log::warn!("predict-image result: {e}");
                bad
            }
        },
        _ => bad,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::job::Status;
    use crate::domain::training::files::tests as ft;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut b = Vec::new();
        image::RgbImage::new(w, h)
            .write_to(&mut std::io::Cursor::new(&mut b), image::ImageFormat::Png)
            .unwrap();
        b
    }

    #[test]
    fn a_stopped_or_cut_runs_best_is_a_model_until_it_is_done() {
        let e = ft::env();
        let root = e.root();
        let c = e.db.lock().unwrap();
        c.execute(
            "INSERT INTO training_sets (id, name, dataset_id, dataset_change_no, seed, val_pct,
               bg_warn_pct, classes, excluded_unlabeled, created_at, tile_size, tile_stride)
             SELECT 's', 's', id, 0, 0, 20, 50, '[]', 0, 1, 320, 256 FROM datasets LIMIT 1",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO training_runs (id, set_id, start_weights, epochs, imgsz, batch, seed,
               device, variant, lock_sha256, classes, state, created_at)
             VALUES ('r', ?1, 'x', 100, 640, 16, 0, 'mps', 'mac-arm64', 'a',
               '[{\"no\":1,\"class_id\":\"b\",\"name\":\"bus\"},{\"no\":0,\"class_id\":\"c\",\"name\":\"car\"}]',
               'cut', 0)",
            ["s"],
        )
        .unwrap();
        let none = |_: &str| None;
        let miss = |c: &Connection| {
            weights_of(c, &root, "run:r", &none)
                .map(|_| ())
                .unwrap_err()
        };
        // No best.pt yet (cut before the first val).
        assert!(matches!(miss(&c), AppError::ModelMissing));
        let best = crate::domain::run::best(&root, "r");
        std::fs::create_dir_all(best.parent().unwrap()).unwrap();
        std::fs::write(&best, "pt").unwrap();
        let (m, p, cleaned) = weights_of(&c, &root, "run:r", &none).unwrap();
        assert_eq!(p, best);
        // Never recorded as scrubbed: the worker scrubs it before opening.
        assert_eq!(cleaned, Some(false));
        assert_eq!((m.id.as_str(), m.run_id.as_deref()), ("run:r", Some("r")));
        assert_eq!(
            (m.classes, m.imgsz),
            (vec!["car".to_string(), "bus".into()], 640)
        );
        // Tiled inference defaults to the set's tiles, like a done run's model.
        assert_eq!((m.tile_size, m.tile_stride), (Some(320), Some(256)));
        // Done runs go through their model rows; a failed one has no usable best.
        for state in ["done", "failed", "running"] {
            c.execute("UPDATE training_runs SET state = ?1", [state])
                .unwrap();
            assert!(matches!(miss(&c), AppError::ModelMissing), "{state}");
        }
    }

    #[test]
    fn probe_images_are_checked_copies_and_only_the_newest_stay() {
        let e = ft::env();
        let root = e.root();
        let out = e.dir.path().join("outside");
        std::fs::create_dir_all(&out).unwrap();
        let good = out.join("<b>x<\\b> 한글.png");
        std::fs::write(&good, png(40, 30)).unwrap();
        let c = e.db.lock().unwrap();
        let Picked::Image { image } = add_probe(&c, &root, &good, "p0").unwrap() else {
            panic!()
        };
        assert_eq!((image.width, image.height), (40, 30));
        assert_eq!(image.original_name, "<b>x<\\b> 한글.png");
        let p = image_path(&c, &root, "p0").unwrap();
        assert_eq!(
            p,
            root.join("media/probe/p0.png")
                .canonicalize()
                .unwrap_or(p.clone())
        );
        assert_eq!(std::fs::read(&p).unwrap(), png(40, 30));

        let text = out.join("a.png");
        std::fs::write(&text, "not an image").unwrap();
        assert_eq!(
            add_probe(&c, &root, &text, "p1").unwrap(),
            rejected("UNSUPPORTED_FORMAT")
        );
        #[cfg(unix)]
        {
            let link = out.join("l.png");
            std::os::unix::fs::symlink(&good, &link).unwrap();
            assert_eq!(
                add_probe(&c, &root, &link, "p1").unwrap(),
                rejected("SYMLINK")
            );
        }
        assert_eq!(
            add_probe(&c, &root, &out, "p1").unwrap(),
            rejected("NOT_FILE")
        );
        let big = out.join("big.png");
        let mut bytes = png(40, 30);
        bytes.resize(crate::domain::media::FULL_CAP as usize + 1, 0);
        std::fs::write(&big, &bytes).unwrap();
        assert_eq!(
            add_probe(&c, &root, &big, "p1").unwrap(),
            rejected("FILE_TOO_BIG")
        );
        bytes.pop();
        let at_cap = out.join("at_cap.png");
        std::fs::write(&at_cap, &bytes).unwrap();
        let Picked::Image { .. } = add_probe(&c, &root, &at_cap, "p1").unwrap() else {
            panic!("an image of exactly FULL_CAP bytes goes in")
        };
        c.execute("DELETE FROM probe_images WHERE id = 'p1'", [])
            .unwrap();
        std::fs::remove_file(root.join("media/probe/p1.png")).unwrap();
        let left = |c: &Connection| {
            let mut v: Vec<String> = std::fs::read_dir(root.join("media/probe"))
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            v.sort();
            (
                v,
                c.query_row("SELECT COUNT(*) FROM probe_images", [], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap(),
            )
        };
        assert_eq!(
            left(&c),
            (vec!["p0.png".to_string()], 1),
            "refused files leave nothing"
        );

        for i in 1..=KEEP {
            c.execute("UPDATE probe_images SET created_at = created_at - 1000", [])
                .unwrap();
            add_probe(&c, &root, &good, &format!("q{i:02}")).unwrap();
        }
        let (files, rows) = left(&c);
        assert_eq!(rows, KEEP as i64);
        assert!(!files.contains(&"p0.png".to_string()), "the oldest went");
        assert_eq!(files.len(), KEEP);

        let busy = crate::shared::copy_in::Scratch::hold(root.join("media/probe/q20.png"));
        recover(&c, &root).unwrap();
        assert_eq!(
            left(&c),
            (vec!["q20.png".to_string()], 0),
            "kept while in use"
        );
        drop(busy);
    }

    #[test]
    fn start_message_takes_ids_only() {
        let (e, set) = ft::tiled_env();
        crate::domain::training::files::build(&e.root(), &e.db, &set, false, &ft::fake_tiler)
            .unwrap();
        let root = e.root();
        std::fs::create_dir_all(root.join("models")).unwrap();
        std::fs::write(root.join("models/m.pt"), "pt").unwrap();
        let c = e.db.lock().unwrap();
        crate::domain::run::repository::insert_imported(
            &c,
            &crate::domain::run::repository::Imported {
                id: "m",
                file: "models/m.pt",
                names: &["car".into()],
                imgsz: 640,
                original_name: "m.pt",
                ultralytics: None,
                created_at: 1,
            },
        )
        .unwrap();
        let new = |image: &str, slice| NewPredict {
            model_id: "m".into(),
            image_id: image.into(),
            slice,
            imgsz: None,
            conf: None,
        };
        let start_message = |c: &Connection, root: &Path, job: &str, n: &NewPredict, d: &str| {
            start_message(c, root, job, n, d, &|_: &str| None)
        };
        let (m, img) = start_message(&c, &root, "j", &new("big", None), "mps").unwrap();
        assert_eq!(img, root.join(format!("media/{}/big.png", e.ds)));
        assert_eq!(m["image"], json!(img));
        assert_eq!(m["kind"], "predict-image");
        assert_eq!(
            (m["conf"].clone(), m["iou"].clone(), m["max_det"].clone()),
            (json!(0.25), json!(0.7), json!(300))
        );
        assert_eq!(
            (m["imgsz"].clone(), m["slice"].clone(), m["cleaned"].clone()),
            (json!(640), Value::Null, json!(false))
        );
        let o = SliceOpts {
            match_by: validation::Match::Iou,
            threshold: 0.6,
            size: None,
            overlap: None,
        };
        let (m, _) = start_message(&c, &root, "j", &new("big", Some(o)), "mps").unwrap();
        assert_eq!(
            m["slice"],
            json!({"tile": 640, "stride": 512, "match": "iou", "threshold": 0.6})
        );
        // An inference result that scrubbed the imported model is remembered for the next job.
        validation::note_cleaned(&c, "m", &json!({"cleaned": true})).unwrap();
        let (m, _) = start_message(&c, &root, "j", &new("big", None), "mps").unwrap();
        assert_eq!(m["cleaned"], json!(true));
        for bad in ["../visioncraft.db", "/etc/passwd", "nope"] {
            assert!(
                start_message(&c, &root, "j", &new(bad, None), "mps").is_err(),
                "{bad}"
            );
        }
        // A row pointing outside media/ is refused like an unknown ID.
        c.execute(
            "UPDATE images SET file = 'visioncraft.db' WHERE id = 'big'",
            [],
        )
        .unwrap();
        assert!(start_message(&c, &root, "j", &new("big", None), "mps").is_err());
    }

    #[test]
    fn image_size_confidence_and_official_weights_reach_the_start_message() {
        let (e, set) = ft::tiled_env();
        crate::domain::training::files::build(&e.root(), &e.db, &set, false, &ft::fake_tiler)
            .unwrap();
        let root = e.root();
        let weights = root.join("yolo26n.pt");
        std::fs::write(&weights, "pt").unwrap();
        let c = e.db.lock().unwrap();
        let find = |f: &str| (f == "yolo26n.pt").then(|| weights.clone());
        let new = |imgsz, conf, slice| NewPredict {
            model_id: "pretrained:yolo26n.pt".into(),
            image_id: "big".into(),
            slice,
            imgsz,
            conf,
        };
        let (m, _) = start_message(
            &c,
            &root,
            "j",
            &new(Some(960), Some(0.1), None),
            "mps",
            &find,
        )
        .unwrap();
        assert_eq!(m["weights"], json!(weights));
        assert_eq!(
            m["cleaned"],
            Value::Null,
            "official weights are never scrubbed"
        );
        assert_eq!(
            (m["imgsz"].clone(), m["conf"].clone()),
            (json!(960), json!(0.1))
        );
        // Tiled: the tile is the size, overlap 25% → stride 240.
        let o = SliceOpts {
            match_by: validation::Match::Iou,
            threshold: 0.5,
            size: Some(320),
            overlap: Some(0.25),
        };
        let (m, _) =
            start_message(&c, &root, "j", &new(None, None, Some(o)), "mps", &find).unwrap();
        assert_eq!(
            (m["imgsz"].clone(), m["conf"].clone()),
            (json!(320), json!(0.25))
        );
        assert_eq!(m["slice"]["stride"], json!(240));
        for (imgsz, conf) in [
            (Some(100), None),
            (Some(650), None),
            (None, Some(0.0)),
            (None, Some(0.99)),
        ] {
            assert!(
                start_message(&c, &root, "j", &new(imgsz, conf, None), "mps", &find).is_err(),
                "{imgsz:?} {conf:?}"
            );
        }
        let gone = NewPredict {
            model_id: "pretrained:yolo26s.pt".into(),
            ..new(None, None, None)
        };
        assert!(matches!(
            start_message(&c, &root, "j", &gone, "mps", &find),
            Err(AppError::ModelMissing)
        ));
    }

    #[test]
    fn finish_records_a_scrub_only_of_a_finished_job() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let c = crate::domain::workspace::open_conn(root).unwrap();
        crate::domain::run::repository::insert_imported(
            &c,
            &crate::domain::run::repository::Imported {
                id: "m",
                file: "models/m.pt",
                names: &["car".into()],
                imgsz: 640,
                original_name: "m.pt",
                ultralytics: None,
                created_at: 1,
            },
        )
        .unwrap();
        let cleaned = || {
            crate::domain::run::repository::detect_model(&c, "m")
                .unwrap()
                .unwrap()
                .1
        };
        let failed = Status::Failed {
            code: "data_error".into(),
            message: String::new(),
            fields: Default::default(),
        };
        let r = json!({"stopped": true, "cleaned": true});
        assert!(matches!(
            finish(root, "m", &failed, Some(&r)),
            PredictOutcome::Failed { .. }
        ));
        assert!(!cleaned());
        assert_eq!(
            finish(root, "m", &Status::Done, Some(&r)),
            PredictOutcome::Stopped
        );
        assert!(cleaned(), "a stopped job scrubbed it too");
        // No workspace DB to record in: the outcome still goes out.
        let gone = dir.path().join("nope");
        assert_eq!(
            finish(&gone, "m", &Status::Done, Some(&r)),
            PredictOutcome::Stopped
        );
    }

    #[test]
    fn outcomes() {
        let r = json!({"stopped": false, "cleaned": true, "width": 1920, "height": 1080,
            "names": ["person"], "boxes": [{"cls": 0, "conf": 0.91, "xyxy": [12.5, 30.0, 200.25, 410.75]}],
            "settings": {"imgsz": 640, "conf": 0.25, "iou": 0.7, "max_det": 300, "slice": null},
            "tiles": 1, "timing": {"load_secs": 0.2, "run_secs": 0.08}});
        let PredictOutcome::Done { prediction } = outcome(&Status::Done, Some(&r)) else {
            panic!()
        };
        assert_eq!(prediction.boxes[0].xyxy, [12.5, 30.0, 200.25, 410.75]);
        assert_eq!(
            outcome(
                &Status::Done,
                Some(&json!({"stopped": true, "cleaned": true}))
            ),
            PredictOutcome::Stopped
        );
        let failed = Status::Failed {
            code: "data_error".into(),
            message: String::new(),
            fields: json!({"reason": "image_too_large", "src": "/x"})
                .as_object()
                .unwrap()
                .clone(),
        };
        let PredictOutcome::Failed { failure } = outcome(&failed, None) else {
            panic!()
        };
        assert_eq!(
            serde_json::to_value(&failure).unwrap(),
            json!({"code": "data_error", "reason": "image_too_large", "src": "/x"})
        );
        let PredictOutcome::Failed { failure } = outcome(&Status::Done, Some(&json!({"boxes": 3})))
        else {
            panic!()
        };
        assert_eq!(failure.code, "protocol_error");
    }
}
