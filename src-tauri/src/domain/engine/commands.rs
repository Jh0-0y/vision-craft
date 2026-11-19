//! Thin Tauri adapters over the engine domain API.

use super::{EngineStatus, Paths, Variant};
use crate::app::state::AppState;
use crate::domain::job;
use crate::shared::error::{AppError, AppResult};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};

pub const PROGRESS: &str = "engine://progress";
/// Sent once per install with `error: null` on success.
pub const FINISHED: &str = "engine://finished";

/// An install is running.
#[derive(Default)]
pub struct Installing(AtomicBool);

#[derive(Clone, Serialize)]
struct Finished {
    error: Option<serde_json::Value>,
}

fn paths(app: &AppHandle) -> AppResult<Paths> {
    let io = |e: tauri::Error| AppError::Io(std::io::Error::other(e.to_string()));
    let exe = std::env::current_exe()?;
    // Tauri puts `externalBin` next to the app binary, without the target suffix.
    let uv = exe.with_file_name(if cfg!(windows) { "uv.exe" } else { "uv" });
    Ok(Paths {
        data: app.path().app_data_dir().map_err(io)?,
        resources: app.path().resource_dir().map_err(io)?,
        uv,
    })
}

#[tauri::command]
pub fn get_engine_status(
    app: AppHandle,
    state: State<AppState>,
    installing: State<Installing>,
) -> AppResult<EngineStatus> {
    super::status(
        &paths(&app)?,
        &state.db.lock().unwrap(),
        installing.0.load(Ordering::SeqCst),
    )
}

/// Installs the build this machine should use (or `variant`, to switch builds) in the
/// background; watch `PROGRESS` and `FINISHED`. A switch deletes the old build when done.
#[tauri::command]
pub fn install_engine(
    app: AppHandle,
    state: State<AppState>,
    installing: State<Installing>,
    variant: Option<Variant>,
) -> AppResult<()> {
    let p = paths(&app)?;
    let choice = super::choose_variant(&super::detect_platform());
    let v = variant
        .or(choice.variant)
        .ok_or(AppError::EngineUnsupported)?;
    let old = super::installed(&state.db.lock().unwrap())?
        .map(|i| i.variant)
        .filter(|o| *o != v);
    if installing.0.swap(true, Ordering::SeqCst) {
        return Err(AppError::Downloading);
    }
    std::thread::spawn(move || {
        let result = super::install(
            &p,
            v,
            &app.state::<AppState>().db,
            &app.state::<job::Runner>(),
            choice.gpu,
            |line| {
                let _ = app.emit(PROGRESS, line);
            },
        )
        .and_then(|_| old.map_or(Ok(()), |o| super::remove_variant(&p, o)));
        app.state::<Installing>().0.store(false, Ordering::SeqCst);
        if let Err(e) = &result {
            log::warn!("engine install failed: {e}");
        }
        let error = result
            .err()
            .map(|e| serde_json::to_value(e).unwrap_or_default());
        let _ = app.emit(FINISHED, Finished { error });
    });
    Ok(())
}

#[tauri::command]
pub fn delete_engine(
    app: AppHandle,
    state: State<AppState>,
    installing: State<Installing>,
    runner: State<job::Runner>,
) -> AppResult<()> {
    if installing.0.load(Ordering::SeqCst) {
        return Err(AppError::Downloading);
    }
    if runner.busy() {
        return Err(AppError::JobBusy);
    }
    super::remove(&paths(&app)?, &state.db.lock().unwrap())
}

/// Puts `status_text` on the clipboard. Also run from the Help menu.
#[tauri::command]
pub fn copy_engine_status(app: AppHandle) -> AppResult<()> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let state = app.state::<AppState>();
    let installing = app.state::<Installing>();
    let s = super::status(
        &paths(&app)?,
        &state.db.lock().unwrap(),
        installing.0.load(Ordering::SeqCst),
    )?;
    let text = super::status_text(&app.package_info().version.to_string(), &s);
    app.clipboard()
        .write_text(text)
        .map_err(|e| AppError::Io(std::io::Error::other(e.to_string())))
}
