use super::*;
use crate::domain::job::Status;
use crate::shared::db;

fn probe() -> Probe {
    Probe {
        format_name: probe::FORMATS[0].into(),
        codec: "h264".into(),
        pix_fmt: "yuv420p".into(),
        width: 320,
        height: 240,
        rotation: 0,
        fps: (30, 1),
        r_frame_rate: "30/1".into(),
        packets: 60,
        nb_frames: Some(60),
        duration: 2.0,
        start_time: Some(0.0),
        format_start_time: Some(0.0),
    }
}

#[test]
fn only_cfr_h264_or_hevc_mp4_from_zero_plays_as_is() {
    assert!(probe().plays_as_is());
    let hevc10 = Probe {
        codec: "hevc".into(),
        pix_fmt: "yuv420p10le".into(),
        ..probe()
    };
    assert!(hevc10.plays_as_is());
    type Edit = Box<dyn Fn(&mut Probe)>;
    let edits: [Edit; 10] = [
        Box::new(|p| p.r_frame_rate = "60/1".into()), // variable frame rate
        // One frame dropped in 1200 (a phone video): within 0.1% but not equal (PM H-3 1).
        Box::new(|p| p.fps = (36000, 1201)),
        // Video 0.5 s after the audio: the format still starts at 0 (PM H-3 2).
        Box::new(|p| p.start_time = Some(0.5)),
        Box::new(|p| p.format_start_time = Some(-0.021)),
        Box::new(|p| p.format_name = probe::FORMATS[1].into()),
        Box::new(|p| p.codec = "vp9".into()),
        Box::new(|p| p.pix_fmt = "yuv422p".into()),
        Box::new(|p| p.pix_fmt = "yuv420p10le".into()), // 10-bit H.264
        Box::new(|p| p.rotation = 90),
        Box::new(|p| p.start_time = Some(0.033)),
    ];
    for (i, edit) in edits.iter().enumerate() {
        let mut p = probe();
        edit(&mut p);
        assert!(!p.plays_as_is(), "edit {i}");
    }
    // The same fraction written two ways is still constant.
    let ntsc = Probe {
        fps: (30000, 1001),
        r_frame_rate: "60000/2002".into(),
        ..probe()
    };
    assert!(ntsc.cfr());
}

#[test]
fn convert_args_are_the_security_shape() {
    let a = convert_args(Path::new("/w/a.video"), Path::new("/w/b.mp4"), 2_000_000);
    let a: Vec<String> = a.iter().map(|s| s.to_string_lossy().into_owned()).collect();
    let pos = |x: &str| {
        a.iter()
            .position(|y| y == x)
            .unwrap_or_else(|| panic!("{x}"))
    };
    assert!(pos("-nostdin") < pos("-i"));
    assert_eq!(a[pos("-protocol_whitelist") + 1], "file");
    assert!(pos("-protocol_whitelist") < pos("-i"));
    assert_eq!(a[pos("-i") + 1], "file:/w/a.video");
    assert_eq!(a[pos("-c:v") + 1], ENCODER);
    assert_eq!(a[pos("-f") + 1], "mp4");
    assert_eq!(a.last().unwrap(), "file:/w/b.mp4");
    assert_eq!(a[a.len() - 2], "-n");
    for must in [
        "-an",
        "-sn",
        "-dn",
        "-map_metadata",
        "-map_chapters",
        "-fps_mode",
    ] {
        pos(must);
    }
    for banned in [
        "-y",
        "-safe",
        "-enable_drefs",
        "-filter_complex",
        "-vf",
        "-metadata",
        "libx264",
    ] {
        assert!(!a.iter().any(|x| x == banned), "{banned}");
    }
}

#[test]
fn frames_message_and_outcome() {
    let p = json!({"type": "progress", "done": 2, "total": 9, "fps": 31.5, "batch_secs": 0.2,
                   "names": ["person"], "frames": [[0, 0.0, []], [1, 33.333, [[0, 0.9, 1, 2, 3, 4]]]]});
    let m = frames_message(p.as_object().unwrap());
    assert_eq!(
        m,
        json!({"done": 2, "total": 9, "fps": 31.5, "names": ["person"],
               "frames": [[0, 0.0, []], [1, 33.333, [[0, 0.9, 1, 2, 3, 4]]]]})
    );
    let done = json!({"stopped": false, "decoded": 9, "names": ["person"],
                      "settings": {"imgsz": 640}, "timing": {"fps": 30.0}});
    assert!(matches!(
        outcome(&Status::Done, Some(&done)),
        VideoOutcome::Done { decoded: 9, .. }
    ));
    assert_eq!(
        outcome(&Status::Done, Some(&json!({"stopped": true}))),
        VideoOutcome::Stopped
    );
    assert!(matches!(
        outcome(&Status::Done, Some(&json!({"stopped": false}))),
        VideoOutcome::Failed { failure } if failure.code == "protocol_error"
    ));
}

