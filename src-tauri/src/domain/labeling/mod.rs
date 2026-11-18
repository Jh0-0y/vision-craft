//! Labeling domain: classes and per-image label revisions.
//!
//! Every save adds a revision; nothing is edited in place. A revision is either negative
//! (nothing to find, no shapes) or a list of shapes (none means "not labeled yet").

pub mod commands;
mod model;
mod repository;

pub use model::{Class, Geom, LabelState, Labels, NegativeResult, Shape};

use crate::domain::dataset::{self, new_id, now_ms};
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use std::collections::HashSet;

const MAX_SHAPES: usize = 5_000;
const MAX_CLASS_NAME_CHARS: usize = 100;

pub const REASON_EDIT: &str = "edit";
pub const REASON_NEGATIVE: &str = "negative";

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

/// Saves a new revision unless the labels moved on since `base_rev` was read.
/// Returns the new revision number.
pub fn save(
    conn: &mut Connection,
    image_id: &str,
    base_rev: Option<i64>,
    shapes: &[Shape],
    negative: bool,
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
    let rev = write_revision(&tx, image_id, &img, shapes, negative, REASON_EDIT)?;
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

/// Adds the next revision and makes it current. Callers check the input and own the
/// transaction.
fn write_revision(
    conn: &Connection,
    image_id: &str,
    img: &repository::ImageRow,
    shapes: &[Shape],
    negative: bool,
    reason: &str,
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
    repository::set_current(conn, image_id, rev, state, &classes)?;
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
        write_revision(&tx, id, &img, &[], negative, REASON_NEGATIVE)?;
        res.changed += 1;
    }
    tx.commit()?;
    Ok(res)
}

pub fn classes(conn: &Connection, dataset_id: &str) -> AppResult<Vec<Class>> {
    repository::list_classes(conn, dataset_id)
}

pub fn create_class(conn: &Connection, dataset_id: &str, name: &str) -> AppResult<Class> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_CLASS_NAME_CHARS {
        return Err(bad(format!(
            "class name must be 1-{MAX_CLASS_NAME_CHARS} characters"
        )));
    }
    if !dataset::exists(conn, dataset_id)? {
        return Err(bad(format!("unknown dataset: {dataset_id}")));
    }
    if repository::class_name_taken(conn, dataset_id, name)? {
        return Err(bad(format!("class name already used: {name}")));
    }
    let id = new_id();
    let color = repository::class_count(conn, dataset_id)?;
    repository::insert_class(conn, &id, dataset_id, name, color, now_ms())?;
    Ok(Class {
        id,
        name: name.to_owned(),
        color,
        image_count: 0,
    })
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
            &[bx(&person.id, 0.0, 0.0, 5.0, 5.0)],
            false,
        )
        .unwrap();
        let counts: Vec<_> = classes(&e.conn, &e.ds)
            .unwrap()
            .into_iter()
            .map(|c| (c.name, c.image_count))
            .collect();
        assert_eq!(counts, [("car".into(), 0), ("person".into(), 1)]);
        dataset::hide(&mut e.conn, &e.ds, &["a".into()]).unwrap();
        assert_eq!(classes(&e.conn, &e.ds).unwrap()[1].image_count, 0);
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
}
