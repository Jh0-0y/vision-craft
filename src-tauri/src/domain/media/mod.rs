//! `vcmedia` protocol: the only way the webview reads workspace media (ADR-004 decision 20,
//! security opinion 4-1 supplement). Custom protocols bypass capabilities, so the checks here
//! are the access control.
//!
//! URL: `vcmedia://localhost/<session>/<image>` (Windows: `http://vcmedia.localhost/...`);
//! `…/<image>/thumb` is the display thumbnail.
//! No paths in URLs: Rust looks the image up in the open workspace DB on every request, and a
//! closed or switched workspace has a new session, so old URLs stop working.

pub(crate) mod repository;
pub mod thumbs;

use crate::app::state::AppState;
use crate::domain::workspace::{self, MEDIA_DIR, Slot};
use crate::shared::error::{AppError, AppResult};
use std::collections::VecDeque;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::http::{Method, Request, Response, StatusCode, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

pub const SCHEME: &str = "vcmedia";
/// Most bytes one Range response carries; keeps a 2 GB video from landing in memory.
const RANGE_CAP: u64 = 8 << 20;
/// Larger files without a Range header get only the first `RANGE_CAP` bytes (as 206).
/// Only `<img>` asks without a Range, so this is the largest image that shows; 32 at once ≤ 2 GB.
/// Image imports refuse bigger files so every stored image shows whole.
pub const FULL_CAP: u64 = 64 << 20;
const MAX_ACTIVE: usize = 32;
/// Requests queued for one of the `MAX_ACTIVE` slots (holding no thread); past this they get 503.
const MAX_WAITING: usize = 4096;

/// The app's own origin, for canvas pixel reads (`crossOrigin="anonymous"`). Never `*`.
#[cfg(debug_assertions)]
const APP_ORIGIN: &str = "http://localhost:1420";
#[cfg(all(not(debug_assertions), windows))]
const APP_ORIGIN: &str = "http://tauri.localhost";
#[cfg(all(not(debug_assertions), not(windows)))]
const APP_ORIGIN: &str = "tauri://localhost";

static SLOTS: Slots = Slots::new(MAX_ACTIVE, MAX_WAITING);

/// Called with `true` to serve, or `false` when refused.
type Job = Box<dyn FnOnce(bool) + Send>;

/// At most `active` requests read files at once; the rest queue (up to `waiting`) instead of
/// failing: a grid asks for hundreds of thumbnails at once, and a refused `<img>` shows as a
/// missing original (H2). Queued requests hold no thread, so the cap is reached, not the
/// blocking pool's thread limit (H3).
struct Slots {
    /// (running, queued)
    state: Mutex<(usize, VecDeque<Job>)>,
    active: usize,
    waiting: usize,
}

impl Slots {
    const fn new(active: usize, waiting: usize) -> Self {
        Self {
            state: Mutex::new((0, VecDeque::new())),
            active,
            waiting,
        }
    }

    /// Runs `job` on a blocking thread now or once a slot frees; refuses it when full.
    fn submit(&'static self, job: Job) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.0 < self.active {
            st.0 += 1;
            drop(st);
            tauri::async_runtime::spawn_blocking(move || self.run(job));
        } else if st.1.len() < self.waiting {
            st.1.push_back(job);
        } else {
            drop(st);
            job(false);
        }
    }

    /// Runs `job`, then queued jobs on the same thread until the queue is empty.
    fn run(&self, mut job: Job) {
        loop {
            // A panicking request drops its responder; the slot still moves on.
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| job(true)));
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            match st.1.pop_front() {
                Some(next) => job = next,
                None => {
                    st.0 -= 1;
                    return;
                }
            }
        }
    }
}

/// Handler for `register_asynchronous_uri_scheme_protocol`: file reads run off the UI thread.
pub fn protocol<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    req: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    SLOTS.submit(Box::new(move |ok| {
        responder.respond(if ok {
            respond(&app.state::<AppState>().workspace, &req)
        } else {
            empty(StatusCode::SERVICE_UNAVAILABLE)
        });
    }));
}

pub fn respond(slot: &Slot, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let head = match *req.method() {
        Method::GET => false,
        Method::HEAD => true,
        _ => {
            let mut res = empty(StatusCode::METHOD_NOT_ALLOWED);
            res.headers_mut()
                .insert(header::ALLOW, "GET, HEAD".parse().unwrap());
            return res;
        }
    };
    let range = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());
    match locate(slot, req.uri().path()).and_then(|(path, ctype)| serve(&path, ctype, range, head))
    {
        Ok(res) => res,
        Err(e) => {
            // Same answer for "no such image" and "refused": details go to the log only.
            log::warn!("vcmedia refused {}: {e}", req.uri().path());
            empty(StatusCode::NOT_FOUND)
        }
    }
}

