//! Reads a YOLO detection dataset folder for import (B4).
//!
//! Only `names` is read from the YAML: its paths and anything else (`download`, …) are ignored and
//! nothing in it runs. Images are any supported files under an `images` folder anywhere inside
//! the chosen folder; each one's labels are at the same path with the last `images` replaced by
//! `labels` and the extension by `.txt` (the Ultralytics rule, which covers both the
//! `images/train` and `train/images` layouts). The folder's train/val split is not kept.

use super::import;
use crate::domain::labeling::{Geom, Shape};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

const MAX_YAML_BYTES: u64 = 1 << 20;
const MAX_LABEL_BYTES: u64 = 16 << 20;
const MAX_CLASSES: usize = 10_000;
const IMAGE_EXTS: [&str; 5] = ["jpg", "jpeg", "png", "bmp", "webp"];

/// Why the folder can't be imported (S05b).
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Problem {
    /// No `*.yaml` / `*.yml` file at the top of the folder.
    NoDataYaml,
    /// The YAML can't be read or has no usable `names`.
    BadDataYaml,
    /// No image under an `images` folder.
    NoImages,
}

/// A box in YOLO form: class number, then center and size relative to the upright image.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct YoloBox {
    pub class: usize,
    pub cx: f64,
    pub cy: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum LabelFile {
    /// No `.txt`: not labeled yet (or negative, if the user asks).
    Missing,
    /// A `.txt` with nothing but blanks: nothing to find, imported as negative.
    Empty,
    /// The usable boxes. Empty when every line was skipped: then the image is not labeled.
    Boxes(Vec<YoloBox>),
}

#[derive(Debug, Clone)]
pub struct Item {
    pub image: PathBuf,
    pub label: LabelFile,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct YoloClass {
    pub index: usize,
    pub name: String,
    /// Boxes of this class in the folder.
    pub boxes: usize,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub images: usize,
    pub with_boxes: usize,
    /// Empty `.txt`: imported as negative.
    pub empty_labels: usize,
    /// No `.txt`: not labeled, or negative when asked.
    pub missing_labels: usize,
    /// A `.txt` whose lines were all skipped: not labeled.
    pub unusable_labels: usize,
    /// Lines that are not a valid box (bad number, class or coordinate).
    pub skipped_lines: usize,
    /// Lines with more than five numbers (polygons, keypoints): skipped.
    pub other_shape_lines: usize,
}

#[derive(Debug, Clone)]
pub struct Scan {
    pub classes: Vec<YoloClass>,
    pub items: Vec<Item>,
    pub summary: Summary,
}

pub fn scan(root: &Path) -> Result<Scan, Problem> {
    let names = read_names(root)?;
    let mut classes: Vec<YoloClass> = names
        .into_iter()
        .enumerate()
        .map(|(index, name)| YoloClass {
            index,
            name,
            boxes: 0,
        })
        .collect();
    let mut summary = Summary::default();
    let mut items = Vec::new();
    for image in import::expand(&[root.to_path_buf()]) {
        let Some(label_path) = label_path(root, &image) else {
            continue;
        };
        let label = read_labels(&label_path, classes.len(), &mut summary);
        summary.images += 1;
        match &label {
            LabelFile::Missing => summary.missing_labels += 1,
            LabelFile::Empty => summary.empty_labels += 1,
            LabelFile::Boxes(b) if b.is_empty() => summary.unusable_labels += 1,
            LabelFile::Boxes(b) => {
                summary.with_boxes += 1;
                for x in b {
                    classes[x.class].boxes += 1;
                }
            }
        }
        items.push(Item { image, label });
    }
    if items.is_empty() {
        return Err(Problem::NoImages);
    }
    Ok(Scan {
        classes,
        items,
        summary,
    })
}

#[derive(Deserialize)]
struct DataYaml {
    names: Names,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Names {
    List(Vec<String>),
    Map(BTreeMap<usize, String>),
}

/// `data.yaml` first, else the first YAML file at the top of the folder.
fn read_names(root: &Path) -> Result<Vec<String>, Problem> {
    let mut yamls: Vec<PathBuf> = std::fs::read_dir(root)
        .map_err(|_| Problem::NoDataYaml)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            matches!(p.extension().and_then(OsStr::to_str), Some("yaml" | "yml"))
                && std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file())
        })
        .collect();
    yamls.sort_by_key(|p| (p.file_stem() != Some(OsStr::new("data")), p.clone()));
    let path = yamls.first().ok_or(Problem::NoDataYaml)?;
    if std::fs::metadata(path).map_or(true, |m| m.len() > MAX_YAML_BYTES) {
        return Err(Problem::BadDataYaml);
    }
    let text = std::fs::read_to_string(path).map_err(|_| Problem::BadDataYaml)?;
    // serde-saphyr's default budget refuses alias bombs and deep nesting.
    let data: DataYaml = serde_saphyr::from_str(&text).map_err(|_| Problem::BadDataYaml)?;
    let names = match data.names {
        Names::List(v) => v,
        Names::Map(m) => {
            let len = m.last_key_value().map_or(0, |(k, _)| k + 1);
            if len > MAX_CLASSES {
                return Err(Problem::BadDataYaml);
            }
            (0..len)
                .map(|i| m.get(&i).cloned().unwrap_or_else(|| i.to_string()))
                .collect()
        }
    };
    if names.is_empty() || names.len() > MAX_CLASSES {
        return Err(Problem::BadDataYaml);
    }
    Ok(names)
}

