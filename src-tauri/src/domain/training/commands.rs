//! Thin Tauri adapters over the training domain API.

use super::{NewTrainingSet, Summary, TrainingSet};
use crate::app::state::AppState;
use crate::domain::workspace::{with_conn, with_conn_mut};
use crate::shared::error::AppResult;
use tauri::State;

#[tauri::command]
pub fn create_training_set(state: State<AppState>, new: NewTrainingSet) -> AppResult<TrainingSet> {
    with_conn_mut(&state.workspace, |_, c| super::create(c, &new))
}

#[tauri::command]
pub fn get_training_set_summary(state: State<AppState>, id: String) -> AppResult<Summary> {
    with_conn(&state.workspace, |_, c| super::summary(c, &id))
}
