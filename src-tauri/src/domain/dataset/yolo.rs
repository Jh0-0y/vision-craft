//! Reads a YOLO detection dataset folder for import (B4).
//!
//! Only `names` is read from the YAML: its paths and anything else (`download`, …) are ignored and
//! nothing in it runs. Without a YAML, `classes.txt` (one name per line) gives the names.
//! Images are any supported files under an `images` folder anywhere inside the chosen folder;
//! each one's labels are at the same path with the last `images` replaced by `labels` and the
//! extension by `.txt` (the Ultralytics rule, which covers both the `images/train` and
//! `train/images` layouts). A folder with no `images` folder is flat: labels sit next to their
//! images. The folder's train/val split is not kept.
//!
//! Importing again is idempotent (PM rule, piece 4): an image whose content is already in the
//! dataset is not added again; its labels go on only when it has none, and replace different
//! ones only when the user asks.

use super::import::{self, Applied, Progress};
use super::repository;
use crate::domain::labeling::{self, Judged};
use crate::domain::labeling::{Geom, Shape};
use crate::shared::error::AppResult;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::AtomicBool;

const MAX_YAML_BYTES: u64 = 1 << 20;
const MAX_LABEL_BYTES: u64 = 16 << 20;
const MAX_CLASSES: usize = 10_000;
const IMAGE_EXTS: [&str; 5] = ["jpg", "jpeg", "png", "bmp", "webp"];

/// Why the folder can't be imported (S05b).
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Problem {
    /// No `*.yaml` / `*.yml` and no `classes.txt` at the top of the folder.
    NoDataYaml,
    /// `classes.txt` is too big, empty or has a blank name.
    BadClassesTxt,
    /// The YAML can't be read or has no usable `names`.
    BadDataYaml,
    /// No image under an `images` folder.
    NoImages,
    /// The zip can't be read, or holds a kind of compression the app doesn't read.
    BadZip,
}

impl Problem {
    /// The class names are missing or unreadable: the user names the classes instead (UI-14 ②).
    pub fn names_only(self) -> bool {
        matches!(
            self,
            Self::NoDataYaml | Self::BadDataYaml | Self::BadClassesTxt
        )
    }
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

/// Images whose usable boxes have exactly these class numbers (sorted): lets the page count
/// Objects and Empty again when classes are ignored.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BoxSet {
    pub classes: Vec<usize>,
    pub images: usize,
}

#[derive(Debug, Clone)]
pub struct Scan {
    /// The chosen folder or zip, recorded with the import.
    pub origin: PathBuf,
    pub classes: Vec<YoloClass>,
    /// Why there are no class names; the classes then come from the numbers in the labels and
    /// have empty names.
    pub names_problem: Option<Problem>,
    pub items: Vec<Item>,
    pub summary: Summary,
    pub box_sets: Vec<BoxSet>,
    /// A zip's unpacked copy, deleted with the last clone of the scan (kept only for its drop).
    #[allow(dead_code)]
    pub unpacked: Option<std::sync::Arc<crate::shared::copy_in::Scratch>>,
}

