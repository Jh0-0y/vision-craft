import assert from "node:assert/strict";
import { test } from "node:test";

import type { SetItem } from "../domain/training/apis/training.dto.ts";
import {
  backgroundHigh,
  buildNeedsEngine,
  canBuild,
  formProblems,
  stepProblems,
  isBanner,
  missingInVal,
  pct,
  setChips,
  addPicked,
  autoName,
  bgTarget,
  splitOf,
  overlapAlong,
  fitStride,
  fitOverlap,
  fitPx,
  overlapOk,
  overlapShare,
  startOverlap,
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
  overlap: 128,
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
      overlap: 640,
      autoPct: 31,
    }),
    ["name", "classes", "trainPct", "tileSize", "overlap", "autoPct"],
  );
  // Overlap is 0 … half the tile px: negative, over half and fractions are refused.
  for (const overlap of [-1, 321, 639, 640, 100.5])
    assert.deepEqual(
      formProblems({ ...form, overlap }),
      ["overlap"],
      `${overlap}`,
    );
  for (const overlap of [0, 128, 320])
    assert.deepEqual(formProblems({ ...form, overlap }), [], `${overlap}`);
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
  // 1920 at 640: 3 steps as with 512, 1280 / 3 → 427, starts 0,427,854,1280; 426 makes 5.
  assert.equal(fitStride(640), 427);
  assert.deepEqual(tileAxes(1920, 1080, 640, 427).x, 4);
  assert.deepEqual(tileAxes(1920, 1080, 640, 426).x, 5);
  assert.equal(fitStride(320), 229);
  assert.equal(
    tileAxes(1920, 1080, 320, 229).x,
    tileAxes(1920, 1080, 320, 256).x,
  );
  assert.equal(fitStride(1280), 640);
  assert.equal(fitStride(1920), 1920);
  // 1920 at 640 / stride 400: starts 0,400,800,1200,1280; the pulled-in last two share 560px.
  assert.equal(overlapAlong(400, 1920, 640, 400), 240);
  assert.equal(overlapAlong(1200, 1920, 640, 400), 560);
  assert.equal(overlapAlong(1280, 1920, 640, 400), 560);
  assert.equal(overlapAlong(0, 1080, 640, 400), 240);
  assert.equal(overlapAlong(440, 1080, 640, 400), 600);
  assert.equal(overlapAlong(0, 500, 640, 400), 0);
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

test("tile fields elsewhere: overlap rule, start value and the share Rust gets", () => {
  assert.ok(overlapOk(640, 320) && overlapOk(640, 0));
  assert.ok(
    !overlapOk(640, 321) && !overlapOk(640, -1) && !overlapOk(640, 1.5),
  );
  assert.ok(overlapOk(333, 166) && !overlapOk(333, 167));
  const set = { tileSize: 640, tileStride: 427 };
  assert.equal(startOverlap(640, set), 213);
  // Another size than the set's, or no set: the 80 % stride (512 at 640, 256 at 336).
  assert.equal(startOverlap(1024, set), 1024 - 800);
  assert.equal(startOverlap(640), 128);
  assert.equal(startOverlap(336, { tileSize: null, tileStride: null }), 80);
  // Rust `slice_message`/`slice_of`: stride = round(size × (1 − share)), clamped to 1…size.
  const rust = (size: number, share: number) =>
    Math.min(size, Math.max(1, Math.round(size * (1 - share))));
  for (const [size, px] of [
    [640, 213],
    [1024, 333],
    [512, 255],
  ])
    assert.equal(rust(size, overlapShare(size, px)), size - px);
  // H17 (대표님 Q59, PM table): one 1920×1080 photo; per side the fewest lines whose exact-fit
  // overlap is 20 % … half the tile, the smaller side. 640 → 200, 4 × 2 = 8 tiles (213 across
  // would make 3 lines down); 544 no longer fits with 8px. 1024 has none and keeps H13's 128.
  for (const [size, px, x, y] of [
    [320, 66, 8, 4],
    [416, 84, 6, 3],
    [512, 160, 5, 3],
    [544, 200, 5, 3],
    [608, 136, 4, 2],
    [640, 200, 4, 2],
    [704, 298, 4, 2],
    [800, 240, 3, 2],
    [896, 384, 3, 2],
    [960, 480, 3, 2],
    [1024, 128, 2, 2],
    [1280, 640, 2, 1],
  ]) {
    assert.equal(fitOverlap(size), px, `${size}`);
    assert.deepEqual(
      tileAxes(1920, 1080, size, size - px),
      { x, y },
      `${size}`,
    );
  }
  assert.deepEqual(tileAxes(1920, 1080, 640, 640 - 213), { x: 4, y: 3 });
  assert.equal(fitOverlap(1920), 0);
  // No side fits 20 % … half: H13's fit, within half the tile (1024: 1 step, not 2 at 576px).
  assert.equal(fitOverlap(1024), 128);
  assert.equal(fitOverlap(992), 64);
  assert.equal(fitOverlap(1280), 640);
  for (let size = 320; size <= 1280; size += 32)
    assert.ok(overlapOk(size, fitOverlap(size)), `${size}`);
  // H14 3: the Fit button offers its overlap below 1312 and hides from 1312 (past half) to 1920.
  for (let size = 320; size <= 1920; size += 32)
    assert.equal(fitPx(size), size < 1312 ? fitOverlap(size) : null, `${size}`);
  for (let size = 320; size <= 1920; size += 32)
    for (let px = 0; px <= size / 2; px++)
      assert.equal(rust(size, overlapShare(size, px)), size - px);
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

test("stepProblems puts each problem on its step", () => {
  assert.deepEqual(stepProblems([], false, false), [
    false,
    false,
    false,
    false,
    false,
  ]);
  assert.deepEqual(stepProblems(["name", "overlap", "seed"], false, false), [
    true,
    false,
    true,
    false,
    true,
  ]);
  assert.deepEqual(stepProblems(["autoPct"], true, true), [
    true,
    true,
    false,
    true,
    false,
  ]);
});
