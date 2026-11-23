import type { VideoInfo } from "@/domain/video/apis/video.dto";

/** Kept free after the import (Rust `RESERVE`). */
export const RESERVE = 2 * 1024 ** 3;

/** S04's numbers for every `every`-th frame. */
export function estimate(info: VideoInfo, every: number) {
  const count = Math.ceil(info.frames / every);
  const bytes = count * info.frameBytes;

  return { count, bytes, fits: bytes + RESERVE <= info.free };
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
