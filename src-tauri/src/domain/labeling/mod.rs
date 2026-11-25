//! Labeling domain: classes and per-image label revisions.
//!
//! Every save adds a revision; nothing is edited in place. A revision is either negative
//! (nothing to find, no shapes) or a list of shapes (none means "not labeled yet").

pub mod commands;
mod model;
mod repository;

pub use model::{
    Class, ClassTarget, Geom, LabelState, Labels, NegativeResult, ReviewResult, Shape,
};

use crate::domain::dataset::{self, new_id, now_ms};
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use std::collections::HashSet;

const MAX_SHAPES: usize = 5_000;
const MAX_CLASS_NAME_CHARS: usize = 100;

pub const REASON_EDIT: &str = "edit";
pub const REASON_NEGATIVE: &str = "negative";
pub const REASON_CLASS_DELETE: &str = "class_delete";
pub const REASON_CLASS_MERGE: &str = "class_merge";
pub const REASON_IMPORT: &str = "import";
/// Autolabel: the only machine reason; every other one makes a human label (ADR-011 4).
pub const REASON_AUTO: &str = "auto";

fn bad(msg: impl Into<String>) -> AppError {
    AppError::InvalidInput(msg.into())
}

fn image(conn: &Connection, image_id: &str) -> AppResult<repository::ImageRow> {
    repository::image(conn, image_id)?.ok_or_else(|| bad(format!("unknown image: {image_id}")))
}

pub fn get(conn: &Connection, image_id: &str) -> AppResult<Labels> {
    let img = image(conn, image_id)?;
    let Some(rev) = img.current_rev else {
        return Ok(Labels {
            rev: None,
            negative: false,
            shapes: Vec::new(),
        });
    };
    Ok(Labels {
        rev: Some(rev),
        negative: repository::revision_negative(conn, image_id, rev)?,
        shapes: repository::shapes(conn, image_id, rev)?,
    })
}

/// Shapes of one revision (training sets read the revision they snapshotted).
pub fn shapes_at(conn: &Connection, image_id: &str, rev: i64) -> AppResult<Vec<Shape>> {
    repository::shapes(conn, image_id, rev)
}

/// Saves a new revision unless the labels moved on since `base_rev` was read.
/// Returns the new revision number.
#[cfg(test)]
pub fn save(
    conn: &mut Connection,
    image_id: &str,
    base_rev: Option<i64>,
    shapes: &[Shape],
    negative: bool,
) -> AppResult<i64> {
    save_as(conn, image_id, base_rev, shapes, negative, Some(true))
}

/// `save` with the review value to write: `None` keeps the image's (the detail's autosave, so
/// editing a Not Reviewed image leaves it Not Reviewed until Mark Reviewed, UI-21).
pub fn save_as(
    conn: &mut Connection,
    image_id: &str,
    base_rev: Option<i64>,
    shapes: &[Shape],
    negative: bool,
    reviewed: Option<bool>,
) -> AppResult<i64> {
    let tx = conn.transaction()?;
    let img = image(&tx, image_id)?;
    if img.current_rev != base_rev {
        return Err(AppError::StaleLabels);
    }
    if negative && !shapes.is_empty() {
        return Err(bad("a negative image cannot have shapes"));
    }
    if shapes.len() > MAX_SHAPES {
        return Err(bad(format!("at most {MAX_SHAPES} shapes per image")));
    }
    let live = repository::live_class_ids(&tx, &img.dataset_id)?;
    for s in shapes {
        if !live.contains(&s.class_id) {
            return Err(bad(format!("unknown class: {}", s.class_id)));
        }
        check_geom(&s.geom, img.width, img.height)?;
    }
    let rev = write_revision(&tx, image_id, &img, shapes, negative, REASON_EDIT, reviewed)?;
    tx.commit()?;
    Ok(rev)
}

/// Shapes must lie inside the upright image. A hair of slack absorbs float rounding.
fn check_geom(g: &Geom, width: f64, height: f64) -> AppResult<()> {
    const EPS: f64 = 1e-6;
    match *g {
        Geom::Box { x, y, w, h } => {
            let ok = [x, y, w, h].iter().all(|v| v.is_finite())
                && w > 0.0
                && h > 0.0
                && x >= -EPS
                && y >= -EPS
                && x + w <= width + EPS
                && y + h <= height + EPS;
            if !ok {
                return Err(bad(format!("box outside the image: {x},{y},{w},{h}")));
            }
        }
    }
    Ok(())
}

/// Adds the next revision and makes it current. `reviewed`: the new review mark, `None` keeps
/// the image's (ADR-011 decision 1); an image left without labels is never reviewed. Callers
/// check the input and own the transaction.
fn write_revision(
    conn: &Connection,
    image_id: &str,
    img: &repository::ImageRow,
    shapes: &[Shape],
    negative: bool,
    reason: &str,
    reviewed: Option<bool>,
) -> AppResult<i64> {
    let rev = img.current_rev.unwrap_or(0) + 1;
    repository::insert_revision(conn, image_id, rev, negative, reason, now_ms())?;
    for (i, s) in shapes.iter().enumerate() {
        repository::insert_annotation(conn, image_id, rev, i, s)?;
    }
    let state = if negative {
        LabelState::Negative
    } else if shapes.is_empty() {
        LabelState::None
    } else {
        LabelState::Labeled
    };
    let classes: HashSet<&str> = shapes.iter().map(|s| s.class_id.as_str()).collect();
    let reviewed = state != LabelState::None && reviewed.unwrap_or(img.reviewed);
    repository::set_current(conn, image_id, rev, state, reviewed, &classes)?;
    dataset::bump_change_no(conn, &img.dataset_id)?;
    Ok(rev)
}

