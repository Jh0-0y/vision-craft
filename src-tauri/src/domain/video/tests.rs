use super::*;
use crate::shared::db;

struct Env {
    conn: Connection,
    dir: tempfile::TempDir,
    ds: String,
}

fn env() -> Env {
    let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
    let ds = dataset::create(&conn, "d").unwrap().id;
    Env {
        conn,
        dir: tempfile::tempdir().unwrap(),
        ds,
    }
}

fn probe(rotation: i32) -> Probe {
    Probe {
        format_name: probe::FORMATS[0].into(),
        codec: "h264".into(),
        pix_fmt: "yuv420p".into(),
        width: 320,
        height: 240,
        rotation,
        fps: (30, 1),
        r_frame_rate: "30/1".into(),
        packets: 60,
        nb_frames: None,
        duration: 2.0,
        start_time: Some(0.0),
        format_start_time: Some(0.0),
    }
}

/// A staged copy without ffprobe (the real path is `stage`).
fn staged(e: &Env, rotation: i32) -> Staged {
    let id = dataset::new_id();
    let dir = e.dir.path().join(DIR);
    std::fs::create_dir_all(&dir).unwrap();
    let file = Scratch::temp(dir.join(format!("{id}.mp4")));
    std::fs::write(file.path(), "video").unwrap();
    Staged {
        id,
        root: e.dir.path().into(),
        dataset_id: e.ds.clone(),
        original_name: "cam.mov".into(),
        bytes: 5,
        probe: probe(rotation),
        file,
    }
}

/// What a finished `extract-frames` leaves: `<i:08>.png` for each kept frame.
fn extracted(s: &Staged, every: u32) -> (Scratch, Vec<(u64, f64)>, Value) {
    let out = out_dir(s).unwrap();
    let frames: Vec<(u64, f64)> = (0..s.probe.packets)
        .step_by(every as usize)
        .map(|i| (i, i as f64 * 1000.0 / 30.0))
        .collect();
    for (i, _) in &frames {
        std::fs::write(out.path().join(format!("{i:08}.png")), "png").unwrap();
    }
    let (w, h) = s.frame_size();
    let result = json!({"stopped": false, "saved": frames.len(), "width": w, "height": h});
    (out, frames, result)
}

/// Every `n`-th frame of the whole 60-frame test video, nothing skipped.
fn every(n: u32) -> Extract {
    Extract {
        every: n,
        ..Extract::all(60)
    }
}

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn interval_n_keeps_every_nth_frame() {
    assert_eq!(kept(60, 1), 60);
    assert_eq!(kept(60, 7), 9); // 0, 7, …, 56
    assert_eq!(kept(1, 30), 1);
}

#[test]
fn start_message_has_the_agreed_shape_and_checks_space() {
    let e = env();
    let s = staged(&e, 90);
    let out = Path::new("/w/out");
    let free = 10 << 30;
    let m = start_message(&s, &every(10), out, free).unwrap();
    assert_eq!(m["kind"], "extract-frames");
    assert_eq!(m["video"], json!(s.path()));
    assert_eq!(m["every"], 10);
    assert_eq!(
        m["probe"],
        json!({"width": 320, "height": 240, "rotation": 90, "fps": [30, 1], "frames": 60,
               "frames_from": "packets", "codec": "h264"})
    );
    assert_eq!(
        m["limits"],
        json!({"max_width": 8192, "max_height": 8192, "max_pixels": 33_177_600, "max_frames": 62,
               "max_out_bytes": free - RESERVE, "min_free_bytes": RESERVE})
    );
    assert!(matches!(
        start_message(&s, &every(0), out, free),
        Err(AppError::InvalidInput(_))
    ));
    // Range past the end, empty or backwards, and a level S04 doesn't offer are refused.
    for bad in [
        Extract {
            range: (0, 61),
            ..every(1)
        },
        Extract {
            range: (30, 30),
            ..every(1)
        },
        Extract {
            range: (40, 30),
            ..every(1)
        },
        Extract {
            diff: Some(9),
            ..every(1)
        },
    ] {
        assert!(
            matches!(
                start_message(&s, &bad, out, free),
                Err(AppError::InvalidInput(_))
            ),
            "{bad:?}"
        );
    }
    assert_eq!(m["range"], json!([0, 60]));
    assert_eq!(m["dedup"], Value::Null);
    let x = Extract {
        every: 30,
        range: (15, 45),
        diff: Some(8),
    };
    let m = start_message(&s, &x, out, free).unwrap();
    assert_eq!(m["range"], json!([15, 45]));
    assert_eq!(m["dedup"], json!({"method": "block-v1", "diff": 8}));
    assert_eq!(x.count(), 1); // 15 only; 45 is past the end
    // 60 frames of 240×320×1.25 + 2 GiB reserve do not fit in 2 GiB.
    assert!(matches!(
        start_message(&s, &every(1), out, RESERVE),
        Err(AppError::NoSpace { .. })
    ));
    // mp4 with `nb_frames`: the worker checks it on open too (PM review 5).
    let mut s2 = staged(&e, 0);
    s2.probe.nb_frames = Some(59);
    let m = start_message(&s2, &every(1), out, free).unwrap();
    assert_eq!(m["probe"]["frames"], 59);
    assert_eq!(m["probe"]["frames_from"], "nb_frames");
    // Rotated 90: frames are 240 wide.
    assert_eq!(s.info(free).width, 240);
}

