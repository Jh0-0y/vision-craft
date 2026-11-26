/** Virtual image grid (H4): only rows near the view are in the DOM; all rows are the same height. */
import type { Rect } from "./selection.ts";

/** Measured from the drawn CSS grid, in px. */
export interface GridMetrics {
  cols: number;
  colW: number;
  rowH: number;
  gap: number;
  padTop: number;
  padLeft: number;
}

/** Rows `[first, last)` are drawn; the rest are spacer heights. */
export interface RowRange {
  first: number;
  last: number;
}

/** Rows that overlap the view `[top, top + height)`, plus `over` rows each side. */
export function rowRange(
  m: GridMetrics,
  count: number,
  top: number,
  height: number,
  over: number,
): RowRange {
  const rows = Math.ceil(count / m.cols);
  const pitch = m.rowH + m.gap;
  const first = Math.floor((top - m.padTop) / pitch) - over;
  const last = Math.ceil((top + height - m.padTop) / pitch) + over;

  return {
    first: Math.min(rows, Math.max(0, first)),
    last: Math.min(rows, Math.max(0, last)),
  };
}

/** Heights of the full-width spacers before and after the drawn rows; each one is followed or
 * preceded by a grid gap, so it is one gap shorter than the rows it stands for (0 for none). */
export function spacers(
  m: GridMetrics,
  count: number,
  r: RowRange,
): { before: number; after: number } {
  const rows = Math.ceil(count / m.cols);
  const pitch = m.rowH + m.gap;
  const h = (n: number) => (n > 0 ? n * pitch - m.gap : 0);

  return { before: h(r.first), after: h(rows - r.last) };
}

/** Indexes of the cells a drag box touches, in grid content coordinates. */
export function cellsIn(m: GridMetrics, count: number, box: Rect): number[] {
  const out: number[] = [];
  const pitchY = m.rowH + m.gap;
  const pitchX = m.colW + m.gap;
  const rows = Math.ceil(count / m.cols);
  const r0 = Math.max(0, Math.floor((box.top - m.padTop) / pitchY));
  const r1 = Math.min(rows - 1, Math.floor((box.bottom - m.padTop) / pitchY));
  for (let r = r0; r <= r1; r++) {
    for (let c = 0; c < m.cols; c++) {
      const i = r * m.cols + c;
      const left = m.padLeft + c * pitchX;
      const top = m.padTop + r * pitchY;
      const cell = { left, top, right: left + m.colW, bottom: top + m.rowH };
      if (i < count && overlaps(box, cell)) out.push(i);
    }
  }

  return out;
}

// Copied from selection.ts: node --test runs this file without resolving value imports.
function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}
