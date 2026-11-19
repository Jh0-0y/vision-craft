import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PLATFORMS, total, wheelsFor } from "./engine-size.mjs";

const engine = (v, f) =>
  readFileSync(
    new URL(`../src-tauri/resources/engine/${v}/${f}`, import.meta.url),
    "utf8",
  );

for (const [variant, { wheel }] of Object.entries(PLATFORMS)) {
  test(`${variant} size.json matches its uv.lock (rerun scripts/engine-size.mjs if not)`, () => {
    const lock = engine(variant, "uv.lock");
    const json = JSON.parse(engine(variant, "size.json"));
    assert.equal(
      json.python.version,
      /^requires-python = "==([^"]+)"/m.exec(lock)[1],
    );
    assert.equal(total(json, lock, wheel), json.bytes);
  });
}

test("picks this platform's wheel and skips the project itself", () => {
  const lock = `version = 1

[[package]]
name = "app"
version = "1.0.0"
source = { virtual = "." }

[[package]]
name = "numpy"
version = "2.5.5"
wheels = [
    { url = "https://x/numpy-2.5.5-cp313-cp313-win_amd64.whl", hash = "sha256:a", size = 10 },
    { url = "https://x/numpy-2.5.5-cp313-cp313-macosx_11_0_arm64.whl", hash = "sha256:b", size = 20 },
    { url = "https://x/numpy-2.5.5-cp312-cp312-macosx_11_0_arm64.whl", hash = "sha256:c", size = 30 },
]

[[package]]
name = "torch"
version = "2.14.1+cpu"
wheels = [
    { url = "https://x/torch-2.14.1%2Bcpu-cp313-cp313-win_amd64.whl", hash = "sha256:d" },
]
`;
  assert.deepEqual(
    wheelsFor(lock, PLATFORMS["win-cpu"].wheel).map((w) => [w.file, w.size]),
    [
      ["numpy-2.5.5-cp313-cp313-win_amd64.whl", 10],
      ["torch-2.14.1+cpu-cp313-cp313-win_amd64.whl", null],
    ],
  );
  assert.throws(
    () =>
      total(
        { python: { bytes: 1 }, unsized: {} },
        lock,
        PLATFORMS["win-cpu"].wheel,
      ),
    /torch/,
  );
  assert.equal(
    total(
      {
        python: { bytes: 1 },
        unsized: { "torch-2.14.1+cpu-cp313-cp313-win_amd64.whl": 5 },
      },
      lock,
      PLATFORMS["win-cpu"].wheel,
    ),
    16,
  );
  assert.throws(
    () => wheelsFor(lock, PLATFORMS["mac-arm64"].wheel),
    /no wheel for torch/,
  );
});
