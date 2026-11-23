//! Our `ffprobe` on the app's copy of a video and the allow list and limits it must pass
//! (vc-security `outputs/2026-11-23-p6-video-limits.md` sections 1–3, ADR-004 decision 17).

use crate::shared::error::{AppError, AppResult};
use serde::Serialize;
use serde_json::Value;
use std::ffi::OsString;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const FORMATS: [&str; 2] = ["mov,mp4,m4a,3gp,3g2,mj2", "matroska,webm"];
pub const CODECS: [&str; 4] = ["h264", "hevc", "vp9", "av1"];
const PIX_FMTS: [&str; 9] = [
    "yuv420p",
    "yuvj420p",
    "yuv422p",
    "yuvj422p",
    "yuv444p",
    "yuvj444p",
    "yuv420p10le",
    "yuv422p10le",
    "yuv444p10le",
];
const ROTATIONS: [i64; 7] = [0, 90, -90, 180, -180, 270, -270];
pub const MAX_SIDE: u32 = 8192;
const MIN_SIDE: u32 = 10;
pub const MAX_PIXELS: u64 = 7680 * 4320;
const MAX_SECS: f64 = 10_800.0;
pub const MAX_FRAMES: u64 = 1_000_000;
const MAX_FPS: f64 = 240.0;
const MAX_STREAMS: u64 = 32;
const MAX_OUT: usize = 1 << 20;
const TIMEOUT: Duration = Duration::from_secs(30);

/// What passed: stored with the video and handed to the worker to compare (security 3, last row).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub format_name: String,
    pub codec: String,
    pub pix_fmt: String,
    /// Before rotation, as the stream stores them.
    pub width: u32,
    pub height: u32,
    pub rotation: i32,
    /// `avg_frame_rate` as a fraction (what OpenCV's FPS matches).
    pub fps: (u32, u32),
    /// `r_frame_rate` as ffprobe wrote it; differs from `fps` on variable frame rate files.
    pub r_frame_rate: String,
    /// `nb_read_packets` (`nb_frames` is N/A in mkv and webm).
    pub packets: u64,
    /// `nb_frames` where the container stores it (mp4, mov).
    pub nb_frames: Option<u64>,
    pub duration: f64,
    /// The video stream's `start_time`; the screen's frame numbers assume 0.
    pub start_time: Option<f64>,
    /// `format.start_time` (the earliest of all streams); also 0 for a file played as is.
    pub format_start_time: Option<f64>,
}

impl Probe {
    /// Constant frame rate: `r_frame_rate` equal to `avg_frame_rate` as fractions (security
    /// section 2). A near match is not enough: one dropped frame in 1200 shifts the boxes (PM H-3).
    pub fn cfr(&self) -> bool {
        let (an, ad) = (u64::from(self.fps.0), u64::from(self.fps.1));
        frac(&Value::from(self.r_frame_rate.as_str()))
            .filter(|(_, d)| *d != 0)
            .is_some_and(|(n, d)| u64::from(n) * ad == an * u64::from(d))
    }

    /// Whether the webview can play this file as is with frame numbers that match the worker's
    /// (ADR-005 decision 2): an mp4 of H.264 or HEVC, constant frame rate, starting at 0, no
    /// rotation to apply, 4:2:0. Anything else is converted.
    pub fn plays_as_is(&self) -> bool {
        let pix = matches!(self.pix_fmt.as_str(), "yuv420p" | "yuvj420p")
            || (self.codec == "hevc" && self.pix_fmt == "yuv420p10le");
        self.format_name == FORMATS[0]
            && matches!(self.codec.as_str(), "h264" | "hevc")
            && pix
            && self.cfr()
            && self.rotation == 0
            && self.start_time == Some(0.0)
            && self.format_start_time == Some(0.0)
    }

