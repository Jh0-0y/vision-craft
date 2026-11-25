/** Mirrors `validation` (src-tauri/src/domain/validation/). */

export type Match = "iou" | "ios";

/** `threshold`: 0.1..=0.9 in 0.05 steps (Rust checks again). */
export interface SliceOpts {
  match: Match;
  threshold: number;
  /** Tile Size 320~1920 in 32s; left out = the model's imgsz. */
  size?: number;
  /** Overlap 0~0.5; left out = the recorded or suggested stride. */
  overlap?: number;
}

export interface NewVal {
  modelId: string;
  setId: string;
  /** Full: Image Size 320~1920 in 32s; null = the model's imgsz. */
  imgsz?: number | null;
  slice: SliceOpts | null;
}

export interface ValSettings {
  imgsz: number;
  batch: number;
  conf: number;
  iou: number;
  max_det: number;
  split: string;
  slice: null | {
    tile: number;
    stride: number;
    match: Match;
    threshold: number;
    rule: string;
    tiling: string;
  };
}

export interface ValMetrics {
  precision: number;
  recall: number;
  mAP50: number;
  "mAP50-95": number;
}

export interface ValScore {
  id: string;
  modelId: string;
  setId: string;
  mode: "plain" | "slice";
  settings: ValSettings;
  metrics: ValMetrics;
  perClass: ({ cls: number; images: number; instances: number } & ValMetrics)[];
  images: number;
  instances: number;
  namesDiffer: boolean;
  /** Slice only: boxes wider than the tile overlap. */
  wideObjects: number | null;
  ultralytics: string | null;
  device: string;
  createdAt: number;
}

/** `job://progress` of a validation (worker line + `valId`). */
export interface ValProgress {
  valId: string;
  [field: string]: unknown;
}

/** `job://status` of a validation; `failed` carries `code` and the worker's `fields`. */
export interface ValStatus {
  valId: string;
  status: {
    state: string;
    code?: string;
    fields?: Record<string, unknown>;
  };
}
