//! Copies user images into `media/<dataset>/` on its own DB connection, committing in batches.
//! The copy is what gets inspected, so a source changed mid-import cannot slip past the checks.

use super::inspect::{self, Reject};
use super::repository;
use crate::domain::workspace::MEDIA_DIR;
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, TransactionBehavior};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

const BATCH: usize = 100;
pub const SOURCE_FILES: &str = "files";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rejected {
    pub name: String,
    pub code: Reject,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub done: usize,
    pub total: usize,
    /// New images.
    pub imported: usize,
    /// Same content as a visible image of the dataset: not added again.
    pub existing: usize,
    /// Same content as a hidden image: not added again, its labels left alone.
    pub hidden: usize,
    /// Same content as a file before it in this import: skipped, only the first one counts.
    pub duplicates: usize,
    /// Of `existing`: labels the same or nothing to import.
    pub unchanged: usize,
    /// Of `existing`: had no labels, the imported ones went on.
    pub attached: usize,
    /// Of `existing`: labels differ and were kept.
    pub differ: usize,
    /// Of `existing`: labels differ and the imported ones replaced them.
    pub replaced: usize,
    pub rejected: Vec<Rejected>,
    /// Classes a labeled-data import made (set at the end).
    pub new_classes: usize,
    /// Existing images whose labels a labeled-data import wrote (set at the end, UI-15).
    pub changed: Vec<String>,
}

/// What the hook did to an image's labels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Applied {
    /// New image (labels or not), or nothing to compare.
    None,
    Unchanged,
    Attached,
    Differ,
    Replaced,
}

/// Expands folders (recursively, skipping hidden entries and symlinks) into a file list.
pub fn expand(paths: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack: Vec<PathBuf> = paths.iter().rev().cloned().collect();
    while let Some(p) = stack.pop() {
        let Ok(meta) = std::fs::symlink_metadata(&p) else {
            out.push(p); // reported as UNREADABLE by the import
            continue;
        };
        if meta.is_dir() {
            let Ok(rd) = std::fs::read_dir(&p) else {
                continue;
            };
            let mut children: Vec<_> = rd
                .filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|c| {
                    !c.file_name()
                        .is_some_and(|n| n.to_string_lossy().starts_with('.'))
                })
                .collect();
            children.sort();
            stack.extend(children.into_iter().rev());
        } else if meta.is_file() {
            out.push(p);
        }
    }
    out
}

/// Called in the batch transaction after each new or already present (visible) image with the
/// file's index in `files`, the image ID and whether it was already there. YOLO import writes
/// labels here.
pub type OnImported<'a> = dyn FnMut(&Connection, usize, &str, bool) -> AppResult<Applied> + 'a;

/// Imports `files` into `dataset_id`. Stops between files when `cancel` is set; images already
/// copied stay. `progress` is called after every file is copied and after every batch is stored.
#[allow(clippy::too_many_arguments)]
pub fn run(
    root: &Path,
    conn: &mut Connection,
    dataset_id: &str,
    files: &[PathBuf],
    source: &str,
    cancel: &AtomicBool,
    mut progress: impl FnMut(&Progress),
    on_imported: &mut OnImported,
) -> AppResult<Progress> {
    if !repository::dataset_exists(conn, dataset_id)? {
        return Err(AppError::InvalidInput(format!(
            "unknown dataset: {dataset_id}"
        )));
    }
    let rel_dir = format!("{MEDIA_DIR}/{dataset_id}");
    std::fs::create_dir_all(root.join(&rel_dir))?;
    let mut p = Progress {
        total: files.len(),
        ..Progress::default()
    };
    let mut seen = HashSet::new();
    for (n, chunk) in files.chunks(BATCH).enumerate() {
        // Copy, hash and inspect outside the write lock, so other writes (label saves) get in
        // between batches and wait at most one batch's inserts.
        let mut ready = Vec::new();
        for (k, src) in chunk.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let name = crate::shared::nfc_name(src);
            match copy_one(root, &rel_dir, src, &mut seen) {
                Ok(Some(c)) => ready.push((n * BATCH + k, name, c)),
                Ok(None) => p.duplicates += 1,
                Err(code) => p.rejected.push(Rejected { name, code }),
            }
            p.done += 1;
            progress(&p);
        }
        if ready.is_empty() {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            continue;
        }
        // Immediate: the batch reads (hash lookup) before it writes, and a deferred transaction
        // whose snapshot went stale meanwhile gets SQLITE_BUSY without waiting.
        let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
            Ok(tx) => tx,
            Err(e) => {
                ready.iter().for_each(|(_, _, c)| discard(&c.part));
                return Err(e.into());
            }
        };
        let before = p.imported;
        let mut ready = ready.into_iter();
        let stored = ready.by_ref().try_for_each(|(index, name, copy)| {
            match store_one(root, &rel_dir, &tx, dataset_id, &name, source, copy) {
                Ok(Stored::New(id)) => {
                    on_imported(&tx, index, &id, false)?;
                    p.imported += 1;
                }
                Ok(Stored::Existing(id)) => {
                    p.existing += 1;
                    match on_imported(&tx, index, &id, true)? {
                        Applied::None | Applied::Unchanged => p.unchanged += 1,
                        Applied::Attached => p.attached += 1,
                        Applied::Differ => p.differ += 1,
                        Applied::Replaced => p.replaced += 1,
                    }
                }
                Ok(Stored::Hidden) => p.hidden += 1,
                Err(code) => p.rejected.push(Rejected { name, code }),
            }
            AppResult::Ok(())
        });
        if let Err(e) = stored {
            ready.for_each(|(_, _, c)| discard(&c.part));
            return Err(e);
        }
        if p.imported > before {
            repository::bump_change_no(&tx, dataset_id)?;
        }
        tx.commit()?;
        progress(&p);
        if cancel.load(Ordering::Relaxed) {
            break;
        }
    }
    Ok(p)
}

