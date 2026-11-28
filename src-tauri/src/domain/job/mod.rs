//! Runs the Python worker, one job at a time (ADR-001 decisions 4-7, ADR-003).
//!
//! stdin carries start/stop as JSON lines, stdout carries JSON Lines from the worker,
//! stderr goes to a log file. A job ends with done/failed; anything else is "aborted".

pub mod commands;
mod model;
#[cfg(windows)]
pub(crate) mod winjob;

pub use model::{Event, Expect, Failure, Hello, Outdated, PROTOCOL, Status, WorkerMsg};

use crate::shared::error::{AppError, AppResult};
use std::ffi::OsString;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// One protocol line, newline excluded.
pub const MAX_LINE: usize = 1 << 20;
const KEEP_LOGS: usize = 20;

/// How to start one job.
pub struct Spec {
    pub id: String,
    /// `<venv>/bin/python` with args `-I <resources>/worker/main.py`.
    pub program: PathBuf,
    pub args: Vec<OsString>,
    /// An empty folder (`jobs/cwd`), so nothing lands next to the user's files.
    pub cwd: PathBuf,
    /// `jobs/logs`; one stderr file per job, the newest 20 kept.
    pub log_dir: PathBuf,
    /// Appends stderr to this file instead (a run's `train.log`, kept with the run).
    pub log_file: Option<PathBuf>,
    /// The whole environment; see [`worker_env`].
    pub env: Vec<(&'static str, OsString)>,
    pub expect: Expect,
    /// Fields of the start message besides `type`/`job`/`seq`, e.g. `{"kind": "hello"}`.
    pub start: serde_json::Map<String, serde_json::Value>,
}

/// The worker gets these and nothing else from the user's environment (security review,
/// ADR-002 decision 11). Paths are under the app data folder.
pub fn worker_env(data_dir: &Path) -> Vec<(&'static str, OsString)> {
    let mut env: Vec<(&'static str, OsString)> = vec![
        ("YOLO_CONFIG_DIR", data_dir.join("yolo-config").into()),
        (
            "TORCH_HOME",
            data_dir.join("jobs").join("torch-home").into(),
        ),
        (
            "MPLCONFIGDIR",
            data_dir.join("jobs").join("matplotlib").into(),
        ),
        ("YOLO_AUTOINSTALL", "false".into()),
        ("YOLO_OFFLINE", "true".into()),
        ("HF_HUB_OFFLINE", "1".into()),
        ("ULTRALYTICS_SAFE_LOAD", "1".into()),
        ("TORCH_FORCE_WEIGHTS_ONLY_LOAD", "1".into()),
        ("OPENCV_IO_MAX_IMAGE_PIXELS", "89478485".into()),
        (
            "OPENCV_FFMPEG_CAPTURE_OPTIONS",
            "protocol_whitelist;file".into(),
        ),
    ];
    #[cfg(not(windows))]
    env.push(("TMPDIR", std::env::temp_dir().into()));
    // shortcut: Windows list is unverified (no Windows machine); check on the first Windows run.
    let inherit: &[&'static str] = if cfg!(windows) {
        &[
            "SYSTEMROOT",
            "WINDIR",
            "USERPROFILE",
            "LOCALAPPDATA",
            "APPDATA",
            "TEMP",
            "TMP",
        ]
    } else {
        &["HOME"]
    };
    for &k in inherit {
        if let Some(v) = std::env::var_os(k) {
            env.push((k, v));
        }
    }
    env
}

/// Time between a stop request and a forced kill: `max(10s, longest batch × 3 + 5s)`.
/// `None` (no batch seen yet) means kill now; nothing worth saving has happened.
pub fn kill_after(longest_batch: Option<Duration>) -> Option<Duration> {
    longest_batch.map(|b| (b * 3 + Duration::from_secs(5)).max(Duration::from_secs(10)))
}

type OnEvent = Arc<dyn Fn(Event) + Send + Sync>;

/// A started job's end: its final status and `done.result`, if one came.
pub struct Ending(std::sync::mpsc::Receiver<Event>);

impl Ending {
    pub fn wait(self) -> (Status, Option<serde_json::Value>) {
        let mut done = None;
        loop {
            match self.0.recv() {
                Ok(Event::Done(r)) => done = Some(r),
                Ok(Event::Status(s)) => return (s, done),
                Ok(_) => {}
                Err(_) => return (Status::Aborted, done),
            }
        }
    }
}

/// App state: the job slot. Only one job runs at a time.
pub struct Runner {
    cur: Arc<Mutex<Option<Arc<Live>>>>,
    grace: fn(Option<Duration>) -> Option<Duration>,
    /// Bumped when a job starts, is asked to stop or ends; see [`Runner::wait_change`].
    changed: Arc<(Mutex<u64>, Condvar)>,
}

impl Default for Runner {
    fn default() -> Self {
        Self {
            cur: Arc::default(),
            grace: kill_after,
            changed: Arc::default(),
        }
    }
}

/// The running job as the job chip and tray show it (H16).
#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub kind: String,
    pub id: String,
    /// Every `progress` line so far merged (newer keys win), `None` before the first.
    pub progress: Option<serde_json::Map<String, serde_json::Value>>,
    pub stopping: bool,
    pub elapsed: Duration,
}