/// Marks (or unmarks) images as negative, each with its own new revision. Images with shapes
/// are refused; images already in the wanted state or outside `dataset_id` are skipped.
pub fn set_negative(
    conn: &mut Connection,
    dataset_id: &str,
    image_ids: &[String],
    negative: bool,
) -> AppResult<NegativeResult> {
    let tx = conn.transaction()?;
    let mut res = NegativeResult::default();
    for id in image_ids {
        let Some(img) = repository::image(&tx, id)? else {
            continue;
        };
        if img.dataset_id != dataset_id {
            continue;
        }
        let is_negative = img.state == LabelState::Negative.as_str();
        if is_negative == negative {
            continue;
        }
        if negative && img.state == LabelState::Labeled.as_str() {
            res.refused += 1;
            continue;
        }
        write_revision(&tx, id, &img, &[], negative, REASON_NEGATIVE, Some(true))?;
        res.changed += 1;
    }
    tx.commit()?;
    Ok(res)
}

/// Marks labeled images reviewed or not without a new revision (ADR-011 decision 1, PM: a bulk
/// review does not make machine labels human). Images without labels are skipped and counted.
pub fn set_reviewed(
    conn: &mut Connection,
    dataset_id: &str,
    image_ids: &[String],
    reviewed: bool,
) -> AppResult<ReviewResult> {
    let tx = conn.transaction()?;
    let (changed, unlabeled) = repository::set_reviewed(&tx, dataset_id, image_ids, reviewed)?;
    if changed > 0 {
        // Training sets compare against this to tell they are out of date.
        dataset::bump_change_no(&tx, dataset_id)?;
    }
    tx.commit()?;
    Ok(ReviewResult { changed, unlabeled })
}

pub fn classes(conn: &Connection, dataset_id: &str) -> AppResult<Vec<Class>> {
    repository::list_classes(conn, dataset_id)
}

fn clean_class_name(name: &str) -> AppResult<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_CLASS_NAME_CHARS {
        return Err(bad(format!(
            "class name must be 1-{MAX_CLASS_NAME_CHARS} characters"
        )));
    }
    Ok(name)
}

/// `except_id` lets a class keep its own name.
fn check_name_free(
    conn: &Connection,
    dataset_id: &str,
    name: &str,
    except_id: &str,
) -> AppResult<()> {
    if repository::class_name_taken(conn, dataset_id, name, except_id)? {
        return Err(bad(format!("class name already used: {name}")));
    }
    Ok(())
}

/// Dataset of a live class, or an error for unknown and deleted classes.
fn live_class(conn: &Connection, class_id: &str) -> AppResult<String> {
    repository::live_class_dataset(conn, class_id)?
        .ok_or_else(|| bad(format!("unknown class: {class_id}")))
}

pub fn create_class(conn: &Connection, dataset_id: &str, name: &str) -> AppResult<Class> {
    let name = clean_class_name(name)?;
    if !dataset::exists(conn, dataset_id)? {
        return Err(bad(format!("unknown dataset: {dataset_id}")));
    }
    check_name_free(conn, dataset_id, name, "")?;
    let id = new_id();
    let color = repository::class_count(conn, dataset_id)?;
    repository::insert_class(conn, &id, dataset_id, name, color, now_ms())?;
    Ok(Class {
        id,
        name: name.to_owned(),
        color,
        image_count: 0,
        box_count: 0,
    })
}

/// Names reach exported datasets, so a rename counts as a dataset change.
pub fn rename_class(conn: &mut Connection, class_id: &str, name: &str) -> AppResult<()> {
    let name = clean_class_name(name)?;
    let tx = conn.transaction()?;
    let ds = live_class(&tx, class_id)?;
    check_name_free(&tx, &ds, name, class_id)?;
    if repository::rename_class(&tx, class_id, name)? > 0 {
        dataset::bump_change_no(&tx, &ds)?;
    }
    tx.commit()?;
    Ok(())
}

/// Display only: training never sees colors.
pub fn set_class_color(conn: &Connection, class_id: &str, color: i64) -> AppResult<()> {
    if color < 0 {
        return Err(bad(format!("bad color slot: {color}")));
    }
    live_class(conn, class_id)?;
    repository::set_class_color(conn, class_id, color)
}

/// Deletes a class: every image using it gets a new revision without those shapes.
/// Returns how many images changed.
pub fn delete_class(conn: &mut Connection, class_id: &str) -> AppResult<usize> {
    let tx = conn.transaction()?;
    let ds = live_class(&tx, class_id)?;
    let n = rewrite_class(&tx, class_id, None, REASON_CLASS_DELETE)?;
    repository::mark_class_deleted(&tx, class_id, now_ms())?;
    dataset::bump_change_no(&tx, &ds)?;
    tx.commit()?;
    Ok(n)
}

/// Deletes a class nothing uses (hidden images too), as [`delete_class`] would; a used class
/// stays. Returns whether it was deleted.
pub fn delete_unused_class(conn: &mut Connection, class_id: &str) -> AppResult<bool> {
    let tx = conn.transaction()?;
    let ds = live_class(&tx, class_id)?;
    if !repository::images_with_class(&tx, class_id)?.is_empty() {
        return Ok(false);
    }
    repository::mark_class_deleted(&tx, class_id, now_ms())?;
    dataset::bump_change_no(&tx, &ds)?;
    tx.commit()?;
    Ok(true)
}

