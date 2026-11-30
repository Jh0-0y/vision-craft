//! H16: the running job and this computer's CPU, memory and GPU, every 2 s, for the job chip,
//! its popover and the tray. Values are read as they are, never smoothed.
//!
//! One thread. It reads while a job runs, or while the popover is open with no job
//! ([`commands::set_usage_watch`]), and otherwise sleeps until a job starts.

pub mod commands;
mod sample;

use crate::domain::job::{Runner, Snapshot};
use crate::domain::run::repository;
use crate::domain::workspace;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const TICK: &str = "monitor://tick";
/// Tray "Open Job" / "Stop Job…": the main window goes to the job or asks to stop it.
pub const OPEN_JOB: &str = "monitor://open-job";
pub const STOP_JOB: &str = "monitor://stop-job";
const EVERY: Duration = Duration::from_secs(2);

/// Memory warning (H16, measured on an M2 16 GB, see the H16 report): used share of all memory.
pub const WARN_USED_PCT: f64 = 90.0;
/// macOS only: `kern.memorystatus_level`, the free share the kernel's memory pressure uses.
/// Measured: swap grew 1.4 GB as it fell from 65 to 19–23 (used 78–88 %), so used % alone missed it.
pub const WARN_FREE_LEVEL: u32 = 30;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// % of all cores.
    pub cpu: Option<f64>,
    pub mem_used: Option<u64>,
    pub mem_total: Option<u64>,
    pub gpu: Option<f64>,
    pub gpu_mem_used: Option<u64>,
    pub gpu_mem_total: Option<u64>,
    /// The GPU uses system memory (Apple silicon): no GPU memory line.
    pub unified: bool,
    #[serde(skip)]
    pub mem_free_level: Option<u32>,
    #[serde(skip)]
    pub swap_used: Option<u64>,
}

impl Usage {
    pub fn mem_pct(&self) -> Option<f64> {
        match (self.mem_used, self.mem_total) {
            (Some(u), Some(t)) if t > 0 => Some(u as f64 * 100.0 / t as f64),
            _ => None,
        }
    }
}

pub fn mem_warn(u: &Usage) -> bool {
    u.mem_pct().is_some_and(|p| p >= WARN_USED_PCT)
        || u.mem_free_level.is_some_and(|l| l <= WARN_FREE_LEVEL)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    /// `train`, `val`, `autolabel` or `infer`.
    pub kind: &'static str,
    /// The run, validation or auto-label id.
    pub id: String,
    pub done: Option<u64>,
    pub total: Option<u64>,
    /// What `done`/`total` count: `epoch`, `image` or `batch`.
    pub unit: &'static str,
    pub elapsed_secs: u64,
    pub stopping: bool,
}

/// The chip's job; `None` for jobs it doesn't show (tiles, one image, model checks).
pub fn job_of(s: &Snapshot) -> Option<Job> {
    let kind = match s.kind.as_str() {
        "train" => "train",
        "val" => "val",
        "autolabel" => "autolabel",
        "predict-video" => "infer",
        _ => return None,
    };
    let p = s.progress.clone().unwrap_or_default();
    let n = |k: &str| p.get(k).and_then(|v| v.as_u64());
    let pair = |a, b, unit| n(a).zip(n(b)).map(|(d, t)| (d, t, unit));
    let found = match kind {
        "train" => pair("epoch", "epochs", "epoch"),
        _ if p.get("stage").and_then(|v| v.as_str()) == Some("val") => {
            pair("batch", "batches", "batch")
        }
        _ => pair("done", "total", "image"),
    };
    Some(Job {
        kind,
        id: s.id.clone(),
        done: found.map(|f| f.0),
        total: found.map(|f| f.1),
        unit: found.map_or(if kind == "train" { "epoch" } else { "image" }, |f| f.2),
        elapsed_secs: s.elapsed.as_secs(),
        stopping: s.stopping,
    })
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunUsage {
    pub peak_mem_bytes: Option<u64>,
    pub avg_gpu_pct: Option<f64>,
}

/// One training run's samples (H16 ③). `base` is what the run already had (a resumed run).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Acc {
    pub id: String,
    pub base: (Option<u64>, f64, u32),
    pub peak: Option<u64>,
    /// The machine's total memory, for the run's peak as % (H27).
    pub total: Option<u64>,
    pub gpu_sum: f64,
    pub gpu_n: u32,
}

