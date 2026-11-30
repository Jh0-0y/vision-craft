//! SQL for training runs and models.

use super::model::{Epoch, Model, Run, RunState};
use crate::shared::error::{AppError, AppResult};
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
    /// JSON object, or `None` when no advanced setting changed.
    pub advanced: Option<&'a str>,
    pub created_at: i64,
}

pub fn insert(conn: &Connection, r: &NewRow) -> AppResult<()> {
    conn.execute(
        "INSERT INTO training_runs (id, set_id, start_weights, epochs, imgsz, batch, seed, device,
           variant, lock_sha256, classes, state, created_at, advanced)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'running', ?12, ?13)",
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
            r.created_at,
            r.advanced
        ],
    )?;
    Ok(())
}

/// Kept once the start message is known (the run's row is in before it).
pub fn set_command(conn: &Connection, id: &str, command: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE training_runs SET command = ?2 WHERE id = ?1",
        params![id, command],
    )?;
    Ok(())
}

pub fn command(conn: &Connection, id: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT command FROM training_runs WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .flatten())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM training_runs WHERE id = ?1", [id])?;
    Ok(())
}

const RUN_COLS: &str = "id, set_id, start_weights, epochs, imgsz, batch, seed, device, ultralytics,
    state, stopped_at_epoch, checkpoint_epoch, epochs_done, cleaned, fail_code, fail_reason,
    created_at, ended_at, advanced,
    (SELECT json_extract(e.metrics, '$.\"mAP50-95\"') FROM run_epochs e
      WHERE e.run_id = training_runs.id AND json_extract(e.metrics, '$.mAP50') IS NOT NULL
      ORDER BY 0.1 * json_extract(e.metrics, '$.mAP50')
             + 0.9 * COALESCE(json_extract(e.metrics, '$.\"mAP50-95\"'), 0) DESC, e.epoch DESC
      LIMIT 1),
    peak_mem_bytes, CASE WHEN gpu_samples > 0 THEN gpu_pct_sum / gpu_samples END,
    (SELECT COUNT(*) FROM training_runs o
      WHERE (o.created_at, o.id) <= (training_runs.created_at, training_runs.id)),
    mem_total_bytes";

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
        advanced: r
            .get::<_, Option<String>>(18)?
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default(),
        best_map: r.get(19)?,
        has_best: false,
        peak_mem_bytes: r.get(20)?,
        avg_gpu_pct: r.get(21)?,
        no: r.get(22)?,
        mem_total_bytes: r.get(23)?,
        bytes: 0,
    })
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Option<Run>> {
    Ok(conn
        .query_row(
            &format!("SELECT {RUN_COLS} FROM training_runs WHERE id = ?1 AND deleted_at IS NULL"),
            [id],
            run_row,
        )
        .optional()?)
}

pub fn list(conn: &Connection) -> AppResult<Vec<Run>> {
    let mut st = conn.prepare(&format!(
        "SELECT {RUN_COLS} FROM training_runs WHERE deleted_at IS NULL
         ORDER BY created_at DESC, rowid DESC"
    ))?;
    Ok(st.query_map([], run_row)?.collect::<Result<_, _>>()?)
}

/// Adds one stretch of a run's resource samples (H16): the peak is the larger one, the GPU
/// average takes the new samples in. `peak` is `None` when memory was never read. `mem_total`
/// is the machine's memory in this stretch; it is kept from the stretch the peak came from (H27).
pub fn add_usage(
    conn: &Connection,
    id: &str,
    peak: Option<u64>,
    gpu_sum: f64,
    gpu_samples: u32,
    mem_total: Option<u64>,
) -> AppResult<()> {
    // SET reads the old row, so the total is decided against the old peak.
    conn.execute(
        "UPDATE training_runs SET
           mem_total_bytes = CASE WHEN ?2 > COALESCE(peak_mem_bytes, -1)
                                  THEN COALESCE(?5, mem_total_bytes)
                                  ELSE COALESCE(mem_total_bytes, ?5) END,
           peak_mem_bytes = CASE WHEN ?2 IS NULL THEN peak_mem_bytes
                                 ELSE MAX(COALESCE(peak_mem_bytes, 0), ?2) END,
           gpu_pct_sum = gpu_pct_sum + ?3, gpu_samples = gpu_samples + ?4
         WHERE id = ?1",
        params![
            id,
            peak.map(|p| p as i64),
            gpu_sum,
            gpu_samples,
            mem_total.map(|t| t as i64)
        ],
    )?;
    Ok(())
}

