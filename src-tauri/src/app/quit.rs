//! Quitting while a job runs (P4 plan, method 3 B). Training asks first; then the job is stopped
//! (stop message → `last.pt` stays whole) and the app exits when it ended or was killed at the deadline.
//! Only `app.exit` reaches here (tray Quit, our ⌘Q item). Dock Quit, logout and shutdown go to
//! NSApp `terminate:`, which tao 0.37 doesn't route through `ExitRequested`; `RunEvent::Exit` still kills the worker.

use crate::app::window;
use crate::domain::job::Runner;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, ExitRequestApi, Manager};

/// Sent to the main window: training runs, ask before quitting.
pub const QUIT_REQUESTED: &str = "app://quit-requested";

static CONFIRMED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    Proceed,
    Ask,
    StopThenExit,
}

pub fn decide(code: Option<i32>, kind: Option<&str>, confirmed: bool) -> Action {
    // shortcut: an update restart still kills a running job at once; ask there too once training ships.
    if confirmed || code == Some(tauri::RESTART_EXIT_CODE) {
        return Action::Proceed;
    }
    match kind {
        None => Action::Proceed,
        Some("train") => Action::Ask,
        // Tiles and the engine check are cheap to redo.
        Some(_) => Action::StopThenExit,
    }
}

pub fn on_exit_requested(app: &AppHandle, code: Option<i32>, api: &ExitRequestApi) {
    let kind = app.state::<Runner>().kind();
    match decide(code, kind.as_deref(), CONFIRMED.load(Ordering::SeqCst)) {
        Action::Proceed => {}
        Action::Ask => {
            api.prevent_exit();
            log::info!("quit: training runs, asking");
            window::show_main(app);
            let _ = app.emit_to(window::MAIN, QUIT_REQUESTED, ());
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
        log::info!("quit: job ended, exiting");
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
        for (code, kind, confirmed, want) in [
            (Some(0), None, false, Proceed),
            (Some(0), Some("train"), false, Ask),
            (None, Some("train"), false, Ask),
            (Some(0), Some("tile"), false, StopThenExit),
            (Some(0), Some("hello"), false, StopThenExit),
            (Some(0), Some("train"), true, Proceed),
            (Some(r), Some("train"), false, Proceed),
        ] {
            assert_eq!(
                decide(code, kind, confirmed),
                want,
                "{code:?} {kind:?} {confirmed}"
            );
        }
    }
}
