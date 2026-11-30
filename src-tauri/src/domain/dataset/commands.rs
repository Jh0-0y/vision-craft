//! Thin Tauri adapters over the dataset domain API.

use super::active::{self, Active};
use super::export;
use super::import::{self, Applied, Progress, Rejected};
use super::yolo::{self, Against, Problem, Summary, YoloClass};
use super::{Dataset, ImageItem};
use crate::app::i18n;
use crate::app::state::AppState;
use crate::domain::labeling::{self, ClassTarget};
use crate::domain::workspace;
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, TransactionBehavior};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, Window, WindowEvent};
use tauri_plugin_dialog::DialogExt;

/// The dataset the open project uses (ADR-012), or the datasets to pick from.
#[tauri::command]
pub fn get_project(state: State<AppState>) -> AppResult<Active> {
    workspace::with_conn(&state.workspace, resolve)
}

#[tauri::command]
pub fn choose_dataset(state: State<AppState>, id: String) -> AppResult<Dataset> {
    workspace::with_conn(&state.workspace, |_, c| active::choose(c, &id))
}

/// The project's one dataset; empty while an older workspace waits for `choose_dataset`.
#[tauri::command]
pub fn list_datasets(state: State<AppState>) -> AppResult<Vec<Dataset>> {
    workspace::with_conn(&state.workspace, |ws, c| {
        Ok(match resolve(ws, c)? {
            Active::Ready { dataset } => vec![dataset],
            Active::Choose { .. } => Vec::new(),
        })
    })
}

fn resolve(ws: &workspace::Workspace, c: &Connection) -> AppResult<Active> {
    let folder = ws.root.file_name().map(|n| n.to_string_lossy());
    active::resolve(c, folder.as_deref().unwrap_or_default())
}

/// A project holds one dataset (ADR-012 decision 3): only a workspace with none may make one.
#[tauri::command]
pub fn create_dataset(state: State<AppState>, name: String) -> AppResult<Dataset> {
    workspace::with_conn(&state.workspace, |_, c| active::create_first(c, &name))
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
    /// Last YOLO folder read per window label, waiting for the class mapping.
    yolo: Mutex<HashMap<String, yolo::Scan>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportEvent<'a> {
    job_id: &'a str,
    dataset_id: &'a str,
    /// `files` or `yolo`: what is coming in.
    kind: &'static str,
    done: usize,
    total: usize,
    imported: usize,
    existing: usize,
    duplicates: usize,
    unchanged: usize,
    attached: usize,
    differ: usize,
    replaced: usize,
    rejected_count: usize,
    /// Classes a labeled-data import made.
    new_classes: usize,
    finished: bool,
    cancelled: bool,
    /// Only on the last event, to keep progress events small.
    rejected: Option<&'a [Rejected]>,
    /// Only on the last event: existing images whose labels a labeled-data import wrote (UI-15
    /// Show Changed).
    changed: Option<&'a [String]>,
    /// Error code when the import stopped on a DB or disk error.
    error: Option<&'static str>,
}

impl<'a> ImportEvent<'a> {
    fn new(
        job_id: &'a str,
        dataset_id: &'a str,
        kind: &'static str,
        p: &'a Progress,
        finished: bool,
        error: Option<&'static str>,
    ) -> Self {
        Self {
            job_id,
            dataset_id,
            kind,
            done: p.done,
            total: p.total,
            imported: p.imported,
            existing: p.existing,
            duplicates: p.duplicates,
            unchanged: p.unchanged,
            attached: p.attached,
            differ: p.differ,
            replaced: p.replaced,
            rejected_count: p.rejected.len(),
            new_classes: p.new_classes,
            finished,
            cancelled: false,
            rejected: finished.then_some(&p.rejected[..]),
            changed: finished.then_some(&p.changed[..]),
            error,
        }
    }

    fn cancelled(mut self, cancelled: bool) -> Self {
        self.cancelled = cancelled;
        self
    }
}

/// What importing the picked or dropped files would do (UI-11). The paths stay in Rust.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagesPreview {
    /// The one picked file or folder's name, else the first one's.
    name: String,
    picked: usize,
    #[serde(flatten)]
    counts: import::Preview,
}

