//! Messages on the worker pipe (ADR-003) and the job status shown to screens.

use serde::{Deserialize, Serialize};

/// Bumped when the message shapes change. The worker ships with the app (ADR-001 decision 10),
/// so this only matters when the worker is run by hand.
pub const PROTOCOL: u32 = 1;

/// The worker's first message (ADR-003 decision 4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Hello {
    pub protocol: u32,
    /// `platform.python_version()`, e.g. `3.13.14`.
    pub python: String,
    /// `sys.version` as is, kept for logs and the engine status copy.
    #[serde(default)]
    pub python_full: String,
    #[serde(default)]
    pub torch: String,
    #[serde(default)]
    pub ultralytics: String,
    /// `mps`, `cuda:0`, `cpu`.
    #[serde(default)]
    pub device: String,
    /// sha256 of the `uv.lock` the engine was installed from.
    pub lock_sha256: String,
}

/// Python → Rust, one JSON object per line. Common fields: `type`, `job`, `seq`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum WorkerMsg {
    Hello(Hello),
    /// `batch_secs` feeds the stop deadline; everything else goes to the screen as is.
    Progress {
        #[serde(default)]
        batch_secs: Option<f64>,
        #[serde(flatten)]
        rest: serde_json::Map<String, serde_json::Value>,
    },
    Done {
        #[serde(default)]
        result: serde_json::Value,
    },
    Failed {
        code: String,
        #[serde(default)]
        message: String,
        /// Extra fields, e.g. `checkpoint_rejected`'s `stage`/`reason`/`names` (also `job`, `seq`).
        #[serde(flatten)]
        fields: serde_json::Map<String, serde_json::Value>,
    },
    /// Reserved for binary frames (ADR-003 decision 8). Not sent yet.
    Frame,
}

/// What the expected engine looks like; a hello that differs means "update needed".
#[derive(Debug, Clone)]
pub struct Expect {
    pub lock_sha256: String,
    /// From the bundled `pyproject.toml` `requires-python = "==3.13.14"`.
    pub python: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Outdated {
    Lock,
    Python,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum Status {
    Starting,
    Running,
    Stopping,
    Done,
    Failed {
        code: String,
        message: String,
        /// The failed message's own fields besides `code`/`message` (`reason`, `stage`, …).
        #[serde(skip_serializing_if = "serde_json::Map::is_empty")]
        fields: serde_json::Map<String, serde_json::Value>,
    },
    /// Ended without a done/failed message (ADR-003 decision 7).
    Aborted,
    /// Killed after a stop request ran past its deadline.
    Killed,
    /// A line that is not JSON, not a known message, or longer than the cap.
    ProtocolError {
        detail: String,
    },
    /// The installed engine does not match this app; the job was not started.
    UpdateNeeded {
        reason: Outdated,
    },
}

impl Status {
    pub fn is_final(&self) -> bool {
        !matches!(self, Status::Starting | Status::Running | Status::Stopping)
    }

    /// How a job that ended without `done` failed, as the screen gets it; `None` for `done`.
    pub fn failure(&self) -> Option<Failure> {
        let (code, fields) = match self {
            Status::Done | Status::Starting | Status::Running | Status::Stopping => return None,
            Status::Failed { code, fields, .. } => (code.clone(), fields.clone()),
            Status::Aborted => ("aborted".into(), Default::default()),
            Status::Killed => ("killed".into(), Default::default()),
            Status::ProtocolError { .. } => ("protocol_error".into(), Default::default()),
            Status::UpdateNeeded { reason } => {
                let mut f = serde_json::Map::new();
                f.insert("reason".into(), serde_json::json!(reason));
                ("update_needed".into(), f)
            }
        };
        Some(Failure { code, fields })
    }
}

/// A failed job: the worker's `code` (`data_error`, `wrong_task`, `class_mismatch`, …) with its
/// own fields (`stage`, `reason`, `names`, `model_nc`, …), or `aborted`/`killed`/
/// `protocol_error`/`update_needed` when the worker didn't say.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Failure {
    pub code: String,
    #[serde(flatten)]
    pub fields: serde_json::Map<String, serde_json::Value>,
}

/// Everything a running job reports, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Status(Status),
    Hello(Hello),
    Progress(serde_json::Map<String, serde_json::Value>),
    Done(serde_json::Value),
}
