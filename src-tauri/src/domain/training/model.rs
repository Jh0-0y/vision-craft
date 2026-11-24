use serde::{Deserialize, Serialize};

pub const TILE_RULE: &str = "tiling-v1";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Split {
    Train,
    Val,
}

impl Split {
    pub fn as_str(self) -> &'static str {
        match self {
            Split::Train => "train",
            Split::Val => "val",
        }
    }
}

/// What to do with tiles that end up without boxes.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum EmptyTiles {
    All,
    /// Train only: keep empty tiles up to this background share (val keeps all).
    #[serde(rename_all = "camelCase")]
    Some {
        target_pct: u32,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TileSettings {
    pub size: u32,
    pub stride: u32,
    pub keep_pct: u32,
    pub empty: EmptyTiles,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTrainingSet {
    pub name: String,
    pub dataset_id: String,
    pub seed: u32,
    pub val_pct: u32,
    pub tile: Option<TileSettings>,
    pub bg_warn_pct: u32,
    /// Take reviewed images only (ADR-011 decision 3).
    pub reviewed_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClassNo {
    pub no: u32,
    pub class_id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrainingSet {
    pub id: String,
    pub name: String,
    pub dataset_id: String,
    pub dataset_change_no: i64,
    pub seed: u32,
    pub val_pct: u32,
    pub tile: Option<TileSettings>,
    pub tile_rule: Option<String>,
    pub bg_warn_pct: u32,
    pub classes: Vec<ClassNo>,
    pub excluded_unlabeled: u32,
    pub reviewed_only: bool,
    pub files: String,
    pub created_at: i64,
}

/// One side of the split, counted on originals.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SideCounts {
    pub images: u32,
    /// Images with at least one box.
    pub with_boxes: u32,
    /// Negative images (written as empty `.txt`, learned as background).
    pub negatives: u32,
    pub boxes: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClassCount {
    pub no: u32,
    pub class_id: String,
    pub name: String,
    pub train_boxes: u32,
    pub val_boxes: u32,
    pub train_images: u32,
    pub val_images: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Warning {
    ValEmpty,
    #[serde(rename_all = "camelCase")]
    ClassMissingInVal {
        class_id: String,
    },
    /// False positives can't be measured on val.
    NoValNegatives,
    /// Training won't start (ADR-004 decision 14).
    NoTrainBoxes,
    #[serde(rename_all = "camelCase")]
    BackgroundHigh {
        split: Split,
        pct: u32,
    },
    /// Same threshold, counted on the tiles that go into the folder.
    #[serde(rename_all = "camelCase")]
    TileBackgroundHigh {
        split: Split,
        pct: u32,
    },
}

/// Tiles of one side. Only `used` tiles go into the YOLO folder.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TileCounts {
    pub used: u32,
    /// Used tiles without boxes (background).
    pub empty: u32,
    /// Empty tiles left out by "some" (train only).
    pub dropped: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub train: SideCounts,
    pub val: SideCounts,
    pub classes: Vec<ClassCount>,
    /// `None` when the set isn't tiled.
    pub train_tiles: Option<TileCounts>,
    pub val_tiles: Option<TileCounts>,
    pub excluded_unlabeled: u32,
    pub warnings: Vec<Warning>,
}
