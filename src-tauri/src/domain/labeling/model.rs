use serde::{Deserialize, Serialize};

/// Geometry of one annotation, in pixels of the upright (EXIF-applied) image.
/// Polygons, rotated boxes, keypoints and image-level classes join here as new kinds.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Geom {
    Box { x: f64, y: f64, w: f64, h: f64 },
}

impl Geom {
    /// Value stored in `annotations.kind`.
    pub fn kind(&self) -> &'static str {
        match self {
            Geom::Box { .. } => "box",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Shape {
    pub class_id: String,
    #[serde(flatten)]
    pub geom: Geom,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LabelState {
    None,
    Labeled,
    Negative,
}

impl LabelState {
    pub fn as_str(self) -> &'static str {
        match self {
            LabelState::None => "none",
            LabelState::Labeled => "labeled",
            LabelState::Negative => "negative",
        }
    }
}

/// The current revision of one image's labels.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    /// `None` before the first save; pass it back as `base_rev`.
    pub rev: Option<i64>,
    pub negative: bool,
    pub shapes: Vec<Shape>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Class {
    pub id: String,
    pub name: String,
    /// Palette slot; the screen maps it to a design token.
    pub color: i64,
    /// Visible images whose current labels use this class.
    pub image_count: i64,
    /// Boxes of this class in those images' current labels.
    pub box_count: i64,
}

/// Result of marking or unmarking many images as negative.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NegativeResult {
    pub changed: usize,
    /// Images with shapes: they cannot be marked negative.
    pub refused: usize,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewResult {
    pub changed: usize,
    /// Images without labels: they have nothing to review.
    pub unlabeled: usize,
}

/// Where an imported class goes: a class already in the dataset or a new one.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ClassTarget {
    #[serde(rename_all = "camelCase")]
    Existing {
        class_id: String,
    },
    New {
        name: String,
    },
}
