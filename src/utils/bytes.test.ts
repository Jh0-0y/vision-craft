import assert from "node:assert/strict";
import { test } from "node:test";

import { formatBytes } from "./bytes.ts";

test("formatBytes keeps one decimal under 10", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(999), "999 B");
  assert.equal(formatBytes(5_544_453), "5.5 MB");
  assert.equal(formatBytes(20_422_725), "20 MB");
  assert.equal(formatBytes(1_006_109_799), "1.0 GB");
  assert.equal(formatBytes(2_400_000_000), "2.4 GB");
});
