import assert from "node:assert/strict";
import { test } from "node:test";

import { cellsIn, rowRange, spacers } from "./virtualGrid.ts";

// 5 columns of 200×176 cells, 12 px gaps, 16 px padding: rows start at 16, 204, 392, …
const m = { cols: 5, colW: 200, rowH: 176, gap: 12, padTop: 16, padLeft: 16 };

void test("rowRange takes the rows in view plus overscan, clamped to the list", () => {
  // 10 000 images = 2000 rows. A 600 px view at the top shows rows 0–3.
  assert.deepEqual(rowRange(m, 10_000, 0, 600, 0), { first: 0, last: 4 });
  assert.deepEqual(rowRange(m, 10_000, 0, 600, 3), { first: 0, last: 7 });
  // Scrolled to row 100's top: rows 100–103 in view.
  const top = 16 + 100 * 188;
  assert.deepEqual(rowRange(m, 10_000, top, 600, 2), { first: 98, last: 106 });
  // The end: never past the last row.
  assert.deepEqual(rowRange(m, 10_000, 2000 * 188, 600, 3), {
    first: 1996,
    last: 2000,
  });
  // A short list draws everything, an empty one nothing.
  assert.deepEqual(rowRange(m, 7, 0, 600, 3), { first: 0, last: 2 });
  assert.deepEqual(rowRange(m, 0, 0, 600, 3), { first: 0, last: 0 });
});

void test("spacers keep the full scroll height: spacers + drawn rows = all rows", () => {
  const count = 10_000;
  const all = 2000 * 188 - 12; // 2000 rows and the 1999 gaps between them
  for (const r of [
    { first: 0, last: 7 },
    { first: 98, last: 106 },
    { first: 1997, last: 2000 },
  ]) {
    const s = spacers(m, count, r);
    const drawn = (r.last - r.first) * 188 - 12;
    // Each non-empty spacer adds one gap between it and the drawn rows.
    const gaps = (s.before > 0 ? 12 : 0) + (s.after > 0 ? 12 : 0);
    assert.equal(s.before + s.after + drawn + gaps, all);
  }
  assert.deepEqual(spacers(m, count, { first: 0, last: 2000 }), {
    before: 0,
    after: 0,
  });
  // A partly filled last row still counts as a row.
  assert.deepEqual(spacers(m, 11, { first: 0, last: 1 }), {
    before: 0,
    after: 2 * 188 - 12,
  });
});

void test("cellsIn finds cells under a drag box, drawn or not, and skips gaps", () => {
  // Box over the first cell only.
  assert.deepEqual(
    cellsIn(m, 100, { left: 20, top: 20, right: 30, bottom: 30 }),
    [0],
  );
  // Box in the gap between cells 0 and 1 touches nothing.
  assert.deepEqual(
    cellsIn(m, 100, { left: 217, top: 20, right: 227, bottom: 30 }),
    [],
  );
  // From cell 1 down to row 50 (far outside any drawn rows), columns 1–2.
  const hit = cellsIn(m, 1000, {
    left: 230,
    top: 20,
    right: 450,
    bottom: 16 + 50 * 188 + 10,
  });
  assert.equal(hit.length, 51 * 2);
  assert.deepEqual(hit.slice(0, 4), [1, 2, 6, 7]);
  assert.deepEqual(hit.slice(-2), [251, 252]);
  // Past the last image of a partly filled row: no index beyond the list.
  assert.deepEqual(
    cellsIn(m, 6, { left: 0, top: 200, right: 2000, bottom: 300 }),
    [5],
  );
});

void test("rowRange with an outer scroller: the view's top is above the grid or below it (H15)", () => {
  // The grid starts 300 px down a sheet body that is 600 px tall: rows 0–1 show, plus overscan.
  assert.deepEqual(rowRange(m, 10_000, -300, 600, 3), { first: 0, last: 5 });
  // The grid is far below the view: nothing is drawn until it comes near.
  assert.deepEqual(rowRange(m, 10_000, -5000, 600, 3), { first: 0, last: 0 });
});
