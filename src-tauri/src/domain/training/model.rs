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

/// Tile settings of a set. `stride` is what rule `tiling-v1` uses; `overlap_pct` is the Overlap %
/// sets made between ADR-012 and H7 were given (None before and after: stride is given in px).
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TileSettings {
    pub size: u32,
    pub stride: u32,
    pub keep_pct: u32,
    pub overlap_pct: Option<u32>,
}

/// Tiling as the user gives it: Tile Size and stride, both in px (H7, 2026-11-26 replaces
/// ADR-012 decision 11-2's Overlap %).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TileInput {
    pub size: u32,
    pub stride: u32,
}

/// Add Background (ADR-012 decision 11): images picked by hand, then optionally the rest filled
/// automatically up to `auto_pct` % of the training images (tiles when tiled).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Background {
    pub picked: Vec<String>,
    pub auto_fill: bool,
    pub auto_pct: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTrainingSet {
    pub name: String,
    pub dataset_id: String,
    pub seed: u32,
    pub val_pct: u32,
    /// The chosen classes (ADR-012 decision 10); YOLO numbers follow the class order.
    pub class_ids: Vec<String>,
    /// `None` = Add Background off (0 background images).
    pub background: Option<Background>,
    pub tile: Option<TileInput>,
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
    pub background: Option<Background>,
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
    /// Images without a box of a chosen class (written as empty `.txt`, learned as background).
    pub background: u32,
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

/// Why val holds under half its share (ADR-015 decisions 1 and 3).
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ValShort {
    /// One image or one short video: nothing to split.
    OneGroup,
    /// The groups (an original with its tiles, a video span) are so big that one more would
    /// put over half of everything in val.
    BigGroups { groups: u32 },
}

/// Tiles of one side. Only `used` tiles go into the YOLO folder.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TileCounts {
    pub used: u32,
    /// Used tiles without boxes (background).
    pub empty: u32,
    /// Tiles without a chosen-class box left out (Background not asked for or over the share).
    pub dropped: u32,
    /// Tiles left out because a chosen-class box was cut away at their edge.
    pub cut: u32,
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

/// One image of a built set's snapshot, for the read-only result view (ADR-012 decision 11-2).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetImageItem {
    pub image_id: String,
    pub split: Split,
    /// `None` for a training image, else "picked" or "auto".
    pub background: Option<String>,
    /// Tiles that go into the folder; `None` when the set isn't tiled.
    pub tiles: Option<u32>,
    /// Classes of its chosen-class boxes as they were when the set was made, one per box.
    pub class_ids: Vec<String>,
    pub width: u32,
    pub height: u32,
    /// Where the original sits in the set folder (`images/train/<id>.jpg`); `None` for a tiled
    /// set's train originals, which go in as tiles only.
    pub file: Option<String>,
    /// The chosen-class boxes as made, on the original.
    pub boxes: Vec<SetBox>,
    /// The tiles that go into the folder, in tile order; `None` when not tiled.
    pub tile_list: Option<Vec<SetTile>>,
}

/// A box as written to the set, 0..1 of its image (or tile), top-left corner.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetBox {
    pub class_id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A used tile: where it sits in the original (px), its file and its boxes as written.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetTile {
    pub idx: u32,
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
    pub file: String,
    pub boxes: Vec<SetBox>,
}

/// Numbers the sheet shows before a set is made: what the chosen classes give, the Background
/// candidates by kind, and how many the auto fill would add. Counted in tiles when tiled.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub training: u32,
    /// Candidates with boxes of other classes only / with no boxes at all.
    pub other: u32,
    pub empty: u32,
    pub picked: u32,
    pub auto: u32,
    /// The split `create` will make (tiles when tiled), Background included; frames dropped at a
    /// train/val edge are in neither (F21).
    pub train: u32,
    pub val: u32,
    /// Frames left out at a train/val span edge, in the same unit.
    pub dropped: u32,
    /// Set when val holds under half its share.
    pub val_short: Option<ValShort>,
    /// Candidate images for picking by hand (always whole images), with `other` marking the
    /// "Other Classes" filter.
    pub candidates: Vec<Candidate>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub image_id: String,
    pub other: bool,
}