/// ADR-011 decision 8: the range, `dedup` and the skipped count go into the video's record.
#[test]
fn register_records_the_extract_options() {
    let mut e = env();
    let s = staged(&e, 0);
    let out = out_dir(&s).unwrap();
    let frames = [(30, 1000.0), (45, 1500.0)];
    for (i, _) in frames {
        std::fs::write(out.path().join(format!("{i:08}.png")), "png").unwrap();
    }
    let result = json!({"stopped": false, "saved": 2, "width": 320, "height": 240,
                        "skipped_similar": 3});
    let x = Extract {
        every: 15,
        range: (0, 60),
        diff: Some(16),
    };
    assert_eq!(
        register(&mut e.conn, s, &x, &frames, &result, out.path()).unwrap(),
        2
    );
    let row: (u32, i64, i64, String, i64) = e
        .conn
        .query_row(
            "SELECT every, range_start, range_end, dedup, skipped_similar FROM videos",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap();
    assert_eq!(row.0, 15);
    assert_eq!((row.1, row.2, row.4), (0, 60, 3));
    assert_eq!(
        serde_json::from_str::<Value>(&row.3).unwrap(),
        json!({"method": "block-v1", "diff": 16})
    );
}

#[test]
fn frames_come_from_progress_lines() {
    let p = json!({"frames": [[0, 0.0], [10, 333.333], ["x", 1]]});
    assert_eq!(frames_of(p.as_object().unwrap()), [(0, 0.0), (10, 333.333)]);
    assert!(frames_of(json!({}).as_object().unwrap()).is_empty());
}

#[test]
fn register_moves_frames_and_records_number_and_time() {
    let mut e = env();
    let s = staged(&e, 0);
    let (video, rel) = (s.path().to_path_buf(), s.rel());
    let (out, frames, result) = extracted(&s, 10);
    assert_eq!(
        register(&mut e.conn, s, &every(10), &frames, &result, out.path()).unwrap(),
        6
    );
    drop(out);
    assert!(video.is_file(), "the checked copy stays");
    assert_eq!(
        count(&e.conn, "SELECT count(*) FROM videos WHERE every = 10"),
        1
    );
    let rows: Vec<(String, i64, f64, String, i64)> = e
        .conn
        .prepare("SELECT file, frame_no, time_ms, source, width FROM images ORDER BY frame_no")
        .unwrap()
        .query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        rows.iter().map(|r| r.1).collect::<Vec<_>>(),
        [0, 10, 20, 30, 40, 50]
    );
    assert_eq!(rows[1].2, 10.0 * 1000.0 / 30.0);
    // The image list reads the REAL time too (H1: it failed and the grid showed none).
    let listed = dataset::images(&e.conn, &e.ds, "").unwrap();
    assert_eq!(listed.len(), 6);
    assert_eq!(listed[1].time_ms, Some(10.0 * 1000.0 / 30.0));
    assert!(
        rows.iter()
            .all(|r| r.3 == SOURCE && r.4 == 320 && e.dir.path().join(&r.0).is_file())
    );
    let f: String = e
        .conn
        .query_row("SELECT file FROM videos", [], |r| r.get(0))
        .unwrap();
    assert_eq!(f, rel);
    assert_eq!(count(&e.conn, "SELECT change_no FROM datasets"), 1);
    // A later open keeps the registered copy.
    recover(&e.conn, e.dir.path()).unwrap();
    assert!(video.is_file());
}

