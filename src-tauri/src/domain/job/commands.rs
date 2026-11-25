//! Thin Tauri adapters over the job runner.

use super::{Ending, Event, Runner, Status};
use crate::app::state::AppState;
use crate::domain::engine::{self, Installed};
use crate::shared::error::AppResult;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, State};

/// Asks the running job to stop; a no-op when nothing runs.
#[tauri::command]
pub fn stop_job(runner: State<Runner>) {
    runner.stop();
}

/// The installed engine; `ENGINE_MISSING` when there is none.
pub(crate) fn installed(app: &AppHandle) -> AppResult<Installed> {
    crate::domain::run::engine(&app.state::<AppState>().db.lock().unwrap())
}

/// Starts one job of the installed engine. `start` is the start message without `max_bytes`,
/// which the engine adds.
pub(crate) fn start_worker(
    app: &AppHandle,
    engine: &Installed,
    id: String,
    start: Map<String, Value>,
    on_event: impl Fn(&Event) + Send + Sync + 'static,
) -> AppResult<Ending> {
    let paths = engine::commands::paths(app)?;
    let spec = engine::job_spec(&paths, engine.variant, id, start)?;
    app.state::<Runner>().start_waiting(spec, on_event)
}

/// [`start_worker`] and wait until it ended (call off the main thread).
pub(crate) fn run_worker(
    app: &AppHandle,
    engine: &Installed,
    id: String,
    start: Map<String, Value>,
    on_event: impl Fn(&Event) + Send + Sync + 'static,
) -> AppResult<(Status, Option<Value>)> {
    Ok(start_worker(app, engine, id, start, on_event)?.wait())
}

/// The `.pt` size cap the worker also checks.
pub(crate) fn max_bytes(app: &AppHandle) -> AppResult<u64> {
    engine::max_bytes(&engine::commands::paths(app)?)
}

/// A worker job's stderr log (`jobs/logs/<ms>-<id>.log`) selected in Finder / Explorer, or
/// the logs folder when it was pruned (UI-17 stopped banner, View Log).
#[tauri::command]
pub fn reveal_job_log(app: AppHandle, id: String) -> AppResult<()> {
    let dir = engine::commands::paths(&app)?
        .data
        .join("jobs")
        .join("logs");
    let end = format!("-{id}.log");
    let log = std::fs::read_dir(&dir).ok().and_then(|entries| {
        entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.ends_with(&end))
            })
            .max()
    });
    crate::domain::workspace::reveal_file(log.as_deref().unwrap_or(&dir))
}
