import type { VideoBox } from "@/domain/inference/apis/inference.dto";
import type { VideoInfo } from "@/domain/video/apis/video.dto";

/** Kept free after the import (Rust `RESERVE`). */
export const RESERVE = 2 * 1024 ** 3;

/** S04's numbers for every `every`-th frame. */
export function estimate(info: VideoInfo, every: number) {
  const count = Math.ceil(info.frames / every);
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
