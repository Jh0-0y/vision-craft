//! ADR-012: a project (workspace) uses one dataset. The DB keeps every dataset; the one in use is
//! remembered in the `workspace` table and the others are only hidden, never deleted (decision 4).

use super::Dataset;
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;

const KEY: &str = "dataset_id";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Active {
    Ready {
        dataset: Dataset,
    },
    /// An older workspace with data in more than one dataset: the person picks one.
    Choose {
        candidates: Vec<Dataset>,
    },
}

/// The dataset in use, settling it on first open: the remembered one; else the only one with
/// data; else the oldest; else a new one named `default_name`. Two or more with data → `Choose`.
pub fn resolve(conn: &Connection, default_name: &str) -> AppResult<Active> {
    let all = super::list(conn)?;
    if let Some(id) = stored(conn)?
        && let Some(d) = all.iter().find(|d| d.id == id)
    {
        return Ok(Active::Ready { dataset: d.clone() });
    }
    let mut with_data = Vec::new();
    for d in &all {
        if has_data(conn, &d.id)? {
            with_data.push(d.clone());
        }
    }
    let dataset = match (with_data.len(), all.first()) {
        (0, Some(oldest)) => oldest.clone(),
        (0, None) => super::create(conn, &name_from(default_name))?,
        (1, _) => with_data.remove(0),
        _ => {
            return Ok(Active::Choose {
                candidates: with_data,
            });
        }
    };
    store(conn, &dataset.id)?;
    Ok(Active::Ready { dataset })
}

/// The person's pick among `Choose` candidates. Refused once a dataset is in use.
pub fn choose(conn: &Connection, id: &str) -> AppResult<Dataset> {
    if stored(conn)?.is_some_and(|s| super::exists(conn, &s).unwrap_or(false)) {
        return Err(AppError::InvalidInput(
            "the project already uses a dataset".into(),
        ));
    }
    switch(conn, id)
}

/// Datasets with data the project keeps hidden (Settings › Project "Hidden Data", UI-62).
pub fn hidden(conn: &Connection) -> AppResult<Vec<Dataset>> {
    let current = stored(conn)?;
    let mut out = Vec::new();
    for d in super::list(conn)? {
        if current.as_deref() != Some(d.id.as_str()) && has_data(conn, &d.id)? {
            out.push(d);
        }
    }
    Ok(out)
}

/// Switch Data…: use another of the project's datasets from now on. The old one stays hidden.
pub fn switch(conn: &Connection, id: &str) -> AppResult<Dataset> {
    let Some(d) = super::list(conn)?.into_iter().find(|d| d.id == id) else {
        return Err(AppError::InvalidInput(format!("unknown dataset: {id}")));
    };
    store(conn, &d.id)?;
    Ok(d)
}

/// The only way the screen may make a dataset: in a project that has none (decision 3).
pub fn create_first(conn: &Connection, name: &str) -> AppResult<Dataset> {
    if !super::list(conn)?.is_empty() {
        return Err(AppError::InvalidInput("a project holds one dataset".into()));
    }
    let d = super::create(conn, name)?;
    store(conn, &d.id)?;
    Ok(d)
}

/// Images count as data even when hidden: hiding is undoable, so the dataset is not empty.
fn has_data(conn: &Connection, id: &str) -> AppResult<bool> {
    Ok(conn
        .prepare_cached("SELECT 1 FROM images WHERE dataset_id = ?1")?
        .exists([id])?)
}

fn stored(conn: &Connection) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM workspace WHERE key = ?1", [KEY], |r| {
            r.get(0)
        })
        .optional()?)
}

fn store(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO workspace (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [KEY, id],
    )?;
    Ok(())
}

