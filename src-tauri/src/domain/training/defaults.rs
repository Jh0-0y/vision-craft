//! Suggested values for the open settings (ADR-008: not evaluated, only suggested). The
//! screen fills its fields from here; what the user picks is stored on the record.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Defaults {
    /// The usual 8:2 split.
    pub val_pct: u32,
    /// Any value reproduces; 0 is as good as any.
    pub seed: u32,
    /// Equal to the default `imgsz` (ADR-004 decision 8).
    pub tile_size: u32,
    /// Tiling rule `tiling-v1`: 80 % of T rounded down to a multiple of 32 (SAHI overlap 0.2).
    pub tile_stride: u32,
    /// Overlap 20 % (ADR-012 decision 11-2), SAHI 0.2.
    pub tile_overlap_pct: u32,
    /// SAHI `min_area_ratio` 0.1.
    pub keep_pct: u32,
    /// Background auto fill share; Ultralytics docs suggest 0–10 % (ADR-012 decision 11).
    pub bg_auto_pct: u32,
    /// Only a notice above this.
    pub bg_warn_pct: u32,
    /// Ultralytics defaults.
    pub epochs: u32,
    pub imgsz: u32,
    pub batch: i32,
    pub train_seed: u32,
}

pub fn stride_for(tile: u32) -> u32 {
    (tile * 8 / 10 / 32 * 32).max(32)
}

/// Stride from the Overlap % the user gives: the overlap in pixels is rounded down.
pub fn stride_from(tile: u32, overlap_pct: u32) -> u32 {
    tile - tile * overlap_pct / 100
}

pub fn defaults() -> Defaults {
    Defaults {
        val_pct: 20,
        seed: 0,
        tile_size: 640,
        tile_stride: stride_for(640),
        tile_overlap_pct: 20,
        keep_pct: 10,
        bg_auto_pct: 10,
        bg_warn_pct: 50,
        epochs: 100,
        imgsz: 640,
        batch: 16,
        train_seed: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stride_is_80_percent_on_the_32_grid() {
        assert_eq!(stride_for(640), 512);
        assert_eq!(stride_for(320), 256);
        assert_eq!(stride_for(1280), 1024);
        assert_eq!(stride_for(352), 256);
        assert_eq!(defaults().tile_stride, 512);
    }

    #[test]
    fn stride_from_overlap() {
        assert_eq!(stride_from(640, 20), 512);
        assert_eq!(stride_from(640, 0), 640);
        assert_eq!(stride_from(320, 20), 256);
        assert_eq!(stride_from(1280, 25), 960);
        assert_eq!(
            stride_from(352, 33),
            236,
            "overlap 116.16 px rounds down to 116"
        );
        let d = defaults();
        assert_eq!(stride_from(d.tile_size, d.tile_overlap_pct), d.tile_stride);
    }
}
