//! Thin Tauri adapters over model import.

use super::Outcome;
use crate::app::state::AppState;
use crate::domain::job::{self, commands as jobs};
use crate::domain::workspace::with_conn;
use crate::shared::error::{AppError, AppResult};
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// Model imports copying or checking now; the workspace may not be switched under them.
pub static IMPORTING: AtomicUsize = AtomicUsize::new(0);

struct Importing;
impl Importing {
    fn new() -> Self {
        IMPORTING.fetch_add(1, Ordering::SeqCst);
        Importing
    }
}
impl Drop for Importing {
    fn drop(&mut self) {
        IMPORTING.fetch_sub(1, Ordering::SeqCst);
    }
}

/// File picker (Rust side, so the page never sends a path) → copy → `inspect-model` → register.
/// `None` when the user cancels.
#[tauri::command]
pub async fn import_model(app: AppHandle) -> AppResult<Option<Outcome>> {
    let state = app.state::<AppState>();
    let engine = jobs::installed(&app)?;
    let root = with_conn(&state.workspace, |ws, _| Ok(ws.root.clone()))?;
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("PyTorch", &["pt"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let src = picked
        .into_path()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?;
    // Before copying anything: a training or another check holds the worker.
    if app.state::<job::Runner>().busy() {
        return Err(AppError::JobBusy);
    }
    let max = jobs::max_bytes(&app)?;
    let id = crate::domain::dataset::new_id();
    let importing = Importing::new();
    tauri::async_runtime::spawn_blocking(move || {
        let _importing = importing;
        let inspect = |p: &std::path::Path| {
            let start = serde_json::json!({ "kind": "inspect-model", "weights": p });
            let serde_json::Value::Object(start) = start else {
                unreachable!()
            };
            jobs::run_worker(&app, &engine, id.clone(), start, |_| {})
        };
        let state = app.state::<AppState>();
        super::import(&root, &src, &id, max, &inspect, |m| {
            with_conn(&state.workspace, |ws, c| {
                if ws.root != root {
                    return Err(AppError::NoWorkspace);
                }
                super::register(c, m)
            })
        })
        .map(Some)
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}
