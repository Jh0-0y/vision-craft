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
    /// `None` for ffmpeg, which comes from `platforms` instead.
    pub url: Option<String>,
    pub version: String,
    pub bytes: u64,
    pub sha256: String,
    /// ffmpeg: where this OS's latest build comes from (`macos-aarch64`, `windows-x86_64`).
    /// No entry for this OS = not offered here.
    #[serde(default)]
    pub platforms: BTreeMap<String, Source>,
}

/// A site that publishes the latest ffmpeg build with its sha256 (owner decision 2026-11-24: follow the
/// latest). `base` ends with `/`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Source {
    /// ffmpeg.martin-riedl.de: `<base>ffmpeg.zip` and `<base>ffprobe.zip` redirect to the
    /// build, which has a `.sha256` next to it.
    Riedl { base: String },
    /// BtbN FFmpeg-Builds `latest` release: `<base>checksums.sha256` lists the zips.
    Btbn { base: String },
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
const PLATFORM: &str = "macos-aarch64";
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const PLATFORM: &str = "windows-x86_64";
#[cfg(not(any(
    all(target_os = "macos", target_arch = "aarch64"),
    all(target_os = "windows", target_arch = "x86_64")
)))]
const PLATFORM: &str = "other";

impl Component {
    /// This OS's ffmpeg source, if any.
    pub fn source(&self) -> Option<&Source> {
        self.platforms.get(PLATFORM)
    }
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
