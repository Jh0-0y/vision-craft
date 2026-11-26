import assert from "node:assert/strict";
import { test } from "node:test";

import type { ImageItem } from "@/domain/dataset/apis/dataset.dto";

import {
  NO_FILTER,
  applyFilter,
  chipCounts,
  countStates,
  pickState,
  sortImages,
  sources,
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

const images: ImageItem[] = [
  img("a", "labeled", ["car"]),
  img("b", "labeled", ["person", "car"], false),
  img("c", "labeled", ["bike"]),
  img("d", "none"),
  img("e", "negative", [], false),
  img("f", "negative"),
  { ...img("g", "labeled", ["car"]), source: "video", sourceName: "cam.mp4" },
];
const ids = (f: typeof NO_FILTER) => applyFilter(images, f).map((i) => i.id);

void test("Objects, Empty and Not Reviewed (ADR-012 decision 7)", () => {
  assert.deepEqual(ids(NO_FILTER), ["a", "b", "c", "d", "e", "f", "g"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "objects")), ["a", "c", "g"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "empty")), ["f"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "nr")), ["b", "d", "e"]);
  assert.deepEqual(ids(pickState(NO_FILTER, "reviewed")), ["a", "c", "f", "g"]);
  assert.deepEqual(countStates(images), {
    all: 7,
    objects: 3,
    empty: 1,
    reviewed: 4,
    nr: 3,
  });
});

void test("classes match any and leave Empty", () => {
  let f = pickState(NO_FILTER, "empty");
  f = toggleClass(f, "person");
  assert.equal(f.state, "all");
  f = toggleClass(f, "bike");
  assert.deepEqual(ids(f), ["b", "c"]);
  assert.ok(stateDisabled(f, "empty"));
  assert.ok(!stateDisabled(f, "objects"));
  assert.ok(!stateDisabled(f, "reviewed"));
  assert.deepEqual(ids(pickState(f, "reviewed")), ["c"]);
  assert.equal(pickState(f, "empty"), f);
  assert.deepEqual(ids(pickState(f, "objects")), ["c"]);
  f = toggleClass(toggleClass(f, "person"), "bike");
  assert.deepEqual(f.classIds, []);
  assert.ok(!stateDisabled(f, "empty"));
});

void test("source filter, and chips count what the other filters leave", () => {
  assert.deepEqual(sources(images), ["files", "video:cam.mp4"]);
  const f = { ...NO_FILTER, source: "video:cam.mp4" };
  assert.deepEqual(ids(f), ["g"]);
  assert.deepEqual(chipCounts(images, { ...f, state: "nr" }), {
    all: 1,
    objects: 1,
    empty: 0,
    reviewed: 1,
    nr: 0,
  });
  assert.deepEqual(ids({ ...NO_FILTER, source: "files", classIds: ["car"] }), [
    "a",
    "b",
  ]);
});

void test("ids filter keeps only those images, with the other filters", () => {
  assert.deepEqual(ids({ ...NO_FILTER, ids: ["c", "b", "zz"] }), ["b", "c"]);
  assert.deepEqual(ids({ ...NO_FILTER, ids: ["c", "b"], state: "nr" }), ["b"]);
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
