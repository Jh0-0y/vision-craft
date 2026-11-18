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