/// Finds the file for `/<session>/<image>` (or `/<session>/<image>/thumb`) in the open workspace.
fn locate(slot: &Slot, url_path: &str) -> AppResult<(PathBuf, &'static str)> {
    let refused = || AppError::InvalidInput("not a media URL".into());
    let mut parts = url_path.strip_prefix('/').ok_or_else(refused)?.split('/');
    let (Some(session), Some(image), thumb) = (parts.next(), parts.next(), parts.next()) else {
        return Err(refused());
    };
    let thumb = match thumb {
        None => false,
        Some("thumb") => true,
        Some(_) => return Err(refused()),
    };
    if parts.next().is_some() || !is_id(session) || !is_id(image) {
        return Err(refused());
    }
    let (root, path, format, ctype) = workspace::with_conn(slot, |ws, conn| {
        if ws.session_id != session {
            return Err(refused());
        }
        let (file, format) = repository::image_file(conn, image)?.ok_or_else(refused)?;
        let ctype = content_type(&format).ok_or_else(refused)?;
        if !Path::new(&file).starts_with(MEDIA_DIR) {
            return Err(refused());
        }
        let path = workspace::resolve_inside(&ws.root, &file)?;
        Ok((ws.root.clone(), path, format, ctype))
    })?;
    if !thumb {
        return Ok((path, ctype));
    }
    // Made outside the DB lock: decoding a large image takes a while.
    Ok((thumbs::ensure(&root, image, &path, &format)?, "image/jpeg"))
}

/// IDs are UUID v4 in simple form; anything else (dots, slashes, `%`) is refused outright.
fn is_id(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Only formats checked at import. Never HTML, SVG or XML.
fn content_type(format: &str) -> Option<&'static str> {
    Some(match format {
        "jpeg" => "image/jpeg",
        "png" => "image/png",
        "bmp" => "image/bmp",
        "webp" => "image/webp",
        // Inference videos only: ffprobe-checked mp4 (`probe_videos`).
        "mp4" => "video/mp4",
        _ => return None,
    })
}

#[derive(Debug, PartialEq)]
enum Plan {
    Full,
    /// Inclusive byte range, already capped.
    Part(u64, u64),
    Unsatisfiable,
}

/// Single ranges only (`a-b`, `a-`, `-n`). Multiple or malformed ranges are ignored (full
/// response); out-of-bounds ones get 416. Every response is capped.
fn plan(range: Option<&str>, size: u64) -> Plan {
    let parsed = range.and_then(|r| {
        let spec = r.trim().strip_prefix("bytes=")?;
        if spec.contains(',') {
            return None;
        }
        let (a, b) = spec.split_once('-')?;
        let (a, b) = (a.trim(), b.trim());
        Some(if a.is_empty() {
            match b.parse::<u64>().ok()? {
                0 => Plan::Unsatisfiable,
                _ if size == 0 => Plan::Unsatisfiable,
                n => Plan::Part(size.saturating_sub(n), size - 1),
            }
        } else {
            let start = a.parse::<u64>().ok()?;
            let end = if b.is_empty() {
                u64::MAX
            } else {
                b.parse::<u64>().ok()?
            };
            if start > end || start >= size {
                Plan::Unsatisfiable
            } else {
                Plan::Part(start, end.min(size - 1))
            }
        })
    });
    match parsed.unwrap_or(Plan::Full) {
        Plan::Full if size > FULL_CAP => Plan::Part(0, RANGE_CAP - 1),
        Plan::Part(s, e) => Plan::Part(s, e.min(s.saturating_add(RANGE_CAP - 1))),
        p => p,
    }
}

