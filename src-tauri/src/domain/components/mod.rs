//! Files the app downloads itself: start weights and the Ultralytics fonts (ADR-002 decisions 6, 7, 21),
//! and the place of our ffmpeg (`components/ffmpeg/`, used when its two programs are there).
//!
//! A file downloads to `<file>.part`, resumes with `Range`, and moves into place only when
//! its size and sha256 match `resources/components.json` (security review fix 4).

pub mod commands;
mod model;
mod repository;

pub use model::{Component, Installed, Kind, Progress, State};

use crate::shared::error::{AppError, AppResult};
use reqwest::StatusCode;
use reqwest::blocking::Client;
use reqwest::header::{CONTENT_RANGE, RANGE};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub fn catalog(resources: &Path) -> AppResult<Vec<Component>> {
    let json = fs::read_to_string(resources.join("components.json"))?;
    serde_json::from_str(&json).map_err(|e| AppError::InvalidInput(e.to_string()))
}

/// `YOLO_CONFIG_DIR/Ultralytics`: settings.json and the fonts (ADR-002 decisions 21, 22).
pub fn ultralytics_dir(data: &Path) -> PathBuf {
    data.join("yolo-config").join("Ultralytics")
}

pub fn dest(data: &Path, c: &Component) -> PathBuf {
    match c.kind {
        Kind::Weight => data.join("components").join("weights").join(&c.filename),
        Kind::Font => ultralytics_dir(data).join(&c.filename),
        Kind::Ffmpeg => data.join("components").join("ffmpeg"),
    }
}

/// `dest/<name>` with the OS's program suffix.
fn exe(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
}

fn has_executables(data: &Path, c: &Component) -> bool {
    !c.executables.is_empty()
        && c.executables
            .iter()
            .all(|n| exe(&dest(data, c), n).is_file())
}

/// Our `ffmpeg` and `ffprobe` (`components/ffmpeg/`); `FFMPEG_MISSING` unless both are there.
pub fn ffmpeg(data: &Path) -> AppResult<(PathBuf, PathBuf)> {
    let dir = data.join("components").join("ffmpeg");
    let (ffmpeg, ffprobe) = (exe(&dir, "ffmpeg"), exe(&dir, "ffprobe"));
    if ffmpeg.is_file() && ffprobe.is_file() {
        Ok((ffmpeg, ffprobe))
    } else {
        Err(AppError::FfmpegMissing)
    }
}

fn part_path(dest: &Path) -> PathBuf {
    let mut name = dest.file_name().unwrap_or_default().to_os_string();
    name.push(".part");
    dest.with_file_name(name)
}

pub fn states(conn: &Connection, data: &Path, catalog: &[Component]) -> AppResult<Vec<State>> {
    catalog
        .iter()
        .map(|c| {
            let dest = dest(data, c);
            let size = |p: &Path| fs::metadata(p).map(|m| m.len()).ok();
            let (installed, have) = if has_executables(data, c) {
                (Installed::Yes, c.bytes)
            } else if c.url.is_none() {
                (Installed::Unavailable, 0)
            } else if repository::sha256(conn, &c.name)?.as_deref() == Some(c.sha256.as_str())
                && size(&dest) == Some(c.bytes)
            {
                (Installed::Yes, c.bytes)
            } else if let Some(n) = size(&part_path(&dest)).filter(|n| *n > 0) {
                (Installed::Partial, n)
            } else {
                (Installed::No, 0)
            };
            Ok(State {
                name: c.name.clone(),
                kind: c.kind,
                bytes: c.bytes,
                installed,
                have,
            })
        })
        .collect()
}

/// `need` more bytes must fit in `free`.
pub fn check_space(free: u64, need: u64) -> AppResult<()> {
    if free < need {
        Err(AppError::NoSpace { need, free })
    } else {
        Ok(())
    }
}

/// Free bytes for an unprivileged user on the volume holding `dir`.
pub fn free_space(dir: &Path) -> AppResult<u64> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let c = std::ffi::CString::new(dir.as_os_str().as_bytes())
            .map_err(|e| AppError::InvalidInput(e.to_string()))?;
        let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(c.as_ptr(), &mut st) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        #[allow(clippy::unnecessary_cast)] // field widths differ by platform
        Ok(st.f_bavail as u64 * st.f_frsize as u64)
    }
    #[cfg(windows)]
    {
        // shortcut: unverified on Windows (no machine); check on the first Windows run.
        use std::os::windows::ffi::OsStrExt;
        let wide: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
        let mut free = 0u64;
        let ok = unsafe {
            windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(free)
    }
}

