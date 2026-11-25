//! Thin Tauri adapters over the components domain API.

use super::{Component, Kind, Progress};
use crate::app::state::AppState;
use crate::shared::error::{AppError, AppResult};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

pub const PROGRESS: &str = "components://progress";
/// Sent once per download with `error: null` on success.
pub const FINISHED: &str = "components://finished";

/// Names being downloaded right now, and those asked to stop.
#[derive(Default)]
pub struct Downloads {
    running: Mutex<HashSet<String>>,
    stopping: Mutex<HashSet<String>>,
}

impl Downloads {
    pub fn any(&self) -> bool {
        !self.running.lock().unwrap().is_empty()
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Finished {
    name: String,
    error: Option<serde_json::Value>,
}

fn find(app: &AppHandle, name: &str) -> AppResult<Component> {
    super::catalog(&app.path().resource_dir().map_err(io)?)?
        .into_iter()
        .find(|c| c.name == name)
        .ok_or_else(|| AppError::InvalidInput(format!("unknown component {name}")))
}

fn io(e: tauri::Error) -> AppError {
    AppError::Io(std::io::Error::other(e.to_string()))
}

fn data_dir(app: &AppHandle) -> AppResult<std::path::PathBuf> {
    app.path().app_data_dir().map_err(io)
}

#[tauri::command]
pub fn list_components(app: AppHandle, state: State<AppState>) -> AppResult<Vec<super::State>> {
    let catalog = super::catalog(&app.path().resource_dir().map_err(io)?)?;
    super::states(&state.db, &data_dir(&app)?, &catalog)
}

/// Starts a download (or resumes one) and returns at once; watch `PROGRESS` and `FINISHED`.
#[tauri::command]
pub fn download_component(
    app: AppHandle,
    downloads: State<Downloads>,
    name: String,
) -> AppResult<()> {
    let c = find(&app, &name)?;
    let data = data_dir(&app)?;
    if !downloads.running.lock().unwrap().insert(name.clone()) {
        return Err(AppError::Downloading);
    }
    std::thread::spawn(move || {
        let mut last = Instant::now();
        let mut emit = |done: u64, total: u64| {
            if app
                .state::<Downloads>()
                .stopping
                .lock()
                .unwrap()
                .contains(&c.name)
            {
                return false;
            }
            if last.elapsed() >= Duration::from_millis(150) || done == total {
                last = Instant::now();
                let _ = app.emit(
                    PROGRESS,
                    Progress {
                        name: c.name.clone(),
                        done,
                        total,
                    },
                );
            }
            true
        };
        let db = &app.state::<AppState>().db;
        let result = if c.kind == Kind::Ffmpeg {
            super::ffmpeg::install(db, &data, &c, &mut emit)
        } else {
            super::install(db, &data, &c, |done| emit(done, c.bytes))
        };
        let downloads = app.state::<Downloads>();
        downloads.running.lock().unwrap().remove(&c.name);
        downloads.stopping.lock().unwrap().remove(&c.name);
        if let Err(e) = &result {
            log::warn!("download {} failed: {e}", c.name);
        }
        let error = result
            .err()
            .map(|e| serde_json::to_value(e).unwrap_or_default());
        let _ = app.emit(
            FINISHED,
            Finished {
                name: c.name,
                error,
            },
        );
    });
    Ok(())
}

#[tauri::command]
pub fn delete_component(
    app: AppHandle,
    state: State<AppState>,
    downloads: State<Downloads>,
    name: String,
) -> AppResult<()> {
    if downloads.running.lock().unwrap().contains(&name) {
        return Err(AppError::Downloading);
    }
    // A job or a video import may be using FFmpeg or the weight right now.
    crate::domain::workspace::commands::refuse_busy(&app)?;
    let c = find(&app, &name)?;
    super::remove(&state.db.lock().unwrap(), &data_dir(&app)?, &c)
}

/// Stops a download; its `FINISHED` comes with `CANCELLED` and the `.part` stays to resume.
#[tauri::command]
pub fn cancel_download(downloads: State<Downloads>, name: String) {
    // Under `running`'s lock, so an ending download cannot leave a stale stop behind.
    let running = downloads.running.lock().unwrap();
    if running.contains(&name) {
        downloads.stopping.lock().unwrap().insert(name);
    }
}