/// Native file picker (multi-select). Keeps the files for [`import_dropped`] like a drop and
/// counts them against `dataset_id`. `None` when the user cancels.
#[tauri::command]
pub async fn pick_images(
    app: AppHandle,
    window: Window,
    dataset_id: String,
) -> AppResult<Option<ImagesPreview>> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter(
            i18n::current(&app).t("filter_images"),
            &["jpg", "jpeg", "png", "bmp", "webp"],
        )
        .blocking_pick_files()
    else {
        return Ok(None);
    };
    let paths: Vec<PathBuf> = picked
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .collect();
    app.state::<Imports>()
        .dropped
        .lock()
        .unwrap()
        .insert(window.label().to_owned(), paths.clone());
    preview_paths(&app, &dataset_id, &paths).map(Some)
}

/// Counts the files last dropped on the calling window, leaving them for [`import_dropped`].
#[tauri::command]
pub async fn preview_dropped(
    app: AppHandle,
    window: Window,
    dataset_id: String,
) -> AppResult<Option<ImagesPreview>> {
    let paths = app
        .state::<Imports>()
        .dropped
        .lock()
        .unwrap()
        .get(window.label())
        .cloned();
    match paths {
        Some(paths) => preview_paths(&app, &dataset_id, &paths).map(Some),
        None => Ok(None),
    }
}

