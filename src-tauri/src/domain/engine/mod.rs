//! The training engine: a uv-managed Python env per build (ADR-002).
//!
//! Layout under the app data folder:
//! `engine/<variant>/` (.venv + the lock copy it came from), `engine/python/`, `engine/uv-cache/`
//! (emptied after install), `yolo-config/Ultralytics/` (settings.json, fonts), `jobs/`.

pub mod commands;
mod model;

pub use model::{Choice, EngineStatus, Installed, Platform, Reason, Variant};

use crate::domain::{components, job, settings};
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::Duration;

const INSTALLED_KEY: &str = "engine.installed";
const MIN_MACOS: u32 = 15;
const MIN_CC: (u32, u32) = (7, 5);
const MIN_DRIVER: u32 = 580;

/// Where things are; resolved once per command.
pub struct Paths {
    pub data: PathBuf,
    pub resources: PathBuf,
    /// The uv sidecar.
    pub uv: PathBuf,
}

impl Paths {
    fn engine(&self) -> PathBuf {
        self.data.join("engine")
    }
    fn variant(&self, v: Variant) -> PathBuf {
        self.engine().join(v.dir())
    }
    fn bundled_lock(&self, v: Variant) -> PathBuf {
        self.resources.join("engine").join(v.dir()).join("uv.lock")
    }
}

/// Lets another thread cancel an install: uv is signalled, later steps see the flag.
#[derive(Default)]
pub struct Cancel {
    requested: AtomicBool,
    /// uv while its output is being read; taken back before `wait`.
    uv: Mutex<Option<Child>>,
}

impl Cancel {
    fn requested(&self) -> bool {
        self.requested.load(Ordering::SeqCst)
    }

    fn check(&self) -> AppResult<()> {
        if self.requested() {
            Err(AppError::Cancelled)
        } else {
            Ok(())
        }
    }

    /// TERM to uv's process group now, KILL after 5 s if it is still running.
    pub fn cancel(self: &std::sync::Arc<Self>) {
        self.requested.store(true, Ordering::SeqCst);
        self.signal(false);
        let me = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(5));
            me.signal(true);
        });
    }

    fn signal(&self, hard: bool) {
        let mut uv = self.uv.lock().unwrap();
        let Some(child) = uv.as_mut() else { return };
        #[cfg(unix)]
        // uv leads its own process group (see `install`).
        unsafe {
            libc::kill(
                -(child.id() as i32),
                if hard { libc::SIGKILL } else { libc::SIGTERM },
            );
        }
        // shortcut: Windows kills uv alone, not its children (they die with the app's job object); add a per-install job if leftovers show up.
        #[cfg(windows)]
        let _ = child.kill();
        let _ = hard;
    }
}

/// Picks the build for this machine (ADR-002 decisions 12, 13, 19, 20).
pub fn choose_variant(platform: &Platform) -> Choice {
    let choice = |variant, reason, gpu| Choice {
        variant,
        reason,
        gpu,
    };
    match platform {
        Platform::Mac { major } if *major < MIN_MACOS => choice(None, Some(Reason::OldMacos), None),
        Platform::Mac { .. } => choice(Some(Variant::MacArm64), None, None),
        Platform::Windows { gpus: Err(()), .. } => {
            choice(Some(Variant::WinCpu), Some(Reason::ReadFailed), None)
        }
        Platform::Windows {
            gpus: Ok(gpus),
            driver_major,
        } => {
            // Highest compute capability, then most memory.
            let Some(best) = gpus.iter().max_by_key(|g| (g.cc, g.mem_bytes)) else {
                return choice(Some(Variant::WinCpu), Some(Reason::NoGpu), None);
            };
            let gpu = Some(best.name.clone());
            if best.cc < MIN_CC {
                choice(Some(Variant::WinCpu), Some(Reason::OldGpu), gpu)
            } else if driver_major.is_none_or(|d| d < MIN_DRIVER) {
                choice(Some(Variant::WinCpu), Some(Reason::OldDriver), gpu)
            } else {
                choice(Some(Variant::WinCuda), None, gpu)
            }
        }
    }
}

