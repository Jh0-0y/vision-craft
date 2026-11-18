import assert from "node:assert/strict";
import { test } from "node:test";

import type { ImageItem } from "@/domain/dataset/apis/dataset.dto";

import {
  NO_FILTER,
  applyFilter,
  pickState,
  stateDisabled,
  toggleClass,
} from "./imageFilter.ts";

const img = (
  id: string,
  labelState: ImageItem["labelState"],
  classIds: string[] = [],
): ImageItem => ({
  id,
  originalName: id,
  width: 1,
  height: 1,
  importedAt: 0,
  labelState,
  classIds,
  shapeCount: classIds.length,
});

const images = [
  img("a", "labeled", ["car"]),
  img("b", "labeled", ["person", "car"]),
  img("c", "labeled", ["bike"]),
  img("d", "none"),
  img("e", "negative"),
];
const ids = (f: typeof NO_FILTER) => applyFilter(images, f).map((i) => i.id);

void test("state filter", () => {
  assert.deepEqual(ids(NO_FILTER), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "none")), ["d"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "negative")), ["e"]);
});

void test("classes match any and force labeled", () => {
  let f = pickState(NO_FILTER, "negative");
  f = toggleClass(f, "person");
  assert.equal(f.state, "labeled");
  f = toggleClass(f, "bike");
  assert.deepEqual(ids(f), ["b", "c"]);
  assert.ok(stateDisabled(f, "none"));
  assert.ok(stateDisabled(f, "negative"));
  assert.ok(!stateDisabled(f, "all"));
  assert.equal(pickState(f, "none"), f);
  assert.deepEqual(ids(pickState(f, "all")), ["b", "c"]);
  f = toggleClass(toggleClass(f, "person"), "bike");
  assert.deepEqual(f.classIds, []);
  assert.ok(!stateDisabled(f, "none"));
});
