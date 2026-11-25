//! Save Result… (UI-58, F26): the original with the boxes the screen shows, as one PNG.

use crate::shared::error::{AppError, AppResult};
use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use serde::Deserialize;
use std::io::Cursor;

/// A box as the screen shows it: original pixels and its class color (`#RRGGBB`, the
/// `--category-N` token the screen resolved).
#[derive(Debug, Clone, Deserialize)]
pub struct ResultBox {
    pub xyxy: [f64; 4],
    pub color: String,
}

fn rgb(hex: &str) -> AppResult<Rgba<u8>> {
    let bad = || AppError::InvalidInput(format!("bad color: {hex}"));
    let h = hex
        .strip_prefix('#')
        .filter(|h| h.len() == 6)
        .ok_or_else(bad)?;
    let v = u32::from_str_radix(h, 16).map_err(|_| bad())?;
    Ok(Rgba([(v >> 16) as u8, (v >> 8) as u8, v as u8, 255]))
}

/// Strokes every box (no tile grid, no names) on `img` and encodes a PNG. The line is about
/// 2 screen px on a fitted view: 1/400 of the long side, at least 2 px.
pub fn draw(img: DynamicImage, boxes: &[ResultBox]) -> AppResult<Vec<u8>> {
    let mut img: RgbaImage = img.into_rgba8();
    let (w, h) = img.dimensions();
    let t = (w.max(h) / 400).max(2) as i64;
    for b in boxes {
        let c = rgb(&b.color)?;
        let clamp = |v: f64, max: u32| (v.round() as i64).clamp(0, i64::from(max) - 1);
        let (x1, y1) = (clamp(b.xyxy[0], w), clamp(b.xyxy[1], h));
        let (x2, y2) = (clamp(b.xyxy[2], w), clamp(b.xyxy[3], h));
        let mut fill = |xa: i64, ya: i64, xb: i64, yb: i64| {
            for y in ya.max(0)..=yb.min(i64::from(h) - 1) {
                for x in xa.max(0)..=xb.min(i64::from(w) - 1) {
                    img.put_pixel(x as u32, y as u32, c);
                }
            }
        };
        // Inside the box edge, so a box at the border still shows its full line.
        fill(x1, y1, x2, y1 + t - 1);
        fill(x1, y2 - t + 1, x2, y2);
        fill(x1, y1, x1 + t - 1, y2);
        fill(x2 - t + 1, y1, x2, y2);
    }
    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
        .map_err(|e| AppError::InvalidInput(format!("png encode: {e}")))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strokes_boxes_in_their_color_and_leaves_the_inside() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::new(100, 50));
        let b = ResultBox {
            xyxy: [10.0, 10.0, 40.0, 30.0],
            color: "#2A78D6".into(),
        };
        let png = draw(img, &[b]).unwrap();
        let out = image::load_from_memory(&png).unwrap().into_rgba8();
        assert_eq!(out.dimensions(), (100, 50));
        assert_eq!(out.get_pixel(10, 10).0, [0x2A, 0x78, 0xD6, 255]);
        assert_eq!(out.get_pixel(40, 30).0, [0x2A, 0x78, 0xD6, 255]);
        assert_eq!(out.get_pixel(25, 20).0, [0, 0, 0, 255], "inside untouched");
        assert_eq!(out.get_pixel(5, 5).0, [0, 0, 0, 255], "outside untouched");
        let bad = ResultBox {
            xyxy: [0.0; 4],
            color: "red".into(),
        };
        assert!(draw(DynamicImage::new_rgb8(4, 4), &[bad]).is_err());
    }
}
