//! Video import (B7, ADR-004 decisions 3 and 17): the picked file is copied under an app ID name
//! (links not followed), our `ffprobe` checks the copy against the security allow list and limits,
//! the worker's `extract-frames` saves the frames S04's options pick (`Extract`) as PNG, and the frames become
//! dataset images with their frame number and playback time. Nothing is re-muxed.

pub mod commands;
pub mod probe;
mod repository;

use crate::domain::dataset::{self, inspect::Format, inspect::Inspected};
use crate::domain::workspace::MEDIA_DIR;
use crate::shared::copy_in::{self, Refused, Scratch};
use crate::shared::error::{AppError, AppResult};
pub use probe::Probe;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

/// Copies and frame folders: `media/videos/<id>.mp4|.mkv` and `<id>.frames/` while extracting.
pub const DIR: &str = "media/videos";
pub const SOURCE: &str = "video";
/// Security limits section 2.
const MAX_BYTES: u64 = 16 << 30;
pub const RESERVE: u64 = 2 << 30;

/// A checked copy waiting for the user's extraction options (S04). Dropping it deletes the copy.
pub struct Staged {
    pub id: String,
    pub root: PathBuf,
    pub dataset_id: String,
    pub original_name: String,
    pub bytes: u64,
    pub probe: Probe,
    file: Scratch,
}

impl Staged {
    pub fn path(&self) -> &Path {
        self.file.path()
    }

    pub fn rel(&self) -> String {
        format!("{DIR}/{}.{}", self.id, self.probe.ext())
    }

    /// Frames are saved rotated, as OpenCV and `yolo predict` read them.
    pub fn frame_size(&self) -> (u32, u32) {
        let (w, h) = (self.probe.width, self.probe.height);
        if self.probe.rotation % 180 == 0 {
            (w, h)
        } else {
            (h, w)
        }
    }

    pub fn info(&self, free: u64) -> Info {
        let (width, height) = self.frame_size();
        let (n, d) = self.probe.fps;
        Info {
            video_id: self.id.clone(),
            original_name: self.original_name.clone(),
            bytes: self.bytes,
            width,
            height,
            fps: f64::from(n) / f64::from(d),
            duration: self.probe.duration,
            frames: self.probe.packets,
            free,
            frame_bytes: frame_bytes(width, height),
        }
    }
}

/// What S04 shows before the user picks an interval.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub video_id: String,
    pub original_name: String,
    pub bytes: u64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration: f64,
    pub frames: u64,
    /// Free bytes in the workspace now.
    pub free: u64,
    /// Estimated PNG bytes per frame.
    pub frame_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Picked {
    Staged(Info),
    /// S04b; nothing of the file stays in the workspace.
    #[serde(rename_all = "camelCase")]
    Rejected {
        original_name: String,
        path: String,
        bytes: u64,
        reason: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    Done {
        images: usize,
        /// Frames skipped as too like the last saved one.
        skipped: u64,
    },
    Stopped,
    /// The worker refused or failed; `reason` is its `reason` (or `code`). Nothing was added.
    Failed {
        reason: String,
    },
}

/// PNG estimate: 1.25 bytes per pixel, above the largest vc-ai measured (1080p 0.35–2.44 MiB,
/// noisy pattern; `outputs/2026-11-23-p6-extract-frames-report.md`). Real footage is unmeasured.
pub fn frame_bytes(width: u32, height: u32) -> u64 {
    u64::from(width) * u64::from(height) * 5 / 4
}

/// How many frames an interval keeps: frames 0, every, 2·every, … of `frames`.
pub fn kept(frames: u64, every: u32) -> u64 {
    frames.div_ceil(u64::from(every.max(1)))
}

/// S04's "Skip Similar Frames" levels: Near-identical, Normal, Loose. Set without evaluation
/// (8 is the worker's default; 4 and 16 halve and double it, PM 14:31).
pub const DIFFS: [u8; 3] = [4, 8, 16];

/// What S04 asks the worker for (ADR-011 decision 8): frames `range.0`, `range.0 + every`, …
/// before `range.1`, and with `diff` a frame too like the last saved one is skipped.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Extract {
    pub every: u32,
    pub range: (u64, u64),
    pub diff: Option<u8>,
}

