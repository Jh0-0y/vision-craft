//! ADR-014: deleting images for good. Their rows, labels, files inside the workspace, thumbnails
//! and their part of every training set go; files outside the workspace are never touched.
//!
//! Files are first moved into `jobs/delete-<n>/<image id>/<path in the workspace>` (same disk, so
//! a rename), then the rows go in one transaction. Either step failing puts the files back, so the
//! DB and the files agree; a file that can't be put back keeps the folder. The folder is removed
//! last. One left by a crash is settled by [`recover`] when the workspace opens.

use super::repository;
use crate::domain::inference::PROBE_DIR;
use crate::domain::training::files;
use crate::domain::video;
use crate::domain::workspace::{self, MEDIA_DIR, THUMBS_DIR};
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};

/// Folders under `jobs/` that hold a delete's files; the workspace sweep leaves them to [`recover`].
pub const TRASH_PREFIX: &str = "delete-";
const JOBS_DIR: &str = "jobs";

/// Deletes `image_ids` of `dataset_id` (others are ignored) and returns how many went. The caller
/// refuses this while any job runs (ADR-014 decision 5).
pub fn delete(
    conn: &mut Connection,
    root: &Path,
    dataset_id: &str,
    image_ids: &[String],
) -> AppResult<usize> {
    let tx = conn.transaction()?;
    let mut rows = Vec::new();
    for id in image_ids {
        let file: Option<String> = tx
            .prepare_cached("SELECT file FROM images WHERE id = ?1 AND dataset_id = ?2")?
            .query_row(params![id, dataset_id], |r| r.get(0))
            .optional()?;
        if let Some(file) = file {
            rows.push((id.clone(), file));
        }
    }
    if rows.is_empty() {
        return Ok(0);
    }
    std::fs::create_dir_all(root.join(JOBS_DIR))?;
    let trash = workspace::resolve_inside(root, JOBS_DIR)?
        .join(format!("{TRASH_PREFIX}{}", super::new_id()));
    std::fs::create_dir_all(&trash)?;
    let mut moved = Vec::new();
    let out = move_files(&tx, root, dataset_id, &trash, &rows, &mut moved)
        .and_then(|()| delete_rows(&tx, dataset_id, &rows))
        .and_then(|()| Ok(tx.commit()?));
    if let Err(e) = out {
        #[cfg(test)]
        if tests::CRASH.with(|c| c.get()) {
            return Err(e);
        }
        if put_back(&moved) {
            let _ = std::fs::remove_dir_all(&trash);
        } else {
            log::error!("kept {}: some files could not be put back", trash.display());
        }
        return Err(e);
    }
    if let Err(err) = std::fs::remove_dir_all(&trash) {
        log::warn!("delete {}: {err}", trash.display());
    }
    Ok(rows.len())
}

/// What deleting one hidden dataset (H10) takes away, and what it leaves.
#[derive(Debug, Default, Clone, Copy, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub images: u64,
    pub labeled: u64,
    pub videos: u64,
    /// Files under `media/<dataset>/`, the dataset's video files, its images' thumbnails and their
    /// files in built set folders (H14 4); links not followed, a hardlinked file counted once.
    pub bytes: u64,
    /// Training sets made from the dataset and runs with a model: these stay.
    pub sets: u64,
    pub models: u64,
}

impl std::ops::Add for Summary {
    type Output = Self;
    fn add(self, o: Self) -> Self {
        Self {
            images: self.images + o.images,
            labeled: self.labeled + o.labeled,
            videos: self.videos + o.videos,
            bytes: self.bytes + o.bytes,
            sets: self.sets + o.sets,
            models: self.models + o.models,
        }
    }
}

