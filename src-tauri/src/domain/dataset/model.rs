use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Dataset {
    pub id: String,
    pub name: String,
    /// Visible (not hidden) images.
    pub image_count: i64,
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
}
