//! Video inference (D5, ADR-005): a picked video is copied into `media/probe/` (PM P6 decision 4),
//! checked by our ffprobe like an import, and converted by our ffmpeg to a constant frame rate
//! H.264 mp4 when the webview could not play it as is with matching frame numbers (decision 2).
//! The webview (by media ID) and the worker's `predict-video` then read that same file.

use super::PROBE_DIR;
use crate::domain::validation::{self, SliceOpts};
use crate::domain::video::probe::{self, Probe};
use crate::domain::workspace::{MEDIA_DIR, resolve_inside};
use crate::shared::copy_in::{self, Refused, Scratch};
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::ffi::OsString;
use std::io::BufRead;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Inference videos kept (each up to 16 GiB plus its conversion); older ones go on a new pick.
const KEEP: usize = 2;
/// Same cap as a video import (security limits section 2).
const MAX_BYTES: u64 = 16 << 30;
const RESERVE: u64 = crate::domain::video::RESERVE;
/// No `-progress` line for this long and the conversion is killed (security section 2).
const CONVERT_STALL: Duration = Duration::from_secs(60);

#[cfg(target_os = "windows")]
pub(crate) const ENCODER: &str = "h264_mf";
#[cfg(not(target_os = "windows"))]
pub(crate) const ENCODER: &str = "h264_videotoolbox";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeVideo {
    pub id: String,
    /// As played and as the worker's boxes are (rotation applied).
    pub width: u32,
    pub height: u32,
    /// `[numerator, denominator]`: the screen's frame number is `round(mediaTime × fps)`.
    pub fps: [u32; 2],
    pub frames: u64,
    pub duration: f64,
    pub converted: bool,
    /// Outside text: render as text only.
    pub original_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Picked {
    Video {
        video: ProbeVideo,
    },
    /// Import's reasons (`too_large`, `symlink`, `not_file`, `container`, `codec`, …) plus
    /// `convert_failed`.
    Rejected {
        reason: String,
    },
    Stopped,
}

fn rejected(r: &str) -> Picked {
    Picked::Rejected { reason: r.into() }
}

/// The `ffmpeg` arguments of security section 5; `bitrate` in bits per second.
pub fn convert_args(src: &Path, dst: &Path, bitrate: u64) -> Vec<OsString> {
    let url = |p: &Path| {
        let mut s = OsString::from("file:");
        s.push(p);
        s
    };
    let mut a: Vec<OsString> = [
        "-hide_banner",
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-i",
    ]
    .into_iter()
    .map(OsString::from)
    .collect();
    a.push(url(src));
    a.extend(
        [
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-fps_mode",
            "cfr",
            // 8-bit 4:2:0: what the OS encoders take and every webview plays.
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            ENCODER,
            "-b:v",
            &bitrate.to_string(),
            "-progress",
            "pipe:1",
            "-f",
            "mp4",
            "-n",
        ]
        .into_iter()
        .map(OsString::from),
    );
    a.push(url(dst));
    a
}

/// About 0.15 bit per pixel per frame (1080p30 ≈ 9 Mbit/s), at least 1 Mbit/s.
fn bitrate(p: &Probe) -> u64 {
    let fps = f64::from(p.fps.0) / f64::from(p.fps.1);
    ((f64::from(p.width) * f64::from(p.height) * fps * 0.15) as u64).max(1_000_000)
}

/// The whole conversion's time limit: `2 × duration + 60` s (security section 5).
fn convert_limit(duration: f64) -> Duration {
    Duration::from_secs_f64(2.0 * duration + 60.0)
}

/// Runs the conversion: whole run within `2 × duration + 60` s, a `-progress` line at least every
/// 60 s, `stop` kills it. `Ok(false)` when stopped. The output is the caller's to delete.
fn run_convert(
    ffmpeg: &Path,
    args: &[OsString],
    duration: f64,
    stop: &AtomicBool,
    on_progress: &dyn Fn(f64),
) -> AppResult<bool> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(args)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
    let mut child = cmd.spawn()?;
    let stdout = child.stdout.take().expect("piped");
    // (last line seen, output seconds so far)
    let seen = Arc::new(Mutex::new((Instant::now(), 0.0f64)));
    let reader = {
        let seen = seen.clone();
        std::thread::spawn(move || {
            for line in std::io::BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let mut s = seen.lock().unwrap();
                s.0 = Instant::now();
                if let Some(us) = line.strip_prefix("out_time_us=")
                    && let Ok(us) = us.trim().parse::<f64>()
                {
                    s.1 = us / 1e6;
                }
            }
        })
    };
    let limit = convert_limit(duration);
    let start = Instant::now();
    let outcome = loop {
        if let Some(status) = child.try_wait()? {
            break if status.success() {
                Ok(true)
            } else {
                Err(reject("convert_failed"))
            };
        }
        let (last, secs) = *seen.lock().unwrap();
        if stop.load(Ordering::SeqCst) {
            break Ok(false);
        }
        if start.elapsed() > limit || last.elapsed() > CONVERT_STALL {
            log::warn!("ffmpeg conversion over its time limit; killed");
            break Err(reject("convert_timeout"));
        }
        on_progress((secs / duration).clamp(0.0, 1.0));
        std::thread::sleep(Duration::from_millis(100));
    };
    if !matches!(outcome, Ok(true)) {
        let _ = child.kill();
        let _ = child.wait();
    }
    let _ = reader.join();
    outcome
}

