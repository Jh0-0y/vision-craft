import assert from "node:assert/strict";
import { test } from "node:test";

import { isCloseKey, splitKey, toolbarStep } from "./shortcut.ts";

test("splitKey takes the trailing key off a label", () => {
  assert.deepEqual(splitKey("박스 그리기 (B)"), ["박스 그리기", "B"]);
  assert.deepEqual(splitKey("사이드바 숨기기 (⌃⌘S)"), [
    "사이드바 숨기기",
    "⌃⌘S",
  ]);
  assert.deepEqual(splitKey("목록"), ["목록", ""]);
  assert.deepEqual(splitKey("이미지 (2) 보기"), ["이미지 (2) 보기", ""]);
});

test("isCloseKey takes ⌘. on macOS and Ctrl+W on Windows only", () => {
  const k = (
    key: string,
    mods: Partial<
      Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>
    > = {},
  ) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });
  assert.equal(isCloseKey(k(".", { metaKey: true }), true), true);
  assert.equal(isCloseKey(k(".", { ctrlKey: true }), true), false);
  assert.equal(isCloseKey(k("w", { ctrlKey: true }), true), false);
  assert.equal(
    isCloseKey(k(".", { metaKey: true, shiftKey: true }), true),
    false,
  );
  assert.equal(isCloseKey(k("w", { ctrlKey: true }), false), true);
  assert.equal(isCloseKey(k("W", { ctrlKey: true }), false), true);
  assert.equal(
    isCloseKey(k("w", { ctrlKey: true, altKey: true }), false),
    false,
  );
  assert.equal(isCloseKey(k(".", { metaKey: true }), false), false);
  assert.equal(isCloseKey(k("w"), false), false);
});

void test("toolbar ←→ moves to the next enabled button and wraps", () => {
  const on = [true, false, true, true];
  assert.equal(toolbarStep(on, 0, 1), 2);
  assert.equal(toolbarStep(on, 3, 1), 0);
  assert.equal(toolbarStep(on, 0, -1), 3);
  assert.equal(toolbarStep(on, 2, -1), 0);
  assert.equal(toolbarStep([false, false], 0, 1), 0);
});
