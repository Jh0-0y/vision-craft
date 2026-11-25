//! Our ffmpeg and ffprobe: the latest build for this OS from the source in `components.json`
//! (owner decision 2026-11-24), checked against the source's sha256, unpacked with the OS
//! `tar`, run once (`-version`, encoders, decoders) and only then moved into
//! `components/ffmpeg/`. Before each use both programs must still match the sha256 recorded at
//! install (security review G6).

use super::model::Source;
use super::{Component, check_space, client, exe, fetch, free_space, net, repository, sha256_file};
use crate::domain::video::probe::{Ran, spawn_read};
use crate::shared::error::{AppError, AppResult};
use reqwest::blocking::Client;
use reqwest::header::{CONTENT_LENGTH, LOCATION};
use rusqlite::Connection;
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, SystemTime};

const NAME: &str = "ffmpeg";
/// Martin Riedl's Developer ID team; a build signed by anyone else is not installed.
const RIEDL_TEAM: &str = "KU3N25YGLU";
const PROGRAMS: [&str; 2] = ["ffmpeg", "ffprobe"];
/// `-fps_mode` (the conversion) needs 5.1.
const MIN_VERSION: (u32, u32) = (5, 1);
/// Decoders for `probe::CODECS`; AV1 has several names.
const DECODERS: [&[&str]; 4] = [
    &["h264"],
    &["hevc"],
    &["vp9"],
    &["av1", "libdav1d", "libaom-av1"],
];