fn preview_paths(app: &AppHandle, dataset_id: &str, paths: &[PathBuf]) -> AppResult<ImagesPreview> {
    let files = import::expand(paths);
    // Hashed without the DB, on this command's own connection after.
    let hashes: Vec<Option<String>> = files.iter().map(|f| import::sha256_file(f).ok()).collect();
    let root = {
        let state = app.state::<AppState>();
        let guard = state.workspace.read().unwrap();
        guard.as_ref().ok_or(AppError::NoWorkspace)?.root.clone()
    };
    let mut conn = workspace::open_conn(&root)?;
    import::fill_hashes(&root, &mut conn, Some(dataset_id))?;
    Ok(ImagesPreview {
        name: paths
            .first()
            .and_then(|p| p.file_name())
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        picked: paths.len(),
        counts: import::preview(&conn, dataset_id, &hashes)?,
    })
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

impl Imports {
    pub fn busy(&self) -> bool {
        self.running.lock().unwrap().is_some()
    }
}

#[tauri::command]
pub fn cancel_import(imports: State<Imports>) {
    if let Some(flag) = imports.running.lock().unwrap().as_ref() {
        flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn delete_images(
    app: AppHandle,
    state: State<AppState>,
    dataset_id: String,
    image_ids: Vec<String>,
) -> AppResult<usize> {
    // Any job, import or set build may be reading these images (ADR-014 decision 5).
    workspace::commands::refuse_busy(&app)?;
    if crate::domain::training::files::any_in_use() {
        return Err(AppError::JobBusy);
    }
    workspace::with_conn_mut(&state.workspace, |ws, conn| {
        super::delete::delete(conn, &ws.root, &dataset_id, &image_ids)
    })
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
    let ds = dataset_id.clone();
    start_with(
        app,
        dataset_id,
        import::SOURCE_FILES,
        move |root, conn, cancel, progress| {
            let files = import::expand(&paths);
            // Images from before hashes existed must be found too.
            import::fill_hashes(root, conn, Some(&ds))?;
            import::run(
                root,
                conn,
                &ds,
                &files,
                import::SOURCE_FILES,
                cancel,
                progress,
                &mut |_, _, _, _| Ok(Applied::None),
            )
        },
    )
}

type Work = dyn FnOnce(&Path, &mut Connection, &AtomicBool, &mut dyn FnMut(&Progress)) -> AppResult<Progress>
    + Send;

/// Runs one import at a time on its own thread and DB connection, sending progress events.
fn start_with(
    app: &AppHandle,
    dataset_id: String,
    kind: &'static str,
    work: impl FnOnce(
        &Path,
        &mut Connection,
        &AtomicBool,
        &mut dyn FnMut(&Progress),
    ) -> AppResult<Progress>
    + Send
    + 'static,
) -> AppResult<String> {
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
    let work: Box<Work> = Box::new(work);
    std::thread::spawn(move || {
        let mut last = Instant::now() - EMIT_EVERY;
        let cancelled = || cancel.load(Ordering::Relaxed);
        let result = work(&root, &mut conn, &cancel, &mut |p| {
            if last.elapsed() >= EMIT_EVERY {
                last = Instant::now();
                let _ = app.emit(
                    IMPORT,
                    ImportEvent::new(&job, &dataset_id, kind, p, false, None),
                );
            }
        });
        // Clear before the last event so a new import can start as soon as the page hears it.
        *app.state::<Imports>().running.lock().unwrap() = None;
        let _ = match result {
            Ok(p) => app.emit(
                IMPORT,
                ImportEvent::new(&job, &dataset_id, kind, &p, true, None).cancelled(cancelled()),
            ),
            Err(e) => {
                log::error!("import {job} failed: {e}");
                let empty = Progress::default();
                app.emit(
                    IMPORT,
                    ImportEvent::new(&job, &dataset_id, kind, &empty, true, Some(e.code())),
                )
            }
        };
    });
    Ok(job_id)
}

/// What the page shows before a YOLO import (S05). The folder path stays in Rust.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YoloPreview {
    /// The folder or zip name.
    folder_name: String,
    problem: Option<Problem>,
    /// No usable class names: `classes` come from the label numbers with empty names (UI-14 ②).
    names_problem: Option<Problem>,
    classes: Vec<YoloClass>,
    box_sets: Vec<yolo::BoxSet>,
    summary: Summary,
    /// Images with the same content as one before them in the folder: only the first goes in.
    duplicates: usize,
    /// What importing into `dataset_id` would do; `None` for a new dataset.
    against: Option<Against>,
}

/// Native folder picker (or a zip file picker when `zip`), then reads the folder and, for an
/// existing dataset, hashes its images to count what is already there (on its own connection:
/// the shared one stays free). A zip is unpacked into the workspace's `jobs` folder first.
/// `None` when the user cancels.
#[tauri::command]
pub async fn pick_yolo_folder(
    app: AppHandle,
    window: Window,
    dataset_id: Option<String>,
    zip: bool,
) -> AppResult<Option<YoloPreview>> {
    let dialog = app.dialog().file();
    let picked = if zip {
        dialog.add_filter("Zip", &["zip"]).blocking_pick_file()
    } else {
        dialog.blocking_pick_folder()
    };
    let Some(picked) = picked else {
        return Ok(None);
    };
    let chosen = picked
        .into_path()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?;
    read_yolo(&app, &window, dataset_id, chosen, zip).map(Some)
}

/// The files last dropped on the calling window as labeled data (F11): one `.zip`, or one
/// folder that [`yolo::looks_labeled`]. `None` otherwise: they go to the photo sheet.
#[tauri::command]
pub async fn preview_dropped_yolo(
    app: AppHandle,
    window: Window,
    dataset_id: Option<String>,
) -> AppResult<Option<YoloPreview>> {
    let paths = app
        .state::<Imports>()
        .dropped
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .unwrap_or_default();
    let [one] = paths.as_slice() else {
        return Ok(None);
    };
    let zip = one.is_file()
        && one
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("zip"));
    if !zip && !(one.is_dir() && yolo::looks_labeled(one)) {
        return Ok(None);
    }
    read_yolo(&app, &window, dataset_id, one.clone(), zip).map(Some)
}

/// Reads a picked or dropped folder (or zip, unpacked first) and keeps it for the import.
fn read_yolo(
    app: &AppHandle,
    window: &Window,
    dataset_id: Option<String>,
    chosen: PathBuf,
    zip: bool,
) -> AppResult<YoloPreview> {
    let folder_name = chosen
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let pending = &app.state::<Imports>().yolo;
    pending.lock().unwrap().remove(window.label());
    let read = if zip {
        let ws_root = {
            let state = app.state::<AppState>();
            let guard = state.workspace.read().unwrap();
            guard.as_ref().ok_or(AppError::NoWorkspace)?.root.clone()
        };
        super::unzip::unpack(&chosen, &ws_root.join("jobs"))?.and_then(|(dir, root)| {
            yolo::scan(&root).map(|scan| yolo::Scan {
                origin: chosen.clone(),
                unpacked: Some(Arc::new(dir)),
                ..scan
            })
        })
    } else {
        yolo::scan(&chosen)
    };
    Ok(match read {
        Ok(scan) => {
            let hashes = yolo::hash_items(&scan);
            let against = match dataset_id {
                Some(ds) => Some(against(app, &ds, &scan, &hashes)?),
                None => None,
            };
            let preview = YoloPreview {
                folder_name,
                problem: None,
                names_problem: scan.names_problem,
                classes: scan.classes.clone(),
                box_sets: scan.box_sets.clone(),
                summary: scan.summary.clone(),
                duplicates: yolo::duplicates(&hashes),
                against,
            };
            pending
                .lock()
                .unwrap()
                .insert(window.label().to_owned(), scan);
            preview
        }
        Err(problem) => YoloPreview {
            folder_name,
            problem: Some(problem),
            names_problem: None,
            classes: Vec::new(),
            box_sets: Vec::new(),
            summary: Summary::default(),
            duplicates: 0,
            against: None,
        },
    })
}

fn against(
    app: &AppHandle,
    dataset_id: &str,
    scan: &yolo::Scan,
    hashes: &[Option<String>],
) -> AppResult<Against> {
    let root = {
        let state = app.state::<AppState>();
        let guard = state.workspace.read().unwrap();
        guard.as_ref().ok_or(AppError::NoWorkspace)?.root.clone()
    };
    let mut conn = workspace::open_conn(&root)?;
    import::fill_hashes(&root, &mut conn, Some(dataset_id))?;
    yolo::compare(&conn, dataset_id, scan, hashes)
}

/// Imports the folder this window read last. `targets` maps each YOLO class number to a class,
/// `None` to leave its boxes out (Ignore).
/// `new_dataset`: the page made `dataset_id` for this import, so it is deleted again when the
/// import fails before anything went in.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn import_yolo(
    app: AppHandle,
    state: State<AppState>,
    window: Window,
    dataset_id: String,
    targets: Vec<Option<ClassTarget>>,
    negative_when_missing: bool,
    replace_labels: bool,
    reviewed: bool,
    new_dataset: bool,
) -> AppResult<String> {
    let opts = yolo::Options {
        negative_when_missing,
        replace: replace_labels,
        reviewed,
    };
    let started = start_yolo(
        &app,
        &window,
        dataset_id.clone(),
        targets,
        opts,
        new_dataset,
    );
    if started.is_err() && new_dataset {
        let guard = state.workspace.read().unwrap();
        if let Some(ws) = guard.as_ref() {
            discard_empty(&mut ws.conn.lock().unwrap(), &dataset_id);
        }
    }
    started
}

