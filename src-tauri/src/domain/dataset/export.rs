//! Export… (UI-19): images and their current labels as a YOLO zip or folder.
//!
//! Layout: `images/` + `labels/` (+ `train`/`val` under each when a training set's split is
//! kept) and `data.yaml` with the chosen classes numbered from 0 in their order. `data.yaml`
//! has no `path`, so Ultralytics reads it relative to the file.

use crate::domain::labeling::{self, Shape};
use crate::domain::training::{files::label_text, repository as sets};
use crate::domain::workspace::resolve_inside;
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, params_from_iter};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Scope {
    /// Visible reviewed images (Objects and Empty).
    Reviewed,
    /// Picked images, whatever their state; images without labels get no `.txt`.
    #[serde(rename_all = "camelCase")]
    Selected { image_ids: Vec<String> },
    /// A training set's images at the labels it took, optionally with its train/val split.
    #[serde(rename_all = "camelCase")]
    Set { set_id: String, split: bool },
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Zip,
    Folder,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    pub dataset_id: String,
    pub scope: Scope,
    /// Classes written, in the order they get numbers. Boxes of the others are left out.
    pub class_ids: Vec<String>,
}

/// Footer counts of the sheet (UI-19).
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub images: usize,
    pub bytes: u64,
    /// Set scope with the split kept; otherwise 0.
    pub train: usize,
    pub val: usize,
}

struct Item {
    src: PathBuf,
    /// File name inside `images/` (unique in the export).
    name: String,
    split: Option<String>,
    /// `None`: no labels yet, so no `.txt`.
    label: Option<String>,
    bytes: u64,
}

pub struct Plan {
    items: Vec<Item>,
    names: Vec<String>,
    split: bool,
}

impl Plan {
    pub fn summary(&self) -> Summary {
        let count = |s: &str| {
            self.items
                .iter()
                .filter(|i| i.split.as_deref() == Some(s))
                .count()
        };
        Summary {
            images: self.items.len(),
            bytes: self.items.iter().map(|i| i.bytes).sum(),
            train: count("train"),
            val: count("val"),
        }
    }
}

struct Row {
    id: String,
    file: String,
    original: String,
    width: u32,
    height: u32,
    bytes: u64,
    rev: Option<i64>,
    state: String,
    split: Option<String>,
}

/// Reads what the export writes. Images whose labels hold only boxes of other classes are left
/// out (like a training set, ADR-012 decision 10); Empty images stay.
pub fn plan(conn: &Connection, root: &Path, spec: &Spec) -> AppResult<Plan> {
    let (rows, split) = match &spec.scope {
        Scope::Reviewed => (
            rows(
                conn,
                "i.dataset_id = ?1 AND i.hidden_at IS NULL AND i.reviewed = 1",
                std::slice::from_ref(&spec.dataset_id),
            )?,
            false,
        ),
        Scope::Selected { image_ids } => {
            let marks = vec!["?"; image_ids.len()].join(",");
            let mut args = vec![spec.dataset_id.clone()];
            args.extend(image_ids.iter().cloned());
            let sql = format!(
                "i.dataset_id = ?1 AND i.hidden_at IS NULL AND i.id IN ({})",
                if marks.is_empty() { "NULL" } else { &marks }
            );
            (rows(conn, &sql, &args)?, false)
        }
        Scope::Set { set_id, split } => {
            let set = sets::get(conn, set_id)?
                .filter(|s| s.dataset_id == spec.dataset_id)
                .ok_or_else(|| AppError::InvalidInput("unknown training set".into()))?;
            let classes: HashSet<&str> = set.classes.iter().map(|c| c.class_id.as_str()).collect();
            if spec.class_ids.iter().any(|c| !classes.contains(c.as_str())) {
                return Err(AppError::InvalidInput(
                    "class not in the training set".into(),
                ));
            }
            (set_rows(conn, set_id)?, *split)
        }
    };
    let known: HashMap<String, String> = labeling::classes(conn, &spec.dataset_id)?
        .into_iter()
        .map(|c| (c.id, c.name))
        .collect();
    let mut names = Vec::new();
    let mut numbers = HashMap::new();
    for (no, id) in spec.class_ids.iter().enumerate() {
        let name = known
            .get(id)
            .ok_or_else(|| AppError::InvalidInput("unknown class".into()))?;
        names.push(name.clone());
        numbers.insert(id.as_str(), no as u32);
    }
    let in_set = matches!(spec.scope, Scope::Set { .. });
    let mut taken = HashSet::new();
    let mut items = Vec::new();
    for r in rows {
        let label = match r.rev {
            Some(rev) if r.state != "none" || in_set => {
                let shapes: Vec<Shape> = labeling::shapes_at(conn, &r.id, rev)?;
                let ours = shapes
                    .iter()
                    .any(|s| numbers.contains_key(s.class_id.as_str()));
                if !shapes.is_empty() && !ours && !in_set {
                    continue;
                }
                Some(label_text(&shapes, &numbers, r.width, r.height)?)
            }
            _ => None,
        };
        let src = resolve_inside(root, &r.file)?;
        let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("png");
        items.push(Item {
            name: unique_name(&mut taken, &r.original, ext),
            src,
            split: split.then_some(r.split).flatten(),
            label,
            bytes: r.bytes,
        });
    }
    Ok(Plan {
        items,
        names,
        split,
    })
}

