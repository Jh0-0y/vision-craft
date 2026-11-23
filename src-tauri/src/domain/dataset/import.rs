//! Copies user images into `media/<dataset>/` on its own DB connection, committing in batches.
//! The copy is what gets inspected, so a source changed mid-import cannot slip past the checks.

use super::inspect::{self, Reject};
use super::repository;
use crate::domain::workspace::MEDIA_DIR;
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use serde::Serialize;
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
    pub imported: usize,
    pub rejected: Vec<Rejected>,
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

/// Called in the batch transaction after each imported file with the file's index in `files`,
/// the new image ID and its upright size. YOLO import adds the first labels here.
pub type OnImported<'a> = dyn FnMut(&Connection, usize, &str, u32, u32) -> AppResult<()> + 'a;

/// Imports `files` into `dataset_id`. Stops between files when `cancel` is set; images already
/// copied stay. `progress` is called after every file.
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
    for (n, chunk) in files.chunks(BATCH).enumerate() {
        let tx = conn.transaction()?;
        let before = p.imported;
        for (k, src) in chunk.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let name = src
                .file_name()
                .map_or_else(|| src.to_string_lossy(), |n| n.to_string_lossy())
                .into_owned();
            match import_one(root, &rel_dir, &tx, dataset_id, src, &name, source) {
                Ok((id, w, h)) => {
                    on_imported(&tx, n * BATCH + k, &id, w, h)?;
                    p.imported += 1;
                }
                Err(code) => p.rejected.push(Rejected { name, code }),
            }
            p.done += 1;
            progress(&p);
        }
        if p.imported > before {
            repository::bump_change_no(&tx, dataset_id)?;
        }
        tx.commit()?;
        if cancel.load(Ordering::Relaxed) {
            break;
        }
    }
    Ok(p)
}

fn import_one(
    root: &Path,
    rel_dir: &str,
    conn: &Connection,
    dataset_id: &str,
    src: &Path,
    name: &str,
    source: &str,
) -> Result<(String, u32, u32), Reject> {
    let id = super::new_id();
    let part = root.join(rel_dir).join(format!(".{id}.part"));
    let cleanup = |p: &Path| {
        let _ = std::fs::remove_file(p);
    };
    if std::fs::copy(src, &part).is_err() {
        cleanup(&part);
        return Err(Reject::Unreadable);
    }
    let info = match inspect::inspect(&part) {
        Ok(i) => i,
        Err(r) => {
            cleanup(&part);
            return Err(r);
        }
    };
    let rel = format!("{rel_dir}/{id}.{}", info.format.ext());
    let dest = root.join(&rel);
    let stored = std::fs::rename(&part, &dest)
        .and_then(|()| set_readonly(&dest))
        .map_err(|_| ())
        .and_then(|()| {
            repository::insert_image(conn, &id, dataset_id, &rel, name, &info, source)
                .map_err(|_| ())
        });
    if stored.is_err() {
        cleanup(&part);
        if dest.exists() {
            let _ = make_writable(&dest);
            cleanup(&dest);
        }
        return Err(Reject::Unreadable);
    }
    Ok((id, info.width, info.height))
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

    fn no_hook(_: &Connection, _: usize, _: &str, _: u32, _: u32) -> AppResult<()> {
        Ok(())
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
        assert_eq!((p.done, p.total, p.imported, calls), (5, 5, 2, 5));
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
}
