-- Videos opened for inference (D5, PM P6 decision 4): media/probe/<id>.mp4, the copy or its
-- constant frame rate conversion, which both the webview and the worker read. Cleared when the
-- workspace opens, like probe_images. `probe` is the ffprobe result handed to the worker (json).
CREATE TABLE probe_videos (
  id TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  format TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  probe TEXT NOT NULL,
  converted INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
