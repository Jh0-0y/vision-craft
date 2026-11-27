import assert from "node:assert/strict";
import { test } from "node:test";

import type { ValScore } from "../domain/validation/apis/validation.dto.ts";
import {
  apShort,
  bestOf,
  type Combo,
  f1,
  newValOf,
  paramsShort,
  scoreFor,
  shade,
  sortRows,
  tally,
  valShare,
} from "./evaluate.ts";

const full: Combo = {
  modelId: "m",
  setId: "s",
  mode: "full",
  size: 640,
  overlap: 0,
};
const tiled: Combo = { ...full, mode: "tiled", size: 960, overlap: 240 };

function score(id: string, o: Partial<ValScore> = {}, map = 0.5): ValScore {
  return {
    id,
    modelId: "m",
    setId: "s",
    mode: "plain",
    settings: {
      imgsz: 640,
      batch: 16,
      conf: 0.001,
      iou: 0.7,
      max_det: 300,
      split: "val",
      slice: null,
    },
    metrics: { precision: 0.8, recall: 0.6, mAP50: 0.7, "mAP50-95": map },
    perClass: [],
    images: 1,
    instances: 1,
    namesDiffer: false,
    wideObjects: null,
    ultralytics: null,
    device: "mps",
    createdAt: 0,
    detail: null,
    ...o,
  };
}

test("the request carries Image Size, or Tile Size and Overlap", () => {
  assert.deepEqual(newValOf(full), {
    modelId: "m",
    setId: "s",
    imgsz: 640,
    slice: null,
  });
  assert.deepEqual(newValOf(tiled).slice, {
    match: "ios",
    threshold: 0.5,
    size: 960,
    overlap: 0.25,
  });
  assert.equal(newValOf(tiled).imgsz, null);
});

test("a kept score shows only for the same model, set, mode, size and overlap", () => {
  const sliced = (stride: number) =>
    score("t", {
      mode: "slice",
      settings: {
        ...score("x").settings,
        imgsz: 960,
        slice: {
          tile: 960,
          stride,
          match: "ios",
          threshold: 0.5,
          rule: "merge-v1",
          tiling: "tiling-v1",
        },
      },
    });
  const list = [sliced(720), score("new"), score("old")];
  assert.equal(scoreFor(list, full)?.id, "new", "newest first");
  assert.equal(scoreFor(list, { ...full, size: 672 }), null);
  assert.equal(scoreFor(list, { ...full, setId: "other" }), null);
  assert.equal(scoreFor(list, tiled)?.id, "t", "960 less 240px = 720");
  assert.equal(scoreFor(list, { ...tiled, overlap: 239 }), null);
  // A score kept before H12 at 20 % of 640 (stride 512) is the same as 128px now.
  const old = {
    ...sliced(512),
    settings: {
      ...sliced(512).settings,
      imgsz: 640,
      slice: { ...sliced(512).settings.slice!, tile: 640 },
    },
  };
  assert.equal(scoreFor([old], { ...tiled, size: 640, overlap: 128 })?.id, "t");
  assert.equal(scoreFor([sliced(720)], { ...tiled, mode: "full" }), null);
});

test("progress from batches or sliced images", () => {
  assert.equal(valShare(null), 0);
  assert.equal(valShare({ stage: "val", batch: 3, batches: 4 }), 0.75);
  assert.equal(valShare({ stage: "slice", done: 1, total: 4 }), 0.25);
});

test("best values need two done rows; sorting keeps unfinished rows last", () => {
  assert.equal(f1(0, 0), 0);
  assert.ok(Math.abs(f1(0.8, 0.6) - 0.6857) < 1e-4);
  assert.equal(bestOf([score("a"), null]).size, 0);
  const best = bestOf([score("a", {}, 0.4), score("b", {}, 0.6), null]);
  assert.equal(best.get("mAP50-95"), 0.6);
  const rows = [
    { k: 1, score: null },
    { k: 2, score: score("a", {}, 0.4) },
    { k: 3, score: score("b", {}, 0.6) },
  ];
  assert.deepEqual(
    sortRows(rows, "mAP50-95", true).map((r) => r.k),
    [3, 2, 1],
  );
  assert.deepEqual(
    sortRows(rows, "mAP50-95", false).map((r) => r.k),
    [2, 3, 1],
  );
});

test("A1 columns: ms best is the smallest, missing values sort last and show —", () => {
  const ms = (v: number) => ({ detail: { ms_per_image: v } });
  const best = bestOf([score("a", ms(30)), score("b", ms(12)), score("c")]);
  assert.equal(best.get("ms"), 12);
  // Only one row has AP75: nothing to compare, so no best.
  assert.equal(
    bestOf([
      score("a"),
      score("b", { metrics: { ...score("b").metrics, mAP75: 0.6 } }),
    ]).get("mAP75"),
    undefined,
  );
  const rows = [
    { k: 1, score: score("old") },
    { k: 2, score: score("a", ms(30)) },
    { k: 3, score: score("b", ms(12)) },
  ];
  assert.deepEqual(
    sortRows(rows, "ms", false).map((r) => r.k),
    [3, 2, 1],
  );
  assert.deepEqual(
    sortRows(rows, "ms", true).map((r) => r.k),
    [2, 3, 1],
  );
  assert.equal(apShort(0.41), ".41");
  assert.equal(apShort(1), "1.00");
  assert.equal(apShort(null), "—");
  assert.equal(paramsShort(2_572_280), "2.6M");
  assert.equal(paramsShort(812_000), "812K");
});

test("TP/FP/FN from the confusion matrix, else per-class sums, else nothing", () => {
  // Rows truth (car, bus, bg), columns prediction: 5 car right, 1 car called bus,
  // 2 cars missed, 3 boxes on nothing (2 car, 1 bus), 4 bus right.
  const matrix = [
    [5, 1, 2],
    [0, 4, 0],
    [2, 1, 0],
  ];
  const detail = {
    confusion: {
      conf: 0.25,
      iou: 0.45,
      labels: ["car", "bus", "background"],
      matrix,
    },
  };
  assert.deepEqual(tally(score("a", { detail })), { tp: 9, fp: 4, fn: 3 });
  const perClass = [
    {
      cls: 0,
      images: 1,
      instances: 8,
      tp: 5,
      fp: 2,
      fn: 3,
      ...score("x").metrics,
    },
    {
      cls: 1,
      images: 1,
      instances: 4,
      tp: 4,
      fp: 2,
      fn: 0,
      ...score("x").metrics,
    },
  ];
  assert.deepEqual(tally(score("b", { perClass })), { tp: 9, fp: 4, fn: 3 });
  assert.equal(tally(score("c")), null);
});

test("matrix shades: 0 is the surface, then five steps up to the largest", () => {
  assert.equal(shade(0, 92), 0);
  assert.equal(shade(1, 92), 10);
  assert.equal(shade(92, 92), 72);
  assert.equal(shade(46, 92), 36);
});