fn reject(reason: &str) -> AppError {
    AppError::VideoRejected {
        reason: reason.into(),
    }
}

/// A checked (and maybe converted) file in `media/probe/`, not yet recorded.
pub struct Prepared {
    id: String,
    rel: String,
    file: Scratch,
    probe: Probe,
    converted: bool,
    original_name: String,
}

/// Copy (no links, ≤ 16 GiB) → ffprobe → conversion if needed → ffprobe again. Runs without the
/// workspace DB lock; `Ok(Err(picked))` is what the user sees, with nothing left behind.
#[allow(clippy::too_many_arguments)]
pub fn prepare(
    root: &Path,
    src: &Path,
    id: &str,
    ffmpeg: &Path,
    ffprobe: &Path,
    free: u64,
    stop: &AtomicBool,
    on_progress: &dyn Fn(f64),
) -> AppResult<Result<Prepared, Picked>> {
    let bytes = std::fs::symlink_metadata(src).map(|m| m.len()).unwrap_or(0);
    if bytes > MAX_BYTES {
        return Ok(Err(rejected("too_large")));
    }
    crate::domain::components::check_space(free, bytes + RESERVE)?;
    let dir = root.join(MEDIA_DIR).join(PROBE_DIR);
    std::fs::create_dir_all(&dir)?;
    // An app-chosen extension, never the original one (security section 3).
    let copy = Scratch::temp(dir.join(format!("{id}.video")));
    match copy_in::copy_in_until(src, copy.path(), MAX_BYTES, stop) {
        Ok(_) if stop.load(Ordering::SeqCst) => return Ok(Err(Picked::Stopped)),
        Ok(_) => {}
        Err(_) if stop.load(Ordering::SeqCst) => return Ok(Err(Picked::Stopped)),
        Err(Refused::Link) => return Ok(Err(rejected("symlink"))),
        Err(Refused::NotFile) => return Ok(Err(rejected("not_file"))),
        Err(Refused::TooLarge) => return Ok(Err(rejected("too_large"))),
        Err(Refused::Io(e)) => return Err(e.into()),
    }
    let checked = |path: &Path| match probe::run_until(ffprobe, path, stop) {
        _ if stop.load(Ordering::SeqCst) => Ok(Err(Picked::Stopped)),
        Ok(p) => Ok(Ok(p)),
        Err(AppError::VideoRejected { reason }) => Ok(Err(rejected(&reason))),
        Err(e) => Err(e),
    };
    let first = match checked(copy.path())? {
        Ok(p) => p,
        Err(r) => return Ok(Err(r)),
    };
    let rel = format!("{MEDIA_DIR}/{PROBE_DIR}/{id}.mp4");
    let file = Scratch::temp(root.join(&rel));
    let as_is = first.plays_as_is() && probe::evenly_timed(ffprobe, copy.path(), &first, stop)?;
    if stop.load(Ordering::SeqCst) {
        return Ok(Err(Picked::Stopped));
    }
    if as_is {
        std::fs::rename(copy.path(), file.path())?;
        return Ok(Ok(Prepared {
            id: id.into(),
            rel,
            file,
            probe: first,
            converted: false,
            original_name: name_of(src),
        }));
    }
    let rate = bitrate(&first);
    let estimate = (rate as f64 / 8.0 * first.duration) as u64;
    crate::domain::components::check_space(
        crate::domain::components::free_space(&dir)?,
        estimate + RESERVE,
    )?;
    let args = convert_args(copy.path(), file.path(), rate);
    match run_convert(ffmpeg, &args, first.duration, stop, on_progress) {
        Ok(true) => {}
        Ok(false) => return Ok(Err(Picked::Stopped)),
        Err(AppError::VideoRejected { reason }) => return Ok(Err(rejected(&reason))),
        Err(e) => return Err(e),
    }
    drop(copy);
    let converted = match checked(file.path())? {
        Ok(p)
            if p.codec == "h264"
                && p.plays_as_is()
                && probe::evenly_timed(ffprobe, file.path(), &p, stop)? =>
        {
            p
        }
        Ok(_) if stop.load(Ordering::SeqCst) => return Ok(Err(Picked::Stopped)),
        Ok(p) => {
            log::warn!("converted video does not play as is: {p:?}");
            return Ok(Err(rejected("convert_failed")));
        }
        Err(r) => return Ok(Err(r)),
    };
    Ok(Ok(Prepared {
        id: id.into(),
        rel,
        file,
        probe: converted,
        converted: true,
        original_name: name_of(src),
    }))
}