/// One zip of a release and where each program is inside it.
#[derive(Debug, Clone)]
pub struct Archive {
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
    /// `(path in the zip, program)`.
    pub members: Vec<(String, &'static str)>,
}

#[derive(Debug, Clone)]
pub struct Release {
    pub version: String,
    pub archives: Vec<Archive>,
    /// macOS: the Developer ID team that must have signed both programs (security review F1).
    pub team: Option<&'static str>,
}

pub fn dir(data: &Path) -> PathBuf {
    data.join("components").join("ffmpeg")
}

/// Zips being fetched (`<sha256>.zip` and its `.part`).
pub fn dl_dir(data: &Path) -> PathBuf {
    data.join("components").join("ffmpeg-download")
}

fn staging(data: &Path) -> PathBuf {
    data.join("components").join("ffmpeg.new")
}

/// Bytes already fetched toward the next install.
pub fn fetched(data: &Path) -> u64 {
    fs::read_dir(dl_dir(data))
        .map(|d| {
            d.flatten()
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum()
        })
        .unwrap_or(0)
}

fn broken(why: impl Into<String>) -> AppError {
    AppError::FfmpegBroken(why.into())
}

/// Both programs, each a plain file whose sha256 is the one recorded at install. Programs whose
/// size and times still match the stamp written when they last matched in this launch are not
/// hashed again; hashing runs without holding the app DB lock.
pub fn programs(db: &Mutex<Connection>, data: &Path) -> AppResult<(PathBuf, PathBuf)> {
    let (recorded, stamp) =
        repository::sha256_and_stamp(&db.lock().unwrap(), NAME)?.ok_or(AppError::FfmpegMissing)?;
    let shas: Vec<&str> = recorded.split(' ').collect();
    if shas.len() != PROGRAMS.len() {
        return Err(AppError::FfmpegMissing);
    }
    let dir = dir(data);
    let paths: Vec<PathBuf> = PROGRAMS.iter().map(|p| exe(&dir, p)).collect();
    let now = stamp_of(&paths)?;
    if stamp.as_deref() != Some(now.as_str()) {
        for (path, sha) in paths.iter().zip(shas) {
            if sha256_file(path)? != sha {
                log::warn!("{} does not match its install record", path.display());
                return Err(AppError::FfmpegMissing);
            }
        }
        repository::set_stamp(&db.lock().unwrap(), NAME, &recorded, &now)?;
    }
    let [ffmpeg, ffprobe]: [PathBuf; 2] = paths.try_into().expect("two programs");
    Ok((ffmpeg, ffprobe))
}

/// `<launch> <len>:<modified ns>[:<ctime ns>] …`. A changed size or time, or another launch of
/// the app, means hash again: the stamp only saves hashing while the app stays open (F3). Unix
/// adds ctime, which a user cannot set back.
fn stamp_of(paths: &[PathBuf]) -> AppResult<String> {
    static LAUNCH: std::sync::OnceLock<u128> = std::sync::OnceLock::new();
    let launch = LAUNCH.get_or_init(|| {
        SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    });
    let mut out = vec![launch.to_string()];
    for path in paths {
        let m = fs::symlink_metadata(path).map_err(|_| AppError::FfmpegMissing)?;
        if !m.file_type().is_file() {
            return Err(AppError::FfmpegMissing);
        }
        let ns = m
            .modified()?
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        #[cfg(unix)]
        let ns = {
            use std::os::unix::fs::MetadataExt;
            format!(
                "{ns}:{}",
                i128::from(m.ctime()) * 1_000_000_000 + i128::from(m.ctime_nsec())
            )
        };
        out.push(format!("{}:{ns}", m.len()));
    }
    Ok(out.join(" "))
}

/// Finds this OS's latest release, then [`put`]s it. `progress(done, total)` in bytes.
pub fn install(
    conn: &Mutex<Connection>,
    data: &Path,
    c: &Component,
    progress: impl FnMut(u64, u64) -> bool,
) -> AppResult<()> {
    let source = c
        .source()
        .ok_or_else(|| AppError::InvalidInput("not available".into()))?;
    let client = client()?;
    let release = match source {
        Source::Riedl { base } => riedl(&client, base)?,
        Source::Btbn { base } => btbn(&client, base)?,
    };
    log::info!("ffmpeg: installing {}", release.version);
    put(conn, data, &client, &release, progress)
}

fn get_text(client: &Client, url: &str) -> AppResult<String> {
    let resp = client.get(url).send().map_err(net)?;
    if !resp.status().is_success() {
        return Err(AppError::Network(format!("HTTP {} {url}", resp.status())));
    }
    resp.text().map_err(net)
}

fn size(client: &Client, url: &str) -> AppResult<u64> {
    let resp = client.head(url).send().map_err(net)?;
    if !resp.status().is_success() {
        return Err(AppError::Network(format!("HTTP {} {url}", resp.status())));
    }
    resp.headers()
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .filter(|n| *n > 0)
        .ok_or_else(|| AppError::Network(format!("no size for {url}")))
}

fn is_sha(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// `<base>{ffmpeg,ffprobe}.zip` redirect to `…/<build>_<version>/<name>.zip`; the sha256 is in
/// `<that url>.sha256`. Both must come from the same build.
fn riedl(client: &Client, base: &str) -> AppResult<Release> {
    let no_follow = Client::builder()
        .https_only(!cfg!(test))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(net)?;
    let mut archives = vec![];
    let mut builds = vec![];
    for p in PROGRAMS {
        let start = format!("{base}{p}.zip");
        let resp = no_follow.get(&start).send().map_err(net)?;
        let loc = resp
            .headers()
            .get(LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| AppError::Network(format!("HTTP {} {start}", resp.status())))?;
        let url = resp.url().join(loc).map_err(net)?;
        if !cfg!(test) && !super::allowed(&url) {
            return Err(AppError::Network(format!("unexpected build address {url}")));
        }
        let url = url.to_string();
        let build = riedl_build(&url)
            .ok_or_else(|| AppError::Network(format!("unexpected build address {url}")))?;
        let text = get_text(client, &format!("{url}.sha256"))?;
        let sha = text
            .split_whitespace()
            .next()
            .filter(|s| is_sha(s))
            .ok_or_else(|| AppError::Network(format!("no sha256 for {url}")))?
            .to_owned();
        archives.push(Archive {
            bytes: size(client, &url)?,
            url,
            sha256: sha,
            members: vec![(p.to_owned(), p)],
        });
        builds.push(build);
    }
    if builds[0] != builds[1] {
        return Err(AppError::Network(format!(
            "ffmpeg and ffprobe builds differ: {builds:?}"
        )));
    }
    Ok(Release {
        version: builds[0].1.clone(),
        archives,
        team: Some(RIEDL_TEAM),
    })
}

/// `…/1795207104_9.1/ffmpeg.zip` → `("1795207104", "9.1")`.
fn riedl_build(url: &str) -> Option<(String, String)> {
    let dir = url.rsplit('/').nth(1)?;
    let (id, version) = dir.split_once('_')?;
    (!id.is_empty() && !version.is_empty()).then(|| (id.to_owned(), version.to_owned()))
}

/// The newest `ffmpeg-n<V>-latest-win64-lgpl-<V>.zip` in `<base>checksums.sha256`.
fn btbn(client: &Client, base: &str) -> AppResult<Release> {
    let sums = get_text(client, &format!("{base}checksums.sha256"))?;
    let (version, sha256, name) = pick_btbn(&sums)
        .ok_or_else(|| AppError::Network("no win64-lgpl release build listed".into()))?;
    let url = format!("{base}{name}");
    let stem = name.trim_end_matches(".zip");
    Ok(Release {
        version,
        archives: vec![Archive {
            bytes: size(client, &url)?,
            url,
            sha256,
            members: vec![
                (format!("{stem}/bin/ffmpeg.exe"), "ffmpeg"),
                (format!("{stem}/bin/ffprobe.exe"), "ffprobe"),
            ],
        }],
        // Windows: the source's sha256 only (PM 13:06).
        team: None,
    })
}

/// `(version, sha256, file name)` of the newest release-branch static LGPL build.
fn pick_btbn(sums: &str) -> Option<(String, String, String)> {
    sums.lines()
        .filter_map(|line| {
            let (sha, name) = line.split_once(char::is_whitespace)?;
            let name = name.trim();
            let rest = name.strip_prefix("ffmpeg-n")?.strip_suffix(".zip")?;
            let (v, tail) = rest.split_once("-latest-win64-lgpl-")?;
            if tail != v || !is_sha(sha) {
                return None;
            }
            let key: Vec<u32> = v
                .split('.')
                .map(|x| x.parse().ok())
                .collect::<Option<_>>()?;
            Some((key, (v.to_owned(), sha.to_owned(), name.to_owned())))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, r)| r)
}

/// Fetches, unpacks, runs and moves `release` into `components/ffmpeg/`, replacing what was
/// there only when the new one works. Anything half-done is removed on failure.
pub fn put(
    conn: &Mutex<Connection>,
    data: &Path,
    client: &Client,
    release: &Release,
    mut progress: impl FnMut(u64, u64) -> bool,
) -> AppResult<()> {
    let dl = dl_dir(data);
    fs::create_dir_all(&dl)?;
    let zips: Vec<PathBuf> = release
        .archives
        .iter()
        .map(|a| dl.join(format!("{}.zip", a.sha256)))
        .collect();
    // A newer latest build never resumes an older `.part`.
    for e in fs::read_dir(&dl)?.flatten() {
        let p = e.path();
        let keep = zips.iter().any(|z| p == *z || p == super::part_path(z));
        if !keep {
            fs::remove_file(&p)?;
        }
    }
    let total: u64 = release.archives.iter().map(|a| a.bytes).sum();
    // shortcut: the two programs are about 2.5× their zips; ask for 3× what is left to fetch.
    // Measure the real ratio if a source ships much bigger programs.
    check_space(free_space(&dl)?, (total * 3).saturating_sub(fetched(data)))?;
    let mut done = 0;
    for (a, zip) in release.archives.iter().zip(&zips) {
        if !zip.is_file() {
            fetch(client, &a.url, a.bytes, &a.sha256, zip, |n| {
                progress(done + n, total)
            })?;
        }
        done += a.bytes;
        if !progress(done, total) {
            return Err(AppError::Cancelled);
        }
    }
    let new = staging(data);
    let result = unpack_and_check(release, &zips, &new);
    if let Err(e) = result {
        let _ = fs::remove_dir_all(&new);
        return Err(e);
    }
    let shas: Vec<String> = PROGRAMS
        .iter()
        .map(|p| sha256_file(&exe(&new, p)))
        .collect::<AppResult<_>>()?;
    let bytes: u64 = PROGRAMS
        .iter()
        .map(|p| fs::metadata(exe(&new, p)).map(|m| m.len()))
        .sum::<Result<_, _>>()?;
    let dest = dir(data);
    if dest.exists() {
        fs::remove_dir_all(&dest)?;
    }
    fs::rename(&new, &dest)?;
    fs::remove_dir_all(&dl)?;
    repository::record(
        &conn.lock().unwrap(),
        NAME,
        &release.version,
        bytes,
        &shas.join(" "),
        crate::domain::dataset::now_ms(),
    )?;
    let paths: Vec<PathBuf> = PROGRAMS.iter().map(|p| exe(&dest, p)).collect();
    repository::set_stamp(
        &conn.lock().unwrap(),
        NAME,
        &shas.join(" "),
        &stamp_of(&paths)?,
    )
}

fn unpack_and_check(release: &Release, zips: &[PathBuf], new: &Path) -> AppResult<()> {
    if new.exists() {
        fs::remove_dir_all(new)?;
    }
    let unpack = new.join("unpack");
    fs::create_dir_all(&unpack)?;
    for (a, zip) in release.archives.iter().zip(zips) {
        let listing = tar(&[OsString::from("-tf"), zip.into()])?;
        check_listing(&listing)?;
        for (member, _) in &a.members {
            if !listing.lines().any(|l| l == member) {
                return Err(broken(format!("{member} is missing")));
            }
            tar(&[
                "-xf".into(),
                zip.into(),
                "-C".into(),
                unpack.as_os_str().to_owned(),
                member.into(),
            ])?;
        }
    }
    for (member, program) in release.archives.iter().flat_map(|a| &a.members) {
        let from = unpack.join(member);
        let m = fs::symlink_metadata(&from).map_err(|_| broken(format!("{member} is missing")))?;
        if !m.file_type().is_file() {
            return Err(broken(format!("{member} is not a plain file")));
        }
        let to = exe(new, program);
        fs::rename(&from, &to)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&to, fs::Permissions::from_mode(0o755))?;
        }
    }
    fs::remove_dir_all(&unpack)?;
    // macOS checks every build, whatever the source (V8 review 2); unit tests install unsigned
    // fake builds, so only they may skip it.
    check_signed(release.team, cfg!(target_os = "macos") && !cfg!(test), new)?;
    check_runs(&exe(new, "ffmpeg"), &exe(new, "ffprobe"))
}