#[test]
fn conversion_time_limit_is_twice_the_duration_plus_a_minute() {
    assert_eq!(convert_limit(0.5), Duration::from_secs(61));
    assert_eq!(convert_limit(10_800.0), Duration::from_secs(21_660));
}

#[cfg(unix)]
#[test]
fn a_stopped_conversion_ends_at_once() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let exe = dir.path().join("ffmpeg");
    std::fs::write(&exe, "#!/bin/sh\nexec /bin/sleep 30\n").unwrap();
    std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
    let stop = AtomicBool::new(false);
    let t = Instant::now();
    let stopper = std::thread::scope(|s| {
        s.spawn(|| {
            std::thread::sleep(Duration::from_millis(300));
            stop.store(true, Ordering::SeqCst);
        });
        run_convert(&exe, &[], 10.0, &stop, &|_| {})
    });
    assert!(!stopper.unwrap());
    assert!(t.elapsed() < Duration::from_secs(5));
}

struct Real {
    ffmpeg: PathBuf,
    ffprobe: PathBuf,
    samples: PathBuf,
}

/// Our ffmpeg and ffprobe on the security samples (`VC_FFMPEG`, `VC_FFPROBE`, `VC_P6_SAMPLES`).
fn real() -> Option<Real> {
    Some(Real {
        ffmpeg: std::env::var_os("VC_FFMPEG")?.into(),
        ffprobe: std::env::var_os("VC_FFPROBE")?.into(),
        samples: std::env::var_os("VC_P6_SAMPLES")?.into(),
    })
}

fn prepared(r: &Real, root: &Path, name: &str, stop: &AtomicBool) -> Result<Prepared, Picked> {
    let id = crate::domain::dataset::new_id();
    prepare(
        root,
        &r.samples.join(name),
        &id,
        &r.ffmpeg,
        &r.ffprobe,
        100 << 30,
        stop,
        &|_| {},
    )
    .unwrap()
}

#[test]
fn real_prepare_plays_converts_and_rejects() {
    let Some(r) = real() else { return };
    let dir = tempfile::tempdir().unwrap();
    // Canonical, as a workspace root is (`resolve_inside` compares real paths).
    let root = &dir.path().canonicalize().unwrap();
    let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
    let go = AtomicBool::new(false);
    let probe_dir = root.join(MEDIA_DIR).join(PROBE_DIR);
    let files = || std::fs::read_dir(&probe_dir).unwrap().count();

    // h264.mp4 is cfr from 0: played as is.
    let plain = prepared(&r, root, "h264.mp4", &go).unwrap_or_else(|p| panic!("{p:?}"));
    assert!(!plain.converted);
    let plain = record(&conn, root, plain).unwrap();

    // Variable frame rate, mkv, webm and rotation get converted to cfr H.264 mp4.
    for name in ["vfr.mp4", "h264.mkv", "vp9.webm", "rot.mp4"] {
        let p = prepared(&r, root, name, &go).unwrap_or_else(|p| panic!("{name}: {p:?}"));
        assert!(p.converted, "{name}");
        let again = probe::run(&r.ffprobe, p.file.path()).unwrap();
        assert!(
            again.plays_as_is() && again.codec == "h264",
            "{name}: {again:?}"
        );
        if name == "rot.mp4" {
            assert_eq!((again.width, again.height), (240, 320), "rotation baked in");
        }
        record(&conn, root, p).unwrap();
    }
    // Only the newest two stay, in the DB and on disk.
    let n: i64 = conn
        .query_row("SELECT count(*) FROM probe_videos", [], |x| x.get(0))
        .unwrap();
    assert_eq!((n, files()), (2, 2));
    let gone: Option<String> = conn
        .query_row(
            "SELECT id FROM probe_videos WHERE id = ?1",
            [&plain.id],
            |x| x.get(0),
        )
        .optional()
        .unwrap();
    assert!(gone.is_none());

    for (bad, why) in [
        ("hls_fake.mp4", "probe_failed"),
        ("mjpeg.avi", "container"),
        ("prores.mov", "codec"),
    ] {
        match prepared(&r, root, bad, &go) {
            Err(Picked::Rejected { reason }) => assert_eq!(reason, why, "{bad}"),
            _ => panic!("{bad} passed"),
        }
    }
    let stop = AtomicBool::new(true);
    assert!(matches!(
        prepared(&r, root, "vfr.mp4", &stop),
        Err(Picked::Stopped)
    ));
    assert_eq!(files(), 2, "rejections and stops leave nothing");
}

