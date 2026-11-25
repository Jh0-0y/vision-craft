use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Dataset {
    pub id: String,
    pub name: String,
    /// Visible (not hidden) images.
    pub image_count: i64,
    /// Visible images by label state; the rest are not labeled yet.
    pub labeled_count: i64,
    pub negative_count: i64,
    /// Visible labeled or negative images marked reviewed (ADR-011 decision 1).
    pub reviewed_count: i64,
    pub created_at: i64,
}

/// One row of the image list (S03).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImageItem {
    pub id: String,
    pub original_name: String,
    /// After EXIF orientation.
    pub width: i64,
    pub height: i64,
    pub imported_at: i64,
    /// `none`, `labeled` or `negative`.
    pub label_state: String,
    /// Classes in the current labels.
    pub class_ids: Vec<String>,
    /// Shapes in the current labels.
    pub shape_count: i64,
    /// ADR-011 decision 1. Never true without labels.
    pub reviewed: bool,
    /// A person saved or imported labels at least once (any revision other than `auto`).
    pub human: bool,
    /// `files`, `yolo` or `video`.
    pub source: String,
    /// Video file name, or the YOLO folder path the image first came in from.
    pub source_name: Option<String>,
    /// Video frames only.
    pub frame_no: Option<i64>,
    pub time_ms: Option<f64>,
}