fn discard_empty(conn: &mut Connection, dataset_id: &str) {
    if let Err(e) = super::repository::delete_empty_dataset(conn, dataset_id) {
        log::warn!("keeping dataset {dataset_id} after a failed import: {e}");
    }
}

fn start_yolo(
    app: &AppHandle,
    window: &Window,
    dataset_id: String,
    targets: Vec<Option<ClassTarget>>,
    opts: yolo::Options,
    new_dataset: bool,
) -> AppResult<String> {
    let pending = &app.state::<Imports>().yolo;
    let scan = pending
        .lock()
        .unwrap()
        .remove(window.label())
        .ok_or_else(|| AppError::InvalidInput("no YOLO folder was read".into()))?;
    if targets.len() != scan.classes.len() {
        return Err(AppError::InvalidInput(format!(
            "expected {} class targets",
            scan.classes.len()
        )));
    }
    let ds = dataset_id.clone();
    start_with(
        app,
        dataset_id,
        "yolo",
        move |root, conn, cancel, progress| {
            let work = |conn: &mut Connection| {
                let (class_ids, new_classes) = {
                    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
                    let before = labeling::classes(&tx, &ds)?.len();
                    let kept: Vec<ClassTarget> = targets.iter().flatten().cloned().collect();
                    let mut ids = labeling::resolve_targets(&tx, &ds, &kept)?.into_iter();
                    let made = labeling::classes(&tx, &ds)?.len() - before;
                    tx.commit()?;
                    let all: Vec<Option<String>> = targets
                        .iter()
                        .map(|t| t.as_ref().and_then(|_| ids.next()))
                        .collect();
                    (all, made)
                };
                yolo::import(root, conn, &ds, &scan, &class_ids, opts, cancel, progress)
                    .map(|p| Progress { new_classes, ..p })
            };
            let result = work(conn);
            if result.is_err() && new_dataset {
                discard_empty(conn, &ds);
            }
            result
        },
    )
}

/// Progress of the running export (UI-19), sent to every window.
pub const EXPORT: &str = "dataset://export";

