import assert from "node:assert/strict";
import { test } from "node:test";

import { splitKey } from "./shortcut.ts";

test("splitKey takes the trailing key off a label", () => {
  assert.deepEqual(splitKey("박스 그리기 (B)"), ["박스 그리기", "B"]);
  assert.deepEqual(splitKey("사이드바 숨기기 (⌃⌘S)"), [
    "사이드바 숨기기",
    "⌃⌘S",
  ]);
  assert.deepEqual(splitKey("목록"), ["목록", ""]);
  assert.deepEqual(splitKey("이미지 (2) 보기"), ["이미지 (2) 보기", ""]);
});
