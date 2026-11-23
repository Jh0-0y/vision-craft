//! Thin Tauri adapters over the workspace domain API.

use super::WorkspaceStatus;
use crate::app::state::AppState;
use crate::shared::error::{AppError, AppResult};
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub const CHANGED: &str = "workspace://changed";

static BUSY: AtomicUsize = AtomicUsize::new(0);

/// Work on the open workspace outside the job runner (model and video imports) while alive;
/// the workspace may not be switched under it.
pub struct Busy(());

impl Busy {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        BUSY.fetch_add(1, Ordering::SeqCst);
        Busy(())
    }
}

impl Drop for Busy {
    fn drop(&mut self) {
        BUSY.fetch_sub(1, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn get_workspace(state: State<AppState>) -> AppResult<WorkspaceStatus> {
    super::status(&state.db.lock().unwrap(), &state.workspace)
}

/// First-run default: `~/Documents/VisionCraft`.
#[tauri::command]
pub fn create_default_workspace(app: AppHandle) -> AppResult<WorkspaceStatus> {
    let dir = app
        .path()
        .document_dir()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?
        .join("VisionCraft");
    switch_to(&app, &dir)
}

/// Native folder picker, run from Rust so the page gets no dialog/fs permission.
/// `None` when the user cancels. Async so the blocking dialog stays off the main thread.
#[tauri::command]
pub async fn pick_workspace(app: AppHandle) -> AppResult<Option<WorkspaceStatus>> {
    refuse_busy(&app)?;
    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let dir = picked
        .into_path()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?;
    switch_to(&app, &dir).map(Some)
}

/// Opening a workspace sweeps its leftovers (model `.scrub.tmp`, copies, job folders) and a
/// running job records into the open one, so neither may happen under a job or an import (P5 review).
fn refuse_busy(app: &AppHandle) -> AppResult<()> {
    if app.state::<crate::domain::job::Runner>().busy()
        || app
            .state::<crate::domain::dataset::commands::Imports>()
            .busy()
        || BUSY.load(Ordering::SeqCst) > 0
    {
        return Err(AppError::JobBusy);
    }
    Ok(())
}

fn switch_to(app: &AppHandle, dir: &std::path::Path) -> AppResult<WorkspaceStatus> {
    refuse_busy(app)?;
    let ws = super::open_or_create(dir)?;
    let state = app.state::<AppState>();
    let status = super::activate(&state.db.lock().unwrap(), &state.workspace, ws)?;
    let _ = app.emit(CHANGED, &status);
    Ok(status)
}
