//! Checks a candidate image before import. The extension is ignored: the format comes from the
//! magic number, and the whole file is decoded so broken files never reach a dataset.

use image::{ImageDecoder, ImageFormat, ImageReader, Limits};
use serde::Serialize;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

pub const MIN_SIDE: u32 = 10;
/// Largest W×H accepted (the training side refuses bigger images).
pub const MAX_PIXELS: u64 = 89_478_485;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Reject {
    UnsupportedFormat,
    TooSmall,
    TooLarge,
    /// More bytes than `vcmedia` serves whole (`media::FULL_CAP`).
    FileTooBig,
    /// JPEG that does not end with `FF D9`.
    TruncatedJpeg,
    CmykJpeg,
    Corrupt,
    Unreadable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Jpeg,
    Png,
    Bmp,
    Webp,
}

impl Format {
    /// Value stored in `images.format`.
    pub fn as_str(self) -> &'static str {
        match self {
            Format::Jpeg => "jpeg",
            Format::Png => "png",
            Format::Bmp => "bmp",
            Format::Webp => "webp",
        }
    }

    /// Extension of the copy in `media/`, from the checked format (not the user's name).
    pub fn ext(self) -> &'static str {
        match self {
            Format::Jpeg => "jpg",
            other => other.as_str(),
        }
    }

    fn image_format(self) -> ImageFormat {
        match self {
            Format::Jpeg => ImageFormat::Jpeg,
            Format::Png => ImageFormat::Png,
            Format::Bmp => ImageFormat::Bmp,
            Format::Webp => ImageFormat::WebP,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Inspected {
    pub format: Format,
    /// Size after EXIF orientation (orientations 5–8 swap width and height).
    pub width: u32,
    pub height: u32,
    /// EXIF orientation 1–8.
    pub orientation: u8,
    pub bytes: u64,
}

pub fn sniff(head: &[u8]) -> Option<Format> {
    if head.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(Format::Jpeg)
    } else if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(Format::Png)
    } else if head.starts_with(b"BM") {
        Some(Format::Bmp)
    } else if head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        Some(Format::Webp)
    } else {
        None
    }
}

pub fn inspect(path: &Path) -> Result<Inspected, Reject> {
    let mut file = std::fs::File::open(path).map_err(|_| Reject::Unreadable)?;
    let bytes = file.metadata().map_err(|_| Reject::Unreadable)?.len();
    if bytes > crate::domain::media::FULL_CAP {
        return Err(Reject::FileTooBig);
    }
    let mut head = [0u8; 12];
    let n = read_up_to(&mut file, &mut head)?;
    let format = sniff(&head[..n]).ok_or(Reject::UnsupportedFormat)?;

    if format == Format::Jpeg {
        let mut tail = [0u8; 2];
        file.seek(SeekFrom::End(-2)).map_err(|_| Reject::Corrupt)?;
        file.read_exact(&mut tail).map_err(|_| Reject::Corrupt)?;
        if tail != [0xFF, 0xD9] {
            return Err(Reject::TruncatedJpeg);
        }
        file.seek(SeekFrom::Start(0))
            .map_err(|_| Reject::Unreadable)?;
        if jpeg_components(&mut BufReader::new(&mut file))? == 4 {
            return Err(Reject::CmykJpeg);
        }
    }

    file.seek(SeekFrom::Start(0))
        .map_err(|_| Reject::Unreadable)?;
    let mut reader = ImageReader::with_format(BufReader::new(file), format.image_format());
    reader.limits(Limits::default());
    let mut decoder = reader.into_decoder().map_err(|_| Reject::Corrupt)?;
    let (w, h) = decoder.dimensions();
    if w < MIN_SIDE || h < MIN_SIDE {
        return Err(Reject::TooSmall);
    }
    if u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err(Reject::TooLarge);
    }
    // A broken EXIF block is not worth rejecting the picture for: treat it as upright.
    let orientation = decoder.orientation().map_or(1, |o| o.to_exif());
    let (width, height) = if (5..=8).contains(&orientation) {
        (h, w)
    } else {
        (w, h)
    };
    let mut buf = vec![0u8; decoder.total_bytes() as usize];
    decoder.read_image(&mut buf).map_err(|_| Reject::Corrupt)?;
    Ok(Inspected {
        format,
        width,
        height,
        orientation,
        bytes,
    })
}

