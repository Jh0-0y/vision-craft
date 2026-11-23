-- Training runs (D2, ADR-003/008) and the models they made. Paths are not stored: the result
-- folder is `runs/<run id>` and model files are workspace-relative.
CREATE TABLE training_runs (
  id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL REFERENCES training_sets(id),
  -- 'pretrained:<file name>' or 'model:<model id>'.
  start_weights TEXT NOT NULL,
  epochs INTEGER NOT NULL,
  imgsz INTEGER NOT NULL,
  batch INTEGER NOT NULL,
  seed INTEGER NOT NULL,
  device TEXT NOT NULL,
  variant TEXT NOT NULL,
  -- From the worker's hello; NULL until it arrives.
  ultralytics TEXT,
  lock_sha256 TEXT NOT NULL,
  -- The training set's class numbers at start (JSON).
  classes TEXT NOT NULL,
  -- running | done | stopped | cut | no_model | cannot_resume | failed
  state TEXT NOT NULL,
  -- Stopped in the middle of this epoch (1-based); NULL when not stopped or stopped before epoch 1.
  stopped_at_epoch INTEGER,
  -- The epoch weights/checkpoint.pt holds; NULL when there is none.
  checkpoint_epoch INTEGER,
  epochs_done INTEGER NOT NULL DEFAULT 0,
  -- 1 only when the worker said it scrubbed every .pt it left (done.result.cleaned).
  cleaned INTEGER NOT NULL DEFAULT 0,
  fail_code TEXT,
  fail_reason TEXT,
  args_yaml TEXT,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX training_runs_set ON training_runs(set_id);

CREATE TABLE models (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES training_runs(id),
  -- 'best' or 'last'.
  kind TEXT NOT NULL,
  -- Workspace-relative, e.g. runs/<run id>/weights/best.pt.
  file TEXT NOT NULL,
  classes TEXT NOT NULL,
  imgsz INTEGER NOT NULL,
  task TEXT NOT NULL,
  -- Copied from the training set (ADR-004 decision 8).
  tile_size INTEGER,
  tile_stride INTEGER,
  tile_rule TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX models_run ON models(run_id);
