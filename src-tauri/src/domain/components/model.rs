use serde::{Deserialize, Serialize};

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
    /// `None` = not offered yet (ffmpeg until P6).
    pub url: Option<String>,
    pub version: String,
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
