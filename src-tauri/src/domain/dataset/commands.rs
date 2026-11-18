//! Thin Tauri adapters over the dataset domain API.

use super::import::{self, Progress, Rejected};
use super::{Dataset, ImageItem};
use crate::app::state::AppState;
use crate::domain::workspace;
use crate::shared::error::{AppError, AppResult};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, Window, WindowEvent};
use tauri_plugin_dialog::DialogExt;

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

#[tauri::command]
pub fn list_images(
    state: State<AppState>,
    dataset_id: String,
    search: String,
) -> AppResult<Vec<ImageItem>> {
    workspace::with_conn(&state.workspace, |_, c| {
        super::images(c, &dataset_id, &search)
    })
}

/// Progress of the running import, sent to every window.
pub const IMPORT: &str = "dataset://import";
/// Files were dropped on a window; sent to that window only. Paths stay in Rust.
pub const DROPPED: &str = "dataset://dropped";
const EMIT_EVERY: Duration = Duration::from_millis(100);

#[derive(Default)]
pub struct Imports {
    running: Mutex<Option<Arc<AtomicBool>>>,
    /// Last drop per window label, waiting for the page to name the dataset.
    dropped: Mutex<HashMap<String, Vec<PathBuf>>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportEvent<'a> {
    job_id: &'a str,
    dataset_id: &'a str,
    done: usize,
    total: usize,
    imported: usize,
    rejected_count: usize,
    finished: bool,
    cancelled: bool,
    /// Only on the last event, to keep progress events small.
    rejected: Option<&'a [Rejected]>,
    /// Error code when the import stopped on a DB or disk error.
    error: Option<&'static str>,
}

impl<'a> ImportEvent<'a> {
    fn new(
        job_id: &'a str,
        dataset_id: &'a str,
        p: &'a Progress,
        finished: bool,
        error: Option<&'static str>,
    ) -> Self {
        Self {
            job_id,
            dataset_id,
            done: p.done,
            total: p.total,
            imported: p.imported,
            rejected_count: p.rejected.len(),
            finished,
            cancelled: false,
            rejected: finished.then_some(&p.rejected[..]),
            error,
        }
    }

    fn cancelled(mut self, cancelled: bool) -> Self {
        self.cancelled = cancelled;
        self
    }
}

/// Native file picker (multi-select). `None` when the user cancels, else the job ID.
#[tauri::command]
pub async fn pick_and_import(app: AppHandle, dataset_id: String) -> AppResult<Option<String>> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Images", &["jpg", "jpeg", "png", "bmp", "webp"])
        .blocking_pick_files()
    else {
        return Ok(None);
    };
    let paths = picked
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .collect();
    start(&app, dataset_id, paths).map(Some)
}

/// Imports the files last dropped on the calling window. `None` when nothing is waiting.
#[tauri::command]
pub fn import_dropped(
    app: AppHandle,
    window: Window,
    dataset_id: String,
) -> AppResult<Option<String>> {
    let imports = app.state::<Imports>();
    let Some(paths) = imports.dropped.lock().unwrap().remove(window.label()) else {
        return Ok(None);
    };
    start(&app, dataset_id, paths).map(Some)
}

#[tauri::command]
pub fn cancel_import(imports: State<Imports>) {
    if let Some(flag) = imports.running.lock().unwrap().as_ref() {
        flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn hide_images(
    state: State<AppState>,
    dataset_id: String,
    image_ids: Vec<String>,
) -> AppResult<usize> {
    let guard = state.workspace.read().unwrap();
    let ws = guard.as_ref().ok_or(AppError::NoWorkspace)?;
    let mut conn = ws.conn.lock().unwrap();
    super::hide(&mut conn, &dataset_id, &image_ids)
}

/// Window event hook: remembers dropped paths so the page never handles them.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
        let imports = window.state::<Imports>();
        imports
            .dropped
            .lock()
            .unwrap()
            .insert(window.label().to_owned(), paths.clone());
        let _ = window.emit_to(window.label(), DROPPED, paths.len());
    }
}

fn start(app: &AppHandle, dataset_id: String, paths: Vec<PathBuf>) -> AppResult<String> {
    let root = {
        let state = app.state::<AppState>();
        let guard = state.workspace.read().unwrap();
        guard.as_ref().ok_or(AppError::NoWorkspace)?.root.clone()
    };
    let mut conn = workspace::open_conn(&root)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let imports = app.state::<Imports>();
        let mut running = imports.running.lock().unwrap();
        if running.is_some() {
            return Err(AppError::InvalidInput(
                "an import is already running".into(),
            ));
        }
        *running = Some(cancel.clone());
    }
    let job_id = super::new_id();
    let (app, job) = (app.clone(), job_id.clone());
    std::thread::spawn(move || {
        let files = import::expand(&paths);
        let mut last = Instant::now() - EMIT_EVERY;
        let cancelled = || cancel.load(Ordering::Relaxed);
        let result = import::run(&root, &mut conn, &dataset_id, &files, &cancel, |p| {
            if last.elapsed() >= EMIT_EVERY {
                last = Instant::now();
                let _ = app.emit(IMPORT, ImportEvent::new(&job, &dataset_id, p, false, None));
            }
        });
        // Clear before the last event so a new import can start as soon as the page hears it.
        *app.state::<Imports>().running.lock().unwrap() = None;
        let _ = match result {
            Ok(p) => app.emit(
                IMPORT,
                ImportEvent::new(&job, &dataset_id, &p, true, None).cancelled(cancelled()),
            ),
            Err(e) => {
                log::error!("import {job} failed: {e}");
                let empty = Progress {
                    total: files.len(),
                    ..Progress::default()
                };
                app.emit(
                    IMPORT,
                    ImportEvent::new(&job, &dataset_id, &empty, true, Some(e.code())),
                )
            }
        };
    });
    Ok(job_id)
}
