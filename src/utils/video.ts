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

/** "Skip Similar Frames" levels → the worker's block-v1 `diff` (Rust `video::DIFFS`). Set without
 * evaluation: 8 is the worker's default, 4 and 16 halve and double it. */
export const SIMILAR = { low: 4, mid: 8, high: 16 } as const;
export type Similar = keyof typeof SIMILAR;

/** UI-12's form (ADR-011 decision 8): seconds, frames per second (`"all"` = every frame), max
 * frames (`null` = no limit) and the similar level (`null` = keep every candidate). */
export type ExtractForm = {
  start: number;
  end: number;
  rate: number | "all";
  max: number | null;
  similar: Similar | null;
};

/** Mirrors Rust `video::Extract`. */
export type ExtractOptions = {
  every: number;
  range: [number, number];
  diff: number | null;
};

/** UI-12's defaults: the whole video, 1 per second, no limit, similar frames skipped. */
export function defaultForm(info: VideoInfo): ExtractForm {
  return {
    start: 0,
    end: Math.ceil(info.duration),
    rate: 1,
    max: null,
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
    (f.max === null || (Number.isInteger(f.max) && f.max >= 1));
  const base =
    f.rate === "all" ? 1 : Math.max(1, Math.round(info.fps / f.rate));
  const every =
    ok && f.max !== null
      ? Math.max(base, Math.ceil((end - start) / f.max))
      : base;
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

/** The play button's name. "Waiting" only while results can still come: a run that
 * ended (failed, stopped) with no frames is just a disabled play button (H31). */
export function playLabel(s: {
  ready: number;
  running: boolean;
  holding: boolean;
  playing: boolean;
}) {
  if ((s.running && s.ready === 0) || s.holding) return "waiting";
  return s.playing ? "pause" : "play";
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

/** `hh:mm:ss` of a time in seconds, for UI-12's range fields. */
export function hhmmss(seconds: number) {
  return hms(Math.floor(seconds))
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

/** Seconds of `h:mm:ss`, `m:ss` or `s` (each part a whole number, minutes and seconds under
 * 60 after the first part); `NaN` for anything else. */
export function parseClock(text: string) {
  const parts = text.trim().split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p)))
    return Number.NaN;
  const n = parts.map(Number);
  if (n.slice(1).some((x) => x >= 60)) return Number.NaN;
  return n.reduce((acc, x) => acc * 60 + x, 0);
}

/** Boxes the screen keeps for one run, about 100 B each in JS (≈ 200 MB). Past it the run is
 * stopped; the frames so far stay. */
export const MAX_BOXES = 2_000_000;

/** Boxes one image or one video frame may have (대표님 H24): past it inference stops as "too
 * many boxes" and what came before stays. */
export const MAX_IMAGE_BOXES = 200;

/** Keeps one `predict-video` message's frames in `frames` while the run's boxes stay within
 * `max` and each frame's within `perFrame` (PM H-3 6, H24). Returns the new count; past either
 * limit it is `Infinity`, the frame that crossed it and the rest are dropped and the run must stop. */
export function keepFrames(
  frames: VideoBox[][],
  count: number,
  incoming: [number, number, VideoBox[]][],
  max = MAX_BOXES,
  perFrame = MAX_IMAGE_BOXES,
) {
  for (const [i, , boxes] of incoming) {
    count += boxes.length;
    if (count > max || boxes.length > perFrame) return Infinity;
    frames[i] = boxes;
  }

  return count;
}