/// A run's usage so far as [`add_usage`] keeps it: peak, GPU sum, GPU samples.
pub fn usage(conn: &Connection, id: &str) -> AppResult<(Option<u64>, f64, u32)> {
    Ok(conn
        .query_row(
            "SELECT peak_mem_bytes, gpu_pct_sum, gpu_samples FROM training_runs WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, Option<i64>>(0)?.map(|p| p as u64),
                    r.get(1)?,
                    r.get(2)?,
                ))
            },
        )
        .optional()?
        .unwrap_or_default())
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
        "INSERT INTO models (id, run_id, source, kind, file, classes, imgsz, task, tile_size,
           tile_stride, tile_rule, created_at)
         SELECT ?1, r.id, 'run', ?3, ?4, r.classes, ?5, 'detect', s.tile_size, s.tile_stride, s.tile_rule, ?6
         FROM training_runs r JOIN training_sets s ON s.id = r.set_id WHERE r.id = ?2",
        params![m.id, m.run_id, m.kind, m.file, m.imgsz, m.created_at],
    )?;
    Ok(())
}

const MODEL_COLS: &str = "m.id, m.run_id, r.set_id, m.source, m.kind, m.file, m.classes, m.imgsz,
    m.task, m.tile_size, m.tile_stride, m.original_name, m.ultralytics, m.created_at,
    COALESCE(m.cleaned, r.cleaned, 0), m.name";
const MODEL_FROM: &str = "models m LEFT JOIN training_runs r ON r.id = m.run_id";

/// Class names by number from a `classes` column (training set or imported shape).
pub fn class_names(json: &str) -> Vec<String> {
    #[derive(serde::Deserialize)]
    struct C {
        no: u32,
        name: String,
    }
    let mut cs: Vec<C> = serde_json::from_str(json).unwrap_or_default();
    cs.sort_by_key(|c| c.no);
    cs.into_iter().map(|c| c.name).collect()
}

/// A stopped or cut run's `best.pt` as a model for inference (`run:<id>`, H9): no model row
/// until the run is done, so its fields come from the run and its set.
pub fn partial_model(conn: &Connection, run_id: &str) -> AppResult<Option<(Model, bool)>> {
    Ok(conn
        .query_row(
            "SELECT 'run:' || r.id, r.id, r.set_id, 'run', 'best',
                    'runs/' || r.id || '/weights/best.pt', r.classes, r.imgsz, 'detect',
                    s.tile_size, s.tile_stride, NULL, r.ultralytics, r.created_at, r.cleaned, NULL
             FROM training_runs r LEFT JOIN training_sets s ON s.id = r.set_id
             WHERE r.id = ?1 AND r.state IN ('stopped', 'cut') AND r.deleted_at IS NULL",
            [run_id],
            model_row,
        )
        .optional()?)
}

fn model_row(r: &Row) -> rusqlite::Result<(Model, bool)> {
    Ok((
        Model {
            id: r.get(0)?,
            run_id: r.get(1)?,
            set_id: r.get(2)?,
            source: r.get(3)?,
            kind: r.get(4)?,
            file: r.get(5)?,
            classes: class_names(&r.get::<_, String>(6)?),
            imgsz: r.get(7)?,
            task: r.get(8)?,
            tile_size: r.get(9)?,
            tile_stride: r.get(10)?,
            original_name: r.get(11)?,
            ultralytics: r.get(12)?,
            created_at: r.get(13)?,
            name: r.get(15)?,
            bytes: None,
        },
        r.get(14)?,
    ))
}

/// Detection models: start weights (D2) and what validation and inference use.
pub fn detect_models(conn: &Connection) -> AppResult<Vec<Model>> {
    let mut st = conn.prepare(&format!(
        "SELECT {MODEL_COLS} FROM {MODEL_FROM} WHERE m.task = 'detect' AND m.deleted_at IS NULL
         ORDER BY m.created_at DESC, m.rowid DESC"
    ))?;
    Ok(st
        .query_map([], model_row)?
        .map(|r| r.map(|(m, _)| m))
        .collect::<Result<_, _>>()?)
}

/// A detection model and whether its file was scrubbed (the run's flag, or the imported model's).
pub fn detect_model(conn: &Connection, id: &str) -> AppResult<Option<(Model, bool)>> {
    Ok(conn
        .query_row(
            &format!(
                "SELECT {MODEL_COLS} FROM {MODEL_FROM} WHERE m.id = ?1 AND m.task = 'detect'
                 AND m.deleted_at IS NULL"
            ),
            [id],
            model_row,
        )
        .optional()?)
}

