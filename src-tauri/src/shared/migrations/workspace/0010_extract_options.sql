-- v2 extraction options (ADR-011 decision 8). NULL on videos imported before them: every
-- `every`-th frame of the whole video, nothing skipped.
-- Frame numbers [range_start, range_end) the frames were taken from.
ALTER TABLE videos ADD COLUMN range_start INTEGER;
ALTER TABLE videos ADD COLUMN range_end INTEGER;
-- The worker's `dedup` as sent ('{"method":"block-v1","diff":8}'); NULL when off.
ALTER TABLE videos ADD COLUMN dedup TEXT;
-- Candidates dropped as too like the last saved frame.
ALTER TABLE videos ADD COLUMN skipped_similar INTEGER;
