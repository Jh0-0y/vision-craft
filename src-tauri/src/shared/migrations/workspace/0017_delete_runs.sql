-- H26: a deleted training run keeps only its row, so "Training N" names don't shift and the
-- training set it points at stays valid; its models, scores, epochs and files go.
ALTER TABLE training_runs ADD COLUMN deleted_at INTEGER;
-- A training set deleted while runs still point at it keeps its record (ADR-004 decision 10)
-- but leaves every list; its files go.
ALTER TABLE training_sets ADD COLUMN deleted_at INTEGER;
