-- Size and modified time of each ffmpeg program when its sha256 last matched ("<len>:<mtime ns>",
-- space separated like sha256). Same stamp → not hashed again (G6).
ALTER TABLE components ADD COLUMN stamp TEXT;