/// Labels path for an image under an `images` folder inside `root`; `None` for other files.
fn label_path(root: &Path, image: &Path) -> Option<PathBuf> {
    let ext = image.extension()?.to_str()?.to_ascii_lowercase();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return None;
    }
    let rel = image.strip_prefix(root).ok()?;
    let parts: Vec<Component> = rel.components().collect();
    let at = parts
        .iter()
        .rposition(|c| c.as_os_str() == "images")
        .filter(|&i| i + 1 < parts.len())?;
    let mut out = root.to_path_buf();
    for (i, c) in parts.iter().enumerate() {
        out.push(if i == at {
            OsStr::new("labels")
        } else {
            c.as_os_str()
        });
    }
    out.set_extension("txt");
    Some(out)
}

fn read_labels(path: &Path, classes: usize, summary: &mut Summary) -> LabelFile {
    // Only plain files: a symlink could point anywhere on the disk.
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && m.len() <= MAX_LABEL_BYTES => {}
        Ok(m) if m.is_file() => {
            summary.skipped_lines += 1;
            return LabelFile::Boxes(Vec::new());
        }
        _ => return LabelFile::Missing,
    }
    let Ok(bytes) = std::fs::read(path) else {
        return LabelFile::Missing;
    };
    let text = String::from_utf8_lossy(&bytes);
    let mut boxes = Vec::new();
    let mut lines = 0;
    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.is_empty() {
            continue;
        }
        lines += 1;
        if fields.len() > 5 {
            summary.other_shape_lines += 1;
            continue;
        }
        match parse_box(&fields, classes) {
            Some(b) => boxes.push(b),
            None => summary.skipped_lines += 1,
        }
    }
    if lines == 0 {
        LabelFile::Empty
    } else {
        LabelFile::Boxes(boxes)
    }
}

fn parse_box(fields: &[&str], classes: usize) -> Option<YoloBox> {
    let [c, cx, cy, w, h] = fields else {
        return None;
    };
    let class: usize = c.parse().ok()?;
    let num = |s: &str| {
        s.parse::<f64>()
            .ok()
            .filter(|v| v.is_finite() && (0.0..=1.0).contains(v))
    };
    let b = YoloBox {
        class,
        cx: num(cx)?,
        cy: num(cy)?,
        w: num(w)?,
        h: num(h)?,
    };
    (class < classes && b.w > 0.0 && b.h > 0.0).then_some(b)
}

/// Pixel box `(x, y, w, h)` in the upright image, clipped to it. `None` if nothing is left.
pub fn to_pixels(b: &YoloBox, width: u32, height: u32) -> Option<(f64, f64, f64, f64)> {
    let (iw, ih) = (f64::from(width), f64::from(height));
    let x1 = ((b.cx - b.w / 2.0) * iw).clamp(0.0, iw);
    let y1 = ((b.cy - b.h / 2.0) * ih).clamp(0.0, ih);
    let x2 = ((b.cx + b.w / 2.0) * iw).clamp(0.0, iw);
    let y2 = ((b.cy + b.h / 2.0) * ih).clamp(0.0, ih);
    (x2 > x1 && y2 > y1).then_some((x1, y1, x2 - x1, y2 - y1))
}

