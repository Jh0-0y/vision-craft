/** Mirrors `inference` (src-tauri/src/domain/inference/). */
import type { Failure } from "@/domain/model_import/apis/model_import.dto";
import type { SliceOpts } from "@/domain/validation/apis/validation.dto";

export type ProbeReject =
  | "UNSUPPORTED_FORMAT"
  | "TOO_SMALL"
  | "TOO_LARGE"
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
  modelId: string;
  imageId: string;
  slice: SliceOpts | null;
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