/// This machine, read fresh at every call (a driver update changes the answer).
pub fn detect_platform() -> Platform {
    #[cfg(target_os = "macos")]
    {
        Platform::Mac {
            major: macos_major().unwrap_or(0),
        }
    }
    #[cfg(windows)]
    {
        nvml::read()
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        Platform::Windows {
            gpus: Err(()),
            driver_major: None,
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_major() -> Option<u32> {
    let mut buf = [0u8; 32];
    let mut len = buf.len();
    let rc = unsafe {
        libc::sysctlbyname(
            c"kern.osproductversion".as_ptr(),
            buf.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc != 0 {
        return None;
    }
    let s = std::str::from_utf8(&buf[..len.saturating_sub(1)]).ok()?;
    s.split('.').next()?.parse().ok()
}

#[cfg(windows)]
mod nvml {
    //! shortcut: unverified (no Windows machine); check on the first Windows run.
    use super::Platform;
    use super::model::Gpu;
    use nvml_wrapper::Nvml;

    pub fn read() -> Platform {
        let Ok(nvml) = Nvml::init() else {
            // No NVIDIA driver at all reads as "no GPU", not as a failure.
            return Platform::Windows {
                gpus: Ok(vec![]),
                driver_major: None,
            };
        };
        let driver_major = nvml
            .sys_driver_version()
            .ok()
            .and_then(|v| v.split('.').next()?.parse().ok());
        let gpus = (|| {
            let mut gpus = vec![];
            for i in 0..nvml.device_count()? {
                let d = nvml.device_by_index(i)?;
                let cc = d.cuda_compute_capability()?;
                gpus.push(Gpu {
                    name: d.name()?,
                    cc: (cc.major as u32, cc.minor as u32),
                    mem_bytes: d.memory_info()?.total,
                });
            }
            Ok::<_, nvml_wrapper::error::NvmlError>(gpus)
        })()
        .map_err(|_| ());
        Platform::Windows { gpus, driver_major }
    }
}

pub fn sha256_file(path: &Path) -> AppResult<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut fs::File::open(path)?, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}

/// `==3.13.14` from the bundled pyproject (ADR-002 decision 18).
fn pinned_python(paths: &Paths, v: Variant) -> AppResult<String> {
    let toml = fs::read_to_string(
        paths
            .resources
            .join("engine")
            .join(v.dir())
            .join("pyproject.toml"),
    )?;
    toml.lines()
        .find_map(|l| l.trim().strip_prefix("requires-python"))
        .and_then(|l| l.split('"').nth(1))
        .and_then(|s| s.strip_prefix("=="))
        .map(str::to_owned)
        .ok_or_else(|| AppError::InvalidInput("pyproject has no exact requires-python".into()))
}

/// The `.pt` size cap every job gets as `max_bytes` (resources/engine/safeload.json).
/// The `.pt` size cap from `safeload.json` (768 MiB), shared by the worker and model import.
pub fn max_bytes(paths: &Paths) -> AppResult<u64> {
    let json: serde_json::Value = serde_json::from_slice(&fs::read(
        paths.resources.join("engine").join("safeload.json"),
    )?)
    .map_err(|e| AppError::InvalidInput(format!("safeload.json: {e}")))?;
    json["max_bytes"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or_else(|| AppError::InvalidInput("safeload.json has no max_bytes".into()))
}

pub fn expect(paths: &Paths, v: Variant) -> AppResult<job::Expect> {
    Ok(job::Expect {
        lock_sha256: sha256_file(&paths.bundled_lock(v))?,
        python: pinned_python(paths, v)?,
    })
}

fn venv_python(paths: &Paths, v: Variant) -> PathBuf {
    let venv = paths.variant(v).join(".venv");
    if cfg!(windows) {
        venv.join("Scripts").join("python.exe")
    } else {
        venv.join("bin").join("python")
    }
}

/// A worker job on the installed engine. `-B`: never write .pyc into the signed bundle.
pub fn job_spec(
    paths: &Paths,
    v: Variant,
    id: String,
    mut start: serde_json::Map<String, serde_json::Value>,
) -> AppResult<job::Spec> {
    let program = venv_python(paths, v);
    // H20: a venv whose managed Python was deleted can't run; the screen offers to get it again.
    if !program.exists() {
        return Err(AppError::EngineMissing);
    }
    start.insert("max_bytes".into(), max_bytes(paths)?.into());
    Ok(job::Spec {
        id,
        program,
        args: vec![
            "-I".into(),
            "-B".into(),
            paths.resources.join("worker").join("main.py").into(),
        ],
        cwd: paths.data.join("jobs").join("cwd"),
        log_dir: paths.data.join("jobs").join("logs"),
        log_file: None,
        env: job::worker_env(&paths.data),
        expect: expect(paths, v)?,
        start,
    })
}

/// `uv sync` exactly as the lock says (security review fix 3): no builds, no user uv config,
/// no `UV_*` from the user's environment except the three paths we set.
pub fn sync_command(paths: &Paths, v: Variant) -> Command {
    let mut cmd = Command::new(&paths.uv);
    cmd.args([
        "sync",
        "--frozen",
        "--no-build",
        "--managed-python",
        "--no-config",
    ])
    .current_dir(paths.variant(v));
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy().to_ascii_uppercase().starts_with("UV_") {
            cmd.env_remove(k);
        }
    }
    cmd.env("UV_CACHE_DIR", paths.engine().join("uv-cache"))
        .env("UV_PYTHON_INSTALL_DIR", paths.engine().join("python"))
        .env("UV_PROJECT_ENVIRONMENT", paths.variant(v).join(".venv"));
    cmd
}

/// Every key Ultralytics 8.4.215 knows, so none falls back to its default `true`
/// (ADR-002 decision 22). Folders point into the app data folder.
pub fn write_settings(data: &Path) -> AppResult<()> {
    let dir = components::ultralytics_dir(data);
    fs::create_dir_all(&dir)?;
    let jobs = data.join("jobs");
    let settings = serde_json::json!({
        "settings_version": "0.0.8",
        "datasets_dir": jobs.join("datasets"),
        "weights_dir": data.join("components").join("weights"),
        "runs_dir": jobs.join("runs"),
        "uuid": crate::domain::dataset::new_id(),
        "sync": false,
        "api_key": "",
        "openai_api_key": "",
        "clearml": false,
        "comet": false,
        "dvc": false,
        "mlflow": false,
        "raytune": false,
        "tensorboard": false,
        "wandb": false,
        "vscode_msg": false,
        "openvino_msg": false,
    });
    fs::write(
        dir.join("settings.json"),
        serde_json::to_string_pretty(&settings).unwrap(),
    )?;
    Ok(())
}

/// Installs build `v`: lock copy → uv sync → empty the cache → settings → fonts → hello.
/// `on_line` gets uv's output lines as progress (uv prints no percentages).
pub fn install(
    paths: &Paths,
    v: Variant,
    db: &std::sync::Mutex<Connection>,
    runner: &job::Runner,
    gpu: Option<String>,
    cancel: &Cancel,
    mut on_line: impl FnMut(&str),
) -> AppResult<Installed> {
    let dir = paths.variant(v);
    fs::create_dir_all(&dir)?;
    let src = paths.resources.join("engine").join(v.dir());
    for f in ["pyproject.toml", "uv.lock"] {
        fs::copy(src.join(f), dir.join(f))?;
    }

    cancel.check()?;
    let mut cmd = sync_command(paths, v);
    cmd.stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    let mut child = cmd.spawn()?;
    #[cfg(windows)]
    job::winjob::assign(&child);
    let stderr = child.stderr.take().expect("piped");
    *cancel.uv.lock().unwrap() = Some(child);
    // A cancel that came before uv was stored saw no child to signal.
    if cancel.requested() {
        cancel.signal(false);
    }
    let mut tail: Vec<String> = vec![];
    for line in BufReader::new(stderr).lines() {
        let Ok(line) = line else { break };
        on_line(&line);
        tail.push(line);
        if tail.len() > 20 {
            tail.remove(0);
        }
    }
    let mut child = cancel.uv.lock().unwrap().take().expect("stored above");
    let ok = child.wait()?.success();
    let _ = fs::remove_dir_all(paths.engine().join("uv-cache"));
    cancel.check()?;
    if !ok {
        return Err(AppError::EngineInstall(tail.join("\n")));
    }

    write_settings(&paths.data)?;
    let catalog = components::catalog(&paths.resources)?;
    for font in catalog.iter().filter(|c| c.kind == components::Kind::Font) {
        cancel.check()?;
        on_line(&format!("font {}", font.filename));
        components::install(db, &paths.data, font, |_| true)?;
    }

    cancel.check()?;
    on_line("hello");
    let hello = hello(paths, v, runner, cancel)?;
    cancel.check()?;
    let installed = Installed {
        variant: v,
        lock_sha256: hello.lock_sha256,
        device: hello.device,
        python: hello.python,
        python_full: hello.python_full,
        torch: hello.torch,
        ultralytics: hello.ultralytics,
        gpu,
    };
    let json = serde_json::to_string(&installed).unwrap();
    settings::repository::set(&db.lock().unwrap(), INSTALLED_KEY, &json)?;
    Ok(installed)
}

/// Starts the engine once and waits for its hello (ADR-003 decision 5).
pub fn hello(
    paths: &Paths,
    v: Variant,
    runner: &job::Runner,
    cancel: &Cancel,
) -> AppResult<job::Hello> {
    let mut start = serde_json::Map::new();
    start.insert("kind".into(), "hello".into());
    let spec = job_spec(paths, v, crate::domain::dataset::new_id(), start)?;
    let (tx, rx) = mpsc::channel();
    let tx = std::sync::Mutex::new(tx);
    runner.start(spec, move |e| {
        let _ = tx.lock().unwrap().send(e);
    })?;
    let mut hello = None;
    // Importing torch the first time can take a while.
    let deadline = std::time::Instant::now() + Duration::from_secs(300);
    loop {
        if cancel.requested() {
            runner.kill_now();
            return Err(AppError::Cancelled);
        }
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        match rx.recv_timeout(left.min(Duration::from_millis(250))) {
            Err(mpsc::RecvTimeoutError::Timeout) if !left.is_zero() => {}
            Ok(job::Event::Hello(h)) => hello = Some(h),
            Ok(job::Event::Status(job::Status::Done)) => break,
            Ok(job::Event::Status(s)) if s.is_final() => {
                return Err(AppError::EngineInstall(format!(
                    "engine check failed: {s:?}"
                )));
            }
            Ok(_) => {}
            Err(_) => {
                runner.kill_now();
                return Err(AppError::EngineInstall("engine did not answer".into()));
            }
        }
    }
    hello.ok_or_else(|| AppError::EngineInstall("no hello".into()))
}

pub fn installed(conn: &Connection) -> AppResult<Option<Installed>> {
    Ok(settings::repository::get(conn, INSTALLED_KEY)?.and_then(|s| serde_json::from_str(&s).ok()))
}

/// The lock this engine was installed from differs from the bundled one (ADR-002 decision 9).
pub fn update_needed(paths: &Paths, v: Variant) -> bool {
    let installed = sha256_file(&paths.variant(v).join("uv.lock")).ok();
    installed.is_none() || installed != sha256_file(&paths.bundled_lock(v)).ok()
}

/// `size.json` from `scripts/engine-size.mjs`; `None` if it is missing or unreadable.
fn download_bytes(paths: &Paths, v: Variant) -> Option<u64> {
    let json = fs::read(
        paths
            .resources
            .join("engine")
            .join(v.dir())
            .join("size.json"),
    )
    .ok()?;
    serde_json::from_slice::<serde_json::Value>(&json).ok()?["bytes"].as_u64()
}

pub fn status(paths: &Paths, conn: &Connection, installing: bool) -> AppResult<EngineStatus> {
    // A record whose venv python no longer runs (H20) reads as not installed, so Get shows.
    let installed = installed(conn)?.filter(|i| venv_python(paths, i.variant).exists());
    let choice = choose_variant(&detect_platform());
    let download = installed
        .as_ref()
        .map(|i| i.variant)
        .or(choice.variant)
        .and_then(|v| download_bytes(paths, v));
    Ok(EngineStatus {
        update_needed: installed
            .as_ref()
            .is_some_and(|i| update_needed(paths, i.variant)),
        choice,
        installed,
        installing,
        disk_bytes: dir_bytes(&paths.engine()),
        download_bytes: download,
    })
}

/// Plain text for "엔진 상태 복사" (ADR-002 decision 16): pasted into bug reports.
pub fn status_text(app_version: &str, s: &EngineStatus) -> String {
    let opt = |v: &Option<String>| v.clone().unwrap_or_else(|| "-".into());
    let mut out = format!(
        "VisionCraft {app_version} ({} {})\nchoice: {} reason: {} gpu: {}\n",
        std::env::consts::OS,
        std::env::consts::ARCH,
        name(&s.choice.variant),
        name(&s.choice.reason),
        opt(&s.choice.gpu),
    );
    match &s.installed {
        None => out.push_str("installed: none\n"),
        Some(i) => out.push_str(&format!(
            "installed: {}\ndevice: {}\ngpu: {}\npython: {}\ntorch: {}\nultralytics: {}\nlock: {}\nupdate needed: {}\n",
            name(&i.variant),
            i.device,
            opt(&i.gpu),
            i.python_full,
            i.torch,
            i.ultralytics,
            i.lock_sha256,
            s.update_needed,
        )),
    }
    out
}

/// A unit enum's serde name (`mac-arm64`); `-` for `None`.
fn name<T: serde::Serialize>(v: &T) -> String {
    match serde_json::to_value(v) {
        Ok(serde_json::Value::String(s)) => s,
        _ => "-".into(),
    }
}

fn dir_bytes(dir: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(dir) else { return 0 };
    rd.flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_bytes(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

fn remove_dir(p: &Path) -> AppResult<()> {
    match fs::remove_dir_all(p) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

/// Deletes the engine: every build, the managed Python and the cache.
pub fn remove(paths: &Paths, conn: &Connection) -> AppResult<()> {
    for v in Variant::ALL {
        remove_dir(&paths.variant(v))?;
    }
    remove_dir(&paths.engine().join("python"))?;
    remove_dir(&paths.engine().join("uv-cache"))?;
    conn.execute("DELETE FROM settings WHERE key = ?1", [INSTALLED_KEY])?;
    Ok(())
}

/// Undoes a cancelled install (plan 2026-11-19 table). `switching`: another build is installed
/// and stays in use, so only the new build goes. Otherwise (first install, or an update that
/// left the venv half changed) the whole engine goes; fonts stay.
pub fn undo_install(
    paths: &Paths,
    conn: &Connection,
    v: Variant,
    switching: bool,
) -> AppResult<()> {
    if switching {
        remove_variant(paths, v)?;
        remove_dir(&paths.engine().join("uv-cache"))
    } else {
        remove(paths, conn)
    }
}

/// After switching builds (CPU → GPU): drop the old build, keep Python.
pub fn remove_variant(paths: &Paths, v: Variant) -> AppResult<()> {
    remove_dir(&paths.variant(v))
}

#[cfg(test)]
mod tests {
    #[test]
    fn status_text_names_the_build() {
        let s = EngineStatus {
            choice: Choice {
                variant: Some(Variant::WinCpu),
                reason: Some(Reason::OldGpu),
                gpu: Some("GTX 1080".into()),
            },
            installed: None,
            update_needed: false,
            installing: false,
            disk_bytes: 0,
            download_bytes: None,
        };
        let t = super::status_text("0.1.0", &s);
        assert!(
            t.contains("choice: win-cpu reason: old-gpu gpu: GTX 1080"),
            "{t}"
        );
        assert!(t.contains("installed: none"), "{t}");
    }

    use super::model::Gpu;
    use super::*;

    fn gpu(cc: (u32, u32), gb: u64) -> Gpu {
        Gpu {
            name: format!("gpu {}.{} {gb}GB", cc.0, cc.1),
            cc,
            mem_bytes: gb << 30,
        }
    }

    fn win(gpus: Result<Vec<Gpu>, ()>, driver: u32) -> Choice {
        choose_variant(&Platform::Windows {
            gpus,
            driver_major: Some(driver),
        })
    }

    #[test]
    fn mac_needs_15() {
        let c = choose_variant(&Platform::Mac { major: 14 });
        assert_eq!((c.variant, c.reason), (None, Some(Reason::OldMacos)));
        let c = choose_variant(&Platform::Mac { major: 15 });
        assert_eq!((c.variant, c.reason), (Some(Variant::MacArm64), None));
    }

    #[test]
    fn windows_choices() {
        let pick = |c: Choice| (c.variant.unwrap(), c.reason);
        assert_eq!(
            pick(win(Ok(vec![]), 600)),
            (Variant::WinCpu, Some(Reason::NoGpu))
        );
        assert_eq!(
            pick(win(Err(()), 600)),
            (Variant::WinCpu, Some(Reason::ReadFailed))
        );
        assert_eq!(
            pick(win(Ok(vec![gpu((7, 0), 8)]), 600)),
            (Variant::WinCpu, Some(Reason::OldGpu))
        );
        assert_eq!(
            pick(win(Ok(vec![gpu((7, 5), 8)]), 579)),
            (Variant::WinCpu, Some(Reason::OldDriver))
        );
        assert_eq!(
            pick(win(Ok(vec![gpu((7, 5), 8)]), 580)),
            (Variant::WinCuda, None)
        );
        let c = choose_variant(&Platform::Windows {
            gpus: Ok(vec![gpu((8, 6), 8)]),
            driver_major: None,
        });
        assert_eq!(c.reason, Some(Reason::OldDriver));
    }

    #[test]
    fn windows_picks_best_gpu() {
        let c = win(Ok(vec![gpu((8, 6), 8), gpu((8, 9), 6)]), 600);
        assert_eq!(c.gpu.as_deref(), Some("gpu 8.9 6GB"));
        let c = win(Ok(vec![gpu((8, 6), 8), gpu((8, 6), 24)]), 600);
        assert_eq!(c.gpu.as_deref(), Some("gpu 8.6 24GB"));
    }

    fn paths(dir: &Path) -> Paths {
        Paths {
            data: dir.join("data"),
            resources: Path::new(env!("CARGO_MANIFEST_DIR")).join("resources"),
            uv: dir.join("uv"),
        }
    }

    /// Security review fix 3: the user's `UV_*` and uv config never reach the install.
    #[test]
    fn sync_command_is_locked_down() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        fs::write(
            &p.uv,
            "#!/bin/sh\necho \"$@\" > args.txt\n/usr/bin/env > env.txt\n",
        )
        .unwrap();
        fs::set_permissions(&p.uv, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        // SAFETY: these names are read by no other test.
        unsafe {
            std::env::set_var("UV_INDEX_URL", "https://evil.example/simple");
            std::env::set_var("UV_EXTRA_INDEX_URL", "https://evil.example/extra");
            std::env::set_var("UV_NO_VERIFY_HASHES", "1");
            std::env::set_var("UV_CONFIG_FILE", "/tmp/evil-uv.toml");
        }
        let vdir = p.variant(Variant::MacArm64);
        fs::create_dir_all(&vdir).unwrap();
        assert!(
            sync_command(&p, Variant::MacArm64)
                .status()
                .unwrap()
                .success()
        );
        let args = fs::read_to_string(vdir.join("args.txt")).unwrap();
        for flag in [
            "sync",
            "--frozen",
            "--no-build",
            "--no-config",
            "--managed-python",
        ] {
            assert!(
                args.split_whitespace().any(|a| a == flag),
                "{flag} missing: {args}"
            );
        }
        let env = fs::read_to_string(vdir.join("env.txt")).unwrap();
        let uv: Vec<_> = env
            .lines()
            .filter(|l| l.starts_with("UV_"))
            .map(|l| l.split('=').next().unwrap())
            .collect();
        assert_eq!(uv.len(), 3, "{uv:?}");
        for k in [
            "UV_CACHE_DIR",
            "UV_PYTHON_INSTALL_DIR",
            "UV_PROJECT_ENVIRONMENT",
        ] {
            assert!(uv.contains(&k), "{k} missing: {uv:?}");
        }
    }

    /// `scripts/engine-size.test.mjs` checks the numbers; here only that Rust can read them.
    #[test]
    fn reads_bundled_download_sizes() {
        let p = paths(Path::new("/nowhere"));
        for v in Variant::ALL {
            assert!(
                download_bytes(&p, v).is_some_and(|n| n > 100_000_000),
                "{v:?}"
            );
        }
    }

    /// Every job gets the bundled `.pt` size cap (security P3: never guessed by the worker).
    #[test]
    fn job_spec_carries_the_size_cap() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        fake_python(&p, Variant::MacArm64);
        let spec = job_spec(&p, Variant::MacArm64, "j".into(), serde_json::Map::new()).unwrap();
        let file: serde_json::Value =
            serde_json::from_slice(&fs::read(p.resources.join("engine/safeload.json")).unwrap())
                .unwrap();
        assert_eq!(spec.start["max_bytes"], file["max_bytes"]);
        assert_eq!(spec.start["max_bytes"], 805_306_368);
    }

    /// A venv whose python runs (a plain file stands in for the interpreter).
    fn fake_python(p: &Paths, v: Variant) {
        let py = venv_python(p, v);
        fs::create_dir_all(py.parent().unwrap()).unwrap();
        fs::write(py, "").unwrap();
    }

    /// H20: the record stays but the managed Python is gone, so the venv's python link dangles.
    #[cfg(unix)]
    fn broken_engine(p: &Paths, conn: &Connection) {
        let py = venv_python(p, Variant::MacArm64);
        fs::create_dir_all(py.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(p.engine().join("python/cpython/bin/python3.13"), &py).unwrap();
        let s = |x: &str| x.to_string();
        let rec = Installed {
            variant: Variant::MacArm64,
            lock_sha256: s("x"),
            device: s("mps"),
            python: s("3.13.14"),
            python_full: s("3.13.14"),
            torch: s("t"),
            ultralytics: s("u"),
            gpu: None,
        };
        let json = serde_json::to_string(&rec).unwrap();
        settings::repository::set(conn, INSTALLED_KEY, &json).unwrap();
        assert!(installed(conn).unwrap().is_some());
    }

    #[cfg(unix)]
    #[test]
    fn engine_without_python_reads_as_missing() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        let conn = crate::shared::db::open_in_memory().unwrap();
        broken_engine(&p, &conn);
        assert!(status(&p, &conn, false).unwrap().installed.is_none());
        let got = job_spec(&p, Variant::MacArm64, "j".into(), serde_json::Map::new());
        assert!(
            matches!(got, Err(AppError::EngineMissing)),
            "{:?}",
            got.err()
        );
        fs::remove_file(venv_python(&p, Variant::MacArm64)).unwrap();
        fake_python(&p, Variant::MacArm64);
        assert!(status(&p, &conn, false).unwrap().installed.is_some());
    }

    #[test]
    fn expect_reads_bundled_pins() {
        let dir = tempfile::tempdir().unwrap();
        let e = expect(&paths(dir.path()), Variant::MacArm64).unwrap();
        assert_eq!(e.python, "3.13.14");
        assert_eq!(e.lock_sha256.len(), 64);
    }

    #[test]
    fn update_needed_when_bundled_lock_changes() {
        let dir = tempfile::tempdir().unwrap();
        let res = dir.path().join("res");
        let bundled = res.join("engine/mac-arm64");
        fs::create_dir_all(&bundled).unwrap();
        fs::write(bundled.join("uv.lock"), "lock a").unwrap();
        let p = Paths {
            data: dir.path().join("data"),
            resources: res,
            uv: "uv".into(),
        };
        assert!(
            update_needed(&p, Variant::MacArm64),
            "nothing installed yet"
        );
        fs::create_dir_all(p.variant(Variant::MacArm64)).unwrap();
        fs::write(p.variant(Variant::MacArm64).join("uv.lock"), "lock a").unwrap();
        assert!(!update_needed(&p, Variant::MacArm64));
        fs::write(bundled.join("uv.lock"), "lock b").unwrap(); // one letter changed in a new build
        assert!(update_needed(&p, Variant::MacArm64));
    }

    #[test]
    fn settings_turn_everything_off() {
        let dir = tempfile::tempdir().unwrap();
        write_settings(dir.path()).unwrap();
        let s: serde_json::Value = serde_json::from_slice(
            &fs::read(components::ultralytics_dir(dir.path()).join("settings.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(s["sync"], false);
        assert_eq!(s["api_key"], "");
        for k in [
            "clearml",
            "comet",
            "dvc",
            "mlflow",
            "raytune",
            "tensorboard",
            "wandb",
        ] {
            assert_eq!(s[k], false, "{k}");
        }
        assert_eq!(s.as_object().unwrap().len(), 17);
    }

    /// Cancel TERMs uv's whole group: a fake uv that waits on a child `sleep` ends at once.
    /// ("started" comes after the fork so the TERM can't land before `sleep` exists.)
    #[test]
    #[cfg(unix)]
    fn cancel_stops_uv() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        fs::write(&p.uv, "#!/bin/sh\nsleep 30 &\necho started >&2\nwait\n").unwrap();
        fs::set_permissions(&p.uv, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let db = Mutex::new(crate::shared::db::open_in_memory().unwrap());
        let runner = job::Runner::default();
        let cancel = std::sync::Arc::new(Cancel::default());
        let (tx, rx) = mpsc::channel();
        let t = std::time::Instant::now();
        let got = std::thread::scope(|s| {
            let h = s.spawn(|| {
                install(&p, Variant::MacArm64, &db, &runner, None, &cancel, |l| {
                    let _ = tx.send(l.to_string());
                })
            });
            assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), "started");
            cancel.cancel();
            h.join().unwrap()
        });
        assert!(matches!(got, Err(AppError::Cancelled)), "{got:?}");
        assert!(t.elapsed() < Duration::from_secs(4), "{:?}", t.elapsed());
    }

    fn fake_engine(p: &Paths, conn: &Connection) {
        for d in [
            "mac-arm64/.venv",
            "win-cpu/.venv",
            "python/cpython",
            "uv-cache/x",
        ] {
            fs::create_dir_all(p.engine().join(d)).unwrap();
        }
        settings::repository::set(conn, INSTALLED_KEY, "{}").unwrap();
    }

    fn left(p: &Paths) -> Vec<String> {
        let mut v: Vec<_> = fs::read_dir(p.engine())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }

    /// Plan 2026-11-19 table: a cancelled switch keeps the build in use and Python.
    #[test]
    fn undo_cancelled_switch_keeps_old_build() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        let conn = crate::shared::db::open_in_memory().unwrap();
        fake_engine(&p, &conn);
        undo_install(&p, &conn, Variant::MacArm64, true).unwrap();
        assert_eq!(left(&p), ["python", "win-cpu"]);
        assert!(
            settings::repository::get(&conn, INSTALLED_KEY)
                .unwrap()
                .is_some()
        );
    }

    /// A cancelled first install or update leaves no engine (the update's venv is half changed).
    #[test]
    fn undo_cancelled_first_install_or_update_removes_engine() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        let conn = crate::shared::db::open_in_memory().unwrap();
        fake_engine(&p, &conn);
        let font = components::ultralytics_dir(&p.data).join("Arial.ttf");
        fs::create_dir_all(font.parent().unwrap()).unwrap();
        fs::write(&font, "x").unwrap();
        undo_install(&p, &conn, Variant::MacArm64, false).unwrap();
        assert!(left(&p).is_empty());
        assert!(installed(&conn).unwrap().is_none());
        assert!(font.exists());
    }

    #[test]
    fn remove_empties_engine() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        let conn = crate::shared::db::open_in_memory().unwrap();
        for d in ["mac-arm64/.venv/bin", "python/cpython", "uv-cache/x"] {
            fs::create_dir_all(p.engine().join(d)).unwrap();
            fs::write(p.engine().join(d).join("f"), "x").unwrap();
        }
        settings::repository::set(&conn, INSTALLED_KEY, "{}").unwrap();
        remove(&p, &conn).unwrap();
        assert!(fs::read_dir(p.engine()).unwrap().next().is_none());
        assert!(installed(&conn).unwrap().is_none());
    }

    /// Real uv: cancel 15 s into the install, then no uv is left, the engine folder is empty,
    /// and a fresh install still works.
    /// `cargo test -- --ignored real_cancel --nocapture`
    #[test]
    #[ignore]
    #[cfg(target_os = "macos")]
    fn real_cancel() {
        let dir = tempfile::tempdir().unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let p = Paths {
            data: dir.path().join("data"),
            resources: root.join("resources"),
            uv: root.join("binaries/uv-aarch64-apple-darwin"),
        };
        let db = Mutex::new(crate::shared::db::open_in_memory().unwrap());
        let runner = job::Runner::default();
        let cancel = std::sync::Arc::new(Cancel::default());
        let got = std::thread::scope(|s| {
            let h = s.spawn(|| install(&p, Variant::MacArm64, &db, &runner, None, &cancel, |_| {}));
            std::thread::sleep(Duration::from_secs(15));
            let t = std::time::Instant::now();
            cancel.cancel();
            let got = h.join().unwrap();
            println!("ended {:.1?} after cancel", t.elapsed());
            got
        });
        assert!(matches!(got, Err(AppError::Cancelled)), "{got:?}");
        let uv = Command::new("pgrep").arg("-f").arg(&p.uv).output().unwrap();
        assert!(uv.stdout.is_empty(), "uv left: {:?}", uv.stdout);
        println!(
            "left before undo: {:?}",
            fs::read_dir(p.engine())
                .unwrap()
                .flatten()
                .map(|e| e.file_name())
                .collect::<Vec<_>>()
        );
        undo_install(&p, &db.lock().unwrap(), Variant::MacArm64, false).unwrap();
        assert!(fs::read_dir(p.engine()).unwrap().next().is_none());
        let again = install(
            &p,
            Variant::MacArm64,
            &db,
            &runner,
            None,
            &Cancel::default(),
            |_| {},
        );
        assert_eq!(again.unwrap().device, "mps");
        println!("installed again, {} bytes", dir_bytes(&p.engine()));
    }

    /// Real network and disk (about 1 GB): install the Mac build into a clean folder with the
    /// fetched uv sidecar, get the hello, then delete.
    /// `node scripts/fetch-uv.mjs && cargo test -- --ignored real_engine --nocapture`
    #[test]
    #[ignore]
    #[cfg(target_os = "macos")]
    fn real_engine() {
        let dir = tempfile::tempdir().unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let p = Paths {
            data: dir.path().join("data"),
            resources: root.join("resources"),
            uv: root.join("binaries/uv-aarch64-apple-darwin"),
        };
        let db = std::sync::Mutex::new(crate::shared::db::open_in_memory().unwrap());
        let runner = job::Runner::default();
        let t = std::time::Instant::now();
        let got = install(
            &p,
            Variant::MacArm64,
            &db,
            &runner,
            None,
            &Cancel::default(),
            |l| println!("  {l}"),
        )
        .unwrap();
        println!(
            "installed in {:.0?}, {} bytes: {got:#?}",
            t.elapsed(),
            dir_bytes(&p.engine())
        );
        assert_eq!(got.device, "mps");
        assert_eq!(got.python, "3.13.14");
        assert_eq!(
            got.lock_sha256,
            sha256_file(&p.bundled_lock(Variant::MacArm64)).unwrap()
        );
        assert!(!p.engine().join("uv-cache").exists());
        let st = status(&p, &db.lock().unwrap(), false).unwrap();
        assert!(!st.update_needed);
        remove(&p, &db.lock().unwrap()).unwrap();
        assert!(fs::read_dir(p.engine()).unwrap().next().is_none());
    }
}