/// Both programs in `dir` are signed by `team`; with no team only a build that `must_sign`
/// (macOS) is refused.
fn check_signed(team: Option<&str>, must_sign: bool, dir: &Path) -> AppResult<()> {
    match team {
        Some(team) => {
            for p in PROGRAMS {
                signed_by(&exe(dir, p), team)?;
            }
            Ok(())
        }
        None if must_sign => Err(broken(
            "no Developer ID team to check the signature against",
        )),
        None => Ok(()),
    }
}

/// `codesign` says `program` is a Developer ID program of `team` (checked before it ever runs).
fn signed_by(program: &Path, team: &str) -> AppResult<()> {
    let name = program.file_name().unwrap_or_default().to_string_lossy();
    if !cfg!(target_os = "macos") {
        return Err(broken(format!(
            "{name}: signatures are checked on macOS only"
        )));
    }
    let requirement = format!(
        "=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists \
         and certificate leaf[field.1.2.840.113635.100.6.1.13] exists \
         and certificate leaf[subject.OU] = \"{team}\""
    );
    let out = Command::new("/usr/bin/codesign")
        .args(["--verify", "--strict", "-R"])
        .arg(requirement)
        .arg(program)
        .output()?;
    if out.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(broken(format!(
            "{name} is not signed by {team}: {}",
            err.trim()
        )))
    }
}