pub fn summary(conn: &Connection, root: &Path, dataset_id: &str) -> AppResult<Summary> {
    let n = |sql: &str| -> AppResult<u64> {
        Ok(conn.query_row(sql, [dataset_id], |r| r.get::<_, i64>(0))? as u64)
    };
    let mut size = Size::default();
    if let Some(d) = own_dir(root, dataset_id) {
        size.tree(&d);
    }
    for p in video_files(conn, root, dataset_id)? {
        size.file(&p);
    }
    let ids: HashSet<String> = conn
        .prepare("SELECT id FROM images WHERE dataset_id = ?1")?
        .query_map([dataset_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids.iter().filter(|id| one_part(id)) {
        if let Ok(p) = workspace::resolve_inside(root, &format!("{THUMBS_DIR}/{id}.jpg")) {
            size.file(&p);
        }
    }
    let sets: Vec<String> = conn
        .prepare(
            "SELECT DISTINCT s.set_id FROM training_set_images s
               JOIN images i ON i.id = s.image_id WHERE i.dataset_id = ?1",
        )?
        .query_map([dataset_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    // Each set folder read once, not once per image as deleting does.
    for set in sets {
        for p in set_files_by(root, &set, |stem| {
            ids.contains(stem.split_once('_').map_or(stem, |(id, _)| id))
        }) {
            size.file(&p);
        }
    }
    let bytes = size.bytes;
    Ok(Summary {
        images: n("SELECT COUNT(*) FROM images WHERE dataset_id = ?1")?,
        labeled: n("SELECT COUNT(*) FROM images WHERE dataset_id = ?1 AND label_state <> 'none'")?,
        videos: n("SELECT COUNT(*) FROM videos WHERE dataset_id = ?1")?,
        bytes,
        sets: n("SELECT COUNT(*) FROM training_sets WHERE dataset_id = ?1 AND deleted_at IS NULL")?,
        models: n("SELECT COUNT(DISTINCT m.run_id) FROM models m
                     JOIN training_runs r ON r.id = m.run_id
                     JOIN training_sets s ON s.id = r.set_id
                   WHERE s.dataset_id = ?1 AND m.deleted_at IS NULL")?,
    })
}

/// Deletes a dataset the project keeps hidden (Settings › Project, H10): every image the way
/// [`delete`] does, its videos, then `media/<dataset>/`. Training sets made from it, their runs
/// and models stay (ADR-014 decision 5), so the dataset row and classes stay while a set points
/// at it. The caller refuses this while any job runs.
pub fn delete_dataset(conn: &mut Connection, root: &Path, dataset_id: &str) -> AppResult<()> {
    if !super::active::hidden(conn)?
        .iter()
        .any(|d| d.id == dataset_id)
    {
        return Err(AppError::InvalidInput(format!(
            "not hidden data: {dataset_id}"
        )));
    }
    let ids: Vec<String> = conn
        .prepare("SELECT id FROM images WHERE dataset_id = ?1")?
        .query_map([dataset_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    delete(conn, root, dataset_id, &ids)?;
    let videos = video_files(conn, root, dataset_id)?;
    let tx = conn.transaction()?;
    // Frames whose rows outlived a failed file move keep their video.
    tx.execute(
        "DELETE FROM videos WHERE dataset_id = ?1
           AND NOT EXISTS (SELECT 1 FROM images WHERE video_id = videos.id)",
        [dataset_id],
    )?;
    let used: bool = tx
        .prepare("SELECT 1 FROM training_sets WHERE dataset_id = ?1")?
        .exists([dataset_id])?;
    if !used {
        tx.execute("DELETE FROM imports WHERE dataset_id = ?1", [dataset_id])?;
        tx.execute("DELETE FROM classes WHERE dataset_id = ?1", [dataset_id])?;
        tx.execute("DELETE FROM datasets WHERE id = ?1", [dataset_id])?;
    }
    tx.commit()?;
    // After the commit: a crash here leaves files no row points at, never rows without files.
    for p in videos {
        if let Err(err) = std::fs::remove_file(&p) {
            log::warn!("delete {}: {err}", p.display());
        }
    }
    if let Some(dir) = own_dir(root, dataset_id) {
        // remove_dir_all deletes a symlink inside, never what it points at.
        if let Err(err) = std::fs::remove_dir_all(&dir) {
            log::warn!("delete {}: {err}", dir.display());
        }
    }
    Ok(())
}

/// Bytes that go when files are deleted: regular files only, never through a symlink, and a file
/// with several hardlinks (a set built with links) once.
#[derive(Default)]
struct Size {
    bytes: u64,
    #[cfg_attr(not(unix), allow(dead_code))]
    seen: HashSet<(u64, u64)>,
}

impl Size {
    fn file(&mut self, p: &Path) {
        let Ok(m) = std::fs::symlink_metadata(p) else {
            return;
        };
        if !m.is_file() {
            return;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if m.nlink() > 1 && !self.seen.insert((m.dev(), m.ino())) {
                return;
            }
        }
        // shortcut: Windows counts each hardlink (no stable file id in std), over by a linked
        // set's size; use the file index once it is stable.
        self.bytes += m.len();
    }

    fn tree(&mut self, dir: &Path) {
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            match e.file_type() {
                Ok(t) if t.is_dir() => self.tree(&e.path()),
                Ok(t) if t.is_file() => self.file(&e.path()),
                _ => {}
            }
        }
    }
}

/// `media/<dataset>/` when it is a real folder inside the workspace and no shared one.
fn own_dir(root: &Path, dataset_id: &str) -> Option<PathBuf> {
    let rel = format!("{MEDIA_DIR}/{dataset_id}");
    let shared = [video::DIR, &format!("{MEDIA_DIR}/{PROBE_DIR}")]
        .iter()
        .any(|d| Path::new(d) == Path::new(&rel));
    if !one_part(dataset_id) || shared {
        return None;
    }
    workspace::resolve_inside(root, &rel)
        .ok()
        .filter(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_dir()))
}

/// The dataset's video copies: plain files under `media/videos/`, inside the workspace.
fn video_files(conn: &Connection, root: &Path, dataset_id: &str) -> AppResult<Vec<PathBuf>> {
    let files: Vec<String> = conn
        .prepare("SELECT file FROM videos WHERE dataset_id = ?1")?
        .query_map([dataset_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(files
        .iter()
        .filter(|f| Path::new(f).starts_with(video::DIR))
        .filter_map(|f| workspace::resolve_inside(root, f).ok())
        .filter(|p| plain_file(p))
        .collect())
}

/// Renames each moved file back, newest first; false if any stayed in the trash.
fn put_back(moved: &[(PathBuf, PathBuf)]) -> bool {
    let mut all = true;
    for (from, to) in moved.iter().rev() {
        #[cfg(test)]
        let r = if tests::FAIL_PUT_BACK.with(|f| f.get()) {
            Err(std::io::Error::other("test"))
        } else {
            std::fs::rename(to, from)
        };
        #[cfg(not(test))]
        let r = std::fs::rename(to, from);
        if let Err(err) = r {
            log::warn!("put back {}: {err}", from.display());
            all = false;
        }
    }
    all
}

/// One plain path part, safe to use as a folder name: no `/`, `..` or empty.
fn one_part(s: &str) -> bool {
    let mut c = Path::new(s).components();
    matches!((c.next(), c.next()), (Some(Component::Normal(_)), None))
}

/// A regular file itself, not a folder or a symlink.
fn plain_file(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file())
}

/// Moves each image's files into `trash/<id>/`, recording `(from, to)` so they can be put back.
/// Only regular files where the app keeps them: the image under `media/<dataset>/`, its thumbnail,
/// and its files in built set folders. A stored path is never trusted (ADR-004).
fn move_files(
    tx: &Transaction,
    root: &Path,
    dataset_id: &str,
    trash: &Path,
    rows: &[(String, String)],
    moved: &mut Vec<(PathBuf, PathBuf)>,
) -> AppResult<()> {
    let media = Path::new(MEDIA_DIR).join(dataset_id);
    for (id, file) in rows {
        if !one_part(id) {
            continue;
        }
        let mut mv = |from: PathBuf| -> AppResult<()> {
            let Ok(rel) = from.strip_prefix(root) else {
                return Ok(());
            };
            let to = trash.join(id).join(rel);
            std::fs::create_dir_all(to.parent().unwrap_or(trash))?;
            std::fs::rename(&from, &to)?;
            moved.push((from, to));
            Ok(())
        };
        // Missing, outside, behind a symlink or not a file: nothing to move.
        let mut own = vec![format!("{THUMBS_DIR}/{id}.jpg")];
        // `media/videos` and `media/probe` sit beside the dataset folders and are no dataset's.
        let shared = [video::DIR, &format!("{MEDIA_DIR}/{PROBE_DIR}")]
            .iter()
            .any(|d| Path::new(d) == media);
        if one_part(dataset_id) && !shared && Path::new(file).starts_with(&media) {
            own.push(file.clone());
        }
        for rel in own {
            if let Ok(p) = workspace::resolve_inside(root, &rel)
                && plain_file(&p)
            {
                mv(p)?;
            }
        }
        let sets: Vec<String> = tx
            .prepare_cached("SELECT set_id FROM training_set_images WHERE image_id = ?1")?
            .query_map([id], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        for set in sets {
            for p in set_files(root, &set, id) {
                mv(p)?;
            }
        }
    }
    Ok(())
}

/// Settles every `jobs/delete-*` a crash left. An image whose row is still there never had its
/// transaction commit, so its files go back where they were; the rest are deleted. A folder with
/// anything that can't be settled (a file whose place is taken, an older layout) is kept.
pub fn recover(conn: &Connection, root: &Path) {
    // Never through a `jobs` symlink to elsewhere (ADR-004).
    let Ok(rd) = workspace::resolve_inside(root, JOBS_DIR).and_then(|j| Ok(std::fs::read_dir(j)?))
    else {
        return;
    };
    for e in rd.flatten() {
        let name = e.file_name();
        if !name.to_string_lossy().starts_with(TRASH_PREFIX)
            || !e.file_type().is_ok_and(|t| t.is_dir())
        {
            continue;
        }
        let trash = e.path();
        let mut settled = true;
        for img in std::fs::read_dir(&trash).into_iter().flatten().flatten() {
            let id = img.file_name().to_string_lossy().into_owned();
            let row: Result<Option<i64>, _> = conn
                .query_row("SELECT 1 FROM images WHERE id = ?1", [&id], |r| r.get(0))
                .optional();
            let is_dir = img.file_type().is_ok_and(|t| t.is_dir());
            settled &= match row {
                Ok(None) => is_dir,
                Ok(Some(_)) => is_dir && restore(root, &img.path()),
                Err(_) => false,
            };
        }
        if !settled {
            log::error!("kept {}: some files could not be put back", trash.display());
        } else if let Err(err) = std::fs::remove_dir_all(&trash) {
            log::warn!("delete {}: {err}", trash.display());
        }
    }
}

/// Moves every file under `dir` (one image's trash) back to the same path in the workspace. Only
/// into a folder that exists inside it, never over a file; false if anything stayed.
fn restore(root: &Path, dir: &Path) -> bool {
    let mut all = true;
    let mut todo = vec![dir.to_path_buf()];
    while let Some(d) = todo.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if e.file_type().is_ok_and(|t| t.is_dir()) {
                todo.push(p);
                continue;
            }
            let Some(rel) = p.strip_prefix(dir).ok().and_then(Path::to_str) else {
                all = false;
                continue;
            };
            let home = [MEDIA_DIR, THUMBS_DIR, files::DIR]
                .iter()
                .any(|top| Path::new(rel).starts_with(top));
            let back = Path::new(rel)
                .parent()
                .and_then(Path::to_str)
                .and_then(|parent| workspace::resolve_inside(root, parent).ok())
                .map(|parent| parent.join(p.file_name().unwrap_or_default()));
            let ok = match back {
                Some(to) if home && plain_file(&p) && !to.exists() => {
                    std::fs::rename(&p, &to).is_ok()
                }
                _ => false,
            };
            if !ok {
                log::warn!("put back {}: not possible", rel);
            }
            all &= ok;
        }
    }
    all
}

/// The image's files in a built set folder: `<split>/<id>.<ext>` and `<split>/<id>_<tile>.<ext>`
/// under `images/` and `labels/`, none of them reached through a symlink.
fn set_files(root: &Path, set_id: &str, image_id: &str) -> Vec<PathBuf> {
    let tile = format!("{image_id}_");
    set_files_by(root, set_id, |stem| {
        stem == image_id || stem.starts_with(&tile)
    })
}

/// Files in a built set folder whose name before the first `.` passes `owns`.
fn set_files_by(root: &Path, set_id: &str, owns: impl Fn(&str) -> bool) -> Vec<PathBuf> {
    if !one_part(set_id) {
        return Vec::new();
    }
    let mut out = Vec::new();
    for kind in ["images", "labels"] {
        let Ok(splits) =
            workspace::resolve_inside(root, &format!("{}/{set_id}/{kind}", files::DIR))
                .and_then(|d| Ok(std::fs::read_dir(d)?))
        else {
            continue;
        };
        for split in splits
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        {
            let Ok(entries) = std::fs::read_dir(split.path()) else {
                continue;
            };
            for e in entries
                .flatten()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
            {
                let name = e.file_name();
                let stem = name
                    .to_str()
                    .and_then(|n| n.split('.').next())
                    .unwrap_or("");
                if owns(stem) {
                    out.push(e.path());
                }
            }
        }
    }
    out
}

fn delete_rows(tx: &Transaction, dataset_id: &str, rows: &[(String, String)]) -> AppResult<()> {
    let gone: HashSet<&str> = rows.iter().map(|(id, _)| id.as_str()).collect();
    let mut sets = HashSet::new();
    for (id, _) in rows {
        let mut st =
            tx.prepare_cached("SELECT set_id FROM training_set_images WHERE image_id = ?1")?;
        for s in st.query_map([id], |r| r.get::<_, String>(0))? {
            sets.insert(s?);
        }
        for table in [
            "training_set_tiles",
            "training_set_images",
            "image_classes",
            "annotations",
            "label_revisions",
        ] {
            tx.prepare_cached(&format!("DELETE FROM {table} WHERE image_id = ?1"))?
                .execute([id])?;
        }
        tx.prepare_cached("DELETE FROM images WHERE id = ?1")?
            .execute([id])?;
    }
    for set in &sets {
        forget_wrong_images(tx, set, &gone)?;
    }
    repository::bump_change_no(tx, dataset_id)
}

/// Validation scores keep their numbers; a deleted image in their wrong-image list keeps its name
/// but no longer points at an image, as a path that named none does.
fn forget_wrong_images(tx: &Transaction, set_id: &str, gone: &HashSet<&str>) -> AppResult<()> {
    let scores: Vec<(String, String)> = tx
        .prepare_cached(
            "SELECT id, detail FROM val_scores WHERE set_id = ?1 AND detail IS NOT NULL",
        )?
        .query_map([set_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (score, detail) in scores {
        let Ok(mut d) = serde_json::from_str::<Value>(&detail) else {
            continue;
        };
        let mut changed = false;
        if let Some(list) = d.get_mut("wrong_images").and_then(Value::as_array_mut) {
            for w in list.iter_mut().filter_map(Value::as_object_mut) {
                if w.get("image_id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| gone.contains(id))
                {
                    w.insert("image_id".into(), Value::Null);
                    w.remove("width");
                    w.remove("height");
                    changed = true;
                }
            }
        }
        if changed {
            tx.execute(
                "UPDATE val_scores SET detail = ?2 WHERE id = ?1",
                params![score, d.to_string()],
            )?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::labeling;
    use crate::domain::training::files::tests::{Env, add, bx, env, fake_tiler, set, tiled_env};
    use crate::domain::training::{files, manage};
    use std::cell::Cell;

    thread_local! {
        /// Put-back renames fail.
        pub static FAIL_PUT_BACK: Cell<bool> = const { Cell::new(false) };
        /// A failure returns at once, leaving the trash as an app that died would.
        pub static CRASH: Cell<bool> = const { Cell::new(false) };
    }

    fn count(e: &Env, sql: &str) -> i64 {
        e.db.lock()
            .unwrap()
            .query_row(sql, [], |r| r.get(0))
            .unwrap()
    }

    fn del(e: &Env, ids: &[&str]) -> AppResult<usize> {
        let ids: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
        delete(&mut e.db.lock().unwrap(), &e.root(), &e.ds, &ids)
    }

    /// Every file under `dir`, relative.
    fn tree(dir: &Path) -> Vec<String> {
        let mut out = Vec::new();
        let mut todo = vec![dir.to_path_buf()];
        while let Some(d) = todo.pop() {
            for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
                if e.file_type().unwrap().is_dir() {
                    todo.push(e.path());
                } else {
                    out.push(e.path().strip_prefix(dir).unwrap().display().to_string());
                }
            }
        }
        out.sort();
        out
    }

    fn labeled(e: &Env, id: &str) {
        let car = e.car.clone();
        let mut c = e.db.lock().unwrap();
        labeling::save(&mut c, id, None, &[bx(&car, 0.0, 0.0, 50.0, 50.0)], false).unwrap();
    }

    /// `e.ds` hidden behind a new dataset in use, with one video whose copy and frame are in it.
    fn hide_with_video(e: &Env) {
        let c = e.db.lock().unwrap();
        let other = super::super::create(&c, "now").unwrap().id;
        super::super::active::switch(&c, &other).unwrap();
        let v = e.root().join(video::DIR);
        std::fs::create_dir_all(&v).unwrap();
        std::fs::write(v.join("v1.mp4"), "0123456789").unwrap();
        c.execute(
            "INSERT INTO videos (id, dataset_id, file, original_name, bytes, format_name, codec,
               pix_fmt, width, height, rotation, avg_frame_rate, r_frame_rate, packets, duration,
               every, imported_at)
             VALUES ('v1', ?1, 'media/videos/v1.mp4', 'v.mp4', 10, 'mp4', 'h264', 'yuv420p', 8, 8,
               0, '30/1', '30/1', 1, 1.0, 1, 0)",
            [&e.ds],
        )
        .unwrap();
        c.execute("UPDATE images SET video_id = 'v1' WHERE id = 'b'", [])
            .unwrap();
    }

    fn del_ds(e: &Env) -> AppResult<()> {
        delete_dataset(&mut e.db.lock().unwrap(), &e.root(), &e.ds)
    }

    #[test]
    fn hidden_data_goes_whole_but_not_what_links_point_at() {
        let e = env();
        for id in ["a", "b"] {
            add(&e, id);
        }
        labeled(&e, "a");
        // Only hidden data: the dataset in use is refused.
        super::super::active::switch(&e.db.lock().unwrap(), &e.ds).unwrap();
        assert!(del_ds(&e).is_err());
        hide_with_video(&e);
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("keep.png"), "mine").unwrap();
        let media = e.root().join(MEDIA_DIR).join(&e.ds);
        std::os::unix::fs::symlink(outside.path(), media.join("link")).unwrap();
        let sum = summary(&e.db.lock().unwrap(), &e.root(), &e.ds).unwrap();
        // Two 14-byte image files and the 10-byte video; the link's target is not counted.
        assert_eq!(
            sum,
            Summary {
                images: 2,
                labeled: 1,
                videos: 1,
                bytes: 38,
                sets: 0,
                models: 0
            }
        );
        del_ds(&e).unwrap();
        for t in ["images", "videos", "label_revisions", "annotations"] {
            assert_eq!(count(&e, &format!("SELECT COUNT(*) FROM {t}")), 0, "{t}");
        }
        let ds = e.ds.clone();
        assert_eq!(
            count(
                &e,
                &format!("SELECT COUNT(*) FROM datasets WHERE id = '{ds}'")
            ),
            0
        );
        assert_eq!(
            count(
                &e,
                &format!("SELECT COUNT(*) FROM classes WHERE dataset_id = '{ds}'")
            ),
            0
        );
        assert!(!media.exists());
        assert!(!e.root().join(video::DIR).join("v1.mp4").exists());
        assert_eq!(
            std::fs::read_to_string(outside.path().join("keep.png")).unwrap(),
            "mine"
        );
        assert!(
            super::super::active::hidden(&e.db.lock().unwrap())
                .unwrap()
                .is_empty()
        );
    }

    /// A set made from the data keeps it alive: the set stays with no images, and so do the
    /// dataset row and its classes the set names.
    #[test]
    fn sets_made_from_hidden_data_stay() {
        let e = env();
        add(&e, "a");
        add(&e, "b");
        labeled(&e, "a");
        let s = set(&e, None);
        files::build(&e.root(), &e.db, &s, true, &fake_tiler).unwrap();
        hide_with_video(&e);
        // A thumbnail, and a set image hardlinked to its media file (counted once, H14 4).
        let thumbs = e.root().join(THUMBS_DIR);
        std::fs::create_dir_all(&thumbs).unwrap();
        std::fs::write(thumbs.join("a.jpg"), "thumb").unwrap();
        let linked = e
            .root()
            .join(files::DIR)
            .join(&s)
            .join("images/train/a_x.png");
        std::fs::create_dir_all(linked.parent().unwrap()).unwrap();
        let file: String =
            e.db.lock()
                .unwrap()
                .query_row("SELECT file FROM images WHERE id = 'a'", [], |r| r.get(0))
                .unwrap();
        std::fs::hard_link(e.root().join(file), &linked).unwrap();
        let on_disk = || {
            let mut z = Size::default();
            for d in [MEDIA_DIR, THUMBS_DIR, files::DIR] {
                z.tree(&e.root().join(d));
            }
            z.bytes
        };
        let before = on_disk();
        let sum = summary(&e.db.lock().unwrap(), &e.root(), &e.ds).unwrap();
        assert_eq!(sum.sets, 1);
        del_ds(&e).unwrap();
        // The alert's bytes are what the deletion frees.
        assert_eq!(sum.bytes, before - on_disk());
        assert!(!linked.exists() && !thumbs.join("a.jpg").exists());
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 0);
        assert_eq!(count(&e, "SELECT COUNT(*) FROM training_sets"), 1);
        assert_eq!(count(&e, "SELECT COUNT(*) FROM training_set_images"), 0);
        let ds = e.ds.clone();
        assert_eq!(
            count(
                &e,
                &format!("SELECT COUNT(*) FROM datasets WHERE id = '{ds}'")
            ),
            1
        );
        assert_eq!(
            count(
                &e,
                &format!("SELECT COUNT(*) FROM classes WHERE dataset_id = '{ds}'")
            ),
            2
        );
        let list = manage::list(&e.db.lock().unwrap(), &e.root()).unwrap();
        assert_eq!(list[0].train_images + list[0].val_images, 0);
        assert!(
            !tree(&e.root().join(files::DIR))
                .iter()
                .any(|f| f.contains("/a."))
        );
    }

    #[test]
    fn deletes_rows_labels_files_and_thumbnail_once() {
        let e = env();
        for id in ["a", "b"] {
            add(&e, id);
            labeled(&e, id);
        }
        let thumbs = e.root().join(THUMBS_DIR);
        std::fs::create_dir_all(&thumbs).unwrap();
        std::fs::write(thumbs.join("a.jpg"), "t").unwrap();
        let no = count(&e, "SELECT change_no FROM datasets");
        // Unknown IDs and another dataset's are ignored.
        assert_eq!(del(&e, &["a", "zzz"]).unwrap(), 1);
        assert_eq!(del(&e, &["a"]).unwrap(), 0);
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 1);
        for t in ["label_revisions", "annotations", "image_classes"] {
            assert_eq!(
                count(
                    &e,
                    &format!("SELECT COUNT(*) FROM {t} WHERE image_id = 'a'")
                ),
                0
            );
        }
        assert_eq!(count(&e, "SELECT change_no FROM datasets"), no + 1);
        let left = tree(&e.root());
        assert!(
            !left
                .iter()
                .any(|f| f.contains("/a.") || f.starts_with("jobs")),
            "{left:?}"
        );
        assert!(left.iter().any(|f| f.ends_with("/b.png")), "{left:?}");
    }

    /// Built sets lose the image's files and rows, keep the rest, and can be built again;
    /// a score's wrong image keeps its name but no longer points at the image.
    #[test]
    fn sets_and_scores_shrink_with_the_image() {
        let (e, tiled) = tiled_env();
        add(&e, "c");
        labeled(&e, "c");
        let plain = set(&e, None);
        let root = e.root();
        for s in [&tiled, &plain] {
            files::build(&root, &e.db, s, true, &fake_tiler).unwrap();
        }
        let sizes = |e: &Env| -> Vec<u32> {
            let list = manage::list(&e.db.lock().unwrap(), &e.root()).unwrap();
            list.iter().map(|i| i.train_images + i.val_images).collect()
        };
        let was = sizes(&e);
        let c = e.db.lock().unwrap();
        c.execute(
            "INSERT INTO models (id, source, kind, file, classes, imgsz, task, created_at)
             VALUES ('m', 'imported', 'imported', 'models/m.pt', '[]', 640, 'detect', 0)",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO val_scores (id, model_id, set_id, mode, settings, metrics, per_class, images,
               instances, names_differ, lock_sha256, device, created_at, detail)
             VALUES ('v', 'm', ?1, 'plain', '{}', '{}', '[]', 3, 3, 0, '', 'cpu', 0, ?2)",
            params![plain, r#"{"wrong_images":[{"image_id":"big","name":"n","width":8,"height":4},{"image_id":"c","name":"c"}]}"#],
        )
        .unwrap();
        drop(c);
        let before = |s: &str| tree(&root.join(files::DIR).join(s));
        let (t0, p0) = (before(&tiled), before(&plain));
        assert!(t0.iter().filter(|f| f.contains("big")).count() > 2);

        assert_eq!(del(&e, &["big"]).unwrap(), 1);
        for (s, was) in [(&tiled, t0), (&plain, p0)] {
            let now = before(s);
            assert!(!now.iter().any(|f| f.contains("big")), "{now:?}");
            let kept: Vec<_> = was.into_iter().filter(|f| !f.contains("big")).collect();
            assert_eq!(now, kept);
        }
        let n = |sql: &str| count(&e, &sql.replace("?", "'big'"));
        assert_eq!(
            n("SELECT COUNT(*) FROM training_set_images WHERE image_id = ?"),
            0
        );
        assert_eq!(
            n("SELECT COUNT(*) FROM training_set_tiles WHERE image_id = ?"),
            0
        );
        let list = manage::list(&e.db.lock().unwrap(), &root).unwrap();
        for it in &list {
            assert_eq!(it.missing_originals, 0);
            assert!(it.dataset_changed);
        }
        assert_eq!(sizes(&e), was.iter().map(|n| n - 1).collect::<Vec<_>>());
        for s in [&tiled, &plain] {
            files::build(&root, &e.db, s, true, &fake_tiler).unwrap();
        }
        let d: String = (e.db.lock().unwrap())
            .query_row("SELECT detail FROM val_scores", [], |r| r.get(0))
            .unwrap();
        let d: Value = serde_json::from_str(&d).unwrap();
        assert_eq!(
            d["wrong_images"][0],
            serde_json::json!({"image_id": null, "name": "n"})
        );
        assert_eq!(d["wrong_images"][1]["image_id"], "c");
    }

    /// A stored path outside the workspace or through a symlink is never followed: the row goes,
    /// the file stays.
    #[test]
    fn never_touches_files_outside_or_behind_symlinks() {
        let e = env();
        let outside = tempfile::tempdir().unwrap();
        let mine = outside.path().join("mine.png");
        std::fs::write(&mine, "user file").unwrap();
        add(&e, "a");
        add(&e, "b");
        let root = e.root();
        std::os::unix::fs::symlink(outside.path(), root.join("media/link")).unwrap();
        {
            let c = e.db.lock().unwrap();
            c.execute(
                "UPDATE images SET file = ?1 WHERE id = 'a'",
                [mine.to_str().unwrap()],
            )
            .unwrap();
            c.execute(
                "UPDATE images SET file = 'media/link/mine.png' WHERE id = 'b'",
                [],
            )
            .unwrap();
        }
        assert_eq!(del(&e, &["a", "b"]).unwrap(), 2);
        assert_eq!(std::fs::read_to_string(&mine).unwrap(), "user file");
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 0);
    }

    /// When a file can't be moved, nothing changes: rows stay and files moved so far come back.
    #[test]
    fn a_failed_move_changes_nothing() {
        let e = env();
        add(&e, "a");
        add(&e, "b");
        labeled(&e, "a");
        let root = e.root();
        let before = tree(&root);
        // b's folder can't be written, so b's file can't be renamed out of it.
        let bdir = root.join("media").join(&e.ds).join("locked");
        std::fs::create_dir_all(&bdir).unwrap();
        std::fs::write(bdir.join("b.png"), "b").unwrap();
        e.db.lock()
            .unwrap()
            .execute(
                "UPDATE images SET file = ?1 WHERE id = 'b'",
                [format!("media/{}/locked/b.png", e.ds)],
            )
            .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&bdir, std::fs::Permissions::from_mode(0o555)).unwrap();
        assert!(del(&e, &["a", "b"]).is_err());
        std::fs::set_permissions(&bdir, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 2);
        assert_eq!(
            count(
                &e,
                "SELECT COUNT(*) FROM label_revisions WHERE image_id = 'a'"
            ),
            1
        );
        let mut want = before;
        want.push(format!("media/{}/locked/b.png", e.ds));
        want.sort();
        assert_eq!(tree(&root), want);
    }

    /// b's file sits in a folder that can't be written, so moving it fails after a's moved.
    fn lock_b(e: &Env) -> PathBuf {
        let bdir = e.root().join("media").join(&e.ds).join("locked");
        std::fs::create_dir_all(&bdir).unwrap();
        std::fs::write(bdir.join("b.png"), "b").unwrap();
        e.db.lock()
            .unwrap()
            .execute(
                "UPDATE images SET file = ?1 WHERE id = 'b'",
                [format!("media/{}/locked/b.png", e.ds)],
            )
            .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&bdir, std::fs::Permissions::from_mode(0o555)).unwrap();
        bdir
    }

    fn unlock(dir: &Path) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// A file that can't be put back stays in the trash folder instead of being deleted with it,
    /// and the next open brings it home.
    #[test]
    fn a_file_that_cant_be_put_back_is_kept() {
        let e = env();
        add(&e, "a");
        add(&e, "b");
        let bdir = lock_b(&e);
        FAIL_PUT_BACK.with(|f| f.set(true));
        let out = del(&e, &["a", "b"]);
        FAIL_PUT_BACK.with(|f| f.set(false));
        unlock(&bdir);
        assert!(out.is_err());
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 2);
        let root = e.root();
        let a = format!("media/{}/a.png", e.ds);
        let left = tree(&root);
        assert!(
            left.iter()
                .any(|f| f.starts_with("jobs/delete-") && f.ends_with(&a)),
            "{left:?}"
        );
        recover(&e.db.lock().unwrap(), &root);
        assert_eq!(
            std::fs::read_to_string(root.join(&a)).unwrap(),
            "png bytes of a"
        );
        assert!(!tree(&root).iter().any(|f| f.starts_with("jobs")));
    }

    /// The app dies between moving files and committing: opening the workspace again puts every
    /// file (image, thumbnail, set files) back, because the rows are still there.
    #[test]
    fn opening_after_a_crash_puts_files_back() {
        let dir = tempfile::tempdir().unwrap();
        let ws = workspace::open_or_create(&dir.path().join("w")).unwrap();
        let root = ws.root.clone();
        let ds;
        {
            let c = ws.conn.lock().unwrap();
            ds = super::super::create(&c, "d").unwrap().id;
            for id in ["a", "b"] {
                let rel = format!("media/{ds}/{id}.png");
                std::fs::create_dir_all(root.join(&rel).parent().unwrap()).unwrap();
                std::fs::write(root.join(&rel), id).unwrap();
                c.execute(
                    "INSERT INTO images (id, dataset_id, file, original_name, format, width, height, bytes, imported_at, source)
                     VALUES (?1, ?2, ?3, 'n', 'png', 200, 100, 1, 0, 'files')",
                    [id, &ds, &rel],
                )
                .unwrap();
            }
            std::fs::write(root.join(THUMBS_DIR).join("a.jpg"), "t").unwrap();
        }
        let before = tree(&root);
        let bdir = root.join("media").join(&ds).join("locked");
        std::fs::create_dir_all(&bdir).unwrap();
        std::fs::write(bdir.join("b.png"), "b").unwrap();
        ws.conn
            .lock()
            .unwrap()
            .execute(
                "UPDATE images SET file = ?1 WHERE id = 'b'",
                [format!("media/{ds}/locked/b.png")],
            )
            .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&bdir, std::fs::Permissions::from_mode(0o555)).unwrap();
        CRASH.with(|c| c.set(true));
        let ids = ["a".to_string(), "b".to_string()];
        let out = delete(&mut ws.conn.lock().unwrap(), &root, &ds, &ids);
        CRASH.with(|c| c.set(false));
        unlock(&bdir);
        assert!(out.is_err());
        assert!(!root.join(format!("media/{ds}/a.png")).exists());
        assert!(!root.join(THUMBS_DIR).join("a.jpg").exists());
        drop(ws);

        let ws = workspace::open_existing(&root).unwrap();
        let mut want = before;
        want.push(format!("media/{ds}/locked/b.png"));
        want.sort();
        let now: Vec<_> = tree(&root)
            .into_iter()
            .filter(|f| !f.starts_with("visioncraft.db"))
            .collect();
        let want: Vec<_> = want
            .into_iter()
            .filter(|f| !f.starts_with("visioncraft.db"))
            .collect();
        assert_eq!(now, want);
        let n: i64 = ws
            .conn
            .lock()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 2);
    }

    /// A trash folder whose rows are gone (the commit happened) is deleted on open; one in the old
    /// numbered layout can't be matched to its images, so it is kept.
    #[test]
    fn recover_deletes_committed_trash_and_keeps_unknown() {
        let e = env();
        add(&e, "a");
        let root = e.root();
        let done = root.join("jobs/delete-1/gone/media/x");
        std::fs::create_dir_all(&done).unwrap();
        std::fs::write(done.join("gone.png"), "g").unwrap();
        let old = root.join("jobs/delete-2");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("0"), "?").unwrap();
        // A row is there but its place is outside the app's folders: not put back, kept.
        let odd = root.join("jobs/delete-3/a/elsewhere");
        std::fs::create_dir_all(&odd).unwrap();
        std::fs::write(odd.join("x"), "x").unwrap();
        recover(&e.db.lock().unwrap(), &root);
        assert!(!root.join("jobs/delete-1").exists());
        assert!(old.join("0").exists());
        assert!(odd.join("x").exists());
        assert!(!root.join("elsewhere").exists());
    }

    /// A stored `file` naming a folder, the DB, another dataset's or any place the app doesn't
    /// keep images is never moved: the row goes, the file stays.
    #[test]
    fn moves_only_image_files_where_the_app_keeps_them() {
        let e = env();
        let root = e.root();
        std::fs::write(root.join("visioncraft.db"), "db").unwrap();
        std::fs::create_dir_all(root.join("media/other")).unwrap();
        std::fs::write(root.join("media/other/o.png"), "o").unwrap();
        std::fs::create_dir_all(root.join("cache/thumbs")).unwrap();
        std::fs::write(root.join("cache/thumbs/keep.jpg"), "k").unwrap();
        let ids = ["f", "g", "h", "i", "j"];
        for id in ids {
            add(&e, id);
        }
        let files = [
            "media".to_string(),
            format!("media/{}", e.ds),
            "visioncraft.db".to_string(),
            "media/other/o.png".to_string(),
            "cache/thumbs/keep.jpg".to_string(),
        ];
        let before = tree(&root);
        {
            let c = e.db.lock().unwrap();
            for (id, f) in ids.iter().zip(&files) {
                c.execute("UPDATE images SET file = ?2 WHERE id = ?1", params![id, f])
                    .unwrap();
            }
        }
        assert_eq!(del(&e, &ids).unwrap(), 5);
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 0);
        // The rows' own files (media/<ds>/<id>.png) are no longer named by any row, so they stay too.
        assert_eq!(tree(&root), before);
    }

    /// Another dataset's id only deletes nothing.
    #[test]
    fn another_datasets_images_are_left() {
        let e = env();
        add(&e, "a");
        let other = super::super::create(&e.db.lock().unwrap(), "o").unwrap().id;
        let ids = vec!["a".to_string()];
        assert_eq!(
            delete(&mut e.db.lock().unwrap(), &e.root(), &other, &ids).unwrap(),
            0
        );
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 1);
        assert!(e.root().join(format!("media/{}/a.png", e.ds)).exists());
    }

    /// A row that can't be read is reported, not taken for an unknown id.
    #[test]
    fn a_db_error_is_not_an_unknown_id() {
        let e = env();
        add(&e, "a");
        e.db.lock()
            .unwrap()
            .execute_batch("UPDATE images SET file = X'FF'")
            .unwrap();
        assert!(del(&e, &["a"]).is_err());
    }

    /// The rows fail to go (a table refuses deletes): every moved file comes back.
    #[test]
    fn a_failed_row_delete_puts_files_back() {
        let e = env();
        add(&e, "a");
        labeled(&e, "a");
        let root = e.root();
        let before = tree(&root);
        e.db.lock()
            .unwrap()
            .execute_batch(
                "CREATE TRIGGER no_del BEFORE DELETE ON images BEGIN SELECT RAISE(ABORT, 'no'); END",
            )
            .unwrap();
        assert!(del(&e, &["a"]).is_err());
        assert_eq!(tree(&root), before);
        assert_eq!(count(&e, "SELECT COUNT(*) FROM images"), 1);
    }

    /// A built set's `images`/`labels` folder that is a symlink to elsewhere is not followed:
    /// the outside file named like the image stays.
    #[test]
    fn a_set_folder_link_is_not_followed() {
        let e = env();
        add(&e, "a");
        labeled(&e, "a");
        let s = set(&e, None);
        let root = e.root();
        files::build(&root, &e.db, &s, true, &fake_tiler).unwrap();
        let outside = tempfile::tempdir().unwrap();
        for kind in ["images", "labels"] {
            let dir = root.join(files::DIR).join(&s).join(kind);
            std::fs::create_dir_all(outside.path().join(kind).join("train")).unwrap();
            std::fs::write(outside.path().join(kind).join("train/a.png"), "user").unwrap();
            std::fs::remove_dir_all(&dir).unwrap();
            std::os::unix::fs::symlink(outside.path().join(kind), &dir).unwrap();
        }
        assert_eq!(del(&e, &["a"]).unwrap(), 1);
        for kind in ["images", "labels"] {
            let f = outside.path().join(kind).join("train/a.png");
            assert_eq!(std::fs::read_to_string(f).unwrap(), "user", "{kind}");
        }
    }

    /// `jobs` as a symlink to elsewhere: a delete refuses before moving anything, and opening the
    /// workspace neither puts back, deletes nor sweeps what is out there.
    #[test]
    fn a_jobs_link_is_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let ws = workspace::open_or_create(&dir.path().join("w")).unwrap();
        let root = ws.root.clone();
        let ds;
        {
            let c = ws.conn.lock().unwrap();
            ds = super::super::create(&c, "d").unwrap().id;
            let rel = format!("media/{ds}/a.png");
            std::fs::create_dir_all(root.join(&rel).parent().unwrap()).unwrap();
            std::fs::write(root.join(&rel), "a").unwrap();
            c.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height, bytes, imported_at, source)
                 VALUES ('a', ?1, ?2, 'n', 'png', 200, 100, 1, 0, 'files')",
                [&ds, &rel],
            )
            .unwrap();
        }
        let outside = tempfile::tempdir().unwrap();
        let o = outside.path();
        let back = o.join(format!("delete-1/a/media/{ds}"));
        std::fs::create_dir_all(&back).unwrap();
        std::fs::write(back.join("b.png"), "user").unwrap();
        std::fs::create_dir_all(o.join("delete-2/gone")).unwrap();
        std::fs::write(o.join("delete-2/gone/x"), "user").unwrap();
        std::fs::write(o.join("keep.txt"), "user").unwrap();
        let _ = std::fs::remove_dir_all(root.join("jobs"));
        std::os::unix::fs::symlink(o, root.join("jobs")).unwrap();
        let ids = ["a".to_string()];
        assert!(delete(&mut ws.conn.lock().unwrap(), &root, &ds, &ids).is_err());
        assert!(root.join(format!("media/{ds}/a.png")).exists());
        drop(ws);
        let _ws = workspace::open_existing(&root).unwrap();
        assert_eq!(
            tree(o),
            vec![
                format!("delete-1/a/media/{ds}/b.png"),
                "delete-2/gone/x".to_string(),
                "keep.txt".to_string()
            ]
        );
        assert!(!root.join(format!("media/{ds}/b.png")).exists());
    }

    /// A tampered DB whose dataset id is the name of another media folder (`videos`, `probe`)
    /// doesn't make that folder's files "the dataset's".
    #[test]
    fn a_dataset_named_like_a_media_folder_owns_no_files() {
        let e = env();
        let root = e.root();
        for (n, name) in ["videos", PROBE_DIR].into_iter().enumerate() {
            let rel = format!("{MEDIA_DIR}/{name}/clip.mp4");
            std::fs::create_dir_all(root.join(&rel).parent().unwrap()).unwrap();
            std::fs::write(root.join(&rel), "video").unwrap();
            let c = e.db.lock().unwrap();
            c.execute(
                "INSERT INTO datasets (id, name, created_at) VALUES (?1, 'x', 0)",
                [name],
            )
            .unwrap();
            c.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height, bytes, imported_at, source)
                 VALUES (?1, ?2, ?3, 'n', 'png', 2, 1, 1, 0, 'files')",
                params![format!("v{n}"), name, rel],
            )
            .unwrap();
            drop(c);
            let ids = [format!("v{n}")];
            assert_eq!(
                delete(&mut e.db.lock().unwrap(), &root, name, &ids).unwrap(),
                1
            );
            assert_eq!(std::fs::read_to_string(root.join(&rel)).unwrap(), "video");
        }
    }

    /// A crash after a built set's files were moved: opening puts them back with the image's.
    #[test]
    fn a_crash_puts_set_files_back() {
        let e = env();
        add(&e, "a");
        labeled(&e, "a");
        let s = set(&e, None);
        let root = e.root();
        files::build(&root, &e.db, &s, true, &fake_tiler).unwrap();
        let before = tree(&root);
        assert!(
            before
                .iter()
                .any(|f| f.starts_with(files::DIR) && f.contains("/a.")),
            "{before:?}"
        );
        let c = e.db.lock().unwrap();
        c.execute_batch(
            "CREATE TRIGGER no_del BEFORE DELETE ON images BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .unwrap();
        drop(c);
        CRASH.with(|c| c.set(true));
        let out = del(&e, &["a"]);
        CRASH.with(|c| c.set(false));
        assert!(out.is_err());
        assert!(
            !tree(&root)
                .iter()
                .any(|f| f.starts_with(files::DIR) && f.contains("/a."))
        );
        recover(&e.db.lock().unwrap(), &root);
        assert_eq!(tree(&root), before);
    }
}
