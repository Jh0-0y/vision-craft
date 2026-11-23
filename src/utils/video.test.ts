import assert from "node:assert/strict";
import { test } from "node:test";

import type { VideoInfo } from "@/domain/video/apis/video.dto";
import type { VideoBox } from "@/domain/inference/apis/inference.dto";
import {
  MAX_BOXES,
  RESERVE,
  clock,
  estimate,
  frameAt,
  hms,
  interval,
  keepFrames,
  timeOf,
} from "./video.ts";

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

test("interval takes whole numbers within 1..frames", () => {
  assert.deepEqual(interval("all", 7.5, 100), { every: 1, ok: true });
  assert.deepEqual(interval("every", 10, 100), { every: 10, ok: true });
  assert.deepEqual(interval("every", 100, 100), { every: 100, ok: true });
  assert.deepEqual(interval("every", 2.5, 100), { every: 2, ok: false });
  assert.deepEqual(interval("every", 0, 100), { every: 1, ok: false });
  assert.deepEqual(interval("every", NaN, 100), { every: 1, ok: false });
  assert.deepEqual(interval("every", 500, 100), { every: 100, ok: false });
});

test("hms splits seconds", () => {
  assert.deepEqual(hms(252), [0, 4, 12]);
  assert.deepEqual(hms(3725.6), [1, 2, 6]);
});

test("frameAt rounds mediaTime × the exact fps, timeOf seeks to a frame's middle", () => {
  const ntsc: [number, number] = [30000, 1001];
  for (let k = 0; k < 2000; k += 7) {
    // A presented frame's mediaTime is its pts: k × 1001 / 30000.
    assert.equal(frameAt((k * 1001) / 30000, ntsc), k);
    // Seeking to the middle lands inside frame k's span.
    assert.equal(Math.floor((timeOf(k, ntsc) * 30000) / 1001), k);
  }
  assert.equal(frameAt(1.5, [60, 1]), 90);
});

test("clock writes m:ss or h:mm:ss", () => {
  assert.equal(clock(0), "0:00");
  assert.equal(clock(77.9), "1:17");
  assert.equal(clock(3725), "1:02:05");
});

test("keepFrames keeps frames up to the box limit and stops at the one that passes it", () => {
  const box = {} as VideoBox;
  const frames: VideoBox[][] = [];
  const msg = (from: number, sizes: number[]) =>
    sizes.map((n, j): [number, number, VideoBox[]] => [
      from + j,
      0,
      Array(n).fill(box),
    ]);
  assert.equal(keepFrames(frames, 0, msg(0, [2, 0, 3]), 5), 5);
  assert.deepEqual(
    frames.map((f) => f.length),
    [2, 0, 3],
  );
  assert.equal(keepFrames(frames, 5, msg(3, [0, 1, 4]), 5), 6);
  assert.deepEqual(
    frames.map((f) => f.length),
    [2, 0, 3, 0],
    "frame 4 crossed it, 5 never read",
  );
  assert.equal(MAX_BOXES, 2_000_000);
});
