import assert from "node:assert/strict";
import { test } from "node:test";

import type { Epoch, Run } from "../domain/training/apis/run.dto.ts";
import {
  advancedChanged,
  advancedDefaults,
  advancedProblems,
  advancedToSend,
  againChoices,
  axisOf,
  gpuHolder,
  hms,
  niceMax,
  runChip,
  runNumbers,
  seriesOf,
  smallerBatch,
  ticksOf,
  bestEpoch,
  busyJob,
  failKey,
  lendsWeights,
  linePoints,
  progressOf,
  QUIT_AT_START,
  quitAt,
  rangeOf,
  resumeFrom,
  runBanner,
  weightsOf,
  withLoss,
} from "./trainingRun.ts";

const run = (over: Partial<Run> = {}): Run => ({
  id: "r",
  setId: "s",
  startWeights: "pretrained:yolo26n.pt",
  epochs: 100,
  imgsz: 640,
  batch: 16,
  seed: 0,
  device: "mps",
  ultralytics: "8.4.215",
  state: "stopped",
  stoppedAtEpoch: 38,
  checkpointEpoch: 37,
  epochsDone: 37,
  cleaned: false,
  failCode: null,
  failReason: null,
  createdAt: 0,
  endedAt: 1,
  advanced: {},
  bestMap: null,
  hasBest: false,
  peakMemBytes: null,
  memTotalBytes: null,
  avgGpuPct: null,
  no: 1,
  bytes: 0,
  ...over,
});

test("resume starts after the checkpoint's last finished epoch", () => {
  assert.equal(resumeFrom(run()), 38);
  assert.equal(resumeFrom(run({ state: "cut", checkpointEpoch: 2 })), 3);
  assert.equal(resumeFrom(run({ checkpointEpoch: null })), null);
  assert.equal(resumeFrom(run({ state: "done" })), null);
  assert.equal(resumeFrom(run({ state: "cannot_resume" })), null);
});

test("banners by state and reason", () => {
  assert.equal(runBanner(run()), null);
  assert.equal(runBanner(run({ state: "cut" })), "cut");
  assert.equal(runBanner(run({ state: "cut", checkpointEpoch: null })), null);
  const cr = (failCode: string, failReason: string | null) =>
    run({ state: "cannot_resume", failCode, failReason });
  assert.equal(
    runBanner(cr("cannot_resume", "version_mismatch")),
    "engineChanged",
  );
  assert.equal(runBanner(cr("cannot_resume", "finished")), "notResumable");
  assert.equal(
    runBanner(cr("checkpoint_rejected", "5:bad_tensor")),
    "rejected",
  );
  assert.equal(lendsWeights(cr("cannot_resume", "path_args")), true);
  assert.equal(lendsWeights(cr("wrong_task", null)), false);
  assert.equal(lendsWeights(run()), false);
});

test("unknown failure codes read as internal", () => {
  assert.equal(failKey("out_of_memory"), "out_of_memory");
  assert.equal(failKey("something_new"), "internal");
  assert.equal(failKey(null), "internal");
});

const ep = (epoch: number, metrics: Record<string, number>): Epoch => ({
  epoch,
  metrics,
  perClass: null,
});

test("best epoch follows Ultralytics fitness", () => {
  const es = [
    ep(1, { box_loss: 2 }),
    ep(2, { mAP50: 0.9, "mAP50-95": 0.3 }),
    ep(3, { mAP50: 0.6, "mAP50-95": 0.5 }),
  ];
  assert.equal(bestEpoch(es)?.epoch, 3);
  assert.equal(bestEpoch([ep(1, { box_loss: 1 })]), null);
});

test("progress share and time left", () => {
  assert.deepEqual(progressOf(null, 10), { share: 0, left: null });
  assert.deepEqual(
    progressOf(
      {
        runId: "r",
        stage: "train",
        epoch: 2,
        batches: 10,
        batch: 5,
        batch_secs: 2,
      },
      4,
    ),
    { share: 0.375, left: (2 * 10 + 5) * 2 },
  );
  assert.equal(
    progressOf({ runId: "r", stage: "val", epoch: 4, batches: 10, batch: 3 }, 4)
      .share,
    1,
  );
});

