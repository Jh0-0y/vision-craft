import assert from "node:assert/strict";
import { test } from "node:test";

import type { SetItem } from "../domain/training/apis/training.dto.ts";
import {
  backgroundHigh,
  buildNeedsEngine,
  canBuild,
  formProblems,
  isBanner,
  missingInVal,
  pct,
  setChips,
  addPicked,
  autoName,
  bgTarget,
  splitOf,
  strideOf,
  tileAxes,
  tileInput,
  toNewSet,
  type SetForm,
} from "./trainingSet.ts";

const item = (over: Partial<SetItem> = {}, files = "ready"): SetItem => ({
  set: {
    id: "s",
    name: "v1",
    datasetId: "d",
    datasetChangeNo: 1,
    seed: 0,
    valPct: 20,
    tile: null,
    tileRule: null,
    background: null,
    bgWarnPct: 50,
    classes: [],
    excludedUnlabeled: 0,
    reviewedOnly: true,
    files: files as SetItem["set"]["files"],
    createdAt: 0,
  },
  datasetChanged: false,
  missingOriginals: 0,
  runs: 0,
  trainImages: 8,
  valImages: 2,
  labelsChanged: 0,
  bytes: 0,
  background: 0,
  tiles: null,
  ...over,
});

test("chips: new only for an hour and before any run", () => {
  assert.deepEqual(setChips(item(), 1000), [{ kind: "new" }]);
  assert.deepEqual(setChips(item(), 2 * 60 * 60 * 1000), []);
  assert.deepEqual(setChips(item({ runs: 2 }), 1000), [
    { kind: "runs", count: 2 },
  ]);
});

test("chips: changed dataset, missing originals, building and failed", () => {
  assert.deepEqual(
    setChips(
      item(
        { datasetChanged: true, labelsChanged: 24, missingOriginals: 3 },
        "deleted",
      ),
      0,
    ),
    [
      { kind: "changed", labels: 24 },
      { kind: "missing", count: 3 },
    ],
  );
  assert.deepEqual(setChips(item({}, "building"), 0), [{ kind: "building" }]);
  assert.deepEqual(setChips(item({}, "failed"), 0), [{ kind: "failed" }]);
});

test("files can be built again unless an original is gone", () => {
  assert.equal(canBuild(item({}, "deleted")), true);
  assert.equal(canBuild(item({}, "failed")), true);
  assert.equal(canBuild(item({}, "ready")), false);
  assert.equal(canBuild(item({ missingOriginals: 1 }, "deleted")), false);
});

test("only a tiled set needs the engine to build", () => {
  assert.equal(buildNeedsEngine(null), false);
  assert.equal(
    buildNeedsEngine({
      size: 640,
      stride: 512,
      keepPct: 10,
      overlapPct: 20,
    }),
    true,
  );
});

const form: SetForm = {
  name: "v1",
  nameEdited: false,
  classIds: ["car"],
  trainPct: 80,
  seed: 0,
  reviewedOnly: true,
  tile: true,
  tileSize: 640,
  stride: 512,
  bg: true,
  picked: ["e0"],
  autoFill: true,
  autoPct: 10,
};

test("form checks stay inside training::create", () => {
  assert.deepEqual(formProblems(form), []);
  assert.deepEqual(
    formProblems({
      ...form,
      name: " ",
      classIds: [],
      trainPct: 97,
      tileSize: 600,
      stride: 0,
      autoPct: 31,
    }),
    ["name", "classes", "trainPct", "tileSize", "stride", "autoPct"],
  );
  // Stride is 1 … Tile Size px: 0, negative, above the tile and fractions are refused.
  for (const stride of [0, -32, 641, 100.5])
    assert.deepEqual(
      formProblems({ ...form, stride }),
      ["stride"],
      `${stride}`,
    );
  for (const stride of [1, 100, 640])
    assert.deepEqual(formProblems({ ...form, stride }), [], `${stride}`);
  // Values of an off part are ignored.
  assert.deepEqual(
    formProblems({ ...form, tile: false, tileSize: 1, bg: false, autoPct: 0 }),
    [],
  );
  assert.equal(tileInput({ ...form, tile: false }), null);
  assert.deepEqual(toNewSet(form, "d", 50), {
    name: "v1",
    datasetId: "d",
    seed: 0,
    valPct: 20,
    classIds: ["car"],
    background: { picked: ["e0"], autoFill: true, autoPct: 10 },
    tile: { size: 640, stride: 512 },
    bgWarnPct: 50,
    reviewedOnly: true,
  });
  assert.equal(toNewSet({ ...form, bg: false }, "d", 50).background, null);
});

test("sheet numbers", () => {
  assert.equal(
    autoName("11월 24일", ["Helmet", "Vest"], 4, "전체", true),
    "11월 24일 · Helmet·Vest · Tile",
  );
  assert.equal(autoName("d", ["a", "b"], 2, "all", false), "d · all");
  assert.equal(autoName("d", ["a"], 1, "all", false), "d · a");
  // The Rust tile_count table (training::tests): 1920×1080 at 640 / stride 512 → 4 × 2.
  assert.equal(strideOf(640, 20), 512);
  assert.deepEqual(tileAxes(1920, 1080, 640, 512), { x: 4, y: 2 });
  assert.deepEqual(tileAxes(1920, 1080, 1280, 1024), { x: 2, y: 1 });
  assert.deepEqual(tileAxes(1280, 720, 640, 320), { x: 3, y: 2 });
  assert.deepEqual(tileAxes(1000, 500, 320, 256), { x: 4, y: 2 });
  assert.deepEqual(tileAxes(1920, 1080, 640, 100), { x: 14, y: 6 });
  assert.equal(bgTarget(860, 10), 86);
  assert.equal(bgTarget(40, 10), 4);
  assert.deepEqual(splitOf(946, 80), { train: 757, val: 189 });
  assert.deepEqual(addPicked(["a"], ["b", "a", "x"], new Set(["a", "b"])), [
    "a",
    "b",
  ]);
});

test("warnings: banner ones, val misses and background", () => {
  const ws = [
    { kind: "classMissingInVal", classId: "truck" },
    { kind: "backgroundHigh", split: "val", pct: 60 },
    { kind: "tileBackgroundHigh", split: "train", pct: 60 },
  ] as const;
  assert.deepEqual(ws.map(isBanner), [true, false, false]);
  assert.deepEqual([...missingInVal([...ws])], ["truck"]);
  assert.equal(backgroundHigh([...ws], "train", true), true);
  assert.equal(backgroundHigh([...ws], "train", false), false);
  assert.equal(backgroundHigh([...ws], "val", true), false);
  assert.equal(pct(32, 826), 3.9);
  assert.equal(pct(0, 0), 0);
});
