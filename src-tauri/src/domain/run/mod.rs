//! Training runs (D2): what Rust checks before a run, the worker's start message, and the run
//! record and models after it (plan method 6). The training itself is ai's `train.py`.

pub mod commands;
mod model;
pub mod repository;

pub use model::{Epoch, Model, NewRun, Run, RunState, RunWarning, StartWeights, Started};

use crate::domain::job::{Event, Status};
use crate::domain::training::{self, Warning};
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Results live in `<workspace>/runs/<run id>` (Ultralytics `project`/`name`).
pub const RUNS_DIR: &str = "runs";

/// The run this app is training now; opening a workspace leaves it `running`.
static ACTIVE: Mutex<Option<String>> = Mutex::new(None);

pub fn run_dir(root: &Path, id: &str) -> PathBuf {
    root.join(RUNS_DIR).join(id)
}

/// The run's Ultralytics output (job stderr), next to its weights (UI-45).
pub const LOG_FILE: &str = "train.log";
/// The log screen shows this much of the end (a long run's log keeps growing).
pub const LOG_SHOWN: u64 = 2 * 1024 * 1024;
/// Plot pictures are a few hundred KB; a bigger one is not Ultralytics'.
const PLOT_MAX: u64 = 16 * 1024 * 1024;

/// A run id as [`crate::domain::dataset::new_id`] makes them: it is a folder name.
fn run_dir_of(root: &Path, id: &str) -> AppResult<PathBuf> {
    if id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        Ok(run_dir(root, id))
    } else {
        Err(AppError::InvalidInput("run id".into()))
    }
}

/// H26: deletes runs whole: their models, scores, epochs and `runs/<id>` (weights, log, plots).
/// A running one is refused; the caller refuses while any job runs, since a job may read these
/// weights. Rows first: a crash after the commit leaves a folder nothing points at.
pub fn delete_runs(conn: &mut Connection, root: &Path, ids: &[String], now: i64) -> AppResult<()> {
    let dirs: Vec<PathBuf> = ids
        .iter()
        .map(|id| run_dir_of(root, id))
        .collect::<AppResult<_>>()?;
    let tx = conn.transaction()?;
    for id in ids {
        let run = repository::get(&tx, id)?
            .ok_or_else(|| AppError::InvalidInput("unknown run".into()))?;
        if run.state == RunState::Running {
            return Err(AppError::JobBusy);
        }
        repository::delete_run(&tx, id, now)?;
    }
    tx.commit()?;
    for dir in dirs {
        match std::fs::remove_dir_all(&dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                log::warn!("delete {}: {e}", dir.display());
            }
            _ => {}
        }
    }
    Ok(())
}

/// The end of `train.log` as plain text: colour codes dropped, a line Ultralytics redrew with
/// `\r` shown as its last state. `None` before the run wrote one.
pub fn read_log(root: &Path, id: &str) -> AppResult<Option<String>> {
    use std::io::{Read, Seek, SeekFrom};
    let path = run_dir_of(root, id)?.join(LOG_FILE);
    let Ok(mut f) = std::fs::File::open(&path) else {
        return Ok(None);
    };
    let len = f.metadata()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(LOG_SHOWN)))?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes)?;
    Ok(Some(plain_log(&String::from_utf8_lossy(&bytes))))
}