fn bump(changed: &(Mutex<u64>, Condvar)) {
    *changed.0.lock().unwrap() += 1;
    changed.1.notify_all();
}

struct Live {
    child: Mutex<Child>,
    stdin: Mutex<Option<ChildStdin>>,
    id: String,
    on_event: OnEvent,
    /// Longest batch in ms + 1; 0 = no batch yet.
    longest_ms: AtomicU64,
    stop_requested: AtomicBool,
    deadline_hit: AtomicBool,
    ended: (Mutex<bool>, Condvar),
    /// Unix: set once the worker exited and its group was killed (it is reaped only after).
    #[cfg(unix)]
    exited: Arc<(Mutex<bool>, Condvar)>,
    /// Set after the final status callback returned.
    finished: (Mutex<bool>, Condvar),
    kind: String,
    started: Instant,
    last_progress: Arc<Mutex<Option<serde_json::Map<String, serde_json::Value>>>>,
}

impl Live {
    fn send(&self, msg: serde_json::Value) {
        if let Some(stdin) = self.stdin.lock().unwrap().as_mut() {
            // A dead worker shows up as EOF on stdout; nothing to do here.
            let _ = writeln!(stdin, "{msg}").and_then(|_| stdin.flush());
        }
    }

    fn longest_batch(&self) -> Option<Duration> {
        match self.longest_ms.load(Ordering::Relaxed) {
            0 => None,
            ms => Some(Duration::from_millis(ms - 1)),
        }
    }

    fn kill(&self) {
        let mut child = self.child.lock().unwrap();
        #[cfg(unix)]
        // The worker leads its own process group; take its data loader children with it.
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
        let _ = child.kill();
    }
}

