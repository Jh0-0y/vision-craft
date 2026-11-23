use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Weight,
    Font,
    Ffmpeg,
}

/// One entry of `resources/components.json`: where to fetch it and what it must hash to.
#[derive(Debug, Clone, Deserialize)]
pub struct Component {
    pub name: String,
    pub kind: Kind,
    pub filename: String,
    /// `None` = not offered yet (ffmpeg: no download place decided, PM P6 decision 2).
    pub url: Option<String>,
    pub version: String,
    pub bytes: u64,
    pub sha256: String,
    /// Programs that must all be in `dest` (ffmpeg: `ffmpeg`, `ffprobe`, plus `.exe` on Windows).
    /// Installed when they are, whoever put them there.
    #[serde(default)]
    pub executables: Vec<String>,
    /// One download per OS (`macos-aarch64`, `windows-x86_64`) for items that differ by OS.
    #[serde(default)]
    #[allow(dead_code)] // see `Download`
    pub platforms: BTreeMap<String, Download>,
}

// shortcut: read only by tests until the download place is decided (PM P6 decision 2); then
// `install` takes the entry for this OS and unpacks the two programs into `dest`.
#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct Download {
    pub url: Option<String>,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Installed {
    Yes,
    No,
    /// A `.part` is there; downloading again resumes it.
    Partial,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub name: String,
    pub kind: Kind,
    pub bytes: u64,
    pub installed: Installed,
    /// Bytes already on disk (`.part` size, or `bytes` when installed).
    pub have: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub name: String,
    pub done: u64,
    pub total: u64,
}
