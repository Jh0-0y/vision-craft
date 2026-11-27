//! The single error type returned by commands. Serialized as `{ code, message }`.

use serde::{Serialize, Serializer, ser::SerializeStruct};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    /// The DB was written by a newer app version (e.g. an older build reinstalled over it).
    #[error("database schema v{found} is newer than this app supports (v{supported})")]
    SchemaTooNew { found: i64, supported: i64 },
    #[error("no workspace is open")]
    NoWorkspace,
    #[error("workspace folder not found")]
    WorkspaceNotFound,
    /// Not empty and has no workspace DB: refuse rather than mix with the user's files.
    #[error("folder is neither empty nor a VisionCraft workspace")]
    NotAWorkspace,
    /// New Project: `<location>/<name>` already exists.
    #[error("a folder with this name already exists")]
    FolderExists,
    /// Labels changed since the screen loaded them (another window, or a class delete/merge).
    #[error("labels changed since they were loaded")]
    StaleLabels,
    /// Only one worker job runs at a time (ADR-001 decision 5).
    #[error("another job is running")]
    JobBusy,
    #[error("download failed: {0}")]
    Network(String),
    /// Downloaded bytes don't match the pinned size or sha256; the partial file is gone.
    #[error("downloaded file does not match its checksum")]
    Checksum,
    #[error("not enough disk space: need {need} bytes, {free} free")]
    NoSpace { need: u64, free: u64 },
    #[error("already downloading")]
    Downloading,
    /// uv or the first engine start failed; the message carries uv's last lines.
    #[error("engine install failed: {0}")]
    EngineInstall(String),
    /// The user cancelled the engine install; not a failure.
    #[error("cancelled")]
    Cancelled,
    /// This Mac is older than macOS 15 (ADR-002 decision 20).
    #[error("this OS can't run the training engine")]
    EngineUnsupported,
    /// Video import needs our ffmpeg (`components/ffmpeg/`) and it isn't there.
    #[error("ffmpeg is not installed")]
    FfmpegMissing,
    /// The downloaded ffmpeg can't be used (won't run, too old, missing a codec, bad archive);
    /// the message says why and nothing was installed.
    #[error("ffmpeg can't be used: {0}")]
    FfmpegBroken(String),
    /// The video failed a check (ADR-004 decision 17); `reason` says which, the copy is gone.
    #[error("video rejected: {reason}")]
    VideoRejected { reason: String },
    /// The work needs the training engine and it isn't installed.
    #[error("the training engine is not installed")]
    EngineMissing,
    /// A worker job ended without doing its work (failed, stopped or killed).
    #[error("job failed: {0}")]
    JobFailed(String),
    /// The training set's YOLO folder isn't built (or was deleted); build it again.
    #[error("the training set files are not ready")]
    SetFilesMissing,
    /// No boxes in train: training would learn nothing (ADR-004 decision 14).
    #[error("the training set has no boxes in train")]
    NoTrainBoxes,
    /// No images in val (a set made before ADR-015): the run could not be scored.
    #[error("the training set has no images in val")]
    ValEmpty,
    /// The start weights file is missing (not downloaded, or the model file was removed).
    #[error("start weights not found")]
    WeightsMissing,
    /// The model a validation or inference uses has no file (or no record) any more.
    #[error("model file not found")]
    ModelMissing,
    /// A training is running on this set; its files stay until it ends.
    #[error("a training is using this training set")]
    TrainingSetInUse,
    /// Training runs point at this set; only its files can be deleted.
    #[error("training runs use this training set")]
    TrainingSetHasRuns,
    /// Only stopped or cut runs with a checkpoint can resume (ADR-008 decision 1).
    #[error("this run can't be resumed")]
    RunNotResumable,
    /// The engine's Ultralytics differs from the run's; start a new training from its weights.
    #[error("the engine changed since this run; start a new training instead")]
    ResumeVersionMismatch,
    /// Validation: the model and the training set have different class counts (PM decision 3).
    #[error("the model has {model_nc} classes, the training set {data_nc}")]
    ClassMismatch { model_nc: usize, data_nc: usize },
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::InvalidInput(_) => "INVALID_INPUT",
            AppError::Db(_) => "DB",
            AppError::Io(_) => "IO",
            AppError::SchemaTooNew { .. } => "SCHEMA_TOO_NEW",
            AppError::NoWorkspace => "NO_WORKSPACE",
            AppError::WorkspaceNotFound => "WORKSPACE_NOT_FOUND",
            AppError::NotAWorkspace => "NOT_A_WORKSPACE",
            AppError::FolderExists => "FOLDER_EXISTS",
            AppError::StaleLabels => "STALE_LABELS",
            AppError::JobBusy => "JOB_BUSY",
            AppError::Network(_) => "NETWORK",
            AppError::Checksum => "CHECKSUM",
            AppError::NoSpace { .. } => "NO_SPACE",
            AppError::Downloading => "DOWNLOADING",
            AppError::EngineInstall(_) => "ENGINE_INSTALL",
            AppError::EngineUnsupported => "ENGINE_UNSUPPORTED",
            AppError::Cancelled => "CANCELLED",
            AppError::EngineMissing => "ENGINE_MISSING",
            AppError::FfmpegMissing => "FFMPEG_MISSING",
            AppError::FfmpegBroken(_) => "FFMPEG_BROKEN",
            AppError::VideoRejected { .. } => "VIDEO_REJECTED",
            AppError::JobFailed(_) => "JOB_FAILED",
            AppError::SetFilesMissing => "SET_FILES_MISSING",
            AppError::NoTrainBoxes => "NO_TRAIN_BOXES",
            AppError::ValEmpty => "VAL_EMPTY",
            AppError::WeightsMissing => "WEIGHTS_MISSING",
            AppError::ModelMissing => "MODEL_MISSING",
            AppError::TrainingSetInUse => "TRAINING_SET_IN_USE",
            AppError::TrainingSetHasRuns => "TRAINING_SET_HAS_RUNS",
            AppError::RunNotResumable => "RUN_NOT_RESUMABLE",
            AppError::ResumeVersionMismatch => "RESUME_VERSION_MISMATCH",
            AppError::ClassMismatch { .. } => "CLASS_MISMATCH",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut st = s.serialize_struct("AppError", 2)?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_code_and_message() {
        let json = serde_json::to_value(AppError::InvalidInput("x".into())).unwrap();
        assert_eq!(json["code"], "INVALID_INPUT");
        assert_eq!(json["message"], "invalid input: x");
    }
}
