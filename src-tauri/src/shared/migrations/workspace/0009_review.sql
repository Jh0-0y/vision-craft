-- Review state (ADR-011 decisions 1-3), kept apart from label_state. 1 = reviewed. An image
-- with no labels is never reviewed.
ALTER TABLE images ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0;
-- YOLO folder an image first came in from, so images without labels show their source too.
ALTER TABLE images ADD COLUMN import_id TEXT REFERENCES imports(id);
-- 1 when the set took reviewed images only.
ALTER TABLE training_sets ADD COLUMN reviewed_only INTEGER NOT NULL DEFAULT 0;

-- No machine ('auto') revision existed before this version: every label so far was saved by a
-- person or imported from a folder of human labels, so it is reviewed.
UPDATE images SET reviewed = 1 WHERE label_state <> 'none';
UPDATE images SET import_id = (
  SELECT import_id FROM label_revisions
  WHERE image_id = images.id AND import_id IS NOT NULL
  ORDER BY rev LIMIT 1
);
-- Every labeled image was reviewed, so every set so far holds reviewed images only.
UPDATE training_sets SET reviewed_only = 1;
