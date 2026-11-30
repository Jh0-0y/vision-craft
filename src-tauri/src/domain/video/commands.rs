//! Thin Tauri adapters over video import: pick (copy + ffprobe, S04's numbers) → import with an
//! interval (the `extract-frames` job, `stop_job` stops it) or discard.

use super::{Outcome, Picked, Staged};
use crate::app::i18n;
use crate::app::state::AppState;
use crate::domain::components;
use crate::domain::job::{self, Event, Status, commands as jobs};
use crate::domain::workspace::{commands::Busy, with_conn, with_conn_mut};
use crate::shared::error::{AppError, AppResult};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub const PROGRESS: &str = "video://progress";
const EMIT_EVERY: Duration = Duration::from_millis(100);
/// No progress line for this long and the job is stopped (security limits section 2).
const STALL: Duration = Duration::from_secs(120);

/// Checked copies waiting for S04's answer, by video ID, and whether a pick or an import runs.
#[derive(Default)]
pub struct StagedVideos(Mutex<HashMap<String, Staged>>, AtomicBool);

/// One video pick or import at a time (PM review C-1); released on drop.
struct Active(AppHandle);

impl Active {
    fn take(app: &AppHandle) -> AppResult<Self> {
        let videos = app.state::<StagedVideos>();
        if app.state::<job::Runner>().busy() || videos.1.swap(true, Ordering::SeqCst) {
            return Err(AppError::JobBusy);
        }
        crate::app::menu::update_context(app, |c| c.extracting = true);
        Ok(Self(app.clone()))
    }
}

impl Drop for Active {
    fn drop(&mut self) {
        crate::app::menu::update_context(&self.0, |c| c.extracting = false);
        self.0
            .state::<StagedVideos>()
            .1
            .store(false, Ordering::SeqCst);
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    video_id: String,
    /// Frames decoded, of `total` (the packet count).
    done: u64,
    total: u64,
    saved: u64,
    skipped: u64,
}

pub(crate) fn data_dir(app: &AppHandle) -> AppResult<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .map_err(|e| AppError::Io(std::io::Error::other(e.to_string())))
}

/// Needs the engine (`ENGINE_MISSING`) and our ffmpeg (`FFMPEG_MISSING`) before the picker opens,
/// and no job or other video import (`JOB_BUSY`, before anything is copied). A copy still waiting
/// for S04 goes. `None` when the user cancels.
#[tauri::command]
pub async fn pick_video(app: AppHandle, dataset_id: String) -> AppResult<Option<Picked>> {
    jobs::installed(&app)?;
    let (_, ffprobe) = components::ffmpeg(&app.state::<AppState>().db, &data_dir(&app)?)?;
    let active = Active::take(&app)?;
    app.state::<StagedVideos>().0.lock().unwrap().clear();
    let root = with_conn(&app.state::<AppState>().workspace, |ws, _| {
        Ok(ws.root.clone())
    })?;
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
        let (_busy, _active) = (busy, active);
        let free = components::free_space(&root)?;
        let staged = with_conn(&app.state::<AppState>().workspace, |ws, c| {
            if ws.root != root {
                return Err(AppError::NoWorkspace);
            }
            // shortcut: the copy (up to 16 GiB) holds the workspace DB lock and can't be
            // cancelled; copy outside `with_conn` if long copies block the lists.
            super::stage(c, &root, &dataset_id, &src, &ffprobe, free)
        })?;
        Ok(Some(match staged {
            Ok(s) => {
                // After the copy: S04 checks the frames against what is left (PM review C-2).
                let info = s.info(components::free_space(&root)?);
                app.state::<StagedVideos>()
                    .0
                    .lock()
                    .unwrap()
                    .insert(s.id.clone(), s);
                Picked::Staged(info)
            }
            Err(rejected) => rejected,
        }))
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}

/// S04's cancel: the checked copy goes.
#[tauri::command]
pub fn discard_video(videos: State<StagedVideos>, video_id: String) {
    videos.0.lock().unwrap().remove(&video_id);
}

