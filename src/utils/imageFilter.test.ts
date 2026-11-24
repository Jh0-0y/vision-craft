import assert from "node:assert/strict";
import { test } from "node:test";

import type { ImageItem } from "@/domain/dataset/apis/dataset.dto";

import {
  NO_FILTER,
  applyFilter,
  countStates,
  pickState,
  sortImages,
  stateDisabled,
  toggleClass,
} from "./imageFilter.ts";

const img = (
  id: string,
  labelState: ImageItem["labelState"],
  classIds: string[] = [],
  reviewed = labelState !== "none",
): ImageItem => ({
  id,
  originalName: id,
  width: 1,
  height: 1,
  importedAt: 0,
  labelState,
  classIds,
  shapeCount: classIds.length,
  reviewed,
  human: true,
  source: "files",
  sourceName: null,
  frameNo: null,
  timeMs: null,
});

const images = [
  img("a", "labeled", ["car"]),
  img("b", "labeled", ["person", "car"], false),
  img("c", "labeled", ["bike"]),
  img("d", "none"),
  img("e", "negative", [], false),
];
const ids = (f: typeof NO_FILTER) => applyFilter(images, f).map((i) => i.id);

void test("review state filter and counts", () => {
  assert.deepEqual(ids(NO_FILTER), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "none")), ["d"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "unreviewed")), ["b", "e"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "reviewed")), ["a", "c"]);
  assert.deepEqual(countStates(images), {
    all: 5,
    none: 1,
    unreviewed: 2,
    reviewed: 2,
  });
});

void test("classes match any and leave no-labels", () => {
  let f = pickState(NO_FILTER, "none");
  f = toggleClass(f, "person");
  assert.equal(f.state, "all");
  f = toggleClass(f, "bike");
  assert.deepEqual(ids(f), ["b", "c"]);
  assert.ok(stateDisabled(f, "none"));
  assert.ok(!stateDisabled(f, "reviewed"));
  assert.equal(pickState(f, "none"), f);
  assert.deepEqual(ids(pickState(f, "reviewed")), ["c"]);
  f = toggleClass(toggleClass(f, "person"), "bike");
  assert.deepEqual(f.classIds, []);
  assert.ok(!stateDisabled(f, "none"));
});

void test("sorts", () => {
  const list = [
    { ...img("img10", "labeled", ["a"]) },
    { ...img("img2", "labeled", ["a", "b", "c"]) },
    { ...img("img1", "none") },
  ];
  const names = (k: Parameters<typeof sortImages>[1]) =>
    sortImages(list, k).map((i) => i.id);
  assert.deepEqual(names("imported"), ["img10", "img2", "img1"]);
  assert.deepEqual(names("newest"), ["img1", "img2", "img10"]);
  assert.deepEqual(names("name"), ["img1", "img2", "img10"]);
  assert.deepEqual(names("boxes"), ["img2", "img10", "img1"]);
  assert.deepEqual(
    list.map((i) => i.id),
    ["img10", "img2", "img1"],
    "input untouched",
  );
});
