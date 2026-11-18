//! Thin Tauri adapters over the labeling domain API.

use super::{Class, Labels, NegativeResult, Shape};
use crate::app::state::AppState;
use crate::domain::workspace::{with_conn, with_conn_mut};
use crate::shared::error::AppResult;
use tauri::State;

#[tauri::command]
pub fn get_labels(state: State<AppState>, image_id: String) -> AppResult<Labels> {
    with_conn(&state.workspace, |_, c| super::get(c, &image_id))
}

#[tauri::command]
pub fn save_labels(
    state: State<AppState>,
    image_id: String,
    base_rev: Option<i64>,
    shapes: Vec<Shape>,
    negative: bool,
) -> AppResult<i64> {
    with_conn_mut(&state.workspace, |_, c| {
        super::save(c, &image_id, base_rev, &shapes, negative)
    })
}

#[tauri::command]
pub fn set_negative(
    state: State<AppState>,
    dataset_id: String,
    image_ids: Vec<String>,
    negative: bool,
) -> AppResult<NegativeResult> {
    with_conn_mut(&state.workspace, |_, c| {
        super::set_negative(c, &dataset_id, &image_ids, negative)
    })
}

#[tauri::command]
pub fn list_classes(state: State<AppState>, dataset_id: String) -> AppResult<Vec<Class>> {
    with_conn(&state.workspace, |_, c| super::classes(c, &dataset_id))
}

#[tauri::command]
pub fn create_class(state: State<AppState>, dataset_id: String, name: String) -> AppResult<Class> {
    with_conn(&state.workspace, |_, c| {
        super::create_class(c, &dataset_id, &name)
    })
}