    /// The worker's `probe` (vc-ai plan "주고받는 모양"), for `extract-frames` and `predict-video`.
    pub fn worker(&self) -> Value {
        let (frames, from) = self.frames();
        serde_json::json!({
            "width": self.width,
            "height": self.height,
            "rotation": self.rotation,
            "fps": [self.fps.0, self.fps.1],
            "frames": frames,
            // `nb_frames` when the container has it (mp4, mov): the worker then checks it on
            // open too. Otherwise `nb_read_packets`, checked only after decoding to the end.
            "frames_from": from,
            "codec": self.codec,
        })
    }

    /// The worker's `probe.frames` and `frames_from` (vc-ai plan, PM review 5).
    pub fn frames(&self) -> (u64, &'static str) {
        match self.nb_frames {
            Some(n) => (n, "nb_frames"),
            None => (self.packets, "packets"),
        }
    }

    /// The extension the checked copy may take (security 3, "복사본 이름").
    pub fn ext(&self) -> &'static str {
        if self.format_name == FORMATS[0] {
            "mp4"
        } else {
            "mkv"
        }
    }
}

fn reject(reason: &str) -> AppError {
    AppError::VideoRejected {
        reason: reason.into(),
    }
}

fn frac(v: &Value) -> Option<(u32, u32)> {
    let (n, d) = v.as_str()?.split_once('/')?;
    Some((n.parse().ok()?, d.parse().ok()?))
}

fn num_str<T: std::str::FromStr>(v: &Value) -> Option<T> {
    v.as_str()?.parse().ok()
}

/// Judges ffprobe's json (security 1 and 2). Values must match exactly; anything missing or
/// `N/A` is a rejection.
pub fn judge(json: &[u8]) -> AppResult<Probe> {
    let v: Value = serde_json::from_slice(json).map_err(|_| reject("probe_failed"))?;
    let format = &v["format"];
    let format_name = format["format_name"]
        .as_str()
        .ok_or_else(|| reject("container"))?;
    if !FORMATS.contains(&format_name) {
        return Err(reject("container"));
    }
    if format["nb_streams"]
        .as_u64()
        .is_none_or(|n| n > MAX_STREAMS)
    {
        return Err(reject("streams"));
    }
    let empty = vec![];
    let streams = v["streams"].as_array().unwrap_or(&empty);
    let videos: Vec<&Value> = streams
        .iter()
        .filter(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1)
        .collect();
    let [s] = videos[..] else {
        return Err(reject("streams"));
    };
    let codec = s["codec_name"].as_str().filter(|c| CODECS.contains(c));
    let codec = codec.ok_or_else(|| reject("codec"))?;
    let pix_fmt = s["pix_fmt"].as_str().filter(|p| PIX_FMTS.contains(p));
    let pix_fmt = pix_fmt.ok_or_else(|| reject("pix_fmt"))?;
    let rotation = match s["side_data_list"].as_array() {
        None => 0,
        Some(list) => match list.iter().find_map(|d| d.get("rotation")) {
            None => 0,
            Some(r) => r
                .as_i64()
                .filter(|r| ROTATIONS.contains(r))
                .ok_or_else(|| reject("rotation"))?,
        },
    };
    let side = |k: &str| {
        s[k].as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| (MIN_SIDE..=MAX_SIDE).contains(n))
    };
    let (Some(width), Some(height)) = (side("width"), side("height")) else {
        return Err(reject("size"));
    };
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(reject("size"));
    }
    let duration = num_str::<f64>(&format["duration"])
        .filter(|d| *d > 0.0 && *d <= MAX_SECS)
        .ok_or_else(|| reject("duration"))?;
    let packets = num_str::<u64>(&s["nb_read_packets"])
        .filter(|n| (1..=MAX_FRAMES).contains(n))
        .ok_or_else(|| reject("frames"))?;
    let fps = frac(&s["avg_frame_rate"])
        .filter(|(n, d)| *d != 0 && (1.0..=MAX_FPS).contains(&(f64::from(*n) / f64::from(*d))))
        .ok_or_else(|| reject("fps"))?;
    let r_frame_rate = s["r_frame_rate"].as_str().ok_or_else(|| reject("fps"))?;
    let nb_frames = num_str::<u64>(&s["nb_frames"]).filter(|n| (1..=MAX_FRAMES).contains(n));
    Ok(Probe {
        format_name: format_name.into(),
        codec: codec.into(),
        pix_fmt: pix_fmt.into(),
        width,
        height,
        rotation: rotation as i32,
        fps,
        r_frame_rate: r_frame_rate.into(),
        packets,
        nb_frames,
        duration,
        start_time: num_str::<f64>(&s["start_time"]),
        format_start_time: num_str::<f64>(&format["start_time"]),
    })
}

