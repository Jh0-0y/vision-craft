//! Thin Tauri adapters over the dataset domain API.

use super::Dataset;
use crate::app::state::AppState;
use crate::domain::workspace;
use crate::shared::error::AppResult;
use tauri::State;

#[tauri::command]
pub fn list_datasets(state: State<AppState>) -> AppResult<Vec<Dataset>> {
    workspace::with_conn(&state.workspace, |_, c| super::list(c))
}

#[tauri::command]
pub fn create_dataset(state: State<AppState>, name: String) -> AppResult<Dataset> {
    workspace::with_conn(&state.workspace, |_, c| super::create(c, &name))
}

#[tauri::command]
pub fn rename_dataset(state: State<AppState>, id: String, name: String) -> AppResult<()> {
    workspace::with_conn(&state.workspace, |_, c| super::rename(c, &id, &name))
}
