//! B6: the training set list, deleting the files only, deleting the record.

use super::model::TrainingSet;
use super::{files, repository};
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetItem {
    pub set: TrainingSet,
    /// The dataset changed after this set was made (the set itself never changes).
    pub dataset_changed: bool,
    /// Originals gone from the workspace: the files can't be built again.
    pub missing_originals: u32,
    /// Training runs that point at this set (the record can't be deleted).
    pub runs: u32,
    pub train_images: u32,
    pub val_images: u32,
    /// Images of the set whose labels changed in the dataset since.
    pub labels_changed: u32,
    /// What deleting the files frees: the folder minus originals linked (not copied) into it.
    pub bytes: u64,
    /// Background in the set: images, or empty tiles when tiled (the list's Background column).
    pub background: u32,
    /// Used tiles; None when not tiled (the list's Size column).
    pub tiles: Option<u32>,
}

pub fn list(conn: &Connection, root: &Path) -> AppResult<Vec<SetItem>> {
    let ids: Vec<String> = conn
        .prepare("SELECT id FROM training_sets WHERE deleted_at IS NULL ORDER BY created_at DESC, rowid DESC")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(set) = repository::get(conn, &id)? else {
            continue;
        };
        let changed = repository::change_no(conn, &set.dataset_id)? != Some(set.dataset_change_no);
        let missing = repository::build_rows(conn, &id)?
            .iter()
            .filter(|r| !root.join(&r.file).is_file())
            .count() as u32;
        let (train_images, val_images, labels_changed): (u32, u32, u32) = conn.query_row(
            "SELECT COUNT(*) FILTER (WHERE s.split = 'train'), COUNT(*) FILTER (WHERE s.split = 'val'),
               COUNT(*) FILTER (WHERE i.current_rev IS NOT s.rev)
             FROM training_set_images s JOIN images i ON i.id = s.image_id WHERE s.set_id = ?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        // shortcut: the whole summary per row; fine for a handful of sets, a count query if lists grow.
        let sum = super::summary(conn, &id)?;
        let (background, tiles) = match (&sum.train_tiles, &sum.val_tiles) {
            (Some(t), Some(v)) => (t.empty + v.empty, Some(t.used + v.used)),
            _ => (sum.train.background + sum.val.background, None),
        };
        out.push(SetItem {
            background,
            tiles,
            dataset_changed: changed,
            missing_originals: missing,
            runs: runs(conn, &id, false)?,
            train_images,
            val_images,
            labels_changed,
            bytes: freed_bytes(conn, root, &id)?,
            set,
        });
    }
    Ok(out)
}

fn freed_bytes(conn: &Connection, root: &Path, id: &str) -> AppResult<u64> {
    let total = dir_bytes(&root.join(files::DIR).join(id));
    // Originals in the folder: every image when not tiled, else the tiles that are the whole image
    // and, once more, each val image in val-full.
    let linked: i64 = conn.query_row(
        "SELECT COALESCE(SUM(i.bytes * (CASE WHEN t.tile_size IS NULL OR EXISTS (
                  SELECT 1 FROM training_set_tiles x WHERE x.set_id = t.id
                  AND x.image_id = s.image_id AND x.whole = 1 AND x.used = 1) THEN 1 ELSE 0 END
                + CASE WHEN t.tile_size IS NOT NULL AND s.split = 'val' THEN 1 ELSE 0 END)), 0)
         FROM training_sets t
         JOIN training_set_images s ON s.set_id = t.id
         JOIN images i ON i.id = s.image_id
         WHERE t.id = ?1 AND COALESCE(t.link_mode, 'copy') <> 'copy'",
        [id],
        |r| r.get(0),
    )?;
    // shortcut: tiles linked from another set count as freed; upgrade if the gap shows up.
    Ok(total.saturating_sub(linked as u64))
}

fn dir_bytes(dir: &Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return 0;
    };
    rd.flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_bytes(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

/// Runs on the set that aren't deleted (H26).
fn runs(conn: &Connection, set_id: &str, running_only: bool) -> AppResult<u32> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM training_runs WHERE set_id = ?1 AND deleted_at IS NULL
           AND (?2 = 0 OR state = 'running')",
        rusqlite::params![set_id, running_only],
        |r| r.get(0),
    )?)
}