/// The folder name, cut to a valid dataset name.
fn name_from(folder: &str) -> String {
    let name: String = folder.trim().chars().take(super::MAX_NAME_CHARS).collect();
    if name.trim().is_empty() {
        "Data".into()
    } else {
        name
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared::db;

    fn ws_db() -> Connection {
        db::open_in_memory_with(db::WORKSPACE).unwrap()
    }

    fn add_image(conn: &Connection, id: &str, ds: &str, hidden: bool) {
        conn.execute(
            "INSERT INTO images (id, dataset_id, file, original_name, format, width, height,
                                 bytes, imported_at, source, hidden_at)
             VALUES (?1, ?2, 'f', 'n', 'png', 10, 10, 1, 0, 'files', ?3)",
            rusqlite::params![id, ds, hidden.then_some(1)],
        )
        .unwrap();
    }

    fn ready(a: Active) -> Dataset {
        match a {
            Active::Ready { dataset } => dataset,
            other => panic!("not ready: {other:?}"),
        }
    }

    fn count(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM datasets", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn new_workspace_gets_one_dataset_named_after_folder() {
        let conn = ws_db();
        let d = ready(resolve(&conn, "Parts").unwrap());
        assert_eq!(d.name, "Parts");
        assert_eq!(ready(resolve(&conn, "Other").unwrap()).id, d.id);
        assert_eq!(count(&conn), 1);
        assert_eq!(ready(resolve(&conn, "  ").unwrap()).id, d.id);
        assert_eq!(name_from(" "), "Data");
        assert_eq!(name_from(&"x".repeat(150)).chars().count(), 100);
    }

    #[test]
    fn only_dataset_with_data_wins_and_others_stay() {
        let conn = ws_db();
        let empty = super::super::create(&conn, "old").unwrap();
        let full = super::super::create(&conn, "cars").unwrap();
        add_image(&conn, "a", &full.id, false);
        assert_eq!(ready(resolve(&conn, "ws").unwrap()).id, full.id);
        // The empty one is hidden from the screen, not deleted.
        assert!(super::super::exists(&conn, &empty.id).unwrap());
        assert_eq!(count(&conn), 2);
    }

    #[test]
    fn second_dataset_is_refused() {
        let conn = ws_db();
        let d = create_first(&conn, "first").unwrap();
        assert!(create_first(&conn, "second").is_err());
        assert_eq!(count(&conn), 1);
        assert_eq!(ready(resolve(&conn, "ws").unwrap()).id, d.id);
    }

    #[test]
    fn no_data_anywhere_takes_the_oldest() {
        let conn = ws_db();
        let a = super::super::create(&conn, "a").unwrap();
        super::super::create(&conn, "b").unwrap();
        assert_eq!(ready(resolve(&conn, "ws").unwrap()).id, a.id);
    }

    #[test]
    fn two_with_data_ask_then_keep_the_choice() {
        let conn = ws_db();
        let a = super::super::create(&conn, "a").unwrap();
        let b = super::super::create(&conn, "b").unwrap();
        add_image(&conn, "1", &a.id, false);
        // Hidden images still count as data.
        add_image(&conn, "2", &b.id, true);
        let Active::Choose { candidates } = resolve(&conn, "ws").unwrap() else {
            panic!("expected a choice");
        };
        let ids: Vec<_> = candidates.iter().map(|d| d.id.as_str()).collect();
        assert_eq!(ids, [a.id.as_str(), b.id.as_str()]);
        assert!(choose(&conn, "nope").is_err());
        assert_eq!(choose(&conn, &b.id).unwrap().id, b.id);
        assert_eq!(ready(resolve(&conn, "ws").unwrap()).id, b.id);
        // Once chosen, the other one can't be swapped in, and nothing was deleted.
        assert!(choose(&conn, &a.id).is_err());
        assert_eq!(count(&conn), 2);
        let images: i64 = conn
            .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .unwrap();
        assert_eq!(images, 2);
    }

    #[test]
    fn switch_data_swaps_the_hidden_one_in() {
        let conn = ws_db();
        let a = super::super::create(&conn, "a").unwrap();
        let b = super::super::create(&conn, "b").unwrap();
        super::super::create(&conn, "empty").unwrap();
        add_image(&conn, "1", &a.id, false);
        add_image(&conn, "2", &b.id, false);
        choose(&conn, &a.id).unwrap();
        // Only datasets with data count as hidden data; the one in use is not hidden.
        let ids = |v: Vec<Dataset>| v.into_iter().map(|d| d.id).collect::<Vec<_>>();
        assert_eq!(ids(hidden(&conn).unwrap()), [b.id.as_str()]);
        assert!(switch(&conn, "nope").is_err());
        switch(&conn, &b.id).unwrap();
        assert_eq!(ready(resolve(&conn, "ws").unwrap()).id, b.id);
        assert_eq!(ids(hidden(&conn).unwrap()), [a.id.as_str()]);
        assert_eq!(count(&conn), 3);
    }

    /// `VC_WS_COPY=<copy of a real workspace> cargo test real_workspace_copy -- --ignored`:
    /// opens it like the app and checks nothing disappears.
    #[test]
    #[ignore]
    fn real_workspace_copy() {
        let dir = std::path::PathBuf::from(std::env::var("VC_WS_COPY").unwrap());
        let ws = crate::domain::workspace::open_existing(&dir).unwrap();
        let conn = ws.conn.lock().unwrap();
        let before = (count(&conn), images(&conn));
        let a = resolve(&conn, "copy").unwrap();
        println!("{a:#?}");
        assert_eq!((count(&conn), images(&conn)), before);
    }

    fn images(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn ready_wire_shape() {
        let conn = ws_db();
        let v = serde_json::to_value(resolve(&conn, "p").unwrap()).unwrap();
        assert_eq!(v["kind"], "ready");
        assert_eq!(v["dataset"]["name"], "p");
    }
}