fn serve(
    path: &Path,
    ctype: &'static str,
    range: Option<&str>,
    head: bool,
) -> AppResult<Response<Vec<u8>>> {
    let mut file = std::fs::File::open(path)?;
    check_same_file(path, &file)?;
    let size = file.metadata()?.len();
    let (status, start, len) = match plan(range, size) {
        Plan::Full => (StatusCode::OK, 0, size),
        Plan::Part(s, e) => (StatusCode::PARTIAL_CONTENT, s, e - s + 1),
        Plan::Unsatisfiable => {
            let mut res = empty(StatusCode::RANGE_NOT_SATISFIABLE);
            res.headers_mut().insert(
                header::CONTENT_RANGE,
                format!("bytes */{size}").parse().unwrap(),
            );
            return Ok(res);
        }
    };
    let mut body = Vec::new();
    if !head {
        file.seek(SeekFrom::Start(start))?;
        body.reserve_exact(len as usize);
        file.take(len).read_to_end(&mut body)?;
    }
    let mut res = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, ctype)
        .header(header::CONTENT_LENGTH, len)
        .header(header::ACCEPT_RANGES, "bytes");
    if status == StatusCode::PARTIAL_CONTENT {
        res = res.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{}/{size}", start + len - 1),
        );
    }
    Ok(with_common(res.body(body).unwrap()))
}

/// Guards the gap between the path check and the open: the opened handle must be the file
/// that was checked, not a symlink swapped in meanwhile.
#[cfg(unix)]
fn check_same_file(path: &Path, file: &std::fs::File) -> AppResult<()> {
    use std::os::unix::fs::MetadataExt;
    let (opened, checked) = (file.metadata()?, std::fs::symlink_metadata(path)?);
    if opened.dev() != checked.dev() || opened.ino() != checked.ino() || !opened.is_file() {
        return Err(AppError::InvalidInput(
            "media file changed during open".into(),
        ));
    }
    Ok(())
}

// shortcut: Windows only gets the pre-open symlink check; add a file-ID comparison
// (GetFileInformationByHandle) when Windows testing hardware is available.
#[cfg(not(unix))]
fn check_same_file(_path: &Path, file: &std::fs::File) -> AppResult<()> {
    if !file.metadata()?.is_file() {
        return Err(AppError::InvalidInput("not a file".into()));
    }
    Ok(())
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    let mut res = Response::new(Vec::new());
    *res.status_mut() = status;
    with_common(res)
}