fn read_up_to(r: &mut impl Read, buf: &mut [u8]) -> Result<usize, Reject> {
    let mut n = 0;
    while n < buf.len() {
        match r.read(&mut buf[n..]).map_err(|_| Reject::Unreadable)? {
            0 => break,
            k => n += k,
        }
    }
    Ok(n)
}

/// Component count from the first SOF marker (4 means CMYK/YCCK).
fn jpeg_components(r: &mut impl Read) -> Result<u8, Reject> {
    let mut byte = || -> Result<u8, Reject> {
        let mut b = [0u8; 1];
        r.read_exact(&mut b).map_err(|_| Reject::Corrupt)?;
        Ok(b[0])
    };
    if byte()? != 0xFF || byte()? != 0xD8 {
        return Err(Reject::Corrupt);
    }
    loop {
        if byte()? != 0xFF {
            return Err(Reject::Corrupt);
        }
        let mut marker = byte()?;
        while marker == 0xFF {
            marker = byte()?;
        }
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        if marker == 0xDA || marker == 0xD9 {
            return Err(Reject::Corrupt); // scan or end before any frame header
        }
        let len = u16::from_be_bytes([byte()?, byte()?]);
        if len < 2 {
            return Err(Reject::Corrupt);
        }
        let is_sof = (0xC0..=0xCF).contains(&marker) && ![0xC4, 0xC8, 0xCC].contains(&marker);
        if is_sof {
            // precision(1) height(2) width(2) components(1)
            for _ in 0..5 {
                byte()?;
            }
            return byte();
        }
        for _ in 0..len - 2 {
            byte()?;
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use image::{ImageEncoder, RgbImage};

    pub fn encode(format: Format, w: u32, h: u32) -> Vec<u8> {
        let img = RgbImage::from_fn(w, h, |x, y| image::Rgb([(x * 9) as u8, (y * 7) as u8, 90]));
        let mut out = Vec::new();
        let (raw, et) = (img.as_raw(), image::ExtendedColorType::Rgb8);
        match format {
            Format::Jpeg => image::codecs::jpeg::JpegEncoder::new(&mut out)
                .write_image(raw, w, h, et)
                .unwrap(),
            Format::Png => image::codecs::png::PngEncoder::new(&mut out)
                .write_image(raw, w, h, et)
                .unwrap(),
            Format::Bmp => image::codecs::bmp::BmpEncoder::new(&mut out)
                .write_image(raw, w, h, et)
                .unwrap(),
            Format::Webp => image::codecs::webp::WebPEncoder::new_lossless(&mut out)
                .write_image(raw, w, h, et)
                .unwrap(),
        }
        out
    }

    /// JPEG with an EXIF APP1 segment carrying `orientation`.
    pub fn jpeg_with_orientation(w: u32, h: u32, orientation: u8) -> Vec<u8> {
        let jpeg = encode(Format::Jpeg, w, h);
        let mut tiff = b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0".to_vec();
        tiff.extend([orientation, 0, 0, 0, 0, 0, 0]);
        let mut out = jpeg[..2].to_vec();
        out.extend([0xFF, 0xE1]);
        out.extend(((tiff.len() + 2) as u16).to_be_bytes());
        out.extend(tiff);
        out.extend(&jpeg[2..]);
        out
    }

    pub fn fixture(name: &str) -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/images")
            .join(name)
    }

    fn check(bytes: &[u8], name: &str) -> Result<Inspected, Reject> {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join(name);
        std::fs::write(&p, bytes).unwrap();
        inspect(&p)
    }

    #[test]
    fn byte_cap_is_the_media_full_cap() {
        let cap = crate::domain::media::FULL_CAP;
        let mut at_cap = encode(Format::Png, 16, 12);
        at_cap.resize(cap as usize, 0); // trailing bytes after IEND are ignored by the decoder
        assert_eq!(check(&at_cap, "a.png").unwrap().bytes, cap);
        at_cap.push(0);
        assert_eq!(check(&at_cap, "a.png"), Err(Reject::FileTooBig));
    }

    #[test]
    fn accepts_four_formats_by_content() {
        for f in [Format::Jpeg, Format::Png, Format::Bmp, Format::Webp] {
            let got = check(&encode(f, 16, 12), "x.bin").unwrap();
            assert_eq!(
                (got.format, got.width, got.height, got.orientation),
                (f, 16, 12, 1)
            );
        }
        // A PNG renamed to .jpg is still a PNG.
        assert_eq!(
            check(&encode(Format::Png, 16, 12), "a.jpg").unwrap().format,
            Format::Png
        );
        assert_eq!(
            check(b"GIF89a.......", "a.png"),
            Err(Reject::UnsupportedFormat)
        );
        assert_eq!(check(b"", "a.png"), Err(Reject::UnsupportedFormat));
    }

    #[test]
    fn size_limits() {
        assert_eq!(
            check(&encode(Format::Png, 9, 20), "a"),
            Err(Reject::TooSmall)
        );
        assert_eq!(
            check(&encode(Format::Png, 20, 9), "a"),
            Err(Reject::TooSmall)
        );
        assert!(check(&encode(Format::Png, 10, 10), "a").is_ok());
        // Header-only PNG claiming MAX_PIXELS + 1 (prime, so 1 × N): rejected before decoding.
        let mut png = encode(Format::Png, 10, 10);
        png[16..20].copy_from_slice(&1u32.to_be_bytes());
        png[20..24].copy_from_slice(&((MAX_PIXELS + 1) as u32).to_be_bytes());
        let r = check(&png, "a");
        assert!(matches!(
            r,
            Err(Reject::TooSmall | Reject::TooLarge | Reject::Corrupt)
        ));
        let mut png = encode(Format::Png, 10, 10);
        png[16..20].copy_from_slice(&10_000u32.to_be_bytes());
        png[20..24].copy_from_slice(&8_948u32.to_be_bytes()); // 89,480,000 > MAX
        assert!(matches!(
            check(&png, "a"),
            Err(Reject::TooLarge | Reject::Corrupt)
        ));
    }

    #[test]
    fn rejects_truncated_cmyk_and_corrupt() {
        let jpeg = encode(Format::Jpeg, 16, 12);
        assert_eq!(
            check(&jpeg[..jpeg.len() - 2], "a"),
            Err(Reject::TruncatedJpeg)
        );
        assert_eq!(inspect(&fixture("cmyk.jpg")), Err(Reject::CmykJpeg));
        let mut broken = encode(Format::Png, 16, 12);
        let mid = broken.len() / 2;
        broken[mid..mid + 8].fill(0x55);
        assert_eq!(check(&broken, "a"), Err(Reject::Corrupt));
        let mut jpeg_body_gone = jpeg[..jpeg.len() / 3].to_vec();
        jpeg_body_gone.extend([0xFF, 0xD9]);
        assert!(check(&jpeg_body_gone, "a").is_err());
    }

    #[test]
    fn exif_orientation_swaps_size() {
        for o in 1..=8u8 {
            let got = check(&jpeg_with_orientation(16, 12, o), "a").unwrap();
            assert_eq!(got.orientation, o);
            let want = if o >= 5 { (12, 16) } else { (16, 12) };
            assert_eq!((got.width, got.height), want, "orientation {o}");
        }
    }
}
