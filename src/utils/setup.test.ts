import assert from "node:assert/strict";
import { test } from "node:test";

import { setupNeeded } from "./setup.ts";

const ready = {
  installed: { variant: "mac-arm64" },
  updateNeeded: false,
  choice: { variant: "mac-arm64", reason: null, gpu: null },
} as unknown as Parameters<typeof setupNeeded>[0];
const got = [
  { kind: "ffmpeg", installed: "yes" },
  { kind: "weight", installed: "yes" },
  { kind: "weight", installed: "no" },
] as const;

test("UI-02 shows while the engine, FFmpeg or the first weights are missing", () => {
  assert.equal(setupNeeded(ready, got), false, "only the first weights count");
  assert.equal(setupNeeded({ ...ready, installed: null }, got), true);
  assert.equal(setupNeeded({ ...ready, updateNeeded: true }, got), true);
  assert.equal(
    setupNeeded(
      { ...ready, installed: null, choice: { ...ready.choice, variant: null } },
      got,
    ),
    false,
    "an engine this Mac can't run is not asked for",
  );
  assert.equal(
    setupNeeded(ready, [{ kind: "ffmpeg", installed: "partial" }, got[1]]),
    true,
  );
  assert.equal(
    setupNeeded(ready, [{ kind: "ffmpeg", installed: "unavailable" }, got[1]]),
    false,
  );
  assert.equal(
    setupNeeded(ready, [got[0], { kind: "weight", installed: "no" }]),
    true,
  );
});
