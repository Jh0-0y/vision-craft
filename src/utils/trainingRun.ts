import type {
  Advanced,
  Epoch,
  Metrics,
  Run,
  RunProgress,
  RunState,
} from "@/domain/training/apis/run.dto";

/** The epoch a resume starts at (1-based), or null when the run can't resume. */
export const resumeFrom = (run: Run) =>
  (run.state === "stopped" || run.state === "cut") &&
  run.checkpointEpoch !== null
    ? run.checkpointEpoch + 1
    : null;

export type ChipTone = "info" | "neutral" | "warn" | "danger";

/** S13 row chip; `done` has none. */
export const RUN_CHIP: Record<Exclude<RunState, "done">, ChipTone> = {
  running: "info",
  stopped: "neutral",
  cut: "warn",
  no_model: "neutral",
  cannot_resume: "warn",
  failed: "danger",
};

/** The banner on top of the S13 detail (designer resume decisions, section 3). */
export type RunBanner = "cut" | "engineChanged" | "notResumable" | "rejected";

export function runBanner(run: Run): RunBanner | null {
  if (run.state === "cut") return resumeFrom(run) ? "cut" : null;
  if (run.state !== "cannot_resume") return null;
  if (run.failCode === "checkpoint_rejected" || run.failCode === "wrong_task") {
    return "rejected";
  }
  return run.failReason === "version_mismatch"
    ? "engineChanged"
    : "notResumable";
}

/** Whether "New Training from These Weights" is offered (Rust allows only cannot_resume). */
export const lendsWeights = (run: Run) => {
  const b = runBanner(run);
  return b === "engineChanged" || b === "notResumable";
};

/** Failure codes with their own message; others read as `internal`. */
const FAIL_CODES = [
  "out_of_memory",
  "data_error",
  "bad_start",
  "checkpoint_rejected",
  "update_needed",
] as const;
export type FailKey = (typeof FAIL_CODES)[number] | "internal";

export const failKey = (code: string | null): FailKey =>
  (FAIL_CODES as readonly string[]).includes(code ?? "")
    ? (code as FailKey)
    : "internal";

/** Ultralytics picks best.pt by this fitness. */
const fitness = (m: Metrics) =>
  0.1 * (m["mAP50"] ?? 0) + 0.9 * (m["mAP50-95"] ?? 0);

/** The epoch best.pt came from, or null before any val score. */
export function bestEpoch(epochs: Epoch[]): Epoch | null {
  let best: Epoch | null = null;
  for (const e of epochs) {
    if (e.metrics["mAP50"] === undefined) continue;
    if (!best || fitness(e.metrics) >= fitness(best.metrics)) best = e;
  }
  return best;
}

/** Live batch progress: done share 0..1 and the remaining seconds (train batches only). */
export function progressOf(p: RunProgress | null, epochs: number) {
  if (!p || !p.epoch || !p.batches) return { share: 0, left: null };
  const batch = p.stage === "val" ? p.batches : (p.batch ?? 0);
  const share = Math.min(1, (p.epoch - 1 + batch / p.batches) / epochs);
  const left =
    p.stage === "train" && p.batch_secs
      ? Math.round(
          ((epochs - p.epoch) * p.batches + (p.batches - batch)) * p.batch_secs,
        )
      : null;
  return { share, left };
}

