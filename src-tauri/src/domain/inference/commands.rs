//! Thin Tauri adapters over image and video inference.

use super::video::{self, NewPredictVideo, VideoOutcome};
use super::{NewPredict, Picked, PredictOutcome};
use crate::app::i18n;
use crate::app::state::AppState;
use crate::domain::job::{Event, Runner, commands as jobs};
use crate::domain::workspace::{commands::Busy, with_conn};
use crate::shared::copy_in::Scratch;
use crate::shared::error::{AppError, AppResult};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// The last Save Result… file, for Show in Finder. The page never sees the path.
#[derive(Default)]
pub struct SavedResult(std::sync::Mutex<Option<std::path::PathBuf>>);

/// Save Result… (F26): a save dialog for `<name>.png`, then the original with `boxes` drawn.
/// `false` when the user cancels.
#[tauri::command]
pub async fn save_result(
    app: AppHandle,
    image_id: String,
    name: String,
    boxes: Vec<super::result::ResultBox>,
) -> AppResult<bool> {
    let (path, format) = with_conn(&app.state::<AppState>().workspace, |ws, c| {
        let path = super::image_path(c, &ws.root, &image_id)?;
        let (_, format) = crate::domain::media::repository::image_file(c, &image_id)?
            .ok_or_else(|| AppError::InvalidInput("unknown image".into()))?;
        Ok((path, format))
    })?;
    let Some(dest) = app
        .dialog()
        .file()
        .set_file_name(format!("{name}.png"))
        .add_filter("PNG", &["png"])
        .blocking_save_file()
        .and_then(|p| p.into_path().ok())
    else {
        return Ok(false);
    };
    let png = super::result::draw(
        crate::domain::media::thumbs::decode(&path, &format)?,
        &boxes,
    )?;
    std::fs::write(&dest, png)?;
    *app.state::<SavedResult>().0.lock().unwrap() = Some(dest);
    Ok(true)
}

/// Show in Finder / Explorer for the last saved result, selecting it.
#[tauri::command]
pub fn reveal_result(saved: State<SavedResult>) -> AppResult<()> {
    match saved.0.lock().unwrap().clone() {
        Some(p) => crate::domain::workspace::reveal_file(&p),
        None => Ok(()),
    }
}

/// One inference video being prepared (copy, ffprobe, conversion) and its stop flag.
#[derive(Default)]
pub struct PreparingVideo {
    active: AtomicBool,
    stop: AtomicBool,
}

