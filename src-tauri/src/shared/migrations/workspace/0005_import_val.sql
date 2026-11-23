-- P5: imported models (no training run), validation scores, and images copied in for inference.

-- `models` again, because SQLite can't drop NOT NULL from run_id. Nothing references models.
CREATE TABLE models_new (
  id TEXT PRIMARY KEY,
  -- NULL for an imported model.
  run_id TEXT REFERENCES training_runs(id),
  -- 'run' or 'imported'.
  source TEXT NOT NULL DEFAULT 'run',
  -- 'best', 'last' or 'imported'.
  kind TEXT NOT NULL,
  -- Workspace-relative: runs/<run id>/weights/best.pt or models/<model id>.pt.
  file TEXT NOT NULL,
  -- Training set classes, or [{"no":0,"name":"…"}] read from an imported checkpoint.
  classes TEXT NOT NULL,
  imgsz INTEGER NOT NULL,
  task TEXT NOT NULL,
  tile_size INTEGER,
  tile_stride INTEGER,
  tile_rule TEXT,
  -- Imported only: the picked file's name, kept as text and never written into the .pt.
  original_name TEXT,
  -- Imported only (1 once a job scrubbed it); a run's model uses training_runs.cleaned.
  cleaned INTEGER,
  -- Imported only: the Ultralytics version the checkpoint names, shown as is.
  ultralytics TEXT,
  created_at INTEGER NOT NULL
);
INSERT INTO models_new (id, run_id, source, kind, file, classes, imgsz, task, tile_size,
  tile_stride, tile_rule, created_at)
SELECT id, run_id, 'run', kind, file, classes, imgsz, task, tile_size, tile_stride, tile_rule,
  created_at FROM models;
DROP TABLE models;
ALTER TABLE models_new RENAME TO models;
CREATE INDEX models_run ON models(run_id);

-- Finished validations only (stopped or failed ones leave nothing). The screen shows the newest
-- row per (model, set, mode).
CREATE TABLE val_scores (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL REFERENCES models(id),
  set_id TEXT NOT NULL REFERENCES training_sets(id),
  -- 'plain' or 'slice'.
  mode TEXT NOT NULL,
  -- The worker's done.result fields as JSON.
  settings TEXT NOT NULL,
  metrics TEXT NOT NULL,
  per_class TEXT NOT NULL,
  images INTEGER NOT NULL,
  instances INTEGER NOT NULL,
  names_differ INTEGER NOT NULL,
  -- Slice only: ground-truth boxes wider or taller than the tile overlap (ADR-007 decision 4).
  wide_objects INTEGER,
  ultralytics TEXT,
  lock_sha256 TEXT NOT NULL,
  device TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX val_scores_model ON val_scores(model_id, created_at);
CREATE INDEX val_scores_set ON val_scores(set_id);

-- Images picked from outside for inference (PM decision 1): media/probe/<id>.<ext>, kept apart
-- from dataset images and cleared when the workspace opens.
CREATE TABLE probe_images (
  id TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  format TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
