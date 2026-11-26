//! ADR-014: deleting images for good. Their rows, labels, files inside the workspace, thumbnails
//! and their part of every training set go; files outside the workspace are never touched.
//!
//! Files are first moved into `jobs/delete-<id>/` (same disk, so a rename), then the rows go in
//! one transaction. Either step failing puts the files back, so the DB and the files agree. The
//! folder is removed last; one left by a crash is swept when the workspace opens.

use super::repository;
use crate::domain::training::files;
use crate::domain::workspace::{self, THUMBS_DIR};
use crate::shared::error::AppResult;
use rusqlite::{Connection, Transaction, params};
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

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
            .ok();
        if let Some(file) = file {
            rows.push((id.clone(), file));
        }
    }
    if rows.is_empty() {
        return Ok(0);
    }
    let trash = root
        .join("jobs")
        .join(format!("delete-{}", super::new_id()));
    std::fs::create_dir_all(&trash)?;
    let mut moved = Vec::new();
    let out = move_files(&tx, root, &trash, &rows, &mut moved)
        .and_then(|()| delete_rows(&tx, dataset_id, &rows))
        .and_then(|()| Ok(tx.commit()?));
    if let Err(e) = out {
        for (from, to) in moved.iter().rev() {
            if let Err(err) = std::fs::rename(to, from) {
                log::warn!("put back {}: {err}", from.display());
            }
        }
        let _ = std::fs::remove_dir_all(&trash);
        return Err(e);
    }
    if let Err(err) = std::fs::remove_dir_all(&trash) {
        log::warn!("delete {}: {err}", trash.display());
    }
    Ok(rows.len())
}

/// Moves each image's files into `trash`, recording `(from, to)` so they can be put back.
fn move_files(
    tx: &Transaction,
    root: &Path,
    trash: &Path,
    rows: &[(String, String)],
    moved: &mut Vec<(PathBuf, PathBuf)>,
) -> AppResult<()> {
    let mut mv = |from: PathBuf| -> AppResult<()> {
        let to = trash.join(moved.len().to_string());
        std::fs::rename(&from, &to)?;
        moved.push((from, to));
        Ok(())
    };
    for (id, file) in rows {
        // Only a plain file inside the workspace: no escape, no symlink (ADR-004). A missing one
        // has nothing to move.
        for rel in [file.clone(), format!("{THUMBS_DIR}/{id}.jpg")] {
            if let Ok(p) = workspace::resolve_inside(root, &rel) {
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

/// The image's files in a built set folder: `<split>/<id>.<ext>` and `<split>/<id>_<tile>.<ext>`
/// under `images/` and `labels/`.
fn set_files(root: &Path, set_id: &str, image_id: &str) -> Vec<PathBuf> {
    let Ok(dir) = workspace::resolve_inside(root, &format!("{}/{set_id}", files::DIR)) else {
        return Vec::new();
    };
    let tile = format!("{image_id}_");
    let mut out = Vec::new();
    for kind in ["images", "labels"] {
        let Ok(splits) = std::fs::read_dir(dir.join(kind)) else {
            continue;
        };
        for split in splits
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        {
            let Ok(entries) = std::fs::read_dir(split.path()) else {
                continue;
            };
            for e in entries.flatten() {
                let name = e.file_name();
                let stem = name
                    .to_str()
                    .and_then(|n| n.split('.').next())
                    .unwrap_or("");
                if stem == image_id || stem.starts_with(&tile) {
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
}
