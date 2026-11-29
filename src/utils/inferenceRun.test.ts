import assert from "node:assert/strict";
import { test } from "node:test";

import { type Ran, changed, summary } from "./inferenceRun.ts";

const full: Ran = {
  input: "i1",
  modelId: "m1",
  slice: false,
  size: 640,
  overlap: 128,
  match: "iou",
  threshold: 0.5,
  conf: 0.25,
};
const tiled: Ran = { ...full, slice: true };

test("the same settings differ in nothing", () => {
  assert.equal(changed(full, full).any, false);
});

test("a Full run ignores the tile fields", () => {
  const d = changed(full, { ...full, overlap: 64, threshold: 0.7 });
  assert.equal(d.any, false);
});

test("Confidence and model each count", () => {
  assert.deepEqual(changed(full, { ...full, conf: 0.4 }), {
    model: false,
    mode: false,
    size: false,
    conf: true,
    merge: false,
    any: true,
  });
  assert.equal(changed(full, { ...full, modelId: "m2" }).model, true);
});

test("another mode marks the mode, not its size", () => {
  const d = changed(full, { ...tiled, size: 1280 });
  assert.equal(d.mode, true);
  assert.equal(d.size, false);
});

test("a tiled run marks overlap as size and merge values as merge", () => {
  assert.equal(changed(tiled, { ...tiled, overlap: 64 }).size, true);
  assert.equal(changed(tiled, { ...tiled, match: "ios" }).merge, true);
  assert.equal(changed(tiled, { ...tiled, threshold: NaN }).merge, true);
});

test("the result line", () => {
  assert.equal(summary(full, "겹침"), "Full · 640px · Confidence 0.25");
  assert.equal(
    summary(tiled, "겹침"),
    "Tiled · 640px · 겹침 128px · Confidence 0.25 · IoU 0.50",
  );
});
