//! Thin Tauri adapters over training runs.

use super::{Epoch, Model, NewRun, Run, Started, Tracker};
use crate::app::state::AppState;
use crate::domain::workspace::{self, with_conn};
use crate::domain::{components, dataset, engine, job};
use crate::shared::error::{AppError, AppResult};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

/// `{ runId, status }` for every status change of a training job.
pub const JOB_STATUS: &str = "job://status";
/// `{ runId, ...progress }`: batch progress and `epoch_end` with metrics.
pub const JOB_PROGRESS: &str = "job://progress";

#[tauri::command]
pub fn start_training(app: AppHandle, new: NewRun) -> AppResult<Started> {
    let state = app.state::<AppState>();
    let installed = super::engine(&state.db.lock().unwrap())?;
    let paths = engine::commands::paths(&app)?;
    let catalog = components::catalog(&paths.resources)?;
    let pretrained = |file: &str| {
        catalog
            .iter()
            .find(|c| c.kind == components::Kind::Weight && c.filename == file)
            .map(|c| components::dest(&paths.data, c))
    };
    let id = dataset::new_id();
    let (root, prepared) = with_conn(&state.workspace, |ws, c| {
        let p = super::prepare(c, &ws.root, &new, &pretrained)?;
        super::repository::insert(
            c,
            &super::repository::NewRow {
                id: &id,
                set_id: &new.set_id,
                start_weights: &p.start_weights,
                epochs: new.epochs,
                imgsz: new.imgsz,
                batch: new.batch,
                seed: new.seed,
                device: &installed.device,
                variant: installed.variant.dir(),
                lock_sha256: &installed.lock_sha256,
                classes: &p.classes,
                created_at: dataset::now_ms(),
            },
        )?;
        Ok((ws.root.clone(), p))
    })?;
    let start = super::start_message(&root, &id, &new, &prepared, &installed.device);
    let command = super::yolo_command(&start);
    let spec = engine::job_spec(&paths, installed.variant, id.clone(), start);

    let tracker = Tracker::new(root, id.clone(), false, new.imgsz, None);
    if let Err(e) = spec.and_then(|spec| launch(&app, tracker, spec)) {
        with_conn(&state.workspace, |_, c| super::repository::delete(c, &id))?;
        return Err(e);
    }
    let run = with_conn(&state.workspace, |_, c| super::repository::get(c, &id))?
        .ok_or_else(|| AppError::InvalidInput("run vanished".into()))?;
    Ok(Started {
        run,
        warnings: prepared.warnings,
        command,
    })
}

#[tauri::command]
pub fn list_training_runs(state: State<AppState>) -> AppResult<Vec<Run>> {
    with_conn(&state.workspace, |_, c| super::repository::list(c))
}

/// A run's finished epochs with their metrics (S12 graphs, S13 scores).
#[tauri::command]
pub fn get_run_epochs(state: State<AppState>, id: String) -> AppResult<Vec<Epoch>> {
    with_conn(&state.workspace, |_, c| super::repository::epochs(c, &id))
}

/// Models that can be start weights (detection only).
#[tauri::command]
pub fn list_models(state: State<AppState>) -> AppResult<Vec<Model>> {
    with_conn(&state.workspace, |_, c| super::repository::detect_models(c))
}

/// Starts the train job and records its events on the run (new and resumed runs alike).
fn launch(app: &AppHandle, tracker: Tracker, spec: job::Spec) -> AppResult<()> {
    let (root, id) = (tracker.root.clone(), tracker.id.clone());
    super::claim_active(&id)?;
    let tracker = Mutex::new(tracker);
    let conn = Mutex::new(None);
    let (emitter, run_id) = (app.clone(), id.clone());
    let started = app.state::<job::Runner>().start(spec, move |e| {
        match &e {
            job::Event::Status(s) => {
                let _ = emitter.emit(
                    JOB_STATUS,
                    serde_json::json!({ "runId": run_id, "status": s }),
                );
            }
            job::Event::Progress(m) => {
                let mut m = m.clone();
                m.insert("runId".into(), run_id.clone().into());
                let _ = emitter.emit(JOB_PROGRESS, m);
            }
            _ => {}
        }
        // The run's own connection: the job outlives any one command (like imports).
        let mut conn = conn.lock().unwrap();
        if conn.is_none() {
            *conn = workspace::open_conn(&root)
                .map_err(|e| log::error!("run {run_id}: {e}"))
                .ok();
        }
        if let Some(c) = conn.as_ref()
            && let Err(err) = tracker.lock().unwrap().on_event(c, &e)
        {
            log::error!("run {run_id}: recording {e:?} failed: {err}");
        }
        // Even when recording failed, or the next start would be JOB_BUSY for good.
        if matches!(&e, job::Event::Status(s) if s.is_final()) {
            super::release_active(&run_id);
        }
    });
    if started.is_err() {
        super::release_active(&id);
    }
    started
}

/// Resumes a stopped or cut run from its checkpoint (ADR-008): same record, same folder.
#[tauri::command]
pub fn resume_training(app: AppHandle, id: String) -> AppResult<Run> {
    let state = app.state::<AppState>();
    if app.state::<job::Runner>().busy() {
        return Err(AppError::JobBusy);
    }
    let installed = super::engine(&state.db.lock().unwrap())?;
    let paths = engine::commands::paths(&app)?;
    let (root, old) = with_conn(&state.workspace, |ws, c| {
        let old = super::check_resume(
            c,
            &ws.root,
            &id,
            &installed.ultralytics,
            &installed.lock_sha256,
        )?;
        super::repository::reopen(c, &id)?;
        Ok((ws.root.clone(), old))
    })?;
    let start = super::resume_message(&root, &old, &installed.device);
    let tracker = Tracker::new(root, id.clone(), true, old.imgsz, old.checkpoint_epoch);
    let spec = engine::job_spec(&paths, installed.variant, id.clone(), start);
    if let Err(e) = spec.and_then(|spec| launch(&app, tracker, spec)) {
        // The start error is the one to show; a failed restore is only logged.
        if let Err(r) = with_conn(&state.workspace, |_, c| super::repository::restore(c, &old)) {
            log::error!("run {id}: restoring after a failed resume failed: {r}");
        }
        return Err(e);
    }
    with_conn(&state.workspace, |_, c| super::repository::get(c, &id))?
        .ok_or_else(|| AppError::InvalidInput("run vanished".into()))
}