/** SVG polyline points for one series over all epochs; missing values break nothing. */
export function linePoints(
  epochs: Epoch[],
  key: string,
  total: number,
  range: [number, number],
  w: number,
  h: number,
) {
  const [lo, hi] = range;
  const span = hi - lo || 1;
  return epochs
    .filter((e) => typeof e.metrics[key] === "number")
    .map((e) => {
      const x = total > 1 ? ((e.epoch - 1) / (total - 1)) * w : 0;
      const y = h - ((e.metrics[key] - lo) / span) * h;
      return `${round(x)},${round(y)}`;
    })
    .join(" ");
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Min and max over the keys present, for one chart. */
export function rangeOf(epochs: Epoch[], keys: string[]): [number, number] {
  const vs = epochs.flatMap((e) =>
    keys.flatMap((k) =>
      typeof e.metrics[k] === "number" ? [e.metrics[k]] : [],
    ),
  );
  if (vs.length === 0) return [0, 1];
  return [Math.min(0, ...vs), Math.max(...vs)];
}

/** Train loss is the sum of the losses the engine sent (YOLO26 has l1 instead of dfl). */
export const LOSS_KEYS = ["box_loss", "cls_loss", "dfl_loss", "l1_loss"];

export function withLoss(epochs: Epoch[]): Epoch[] {
  return epochs.map((e) => {
    const parts = LOSS_KEYS.filter((k) => typeof e.metrics[k] === "number");
    return parts.length === 0
      ? e
      : {
          ...e,
          metrics: {
            ...e.metrics,
            loss: parts.reduce((s, k) => s + e.metrics[k], 0),
          },
        };
  });
}

/** `pretrained:yolo26s.pt` → `yolo26s`; other kinds get their label from the screen. */
export function weightsOf(s: string): {
  kind: "pretrained" | "model" | "checkpoint";
  name: string;
} {
  const [kind, ...rest] = s.split(":");
  const name = rest.join(":");
  if (kind === "pretrained") {
    return { kind, name: name.replace(/\.pt$/, "") };
  }
  return { kind: kind === "checkpoint" ? "checkpoint" : "model", name };
}

/** Whole minutes, at least 1. */
export const minutes = (secs: number) => Math.max(1, Math.round(secs / 60));

/** The running epoch and the last finished one (resume starts after it), of the run `runId`. */
export interface QuitAt {
  runId: string | null;
  epoch: number;
  done: number | null;
}

export const QUIT_AT_START: QuitAt = { runId: null, epoch: 1, done: null };

/** Follows `job://progress`; another run's progress starts over (H12q names this run's epochs). */
export function quitAt(a: QuitAt, p: RunProgress): QuitAt {
  const cur = p.runId === a.runId ? a : { ...QUIT_AT_START, runId: p.runId };
  if (p.epoch_end !== undefined) return { ...cur, done: p.epoch_end };
  if (p.epoch === undefined) return cur;
  // A resumed run's first epoch follows a checkpoint this window never saw end.
  return {
    ...cur,
    epoch: p.epoch,
    done: cur.done ?? (p.epoch > 1 ? p.epoch - 1 : null),
  };
}

/** The job holding the one worker, as the screen can tell (Rust still refuses with JOB_BUSY). */
export type BusyJob =
  "training" | "tiles" | "validation" | "inference" | "import" | "autolabel";

export function busyJob(s: {
  runs: readonly { state: RunState }[];
  sets: readonly { set: { files: string } }[];
  validating: boolean;
  predicting: boolean;
  importing: boolean;
  autolabeling?: boolean;
}): BusyJob | null {
  if (s.runs.some((r) => r.state === "running")) return "training";
  if (s.sets.some((i) => i.set.files === "building")) return "tiles";
  if (s.validating) return "validation";
  if (s.predicting) return "inference";
  if (s.importing) return "import";
  if (s.autolabeling) return "autolabel";
  return null;
}

/** A value per epoch 1..n of `key` (undefined where the epoch didn't send it). */
export function seriesOf(epochs: Epoch[], key: string): (number | undefined)[] {
  const last = epochs.at(-1)?.epoch ?? 0;
  const out: (number | undefined)[] = Array.from({ length: last });
  for (const e of epochs) {
    const v = e.metrics[key];
    if (typeof v === "number") out[e.epoch - 1] = v;
  }
  return out;
}

/** The smallest 1, 2, 2.5 or 5 × 10^k at or above `v` (an axis top). */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const k = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 2.5, 5, 10].find((m) => m * k >= v * (1 - 1e-9)) ?? 10) * k;
}

/**
 * The y axis of one chart (UI-41·42): scores 0..1, losses and LR from 0 to a round top. The same
 * function draws the run while it trains and after, so the axis is the same on both (vc-pm).
 */
export function axisOf(
  kind: "score" | "loss" | "lr",
  values: (number | undefined)[],
): [number, number] {
  if (kind === "score") return [0, 1];
  const max = Math.max(0, ...values.filter((v) => v !== undefined));
  return [0, niceMax(max)];
}

/** Ticks of an axis: lo, hi and three between. */
export const ticksOf = ([lo, hi]: [number, number]) =>
  [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * f);

/** The run's number in the project, oldest first (no names until Models has them, P13). */
export function runNumbers(runs: readonly Run[]): Map<string, number> {
  const old = [...runs].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  return new Map(old.map((r, i) => [r.id, i + 1]));
}

/** UI-40 Status chip, by the design's seven names. */
export type RunChip =
  | "running"
  | "done"
  | "failed"
  | "stopped"
  | "interrupted"
  | "cantResume"
  | "noModel";

export function runChip(r: Run): RunChip {
  switch (r.state) {
    case "running":
      return "running";
    case "done":
      return "done";
    case "failed":
      return "failed";
    case "stopped":
      return "stopped";
    case "cut":
      return r.checkpointEpoch === null ? "noModel" : "interrupted";
    case "cannot_resume":
      return "cantResume";
    case "no_model":
      return "noModel";
  }
}

/** UI-42a: the ways to train again, first one picked. `hasBest`: the run made a best.pt model. */
export function againChoices(r: Run, hasBest: boolean) {
  const resume = resumeFrom(r);
  // Done: its best.pt. A run that can't resume (or failed, which never does) lends its
  // checkpoint; a stopped one keeps it for Resume (Rust refuses to lend it).
  const newFrom: "best" | "last" | null =
    r.state === "done" && hasBest
      ? "best"
      : lendsWeights(r) || (r.state === "failed" && r.checkpointEpoch !== null)
        ? "last"
        : null;
  const pick: "resume" | "new" | "same" =
    resume !== null ? "resume" : newFrom ? "new" : "same";
  return { resume, newFrom, pick };
}

