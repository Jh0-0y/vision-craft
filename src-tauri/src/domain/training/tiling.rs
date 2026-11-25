//! Rule `tiling-v1` (vc-ai, docs/heygent/engineering/vc-ai/outputs/2026-11-19-tiling-v1.md):
//! tile positions (section 3), tile labels (5) and the empty-tile pick (6). The Python worker
//! implements the same rule; both pass the document's sections 8-10 exactly.

use crate::shared::error::{AppError, AppResult};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;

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

/// Section 5: rewrites an original YOLO label text for one tile. Same formulas in the same order
/// as the rule (f64, parsed from text) so both implementations write the same bytes.
/// Lines that aren't five numbers are skipped (the app writes them, so none are expected).
pub fn tile_label(txt: &str, w: u32, h: u32, t: Tile, keep_pct: u32) -> String {
    let (iw, ih) = (f64::from(w), f64::from(h));
    let (tx, ty, tw, th) = (
        f64::from(t.x),
        f64::from(t.y),
        f64::from(t.w),
        f64::from(t.h),
    );
    let mut out = String::new();
    for line in txt.lines() {
        let f: Vec<&str> = line.split_whitespace().collect();
        let [class, rest @ ..] = f.as_slice() else {
            continue;
        };
        let Ok(v) = rest
            .iter()
            .map(|x| x.parse::<f64>())
            .collect::<Result<Vec<_>, _>>()
        else {
            continue;
        };
        let [cx, cy, bw, bh] = v[..] else { continue };
        let x1 = ((cx - bw * 0.5) * iw).max(0.0);
        let x2 = ((cx + bw * 0.5) * iw).min(iw);
        let y1 = ((cy - bh * 0.5) * ih).max(0.0);
        let y2 = ((cy + bh * 0.5) * ih).min(ih);
        if !(x2 > x1 && y2 > y1) {
            continue;
        }
        let orig = (x2 - x1) * (y2 - y1);
        let (a1, a2, b1, b2) = (x1.max(tx), x2.min(tx + tw), y1.max(ty), y2.min(ty + th));
        if !(a2 > a1 && b2 > b1) {
            continue;
        }
        let clipped = (a2 - a1) * (b2 - b1);
        if 100.0 * clipped < f64::from(keep_pct) * orig {
            continue;
        }
        let _ = writeln!(
            out,
            "{class} {:.6} {:.6} {:.6} {:.6}",
            ((a1 + a2) * 0.5 - tx) / tw,
            ((b1 + b2) * 0.5 - ty) / th,
            (a2 - a1) / tw,
            (b2 - b1) / th
        );
    }
    out
}

