//! Model import (D6): copy the picked `.pt` into `models/` first, then let the worker's
//! `inspect-model` check the copy (ADR-002 decision 8, ADR-010). The original is never opened by
//! the worker. A failed check deletes the copy; there is no "open anyway".

pub mod commands;

use crate::domain::job::{Failure, Status};
use crate::domain::run::Model;
use crate::domain::run::repository::Imported;
use crate::shared::copy_in::{self, Refused, Scratch};
use crate::shared::error::AppResult;
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

/// `<workspace>/models/<model id>.pt`.
pub const DIR: &str = "models";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    Imported {
        model: Box<Model>,
    },
    /// `checkpoint_rejected` from the worker, or refused before it ran: stage 0 with
    /// `too_large`, `symlink` or `not_file`.
    Rejected {
        stage: u32,
        reason: String,
        names: Vec<String>,
    },
    /// Anything else, e.g. `wrong_task` (handoff group "unsupported kind"), `internal`, `aborted`.
    Failed {
        failure: Failure,
    },
}

fn rejected(stage: u32, reason: &str) -> Outcome {
    Outcome::Rejected {
        stage,
        reason: reason.into(),
        names: Vec::new(),
    }
}

/// What `inspect-model` read from a checkpoint it passed.
#[derive(Debug, PartialEq)]
pub struct Inspected {
    pub names: Vec<String>,
    pub imgsz: u32,
    pub ultralytics: Option<String>,
}

/// The inspect job's end as an import result (ai plan, `inspect-model`).
pub fn judge(status: &Status, done: Option<&Value>) -> Result<Inspected, Outcome> {
    if let Some(f) = status.failure() {
        if f.code == "checkpoint_rejected" {
            let stage = f.fields.get("stage").and_then(Value::as_u64);
            let reason = f.fields.get("reason").and_then(Value::as_str);
            if let (Some(stage), Some(reason)) = (stage, reason) {
                let names = f
                    .fields
                    .get("names")
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(|v| v.as_str().map(str::to_owned))
                            .collect()
                    })
                    .unwrap_or_default();
                return Err(Outcome::Rejected {
                    stage: stage as u32,
                    reason: reason.into(),
                    names,
                });
            }
        }
        return Err(Outcome::Failed { failure: f });
    }
    let bad = || Outcome::Failed {
        failure: Failure {
            code: "protocol_error".into(),
            fields: Default::default(),
        },
    };
    let r = done.ok_or_else(bad)?;
    let names: Vec<String> = r
        .get("names")
        .and_then(Value::as_array)
        .and_then(|a| a.iter().map(|v| v.as_str().map(str::to_owned)).collect())
        .filter(|n: &Vec<String>| !n.is_empty())
        .ok_or_else(bad)?;
    let imgsz = r
        .get("imgsz")
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or_else(bad)?;
    if r.get("task").and_then(Value::as_str) != Some("detect") {
        return Err(bad());
    }
    Ok(Inspected {
        names,
        imgsz,
        ultralytics: r
            .get("ultralytics_version")
            .and_then(Value::as_str)
            .map(str::to_owned),
    })
}

/// Runs `inspect-model` on a copied file and returns its end.
pub type Inspect<'a> = &'a dyn Fn(&Path) -> AppResult<(Status, Option<Value>)>;

/// Imports `src` as model `id`. `register` records the model (on the workspace connection).
pub fn import(
    root: &Path,
    src: &Path,
    id: &str,
    max_bytes: u64,
    inspect: Inspect,
    register: impl FnOnce(&Imported) -> AppResult<Model>,
) -> AppResult<Outcome> {
    let dir = root.join(DIR);
    std::fs::create_dir_all(&dir)?;
    let rel = format!("{DIR}/{id}.pt");
    let part = Scratch::temp(dir.join(format!(".{id}.part")));
    match copy_in::copy_in(src, part.path(), max_bytes) {
        Ok(_) => {}
        Err(Refused::TooLarge) => return Ok(rejected(0, "too_large")),
        Err(Refused::Link) => return Ok(rejected(0, "symlink")),
        Err(Refused::NotFile) => return Ok(rejected(0, "not_file")),
        Err(Refused::Io(e)) => return Err(e.into()),
    }
    let copy = Scratch::temp(root.join(&rel));
    std::fs::rename(part.path(), copy.path())?;
    let (status, done) = inspect(copy.path())?;
    let found = match judge(&status, done.as_ref()) {
        Ok(f) => f,
        Err(o) => return Ok(o),
    };
    let name = src
        .file_name()
        .map_or_else(|| src.to_string_lossy(), |n| n.to_string_lossy())
        .into_owned();
    let model = register(&Imported {
        id,
        file: &rel,
        names: &found.names,
        imgsz: found.imgsz,
        original_name: &name,
        ultralytics: found.ultralytics.as_deref(),
        created_at: crate::domain::dataset::now_ms(),
    })?;
    copy.keep();
    Ok(Outcome::Imported {
        model: Box::new(model),
    })
}