fn rows(conn: &Connection, filter: &str, args: &[String]) -> AppResult<Vec<Row>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT i.id, i.file, i.original_name, i.width, i.height, i.bytes, i.current_rev,
                i.label_state
         FROM images i WHERE {filter} ORDER BY i.imported_at, i.id"
    ))?;
    let rows = stmt.query_map(params_from_iter(args), |r| {
        Ok(Row {
            id: r.get(0)?,
            file: r.get(1)?,
            original: r.get(2)?,
            width: r.get(3)?,
            height: r.get(4)?,
            bytes: r.get::<_, i64>(5)?.max(0) as u64,
            rev: r.get(6)?,
            state: r.get(7)?,
            split: None,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn set_rows(conn: &Connection, set_id: &str) -> AppResult<Vec<Row>> {
    let mut stmt = conn.prepare(
        "SELECT s.image_id, i.file, i.original_name, i.width, i.height, i.bytes, s.rev,
                s.label_state, s.split
         FROM training_set_images s JOIN images i ON i.id = s.image_id
         WHERE s.set_id = ?1 ORDER BY s.split DESC, i.imported_at, i.id",
    )?;
    let rows = stmt.query_map([set_id], |r| {
        Ok(Row {
            id: r.get(0)?,
            file: r.get(1)?,
            original: r.get(2)?,
            width: r.get(3)?,
            height: r.get(4)?,
            bytes: r.get::<_, i64>(5)?.max(0) as u64,
            rev: r.get(6)?,
            state: r.get(7)?,
            split: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The original name's stem with the stored file's extension; `_2`, `_3`… on a clash
/// (compared without case, for case-insensitive disks).
fn unique_name(taken: &mut HashSet<String>, original: &str, ext: &str) -> String {
    let stem = Path::new(original)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.replace(['/', '\\', ':'], "_"))
        .filter(|s| !s.is_empty() && s != "." && s != "..")
        .unwrap_or_else(|| "image".into());
    let mut n = 1;
    loop {
        let name = if n == 1 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem}_{n}.{ext}")
        };
        if taken.insert(name.to_lowercase()) {
            return name;
        }
        n += 1;
    }
}

fn data_yaml(names: &[String], split: bool) -> String {
    let (train, val) = if split {
        ("images/train", "images/val")
    } else {
        ("images", "images")
    };
    // JSON is valid YAML; it quotes class names safely.
    serde_json::to_string_pretty(&serde_json::json!({
        "train": train,
        "val": val,
        "nc": names.len(),
        "names": names,
    }))
    .expect("plain data")
}

/// Paths of one item inside the export.
fn paths(plan: &Plan, item: &Item) -> (String, Option<String>) {
    let dir = match (&item.split, plan.split) {
        (Some(s), true) => format!("/{s}"),
        _ => String::new(),
    };
    let stem = Path::new(&item.name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    (
        format!("images{dir}/{}", item.name),
        item.label
            .as_ref()
            .map(|_| format!("labels{dir}/{stem}.txt")),
    )
}

/// Writes the plan to `dest` (a `.zip` file or a new folder). Calls `progress(done)` after each
/// image. A stop or an error removes what was written.
pub fn write(
    plan: &Plan,
    dest: &Path,
    format: Format,
    cancel: &AtomicBool,
    mut progress: impl FnMut(usize),
) -> AppResult<()> {
    let result = match format {
        Format::Zip => write_zip(plan, dest, cancel, &mut progress),
        Format::Folder => write_folder(plan, dest, cancel, &mut progress),
    };
    if result.is_err() {
        let _ = match format {
            Format::Zip => std::fs::remove_file(part_of(dest)),
            Format::Folder => std::fs::remove_dir_all(dest),
        };
    }
    result
}

fn part_of(dest: &Path) -> PathBuf {
    let mut p = dest.as_os_str().to_owned();
    p.push(".part");
    PathBuf::from(p)
}

fn stopped(cancel: &AtomicBool) -> AppResult<()> {
    if cancel.load(Ordering::Relaxed) {
        Err(AppError::Cancelled)
    } else {
        Ok(())
    }
}

fn write_zip(
    plan: &Plan,
    dest: &Path,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(usize),
) -> AppResult<()> {
    use zip::write::SimpleFileOptions;
    let part = part_of(dest);
    let mut zip = zip::ZipWriter::new(BufWriter::new(File::create(&part)?));
    // Images are compressed already; stored keeps it fast and needs no codec crate.
    let opts = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .large_file(true);
    let err = |e: zip::result::ZipError| AppError::Io(io::Error::other(e));
    zip.start_file("data.yaml", opts).map_err(err)?;
    zip.write_all(data_yaml(&plan.names, plan.split).as_bytes())?;
    for (n, item) in plan.items.iter().enumerate() {
        stopped(cancel)?;
        let (image, label) = paths(plan, item);
        zip.start_file(image, opts).map_err(err)?;
        io::copy(&mut File::open(&item.src)?, &mut zip)?;
        if let (Some(path), Some(text)) = (label, &item.label) {
            zip.start_file(path, opts).map_err(err)?;
            zip.write_all(text.as_bytes())?;
        }
        progress(n + 1);
    }
    zip.finish().map_err(err)?.flush()?;
    std::fs::rename(&part, dest)?;
    Ok(())
}

fn write_folder(
    plan: &Plan,
    dest: &Path,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(usize),
) -> AppResult<()> {
    std::fs::create_dir(dest)?;
    std::fs::write(dest.join("data.yaml"), data_yaml(&plan.names, plan.split))?;
    for (n, item) in plan.items.iter().enumerate() {
        stopped(cancel)?;
        let (image, label) = paths(plan, item);
        let to = dest.join(&image);
        std::fs::create_dir_all(to.parent().expect("under dest"))?;
        std::fs::copy(&item.src, &to)?;
        if let (Some(path), Some(text)) = (label, &item.label) {
            let to = dest.join(path);
            std::fs::create_dir_all(to.parent().expect("under dest"))?;
            std::fs::write(to, text)?;
        }
        progress(n + 1);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::training::files::tests as ft;
    use std::io::Read;

    fn label(e: &ft::Env, img: &str, shapes: &[Shape], negative: bool) {
        labeling::save(&mut e.db.lock().unwrap(), img, None, shapes, negative).unwrap();
    }

    fn zip_entries(p: &Path) -> HashMap<String, String> {
        let mut z = zip::ZipArchive::new(File::open(p).unwrap()).unwrap();
        (0..z.len())
            .map(|i| {
                let mut f = z.by_index(i).unwrap();
                let mut s = String::new();
                let name = f.name().to_owned();
                if name.ends_with(".txt") || name.ends_with(".yaml") {
                    f.read_to_string(&mut s).unwrap();
                }
                (name, s)
            })
            .collect()
    }

    /// a: car + bus, b: bus only, c: empty, d: unreviewed car, e: no labels.
    fn env() -> ft::Env {
        let e = ft::env();
        for id in ["a", "b", "c", "d", "e"] {
            ft::add(&e, id);
        }
        label(
            &e,
            "a",
            &[
                ft::bx(&e.car, 0.0, 0.0, 100.0, 50.0),
                ft::bx(&e.bus, 100.0, 50.0, 100.0, 50.0),
            ],
            false,
        );
        label(&e, "b", &[ft::bx(&e.bus, 0.0, 0.0, 20.0, 20.0)], false);
        label(&e, "c", &[], true);
        label(&e, "d", &[ft::bx(&e.car, 0.0, 0.0, 20.0, 20.0)], false);
        e.db.lock()
            .unwrap()
            .execute("UPDATE images SET reviewed = 0 WHERE id = 'd'", [])
            .unwrap();
        e
    }

    #[test]
    fn reviewed_only_with_chosen_classes_renumbered() {
        let e = env();
        let spec = Spec {
            dataset_id: e.ds.clone(),
            scope: Scope::Reviewed,
            // bus first: it becomes 0 although it was made second.
            class_ids: vec![e.bus.clone()],
        };
        let p = plan(&e.db.lock().unwrap(), &e.root(), &spec).unwrap();
        // a (bus box), b, c (empty); d is not reviewed, e has no labels.
        assert_eq!(p.summary().images, 3);
        let out = tempfile::tempdir().unwrap();
        let dest = out.path().join("x.zip");
        let mut seen = 0;
        write(&p, &dest, Format::Zip, &AtomicBool::new(false), |n| {
            seen = n
        })
        .unwrap();
        assert_eq!(seen, 3);
        let z = zip_entries(&dest);
        let yaml: serde_json::Value = serde_json::from_str(&z["data.yaml"]).unwrap();
        assert_eq!(yaml["names"], serde_json::json!(["bus \"x\": y"]));
        assert_eq!(yaml["train"], "images");
        assert_eq!(z["labels/n.txt"], "0 0.750000 0.750000 0.500000 0.500000\n");
        assert_eq!(z["labels/n_3.txt"], "");
        assert!(z.contains_key("images/n.png") && z.contains_key("images/n_3.png"));
        assert!(!dest.with_extension("zip.part").exists());

        // car only: b holds bus boxes only, so it is left out; c stays as Empty.
        let spec = Spec {
            class_ids: vec![e.car.clone()],
            ..spec
        };
        let p = plan(&e.db.lock().unwrap(), &e.root(), &spec).unwrap();
        assert_eq!(p.summary().images, 2);
    }

    #[test]
    fn selected_keeps_unreviewed_and_writes_no_txt_without_labels() {
        let e = env();
        let spec = Spec {
            dataset_id: e.ds.clone(),
            scope: Scope::Selected {
                image_ids: vec!["d".into(), "e".into()],
            },
            class_ids: vec![e.car.clone(), e.bus.clone()],
        };
        let p = plan(&e.db.lock().unwrap(), &e.root(), &spec).unwrap();
        let out = tempfile::tempdir().unwrap();
        let dest = out.path().join("folder");
        write(&p, &dest, Format::Folder, &AtomicBool::new(false), |_| {}).unwrap();
        let mut labels: Vec<_> = std::fs::read_dir(dest.join("labels"))
            .unwrap()
            .map(|f| f.unwrap().file_name().into_string().unwrap())
            .collect();
        labels.sort();
        assert_eq!(labels, ["n.txt"]);
        assert_eq!(std::fs::read_dir(dest.join("images")).unwrap().count(), 2);
    }

    #[test]
    fn a_stop_leaves_nothing() {
        let e = env();
        let spec = Spec {
            dataset_id: e.ds.clone(),
            scope: Scope::Reviewed,
            class_ids: vec![e.car.clone()],
        };
        let p = plan(&e.db.lock().unwrap(), &e.root(), &spec).unwrap();
        let out = tempfile::tempdir().unwrap();
        let cancel = AtomicBool::new(false);
        let dest = out.path().join("x.zip");
        let r = write(&p, &dest, Format::Zip, &cancel, |_| {
            cancel.store(true, Ordering::Relaxed)
        });
        assert!(matches!(r, Err(AppError::Cancelled)));
        assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
        let dest = out.path().join("dir");
        cancel.store(false, Ordering::Relaxed);
        let r = write(&p, &dest, Format::Folder, &cancel, |_| {
            cancel.store(true, Ordering::Relaxed)
        });
        assert!(r.is_err());
        assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_training_set_keeps_its_split() {
        let e = env();
        let set = ft::set(&e, None);
        let conn = e.db.lock().unwrap();
        let classes: Vec<String> = sets::get(&conn, &set)
            .unwrap()
            .unwrap()
            .classes
            .into_iter()
            .map(|c| c.class_id)
            .collect();
        let spec = Spec {
            dataset_id: e.ds.clone(),
            scope: Scope::Set {
                set_id: set.clone(),
                split: true,
            },
            class_ids: classes.clone(),
        };
        let p = plan(&conn, &e.root(), &spec).unwrap();
        let s = p.summary();
        let n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM training_set_images WHERE set_id = ?1",
                [&set],
                |r| r.get(0),
            )
            .unwrap();
        let n = n as usize;
        assert!(n > 0);
        assert_eq!((s.images, s.train + s.val), (n, n));
        let out = tempfile::tempdir().unwrap();
        let dest = out.path().join("x.zip");
        write(&p, &dest, Format::Zip, &AtomicBool::new(false), |_| {}).unwrap();
        let z = zip_entries(&dest);
        let yaml: serde_json::Value = serde_json::from_str(&z["data.yaml"]).unwrap();
        assert_eq!(yaml["val"], "images/val");
        let imgs = z
            .keys()
            .filter(|k| k.starts_with("images/train/") || k.starts_with("images/val/"));
        assert_eq!(imgs.count(), n);

        // Without the split everything sits in images/.
        let spec = Spec {
            scope: Scope::Set {
                set_id: set.clone(),
                split: false,
            },
            ..spec
        };
        assert_eq!(plan(&conn, &e.root(), &spec).unwrap().summary().train, 0);
        // A class outside the set is refused.
        let spec = Spec {
            class_ids: vec!["nope".into()],
            ..spec
        };
        assert!(plan(&conn, &e.root(), &spec).is_err());
    }

    #[test]
    fn unique_names_ignore_case() {
        let mut t = HashSet::new();
        assert_eq!(unique_name(&mut t, "A.jpg", "jpeg"), "A.jpeg");
        assert_eq!(unique_name(&mut t, "a.png", "jpeg"), "a_2.jpeg");
        assert_eq!(unique_name(&mut t, "", "png"), "image.png");
        assert_eq!(unique_name(&mut t, "x/../y.png", "png"), "y.png");
    }
}
