/** Rust `monitor::Tick` (H16): the running job and this computer's resources, every 2 s. */
export const MONITOR_TICK_EVENT = "monitor://tick";
/** Tray "Open Job" / "Stop Job…" in the main window. */
export const OPEN_JOB_EVENT = "monitor://open-job";
export const STOP_JOB_EVENT = "monitor://stop-job";

export type JobKind = "train" | "val" | "autolabel" | "infer";

export interface MonitorJob {
  kind: JobKind;
  /** The run, validation or auto-label id. */
  id: string;
  done: number | null;
  total: number | null;
  unit: "epoch" | "image" | "batch";
  elapsedSecs: number;
  stopping: boolean;
}

/** `null` = not read on this device (the line hides). */
export interface Usage {
  cpu: number | null;
  memUsed: number | null;
  memTotal: number | null;
  gpu: number | null;
  gpuMemUsed: number | null;
  gpuMemTotal: number | null;
  /** Apple silicon: GPU memory is in the memory line. */
  unified: boolean;
}

export interface RunUsage {
  peakMemBytes: number | null;
  avgGpuPct: number | null;
}

export interface Tick {
  job: MonitorJob | null;
  /** `null` while the first read is due (up to 2 s) or nothing is read. */
  usage: Usage | null;
  warn: boolean;
  run: RunUsage | null;
}
