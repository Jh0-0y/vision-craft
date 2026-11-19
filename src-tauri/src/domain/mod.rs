//! Business domains. Each mirrors `src/domain/<name>` on the frontend.

pub mod components;
pub mod dataset;
// shortcut: allow until the engine install (P3 commit 4) calls start/stop; remove then.
#[allow(dead_code)]
pub mod job;
pub mod labeling;
pub mod media;
pub mod settings;
pub mod workspace;
