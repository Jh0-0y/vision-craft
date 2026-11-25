import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_UV, secondsLeft, uvLine } from "./progress.ts";

test("uvLine counts a large file once it is downloaded", () => {
  let t = uvLine(NO_UV, "Downloading numpy (4.8MiB)");
  assert.equal(t.done, 0);
  t = uvLine(t, "Downloading torch (1.5GiB)");
  t = uvLine(t, " Downloaded numpy");
  assert.equal(t.done, 4.8 * 1024 ** 2);
  t = uvLine(t, " Downloaded torch");
  assert.equal(t.done, 4.8 * 1024 ** 2 + 1.5 * 1024 ** 3);
  assert.deepEqual(t.sizes, {});
});

test("uvLine ignores other lines and an end it never saw start", () => {
  const t = uvLine(NO_UV, "Prepared 2 packages in 434ms");
  assert.equal(uvLine(t, " Downloaded six"), t);
  assert.equal(uvLine(t, " + numpy==2.3.5"), t);
});

test("secondsLeft uses the speed since the start", () => {
  const start = { ms: 0, done: 0 };
  assert.equal(secondsLeft(start, 1000, 10, 100), null); // too early
  assert.equal(secondsLeft(start, 10_000, 0, 100), null); // nothing yet
  assert.equal(secondsLeft(start, 10_000, 50, 100), 10);
  assert.equal(secondsLeft(start, 10_000, 100, 100), null); // done
  // A resume counts only what came since it started.
  assert.equal(secondsLeft({ ms: 0, done: 40 }, 10_000, 60, 100), 20);
});
