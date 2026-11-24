import type { VideoBox } from "@/domain/inference/apis/inference.dto";
import type { VideoInfo } from "@/domain/video/apis/video.dto";

/** Kept free after the import (Rust `RESERVE`). */
export const RESERVE = 2 * 1024 ** 3;

/** S04's numbers for every `every`-th of `frames` frames (the whole video by default). */
export function estimate(info: VideoInfo, every: number, frames = info.frames) {
  const count = Math.ceil(frames / every);
  const bytes = count * info.frameBytes;

  return { count, bytes, fits: bytes + RESERVE <= info.free };
}

/** S04's interval: every frame (`all`) or every `n`-th, kept within 1..frames. `ok` is false
 * for a fraction or a number out of range, which can't start. */
export function interval(mode: "all" | "every", n: number, frames: number) {
  const ok = mode === "all" || (Number.isInteger(n) && n >= 1 && n <= frames);
  const every =
    mode === "all" ? 1 : Math.min(Math.max(1, Math.trunc(n) || 1), frames);

  return { every, ok };
}

/** "Skip Similar Frames" levels → the worker's block-v1 `diff` (Rust `video::DIFFS`). Set without
 * evaluation: 8 is the worker's default, 4 and 16 halve and double it. */
export const SIMILAR = { low: 4, mid: 8, high: 16 } as const;
export type Similar = keyof typeof SIMILAR;

/** S04's form (ADR-011 decision 8): seconds, frames per second (`"all"` = every frame), max
 * frames and the similar level (`null` = keep every candidate). */
export type ExtractForm = {
  start: number;
  end: number;
  rate: number | "all";
  max: number;
  similar: Similar | null;
};

/** Mirrors Rust `video::Extract`. */
export type ExtractOptions = {
  every: number;
  range: [number, number];
  diff: number | null;
};

/** S04's defaults: the whole video, 1 per second, up to 500, similar frames skipped. */
export function defaultForm(info: VideoInfo): ExtractForm {
  return {
    start: 0,
    end: Math.ceil(info.duration),
    rate: 1,
    max: 500,
    similar: "mid",
  };
}

/** The form as the worker's options (ai-spec "extract-frames v2"): seconds → frame numbers,
 * `every = max(1, round(fps / rate))`, raised so at most `max` frames are kept. `count` is
 * exact without skipping, the most there can be with it. `ok` is false for a range or max the
 * worker would refuse. */
export function extractOf(info: VideoInfo, f: ExtractForm) {
  const start = Math.max(0, Math.floor(f.start * info.fps));
  const end = Math.min(Math.ceil(f.end * info.fps), info.frames);
  const ok =
    Number.isFinite(f.start) &&
    Number.isFinite(f.end) &&
    f.start >= 0 &&
    start < end &&
    Number.isInteger(f.max) &&
    f.max >= 1;
  const base =
    f.rate === "all" ? 1 : Math.max(1, Math.round(info.fps / f.rate));
  const every = ok ? Math.max(base, Math.ceil((end - start) / f.max)) : base;
  const extract: ExtractOptions = {
    every,
    range: [start, end],
    diff: f.similar ? SIMILAR[f.similar] : null,
  };

  return {
    extract,
    count: ok ? Math.ceil((end - start) / every) : 0,
    ok,
    /** Max frames widened the interval. */
    capped: every > base,
  };
}

/** "4분 12초" style parts: [hours, minutes, seconds]. */
export function hms(seconds: number): [number, number, number] {
  const s = Math.round(seconds);

  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
}

/** Frame number of a presented frame: `round(mediaTime × fps)` with the exact fraction
 * (ADR-005, experiment X6). `currentTime` is never used: it drifts off the frame. */
export function frameAt(mediaTime: number, [num, den]: [number, number]) {
  return Math.round((mediaTime * num) / den);
}

/** Where to seek to show frame `k`: the middle of its span (X6). */
export function timeOf(k: number, [num, den]: [number, number]) {
  return ((k + 0.5) * den) / num;
}

/** `m:ss` (or `h:mm:ss`) of a time in seconds. */
export function clock(seconds: number) {
  const [h, m, s] = hms(Math.floor(seconds));
  const ss = String(s).padStart(2, "0");

  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Boxes the screen keeps for one run, about 100 B each in JS (≈ 200 MB). Past it the run is
 * stopped; the frames so far stay. */
export const MAX_BOXES = 2_000_000;

/** Keeps one `predict-video` message's frames in `frames` while the run's boxes stay within
 * `max` (PM H-3 6). Returns the new count; past `max` the frame that crossed it and the rest
 * are dropped and the run must stop. */
export function keepFrames(
  frames: VideoBox[][],
  count: number,
  incoming: [number, number, VideoBox[]][],
  max = MAX_BOXES,
) {
  for (const [i, , boxes] of incoming) {
    count += boxes.length;
    if (count > max) return count;
    frames[i] = boxes;
  }

  return count;
}
