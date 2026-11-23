//! SQL for training runs and models.

use super::model::{Epoch, Model, Run, RunState};
use crate::shared::error::AppResult;
use rusqlite::{Connection, OptionalExtension, Row, params};

pub struct NewRow<'a> {
    pub id: &'a str,
    pub set_id: &'a str,
    pub start_weights: &'a str,
    pub epochs: u32,
    pub imgsz: u32,
    pub batch: i32,
    pub seed: u32,
    pub device: &'a str,
    pub variant: &'a str,
    pub lock_sha256: &'a str,
    pub classes: &'a str,
    pub created_at: i64,
}

pub fn insert(conn: &Connection, r: &NewRow) -> AppResult<()> {
    conn.execute(
        "INSERT INTO training_runs (id, set_id, start_weights, epochs, imgsz, batch, seed, device,
           variant, lock_sha256, classes, state, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'running', ?12)",
        params![
            r.id,
            r.set_id,
            r.start_weights,
            r.epochs,
            r.imgsz,
            r.batch,
            r.seed,
            r.device,
            r.variant,
            r.lock_sha256,
            r.classes,
            r.created_at
        ],
    )?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM training_runs WHERE id = ?1", [id])?;
    Ok(())
}

const RUN_COLS: &str = "id, set_id, start_weights, epochs, imgsz, batch, seed, device, ultralytics,
    state, stopped_at_epoch, checkpoint_epoch, epochs_done, cleaned, fail_code, fail_reason,
    created_at, ended_at";

fn run_row(r: &Row) -> rusqlite::Result<Run> {
    Ok(Run {
        id: r.get(0)?,
        set_id: r.get(1)?,
        start_weights: r.get(2)?,
        epochs: r.get(3)?,
        imgsz: r.get(4)?,
        batch: r.get(5)?,
        seed: r.get(6)?,
        device: r.get(7)?,
        ultralytics: r.get(8)?,
        state: RunState::parse(&r.get::<_, String>(9)?),
        stopped_at_epoch: r.get(10)?,
        checkpoint_epoch: r.get(11)?,
        epochs_done: r.get(12)?,
        cleaned: r.get(13)?,
        fail_code: r.get(14)?,
        fail_reason: r.get(15)?,
        created_at: r.get(16)?,
        ended_at: r.get(17)?,
    })
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Option<Run>> {
    Ok(conn
        .query_row(
            &format!("SELECT {RUN_COLS} FROM training_runs WHERE id = ?1"),
            [id],
            run_row,
        )
        .optional()?)
}

pub fn list(conn: &Connection) -> AppResult<Vec<Run>> {
    let mut st = conn.prepare(&format!(
        "SELECT {RUN_COLS} FROM training_runs ORDER BY created_at DESC, rowid DESC"
    ))?;
    Ok(st.query_map([], run_row)?.collect::<Result<_, _>>()?)
}

pub fn set_ultralytics(conn: &Connection, id: &str, version: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE training_runs SET ultralytics = ?2 WHERE id = ?1",
        params![id, version],
    )?;
    Ok(())
}

pub fn set_checkpoint_epoch(conn: &Connection, id: &str, epoch: u32) -> AppResult<()> {
    conn.execute(
        "UPDATE training_runs SET checkpoint_epoch = ?2, epochs_done = MAX(epochs_done, ?2) WHERE id = ?1",
        params![id, epoch],
    )?;
    Ok(())
}

pub struct End<'a> {
    pub state: RunState,
    pub stopped_at_epoch: Option<u32>,
    pub epochs_done: Option<u32>,
    pub cleaned: bool,
    pub fail_code: Option<&'a str>,
    pub fail_reason: Option<&'a str>,
    pub args_yaml: Option<&'a str>,
    pub ended_at: i64,
}

pub fn finish(conn: &Connection, id: &str, e: &End) -> AppResult<()> {
    conn.execute(
        "UPDATE training_runs SET state = ?2, stopped_at_epoch = ?3,
           epochs_done = COALESCE(?4, epochs_done), cleaned = ?5, fail_code = ?6, fail_reason = ?7,
           args_yaml = COALESCE(?8, args_yaml), ended_at = ?9
         WHERE id = ?1",
        params![
            id,
            e.state.as_str(),
            e.stopped_at_epoch,
            e.epochs_done,
            e.cleaned,
            e.fail_code,
            e.fail_reason,
            e.args_yaml,
            e.ended_at
        ],
    )?;
    Ok(())
}

/// A resumed run is running again in the same record.
pub fn reopen(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE training_runs SET state = 'running', stopped_at_epoch = NULL, fail_code = NULL,
           fail_reason = NULL, ended_at = NULL
         WHERE id = ?1",
        [id],
    )?;
    Ok(())
}

