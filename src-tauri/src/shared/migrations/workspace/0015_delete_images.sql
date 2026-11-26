-- ADR-014: images are deleted for good instead of hidden. Images hidden before this version
-- show again (decision 4); the user deletes what they don't want.
ALTER TABLE images DROP COLUMN hidden_at;
