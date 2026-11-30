//! Thin Tauri adapters over training runs.

use super::{Epoch, Model, NewRun, Run, Started, Tracker};
use crate::app::state::AppState;
use crate::domain::workspace::{self, with_conn, with_conn_mut};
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
    // UI-37 Device: the engine's own device or the CPU.
    let device = match new.device.as_deref() {
        None => installed.device.clone(),
        Some(d) if d == "cpu" || d == installed.device => d.to_string(),
        Some(_) => return Err(AppError::InvalidInput("device".into())),
    };
    let id = dataset::new_id();
    let advanced = (!new.advanced.is_empty())
        .then(|| serde_json::Value::Object(new.advanced.clone()).to_string());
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
                device: &device,
                variant: installed.variant.dir(),
                lock_sha256: &installed.lock_sha256,
                classes: &p.classes,
                advanced: advanced.as_deref(),
                created_at: dataset::now_ms(),
            },
        )?;
        Ok((ws.root.clone(), p))
    })?;
    let start = super::start_message(&root, &id, &new, &prepared, &device);
    let command = super::yolo_command(&start);
    with_conn(&state.workspace, |_, c| {
        super::repository::set_command(c, &id, &command)
    })?;
    let spec = engine::job_spec(&paths, installed.variant, id.clone(), start)
        .map(|s| with_log(s, &root, &id));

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

/// The run's Ultralytics output goes to `runs/<id>/train.log`, a resume appending (UI-45).
fn with_log(mut spec: job::Spec, root: &std::path::Path, id: &str) -> job::Spec {
    let dir = super::run_dir(root, id);
    if std::fs::create_dir_all(&dir).is_ok() {
        spec.log_file = Some(dir.join(super::LOG_FILE));
    }
    spec
}

/// UI-37 before Start: what `start_training` would refuse (`SET_FILES_MISSING`,
/// `NO_TRAIN_BOXES`, `WEIGHTS_MISSING`, ...) or warn about, without starting anything.
#[tauri::command]
pub fn check_training_start(app: AppHandle, new: NewRun) -> AppResult<Vec<super::RunWarning>> {
    let state = app.state::<AppState>();
    let paths = engine::commands::paths(&app)?;
    let catalog = components::catalog(&paths.resources)?;
    let pretrained = |file: &str| {
        catalog
            .iter()
            .find(|c| c.kind == components::Kind::Weight && c.filename == file)
            .map(|c| components::dest(&paths.data, c))
    };
    with_conn(&state.workspace, |ws, c| {
        Ok(super::prepare(c, &ws.root, &new, &pretrained)?.warnings)
    })
}

/// UI-45: the run's log as text, the last [`super::LOG_SHOWN`] bytes of it.
#[tauri::command]
pub fn get_run_log(state: State<AppState>, id: String) -> AppResult<Option<String>> {
    let root = with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    super::read_log(&root, &id)
}

/// UI-45 Copy: the whole log on the clipboard.
#[tauri::command]
pub fn copy_run_log(app: AppHandle, id: String) -> AppResult<()> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let state = app.state::<AppState>();
    let root = with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    let text = super::read_log(&root, &id)?.unwrap_or_default();
    app.clipboard()
        .write_text(text)
        .map_err(|e| AppError::InvalidInput(e.to_string()))
}

/// UI-45 Reveal in Finder: the log file selected in Finder / Explorer.
#[tauri::command]
pub fn reveal_run_log(state: State<AppState>, id: String) -> AppResult<()> {
    let root = with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    let dir = super::run_dir(&root, &id);
    let log = dir.join(super::LOG_FILE);
    crate::domain::workspace::reveal_file(if log.is_file() { &log } else { &dir })
}

/// UI-46 Copy as yolo Command: the command the run was started with.
#[tauri::command]
pub fn copy_run_command(app: AppHandle, id: String) -> AppResult<()> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let state = app.state::<AppState>();
    let command = with_conn(&state.workspace, |_, c| super::repository::command(c, &id))?
        .ok_or_else(|| AppError::InvalidInput("no command".into()))?;
    app.clipboard()
        .write_text(command)
        .map_err(|e| AppError::InvalidInput(e.to_string()))
}

/// UI-44: the plot pictures Ultralytics left right in the run folder, by file name.
#[tauri::command]
pub fn list_run_plots(state: State<AppState>, id: String) -> AppResult<Vec<String>> {
    let root = with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    super::plots(&root, &id)
}

/// One plot's bytes (a name [`list_run_plots`] gave; anything else is refused).
#[tauri::command]
pub fn read_run_plot(
    state: State<AppState>,
    id: String,
    name: String,
) -> AppResult<tauri::ipc::Response> {
    let root = with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    Ok(tauri::ipc::Response::new(super::read_plot(
        &root, &id, &name,
    )?))
}