pub fn client() -> AppResult<Client> {
    // reqwest is built without a TLS provider; ring is the one the updater already ships.
    // Err means another caller installed it first, which is fine.
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder()
        // Blocking client: this bounds each read, not the whole body, so a stall fails
        // but a 118 MB weight on a slow line does not.
        .timeout(Duration::from_secs(60))
        .connect_timeout(Duration::from_secs(30))
        .build()
        .map_err(net)
}

fn net(e: impl std::fmt::Display) -> AppError {
    AppError::Network(e.to_string())
}

/// Downloads `url` to `dest`, resuming a `.part` left by an earlier try.
/// `progress` gets the bytes on disk so far. A wrong size or sha256 deletes the `.part`.
pub fn fetch(
    client: &Client,
    url: &str,
    bytes: u64,
    sha256: &str,
    dest: &Path,
    mut progress: impl FnMut(u64),
) -> AppResult<()> {
    let part = part_path(dest);
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if have > bytes {
        fs::remove_file(&part)?;
        have = 0;
    }
    if have < bytes {
        let mut req = client.get(url);
        if have > 0 {
            req = req.header(RANGE, format!("bytes={have}-"));
        }
        let mut resp = req.send().map_err(net)?;
        let resumed = resp.status() == StatusCode::PARTIAL_CONTENT
            && have > 0
            && resp
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.starts_with(&format!("bytes {have}-")));
        let mut file = if resumed {
            OpenOptions::new().append(true).open(&part)?
        } else if resp.status() == StatusCode::OK {
            have = 0; // the server ignored Range: start over
            File::create(&part)?
        } else {
            return Err(AppError::Network(format!("HTTP {}", resp.status())));
        };
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            // A dropped connection leaves the `.part` for the next try to resume.
            let n = resp.read(&mut buf).map_err(net)?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n])?;
            have += n as u64;
            if have > bytes {
                break;
            }
            progress(have);
        }
        file.sync_all()?;
    }
    if have != bytes || sha256_file(&part)? != sha256 {
        fs::remove_file(&part)?;
        return Err(AppError::Checksum);
    }
    fs::rename(&part, dest)?;
    Ok(())
}