/// Moves every shape of `from` to `into` (new revisions) and deletes `from`.
/// Returns how many images changed.
pub fn merge_class(conn: &mut Connection, from: &str, into: &str) -> AppResult<usize> {
    if from == into {
        return Err(bad("cannot merge a class into itself"));
    }
    let tx = conn.transaction()?;
    let ds = live_class(&tx, from)?;
    if live_class(&tx, into)? != ds {
        return Err(bad("classes are in different datasets"));
    }
    let n = rewrite_class(&tx, from, Some(into), REASON_CLASS_MERGE)?;
    repository::mark_class_deleted(&tx, from, now_ms())?;
    dataset::bump_change_no(&tx, &ds)?;
    tx.commit()?;
    Ok(n)
}

/// Turns import targets into class IDs of `dataset_id`, creating the new ones (same name once).
/// The caller owns the transaction.
pub fn resolve_targets(
    conn: &Connection,
    dataset_id: &str,
    targets: &[ClassTarget],
) -> AppResult<Vec<String>> {
    let mut made: std::collections::HashMap<String, String> = Default::default();
    targets
        .iter()
        .map(|t| match t {
            ClassTarget::Existing { class_id } => {
                if live_class(conn, class_id)? != dataset_id {
                    return Err(bad(format!("class not in dataset: {class_id}")));
                }
                Ok(class_id.clone())
            }
            ClassTarget::New { name } => {
                let key = name.trim().to_owned();
                if let Some(id) = made.get(&key) {
                    return Ok(id.clone());
                }
                let id = create_class(conn, dataset_id, &key)?.id;
                made.insert(key, id.clone());
                Ok(id)
            }
        })
        .collect()
}

/// Labels from an import: shapes that already fit the image, or negative.
pub type Incoming<'a> = (&'a [Shape], bool);

/// How imported labels compare with an image's current ones (PM rule for re-imports).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Judged {
    /// Same labels, or nothing to import: nothing is written.
    Unchanged,
    /// The image has no labels yet: the imported ones go on.
    Attach,
    /// Both have labels and they differ: kept unless the user asked to replace.
    Differ,
}

pub fn judge(current: &Labels, incoming: Option<Incoming>) -> Judged {
    let Some((shapes, negative)) = incoming else {
        return Judged::Unchanged;
    };
    if current.negative == negative && same_shapes(&current.shapes, shapes) {
        Judged::Unchanged
    } else if !current.negative && current.shapes.is_empty() {
        Judged::Attach
    } else {
        Judged::Differ
    }
}

/// Same boxes in any order. A hundredth of a pixel absorbs YOLO's six decimals.
fn same_shapes(a: &[Shape], b: &[Shape]) -> bool {
    const EPS: f64 = 0.01;
    let key = |s: &Shape| {
        let Geom::Box { x, y, w, h } = s.geom;
        (s.class_id.clone(), [x, y, w, h])
    };
    let sorted = |v: &[Shape]| {
        let mut k: Vec<_> = v.iter().map(key).collect();
        k.sort_by(|p, q| {
            p.0.cmp(&q.0)
                .then(p.1.partial_cmp(&q.1).unwrap_or(std::cmp::Ordering::Equal))
        });
        k
    };
    a.len() == b.len()
        && sorted(a)
            .iter()
            .zip(sorted(b))
            .all(|(p, q)| p.0 == q.0 && p.1.iter().zip(q.1).all(|(u, v)| (u - v).abs() <= EPS))
}

/// Writes imported labels as an `import` revision tied to `import_id`, reviewed when the user
/// took them as reviewed (ADR-011 decision 1). Shapes must already fit the image. The caller
/// owns the transaction.
pub fn import_labels(
    conn: &Connection,
    image_id: &str,
    (shapes, negative): Incoming,
    import_id: &str,
    reviewed: bool,
) -> AppResult<()> {
    let img = image(conn, image_id)?;
    let rev = write_revision(
        conn,
        image_id,
        &img,
        shapes,
        negative,
        REASON_IMPORT,
        Some(reviewed),
    )?;
    repository::set_revision_import(conn, image_id, rev, import_id)
}

/// What [`write_auto`] did with one image's machine boxes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutoWrite {
    /// A new `auto` revision, unreviewed.
    Written,
    /// The labels moved on since the job started; left alone.
    Stale,
    /// Nothing would change (no boxes for an image without boxes, nothing new to add,
    /// or a negative image under "Add"); nothing written.
    Unchanged,
}

/// Same-class overlap at which an added machine box counts as already drawn (ai report V2).
const ADD_IOU: f64 = 0.5;

fn iou(a: &Geom, b: &Geom) -> f64 {
    let (
        Geom::Box { x, y, w, h },
        Geom::Box {
            x: u,
            y: v,
            w: p,
            h: q,
        },
    ) = (a, b);
    let iw = ((x + w).min(u + p) - x.max(*u)).max(0.0);
    let ih = ((y + h).min(v + q) - y.max(*v)).max(0.0);
    let inter = iw * ih;
    let union = w * h + p * q - inter;
    if union > 0.0 { inter / union } else { 0.0 }
}