/// `predict-video` in the real engine on the very file the webview plays (converted and as is),
/// frame by frame against Ultralytics' own `predict` on that file (PM P6 decision 5):
/// `VC_ENGINE_PYTHON=… VC_FFMPEG=… VC_FFPROBE=… VC_P6_SAMPLES=… VC_WEIGHTS=<yolo26n.pt>
/// cargo test -- --ignored real_predict_video`.
#[test]
#[ignore]
fn real_predict_video_matches_yolo_predict() {
    use crate::domain::job::{Event, Runner};
    let r = real().expect("set VC_FFMPEG, VC_FFPROBE, VC_P6_SAMPLES");
    let weights = PathBuf::from(std::env::var_os("VC_WEIGHTS").expect("set VC_WEIGHTS"));
    let engine = crate::domain::training::files::tests::Real::new();
    let dir = tempfile::tempdir().unwrap();
    let root = &dir.path().canonicalize().unwrap();
    for (name, converts) in [("vfr.mp4", true), ("h264.mp4", false)] {
        let p =
            prepared(&r, root, name, &AtomicBool::new(false)).unwrap_or_else(|p| panic!("{p:?}"));
        assert_eq!(p.converted, converts, "{name}");
        let video = p.file.path().to_path_buf();
        let start = json!({
            "kind": "predict-video", "weights": weights, "cleaned": false, "video": video,
            "out": root.join("jobs").join(name), "imgsz": 640, "conf": 0.001, "iou": 0.7,
            "max_det": 300, "device": "cpu", "slice": null, "probe": p.probe.worker(),
            "limits": {"max_width": 8192, "max_height": 8192, "max_pixels": 33_177_600,
                       "max_frames": p.probe.frames().0 + 2},
        });
        let Value::Object(start) = start else {
            unreachable!()
        };
        let runner = Runner::default();
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = Mutex::new(tx);
        runner
            .start(engine.spec("pv", start), move |e| {
                tx.lock().unwrap().send(e).unwrap()
            })
            .unwrap();
        let mut got: Vec<Value> = Vec::new();
        let status = loop {
            match rx.recv().unwrap() {
                Event::Progress(m) => {
                    let msg = frames_message(&m);
                    got.extend(msg["frames"].as_array().unwrap().iter().cloned());
                }
                Event::Status(s) if s.is_final() => break s,
                _ => {}
            }
        };
        assert_eq!(status, Status::Done, "{name}");
        let script = "import json,sys\nfrom ultralytics import YOLO\nout=[]\n\
            for x in YOLO(sys.argv[1]).predict(sys.argv[2],stream=True,imgsz=640,conf=0.001,\
            iou=0.7,max_det=300,device='cpu',verbose=False):\n b=x.boxes\n \
            out.append([[int(c),float(s),*map(float,xy)] for xy,s,c in \
            zip(b.xyxy.tolist(),b.conf.tolist(),b.cls.tolist())])\nprint(json.dumps(out))";
        let cli = Command::new(&engine.python)
            .args(["-I", "-c", script])
            .arg(&weights)
            .arg(&video)
            .env("YOLO_CONFIG_DIR", engine.data.path())
            .output()
            .unwrap();
        assert!(
            cli.status.success(),
            "{}",
            String::from_utf8_lossy(&cli.stderr)
        );
        // Ultralytics may print notices first; the json is the last line.
        let out = String::from_utf8_lossy(&cli.stdout);
        let want: Vec<Vec<Vec<f64>>> =
            serde_json::from_str(out.lines().last().unwrap_or_default()).unwrap();
        assert_eq!(got.len(), want.len(), "{name}: every frame once");
        assert_eq!(want.len() as u64, p.probe.frames().0, "{name}");
        let mut boxes = 0;
        for (i, (g, w)) in got.iter().zip(&want).enumerate() {
            assert_eq!(g[0], i as u64, "{name}: in order from 0");
            let g = g[2].as_array().unwrap();
            assert_eq!(g.len(), w.len(), "{name} frame {i}");
            for (gb, wb) in g.iter().zip(w) {
                let gb: Vec<f64> = gb
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| v.as_f64().unwrap())
                    .collect();
                assert_eq!(gb[0], wb[0], "{name} frame {i} class");
                assert!((gb[1] - wb[1]).abs() <= 1e-4, "{name} frame {i} conf");
                for k in 2..6 {
                    assert!((gb[k] - wb[k]).abs() <= 0.006, "{name} frame {i} xy");
                }
                boxes += 1;
            }
        }
        eprintln!(
            "{name}: {} frames, {boxes} boxes, same as yolo predict",
            want.len()
        );
    }
}