fn with_common(mut res: Response<Vec<u8>>) -> Response<Vec<u8>> {
    let h = res.headers_mut();
    h.insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    h.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        APP_ORIGIN.parse().unwrap(),
    );
    // Session URLs must stop working after close, so the webview may not keep a copy.
    h.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::workspace::{Workspace, open_or_create};
    use std::sync::RwLock;

    const IMG: &str = "0123456789abcdef0123456789abcdef";
    const BYTES: &[u8] = b"\xff\xd8 fake jpeg \xff\xd9";

    fn add_image(ws: &Workspace, id: &str, file: &str, format: &str) {
        let conn = ws.conn.lock().unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO datasets (id, name, created_at) VALUES ('d', 'd', 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
               bytes, imported_at, source) VALUES (?1, 'd', ?2, 'a.jpg', ?3, 10, 10, 1, 0, 'file')",
            [id, file, format],
        )
        .unwrap();
    }

    /// A workspace with one JPEG at `media/d/<IMG>.jpg`.
    fn setup(dir: &Path) -> Slot {
        let ws = open_or_create(dir).unwrap();
        std::fs::create_dir_all(dir.join("media/d")).unwrap();
        std::fs::write(dir.join(format!("media/d/{IMG}.jpg")), BYTES).unwrap();
        add_image(&ws, IMG, &format!("media/d/{IMG}.jpg"), "jpeg");
        RwLock::new(Some(ws))
    }

    fn url(slot: &Slot, image: &str) -> String {
        let session = slot.read().unwrap().as_ref().unwrap().session_id.clone();
        format!("vcmedia://localhost/{session}/{image}")
    }

    fn get(slot: &Slot, uri: &str, range: Option<&str>) -> Response<Vec<u8>> {
        let mut req = Request::builder().uri(uri);
        if let Some(r) = range {
            req = req.header(header::RANGE, r);
        }
        respond(slot, &req.body(Vec::new()).unwrap())
    }

    #[test]
    fn serves_image_with_fixed_type() {
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let res = get(&slot, &url(&slot, IMG), None);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.body(), BYTES);
        let h = res.headers();
        assert_eq!(h[header::CONTENT_TYPE], "image/jpeg");
        assert_eq!(h[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(h[header::ACCESS_CONTROL_ALLOW_ORIGIN], APP_ORIGIN);

        let res = get(&slot, &url(&slot, IMG), Some("bytes=0-1"));
        assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(res.body(), &BYTES[..2]);
        assert_eq!(
            res.headers()[header::CONTENT_RANGE],
            format!("bytes 0-1/{}", BYTES.len())
        );
        let res = get(&slot, &url(&slot, IMG), Some("bytes=999-"));
        assert_eq!(res.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    }

    #[test]
    fn old_urls_fail_after_close_reopen_or_switch() {
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let old = url(&slot, IMG);

        *slot.write().unwrap() = None;
        assert_eq!(get(&slot, &old, None).status(), StatusCode::NOT_FOUND);

        *slot.write().unwrap() = Some(open_or_create(dir.path()).unwrap());
        assert_eq!(get(&slot, &old, None).status(), StatusCode::NOT_FOUND);
        let fresh = url(&slot, IMG);
        assert_eq!(get(&slot, &fresh, None).status(), StatusCode::OK);

        let other = tempfile::tempdir().unwrap();
        *slot.write().unwrap() = Some(open_or_create(other.path()).unwrap());
        assert_eq!(get(&slot, &fresh, None).status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn serves_thumbnail_as_jpeg() {
        use crate::domain::dataset::inspect::{Format, tests::encode};
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let id = "5".repeat(32);
        std::fs::write(
            dir.path().join(format!("media/d/{id}.png")),
            encode(Format::Png, 640, 480),
        )
        .unwrap();
        add_image(
            slot.read().unwrap().as_ref().unwrap(),
            &id,
            &format!("media/d/{id}.png"),
            "png",
        );
        let res = get(&slot, &format!("{}/thumb", url(&slot, &id)), None);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CONTENT_TYPE], "image/jpeg");
        let img = image::load_from_memory(res.body()).unwrap();
        assert_eq!((img.width(), img.height()), (320, 240));
        // A broken original gives 404, like any refused request.
        let res = get(&slot, &format!("{}/thumb", url(&slot, IMG)), None);
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn refuses_paths_and_malformed_ids() {
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let good = url(&slot, IMG);
        let base = good.trim_end_matches(IMG);
        for bad in [
            format!("{base}../{IMG}"),
            format!("{base}%2e%2e"),
            format!("{base}media%2Fd%2F{IMG}.jpg"),
            format!("{base}{}", IMG.to_uppercase()),
            format!("{good}/thumbs"),
            format!("{good}/thumb/x"),
            format!("{base}/etc/passwd"),
            "vcmedia://localhost/etc/passwd".into(),
            "vcmedia://localhost/".into(),
        ] {
            assert_eq!(
                get(&slot, &bad, None).status(),
                StatusCode::NOT_FOUND,
                "{bad}"
            );
        }
    }

    #[test]
    fn refuses_rows_pointing_outside_media_or_unknown_formats() {
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let guard = slot.read().unwrap();
        let ws = guard.as_ref().unwrap();
        let ids = [
            "1".repeat(32),
            "2".repeat(32),
            "3".repeat(32),
            "4".repeat(32),
        ];
        add_image(ws, &ids[0], "visioncraft.db", "jpeg");
        add_image(ws, &ids[1], "media/../visioncraft.db", "jpeg");
        add_image(ws, &ids[2], "/etc/hosts", "jpeg");
        add_image(ws, &ids[3], &format!("media/d/{IMG}.jpg"), "svg");
        drop(guard);
        for id in &ids {
            assert_eq!(
                get(&slot, &url(&slot, id), None).status(),
                StatusCode::NOT_FOUND
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_inside_media() {
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("id_ed25519"), b"secret").unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("id_ed25519"),
            dir.path().join("media/d/link.jpg"),
        )
        .unwrap();
        let id = "5".repeat(32);
        add_image(
            slot.read().unwrap().as_ref().unwrap(),
            &id,
            "media/d/link.jpg",
            "jpeg",
        );
        assert_eq!(
            get(&slot, &url(&slot, &id), None).status(),
            StatusCode::NOT_FOUND
        );
    }

    #[test]
    fn only_get_and_head() {
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let req = |m: Method| {
            respond(
                &slot,
                &Request::builder()
                    .method(m)
                    .uri(url(&slot, IMG))
                    .body(Vec::new())
                    .unwrap(),
            )
        };
        let head = req(Method::HEAD);
        assert_eq!(head.status(), StatusCode::OK);
        assert!(head.body().is_empty());
        assert_eq!(
            head.headers()[header::CONTENT_LENGTH],
            BYTES.len().to_string()
        );
        for m in [Method::POST, Method::PUT, Method::DELETE, Method::OPTIONS] {
            assert_eq!(req(m).status(), StatusCode::METHOD_NOT_ALLOWED);
        }
    }

    #[test]
    fn range_plans() {
        use Plan::*;
        let p = |r: &str, size| plan(Some(r), size);
        assert_eq!(plan(None, 100), Full);
        assert_eq!(p("bytes=10-19", 100), Part(10, 19));
        assert_eq!(p("bytes=90-", 100), Part(90, 99));
        assert_eq!(p("bytes=-10", 100), Part(90, 99));
        assert_eq!(p("bytes=-500", 100), Part(0, 99));
        assert_eq!(p("bytes=50-999", 100), Part(50, 99));
        // Multiple or malformed: ignored.
        for r in [
            "bytes=0-1,5-6",
            "bytes=abc",
            "items=0-1",
            "bytes=-",
            "bytes=99999999999999999999-",
        ] {
            assert_eq!(p(r, 100), Full, "{r}");
        }
        // Out of bounds.
        for r in ["bytes=100-", "bytes=20-10", "bytes=-0"] {
            assert_eq!(p(r, 100), Unsatisfiable, "{r}");
        }
        assert_eq!(p("bytes=-5", 0), Unsatisfiable);
        assert_eq!(p("bytes=0-", 0), Unsatisfiable);
    }

    #[test]
    fn responses_are_capped() {
        let big: u64 = 2 << 30;
        let p = |r: Option<&str>| plan(r, big);
        assert_eq!(p(Some("bytes=0-")), Plan::Part(0, RANGE_CAP - 1));
        assert_eq!(
            p(Some("bytes=-1073741824")),
            Plan::Part(big - (1 << 30), big - (1 << 30) + RANGE_CAP - 1)
        );
        assert_eq!(p(Some("bytes=18446744073709551614-")), Plan::Unsatisfiable);
        assert_eq!(p(None), Plan::Part(0, RANGE_CAP - 1));
        assert_eq!(plan(None, FULL_CAP), Plan::Full);
    }

    #[test]
    fn full_cap_is_64_mib() {
        assert_eq!(FULL_CAP, 64 << 20);
        assert_eq!(plan(None, FULL_CAP - 1), Plan::Full);
        assert_eq!(plan(None, FULL_CAP + 1), Plan::Part(0, RANGE_CAP - 1));
    }

    #[test]
    fn image_at_cap_is_served_whole_through_the_protocol() {
        let dir = tempfile::tempdir().unwrap();
        let slot = setup(dir.path());
        let path = dir.path().join(format!("media/d/{IMG}.jpg"));
        let file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
        file.set_len(FULL_CAP).unwrap();
        let res = get(&slot, &url(&slot, IMG), None);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.body().len() as u64, FULL_CAP);
        assert_eq!(&res.body()[..BYTES.len()], BYTES);

        file.set_len(FULL_CAP + 1).unwrap();
        let res = get(&slot, &url(&slot, IMG), None);
        assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(res.body().len() as u64, RANGE_CAP);
        assert_eq!(
            res.headers()[header::CONTENT_RANGE],
            format!("bytes 0-{}/{}", RANGE_CAP - 1, FULL_CAP + 1)
        );
    }

    /// A grid asks for hundreds of thumbnails at once: past the active cap they queue instead
    /// of being refused (a refused `<img>` shows as a missing original, H2), every queued one
    /// runs, and only past the queue cap is one refused.
    #[test]
    fn requests_past_the_cap_queue_and_all_run() {
        static S: Slots = Slots::new(2, 100);
        let (release, gate) = std::sync::mpsc::channel::<()>();
        let gate = std::sync::Arc::new(Mutex::new(gate));
        for _ in 0..2 {
            let gate = gate.clone();
            S.submit(Box::new(move |_| gate.lock().unwrap().recv().unwrap()));
        }
        let (done, finished) = std::sync::mpsc::channel();
        for i in 0..100 {
            let done = done.clone();
            S.submit(Box::new(move |ok| done.send((i, ok)).unwrap()));
        }
        S.submit(Box::new(move |ok| done.send((100, ok)).unwrap()));
        assert_eq!(finished.try_recv(), Ok((100, false)), "past the queue cap");
        assert!(
            finished.try_recv().is_err(),
            "queued ones wait while both run"
        );
        release.send(()).unwrap();
        release.send(()).unwrap();
        let mut got: Vec<(i32, bool)> = (0..100)
            .map(|_| {
                finished
                    .recv_timeout(std::time::Duration::from_secs(10))
                    .unwrap()
            })
            .collect();
        got.sort_unstable();
        assert_eq!(got, (0..100).map(|i| (i, true)).collect::<Vec<_>>());
    }
}