fn plain_log(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            // CSI: ESC [ params final-byte
            if chars.peek() == Some(&'[') {
                chars.next();
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out.split('\n')
        .map(|l| {
            let l = l.strip_suffix('\r').unwrap_or(l);
            l.rsplit('\r').find(|s| !s.trim().is_empty()).unwrap_or("")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Plot pictures right in the run folder (not `weights/`), by name, sorted.
pub fn plots(root: &Path, id: &str) -> AppResult<Vec<String>> {
    let dir = run_dir_of(root, id)?;
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Ok(Vec::new());
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| is_plot(n))
        .collect();
    names.sort();
    Ok(names)
}

fn is_plot(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    (lower.ends_with(".png") || lower.ends_with(".jpg"))
        && !name.contains(['/', '\\'])
        && !name.starts_with('.')
}

/// One of [`plots`]: a plain file (no link) in the run folder.
pub fn read_plot(root: &Path, id: &str, name: &str) -> AppResult<Vec<u8>> {
    let refuse = || AppError::InvalidInput("plot".into());
    if !is_plot(name) {
        return Err(refuse());
    }
    let p = run_dir_of(root, id)?.join(name);
    let meta = std::fs::symlink_metadata(&p).map_err(|_| refuse())?;
    if !meta.is_file() || meta.len() > PLOT_MAX {
        return Err(refuse());
    }
    Ok(std::fs::read(p)?)
}

/// Where Ultralytics keeps the run's best epoch while it trains (`partial_model`'s file).
pub fn best(root: &Path, id: &str) -> PathBuf {
    run_dir(root, id).join("weights").join("best.pt")
}

fn checkpoint(root: &Path, id: &str) -> PathBuf {
    run_dir(root, id).join("weights").join("checkpoint.pt")
}

/// What Rust settled before starting (plan method 6, `start_training` checks).
#[derive(Debug)]
pub struct Prepared {
    pub weights: PathBuf,
    /// Whether `weights` was scrubbed; `false` makes the worker scrub it first.
    pub cleaned: bool,
    pub start_weights: String,
    pub classes: String,
    pub warnings: Vec<RunWarning>,
}

/// Checks a new run and finds its start weights. `pretrained` maps a start-weight file name
/// to its downloaded path (`None` when it isn't a start weight of this app).
pub fn prepare(
    conn: &Connection,
    root: &Path,
    new: &NewRun,
    pretrained: &dyn Fn(&str) -> Option<PathBuf>,
) -> AppResult<Prepared> {
    if new.epochs == 0 || !(320..=1280).contains(&new.imgsz) || !new.imgsz.is_multiple_of(32) {
        return Err(AppError::InvalidInput(
            "epochs >= 1, imgsz a multiple of 32 in 320-1280".into(),
        ));
    }
    if new.batch == 0 || new.batch < -1 {
        return Err(AppError::InvalidInput("batch is a size or -1".into()));
    }
    let bad = advanced_problems(&new.advanced, new.epochs);
    if !bad.is_empty() {
        return Err(AppError::InvalidInput(bad.join(", ")));
    }
    let set = training::repository::get(conn, &new.set_id)?
        .ok_or_else(|| AppError::InvalidInput("unknown training set".into()))?;
    if set.files != "ready"
        || !root
            .join(training::files::DIR)
            .join(&set.id)
            .join("data.yaml")
            .is_file()
    {
        return Err(AppError::SetFilesMissing);
    }
    let summary = training::summary(conn, &set.id)?.warnings;
    if summary.contains(&Warning::NoTrainBoxes) {
        return Err(AppError::NoTrainBoxes);
    }
    if summary.contains(&Warning::ValEmpty) {
        return Err(AppError::ValEmpty);
    }
    let mut warnings = Vec::new();
    let (weights, cleaned, start_weights) = match &new.weights {
        StartWeights::Pretrained { file } => {
            let p = pretrained(file)
                .filter(|p| p.is_file())
                .ok_or(AppError::WeightsMissing)?;
            (p, true, format!("pretrained:{file}"))
        }
        StartWeights::Model { id } => {
            let (m, cleaned) =
                repository::detect_model(conn, id)?.ok_or(AppError::WeightsMissing)?;
            let p = crate::domain::workspace::resolve_inside(root, &m.file)
                .map_err(|_| AppError::WeightsMissing)?;
            if !p.is_file() {
                return Err(AppError::WeightsMissing);
            }
            // An imported model has no training set to mix with.
            if let Some(run_id) = &m.run_id {
                match repository::val_mixed(conn, run_id, &set.id)? {
                    0 => {}
                    images => warnings.push(RunWarning::ValMixed { images }),
                }
            }
            (p, cleaned, format!("model:{id}"))
        }
        StartWeights::Checkpoint { run_id } => {
            // Only a run that can't resume (a failed one never does): the worker scrubs this file
            // in place before opening it, which would end a stopped run's resume.
            let run = repository::get(conn, run_id)?
                .filter(|r| matches!(r.state, RunState::CannotResume | RunState::Failed))
                .ok_or(AppError::WeightsMissing)?;
            let p = checkpoint(root, &run.id);
            if !p.is_file() {
                return Err(AppError::WeightsMissing);
            }
            match repository::val_mixed(conn, &run.id, &set.id)? {
                0 => {}
                images => warnings.push(RunWarning::ValMixed { images }),
            }
            (p, false, format!("checkpoint:{run_id}"))
        }
    };
    if let Some(t) = set.tile.as_ref().filter(|t| t.size != new.imgsz) {
        warnings.push(RunWarning::ImgszNotTile {
            imgsz: new.imgsz,
            tile: t.size,
        });
    }
    Ok(Prepared {
        weights,
        cleaned,
        start_weights,
        classes: serde_json::to_string(&set.classes).expect("plain data"),
        warnings,
    })
}

/// Advanced train args a new run may change, with their ranges (same table as the worker's
/// `train.ADVANCED`, which checks again). `None` high means no upper bound.
pub const ADVANCED: &[(&str, Adv)] = &[
    ("patience", Adv::Int(0, None)),
    ("workers", Adv::Int(0, Some(16))),
    ("lr0", Adv::Float(0.0, 1.0)),
    ("lrf", Adv::Float(0.0, 1.0)),
    ("cos_lr", Adv::Bool),
    ("close_mosaic", Adv::Int(0, None)),
    ("fliplr", Adv::Float(0.0, 1.0)),
    ("flipud", Adv::Float(0.0, 1.0)),
    ("degrees", Adv::Float(0.0, 180.0)),
    ("scale", Adv::Float(0.0, 1.0)),
    ("mosaic", Adv::Float(0.0, 1.0)),
    ("mixup", Adv::Float(0.0, 1.0)),
    ("optimizer", Adv::Optimizer),
];
pub const OPTIMIZERS: &[&str] = &["auto", "SGD", "AdamW", "Adam", "MuSGD"];

#[derive(Debug, Clone, Copy)]
pub enum Adv {
    Int(i64, Option<i64>),
    Float(f64, f64),
    Bool,
    Optimizer,
}

/// The advanced keys that are unknown or out of range, as `advanced.<key>`.
pub fn advanced_problems(adv: &Map<String, Value>, epochs: u32) -> Vec<String> {
    let mut bad = Vec::new();
    for (k, v) in adv {
        let ok = match ADVANCED.iter().find(|(n, _)| n == k).map(|(_, a)| *a) {
            None => false,
            Some(Adv::Bool) => v.is_boolean(),
            Some(Adv::Optimizer) => v.as_str().is_some_and(|o| OPTIMIZERS.contains(&o)),
            Some(Adv::Int(lo, hi)) => v
                .as_i64()
                .is_some_and(|n| n >= lo && hi.is_none_or(|h| n <= h)),
            // lr0 = 0 never learns (the worker refuses it too).
            Some(Adv::Float(lo, hi)) => v
                .as_f64()
                .is_some_and(|n| n >= lo && n <= hi && !(k == "lr0" && n == 0.0)),
        };
        let ok = ok && (k != "close_mosaic" || v.as_u64().is_some_and(|n| n <= epochs as u64));
        if !ok {
            bad.push(format!("advanced.{k}"));
        }
    }
    bad
}

/// The new-run start message (plan "시작 메시지"); `max_bytes` is added by `engine::job_spec`.
pub fn start_message(
    root: &Path,
    id: &str,
    new: &NewRun,
    p: &Prepared,
    device: &str,
) -> Map<String, Value> {
    let data = root
        .join(training::files::DIR)
        .join(&new.set_id)
        .join("data.yaml");
    let v = serde_json::json!({
        "kind": "train",
        "data": data, "project": root.join(RUNS_DIR), "name": id,
        "weights": p.weights, "resume": false, "cleaned": p.cleaned,
        "epochs": new.epochs, "imgsz": new.imgsz, "batch": new.batch, "seed": new.seed,
        "device": device,
    });
    let Value::Object(mut m) = v else {
        unreachable!()
    };
    if !new.advanced.is_empty() {
        m.insert("advanced".into(), Value::Object(new.advanced.clone()));
    }
    m
}

/// The same training as an Ultralytics CLI line (PM decision 5: function and test only).
/// Paths are single-quoted for a POSIX shell.
pub fn yolo_command(start: &Map<String, Value>) -> String {
    let q = |k: &str| {
        let s = match &start[k] {
            Value::String(s) => s.clone(),
            v => v.to_string(),
        };
        if s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "/._-:".contains(c))
        {
            s
        } else {
            format!("'{}'", s.replace('\'', r"'\''"))
        }
    };
    let advanced: String = start
        .get("advanced")
        .and_then(Value::as_object)
        .map(|a| {
            a.iter()
                .map(|(k, v)| match v {
                    Value::String(s) => format!(" {k}={s}"),
                    Value::Bool(b) => format!(" {k}={}", if *b { "True" } else { "False" }),
                    v => format!(" {k}={v}"),
                })
                .collect()
        })
        .unwrap_or_default();
    format!(
        "yolo detect train data={} model={} project={} name={} exist_ok=True epochs={} imgsz={} \
         batch={} seed={} device={}{advanced}",
        q("data"),
        q("weights"),
        q("project"),
        q("name"),
        q("epochs"),
        q("imgsz"),
        q("batch"),
        q("seed"),
        q("device")
    )
}

/// Whether `id` can resume now (plan method 7). Returns the run as it is, to restore it if
/// the job doesn't start. `ultralytics` and `lock_sha256` are the installed engine's.
pub fn check_resume(
    conn: &Connection,
    root: &Path,
    id: &str,
    ultralytics: &str,
    lock_sha256: &str,
) -> AppResult<Run> {
    let run =
        repository::get(conn, id)?.ok_or_else(|| AppError::InvalidInput("unknown run".into()))?;
    let resumable =
        matches!(run.state, RunState::Stopped | RunState::Cut) && run.checkpoint_epoch.is_some();
    if !resumable {
        return Err(AppError::RunNotResumable);
    }
    let lock: String = conn.query_row(
        "SELECT lock_sha256 FROM training_runs WHERE id = ?1",
        [id],
        |r| r.get(0),
    )?;
    if run.ultralytics.as_deref() != Some(ultralytics) || lock != lock_sha256 {
        // Never resumable again with this engine: the record offers "new training from these
        // weights" instead (designer resume decisions, like the worker's own refusal).
        repository::restore(
            conn,
            &Run {
                state: RunState::CannotResume,
                fail_code: Some("cannot_resume".into()),
                fail_reason: Some("version_mismatch".into()),
                ..run
            },
        )?;
        return Err(AppError::ResumeVersionMismatch);
    }
    let set = training::repository::get(conn, &run.set_id)?;
    let data = root
        .join(training::files::DIR)
        .join(&run.set_id)
        .join("data.yaml");
    if set.is_none_or(|s| s.files != "ready") || !data.is_file() {
        return Err(AppError::SetFilesMissing);
    }
    if !checkpoint(root, id).is_file() {
        return Err(AppError::RunNotResumable);
    }
    Ok(run)
}

/// The resume start message (plan "이어 하기"): no epochs/imgsz/batch/seed, the worker takes
/// them from the checkpoint; `cleaned` is the record's.
pub fn resume_message(root: &Path, run: &Run, device: &str) -> Map<String, Value> {
    let data = root
        .join(training::files::DIR)
        .join(&run.set_id)
        .join("data.yaml");
    let v = serde_json::json!({
        "kind": "train",
        "data": data, "project": root.join(RUNS_DIR), "name": run.id,
        "weights": checkpoint(root, &run.id), "resume": true, "cleaned": run.cleaned,
        "device": device,
    });
    let Value::Object(m) = v else { unreachable!() };
    m
}

/// The record after a run ended, from its final status (plan method 6 table).
#[derive(Debug, Clone, PartialEq)]
pub struct Outcome {
    pub state: RunState,
    pub stopped_at_epoch: Option<u32>,
    pub epochs_done: Option<u32>,
    pub cleaned: bool,
    pub fail_code: Option<String>,
    pub fail_reason: Option<String>,
}

fn as_u32(v: Option<&Value>) -> Option<u32> {
    v.and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
}

pub fn outcome(
    end: &Status,
    done: Option<&Value>,
    resume: bool,
    checkpoint_epoch: Option<u32>,
) -> Outcome {
    let kept = |yes| {
        if checkpoint_epoch.is_some() {
            yes
        } else {
            RunState::NoModel
        }
    };
    let base = |state| Outcome {
        state,
        stopped_at_epoch: None,
        epochs_done: None,
        cleaned: false,
        fail_code: None,
        fail_reason: None,
    };
    match (end, done) {
        (Status::Done, Some(r)) => {
            let stopped = r.get("stopped").and_then(Value::as_bool) != Some(false);
            Outcome {
                state: if stopped {
                    kept(RunState::Stopped)
                } else {
                    RunState::Done
                },
                // null: stopped before the first epoch ("시작 전에 중지됨").
                stopped_at_epoch: if stopped {
                    as_u32(r.get("stopped_at_epoch"))
                } else {
                    None
                },
                epochs_done: as_u32(r.get("epochs_done")),
                cleaned: r.get("cleaned").and_then(Value::as_bool) == Some(true),
                fail_code: None,
                fail_reason: None,
            }
        }
        (Status::Failed { code, fields, .. }, _) => {
            let resume_refused = resume && (code == "checkpoint_rejected" || code == "wrong_task");
            let state = if code == "cannot_resume" || resume_refused {
                RunState::CannotResume
            } else {
                RunState::Failed
            };
            let reason = match (fields.get("stage"), fields.get("reason")) {
                (Some(stage), Some(Value::String(r))) => Some(format!("{stage}:{r}")),
                (_, Some(Value::String(r))) => Some(r.clone()),
                _ => None,
            };
            Outcome {
                fail_code: Some(code.clone()),
                fail_reason: reason,
                ..base(state)
            }
        }
        (Status::UpdateNeeded { .. }, _) => Outcome {
            fail_code: Some("update_needed".into()),
            ..base(RunState::Failed)
        },
        // Aborted, Killed, ProtocolError, or done without a result: ended without a done message.
        _ => base(kept(RunState::Cut)),
    }
}

/// `p` resolved, if it is a file inside `dir` (the run's result folder).
fn inside(dir: &Path, p: &str) -> Option<PathBuf> {
    let p = Path::new(p).canonicalize().ok()?;
    (p.is_file() && p.starts_with(dir.canonicalize().ok()?)).then_some(p)
}

/// Follows one run's job events and keeps its record (plan method 6).
pub struct Tracker {
    pub root: PathBuf,
    pub id: String,
    pub resume: bool,
    pub imgsz: u32,
    checkpoint_epoch: Option<u32>,
    done: Option<Value>,
}

impl Tracker {
    pub fn new(
        root: PathBuf,
        id: String,
        resume: bool,
        imgsz: u32,
        checkpoint_epoch: Option<u32>,
    ) -> Self {
        Tracker {
            root,
            id,
            resume,
            imgsz,
            checkpoint_epoch,
            done: None,
        }
    }

    /// Records what `ev` changes. Returns the final state once the job ended.
    pub fn on_event(&mut self, conn: &Connection, ev: &Event) -> AppResult<Option<RunState>> {
        match ev {
            Event::Hello(h) => repository::set_ultralytics(conn, &self.id, &h.ultralytics)?,
            Event::Progress(m) => {
                if let Some(epoch) = as_u32(m.get("epoch_end")) {
                    if let Some(metrics) = m.get("metrics").and_then(Value::as_object) {
                        let mut kept = metrics.clone();
                        // Param group 0 is the one Ultralytics logs as lr/pg0 (UI-42 LR chart).
                        if let Some(lr) = m
                            .get("lr")
                            .and_then(|l| l.get("pg0"))
                            .filter(|v| v.is_number())
                        {
                            kept.insert("lr".into(), lr.clone());
                        }
                        if let Some(pc) = m.get("per_class").filter(|v| v.is_array()) {
                            kept.insert("per_class".into(), pc.clone());
                        }
                        repository::put_epoch(
                            conn,
                            &self.id,
                            epoch,
                            &Value::Object(kept).to_string(),
                        )?;
                    }
                    let at = m.get("checkpoint").and_then(Value::as_str).map(Path::new);
                    if at == Some(checkpoint(&self.root, &self.id).as_path()) {
                        self.checkpoint_epoch = Some(epoch);
                        repository::set_checkpoint_epoch(conn, &self.id, epoch)?;
                    } else {
                        log::warn!(
                            "run {}: epoch_end checkpoint {at:?} is not the run's; ignored",
                            self.id
                        );
                    }
                }
            }
            Event::Done(r) => self.done = Some(r.clone()),
            Event::Status(s) if s.is_final() => return self.finish(conn, s).map(Some),
            Event::Status(_) => {}
        }
        Ok(None)
    }

    fn finish(&self, conn: &Connection, end: &Status) -> AppResult<RunState> {
        let o = outcome(end, self.done.as_ref(), self.resume, self.checkpoint_epoch);
        let dir = run_dir(&self.root, &self.id);
        let file = |k: &str| {
            let p = self.done.as_ref()?.get(k)?.as_str()?;
            let found = inside(&dir, p);
            if found.is_none() {
                log::warn!(
                    "run {}: {k} {p:?} is not a file in the run folder; ignored",
                    self.id
                );
            }
            found
        };
        let args = file("args_yaml").and_then(|p| std::fs::read_to_string(p).ok());
        let now = crate::domain::dataset::now_ms();
        repository::finish(
            conn,
            &self.id,
            &repository::End {
                state: o.state,
                stopped_at_epoch: o.stopped_at_epoch,
                epochs_done: o.epochs_done,
                cleaned: o.cleaned,
                fail_code: o.fail_code.as_deref(),
                fail_reason: o.fail_reason.as_deref(),
                args_yaml: args.as_deref(),
                ended_at: now,
            },
        )?;
        if o.cleaned {
            repository::set_start_cleaned(conn, &self.id)?;
        }
        if o.state == RunState::Done {
            let root = self.root.canonicalize()?;
            for kind in ["best", "last"] {
                let Some(p) = file(kind) else { continue };
                let rel = p
                    .strip_prefix(&root)
                    .expect("inside the run folder")
                    .to_string_lossy();
                repository::insert_model(
                    conn,
                    &repository::NewModel {
                        id: &crate::domain::dataset::new_id(),
                        run_id: &self.id,
                        kind,
                        file: &rel.replace('\\', "/"),
                        imgsz: self.imgsz,
                        created_at: now,
                    },
                )?;
            }
        }
        Ok(o.state)
    }
}

/// Marks `id` as the run training now; another run already training means `JOB_BUSY`.
pub fn claim_active(id: &str) -> AppResult<()> {
    let mut active = ACTIVE.lock().unwrap();
    if active.is_some() {
        return Err(AppError::JobBusy);
    }
    *active = Some(id.into());
    Ok(())
}

/// `id` ended (or never started); another run's mark stays.
pub fn release_active(id: &str) {
    let mut active = ACTIVE.lock().unwrap();
    if active.as_deref() == Some(id) {
        *active = None;
    }
}

/// The installed engine, or `ENGINE_MISSING` (the screen points to installing it).
pub fn engine(conn: &Connection) -> AppResult<crate::domain::engine::Installed> {
    crate::domain::engine::installed(conn)?.ok_or(AppError::EngineMissing)
}

/// On workspace open: runs left `running` with no job behind them become `cut`/`no_model`.
pub fn recover(conn: &Connection) -> AppResult<usize> {
    let active = ACTIVE.lock().unwrap().clone();
    repository::recover(conn, active.as_deref(), crate::domain::dataset::now_ms())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::job::Hello;
    use crate::domain::labeling;
    use crate::domain::training::files::{self, tests as ft};
    use crate::domain::training::model::TileInput;
    use serde_json::json;

    struct T {
        e: ft::Env,
        set: String,
        weights: PathBuf,
    }

    /// A built tiled set (T=320; "big" with a box in train, "small" negative in val) and a
    /// downloaded pretrained file.
    fn ready() -> T {
        let (e, set) = ft::tiled_env();
        files::build(&e.root(), &e.db, &set, false, &ft::fake_tiler).unwrap();
        let weights = e.root().join("yolo26n.pt");
        std::fs::write(&weights, "pt").unwrap();
        T { e, set, weights }
    }

    fn new(t: &T, weights: StartWeights) -> NewRun {
        NewRun {
            set_id: t.set.clone(),
            weights,
            epochs: 2,
            imgsz: 320,
            batch: 4,
            seed: 0,
            advanced: Map::new(),
            device: None,
        }
    }

    fn pre() -> StartWeights {
        StartWeights::Pretrained {
            file: "yolo26n.pt".into(),
        }
    }

    fn prep(t: &T, n: &NewRun) -> AppResult<Prepared> {
        let w = t.weights.clone();
        let pretrained = move |f: &str| (f == "yolo26n.pt").then(|| w.clone());
        prepare(&t.e.db.lock().unwrap(), &t.e.root(), n, &pretrained)
    }

    /// Inserts a `running` run as start_training does and returns its tracker.
    fn begin(t: &T, n: &NewRun) -> (String, Tracker) {
        let p = prep(t, n).unwrap();
        let id = crate::domain::dataset::new_id();
        let advanced =
            (!n.advanced.is_empty()).then(|| Value::Object(n.advanced.clone()).to_string());
        repository::insert(
            &t.e.db.lock().unwrap(),
            &repository::NewRow {
                id: &id,
                set_id: &n.set_id,
                start_weights: &p.start_weights,
                epochs: n.epochs,
                imgsz: n.imgsz,
                batch: n.batch,
                seed: n.seed,
                device: "mps",
                variant: "mac-arm64",
                lock_sha256: "abc",
                classes: &p.classes,
                advanced: advanced.as_deref(),
                created_at: 1,
            },
        )
        .unwrap();
        (
            id.clone(),
            Tracker::new(t.e.root(), id, false, n.imgsz, None),
        )
    }

    #[test]
    fn usage_keeps_the_peak_and_the_gpu_average_across_resumes() {
        let t = ready();
        let (id, _) = begin(&t, &new(&t, pre()));
        assert_eq!(
            (get(&t, &id).peak_mem_bytes, get(&t, &id).avg_gpu_pct),
            (None, None)
        );
        let c = t.e.db.lock().unwrap();
        repository::add_usage(&c, &id, Some(8), 120.0, 2, Some(16)).unwrap();
        // A resume on a bigger machine that never beats the peak keeps the peak's total.
        repository::add_usage(&c, &id, Some(5), 30.0, 1, Some(32)).unwrap();
        repository::add_usage(&c, &id, None, 0.0, 0, None).unwrap();
        assert_eq!(repository::usage(&c, &id).unwrap(), (Some(8), 150.0, 3));
        drop(c);
        let r = get(&t, &id);
        assert_eq!((r.peak_mem_bytes, r.avg_gpu_pct), (Some(8), Some(50.0)));
        assert_eq!(r.mem_total_bytes, Some(16));
        let c = t.e.db.lock().unwrap();
        repository::add_usage(&c, &id, Some(20), 0.0, 0, Some(32)).unwrap();
        drop(c);
        assert_eq!(get(&t, &id).mem_total_bytes, Some(32));
    }

    fn feed(t: &T, tr: &mut Tracker, evs: &[Event]) -> Option<RunState> {
        let c = t.e.db.lock().unwrap();
        evs.iter()
            .map(|ev| tr.on_event(&c, ev).unwrap())
            .last()
            .flatten()
    }

    fn get(t: &T, id: &str) -> Run {
        repository::get(&t.e.db.lock().unwrap(), id)
            .unwrap()
            .unwrap()
    }

    fn epoch_end(t: &T, id: &str, n: u32) -> Event {
        let ck = checkpoint(&t.e.root(), id);
        let Value::Object(m) =
            json!({"epoch_end": n, "checkpoint": ck, "metrics": {"box_loss": 1.0}})
        else {
            unreachable!()
        };
        Event::Progress(m)
    }

    /// The files a finished train.py leaves, and its done.result.
    fn finished(t: &T, id: &str, stopped: bool, at: Option<u32>) -> Value {
        let w = run_dir(&t.e.root(), id).join("weights");
        std::fs::create_dir_all(&w).unwrap();
        for f in ["best.pt", "last.pt"] {
            std::fs::write(w.join(f), "pt").unwrap();
        }
        std::fs::write(
            run_dir(&t.e.root(), id).join("args.yaml"),
            "distill_model: null\n",
        )
        .unwrap();
        json!({
            "epochs_done": 2, "stopped_at_epoch": at, "stopped": stopped, "cleaned": true,
            "last": w.join("last.pt"), "best": w.join("best.pt"),
            "args_yaml": run_dir(&t.e.root(), id).join("args.yaml"),
        })
    }

    #[test]
    fn a_finished_run_is_done_with_two_models() {
        let t = ready();
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let hello = Hello {
            protocol: 1,
            python: "3.13.14".into(),
            python_full: String::new(),
            torch: String::new(),
            ultralytics: "8.4.215".into(),
            device: "mps".into(),
            lock_sha256: "abc".into(),
        };
        let done = finished(&t, &id, false, None);
        let end = feed(
            &t,
            &mut tr,
            &[
                Event::Hello(hello),
                epoch_end(&t, &id, 1),
                epoch_end(&t, &id, 2),
                Event::Done(done),
                Event::Status(Status::Done),
            ],
        );
        assert_eq!(end, Some(RunState::Done));
        let r = get(&t, &id);
        assert_eq!(
            (r.state, r.epochs_done, r.cleaned),
            (RunState::Done, 2, true)
        );
        assert_eq!(r.ultralytics.as_deref(), Some("8.4.215"));
        let c = t.e.db.lock().unwrap();
        let models = repository::detect_models(&c).unwrap();
        let mut kinds: Vec<_> = models
            .iter()
            .map(|m| (m.kind.as_str(), m.file.as_str()))
            .collect();
        kinds.sort();
        let (b, l) = (
            format!("runs/{id}/weights/best.pt"),
            format!("runs/{id}/weights/last.pt"),
        );
        assert_eq!(kinds, [("best", b.as_str()), ("last", l.as_str())]);
        assert_eq!(models[0].tile_size, Some(320)); // copied from the set (ADR-004 decision 8)
        let args: String = c
            .query_row(
                "SELECT args_yaml FROM training_runs WHERE id = ?1",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(args, "distill_model: null\n");
    }

    #[test]
    fn deleting_a_run_model_forgets_best_and_last_but_keeps_the_run() {
        let t = ready();
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let done = finished(&t, &id, false, None);
        feed(
            &t,
            &mut tr,
            &[Event::Done(done), Event::Status(Status::Done)],
        );
        let c = t.e.db.lock().unwrap();
        let best = repository::detect_models(&c)
            .unwrap()
            .into_iter()
            .find(|m| m.kind == "best")
            .unwrap();
        repository::set_model_name(&c, &best.id, "  helmet-v3 ").unwrap();
        assert_eq!(
            repository::detect_model(&c, &best.id)
                .unwrap()
                .unwrap()
                .0
                .name
                .as_deref(),
            Some("helmet-v3")
        );
        assert!(repository::set_model_name(&c, &best.id, "  ").is_err());
        let mut files = repository::delete_model(&c, &best.id, 1).unwrap();
        files.sort();
        assert_eq!(
            files,
            [
                format!("runs/{id}/weights/best.pt"),
                format!("runs/{id}/weights/last.pt")
            ]
        );
        assert!(repository::detect_models(&c).unwrap().is_empty());
        assert!(repository::detect_model(&c, &best.id).unwrap().is_none());
        assert!(matches!(
            repository::delete_model(&c, &best.id, 2),
            Err(AppError::ModelMissing)
        ));
        drop(c);
        assert_eq!(get(&t, &id).state, RunState::Done, "the run stays");
    }

    #[test]
    fn deleting_runs_takes_models_scores_epochs_and_files_but_keeps_the_numbers() {
        let t = ready();
        let (first, mut tr) = begin(&t, &new(&t, pre()));
        feed(
            &t,
            &mut tr,
            &[
                epoch_end(&t, &first, 1),
                Event::Done(finished(&t, &first, false, None)),
                Event::Status(Status::Done),
            ],
        );
        let (second, mut tr) = begin(&t, &new(&t, pre()));
        assert!(matches!(
            delete_runs(
                &mut t.e.db.lock().unwrap(),
                &t.e.root(),
                std::slice::from_ref(&second),
                1
            ),
            Err(AppError::JobBusy)
        ));
        feed(
            &t,
            &mut tr,
            &[
                Event::Done(finished(&t, &second, false, None)),
                Event::Status(Status::Done),
            ],
        );
        let dir = run_dir(&t.e.root(), &first);
        assert!(dir.join("weights/best.pt").is_file());
        let mut c = t.e.db.lock().unwrap();
        let best = repository::detect_models(&c)
            .unwrap()
            .into_iter()
            .find(|m| m.run_id.as_deref() == Some(first.as_str()))
            .unwrap();
        c.execute(
            "INSERT INTO val_scores (id, model_id, set_id, mode, settings, metrics, per_class, images,
               instances, names_differ, lock_sha256, device, created_at)
             VALUES ('v', ?1, ?2, 'plain', '{}', '{}', '[]', 1, 1, 0, 'x', 'mps', 0)",
            [&best.id, &t.set],
        )
        .unwrap();
        // Both started in the same millisecond maybe: make the first one older.
        c.execute(
            "UPDATE training_runs SET created_at = created_at - 1 WHERE id = ?1",
            [&first],
        )
        .unwrap();
        delete_runs(&mut c, &t.e.root(), std::slice::from_ref(&first), 5).unwrap();
        assert!(!dir.exists());
        assert!(repository::get(&c, &first).unwrap().is_none());
        assert!(repository::epochs(&c, &first).unwrap().is_empty());
        let n = |sql: &str| -> u32 { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(n("SELECT COUNT(*) FROM val_scores"), 0);
        assert_eq!(n("SELECT COUNT(*) FROM models WHERE run_id IS NOT NULL"), 2);
        let left = repository::list(&c).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!((left[0].id.as_str(), left[0].no), (second.as_str(), 2));
        assert!(matches!(
            delete_runs(&mut c, &t.e.root(), &[first], 6),
            Err(AppError::InvalidInput(_))
        ));
        assert!(matches!(
            delete_runs(&mut c, &t.e.root(), &["../x".into()], 6),
            Err(AppError::InvalidInput(_))
        ));
    }

    /// H26 on a copy of a real workspace (`VC_H26_WS`, never the real one): opens it (migration
    /// 0017), deletes a set with its runs, a set without its runs, refuses a running run, then
    /// deletes the last run, printing the lists and folder sizes before and after each step.
    #[test]
    #[ignore]
    fn real_delete_on_copy() {
        use crate::domain::training::manage;
        use crate::domain::workspace::tree_bytes;
        let root = PathBuf::from(std::env::var_os("VC_H26_WS").expect("set VC_H26_WS"));
        let mut c =
            crate::shared::db::open(&root.join("visioncraft.db"), crate::shared::db::WORKSPACE)
                .unwrap();
        let show = |c: &Connection, step: &str| {
            println!("== {step}");
            for r in repository::list(c).unwrap() {
                let partial = repository::partial_model(c, &r.id).unwrap().is_some();
                println!(
                    "run 학습 {} {} {:?} set={} partial_model={partial}",
                    r.no, r.id, r.state, r.set_id
                );
            }
            for s in manage::list(c, &root).unwrap() {
                println!(
                    "set {} {} files={} runs={}",
                    s.set.id, s.set.name, s.set.files, s.runs
                );
            }
            let hidden: Vec<String> = c
                .prepare("SELECT id FROM training_sets WHERE deleted_at IS NOT NULL")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            println!("hidden sets {hidden:?}");
            for dir in ["runs", "training-sets"] {
                for e in std::fs::read_dir(root.join(dir)).unwrap().flatten() {
                    println!(
                        "disk {dir}/{} {} bytes",
                        e.file_name().to_string_lossy(),
                        tree_bytes(&e.path())
                    );
                }
            }
        };
        let set_of = |c: &Connection, run: &str| -> String {
            c.query_row(
                "SELECT set_id FROM training_runs WHERE id = ?1",
                [run],
                |r| r.get(0),
            )
            .unwrap()
        };
        let runs = repository::list(&c).unwrap();
        assert!(runs.len() >= 2, "needs two runs");
        let (a, b) = (runs[1].id.clone(), runs[0].id.clone());
        show(&c, "before");
        let set_a = set_of(&c, &a);
        manage::delete_set(&mut c, &root, &set_a, true).unwrap();
        show(&c, &format!("delete set {set_a} with its runs"));
        let set_b = set_of(&c, &b);
        manage::delete_set(&mut c, &root, &set_b, false).unwrap();
        show(&c, &format!("delete set {set_b} keeping its runs"));
        let state: String = c
            .query_row("SELECT state FROM training_runs WHERE id = ?1", [&b], |r| {
                r.get(0)
            })
            .unwrap();
        c.execute(
            "UPDATE training_runs SET state = 'running' WHERE id = ?1",
            [&b],
        )
        .unwrap();
        let refused = delete_runs(&mut c, &root, std::slice::from_ref(&b), 1);
        println!("== running run {b}: {refused:?}");
        assert!(matches!(refused, Err(AppError::JobBusy)));
        c.execute(
            "UPDATE training_runs SET state = ?2 WHERE id = ?1",
            [&b, &state],
        )
        .unwrap();
        delete_runs(&mut c, &root, std::slice::from_ref(&b), dataset_now()).unwrap();
        show(&c, &format!("delete run {b}"));
    }

    fn dataset_now() -> i64 {
        crate::domain::dataset::now_ms()
    }

    #[test]
    fn stopped_runs_keep_or_lose_their_checkpoint() {
        let t = ready();
        // Stopped in epoch 2 after epoch 1 was saved: resumable.
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let done = finished(&t, &id, true, Some(2));
        feed(
            &t,
            &mut tr,
            &[
                epoch_end(&t, &id, 1),
                Event::Done(done),
                Event::Status(Status::Done),
            ],
        );
        let r = get(&t, &id);
        assert_eq!(
            (r.state, r.stopped_at_epoch, r.checkpoint_epoch),
            (RunState::Stopped, Some(2), Some(1))
        );
        // Stopped before the first epoch: no model, stopped_at_epoch null.
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let r0 = json!({"epochs_done": 0, "stopped_at_epoch": null, "stopped": true, "cleaned": true,
                        "last": null, "best": null, "args_yaml": null});
        feed(&t, &mut tr, &[Event::Done(r0), Event::Status(Status::Done)]);
        let r = get(&t, &id);
        assert_eq!(
            (r.state, r.stopped_at_epoch, r.checkpoint_epoch),
            (RunState::NoModel, None, None)
        );
        assert!(
            repository::detect_models(&t.e.db.lock().unwrap())
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn a_killed_run_is_cut_and_not_cleaned() {
        let t = ready();
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let end = feed(
            &t,
            &mut tr,
            &[
                epoch_end(&t, &id, 1),
                epoch_end(&t, &id, 2),
                Event::Status(Status::Killed),
            ],
        );
        assert_eq!(end, Some(RunState::Cut));
        let r = get(&t, &id);
        assert_eq!(
            (r.checkpoint_epoch, r.epochs_done, r.cleaned),
            (Some(2), 2, false)
        );
        // Aborted before any epoch_end: nothing to resume.
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        assert_eq!(
            feed(&t, &mut tr, &[Event::Status(Status::Aborted)]),
            Some(RunState::NoModel)
        );
        assert_eq!(get(&t, &id).state, RunState::NoModel);
    }

    #[test]
    fn paths_outside_the_run_folder_are_ignored() {
        let t = ready();
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let Value::Object(m) =
            json!({"epoch_end": 1, "checkpoint": t.e.root().join("x/checkpoint.pt")})
        else {
            unreachable!()
        };
        let mut done = finished(&t, &id, false, None);
        std::fs::write(t.e.root().join("evil.pt"), "pt").unwrap();
        done["best"] = json!(t.e.root().join("evil.pt"));
        done["last"] = json!(run_dir(&t.e.root(), &id).join("weights/../../../evil.pt"));
        feed(
            &t,
            &mut tr,
            &[
                Event::Progress(m),
                Event::Done(done),
                Event::Status(Status::Done),
            ],
        );
        assert_eq!(get(&t, &id).checkpoint_epoch, None);
        assert!(
            repository::detect_models(&t.e.db.lock().unwrap())
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn failures_map_to_their_states() {
        let failed = |code: &str, fields: Value| Status::Failed {
            code: code.into(),
            message: String::new(),
            fields: fields.as_object().unwrap().clone(),
        };
        let rejected = failed(
            "checkpoint_rejected",
            json!({"stage": 3, "reason": "unsupported_kind"}),
        );
        let o = outcome(&rejected, None, false, None);
        assert_eq!(
            (o.state, o.fail_reason.as_deref()),
            (RunState::Failed, Some("3:unsupported_kind"))
        );
        assert_eq!(
            outcome(&rejected, None, true, Some(2)).state,
            RunState::CannotResume
        );
        let o = outcome(
            &failed("cannot_resume", json!({"reason": "finished"})),
            None,
            true,
            Some(2),
        );
        assert_eq!(
            (o.state, o.fail_reason.as_deref()),
            (RunState::CannotResume, Some("finished"))
        );
        assert_eq!(
            outcome(&failed("wrong_task", json!({})), None, true, None).state,
            RunState::CannotResume
        );
        for code in ["out_of_memory", "data_error", "internal"] {
            assert_eq!(
                outcome(&failed(code, json!({})), None, false, Some(1)).state,
                RunState::Failed
            );
        }
        let pe = Status::ProtocolError {
            detail: String::new(),
        };
        assert_eq!(outcome(&pe, None, false, Some(1)).state, RunState::Cut);
        assert_eq!(
            outcome(&Status::Done, None, false, Some(1)).state,
            RunState::Cut
        );
    }

    #[test]
    fn opening_the_workspace_cuts_runs_whose_app_died() {
        let t = ready();
        let (a, mut tr) = begin(&t, &new(&t, pre()));
        feed(&t, &mut tr, &[epoch_end(&t, &a, 3)]);
        let (b, _) = begin(&t, &new(&t, pre()));
        let (c, _) = begin(&t, &new(&t, pre()));
        // `c` is this app's running job; the other two were left by an app that died.
        assert_eq!(
            repository::recover(&t.e.db.lock().unwrap(), Some(&c), 9).unwrap(),
            2
        );
        assert_eq!(
            (get(&t, &a).state, get(&t, &a).cleaned),
            (RunState::Cut, false)
        );
        assert_eq!(get(&t, &b).state, RunState::NoModel);
        assert_eq!(get(&t, &c).state, RunState::Running);
    }

    #[test]
    fn epochs_keep_lr_and_per_class_and_the_list_names_the_best_map() {
        let t = ready();
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let ck = checkpoint(&t.e.root(), &id);
        let end = |n: u32, m50: f64, m95: f64| {
            let Value::Object(m) = json!({"epoch_end": n, "checkpoint": ck,
                "metrics": {"mAP50": m50, "mAP50-95": m95},
                "lr": {"pg0": 0.01, "pg1": 0.02},
                "per_class": [{"cls": 0, "name": "ball", "p": 0.5, "r": 0.4, "ap50": 0.3,
                               "ap": 0.2, "instances": 7}]})
            else {
                unreachable!()
            };
            Event::Progress(m)
        };
        let list = |t: &T| repository::list(&t.e.db.lock().unwrap()).unwrap()[0].best_map;
        assert_eq!(list(&t), None);
        // Ultralytics fitness 0.1·mAP50 + 0.9·mAP50-95: epoch 2 wins on mAP50-95.
        feed(
            &t,
            &mut tr,
            &[end(1, 0.9, 0.1), end(2, 0.5, 0.3), end(3, 0.1, 0.2)],
        );
        assert_eq!(list(&t), Some(0.3));
        let got = repository::epochs(&t.e.db.lock().unwrap(), &id).unwrap();
        assert_eq!(
            Value::Object(got[0].metrics.clone()),
            json!({"mAP50": 0.9, "mAP50-95": 0.1, "lr": 0.01})
        );
        assert_eq!(got[0].per_class.as_ref().unwrap()[0]["instances"], 7);
    }

    #[test]
    fn the_log_reads_as_plain_text_and_only_plots_come_out() {
        let dir = tempfile::tempdir().unwrap();
        let id = "0123456789abcdef0123456789abcdef";
        assert_eq!(read_log(dir.path(), id).unwrap(), None);
        let run = run_dir(dir.path(), id);
        std::fs::create_dir_all(run.join("weights")).unwrap();
        std::fs::write(
            run.join(LOG_FILE),
            "\u{1b}[34m\u{1b}[1mtrain:\u{1b}[0m ok\n  1/2  10%\r  1/2  50%\r  1/2 100%\r\nend\n",
        )
        .unwrap();
        assert_eq!(
            read_log(dir.path(), id).unwrap().unwrap(),
            "train: ok\n  1/2 100%\nend\n"
        );
        for bad in ["../x", "ABCDEF0123456789abcdef0123456789", "abc"] {
            assert!(read_log(dir.path(), bad).is_err(), "{bad}");
            assert!(plots(dir.path(), bad).is_err(), "{bad}");
        }
        std::fs::write(run.join("results.png"), b"png").unwrap();
        std::fs::write(run.join("val_batch0_pred.jpg"), b"jpg").unwrap();
        std::fs::write(run.join("results.csv"), b"csv").unwrap();
        std::fs::write(run.join("weights").join("w.png"), b"no").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/hosts", run.join("link.png")).unwrap();
        assert_eq!(
            plots(dir.path(), id).unwrap(),
            ["results.png", "val_batch0_pred.jpg"]
        );
        assert_eq!(read_plot(dir.path(), id, "results.png").unwrap(), b"png");
        for bad in [
            "link.png",
            "results.csv",
            "weights/w.png",
            "../x.png",
            "none.png",
        ] {
            assert!(read_plot(dir.path(), id, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn epochs_keep_their_metrics_and_a_resume_rewrites_the_cut_ones() {
        let t = ready();
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        feed(&t, &mut tr, &[epoch_end(&t, &id, 1), epoch_end(&t, &id, 2)]);
        let Value::Object(again) = json!({"epoch_end": 2,
            "checkpoint": checkpoint(&t.e.root(), &id), "metrics": {"mAP50": 0.5}})
        else {
            unreachable!()
        };
        feed(&t, &mut tr, &[Event::Progress(again)]);
        let got = repository::epochs(&t.e.db.lock().unwrap(), &id).unwrap();
        assert_eq!(
            got.iter()
                .map(|e| (e.epoch, Value::Object(e.metrics.clone())))
                .collect::<Vec<_>>(),
            [(1, json!({"box_loss": 1.0})), (2, json!({"mAP50": 0.5}))]
        );
    }

    #[test]
    fn only_a_run_that_cannot_resume_lends_its_checkpoint() {
        let t = ready();
        let (id, _) = begin(&t, &new(&t, pre()));
        let from = || new(&t, StartWeights::Checkpoint { run_id: id.clone() });
        let ck = checkpoint(&t.e.root(), &id);
        std::fs::create_dir_all(ck.parent().unwrap()).unwrap();
        std::fs::write(&ck, b"pt").unwrap();
        // Still running (and later stopped or cut): it may resume, so its checkpoint stays put.
        assert!(matches!(prep(&t, &from()), Err(AppError::WeightsMissing)));
        for state in ["stopped", "cut", "done"] {
            set_state(&t, &id, state, Some(2));
            assert!(
                matches!(prep(&t, &from()), Err(AppError::WeightsMissing)),
                "{state}"
            );
        }
        // A failed run never resumes (UI-42a: New Training from These Weights, last.pt).
        set_state(&t, &id, "failed", Some(2));
        assert!(prep(&t, &from()).is_ok());
        t.e.db
            .lock()
            .unwrap()
            .execute(
                "UPDATE training_runs SET state = 'cannot_resume', checkpoint_epoch = 2 WHERE id = ?1",
                [&id],
            )
            .unwrap();
        let p = prep(&t, &from()).unwrap();
        assert_eq!(
            (p.weights, p.cleaned, p.start_weights),
            (ck.clone(), false, format!("checkpoint:{id}"))
        );
        std::fs::remove_file(&ck).unwrap();
        assert!(matches!(prep(&t, &from()), Err(AppError::WeightsMissing)));
    }

    #[test]
    fn start_checks() {
        let t = ready();
        let mut n = new(&t, pre());
        n.imgsz = 330;
        assert!(matches!(prep(&t, &n), Err(AppError::InvalidInput(_))));
        n.imgsz = 640;
        let p = prep(&t, &n).unwrap();
        assert_eq!(
            p.warnings,
            [RunWarning::ImgszNotTile {
                imgsz: 640,
                tile: 320
            }]
        );
        let missing = new(
            &t,
            StartWeights::Pretrained {
                file: "yolo26x.pt".into(),
            },
        );
        assert!(matches!(prep(&t, &missing), Err(AppError::WeightsMissing)));
        // A model of another task is not offered and can't be picked.
        t.e.db.lock().unwrap().execute_batch(
            "INSERT INTO training_runs (id, set_id, start_weights, epochs, imgsz, batch, seed, device,
               variant, lock_sha256, classes, state, created_at)
             SELECT 'r0', id, 'x', 1, 320, 1, 0, 'mps', 'mac-arm64', 'a', '[]', 'done', 0 FROM training_sets;
             INSERT INTO models (id, run_id, kind, file, classes, imgsz, task, created_at)
             VALUES ('seg', 'r0', 'best', 'yolo26n.pt', '[]', 320, 'segment', 0);",
        )
        .unwrap();
        assert!(
            repository::detect_models(&t.e.db.lock().unwrap())
                .unwrap()
                .is_empty()
        );
        let seg = new(&t, StartWeights::Model { id: "seg".into() });
        assert!(matches!(prep(&t, &seg), Err(AppError::WeightsMissing)));
        // Files not built.
        let other = ft::set(&t.e, None);
        let unbuilt = NewRun {
            set_id: other,
            ..new(&t, pre())
        };
        assert!(matches!(prep(&t, &unbuilt), Err(AppError::SetFilesMissing)));
    }

    #[test]
    fn no_boxes_in_train_blocks() {
        let t = ready();
        let set = ft::set(
            &t.e,
            Some(TileInput {
                size: 320,
                stride: 256,
            }),
        );
        // The only image with boxes went to val (a set can't be made without one at all).
        t.e.db
            .lock()
            .unwrap()
            .execute(
                "UPDATE training_set_images SET split = 'val' WHERE set_id = ?1 AND image_id = 'big'",
                [&set],
            )
            .unwrap();
        files::build(&t.e.root(), &t.e.db, &set, false, &ft::fake_tiler).unwrap();
        let n = NewRun {
            set_id: set,
            ..new(&t, pre())
        };
        assert!(matches!(prep(&t, &n), Err(AppError::NoTrainBoxes)));
    }

    #[test]
    fn a_set_without_val_is_refused() {
        let t = ready();
        let set = ft::set(
            &t.e,
            Some(TileInput {
                size: 320,
                stride: 256,
            }),
        );
        // A set made before ADR-015 could have every image in train: no scores, so no start.
        t.e.db
            .lock()
            .unwrap()
            .execute(
                "UPDATE training_set_images SET split = 'train' WHERE set_id = ?1",
                [&set],
            )
            .unwrap();
        files::build(&t.e.root(), &t.e.db, &set, false, &ft::fake_tiler).unwrap();
        let n = NewRun {
            set_id: set,
            ..new(&t, pre())
        };
        assert!(matches!(prep(&t, &n), Err(AppError::ValEmpty)));
    }

    #[test]
    fn a_model_start_passes_its_cleaned_state_and_warns_on_val_mixing() {
        let t = ready();
        let (id, mut tr) = begin(&t, &new(&t, pre()));
        let mut done = finished(&t, &id, false, None);
        done["cleaned"] = json!(false);
        feed(
            &t,
            &mut tr,
            &[Event::Done(done), Event::Status(Status::Done)],
        );
        let model = repository::detect_models(&t.e.db.lock().unwrap()).unwrap()[0]
            .id
            .clone();
        // A second set whose val holds "big", the first set's train image.
        ft::add(&t.e, "c");
        let car = t.e.car.clone();
        labeling::save(
            &mut t.e.db.lock().unwrap(),
            "c",
            None,
            &[ft::bx(&car, 0.0, 0.0, 50.0, 50.0)],
            false,
        )
        .unwrap();
        let new_set = training::like_before(&t.e.db.lock().unwrap(), &t.e.ds, "b", 0, 50, None);
        let b = training::create(&mut t.e.db.lock().unwrap(), &new_set)
            .unwrap()
            .id;
        t.e.db
            .lock()
            .unwrap()
            .execute(
                "UPDATE training_set_images SET split = CASE image_id WHEN 'big' THEN 'val' ELSE 'train' END
                 WHERE set_id = ?1",
                [&b],
            )
            .unwrap();
        files::build(&t.e.root(), &t.e.db, &b, false, &ft::fake_tiler).unwrap();
        let n = NewRun {
            set_id: b,
            ..new(&t, StartWeights::Model { id: model })
        };
        let p = prep(&t, &n).unwrap();
        assert_eq!(p.warnings, [RunWarning::ValMixed { images: 1 }]);
        assert!(!p.cleaned);
        let start = start_message(&t.e.root(), "r1", &n, &p, "mps");
        assert_eq!(start["cleaned"], json!(false));
        assert_eq!(start["resume"], json!(false));
    }

    #[test]
    fn an_imported_model_starts_training_unscrubbed_until_a_job_cleans_it() {
        let t = ready();
        let c = t.e.db.lock().unwrap();
        std::fs::create_dir_all(t.e.root().join("models")).unwrap();
        std::fs::write(t.e.root().join("models/m1.pt"), "pt").unwrap();
        let names = ["car".to_string()];
        repository::insert_imported(
            &c,
            &repository::Imported {
                id: "m1",
                file: "models/m1.pt",
                names: &names,
                imgsz: 640,
                original_name: "<b>best</b>.pt",
                ultralytics: Some("8.4.215"),
                created_at: 1,
            },
        )
        .unwrap();
        let m = &repository::detect_models(&c).unwrap()[0];
        assert_eq!((m.run_id.as_deref(), m.set_id.as_deref()), (None, None));
        assert_eq!(
            (m.source.as_str(), m.classes.as_slice()),
            ("imported", &names[..])
        );
        assert_eq!(m.original_name.as_deref(), Some("<b>best</b>.pt"));
        drop(c);
        let n = new(&t, StartWeights::Model { id: "m1".into() });
        let p = prep(&t, &n).unwrap();
        assert!(!p.cleaned && p.warnings.is_empty());
        assert_eq!(p.start_weights, "model:m1");
        // A run from it that ends with a result has scrubbed the file.
        let (id, mut tr) = begin(&t, &n);
        let done = finished(&t, &id, false, None);
        feed(
            &t,
            &mut tr,
            &[Event::Done(done), Event::Status(Status::Done)],
        );
        assert!(prep(&t, &n).unwrap().cleaned);
    }

    #[test]
    fn migration_keeps_models_made_before_it() {
        // A DB at 0004 with one model, then opened by this app.
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("w.db");
        {
            let c = crate::shared::db::open(&p, &crate::shared::db::WORKSPACE[..4]).unwrap();
            c.execute_batch(
                "INSERT INTO datasets VALUES ('d', 'd', 0, 1);
                 INSERT INTO training_sets (id, name, dataset_id, dataset_change_no, seed, val_pct,
                   bg_warn_pct, classes, excluded_unlabeled, created_at)
                 VALUES ('s', 's', 'd', 0, 0, 20, 50, '[{\"no\":0,\"class_id\":\"c\",\"name\":\"car\"}]', 0, 1);
                 INSERT INTO training_runs (id, set_id, start_weights, epochs, imgsz, batch, seed,
                   device, variant, lock_sha256, classes, state, cleaned, created_at)
                 VALUES ('r', 's', 'pretrained:yolo26n.pt', 1, 640, 4, 0, 'mps', 'mac-arm64', 'x',
                   '[{\"no\":0,\"class_id\":\"c\",\"name\":\"car\"}]', 'done', 1, 1);
                 INSERT INTO models (id, run_id, kind, file, classes, imgsz, task, created_at)
                 VALUES ('m', 'r', 'best', 'runs/r/weights/best.pt',
                   '[{\"no\":0,\"class_id\":\"c\",\"name\":\"car\"}]', 640, 'detect', 1);",
            )
            .unwrap();
        }
        let c = crate::shared::db::open(&p, crate::shared::db::WORKSPACE).unwrap();
        let (m, cleaned) = repository::detect_model(&c, "m").unwrap().unwrap();
        assert_eq!(m.run_id.as_deref(), Some("r"));
        assert_eq!(m.set_id.as_deref(), Some("s"));
        assert_eq!(
            (m.source.as_str(), m.classes.as_slice()),
            ("run", &["car".to_string()][..])
        );
        assert!(cleaned);
    }

    #[test]
    fn start_message_and_yolo_command() {
        let root = Path::new("/ws");
        let n = NewRun {
            set_id: "s1".into(),
            weights: StartWeights::Pretrained {
                file: "yolo26n.pt".into(),
            },
            epochs: 100,
            imgsz: 640,
            batch: 16,
            seed: 0,
            advanced: Map::new(),
            device: None,
        };
        let p = Prepared {
            weights: "/data/components/weights/yolo26n.pt".into(),
            cleaned: true,
            start_weights: String::new(),
            classes: String::new(),
            warnings: vec![],
        };
        let start = start_message(root, "r1", &n, &p, "mps");
        assert_eq!(
            Value::Object(start.clone()),
            json!({"kind": "train", "data": "/ws/training-sets/s1/data.yaml", "project": "/ws/runs",
                   "name": "r1", "weights": "/data/components/weights/yolo26n.pt", "resume": false,
                   "cleaned": true, "epochs": 100, "imgsz": 640, "batch": 16, "seed": 0, "device": "mps"})
        );
        assert_eq!(
            yolo_command(&start),
            "yolo detect train data=/ws/training-sets/s1/data.yaml model=/data/components/weights/yolo26n.pt \
             project=/ws/runs name=r1 exist_ok=True epochs=100 imgsz=640 batch=16 seed=0 device=mps"
        );
        let mut odd = start.clone();
        odd["project"] = json!("/my runs/it's");
        assert!(yolo_command(&odd).contains(r"project='/my runs/it'\''s'"));
    }

    #[test]
    fn advanced_settings_go_to_the_worker_and_the_command() {
        let adv = json!({"patience": 50, "optimizer": "AdamW", "lr0": 0.01, "cos_lr": true});
        let n = NewRun {
            set_id: "s1".into(),
            weights: StartWeights::Pretrained {
                file: "y.pt".into(),
            },
            epochs: 10,
            imgsz: 640,
            batch: -1,
            seed: 0,
            advanced: adv.as_object().unwrap().clone(),
            device: None,
        };
        let p = Prepared {
            weights: "/w/y.pt".into(),
            cleaned: true,
            start_weights: String::new(),
            classes: String::new(),
            warnings: vec![],
        };
        let start = start_message(Path::new("/ws"), "r1", &n, &p, "cpu");
        assert_eq!(start["advanced"], adv);
        assert!(
            yolo_command(&start)
                .ends_with("device=cpu cos_lr=True lr0=0.01 optimizer=AdamW patience=50")
        );
    }

    #[test]
    fn advanced_ranges() {
        let bad = |v: Value, epochs| advanced_problems(v.as_object().unwrap(), epochs);
        let ok = json!({"patience": 0, "workers": 16, "optimizer": "auto", "lr0": 1, "lrf": 0.01,
            "fliplr": 0, "flipud": 1.0, "degrees": 180, "scale": 0.5, "mosaic": 1, "mixup": 0,
            "close_mosaic": 10, "cos_lr": false});
        assert!(bad(ok, 10).is_empty());
        let wrong = json!({"workers": 17, "lr0": 0, "optimizer": "Lion", "patience": -1,
            "degrees": 181, "close_mosaic": 11, "scale": "0.5", "cos_lr": 1, "box": 7.5,
            "mixup": 1.01});
        let mut got = bad(wrong, 10);
        got.sort();
        assert_eq!(
            got,
            [
                "box",
                "close_mosaic",
                "cos_lr",
                "degrees",
                "lr0",
                "mixup",
                "optimizer",
                "patience",
                "scale",
                "workers"
            ]
            .map(|k| format!("advanced.{k}"))
        );
        // A float is not a whole number of epochs.
        assert_eq!(bad(json!({"patience": 5.0}), 10), ["advanced.patience"]);
    }

    #[test]
    fn a_second_start_leaves_the_training_run_marked() {
        claim_active("a").unwrap();
        assert!(matches!(claim_active("b"), Err(AppError::JobBusy)));
        release_active("b");
        assert_eq!(ACTIVE.lock().unwrap().as_deref(), Some("a"));
        release_active("a");
        assert_eq!(*ACTIVE.lock().unwrap(), None);
    }

    #[test]
    fn no_engine_means_engine_missing() {
        let conn = crate::shared::db::open_in_memory().unwrap();
        assert!(matches!(engine(&conn), Err(AppError::EngineMissing)));
    }

    fn set_state(t: &T, id: &str, state: &str, ckpt: Option<u32>) {
        t.e.db.lock().unwrap().execute(
            "UPDATE training_runs SET state = ?2, checkpoint_epoch = ?3, ultralytics = '8.4.215',
               stopped_at_epoch = 3, ended_at = 5 WHERE id = ?1",
            rusqlite::params![id, state, ckpt],
        )
        .unwrap();
    }

    fn check(t: &T, id: &str, ul: &str) -> AppResult<Run> {
        check_resume(&t.e.db.lock().unwrap(), &t.e.root(), id, ul, "abc")
    }

    #[test]
    fn only_stopped_or_cut_runs_with_a_checkpoint_resume() {
        let t = ready();
        let (id, _) = begin(&t, &new(&t, pre()));
        let ck = checkpoint(&t.e.root(), &id);
        std::fs::create_dir_all(ck.parent().unwrap()).unwrap();
        std::fs::write(&ck, "pt").unwrap();
        for state in ["stopped", "cut"] {
            set_state(&t, &id, state, Some(2));
            assert!(check(&t, &id, "8.4.215").is_ok(), "{state}");
            set_state(&t, &id, state, None);
            assert!(
                matches!(check(&t, &id, "8.4.215"), Err(AppError::RunNotResumable)),
                "{state}"
            );
        }
        for state in ["running", "done", "no_model", "cannot_resume", "failed"] {
            set_state(&t, &id, state, Some(2));
            assert!(
                matches!(check(&t, &id, "8.4.215"), Err(AppError::RunNotResumable)),
                "{state}"
            );
        }
        set_state(&t, &id, "stopped", Some(2));
        assert!(matches!(
            check(&t, &id, "8.4.216"),
            Err(AppError::ResumeVersionMismatch)
        ));
        // The record now offers "new training from these weights" (PM review 1).
        let after = repository::get(&t.e.db.lock().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert_eq!(after.state, RunState::CannotResume);
        assert_eq!(after.fail_reason.as_deref(), Some("version_mismatch"));
        assert_eq!(after.checkpoint_epoch, Some(2));
        set_state(&t, &id, "stopped", Some(2));
        let other_lock = check_resume(&t.e.db.lock().unwrap(), &t.e.root(), &id, "8.4.215", "abd");
        assert!(matches!(other_lock, Err(AppError::ResumeVersionMismatch)));
        set_state(&t, &id, "stopped", Some(2));
        std::fs::remove_file(&ck).unwrap();
        assert!(matches!(
            check(&t, &id, "8.4.215"),
            Err(AppError::RunNotResumable)
        ));
        std::fs::write(&ck, "pt").unwrap();
        std::fs::remove_file(t.e.root().join(files::DIR).join(&t.set).join("data.yaml")).unwrap();
        assert!(matches!(
            check(&t, &id, "8.4.215"),
            Err(AppError::SetFilesMissing)
        ));
    }

    #[test]
    fn resume_message_and_record() {
        let t = ready();
        let (id, _) = begin(&t, &new(&t, pre()));
        set_state(&t, &id, "cut", Some(2));
        let old = get(&t, &id);
        let root = t.e.root();
        let m = resume_message(&root, &old, "mps");
        let w = root.join(format!("runs/{id}/weights/checkpoint.pt"));
        assert_eq!(
            Value::Object(m),
            json!({"kind": "train", "data": root.join(format!("training-sets/{}/data.yaml", t.set)),
                   "project": root.join("runs"), "name": id, "weights": w, "resume": true,
                   "cleaned": false, "device": "mps"})
        );
        let c = t.e.db.lock().unwrap();
        repository::reopen(&c, &id).unwrap();
        let r = repository::get(&c, &id).unwrap().unwrap();
        assert_eq!(
            (r.state, r.stopped_at_epoch, r.ended_at, r.checkpoint_epoch),
            (RunState::Running, None, None, Some(2))
        );
        repository::restore(&c, &old).unwrap();
        assert_eq!(repository::get(&c, &id).unwrap().unwrap(), old);
    }

    #[test]
    fn a_resumed_run_ends_by_the_same_table() {
        let t = ready();
        // Refused on resume: cannot_resume, the checkpoint stays.
        for code in ["checkpoint_rejected", "cannot_resume", "wrong_task"] {
            let (id, _) = begin(&t, &new(&t, pre()));
            set_state(&t, &id, "running", Some(2));
            let mut tr = Tracker::new(t.e.root(), id.clone(), true, 320, Some(2));
            let fields = json!({"stage": 5, "reason": "bad_tensor"});
            let rejected = Status::Failed {
                code: code.into(),
                message: String::new(),
                fields: fields.as_object().unwrap().clone(),
            };
            let end = feed(&t, &mut tr, &[Event::Status(rejected)]);
            assert_eq!(end, Some(RunState::CannotResume), "{code}");
            assert_eq!(get(&t, &id).checkpoint_epoch, Some(2));
        }
        // Stopped again before its first epoch: still resumable from epoch 2.
        let (id, _) = begin(&t, &new(&t, pre()));
        set_state(&t, &id, "running", Some(2));
        let mut tr = Tracker::new(t.e.root(), id.clone(), true, 320, Some(2));
        let r = json!({"epochs_done": 2, "stopped_at_epoch": null, "stopped": true, "cleaned": true,
                       "last": null, "best": null, "args_yaml": null});
        feed(&t, &mut tr, &[Event::Done(r), Event::Status(Status::Done)]);
        let r = get(&t, &id);
        assert_eq!(
            (r.state, r.stopped_at_epoch, r.epochs_done),
            (RunState::Stopped, None, 2)
        );
    }

    /// Real worker and engine, small data, 2 epochs:
    /// `VC_ENGINE_PYTHON=<engine venv python> VC_START_PT=<yolo26n.pt> cargo test -- --ignored train_real --nocapture`.
    #[test]
    #[ignore]
    fn train_real() {
        use crate::domain::job::Runner;
        let real = ft::Real::new();
        let (e, set) = ft::tiled_env();
        ft::real_sources(&e);
        files::build(&e.root(), &e.db, &set, false, &ft::fake_tiler).unwrap();
        let weights = PathBuf::from(std::env::var_os("VC_START_PT").expect("set VC_START_PT"));
        let t = T { e, set, weights };
        let mut n = new(&t, pre());
        n.batch = 2;
        let p = prep(&t, &n).unwrap();
        let (id, tr) = begin(&t, &n);
        let start = start_message(&t.e.root(), &id, &n, &p, "cpu");
        let command = yolo_command(&start);
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = Mutex::new(tx);
        Runner::default()
            .start(real.spec(&id, start), move |ev| {
                tx.lock().unwrap().send(ev).unwrap()
            })
            .unwrap();
        let mut tr = tr;
        let mut epoch_ends = 0;
        let end = loop {
            let ev = rx.recv().unwrap();
            if let Event::Progress(m) = &ev {
                epoch_ends += m.contains_key("epoch_end") as u32;
            }
            if let Some(end) = feed(&t, &mut tr, &[ev]) {
                break end;
            }
        };
        let log = std::fs::read_dir(real.data.path().join("logs"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(
            end,
            RunState::Done,
            "{}",
            std::fs::read_to_string(log).unwrap_or_default()
        );
        assert_eq!(epoch_ends, 2);
        let r = get(&t, &id);
        assert_eq!(
            (r.epochs_done, r.cleaned, r.checkpoint_epoch),
            (2, true, Some(2))
        );
        let models = repository::detect_models(&t.e.db.lock().unwrap()).unwrap();
        assert_eq!(models.len(), 2);
        assert!(
            !run_dir(&t.e.root(), &id)
                .join("weights/checkpoint.pt")
                .exists()
        );
        let args: String =
            t.e.db
                .lock()
                .unwrap()
                .query_row(
                    "SELECT args_yaml FROM training_runs WHERE id = ?1",
                    [&id],
                    |r| r.get(0),
                )
                .unwrap();
        assert!(args.lines().any(|l| l == "distill_model: null"), "{args}");
        let pretrained = args.lines().find(|l| l.starts_with("pretrained:")).unwrap();
        assert!(!pretrained.contains('/'), "{pretrained}");

        // The finished .pt files hold no paths and no git info.
        let root = t.e.root().to_string_lossy().into_owned();
        for m in &models {
            let script = "import sys, torch\n\
                          c = torch.load(sys.argv[1], map_location='cpu', weights_only=False)\n\
                          print(repr(c.get('git')), repr(c.get('train_args')))\n";
            let out = std::process::Command::new(&real.python)
                .args(["-I", "-B", "-c", script])
                .arg(t.e.root().join(&m.file))
                .env_clear()
                // A full load to read every field; this test trusts the file it just made.
                .envs(
                    crate::domain::job::worker_env(real.data.path())
                        .into_iter()
                        .filter(|(k, _)| *k != "TORCH_FORCE_WEIGHTS_ONLY_LOAD"),
                )
                .output()
                .unwrap();
            let text = String::from_utf8_lossy(&out.stdout);
            println!("{}: {text}", m.kind);
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            assert!(
                !text.contains(&root),
                "{} still names the workspace: {text}",
                m.kind
            );
            assert!(
                text.starts_with("None") || text.starts_with("{}"),
                "git: {text}"
            );
        }

        // The same training from the yolo command gives the same args.yaml (paths aside).
        let other = tempfile::tempdir().unwrap();
        let cli = command.replace(
            &format!("project={}", t.e.root().join(RUNS_DIR).display()),
            &format!("project={}", other.path().display()),
        );
        let yolo = real.python.with_file_name("yolo");
        let out = std::process::Command::new(&yolo)
            .args(cli.split(' ').skip(1))
            .current_dir(other.path())
            .env_clear()
            .envs(crate::domain::job::worker_env(real.data.path()))
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let cli_args = std::fs::read_to_string(other.path().join(&id).join("args.yaml")).unwrap();
        let strip = |a: &str| -> Vec<String> {
            a.lines()
                .filter(|l| {
                    !["project:", "save_dir:", "model:"]
                        .iter()
                        .any(|k| l.starts_with(k))
                })
                .map(str::to_owned)
                .collect()
        };
        assert_eq!(strip(&args), strip(&cli_args));
    }

    /// Runs one real train job to its end, feeding the tracker; `hook` sees every event first
    /// and may stop or kill the job. Returns the end state and the first train epoch seen.
    fn drive_real(
        t: &T,
        real: &ft::Real,
        tr: &mut Tracker,
        start: Map<String, Value>,
        hook: &dyn Fn(&crate::domain::job::Runner, &Event),
    ) -> (RunState, Option<u64>) {
        let runner = crate::domain::job::Runner::default();
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = Mutex::new(tx);
        // As start_training does: Ultralytics' output into the run's train.log.
        let mut spec = real.spec(&tr.id, start);
        let dir = run_dir(&t.e.root(), &tr.id);
        std::fs::create_dir_all(&dir).unwrap();
        spec.log_file = Some(dir.join(LOG_FILE));
        runner
            .start(spec, move |ev| tx.lock().unwrap().send(ev).unwrap())
            .unwrap();
        let mut first = None;
        loop {
            let ev = rx.recv().unwrap();
            if let Event::Progress(m) = &ev
                && m.get("stage").and_then(Value::as_str) == Some("train")
            {
                first = first.or(m.get("epoch").and_then(Value::as_u64));
            }
            hook(&runner, &ev);
            if let Some(end) = feed(t, tr, &[ev]) {
                return (end, first);
            }
        }
    }

    /// Stop in epoch 2 then resume; kill after epoch 2 then resume:
    /// `VC_ENGINE_PYTHON=… VC_START_PT=… cargo test -- --ignored resume_real --nocapture`.
    #[test]
    #[ignore]
    fn resume_real() {
        let real = ft::Real::new();
        let (e, set) = ft::tiled_env();
        ft::real_sources(&e);
        files::build(&e.root(), &e.db, &set, false, &ft::fake_tiler).unwrap();
        let weights = PathBuf::from(std::env::var_os("VC_START_PT").expect("set VC_START_PT"));
        let t = T { e, set, weights };
        let root = t.e.root();
        let resume = |id: &str| {
            let ul = get(&t, id).ultralytics.unwrap();
            let old = check(&t, id, &ul).unwrap();
            repository::reopen(&t.e.db.lock().unwrap(), id).unwrap();
            let mut tr = Tracker::new(
                root.clone(),
                id.into(),
                true,
                old.imgsz,
                old.checkpoint_epoch,
            );
            let start = resume_message(&root, &old, "cpu");
            drive_real(&t, &real, &mut tr, start, &|_, _| {})
        };

        // Stop in the middle of epoch 2 of 3 (with two UI-37 Advanced settings).
        let mut n = new(&t, pre());
        n.batch = 2;
        n.epochs = 3;
        n.advanced =
            serde_json::from_value(serde_json::json!({"patience": 5, "mosaic": 0.5})).unwrap();
        let p = prep(&t, &n).unwrap();
        let (id, mut tr) = begin(&t, &n);
        let stopped = std::sync::atomic::AtomicBool::new(false);
        let stop_in_2 = |r: &crate::domain::job::Runner, ev: &Event| {
            if let Event::Progress(m) = ev
                && m.get("epoch").and_then(Value::as_u64) == Some(2)
                && !stopped.swap(true, std::sync::atomic::Ordering::SeqCst)
            {
                r.stop();
            }
        };
        let (end, _) = drive_real(
            &t,
            &real,
            &mut tr,
            start_message(&root, &id, &n, &p, "cpu"),
            &stop_in_2,
        );
        let r = get(&t, &id);
        assert_eq!(
            (end, r.stopped_at_epoch, r.checkpoint_epoch),
            (RunState::Stopped, Some(2), Some(1))
        );
        let (end, first) = resume(&id);
        let r = get(&t, &id);
        assert_eq!(
            (end, first, r.epochs_done),
            (RunState::Done, Some(2), 3),
            "{r:?}"
        );
        // UI-45·44·42: one train.log for both starts, plots, lr and per-class scores per epoch.
        let log = read_log(&root, &id).unwrap().unwrap();
        assert!(log.matches("Ultralytics").count() >= 2, "{log}");
        assert!(
            log.contains("mosaic=0.5") && log.contains("patience=5"),
            "{log}"
        );
        assert!(!plots(&root, &id).unwrap().is_empty());
        let es = repository::epochs(&t.e.db.lock().unwrap(), &id).unwrap();
        assert!(
            es.iter()
                .all(|e| e.metrics.contains_key("lr") && e.per_class.is_some()),
            "{es:?}"
        );
        assert_eq!(get(&t, &id).advanced, n.advanced);

        // Killed right after epoch 2 of 4 (as when the app dies).
        n.epochs = 4;
        let (id, mut tr) = begin(&t, &n);
        let kill_after_2 = |r: &crate::domain::job::Runner, ev: &Event| {
            if let Event::Progress(m) = ev
                && m.get("epoch_end").and_then(Value::as_u64) == Some(2)
            {
                r.kill_now();
            }
        };
        let (end, _) = drive_real(
            &t,
            &real,
            &mut tr,
            start_message(&root, &id, &n, &p, "cpu"),
            &kill_after_2,
        );
        let r = get(&t, &id);
        assert_eq!(
            (end, r.checkpoint_epoch, r.cleaned),
            (RunState::Cut, Some(2), false)
        );
        let (end, first) = resume(&id);
        let r = get(&t, &id);
        assert_eq!(
            (end, first, r.epochs_done, r.cleaned),
            (RunState::Done, Some(3), 4, true),
            "{r:?}"
        );
        assert_eq!(
            repository::detect_models(&t.e.db.lock().unwrap())
                .unwrap()
                .len(),
            4
        );
    }

    /// P5 loop on the real engine: import yolo26n.pt (and refuse a bad sample), train 1 epoch
    /// from the imported model, then with a second import that never trained: predict a probe
    /// image (boxes = Ultralytics' own `predict`) and validate it plain and sliced on a labeled
    /// set of Ultralytics' sample images (plain = Ultralytics' own `val`):
    /// `VC_ENGINE_PYTHON=… VC_START_PT=<yolo26n.pt> VC_BAD_PT=<evil_plain.pt> cargo test -- --ignored p5_real --nocapture`.
    #[test]
    #[ignore]
    fn p5_real() {
        use crate::domain::{dataset, inference, model_import, validation};
        let real = ft::Real::new();
        let (e, set) = ft::tiled_env();
        ft::real_sources(&e);
        files::build(&e.root(), &e.db, &set, false, &ft::fake_tiler).unwrap();
        let pt = PathBuf::from(std::env::var_os("VC_START_PT").expect("set VC_START_PT"));
        let bad = PathBuf::from(std::env::var_os("VC_BAD_PT").expect("set VC_BAD_PT"));
        let assets = real
            .python
            .ancestors()
            .nth(2)
            .unwrap()
            .join("lib/python3.13/site-packages/ultralytics/assets");
        let t = T {
            e,
            set,
            weights: pt.clone(),
        };
        let root = t.e.root();
        let run = |id: &str, start: Map<String, Value>| {
            crate::domain::job::Runner::default()
                .start_waiting(real.spec(id, start), |_| {})
                .unwrap()
                .wait()
        };
        let obj = |v: Value| match v {
            Value::Object(m) => m,
            _ => unreachable!(),
        };
        // Ultralytics itself on the same engine; the script prints one JSON line last.
        let ultralytics = |script: &str, args: &[&Path]| -> Value {
            let other = tempfile::tempdir().unwrap();
            let out = std::process::Command::new(&real.python)
                .args(["-I", "-B", "-c", script])
                .args(args)
                .arg(other.path())
                .current_dir(other.path())
                .env_clear()
                .envs(crate::domain::job::worker_env(real.data.path()))
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            let text = String::from_utf8_lossy(&out.stdout);
            serde_json::from_str(text.lines().last().unwrap()).unwrap()
        };

        // Import: the good file is registered, the bad one leaves nothing.
        let inspect = |id: &str| {
            let id = id.to_string();
            move |p: &Path| {
                let t0 = std::time::Instant::now();
                let r = run(&id, obj(json!({"kind": "inspect-model", "weights": p})));
                println!(
                    "inspect-model {}: {:?}, worker load {:?}",
                    id,
                    t0.elapsed(),
                    r.1.as_ref().and_then(|d| d.get("timing"))
                );
                Ok(r)
            }
        };
        let register =
            |m: &repository::Imported| model_import::register(&t.e.db.lock().unwrap(), m);
        let import = |id: &str, src: &Path| {
            model_import::import(&root, src, id, 805_306_368, &inspect(id), register).unwrap()
        };
        let model_import::Outcome::Imported { model } = import("imp", &pt) else {
            panic!()
        };
        assert_eq!(
            (model.classes.len(), model.imgsz, model.kind.as_str()),
            (80, 640, "imported")
        );
        let o = import("bad", &bad);
        assert_eq!(
            serde_json::to_value(&o).unwrap(),
            json!({"kind": "rejected", "stage": 4, "reason": "unsafe", "names": ["_io.open"]})
        );
        let left: Vec<_> = std::fs::read_dir(root.join("models"))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(left, ["imp.pt"]);
        let model_import::Outcome::Imported { model: fresh } = import("fresh", &pt) else {
            panic!()
        };
        let cleaned = |id: &str| {
            repository::detect_model(&t.e.db.lock().unwrap(), id)
                .unwrap()
                .unwrap()
                .1
        };

        // Train 1 epoch from the imported model.
        let mut n = new(&t, StartWeights::Model { id: "imp".into() });
        (n.epochs, n.batch) = (1, 2);
        let p = prep(&t, &n).unwrap();
        let (id, mut tr) = begin(&t, &n);
        let start = start_message(&root, &id, &n, &p, "cpu");
        let (end, _) = drive_real(&t, &real, &mut tr, start, &|_, _| {});
        assert_eq!(end, RunState::Done);
        assert!(cleaned("imp"), "the job scrubbed the imported file");

        // Predict a probe image with the import that never trained: same boxes as Ultralytics,
        // and the scrub it did is recorded as `predict_image` does.
        let c = t.e.db.lock().unwrap();
        let inference::Picked::Image { image } =
            inference::add_probe(&c, &root, &assets.join("bus.jpg"), "probe").unwrap()
        else {
            panic!()
        };
        drop(c);
        assert!(!cleaned("fresh"));
        let theirs = ultralytics(
            "import sys, json\nfrom ultralytics import YOLO\n\
             r = YOLO(sys.argv[1]).predict(sys.argv[2], imgsz=640, conf=0.25, iou=0.7, max_det=300, device='cpu', verbose=False)[0]\n\
             print(json.dumps([[int(c), *b] for c, b in zip(r.boxes.cls.tolist(), r.boxes.xyxy.tolist())]))\n",
            &[&pt, &assets.join("bus.jpg")],
        );
        let theirs = theirs.as_array().unwrap();
        assert!(
            theirs.len() >= 3,
            "bus.jpg has people and a bus: {theirs:?}"
        );
        for slice in [
            None,
            Some(validation::SliceOpts {
                match_by: validation::Match::Iou,
                threshold: 0.5,
                size: None,
                overlap: None,
            }),
        ] {
            let np = inference::NewPredict {
                model_id: fresh.id.clone(),
                image_id: image.id.clone(),
                slice,
                imgsz: None,
                conf: None,
            };
            let (start, _) = inference::start_message(
                &t.e.db.lock().unwrap(),
                &root,
                "pred",
                &np,
                "cpu",
                &|_: &str| None,
            )
            .unwrap();
            let (status, done) = run("pred", start);
            let r = done.clone().unwrap();
            assert_eq!(r["cleaned"], json!(true));
            validation::note_cleaned(&t.e.db.lock().unwrap(), &fresh.id, &r).unwrap();
            let o = inference::outcome(&status, done.as_ref());
            let inference::PredictOutcome::Done { prediction } = o else {
                panic!("{o:?}")
            };
            println!(
                "predict {:?}: {} boxes, {} tiles, timing {}",
                np.slice.map(|s| s.threshold),
                prediction.boxes.len(),
                prediction.tiles,
                prediction.timing
            );
            assert_eq!((prediction.width, prediction.height), (810, 1080));
            assert_eq!(prediction.tiles > 1, np.slice.is_some());
            if np.slice.is_none() {
                assert_eq!(prediction.boxes.len(), theirs.len());
                for (b, w) in prediction.boxes.iter().zip(theirs) {
                    let w = w.as_array().unwrap();
                    assert_eq!(b.cls as u64, w[0].as_u64().unwrap());
                    for (a, z) in b.xyxy.iter().zip(&w[1..]) {
                        assert!((a - z.as_f64().unwrap()).abs() < 0.01, "{b:?} vs {w:?}");
                    }
                }
            }
        }
        assert!(cleaned("fresh"), "inference recorded the scrub");
        // UI-58: an official weight at Image Size 320 and Confidence 0.5, as Ultralytics does it.
        let theirs = ultralytics(
            "import sys, json\nfrom ultralytics import YOLO\n\
             r = YOLO(sys.argv[1]).predict(sys.argv[2], imgsz=320, conf=0.5, iou=0.7, max_det=300, device='cpu', verbose=False)[0]\n\
             print(json.dumps(r.boxes.cls.tolist()))\n",
            &[&pt, &assets.join("bus.jpg")],
        );
        let np = inference::NewPredict {
            model_id: "pretrained:yolo26n.pt".into(),
            image_id: image.id.clone(),
            slice: None,
            imgsz: Some(320),
            conf: Some(0.5),
        };
        let (start, _) = inference::start_message(
            &t.e.db.lock().unwrap(),
            &root,
            "pred-official",
            &np,
            "cpu",
            &|_: &str| Some(pt.clone()),
        )
        .unwrap();
        assert_eq!(start["cleaned"], Value::Null);
        let (status, done) = run("pred-official", start);
        let o = inference::outcome(&status, done.as_ref());
        let inference::PredictOutcome::Done { prediction } = o else {
            panic!("{o:?}")
        };
        println!("official 320 · 0.5: {} boxes", prediction.boxes.len());
        assert!(prediction.boxes.iter().all(|b| b.conf >= 0.5));
        assert_eq!(prediction.boxes.len(), theirs.as_array().unwrap().len());

        // A labeled set the import can score: two sample images, boxes = its own predictions
        // at conf 0.5. Both images go to val.
        let labels = ultralytics(
            "import sys, json\nfrom ultralytics import YOLO\nm = YOLO(sys.argv[1])\n\
             print(json.dumps([[[int(c), *b] for c, b in zip(r.boxes.cls.tolist(), r.boxes.xyxy.tolist())] \
             for r in (m.predict(p, conf=0.5, device='cpu', verbose=False)[0] for p in sys.argv[2:-1])]))\n",
            &[&pt, &assets.join("bus.jpg"), &assets.join("zidane.jpg")],
        );
        let coco = {
            let mut c = t.e.db.lock().unwrap();
            let ds = dataset::create(&c, "coco").unwrap().id;
            let classes: Vec<String> = fresh
                .classes
                .iter()
                .map(|n| labeling::create_class(&c, &ds, n).unwrap().id)
                .collect();
            std::fs::create_dir_all(root.join(format!("media/{ds}"))).unwrap();
            for ((name, file), boxes) in [("bus", "bus.jpg"), ("zidane", "zidane.jpg")]
                .into_iter()
                .zip(labels.as_array().unwrap())
            {
                let rel = format!("media/{ds}/{name}.jpg");
                std::fs::copy(assets.join(file), root.join(&rel)).unwrap();
                let (w, h) = image::image_dimensions(root.join(&rel)).unwrap();
                c.execute(
                    "INSERT INTO images (id, dataset_id, file, original_name, format, width, height, bytes, imported_at, source)
                     VALUES (?1, ?2, ?3, 'n', 'jpeg', ?4, ?5, 1, 0, 'files')",
                    rusqlite::params![name, ds, rel, w, h],
                )
                .unwrap();
                let shapes: Vec<_> = boxes
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|b| {
                        let v: Vec<f64> = b
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|x| x.as_f64().unwrap())
                            .collect();
                        ft::bx(
                            &classes[v[0] as usize],
                            v[1],
                            v[2],
                            v[3] - v[1],
                            v[4] - v[2],
                        )
                    })
                    .collect();
                assert!(!shapes.is_empty(), "{name}");
                labeling::save(&mut c, name, None, &shapes, false).unwrap();
            }
            let new = training::like_before(&c, &ds, "coco", 0, 50, None);
            let id = training::create(&mut c, &new).unwrap().id;
            // Both in val: the split always keeps one group in train (ADR-015), so set it here.
            c.execute(
                "UPDATE training_set_images SET split = 'val' WHERE set_id = ?1",
                [&id],
            )
            .unwrap();
            id
        };
        files::build(&root, &t.e.db, &coco, false, &ft::fake_tiler).unwrap();

        // Validate plain and sliced; plain equals Ultralytics' own val.
        let mut scores = vec![];
        let ios = |size, overlap| validation::SliceOpts {
            match_by: validation::Match::Ios,
            threshold: 0.5,
            size,
            overlap,
        };
        // Then the screen's Image Size and Tile Size · Overlap (P12).
        for (imgsz, slice) in [
            (None, None),
            (None, Some(ios(None, None))),
            (Some(320), None),
            (None, Some(ios(Some(320), Some(0.25)))),
        ] {
            let nv = validation::NewVal {
                model_id: fresh.id.clone(),
                set_id: coco.clone(),
                imgsz,
                slice,
            };
            let vid = format!("val-{}", scores.len());
            let start = validation::start_message(&t.e.db.lock().unwrap(), &root, &vid, &nv, "cpu")
                .unwrap();
            let data = start["data"].clone();
            let (status, done) = run(&vid, start);
            assert_eq!(status, Status::Done, "{done:?}");
            let r = done.unwrap();
            println!(
                "val {:?}: {} {} timing {}",
                nv.slice.map(|s| s.threshold),
                r["metrics"],
                r["settings"],
                r["timing"]
            );
            let score = validation::score_of(&vid, &nv, &r, "x", "cpu", 1)
                .unwrap()
                .unwrap();
            validation::record(&t.e.db.lock().unwrap(), Some(&score), "lock", &fresh.id, &r)
                .unwrap();
            scores.push((score, data));
        }
        let (plain, data) = &scores[0];
        assert_eq!(scores[1].0.mode, "slice");
        assert_eq!(scores[2].0.settings["imgsz"], 320);
        assert_eq!(
            (
                scores[3].0.settings["imgsz"].clone(),
                scores[3].0.settings["slice"]["stride"].clone()
            ),
            (json!(320), json!(240))
        );
        assert!(plain.instances > 0);
        let theirs = ultralytics(
            "import sys, json\nfrom ultralytics import YOLO\n\
             m = YOLO(sys.argv[1]).val(data=sys.argv[2], imgsz=int(sys.argv[3]), batch=16, conf=0.001, iou=0.7, max_det=300, device='cpu', plots=False, project=sys.argv[4], verbose=False)\n\
             print(json.dumps(m.results_dict))\n",
            &[
                &root.join(&fresh.file),
                Path::new(data.as_str().unwrap()),
                Path::new(&fresh.imgsz.to_string()),
            ],
        );
        println!("ultralytics val: {theirs}");
        for (ours, k) in [
            ("mAP50-95", "metrics/mAP50-95(B)"),
            ("mAP50", "metrics/mAP50(B)"),
            ("precision", "metrics/precision(B)"),
            ("recall", "metrics/recall(B)"),
        ] {
            let (a, b) = (
                plain.metrics[ours].as_f64().unwrap(),
                theirs[k].as_f64().unwrap(),
            );
            assert!((a - b).abs() < 1e-4, "{ours}: {a} vs {b}");
        }
        assert!(
            plain.metrics["mAP50-95"].as_f64().unwrap() > 0.3,
            "boxes are its own predictions: {:?}",
            plain.metrics
        );
        assert_eq!(
            validation::repository::list(&t.e.db.lock().unwrap(), &fresh.id)
                .unwrap()
                .len(),
            4
        );
    }
}
