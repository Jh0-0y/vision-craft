-- P6: videos imported into a dataset (B7) and the frames they became (ADR-004 decisions 3, 7, 17).

-- The app's checked copy stays (media/videos/<id>.mp4|.mkv); its ffprobe values are what the
-- worker compared against (security limits section 3).
CREATE TABLE videos (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id),
  file TEXT NOT NULL,
  original_name TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  format_name TEXT NOT NULL,
  codec TEXT NOT NULL,
  pix_fmt TEXT NOT NULL,
  -- Before rotation, as the stream stores them; frames are saved rotated.
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  rotation INTEGER NOT NULL,
  -- avg_frame_rate and r_frame_rate as ffprobe wrote them ("30000/1001").
  avg_frame_rate TEXT NOT NULL,
  r_frame_rate TEXT NOT NULL,
  packets INTEGER NOT NULL,
  duration REAL NOT NULL,
  -- The frame interval chosen at import: every `every`-th frame was kept (1 = all).
  every INTEGER NOT NULL,
  imported_at INTEGER NOT NULL
);
CREATE INDEX videos_dataset ON videos(dataset_id);

-- A frame is an ordinary image plus where it came from: decoding order from 0 and the
-- playback time in milliseconds. NULL for images that are not frames.
ALTER TABLE images ADD COLUMN video_id TEXT REFERENCES videos(id);
ALTER TABLE images ADD COLUMN frame_no INTEGER;
ALTER TABLE images ADD COLUMN time_ms REAL;
CREATE INDEX images_video ON images(video_id);
