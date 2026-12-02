import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isCloseKey,
  isOpenKey,
  midName,
  splitKey,
  toolbarStep,
} from "./shortcut.ts";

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

test("isOpenKey: ⌘O on macOS, Ctrl+O on Windows, nothing else", () => {
  const k = (
    key: string,
    m: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey", boolean>>,
  ) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...m,
  });
  assert.equal(isOpenKey(k("o", { metaKey: true }), true), true);
  assert.equal(isOpenKey(k("O", { metaKey: true }), true), true);
  assert.equal(isOpenKey(k("o", { ctrlKey: true }), true), false);
  assert.equal(isOpenKey(k("o", { ctrlKey: true }), false), true);
  assert.equal(isOpenKey(k("o", { metaKey: true }), false), false);
  assert.equal(
    isOpenKey(k("o", { metaKey: true, shiftKey: true }), true),
    false,
  );
  assert.equal(isOpenKey(k("p", { metaKey: true }), true), false);
});

test("midName: keeps 34 characters, then the first 20 … last 12", () => {
  const n34 = "a".repeat(30) + ".jpg";
  assert.equal(midName(n34), n34);
  const long = "site-cam-03_2026-12-02_000412_front.jpg";
  assert.equal(midName(long), "site-cam-03_2026-12-…12_front.jpg");
  assert.equal([...midName("가".repeat(40))].length, 33);
});