enum Stored {
    New(String),
    Existing(String),
    Hidden,
}

/// A source copied into `.part` next to where it will live, not yet in the DB.
struct Copied {
    id: String,
    part: PathBuf,
    sha: String,
    /// Kept for later: a file whose content is already in the dataset is never rejected.
    inspected: Result<inspect::Inspected, Reject>,
}

fn discard(p: &Path) {
    let _ = std::fs::remove_file(p);
}

/// Copies and checks `src` without the DB. `None`: same content (sha256 of the copy) as a file
/// `seen` earlier in this import, skipped.
fn copy_one(
    root: &Path,
    rel_dir: &str,
    src: &Path,
    seen: &mut HashSet<String>,
) -> Result<Option<Copied>, Reject> {
    let id = super::new_id();
    let part = root.join(rel_dir).join(format!(".{id}.part"));
    if std::fs::copy(src, &part).is_err() {
        discard(&part);
        return Err(Reject::Unreadable);
    }
    let Ok(sha) = sha256_file(&part) else {
        discard(&part);
        return Err(Reject::Unreadable);
    };
    if !seen.insert(sha.clone()) {
        discard(&part);
        return Ok(None);
    }
    let inspected = inspect::inspect(&part);
    Ok(Some(Copied {
        id,
        part,
        sha,
        inspected,
    }))
}

/// Same content as an image already in the dataset is not stored again.
fn store_one(
    root: &Path,
    rel_dir: &str,
    conn: &Connection,
    dataset_id: &str,
    name: &str,
    source: &str,
    c: Copied,
) -> Result<Stored, Reject> {
    let Copied {
        id,
        part,
        sha,
        inspected,
    } = c;
    match repository::find_by_hash(conn, dataset_id, &sha) {
        Ok(Some((id, hidden))) => {
            discard(&part);
            return Ok(if hidden {
                Stored::Hidden
            } else {
                Stored::Existing(id)
            });
        }
        Ok(None) => {}
        Err(_) => {
            discard(&part);
            return Err(Reject::Unreadable);
        }
    }
    let info = match inspected {
        Ok(i) => i,
        Err(r) => {
            discard(&part);
            return Err(r);
        }
    };
    let rel = format!("{rel_dir}/{id}.{}", info.format.ext());
    let dest = root.join(&rel);
    let stored = std::fs::rename(&part, &dest)
        .and_then(|()| set_readonly(&dest))
        .map_err(|_| ())
        .and_then(|()| {
            repository::insert_image(conn, &id, dataset_id, &rel, name, &info, source, Some(&sha))
                .map_err(|_| ())
        });
    if stored.is_err() {
        discard(&part);
        if dest.exists() {
            let _ = make_writable(&dest);
            discard(&dest);
        }
        return Err(Reject::Unreadable);
    }
    Ok(Stored::New(id))
}

