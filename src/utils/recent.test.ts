import assert from "node:assert/strict";
import { test } from "node:test";

import { baseName, recentRows } from "./recent.ts";

const r = (path: string, missing = false) => ({
  path,
  name: baseName(path),
  missing,
});

test("the open project first, others newest first, gone folders kept", () => {
  const { current, others } = recentRows(
    [r("/a/Cars"), r("/b/Helmets"), r("/c/Old", true)],
    "/b/Helmets",
    "폴더 없음",
  );
  assert.deepEqual(current, {
    path: "/b/Helmets",
    text: "Helmets",
    missing: false,
  });
  assert.deepEqual(
    others.map((o) => o.text),
    ["Cars", "Old — 폴더 없음"],
  );
  assert.equal(others[1].missing, true);
});

test("a shared name gets its parent folder", () => {
  const { current, others } = recentRows(
    [r("/work/2025/Wkbl"), r("C:\\data\\2024\\Wkbl", true), r("/x/Other")],
    "/work/2025/Wkbl",
    "Folder Not Found",
  );
  assert.equal(current.text, "Wkbl — 2025");
  assert.deepEqual(
    others.map((o) => o.text),
    ["Wkbl — 2024 — Folder Not Found", "Other"],
  );
});

test("no recent list: the open project alone", () => {
  const { current, others } = recentRows([], "/p/Solo", "x");
  assert.equal(current.text, "Solo");
  assert.deepEqual(others, []);
});