/// The arguments of security section 3, verbatim; `file` is the app's copy (absolute).
pub fn args(file: &Path) -> Vec<OsString> {
    let mut input = OsString::from("file:");
    input.push(file);
    [
        "-hide_banner",
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-count_packets",
        "-show_entries",
        "format=format_name,duration,start_time,size,nb_streams:stream=index,codec_type,codec_name,pix_fmt,\
         width,height,r_frame_rate,avg_frame_rate,start_time,nb_frames,nb_read_packets:stream_disposition=attached_pic:\
         stream_side_data=rotation",
        "-of",
        "json",
    ]
    .into_iter()
    .map(OsString::from)
    .chain([input])
    .collect()
}

/// Runs `ffprobe` (no shell) on the copy and judges it: exit 0, at most 1 MiB of json within
/// 30 s, then [`judge`]. A copy outside the workspace is never passed here.
pub fn run(ffprobe: &Path, file: &Path) -> AppResult<Probe> {
    run_within(ffprobe, file, TIMEOUT)
}

fn run_within(ffprobe: &Path, file: &Path, timeout: Duration) -> AppResult<Probe> {
    assert!(file.is_absolute(), "ffprobe gets absolute paths only");
    let mut cmd = Command::new(ffprobe);
    cmd.args(args(file))
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
    let mut child = cmd.spawn()?;
    let mut stdout = child.stdout.take().expect("piped");
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = (&mut stdout).take(MAX_OUT as u64 + 1).read_to_end(&mut out);
        out
    });
    let start = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break Some(s);
        }
        if start.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    // After a kill the pipe closes, so the reader ends too.
    let out = reader.join().unwrap_or_default();
    match status {
        None => Err(reject("probe_timeout")),
        Some(s) if !s.success() => Err(reject("probe_failed")),
        Some(_) if out.len() > MAX_OUT => Err(reject("probe_failed")),
        Some(_) => judge(&out),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn good() -> Value {
        json!({
            "streams": [
                {"index": 0, "codec_name": "aac", "codec_type": "audio", "disposition": {"attached_pic": 0}},
                {"index": 1, "codec_name": "h264", "codec_type": "video", "width": 320, "height": 240,
                 "pix_fmt": "yuv420p", "r_frame_rate": "30/1", "avg_frame_rate": "450/29",
                 "nb_frames": "60", "nb_read_packets": "60", "start_time": "0.500000",
                 "disposition": {"attached_pic": 0}, "side_data_list": [{"rotation": 90}]},
                {"index": 2, "codec_name": "mjpeg", "codec_type": "video", "width": 9000, "height": 9000,
                 "disposition": {"attached_pic": 1}}
            ],
            "format": {"nb_streams": 3, "format_name": "mov,mp4,m4a,3gp,3g2,mj2",
                       "duration": "2.000000", "size": "73565"}
        })
    }

    fn judged(v: &Value) -> AppResult<Probe> {
        judge(&serde_json::to_vec(v).unwrap())
    }

    fn reason(v: &Value) -> String {
        match judged(v) {
            Err(AppError::VideoRejected { reason }) => reason,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_good_file_passes_with_its_values() {
        let p = judged(&good()).unwrap();
        assert_eq!(
            p,
            Probe {
                format_name: FORMATS[0].into(),
                codec: "h264".into(),
                pix_fmt: "yuv420p".into(),
                width: 320,
                height: 240,
                rotation: 90,
                fps: (450, 29),
                r_frame_rate: "30/1".into(),
                packets: 60,
                nb_frames: Some(60),
                duration: 2.0,
                start_time: Some(0.5),
                format_start_time: None,
            }
        );
        assert_eq!(p.ext(), "mp4");
        assert_eq!(p.frames(), (60, "nb_frames"));
        let mut mkv = good();
        mkv["streams"][1]["nb_frames"] = json!("N/A");
        assert_eq!(judged(&mkv).unwrap().frames(), (60, "packets"));
    }

    #[test]
    fn every_rule_rejects() {
        type Edit = Box<dyn Fn(&mut Value)>;
        let cases: Vec<(&str, Edit)> = vec![
            (
                "container",
                Box::new(|v| v["format"]["format_name"] = json!("concat")),
            ),
            (
                "container",
                Box::new(|v| v["format"]["format_name"] = json!("hls")),
            ),
            (
                "container",
                Box::new(|v| v["format"]["format_name"] = json!("MOV,MP4,M4A,3GP,3G2,MJ2")),
            ),
            (
                "container",
                Box::new(|v| v["format"]["format_name"] = json!("jpeg_pipe")),
            ),
            (
                "streams",
                Box::new(|v| v["format"]["nb_streams"] = json!(33)),
            ),
            (
                "streams",
                Box::new(|v| v["streams"][2]["disposition"]["attached_pic"] = json!(0)),
            ),
            (
                "streams",
                Box::new(|v| v["streams"][1]["codec_type"] = json!("data")),
            ),
            (
                "codec",
                Box::new(|v| v["streams"][1]["codec_name"] = json!("mpeg4")),
            ),
            (
                "pix_fmt",
                Box::new(|v| v["streams"][1]["pix_fmt"] = json!("yuva420p")),
            ),
            (
                "pix_fmt",
                Box::new(|v| v["streams"][1]["pix_fmt"] = json!("yuv420p12le")),
            ),
            (
                "rotation",
                Box::new(|v| v["streams"][1]["side_data_list"][0]["rotation"] = json!(45)),
            ),
            ("size", Box::new(|v| v["streams"][1]["width"] = json!(9))),
            (
                "size",
                Box::new(|v| v["streams"][1]["height"] = json!(8193)),
            ),
            (
                "size",
                Box::new(|v| {
                    v["streams"][1]["width"] = json!(8192);
                    v["streams"][1]["height"] = json!(4320);
                }),
            ),
            (
                "duration",
                Box::new(|v| v["format"]["duration"] = json!("N/A")),
            ),
            (
                "duration",
                Box::new(|v| v["format"]["duration"] = json!("0.000000")),
            ),
            (
                "duration",
                Box::new(|v| v["format"]["duration"] = json!("10800.5")),
            ),
            (
                "frames",
                Box::new(|v| v["streams"][1]["nb_read_packets"] = json!("0")),
            ),
            (
                "frames",
                Box::new(|v| v["streams"][1]["nb_read_packets"] = json!("1000001")),
            ),
            (
                "frames",
                Box::new(|v| v["streams"][1]["nb_read_packets"] = json!("N/A")),
            ),
            (
                "fps",
                Box::new(|v| v["streams"][1]["avg_frame_rate"] = json!("0/0")),
            ),
            (
                "fps",
                Box::new(|v| v["streams"][1]["avg_frame_rate"] = json!("241/1")),
            ),
            (
                "fps",
                Box::new(|v| v["streams"][1]["avg_frame_rate"] = json!("1/2")),
            ),
        ];
        for (want, edit) in cases {
            let mut v = good();
            edit(&mut v);
            assert_eq!(reason(&v), want, "{v}");
        }
        assert_eq!(reason(&json!("not an object")), "container");
        assert!(
            matches!(judge(b"{"), Err(AppError::VideoRejected { reason }) if reason == "probe_failed")
        );
    }

    #[test]
    fn edges_that_pass() {
        let mut v = good();
        v["streams"][1]["side_data_list"] = json!([{}]); // no rotation key
        v["streams"][1]["width"] = json!(7680);
        v["streams"][1]["height"] = json!(4320);
        v["format"]["format_name"] = json!("matroska,webm");
        v["streams"][1]["nb_read_packets"] = json!("1000000");
        let p = judged(&v).unwrap();
        assert_eq!((p.rotation, p.ext()), (0, "mkv"));
    }

    #[test]
    fn args_are_the_security_list_with_a_file_url() {
        let a = args(Path::new("/w/media/videos/x.video"));
        assert_eq!(a.last().unwrap(), "file:/w/media/videos/x.video");
        assert!(
            a.windows(2)
                .any(|w| w[0] == "-protocol_whitelist" && w[1] == "file")
        );
        for banned in [
            "-f",
            "-enable_drefs",
            "-safe",
            "-use_absolute_path",
            "-allowed_extensions",
        ] {
            assert!(!a.iter().any(|x| x == banned));
        }
    }

    /// A stand-in ffprobe: a shell script (unix only; the limits are OS-independent code).
    #[cfg(unix)]
    fn fake(dir: &Path, body: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let exe = dir.join("ffprobe");
        std::fs::write(&exe, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        exe
    }

    #[cfg(unix)]
    #[test]
    fn a_slow_or_chatty_ffprobe_is_a_rejection() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("x.video");
        let reason = |r: AppResult<Probe>| match r {
            Err(AppError::VideoRejected { reason }) => reason,
            other => panic!("{other:?}"),
        };
        let slow = fake(dir.path(), "exec /bin/sleep 30");
        let t = Instant::now();
        let r = run_within(&slow, &file, Duration::from_millis(300));
        assert_eq!(reason(r), "probe_timeout");
        assert!(
            t.elapsed() < Duration::from_secs(5),
            "killed, not waited out"
        );
        // Valid json padded past 1 MiB is still refused.
        let json = serde_json::to_string(&good()).unwrap();
        let chatty = fake(
            dir.path(),
            &format!(
                "printf '%s' '{json}'; exec /usr/bin/head -c 1100000 /dev/zero | /usr/bin/tr '\\0' ' '"
            ),
        );
        assert_eq!(reason(run(&chatty, &file)), "probe_failed");
        let fine = fake(dir.path(), &format!("printf '%s' '{json}'"));
        assert!(run(&fine, &file).is_ok());
        let failing = fake(dir.path(), &format!("printf '%s' '{json}'; exit 1"));
        assert_eq!(reason(run(&failing, &file)), "probe_failed");
    }

    /// Our ffprobe on the security samples (`VC_FFPROBE`, `VC_P6_SAMPLES`); skipped without them.
    #[test]
    fn real_ffprobe_on_the_security_samples() {
        let (Some(exe), Some(dir)) = (
            std::env::var_os("VC_FFPROBE"),
            std::env::var_os("VC_P6_SAMPLES"),
        ) else {
            return;
        };
        let dir = Path::new(&dir);
        let run = |name: &str| run(Path::new(&exe), &dir.join(name));
        for ok in [
            "h264.mp4",
            "h264.mov",
            "hevc10.mp4",
            "av1.mp4",
            "h264.mkv",
            "vp9.webm",
            "rot.mp4",
            "vfr.mp4",
        ] {
            assert!(run(ok).is_ok(), "{ok}: {:?}", run(ok));
        }
        assert_eq!(run("rot.mp4").unwrap().rotation, 90);
        assert_eq!(run("vfr.mp4").unwrap().r_frame_rate, "30/1");
        for (bad, why) in [
            ("hls_fake.mp4", "probe_failed"),
            ("concat_fake.mp4", "probe_failed"),
            ("concat_rel.mp4", "container"),
            ("pl.m3u8", "container"),
            ("jpg_fake.mp4", "container"),
            ("twovideo.mp4", "streams"),
            ("mjpeg.avi", "container"),
            ("h264.ts", "container"),
            ("prores.mov", "codec"),
        ] {
            match run(bad) {
                Err(AppError::VideoRejected { reason }) => assert_eq!(reason, why, "{bad}"),
                other => panic!("{bad}: {other:?}"),
            }
        }
    }
}
