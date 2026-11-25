-- ADR-012 decisions 10-13: a training set takes the chosen classes (`classes` now lists only
-- those), Background only when asked, and remembers how it was picked.
-- Overlap in % the user gave; tile_stride stays the value the rule uses.
ALTER TABLE training_sets ADD COLUMN tile_overlap_pct INTEGER;
-- NULL when Add Background was off, else a JSON array of image ids picked by hand.
ALTER TABLE training_sets ADD COLUMN bg_picked TEXT;
-- 1 when the rest was filled automatically up to bg_auto_pct % of the training images (tiles).
ALTER TABLE training_sets ADD COLUMN bg_auto INTEGER;
ALTER TABLE training_sets ADD COLUMN bg_auto_pct INTEGER;
-- NULL for a training image (a box of a chosen class), else 'picked' or 'auto'.
ALTER TABLE training_set_images ADD COLUMN bg TEXT;
-- 1 when a chosen-class box was cut away at the tile edge: such a tile is never Background.
ALTER TABLE training_set_tiles ADD COLUMN cut INTEGER NOT NULL DEFAULT 0;
