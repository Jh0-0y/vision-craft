//! Job chip commands (H16).

use super::{Monitor, Tick};
use crate::domain::job::Runner;
use crate::shared::error::AppResult;
use std::sync::atomic::Ordering;
use tauri::State;

/// The last tick, for a window that opens after it went out.
#[tauri::command]
pub fn get_monitor(mon: State<Monitor>) -> AppResult<Tick> {
    Ok(mon.last())
}

/// The popover is open (`true`) or closed: with no job, usage is read only while it is open.
#[tauri::command]
pub fn set_usage_watch(mon: State<Monitor>, runner: State<Runner>, on: bool) -> AppResult<()> {
    if mon.watch.swap(on, Ordering::SeqCst) != on {
        runner.poke();
    }
    Ok(())
}
