import { useEffect, useState } from "react";

import {
  type GridMetrics,
  type RowRange,
  rowRange,
  spacers,
} from "@/utils/virtualGrid";

/** Rows drawn above and below the view, so Tab and small scrolls land on drawn cells. */
const OVERSCAN = 3;
/** Cells drawn before the grid is measured (more than fit on a large screen). */
const FIRST_CELLS = 100;

/** Column count and cell size from the drawn CSS grid; null while no `[data-id]` cell is drawn. */
export function measureGrid(g: HTMLElement): GridMetrics | null {
  const cs = getComputedStyle(g);
  const cols = cs.gridTemplateColumns.split(" ");
  let rowH = 0;
  for (const c of g.querySelectorAll<HTMLElement>("[data-id]")) {
    rowH = Math.max(rowH, c.getBoundingClientRect().height);
  }
  if (rowH === 0) return null;

  return {
    cols: cols.length,
    colW: parseFloat(cols[0]),
    rowH,
    gap: parseFloat(cs.rowGap),
    padTop: parseFloat(cs.paddingTop),
    padLeft: parseFloat(cs.paddingLeft),
  };
}

/** The grid itself when it scrolls, else its nearest scrolling ancestor (a sheet body, a page). */
function scrollerOf(g: HTMLElement): HTMLElement {
  for (let e: HTMLElement | null = g; e; e = e.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  }

  return document.documentElement;
}

/** The scroller's view in grid content coordinates. */
function viewOf(g: HTMLElement, s: HTMLElement) {
  const top =
    s === g
      ? g.scrollTop
      : s.getBoundingClientRect().top - g.getBoundingClientRect().top;

  return { top, height: s.clientHeight };
}

/** Virtual grid (H4, H15): every cell is the same size and carries `data-id`; only rows near the
 * view are drawn, with full-width spacers for the rest. `onScroll` hears each scroll with the
 * rows drawn before it. */
export function useVirtualGrid(
  count: number,
  onScroll?: (drawn: RowRange) => void,
) {
  const [grid, setGrid] = useState<HTMLElement | null>(null);
  const [metrics, setMetrics] = useState<GridMetrics | null>(null);
  const [view, setView] = useState({ top: 0, height: 0 });

  // Re-measure when the grid's size changes (window, inspector); cells only change size with it.
  useEffect(() => {
    if (!grid) return;
    const s = scrollerOf(grid);
    const ro = new ResizeObserver(() => {
      setMetrics(measureGrid(grid));
      setView(viewOf(grid, s));
    });
    ro.observe(grid);
    if (s !== grid) ro.observe(s);

    return () => ro.disconnect();
  }, [grid]);
  // A resize while no cell was drawn (a new search still loading) measures nothing: measure the
  // first cells once they are drawn, or only those 100 would ever show.
  useEffect(() => {
    if (!grid || metrics || count === 0) return;
    const f = setTimeout(() => {
      const m = measureGrid(grid);
      if (m) setMetrics(m);
    });

    return () => clearTimeout(f);
  }, [grid, metrics, count]);

  const range = metrics
    ? rowRange(metrics, count, view.top, view.height, OVERSCAN)
    : null;
  // Re-renders only when the drawn rows change, not on every scroll event.
  useEffect(() => {
    if (!grid || !metrics || !range) return;
    const s = scrollerOf(grid);
    const on = () => {
      onScroll?.(range);
      const next = viewOf(grid, s);
      const r = rowRange(metrics, count, next.top, next.height, OVERSCAN);
      if (r.first !== range.first || r.last !== range.last) setView(next);
    };
    s.addEventListener("scroll", on, { passive: true });

    return () => s.removeEventListener("scroll", on);
  });

  return {
    ref: setGrid,
    grid,
    metrics,
    range,
    from: metrics && range ? range.first * metrics.cols : 0,
    to: metrics && range ? range.last * metrics.cols : FIRST_CELLS,
    pad:
      metrics && range
        ? spacers(metrics, count, range)
        : { before: 0, after: 0 },
  };
}