#[tauri::command]
pub fn list_training_runs(state: State<AppState>) -> AppResult<Vec<Run>> {
    with_conn(&state.workspace, |ws, c| {
        let mut runs = super::repository::list(c)?;
        for r in &mut runs {
            r.has_best = matches!(r.state, super::RunState::Stopped | super::RunState::Cut)
                && super::best(&ws.root, &r.id).is_file();
            // The delete dialog's size; a running run's folder keeps growing.
            if r.state != super::RunState::Running {
                r.bytes = workspace::tree_bytes(&super::run_dir(&ws.root, &r.id));
            }
        }
        Ok(runs)
    })
}

/// A run's finished epochs with their metrics (S12 graphs, S13 scores).
#[tauri::command]
pub fn get_run_epochs(state: State<AppState>, id: String) -> AppResult<Vec<Epoch>> {
    with_conn(&state.workspace, |_, c| super::repository::epochs(c, &id))
}

/// Models that can be start weights (detection only), with their file sizes (UI-53·54).
#[tauri::command]
pub fn list_models(state: State<AppState>) -> AppResult<Vec<Model>> {
    with_conn(&state.workspace, |ws, c| {
        let mut models = super::repository::detect_models(c)?;
        for m in &mut models {
            m.bytes = workspace::resolve_inside(&ws.root, &m.file)
                .ok()
                .and_then(|p| std::fs::metadata(p).ok())
                .filter(|md| md.is_file())
                .map(|md| md.len());
        }
        Ok(models)
    })
}

/// UI-54 Rename, UI-55 Name.
#[tauri::command]
pub fn rename_model(state: State<AppState>, id: String, name: String) -> AppResult<()> {
    with_conn(&state.workspace, |_, c| {
        super::repository::set_model_name(c, &id, &name)
    })
}

/// UI-56: forgets the model (its run's best and last together) and removes its files; the run
/// and scores stay. Refused while a job may be reading it.
#[tauri::command]
pub fn delete_model(app: AppHandle, id: String) -> AppResult<()> {
    if app.state::<job::Runner>().busy() {
        return Err(AppError::JobBusy);
    }
    let state = app.state::<AppState>();
    with_conn(&state.workspace, |ws, c| {
        let files = super::repository::delete_model(c, &id, dataset::now_ms())?;
        for f in files {
            // Already gone is fine (UI-54 missing-file banner offers Delete too).
            if let Ok(p) = workspace::resolve_inside(&ws.root, &f)
                && let Err(e) = std::fs::remove_file(&p)
            {
                log::warn!("model {id}: removing {f} failed: {e}");
            }
        }
        Ok(())
    })
}

/// H26: deletes runs whole (records, scores, weights, log, plots). Refused while any job runs.
#[tauri::command]
pub fn delete_training_runs(app: AppHandle, ids: Vec<String>) -> AppResult<()> {
    if app.state::<job::Runner>().busy() {
        return Err(AppError::JobBusy);
    }
    let state = app.state::<AppState>();
    with_conn_mut(&state.workspace, |ws, c| {
        super::delete_runs(c, &ws.root, &ids, dataset::now_ms())
    })
}

/// UI-54 Export ▾ best.pt · last.pt: a save panel, then a copy. `false` when cancelled.
#[tauri::command]
pub async fn export_model(app: AppHandle, id: String, file_name: String) -> AppResult<bool> {
    use tauri_plugin_dialog::DialogExt;
    let state = app.state::<AppState>();
    let src = with_conn(&state.workspace, |ws, c| {
        let (m, _) = super::repository::detect_model(c, &id)?.ok_or(AppError::ModelMissing)?;
        workspace::resolve_inside(&ws.root, &m.file).map_err(|_| AppError::ModelMissing)
    })?;
    // The name is the screen's text: keep it a plain file name.
    let name: String = file_name
        .chars()
        .map(|ch| {
            if "/\\:".contains(ch) || ch.is_control() {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let Some(dest) = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("PyTorch", &["pt"])
        .blocking_save_file()
        .and_then(|p| p.into_path().ok())
    else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || std::fs::copy(&src, &dest))
        .await
        .map_err(|e| AppError::InvalidInput(e.to_string()))??;
    Ok(true)
}

/// Starts the train job and records its events on the run (new and resumed runs alike).
fn launch(app: &AppHandle, tracker: Tracker, spec: job::Spec) -> AppResult<()> {
    let (root, id) = (tracker.root.clone(), tracker.id.clone());
    super::claim_active(&id)?;
    let tracker = Mutex::new(tracker);
    let conn = Mutex::new(None);
    let (emitter, run_id) = (app.clone(), id.clone());
    let started = app.state::<job::Runner>().start(spec, move |e| {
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
        drop(conn);
        // After the record: the screen refetches runs on these, and a run still `running` in
        // the DB would keep every other job's button off until something refetched again.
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
    let spec = engine::job_spec(&paths, installed.variant, id.clone(), start)
        .map(|s| with_log(s, &root, &id));
    let tracker = Tracker::new(root, id.clone(), true, old.imgsz, old.checkpoint_epoch);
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