/// Extracts the frames `extract` picks and adds them to the video's dataset. Sends `PROGRESS`;
/// `stop_job` stops it. The staged copy is used up either way (kept only when frames were added).
#[tauri::command]
pub async fn import_video(
    app: AppHandle,
    video_id: String,
    extract: super::Extract,
) -> AppResult<Outcome> {
    let staged = app
        .state::<StagedVideos>()
        .0
        .lock()
        .unwrap()
        .remove(&video_id)
        .ok_or_else(|| AppError::InvalidInput(format!("no staged video {video_id}")))?;
    // From here every failure drops `staged`, which deletes the copy.
    let engine = jobs::installed(&app)?;
    let active = Active::take(&app)?;
    let busy = Busy::new();
    tauri::async_runtime::spawn_blocking(move || {
        let (_busy, _active) = (busy, active);
        let out = super::out_dir(&staged)?;
        let free = components::free_space(&staged.root)?;
        let start = super::start_message(&staged, &extract, out.path(), free)?;
        let frames: Arc<Mutex<Vec<(u64, f64)>>> = Arc::default();
        let last = Arc::new(Mutex::new((Instant::now(), Instant::now() - EMIT_EVERY)));
        let on_event = {
            let (app, frames, last, id) =
                (app.clone(), frames.clone(), last.clone(), video_id.clone());
            move |e: &Event| {
                let Event::Progress(p) = e else { return };
                frames.lock().unwrap().extend(super::frames_of(p));
                let mut last = last.lock().unwrap();
                last.0 = Instant::now();
                if last.1.elapsed() >= EMIT_EVERY {
                    last.1 = Instant::now();
                    let n = |k: &str| p.get(k).and_then(|v| v.as_u64()).unwrap_or(0);
                    let _ = app.emit(
                        PROGRESS,
                        Progress {
                            video_id: id.clone(),
                            done: n("done"),
                            total: n("total"),
                            saved: n("saved"),
                            skipped: n("skipped_similar"),
                        },
                    );
                }
            }
        };
        let ending = jobs::start_worker(
            &app,
            &engine,
            crate::domain::dataset::new_id(),
            start,
            on_event,
        )?;
        let watching = Arc::new(AtomicBool::new(true));
        let watchdog = {
            let (app, last, watching) = (app.clone(), last.clone(), watching.clone());
            std::thread::spawn(move || {
                while watching.load(Ordering::Relaxed) {
                    if last.lock().unwrap().0.elapsed() > STALL {
                        log::warn!("extract-frames silent for {STALL:?}; stopping it");
                        app.state::<job::Runner>().stop();
                        return true;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
                false
            })
        };
        let (status, done) = ending.wait();
        watching.store(false, Ordering::Relaxed);
        if watchdog.join().unwrap_or(false) {
            return Ok(Outcome::Failed {
                reason: "stalled".into(),
            });
        }
        let frames = std::mem::take(&mut *frames.lock().unwrap());
        Ok(match (status, done) {
            (Status::Done, Some(result)) if result["stopped"] == false => {
                let n = with_conn_mut(&app.state::<AppState>().workspace, |ws, c| {
                    if ws.root != staged.root {
                        return Err(AppError::NoWorkspace);
                    }
                    super::register(c, staged, &extract, &frames, &result, out.path())
                })?;
                Outcome::Done {
                    images: n,
                    skipped: result["skipped_similar"].as_u64().unwrap_or(0),
                }
            }
            (Status::Done, _) | (Status::Killed, _) => Outcome::Stopped,
            (Status::Failed { code, fields, .. }, _) => Outcome::Failed {
                reason: fields
                    .get("reason")
                    .and_then(|r| r.as_str())
                    .unwrap_or(&code)
                    .to_string(),
            },
            (other, _) => Outcome::Failed {
                reason: format!("{other:?}").to_lowercase(),
            },
        })
    })
    .await
    .map_err(|e| AppError::InvalidInput(e.to_string()))?
}
