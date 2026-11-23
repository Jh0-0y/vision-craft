//! Thin Tauri adapters over the training domain API.

use super::files::BuildResult;
use super::{NewTrainingSet, Summary, TrainingSet};
use crate::app::state::AppState;
use crate::domain::workspace::{with_conn, with_conn_mut};
use crate::shared::error::{AppError, AppResult};
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub fn create_training_set(state: State<AppState>, new: NewTrainingSet) -> AppResult<TrainingSet> {
    with_conn_mut(&state.workspace, |_, c| super::create(c, &new))
}

#[tauri::command]
pub fn get_training_set_summary(state: State<AppState>, id: String) -> AppResult<Summary> {
    with_conn(&state.workspace, |_, c| super::summary(c, &id))
}

/// Links originals and writes labels off the main thread; the DB is locked only briefly.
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
        super::files::build(&ws.root, &ws.conn, &id, allow_copy)
    })
    .await
    .map_err(|e| AppError::Io(std::io::Error::other(e.to_string())))?
}
