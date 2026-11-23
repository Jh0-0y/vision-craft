-- Training sets (ADR-004 decision 10): a small record kept for good (snapshot, split, tile
-- settings, class numbers) and files (the YOLO folder) that can be deleted and rebuilt from it.
CREATE TABLE training_sets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dataset_id TEXT NOT NULL REFERENCES datasets(id),
  dataset_change_no INTEGER NOT NULL,
  seed INTEGER NOT NULL,
  val_pct INTEGER NOT NULL,
  -- Tiles, all NULL when off. tile_rule is the tiling rule version ('tiling-v1').
  tile_size INTEGER,
  tile_stride INTEGER,
  tile_rule TEXT,
  -- A box cut by a tile edge stays when its kept area >= keep_pct % of the box.
  keep_pct INTEGER,
  -- 'all' or 'some'; with 'some', empty train tiles are thinned to empty_target_pct % background.
  empty_tiles TEXT,
  empty_target_pct INTEGER,
  -- Background share above this is pointed out (never blocked).
  bg_warn_pct INTEGER NOT NULL,
  -- YOLO numbers of this set: [{"no":0,"class_id":"…","name":"car"}, …].
  classes TEXT NOT NULL,
  -- Images left out because they were not labeled yet.
  excluded_unlabeled INTEGER NOT NULL,
  -- 'none', 'building', 'ready', 'failed' or 'deleted'.
  files TEXT NOT NULL DEFAULT 'none',
  -- How originals got into the folder: 'clone', 'hardlink' or 'copy'.
  link_mode TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX training_sets_dataset ON training_sets(dataset_id);

-- The snapshot: each image at the label revision it had, and its split.
CREATE TABLE training_set_images (
  set_id TEXT NOT NULL REFERENCES training_sets(id),
  image_id TEXT NOT NULL REFERENCES images(id),
  rev INTEGER NOT NULL,
  -- 'labeled' or 'negative'.
  label_state TEXT NOT NULL,
  -- 'train' or 'val'.
  split TEXT NOT NULL,
  -- Split group: the image id (video groups come with P6).
  grp TEXT NOT NULL,
  PRIMARY KEY (set_id, image_id),
  FOREIGN KEY (image_id, rev) REFERENCES label_revisions(image_id, rev)
) WITHOUT ROWID;

-- Tiles in tiling-rule order. whole = the tile is the full image (the original is linked).
-- used = 0 when 'some' left this empty tile out. boxes = boxes kept in this tile.
CREATE TABLE training_set_tiles (
  set_id TEXT NOT NULL,
  image_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  whole INTEGER NOT NULL,
  boxes INTEGER NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY (set_id, image_id, idx),
  FOREIGN KEY (set_id, image_id) REFERENCES training_set_images(set_id, image_id)
) WITHOUT ROWID;
