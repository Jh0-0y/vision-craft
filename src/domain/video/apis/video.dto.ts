/** Mirrors `Info`, `Picked` and `Outcome` in src-tauri/src/domain/video/mod.rs. */
export type VideoInfo = {
  videoId: string;
  originalName: string;
  bytes: number;
  width: number;
  height: number;
  fps: number;
  /** Seconds. */
  duration: number;
  frames: number;
  /** Free bytes in the workspace when picked. */
  free: number;
  /** Estimated PNG bytes per frame. */
  frameBytes: number;
};

export type Picked =
  | ({ kind: "staged" } & VideoInfo)
  | {
      kind: "rejected";
      originalName: string;
      path: string;
      bytes: number;
      reason: string;
    };

export type VideoOutcome =
  | { kind: "done"; images: number; skipped: number }
  | { kind: "stopped" }
  | { kind: "failed"; reason: string };

export const VIDEO_PROGRESS = "video://progress";

export type VideoProgress = {
  videoId: string;
  done: number;
  total: number;
  saved: number;
  /** Candidates skipped as too like the last saved frame. */
  skipped: number;
};
