use serde::{Deserialize, Serialize};

/// What training starts from (D2): an official pretrained file or a model this app made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StartWeights {
    /// A start weight from `components.json`, by file name (e.g. `yolo26n.pt`).
    Pretrained {
        file: String,
    },
    Model {
        id: String,
    },
    /// "New training from these weights": a run that can't resume (ADR-008).
    #[serde(rename_all = "camelCase")]
    Checkpoint {
        run_id: String,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRun {
    pub set_id: String,
    pub weights: StartWeights,
    pub epochs: u32,
    pub imgsz: u32,
    /// Ultralytics `batch`: a size, or -1 for auto.
    pub batch: i32,
    pub seed: u32,
    /// UI-37 Advanced: Ultralytics train args changed from their defaults ([`super::ADVANCED`]).
    #[serde(default)]
    pub advanced: serde_json::Map<String, serde_json::Value>,
    /// `cpu`, or `None` for the engine's own device.
    #[serde(default)]
    pub device: Option<String>,
}

/// How a run ended (plan method 6, "끝난 뒤 상태").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RunState {
    Running,
    Done,
    Stopped,
    Cut,
    NoModel,
    CannotResume,
    Failed,
}

impl RunState {
    pub fn as_str(self) -> &'static str {
        match self {
            RunState::Running => "running",
            RunState::Done => "done",
            RunState::Stopped => "stopped",
            RunState::Cut => "cut",
            RunState::NoModel => "no_model",
            RunState::CannotResume => "cannot_resume",
            RunState::Failed => "failed",
        }
    }

    pub fn parse(s: &str) -> RunState {
        match s {
            "running" => RunState::Running,
            "done" => RunState::Done,
            "stopped" => RunState::Stopped,
            "cut" => RunState::Cut,
            "no_model" => RunState::NoModel,
            "cannot_resume" => RunState::CannotResume,
            _ => RunState::Failed,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub set_id: String,
    pub start_weights: String,
    pub epochs: u32,
    pub imgsz: u32,
    pub batch: i32,
    pub seed: u32,
    pub device: String,
    pub ultralytics: Option<String>,
    pub state: RunState,
    pub stopped_at_epoch: Option<u32>,
    pub checkpoint_epoch: Option<u32>,
    pub epochs_done: u32,
    pub cleaned: bool,
    pub fail_code: Option<String>,
    pub fail_reason: Option<String>,
    pub created_at: i64,
    pub ended_at: Option<i64>,
    /// Advanced settings it was started with (empty when none).
    pub advanced: serde_json::Map<String, serde_json::Value>,
    /// mAP50-95 of the epoch best.pt comes from (Ultralytics fitness), once a val ran.
    pub best_map: Option<f64>,
    /// Stopped or cut with `weights/best.pt` on disk: inference can use it as `run:<id>`
    /// (H9). Only `list_training_runs` fills it.
    pub has_best: bool,
    /// Highest system memory in use while it trained (H16), bytes; `None` = not read.
    pub peak_mem_bytes: Option<i64>,
    /// The machine's total memory when that peak was read (H27); `None` = runs from before.
    pub mem_total_bytes: Option<i64>,
    /// Mean GPU usage % over its samples; `None` = GPU not read.
    pub avg_gpu_pct: Option<f64>,
    /// "Training N": its place among every run made here, deleted ones too (H26).
    pub no: u32,
    /// What `runs/<id>` holds on disk; only `list_training_runs` fills it.
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    /// `None` for an imported model.
    pub run_id: Option<String>,
    /// The training set of the run that made it; `None` for an imported model.
    pub set_id: Option<String>,
    /// `run` or `imported`.
    pub source: String,
    /// `best`, `last` or `imported`.
    pub kind: String,
    /// Workspace-relative.
    pub file: String,
    /// Class names by class number.
    pub classes: Vec<String>,
    pub imgsz: u32,
    pub task: String,
    pub tile_size: Option<u32>,
    pub tile_stride: Option<u32>,
    /// Imported only: the picked file's name (text, never HTML).
    pub original_name: Option<String>,
    /// Imported only: the version the checkpoint names.
    pub ultralytics: Option<String>,
    pub created_at: i64,
    /// UI-54 Rename / UI-55 Name; `None` until named (the screen uses the run's or file's).
    pub name: Option<String>,
    /// File size; `None` when the file is gone (UI-54 error banner). Only `list_models` fills it.
    pub bytes: Option<u64>,
}

/// Shown before training starts; never blocks.
/// One finished epoch's metrics (`epoch_end`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Epoch {
    pub epoch: u32,
    /// Numbers only: losses, precision, recall, mAP50, mAP50-95 and `lr` (param group 0).
    pub metrics: serde_json::Map<String, serde_json::Value>,
    /// The worker's `per_class` of that epoch's val, when it sent one.
    pub per_class: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RunWarning {
    /// Train images of the start model's training set are in this set's val.
    #[serde(rename_all = "camelCase")]
    ValMixed { images: u32 },
    /// Tiles are cut at `tile` px but training resizes to `imgsz`.
    ImgszNotTile { imgsz: u32, tile: u32 },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub run: Run,
    pub warnings: Vec<RunWarning>,
    /// The same training as a `yolo` command (no screen yet, PM decision 5).
    pub command: String,
}