fn name_of(src: &Path) -> String {
    src.file_name()
        .map_or_else(|| src.to_string_lossy(), |n| n.to_string_lossy())
        .into_owned()
}

/// Records a prepared video and keeps only the newest [`KEEP`].
pub fn record(conn: &Connection, root: &Path, p: Prepared) -> AppResult<ProbeVideo> {
    let video = ProbeVideo {
        id: p.id.clone(),
        width: p.probe.width,
        height: p.probe.height,
        fps: [p.probe.fps.0, p.probe.fps.1],
        frames: p.probe.frames().0,
        duration: p.probe.duration,
        converted: p.converted,
        original_name: p.original_name.clone(),
    };
    conn.execute(
        "INSERT INTO probe_videos
           (id, file, format, width, height, probe, converted, original_name, created_at)
         VALUES (?1, ?2, 'mp4', ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            p.id,
            p.rel,
            video.width,
            video.height,
            p.probe.worker().to_string(),
            p.converted,
            p.original_name,
            crate::domain::dataset::now_ms()
        ],
    )?;
    p.file.keep();
    prune(conn, root, KEEP)?;
    Ok(video)
}

fn prune(conn: &Connection, root: &Path, keep: usize) -> AppResult<()> {
    let old: Vec<(String, String)> = conn
        .prepare(
            "SELECT id, file FROM probe_videos ORDER BY created_at DESC, rowid DESC
             LIMIT -1 OFFSET ?1",
        )?
        .query_map([keep as i64], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (id, file) in old {
        let path = resolve_inside(root, &file);
        // A `predict-video` reading it holds it (security P6 check, PM H-2 2); a later pick prunes it.
        if path.as_deref().is_ok_and(copy_in::in_use) {
            continue;
        }
        conn.execute("DELETE FROM probe_videos WHERE id = ?1", [&id])?;
        if let Ok(p) = path {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPredictVideo {
    /// A model's ID or `pretrained:<file>` ([`super::weights_of`]).
    pub model_id: String,
    /// An inference video by ID; never a path.
    pub video_id: String,
    pub slice: Option<SliceOpts>,
    /// UI-59 Full Image Size; `None` = the model's.
    #[serde(default)]
    pub imgsz: Option<u32>,
    /// UI-59 More › Confidence, 0.05–0.95; `None` = 0.25.
    #[serde(default)]
    pub conf: Option<f64>,
}

/// The `predict-video` start message (vc-ai plan, bundle E final shape) and the video's path.
pub fn start_message(
    conn: &Connection,
    root: &Path,
    job: &str,
    new: &NewPredictVideo,
    device: &str,
    pretrained: super::Pretrained,
) -> AppResult<(Map<String, Value>, PathBuf)> {
    let (model, weights, cleaned) = super::weights_of(conn, root, &new.model_id, pretrained)?;
    let unknown = || AppError::InvalidInput("unknown video".into());
    let (file, probe): (String, String) = conn
        .query_row(
            "SELECT file, probe FROM probe_videos WHERE id = ?1",
            [&new.video_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(unknown)?;
    if !Path::new(&file).starts_with(MEDIA_DIR) {
        return Err(unknown());
    }
    let video = resolve_inside(root, &file)?;
    if !video.is_file() {
        return Err(unknown());
    }
    let probe: Value = serde_json::from_str(&probe).map_err(|_| unknown())?;
    let frames = probe["frames"].as_u64().ok_or_else(unknown)?;
    let (imgsz, slice, conf) =
        super::predict_args(&model, new.imgsz, new.slice.as_ref(), new.conf)?;
    let s = validation::predict_settings();
    let v = json!({
        "kind": "predict-video", "weights": weights, "cleaned": cleaned, "video": video,
        "out": validation::out_dir(root, job),
        "imgsz": imgsz, "conf": conf, "iou": s["iou"], "max_det": s["max_det"],
        "device": device, "slice": slice, "probe": probe,
        "limits": {
            "max_width": probe::MAX_SIDE,
            "max_height": probe::MAX_SIDE,
            "max_pixels": probe::MAX_PIXELS,
            "max_frames": frames.min(probe::MAX_FRAMES) + 2,
        },
    });
    let Value::Object(m) = v else { unreachable!() };
    Ok((m, video))
}

/// What the screen's channel gets from one `progress` line: `[i, t_ms, [[cls, conf, x1, y1, x2,
/// y2], …]]` frames in order from 0, plus counts, the real fps and (first line) the names.
pub fn frames_message(progress: &Map<String, Value>) -> Value {
    let pick = |k: &str| progress.get(k).cloned().unwrap_or(Value::Null);
    json!({
        "done": pick("done"),
        "total": pick("total"),
        "fps": pick("fps"),
        "names": pick("names"),
        "frames": pick("frames"),
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum VideoOutcome {
    #[serde(rename_all = "camelCase")]
    Done {
        decoded: u64,
        names: Vec<String>,
        settings: Value,
        timing: Value,
    },
    Stopped,
    Failed {
        failure: crate::domain::job::Failure,
    },
}

/// The job's end as the screen gets it; a result that doesn't parse is a protocol error.
pub fn outcome(status: &crate::domain::job::Status, done: Option<&Value>) -> VideoOutcome {
    use crate::domain::job::{Failure, Status};
    if let Some(failure) = status.failure() {
        return VideoOutcome::Failed { failure };
    }
    let parsed = match (status, done) {
        (Status::Done, Some(r)) if r["stopped"] == true => return VideoOutcome::Stopped,
        (Status::Done, Some(r)) => (|| {
            Some(VideoOutcome::Done {
                decoded: r["decoded"].as_u64()?,
                names: serde_json::from_value(r["names"].clone()).ok()?,
                settings: r["settings"].clone(),
                timing: r["timing"].clone(),
            })
        })(),
        _ => None,
    };
    parsed.unwrap_or_else(|| VideoOutcome::Failed {
        failure: Failure {
            code: "protocol_error".into(),
            fields: Default::default(),
        },
    })
}

#[cfg(test)]
mod tests;
