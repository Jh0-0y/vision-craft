//! Thin Tauri adapters over validation.

use super::{NewVal, ValScore};
use crate::app::state::AppState;
use crate::domain::job::{Event, Status, commands as jobs};
use crate::domain::run::commands::{JOB_PROGRESS, JOB_STATUS};
use crate::domain::training::files;
use crate::domain::workspace::{self, with_conn};
use crate::shared::copy_in::Scratch;
use crate::shared::error::{AppError, AppResult};
use tauri::{AppHandle, Emitter, Manager, State};

/// Starts a `val` job and returns its ID. Status and progress go out as `job://status` and
/// `job://progress` with `valId` (training uses `runId`); the final status follows the record,
/// so a screen that refetches on it sees the new score.
#[tauri::command]
pub fn start_validation(app: AppHandle, new: NewVal) -> AppResult<String> {
    let state = app.state::<AppState>();
    let engine = jobs::installed(&app)?;
    let id = crate::domain::dataset::new_id();
    let (root, start) = with_conn(&state.workspace, |ws, c| {
        let start = super::start_message(c, &ws.root, &id, &new, &engine.device)?;
        // Under the same lock as the files check: a delete or rebuild can't slip in between.
        if !files::hold(&new.set_id) {
            return Err(AppError::JobBusy);
        }
        Ok((ws.root.clone(), start))
    })?;
    let out = Scratch::temp(super::out_dir(&root, &id));
    let (emitter, val_id) = (app.clone(), id.clone());
    let started = jobs::start_worker(&app, &engine, id.clone(), start, move |e| match e {
        Event::Status(s) if !s.is_final() => {
            let _ = emitter.emit(
                JOB_STATUS,
                serde_json::json!({ "valId": val_id, "status": s }),
            );
        }
        Event::Progress(m) => {
            let mut m = m.clone();
            m.insert("valId".into(), val_id.clone().into());
            let _ = emitter.emit(JOB_PROGRESS, m);
        }
        _ => {}
    });
    let ending = match started {
        Ok(e) => e,
        Err(e) => {
            files::release(&new.set_id);
            return Err(e);
        }
    };
    let val_id = id.clone();
    std::thread::spawn(move || {
        let (mut status, done) = ending.wait();
        if let (Status::Done, Some(r)) = (&status, &done) {
            let recorded = (|| {
                let now = crate::domain::dataset::now_ms();
                let score =
                    super::score_of(&val_id, &new, r, &engine.ultralytics, &engine.device, now)?;
                let conn = workspace::open_conn(&root)?;
                super::record(&conn, score.as_ref(), &engine.lock_sha256, &new.model_id, r)
            })();
            if let Err(e) = recorded {
                log::error!("validation {val_id}: recording failed: {e}");
                status = Status::Failed {
                    code: "internal".into(),
                    message: e.to_string(),
                    fields: Default::default(),
                };
            }
        }
        files::release(&new.set_id);
        drop(out);
        let _ = app.emit(
            JOB_STATUS,
            serde_json::json!({ "valId": val_id, "status": status }),
        );
    });
    Ok(id)
}

/// A model's finished validations, newest first.
#[tauri::command]
pub fn list_val_scores(state: State<AppState>, model_id: String) -> AppResult<Vec<ValScore>> {
    with_conn(&state.workspace, |_, c| {
        super::repository::list(c, &model_id)
    })
}
