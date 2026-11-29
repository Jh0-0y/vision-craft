import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AUTOLABEL_ADVANCED,
  autolabelAdvancedChanged,
  secondsLeft,
  sizeOk,
  strideOf,
  tileGrid,
} from "./autolabel.ts";

test("UI-16 tile example matches tiling-v1", () => {
  // 640, 20%: stride 512 → 1920 = 0,512,1024,1280 · 1080 = 0,440
  assert.equal(strideOf(640, 0.2), 512);
  assert.deepEqual(tileGrid(1920, 1080, 640, 0.2), { x: 4, y: 2 });
  assert.deepEqual(tileGrid(640, 480, 640, 0.2), { x: 1, y: 1 });
  assert.deepEqual(tileGrid(1920, 1080, 1920, 0), { x: 1, y: 1 });
  assert.deepEqual(tileGrid(1280, 1280, 640, 0), { x: 2, y: 2 });
  assert.equal(strideOf(320, 0.5), 160);
});

test("sizes are 320~1920 in 32s", () => {
  assert.ok([320, 640, 1920].every(sizeOk));
  assert.ok(![288, 650, 1952, 640.5].some(sizeOk));
});

test("time left follows the pace so far", () => {
  assert.equal(secondsLeft(0, 10_000, 0, 100), null);
  // 10 s for 20 images → 80 more take 40 s
  assert.equal(secondsLeft(0, 10_000, 20, 100), 40);
  assert.equal(secondsLeft(0, 10_000, 100, 100), 1);
});

test("autolabelAdvancedChanged counts settings that left the opening values", () => {
  assert.equal(autolabelAdvancedChanged(AUTOLABEL_ADVANCED), 0);
  assert.equal(
    autolabelAdvancedChanged({
      ...AUTOLABEL_ADVANCED,
      conf: 0.3,
      batch: 8,
      addToHuman: true,
    }),
    3,
  );
  // Cleared to empty is a change too.
  assert.equal(
    autolabelAdvancedChanged({ ...AUTOLABEL_ADVANCED, edgeMargin: null }),
    1,
  );
});
