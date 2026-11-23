import assert from "node:assert/strict";
import { test } from "node:test";

import type { VideoInfo } from "@/domain/video/apis/video.dto";
import { RESERVE, estimate, hms } from "./video.ts";

const info = (free: number): VideoInfo => ({
  videoId: "v",
  originalName: "a.mp4",
  bytes: 1,
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 252,
  frames: 7560,
  free,
  frameBytes: 1000,
});

test("estimate keeps frames 0, N, 2N… and checks the reserve", () => {
  assert.deepEqual(estimate(info(1e12), 1), {
    count: 7560,
    bytes: 7_560_000,
    fits: true,
  });
  assert.equal(estimate(info(1e12), 7).count, 1080);
  assert.equal(estimate(info(RESERVE + 7_559_999), 1).fits, false);
});

test("hms splits seconds", () => {
  assert.deepEqual(hms(252), [0, 4, 12]);
  assert.deepEqual(hms(3725.6), [1, 2, 6]);
});