/** Retry with Smaller Batch (UI-47): half the batch; Auto ran out too, so start at 8. */
export const smallerBatch = (batch: number) =>
  batch === -1 ? 8 : Math.max(1, Math.floor(batch / 2));

/** "1:42:10" from seconds. */
export function hms(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${h}:${pad(m)}:${pad(s % 60)}`;
}

/** UI-37 Advanced fields: shown value, step, range. Shown defaults are the design's (Patience 50);
 * only values Ultralytics wouldn't use on its own are sent. */
export const ADVANCED_FIELDS = [
  { key: "patience", def: 50, ultra: 100, step: 10, min: 0, max: 300 },
  { key: "workers", def: 8, ultra: 8, step: 1, min: 0, max: 16 },
  { key: "lr0", def: 0.01, ultra: 0.01, step: 0.001, min: 0.001, max: 0.1 },
  { key: "fliplr", def: 0.5, ultra: 0.5, step: 0.1, min: 0, max: 1 },
  { key: "flipud", def: 0, ultra: 0, step: 0.1, min: 0, max: 1 },
  { key: "degrees", def: 0, ultra: 0, step: 5, min: 0, max: 180 },
  { key: "scale", def: 0.5, ultra: 0.5, step: 0.1, min: 0, max: 1 },
  { key: "mosaic", def: 1, ultra: 1, step: 0.1, min: 0, max: 1 },
  { key: "mixup", def: 0, ultra: 0, step: 0.1, min: 0, max: 1 },
] as const;
export type AdvancedKey = (typeof ADVANCED_FIELDS)[number]["key"];

export type AdvancedValues = Record<AdvancedKey, number> & {
  optimizer: "auto" | "SGD" | "AdamW";
};

export const advancedDefaults = (from: Advanced = {}): AdvancedValues => ({
  ...(Object.fromEntries(
    ADVANCED_FIELDS.map((f) => [f.key, from[f.key] ?? f.def]),
  ) as Record<AdvancedKey, number>),
  optimizer: from.optimizer ?? "auto",
});

/** Fields out of range (the sheet blocks Start on them; Rust checks again). */
export const advancedProblems = (v: AdvancedValues): AdvancedKey[] =>
  ADVANCED_FIELDS.filter(
    (f) =>
      !Number.isFinite(v[f.key]) ||
      v[f.key] < f.min ||
      v[f.key] > f.max ||
      ((f.key === "patience" || f.key === "workers") &&
        !Number.isInteger(v[f.key])),
  ).map((f) => f.key);

/** What goes to `NewRun.advanced`: the values Ultralytics' own defaults don't already give. */
export function advancedToSend(v: AdvancedValues): Advanced {
  const out: Advanced = {};
  for (const f of ADVANCED_FIELDS) {
    // Steps of 0.1 leave 0.30000000000000004; three places is all the fields show.
    const x = Math.round(v[f.key] * 1000) / 1000;
    if (x !== f.ultra) out[f.key] = x;
  }
  if (v.optimizer !== "auto") out.optimizer = v.optimizer;
  return out;
}

/** D3 folded head: how many advanced fields (and Seed) differ from the defaults. */
export function advancedChanged(
  v: AdvancedValues,
  seed: number,
  defaultSeed: number,
): number {
  const d = advancedDefaults();
  return (
    ADVANCED_FIELDS.filter((f) => v[f.key] !== d[f.key]).length +
    (v.optimizer !== d.optimizer ? 1 : 0) +
    (seed !== defaultSeed ? 1 : 0)
  );
}

/** What holds the GPU when a job is asked to start (UI-39): a running auto-label, a training
 * run (its epoch now and what a stop keeps), or another job that can't be stopped from here. */
export type GpuHolder =
  | { kind: "autolabel"; done: number; total: number }
  | {
      kind: "run";
      id: string;
      epoch: number;
      epochs: number;
      kept: number | null;
    }
  | { kind: "other" };

export function gpuHolder(
  autolabel: { done: number; total: number } | null,
  running:
    { id: string; epochs: number; checkpointEpoch: number | null } | undefined,
  progress: { runId: string; epoch?: number } | null,
): GpuHolder {
  if (autolabel) return { kind: "autolabel", ...autolabel };
  if (!running) return { kind: "other" };
  return {
    kind: "run",
    id: running.id,
    epoch:
      progress?.runId === running.id && progress.epoch
        ? progress.epoch
        : (running.checkpointEpoch ?? 0) + 1,
    epochs: running.epochs,
    // Same as the stop confirm: what a stop keeps is the checkpoint.
    kept: running.checkpointEpoch,
  };
}
