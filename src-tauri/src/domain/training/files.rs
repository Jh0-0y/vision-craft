//! The YOLO folder of a training set: `training-sets/<id>/{images,labels}/{train,val}` + `data.yaml`.
//! Originals are linked, not copied, when the disk allows it (ADR-004 decision 6).

use super::model::TrainingSet;
use super::repository;
use super::tiling::{self, Tile};
use crate::domain::labeling::{self, Geom};
use crate::domain::workspace::resolve_inside;
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const DIR: &str = "training-sets";
/// Tiled sets only: whole val originals for slice scores, listed by [`FULL_YAML`].
pub const FULL_VAL: &str = "val-full";
pub const FULL_YAML: &str = "data-full.yaml";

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
pub(crate) fn free_bytes(dir: &Path) -> io::Result<u64> {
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
pub(crate) fn free_bytes(dir: &Path) -> io::Result<u64> {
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
    /// File under `images/<split>/`; the label is `<stem>.txt` under `labels/<split>/`.
    file: String,
    stem: String,
    label: String,
    /// `None`: link the original. `Some`: the worker's `tile` job cuts this rectangle as PNG.
    crop: Option<Tile>,
    /// The same tile PNG in another ready set, linked instead of cut again.
    reuse: Option<PathBuf>,
}

/// Everything read from the DB; building the folder then needs no connection.
pub struct Prepared {
    set: TrainingSet,
    items: Vec<Item>,
    /// Bytes of the originals that are linked (copied, when linking is impossible).
    bytes: u64,
}

/// One YOLO line per box of the set's classes: class number and center/size normalized to the
/// upright image.
pub(crate) fn label_text(
    shapes: &[labeling::Shape],
    numbers: &HashMap<&str, u32>,
    w: u32,
    h: u32,
) -> AppResult<String> {
    let (w, h) = (f64::from(w), f64::from(h));
    let mut out = String::new();
    for s in shapes {
        // Boxes of classes outside the set are left out (ADR-012 decision 10).
        let Some(no) = numbers.get(s.class_id.as_str()) else {
            continue;
        };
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

/// The original's extension, as its copy in the set folder keeps it.
pub(crate) fn ext_of(file: &str) -> String {
    Path::new(file)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_owned()
}

pub fn prepare(conn: &Connection, root: &Path, set_id: &str) -> AppResult<Prepared> {
    let set = repository::get(conn, set_id)?
        .ok_or_else(|| AppError::InvalidInput("unknown training set".into()))?;
    let numbers: HashMap<&str, u32> = set
        .classes
        .iter()
        .map(|c| (c.class_id.as_str(), c.no))
        .collect();
    let mut tiles: HashMap<String, Vec<repository::TileRow>> = HashMap::new();
    if set.tile.is_some() {
        for t in repository::tile_rows(conn, set_id)?
            .into_iter()
            .filter(|t| t.used)
        {
            tiles.entry(t.image_id.clone()).or_default().push(t);
        }
    }
    let mut items = Vec::new();
    let mut bytes = 0;
    for r in repository::build_rows(conn, set_id)? {
        let src = resolve_inside(root, &r.file)?;
        let ext = ext_of(&r.file);
        let shapes = labeling::shapes_at(conn, &r.image_id, r.rev)?;
        let label = label_text(&shapes, &numbers, r.width, r.height)?;
        if set.tile.is_some() && r.split == "val" {
            // Slice scores need the whole originals with their own labels (ADR-007 decision 5).
            items.push(Item {
                label: label.clone(),
                src: src.clone(),
                split: FULL_VAL.into(),
                file: format!("{}.{ext}", r.image_id),
                stem: r.image_id.clone(),
                crop: None,
                reuse: None,
            });
            bytes += r.bytes;
        }
        let Some(keep) = set.tile.map(|t| t.keep_pct) else {
            items.push(Item {
                label,
                src,
                split: r.split,
                file: format!("{}.{ext}", r.image_id),
                stem: r.image_id,
                crop: None,
                reuse: None,
            });
            bytes += r.bytes;
            continue;
        };
        for t in tiles.remove(&r.image_id).unwrap_or_default() {
            let stem = format!("{}_{}", r.image_id, t.idx);
            // A tile covering the whole original has the same pixels: link it (rule section 4-5).
            let (file, crop) = if t.whole {
                bytes += r.bytes;
                (format!("{stem}.{ext}"), None)
            } else {
                (format!("{stem}.png"), Some(t.tile))
            };
            let reuse = match crop {
                Some(c) => repository::ready_tile(conn, set_id, &r.image_id, &c)?
                    .and_then(|rel| resolve_inside(root, &rel).ok()),
                None => None,
            };
            items.push(Item {
                reuse,
                label: tiling::tile_label(&label, r.width, r.height, t.tile, keep),
                src: src.clone(),
                split: r.split.clone(),
                file,
                stem,
                crop,
            });
        }
    }
    drop(numbers);
    Ok(Prepared { set, items, bytes })
}

fn data_yaml(dir: &Path, set: &TrainingSet, val: &str) -> String {
    // JSON is valid YAML; it quotes class names safely.
    let names: Vec<&str> = set.classes.iter().map(|c| c.name.as_str()).collect();
    serde_json::to_string_pretty(&serde_json::json!({
        "path": dir.to_string_lossy(),
        "train": "images/train",
        "val": format!("images/{val}"),
        "nc": names.len(),
        "names": names,
    }))
    .expect("plain data")
}

/// Width and height from a PNG's IHDR.
fn png_size(p: &Path) -> io::Result<(u32, u32)> {
    let mut b = [0u8; 24];
    std::fs::File::open(p)?.read_exact(&mut b)?;
    if &b[..8] != b"\x89PNG\r\n\x1a\n" || &b[12..16] != b"IHDR" {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let be = |i: usize| u32::from_be_bytes(b[i..i + 4].try_into().expect("4 bytes"));
    Ok((be(16), be(20)))
}

/// Runs the worker's `tile` job on a list file and returns when it has ended.
pub type Tiler<'a> = &'a dyn Fn(&Path) -> AppResult<()>;

/// The worker wrote every tile where Rust told it to: a plain file (not a link) of the right size.
fn check_tiles(part: &Path, p: &Prepared) -> AppResult<()> {
    for it in &p.items {
        let Some(t) = it.crop else { continue };
        let dst = part.join("images").join(&it.split).join(&it.file);
        let meta = std::fs::symlink_metadata(&dst)
            .map_err(|_| AppError::JobFailed(format!("missing tile {}", it.file)))?;
        if !meta.file_type().is_file() || png_size(&dst).ok() != Some((t.w, t.h)) {
            return Err(AppError::JobFailed(format!("bad tile {}", it.file)));
        }
    }
    Ok(())
}

fn write(root: &Path, p: &Prepared, mode: LinkMode, tiler: Tiler) -> AppResult<()> {
    let base = root.join(DIR);
    let dir = base.join(&p.set.id);
    let part = base.join(format!("{}.part", p.set.id));
    let list_dir = root.join("jobs").join(format!("tiles-{}", p.set.id));
    let _ = std::fs::remove_dir_all(&part);
    let result = (|| -> AppResult<()> {
        let tiled = p.set.tile.is_some();
        for kind in ["images", "labels"] {
            for split in ["train", "val"]
                .into_iter()
                .chain(tiled.then_some(FULL_VAL))
            {
                std::fs::create_dir_all(part.join(kind).join(split))?;
            }
        }
        let mut list = Vec::new();
        for it in &p.items {
            let dst = part.join("images").join(&it.split).join(&it.file);
            match it.crop {
                None => link(&it.src, &dst, mode)?,
                Some(t) => {
                    let reused = it.reuse.as_ref().is_some_and(|r| {
                        let ok =
                            link(r, &dst, mode).is_ok() && png_size(&dst).ok() == Some((t.w, t.h));
                        if !ok {
                            let _ = std::fs::remove_file(&dst);
                        }
                        ok
                    });
                    if !reused {
                        list.push(serde_json::json!({
                            "src": it.src, "dst": dst, "x": t.x, "y": t.y, "w": t.w, "h": t.h,
                        }));
                    }
                }
            }
            std::fs::write(
                part.join("labels")
                    .join(&it.split)
                    .join(format!("{}.txt", it.stem)),
                &it.label,
            )?;
        }
        if !list.is_empty() {
            std::fs::create_dir_all(&list_dir)?;
            let file = list_dir.join("tiles.json");
            std::fs::write(&file, serde_json::to_vec(&list).expect("plain data"))?;
            tiler(&file)?;
            check_tiles(&part, p)?;
        }
        std::fs::write(part.join("data.yaml"), data_yaml(&dir, &p.set, "val"))?;
        if tiled {
            std::fs::write(part.join(FULL_YAML), data_yaml(&dir, &p.set, FULL_VAL))?;
        }
        if dir.exists() {
            std::fs::remove_dir_all(&dir)?;
        }
        std::fs::rename(&part, &dir)?;
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&list_dir);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&part);
    }
    result
}

static BUILDING: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Sets a validation reads now; their files can't be rebuilt or deleted until it ends.
static HELD: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Marks the set's files as read by a job; `false` when it is being built.
pub fn hold(set_id: &str) -> bool {
    let building = BUILDING.lock().unwrap();
    if building.iter().any(|id| id == set_id) {
        return false;
    }
    HELD.lock().unwrap().push(set_id.to_owned());
    true
}

/// Undoes one [`hold`].
pub fn release(set_id: &str) {
    let mut held = HELD.lock().unwrap();
    if let Some(i) = held.iter().position(|id| id == set_id) {
        held.remove(i);
    }
}

pub fn held(set_id: &str) -> bool {
    HELD.lock().unwrap().iter().any(|id| id == set_id)
}

/// Some set is being built or read by a validation now.
pub fn any_in_use() -> bool {
    !BUILDING.lock().unwrap().is_empty() || !HELD.lock().unwrap().is_empty()
}

/// The set's files are being built now.
pub fn building(set_id: &str) -> bool {
    BUILDING.lock().unwrap().iter().any(|id| id == set_id)
}

/// On workspace open: sets left `building` by an app that died become `failed`, so they can be
/// rebuilt or deleted again. Builds running in this app keep their state.
pub fn recover(conn: &Connection) -> AppResult<usize> {
    let mut n = 0;
    let ids: Vec<String> = conn
        .prepare("SELECT id FROM training_sets WHERE files = 'building'")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids.iter().filter(|id| !building(id)) {
        repository::set_files(conn, id, "failed", None)?;
        n += 1;
    }
    Ok(n)
}

/// Builds (or rebuilds) the YOLO folder. The DB lock is held only to read and to record the state.
/// `tiler` is called only when some tile isn't the whole original.
/// The link mode the build will use, and the copy question when it can only copy.
fn link_of(root: &Path, p: &Prepared) -> AppResult<(LinkMode, Option<BuildResult>)> {
    let base = root.join(DIR);
    std::fs::create_dir_all(&base)?;
    let mode = p
        .items
        .iter()
        .find(|it| it.crop.is_none())
        .map_or(LinkMode::Hardlink, |it| probe(&it.src, &base));
    let need = if mode == LinkMode::Copy {
        Some(BuildResult::NeedsCopy {
            needed: p.bytes,
            free: free_bytes(&base)?,
        })
    } else {
        None
    };
    Ok((mode, need))
}

/// Asks before Create closes the sheet (UI-28 ⑤): `NeedsCopy` when this disk can only copy.
pub fn copy_check(root: &Path, conn: &Connection, set_id: &str) -> AppResult<Option<BuildResult>> {
    Ok(link_of(root, &prepare(conn, root, set_id)?)?.1)
}

pub fn build(
    root: &Path,
    db: &Mutex<Connection>,
    set_id: &str,
    allow_copy: bool,
    tiler: Tiler,
) -> AppResult<BuildResult> {
    {
        let mut building = BUILDING.lock().unwrap();
        if building.iter().any(|id| id == set_id) {
            return Err(AppError::JobBusy);
        }
        if held(set_id) {
            return Err(AppError::TrainingSetInUse);
        }
        building.push(set_id.to_owned());
    }
    let out = build_one(root, db, set_id, allow_copy, tiler);
    BUILDING.lock().unwrap().retain(|id| id != set_id);
    out
}

fn build_one(
    root: &Path,
    db: &Mutex<Connection>,
    set_id: &str,
    allow_copy: bool,
    tiler: Tiler,
) -> AppResult<BuildResult> {
    let p = prepare(&db.lock().unwrap(), root, set_id)?;
    let (mode, need) = link_of(root, &p)?;
    if let (Some(need), false) = (need, allow_copy) {
        return Ok(need);
    }
    repository::set_files(&db.lock().unwrap(), set_id, "building", None)?;
    let written = write(root, &p, mode, tiler);
    let state = if written.is_ok() { "ready" } else { "failed" };
    repository::set_files(&db.lock().unwrap(), set_id, state, Some(mode.as_str()))?;
    written.map(|()| BuildResult::Built { link_mode: mode })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::domain::dataset;
    use crate::domain::labeling::Shape;
    use crate::domain::training::model::TileInput;
    use crate::shared::db;
    use std::cell::Cell;

    thread_local! {
        pub static FORCE: Cell<Option<LinkMode>> = const { Cell::new(None) };
    }

    pub(crate) struct Env {
        pub dir: tempfile::TempDir,
        pub db: Mutex<Connection>,
        pub ds: String,
        pub car: String,
        pub bus: String,
    }

    impl Env {
        /// Workspace roots are canonical (`/var` is a symlink on macOS).
        pub fn root(&self) -> PathBuf {
            self.dir.path().canonicalize().unwrap()
        }
    }

    pub(crate) fn env() -> Env {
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
    pub(crate) fn add(e: &Env, id: &str) {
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

    pub(crate) fn bx(class: &str, x: f64, y: f64, w: f64, h: f64) -> Shape {
        Shape {
            class_id: class.into(),
            geom: Geom::Box { x, y, w, h },
        }
    }

    pub(crate) fn set(e: &Env, tile: Option<TileInput>) -> String {
        let new = super::super::like_before(&e.db.lock().unwrap(), &e.ds, "s", 0, 20, tile);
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
    fn a_build_left_by_a_dead_app_fails_on_open() {
        let e = env();
        add(&e, "a");
        let car = e.car.clone();
        let a = [bx(&car, 0.0, 0.0, 10.0, 10.0)];
        labeling::save(&mut e.db.lock().unwrap(), "a", None, &a, false).unwrap();
        let (dead, live) = (set(&e, None), set(&e, None));
        for id in [&dead, &live] {
            repository::set_files(&e.db.lock().unwrap(), id, "building", None).unwrap();
        }
        BUILDING.lock().unwrap().push(live.clone());
        assert_eq!(recover(&e.db.lock().unwrap()).unwrap(), 1);
        BUILDING.lock().unwrap().retain(|id| id != &live);
        assert_eq!(files_state(&e, &dead).0, "failed");
        assert_eq!(files_state(&e, &live).0, "building");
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
            build(root, &e.db, &id, false, &no_tiles).unwrap(),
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
        assert!(
            !dir.join(FULL_YAML).exists() && !dir.join("images/val-full").exists(),
            "untiled"
        );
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
        build(root, &e.db, &id, false, &no_tiles).unwrap();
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
        let asked = copy_check(&e.root(), &e.db.lock().unwrap(), &id).unwrap();
        let r = build(&e.root(), &e.db, &id, false, &no_tiles).unwrap();
        // Free space can move between the two calls; the question is the same.
        assert!(matches!(
            asked,
            Some(BuildResult::NeedsCopy { needed: 17, .. })
        ));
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
            build(&e.root(), &e.db, &id, true, &no_tiles).unwrap(),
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
        build(&e.root(), &e.db, &id, false, &no_tiles).unwrap();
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
        assert!(build(&e.root(), &e.db, &id, false, &no_tiles).is_err());
        FORCE.with(|f| f.set(None));
        assert_eq!(
            files_state(&e, &id).0,
            "none",
            "found before anything is written"
        );
        assert!(!e.root().join(DIR).join(&id).exists());
    }

    fn no_tiles(_: &Path) -> AppResult<()> {
        panic!("untiled sets never start the tile job")
    }

    fn add_sized(e: &Env, id: &str, w: u32, h: u32) {
        add(e, id);
        e.db.lock()
            .unwrap()
            .execute(
                "UPDATE images SET width = ?2, height = ?3 WHERE id = ?1",
                rusqlite::params![id, w, h],
            )
            .unwrap();
    }

    /// Stand-in for the worker: cuts nothing, writes a PNG of the asked size at each `dst`.
    pub(crate) fn fake_tiler(list: &Path) -> AppResult<()> {
        let items: Vec<serde_json::Value> =
            serde_json::from_slice(&std::fs::read(list).unwrap()).unwrap();
        for it in items {
            let (w, h) = (
                it["w"].as_u64().unwrap() as u32,
                it["h"].as_u64().unwrap() as u32,
            );
            image::RgbImage::new(w, h)
                .save(it["dst"].as_str().unwrap())
                .unwrap();
        }
        Ok(())
    }

    pub(crate) fn tiled_env() -> (Env, String) {
        let e = env();
        add_sized(&e, "big", 800, 400); // T=320, S=256: x [0, 256, 480], y [0, 80] -> 6 tiles
        add(&e, "small"); // 200x100: one tile, the whole original
        let car = e.car.clone();
        labeling::save(
            &mut e.db.lock().unwrap(),
            "big",
            None,
            &[bx(&car, 0.0, 0.0, 100.0, 100.0)],
            false,
        )
        .unwrap();
        labeling::save(&mut e.db.lock().unwrap(), "small", None, &[], true).unwrap();
        let id = set(
            &e,
            Some(TileInput {
                size: 320,
                stride: 256,
            }),
        );
        // big (the only boxes) in train, small in val, whichever way ADR-015's rank order falls.
        e.db.lock()
            .unwrap()
            .execute(
                "UPDATE training_set_images SET split = CASE image_id WHEN 'small' THEN 'val' ELSE 'train' END
                 WHERE set_id = ?1",
                [&id],
            )
            .unwrap();
        (e, id)
    }

    #[test]
    fn builds_a_tiled_folder() {
        let (e, id) = tiled_env();
        let r = build(&e.root(), &e.db, &id, false, &fake_tiler).unwrap();
        assert_eq!(
            r,
            BuildResult::Built {
                link_mode: LinkMode::Clone
            }
        );
        let dir = e.root().join(DIR).join(&id);
        let (sb, ss) = (split_of(&e, &id, "big"), split_of(&e, &id, "small"));
        for i in [0, 3] {
            assert_eq!(
                png_size(&dir.join(format!("images/{sb}/big_{i}.png"))).unwrap(),
                (320, 320),
                "tile {i}"
            );
        }
        // Empty tiles of "big" go in only as Background, which this set didn't ask for beyond
        // "small" (ADR-012 decision 12).
        for i in [1, 2, 4, 5] {
            assert!(
                !dir.join(format!("images/{sb}/big_{i}.png")).exists(),
                "tile {i}"
            );
        }
        // Box 0..100 x 0..100 is whole in tile 0 and 20% inside tile 3 (y 80..400), kept at 10%.
        let label =
            |i: u32| std::fs::read_to_string(dir.join(format!("labels/{sb}/big_{i}.txt"))).unwrap();
        assert_eq!(label(0), "0 0.156250 0.156250 0.312500 0.312500\n");
        assert_eq!(label(3), "0 0.156250 0.031250 0.312500 0.062500\n");
        assert_eq!(
            std::fs::read_to_string(dir.join(format!("images/{ss}/small_0.png"))).unwrap(),
            "png bytes of small"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join(format!("labels/{ss}/small_0.txt"))).unwrap(),
            ""
        );
        assert!(
            !e.root().join("jobs").join(format!("tiles-{id}")).exists(),
            "list file removed"
        );
        assert_eq!(files_state(&e, &id).0, "ready");
        // Whole val originals with original-size labels, for slice scores.
        assert!(sb == "val" || ss == "val", "the fixture has a val image");
        for (name, split, label) in [
            ("big", sb, "0 0.062500 0.125000 0.125000 0.250000\n"),
            ("small", ss, ""),
        ] {
            let img = dir.join(format!("images/{FULL_VAL}/{name}.png"));
            let txt = dir.join(format!("labels/{FULL_VAL}/{name}.txt"));
            if split == "val" {
                assert_eq!(
                    std::fs::read_to_string(&img).unwrap(),
                    format!("png bytes of {name}")
                );
                assert_eq!(std::fs::read_to_string(&txt).unwrap(), label);
            } else {
                assert!(!img.exists() && !txt.exists(), "{name} is train");
            }
        }
        let full: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join(FULL_YAML)).unwrap()).unwrap();
        assert_eq!(full["val"], "images/val-full");
        assert_eq!(full["train"], "images/train");
    }

    #[test]
    fn val_full_counts_as_linked_originals_and_a_held_set_is_not_rebuilt() {
        let (e, id) = tiled_env();
        let (sb, ss) = (split_of(&e, &id, "big"), split_of(&e, &id, "small"));
        // Each image is 17 bytes; "small" is a whole tile, and each val image is linked again.
        let want = 17 + [sb, ss].iter().filter(|s| *s == "val").count() as u64 * 17;
        FORCE.with(|f| f.set(Some(LinkMode::Copy)));
        let r = build(&e.root(), &e.db, &id, false, &fake_tiler).unwrap();
        FORCE.with(|f| f.set(None));
        let BuildResult::NeedsCopy { needed, .. } = r else {
            panic!("{r:?}")
        };
        assert_eq!(needed, want);
        assert!(hold(&id));
        assert!(matches!(
            build(&e.root(), &e.db, &id, false, &fake_tiler),
            Err(AppError::TrainingSetInUse)
        ));
        release(&id);
        assert!(build(&e.root(), &e.db, &id, false, &fake_tiler).is_ok());
    }

    #[test]
    fn a_second_set_reuses_ready_tiles() {
        let (e, first) = tiled_env();
        build(&e.root(), &e.db, &first, false, &fake_tiler).unwrap();
        // Same images, same T/S: every cut tile already exists, the job isn't started.
        let second = set(
            &e,
            Some(TileInput {
                size: 320,
                stride: 256,
            }),
        );
        // Sets made before ADR-012 could hold another keep ratio.
        e.db.lock()
            .unwrap()
            .execute(
                "UPDATE training_sets SET keep_pct = 50 WHERE id = ?1",
                [&second],
            )
            .unwrap();
        build(&e.root(), &e.db, &second, false, &no_tiles).unwrap();
        let sb = split_of(&e, &second, "big");
        let p = e
            .root()
            .join(DIR)
            .join(&second)
            .join(format!("images/{sb}/big_3.png"));
        assert_eq!(png_size(&p).unwrap(), (320, 320));
        // Labels follow the new keep ratio, not the reused file: 20% < 50%, so tile 3 is empty.
        let l = e
            .root()
            .join(DIR)
            .join(&second)
            .join(format!("labels/{sb}/big_3.txt"));
        assert_eq!(std::fs::read_to_string(l).unwrap(), "");
        // A reused file of the wrong size is cut again.
        let third = set(
            &e,
            Some(TileInput {
                size: 320,
                stride: 256,
            }),
        );
        let old = e
            .root()
            .join(DIR)
            .join(&first)
            .join(format!("images/{}/big_0.png", split_of(&e, &first, "big")));
        std::fs::remove_file(&old).unwrap();
        image::RgbImage::new(5, 5).save(&old).unwrap();
        std::fs::remove_dir_all(e.root().join(DIR).join(&second)).unwrap();
        e.db.lock()
            .unwrap()
            .execute(
                "UPDATE training_sets SET files = 'deleted' WHERE id = ?1",
                [&second],
            )
            .unwrap();
        let cut = std::cell::RefCell::new(0);
        let count = |list: &Path| {
            let items: Vec<serde_json::Value> =
                serde_json::from_slice(&std::fs::read(list).unwrap()).unwrap();
            *cut.borrow_mut() = items.len();
            fake_tiler(list)
        };
        build(&e.root(), &e.db, &third, false, &count).unwrap();
        assert_eq!(*cut.borrow(), 1, "only the broken tile is cut again");
    }

    #[test]
    fn a_bad_tile_job_fails_the_build() {
        fn wrong_size(list: &Path) -> AppResult<()> {
            let items: Vec<serde_json::Value> =
                serde_json::from_slice(&std::fs::read(list).unwrap()).unwrap();
            for it in items {
                image::RgbImage::new(10, 10)
                    .save(it["dst"].as_str().unwrap())
                    .unwrap();
            }
            Ok(())
        }
        fn half(list: &Path) -> AppResult<()> {
            let items: Vec<serde_json::Value> =
                serde_json::from_slice(&std::fs::read(list).unwrap()).unwrap();
            let it = &items[0];
            image::RgbImage::new(320, 320)
                .save(it["dst"].as_str().unwrap())
                .unwrap();
            Ok(())
        }
        #[cfg(unix)]
        fn links(list: &Path) -> AppResult<()> {
            let items: Vec<serde_json::Value> =
                serde_json::from_slice(&std::fs::read(list).unwrap()).unwrap();
            let png = list.with_file_name("real.png");
            image::RgbImage::new(320, 320).save(&png).unwrap();
            for it in items {
                std::os::unix::fs::symlink(&png, it["dst"].as_str().unwrap()).unwrap();
            }
            Ok(())
        }
        fn stopped(_: &Path) -> AppResult<()> {
            Err(AppError::JobFailed("Stopped".into()))
        }
        let mut bad: Vec<(&str, Tiler)> = vec![
            ("wrong size", &wrong_size),
            ("missing", &half),
            ("stopped", &stopped),
        ];
        #[cfg(unix)]
        bad.push(("symlink", &links));
        for (what, tiler) in bad {
            let (e, id) = tiled_env();
            assert!(
                matches!(
                    build(&e.root(), &e.db, &id, false, tiler),
                    Err(AppError::JobFailed(_))
                ),
                "{what}"
            );
            assert_eq!(files_state(&e, &id).0, "failed", "{what}");
            let left: Vec<_> = std::fs::read_dir(e.root().join(DIR)).unwrap().collect();
            assert!(left.is_empty(), "{what}: {left:?}");
        }
    }

    /// Real worker (`resources/worker/tile.py`) on the engine:
    /// `VC_ENGINE_PYTHON=<engine venv python> cargo test -- --ignored tiles_real --nocapture`.
    /// Every tile PNG must equal the same rectangle of the source, and Ultralytics must read the
    /// folder with the same image and box counts.
    /// The engine for `--ignored` real-engine tests: `VC_ENGINE_PYTHON=<engine venv python>`.
    pub(crate) struct Real {
        pub python: PathBuf,
        pub lock_sha256: String,
        /// The app data folder (settings.json written, as the worker requires).
        pub data: tempfile::TempDir,
    }

    impl Real {
        pub fn new() -> Real {
            let python =
                PathBuf::from(std::env::var_os("VC_ENGINE_PYTHON").expect("set VC_ENGINE_PYTHON"));
            let lock = python.ancestors().nth(3).unwrap().join("uv.lock");
            let data = tempfile::tempdir().unwrap();
            crate::domain::engine::write_settings(data.path()).unwrap();
            Real {
                lock_sha256: crate::domain::engine::sha256_file(&lock).unwrap(),
                python,
                data,
            }
        }

        pub fn spec(
            &self,
            id: &str,
            mut start: serde_json::Map<String, serde_json::Value>,
        ) -> crate::domain::job::Spec {
            use crate::domain::job::{self, Expect, Spec};
            start.insert("max_bytes".into(), 805_306_368.into());
            let worker = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/worker/main.py");
            Spec {
                id: id.into(),
                program: self.python.clone(),
                args: vec!["-I".into(), "-B".into(), worker.into()],
                cwd: self.data.path().join("cwd"),
                log_dir: self.data.path().join("logs"),
                log_file: None,
                env: job::worker_env(self.data.path()),
                expect: Expect {
                    lock_sha256: self.lock_sha256.clone(),
                    python: "3.13.14".into(),
                },
                start,
            }
        }
    }

    /// Real pixels for the originals of [`tiled_env`].
    pub(crate) fn real_sources(e: &Env) {
        for (name, w, h) in [("big", 800, 400), ("small", 200, 100)] {
            let p = e.root().join(format!("media/{}/{name}.png", e.ds));
            let mut perm = std::fs::metadata(&p).unwrap().permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            perm.set_readonly(false);
            std::fs::set_permissions(&p, perm).unwrap();
            image::RgbImage::from_fn(w, h, |x, y| {
                image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x * y) % 239) as u8])
            })
            .save_with_format(&p, image::ImageFormat::Png)
            .unwrap();
        }
    }

    #[test]
    #[ignore]
    fn tiles_real() {
        use crate::domain::job::{Event, Runner, Status};
        let real = Real::new();
        let (e, id) = tiled_env();
        real_sources(&e);
        let src = |name: &str| e.root().join(format!("media/{}/{name}.png", e.ds));
        let tiler = |list: &Path| -> AppResult<()> {
            let mut start = serde_json::Map::new();
            start.insert("kind".into(), "tile".into());
            start.insert("list".into(), list.to_string_lossy().into_owned().into());
            let spec = real.spec("tiles", start);
            let (tx, rx) = std::sync::mpsc::channel();
            let tx = Mutex::new(tx);
            Runner::default()
                .start(spec, move |ev| tx.lock().unwrap().send(ev).unwrap())
                .unwrap();
            let mut progress = 0;
            loop {
                match rx.recv().unwrap() {
                    Event::Progress(_) => progress += 1,
                    Event::Done(r) => {
                        assert_eq!(r, serde_json::json!({ "written": 6, "stopped": false }))
                    }
                    Event::Status(s) if s.is_final() => {
                        assert!(progress > 0, "no progress message, status {s:?}");
                        return if s == Status::Done {
                            Ok(())
                        } else {
                            Err(AppError::JobFailed(format!("{s:?}")))
                        };
                    }
                    _ => {}
                }
            }
        };
        build(&e.root(), &e.db, &id, false, &tiler).unwrap();
        let dir = e.root().join(DIR).join(&id);
        let big = image::open(src("big")).unwrap().to_rgb8();
        let sb = split_of(&e, &id, "big");
        for (i, t) in tiling::tiles(800, 400, 320, 256)
            .unwrap()
            .into_iter()
            .enumerate()
        {
            let tile = image::open(dir.join(format!("images/{sb}/big_{i}.png")))
                .unwrap()
                .to_rgb8();
            let want = image::imageops::crop_imm(&big, t.x, t.y, t.w, t.h).to_image();
            assert!(tile == want, "tile {i} differs from the source rectangle");
        }
        // Ultralytics reads the folder: images and boxes per split.
        let script = format!(
            "from ultralytics.data.utils import check_det_dataset\n\
             from ultralytics.data.dataset import YOLODataset\n\
             d = check_det_dataset({:?})\n\
             for s in ('train', 'val'):\n\
             \x20   ds = YOLODataset(img_path=d[s], data=d, task='detect', augment=False)\n\
             \x20   print(s, len(ds.labels), sum(len(l['cls']) for l in ds.labels))\n",
            dir.join("data.yaml").to_string_lossy()
        );
        let out = std::process::Command::new(&real.python)
            .args(["-I", "-B", "-c", &script])
            .env_clear()
            .envs(crate::domain::job::worker_env(real.data.path()))
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        println!("{text}{}", String::from_utf8_lossy(&out.stderr));
        let ss = split_of(&e, &id, "small");
        let (mut want_train, mut want_val) = ((0, 0), (0, 0));
        for (split, n, boxes) in [(&sb, 6, 2), (&ss, 1, 0)] {
            let w = if split == "train" {
                &mut want_train
            } else {
                &mut want_val
            };
            w.0 += n;
            w.1 += boxes;
        }
        assert!(
            text.contains(&format!("train {} {}", want_train.0, want_train.1)),
            "{text}"
        );
        assert!(
            text.contains(&format!("val {} {}", want_val.0, want_val.1)),
            "{text}"
        );
    }
}
