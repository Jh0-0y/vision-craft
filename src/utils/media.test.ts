import assert from "node:assert/strict";
import { test } from "node:test";

import { countRejects, mediaUrl } from "./media.ts";

void test("mediaUrl", () => {
  assert.equal(mediaUrl("s", "i"), "vcmedia://localhost/s/i");
  assert.equal(
    mediaUrl("s", "i", { thumb: true }),
    "vcmedia://localhost/s/i/thumb",
  );
  assert.equal(
    mediaUrl("s", "i", { thumb: true, windows: true }),
    "http://vcmedia.localhost/s/i/thumb",
  );
});

void test("countRejects", () => {
  assert.deepEqual(countRejects([]), []);
  assert.deepEqual(
    countRejects([
      { name: "a", code: "CORRUPT" },
      { name: "b", code: "TOO_SMALL" },
      { name: "c", code: "TOO_SMALL" },
    ]),
    [
      ["TOO_SMALL", 2],
      ["CORRUPT", 1],
    ],
  );
});