// Sets made before ADR-012 picked empty tiles this way; new sets use `background::fill`.
#[allow(dead_code)]
/// Section 6: which train empty tiles to keep for a background target of `pct` percent,
/// given `n` train tiles with boxes. Returns the picked (image id, tile index) in key order.
pub fn pick_empty<'a>(
    seed: u32,
    empty: &[(&'a str, u32)],
    n: u64,
    pct: u32,
) -> Vec<(&'a str, u32)> {
    let k = (u64::from(pct) * n / u64::from(100 - pct)).min(empty.len() as u64) as usize;
    let mut keyed: Vec<([u8; 32], &str, u32)> = empty
        .iter()
        .map(|&(id, idx)| (Sha256::digest(format!("{seed}:{id}:{idx}")).into(), id, idx))
        .collect();
    keyed.sort();
    keyed
        .into_iter()
        .take(k)
        .map(|(_, id, idx)| (id, idx))
        .collect()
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

    #[test]
    fn label_examples() {
        let wide = |x, y| Tile {
            x,
            y,
            w: 640,
            h: 640,
        };
        type Case = (&'static str, (u32, u32), Tile, u32, &'static str);
        let cases: [Case; 13] = [
            (
                "0 0.0625 0.125 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                10,
                "0 0.200000 0.200000 0.200000 0.200000\n",
            ),
            (
                "1 0.3125 0.125 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                50,
                "1 0.950000 0.200000 0.100000 0.200000\n",
            ),
            (
                "1 0.3125 0.125 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                55,
                "",
            ),
            (
                "1 0.3125 0.125 0.0625 0.125",
                (2048, 1024),
                wide(512, 0),
                50,
                "1 0.200000 0.200000 0.200000 0.200000\n",
            ),
            (
                "0 0.328125 0.125 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                25,
                "0 0.975000 0.200000 0.050000 0.200000\n",
            ),
            (
                "0 0.328125 0.125 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                30,
                "",
            ),
            (
                "0 0.34375 0.125 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                5,
                "",
            ),
            ("0 0.0625 0.125 0 0.125", (2048, 1024), wide(0, 0), 5, ""),
            (
                "0 1 0.125 0.0625 0.125",
                (2048, 1024),
                wide(1408, 0),
                100,
                "0 0.950000 0.200000 0.100000 0.200000\n",
            ),
            (
                "2 0.3125 0.625 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                25,
                "2 0.950000 0.950000 0.100000 0.100000\n",
            ),
            (
                "2 0.3125 0.625 0.0625 0.125",
                (2048, 1024),
                wide(0, 384),
                50,
                "2 0.950000 0.400000 0.100000 0.200000\n",
            ),
            (
                "0 0.28125 0.125 0.0625 0.125",
                (2048, 1024),
                wide(0, 0),
                100,
                "0 0.900000 0.200000 0.200000 0.200000\n",
            ),
            (
                "0 0.5 0.5 0.2 0.2",
                (500, 300),
                Tile {
                    x: 0,
                    y: 0,
                    w: 500,
                    h: 300,
                },
                100,
                "0 0.500000 0.500000 0.200000 0.200000\n",
            ),
        ];
        for (n, (line, (w, h), t, keep, want)) in cases.into_iter().enumerate() {
            assert_eq!(tile_label(line, w, h, t, keep), want, "L{}", n + 1);
        }
        let xs: Vec<u32> = tiles(2048, 1024, 640, 512)
            .unwrap()
            .iter()
            .map(|t| t.x)
            .collect();
        assert_eq!(xs, [0, 512, 1024, 1408, 0, 512, 1024, 1408]);
    }

    #[test]
    fn pick_examples() {
        let empty = [
            ("11", 0),
            ("11", 3),
            ("12", 1),
            ("12", 2),
            ("13", 0),
            ("13", 1),
        ];
        let pick = |seed, n, p| {
            let mut v = pick_empty(seed, &empty, n, p);
            v.sort();
            v
        };
        assert_eq!(pick(0, 20, 10), [("11", 0), ("13", 0)]);
        assert_eq!(pick(0, 20, 15), [("11", 0), ("12", 2), ("13", 0)]);
        assert_eq!(pick(7, 20, 15), [("11", 3), ("12", 1), ("12", 2)]);
        assert_eq!(pick(0, 8, 10), []);
        assert_eq!(pick(0, 9, 10), [("11", 0)]);
        assert_eq!(pick(0, 20, 50).len(), 6);
        assert_eq!(pick(0, 0, 50), []);
        // Key order from the document (first 4 bytes).
        let order: Vec<(&str, u32)> = pick_empty(0, &empty, 100, 50);
        assert_eq!(
            order,
            [
                ("11", 0),
                ("13", 0),
                ("12", 2),
                ("11", 3),
                ("13", 1),
                ("12", 1)
            ]
        );
        assert_eq!(&Sha256::digest("0:11:0")[..4], [0x22, 0xdf, 0xb9, 0xf4]);

        // P8: app-shaped ids (32 hex chars).
        let (a, c, z) = (
            "9a8b7c6d5e4f30211203f4e5d6c7b8a9",
            "c3c95d2a35bb4473bf8d9b8f33a0c971",
            "0f1e2d3c4b5a69788796a5b4c3d2e1f0",
        );
        let p8 = [(z, 1), (c, 2), (c, 0), (a, 3), (a, 0)];
        assert_eq!(pick_empty(42, &p8, 30, 10), [(a, 0), (a, 3), (c, 0)]);
        assert_eq!(
            pick_empty(42, &p8, 1000, 50),
            [(a, 0), (a, 3), (c, 0), (c, 2), (z, 1)]
        );
        assert_eq!(
            &Sha256::digest(format!("42:{a}:0"))[..4],
            [0x62, 0xaf, 0x81, 0xde]
        );
    }
}
