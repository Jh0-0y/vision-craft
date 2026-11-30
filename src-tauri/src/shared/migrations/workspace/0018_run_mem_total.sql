-- H27: the machine's total memory when the run hit its peak, so the run shows the peak as %.
-- NULL = not read (runs from before this): the run shows the peak in GB.
ALTER TABLE training_runs ADD COLUMN mem_total_bytes INTEGER;
