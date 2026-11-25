//! Quitting while work runs (P4 plan, method 3 B; Q38: training, auto-label, frame extraction
//! and downloads ask first). Then the job is stopped (stop message → `last.pt` stays whole), an
//! engine install is cancelled, and the app exits when they ended or were killed at the deadline.
//! Only `app.exit` reaches here (tray Quit, our ⌘Q item, Windows File › Exit). Dock Quit, logout
//! and shutdown go to NSApp `terminate:`, which tao 0.37 doesn't route through `ExitRequested`;
//! `RunEvent::Exit` still kills the worker.

use crate::app::window;
use crate::domain::components::commands::Downloads;
use crate::domain::engine::commands::Installing;
use crate::domain::job::Runner;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, ExitRequestApi, Manager};

/// Sent to the main window with what runs (`train`, `autolabel`, `extract`, `download`): ask
/// before quitting.
pub const QUIT_REQUESTED: &str = "app://quit-requested";

static CONFIRMED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    Proceed,
    Ask(&'static str),
    StopThenExit,
}

/// `kind` is the running job's; `downloading` a component download or engine install.
pub fn decide(code: Option<i32>, kind: Option<&str>, downloading: bool, confirmed: bool) -> Action {
    // shortcut: an update restart still kills a running job at once; ask there too once training ships.
    if confirmed || code == Some(tauri::RESTART_EXIT_CODE) {
        return Action::Proceed;
    }
    match kind {
        Some("train") => Action::Ask("train"),
        Some("autolabel") => Action::Ask("autolabel"),
        Some("extract-frames") => Action::Ask("extract"),
        _ if downloading => Action::Ask("download"),
        None => Action::Proceed,
        // Tiles, predictions and the engine check are cheap to redo.
        Some(_) => Action::StopThenExit,
    }
}

fn downloading(app: &AppHandle) -> bool {
    app.state::<Downloads>().any() || app.state::<Installing>().running()
}

pub fn on_exit_requested(app: &AppHandle, code: Option<i32>, api: &ExitRequestApi) {
    let kind = app.state::<Runner>().kind();
    match decide(
        code,
        kind.as_deref(),
        downloading(app),
        CONFIRMED.load(Ordering::SeqCst),
    ) {
        Action::Proceed => {}
        Action::Ask(what) => {
            api.prevent_exit();
            log::info!("quit: {what} runs, asking");
            window::show_main(app);
            let _ = app.emit_to(window::MAIN, QUIT_REQUESTED, what);
        }
        Action::StopThenExit => {
            api.prevent_exit();
            stop_then_exit(app.clone());
        }
    }
}

fn stop_then_exit(app: AppHandle) {
    CONFIRMED.store(true, Ordering::SeqCst);
    std::thread::spawn(move || {
        let runner = app.state::<Runner>();
        log::info!(
            "quit: stopping {} before exit",
            runner.kind().unwrap_or_default()
        );
        runner.stop();
        // Bounded: stop kills the worker past its deadline.
        runner.wait_idle();
        // uv ends with the cancel; a component download just stops with the process.
        let installing = app.state::<Installing>();
        installing.cancel();
        let until = Instant::now() + Duration::from_secs(10);
        while installing.running() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        log::info!("quit: work ended, exiting");
        app.exit(0);
    });
}

/// The user chose "stop training and quit".
#[tauri::command]
pub fn quit_after_stop(app: AppHandle) {
    stop_then_exit(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decide_table() {
        use Action::*;
        let r = tauri::RESTART_EXIT_CODE;
        for (code, kind, dl, confirmed, want) in [
            (Some(0), None, false, false, Proceed),
            (Some(0), Some("train"), false, false, Ask("train")),
            (None, Some("train"), false, false, Ask("train")),
            (Some(0), Some("autolabel"), false, false, Ask("autolabel")),
            (
                Some(0),
                Some("extract-frames"),
                false,
                false,
                Ask("extract"),
            ),
            (Some(0), None, true, false, Ask("download")),
            (Some(0), Some("tile"), true, false, Ask("download")),
            (Some(0), Some("train"), true, false, Ask("train")),
            (Some(0), Some("tile"), false, false, StopThenExit),
            (Some(0), Some("predict-image"), false, false, StopThenExit),
            (Some(0), Some("hello"), false, false, StopThenExit),
            (Some(0), Some("train"), false, true, Proceed),
            (Some(0), None, true, true, Proceed),
            (Some(r), Some("train"), false, false, Proceed),
        ] {
            assert_eq!(
                decide(code, kind, dl, confirmed),
                want,
                "{code:?} {kind:?} {dl} {confirmed}"
            );
        }
    }
}
