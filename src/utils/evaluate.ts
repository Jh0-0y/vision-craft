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

/** UI-51 numeric columns the worker gives today. */
export const COLUMNS = [
  "mAP50",
  "mAP50-95",
  "precision",
  "recall",
  "f1",
] as const;
export type Column = (typeof COLUMNS)[number];

export function valueOf(s: ValScore, c: Column): number {
  return c === "f1" ? f1(s.metrics.precision, s.metrics.recall) : s.metrics[c];
}

/** UI-51: the best value of each column, only when two or more rows are done. */
export function bestOf(scores: readonly (ValScore | null)[]) {
  const done = scores.filter((s): s is ValScore => !!s);
  const best = new Map<Column, number>();
  if (done.length < 2) return best;
  for (const c of COLUMNS)
    best.set(c, Math.max(...done.map((s) => valueOf(s, c))));
  return best;
}

/** UI-51 order: by `col` (done rows only), unfinished rows at the end in run order. */
export function sortRows<T extends { score: ValScore | null }>(
  rows: readonly T[],
  col: Column,
  desc: boolean,
): T[] {
  const done = rows.filter((r) => r.score);
  const rest = rows.filter((r) => !r.score);
  done.sort((a, b) => {
    const d = valueOf(a.score!, col) - valueOf(b.score!, col);
    return desc ? -d : d;
  });
  return [...done, ...rest];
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
