//! Thin Tauri adapters over the job runner.

use super::Runner;
use tauri::State;

/// Asks the running job to stop; a no-op when nothing runs.
#[tauri::command]
pub fn stop_job(runner: State<Runner>) {
    runner.stop();
}