#[test]
fn a_bad_result_adds_nothing_and_leaves_no_files() {
    let mut e = env();
    let s = staged(&e, 0);
    let video = s.path().to_path_buf();
    let (out, frames, mut result) = extracted(&s, 1);
    result["saved"] = json!(59);
    assert!(register(&mut e.conn, s, &every(1), &frames, &result, out.path()).is_err());
    drop(out);
    assert!(!video.exists());
    assert_eq!(count(&e.conn, "SELECT count(*) FROM images"), 0);
    assert_eq!(count(&e.conn, "SELECT count(*) FROM videos"), 0);
    let left = std::fs::read_dir(e.dir.path().join(DIR)).unwrap().count();
    assert_eq!(left, 0);
}

#[test]
fn a_missing_frame_rolls_back_the_moved_ones() {
    let mut e = env();
    let s = staged(&e, 0);
    let (out, frames, result) = extracted(&s, 20);
    std::fs::remove_file(out.path().join("00000040.png")).unwrap();
    assert!(register(&mut e.conn, s, &every(20), &frames, &result, out.path()).is_err());
    assert_eq!(count(&e.conn, "SELECT count(*) FROM images"), 0);
    let media = e.dir.path().join(MEDIA_DIR).join(&e.ds);
    assert_eq!(std::fs::read_dir(media).unwrap().count(), 0);
}

#[test]
fn stopping_leaves_no_copy_and_no_partial_frames() {
    let e = env();
    let s = staged(&e, 0);
    let (out, _, _) = extracted(&s, 1);
    let paths = (s.path().to_path_buf(), out.path().to_path_buf());
    drop((s, out)); // what the command does on `stopped` or `failed`
    assert!(!paths.0.exists() && !paths.1.exists());
}

