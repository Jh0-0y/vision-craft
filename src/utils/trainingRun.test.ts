import assert from "node:assert/strict";
import { test } from "node:test";

import type { Epoch, Run } from "../domain/training/apis/run.dto.ts";
import {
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
