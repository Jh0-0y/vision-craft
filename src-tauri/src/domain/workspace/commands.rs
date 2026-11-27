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

/// New Project's Create (UI-05): `<location>/<name>`, then open it. The location is kept as the
/// next New Project's (the same value as Settings › Project "New Projects Location").
#[tauri::command]
pub fn new_project(app: AppHandle, location: String, name: String) -> AppResult<WorkspaceStatus> {
    refuse_busy(&app)?;
    let opened = switch(&app, super::create_project(Path::new(&location), &name)?)?;
    let state = app.state::<AppState>();
    app_settings::set(&state.db.lock().unwrap(), LOCATION_KEY, &location)?;
    Ok(opened)
}

/// App DB key: Settings › Project "New Projects Location" (UI-62).
const LOCATION_KEY: &str = "project_location";

/// New Project's Location: the last one used or set in Settings. `None` until the user picks
/// one: the app never chooses or makes a projects folder itself (decided 2026-11-25).
#[tauri::command]
pub fn project_location(state: State<AppState>) -> AppResult<Option<String>> {
    app_settings::get(&state.db.lock().unwrap(), LOCATION_KEY)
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

/// Delete…'s confirmation (H10): what deleting `ids` of the hidden data takes away.
#[tauri::command]
pub fn hidden_data_summary(
    state: State<AppState>,
    ids: Vec<String>,
) -> AppResult<crate::domain::dataset::delete::Summary> {
    super::with_conn(&state.workspace, |ws, c| {
        let mut sum = crate::domain::dataset::delete::Summary::default();
        for id in &ids {
            sum = sum + crate::domain::dataset::delete::summary(c, &ws.root, id)?;
        }
        Ok(sum)
    })
}

/// Delete…: deletes `ids` of the hidden data for good (H10, ADR-014's rules). Refused while a
/// job, an import or a set build runs, as image deletes are.
#[tauri::command]
pub fn delete_hidden_data(app: AppHandle, ids: Vec<String>) -> AppResult<()> {
    refuse_busy(&app)?;
    if crate::domain::training::files::any_in_use() {
        return Err(AppError::JobBusy);
    }
    let state = app.state::<AppState>();
    super::with_conn_mut(&state.workspace, |ws, c| {
        for id in &ids {
            crate::domain::dataset::delete::delete_dataset(c, &ws.root, id)?;
        }
        Ok(())
    })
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

#[tauri::command]
pub fn clear_recent_projects(state: State<AppState>) -> AppResult<()> {
    let keep = super::with_conn(&state.workspace, |ws, _| Ok(ws.root.clone())).ok();
    super::clear_recent(
        &state.db.lock().unwrap(),
        keep.as_deref().map(|p| p.to_string_lossy()).as_deref(),
    )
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
pub(crate) fn refuse_busy(app: &AppHandle) -> AppResult<()> {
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

fn switch(app: &AppHandle, ws: super::Workspace) -> AppResult<WorkspaceStatus> {
    let state = app.state::<AppState>();
    let status = super::activate(&state.db.lock().unwrap(), &state.workspace, ws)?;
    let _ = app.emit(CHANGED, &status);
    Ok(status)
}