impl Acc {
    pub fn add(&mut self, u: &Usage) {
        if let Some(m) = u.mem_used {
            self.peak = Some(self.peak.map_or(m, |p| p.max(m)));
            self.total = u.mem_total.or(self.total);
        }
        if let Some(g) = u.gpu {
            self.gpu_sum += g;
            self.gpu_n += 1;
        }
    }

    /// What the run detail shows: this stretch together with the run's earlier ones.
    pub fn so_far(&self) -> RunUsage {
        let (peak, sum, n) = self.base;
        let n = n + self.gpu_n;
        RunUsage {
            peak_mem_bytes: match (peak, self.peak) {
                (Some(a), Some(b)) => Some(a.max(b)),
                (a, b) => a.or(b),
            },
            avg_gpu_pct: (n > 0).then(|| (sum + self.gpu_sum) / n as f64),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tick {
    pub job: Option<Job>,
    /// `None` while not read yet (the first 2 s) or not reading at all.
    pub usage: Option<Usage>,
    pub warn: bool,
    /// The training run's peak memory and GPU average so far.
    pub run: Option<RunUsage>,
}

/// App state.
#[derive(Default)]
pub struct Monitor {
    watch: AtomicBool,
    last: Mutex<Tick>,
    stop: AtomicBool,
    /// Disconnects when the thread has saved and returned.
    gone: Mutex<Option<mpsc::Receiver<()>>>,
}

impl Monitor {
    pub fn last(&self) -> Tick {
        self.last.lock().unwrap().clone()
    }

    /// App exit: the thread saves the training run's usage so far and returns; waits up to 1 s.
    pub fn stop_and_wait(&self, runner: &Runner) {
        self.stop.store(true, Ordering::SeqCst);
        runner.poke();
        if let Some(rx) = self.gone.lock().unwrap().take() {
            let _ = rx.recv_timeout(Duration::from_secs(1));
        }
    }
}

fn start_acc(app: &AppHandle, id: &str) -> Acc {
    let base = workspace::with_conn(
        &app.state::<crate::app::state::AppState>().workspace,
        |_, c| repository::usage(c, id),
    )
    .unwrap_or_default();
    Acc {
        id: id.to_owned(),
        base,
        ..Acc::default()
    }
}

// shortcut: usage read since the last save is lost if the app quits mid-run; save every N ticks if that matters.
fn save_acc(app: &AppHandle, a: &Acc) {
    let state = app.state::<crate::app::state::AppState>();
    if let Err(e) = workspace::with_conn(&state.workspace, |_, c| {
        repository::add_usage(c, &a.id, a.peak, a.gpu_sum, a.gpu_n, a.total)
    }) {
        log::warn!("run {}: usage not saved: {e}", a.id);
    }
}

pub fn spawn(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<()>();
    *app.state::<Monitor>().gone.lock().unwrap() = Some(rx);
    std::thread::spawn(move || {
        let _tx = tx; // dropped on return: stop_and_wait stops waiting
        let (runner, mon) = (app.state::<Runner>(), app.state::<Monitor>());
        let mut reader = sample::Reader::new();
        let (mut seen, mut reading, mut acc) = (0, false, None::<Acc>);
        loop {
            let job = runner.snapshot().as_ref().and_then(job_of);
            let train = job
                .as_ref()
                .filter(|j| j.kind == "train")
                .map(|j| j.id.clone());
            if acc.as_ref().map(|a| &a.id) != train.as_ref() {
                if let Some(a) = acc.take() {
                    save_acc(&app, &a);
                }
                acc = train.map(|id| start_acc(&app, &id));
            }
            let active = job.is_some() || mon.watch.load(Ordering::SeqCst);
            let usage = match (active, reading) {
                (false, _) => None,
                (true, false) => {
                    reader.baseline();
                    None
                }
                (true, true) => Some(reader.read()),
            };
            reading = active;
            if let (Some(a), Some(u)) = (acc.as_mut(), usage.as_ref()) {
                a.add(u);
            }
            debug_log(&usage);
            let tick = Tick {
                warn: usage.as_ref().is_some_and(mem_warn),
                run: acc.as_ref().map(Acc::so_far),
                job,
                usage,
            };
            let changed = *mon.last.lock().unwrap() != tick;
            if changed {
                *mon.last.lock().unwrap() = tick.clone();
                let _ = app.emit(TICK, &tick);
                crate::app::tray::show_job(&app, &tick);
            }
            // Asleep (no timer) while nothing is shown; a job start or the popover wakes it.
            let wait = if active {
                EVERY
            } else {
                Duration::from_secs(3600)
            };
            seen = runner.wait_change(seen, wait);
            if mon.stop.load(Ordering::SeqCst) {
                if let Some(a) = acc.take() {
                    save_acc(&app, &a);
                }
                return;
            }
        }
    });
}

/// Test device for the H16 memory measurement: `VC_USAGE_LOG=1` prints every read.
fn debug_log(u: &Option<Usage>) {
    #[cfg(debug_assertions)]
    if let Some(u) = u
        && std::env::var_os("VC_USAGE_LOG").is_some()
    {
        eprintln!(
            "USAGE cpu={:?} mem={:?}/{:?} pct={:?} level={:?} swap={:?} gpu={:?}",
            u.cpu.map(|c| c.round()),
            u.mem_used,
            u.mem_total,
            u.mem_pct().map(|p| (p * 10.0).round() / 10.0),
            u.mem_free_level,
            u.swap_used,
            u.gpu
        );
    }
    #[cfg(not(debug_assertions))]
    let _ = u;
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn snap(kind: &str, progress: serde_json::Value) -> Snapshot {
        Snapshot {
            kind: kind.into(),
            id: "r1".into(),
            progress: progress.as_object().cloned(),
            stopping: false,
            elapsed: Duration::from_secs(842),
        }
    }

    #[test]
    fn job_of_counts_what_each_job_counts() {
        let j = job_of(&snap(
            "train",
            json!({"epoch": 12, "epochs": 100, "batch": 3}),
        ))
        .unwrap();
        assert_eq!(
            (j.kind, j.done, j.total, j.unit),
            ("train", Some(12), Some(100), "epoch")
        );
        assert_eq!(j.elapsed_secs, 842);
        let j = job_of(&snap("predict-video", json!({"done": 340, "total": 1200}))).unwrap();
        assert_eq!(
            (j.kind, j.done, j.total, j.unit),
            ("infer", Some(340), Some(1200), "image")
        );
        let j = job_of(&snap(
            "autolabel",
            json!({"stage": "write", "done": 8, "total": 50}),
        ));
        let j = j.unwrap();
        assert_eq!((j.kind, j.done, j.unit), ("autolabel", Some(8), "image"));
        let j = job_of(&snap(
            "val",
            json!({"stage": "val", "batch": 2, "batches": 9}),
        ))
        .unwrap();
        assert_eq!((j.done, j.total, j.unit), (Some(2), Some(9), "batch"));
        // Before the first progress line: "preparing".
        let j = job_of(&snap("train", json!(null))).unwrap();
        assert_eq!((j.done, j.total, j.unit), (None, None, "epoch"));
        for k in [
            "tile",
            "predict-image",
            "inspect-model",
            "hello",
            "extract-frames",
        ] {
            assert_eq!(job_of(&snap(k, json!({}))), None, "{k}");
        }
    }

    #[test]
    fn mem_warn_at_the_measured_line() {
        let u = |used: u64, level| Usage {
            mem_used: Some(used),
            mem_total: Some(1000),
            mem_free_level: level,
            ..Usage::default()
        };
        assert!(!mem_warn(&u(899, None)));
        assert!(mem_warn(&u(900, None)));
        assert!(mem_warn(&u(500, Some(WARN_FREE_LEVEL))));
        assert!(!mem_warn(&u(500, Some(WARN_FREE_LEVEL + 1))));
        // Nothing read: no warning.
        assert!(!mem_warn(&Usage::default()));
    }

    #[test]
    fn acc_keeps_the_peak_and_the_gpu_mean_across_a_resume() {
        let mut a = Acc {
            base: (Some(5_000), 60.0, 1),
            ..Acc::default()
        };
        assert_eq!(
            a.so_far(),
            RunUsage {
                peak_mem_bytes: Some(5_000),
                avg_gpu_pct: Some(60.0)
            }
        );
        for (m, g) in [
            (Some(4_000), Some(90.0)),
            (Some(7_000), None),
            (None, Some(30.0)),
        ] {
            a.add(&Usage {
                mem_used: m,
                gpu: g,
                ..Usage::default()
            });
        }
        assert_eq!((a.peak, a.gpu_n), (Some(7_000), 2));
        assert_eq!(
            a.so_far(),
            RunUsage {
                peak_mem_bytes: Some(7_000),
                avg_gpu_pct: Some(60.0)
            }
        );
        // A run with no GPU read keeps "not read".
        assert_eq!(Acc::default().so_far(), RunUsage::default());
    }
}
