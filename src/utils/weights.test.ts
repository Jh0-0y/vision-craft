import assert from "node:assert/strict";
import { test } from "node:test";

import { byFamily, weightFamily } from "./weights.ts";

test("weights group by family in catalog order", () => {
  assert.equal(weightFamily("yolo11s"), "YOLO11");
  const g = byFamily(
    ["yolo26n", "yolo26s", "yolo11n", "yolo12x", "yolo11x"].map((name) => ({
      name,
    })),
  );
  assert.deepEqual(
    g.map(([f, ws]) => [f, ws.map((w) => w.name)]),
    [
      ["YOLO26", ["yolo26n", "yolo26s"]],
      ["YOLO11", ["yolo11n", "yolo11x"]],
      ["YOLO12", ["yolo12x"]],
    ],
  );
});