impl Extract {
    /// Every frame of the whole video, nothing skipped (the v1 import).
    #[cfg(test)]
    pub fn all(frames: u64) -> Self {
        Self {
            every: 1,
            range: (0, frames),
            diff: None,
        }
    }

    /// Frames kept without skipping; with `diff` at most this many.
    pub fn count(&self) -> u64 {
        kept(self.range.1 - self.range.0, self.every)
    }

    /// The worker's `dedup`, `null` when off.
    pub fn dedup(&self) -> Value {
        self.diff
            .map_or(Value::Null, |d| json!({"method": "block-v1", "diff": d}))
    }

    fn check(&self, frames: u64) -> AppResult<()> {
        let (start, end) = self.range;
        if self.every == 0 || start >= end || end > frames {
            return Err(AppError::InvalidInput(format!(
                "need every >= 1 and 0 <= start < end <= {frames}: {self:?}"
            )));
        }
        if self.diff.is_some_and(|d| !DIFFS.contains(&d)) {
            return Err(AppError::InvalidInput(format!(
                "diff must be one of {DIFFS:?}"
            )));
        }
        Ok(())
    }
}

fn name_of(src: &Path) -> String {
    crate::shared::nfc_name(src)
}

/// Copy → ffprobe. `Ok(Err(picked))` is a rejection the user sees (S04b); its copy is gone.
/// `free` is the workspace's free space before copying.
pub fn stage(
    conn: &Connection,
    root: &Path,
    dataset_id: &str,
    src: &Path,
    ffprobe: &Path,
    free: u64,
) -> AppResult<Result<Staged, Picked>> {
    if !dataset::exists(conn, dataset_id)? {
        return Err(AppError::InvalidInput(format!(
            "unknown dataset: {dataset_id}"
        )));
    }
    let original_name = name_of(src);
    let bytes = std::fs::symlink_metadata(src).map(|m| m.len()).unwrap_or(0);
    let rejected = |reason: &str| {
        Ok(Err(Picked::Rejected {
            original_name: original_name.clone(),
            path: src.to_string_lossy().into_owned(),
            bytes,
            reason: reason.into(),
        }))
    };
    if bytes > MAX_BYTES {
        return rejected("too_large");
    }
    crate::domain::components::check_space(free, bytes + RESERVE)?;
    let dir = root.join(DIR);
    std::fs::create_dir_all(&dir)?;
    let id = dataset::new_id();
    // An app-chosen extension: never `.m3u8`, `.ffconcat` or the original one (security 3).
    let copy = Scratch::temp(dir.join(format!("{id}.video")));
    match copy_in::copy_in(src, copy.path(), MAX_BYTES) {
        Ok(_) => {}
        Err(Refused::Link) => return rejected("symlink"),
        Err(Refused::NotFile) => return rejected("not_file"),
        Err(Refused::TooLarge) => return rejected("too_large"),
        Err(Refused::Io(e)) => return Err(e.into()),
    }
    let probe = match probe::run(ffprobe, copy.path()) {
        Ok(p) => p,
        Err(AppError::VideoRejected { reason }) => return rejected(&reason),
        Err(e) => return Err(e),
    };
    let file = Scratch::temp(dir.join(format!("{id}.{}", probe.ext())));
    std::fs::rename(copy.path(), file.path())?;
    let bytes = std::fs::metadata(file.path())?.len();
    Ok(Ok(Staged {
        id,
        root: root.to_path_buf(),
        dataset_id: dataset_id.into(),
        original_name,
        bytes,
        probe,
        file,
    }))
}

/// The frames folder of a staged video (made empty here; the worker needs it so).
pub fn out_dir(staged: &Staged) -> AppResult<Scratch> {
    let out = Scratch::temp(staged.root.join(DIR).join(format!("{}.frames", staged.id)));
    std::fs::create_dir_all(out.path())?;
    Ok(out)
}

