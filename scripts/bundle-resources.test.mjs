// Test samples (malicious .pt files) must never ship: nothing under the bundled
// resources may be a .pt or a tests/ folder (docs/agents/forbidden.md).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? [p + "/", ...walk(p)] : [p];
  });

test("no .pt files or tests folders in bundled resources", () => {
  const bad = walk(join("src-tauri", "resources")).filter(
    (p) => p.endsWith(".pt") || /(^|\/)tests?\/$/.test(p),
  );
  assert.deepEqual(bad, []);
});

test("every top-level resource is bundled", () => {
  const conf = JSON.parse(
    readFileSync(join("src-tauri", "tauri.conf.json"), "utf8"),
  );
  const keys = Object.keys(conf.bundle.resources);
  const missing = readdirSync(join("src-tauri", "resources"), {
    withFileTypes: true,
  })
    .map((e) => `resources/${e.name}${e.isDirectory() ? "/" : ""}`)
    .filter((k) => !keys.includes(k));
  assert.deepEqual(missing, []);
});
