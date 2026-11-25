-- UI-54·55 model name (NULL: the screen names it after its run or file) and UI-56 delete.
ALTER TABLE models ADD COLUMN name TEXT;
-- Deleted models keep their row so validation scores still point at it; the file goes.
ALTER TABLE models ADD COLUMN deleted_at INTEGER;