pub fn scan(root: &Path) -> Result<Scan, Problem> {
    let (names, names_problem) = match read_names(root) {
        Ok(n) => (Some(n), None),
        Err(p) if p.names_only() => (None, Some(p)),
        Err(p) => return Err(p),
    };
    // Without names any class number counts; the classes are those the labels use.
    let limit = names.as_ref().map_or(MAX_CLASSES, Vec::len);
    let mut classes: Vec<YoloClass> = names
        .unwrap_or_default()
        .into_iter()
        .enumerate()
        .map(|(index, name)| YoloClass {
            index,
            name,
            boxes: 0,
        })
        .collect();
    let mut sets: BTreeMap<Vec<usize>, usize> = BTreeMap::new();
    let mut summary = Summary::default();
    let mut items = Vec::new();
    let files = import::expand(&[root.to_path_buf()]);
    let flat = !files.iter().any(|f| label_path(root, f).is_some());
    let mut dirs = Dirs::default();
    for image in files {
        let label_path = if flat {
            is_image(&image).then(|| image.with_extension("txt"))
        } else {
            label_path(root, &image)
        };
        let Some(label_path) = label_path else {
            continue;
        };
        let label_path = dirs.find(label_path);
        let label = read_labels(&label_path, limit, &mut summary);
        summary.images += 1;
        match &label {
            LabelFile::Missing => summary.missing_labels += 1,
            LabelFile::Empty => summary.empty_labels += 1,
            LabelFile::Boxes(b) if b.is_empty() => summary.unusable_labels += 1,
            LabelFile::Boxes(b) => {
                summary.with_boxes += 1;
                for x in b {
                    while classes.len() <= x.class {
                        let index = classes.len();
                        classes.push(YoloClass {
                            index,
                            name: String::new(),
                            boxes: 0,
                        });
                    }
                    classes[x.class].boxes += 1;
                }
                let mut set: Vec<usize> = b.iter().map(|x| x.class).collect();
                set.sort_unstable();
                set.dedup();
                *sets.entry(set).or_default() += 1;
            }
        }
        items.push(Item { image, label });
    }
    if items.is_empty() {
        return Err(Problem::NoImages);
    }
    Ok(Scan {
        origin: root.to_path_buf(),
        classes,
        names_problem,
        items,
        summary,
        box_sets: sets
            .into_iter()
            .map(|(classes, images)| BoxSet { classes, images })
            .collect(),
        unpacked: None,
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
/// A dropped folder is labeled data (F11) when it has a YAML or `classes.txt` at its top, or a
/// `labels` folder; otherwise its images go to the photo sheet.
pub fn looks_labeled(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries.filter_map(Result::ok).any(|e| {
        let p = e.path();
        let name = e.file_name();
        let file = e.file_type().is_ok_and(|t| t.is_file());
        let dir = e.file_type().is_ok_and(|t| t.is_dir());
        (file
            && (name == "classes.txt"
                || matches!(p.extension().and_then(OsStr::to_str), Some("yaml" | "yml"))))
            || (dir && name == "labels")
    })
}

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
    let Some(path) = yamls.first() else {
        return read_classes_txt(&root.join("classes.txt"));
    };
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

/// One name per line; trailing blank lines are fine, a blank name in between is not.
fn read_classes_txt(path: &Path) -> Result<Vec<String>, Problem> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && m.len() <= MAX_YAML_BYTES => {}
        Ok(m) if m.is_file() => return Err(Problem::BadClassesTxt),
        _ => return Err(Problem::NoDataYaml),
    }
    let text = std::fs::read_to_string(path).map_err(|_| Problem::BadClassesTxt)?;
    let names: Vec<String> = text
        .trim_end()
        .lines()
        .map(|l| l.trim().to_owned())
        .collect();
    if names.is_empty() || names.len() > MAX_CLASSES || names.iter().any(String::is_empty) {
        return Err(Problem::BadClassesTxt);
    }
    Ok(names)
}

fn is_image(p: &Path) -> bool {
    p.extension()
        .and_then(OsStr::to_str)
        .is_some_and(|e| IMAGE_EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Labels path for an image under an `images` folder inside `root`; `None` for other files.
fn label_path(root: &Path, image: &Path) -> Option<PathBuf> {
    if !is_image(image) {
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

/// File names of each label folder by their NFC form, read once per folder.
#[derive(Default)]
struct Dirs(HashMap<PathBuf, HashMap<String, PathBuf>>);

impl Dirs {
    /// `want`, or the file in its folder with the same NFC name: a macOS (NFD) image name pairs
    /// with a Windows (NFC) `.txt` on file systems that compare names byte by byte.
    /// shortcut: only the file name is matched, not folders between `labels` and the file.
    fn find(&mut self, want: PathBuf) -> PathBuf {
        if std::fs::symlink_metadata(&want).is_ok() {
            return want;
        }
        let Some(dir) = want.parent() else {
            return want;
        };
        let names = self.0.entry(dir.to_path_buf()).or_insert_with(|| {
            std::fs::read_dir(dir)
                .map(|d| {
                    d.flatten()
                        .map(|e| (crate::shared::nfc_name(&e.path()), e.path()))
                        .collect()
                })
                .unwrap_or_default()
        });
        names
            .get(&crate::shared::nfc_name(&want))
            .cloned()
            .unwrap_or(want)
    }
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
/// `class_ids[n]` is the class for YOLO class number `n`, `None` when the user ignores it: its
/// boxes are left out, and a file with nothing but ignored boxes makes the image negative.
pub fn first_labels(
    label: &LabelFile,
    class_ids: &[Option<String>],
    width: u32,
    height: u32,
    negative_when_missing: bool,
) -> Option<(Vec<Shape>, bool)> {
    match label {
        LabelFile::Empty => Some((Vec::new(), true)),
        LabelFile::Missing => negative_when_missing.then(|| (Vec::new(), true)),
        LabelFile::Boxes(boxes) => {
            let kept: Vec<(&YoloBox, &String)> = boxes
                .iter()
                .filter_map(|b| Some((b, class_ids.get(b.class)?.as_ref()?)))
                .collect();
            if !boxes.is_empty() && kept.is_empty() {
                return Some((Vec::new(), true));
            }
            let shapes: Vec<Shape> = kept
                .into_iter()
                .filter_map(|(b, class_id)| {
                    let (x, y, w, h) = to_pixels(b, width, height)?;
                    Some(Shape {
                        class_id: class_id.clone(),
                        geom: Geom::Box { x, y, w, h },
                    })
                })
                .collect();
            (!shapes.is_empty()).then_some((shapes, false))
        }
    }
}

pub const SOURCE_YOLO: &str = "yolo";

/// What the user chose in the preview.
#[derive(Debug, Clone, Copy, Default)]
pub struct Options {
    pub negative_when_missing: bool,
    /// Replace an image's labels that differ from the folder's.
    pub replace: bool,
    /// "Take as reviewed data" (ADR-011 decision 1).
    pub reviewed: bool,
}

fn incoming(
    conn: &Connection,
    item: &Item,
    class_ids: &[Option<String>],
    image_id: &str,
    opts: Options,
) -> AppResult<Option<(Vec<Shape>, bool)>> {
    let (w, h) = repository::image_size(conn, image_id)?;
    Ok(first_labels(
        &item.label,
        class_ids,
        w,
        h,
        opts.negative_when_missing,
    ))
}

/// Imports `scan` into `dataset_id`, recording the import (ADR-011 decision 1) when it wrote an
/// image or labels. `class_ids[n]` is the class for YOLO class number `n` (`None`: ignored).
/// Runs on its own connection like [`import::run`]. The result lists the existing images whose
/// labels it wrote (`Progress::changed`).
#[allow(clippy::too_many_arguments)]
pub fn import(
    root: &Path,
    conn: &mut Connection,
    dataset_id: &str,
    scan: &Scan,
    class_ids: &[Option<String>],
    opts: Options,
    cancel: &AtomicBool,
    mut progress: impl FnMut(&Progress),
) -> AppResult<Progress> {
    // Images from before hashes existed must be found too.
    import::fill_hashes(root, conn, Some(dataset_id))?;
    let import_id = super::new_id();
    repository::insert_import(conn, &import_id, dataset_id, &scan.origin.to_string_lossy())?;
    let files: Vec<PathBuf> = scan.items.iter().map(|i| i.image.clone()).collect();
    let mut committed = 0;
    // shortcut: an ID from a batch rolled back by cancel stays listed (it only widens Show
    // Changed); track per batch if that ever matters.
    let mut changed = Vec::new();
    let result = import::run(
        root,
        conn,
        dataset_id,
        &files,
        SOURCE_YOLO,
        cancel,
        |p| {
            // Progress only shows counts of stored batches, so this is what got committed.
            committed = p.imported + p.attached + p.replaced;
            progress(p);
        },
        &mut |c, i, id, existing| {
            let labels = incoming(c, &scan.items[i], class_ids, id, opts)?;
            let new = labels.as_ref().map(|(s, n)| (s.as_slice(), *n));
            let write = |x| labeling::import_labels(c, id, x, &import_id, opts.reviewed);
            if !existing {
                repository::set_image_import(c, id, &import_id)?;
                if let Some(x) = new {
                    write(x)?;
                }
                return Ok(Applied::None);
            }
            let applied = match labeling::judge(&labeling::get(c, id)?, new) {
                Judged::Unchanged => Applied::Unchanged,
                Judged::Attach => {
                    write(new.expect("attach has labels"))?;
                    Applied::Attached
                }
                Judged::Differ if opts.replace => {
                    write(new.expect("differ has labels"))?;
                    Applied::Replaced
                }
                Judged::Differ => Applied::Differ,
            };
            if matches!(applied, Applied::Attached | Applied::Replaced) {
                changed.push(id.to_owned());
            }
            Ok(applied)
        },
    );
    // Labels point at the row; images don't, so keep it for new images even without labels.
    // An error keeps the row too when earlier batches already wrote.
    let wrote = match &result {
        Ok(p) => p.imported + p.attached + p.replaced > 0,
        Err(_) => committed > 0,
    };
    if !wrote && let Err(e) = repository::delete_import_if_unused(conn, &import_id) {
        log::warn!("dropping the empty import record failed: {e}");
    }
    result.map(|p| Progress { changed, ..p })
}

/// Preview counts against a dataset, with classes connected by name (the preview's default).
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Against {
    pub new_images: usize,
    pub existing: usize,
    pub hidden: usize,
    pub unchanged: usize,
    pub attach: usize,
    pub differ: usize,
}

/// sha256 of each item's source file (`None` when unreadable). No DB: run it without the lock.
pub fn hash_items(scan: &Scan) -> Vec<Option<String>> {
    scan.items
        .iter()
        .map(|i| import::sha256_file(&i.image).ok())
        .collect()
}

/// Items with the same content as one before them: the import skips them ([`Progress::duplicates`]).
pub fn duplicates(hashes: &[Option<String>]) -> usize {
    let mut seen = HashSet::new();
    hashes.iter().flatten().filter(|h| !seen.insert(*h)).count()
}

/// What importing `scan` into `dataset_id` would do. `hashes` from [`hash_items`]; the dataset's
/// hashes must be filled first ([`import::fill_hashes`]). Unreadable files count as new.
pub fn compare(
    conn: &Connection,
    dataset_id: &str,
    scan: &Scan,
    hashes: &[Option<String>],
) -> AppResult<Against> {
    let by_name: std::collections::HashMap<String, String> = labeling::classes(conn, dataset_id)?
        .into_iter()
        .map(|c| (c.name, c.id))
        .collect();
    // A class not in the dataset gets an ID no current label can have.
    let class_ids: Vec<Option<String>> = scan
        .classes
        .iter()
        .map(|c| {
            Some(
                by_name
                    .get(c.name.trim())
                    .cloned()
                    .unwrap_or_else(|| format!("\0{}", c.name)),
            )
        })
        .collect();
    let mut a = Against::default();
    let mut seen = HashSet::new();
    for (item, sha) in scan.items.iter().zip(hashes) {
        let Some(sha) = sha else {
            a.new_images += 1;
            continue;
        };
        // Like the import: only the first of the same content in the folder counts.
        if !seen.insert(sha.clone()) {
            continue;
        }
        match repository::find_by_hash(conn, dataset_id, sha)? {
            None => a.new_images += 1,
            Some((_, true)) => a.hidden += 1,
            Some((id, false)) => {
                a.existing += 1;
                let labels = incoming(conn, item, &class_ids, &id, Options::default())?;
                let new = labels.as_ref().map(|(s, n)| (s.as_slice(), *n));
                match labeling::judge(&labeling::get(conn, &id)?, new) {
                    Judged::Unchanged => a.unchanged += 1,
                    Judged::Attach => a.attach += 1,
                    Judged::Differ => a.differ += 1,
                }
            }
        }
    }
    Ok(a)
}

#[cfg(test)]
mod looks_labeled_tests {
    use super::looks_labeled;

    #[test]
    fn yaml_classes_or_labels_folder() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path();
        std::fs::write(p.join("a.jpg"), b"").unwrap();
        assert!(!looks_labeled(p), "images only");
        std::fs::create_dir(p.join("labels")).unwrap();
        assert!(looks_labeled(p));
        std::fs::remove_dir(p.join("labels")).unwrap();
        std::fs::write(p.join("data.yml"), b"").unwrap();
        assert!(looks_labeled(p));
        std::fs::remove_file(p.join("data.yml")).unwrap();
        std::fs::write(p.join("classes.txt"), b"").unwrap();
        assert!(looks_labeled(p));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset::inspect::Format;
    use crate::domain::dataset::inspect::tests::encode;
    use std::sync::atomic::AtomicBool;

    /// The NFC fallback itself, which APFS never reaches (it finds NFD and NFC names alike).
    #[test]
    fn dirs_find_falls_back_to_the_nfc_name() {
        let dir = PathBuf::from("/no/such/labels");
        let real = dir.join("\u{c548}\u{c804}.txt"); // NFC (Windows)
        let mut d = Dirs::default();
        d.0.insert(
            dir.clone(),
            HashMap::from([(crate::shared::nfc_name(&real), real.clone())]),
        );
        let nfd = dir.join("\u{110b}\u{1161}\u{11ab}\u{110c}\u{1165}\u{11ab}.txt"); // NFD (macOS)
        assert_ne!(nfd, real);
        assert_eq!(d.find(nfd), real);
        let other = dir.join("x.txt");
        assert_eq!(d.find(other.clone()), other);
    }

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

    /// 대표님 13:08: a macOS (NFD) image name pairs with a Windows (NFC) `.txt`.
    #[test]
    fn nfd_image_pairs_with_nfc_labels() {
        let dir = tempfile::tempdir().unwrap();
        put(dir.path(), "data.yaml", b"names: [car]");
        put(
            dir.path(),
            "images/\u{1100}\u{1161}.png",
            &encode(Format::Png, 8, 8),
        );
        put(dir.path(), "labels/\u{AC00}.txt", b"0 0.5 0.5 0.5 0.5\n");
        let s = scan(dir.path()).unwrap();
        assert_eq!(s.summary.with_boxes, 1);
    }

    #[test]
    fn no_images_is_a_problem() {
        let dir = tempfile::tempdir().unwrap();
        put(dir.path(), "data.yaml", b"names: [car]");
        put(dir.path(), "a.txt", b"0 0.5 0.5 0.5 0.5\n");
        assert_eq!(scan(dir.path()).err(), Some(Problem::NoImages));
    }

    #[test]
    fn import_end_to_end_with_exif_rotation() {
        use crate::domain::dataset::inspect::tests::jpeg_with_orientation;
        use crate::domain::{dataset, labeling};
        use crate::shared::db;
        let dir = tempfile::tempdir().unwrap();
        let (src, ws) = (dir.path().join("src"), dir.path().join("ws"));
        std::fs::create_dir_all(&ws).unwrap();
        put(&src, "data.yaml", b"names: [car]\ndownload: touch pwned");
        // Stored 40x20, orientation 6: upright it is 20x40.
        put(&src, "images/r.jpg", &jpeg_with_orientation(40, 20, 6));
        put(&src, "labels/r.txt", b"0 0.5 0.5 0.5 0.25\n");
        put(&src, "images/e.png", &encode(Format::Png, 16, 12));
        put(&src, "labels/e.txt", b"");
        // Another size: the same bytes as e.png would be the same image.
        put(&src, "images/m.png", &encode(Format::Png, 17, 12));

        let s = scan(&src).unwrap();
        let mut conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        let ds = dataset::create(&conn, "d").unwrap().id;
        let ids = labeling::resolve_targets(
            &conn,
            &ds,
            &[labeling::ClassTarget::New { name: "car".into() }],
        )
        .unwrap()
        .into_iter()
        .map(Some)
        .collect::<Vec<_>>();
        let opts = Options {
            negative_when_missing: true,
            replace: false,
            reviewed: true,
        };
        let p = import(
            &ws,
            &mut conn,
            &ds,
            &s,
            &ids,
            opts,
            &AtomicBool::new(false),
            |_| (),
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

    /// A workspace with one dataset and a source folder to import from.
    struct Ws {
        _dir: tempfile::TempDir,
        src: PathBuf,
        ws: PathBuf,
        conn: Connection,
        ds: String,
    }

    fn ws() -> Ws {
        let dir = tempfile::tempdir().unwrap();
        let (src, ws) = (dir.path().join("src"), dir.path().join("ws"));
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::create_dir_all(&src).unwrap();
        let conn = crate::shared::db::open_in_memory_with(crate::shared::db::WORKSPACE).unwrap();
        let ds = super::super::create(&conn, "d").unwrap().id;
        Ws {
            _dir: dir,
            src,
            ws,
            conn,
            ds,
        }
    }

    /// Distinct PNGs: each width is its own content.
    fn png(n: u32) -> Vec<u8> {
        encode(Format::Png, 16 + n, 12)
    }

    /// Classes connected by name (existing one, else new), as the preview does by default.
    fn yolo_in(w: &mut Ws, replace: bool) -> Progress {
        let s = scan(&w.src).unwrap();
        let existing = labeling::classes(&w.conn, &w.ds).unwrap();
        let targets: Vec<labeling::ClassTarget> = s
            .classes
            .iter()
            .map(|c| match existing.iter().find(|x| x.name == c.name) {
                Some(x) => labeling::ClassTarget::Existing {
                    class_id: x.id.clone(),
                },
                None => labeling::ClassTarget::New {
                    name: c.name.clone(),
                },
            })
            .collect();
        let ids: Vec<Option<String>> = labeling::resolve_targets(&w.conn, &w.ds, &targets)
            .unwrap()
            .into_iter()
            .map(Some)
            .collect();
        let opts = Options {
            negative_when_missing: false,
            replace,
            reviewed: true,
        };
        let cancel = AtomicBool::new(false);
        import(&w.ws, &mut w.conn, &w.ds, &s, &ids, opts, &cancel, |_| ()).unwrap()
    }

    fn against(w: &mut Ws) -> Against {
        let s = scan(&w.src).unwrap();
        import::fill_hashes(&w.ws, &mut w.conn, Some(&w.ds)).unwrap();
        compare(&w.conn, &w.ds, &s, &hash_items(&s)).unwrap()
    }

    /// (visible images, boxes in current labels, live classes, label revisions)
    fn counts(w: &Ws) -> (i64, i64, i64, i64) {
        let q = |sql: &str| -> i64 { w.conn.query_row(sql, [&w.ds], |r| r.get(0)).unwrap() };
        (
            q("SELECT COUNT(*) FROM images WHERE dataset_id = ?1 AND hidden_at IS NULL"),
            q("SELECT COUNT(*) FROM annotations a JOIN images i
               ON i.id = a.image_id AND a.rev = i.current_rev WHERE i.dataset_id = ?1"),
            q("SELECT COUNT(*) FROM classes WHERE dataset_id = ?1 AND deleted_at IS NULL"),
            q(
                "SELECT COUNT(*) FROM label_revisions r JOIN images i ON i.id = r.image_id
               WHERE i.dataset_id = ?1",
            ),
        )
    }

    fn imports(w: &Ws) -> i64 {
        w.conn
            .query_row("SELECT COUNT(*) FROM imports", [], |r| r.get(0))
            .unwrap()
    }

    fn revs_of(w: &Ws, name: &str) -> i64 {
        w.conn
            .query_row(
                "SELECT COUNT(*) FROM label_revisions r JOIN images i ON i.id = r.image_id
                 WHERE i.original_name = ?1",
                [name],
                |r| r.get(0),
            )
            .unwrap()
    }

    fn sample(w: &Ws) {
        put(&w.src, "data.yaml", b"names: [car, person]");
        put(&w.src, "images/a.png", &png(0));
        put(&w.src, "labels/a.txt", b"0 0.5 0.5 0.5 0.5\n");
        put(&w.src, "images/b.png", &png(1));
        put(
            &w.src,
            "labels/b.txt",
            b"0 0.3 0.3 0.2 0.2\n1 0.7 0.7 0.2 0.2\n",
        );
        put(&w.src, "images/c.png", &png(2));
    }

    /// Gap audit 4.2 again, now idempotent (PM piece 4, check 1).
    #[test]
    fn importing_the_same_folder_again_changes_nothing() {
        let mut w = ws();
        sample(&w);
        let p = yolo_in(&mut w, false);
        assert_eq!((p.imported, p.existing), (3, 0));
        assert_eq!(counts(&w), (3, 3, 2, 2));
        let folder: String = w
            .conn
            .query_row("SELECT folder FROM imports", [], |r| r.get(0))
            .unwrap();
        assert_eq!(Path::new(&folder), w.src);
        // Every new image knows its folder, c without labels too; labels came in reviewed.
        let list = super::super::images(&w.conn, &w.ds, "").unwrap();
        let got: Vec<_> = list
            .iter()
            .map(|i| {
                (
                    i.reviewed,
                    i.human,
                    i.source.as_str(),
                    i.source_name.as_deref(),
                )
            })
            .collect();
        let f = Some(folder.as_str());
        assert_eq!(
            got,
            [
                (true, true, "yolo", f),
                (true, true, "yolo", f),
                (false, false, "yolo", f)
            ]
        );

        // Nothing written: no import record (PM piece 4-1).
        let p = yolo_in(&mut w, false);
        assert_eq!((p.imported, p.existing, p.unchanged), (0, 3, 3));
        assert_eq!(counts(&w), (3, 3, 2, 2));
        assert_eq!(imports(&w), 1);

        // a.txt now has two boxes: kept by default …
        put(
            &w.src,
            "labels/a.txt",
            b"0 0.5 0.5 0.5 0.5\n1 0.2 0.2 0.1 0.1\n",
        );
        assert_eq!(
            against(&mut w),
            Against {
                existing: 3,
                unchanged: 2,
                differ: 1,
                ..Against::default()
            }
        );
        let p = yolo_in(&mut w, false);
        assert_eq!(
            (p.imported, p.unchanged, p.differ, p.replaced),
            (0, 2, 1, 0)
        );
        assert_eq!(counts(&w), (3, 3, 2, 2));
        assert_eq!(imports(&w), 1);

        // … replaced when asked: one more revision on a only.
        let p = yolo_in(&mut w, true);
        assert_eq!(
            (p.imported, p.unchanged, p.differ, p.replaced),
            (0, 2, 0, 1)
        );
        assert_eq!(counts(&w), (3, 4, 2, 3));
        assert_eq!(revs_of(&w, "a.png"), 2);
        assert_eq!(imports(&w), 2);

        // Once more: nothing, not even the dataset's change number.
        let change_no = |w: &Ws| -> i64 {
            w.conn
                .query_row("SELECT change_no FROM datasets", [], |r| r.get(0))
                .unwrap()
        };
        let before = change_no(&w);
        let p = yolo_in(&mut w, true);
        assert_eq!((p.imported, p.unchanged, p.replaced), (0, 3, 0));
        assert_eq!(counts(&w), (3, 4, 2, 3));
        assert_eq!(change_no(&w), before);
        assert_eq!(imports(&w), 2);

        // Cancelled before anything went in: no record either.
        let s = scan(&w.src).unwrap();
        let classes: Vec<Option<String>> = labeling::classes(&w.conn, &w.ds)
            .unwrap()
            .into_iter()
            .map(|c| Some(c.id))
            .collect();
        let p = import(
            &w.ws,
            &mut w.conn,
            &w.ds,
            &s,
            &classes,
            Options::default(),
            &AtomicBool::new(true),
            |_| (),
        )
        .unwrap();
        assert_eq!(p.done, 0);
        assert_eq!(imports(&w), 2);
    }

    /// The same image twice in one folder with different labels: only the first counts, in the
    /// preview and the import alike, so replacing again never flips between the two (PM 4-1).
    #[test]
    fn same_image_twice_in_the_folder_uses_the_first() {
        let mut w = ws();
        put(&w.src, "data.yaml", b"names: [car, person]");
        put(&w.src, "images/train/a.png", &png(0));
        put(&w.src, "labels/train/a.txt", b"0 0.5 0.5 0.5 0.5\n");
        put(&w.src, "images/val/a.png", &png(0));
        put(&w.src, "labels/val/a.txt", b"1 0.2 0.2 0.1 0.1\n");
        let s = scan(&w.src).unwrap();
        assert_eq!(duplicates(&hash_items(&s)), 1);
        let a = against(&mut w);
        assert_eq!((a.new_images, a.existing), (1, 0));
        let p = yolo_in(&mut w, false);
        assert_eq!((p.imported, p.duplicates, p.existing), (1, 1, 0));
        assert_eq!(counts(&w), (1, 1, 2, 1));
        for _ in 0..3 {
            let a = against(&mut w);
            assert_eq!(
                (a.new_images, a.existing, a.unchanged, a.differ),
                (0, 1, 1, 0)
            );
            let p = yolo_in(&mut w, true);
            assert_eq!(
                (p.duplicates, p.existing, p.unchanged, p.replaced),
                (1, 1, 1, 0)
            );
            assert_eq!(counts(&w), (1, 1, 2, 1));
        }
        // The kept labels are the first file's (class car).
        let class: String = w
            .conn
            .query_row(
                "SELECT c.name FROM annotations a JOIN classes c ON c.id = a.class_id",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(class, "car");
    }

    /// A dataset made for a YOLO import that failed goes away; one with images stays (PM 4-1).
    #[test]
    fn empty_dataset_is_deleted_after_a_failed_import() {
        let mut w = ws();
        sample(&w);
        let targets = [labeling::ClassTarget::New { name: "car".into() }];
        labeling::resolve_targets(&w.conn, &w.ds, &targets).unwrap();
        repository::insert_import(&w.conn, "imp", &w.ds, "/x").unwrap();
        repository::delete_empty_dataset(&mut w.conn, &w.ds).unwrap();
        assert!(!repository::dataset_exists(&w.conn, &w.ds).unwrap());

        let mut w = ws();
        sample(&w);
        yolo_in(&mut w, false);
        assert!(repository::delete_empty_dataset(&mut w.conn, &w.ds).is_err());
        assert_eq!(counts(&w), (3, 3, 2, 2));
    }

    /// PM task 4-2 check 3: an error in a later batch keeps the import row of the images the
    /// earlier batches stored; an error before anything was stored leaves no row.
    #[test]
    fn failed_import_keeps_the_row_when_a_batch_was_stored() {
        let run_with = |labeled: usize| {
            let mut w = ws();
            put(&w.src, "data.yaml", b"names: [car]");
            for i in 0..=labeled {
                put(&w.src, &format!("images/{i:03}.png"), &png(i as u32));
            }
            // The only label points at a class that doesn't exist: writing it fails.
            put(
                &w.src,
                &format!("labels/{labeled:03}.txt"),
                b"0 0.5 0.5 0.1 0.1\n",
            );
            let s = scan(&w.src).unwrap();
            let opts = Options {
                negative_when_missing: false,
                replace: false,
                reviewed: true,
            };
            let cancel = AtomicBool::new(false);
            let ids = [Some("no-such-class".to_string())];
            assert!(import(&w.ws, &mut w.conn, &w.ds, &s, &ids, opts, &cancel, |_| ()).is_err());
            (imports(&w), counts(&w).0)
        };
        assert_eq!(run_with(100), (1, 100)); // the second batch failed
        assert_eq!(run_with(5), (0, 0)); // the first one did
    }

    /// Images added with plain import get their labels from the folder (check 2).
    #[test]
    fn labels_go_on_images_imported_before() {
        let mut w = ws();
        sample(&w);
        let files = vec![w.src.join("images/a.png"), w.src.join("images/b.png")];
        let cancel = AtomicBool::new(false);
        import::run(
            &w.ws,
            &mut w.conn,
            &w.ds,
            &files,
            import::SOURCE_FILES,
            &cancel,
            |_| (),
            &mut |_, _, _, _| Ok(Applied::None),
        )
        .unwrap();
        assert_eq!(counts(&w), (2, 0, 0, 0));
        let a = against(&mut w);
        assert_eq!((a.new_images, a.existing, a.attach), (1, 2, 2));
        let p = yolo_in(&mut w, false);
        assert_eq!((p.imported, p.existing, p.attached), (1, 2, 2));
        assert_eq!(counts(&w), (3, 3, 2, 2));
    }

    /// A hidden image is not brought back and its labels stay (PM 11:44).
    #[test]
    fn hidden_images_stay_hidden() {
        let mut w = ws();
        sample(&w);
        yolo_in(&mut w, false);
        let a: String = w
            .conn
            .query_row(
                "SELECT id FROM images WHERE original_name = 'a.png'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        super::super::hide(&mut w.conn, &w.ds, &[a]).unwrap();
        put(&w.src, "labels/a.txt", b"1 0.2 0.2 0.1 0.1\n");
        assert_eq!(against(&mut w).hidden, 1);
        let p = yolo_in(&mut w, true);
        assert_eq!((p.imported, p.existing, p.hidden, p.replaced), (0, 2, 1, 0));
        let rows: i64 = w
            .conn
            .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 3);
        assert_eq!(revs_of(&w, "a.png"), 1);
    }

    /// Workspaces from before 0008 have no hashes: filled, then still idempotent (check 4).
    #[test]
    fn images_without_a_hash_are_filled_first() {
        let mut w = ws();
        sample(&w);
        yolo_in(&mut w, false);
        w.conn
            .execute("UPDATE images SET sha256 = NULL", [])
            .unwrap();
        let p = yolo_in(&mut w, false);
        assert_eq!((p.imported, p.existing), (0, 3));
        assert_eq!(counts(&w), (3, 3, 2, 2));
        assert_eq!(import::fill_hashes(&w.ws, &mut w.conn, None).unwrap(), 0);
    }

    /// classes.txt, flat folders, and no names at all (check 3).
    #[test]
    fn classes_txt_and_flat_folders() {
        let mut w = ws();
        put(&w.src, "classes.txt", b"car\nperson\n\n");
        put(&w.src, "a.png", &png(0));
        put(&w.src, "a.txt", b"1 0.5 0.5 0.5 0.5\n");
        put(&w.src, "sub/b.png", &png(1));
        let s = scan(&w.src).unwrap();
        assert_eq!(
            s.classes
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            ["car", "person"]
        );
        assert_eq!(
            (
                s.summary.images,
                s.summary.with_boxes,
                s.summary.missing_labels
            ),
            (2, 1, 1)
        );
        yolo_in(&mut w, false);
        assert_eq!(counts(&w), (2, 1, 2, 1));
        assert_eq!(yolo_in(&mut w, false).existing, 2);

        // An `images` folder anywhere means the Ultralytics layout; loose images are not read.
        put(&w.src, "images/c.png", &png(2));
        let s = scan(&w.src).unwrap();
        assert_eq!(s.items.len(), 1);
        assert_eq!(s.items[0].label, LabelFile::Missing);

        let bad = |text: &[u8]| {
            let d = tempfile::tempdir().unwrap();
            put(d.path(), "classes.txt", text);
            put(d.path(), "a.png", &png(0));
            scan(d.path()).unwrap().names_problem
        };
        assert_eq!(bad(b"car\n\nperson\n"), Some(Problem::BadClassesTxt));
        assert_eq!(bad(b"\n"), Some(Problem::BadClassesTxt));
        // No names (UI-14 ②): the classes are the numbers the labels use, to be named by hand.
        let none = tempfile::tempdir().unwrap();
        put(none.path(), "a.png", &png(0));
        put(none.path(), "a.txt", b"2 0.5 0.5 0.5 0.5\n");
        let s = scan(none.path()).unwrap();
        assert_eq!(s.names_problem, Some(Problem::NoDataYaml));
        let got: Vec<_> = s
            .classes
            .iter()
            .map(|c| (c.name.as_str(), c.boxes))
            .collect();
        assert_eq!(got, [("", 0), ("", 0), ("", 1)]);
    }

    #[test]
    fn ignored_classes_leave_their_boxes_out() {
        let mut w = ws();
        sample(&w);
        put(&w.src, "images/d.png", &png(3));
        put(&w.src, "labels/d.txt", b"1 0.5 0.5 0.2 0.2\n");
        let s = scan(&w.src).unwrap();
        let sets: Vec<_> = s
            .box_sets
            .iter()
            .map(|b| (b.classes.clone(), b.images))
            .collect();
        assert_eq!(sets, [(vec![0], 1), (vec![0, 1], 1), (vec![1], 1)]);
        let car = labeling::resolve_targets(
            &w.conn,
            &w.ds,
            &[labeling::ClassTarget::New { name: "car".into() }],
        )
        .unwrap();
        let ids = [Some(car[0].clone()), None];
        let cancel = AtomicBool::new(false);
        let opts = Options {
            reviewed: true,
            ..Options::default()
        };
        import(&w.ws, &mut w.conn, &w.ds, &s, &ids, opts, &cancel, |_| ()).unwrap();
        let list = super::super::images(&w.conn, &w.ds, "").unwrap();
        let by = |n: &str| list.iter().find(|i| i.original_name == n).unwrap();
        // b keeps its car and loses the person; d had only a person, so nothing to find.
        assert_eq!(
            (by("b.png").shape_count, by("b.png").label_state.as_str()),
            (1, "labeled")
        );
        assert_eq!(by("d.png").label_state, "negative");
        assert_eq!(by("c.png").label_state, "none");
        // One class in the project: the ignored one was never made.
        assert_eq!(counts(&w).2, 1);
    }

    #[test]
    fn a_second_import_lists_the_images_whose_labels_it_wrote() {
        let mut w = ws();
        sample(&w);
        assert!(yolo_in(&mut w, false).changed.is_empty());
        put(&w.src, "labels/a.txt", b"1 0.5 0.5 0.5 0.5\n");
        put(&w.src, "labels/c.txt", b"0 0.5 0.5 0.5 0.5\n");
        let p = yolo_in(&mut w, true);
        assert_eq!((p.replaced, p.attached), (1, 1));
        let list = super::super::images(&w.conn, &w.ds, "").unwrap();
        let id = |n: &str| {
            list.iter()
                .find(|i| i.original_name == n)
                .unwrap()
                .id
                .clone()
        };
        let mut got = p.changed.clone();
        got.sort();
        let mut want = vec![id("a.png"), id("c.png")];
        want.sort();
        assert_eq!(got, want);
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
