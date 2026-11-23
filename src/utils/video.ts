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
