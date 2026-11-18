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
  -- Latest label revision (NULL before the first one). label_state mirrors it for lists:
  -- 'none', 'labeled' (every target drawn) or 'negative' (nothing to find).
  current_rev INTEGER,
  label_state TEXT NOT NULL DEFAULT 'none'
);
CREATE INDEX images_dataset ON images(dataset_id);

-- Classes belong to one dataset. YOLO numbers are never stored: export assigns them.
-- `color` is a palette slot; the real color comes from the design tokens.
CREATE TABLE classes (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id),
  name TEXT NOT NULL,
  color INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX classes_name ON classes(dataset_id, name) WHERE deleted_at IS NULL;

-- Labels are never edited in place: every save adds a revision.
-- reason: edit, negative, class_delete, class_merge, import.
CREATE TABLE label_revisions (
  image_id TEXT NOT NULL REFERENCES images(id),
  rev INTEGER NOT NULL,
  negative INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (image_id, rev)
) WITHOUT ROWID;

-- `data` is the shape as JSON, in pixels of the upright (EXIF-applied) image.
CREATE TABLE annotations (
  image_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  class_id TEXT NOT NULL REFERENCES classes(id),
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (image_id, rev, idx),
  FOREIGN KEY (image_id, rev) REFERENCES label_revisions(image_id, rev)
) WITHOUT ROWID;
CREATE INDEX annotations_class ON annotations(class_id);

-- Classes in each image's current revision, for filters and counts.
CREATE TABLE image_classes (
  image_id TEXT NOT NULL REFERENCES images(id),
  class_id TEXT NOT NULL REFERENCES classes(id),
  PRIMARY KEY (image_id, class_id)
) WITHOUT ROWID;
CREATE INDEX image_classes_class ON image_classes(class_id);