/// What importing a pick would do (UI-11). Unreadable files count as new: the import rejects them.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub files: usize,
    pub new_images: usize,
    /// Same content as an image of the dataset, visible or hidden: not added again.
    pub existing: usize,
    /// Same content as a file before it in the pick: only the first goes in.
    pub duplicates: usize,
}

/// Counts a pick from its files' hashes ([`sha256_file`], `None` when unreadable). The dataset's
/// hashes must be filled first ([`fill_hashes`]).
pub fn preview(
    conn: &Connection,
    dataset_id: &str,
    hashes: &[Option<String>],
) -> AppResult<Preview> {
    let mut p = Preview {
        files: hashes.len(),
        ..Preview::default()
    };
    let mut seen = HashSet::new();
    for sha in hashes {
        let Some(sha) = sha else {
            p.new_images += 1;
            continue;
        };
        if !seen.insert(sha) {
            p.duplicates += 1;
        } else if repository::find_by_hash(conn, dataset_id, sha)?.is_some() {
            p.existing += 1;
        } else {
            p.new_images += 1;
        }
    }
    Ok(p)
}

pub(crate) fn sha256_file(p: &Path) -> std::io::Result<String> {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    std::io::copy(&mut std::fs::File::open(p)?, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}

/// Fills `images.sha256` where it is still NULL (images imported before 0008), in `dataset_id`
/// or everywhere. Hashes outside transactions; a file that can't be read stays NULL.
pub fn fill_hashes(
    root: &Path,
    conn: &mut Connection,
    dataset_id: Option<&str>,
) -> AppResult<usize> {
    let todo = repository::unhashed(conn, dataset_id)?;
    let mut n = 0;
    for chunk in todo.chunks(BATCH) {
        let hashed: Vec<(&str, String)> = chunk
            .iter()
            .filter_map(|(id, file)| Some((id.as_str(), sha256_file(&root.join(file)).ok()?)))
            .collect();
        let tx = conn.transaction()?;
        for (id, sha) in &hashed {
            repository::set_hash(&tx, id, sha)?;
        }
        tx.commit()?;
        n += hashed.len();
    }
    Ok(n)
}

pub(crate) fn set_readonly(p: &Path) -> std::io::Result<()> {
    let mut perm = std::fs::metadata(p)?.permissions();
    perm.set_readonly(true);
    std::fs::set_permissions(p, perm)
}

#[allow(clippy::permissions_set_readonly_false)] // only used to delete our own copy
pub(crate) fn make_writable(p: &Path) -> std::io::Result<()> {
    let mut perm = std::fs::metadata(p)?.permissions();
    perm.set_readonly(false);
    std::fs::set_permissions(p, perm)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset::inspect::Format;
    use crate::domain::dataset::inspect::tests::{encode, fixture, jpeg_with_orientation};
    use crate::shared::db;

    struct Env {
        _dir: tempfile::TempDir,
        root: PathBuf,
        src: PathBuf,
        conn: Connection,
        ds: String,
    }

    fn env() -> Env {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("ws");
        let src = dir.path().join("src");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&src).unwrap();
        let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        let ds = crate::domain::dataset::create(&conn, "d").unwrap().id;
        Env {
            _dir: dir,
            root,
            src,
            conn,
            ds,
        }
    }

    fn no_hook(_: &Connection, _: usize, _: &str, _: bool) -> AppResult<Applied> {
        Ok(Applied::None)
    }

    fn put(env: &Env, name: &str, bytes: &[u8]) -> PathBuf {
        let p = env.src.join(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn imports_good_files_and_reports_rejects() {
        let mut e = env();
        put(&e, "a.png", &encode(Format::Png, 16, 12));
        put(&e, "sub/b.dat", &jpeg_with_orientation(16, 12, 6));
        put(&e, "sub/.hidden.png", &encode(Format::Png, 16, 12));
        put(&e, "tiny.png", &encode(Format::Png, 9, 9));
        std::fs::copy(fixture("cmyk.jpg"), e.src.join("cmyk.jpg")).unwrap();
        let files = expand(&[e.src.clone(), e.src.join("missing.png")]);
        assert_eq!(files.len(), 5, "{files:?}");

        let mut calls = 0;
        let cancel = AtomicBool::new(false);
        let p = run(
            &e.root,
            &mut e.conn,
            &e.ds,
            &files,
            SOURCE_FILES,
            &cancel,
            |_| calls += 1,
            &mut no_hook,
        )
        .unwrap();
        assert_eq!((p.done, p.total, p.imported, calls), (5, 5, 2, 6)); // per file + per batch
        let mut codes: Vec<_> = p
            .rejected
            .iter()
            .map(|r| (r.name.as_str(), r.code))
            .collect();
        codes.sort_by_key(|c| c.0);
        assert_eq!(
            codes,
            [
                ("cmyk.jpg", Reject::CmykJpeg),
                ("missing.png", Reject::Unreadable),
                ("tiny.png", Reject::TooSmall)
            ]
        );

        let rows: Vec<(String, String, String, i64, i64, i64)> = e
            .conn
            .prepare("SELECT file, original_name, format, width, height, orientation FROM images ORDER BY original_name")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!((rows[0].1.as_str(), rows[0].2.as_str()), ("a.png", "png"));
        assert_eq!(&rows[1].1[..], "b.dat");
        assert_eq!(
            (rows[1].2.as_str(), rows[1].3, rows[1].4, rows[1].5),
            ("jpeg", 12, 16, 6)
        );
        assert!(rows[1].0.ends_with(".jpg"));
        for (file, ..) in &rows {
            let p = e.root.join(file);
            assert!(std::fs::metadata(&p).unwrap().permissions().readonly());
        }
        // Only the two stored copies are left: no `.part` or rejected leftovers.
        let left = std::fs::read_dir(e.root.join(MEDIA_DIR).join(&e.ds))
            .unwrap()
            .count();
        assert_eq!(left, 2);
        let change_no: i64 = e
            .conn
            .query_row("SELECT change_no FROM datasets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(change_no, 1);
    }

    #[test]
    fn cancel_keeps_what_was_imported() {
        let mut e = env();
        let files: Vec<_> = (0..3)
            .map(|i| put(&e, &format!("{i}.png"), &encode(Format::Png, 16, 12)))
            .collect();
        let cancel = AtomicBool::new(false);
        let stop = |p: &Progress| {
            if p.done == 1 {
                cancel.store(true, Ordering::Relaxed);
            }
        };
        let p = run(
            &e.root,
            &mut e.conn,
            &e.ds,
            &files,
            SOURCE_FILES,
            &cancel,
            stop,
            &mut no_hook,
        )
        .unwrap();
        assert_eq!((p.done, p.imported), (1, 1));
        let n: i64 = e
            .conn
            .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn same_content_is_one_image() {
        let mut e = env();
        let a = put(&e, "a.png", &encode(Format::Png, 16, 12));
        let copy = put(&e, "sub/renamed.png", &encode(Format::Png, 16, 12));
        let b = put(&e, "b.png", &encode(Format::Png, 17, 12));
        let cancel = AtomicBool::new(false);
        let mut go = |files: &[PathBuf]| {
            run(
                &e.root,
                &mut e.conn,
                &e.ds,
                files,
                SOURCE_FILES,
                &cancel,
                |_| (),
                &mut no_hook,
            )
            .unwrap()
        };
        let p = go(&[a.clone(), copy, b.clone()]);
        assert_eq!((p.imported, p.existing, p.duplicates), (2, 0, 1));
        let p = go(&[a, b]);
        assert_eq!((p.imported, p.existing), (0, 2));
        let n: i64 = e
            .conn
            .query_row(
                "SELECT COUNT(*) FROM images WHERE sha256 IS NOT NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 2);
        // Nothing but the two stored copies: duplicates leave no `.part`.
        let left = std::fs::read_dir(e.root.join(MEDIA_DIR).join(&e.ds))
            .unwrap()
            .count();
        assert_eq!(left, 2);
    }

    /// A workspace made before 0008 opens, and its images get hashes (check 4).
    #[test]
    fn old_workspace_opens_and_fills() {
        let e = env();
        let a = put(&e, "a.png", &encode(Format::Png, 16, 12));
        let path = e.root.join("old.db");
        {
            let mut old = db::open(&path, &db::WORKSPACE[..7]).unwrap();
            let ds = crate::domain::dataset::create(&old, "d").unwrap().id;
            let tx = old.transaction().unwrap();
            let info = inspect::inspect(&a).unwrap();
            std::fs::copy(&a, e.root.join("a.png")).unwrap();
            tx.execute(
                "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                     bytes, imported_at, source)
                 VALUES ('i', ?1, 'a.png', 'a.png', 'png', ?2, ?3, 1, 0, 'files')",
                rusqlite::params![ds, info.width, info.height],
            )
            .unwrap();
            tx.commit().unwrap();
        }
        let mut conn = db::open(&path, db::WORKSPACE).unwrap();
        assert_eq!(fill_hashes(&e.root, &mut conn, None).unwrap(), 1);
        let sha: String = conn
            .query_row("SELECT sha256 FROM images", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sha, sha256_file(&a).unwrap());
    }

    /// PM review of 46e0a29: another connection committing while a batch runs must not drop files
    /// (the batch used to read before its first write and lose its WAL snapshot).
    #[test]
    fn writes_from_another_connection_drop_nothing() {
        use crate::domain::workspace;
        let dir = tempfile::tempdir().unwrap();
        let (root, src) = (dir.path().join("ws"), dir.path().join("src"));
        std::fs::create_dir_all(&src).unwrap();
        let files: Vec<PathBuf> = (0..300)
            .map(|i| {
                let p = src.join(format!("{i}.png"));
                std::fs::write(&p, encode(Format::Png, 16 + i, 12)).unwrap();
                p
            })
            .collect();
        for round in 0..10 {
            std::fs::create_dir_all(&root).unwrap();
            let mut conn = workspace::open_conn(&root).unwrap();
            let ds = crate::domain::dataset::create(&conn, "d").unwrap().id;
            let other = crate::domain::dataset::create(&conn, "o").unwrap().id;
            let stop = std::sync::Arc::new(AtomicBool::new(false));
            let writer = {
                let (root, stop) = (root.clone(), stop.clone());
                std::thread::spawn(move || {
                    let c = workspace::open_conn(&root).unwrap();
                    while !stop.load(Ordering::Relaxed) {
                        let _ = c.execute(
                            "UPDATE datasets SET change_no = change_no + 1 WHERE id = ?1",
                            [&other],
                        );
                        // A writer that never pauses starves the import's BEGIN past
                        // busy_timeout (SQLite's busy handler sleeps); no app writer does that.
                        std::thread::sleep(std::time::Duration::from_millis(1));
                    }
                })
            };
            let p = run(
                &root,
                &mut conn,
                &ds,
                &files,
                SOURCE_FILES,
                &AtomicBool::new(false),
                |_| (),
                &mut no_hook,
            );
            stop.store(true, Ordering::Relaxed);
            writer.join().unwrap();
            let p = p.unwrap();
            assert_eq!((p.imported, p.rejected.len()), (300, 0), "round {round}");
            drop(conn);
            for f in std::fs::read_dir(root.join(MEDIA_DIR).join(&ds)).unwrap() {
                let _ = make_writable(&f.unwrap().path());
            }
            std::fs::remove_dir_all(&root).unwrap();
        }
    }

    /// PM task 4-2: the six read-then-write transactions on another connection (label save,
    /// negative, class rename/delete/merge, training set) never fail while a big import runs, and
    /// one of them waits about one batch, not the whole import.
    #[test]
    fn other_writes_get_in_between_batches() {
        use crate::domain::{labeling, training, workspace};
        use std::time::{Duration, Instant};
        let dir = tempfile::tempdir().unwrap();
        let (root, src) = (dir.path().join("ws"), dir.path().join("src"));
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        let files: Vec<PathBuf> = (0..1500)
            .map(|i| {
                let p = src.join(format!("{i}.png"));
                std::fs::write(&p, encode(Format::Png, 16 + i % 500, 12 + i / 500)).unwrap();
                p
            })
            .collect();
        let mut conn = workspace::open_conn(&root).unwrap();
        let ds = crate::domain::dataset::create(&conn, "d").unwrap().id;
        let other = crate::domain::dataset::create(&conn, "o").unwrap().id;
        let cancel = AtomicBool::new(false);
        let mine = &files[..2];
        run(
            &root,
            &mut conn,
            &other,
            mine,
            SOURCE_FILES,
            &cancel,
            |_| (),
            &mut no_hook,
        )
        .unwrap();
        let imgs: Vec<String> = conn
            .prepare("SELECT id FROM images WHERE dataset_id = ?1 ORDER BY id")
            .unwrap()
            .query_map([&other], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let writer = {
            let (root, stop, other) = (root.clone(), stop.clone(), other.clone());
            std::thread::spawn(move || {
                let mut c = workspace::open_conn(&root).unwrap();
                let mut fails: Vec<(&str, String)> = Vec::new();
                let mut longest = Duration::ZERO;
                let mut ops = 0;
                let mut note = |what: &'static str, t: Instant, r: AppResult<()>| {
                    longest = longest.max(t.elapsed());
                    ops += 1;
                    if let Err(e) = r {
                        fails.push((what, e.to_string()));
                    }
                };
                let mut n = 0;
                while !stop.load(Ordering::Relaxed) {
                    n += 1;
                    let a = labeling::create_class(&c, &other, &format!("a{n}")).unwrap();
                    let b = labeling::create_class(&c, &other, &format!("b{n}")).unwrap();
                    let base = labeling::get(&c, &imgs[0]).unwrap().rev;
                    let shape = labeling::Shape {
                        class_id: a.id.clone(),
                        geom: labeling::Geom::Box {
                            x: 0.1,
                            y: 0.1,
                            w: 0.2,
                            h: 0.2,
                        },
                    };
                    let t = Instant::now();
                    let r = labeling::save(&mut c, &imgs[0], base, &[shape], false).map(drop);
                    note("save", t, r);
                    let t = Instant::now();
                    let r =
                        labeling::set_negative(&mut c, &other, &imgs[1..], n % 2 == 1).map(drop);
                    note("set_negative", t, r);
                    let t = Instant::now();
                    let set = training::like_before(&c, &other, &format!("s{n}"), n, 20, None);
                    note(
                        "training::create",
                        t,
                        training::create(&mut c, &set).map(drop),
                    );
                    let t = Instant::now();
                    note(
                        "rename_class",
                        t,
                        labeling::rename_class(&mut c, &b.id, &format!("c{n}")),
                    );
                    let t = Instant::now();
                    let r = labeling::merge_class(&mut c, &a.id, &b.id).map(drop);
                    note("merge_class", t, r);
                    let t = Instant::now();
                    note(
                        "delete_class",
                        t,
                        labeling::delete_class(&mut c, &b.id).map(drop),
                    );
                }
                (fails, longest, ops)
            })
        };
        let started = Instant::now();
        let p = run(
            &root,
            &mut conn,
            &ds,
            &files,
            SOURCE_FILES,
            &cancel,
            |_| (),
            &mut no_hook,
        );
        let import_took = started.elapsed();
        stop.store(true, Ordering::Relaxed);
        let (fails, longest, ops) = writer.join().unwrap();
        let p = p.unwrap();
        eprintln!("import {import_took:?}, {ops} writes, longest wait {longest:?}");
        assert_eq!((p.imported, p.rejected.len()), (1500, 0));
        let mut by_op = std::collections::BTreeMap::new();
        for (what, _) in &fails {
            *by_op.entry(*what).or_insert(0) += 1;
        }
        assert!(
            fails.is_empty(),
            "failed {by_op:?}, first: {:?}",
            fails.first()
        );
        assert!(ops >= 60, "only {ops} writes got in during {import_took:?}");
        // 15 batches: a write waiting for the whole import would take most of it.
        assert!(
            longest < import_took / 4,
            "longest wait {longest:?} of {import_took:?}"
        );
    }

    #[test]
    fn unknown_dataset_is_refused() {
        let mut e = env();
        let cancel = AtomicBool::new(false);
        assert!(
            run(
                &e.root,
                &mut e.conn,
                "nope",
                &[],
                SOURCE_FILES,
                &cancel,
                |_| (),
                &mut no_hook
            )
            .is_err()
        );
    }

    #[test]
    fn preview_counts_new_existing_and_repeats() {
        let mut e = env();
        let a = put(&e, "a.png", &encode(Format::Png, 16, 12));
        let b = put(&e, "b.png", &encode(Format::Png, 20, 12));
        let cancel = AtomicBool::new(false);
        run(
            &e.root,
            &mut e.conn,
            &e.ds,
            std::slice::from_ref(&a),
            SOURCE_FILES,
            &cancel,
            |_| (),
            &mut no_hook,
        )
        .unwrap();
        let hash = |p: &PathBuf| sha256_file(p).ok();
        let hashes = [hash(&a), hash(&b), hash(&b), None];
        assert_eq!(
            preview(&e.conn, &e.ds, &hashes).unwrap(),
            Preview {
                files: 4,
                new_images: 2,
                existing: 1,
                duplicates: 1,
            }
        );
    }
}
