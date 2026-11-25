use super::*;
use crate::domain::components::tests::{Mode, serve};
use sha2::{Digest, Sha256};

/// A stored (uncompressed) zip. `link` entries are Unix symlinks whose body is the target.
fn zip(entries: &[(&str, &[u8], bool)]) -> Vec<u8> {
    fn crc(data: &[u8]) -> u32 {
        let mut c = !0u32;
        for b in data {
            c ^= *b as u32;
            for _ in 0..8 {
                c = if c & 1 == 1 {
                    (c >> 1) ^ 0xEDB8_8320
                } else {
                    c >> 1
                };
            }
        }
        !c
    }
    let (mut out, mut central) = (vec![], vec![]);
    for (name, data, link) in entries {
        let (crc, len, off) = (crc(data), data.len() as u32, out.len() as u32);
        let mode: u32 = if *link { 0o120777 } else { 0o100755 };
        let mut head = vec![];
        for v in [20u16, 0, 0, 0, 0] {
            head.extend(v.to_le_bytes());
        }
        head.extend(crc.to_le_bytes());
        head.extend(len.to_le_bytes());
        head.extend(len.to_le_bytes());
        head.extend((name.len() as u16).to_le_bytes());
        head.extend(0u16.to_le_bytes());
        out.extend(0x0403_4b50u32.to_le_bytes());
        out.extend(&head);
        out.extend(name.as_bytes());
        out.extend(*data);
        central.extend(0x0201_4b50u32.to_le_bytes());
        central.extend((0x0300u16 | 20).to_le_bytes()); // made by Unix
        central.extend(&head);
        for v in [0u16, 0, 0] {
            central.extend(v.to_le_bytes());
        }
        central.extend((mode << 16).to_le_bytes());
        central.extend(off.to_le_bytes());
        central.extend(name.as_bytes());
    }
    let (at, n) = (out.len() as u32, entries.len() as u16);
    out.extend(&central);
    out.extend(0x0605_4b50u32.to_le_bytes());
    for v in [0u16, 0, n, n] {
        out.extend(v.to_le_bytes());
    }
    out.extend((central.len() as u32).to_le_bytes());
    out.extend(at.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out
}

/// A shell script that answers like ffmpeg/ffprobe `version` with this OS's encoder and the
/// decoders the app needs.
fn fake(program: &str, version: &str, encoder: &str) -> Vec<u8> {
    format!(
        "#!/bin/sh\ncase \"$2\" in\n\
         -version) echo '{program} version {version} Copyright';;\n\
         -encoders) printf ' V..... = Video\\n ------\\n V....D {encoder}  enc\\n';;\n\
         -decoders) printf ' ------\\n V....D h264  a\\n V....D hevc  b\\n V....D vp9  c\\n V....D libdav1d  d\\n';;\n\
         esac\n"
    )
    .into_bytes()
}

fn good_zip() -> Vec<u8> {
    let enc = crate::domain::inference::video::ENCODER;
    zip(&[
        ("b/bin/ffmpeg", &fake("ffmpeg", "9.1", enc), false),
        ("b/bin/ffprobe", &fake("ffprobe", "9.1", enc), false),
        ("b/doc/readme.txt", b"hi", false),
    ])
}

fn release(body: Vec<u8>) -> Release {
    let sha = format!("{:x}", Sha256::digest(&body));
    let bytes = body.len() as u64;
    let (url, _) = serve(body, Mode::Good);
    Release {
        version: "9.1".into(),
        archives: vec![Archive {
            url,
            bytes,
            sha256: sha,
            members: vec![
                ("b/bin/ffmpeg".into(), "ffmpeg"),
                ("b/bin/ffprobe".into(), "ffprobe"),
            ],
        }],
        team: None,
    }
}

fn setup() -> (Mutex<Connection>, tempfile::TempDir) {
    (
        Mutex::new(crate::shared::db::open_in_memory().unwrap()),
        tempfile::tempdir().unwrap(),
    )
}

fn put_it(conn: &Mutex<Connection>, data: &Path, r: &Release) -> AppResult<()> {
    put(conn, data, &client().unwrap(), r, |_, _| true)
}

fn nothing_left(data: &Path) {
    for d in [dir(data), dl_dir(data), staging(data)] {
        assert!(!d.exists(), "{} left", d.display());
    }
}

#[cfg(unix)]
#[test]
fn installs_checks_before_use_and_reinstalls_after_delete() {
    let (conn, data) = setup();
    let data = data.path();
    let r = release(good_zip());
    put_it(&conn, data, &r).unwrap();
    let (ffmpeg, ffprobe) = programs(&conn, data).unwrap();
    assert_eq!(ffmpeg, dir(data).join("ffmpeg"));
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(
        fs::metadata(&ffprobe).unwrap().permissions().mode() & 0o777,
        0o755
    );
    // Only the two programs, no zip left behind.
    assert_eq!(fs::read_dir(dir(data)).unwrap().count(), 2);
    assert!(!dl_dir(data).exists() && !staging(data).exists());

    // Changed after install: refused before use (G6).
    let mut f = fs::OpenOptions::new().append(true).open(&ffmpeg).unwrap();
    std::io::Write::write_all(&mut f, b"# x\n").unwrap();
    drop(f);
    let err = programs(&conn, data).unwrap_err();
    assert!(matches!(err, AppError::FfmpegMissing), "{err:?}");

    // Delete, then fetch again.
    remove(&conn.lock().unwrap(), data).unwrap();
    nothing_left(data);
    assert!(programs(&conn, data).is_err());
    put_it(&conn, data, &release(good_zip())).unwrap();
    programs(&conn, data).unwrap();
}

#[cfg(unix)]
#[test]
fn a_new_build_replaces_the_old_only_when_it_works() {
    let (conn, data) = setup();
    let data = data.path();
    put_it(&conn, data, &release(good_zip())).unwrap();
    let before = programs(&conn, data).unwrap();
    let old = zip(&[
        ("b/bin/ffmpeg", &fake("ffmpeg", "4.4.2", "x"), false),
        ("b/bin/ffprobe", &fake("ffprobe", "4.4.2", "x"), false),
    ]);
    let err = put_it(&conn, data, &release(old)).unwrap_err();
    assert!(err.to_string().contains("older than 5.1"), "{err}");
    assert_eq!(programs(&conn, data).unwrap(), before);
    assert!(!staging(data).exists());
}

#[cfg(unix)]
#[test]
fn refuses_builds_without_what_the_app_uses() {
    let enc = crate::domain::inference::video::ENCODER;
    let cases: [(Vec<u8>, &str); 3] = [
        (
            zip(&[
                ("b/bin/ffmpeg", &fake("ffmpeg", "9.1", "libx264"), false),
                ("b/bin/ffprobe", &fake("ffprobe", "9.1", "libx264"), false),
            ]),
            "encoder",
        ),
        (
            zip(&[
                ("b/bin/ffmpeg", b"not a program", false),
                ("b/bin/ffprobe", &fake("ffprobe", "9.1", enc), false),
            ]),
            "ffmpeg",
        ),
        (
            zip(&[("b/bin/ffmpeg", &fake("ffmpeg", "9.1", enc), false)]),
            "missing",
        ),
    ];
    for (body, want) in cases {
        let (conn, data) = setup();
        let err = put_it(&conn, data.path(), &release(body)).unwrap_err();
        assert!(matches!(err, AppError::FfmpegBroken(_)), "{err:?}");
        assert!(err.to_string().contains(want), "{err} / {want}");
        assert!(!dir(data.path()).exists() && !staging(data.path()).exists());
    }
}

#[test]
fn refuses_unsafe_archives() {
    let enc = crate::domain::inference::video::ENCODER;
    let ffprobe = fake("ffprobe", "9.1", enc);
    let ffmpeg = fake("ffmpeg", "9.1", enc);
    let cases = [
        zip(&[
            ("b/bin/ffmpeg", &ffmpeg, false),
            ("b/bin/ffprobe", &ffprobe, false),
            ("b/../../evil", b"x", false),
        ]),
        zip(&[
            ("b/bin/ffmpeg", &ffmpeg, false),
            ("b/bin/ffprobe", &ffprobe, false),
            ("/tmp/evil", b"x", false),
        ]),
        zip(&[
            ("b/bin/ffmpeg", b"/bin/sh", true),
            ("b/bin/ffprobe", &ffprobe, false),
        ]),
    ];
    for body in cases {
        let (conn, data) = setup();
        let err = put_it(&conn, data.path(), &release(body)).unwrap_err();
        assert!(matches!(err, AppError::FfmpegBroken(_)), "{err:?}");
        assert!(!dir(data.path()).exists() && !staging(data.path()).exists());
        assert!(!data.path().join("evil").exists());
    }
}

/// The macOS branch the app takes (V3 review 5): no team to check against is refused there,
/// allowed elsewhere; a team is checked on every OS (off macOS `signed_by` refuses).
#[test]
fn a_build_without_a_team_is_refused_where_it_must_be_signed() {
    let dir = tempfile::tempdir().unwrap();
    let err = check_signed(None, true, dir.path()).unwrap_err();
    assert!(
        matches!(&err, AppError::FfmpegBroken(why) if why.contains("no Developer ID team")),
        "{err:?}"
    );
    check_signed(None, false, dir.path()).unwrap();
    for p in PROGRAMS {
        std::fs::write(exe(dir.path(), p), "unsigned").unwrap();
    }
    assert!(check_signed(Some("KU3N25YGLU"), false, dir.path()).is_err());
}

/// F1: with a team set, an unsigned build is refused before it runs.
#[cfg(target_os = "macos")]
#[test]
fn refuses_a_build_not_signed_by_the_team() {
    let (conn, data) = setup();
    let data = data.path();
    let mut r = release(good_zip());
    r.team = Some("KU3N25YGLU");
    let err = put_it(&conn, data, &r).unwrap_err();
    assert!(
        matches!(&err, AppError::FfmpegBroken(why) if why.contains("not signed")),
        "{err:?}"
    );
    assert!(!dir(data).exists() && !staging(data).exists());
}

#[test]
fn refuses_a_zip_with_the_wrong_sha256() {
    let (conn, data) = setup();
    let mut r = release(good_zip());
    r.archives[0].sha256 = "0".repeat(64);
    let err = put_it(&conn, data.path(), &r).unwrap_err();
    assert!(matches!(err, AppError::Checksum), "{err:?}");
    assert!(!dir(data.path()).exists());
    assert_eq!(fetched(data.path()), 0);
}

#[test]
fn reads_the_sources() {
    let sums = "\
4dfc479700000000000000000000000000000000000000000000000000ebbea2  ffmpeg-n9.0-latest-win64-lgpl-9.0.zip
aaaa000000000000000000000000000000000000000000000000000000000000  ffmpeg-n10.1-latest-win64-lgpl-10.1.zip
bbbb000000000000000000000000000000000000000000000000000000000000  ffmpeg-n10.1-latest-win64-gpl-10.1.zip
cccc000000000000000000000000000000000000000000000000000000000000  ffmpeg-master-latest-win64-lgpl.zip
dddd000000000000000000000000000000000000000000000000000000000000  ffmpeg-n10.1-latest-win64-lgpl-shared-10.1.zip
";
    let (v, sha, name) = pick_btbn(sums).unwrap();
    assert_eq!((v.as_str(), &sha[..4]), ("10.1", "aaaa"));
    assert_eq!(name, "ffmpeg-n10.1-latest-win64-lgpl-10.1.zip");
    assert!(pick_btbn("x  ffmpeg-n9.0-latest-win64-lgpl-9.0.zip").is_none());

    assert_eq!(
        riedl_build(
            "https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip"
        ),
        Some(("1795207104".into(), "9.1".into()))
    );
    assert_eq!(riedl_build("https://x/download/latest/ffmpeg.zip"), None);

    assert_eq!(
        parse_version("ffmpeg version 9.1 Copyright", "ffmpeg"),
        Some(Some((9, 1)))
    );
    assert_eq!(
        parse_version("ffmpeg version n9.0.2-39-gabc", "ffmpeg"),
        Some(Some((9, 0)))
    );
    assert_eq!(
        parse_version("ffmpeg version 7 x", "ffmpeg"),
        Some(Some((7, 0)))
    );
    assert_eq!(
        parse_version("ffmpeg version N-129157-gabc", "ffmpeg"),
        Some(None)
    );
    assert_eq!(parse_version("ffprobe version 9.1", "ffmpeg"), None);

    let out =
        "Encoders:\n V..... = Video\n ------\n V....D h264_videotoolbox  VT\n A....D aac  AAC\n";
    assert_eq!(names(out), ["h264_videotoolbox", "aac"]);
}

/// Real network: this OS's latest build into a clean folder, checked, then the record and
/// `-version`. `cargo test -- --ignored real_ffmpeg --nocapture`. `VC_KEEP_FFMPEG=<dir>` keeps
/// the result in `<dir>` (an app data folder) for the real video tests.
#[test]
#[ignore]
fn real_ffmpeg() {
    let keep = std::env::var_os("VC_KEEP_FFMPEG").map(PathBuf::from);
    let tmp = tempfile::tempdir().unwrap();
    let data = keep.clone().unwrap_or_else(|| tmp.path().to_owned());
    let conn = Mutex::new(crate::shared::db::open_in_memory().unwrap());
    let cat =
        super::super::catalog(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")).unwrap();
    let c = cat
        .iter()
        .find(|c| c.kind == super::super::Kind::Ffmpeg)
        .unwrap();
    let t = std::time::Instant::now();
    let mut last = 0;
    install(&conn, &data, c, |done, total| {
        if done == total || done - last > 20 << 20 {
            last = done;
            println!("{done} / {total}");
        }
        true
    })
    .unwrap();
    let (ffmpeg, _) = programs(&conn, &data).unwrap();
    let conn = conn.lock().unwrap();
    println!(
        "installed {:?} sha256 {:?} in {:.1?}",
        repository::sha256(&conn, NAME).unwrap(),
        ffmpeg,
        t.elapsed()
    );
    println!(
        "{}",
        run(&ffmpeg, &["-hide_banner", "-version"])
            .unwrap()
            .lines()
            .next()
            .unwrap()
    );
}

/// G6 without rehashing on every launch: an unchanged size and modified time skips the hash,
/// an install recorded before stamps existed is hashed once and stamped.
#[cfg(unix)]
#[test]
fn same_stamp_skips_the_hash() {
    let (conn, data) = setup();
    let data = data.path();
    put_it(&conn, data, &release(good_zip())).unwrap();
    let stamp = || {
        repository::sha256_and_stamp(&conn.lock().unwrap(), NAME)
            .unwrap()
            .unwrap()
            .1
    };
    let first = stamp().expect("stamped at install");
    let (ffmpeg, _) = programs(&conn, data).unwrap();

    // Same length, same modified time, other bytes: ctime moved, so hashed and refused (F3).
    let m = fs::metadata(&ffmpeg).unwrap();
    let mut bytes = fs::read(&ffmpeg).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    fs::write(&ffmpeg, &bytes).unwrap();
    fs::File::options()
        .write(true)
        .open(&ffmpeg)
        .unwrap()
        .set_modified(m.modified().unwrap())
        .unwrap();
    assert!(programs(&conn, data).is_err());
    assert_eq!(stamp().as_deref(), Some(first.as_str()));
    bytes[last] ^= 1;
    fs::write(&ffmpeg, &bytes).unwrap();

    // Nothing changed since the last match in this launch: not hashed, stamp kept.
    programs(&conn, data).unwrap();
    let again = stamp().unwrap();
    programs(&conn, data).unwrap();
    assert_eq!(stamp().unwrap(), again);

    // A stamp from another launch: hashed once, then stamped with this launch.
    let other = format!("0{again}");
    conn.lock()
        .unwrap()
        .execute("UPDATE components SET stamp = ?1", [&other])
        .unwrap();
    programs(&conn, data).unwrap();
    assert_eq!(stamp().unwrap(), again);

    // No stamp (installed by an older app): hashed once, then stamped.
    conn.lock()
        .unwrap()
        .execute("UPDATE components SET stamp = NULL", [])
        .unwrap();
    programs(&conn, data).unwrap();
    assert!(stamp().is_some_and(|s| s != first));
}