test("chart points, range and summed loss", () => {
  const es = withLoss([
    ep(1, { box_loss: 1, cls_loss: 1 }),
    ep(2, { box_loss: 0.5, l1_loss: 0.5 }),
    ep(3, {}),
  ]);
  assert.deepEqual(
    es.map((e) => e.metrics.loss),
    [2, 1, undefined],
  );
  assert.deepEqual(rangeOf(es, ["loss"]), [0, 2]);
  assert.deepEqual(rangeOf([], ["loss"]), [0, 1]);
  assert.equal(linePoints(es, "loss", 3, [0, 2], 100, 50), "0,0 50,25");
});

test("start weights label", () => {
  assert.deepEqual(weightsOf("pretrained:yolo26s.pt"), {
    kind: "pretrained",
    name: "yolo26s",
  });
  assert.deepEqual(weightsOf("model:abc"), { kind: "model", name: "abc" });
  assert.deepEqual(weightsOf("checkpoint:r1"), {
    kind: "checkpoint",
    name: "r1",
  });
});

test("quit confirm follows only the run that sends progress", () => {
  let a = QUIT_AT_START;
  a = quitAt(a, { runId: "old", epoch: 3 });
  a = quitAt(a, { runId: "old", epoch_end: 3 });
  assert.deepEqual(a, { runId: "old", epoch: 3, done: 3 });
  // A new run before its first epoch ends has no checkpoint (PM review 2).
  a = quitAt(a, { runId: "new", epoch: 1 });
  assert.deepEqual(a, { runId: "new", epoch: 1, done: null });
  // A resumed run starting at epoch 5 holds checkpoint 4.
  a = quitAt(a, { runId: "resumed", epoch: 5 });
  assert.deepEqual(a, { runId: "resumed", epoch: 5, done: 4 });
});

void test("busyJob names the one job holding the worker", () => {
  const idle = {
    runs: [{ state: "done" as const }],
    sets: [{ set: { files: "ready" } }],
    validating: false,
    predicting: false,
    importing: false,
  };
  assert.equal(busyJob(idle), null);
  assert.equal(
    busyJob({ ...idle, runs: [{ state: "running" as const }] }),
    "training",
  );
  assert.equal(
    busyJob({ ...idle, sets: [{ set: { files: "building" } }] }),
    "tiles",
  );
  assert.equal(busyJob({ ...idle, validating: true }), "validation");
  assert.equal(busyJob({ ...idle, predicting: true }), "inference");
  assert.equal(busyJob({ ...idle, importing: true }), "import");
});

test("series by epoch and axes that don't move while a run trains", () => {
  const es = [ep(1, { mAP50: 0.1 }), ep(3, { mAP50: 0.3 })];
  assert.deepEqual(seriesOf(es, "mAP50"), [0.1, undefined, 0.3]);
  assert.deepEqual(seriesOf([], "mAP50"), []);
  assert.deepEqual(
    [0.0031, 0.01, 1.316, 2.2, 3, 7, 0].map(niceMax),
    [0.005, 0.01, 2, 2.5, 5, 10, 1],
  );
  assert.deepEqual(axisOf("score", [0.2]), [0, 1]);
  assert.deepEqual(axisOf("loss", [2.9, 1.2, undefined]), [0, 5]);
  assert.deepEqual(axisOf("lr", []), [0, 1]);
  assert.deepEqual(ticksOf([0, 1]), [0, 0.25, 0.5, 0.75, 1]);
});