/// The files the S16 frame check plays (PM P6 H-3): `prepare` on each `tests/video_frames/make.sh`
/// video, the result copied to `<dir>/app/<name>.mp4` with `<name>.json` (`fps` as the screen
/// gets it). `VC_FFMPEG=… VC_FFPROBE=… VC_FRAMES_DIR=<make.sh out> cargo test -- --ignored
/// real_frame_check_files`, then `node tests/video_frames/run.mjs <dir>/app`.
#[test]
#[ignore]
fn real_frame_check_files() {
    let dir = PathBuf::from(std::env::var_os("VC_FRAMES_DIR").expect("set VC_FRAMES_DIR"));
    let r = Real {
        ffmpeg: std::env::var_os("VC_FFMPEG").expect("set VC_FFMPEG").into(),
        ffprobe: std::env::var_os("VC_FFPROBE")
            .expect("set VC_FFPROBE")
            .into(),
        samples: dir.clone(),
    };
    let out = dir.join("app");
    std::fs::create_dir_all(&out).unwrap();
    let ws = tempfile::tempdir().unwrap();
    let root = &ws.path().canonicalize().unwrap();
    let go = AtomicBool::new(false);
    for (name, converts) in [
        ("cfr.mp4", false),
        ("vfr.mkv", true),
        ("gap.mp4", true),
        ("late.mp4", true),
        ("rot.mp4", true),
        ("jitter.mp4", true),
        ("step.mp4", true),
        ("dropdup.mp4", true),
        ("r60.mp4", false),
        ("r60ntsc.mp4", false),
    ] {
        let p = prepared(&r, root, name, &go).unwrap_or_else(|p| panic!("{name}: {p:?}"));
        assert_eq!(p.converted, converts, "{name}");
        let stem = name.split('.').next().unwrap();
        std::fs::copy(p.file.path(), out.join(format!("{stem}.mp4"))).unwrap();
        let fps = json!({ "fps": [p.probe.fps.0, p.probe.fps.1], "converted": p.converted });
        std::fs::write(out.join(format!("{stem}.json")), fps.to_string()).unwrap();
    }
}

#[test]
fn prune_spares_a_video_a_job_holds() {
    let dir = tempfile::tempdir().unwrap();
    let root = &dir.path().canonicalize().unwrap();
    let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
    let probe_dir = root.join(MEDIA_DIR).join(PROBE_DIR);
    std::fs::create_dir_all(&probe_dir).unwrap();
    for (i, id) in ["old", "mid", "new"].iter().enumerate() {
        let rel = format!("{MEDIA_DIR}/{PROBE_DIR}/{id}.mp4");
        std::fs::write(root.join(&rel), b"x").unwrap();
        conn.execute(
            "INSERT INTO probe_videos
               (id, file, format, width, height, probe, converted, original_name, created_at)
             VALUES (?1, ?2, 'mp4', 1, 1, '{}', 0, 'a', ?3)",
            params![id, rel, i as i64],
        )
        .unwrap();
    }
    let held = Scratch::hold(probe_dir.join("old.mp4"));
    prune(&conn, root, 2).unwrap();
    assert!(held.path().exists(), "the held video stays");
    drop(held);
    prune(&conn, root, 2).unwrap();
    assert!(!probe_dir.join("old.mp4").exists(), "pruned once released");
    assert!(probe_dir.join("mid.mp4").exists() && probe_dir.join("new.mp4").exists());
}
