//! Job chip commands (H16).

use super::{Monitor, Tick};
use crate::domain::job::Runner;
use std::sync::atomic::Ordering;
use tauri::State;

/// The last tick, for a window that opens after it went out.
#[tauri::command]
pub fn get_monitor(mon: State<Monitor>) -> Tick {
    mon.last()
}

/// The popover is open (`true`) or closed: with no job, usage is read only while it is open.
#[tauri::command]
pub fn set_usage_watch(mon: State<Monitor>, runner: State<Runner>, on: bool) {
    if mon.watch.swap(on, Ordering::SeqCst) != on {
        runner.poke();
    }
}