/// Writes autolabel boxes as an `auto` revision, unreviewed (ADR-011 decision 4). `base_rev` is
/// the image's revision when the job started; `add` keeps the current boxes and adds only the
/// new ones that overlap no same-class box. Boxes outside the image are dropped, never fail the
/// image. Zero boxes never make an image negative. The caller owns the transaction.
pub fn write_auto(
    conn: &Connection,
    image_id: &str,
    base_rev: Option<i64>,
    boxes: Vec<Shape>,
    add: bool,
) -> AppResult<AutoWrite> {
    let img = image(conn, image_id)?;
    if img.current_rev != base_rev {
        return Ok(AutoWrite::Stale);
    }
    let current = match img.current_rev {
        Some(rev) => repository::shapes(conn, image_id, rev)?,
        None => Vec::new(),
    };
    let negative = img.state == LabelState::Negative.as_str();
    let fresh = boxes
        .into_iter()
        .filter(|s| check_geom(&s.geom, img.width, img.height).is_ok());
    let shapes: Vec<Shape> = if add {
        if negative {
            return Ok(AutoWrite::Unchanged);
        }
        let mut all = current.clone();
        for s in fresh {
            let seen = current
                .iter()
                .any(|c| c.class_id == s.class_id && iou(&c.geom, &s.geom) >= ADD_IOU);
            if !seen {
                all.push(s);
            }
        }
        all
    } else {
        fresh.collect()
    };
    let shapes = &shapes[..shapes.len().min(MAX_SHAPES)];
    if shapes.len() == current.len() && (add || shapes.is_empty()) {
        return Ok(AutoWrite::Unchanged);
    }
    write_revision(
        conn,
        image_id,
        &img,
        shapes,
        false,
        REASON_AUTO,
        Some(false),
    )?;
    Ok(AutoWrite::Written)
}

