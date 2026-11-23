import assert from "node:assert/strict";
import { test } from "node:test";

import { confOk, shortName, sliceThresholdOk } from "./scores.ts";

test("slice threshold is 0.1 to 0.9 in 0.05 steps", () => {
  for (const ok of [0.1, 0.15, 0.5, 0.85, 0.9])
    assert.ok(sliceThresholdOk(ok), `${ok}`);
  for (const bad of [0.05, 0.95, 0.52, NaN, 1])
    assert.ok(!sliceThresholdOk(bad), `${bad}`);
});

test("long names keep their head", () => {
  assert.equal(shortName("a.pt"), "a.pt");
  assert.equal(shortName("x".repeat(50), 10), `${"x".repeat(9)}…`);
});

test("confidence filter starts at the worker's 0.25", () => {
  assert.ok(confOk(0.25) && confOk(1) && confOk(0.6));
  assert.ok(!confOk(0.2) && !confOk(1.1) && !confOk(NaN));
});
