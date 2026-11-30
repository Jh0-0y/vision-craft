//! Thin Tauri adapters over the training domain API.

use super::files::BuildResult;
use super::model::TileInput;
use super::{NewTrainingSet, Preview, SetImageItem, Summary, TrainingSet};
use crate::app::state::AppState;
use crate::domain::workspace::{with_conn, with_conn_mut};
use crate::domain::{dataset, engine, job};
use crate::shared::error::{AppError, AppResult};
use std::path::Path;
use std::sync::{Mutex, mpsc};
use tauri::{AppHandle, Emitter, Manager, State};

/// `{ setId, done, total }` while the worker cuts tiles.
pub const TILE_PROGRESS: &str = "training://tile-progress";

#[tauri::command]
pub fn create_training_set(state: State<AppState>, new: NewTrainingSet) -> AppResult<TrainingSet> {
    with_conn_mut(&state.workspace, |_, c| super::create(c, &new))
}

/// The sheet's numbers before making a set; `new.name` is not looked at.
#[tauri::command]
pub fn preview_training_set(state: State<AppState>, new: NewTrainingSet) -> AppResult<Preview> {
    with_conn(&state.workspace, |_, c| super::preview(c, &new))
}

/// "1920×1080 px → N tiles" under the tiling fields.
#[tauri::command]
pub fn get_tile_count(width: u32, height: u32, tile: TileInput) -> AppResult<u32> {
    super::tile_count(width, height, tile)
}

/// Train and val lists of a set (read-only result view).
#[tauri::command]
pub fn list_training_set_items(state: State<AppState>, id: String) -> AppResult<Vec<SetImageItem>> {
    with_conn(&state.workspace, |_, c| super::items(c, &id))
}

#[tauri::command]
pub fn get_training_set_summary(state: State<AppState>, id: String) -> AppResult<Summary> {
    with_conn(&state.workspace, |_, c| super::summary(c, &id))
}

#[tauri::command]
pub fn get_training_defaults() -> super::defaults::Defaults {
    super::defaults::defaults()
}

#[tauri::command]
pub fn list_training_sets(state: State<AppState>) -> AppResult<Vec<super::manage::SetItem>> {
    with_conn(&state.workspace, |ws, c| super::manage::list(c, &ws.root))
}

/// Deletes the YOLO folder only; the record stays and can build the same files again.
#[tauri::command]
pub fn delete_training_set_files(state: State<AppState>, id: String) -> AppResult<()> {
    with_conn(&state.workspace, |ws, c| {
        super::manage::delete_files(c, &ws.root, &id)
    })
}

#[tauri::command]
pub fn delete_training_set(app: AppHandle, id: String, with_runs: Option<bool>) -> AppResult<()> {
    let with_runs = with_runs.unwrap_or(false);
    // A job may be reading the weights of the runs that go too.
    if with_runs && app.state::<job::Runner>().busy() {
        return Err(AppError::JobBusy);
    }
    let state = app.state::<AppState>();
    with_conn_mut(&state.workspace, |ws, c| {
        super::manage::delete_set(c, &ws.root, &id, with_runs)
    })
}

/// Links originals and writes labels off the main thread; the DB is locked only briefly.
/// `NeedsCopy` when building this set can only copy the originals (asked before the sheet closes).
#[tauri::command]
pub fn check_training_set_copy(
    state: State<AppState>,
    id: String,
) -> AppResult<Option<super::files::BuildResult>> {
    with_conn(&state.workspace, |ws, c| {
        super::files::copy_check(&ws.root, c, &id)
    })
}

#[tauri::command]
pub async fn build_training_set_files(
    app: AppHandle,
    id: String,
    allow_copy: bool,
) -> AppResult<BuildResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let guard = state.workspace.read().unwrap();
        let ws = guard.as_ref().ok_or(AppError::NoWorkspace)?;
        let tiler = |list: &Path| run_tile_job(&app, &id, list);
        super::files::build(&ws.root, &ws.conn, &id, allow_copy, &tiler)
    })
    .await
    .map_err(|e| AppError::Io(std::io::Error::other(e.to_string())))?
}

/// Runs the worker's `tile` job and waits for it to end. Stopping it fails the build.
fn run_tile_job(app: &AppHandle, set_id: &str, list: &Path) -> AppResult<()> {
    let state = app.state::<AppState>();
    let installed = engine::installed(&state.db.lock().unwrap())?.ok_or(AppError::EngineMissing)?;
    let mut start = serde_json::Map::new();
    start.insert("kind".into(), "tile".into());
    start.insert("list".into(), list.to_string_lossy().into_owned().into());
    let spec = engine::job_spec(
        &engine::commands::paths(app)?,
        installed.variant,
        dataset::new_id(),
        start,
    )?;
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let (emitter, set_id) = (app.clone(), set_id.to_owned());
    app.state::<job::Runner>().start(spec, move |e| {
        if let job::Event::Progress(m) = &e {
            let _ = emitter.emit(
                TILE_PROGRESS,
                serde_json::json!({ "setId": set_id, "done": m.get("done"), "total": m.get("total") }),
            );
        }
        let _ = tx.lock().unwrap().send(e);
    })?;
    // Result `{"written": N, "stopped": bool}`; a stopped job leaves the set unbuilt.
    let mut stopped = false;
    loop {
        match rx.recv() {
            Ok(job::Event::Done(r)) => {
                stopped = r.get("stopped").and_then(|s| s.as_bool()) != Some(false)
            }
            Ok(job::Event::Status(s)) if s.is_final() => {
                return match s {
                    job::Status::Done if !stopped => Ok(()),
                    job::Status::Done => Err(AppError::JobFailed("stopped".into())),
                    s => Err(AppError::JobFailed(format!("{s:?}"))),
                };
            }
            Ok(_) => {}
            Err(_) => return Err(AppError::JobFailed("the job ended without a status".into())),
        }
    }
}
