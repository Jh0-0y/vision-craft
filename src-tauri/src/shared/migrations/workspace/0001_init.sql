-- Workspace DB (<workspace>/visioncraft.db). Tables are added while this file is unshipped.
CREATE TABLE workspace (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- IDs are UUID v4 in simple form (32 lowercase hex).
CREATE TABLE datasets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  change_no INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- `file` is workspace-relative (media/<dataset>/<image>.<ext>); `format` is the checked format
-- (jpeg, png, bmp, webp). width/height are after EXIF orientation.
CREATE TABLE images (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id),
  file TEXT NOT NULL,
  original_name TEXT NOT NULL,
  format TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  orientation INTEGER NOT NULL DEFAULT 1,
  bytes INTEGER NOT NULL,
  hidden_at INTEGER,
  imported_at INTEGER NOT NULL,
  source TEXT NOT NULL,
  current_rev INTEGER
);
CREATE INDEX images_dataset ON images(dataset_id);