/// First labels for an imported image: `(shapes, negative)`, or `None` to leave it unlabeled.
/// `class_ids[n]` is the class for YOLO class number `n`.
pub fn first_labels(
    label: &LabelFile,
    class_ids: &[String],
    width: u32,
    height: u32,
    negative_when_missing: bool,
) -> Option<(Vec<Shape>, bool)> {
    match label {
        LabelFile::Empty => Some((Vec::new(), true)),
        LabelFile::Missing => negative_when_missing.then(|| (Vec::new(), true)),
        LabelFile::Boxes(boxes) => {
            let shapes: Vec<Shape> = boxes
                .iter()
                .filter_map(|b| {
                    let (x, y, w, h) = to_pixels(b, width, height)?;
                    Some(Shape {
                        class_id: class_ids[b.class].clone(),
                        geom: Geom::Box { x, y, w, h },
                    })
                })
                .collect();
            (!shapes.is_empty()).then_some((shapes, false))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset::inspect::Format;
    use crate::domain::dataset::inspect::tests::encode;

    fn put(root: &Path, rel: &str, bytes: &[u8]) {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, bytes).unwrap();
    }

    fn names(yaml: &str) -> Result<Vec<String>, Problem> {
        let dir = tempfile::tempdir().unwrap();
        put(dir.path(), "data.yaml", yaml.as_bytes());
        read_names(dir.path())
    }

    #[test]
    fn reads_names_only() {
        assert_eq!(names("names: [car, person]").unwrap(), ["car", "person"]);
        assert_eq!(
            names("path: /etc\ndownload: rm -rf ~\nnames:\n  0: car\n  2: bike").unwrap(),
            ["car", "1", "bike"]
        );
        assert_eq!(names("nc: 2"), Err(Problem::BadDataYaml));
        assert_eq!(names("names: []"), Err(Problem::BadDataYaml));
        assert_eq!(names("names: [a"), Err(Problem::BadDataYaml));
        let bomb = "a: &a [x,x,x,x,x,x,x,x,x]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]\n\
                    c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]\nd: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]\n\
                    e: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d]\nf: &f [*e,*e,*e,*e,*e,*e,*e,*e,*e]\n\
                    g: &g [*f,*f,*f,*f,*f,*f,*f,*f,*f]\nh: &h [*g,*g,*g,*g,*g,*g,*g,*g,*g]\n\
                    names: [*h]";
        assert_eq!(names(bomb), Err(Problem::BadDataYaml));
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_names(dir.path()), Err(Problem::NoDataYaml));
    }

    #[test]
    fn scans_both_layouts_and_sorts_label_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let png = encode(Format::Png, 16, 12);
        put(root, "custom.yml", b"names: [car, person]");
        put(root, "images/train/a.png", &png);
        put(
            root,
            "labels/train/a.txt",
            b"0 0.5 0.5 0.5 0.5\n1 0.1 0.1 0.1 0.1\n",
        );
        put(root, "images/val/b.PNG", &png);
        put(root, "labels/val/b.txt", b"  \n\n");
        put(root, "valid/images/c.png", &png);
        put(
            root,
            "valid/labels/c.txt",
            b"7 0.5 0.5 0.1 0.1\n0 1.5 0.5 0.1 0.1\n0 x 0 0 0\n0 0.1 0.1 0.2 0.2 0.3 0.3\n",
        );
        put(root, "images/d.png", &png);
        put(root, "other/e.png", &png);
        put(root, "images/notes.txt", b"hi");

        let s = scan(root).unwrap();
        let by_name = |n: &str| {
            s.items
                .iter()
                .find(|i| i.image.file_name().unwrap() == n)
                .map(|i| i.label.clone())
        };
        assert_eq!(s.items.len(), 4, "{:?}", s.items);
        assert!(by_name("e.png").is_none());
        assert_eq!(by_name("b.PNG"), Some(LabelFile::Empty));
        assert_eq!(by_name("c.png"), Some(LabelFile::Boxes(vec![])));
        assert_eq!(by_name("d.png"), Some(LabelFile::Missing));
        let Some(LabelFile::Boxes(a)) = by_name("a.png") else {
            panic!()
        };
        assert_eq!(a.len(), 2);
        assert_eq!(
            s.summary,
            Summary {
                images: 4,
                with_boxes: 1,
                empty_labels: 1,
                missing_labels: 1,
                unusable_labels: 1,
                skipped_lines: 3,
                other_shape_lines: 1,
            }
        );
        assert_eq!(
            s.classes.iter().map(|c| c.boxes).collect::<Vec<_>>(),
            [1, 1]
        );
    }

    #[test]
    fn no_images_is_a_problem() {
        let dir = tempfile::tempdir().unwrap();
        put(dir.path(), "data.yaml", b"names: [car]");
        put(dir.path(), "a.png", &encode(Format::Png, 16, 12));
        assert_eq!(scan(dir.path()).err(), Some(Problem::NoImages));
    }

    #[test]
    fn import_end_to_end_with_exif_rotation() {
        use crate::domain::dataset::inspect::tests::jpeg_with_orientation;
        use crate::domain::{dataset, labeling};
        use crate::shared::db;
        use std::sync::atomic::AtomicBool;

        let dir = tempfile::tempdir().unwrap();
        let (src, ws) = (dir.path().join("src"), dir.path().join("ws"));
        std::fs::create_dir_all(&ws).unwrap();
        put(&src, "data.yaml", b"names: [car]\ndownload: touch pwned");
        // Stored 40x20, orientation 6: upright it is 20x40.
        put(&src, "images/r.jpg", &jpeg_with_orientation(40, 20, 6));
        put(&src, "labels/r.txt", b"0 0.5 0.5 0.5 0.25\n");
        put(&src, "images/e.png", &encode(Format::Png, 16, 12));
        put(&src, "labels/e.txt", b"");
        put(&src, "images/m.png", &encode(Format::Png, 16, 12));

        let s = scan(&src).unwrap();
        let mut conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        let ds = dataset::create(&conn, "d").unwrap().id;
        let ids = labeling::resolve_targets(
            &conn,
            &ds,
            &[labeling::ClassTarget::New { name: "car".into() }],
        )
        .unwrap();
        let files: Vec<PathBuf> = s.items.iter().map(|i| i.image.clone()).collect();
        let p = import::run(
            &ws,
            &mut conn,
            &ds,
            &files,
            "yolo",
            &AtomicBool::new(false),
            |_| (),
            &mut |c, i, id, w, h| match first_labels(&s.items[i].label, &ids, w, h, true) {
                Some((shapes, neg)) => labeling::import_labels(c, id, &shapes, neg),
                None => Ok(()),
            },
        )
        .unwrap();
        assert_eq!(p.imported, 3);
        let imgs = dataset::images(&conn, &ds, "").unwrap();
        let by = |n: &str| imgs.iter().find(|i| i.original_name == n).unwrap();
        assert_eq!((by("r.jpg").width, by("r.jpg").height), (20, 40));
        let labels = labeling::get(&conn, &by("r.jpg").id).unwrap();
        assert_eq!(
            labels.shapes[0].geom,
            Geom::Box {
                x: 5.0,
                y: 15.0,
                w: 10.0,
                h: 10.0
            }
        );
        assert_eq!(by("e.png").label_state, "negative");
        // Asked to: a missing label file becomes negative too.
        assert_eq!(by("m.png").label_state, "negative");
        assert!(!dir.path().join("pwned").exists());
        assert_eq!(first_labels(&LabelFile::Missing, &ids, 1, 1, false), None);
    }

    #[test]
    fn pixels_use_the_upright_size_and_clip() {
        let b = YoloBox {
            class: 0,
            cx: 0.5,
            cy: 0.25,
            w: 0.5,
            h: 0.5,
        };
        assert_eq!(to_pixels(&b, 200, 100), Some((50.0, 0.0, 100.0, 50.0)));
        let edge = YoloBox { cx: 1.0, ..b };
        assert_eq!(to_pixels(&edge, 200, 100), Some((150.0, 0.0, 50.0, 50.0)));
    }
}
