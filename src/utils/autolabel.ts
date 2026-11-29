/** Stride of a tile, as Rust's `slice_of` sends it: the tile less its overlap, at least 1px. */
export const strideOf = (size: number, overlap: number) =>
  Math.min(size, Math.max(1, Math.round(size * (1 - overlap))));

/** Tiles along one side (tiling-v1 `axis`): one when it fits, else steps plus the last tile at the edge. */
const along = (side: number, size: number, stride: number) =>
  side <= size ? 1 : Math.ceil((side - size) / stride) + 1;

/** UI-16 example: tiles across and down a `w`×`h` image. */
export function tileGrid(w: number, h: number, size: number, overlap: number) {
  const s = strideOf(size, overlap);
  return { x: along(w, size, s), y: along(h, size, s) };
}

/** Image and tile sizes the worker takes (multiple of 32, UI-16 range). */
export const sizeOk = (v: number) =>
  Number.isInteger(v) && v >= 320 && v <= 1920 && v % 32 === 0;

/** Seconds left at the pace so far; null until the first image is done. */
export function secondsLeft(
  startedAt: number,
  now: number,
  done: number,
  total: number,
) {
  if (done <= 0 || now <= startedAt) return null;
  return Math.max(
    1,
    Math.round((((now - startedAt) / done) * (total - done)) / 1000),
  );
}

/** UI-16 advanced settings as the sheet opens. */
export const AUTOLABEL_ADVANCED = {
  conf: 0.25 as number | null,
  wbfIou: 0.55 as number | null,
  mergeIou: 0.5 as number | null,
  /** 8 px suggested (A1 report; not measured, ADR-008). */
  edgeMargin: 8 as number | null,
  perClassMax: null as number | null,
  batch: null as number | null,
  addToHuman: false,
};

/** D3 "n changed": how many advanced settings left their opening value. */
export const autolabelAdvancedChanged = (v: typeof AUTOLABEL_ADVANCED) =>
  (
    Object.keys(AUTOLABEL_ADVANCED) as (keyof typeof AUTOLABEL_ADVANCED)[]
  ).filter((k) => v[k] !== AUTOLABEL_ADVANCED[k]).length;
