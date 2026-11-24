-- Idempotent imports (D2): the same content is one image per dataset. NULL until the workspace
-- opens and fills it in the background (`dataset::fill_hashes`).
ALTER TABLE images ADD COLUMN sha256 TEXT;
CREATE INDEX images_sha256 ON images(dataset_id, sha256);

-- One row per YOLO folder import: where labels came from (ADR-011 decision 1 reads this to mark
-- imported labels reviewed).
CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id),
  folder TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
ALTER TABLE label_revisions ADD COLUMN import_id TEXT REFERENCES imports(id);