impl Runner {
    /// Starts a job and reports through `on_event` from a background thread.
    /// Fails with `JOB_BUSY` while another job runs.
    pub fn start(
        &self,
        spec: Spec,
        on_event: impl Fn(Event) + Send + Sync + 'static,
    ) -> AppResult<()> {
        let mut cur = self.cur.lock().unwrap();
        if cur.is_some() {
            return Err(AppError::JobBusy);
        }
        std::fs::create_dir_all(&spec.cwd)?;
        let log = match &spec.log_file {
            Some(p) => File::options().create(true).append(true).open(p)?,
            None => open_log(&spec.log_dir, &spec.id)?,
        };

        let mut cmd = Command::new(&spec.program);
        cmd.args(&spec.args)
            .env_clear()
            .envs(spec.env.iter().map(|(k, v)| (k, v)))
            .current_dir(&spec.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
        let mut child = cmd.spawn()?;
        #[cfg(windows)]
        winjob::assign(&child);

        let stdout = child.stdout.take().expect("piped");
        let kind = spec
            .start
            .get("kind")
            .and_then(|k| k.as_str())
            .unwrap_or("")
            .to_owned();
        let last_progress = Arc::new(Mutex::new(None));
        let on_event = {
            let last = last_progress.clone();
            move |e: Event| {
                if let Event::Progress(m) = &e {
                    // Merged: a training epoch-end line has no `epochs`, the batch lines do.
                    let mut last = last.lock().unwrap();
                    let last: &mut serde_json::Map<_, _> = last.get_or_insert_default();
                    last.extend(m.iter().map(|(k, v)| (k.clone(), v.clone())));
                }
                on_event(e)
            }
        };
        let live = Arc::new(Live {
            stdin: Mutex::new(child.stdin.take()),
            child: Mutex::new(child),
            id: spec.id,
            on_event: Arc::new(on_event),
            longest_ms: AtomicU64::new(0),
            stop_requested: AtomicBool::new(false),
            deadline_hit: AtomicBool::new(false),
            ended: (Mutex::new(false), Condvar::new()),
            #[cfg(unix)]
            exited: Arc::default(),
            finished: (Mutex::new(false), Condvar::new()),
            kind,
            started: Instant::now(),
            last_progress,
        });
        *cur = Some(live.clone());
        bump(&self.changed);
        (live.on_event)(Event::Status(Status::Starting));

        let (slot, changed) = (self.cur.clone(), self.changed.clone());
        let (expect, start) = (spec.expect, spec.start);
        #[cfg(unix)]
        {
            let pid = live.child.lock().unwrap().id();
            let exited = live.exited.clone();
            std::thread::spawn(move || {
                kill_group_on_exit(pid);
                let (e, cv) = &*exited;
                *e.lock().unwrap() = true;
                cv.notify_all();
            });
        }
        std::thread::spawn(move || {
            // A panic (a listener's too) must not keep the slot and the worker for good.
            let status = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                drive(&live, stdout, &expect, start)
            }))
            .unwrap_or_else(|_| {
                log::error!("job {}: driver panicked", live.id);
                live.kill();
                wait_exit(&live);
                Status::Aborted
            });
            *live.ended.0.lock().unwrap() = true;
            live.ended.1.notify_all();
            // Free the slot before the final status so a listener can start the next job.
            *slot.lock().unwrap() = None;
            bump(&changed);
            (live.on_event)(Event::Status(status));
            *live.finished.0.lock().unwrap() = true;
            live.finished.1.notify_all();
        });
        Ok(())
    }

    /// Asks the running job to stop; kills it if it runs past [`kill_after`].
    pub fn stop(&self) {
        let Some(live) = self.cur.lock().unwrap().clone() else {
            return;
        };
        if live.stop_requested.swap(true, Ordering::SeqCst) {
            return;
        }
        bump(&self.changed);
        (live.on_event)(Event::Status(Status::Stopping));
        let Some(grace) = (self.grace)(live.longest_batch()) else {
            live.kill();
            return;
        };
        live.send(serde_json::json!({"type": "stop", "job": live.id, "seq": 1}));
        std::thread::spawn(move || {
            let (ended, cv) = &live.ended;
            let ended = cv
                .wait_timeout_while(ended.lock().unwrap(), grace, |e| !*e)
                .unwrap();
            if !*ended.0 {
                live.deadline_hit.store(true, Ordering::SeqCst);
                live.kill();
            }
        });
    }

    pub fn busy(&self) -> bool {
        self.cur.lock().unwrap().is_some()
    }

    /// The running job's `kind` (`train`, `tile`, `hello`, …).
    pub fn kind(&self) -> Option<String> {
        self.cur.lock().unwrap().as_ref().map(|l| l.kind.clone())
    }

    pub fn snapshot(&self) -> Option<Snapshot> {
        let cur = self.cur.lock().unwrap();
        let live = cur.as_ref()?;
        Some(Snapshot {
            kind: live.kind.clone(),
            id: live.id.clone(),
            progress: live.last_progress.lock().unwrap().clone(),
            stopping: live.stop_requested.load(Ordering::SeqCst),
            elapsed: live.started.elapsed(),
        })
    }

    /// Wakes [`Runner::wait_change`] callers without a job change.
    pub fn poke(&self) {
        bump(&self.changed);
    }

    /// Blocks until a job starts, is asked to stop or ends, or `timeout` passes. `seen` is
    /// the count this caller saw last; the new count comes back.
    pub fn wait_change(&self, seen: u64, timeout: Duration) -> u64 {
        let (n, cv) = &*self.changed;
        *cv.wait_timeout_while(n.lock().unwrap(), timeout, |n| *n == seen)
            .unwrap()
            .0
    }

    /// Blocks until the running job (if any) ended and its final status was reported.
    pub fn wait_idle(&self) {
        let Some(live) = self.cur.lock().unwrap().clone() else {
            return;
        };
        let (done, cv) = &live.finished;
        drop(cv.wait_while(done.lock().unwrap(), |d| !*d).unwrap());
    }

    /// Starts a job; [`Ending::wait`] then blocks until it ended. `on_event` still sees every
    /// event (to emit progress). `JOB_BUSY` comes back here, before anything waits.
    pub fn start_waiting(
        &self,
        spec: Spec,
        on_event: impl Fn(&Event) + Send + Sync + 'static,
    ) -> AppResult<Ending> {
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = Mutex::new(tx);
        self.start(spec, move |e| {
            on_event(&e);
            if matches!(&e, Event::Done(_)) || matches!(&e, Event::Status(s) if s.is_final()) {
                let _ = tx.lock().unwrap().send(e);
            }
        })?;
        Ok(Ending(rx))
    }

    /// App exit (`RunEvent::Exit`): no grace, the worker must not outlive the app.
    pub fn kill_now(&self) {
        if let Some(live) = self.cur.lock().unwrap().as_ref() {
            live.kill();
        }
    }
}

fn failed(
    code: String,
    message: String,
    mut fields: serde_json::Map<String, serde_json::Value>,
) -> Status {
    fields.remove("job");
    fields.remove("seq");
    Status::Failed {
        code,
        message,
        fields,
    }
}

