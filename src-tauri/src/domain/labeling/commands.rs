//! Thin Tauri adapters over the labeling domain API.

use super::{Class, Labels, NegativeResult, ReviewResult, Shape};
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
    reviewed: Option<bool>,
) -> AppResult<i64> {
    with_conn_mut(&state.workspace, |_, c| {
        super::save_as(c, &image_id, base_rev, &shapes, negative, reviewed)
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
pub fn set_reviewed(
    state: State<AppState>,
    dataset_id: String,
    image_ids: Vec<String>,
    reviewed: bool,
) -> AppResult<ReviewResult> {
    with_conn_mut(&state.workspace, |_, c| {
        super::set_reviewed(c, &dataset_id, &image_ids, reviewed)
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

#[tauri::command]
pub fn rename_class(state: State<AppState>, class_id: String, name: String) -> AppResult<()> {
    with_conn_mut(&state.workspace, |_, c| {
        super::rename_class(c, &class_id, &name)
    })
}

#[tauri::command]
pub fn set_class_color(state: State<AppState>, class_id: String, color: i64) -> AppResult<()> {
    with_conn(&state.workspace, |_, c| {
        super::set_class_color(c, &class_id, color)
    })
}

#[tauri::command]
pub fn delete_class(state: State<AppState>, class_id: String) -> AppResult<usize> {
    with_conn_mut(&state.workspace, |_, c| super::delete_class(c, &class_id))
}

#[tauri::command]
pub fn merge_class(state: State<AppState>, from: String, into: String) -> AppResult<usize> {
    with_conn_mut(&state.workspace, |_, c| super::merge_class(c, &from, &into))
}

/// Where an image's file should be in the work folder (shown when it can't be opened, UI-21 ②).
/// `None` for an unknown image; the file itself may be missing.
#[tauri::command]
pub fn image_file_path(state: State<AppState>, image_id: String) -> AppResult<Option<String>> {
    with_conn(&state.workspace, |ws, c| {
        Ok(crate::domain::media::repository::image_file(c, &image_id)?
            .map(|(file, _)| ws.root.join(file).display().to_string()))
    })
}
