/** Mirrors `inference` (src-tauri/src/domain/inference/). */
import type { Failure } from "@/domain/model_import/apis/model_import.dto";
import type { SliceOpts } from "@/domain/validation/apis/validation.dto";

export type ProbeReject =
  | "UNSUPPORTED_FORMAT"
  | "TOO_SMALL"
  | "TOO_LARGE"
  | "FILE_TOO_BIG"
  | "TRUNCATED_JPEG"
  | "CMYK_JPEG"
  | "CORRUPT"
  | "UNREADABLE"
  | "SYMLINK"
  | "NOT_FILE";

export interface ProbeImage {
  id: string;
  width: number;
  height: number;
  /** Outside text: render as text only. */
  originalName: string;
}

export type Picked =
  | { kind: "image"; image: ProbeImage }
  | { kind: "rejected"; reason: ProbeReject };

/** `imageId`: a dataset image or a probe image. */
export interface NewPredict {
  /** A model's ID or `pretrained:<file>` (an official weight). */
  modelId: string;
  imageId: string;
  slice: SliceOpts | null; /** Full Image Size; left out = the model's. */
  imgsz?: number;
  /** Confidence 0.05~0.95; left out = 0.25. */
  conf?: number;
}

export interface Box {
  cls: number;
  conf: number;
  /** Original pixels, origin top left. */
  xyxy: [number, number, number, number];
}

export interface Prediction {
  width: number;
  height: number;
  /** Outside text: render as text only. */
  names: string[];
  boxes: Box[];
  settings: Record<string, unknown>;
  tiles: number;
  timing: Record<string, number>;
}

export type PredictOutcome =
  | { kind: "done"; prediction: Prediction }
  | { kind: "stopped" }
  | { kind: "failed"; failure: Failure };

/** Mirrors `inference::video` (src-tauri/src/domain/inference/video.rs). */
export interface ProbeVideo {
  id: string;
  /** As played; the boxes use these pixels. */
  width: number;
  height: number;
  /** `[numerator, denominator]`. */
  fps: [number, number];
  frames: number;
  /** Seconds. */
  duration: number;
  converted: boolean;
  /** Outside text: render as text only. */
  originalName: string;
}

export type PickedVideo =
  | { kind: "video"; video: ProbeVideo }
  | { kind: "rejected"; reason: string }
  | { kind: "stopped" };

export interface NewPredictVideo {
  modelId: string;
  videoId: string;
  slice: SliceOpts | null; /** Full Image Size; left out = the model's. */
  imgsz?: number;
  /** Confidence 0.05~0.95; left out = 0.25. */
  conf?: number;
}

/** `[cls, conf, x1, y1, x2, y2]` in the played video's pixels. */
export type VideoBox = [number, number, number, number, number, number];

/** One channel message: a `predict-video` progress line. Frames come once each, in order. */
export interface VideoFrames {
  done: number;
  total: number;
  /** Real inference frames per second so far. */
  fps: number | null;
  /** First message only. */
  names: string[] | null;
  /** `[frame number, ms, boxes]`. */
  frames: [number, number, VideoBox[]][];
}

export type VideoOutcome =
  | {
      kind: "done";
      decoded: number;
      names: string[];
      settings: Record<string, unknown>;
      timing: Record<string, number>;
    }
  | { kind: "stopped" }
  | { kind: "failed"; failure: Failure };