/// Reads the worker until its stdout closes and decides how the job ended.
fn drive(
    live: &Live,
    stdout: impl Read,
    expect: &Expect,
    start: serde_json::Map<String, serde_json::Value>,
) -> Status {
    let emit = |e| (live.on_event)(e);
    let mut r = BufReader::new(stdout);
    let mut started = false;
    let mut last: Option<Status> = None;
    let fail = |detail: String| {
        live.kill();
        Some(Status::ProtocolError { detail })
    };
    loop {
        let line = match read_line(&mut r) {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err(detail) => {
                last = fail(detail);
                break;
            }
        };
        let msg = match serde_json::from_slice::<WorkerMsg>(&line) {
            Ok(msg) => msg,
            Err(e) => {
                last = fail(format!("bad message: {e}"));
                break;
            }
        };
        match msg {
            WorkerMsg::Hello(h) if !started => {
                let outdated = outdated(&h, expect);
                emit(Event::Hello(h));
                if let Some(reason) = outdated {
                    live.kill();
                    last = Some(Status::UpdateNeeded { reason });
                    break;
                }
                let mut msg = start.clone();
                msg.insert("type".into(), "start".into());
                msg.insert("job".into(), live.id.clone().into());
                msg.insert("seq".into(), 0.into());
                live.send(msg.into());
                started = true;
                emit(Event::Status(Status::Running));
            }
            // A worker that can't even start (no torch, broken engine) says so before hello.
            WorkerMsg::Failed {
                code,
                message,
                fields,
            } if !started => {
                last = Some(failed(code, message, fields));
            }
            _ if !started => {
                last = fail("first message was not hello".into());
                break;
            }
            WorkerMsg::Hello(_) | WorkerMsg::Frame => {
                last = fail("unexpected message".into());
                break;
            }
            WorkerMsg::Progress { batch_secs, rest } => {
                if let Some(s) = batch_secs.filter(|s| s.is_finite() && *s >= 0.0) {
                    live.longest_ms
                        .fetch_max((s * 1000.0) as u64 + 1, Ordering::Relaxed);
                }
                emit(Event::Progress(rest));
            }
            WorkerMsg::Done { result } => {
                emit(Event::Done(result));
                last = Some(Status::Done);
            }
            WorkerMsg::Failed {
                code,
                message,
                fields,
            } => last = Some(failed(code, message, fields)),
        }
    }
    wait_exit(live);
    last.unwrap_or(if live.deadline_hit.load(Ordering::SeqCst) {
        Status::Killed
    } else {
        Status::Aborted
    })
}

fn outdated(h: &Hello, expect: &Expect) -> Option<Outdated> {
    // The worker ships with the app, so a protocol mismatch means a stale engine-side copy.
    if h.protocol != PROTOCOL || h.lock_sha256 != expect.lock_sha256 {
        Some(Outdated::Lock)
    } else if h.python != expect.python {
        Some(Outdated::Python)
    } else {
        None
    }
}

/// One line without its `\n`/`\r\n`; `Err` past [`MAX_LINE`] so a runaway worker can't eat memory.
fn read_line(r: &mut impl BufRead) -> Result<Option<Vec<u8>>, String> {
    let mut buf = Vec::new();
    let n = r
        .by_ref()
        .take(MAX_LINE as u64 + 1)
        .read_until(b'\n', &mut buf)
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Ok(None);
    }
    if buf.last() == Some(&b'\n') {
        buf.pop();
    }
    if buf.last() == Some(&b'\r') {
        buf.pop();
    }
    if buf.len() > MAX_LINE {
        return Err(format!("line longer than {MAX_LINE} bytes"));
    }
    Ok(Some(buf))
}

