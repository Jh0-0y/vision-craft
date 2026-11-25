import assert from "node:assert/strict";
import { test } from "node:test";

import type { ValScore } from "../domain/validation/apis/validation.dto.ts";
import {
  bestOf,
  type Combo,
  f1,
  newValOf,
  scoreFor,
  sortRows,
  valShare,
} from "./evaluate.ts";

const full: Combo = {
  modelId: "m",
  setId: "s",
  mode: "full",
  size: 640,
  overlap: 20,
};
const tiled: Combo = { ...full, mode: "tiled", size: 960, overlap: 25 };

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
  assert.equal(scoreFor(list, tiled)?.id, "t", "960 less 25% = 720");
  assert.equal(scoreFor(list, { ...tiled, overlap: 20 }), null);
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