/// The OS's own bsdtar, which also reads zip.
fn tar_program() -> PathBuf {
    #[cfg(windows)]
    {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        PathBuf::from(root).join("System32").join("tar.exe")
    }
    #[cfg(not(windows))]
    {
        PathBuf::from("/usr/bin/tar")
    }
}

fn tar(args: &[OsString]) -> AppResult<String> {
    let mut cmd = Command::new(tar_program());
    cmd.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
    let out = cmd.output()?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(broken(format!("tar: {}", err.trim())));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Refuses a zip with an absolute path or a `..` anywhere in it.
fn check_listing(listing: &str) -> AppResult<()> {
    for name in listing.lines() {
        let abs = name.starts_with(['/', '\\']) || name.as_bytes().get(1) == Some(&b':');
        if abs || name.split(['/', '\\']).any(|part| part == "..") {
            return Err(broken(format!("unsafe path in the archive: {name}")));
        }
    }
    Ok(())
}

/// Runs a program (no shell, no environment, 15 s) and returns its stdout.
fn run(program: &Path, args: &[&str]) -> AppResult<String> {
    let args = args.iter().map(OsString::from).collect();
    let read = |mut out: std::process::ChildStdout| {
        let mut s = String::new();
        let _ = (&mut out).take(1 << 20).read_to_string(&mut s);
        // Drain the rest so the program never blocks on a full pipe.
        let _ = std::io::copy(&mut out, &mut std::io::sink());
        s
    };
    let name = program
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    match spawn_read(
        program,
        args,
        Duration::from_secs(15),
        &AtomicBool::new(false),
        read,
    ) {
        Ok(Ran::Done(s)) => Ok(s),
        Ok(Ran::TimedOut) => Err(broken(format!("{name} did not answer"))),
        Ok(_) => Err(broken(format!("{name} failed to run"))),
        Err(e) => Err(broken(format!("{name} could not start: {e}"))),
    }
}

/// Both programs run, ffmpeg is 5.1 or newer (or a dated development build), and it has the
/// decoders and this OS's encoder that video import and inference use.
fn check_runs(ffmpeg: &Path, ffprobe: &Path) -> AppResult<()> {
    let version = run(ffmpeg, &["-hide_banner", "-version"])?;
    match parse_version(&version, "ffmpeg") {
        Some(Some(v)) if v < MIN_VERSION => {
            return Err(broken(format!("ffmpeg {}.{} is older than 5.1", v.0, v.1)));
        }
        None => return Err(broken("ffmpeg -version said something else")),
        _ => {}
    }
    if parse_version(&run(ffprobe, &["-hide_banner", "-version"])?, "ffprobe").is_none() {
        return Err(broken("ffprobe -version said something else"));
    }
    let encoders = names(&run(ffmpeg, &["-hide_banner", "-encoders"])?);
    let encoder = crate::domain::inference::video::ENCODER;
    if !encoders.iter().any(|e| e == encoder) {
        return Err(broken(format!("ffmpeg has no {encoder} encoder")));
    }
    let decoders = names(&run(ffmpeg, &["-hide_banner", "-decoders"])?);
    for want in DECODERS {
        if !want.iter().any(|w| decoders.iter().any(|d| d == w)) {
            return Err(broken(format!("ffmpeg has no {} decoder", want[0])));
        }
    }
    Ok(())
}

/// `ffmpeg version 9.1 …` / `n9.0.2-39-g…` → `Some(Some((9, 1)))`; a development build
/// (`N-129157-g…`) → `Some(None)`; not that program → `None`.
fn parse_version(out: &str, program: &str) -> Option<Option<(u32, u32)>> {
    let v = out
        .lines()
        .next()?
        .strip_prefix(&format!("{program} version "))?
        .split_whitespace()
        .next()?;
    if v.starts_with("N-") {
        return Some(None);
    }
    let mut parts = v
        .trim_start_matches('n')
        .split(|c: char| !c.is_ascii_digit());
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().and_then(|m| m.parse().ok()).unwrap_or(0);
    Some(Some((major, minor)))
}

/// Codec names from the `-encoders`/`-decoders` lines after ` ------` (` V....D h264  H.264 …`).
fn names(out: &str) -> Vec<String> {
    out.lines()
        .skip_while(|l| l.trim() != "------")
        .filter_map(|l| {
            let mut w = l.split_whitespace();
            let flags = w.next()?;
            (flags.len() == 6 && !flags.starts_with('-')).then(|| w.next().map(str::to_owned))?
        })
        .collect()
}

/// Deletes the programs, any download in progress and the record.
pub fn remove(conn: &Connection, data: &Path) -> AppResult<()> {
    for d in [dir(data), dl_dir(data), staging(data)] {
        if d.exists() {
            fs::remove_dir_all(&d)?;
        }
    }
    repository::forget(conn, NAME)
}

#[cfg(test)]
mod tests;
