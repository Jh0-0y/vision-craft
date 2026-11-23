//! The YOLO folder of a training set: `training-sets/<id>/{images,labels}/{train,val}` + `data.yaml`.
//! Originals are linked, not copied, when the disk allows it (ADR-004 decision 6).

use super::model::TrainingSet;
use super::repository;
use crate::domain::labeling::{self, Geom};
use crate::domain::workspace::resolve_inside;
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const DIR: &str = "training-sets";

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LinkMode {
    Clone,
    Hardlink,
    Copy,
}

impl LinkMode {
    pub fn as_str(self) -> &'static str {
        match self {
            LinkMode::Clone => "clone",
            LinkMode::Hardlink => "hardlink",
            LinkMode::Copy => "copy",
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BuildResult {
    #[serde(rename_all = "camelCase")]
    Built { link_mode: LinkMode },
    /// Linking is impossible here; copying needs the user's yes (ADR-004 decision 6).
    #[serde(rename_all = "camelCase")]
    NeedsCopy { needed: u64, free: u64 },
}

#[cfg(target_os = "macos")]
fn clone_file(src: &Path, dst: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let s = CString::new(src.as_os_str().as_bytes())?;
    let d = CString::new(dst.as_os_str().as_bytes())?;
    // SAFETY: both are valid NUL-terminated paths for the duration of the call.
    if unsafe { libc::clonefile(s.as_ptr(), d.as_ptr(), 0) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(target_os = "macos"))]
fn clone_file(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

fn link(src: &Path, dst: &Path, mode: LinkMode) -> io::Result<()> {
    match mode {
        LinkMode::Clone => clone_file(src, dst),
        LinkMode::Hardlink => std::fs::hard_link(src, dst),
        LinkMode::Copy => std::fs::copy(src, dst).map(|_| ()),
    }
}

#[cfg(unix)]
fn free_bytes(dir: &Path) -> io::Result<u64> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let p = CString::new(dir.as_os_str().as_bytes())?;
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: valid path and an out struct we own.
    if unsafe { libc::statvfs(p.as_ptr(), &mut st) } != 0 {
        return Err(io::Error::last_os_error());
    }
    #[allow(clippy::unnecessary_cast)] // field widths differ per platform
    Ok(st.f_bavail as u64 * st.f_frsize as u64)
}

#[cfg(windows)]
fn free_bytes(dir: &Path) -> io::Result<u64> {
    use std::os::windows::ffi::OsStrExt;
    let w: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0u64;
    // SAFETY: NUL-terminated wide path; the other outputs are optional.
    let ok = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            w.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(free)
    }
}

/// Clone, else hardlink, else copy: decided by linking one real original into `dir` before building.
fn probe(src: &Path, dir: &Path) -> LinkMode {
    #[cfg(test)]
    if let Some(m) = tests::FORCE.with(|f| f.get()) {
        return m;
    }
    let p = dir.join(format!(".probe-{}", uuid::Uuid::new_v4()));
    for mode in [LinkMode::Clone, LinkMode::Hardlink] {
        if link(src, &p, mode).is_ok() {
            let _ = std::fs::remove_file(&p);
            return mode;
        }
    }
    LinkMode::Copy
}

struct Item {
    src: PathBuf,
    split: String,
    /// `<image id>.<ext>`; the label is `<image id>.txt`.
    file: String,
    stem: String,
    label: String,
}

/// Everything read from the DB; building the folder then needs no connection.
pub struct Prepared {
    set: TrainingSet,
    items: Vec<Item>,
    bytes: u64,
}

/// One YOLO line per box: class number and center/size normalized to the upright image.
fn label_text(
    shapes: &[labeling::Shape],
    numbers: &HashMap<&str, u32>,
    w: u32,
    h: u32,
) -> AppResult<String> {
    let (w, h) = (f64::from(w), f64::from(h));
    let mut out = String::new();
    for s in shapes {
        let no = numbers.get(s.class_id.as_str()).ok_or_else(|| {
            AppError::InvalidInput(format!("class {} not in the set's class table", s.class_id))
        })?;
        let Geom::Box { x, y, w: bw, h: bh } = s.geom;
        let _ = writeln!(
            out,
            "{no} {:.6} {:.6} {:.6} {:.6}",
            (x + bw / 2.0) / w,
            (y + bh / 2.0) / h,
            bw / w,
            bh / h
        );
    }
    Ok(out)
}

pub fn prepare(conn: &Connection, root: &Path, set_id: &str) -> AppResult<Prepared> {
    let set = repository::get(conn, set_id)?
        .ok_or_else(|| AppError::InvalidInput("unknown training set".into()))?;
    if set.tile.is_some() {
        // Tile labels and empty-tile selection wait for vc-ai's final `tiling-v1` document.
        return Err(AppError::InvalidInput(
            "tiled training sets are not built yet".into(),
        ));
    }
    let numbers: HashMap<&str, u32> = set
        .classes
        .iter()
        .map(|c| (c.class_id.as_str(), c.no))
        .collect();
    let mut items = Vec::new();
    let mut bytes = 0;
    for r in repository::build_rows(conn, set_id)? {
        let src = resolve_inside(root, &r.file)?;
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png")
            .to_owned();
        let shapes = labeling::shapes_at(conn, &r.image_id, r.rev)?;
        items.push(Item {
            label: label_text(&shapes, &numbers, r.width, r.height)?,
            src,
            split: r.split,
            file: format!("{}.{ext}", r.image_id),
            stem: r.image_id,
        });
        bytes += r.bytes;
    }
    drop(numbers);
    Ok(Prepared { set, items, bytes })
}

fn data_yaml(dir: &Path, set: &TrainingSet) -> String {
    // JSON is valid YAML; it quotes class names safely.
    let names: Vec<&str> = set.classes.iter().map(|c| c.name.as_str()).collect();
    serde_json::to_string_pretty(&serde_json::json!({
        "path": dir.to_string_lossy(),
        "train": "images/train",
        "val": "images/val",
        "nc": names.len(),
        "names": names,
    }))
    .expect("plain data")
}

fn write(root: &Path, p: &Prepared, mode: LinkMode) -> AppResult<()> {
    let base = root.join(DIR);
    let dir = base.join(&p.set.id);
    let part = base.join(format!("{}.part", p.set.id));
    let _ = std::fs::remove_dir_all(&part);
    let result = (|| -> AppResult<()> {
        for kind in ["images", "labels"] {
            for split in ["train", "val"] {
                std::fs::create_dir_all(part.join(kind).join(split))?;
            }
        }
        for it in &p.items {
            link(
                &it.src,
                &part.join("images").join(&it.split).join(&it.file),
                mode,
            )?;
            std::fs::write(
                part.join("labels")
                    .join(&it.split)
                    .join(format!("{}.txt", it.stem)),
                &it.label,
            )?;
        }
        std::fs::write(part.join("data.yaml"), data_yaml(&dir, &p.set))?;
        if dir.exists() {
            std::fs::remove_dir_all(&dir)?;
        }
        std::fs::rename(&part, &dir)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&part);
    }
    result
}

/// Builds (or rebuilds) the YOLO folder. The DB lock is held only to read and to record the state.
pub fn build(
    root: &Path,
    db: &Mutex<Connection>,
    set_id: &str,
    allow_copy: bool,
) -> AppResult<BuildResult> {
    static BUILDING: Mutex<Vec<String>> = Mutex::new(Vec::new());
    if BUILDING.lock().unwrap().iter().any(|id| id == set_id) {
        return Err(AppError::JobBusy);
    }
    BUILDING.lock().unwrap().push(set_id.to_owned());
    let out = build_one(root, db, set_id, allow_copy);
    BUILDING.lock().unwrap().retain(|id| id != set_id);
    out
}

fn build_one(
    root: &Path,
    db: &Mutex<Connection>,
    set_id: &str,
    allow_copy: bool,
) -> AppResult<BuildResult> {
    let p = prepare(&db.lock().unwrap(), root, set_id)?;
    let base = root.join(DIR);
    std::fs::create_dir_all(&base)?;
    let mode = p
        .items
        .first()
        .map_or(LinkMode::Hardlink, |it| probe(&it.src, &base));
    if mode == LinkMode::Copy && !allow_copy {
        return Ok(BuildResult::NeedsCopy {
            needed: p.bytes,
            free: free_bytes(&base)?,
        });
    }
    repository::set_files(&db.lock().unwrap(), set_id, "building", None)?;
    let written = write(root, &p, mode);
    let state = if written.is_ok() { "ready" } else { "failed" };
    repository::set_files(&db.lock().unwrap(), set_id, state, Some(mode.as_str()))?;
    written.map(|()| BuildResult::Built { link_mode: mode })
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::domain::dataset;
    use crate::domain::labeling::Shape;
    use crate::domain::training::model::{EmptyTiles, NewTrainingSet, TileSettings};
    use crate::shared::db;
    use std::cell::Cell;

    thread_local! {
        pub static FORCE: Cell<Option<LinkMode>> = const { Cell::new(None) };
    }

    struct Env {
        dir: tempfile::TempDir,
        db: Mutex<Connection>,
        ds: String,
        car: String,
        bus: String,
    }

    impl Env {
        /// Workspace roots are canonical (`/var` is a symlink on macOS).
        fn root(&self) -> PathBuf {
            self.dir.path().canonicalize().unwrap()
        }
    }

    fn env() -> Env {
        let dir = tempfile::tempdir().unwrap();
        let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        let ds = dataset::create(&conn, "d").unwrap().id;
        let car = labeling::create_class(&conn, &ds, "car").unwrap().id;
        let bus = labeling::create_class(&conn, &ds, "bus \"x\": y")
            .unwrap()
            .id;
        Env {
            dir,
            db: Mutex::new(conn),
            ds,
            car,
            bus,
        }
    }

    /// A 200x100 image stored like an import does (read-only file under media/).
    fn add(e: &Env, id: &str) {
        let rel = format!("media/{}/{id}.png", e.ds);
        let p = e.root().join(&rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, format!("png bytes of {id}")).unwrap();
        let mut perm = std::fs::metadata(&p).unwrap().permissions();
        perm.set_readonly(true);
        std::fs::set_permissions(&p, perm).unwrap();
        e.db.lock().unwrap().execute(
            "INSERT INTO images (id, dataset_id, file, original_name, format, width, height, bytes, imported_at, source)
             VALUES (?1, ?2, ?3, 'n', 'png', 200, 100, 17, 0, 'files')",
            [id, &e.ds, &rel],
        ).unwrap();
    }

    fn bx(class: &str, x: f64, y: f64, w: f64, h: f64) -> Shape {
        Shape {
            class_id: class.into(),
            geom: Geom::Box { x, y, w, h },
        }
    }

    fn set(e: &Env, tile: Option<TileSettings>) -> String {
        let new = NewTrainingSet {
            name: "s".into(),
            dataset_id: e.ds.clone(),
            seed: 0,
            val_pct: 20,
            tile,
            bg_warn_pct: 50,
        };
        super::super::create(&mut e.db.lock().unwrap(), &new)
            .unwrap()
            .id
    }

    fn split_of(e: &Env, set: &str, img: &str) -> String {
        e.db.lock()
            .unwrap()
            .query_row(
                "SELECT split FROM training_set_images WHERE set_id = ?1 AND image_id = ?2",
                [set, img],
                |r| r.get(0),
            )
            .unwrap()
    }

    fn files_state(e: &Env, set: &str) -> (String, Option<String>) {
        e.db.lock()
            .unwrap()
            .query_row(
                "SELECT files, link_mode FROM training_sets WHERE id = ?1",
                [set],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
    }

    #[test]
    fn builds_the_yolo_folder() {
        let e = env();
        add(&e, "a");
        add(&e, "b");
        add(&e, "c"); // left unlabeled
        let (car, bus) = (e.car.clone(), e.bus.clone());
        labeling::save(
            &mut e.db.lock().unwrap(),
            "a",
            None,
            &[
                bx(&car, 0.0, 0.0, 100.0, 50.0),
                bx(&bus, 150.0, 25.0, 50.0, 50.0),
            ],
            false,
        )
        .unwrap();
        labeling::save(&mut e.db.lock().unwrap(), "b", None, &[], true).unwrap();
        let id = set(&e, None);
        let root = &e.root();
        assert_eq!(
            build(root, &e.db, &id, false).unwrap(),
            BuildResult::Built {
                link_mode: LinkMode::Clone
            },
            "APFS temp dir clones"
        );
        assert_eq!(files_state(&e, &id), ("ready".into(), Some("clone".into())));

        let dir = root.join(DIR).join(&id);
        let (sa, sb) = (split_of(&e, &id, "a"), split_of(&e, &id, "b"));
        assert_eq!(
            std::fs::read_to_string(dir.join(format!("images/{sa}/a.png"))).unwrap(),
            "png bytes of a"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join(format!("labels/{sa}/a.txt"))).unwrap(),
            "0 0.250000 0.250000 0.500000 0.500000\n1 0.875000 0.500000 0.250000 0.500000\n"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join(format!("labels/{sb}/b.txt"))).unwrap(),
            "",
            "negative = empty txt"
        );
        assert!(!dir.join("images/train/c.png").exists() && !dir.join("images/val/c.png").exists());
        for d in ["images/train", "images/val", "labels/train", "labels/val"] {
            assert!(dir.join(d).is_dir(), "{d}");
        }
        let yaml: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("data.yaml")).unwrap()).unwrap();
        assert_eq!(yaml["path"], dir.to_string_lossy().as_ref());
        assert_eq!(yaml["names"], serde_json::json!(["car", "bus \"x\": y"]));
        assert_eq!(
            (yaml["train"].as_str(), yaml["nc"].as_u64()),
            (Some("images/train"), Some(2))
        );
        assert!(!root.join(DIR).join(format!("{id}.part")).exists());

        // Rebuilding gives the same files.
        let before = std::fs::read(dir.join(format!("labels/{sa}/a.txt"))).unwrap();
        build(root, &e.db, &id, false).unwrap();
        assert_eq!(
            std::fs::read(dir.join(format!("labels/{sa}/a.txt"))).unwrap(),
            before
        );
    }

    #[test]
    fn copying_waits_for_a_yes() {
        let e = env();
        add(&e, "a");
        let car = e.car.clone();
        labeling::save(
            &mut e.db.lock().unwrap(),
            "a",
            None,
            &[bx(&car, 0.0, 0.0, 10.0, 10.0)],
            false,
        )
        .unwrap();
        let id = set(&e, None);
        FORCE.with(|f| f.set(Some(LinkMode::Copy)));
        let r = build(&e.root(), &e.db, &id, false).unwrap();
        let BuildResult::NeedsCopy { needed, free } = r else {
            panic!("{r:?}")
        };
        assert_eq!(needed, 17);
        assert!(free > 0);
        assert_eq!(
            files_state(&e, &id),
            ("none".into(), None),
            "nothing written before the yes"
        );
        assert!(!e.root().join(DIR).join(&id).exists());
        assert_eq!(
            build(&e.root(), &e.db, &id, true).unwrap(),
            BuildResult::Built {
                link_mode: LinkMode::Copy
            }
        );
        FORCE.with(|f| f.set(None));
        assert_eq!(files_state(&e, &id), ("ready".into(), Some("copy".into())));
    }

    #[test]
    fn hardlinks_when_cloning_is_not_possible() {
        let e = env();
        add(&e, "a");
        let car = e.car.clone();
        labeling::save(
            &mut e.db.lock().unwrap(),
            "a",
            None,
            &[bx(&car, 0.0, 0.0, 10.0, 10.0)],
            false,
        )
        .unwrap();
        let id = set(&e, None);
        FORCE.with(|f| f.set(Some(LinkMode::Hardlink)));
        build(&e.root(), &e.db, &id, false).unwrap();
        FORCE.with(|f| f.set(None));
        let s = split_of(&e, &id, "a");
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let linked = std::fs::metadata(
                e.dir
                    .path()
                    .join(DIR)
                    .join(&id)
                    .join(format!("images/{s}/a.png")),
            )
            .unwrap();
            assert_eq!(linked.nlink(), 2);
        }
    }

    #[test]
    fn a_missing_original_fails_and_leaves_nothing() {
        let e = env();
        add(&e, "a");
        let car = e.car.clone();
        labeling::save(
            &mut e.db.lock().unwrap(),
            "a",
            None,
            &[bx(&car, 0.0, 0.0, 10.0, 10.0)],
            false,
        )
        .unwrap();
        let id = set(&e, None);
        let p = e.root().join(format!("media/{}/a.png", e.ds));
        let mut perm = std::fs::metadata(&p).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        std::fs::set_permissions(&p, perm).unwrap();
        std::fs::remove_file(&p).unwrap();
        FORCE.with(|f| f.set(Some(LinkMode::Hardlink)));
        assert!(build(&e.root(), &e.db, &id, false).is_err());
        FORCE.with(|f| f.set(None));
        assert_eq!(
            files_state(&e, &id).0,
            "none",
            "found before anything is written"
        );
        assert!(!e.root().join(DIR).join(&id).exists());
    }

    #[test]
    fn tiled_sets_wait_for_the_tile_rule() {
        let e = env();
        add(&e, "a");
        labeling::save(&mut e.db.lock().unwrap(), "a", None, &[], true).unwrap();
        let id = set(
            &e,
            Some(TileSettings {
                size: 640,
                stride: 512,
                keep_pct: 10,
                empty: EmptyTiles::All,
            }),
        );
        assert!(matches!(
            build(&e.root(), &e.db, &id, false),
            Err(AppError::InvalidInput(_))
        ));
    }
}
