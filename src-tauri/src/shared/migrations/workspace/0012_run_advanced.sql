-- UI-37 Advanced: the settings a run changed from Ultralytics' defaults, as a JSON object
-- (NULL when none), so Train Again the Same Way and Arguments can show them.
ALTER TABLE training_runs ADD COLUMN advanced TEXT;
-- UI-46 Copy as yolo Command: the same training as a yolo CLI line (NULL for older runs).
ALTER TABLE training_runs ADD COLUMN command TEXT;