#[test]
fn registered_frames_are_read_only_and_split_by_video() {
    let mut e = env();
    for _ in 0..2 {
        let s = staged(&e, 0);
        let (out, frames, result) = extracted(&s, 20);
        register(&mut e.conn, s, &every(20), &frames, &result, out.path()).unwrap();
    }
    let files: Vec<String> = e
        .conn
        .prepare("SELECT file FROM images")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(files.len(), 6);
    for f in &files {
        let meta = std::fs::metadata(e.dir.path().join(f)).unwrap();
        assert!(meta.permissions().readonly(), "{f}");
    }
    // `create` reads the frames from the DB and keeps each 2 s video on one side.
    let ids: Vec<String> = e
        .conn
        .prepare("SELECT id FROM images")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let car = crate::domain::labeling::create_class(&e.conn, &e.ds, "car")
        .unwrap()
        .id;
    for id in &ids {
        let b = crate::domain::labeling::Shape {
            class_id: car.clone(),
            geom: crate::domain::labeling::Geom::Box {
                x: 1.0,
                y: 1.0,
                w: 5.0,
                h: 5.0,
            },
        };
        crate::domain::labeling::save(&mut e.conn, id, None, &[b], false).unwrap();
    }
    let new = crate::domain::training::like_before(&e.conn, &e.ds, "s", 1, 20, None);
    let set = crate::domain::training::create(&mut e.conn, &new).unwrap();
    let sides: Vec<(String, i64)> = e
        .conn
        .prepare(
            "SELECT i.video_id, count(DISTINCT t.split) FROM training_set_images t
             JOIN images i ON i.id = t.image_id WHERE t.set_id = ?1 GROUP BY i.video_id",
        )
        .unwrap()
        .query_map([&set.id], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(sides.len(), 2);
    assert!(sides.iter().all(|(_, n)| *n == 1), "{sides:?}");
}

#[test]
fn a_file_over_16_gib_is_refused_before_copying() {
    let e = env();
    let src = e.dir.path().join("big.mp4");
    // Sparse: no 16 GiB written.
    std::fs::File::create(&src)
        .unwrap()
        .set_len(MAX_BYTES + 1)
        .unwrap();
    let ffprobe = Path::new("/nonexistent/ffprobe");
    match stage(&e.conn, e.dir.path(), &e.ds, &src, ffprobe, u64::MAX / 2).unwrap() {
        Err(Picked::Rejected { reason, .. }) => assert_eq!(reason, "too_large"),
        _ => panic!("not refused"),
    }
    let dir = e.dir.path().join(DIR);
    assert!(!dir.exists() || std::fs::read_dir(dir).unwrap().count() == 0);
}

#[test]
fn open_sweeps_unregistered_copies() {
    let e = env();
    let dir = e.dir.path().join(DIR);
    std::fs::create_dir_all(dir.join("x.frames")).unwrap();
    std::fs::write(dir.join("y.video"), "").unwrap();
    recover(&e.conn, e.dir.path()).unwrap();
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
}

/// Our ffprobe on the security samples (`VC_FFPROBE`, `VC_P6_SAMPLES`); skipped without them.
#[test]
fn stage_copies_checks_and_cleans_up_rejections() {
    let (Some(exe), Some(samples)) = (
        std::env::var_os("VC_FFPROBE"),
        std::env::var_os("VC_P6_SAMPLES"),
    ) else {
        return;
    };
    let e = env();
    let src = Path::new(&samples);
    let free = 100 << 30;
    let s = stage(
        &e.conn,
        e.dir.path(),
        &e.ds,
        &src.join("rot.mp4"),
        Path::new(&exe),
        free,
    )
    .unwrap()
    .unwrap_or_else(|p| panic!("{p:?}"));
    assert_eq!((s.frame_size(), s.probe.packets), ((240, 320), 60));
    assert!(s.path().ends_with(format!("{}.mp4", s.id)));
    let mkv = stage(
        &e.conn,
        e.dir.path(),
        &e.ds,
        &src.join("vp9.webm"),
        Path::new(&exe),
        free,
    )
    .unwrap();
    assert!(
        mkv.unwrap_or_else(|p| panic!("{p:?}"))
            .path()
            .extension()
            .unwrap()
            == "mkv"
    );
    for (bad, why) in [
        // concat_rel opens only beside the files it names; the lone app copy has none.
        ("hls_fake.mp4", "probe_failed"),
        ("concat_rel.mp4", "probe_failed"),
    ] {
        match stage(
            &e.conn,
            e.dir.path(),
            &e.ds,
            &src.join(bad),
            Path::new(&exe),
            free,
        )
        .unwrap()
        {
            Err(Picked::Rejected { reason, .. }) => assert_eq!(reason, why),
            other => panic!("{bad}: {:?}", other.map(|s| s.id)),
        }
    }
    drop(s);
    assert_eq!(
        std::fs::read_dir(e.dir.path().join(DIR)).unwrap().count(),
        0,
        "no copy left"
    );
    assert!(matches!(
        stage(
            &e.conn,
            e.dir.path(),
            &e.ds,
            &src.join("rot.mp4"),
            Path::new(&exe),
            RESERVE
        ),
        Err(AppError::NoSpace { .. })
    ));
    #[cfg(unix)]
    {
        let link = e.dir.path().join("link.mp4");
        std::os::unix::fs::symlink(src.join("rot.mp4"), &link).unwrap();
        match stage(&e.conn, e.dir.path(), &e.ds, &link, Path::new(&exe), free).unwrap() {
            Err(Picked::Rejected { reason, .. }) => assert_eq!(reason, "symlink"),
            _ => panic!("link followed"),
        }
    }
}

/// Every `n`-th frame of the whole staged video, nothing skipped.
fn real_every(s: &Staged, n: u32) -> Extract {
    Extract {
        every: n,
        ..Extract::all(s.probe.packets)
    }
}

/// Runs `extract-frames` in the real engine on a staged copy; returns status, result, frames.
fn extract_real(
    real: &crate::domain::training::files::tests::Real,
    start: Map<String, Value>,
    stop_after_first: bool,
) -> (crate::domain::job::Status, Option<Value>, Vec<(u64, f64)>) {
    use crate::domain::job::{Event, Runner};
    let runner = std::sync::Arc::new(Runner::default());
    let (tx, rx) = std::sync::mpsc::channel();
    let tx = std::sync::Mutex::new(tx);
    runner
        .start(real.spec("video", start), move |ev| {
            tx.lock().unwrap().send(ev).unwrap()
        })
        .unwrap();
    let (mut frames, mut done) = (Vec::new(), None);
    loop {
        match rx.recv().unwrap() {
            Event::Progress(p) => {
                frames.extend(frames_of(&p));
                if stop_after_first {
                    runner.stop();
                }
            }
            Event::Done(r) => done = Some(r),
            Event::Status(s) if s.is_final() => return (s, done, frames),
            _ => {}
        }
    }
}

/// The whole import with the real engine and our ffprobe on the security samples:
/// `VC_ENGINE_PYTHON=… VC_FFPROBE=… VC_P6_SAMPLES=… cargo test -- --ignored real_video_import`.
#[test]
#[ignore]
fn real_video_import() {
    use crate::domain::job::Status;
    let real = crate::domain::training::files::tests::Real::new();
    let exe = std::path::PathBuf::from(std::env::var_os("VC_FFPROBE").expect("set VC_FFPROBE"));
    let samples =
        std::path::PathBuf::from(std::env::var_os("VC_P6_SAMPLES").expect("set VC_P6_SAMPLES"));
    let mut e = env();
    let free = 100 << 30;
    for (name, every) in [("rot.mp4", 7), ("vfr.mp4", 1), ("vp9.webm", 10)] {
        let s = stage(
            &e.conn,
            e.dir.path(),
            &e.ds,
            &samples.join(name),
            &exe,
            free,
        )
        .unwrap()
        .unwrap_or_else(|p| panic!("{p:?}"));
        let out = out_dir(&s).unwrap();
        let x = real_every(&s, every);
        let start = start_message(&s, &x, out.path(), free).unwrap();
        let (status, done, frames) = extract_real(&real, start, false);
        assert_eq!(status, Status::Done, "{name}");
        let done = done.unwrap();
        let want = kept(s.probe.packets, every);
        assert_eq!(frames.len() as u64, want, "{name}");
        assert!(frames.iter().all(|(i, _)| i % u64::from(every) == 0));
        assert!(
            frames.windows(2).all(|w| w[0].1 < w[1].1),
            "{name}: times go up"
        );
        let (w, h) = s.frame_size();
        let before = count(&e.conn, "SELECT count(*) FROM images");
        assert_eq!(
            register(&mut e.conn, s, &x, &frames, &done, out.path()).unwrap() as u64,
            want
        );
        let png: String = e
            .conn
            .query_row(
                "SELECT file FROM images ORDER BY rowid DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let img = image::open(e.dir.path().join(png)).unwrap();
        assert_eq!(
            (img.width(), img.height()),
            (w, h),
            "{name}: rotated as OpenCV reads it"
        );
        assert_eq!(
            count(&e.conn, "SELECT count(*) FROM images") - before,
            want as i64
        );
    }
    // v2 options (ADR-011 decision 8): a range in the middle, one in 3, similar frames skipped.
    let s = stage(
        &e.conn,
        e.dir.path(),
        &e.ds,
        &samples.join("rot.mp4"),
        &exe,
        free,
    )
    .unwrap()
    .unwrap_or_else(|p| panic!("{p:?}"));
    let x = Extract {
        every: 3,
        range: (5, s.probe.packets - 5),
        diff: Some(8),
    };
    let out = out_dir(&s).unwrap();
    let start = start_message(&s, &x, out.path(), free).unwrap();
    let (status, done, frames) = extract_real(&real, start, false);
    assert_eq!(status, Status::Done);
    let done = done.unwrap();
    let skipped = done["skipped_similar"].as_u64().unwrap();
    assert_eq!(
        frames.len() as u64 + skipped,
        x.count(),
        "every candidate saved or skipped"
    );
    assert!(
        frames
            .iter()
            .all(|(i, _)| (x.range.0..x.range.1).contains(i) && (i - x.range.0).is_multiple_of(3))
    );
    eprintln!(
        "rot.mp4 range+dedup: {} saved, {skipped} skipped",
        frames.len()
    );
    register(&mut e.conn, s, &x, &frames, &done, out.path()).unwrap();
    let rec: (i64, i64, i64) = e
        .conn
        .query_row(
            "SELECT range_start, range_end, skipped_similar FROM videos ORDER BY rowid DESC",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(rec, (5, x.range.1 as i64, skipped as i64));

    // Stopped mid-way: no frames left behind, nothing recorded, the copy goes.
    let before = count(&e.conn, "SELECT count(*) FROM images");
    let s = stage(
        &e.conn,
        e.dir.path(),
        &e.ds,
        &samples.join("big.mp4"),
        &exe,
        free,
    )
    .unwrap()
    .unwrap_or_else(|p| panic!("{p:?}"));
    let out = out_dir(&s).unwrap();
    let start = start_message(&s, &Extract::all(s.probe.packets), out.path(), free).unwrap();
    let (status, done, _) = extract_real(&real, start, true);
    assert_eq!(status, Status::Done);
    assert_eq!(done.unwrap()["stopped"], true);
    assert_eq!(
        std::fs::read_dir(out.path()).unwrap().count(),
        0,
        "partial frames removed"
    );
    let copy = s.path().to_path_buf();
    drop((s, out));
    assert!(!copy.exists());
    assert_eq!(count(&e.conn, "SELECT count(*) FROM images"), before);
}
