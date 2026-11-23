//! Thin Tauri adapters over the job runner.

use super::{Event, Runner, Status};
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

/// Runs one job of the installed engine and blocks until it ended (call off the main thread).
/// `start` is the start message without `max_bytes`, which the engine adds.
pub(crate) fn run_worker(
    app: &AppHandle,
    engine: &Installed,
    id: String,
    start: Map<String, Value>,
    on_event: impl Fn(&Event) + Send + Sync + 'static,
) -> AppResult<(Status, Option<Value>)> {
    let paths = engine::commands::paths(app)?;
    let spec = engine::job_spec(&paths, engine.variant, id, start)?;
    app.state::<Runner>().run_to_end(spec, on_event)
}

/// The `.pt` size cap the worker also checks.
pub(crate) fn max_bytes(app: &AppHandle) -> AppResult<u64> {
    engine::max_bytes(&engine::commands::paths(app)?)
}
