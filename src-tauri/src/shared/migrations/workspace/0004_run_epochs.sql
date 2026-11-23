-- Metrics of each finished epoch (`epoch_end`), so a run's scores and graphs outlive the job.
-- A resumed run writes its epochs again from the checkpoint on, replacing the cut-off ones.
CREATE TABLE run_epochs (
  run_id TEXT NOT NULL REFERENCES training_runs(id),
  -- 1-based.
  epoch INTEGER NOT NULL,
  -- The worker's `metrics` object as JSON; keys the engine didn't send are absent.
  metrics TEXT NOT NULL,
  PRIMARY KEY (run_id, epoch)
);