impl PreparingVideo {
    /// On app exit: stops a copy or conversion and waits (at most 3 s) until its ffmpeg is
    /// killed and its files deleted (PM H-3 5).
    pub fn stop_and_wait(&self) {
        self.stop.store(true, Ordering::SeqCst);
        let t = std::time::Instant::now();
        while self.active.load(Ordering::SeqCst) && t.elapsed().as_secs() < 3 {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }
}

struct Preparing(AppHandle);

impl Drop for Preparing {
    fn drop(&mut self) {
        let p = self.0.state::<PreparingVideo>();
        p.active.store(false, Ordering::SeqCst);
    }
}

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
        .add_filter(
            i18n::current(&app).t("filter_image"),
            &["jpg", "jpeg", "png", "bmp", "webp"],
        )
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
    let pretrained = official(&app)?;
    let (root, start, image) = with_conn(&app.state::<AppState>().workspace, |ws, c| {
        let (start, image) =
            super::start_message(c, &ws.root, &id, &new, &engine.device, &pretrained)?;
        Ok((ws.root.clone(), start, image))
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        // Workspace open must not sweep the image or the out folder while the job reads them.
        let _image = Scratch::hold(image);
        let _out = Scratch::temp(crate::domain::validation::out_dir(&root, &id));
        let (status, done) = jobs::run_worker(&app, &engine, id, start, |_| {})?;
        Ok(super::finish(&root, &new.model_id, &status, done.as_ref()))
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}

/// File picker → copy into `media/probe/` → ffprobe → conversion when needed (progress 0..1 on
/// `progress`; `stop_probe_video` stops it). Needs our ffmpeg (`FFMPEG_MISSING`); `JOB_BUSY`
/// while a job runs or another video is being prepared. `None` when the user cancels.
#[tauri::command]
pub async fn pick_probe_video(
    app: AppHandle,
    progress: Channel<f64>,
) -> AppResult<Option<video::Picked>> {
    let (ffmpeg, ffprobe) = crate::domain::components::ffmpeg(
        &app.state::<AppState>().db,
        &crate::domain::video::commands::data_dir(&app)?,
    )?;
    let root = with_conn(&app.state::<AppState>().workspace, |ws, _| {
        Ok(ws.root.clone())
    })?;
    let state = app.state::<PreparingVideo>();
    if app.state::<Runner>().busy() || state.active.swap(true, Ordering::SeqCst) {
        return Err(AppError::JobBusy);
    }
    let preparing = Preparing(app.clone());
    state.stop.store(false, Ordering::SeqCst);
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter(
            i18n::current(&app).t("filter_video"),
            &["mp4", "mov", "m4v", "mkv", "webm"],
        )
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let src = picked
        .into_path()
        .map_err(|e| AppError::InvalidInput(e.to_string()))?;
    let busy = Busy::new();
    tauri::async_runtime::spawn_blocking(move || {
        let (_busy, _preparing) = (busy, preparing);
        let id = crate::domain::dataset::new_id();
        let free = crate::domain::components::free_space(&root)?;
        let stop = &app.state::<PreparingVideo>().stop;
        let send = |f: f64| {
            let _ = progress.send(f);
        };
        let prepared = video::prepare(&root, &src, &id, &ffmpeg, &ffprobe, free, stop, &send)?;
        let p = match prepared {
            Ok(p) => p,
            Err(picked) => return Ok(Some(picked)),
        };
        with_conn(&app.state::<AppState>().workspace, |ws, c| {
            if ws.root != root {
                return Err(AppError::NoWorkspace);
            }
            Ok(Some(video::Picked::Video {
                video: video::record(c, &ws.root, p)?,
            }))
        })
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}

/// Stops a conversion in progress; its output is deleted.
#[tauri::command]
pub fn stop_probe_video(state: State<PreparingVideo>) {
    state.stop.store(true, Ordering::SeqCst);
}

/// Runs `predict-video`. Frames go to `frames` as they come (ADR-005, dev plan line 56); job
/// status goes out as `job://status` like every job. `stop_job` stops it.
#[tauri::command]
pub async fn predict_video(
    app: AppHandle,
    new: NewPredictVideo,
    frames: Channel<Value>,
) -> AppResult<VideoOutcome> {
    let engine = jobs::installed(&app)?;
    let id = crate::domain::dataset::new_id();
    let pretrained = official(&app)?;
    // Held under the DB lock `record` prunes under: neither a workspace sweep nor a new pick
    // deletes the video while the job reads it.
    let (root, start, video) = with_conn(&app.state::<AppState>().workspace, |ws, c| {
        let (start, file) =
            video::start_message(c, &ws.root, &id, &new, &engine.device, &pretrained)?;
        Ok((ws.root.clone(), start, Scratch::hold(file)))
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        let _video = video;
        let _out = Scratch::temp(crate::domain::validation::out_dir(&root, &id));
        let (status, done) = jobs::run_worker(&app, &engine, id, start, move |e| {
            if let Event::Progress(p) = e {
                let _ = frames.send(video::frames_message(p));
            }
        })?;
        super::note_cleaned(&root, &new.model_id, &status, done.as_ref());
        Ok(video::outcome(&status, done.as_ref()))
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}

/// An official weight's file by its file name (UI-58 Official Weights), as auto-label finds it.
fn official(app: &AppHandle) -> AppResult<impl Fn(&str) -> Option<std::path::PathBuf> + use<>> {
    use crate::domain::components;
    let paths = crate::domain::engine::commands::paths(app)?;
    let catalog = components::catalog(&paths.resources)?;
    Ok(move |file: &str| {
        catalog
            .iter()
            .find(|c| c.kind == components::Kind::Weight && c.filename == file)
            .map(|c| components::dest(&paths.data, c))
    })
}
