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
  tileInput,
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
  valPct: 20,
  seed: 0,
  tile: true,
  tileSize: 640,
  tileOverlapPct: 20,
  bgWarnPct: 50,
};

test("form checks match training::create", () => {
  assert.deepEqual(formProblems(form), []);
  assert.deepEqual(
    formProblems({
      ...form,
      name: " ",
      valPct: 51,
      bgWarnPct: 52,
      tileSize: 600,
      tileOverlapPct: 51,
    }),
    ["name", "valPct", "bgWarnPct", "tileSize", "tileOverlapPct"],
  );
  // Tile values are ignored when tiles are off.
  assert.deepEqual(formProblems({ ...form, tile: false, tileSize: 1 }), []);
  assert.equal(tileInput({ ...form, tile: false }), null);
  assert.deepEqual(tileInput(form), { size: 640, overlapPct: 20 });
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