#[derive(Default)]
pub struct Exports {
    running: Mutex<Option<Arc<AtomicBool>>>,
    /// Last written zip or folder, for Show in Finder. The page never sees the path.
    last: Mutex<Option<PathBuf>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExportEvent {
    done: usize,
    total: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    images: usize,
    /// File or folder name, for the end toast.
    name: String,
    bytes: u64,
}

/// Footer counts of the Export sheet.
#[tauri::command]
pub fn export_summary(state: State<AppState>, spec: export::Spec) -> AppResult<export::Summary> {
    workspace::with_conn(&state.workspace, |ws, c| {
        Ok(export::plan(c, &ws.root, &spec)?.summary())
    })
}

/// Asks where to save, then writes the export. `None` when the user cancels the save panel or
/// stops the writing.
#[tauri::command]
pub async fn export_dataset(
    app: AppHandle,
    spec: export::Spec,
    format: export::Format,
) -> AppResult<Option<Exported>> {
    let state = app.state::<AppState>();
    let (root, plan) = workspace::with_conn(&state.workspace, |ws, c| {
        Ok((ws.root.clone(), export::plan(c, &ws.root, &spec)?))
    })?;
    let base = format!(
        "{}_export",
        root.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "visioncraft".into())
    );
    let dest = match format {
        export::Format::Zip => app
            .dialog()
            .file()
            .set_file_name(format!("{base}.zip"))
            .add_filter("Zip", &["zip"])
            .blocking_save_file()
            .and_then(|p| p.into_path().ok()),
        export::Format::Folder => app
            .dialog()
            .file()
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .map(|dir| free_name(&dir, &base)),
    };
    let Some(dest) = dest else {
        return Ok(None);
    };
    let summary = plan.summary();
    let free = crate::domain::training::files::free_bytes(dest.parent().unwrap_or(&dest))?;
    // Labels and data.yaml are small; a 1% margin covers them and the zip headers.
    let need = summary.bytes + summary.bytes / 100 + 1024 * 1024;
    if free < need {
        return Err(AppError::NoSpace { need, free });
    }
    let exports = app.state::<Exports>();
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut running = exports.running.lock().unwrap();
        if running.is_some() {
            return Err(AppError::InvalidInput("an export is running".into()));
        }
        *running = Some(cancel.clone());
    }
    let total = summary.images;
    let emitter = app.clone();
    let to = dest.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut last = Instant::now();
        let _ = emitter.emit(EXPORT, ExportEvent { done: 0, total });
        export::write(&plan, &to, format, &cancel, |done| {
            if done == total || last.elapsed() >= EMIT_EVERY {
                last = Instant::now();
                let _ = emitter.emit(EXPORT, ExportEvent { done, total });
            }
        })
    })
    .await
    .map_err(|e| AppError::Io(std::io::Error::other(e)));
    *exports.running.lock().unwrap() = None;
    match result? {
        // Stopped by the user: nothing was written, like a cancelled save panel.
        Err(AppError::Cancelled) => return Ok(None),
        r => r?,
    }
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    *exports.last.lock().unwrap() = Some(dest);
    Ok(Some(Exported {
        images: total,
        name,
        bytes: summary.bytes,
    }))
}

#[tauri::command]
pub fn cancel_export(exports: State<Exports>) {
    if let Some(flag) = exports.running.lock().unwrap().as_ref() {
        flag.store(true, Ordering::Relaxed);
    }
}

/// Show in Finder / Explorer for the last export, selecting it.
#[tauri::command]
pub fn reveal_export(exports: State<Exports>) -> AppResult<()> {
    let Some(p) = exports.last.lock().unwrap().clone() else {
        return Ok(());
    };
    crate::domain::workspace::reveal_file(&p)
}

/// `<dir>/<base>`, or `<base> 2`, `<base> 3`… when taken.
fn free_name(dir: &Path, base: &str) -> PathBuf {
    let mut n = 1;
    loop {
        let name = if n == 1 {
            base.to_owned()
        } else {
            format!("{base} {n}")
        };
        let p = dir.join(name);
        if !p.exists() {
            return p;
        }
        n += 1;
    }
}

/// Puts the unread files list (file · reason per line, made by the screen) on the clipboard (F9).
#[tauri::command]
pub fn copy_rejects(app: AppHandle, text: String) -> AppResult<()> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    app.clipboard()
        .write_text(text)
        .map_err(|e| AppError::Io(std::io::Error::other(e.to_string())))
}
