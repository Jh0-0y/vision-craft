//! Thin Tauri adapters over the workspace domain API.

use super::{Recent, WorkspaceStatus};
use crate::app::state::AppState;
use crate::domain::dataset::{Dataset, active};
use crate::domain::settings::repository as app_settings;
use crate::shared::error::{AppError, AppResult};
use std::path::{Path, PathBuf};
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

/// Open Project… (native folder picker, run from Rust so the page gets no dialog/fs permission).
/// Only an existing project opens; New Project makes new ones. `None` when the user cancels.
/// Async so the blocking dialog stays off the main thread.
#[tauri::command]
pub async fn pick_workspace(app: AppHandle) -> AppResult<Option<WorkspaceStatus>> {
    refuse_busy(&app)?;
    let Some(dir) = pick_folder(&app) else {
        return Ok(None);
    };
    switch(&app, super::open_existing(&dir)?).map(Some)
}

/// A Recent row.
#[tauri::command]
pub fn open_project(app: AppHandle, path: String) -> AppResult<WorkspaceStatus> {
    refuse_busy(&app)?;
    switch(&app, super::open_existing(Path::new(&path))?)
}

/// New Project's Create (UI-05): `<location>/<name>`, then open it.
#[tauri::command]
pub fn new_project(app: AppHandle, location: String, name: String) -> AppResult<WorkspaceStatus> {
    refuse_busy(&app)?;
    switch(&app, super::create_project(Path::new(&location), &name)?)
}

/// App DB key: Settings › Project "New Projects Location" (UI-62).
const LOCATION_KEY: &str = "project_location";

/// New Project's default Location: the one set in Settings, else `~/VisionCraft`.
#[tauri::command]
pub fn project_location(app: AppHandle, state: State<AppState>) -> AppResult<String> {
    if let Some(p) = app_settings::get(&state.db.lock().unwrap(), LOCATION_KEY)? {
        return Ok(p);
    }
    let home = app
        .path()
        .home_dir()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?;
    Ok(home.join("VisionCraft").to_string_lossy().into_owned())
}

/// Settings › Project "Change…": picks and keeps the New Projects Location. `None` when cancelled.
#[tauri::command]
pub async fn change_project_location(app: AppHandle) -> AppResult<Option<String>> {
    let Some(dir) = pick_folder(&app) else {
        return Ok(None);
    };
    let path = dir.to_string_lossy().into_owned();
    let state = app.state::<AppState>();
    app_settings::set(&state.db.lock().unwrap(), LOCATION_KEY, &path)?;
    Ok(Some(path))
}

/// Settings › Project "Hidden Data": the project's other datasets that hold data (ADR-012).
#[tauri::command]
pub fn list_hidden_datasets(state: State<AppState>) -> AppResult<Vec<Dataset>> {
    super::with_conn(&state.workspace, |_, c| active::hidden(c))
}

/// Switch Data…: use another dataset, then reopen the project so every window starts fresh
/// (a new session, like opening a project). Refused while a job or an import runs.
#[tauri::command]
pub fn switch_dataset(app: AppHandle, id: String) -> AppResult<WorkspaceStatus> {
    refuse_busy(&app)?;
    let state = app.state::<AppState>();
    let root = super::with_conn(&state.workspace, |ws, c| {
        active::switch(c, &id)?;
        Ok(ws.root.clone())
    })?;
    switch(&app, super::open_existing(&root)?)
}

/// Settings › Project "Disk": bytes under the project's images, training sets and runs.
#[tauri::command]
pub fn project_disk(state: State<AppState>) -> AppResult<super::Disk> {
    let root = super::with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    Ok(super::disk(&root))
}

/// New Project's Choose…: a folder to make the project in. `None` when cancelled.
#[tauri::command]
pub async fn pick_project_location(app: AppHandle) -> Option<String> {
    pick_folder(&app).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn list_recent_projects(state: State<AppState>) -> AppResult<Vec<Recent>> {
    super::recent(&state.db.lock().unwrap())
}

#[tauri::command]
pub fn forget_recent_project(state: State<AppState>, path: String) -> AppResult<()> {
    super::forget_recent(&state.db.lock().unwrap(), &path)
}

/// Reveal in Finder / Show in Explorer for the open project.
#[tauri::command]
pub fn reveal_project(state: State<AppState>) -> AppResult<()> {
    let root = super::with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    super::reveal(&root)
}

fn pick_folder(app: &AppHandle) -> Option<PathBuf> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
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
    switch(app, super::open_or_create(dir)?)
}

fn switch(app: &AppHandle, ws: super::Workspace) -> AppResult<WorkspaceStatus> {
    let state = app.state::<AppState>();
    let status = super::activate(&state.db.lock().unwrap(), &state.workspace, ws)?;
    let _ = app.emit(CHANGED, &status);
    Ok(status)
}