/// Removes the YOLO folder and keeps the record, so the same files can be built again.
pub fn delete_files(conn: &Connection, root: &Path, id: &str) -> AppResult<()> {
    repository::get(conn, id)?
        .ok_or_else(|| AppError::InvalidInput("unknown training set".into()))?;
    if runs(conn, id, true)? > 0 || files::held(id) {
        return Err(AppError::TrainingSetInUse);
    }
    if files::building(id) {
        return Err(AppError::JobBusy);
    }
    let base = root.join(files::DIR);
    for dir in [base.join(id), base.join(format!("{id}.part"))] {
        match std::fs::remove_dir_all(&dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
    }
    repository::set_files(conn, id, "deleted", None)
}

/// Deletes the files and the record. Runs on the set stay (H26) unless `with_runs` deletes them
/// too; while any run row points at it the record stays as `deleted_at` (ADR-004 decision 10) and
/// only leaves the lists. The caller refuses `with_runs` while a job runs.
pub fn delete_set(conn: &mut Connection, root: &Path, id: &str, with_runs: bool) -> AppResult<()> {
    if runs(conn, id, true)? > 0 {
        return Err(AppError::TrainingSetInUse);
    }
    delete_files(conn, root, id)?;
    let now = crate::domain::dataset::now_ms();
    if with_runs {
        let ids: Vec<String> = conn
            .prepare("SELECT id FROM training_runs WHERE set_id = ?1 AND deleted_at IS NULL")?
            .query_map([id], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        crate::domain::run::delete_runs(conn, root, &ids, now)?;
    }
    let pointed: bool = conn
        .prepare("SELECT 1 FROM training_runs WHERE set_id = ?1")?
        .exists([id])?;
    if pointed {
        conn.execute(
            "UPDATE training_sets SET deleted_at = ?2 WHERE id = ?1",
            rusqlite::params![id, now],
        )?;
        return Ok(());
    }
    let tx = conn.transaction()?;
    // Scores of a deleted set lose what they were measured on.
    for table in ["val_scores", "training_set_tiles", "training_set_images"] {
        tx.execute(&format!("DELETE FROM {table} WHERE set_id = ?1"), [id])?;
    }
    tx.execute("DELETE FROM training_sets WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::labeling;
    use crate::domain::training::files::tests as ft;
    use std::collections::BTreeMap;

    /// Every file under the set's folder with its bytes.
    fn snapshot(root: &Path, id: &str) -> BTreeMap<String, Vec<u8>> {
        fn walk(dir: &Path, base: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
            for e in std::fs::read_dir(dir).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    walk(&p, base, out);
                } else {
                    let rel = p.strip_prefix(base).unwrap().to_string_lossy().into_owned();
                    out.insert(rel, std::fs::read(&p).unwrap());
                }
            }
        }
        let mut out = BTreeMap::new();
        let dir = root.join(files::DIR).join(id);
        walk(&dir, &dir, &mut out);
        out
    }

    fn labeled(e: &ft::Env) -> String {
        ft::add(e, "a");
        let car = e.car.clone();
        labeling::save(
            &mut e.db.lock().unwrap(),
            "a",
            None,
            &[ft::bx(&car, 0.0, 0.0, 100.0, 50.0)],
            false,
        )
        .unwrap();
        let id = ft::set(e, None);
        files::build(&e.root(), &e.db, &id, false, &ft::fake_tiler).unwrap();
        id
    }

    fn add_run(e: &ft::Env, set: &str, state: &str) {
        e.db.lock()
            .unwrap()
            .execute(
                "INSERT INTO training_runs (id, set_id, start_weights, epochs, imgsz, batch, seed, device,
                   variant, lock_sha256, classes, state, created_at)
                 VALUES ('r', ?1, 'pretrained:yolo26n.pt', 1, 640, 16, 0, 'cpu', 'mac', 'x', '[]', ?2, 0)",
                [set, state],
            )
            .unwrap();
    }

    #[test]
    fn deleting_files_keeps_the_record_and_rebuilds_the_same() {
        let e = ft::env();
        let id = labeled(&e);
        let root = e.root();
        let before = snapshot(&root, &id);
        assert!(!before.is_empty());
        delete_files(&e.db.lock().unwrap(), &root, &id).unwrap();
        assert!(!root.join(files::DIR).join(&id).exists());
        let set = repository::get(&e.db.lock().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert_eq!(set.files, "deleted");
        files::build(&root, &e.db, &id, false, &ft::fake_tiler).unwrap();
        assert_eq!(snapshot(&root, &id), before);
    }

    #[test]
    fn a_running_training_blocks_deleting_and_other_runs_keep_the_record_hidden() {
        let e = ft::env();
        let id = labeled(&e);
        let root = e.root();
        add_run(&e, &id, "running");
        let c = &mut e.db.lock().unwrap();
        assert!(matches!(
            delete_files(c, &root, &id),
            Err(AppError::TrainingSetInUse)
        ));
        assert!(matches!(
            delete_set(c, &root, &id, false),
            Err(AppError::TrainingSetInUse)
        ));
        c.execute("UPDATE training_runs SET state = 'done'", [])
            .unwrap();
        assert!(files::hold(&id));
        assert!(matches!(
            delete_files(c, &root, &id),
            Err(AppError::TrainingSetInUse)
        ));
        files::release(&id);
        // H26: the run stays and points at a record that left the list.
        delete_set(c, &root, &id, false).unwrap();
        assert!(!root.join(files::DIR).join(&id).exists());
        assert!(list(c, &root).unwrap().is_empty());
        assert!(repository::get(c, &id).unwrap().is_some());
        let left: u32 = c
            .query_row(
                "SELECT COUNT(*) FROM training_runs WHERE deleted_at IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 1);
    }

    #[test]
    fn with_runs_deletes_the_runs_and_without_any_the_record_goes() {
        let e = ft::env();
        let id = labeled(&e);
        let root = e.root();
        add_run(&e, &id, "done");
        let c = &mut e.db.lock().unwrap();
        // delete_runs takes only ids shaped like real ones (they are folder names).
        let run = "0123456789abcdef0123456789abcdef";
        c.execute("UPDATE training_runs SET id = ?1", [run])
            .unwrap();
        let dir = crate::domain::run::run_dir(&root, run);
        std::fs::create_dir_all(dir.join("weights")).unwrap();
        std::fs::write(dir.join("weights/best.pt"), b"pt").unwrap();
        delete_set(c, &root, &id, true).unwrap();
        assert!(!dir.exists());
        assert_eq!(runs(c, &id, false).unwrap(), 0);
        // The deleted run's row still names the set, so the record stays, hidden.
        assert!(repository::get(c, &id).unwrap().is_some());
        assert!(list(c, &root).unwrap().is_empty());
        // With no run row left, the record goes with its snapshot.
        c.execute("DELETE FROM training_runs", []).unwrap();
        delete_set(c, &root, &id, false).unwrap();
        assert!(repository::get(c, &id).unwrap().is_none());
        let left: u32 = c
            .query_row(
                "SELECT COUNT(*) FROM training_set_images WHERE set_id = ?1",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn a_tiled_set_frees_all_but_its_linked_originals() {
        let (e, id) = ft::tiled_env();
        let root = e.root();
        files::build(&root, &e.db, &id, false, &ft::fake_tiler).unwrap();
        let c = e.db.lock().unwrap();
        let vals: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM training_set_images WHERE set_id = ?1 AND split = 'val'",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        // "small" is a whole tile (linked), and every val image is linked again in val-full.
        let linked = 17 + vals as u64 * 17;
        assert_eq!(
            freed_bytes(&c, &root, &id).unwrap(),
            dir_bytes(&root.join(files::DIR).join(&id)) - linked
        );
    }

    #[test]
    fn the_list_points_out_changes_missing_originals_and_runs() {
        let e = ft::env();
        let id = labeled(&e);
        let root = e.root();
        let item = |c: &Connection| {
            list(c, &root)
                .unwrap()
                .into_iter()
                .find(|i| i.set.id == id)
                .unwrap()
        };
        let i = item(&e.db.lock().unwrap());
        assert_eq!(
            (i.dataset_changed, i.missing_originals, i.runs),
            (false, 0, 0)
        );
        assert_eq!((i.train_images + i.val_images, i.labels_changed), (1, 0));
        // The original is cloned in (its DB size is 17), so only the rest is freed.
        assert_eq!(i.bytes, dir_bytes(&root.join(files::DIR).join(&id)) - 17);
        assert!(i.bytes > 0);
        let bump = "UPDATE datasets SET change_no = change_no + 1 WHERE id = ?1";
        e.db.lock().unwrap().execute(bump, [&e.ds]).unwrap();
        add_run(&e, &id, "done");
        let p = root.join(format!("media/{}/a.png", e.ds));
        let mut perm = std::fs::metadata(&p).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        std::fs::set_permissions(&p, perm).unwrap();
        std::fs::remove_file(&p).unwrap();
        let i = item(&e.db.lock().unwrap());
        assert_eq!(
            (i.dataset_changed, i.missing_originals, i.runs),
            (true, 1, 1)
        );
        let edit = "UPDATE images SET current_rev = current_rev + 1 WHERE id = 'a'";
        e.db.lock().unwrap().execute(edit, []).unwrap();
        assert_eq!(item(&e.db.lock().unwrap()).labels_changed, 1);
    }
}