/// Puts back what [`reopen`] changed when the job didn't start.
pub fn restore(conn: &Connection, r: &Run) -> AppResult<()> {
    conn.execute(
        "UPDATE training_runs SET state = ?2, stopped_at_epoch = ?3, fail_code = ?4, fail_reason = ?5,
           ended_at = ?6
         WHERE id = ?1",
        params![r.id, r.state.as_str(), r.stopped_at_epoch, r.fail_code, r.fail_reason, r.ended_at],
    )?;
    Ok(())
}

/// Runs left `running` by an app that died: "ended without a done message" (plan method 6).
pub fn recover(conn: &Connection, keep: Option<&str>, now: i64) -> AppResult<usize> {
    Ok(conn.execute(
        "UPDATE training_runs
         SET state = CASE WHEN checkpoint_epoch IS NULL THEN 'no_model' ELSE 'cut' END,
             cleaned = 0, ended_at = ?2
         WHERE state = 'running' AND id IS NOT ?1",
        params![keep, now],
    )?)
}

pub struct NewModel<'a> {
    pub id: &'a str,
    pub run_id: &'a str,
    pub kind: &'a str,
    pub file: &'a str,
    pub imgsz: u32,
    pub created_at: i64,
}

/// Classes and tile settings come from the run (ADR-004 decision 8: copied to the model).
pub fn insert_model(conn: &Connection, m: &NewModel) -> AppResult<()> {
    conn.execute(
        "INSERT INTO models (id, run_id, kind, file, classes, imgsz, task, tile_size, tile_stride,
           tile_rule, created_at)
         SELECT ?1, r.id, ?3, ?4, r.classes, ?5, 'detect', s.tile_size, s.tile_stride, s.tile_rule, ?6
         FROM training_runs r JOIN training_sets s ON s.id = r.set_id WHERE r.id = ?2",
        params![m.id, m.run_id, m.kind, m.file, m.imgsz, m.created_at],
    )?;
    Ok(())
}

const MODEL_COLS: &str = "id, run_id, kind, file, imgsz, task, tile_size, created_at";

fn model_row(r: &Row) -> rusqlite::Result<Model> {
    Ok(Model {
        id: r.get(0)?,
        run_id: r.get(1)?,
        kind: r.get(2)?,
        file: r.get(3)?,
        imgsz: r.get(4)?,
        task: r.get(5)?,
        tile_size: r.get(6)?,
        created_at: r.get(7)?,
    })
}

/// Models that can start training: detection only (D2).
pub fn detect_models(conn: &Connection) -> AppResult<Vec<Model>> {
    let mut st = conn.prepare(&format!(
        "SELECT {MODEL_COLS} FROM models WHERE task = 'detect' ORDER BY created_at DESC, rowid DESC"
    ))?;
    Ok(st.query_map([], model_row)?.collect::<Result<_, _>>()?)
}

/// A detection model and whether the run that made it scrubbed its files.
pub fn detect_model(conn: &Connection, id: &str) -> AppResult<Option<(Model, bool)>> {
    Ok(conn
        .query_row(
            &format!(
                "SELECT {}, r.cleaned FROM models m JOIN training_runs r ON r.id = m.run_id
                 WHERE m.id = ?1 AND m.task = 'detect'",
                MODEL_COLS
                    .split(", ")
                    .map(|c| format!("m.{c}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
            [id],
            |r| Ok((model_row(r)?, r.get(8)?)),
        )
        .optional()?)
}

/// How many train images of the run's training set are in `set_id`'s val (ADR-004 decision 14).
pub fn val_mixed(conn: &Connection, run_id: &str, set_id: &str) -> AppResult<u32> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM training_set_images v
         JOIN training_set_images t ON t.image_id = v.image_id AND t.split = 'train'
         JOIN training_runs r ON r.set_id = t.set_id
         WHERE r.id = ?1 AND v.set_id = ?2 AND v.split = 'val'",
        params![run_id, set_id],
        |r| r.get(0),
    )?)
}

pub fn put_epoch(conn: &Connection, run_id: &str, epoch: u32, metrics: &str) -> AppResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO run_epochs (run_id, epoch, metrics) VALUES (?1, ?2, ?3)",
        params![run_id, epoch, metrics],
    )?;
    Ok(())
}

/// A run's finished epochs, in order.
pub fn epochs(conn: &Connection, run_id: &str) -> AppResult<Vec<Epoch>> {
    let mut st =
        conn.prepare("SELECT epoch, metrics FROM run_epochs WHERE run_id = ?1 ORDER BY epoch")?;
    let rows = st.query_map([run_id], |r| {
        Ok((r.get::<_, u32>(0)?, r.get::<_, String>(1)?))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (epoch, metrics) = row?;
        out.push(Epoch {
            epoch,
            metrics: serde_json::from_str(&metrics).unwrap_or_default(),
        });
    }
    Ok(out)
}
