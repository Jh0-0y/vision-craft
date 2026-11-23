//! Thin Tauri adapters over image inference.

use super::{NewPredict, Picked, PredictOutcome};
use crate::app::state::AppState;
use crate::domain::job::commands as jobs;
use crate::domain::workspace::with_conn;
use crate::shared::copy_in::Scratch;
use crate::shared::error::{AppError, AppResult};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// File picker (Rust side, so the page never sends a path) → checked copy into `media/probe/`.
/// `None` when the user cancels.
#[tauri::command]
pub async fn pick_probe_image(app: AppHandle) -> AppResult<Option<Picked>> {
    let root = with_conn(&app.state::<AppState>().workspace, |ws, _| {
        Ok(ws.root.clone())
    })?;
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Image", &["jpg", "jpeg", "png", "bmp", "webp"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let src = picked
        .into_path()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?;
    let id = crate::domain::dataset::new_id();
    tauri::async_runtime::spawn_blocking(move || {
        with_conn(&app.state::<AppState>().workspace, |ws, c| {
            if ws.root != root {
                return Err(AppError::NoWorkspace);
            }
            super::add_probe(c, &ws.root, &src, &id).map(Some)
        })
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}

/// Runs `predict-image` and returns its result, or how it failed (`stop_job` stops it).
/// `JOB_BUSY` when another job runs.
#[tauri::command]
pub async fn predict_image(app: AppHandle, new: NewPredict) -> AppResult<PredictOutcome> {
    let engine = jobs::installed(&app)?;
    let id = crate::domain::dataset::new_id();
    let (root, start, image) = with_conn(&app.state::<AppState>().workspace, |ws, c| {
        let (start, image) = super::start_message(c, &ws.root, &id, &new, &engine.device)?;
        Ok((ws.root.clone(), start, image))
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        // Workspace open must not sweep the image or the out folder while the job reads them.
        let _image = Scratch::hold(image);
        let _out = Scratch::temp(crate::domain::validation::out_dir(&root, &id));
        let (status, done) = jobs::run_worker(&app, &engine, id, start, |_| {})?;
        if let (crate::domain::job::Status::Done, Some(r)) = (&status, &done) {
            // Not recording only costs a repeat scrub next time, so the prediction still goes out.
            let noted = crate::domain::workspace::open_conn(&root)
                .and_then(|c| crate::domain::validation::note_cleaned(&c, &new.model_id, r));
            if let Err(e) = noted {
                log::warn!("predict {}: recording cleaned failed: {e}", new.model_id);
            }
        }
        Ok(super::outcome(&status, done.as_ref()))
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}