test("run numbers, chips and times", () => {
  const n = runNumbers([
    run({ id: "b", createdAt: 5, no: 3 }),
    run({ id: "a", createdAt: 1, no: 1 }),
  ]);
  // Run 2 was deleted: the others keep their numbers.
  assert.deepEqual([n.get("a"), n.get("b")], [1, 3]);
  assert.equal(runChip(run({ state: "cut" })), "interrupted");
  assert.equal(
    runChip(run({ state: "cut", checkpointEpoch: null })),
    "noModel",
  );
  assert.equal(runChip(run({ state: "cannot_resume" })), "cantResume");
  assert.equal(runChip(run({ state: "no_model" })), "noModel");
  assert.equal(hms(6130), "1:42:10");
  assert.equal(smallerBatch(-1), 8);
  assert.equal(smallerBatch(16), 8);
  assert.equal(smallerBatch(1), 1);
});

test("train again: resume when it can, else these weights, else the same way", () => {
  assert.deepEqual(againChoices(run(), false), {
    resume: 38,
    newFrom: null,
    pick: "resume",
  });
  assert.deepEqual(againChoices(run({ state: "done" }), true), {
    resume: null,
    newFrom: "best",
    pick: "new",
  });
  assert.deepEqual(againChoices(run({ state: "failed" }), false), {
    resume: null,
    newFrom: "last",
    pick: "new",
  });
  const cr = run({
    state: "cannot_resume",
    failCode: "cannot_resume",
    failReason: "version_mismatch",
  });
  assert.equal(againChoices(cr, false).newFrom, "last");
  assert.deepEqual(
    againChoices(run({ state: "failed", checkpointEpoch: null }), false),
    { resume: null, newFrom: null, pick: "same" },
  );
  assert.equal(
    againChoices(
      run({ state: "cannot_resume", failCode: "checkpoint_rejected" }),
      false,
    ).newFrom,
    null,
  );
});

test("advanced: only what Ultralytics wouldn't do on its own is sent", () => {
  const v = advancedDefaults();
  assert.deepEqual(advancedToSend(v), { patience: 50 });
  assert.deepEqual(advancedProblems(v), []);
  const w = {
    ...v,
    mosaic: 0.1 + 0.2,
    patience: 100,
    optimizer: "AdamW" as const,
  };
  assert.deepEqual(advancedToSend(w), { mosaic: 0.3, optimizer: "AdamW" });
  assert.deepEqual(advancedDefaults({ patience: 7 }).patience, 7);
  assert.deepEqual(
    advancedProblems({
      ...v,
      workers: 17,
      lr0: 0,
      patience: 1.5,
      degrees: NaN,
    }),
    ["patience", "workers", "lr0", "degrees"],
  );
});

test("advancedChanged counts fields, optimizer and seed that left the defaults", () => {
  const v = advancedDefaults();
  assert.equal(advancedChanged(v, 0, 0), 0);
  assert.equal(
    advancedChanged({ ...v, patience: 10, optimizer: "SGD" }, 0, 0),
    2,
  );
  assert.equal(advancedChanged(v, 7, 0), 1);
  // A run brought back with Ultralytics' own patience counts as changed.
  assert.equal(advancedChanged(advancedDefaults({ patience: 100 }), 0, 0), 1);
});

test("gpuHolder: auto-label first, then the run with its live epoch, else other", () => {
  const run = { id: "r1", epochs: 100, checkpointEpoch: 13 };
  assert.deepEqual(gpuHolder({ done: 3, total: 9 }, run, null), {
    kind: "autolabel",
    done: 3,
    total: 9,
  });
  assert.deepEqual(gpuHolder(null, run, { runId: "r1", epoch: 15 }), {
    kind: "run",
    id: "r1",
    epoch: 15,
    epochs: 100,
    kept: 13,
  });
  // Another run's progress, or none: one past the checkpoint.
  assert.equal(
    (gpuHolder(null, run, { runId: "r2", epoch: 3 }) as { epoch: number })
      .epoch,
    14,
  );
  assert.equal(
    (
      gpuHolder(null, { ...run, checkpointEpoch: null }, null) as {
        epoch: number;
      }
    ).epoch,
    1,
  );
  assert.deepEqual(gpuHolder(null, undefined, null), { kind: "other" });
});