/// Writes a new revision for each image using `class_id`, with its shapes moved to
/// `into` or dropped when `into` is `None`. The caller owns the transaction.
fn rewrite_class(
    conn: &Connection,
    class_id: &str,
    into: Option<&str>,
    reason: &str,
) -> AppResult<usize> {
    let ids = repository::images_with_class(conn, class_id)?;
    for id in &ids {
        let img = image(conn, id)?;
        let Some(rev) = img.current_rev else {
            continue;
        };
        let shapes: Vec<Shape> = repository::shapes(conn, id, rev)?
            .into_iter()
            .filter_map(|mut s| {
                if s.class_id != class_id {
                    return Some(s);
                }
                s.class_id = into?.to_owned();
                Some(s)
            })
            .collect();
        write_revision(conn, id, &img, &shapes, false, reason, None)?;
    }
    Ok(ids.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared::db;

    struct Env {
        conn: Connection,
        ds: String,
        cls: String,
    }

    fn env() -> Env {
        let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        let ds = dataset::create(&conn, "d").unwrap().id;
        for id in ["a", "b", "c"] {
            add_image(&conn, id, &ds);
        }
        let cls = create_class(&conn, &ds, "car").unwrap().id;
        Env { conn, ds, cls }
    }

    fn add_image(conn: &Connection, id: &str, ds: &str) {
        conn.execute(
            "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                 bytes, imported_at, source)
             VALUES (?1, ?2, 'f', 'n', 'png', 100, 50, 1, 0, 'files')",
            [id, ds],
        )
        .unwrap();
    }

    fn bx(cls: &str, x: f64, y: f64, w: f64, h: f64) -> Shape {
        Shape {
            class_id: cls.into(),
            geom: Geom::Box { x, y, w, h },
        }
    }

    /// V4 review 3: a class nothing uses is marked deleted (row kept, change_no bumped); one a
    /// hidden image uses stays.
    #[test]
    fn delete_unused_class_keeps_used_ones() {
        let mut e = env();
        save(
            &mut e.conn,
            "a",
            None,
            &[bx(&e.cls, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        e.conn
            .execute("UPDATE images SET hidden_at = 1 WHERE id = 'a'", [])
            .unwrap();
        let free = create_class(&e.conn, &e.ds, "person").unwrap().id;
        let before = change_no(&e.conn);
        assert!(!delete_unused_class(&mut e.conn, &e.cls).unwrap());
        assert_eq!(change_no(&e.conn), before);
        assert!(delete_unused_class(&mut e.conn, &free).unwrap());
        assert_eq!(change_no(&e.conn), before + 1);
        let deleted: Option<i64> = e
            .conn
            .query_row(
                "SELECT deleted_at FROM classes WHERE id = ?1",
                [&free],
                |r| r.get(0),
            )
            .unwrap();
        assert!(deleted.is_some());
        // The name is free again (labels.md: names clash among live classes only).
        create_class(&e.conn, &e.ds, "person").unwrap();
        assert!(
            delete_unused_class(&mut e.conn, &free).is_err(),
            "already deleted"
        );
    }

    fn change_no(conn: &Connection) -> i64 {
        conn.query_row("SELECT change_no FROM datasets", [], |r| r.get(0))
            .unwrap()
    }

    fn state(conn: &Connection, id: &str) -> String {
        conn.query_row("SELECT label_state FROM images WHERE id = ?1", [id], |r| {
            r.get(0)
        })
        .unwrap()
    }

    fn reviewed(conn: &Connection, id: &str) -> bool {
        conn.query_row("SELECT reviewed FROM images WHERE id = ?1", [id], |r| {
            r.get(0)
        })
        .unwrap()
    }

    #[test]
    fn detail_save_keeps_the_review_mark_until_marked() {
        let mut e = env();
        let car = vec![bx(&e.cls, 0.0, 0.0, 5.0, 5.0)];
        // Autosave on a Not Reviewed image keeps it Not Reviewed (UI-21 "고침").
        let r1 = save_as(&mut e.conn, "a", None, &car, false, None).unwrap();
        assert!(!reviewed(&e.conn, "a"));
        // Mark Reviewed and Next with no boxes: Empty, reviewed (ADR-012 decision 8).
        save_as(&mut e.conn, "a", Some(r1), &[], true, Some(true)).unwrap();
        assert_eq!(state(&e.conn, "a"), "negative");
        assert!(reviewed(&e.conn, "a"));
        // A later edit keeps Reviewed.
        let r3: Option<i64> = e
            .conn
            .query_row("SELECT current_rev FROM images WHERE id = 'a'", [], |r| {
                r.get(0)
            })
            .unwrap();
        save_as(&mut e.conn, "a", r3, &car, false, None).unwrap();
        assert!(reviewed(&e.conn, "a"));
    }

    #[test]
    fn review_mark_follows_saves_and_bulk_changes() {
        let mut e = env();
        let car = vec![bx(&e.cls, 0.0, 0.0, 5.0, 5.0)];
        // A person's save is a review (ADR-011 decision 1).
        save(&mut e.conn, "a", None, &car, false).unwrap();
        assert!(reviewed(&e.conn, "a"));
        set_negative(&mut e.conn, &e.ds, &["b".into()], true).unwrap();
        assert!(reviewed(&e.conn, "b"));

        // Bulk: unlabeled c is skipped and counted; no new revision is written.
        let ids: Vec<String> = ["a", "b", "c"].map(String::from).into();
        let before = change_no(&e.conn);
        let r = set_reviewed(&mut e.conn, &e.ds, &ids, false).unwrap();
        assert_eq!((r.changed, r.unlabeled), (2, 1));
        assert!(!reviewed(&e.conn, "a") && !reviewed(&e.conn, "b") && !reviewed(&e.conn, "c"));
        assert_eq!(revs(&e.conn, "a"), ["edit"]);
        assert_eq!(change_no(&e.conn), before + 1);
        // Nothing to change: no bump.
        let r = set_reviewed(&mut e.conn, &e.ds, &ids, false).unwrap();
        assert_eq!((r.changed, r.unlabeled), (0, 1));
        assert_eq!(change_no(&e.conn), before + 1);
        // A hidden image is left alone and does not bump change_no (V1 review).
        e.conn
            .execute("UPDATE images SET hidden_at = 1 WHERE id = 'a'", [])
            .unwrap();
        let r = set_reviewed(&mut e.conn, &e.ds, &["a".into()], true).unwrap();
        assert_eq!((r.changed, r.unlabeled), (0, 0));
        assert!(!reviewed(&e.conn, "a"));
        assert_eq!(change_no(&e.conn), before + 1);
        e.conn
            .execute("UPDATE images SET hidden_at = NULL WHERE id = 'a'", [])
            .unwrap();
        // Another dataset's id is ignored.
        let other = dataset::create(&e.conn, "o").unwrap().id;
        assert_eq!(
            set_reviewed(&mut e.conn, &other, &ids, true)
                .unwrap()
                .changed,
            0
        );

        // A class rewrite keeps the mark; a rewrite that empties the image clears it.
        let person = create_class(&e.conn, &e.ds, "person").unwrap().id;
        let both = vec![
            bx(&e.cls, 0.0, 0.0, 5.0, 5.0),
            bx(&person, 1.0, 1.0, 5.0, 5.0),
        ];
        save(&mut e.conn, "c", None, &both, false).unwrap();
        delete_class(&mut e.conn, &person).unwrap();
        assert!(reviewed(&e.conn, "c"));
        assert!(!reviewed(&e.conn, "a"));
        delete_class(&mut e.conn, &e.cls).unwrap();
        assert_eq!(state(&e.conn, "c"), "none");
        assert!(!reviewed(&e.conn, "c"));

        // Saving no boxes (not negative) leaves it unreviewed (PM 12:59).
        save(&mut e.conn, "a", Some(2), &[], false).unwrap();
        assert!(!reviewed(&e.conn, "a"));
    }

    fn image_classes(conn: &Connection, id: &str) -> Vec<String> {
        conn.prepare("SELECT class_id FROM image_classes WHERE image_id = ?1 ORDER BY 1")
            .unwrap()
            .query_map([id], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn revisions_stack_and_stale_base_is_refused() {
        let mut e = env();
        let before = change_no(&e.conn);
        let shapes = vec![bx(&e.cls, 0.0, 0.0, 100.0, 50.0)];
        assert_eq!(save(&mut e.conn, "a", None, &shapes, false).unwrap(), 1);
        assert_eq!(state(&e.conn, "a"), "labeled");
        assert_eq!(image_classes(&e.conn, "a"), [e.cls.clone()]);
        assert_eq!(change_no(&e.conn), before + 1);

        // A second window still holding "no labels" must not overwrite revision 1.
        assert!(matches!(
            save(&mut e.conn, "a", None, &[], false),
            Err(AppError::StaleLabels)
        ));
        assert_eq!(save(&mut e.conn, "a", Some(1), &[], false).unwrap(), 2);
        assert_eq!(state(&e.conn, "a"), "none");
        assert!(image_classes(&e.conn, "a").is_empty());

        // Older revisions stay.
        let revs: i64 = e
            .conn
            .query_row(
                "SELECT COUNT(*) FROM label_revisions WHERE image_id = 'a'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(revs, 2);
        let got = get(&e.conn, "a").unwrap();
        assert_eq!(
            (got.rev, got.negative, got.shapes.len()),
            (Some(2), false, 0)
        );
    }

    #[test]
    fn get_round_trips_shapes() {
        let mut e = env();
        let shapes = vec![
            bx(&e.cls, 1.5, 2.0, 10.0, 20.0),
            bx(&e.cls, 50.0, 0.0, 50.0, 50.0),
        ];
        save(&mut e.conn, "a", None, &shapes, false).unwrap();
        assert_eq!(get(&e.conn, "a").unwrap().shapes, shapes);
        assert_eq!(get(&e.conn, "b").unwrap().rev, None);
    }

    #[test]
    fn rejects_bad_shapes() {
        let mut e = env();
        let other_ds = dataset::create(&e.conn, "o").unwrap().id;
        let foreign = create_class(&e.conn, &other_ds, "car").unwrap().id;
        let cls = e.cls.clone();
        for shapes in [
            vec![bx(&cls, 0.0, 0.0, 0.0, 10.0)],
            vec![bx(&cls, -1.0, 0.0, 10.0, 10.0)],
            vec![bx(&cls, 95.0, 0.0, 10.0, 10.0)],
            vec![bx(&cls, 0.0, 45.0, 10.0, 10.0)],
            vec![bx(&cls, f64::NAN, 0.0, 10.0, 10.0)],
            vec![bx(&foreign, 0.0, 0.0, 10.0, 10.0)],
        ] {
            assert!(
                save(&mut e.conn, "a", None, &shapes, false).is_err(),
                "{shapes:?}"
            );
        }
        // Boxes and negative never share a revision.
        assert!(
            save(
                &mut e.conn,
                "a",
                None,
                &[bx(&cls, 0.0, 0.0, 1.0, 1.0)],
                true
            )
            .is_err()
        );
        assert!(save(&mut e.conn, "zzz", None, &[], false).is_err());
        assert_eq!(get(&e.conn, "a").unwrap().rev, None);
    }

    #[test]
    fn negative_marks_many_and_refuses_labeled() {
        let mut e = env();
        save(
            &mut e.conn,
            "a",
            None,
            &[bx(&e.cls, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        let before = change_no(&e.conn);
        let ids: Vec<String> = ["a", "b", "c", "zzz"].map(String::from).into();
        let r = set_negative(&mut e.conn, &e.ds, &ids, true).unwrap();
        assert_eq!((r.changed, r.refused), (2, 1));
        assert_eq!(state(&e.conn, "b"), "negative");
        assert_eq!(state(&e.conn, "a"), "labeled");
        assert_eq!(change_no(&e.conn), before + 2);

        // Again: nothing to do.
        let r = set_negative(&mut e.conn, &e.ds, &ids, true).unwrap();
        assert_eq!((r.changed, r.refused), (0, 1));
        // Wrong dataset: skipped.
        let r = set_negative(&mut e.conn, "other", &["b".into()], false).unwrap();
        assert_eq!(r.changed, 0);

        let r = set_negative(&mut e.conn, &e.ds, &["b".into()], false).unwrap();
        assert_eq!(r.changed, 1);
        let got = get(&e.conn, "b").unwrap();
        assert_eq!((got.rev, got.negative), (Some(2), false));
        assert_eq!(state(&e.conn, "b"), "none");

        // Drawing on a negative image clears the flag in the same revision.
        let c = get(&e.conn, "c").unwrap();
        assert!(c.negative);
        save(
            &mut e.conn,
            "c",
            c.rev,
            &[bx(&e.cls, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        assert_eq!(state(&e.conn, "c"), "labeled");
    }

    #[test]
    fn classes_create_and_count() {
        let mut e = env();
        assert!(create_class(&e.conn, &e.ds, " car ").is_err());
        assert!(create_class(&e.conn, &e.ds, "  ").is_err());
        assert!(create_class(&e.conn, "nope", "x").is_err());
        let person = create_class(&e.conn, &e.ds, " person ").unwrap();
        assert_eq!((person.name.as_str(), person.color), ("person", 1));
        save(
            &mut e.conn,
            "a",
            None,
            &[
                bx(&person.id, 0.0, 0.0, 5.0, 5.0),
                bx(&person.id, 6.0, 6.0, 9.0, 9.0),
            ],
            false,
        )
        .unwrap();
        let counts: Vec<_> = classes(&e.conn, &e.ds)
            .unwrap()
            .into_iter()
            .map(|c| (c.name, c.image_count, c.box_count))
            .collect();
        assert_eq!(counts, [("car".into(), 0, 0), ("person".into(), 1, 2)]);
        // An older revision's boxes don't count.
        save(
            &mut e.conn,
            "a",
            Some(1),
            &[bx(&person.id, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        assert_eq!(classes(&e.conn, &e.ds).unwrap()[1].box_count, 1);
        dataset::hide(&mut e.conn, &e.ds, &["a".into()]).unwrap();
        let person = &classes(&e.conn, &e.ds).unwrap()[1];
        assert_eq!((person.image_count, person.box_count), (0, 0));
    }

    fn revs(conn: &Connection, id: &str) -> Vec<String> {
        conn.prepare("SELECT reason FROM label_revisions WHERE image_id = ?1 ORDER BY rev")
            .unwrap()
            .query_map([id], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn class_rename_and_color() {
        let mut e = env();
        let person = create_class(&e.conn, &e.ds, "person").unwrap().id;
        let before = change_no(&e.conn);
        assert!(rename_class(&mut e.conn, &person, "car").is_err());
        assert!(rename_class(&mut e.conn, &person, " ").is_err());
        rename_class(&mut e.conn, &e.cls, "car").unwrap();
        assert_eq!(change_no(&e.conn), before, "same name is a no-op");
        rename_class(&mut e.conn, &e.cls, " truck ").unwrap();
        assert_eq!(change_no(&e.conn), before + 1);
        set_class_color(&e.conn, &e.cls, 7).unwrap();
        assert!(set_class_color(&e.conn, &e.cls, -1).is_err());
        assert_eq!(change_no(&e.conn), before + 1, "color is display only");
        let c = &classes(&e.conn, &e.ds).unwrap()[0];
        assert_eq!((c.name.as_str(), c.color), ("truck", 7));
        // The old name is free again.
        rename_class(&mut e.conn, &person, "car").unwrap();
    }

    #[test]
    fn class_delete_rewrites_only_users() {
        let mut e = env();
        let person = create_class(&e.conn, &e.ds, "person").unwrap().id;
        let car = e.cls.clone();
        save(
            &mut e.conn,
            "a",
            None,
            &[
                bx(&car, 0.0, 0.0, 5.0, 5.0),
                bx(&person, 1.0, 1.0, 5.0, 5.0),
            ],
            false,
        )
        .unwrap();
        save(
            &mut e.conn,
            "b",
            None,
            &[bx(&car, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        save(
            &mut e.conn,
            "c",
            None,
            &[bx(&person, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        dataset::hide(&mut e.conn, &e.ds, &["b".into()]).unwrap();

        assert_eq!(delete_class(&mut e.conn, &car).unwrap(), 2);
        assert_eq!(revs(&e.conn, "a"), ["edit", "class_delete"]);
        assert_eq!(revs(&e.conn, "c"), ["edit"]);
        assert_eq!(
            get(&e.conn, "a").unwrap().shapes,
            [bx(&person, 1.0, 1.0, 5.0, 5.0)]
        );
        // Hidden images follow too; losing every box means "not labeled", not negative.
        assert_eq!(state(&e.conn, "b"), "none");
        assert!(image_classes(&e.conn, "b").is_empty());
        let names: Vec<_> = classes(&e.conn, &e.ds)
            .unwrap()
            .into_iter()
            .map(|c| c.name)
            .collect();
        assert_eq!(names, ["person"]);
        assert!(delete_class(&mut e.conn, &car).is_err());
        assert!(
            save(
                &mut e.conn,
                "c",
                Some(1),
                &[bx(&car, 0.0, 0.0, 5.0, 5.0)],
                false
            )
            .is_err()
        );
        // The name can be used again.
        create_class(&e.conn, &e.ds, "car").unwrap();
    }

    #[test]
    fn class_merge_moves_shapes() {
        let mut e = env();
        let person = create_class(&e.conn, &e.ds, "person").unwrap().id;
        let car = e.cls.clone();
        save(
            &mut e.conn,
            "a",
            None,
            &[
                bx(&car, 0.0, 0.0, 5.0, 5.0),
                bx(&person, 1.0, 1.0, 5.0, 5.0),
            ],
            false,
        )
        .unwrap();
        save(
            &mut e.conn,
            "b",
            None,
            &[bx(&person, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        let other_ds = dataset::create(&e.conn, "o").unwrap().id;
        let foreign = create_class(&e.conn, &other_ds, "x").unwrap().id;
        assert!(merge_class(&mut e.conn, &car, &car).is_err());
        assert!(merge_class(&mut e.conn, &car, &foreign).is_err());
        let before = change_no(&e.conn);

        assert_eq!(merge_class(&mut e.conn, &car, &person).unwrap(), 1);
        assert_eq!(
            get(&e.conn, "a").unwrap().shapes,
            [
                bx(&person, 0.0, 0.0, 5.0, 5.0),
                bx(&person, 1.0, 1.0, 5.0, 5.0)
            ]
        );
        assert_eq!(revs(&e.conn, "a"), ["edit", "class_merge"]);
        assert_eq!(revs(&e.conn, "b"), ["edit"]);
        assert_eq!(image_classes(&e.conn, "a"), [person]);
        assert!(change_no(&e.conn) > before);
        let counts: Vec<_> = classes(&e.conn, &e.ds)
            .unwrap()
            .into_iter()
            .map(|c| (c.name, c.image_count))
            .collect();
        assert_eq!(counts, [("person".into(), 2)]);
    }

    #[test]
    fn lists_show_label_state_and_classes() {
        let mut e = env();
        let person = create_class(&e.conn, &e.ds, "person").unwrap().id;
        save(
            &mut e.conn,
            "a",
            None,
            &[
                bx(&e.cls, 0.0, 0.0, 5.0, 5.0),
                bx(&person, 0.0, 0.0, 5.0, 5.0),
            ],
            false,
        )
        .unwrap();
        set_negative(&mut e.conn, &e.ds, &["b".into()], true).unwrap();
        dataset::create(&e.conn, "empty").unwrap();
        let ds = &dataset::list(&e.conn).unwrap();
        assert_eq!(
            [ds[0].image_count, ds[0].labeled_count, ds[0].negative_count],
            [3, 1, 1]
        );
        assert_eq!([ds[1].image_count, ds[1].labeled_count], [0, 0]);
        let imgs = dataset::images(&e.conn, &e.ds, "").unwrap();
        let mut a = imgs[0].class_ids.clone();
        a.sort();
        let mut want = vec![e.cls.clone(), person];
        want.sort();
        assert_eq!(a, want);
        assert_eq!(imgs[1].label_state, "negative");
        assert!(imgs[1].class_ids.is_empty());
        assert_eq!([imgs[0].shape_count, imgs[1].shape_count], [2, 0]);
    }

    #[test]
    fn import_targets_and_labels() {
        let e = env();
        let other_ds = dataset::create(&e.conn, "o").unwrap().id;
        let foreign = create_class(&e.conn, &other_ds, "x").unwrap().id;
        let targets = [
            ClassTarget::Existing {
                class_id: e.cls.clone(),
            },
            ClassTarget::New {
                name: "bike".into(),
            },
            ClassTarget::New {
                name: " bike ".into(),
            },
        ];
        let ids = resolve_targets(&e.conn, &e.ds, &targets).unwrap();
        assert_eq!(ids[0], e.cls);
        assert_eq!(ids[1], ids[2]);
        assert_eq!(classes(&e.conn, &e.ds).unwrap().len(), 2);
        let bad_targets = [ClassTarget::Existing { class_id: foreign }];
        assert!(resolve_targets(&e.conn, &e.ds, &bad_targets).is_err());
        let dup = [ClassTarget::New { name: "car".into() }];
        assert!(resolve_targets(&e.conn, &e.ds, &dup).is_err());

        crate::domain::dataset::repository::insert_import(&e.conn, "imp", &e.ds, "/f").unwrap();
        import_labels(
            &e.conn,
            "a",
            (&[bx(&ids[1], 0.0, 0.0, 5.0, 5.0)], false),
            "imp",
            true,
        )
        .unwrap();
        import_labels(&e.conn, "b", (&[], true), "imp", false).unwrap();
        // "Take as reviewed data" on for a, off for b (ADR-011 decision 1).
        assert_eq!(
            (reviewed(&e.conn, "a"), reviewed(&e.conn, "b")),
            (true, false)
        );
        assert_eq!(revs(&e.conn, "a"), ["import"]);
        assert_eq!(state(&e.conn, "a"), "labeled");
        assert_eq!(state(&e.conn, "b"), "negative");
        let from: String = e
            .conn
            .query_row(
                "SELECT import_id FROM label_revisions WHERE image_id = 'a'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(from, "imp");
    }

    #[test]
    fn judges_imported_against_current_labels() {
        let lab = |negative, shapes: Vec<Shape>| Labels {
            rev: Some(1),
            negative,
            shapes,
        };
        let none = Labels {
            rev: None,
            negative: false,
            shapes: vec![],
        };
        let a = bx("c", 1.0, 2.0, 3.0, 4.0);
        let b = bx("d", 5.0, 5.0, 1.0, 1.0);
        let near = bx("c", 1.004, 2.0, 3.0, 4.0);
        let two = vec![a.clone(), b.clone()];
        assert_eq!(judge(&none, None), Judged::Unchanged);
        assert_eq!(judge(&lab(false, two.clone()), None), Judged::Unchanged);
        assert_eq!(judge(&none, Some((&two, false))), Judged::Attach);
        assert_eq!(judge(&none, Some((&[], true))), Judged::Attach);
        assert_eq!(
            judge(&lab(false, vec![]), Some((&[], true))),
            Judged::Attach
        );
        assert_eq!(
            judge(&lab(false, two.clone()), Some((&[b.clone(), near], false))),
            Judged::Unchanged
        );
        assert_eq!(
            judge(
                &lab(false, two.clone()),
                Some((std::slice::from_ref(&a), false))
            ),
            Judged::Differ
        );
        assert_eq!(
            judge(&lab(true, vec![]), Some((std::slice::from_ref(&a), false))),
            Judged::Differ
        );
        assert_eq!(
            judge(&lab(true, vec![]), Some((&[], true))),
            Judged::Unchanged
        );
        assert_eq!(judge(&lab(false, two), Some((&[], true))), Judged::Differ);
    }

    #[test]
    fn shape_wire_shape() {
        let s: Shape = serde_json::from_value(serde_json::json!(
            {"classId": "c", "kind": "box", "x": 1, "y": 2, "w": 3, "h": 4}
        ))
        .unwrap();
        assert_eq!(s, bx("c", 1.0, 2.0, 3.0, 4.0));
        assert_eq!(serde_json::to_value(&s).unwrap()["kind"], "box");
    }

    #[test]
    fn auto_boxes_write_unreviewed_and_add_keeps_human_boxes() {
        let mut e = env();
        let car = |x: f64| bx(&e.cls, x, 0.0, 10.0, 10.0);
        // a: unlabeled -> auto revision, unreviewed.
        assert_eq!(
            write_auto(&e.conn, "a", None, vec![car(0.0)], false).unwrap(),
            AutoWrite::Written
        );
        assert_eq!(revs(&e.conn, "a"), ["auto"]);
        assert!(!reviewed(&e.conn, "a"));
        // Same base again: stale (a line read twice never writes twice).
        assert_eq!(
            write_auto(&e.conn, "a", None, vec![car(0.0)], false).unwrap(),
            AutoWrite::Stale
        );
        // b: no boxes on an image without boxes -> nothing written, not negative.
        assert_eq!(
            write_auto(&e.conn, "b", None, vec![], false).unwrap(),
            AutoWrite::Unchanged
        );
        assert_eq!(state(&e.conn, "b"), "none");
        // c: a person's box; Add keeps it, drops the overlapping one, adds the far one.
        let rev = save(&mut e.conn, "c", None, &[car(0.0)], false).unwrap();
        let out = bx(&e.cls, 95.0, 45.0, 10.0, 10.0); // outside the 100x50 image
        let w = write_auto(
            &e.conn,
            "c",
            Some(rev),
            vec![car(1.0), car(50.0), out],
            true,
        )
        .unwrap();
        assert_eq!(w, AutoWrite::Written);
        let l = get(&e.conn, "c").unwrap();
        assert_eq!(l.shapes, vec![car(0.0), car(50.0)]);
        assert!(!reviewed(&e.conn, "c"));
        // Nothing new to add -> unchanged.
        let w = write_auto(&e.conn, "c", l.rev, vec![car(0.5)], true).unwrap();
        assert_eq!(w, AutoWrite::Unchanged);
        // A negative image is never given boxes by Add.
        set_negative(&mut e.conn, &e.ds, &["b".into()], true).unwrap();
        let rb = get(&e.conn, "b").unwrap().rev;
        assert_eq!(
            write_auto(&e.conn, "b", rb, vec![car(0.0)], true).unwrap(),
            AutoWrite::Unchanged
        );
    }
}