/// Unix: blocks until the worker exits, then kills what is left of its process group
/// (data loader children that would hold the stdout pipe open, or outlive a crash).
/// `WNOWAIT` leaves the worker unreaped, so its pid (= the group id) can't be reused meanwhile.
#[cfg(unix)]
fn kill_group_on_exit(pid: u32) {
    unsafe {
        let mut info: libc::siginfo_t = std::mem::zeroed();
        while libc::waitid(
            libc::P_PID,
            pid as libc::id_t,
            &mut info,
            libc::WEXITED | libc::WNOWAIT,
        ) == -1
            && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted
        {}
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
}

/// Reaps the worker without holding the child lock, so `kill` stays possible meanwhile.
fn wait_exit(live: &Live) {
    *live.stdin.lock().unwrap() = None;
    #[cfg(unix)]
    {
        // Reaping first would free the group id the watcher is about to kill.
        let (e, cv) = &*live.exited;
        drop(cv.wait_while(e.lock().unwrap(), |e| !*e).unwrap());
    }
    loop {
        if !matches!(live.child.lock().unwrap().try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn open_log(dir: &Path, id: &str) -> AppResult<File> {
    std::fs::create_dir_all(dir)?;
    prune_logs(dir, KEEP_LOGS - 1)?;
    let name = format!("{}-{id}.log", crate::domain::dataset::now_ms());
    Ok(File::create(dir.join(name))?)
}

/// Keeps the newest `keep` logs. Names start with a 13-digit ms timestamp, so names sort by age.
fn prune_logs(dir: &Path, keep: usize) -> AppResult<()> {
    let mut logs: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "log"))
        .collect();
    logs.sort();
    for p in &logs[..logs.len().saturating_sub(keep)] {
        std::fs::remove_file(p)?;
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::mpsc;

    const LOCK: &str = "lockhash";
    const HELLO: &str = r#"{"type":"hello","job":"j","seq":0,"protocol":1,"python":"3.13.14","device":"mps","lock_sha256":"lockhash"}"#;

    pub(crate) fn fast_runner() -> Runner {
        Runner {
            cur: Arc::default(),
            grace: |_| Some(Duration::from_millis(200)),
            changed: Arc::default(),
        }
    }

    /// Runs a fake worker (`/bin/sh` script; no PATH, so absolute paths only) and collects events.
    pub(crate) fn run_in(runner: &Runner, dir: &Path, script: &str) -> mpsc::Receiver<Event> {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        runner
            .start(spec_in(dir, script), move |e| {
                tx.lock().unwrap().send(e).unwrap()
            })
            .unwrap();
        rx
    }

    pub(crate) fn spec_in(dir: &Path, script: &str) -> Spec {
        let path = dir.join("worker.sh");
        std::fs::write(&path, script).unwrap();
        Spec {
            id: "j".into(),
            program: "/bin/sh".into(),
            args: vec![path.into()],
            cwd: dir.join("cwd"),
            log_dir: dir.join("logs"),
            log_file: None,
            env: worker_env(dir),
            expect: Expect {
                lock_sha256: LOCK.into(),
                python: "3.13.14".into(),
            },
            start: serde_json::json!({"kind": "hello"})
                .as_object()
                .unwrap()
                .clone(),
        }
    }

    #[test]
    fn waiting_returns_the_result_and_still_reports_progress() {
        let dir = tempfile::tempdir().unwrap();
        let seen = Arc::new(AtomicU64::new(0));
        let n = seen.clone();
        let (s, done) = Runner::default()
            .start_waiting(
                spec_in(
                    dir.path(),
                    &script(
                        r#"echo '{"type":"progress","job":"j","seq":1,"done":1}'
echo '{"type":"done","job":"j","seq":2,"result":{"ok":true}}'"#,
                    ),
                ),
                move |e| {
                    if matches!(e, Event::Progress(_)) {
                        n.fetch_add(1, Ordering::SeqCst);
                    }
                },
            )
            .unwrap()
            .wait();
        assert_eq!(
            (s, done),
            (Status::Done, Some(serde_json::json!({"ok": true})))
        );
        assert_eq!(seen.load(Ordering::SeqCst), 1);
        let (s, done) = Runner::default()
            .start_waiting(spec_in(dir.path(), &script("exit 3")), |_| {})
            .unwrap()
            .wait();
        assert_eq!((s, done), (Status::Aborted, None));
    }

    fn final_status(rx: &mpsc::Receiver<Event>) -> Status {
        loop {
            match rx
                .recv_timeout(Duration::from_secs(10))
                .expect("job did not end")
            {
                Event::Status(s) if s.is_final() => return s,
                _ => {}
            }
        }
    }

    fn run(script: &str) -> (Status, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let rx = run_in(&Runner::default(), dir.path(), script);
        (final_status(&rx), dir)
    }

    /// hello, then wait for the start message (and fail if it is not one).
    pub(crate) fn script(rest: &str) -> String {
        format!(
            "echo '{HELLO}'\nread line\ncase \"$line\" in *'\"type\":\"start\"'*) ;; *) exit 3;; esac\ncase \"$line\" in *'\"kind\":\"hello\"'*) ;; *) exit 4;; esac\n{rest}\n"
        )
    }

    #[test]
    fn done_reports_events_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let rx = run_in(
            &Runner::default(),
            dir.path(),
            &script(
                r#"echo '{"type":"progress","job":"j","seq":1,"epoch":1}'
echo '{"type":"done","job":"j","seq":2,"result":{"ok":true}}'"#,
            ),
        );
        let mut events = vec![];
        loop {
            let e = rx.recv_timeout(Duration::from_secs(10)).unwrap();
            let end = matches!(&e, Event::Status(s) if s.is_final());
            events.push(e);
            if end {
                break;
            }
        }
        assert!(matches!(events[0], Event::Status(Status::Starting)));
        assert!(matches!(&events[1], Event::Hello(h) if h.device == "mps"));
        assert!(matches!(events[2], Event::Status(Status::Running)));
        assert!(matches!(&events[3], Event::Progress(p) if p["epoch"] == 1));
        assert_eq!(events[4], Event::Done(serde_json::json!({"ok": true})));
        assert_eq!(events[5], Event::Status(Status::Done));
    }

    #[test]
    fn failed_message_wins() {
        let (s, _d) = run(&script(
            r#"echo '{"type":"failed","job":"j","seq":1,"code":"oom","message":"x"}'"#,
        ));
        assert_eq!(
            s,
            Status::Failed {
                code: "oom".into(),
                message: "x".into(),
                fields: Default::default()
            }
        );
    }

    #[test]
    fn failed_keeps_its_fields() {
        let (s, _d) = run(&script(
            r#"echo '{"type":"failed","job":"j","seq":1,"code":"checkpoint_rejected","message":"m","stage":5,"reason":"bad_tensor","names":["stride0:0"]}'"#,
        ));
        let Status::Failed { code, fields, .. } = s else {
            panic!("{s:?}")
        };
        assert_eq!(code, "checkpoint_rejected");
        assert_eq!(
            serde_json::Value::Object(fields),
            serde_json::json!({"stage": 5, "reason": "bad_tensor", "names": ["stride0:0"]})
        );
    }

    #[test]
    fn silent_exit_is_aborted() {
        let (s, _d) = run(&script("exit 0"));
        assert_eq!(s, Status::Aborted);
    }

    #[test]
    fn non_json_line_is_protocol_error() {
        let (s, _d) = run(&script("echo 'Ultralytics 8.4 🚀'\n/bin/sleep 30"));
        assert!(matches!(s, Status::ProtocolError { .. }), "{s:?}");
    }

    #[test]
    fn failed_before_hello_is_failed() {
        let (s, _d) = run(
            r#"echo '{"type":"failed","job":"","seq":0,"code":"internal","message":"no torch"}'"#,
        );
        assert_eq!(
            s,
            Status::Failed {
                code: "internal".into(),
                message: "no torch".into(),
                fields: Default::default()
            }
        );
    }

    #[test]
    fn first_message_must_be_hello() {
        let (s, _d) = run(r#"echo '{"type":"done","job":"j","seq":0}'"#);
        assert!(matches!(s, Status::ProtocolError { .. }), "{s:?}");
    }

    #[test]
    fn line_over_cap_is_protocol_error() {
        let (s, _d) = run(&script(&format!(
            "/usr/bin/head -c {} /dev/zero | /usr/bin/tr '\\0' a\n/bin/sleep 30",
            MAX_LINE + 1
        )));
        assert!(matches!(s, Status::ProtocolError { .. }), "{s:?}");
    }

    #[test]
    fn line_at_cap_is_read() {
        let mut r = BufReader::new(&[b'a'; MAX_LINE][..]);
        assert_eq!(read_line(&mut r).unwrap().unwrap().len(), MAX_LINE);
        let mut r = BufReader::new(&b"{}\r\n"[..]);
        assert_eq!(read_line(&mut r).unwrap().unwrap(), b"{}");
    }

    #[test]
    fn stop_past_deadline_kills_whole_group() {
        let dir = tempfile::tempdir().unwrap();
        let runner = fast_runner();
        // The sleep is a child of the worker, like a data loader; it holds stdout open too.
        let rx = run_in(
            &runner,
            dir.path(),
            &script(
                r#"echo '{"type":"progress","job":"j","seq":1,"batch_secs":0.5}'
/bin/sleep 30"#,
            ),
        );
        while !matches!(
            rx.recv_timeout(Duration::from_secs(10)).unwrap(),
            Event::Progress(_)
        ) {}
        let t = std::time::Instant::now();
        runner.stop();
        assert_eq!(final_status(&rx), Status::Killed);
        assert!(t.elapsed() < Duration::from_secs(5));
    }

    #[test]
    #[cfg(unix)]
    fn a_worker_that_exits_takes_its_children_and_frees_the_slot() {
        let dir = tempfile::tempdir().unwrap();
        let runner = Runner::default();
        // The sleep (a data loader left behind) keeps stdout open: without the group kill, no EOF.
        let rx = run_in(
            &runner,
            dir.path(),
            &script(
                r#"/bin/sleep 30 &
echo $! > sleep.pid
echo '{"type":"failed","job":"j","seq":1,"code":"OOM","message":"out of memory"}'
exit 1"#,
            ),
        );
        let t = std::time::Instant::now();
        assert!(matches!(final_status(&rx), Status::Failed { code, .. } if code == "OOM"));
        assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
        assert!(!runner.busy());
        let pid: i32 = std::fs::read_to_string(dir.path().join("cwd/sleep.pid"))
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        // Killed (ESRCH) or at most an unreaped zombie of init: never still sleeping.
        std::thread::sleep(Duration::from_millis(200));
        let alive = unsafe { libc::kill(pid, 0) } == 0;
        let state = std::process::Command::new("/bin/ps")
            .args(["-o", "stat=", "-p", &pid.to_string()])
            .output()
            .unwrap();
        let state = String::from_utf8_lossy(&state.stdout);
        assert!(
            !alive || state.trim().starts_with('Z'),
            "sleep {pid} lives: {state}"
        );
    }

    #[test]
    fn a_panicking_listener_still_frees_the_slot() {
        let dir = tempfile::tempdir().unwrap();
        let runner = Runner::default();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        runner
            .start(
                spec_in(
                    dir.path(),
                    &script(
                        r#"echo '{"type":"progress","job":"j","seq":1}'
/bin/sleep 30"#,
                    ),
                ),
                move |e| {
                    assert!(!matches!(e, Event::Progress(_)), "listener bug");
                    let _ = tx.lock().unwrap().send(e);
                },
            )
            .unwrap();
        assert_eq!(final_status(&rx), Status::Aborted);
        assert!(!runner.busy());
    }

    #[test]
    fn stop_that_worker_obeys_is_not_killed() {
        let dir = tempfile::tempdir().unwrap();
        let runner = Runner::default();
        let rx = run_in(
            &runner,
            dir.path(),
            &script(
                r#"echo '{"type":"progress","job":"j","seq":1,"batch_secs":0.1}'
read line
case "$line" in *'"type":"stop"'*) echo '{"type":"done","job":"j","seq":2,"result":{"stopped":true}}';; esac"#,
            ),
        );
        while !matches!(
            rx.recv_timeout(Duration::from_secs(10)).unwrap(),
            Event::Progress(_)
        ) {}
        runner.stop();
        assert_eq!(final_status(&rx), Status::Done);
    }

    #[test]
    fn wait_idle_returns_after_the_final_status() {
        let dir = tempfile::tempdir().unwrap();
        let runner = Runner::default();
        runner.wait_idle(); // nothing running
        let rx = run_in(
            &runner,
            dir.path(),
            &script(
                r#"echo '{"type":"progress","job":"j","seq":1,"batch_secs":0.1}'
read line
case "$line" in *'"type":"stop"'*) echo '{"type":"done","job":"j","seq":2,"result":{"stopped":true}}';; esac"#,
            ),
        );
        assert_eq!(runner.kind().as_deref(), Some("hello"));
        let seen = runner.wait_change(0, Duration::ZERO);
        assert!(seen >= 1, "start bumps the change count");
        while !matches!(
            rx.recv_timeout(Duration::from_secs(10)).unwrap(),
            Event::Progress(_)
        ) {}
        let snap = runner.snapshot().unwrap();
        assert_eq!((snap.kind.as_str(), snap.stopping), ("hello", false));
        assert!(snap.progress.is_some());
        runner.stop();
        assert!(runner.wait_change(seen, Duration::from_secs(5)) > seen);
        runner.wait_idle();
        assert_eq!(runner.snapshot(), None);
        // The final status was already sent when wait_idle returned.
        assert_eq!(
            rx.try_iter()
                .filter_map(|e| match e {
                    Event::Status(s) if s.is_final() => Some(s),
                    _ => None,
                })
                .last(),
            Some(Status::Done)
        );
        assert!(!runner.busy());
        assert_eq!(runner.kind(), None);
    }

    #[test]
    fn wait_idle_on_a_worker_ignoring_stop_returns_after_the_kill() {
        let dir = tempfile::tempdir().unwrap();
        let runner = fast_runner();
        let rx = run_in(
            &runner,
            dir.path(),
            &script(
                r#"echo '{"type":"progress","job":"j","seq":1,"batch_secs":0.1}'
while read line; do :; done"#,
            ),
        );
        while !matches!(
            rx.recv_timeout(Duration::from_secs(10)).unwrap(),
            Event::Progress(_)
        ) {}
        runner.stop();
        runner.wait_idle();
        assert_eq!(
            rx.try_iter()
                .filter_map(|e| match e {
                    Event::Status(s) if s.is_final() => Some(s),
                    _ => None,
                })
                .last(),
            Some(Status::Killed)
        );
    }

    #[test]
    fn stop_before_first_batch_kills_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let runner = Runner::default(); // real grace: would be >= 10s if it waited
        let rx = run_in(&runner, dir.path(), &script("/bin/sleep 30"));
        while !matches!(
            rx.recv_timeout(Duration::from_secs(10)).unwrap(),
            Event::Status(Status::Running)
        ) {}
        let t = std::time::Instant::now();
        runner.stop();
        assert_eq!(final_status(&rx), Status::Aborted);
        assert!(t.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn kill_after_formula() {
        assert_eq!(kill_after(None), None);
        assert_eq!(
            kill_after(Some(Duration::from_millis(100))),
            Some(Duration::from_secs(10))
        );
        assert_eq!(
            kill_after(Some(Duration::from_secs(4))),
            Some(Duration::from_secs(17))
        );
    }

    #[test]
    fn only_allowlisted_env_reaches_worker() {
        // SAFETY: these names are read by no other test.
        unsafe {
            std::env::set_var("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", "1");
            std::env::set_var("PYTHONPATH", "/evil");
        }
        let (s, dir) = run(&script(
            "/usr/bin/env > env.txt\necho '{\"type\":\"done\",\"job\":\"j\",\"seq\":1}'",
        ));
        assert_eq!(s, Status::Done);
        let env = std::fs::read_to_string(dir.path().join("cwd/env.txt")).unwrap();
        assert!(!env.contains("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD"), "{env}");
        assert!(!env.contains("PYTHONPATH"), "{env}");
        assert!(env.contains("TORCH_FORCE_WEIGHTS_ONLY_LOAD=1"), "{env}");
        assert!(env.contains("YOLO_OFFLINE=true"), "{env}");
        let names: Vec<_> = env.lines().filter_map(|l| l.split('=').next()).collect();
        let allowed: Vec<_> = worker_env(dir.path()).iter().map(|(k, _)| *k).collect();
        // `sh` adds PWD/SHLVL/_ on its own.
        assert!(
            names
                .iter()
                .all(|n| allowed.contains(n) || ["PWD", "SHLVL", "_", "OLDPWD"].contains(n)),
            "{names:?}"
        );
    }

    #[test]
    fn other_lock_hash_needs_update() {
        let hello = HELLO.replace(LOCK, "otherhash");
        let (s, dir) = run(&format!(
            "echo '{hello}'\nread line && echo started > got-start"
        ));
        assert_eq!(
            s,
            Status::UpdateNeeded {
                reason: Outdated::Lock
            }
        );
        assert!(!dir.path().join("cwd/got-start").exists());
    }

    #[test]
    fn other_python_needs_update() {
        let hello = HELLO.replace("3.13.14", "3.13.15");
        let (s, _d) = run(&format!("echo '{hello}'\n/bin/sleep 30"));
        assert_eq!(
            s,
            Status::UpdateNeeded {
                reason: Outdated::Python
            }
        );
    }

    #[test]
    fn one_job_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        let runner = Runner::default();
        let rx = run_in(&runner, dir.path(), &script("/bin/sleep 30"));
        let spec = Spec {
            id: "k".into(),
            program: "/bin/sh".into(),
            args: vec![],
            cwd: dir.path().join("cwd"),
            log_dir: dir.path().join("logs"),
            log_file: None,
            env: vec![],
            expect: Expect {
                lock_sha256: LOCK.into(),
                python: "3.13.14".into(),
            },
            start: Default::default(),
        };
        assert!(matches!(runner.start(spec, |_| {}), Err(AppError::JobBusy)));
        runner.kill_now();
        assert_eq!(final_status(&rx), Status::Aborted);
    }

    #[test]
    fn a_log_file_is_appended_to_and_leaves_the_log_folder_alone() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("train.log");
        std::fs::write(&file, "before\n").unwrap();
        let runner = Runner::default();
        let mut spec = spec_in(dir.path(), &script("echo oops >&2"));
        spec.log_file = Some(file.clone());
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        runner
            .start(spec, move |e| tx.lock().unwrap().send(e).unwrap())
            .unwrap();
        final_status(&rx);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "before\noops\n");
        assert!(!dir.path().join("logs").exists());
    }

    #[test]
    fn stderr_goes_to_log_and_old_logs_are_pruned() {
        let dir = tempfile::tempdir().unwrap();
        let logs = dir.path().join("logs");
        std::fs::create_dir_all(&logs).unwrap();
        for i in 0..25 {
            std::fs::write(logs.join(format!("{:013}-old.log", i)), "").unwrap();
        }
        let rx = run_in(&Runner::default(), dir.path(), &script("echo oops >&2"));
        final_status(&rx);
        let mut names: Vec<_> = std::fs::read_dir(&logs)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(names.len(), KEEP_LOGS);
        assert_eq!(names[0], "0000000000006-old.log");
        assert_eq!(
            std::fs::read_to_string(logs.join(names.last().unwrap())).unwrap(),
            "oops\n"
        );
    }

    /// Run with `cargo test -- --ignored job_orphan`. A helper process (this test binary again)
    /// starts `tests/worker/long_worker.py` through the runner; we `kill -9` the helper and expect
    /// the worker gone within 2s (it exits on stdin EOF). Python: `VC_ENGINE_PYTHON` or `/usr/bin/python3`.
    #[test]
    #[ignore]
    fn job_orphan() {
        let me = std::env::current_exe().unwrap();
        let mut helper = Command::new(me)
            .args([
                "--ignored",
                "--exact",
                "domain::job::tests::job_orphan_helper",
            ])
            .env("VC_ORPHAN_HELPER", "1")
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let alive = || {
            Command::new("pgrep")
                .args(["-f", "long_worker.py"])
                .output()
                .unwrap()
                .status
                .success()
        };
        let t = std::time::Instant::now();
        while !alive() {
            assert!(
                t.elapsed() < Duration::from_secs(20),
                "worker never started"
            );
            std::thread::sleep(Duration::from_millis(100));
        }
        Command::new("kill")
            .args(["-9", &helper.id().to_string()])
            .status()
            .unwrap();
        helper.wait().unwrap();
        std::thread::sleep(Duration::from_secs(2));
        assert!(!alive(), "long_worker.py outlived the app");
    }

    #[test]
    #[ignore]
    fn job_orphan_helper() {
        if std::env::var_os("VC_ORPHAN_HELPER").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        // env_clear() drops PATH, so the program needs a full path.
        let python = std::env::var_os("VC_ENGINE_PYTHON").unwrap_or("/usr/bin/python3".into());
        let worker = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/worker/long_worker.py");
        let spec = Spec {
            id: "orphan".into(),
            program: python.into(),
            args: vec!["-I".into(), worker.into()],
            cwd: dir.path().join("cwd"),
            log_dir: dir.path().join("logs"),
            log_file: None,
            env: worker_env(dir.path()),
            expect: Expect {
                lock_sha256: "test".into(),
                python: "0".into(),
            },
            start: Default::default(),
        };
        Runner::default().start(spec, |_| {}).unwrap();
        std::thread::sleep(Duration::from_secs(60));
    }
}
