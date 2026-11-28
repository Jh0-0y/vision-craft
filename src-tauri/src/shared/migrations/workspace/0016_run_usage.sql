-- H16: resources a training run used, for comparing machines. NULL/0 = not read.
-- The GPU average is kept as sum and count so a resumed run adds to it.
ALTER TABLE training_runs ADD COLUMN peak_mem_bytes INTEGER;
ALTER TABLE training_runs ADD COLUMN gpu_pct_sum REAL NOT NULL DEFAULT 0;
ALTER TABLE training_runs ADD COLUMN gpu_samples INTEGER NOT NULL DEFAULT 0;
