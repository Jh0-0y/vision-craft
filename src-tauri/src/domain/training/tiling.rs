//! Tile positions, rule `tiling-v1` (vc-ai, docs/heygent/engineering/vc-ai/outputs/2026-11-18-tiling-rule-draft.md).
//! The Python worker implements the same rule; both pass the rule document's examples. Integers only.

use crate::shared::error::{AppError, AppResult};

/// One tile in original pixels: covers x <= col < x + w, y <= row < y + h.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tile {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

fn axis(len: u32, t: u32, s: u32) -> (Vec<u32>, u32) {
    if len <= t {
        return (vec![0], len);
    }
    let n = (len - t).div_ceil(s) + 1;
    let mut starts: Vec<u32> = (0..n - 1).map(|i| i * s).collect();
    starts.push(len - t); // the last tile is pulled inside so it ends at the edge
    (starts, t)
}

/// Rows outside, columns inside; the index in this list is the tile number.
pub fn tiles(w: u32, h: u32, t: u32, s: u32) -> AppResult<Vec<Tile>> {
    if w < 1 || h < 1 || t == 0 || !t.is_multiple_of(32) || s < 1 || s > t {
        return Err(AppError::InvalidInput(format!(
            "bad tiling input {w}x{h} T={t} S={s}"
        )));
    }
    let (xs, tw) = axis(w, t, s);
    let (ys, th) = axis(h, t, s);
    Ok(ys
        .iter()
        .flat_map(|&y| xs.iter().map(move |&x| Tile { x, y, w: tw, h: th }))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(v: &[(u32, u32, u32, u32)]) -> Vec<Tile> {
        v.iter().map(|&(x, y, w, h)| Tile { x, y, w, h }).collect()
    }

    #[test]
    fn rule_examples() {
        let t = |w, h, t, s| tiles(w, h, t, s).unwrap();
        assert_eq!(t(640, 640, 640, 512), list(&[(0, 0, 640, 640)]));
        assert_eq!(
            t(1920, 1080, 640, 512),
            list(&[
                (0, 0, 640, 640),
                (512, 0, 640, 640),
                (1024, 0, 640, 640),
                (1280, 0, 640, 640),
                (0, 440, 640, 640),
                (512, 440, 640, 640),
                (1024, 440, 640, 640),
                (1280, 440, 640, 640),
            ])
        );
        assert_eq!(t(500, 300, 640, 512), list(&[(0, 0, 500, 300)]));
        assert_eq!(
            t(1280, 640, 640, 640),
            list(&[(0, 0, 640, 640), (640, 0, 640, 640)])
        );
        assert_eq!(
            t(1300, 700, 640, 640),
            list(&[
                (0, 0, 640, 640),
                (640, 0, 640, 640),
                (660, 0, 640, 640),
                (0, 60, 640, 640),
                (640, 60, 640, 640),
                (660, 60, 640, 640),
            ])
        );
        assert_eq!(
            t(2000, 500, 640, 512),
            list(&[
                (0, 0, 640, 500),
                (512, 0, 640, 500),
                (1024, 0, 640, 500),
                (1360, 0, 640, 500)
            ])
        );
        assert_eq!(
            t(641, 640, 640, 512),
            list(&[(0, 0, 640, 640), (1, 0, 640, 640)])
        );
        let big = t(4000, 3000, 1024, 768);
        assert_eq!(big.len(), 20);
        let xs: Vec<u32> = big[..5].iter().map(|t| t.x).collect();
        let ys: Vec<u32> = big.iter().step_by(5).map(|t| t.y).collect();
        assert_eq!(xs, [0, 768, 1536, 2304, 2976]);
        assert_eq!(ys, [0, 768, 1536, 1976]);
        assert!(big.iter().all(|t| t.w == 1024 && t.h == 1024));
        assert_eq!(
            big[19],
            Tile {
                x: 2976,
                y: 1976,
                w: 1024,
                h: 1024
            }
        );
    }

    #[test]
    fn rule_errors() {
        for (w, h, t, s) in [
            (1920, 1080, 640, 700),
            (1920, 1080, 640, 0),
            (1920, 1080, 600, 512),
            (0, 1080, 640, 512),
        ] {
            assert!(tiles(w, h, t, s).is_err(), "{w} {h} {t} {s}");
        }
    }
}