/// The `extract-frames` start message (vc-ai plan "주고받는 모양"), after the disk check of
/// security section 2: estimated PNG bytes + 2 GiB must fit in `free`.
pub fn start_message(
    staged: &Staged,
    x: &Extract,
    out: &Path,
    free: u64,
) -> AppResult<Map<String, Value>> {
    let p = &staged.probe;
    x.check(p.packets)?;
    let (w, h) = staged.frame_size();
    crate::domain::components::check_space(free, frame_bytes(w, h) * x.count() + RESERVE)?;
    let start = json!({
        "kind": "extract-frames",
        "video": staged.path(),
        "out": out,
        "every": x.every,
        "range": [x.range.0, x.range.1],
        "dedup": x.dedup(),
        "probe": p.worker(),
        "limits": {
            "max_width": probe::MAX_SIDE,
            "max_height": probe::MAX_SIDE,
            "max_pixels": probe::MAX_PIXELS,
            "max_frames": p.packets.min(probe::MAX_FRAMES) + 2,
            "max_out_bytes": free - RESERVE,
            "min_free_bytes": RESERVE,
        },
    });
    let Value::Object(start) = start else {
        unreachable!()
    };
    Ok(start)
}

/// The frames the worker reported (`[i, t_ms]` from its progress lines), as stored.
pub fn frames_of(progress: &Map<String, Value>) -> Vec<(u64, f64)> {
    progress
        .get("frames")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|f| Some((f.get(0)?.as_u64()?, f.get(1)?.as_f64()?)))
        .collect()
}

/// After `done`: moves the frames into `media/<dataset>/` as new images and records the video,
/// all in one transaction. `result` is the worker's `done.result`.
pub fn register(
    conn: &mut Connection,
    staged: Staged,
    x: &Extract,
    frames: &[(u64, f64)],
    result: &Value,
    out: &Path,
) -> AppResult<usize> {
    let saved = result["saved"].as_u64();
    if saved != Some(frames.len() as u64) {
        return Err(AppError::JobFailed(format!(
            "worker saved {saved:?} frames, reported {}",
            frames.len()
        )));
    }
    let (w, h) = staged.frame_size();
    if result["width"].as_u64() != Some(w.into()) || result["height"].as_u64() != Some(h.into()) {
        return Err(AppError::JobFailed(
            "frame size differs from ffprobe".into(),
        ));
    }
    let rel_dir = format!("{MEDIA_DIR}/{}", staged.dataset_id);
    std::fs::create_dir_all(staged.root.join(&rel_dir))?;
    let mut moved: Vec<PathBuf> = Vec::with_capacity(frames.len());
    let out_res = (|| {
        let tx = conn.transaction()?;
        let skipped = result["skipped_similar"].as_u64().unwrap_or(0);
        repository::insert_video(&tx, &staged, x, skipped)?;
        for &(i, t_ms) in frames {
            // Our own name inside our own folder; a link or anything else is refused.
            let src = out.join(format!("{i:08}.png"));
            let meta = std::fs::symlink_metadata(&src)?;
            if !meta.file_type().is_file() {
                return Err(AppError::JobFailed(format!("frame {i} is not a file")));
            }
            let image_id = dataset::new_id();
            let rel = format!("{rel_dir}/{image_id}.png");
            let dst = staged.root.join(&rel);
            std::fs::rename(&src, &dst)?;
            moved.push(dst.clone());
            // Frames are dataset images: read-only like imported ones (forbidden.md).
            dataset::import::set_readonly(&dst)?;
            let info = Inspected {
                format: Format::Png,
                width: w,
                height: h,
                orientation: 1,
                bytes: meta.len(),
            };
            let name = format!("{} #{i}", staged.original_name);
            dataset::repository::insert_image(
                &tx,
                &image_id,
                &staged.dataset_id,
                &rel,
                &name,
                &info,
                SOURCE,
                // Hashed before the next import into this dataset (`fill_hashes`).
                None,
            )?;
            repository::set_frame(&tx, &image_id, &staged.id, i, t_ms)?;
        }
        dataset::bump_change_no(&tx, &staged.dataset_id)?;
        tx.commit()?;
        Ok(frames.len())
    })();
    match out_res {
        Ok(n) => {
            staged.file.keep();
            Ok(n)
        }
        Err(e) => {
            for p in moved {
                let _ = dataset::import::make_writable(&p);
                let _ = std::fs::remove_file(p);
            }
            Err(e)
        }
    }
}

/// On workspace open: copies and frame folders an app that died left behind go away.
pub fn recover(conn: &Connection, root: &Path) -> AppResult<()> {
    let files = repository::files(conn)?;
    copy_in::sweep(&root.join(DIR), |name| {
        files.iter().any(|f| *f == format!("{DIR}/{name}"))
    });
    Ok(())
}

#[cfg(test)]
mod tests;
