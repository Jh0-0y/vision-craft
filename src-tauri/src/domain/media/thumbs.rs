//! Display thumbnails: long side 320 px JPEG, EXIF orientation applied, made on first request
//! under `cache/thumbs/`. Safe to delete; they are made again.

use crate::domain::workspace::{self, THUMBS_DIR};
use crate::shared::error::{AppError, AppResult};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const LONG_SIDE: u32 = 320;
const QUALITY: u8 = 80;
/// At most 4 decodes at once (a big image needs a few hundred MB), and one per image ID.
static MAKING: [Mutex<()>; 4] = [const { Mutex::new(()) }; 4];

/// Path of the thumbnail for `image_id`, making it from `original` when missing.
/// `image_id` must already be checked as a plain ID.
pub fn ensure(root: &Path, image_id: &str, original: &Path, format: &str) -> AppResult<PathBuf> {
    let rel = format!("{THUMBS_DIR}/{image_id}.jpg");
    if let Ok(p) = workspace::resolve_inside(root, &rel) {
        return Ok(p);
    }
    let _making = MAKING[usize::from(image_id.as_bytes()[0]) % MAKING.len()]
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Ok(p) = workspace::resolve_inside(root, &rel) {
        return Ok(p); // made while we waited
    }
    let dir = workspace::resolve_inside(root, THUMBS_DIR).or_else(|_| {
        std::fs::create_dir_all(root.join(THUMBS_DIR))?;
        workspace::resolve_inside(root, THUMBS_DIR)
    })?;
    let thumb = make(original, format)?;
    // Unique temp name so two requests for the same image never write the same file.
    let tmp = dir.join(format!(
        ".{image_id}.{}.part",
        crate::domain::dataset::new_id()
    ));
    let out = std::fs::File::create(&tmp)?;
    let written = image::codecs::jpeg::JpegEncoder::new_with_quality(out, QUALITY)
        .encode_image(&thumb)
        .map_err(|e| AppError::InvalidInput(format!("thumbnail encode: {e}")))
        .and_then(|()| Ok(std::fs::rename(&tmp, dir.join(format!("{image_id}.jpg")))?));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written?;
    workspace::resolve_inside(root, &rel)
}

fn make(original: &Path, format: &str) -> AppResult<DynamicImage> {
    let img = decode(original, format)?;
    let img = if img.width().max(img.height()) > LONG_SIDE {
        img.thumbnail(LONG_SIDE, LONG_SIDE)
    } else {
        img
    };
    // JPEG has no alpha.
    Ok(DynamicImage::ImageRgb8(img.into_rgb8()))
}

/// The original at full size, turned by its EXIF orientation (the pixels boxes use).
pub fn decode(original: &Path, format: &str) -> AppResult<DynamicImage> {
    let format = ImageFormat::from_extension(match format {
        "jpeg" => "jpg",
        f => f,
    })
    .ok_or_else(|| AppError::InvalidInput(format!("unknown format: {format}")))?;
    let bad = |e: image::ImageError| AppError::InvalidInput(format!("image decode: {e}"));
    let file = std::fs::File::open(original)?;
    let mut decoder = ImageReader::with_format(BufReader::new(file), format)
        .into_decoder()
        .map_err(bad)?;
    let orientation = decoder.orientation().ok();
    let mut img = DynamicImage::from_decoder(decoder).map_err(bad)?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    Ok(img)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset::inspect::Format;
    use crate::domain::dataset::inspect::tests::{encode, jpeg_with_orientation};

    #[test]
    fn makes_once_with_orientation_and_long_side() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let src = root.join("a.jpg");
        // 640×400 stored, orientation 6 → shown 400×640 → thumb 200×320.
        std::fs::write(&src, jpeg_with_orientation(640, 400, 6)).unwrap();
        let id = "0123456789abcdef0123456789abcdef";
        let p = ensure(&root, id, &src, "jpeg").unwrap();
        let img = image::open(&p).unwrap();
        assert_eq!((img.width(), img.height()), (200, 320));
        let made = std::fs::metadata(&p).unwrap().modified().unwrap();
        // Second call reuses the file; no temp files left behind.
        std::fs::remove_file(&src).unwrap();
        let again = ensure(&root, id, &src, "jpeg").unwrap();
        assert_eq!(std::fs::metadata(&again).unwrap().modified().unwrap(), made);
        assert_eq!(std::fs::read_dir(p.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn small_images_keep_their_size() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let src = root.join("a.png");
        std::fs::write(&src, encode(Format::Png, 40, 20)).unwrap();
        let p = ensure(&root, "ab".repeat(16).as_str(), &src, "png").unwrap();
        let img = image::open(&p).unwrap();
        assert_eq!((img.width(), img.height()), (40, 20));
    }
}