fn sha256_file(path: &Path) -> AppResult<String> {
    let mut f = File::open(path)?;
    let mut h = Sha256::new();
    std::io::copy(&mut f, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}

/// Downloads `c` and records it. Checks free space for what is left first.
pub fn install(
    conn: &std::sync::Mutex<Connection>,
    data: &Path,
    c: &Component,
    progress: impl FnMut(u64),
) -> AppResult<()> {
    let url = c
        .url
        .as_deref()
        .ok_or_else(|| AppError::InvalidInput("not available".into()))?;
    let dest = dest(data, c);
    let have = fs::metadata(part_path(&dest)).map(|m| m.len()).unwrap_or(0);
    check_space(
        free_space(dest.parent().unwrap_or(data))?,
        c.bytes.saturating_sub(have),
    )?;
    fetch(&client()?, url, c.bytes, &c.sha256, &dest, progress)?;
    let now = crate::domain::dataset::now_ms();
    repository::record(
        &conn.lock().unwrap(),
        &c.name,
        &c.version,
        c.bytes,
        &c.sha256,
        now,
    )
}

/// Deletes the file (a program folder too), any `.part`, and the record.
pub fn remove(conn: &Connection, data: &Path, c: &Component) -> AppResult<()> {
    let dest = dest(data, c);
    if dest.is_dir() {
        fs::remove_dir_all(&dest)?;
    }
    for p in [part_path(&dest), dest] {
        match fs::remove_file(&p) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
    }
    repository::forget(conn, &c.name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Copy)]
    enum Mode {
        /// Serves Range requests properly.
        Good,
        /// The first response stops after `n` bytes and closes the connection.
        CutAt(usize),
        /// Answers every request with 200 and the whole body.
        IgnoreRange,
    }

    /// A one-file HTTP server on 127.0.0.1. Returns its URL and the `Range` headers it saw.
    fn serve(body: Vec<u8>, mode: Mode) -> (String, Arc<Mutex<Vec<Option<String>>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/f", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(vec![]));
        let log = seen.clone();
        std::thread::spawn(move || {
            for (i, conn) in listener.incoming().enumerate() {
                let mut conn = conn.unwrap();
                let mut range = None;
                let mut r = BufReader::new(conn.try_clone().unwrap());
                loop {
                    let mut line = String::new();
                    r.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    if let Some(v) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                        range = Some(v.trim().trim_end_matches('-').to_owned());
                    }
                }
                log.lock().unwrap().push(range.clone());
                let from: usize = match (mode, &range) {
                    (Mode::IgnoreRange, _) | (_, None) => 0,
                    (_, Some(n)) => n.parse().unwrap(),
                };
                let rest = &body[from..];
                let head = if from > 0 {
                    format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {from}-{}/{}\r\nConnection: close\r\n\r\n",
                        rest.len(),
                        body.len() - 1,
                        body.len()
                    )
                } else {
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        rest.len()
                    )
                };
                let _ = conn.write_all(head.as_bytes());
                let send = match mode {
                    Mode::CutAt(n) if i == 0 => &rest[..n],
                    _ => rest,
                };
                let _ = conn.write_all(send);
            }
        });
        (url, seen)
    }

    fn body() -> (Vec<u8>, String) {
        let body: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let sha = format!("{:x}", Sha256::digest(&body));
        (body, sha)
    }

    #[test]
    fn downloads_and_moves_into_place() {
        let (body, sha) = body();
        let (url, _) = serve(body.clone(), Mode::Good);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("w/yolo26n.pt");
        let mut last = 0;
        fetch(
            &client().unwrap(),
            &url,
            body.len() as u64,
            &sha,
            &dest,
            |n| last = n,
        )
        .unwrap();
        assert_eq!(fs::read(&dest).unwrap(), body);
        assert_eq!(last, body.len() as u64);
        assert!(!part_path(&dest).exists());
    }

    #[test]
    fn wrong_checksum_leaves_nothing() {
        let (body, _) = body();
        let (url, _) = serve(body.clone(), Mode::Good);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("x.pt");
        let err = fetch(
            &client().unwrap(),
            &url,
            body.len() as u64,
            &"0".repeat(64),
            &dest,
            |_| {},
        );
        assert!(matches!(err, Err(AppError::Checksum)), "{err:?}");
        assert!(!dest.exists());
        assert!(!part_path(&dest).exists());
    }

    #[test]
    fn wrong_size_leaves_nothing() {
        let (body, sha) = body();
        let (url, _) = serve(body.clone(), Mode::Good);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("x.pt");
        let err = fetch(
            &client().unwrap(),
            &url,
            body.len() as u64 - 1,
            &sha,
            &dest,
            |_| {},
        );
        assert!(matches!(err, Err(AppError::Checksum)), "{err:?}");
        assert!(!dest.exists() && !part_path(&dest).exists());
    }

    #[test]
    fn cut_download_resumes_from_part() {
        let (body, sha) = body();
        let (url, seen) = serve(body.clone(), Mode::CutAt(100_000));
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("x.pt");
        let c = client().unwrap();
        let first = fetch(&c, &url, body.len() as u64, &sha, &dest, |_| {});
        assert!(first.is_err());
        let n = fs::metadata(part_path(&dest)).unwrap().len();
        assert!(n > 0, "nothing kept");
        fetch(&c, &url, body.len() as u64, &sha, &dest, |_| {}).unwrap();
        assert_eq!(
            seen.lock().unwrap()[1].as_deref(),
            Some(n.to_string().as_str())
        );
        assert_eq!(fs::read(&dest).unwrap(), body);
    }

    #[test]
    fn server_ignoring_range_starts_over() {
        let (body, sha) = body();
        let (url, seen) = serve(body.clone(), Mode::IgnoreRange);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("x.pt");
        fs::write(part_path(&dest), &body[..5000]).unwrap();
        fetch(
            &client().unwrap(),
            &url,
            body.len() as u64,
            &sha,
            &dest,
            |_| {},
        )
        .unwrap();
        assert_eq!(seen.lock().unwrap()[0].as_deref(), Some("5000"));
        assert_eq!(fs::read(&dest).unwrap(), body);
    }

    #[test]
    fn space_check() {
        assert!(check_space(100, 100).is_ok());
        assert!(matches!(
            check_space(99, 100),
            Err(AppError::NoSpace {
                need: 100,
                free: 99
            })
        ));
        assert!(free_space(&std::env::temp_dir()).unwrap() > 0);
    }

    #[test]
    fn bundled_catalog_is_pinned() {
        let c = catalog(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")).unwrap();
        assert_eq!(c.iter().filter(|c| c.kind == Kind::Weight).count(), 5);
        assert_eq!(c.iter().filter(|c| c.kind == Kind::Font).count(), 2);
        for c in c.iter().filter(|c| c.url.is_some()) {
            assert!(
                c.url
                    .as_deref()
                    .unwrap()
                    .starts_with("https://github.com/ultralytics/assets/")
            );
            assert_eq!(c.sha256.len(), 64, "{}", c.name);
            assert!(c.bytes > 0);
        }
        let ffmpeg = c.iter().find(|c| c.kind == Kind::Ffmpeg).unwrap();
        assert!(ffmpeg.url.is_none());
        assert_eq!(ffmpeg.executables, ["ffmpeg", "ffprobe"]);
        assert!(ffmpeg.platforms.values().all(|d| d.url.is_none()));
    }

    #[test]
    fn ffmpeg_is_there_when_both_programs_are() {
        let conn = crate::shared::db::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let cat = catalog(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")).unwrap();
        let c = cat.iter().find(|c| c.kind == Kind::Ffmpeg).unwrap().clone();
        let state = || states(&conn, dir.path(), std::slice::from_ref(&c)).unwrap()[0].installed;
        assert!(matches!(ffmpeg(dir.path()), Err(AppError::FfmpegMissing)));
        assert_eq!(state(), Installed::Unavailable);
        let d = dest(dir.path(), &c);
        fs::create_dir_all(&d).unwrap();
        fs::write(exe(&d, "ffmpeg"), "").unwrap();
        assert!(matches!(ffmpeg(dir.path()), Err(AppError::FfmpegMissing)));
        fs::write(exe(&d, "ffprobe"), "").unwrap();
        assert_eq!(ffmpeg(dir.path()).unwrap().1, exe(&d, "ffprobe"));
        assert_eq!(state(), Installed::Yes);
        remove(&conn, dir.path(), &c).unwrap();
        assert!(!d.exists());
    }

    #[test]
    fn states_and_remove() {
        let conn = crate::shared::db::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let comp = |name: &str, url: Option<&str>| Component {
            name: name.into(),
            kind: Kind::Weight,
            filename: format!("{name}.pt"),
            url: url.map(Into::into),
            version: "v1".into(),
            bytes: 3,
            sha256: "abc".into(),
            executables: vec![],
            platforms: Default::default(),
        };
        let cat = [
            comp("a", Some("u")),
            comp("b", Some("u")),
            comp("c", Some("u")),
            comp("f", None),
        ];
        fs::create_dir_all(dest(dir.path(), &cat[0]).parent().unwrap()).unwrap();
        fs::write(dest(dir.path(), &cat[0]), "xyz").unwrap();
        repository::record(&conn, "a", "v1", 3, "abc", 0).unwrap();
        fs::write(part_path(&dest(dir.path(), &cat[1])), "x").unwrap();
        let got: Vec<_> = states(&conn, dir.path(), &cat)
            .unwrap()
            .iter()
            .map(|s| (s.installed, s.have))
            .collect();
        assert_eq!(
            got,
            [
                (Installed::Yes, 3),
                (Installed::Partial, 1),
                (Installed::No, 0),
                (Installed::Unavailable, 0)
            ]
        );
        remove(&conn, dir.path(), &cat[0]).unwrap();
        remove(&conn, dir.path(), &cat[1]).unwrap();
        remove(&conn, dir.path(), &cat[2]).unwrap(); // nothing there: fine
        assert!(
            fs::read_dir(dest(dir.path(), &cat[0]).parent().unwrap())
                .unwrap()
                .next()
                .is_none()
        );
        assert_eq!(
            states(&conn, dir.path(), &cat).unwrap()[0].installed,
            Installed::No
        );
    }

    /// Real network: every offered component from its pinned URL into a clean folder, then
    /// delete. `cargo test -- --ignored real_components --nocapture` (about 265 MB).
    #[test]
    #[ignore]
    fn real_components() {
        let conn = std::sync::Mutex::new(crate::shared::db::open_in_memory().unwrap());
        let dir = tempfile::tempdir().unwrap();
        let cat = catalog(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")).unwrap();
        for c in cat.iter().filter(|c| c.url.is_some()) {
            let t = std::time::Instant::now();
            install(&conn, dir.path(), c, |_| {}).unwrap();
            let got = sha256_file(&dest(dir.path(), c)).unwrap();
            println!(
                "{} {} bytes sha256 {got} in {:.1?}",
                c.filename,
                c.bytes,
                t.elapsed()
            );
            assert_eq!(got, c.sha256);
        }
        let conn = conn.into_inner().unwrap();
        assert!(
            states(&conn, dir.path(), &cat)
                .unwrap()
                .iter()
                .all(|s| s.installed != Installed::No)
        );
        for c in &cat {
            remove(&conn, dir.path(), c).unwrap();
        }
        let left: Vec<_> = walk(dir.path());
        assert!(left.is_empty(), "{left:?}");
    }

    fn walk(dir: &Path) -> Vec<PathBuf> {
        fs::read_dir(dir)
            .unwrap()
            .flat_map(|e| {
                let p = e.unwrap().path();
                if p.is_dir() { walk(&p) } else { vec![p] }
            })
            .collect()
    }
}
