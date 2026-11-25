import type { Model } from "../domain/training/apis/run.dto.ts";
import type {
  NewVal,
  ValScore,
} from "../domain/validation/apis/validation.dto.ts";

/** UI-49·50: one way to measure a model on a set. `overlap` is a whole % (0~50, step 5). */
export interface Combo {
  modelId: string;
  setId: string;
  mode: "full" | "tiled";
  /** Image Size (Full) or Tile Size (Tiled), 320~1920 in 32s. */
  size: number;
  overlap: number;
}

/** Tiled merge settings the screens don't show: the old scores panel's defaults. */
const MATCH = "ios";
const THRESHOLD = 0.5;

/** Stride Rust makes from a tile and an overlap % (`slice_message`). */
const strideOf = (size: number, overlap: number) =>
  Math.min(size, Math.max(1, Math.round(size * (1 - overlap / 100))));

export function newValOf(c: Combo): NewVal {
  const tiled = c.mode === "tiled";
  return {
    modelId: c.modelId,
    setId: c.setId,
    imgsz: tiled ? null : c.size,
    slice: tiled
      ? {
          match: MATCH,
          threshold: THRESHOLD,
          size: c.size,
          overlap: c.overlap / 100,
        }
      : null,
  };
}

/** The newest kept score measured exactly this way (scores newest first), else null. */
export function scoreFor(scores: readonly ValScore[], c: Combo) {
  return (
    scores.find((s) => {
      if (s.modelId !== c.modelId || s.setId !== c.setId) return false;
      if (s.settings.imgsz !== c.size) return false;
      const sl = s.settings.slice;
      if (c.mode === "full") return s.mode === "plain" && !sl;
      return (
        s.mode === "slice" &&
        !!sl &&
        sl.tile === c.size &&
        sl.stride === strideOf(c.size, c.overlap) &&
        sl.match === MATCH &&
        Math.abs(sl.threshold - THRESHOLD) < 1e-9
      );
    }) ?? null
  );
}

/** Share done of a running validation from the worker's last line (plain: batches, slice: images). */
export function valShare(p: Record<string, unknown> | null): number {
  const n = (k: string) => (typeof p?.[k] === "number" ? (p[k] as number) : 0);
  const [done, total] =
    p?.stage === "slice" ? [n("done"), n("total")] : [n("batch"), n("batches")];
  return total > 0 ? Math.min(1, done / total) : 0;
}

export const f1 = (p: number, r: number) =>
  p + r > 0 ? (2 * p * r) / (p + r) : 0;

/** UI-51 sortable columns (one number each); TP/FP/FN, AP S/M/L and Params are not. */
export const COLUMNS = [
  "mAP50",
  "mAP50-95",
  "mAP75",
  "precision",
  "recall",
  "f1",
  "ms",
] as const;
export type Column = (typeof COLUMNS)[number];

/** null: a score from before the worker gave it (shown "—"). */
export function valueOf(s: ValScore, c: Column): number | null {
  if (c === "f1") return f1(s.metrics.precision, s.metrics.recall);
  if (c === "ms") return s.detail?.ms_per_image ?? null;
  return s.metrics[c] ?? null;
}

/** ms: smaller is better; the rest larger. */
const lowBest = (c: Column) => c === "ms";

/** UI-51: the best value of each column, only when two or more rows are done. */
export function bestOf(scores: readonly (ValScore | null)[]) {
  const done = scores.filter((s): s is ValScore => !!s);
  const best = new Map<Column, number>();
  if (done.length < 2) return best;
  for (const c of COLUMNS) {
    const vs = done
      .map((s) => valueOf(s, c))
      .filter((v): v is number => v !== null);
    if (vs.length > 1)
      best.set(c, lowBest(c) ? Math.min(...vs) : Math.max(...vs));
  }
  return best;
}

/** UI-51 order: by `col` (done rows only, no value last), unfinished rows at the end in run order. */
export function sortRows<T extends { score: ValScore | null }>(
  rows: readonly T[],
  col: Column,
  desc: boolean,
): T[] {
  const done = rows.filter((r) => r.score);
  const rest = rows.filter((r) => !r.score);
  done.sort((a, b) => {
    const [x, y] = [valueOf(a.score!, col), valueOf(b.score!, col)];
    if (x === null || y === null)
      return (x === null ? 1 : 0) - (y === null ? 1 : 0);
    return desc ? y - x : x - y;
  });
  return [...done, ...rest];
}

/** UI-51 TP/FP/FN at conf 0.25 (A1 "틀림 셈"): from the confusion matrix when kept (it also has
 * the FP of classes with no truth in the set), else the per-class sums; null before A1. */
export function tally(
  s: ValScore,
): { tp: number; fp: number; fn: number } | null {
  const m = s.detail?.confusion?.matrix;
  if (m && m.length > 1) {
    const n = m.length - 1;
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++) {
        if (i === n && j === n) continue;
        if (i === j) tp += m[i][j];
        else {
          // Wrong class or a box with no truth counts as FP of the prediction, a miss as FN.
          if (j < n) fp += m[i][j];
          if (i < n) fn += m[i][j];
        }
      }
    return { tp, fp, fn };
  }
  if (s.perClass.length === 0 || s.perClass[0].tp === undefined) return null;
  return s.perClass.reduce(
    (a, c) => ({
      tp: a.tp + (c.tp ?? 0),
      fp: a.fp + (c.fp ?? 0),
      fn: a.fn + (c.fn ?? 0),
    }),
    { tp: 0, fp: 0, fn: 0 },
  );
}

/** "0.41" → ".41" (UI-51 AP S/M/L), "—" when the set has no box of that size. */
export const apShort = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : v.toFixed(2).replace(/^0(?=\.)/, "");

/** 2,572,280 → "2.6M", 812,000 → "812K". */
export const paramsShort = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}K`;

/** UI-52 matrix cell shade: 0 = the surface, then five steps of one colour (design .cmc --a). */
export function shade(n: number, max: number): number {
  if (n <= 0 || max <= 0) return 0;
  const steps = [10, 22, 36, 54, 72];
  return steps[Math.min(4, Math.floor((n / max) * 5 - 1e-9))];
}

/** UI-48·50 "my models": each run's best.pt and the imported ones (official weights aren't here). */
export const myModels = (models: readonly Model[]) =>
  models.filter((m) => m.source === "imported" || m.kind === "best");

/** A model's name: the one given in Models (UI-54·55), else its run's "Training N" or the file. */
export const modelName = (
  m: Model,
  numbers: ReadonlyMap<string, number>,
  runName: (n: number) => string,
) =>
  m.name ??
  (m.runId
    ? runName(numbers.get(m.runId) ?? 0)
    : (m.originalName ?? "").replace(/\.pt$/i, ""));
