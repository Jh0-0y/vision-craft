//! Thin Tauri adapters over autolabel.

use super::{Applier, Groups, ModelRef, NewAutolabel, Scope};
use crate::app::state::AppState;
use crate::domain::job::{Event, Runner, Status, commands as jobs};
use crate::domain::run::commands::{JOB_PROGRESS, JOB_STATUS};
use crate::domain::workspace::{self, commands::Busy, with_conn, with_conn_mut};
use crate::domain::{components, dataset, engine};
use crate::shared::copy_in::Scratch;
use crate::shared::error::{AppError, AppResult};
use serde::Serialize;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command]
pub fn get_autolabel_groups(
    state: State<AppState>,
    dataset_id: String,
    scope: Scope,
    image_ids: Vec<String>,
) -> AppResult<Groups> {
    with_conn(&state.workspace, |_, c| {
        super::groups(c, &dataset_id, scope, &image_ids)
    })
}

/// A model's class names by number (official weights: COCO).
#[tauri::command]
pub fn get_model_classes(state: State<AppState>, weights: ModelRef) -> AppResult<Vec<String>> {
    with_conn(&state.workspace, |ws, c| {
        super::model_classes(c, &ws.root, &weights)
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub id: String,
    pub total: usize,
}

/// Starts an `autolabel` job. Finished images are written as the worker writes each batch, so
/// the list changes while it runs; `job://progress` and `job://status` carry `autolabelId` and
/// the running `tally`. The final status follows the last write.
#[tauri::command]
pub fn start_autolabel(app: AppHandle, new: NewAutolabel) -> AppResult<Started> {
    let state = app.state::<AppState>();
    let engine = jobs::installed(&app)?;
    // Checked before "New Class" classes are made; the runner checks again at start.
    if app.state::<Runner>().busy() {
        return Err(AppError::JobBusy);
    }
    let paths = engine::commands::paths(&app)?;
    let catalog = components::catalog(&paths.resources)?;
    let pretrained = |file: &str| {
        catalog
            .iter()
            .find(|c| c.kind == components::Kind::Weight && c.filename == file)
            .map(|c| components::dest(&paths.data, c))
    };
    let id = dataset::new_id();
    let (root, p, made) = with_conn_mut(&state.workspace, |ws, c| {
        let tx = c.transaction()?;
        let before = super::class_ids(&tx, &new.dataset_id)?;
        let p = super::prepare(&tx, &ws.root, &new, &engine.device, &pretrained)?;
        let made: Vec<String> = p
            .names
            .values()
            .filter(|id| !before.contains(*id))
            .cloned()
            .collect();
        tx.commit()?;
        Ok((ws.root.clone(), p, made))
    })?;
    // Committed before the worker starts so the lock isn't held while it does; a start that
    // fails takes its "New Class" classes back (V3 review 2).
    let total = p.targets.len();
    let launched = launch(&app, &engine, &id, &root, p);
    let (dir, applier, ending) = match launched {
        Ok(l) => l,
        Err(e) => {
            if let Err(u) = with_conn(&state.workspace, |_, c| super::undo_new_classes(c, &made)) {
                log::warn!("autolabel {id}: new classes stay: {u}");
            }
            return Err(e);
        }
    };
    let busy = Busy::new();
    let al_id = id.clone();
    std::thread::spawn(move || {
        let _busy = busy;
        let (mut status, result) = ending.wait();
        let stopped =
            matches!(status, Status::Killed) || result.is_some_and(|r| r["stopped"] == true);
        let mut a = applier.lock().unwrap();
        let (applier, c) = &mut *a;
        if let Err(e) = applier.apply(c, true) {
            log::error!("autolabel {al_id}: writing results failed: {e}");
            status = Status::Failed {
                code: "internal".into(),
                message: e.to_string(),
                fields: Default::default(),
            };
        }
        drop(dir);
        let _ = app.emit(
            JOB_STATUS,
            json!({ "autolabelId": al_id, "status": status, "stopped": stopped,
                    "tally": applier.tally }),
        );
    });
    Ok(Started { id, total })
}

type Launched = (
    Scratch,
    Arc<Mutex<(Applier, rusqlite::Connection)>>,
    crate::domain::job::Ending,
);

/// Writes the image list, opens the results connection and starts the worker.
fn launch(
    app: &AppHandle,
    engine: &engine::Installed,
    id: &str,
    root: &std::path::Path,
    p: super::Prepared,
) -> AppResult<Launched> {
    // The worker has no confinement: Rust makes `out` inside the job folder (V2 review).
    let dir = Scratch::temp(crate::domain::validation::out_dir(
        root,
        &format!("autolabel-{id}"),
    ));
    std::fs::create_dir_all(dir.path())?;
    let images: Vec<_> = p
        .paths
        .iter()
        .enumerate()
        .map(|(i, path)| json!({ "id": i, "path": path }))
        .collect();
    let list = dir.path().join("images.json");
    std::fs::write(&list, Value::Array(images).to_string())?;
    let out = dir.path().join("out.jsonl");
    let mut start = p.start;
    start.insert("images".into(), json!(list));
    start.insert("out".into(), json!(out));

    // Its own connection: results are written while the list keeps reading (WAL).
    let conn = workspace::open_conn(root)?;
    let applier = Arc::new(Mutex::new((Applier::new(out, p.targets, p.names), conn)));
    let on_event = {
        let (app, applier, al_id) = (app.clone(), applier.clone(), id.to_owned());
        move |e: &Event| {
            let Event::Progress(m) = e else { return };
            let mut a = applier.lock().unwrap();
            let (applier, c) = &mut *a;
            // A batch was flushed: write it now so a crash or stop keeps it (PM 13:51).
            if m.get("stage").and_then(|s| s.as_str()) == Some("write")
                && let Err(e) = applier.apply(c, false)
            {
                log::error!("autolabel {al_id}: writing results failed: {e}");
            }
            let mut m = m.clone();
            m.insert("autolabelId".into(), al_id.clone().into());
            m.insert("tally".into(), json!(applier.tally));
            let _ = app.emit(JOB_PROGRESS, m);
        }
    };
    let ending = jobs::start_worker(app, engine, id.to_owned(), start, on_event)?;
    Ok((dir, applier, ending))
}