/// UI-54 Rename / UI-55 Name. The screen keeps names unique among what it shows.
pub fn set_model_name(conn: &Connection, id: &str, name: &str) -> AppResult<()> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(AppError::InvalidInput("model name".into()));
    }
    let taken: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM models WHERE name = ?1 AND id <> ?2 AND deleted_at IS NULL)",
        params![name, id],
        |r| r.get(0),
    )?;
    if taken {
        return Err(AppError::InvalidInput("model name taken".into()));
    }
    let n = conn.execute(
        "UPDATE models SET name = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![name, id],
    )?;
    if n == 0 {
        return Err(AppError::ModelMissing);
    }
    Ok(())
}

/// UI-56: a run's model is its best and last together; an imported model is itself.
/// Marks them deleted and returns their workspace-relative files (the caller removes them).
pub fn delete_model(conn: &Connection, id: &str, now: i64) -> AppResult<Vec<String>> {
    let tx = conn.unchecked_transaction()?;
    let run_id: Option<Option<String>> = tx
        .query_row(
            "SELECT run_id FROM models WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(run_id) = run_id else {
        return Err(AppError::ModelMissing);
    };
    let files: Vec<String> = tx
        .prepare(
            "SELECT file FROM models WHERE deleted_at IS NULL
               AND (id = ?1 OR (?2 IS NOT NULL AND run_id = ?2))",
        )?
        .query_map(params![id, run_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    tx.execute(
        "UPDATE models SET deleted_at = ?3 WHERE deleted_at IS NULL
           AND (id = ?1 OR (?2 IS NOT NULL AND run_id = ?2))",
        params![id, run_id, now],
    )?;
    tx.commit()?;
    Ok(files)
}

/// H26: a run's models, their scores and its epochs go; the run row stays as `deleted_at`.
pub fn delete_run(tx: &Connection, id: &str, now: i64) -> AppResult<()> {
    tx.execute(
        "DELETE FROM val_scores WHERE model_id IN (SELECT id FROM models WHERE run_id = ?1)",
        [id],
    )?;
    tx.execute("DELETE FROM models WHERE run_id = ?1", [id])?;
    tx.execute("DELETE FROM run_epochs WHERE run_id = ?1", [id])?;
    tx.execute(
        "UPDATE training_runs SET deleted_at = ?2 WHERE id = ?1",
        params![id, now],
    )?;
    Ok(())
}

pub struct Imported<'a> {
    pub id: &'a str,
    pub file: &'a str,
    pub names: &'a [String],
    pub imgsz: u32,
    pub original_name: &'a str,
    pub ultralytics: Option<&'a str>,
    pub created_at: i64,
}

/// An imported model passed `inspect-model`; it is unscrubbed until a job says otherwise.
pub fn insert_imported(conn: &Connection, m: &Imported) -> AppResult<()> {
    let classes: Vec<_> = m
        .names
        .iter()
        .enumerate()
        .map(|(no, name)| serde_json::json!({ "no": no, "name": name }))
        .collect();
    conn.execute(
        "INSERT INTO models (id, run_id, source, kind, file, classes, imgsz, task, original_name,
           cleaned, ultralytics, created_at)
         VALUES (?1, NULL, 'imported', 'imported', ?2, ?3, ?4, 'detect', ?5, 0, ?6, ?7)",
        params![
            m.id,
            m.file,
            serde_json::to_string(&classes).expect("plain data"),
            m.imgsz,
            m.original_name,
            m.ultralytics,
            m.created_at
        ],
    )?;
    Ok(())
}

/// A job scrubbed an imported model's file (`done.result.cleaned`); a run's model keeps its run's flag.
pub fn set_model_cleaned(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE models SET cleaned = 1 WHERE id = ?1 AND source = 'imported'",
        [id],
    )?;
    Ok(())
}

/// A run that finished with a result opened its start weights, which scrubs an imported model's
/// file; later jobs then skip that step.
pub fn set_start_cleaned(conn: &Connection, run_id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE models SET cleaned = 1 WHERE source = 'imported'
           AND 'model:' || id = (SELECT start_weights FROM training_runs WHERE id = ?1)",
        [run_id],
    )?;
    Ok(())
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
        let mut metrics: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&metrics).unwrap_or_default();
        let per_class = metrics.remove("per_class");
        out.push(Epoch {
            epoch,
            metrics,
            per_class,
        });
    }
    Ok(out)
}
