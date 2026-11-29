import assert from "node:assert/strict";
import { test } from "node:test";

import { josa } from "./josa.ts";

test("josa picks by the last Hangul syllable", () => {
  assert.equal(josa("사람", "을/를"), "을");
  assert.equal(josa("자동차", "을/를"), "를");
  assert.equal(josa("학습 데이터", "은/는"), "는");
});

test("josa reads a final digit aloud", () => {
  assert.equal(josa("GTX 1080", "은/는"), "은");
  assert.equal(josa("학습 2", "을/를"), "를");
  assert.equal(josa("v3", "을/를"), "을");
});

test("josa keeps both after a Latin letter or symbol", () => {
  assert.equal(josa("person", "을/를"), "을(를)");
  assert.equal(josa("box!", "은/는"), "은(는)");
  assert.equal(josa("", "을/를"), "을(를)");
});