/// Records an imported model and reads it back as the list shows it.
pub fn register(conn: &Connection, m: &Imported) -> AppResult<Model> {
    crate::domain::run::repository::insert_imported(conn, m)?;
    crate::domain::run::repository::detect_model(conn, m.id)?
        .map(|(m, _)| m)
        .ok_or_else(|| crate::shared::error::AppError::InvalidInput("model vanished".into()))
}

/// On workspace open: copies an app that died left in `models/` (partial copies, files never
/// registered) go away.
pub fn recover(conn: &Connection, root: &Path) -> AppResult<()> {
    let files: Vec<String> = conn
        .prepare("SELECT file FROM models WHERE source = 'imported' AND deleted_at IS NULL")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    // Only our own names, scrub leftovers too (a worker writes `<ID>.pt.scrub.tmp` next to it).
    // No job runs here: switching workspaces is refused while one does (`refuse_busy`).
    copy_in::sweep(&root.join(DIR), |name| {
        let ours = name.ends_with(".pt")
            || name.ends_with(".pt.scrub.tmp")
            || (name.starts_with('.') && name.ends_with(".part"));
        !ours || files.iter().any(|f| *f == format!("{DIR}/{name}"))
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::job::Status;
    use crate::shared::db;
    use serde_json::json;

    fn passed() -> (Status, Option<Value>) {
        (
            Status::Done,
            Some(
                json!({"task": "detect", "names": ["person", "<i>car</i>"], "imgsz": 640,
                        "ultralytics_version": "8.4.215", "timing": {"load_secs": 0.2}}),
            ),
        )
    }

    struct Env {
        dir: tempfile::TempDir,
        conn: Connection,
        src: std::path::PathBuf,
    }

    fn env() -> Env {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("outside").join("best.pt");
        std::fs::create_dir_all(src.parent().unwrap()).unwrap();
        std::fs::write(&src, b"pt bytes").unwrap();
        let conn = db::open_in_memory_with(db::WORKSPACE).unwrap();
        std::fs::create_dir_all(dir.path().join("ws")).unwrap();
        Env { dir, conn, src }
    }

    impl Env {
        fn root(&self) -> std::path::PathBuf {
            self.dir.path().join("ws")
        }

        fn run(&self, id: &str, end: (Status, Option<Value>)) -> Outcome {
            let seen = std::cell::RefCell::new(None);
            let inspect = |p: &Path| {
                *seen.borrow_mut() = Some(p.to_owned());
                assert_eq!(
                    std::fs::read(p).unwrap(),
                    b"pt bytes",
                    "the copy is checked"
                );
                Ok(end.clone())
            };
            let out = import(&self.root(), &self.src, id, 100, &inspect, |m| {
                register(&self.conn, m)
            })
            .unwrap();
            if let Some(p) = seen.into_inner() {
                assert_eq!(p, self.root().join(format!("models/{id}.pt")));
            }
            out
        }

        fn models_dir(&self) -> Vec<String> {
            let mut v: Vec<String> = std::fs::read_dir(self.root().join(DIR))
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            v.sort();
            v
        }
    }

    #[test]
    fn a_passing_file_is_registered_under_its_id_and_the_original_stays() {
        let e = env();
        let Outcome::Imported { model } = e.run("m1", passed()) else {
            panic!()
        };
        assert_eq!(model.id, "m1");
        assert_eq!(model.file, "models/m1.pt");
        assert_eq!(model.source, "imported");
        assert_eq!(model.kind, "imported");
        assert_eq!(model.classes, ["person", "<i>car</i>"]);
        assert_eq!((model.imgsz, model.run_id.as_deref()), (640, None));
        assert_eq!(model.original_name.as_deref(), Some("best.pt"));
        assert_eq!(model.ultralytics.as_deref(), Some("8.4.215"));
        assert_eq!(e.models_dir(), ["m1.pt"]);
        assert_eq!(std::fs::read(&e.src).unwrap(), b"pt bytes");
        let (_, cleaned) = crate::domain::run::repository::detect_model(&e.conn, "m1")
            .unwrap()
            .unwrap();
        assert!(!cleaned, "the first job scrubs it");
    }

    #[test]
    fn an_imported_model_takes_a_unique_name_and_its_delete_lets_recover_sweep_the_file() {
        use crate::domain::run::repository as repo;
        let e = env();
        e.run("m1", passed());
        e.run("m2", passed());
        repo::set_model_name(&e.conn, "m1", "factory").unwrap();
        assert!(repo::set_model_name(&e.conn, "m2", "factory").is_err());
        repo::set_model_name(&e.conn, "m1", "factory").unwrap(); // its own name again
        assert_eq!(
            repo::delete_model(&e.conn, "m2", 1).unwrap(),
            ["models/m2.pt"]
        );
        // The file is left as if removing it failed: opening the workspace again sweeps it.
        recover(&e.conn, &e.root()).unwrap();
        assert_eq!(e.models_dir(), ["m1.pt"]);
        // A deleted model's name is free again.
        repo::set_model_name(&e.conn, "m1", "other").unwrap();
    }

    #[test]
    fn a_rejected_file_leaves_no_copy_and_says_why() {
        let e = env();
        let end = Status::Failed {
            code: "checkpoint_rejected".into(),
            message: String::new(),
            fields: json!({"stage": 3, "reason": "unsafe", "names": ["os.system"]})
                .as_object()
                .unwrap()
                .clone(),
        };
        assert_eq!(
            e.run("m1", (end, None)),
            Outcome::Rejected {
                stage: 3,
                reason: "unsafe".into(),
                names: vec!["os.system".into()]
            }
        );
        let wrong = Status::Failed {
            code: "wrong_task".into(),
            message: String::new(),
            fields: json!({"task": "segment"}).as_object().unwrap().clone(),
        };
        let Outcome::Failed { failure } = e.run("m2", (wrong, None)) else {
            panic!()
        };
        assert_eq!(
            (failure.code.as_str(), &failure.fields["task"]),
            ("wrong_task", &json!("segment"))
        );
        let Outcome::Failed { failure } = e.run("m3", (Status::Aborted, None)) else {
            panic!()
        };
        assert_eq!(failure.code, "aborted");
        assert!(e.models_dir().is_empty());
        assert!(
            crate::domain::run::repository::detect_models(&e.conn)
                .unwrap()
                .is_empty()
        );
        assert_eq!(std::fs::read(&e.src).unwrap(), b"pt bytes");
    }

    #[test]
    fn too_large_links_and_folders_are_refused_before_the_worker() {
        let e = env();
        let never: Inspect = &|_| panic!("no worker for a refused file");
        let try_src = |src: &Path, max| {
            import(&e.root(), src, "m1", max, never, |m| register(&e.conn, m)).unwrap()
        };
        assert_eq!(try_src(&e.src, 7), rejected(0, "too_large"));
        assert_eq!(
            try_src(e.src.parent().unwrap(), 100),
            rejected(0, "not_file")
        );
        #[cfg(unix)]
        {
            let link = e.dir.path().join("link.pt");
            std::os::unix::fs::symlink(&e.src, &link).unwrap();
            assert_eq!(try_src(&link, 100), rejected(0, "symlink"));
        }
        assert!(e.models_dir().is_empty());
    }

    #[test]
    fn the_same_file_twice_is_two_models() {
        let e = env();
        assert!(matches!(e.run("m1", passed()), Outcome::Imported { .. }));
        assert!(matches!(e.run("m2", passed()), Outcome::Imported { .. }));
        assert_eq!(e.models_dir(), ["m1.pt", "m2.pt"]);
        assert_eq!(
            crate::domain::run::repository::detect_models(&e.conn)
                .unwrap()
                .len(),
            2
        );
    }

    #[test]
    fn opening_the_workspace_clears_what_a_dead_import_left() {
        let e = env();
        assert!(matches!(e.run("m1", passed()), Outcome::Imported { .. }));
        let dir = e.root().join(DIR);
        std::fs::write(dir.join(".m2.part"), "x").unwrap();
        std::fs::write(dir.join("m3.pt"), "x").unwrap();
        std::fs::write(dir.join("m1.pt.scrub.tmp"), "x").unwrap();
        let live = Scratch::temp(dir.join("m4.pt"));
        std::fs::write(live.path(), "x").unwrap();
        recover(&e.conn, &e.root()).unwrap();
        assert_eq!(e.models_dir(), ["m1.pt", "m4.pt"]);
    }

    #[test]
    fn outcomes_serialize_as_the_screen_reads_them() {
        let f = Outcome::Failed {
            failure: Failure {
                code: "wrong_task".into(),
                fields: json!({"task": "pose"}).as_object().unwrap().clone(),
            },
        };
        assert_eq!(
            serde_json::to_value(&f).unwrap(),
            json!({"kind": "failed", "failure": {"code": "wrong_task", "task": "pose"}})
        );
        assert_eq!(
            serde_json::to_value(rejected(0, "symlink")).unwrap(),
            json!({"kind": "rejected", "stage": 0, "reason": "symlink", "names": []})
        );
    }
}
