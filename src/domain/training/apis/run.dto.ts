/** Mirrors `run::model` (src-tauri/src/domain/run/). */

export type StartWeights =
  | { kind: "pretrained"; file: string }
  | { kind: "model"; id: string }
  /** "New training from these weights" of a run that can't resume. */
  | { kind: "checkpoint"; runId: string };

export interface NewRun {
  setId: string;
  weights: StartWeights;
  epochs: number;
  imgsz: number;
  /** A size, or -1 for Ultralytics' automatic batch. */
  batch: number;
  seed: number;
  /** UI-37 Advanced, only the settings that differ from Ultralytics' defaults. */
  advanced?: Advanced;
  /** `cpu`, or left out for the engine's own device. */
  device?: string;
}

/** Ultralytics train args the Advanced group sets (Rust `run::ADVANCED`). */
export interface Advanced {
  patience?: number;
  workers?: number;
  optimizer?: "auto" | "SGD" | "AdamW";
  lr0?: number;
  fliplr?: number;
  flipud?: number;
  degrees?: number;
  scale?: number;
  mosaic?: number;
  mixup?: number;
}

export type RunState =
  | "running"
  | "done"
  | "stopped"
  | "cut"
  | "no_model"
  | "cannot_resume"
  | "failed";

export interface Run {
  id: string;
  setId: string;
  /** `pretrained:<file>`, `model:<id>` or `checkpoint:<run id>`. */
  startWeights: string;
  epochs: number;
  imgsz: number;
  batch: number;
  seed: number;
  device: string;
  ultralytics: string | null;
  state: RunState;
  /** Stopped in this epoch (1-based). */
  stoppedAtEpoch: number | null;
  /** Finished epochs the checkpoint holds; resuming starts at the next one. */
  checkpointEpoch: number | null;
  epochsDone: number;
  cleaned: boolean;
  failCode: string | null;
  /** `reason`, or `stage:reason` for a rejected checkpoint. */
  failReason: string | null;
  createdAt: number;
  endedAt: number | null;
  advanced: Advanced;
  /** mAP50-95 of the epoch best.pt comes from, once a val ran. */
  bestMap: number | null;
  /** Stopped or cut with best.pt on disk: inference can use it as `run:<id>`. */
  hasBest: boolean;
  /** H16: highest memory in use while it trained (bytes), null = not read. */
  peakMemBytes: number | null;
  /** H27: the machine's total memory at that peak, null = run from before (shown in GB). */
  memTotalBytes: number | null;
  /** H16: mean GPU usage %, null = not read. */
  avgGpuPct: number | null;
  /** H26: "Training N" — its place among every run made here, deleted ones too. */
  no: number;
  /** H26: bytes of `runs/<id>` (0 while it runs). */
  bytes: number;
}

export interface Model {
  id: string;
  /** null for an imported model. */
  runId: string | null;
  /** The training set of the run that made it; null for an imported model. */
  setId: string | null;
  source: "run" | "imported";
  kind: "best" | "last" | "imported";
  file: string;
  /** Class names by class number (outside text: render as text only). */
  classes: string[];
  imgsz: number;
  task: string;
  tileSize: number | null;
  tileStride: number | null;
  /** Imported only: the picked file's name (outside text: render as text only). */
  originalName: string | null;
  /** Imported only: the Ultralytics version the checkpoint names. */
  ultralytics: string | null;
  createdAt: number;
  /** UI-54 name; null until named (see `modelName`). Outside text: render as text only. */
  name: string | null;
  /** File size; null when the file is gone (UI-54 error banner). */
  bytes: number | null;
}

export type RunWarning =
  | { kind: "valMixed"; images: number }
  | { kind: "imgszNotTile"; imgsz: number; tile: number };

export interface Started {
  run: Run;
  warnings: RunWarning[];
  command: string;
}

/** Keys the worker sends: losses, precision, recall, mAP50, mAP50-95. */
export type Metrics = Record<string, number>;

/** One class of an epoch's val (worker `per_class`). */
export interface ClassScore {
  cls: number;
  name: string;
  p: number;
  r: number;
  ap50: number;
  ap: number;
  /** Boxes of this class in val. */
  instances: number | null;
}

export interface Epoch {
  epoch: number;
  /** Also `lr` (param group 0). */
  metrics: Metrics;
  perClass: ClassScore[] | null;
}

/** `job://progress` while training: batch progress, or an `epochEnd` with metrics. */
export interface RunProgress {
  runId: string;
  stage?: "train" | "val";
  epoch?: number;
  epochs?: number;
  batch?: number;
  batches?: number;
  batch_secs?: number;
  epoch_end?: number;
  metrics?: Metrics;
}

/** `job://status`: only the final ones matter to the screen. */
export interface RunStatus {
  runId: string;
  status: { state: string };
}

export const JOB_PROGRESS_EVENT = "job://progress";
export const JOB_STATUS_EVENT = "job://status";
