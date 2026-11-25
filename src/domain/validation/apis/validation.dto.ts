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
  /** From P15a (A1 worker); absent on older scores. */
  mAP75?: number;
}

/** UI-52: one wrong box (A1 worker report); `xyxy` in original pixels. */
export interface WrongBox {
  kind: "wrong_class" | "fp" | "fn";
  /** wrong_class·fp: the predicted class, fn: the true class (model class numbers). */
  cls: number;
  xyxy: [number, number, number, number];
  true_cls?: number;
  true_xyxy?: [number, number, number, number];
}

/** A wrong image; Rust swaps the worker's path for the image (null when none matches). */
export interface WrongImage {
  image_id: string | null;
  name: string;
  width?: number;
  height?: number;
  fp: number;
  fn: number;
  boxes: WrongBox[];
}

export interface SizeAp {
  "mAP50-95": number | null;
  instances: number;
}

/** `val_scores.detail`: the worker's A1 fields, null on scores from before P15a. Values the
 * worker may null when its result is too big: `curves.per_class`, `confusion.matrix`, boxes. */
export interface ValDetail {
  size_ap?: { small: SizeAp; medium: SizeAp; large: SizeAp };
  ms_per_image?: number;
  params?: number;
  /** 101 points each; x = `conf` (0~1). */
  curves?: {
    conf: number[];
    precision: number[];
    recall: number[];
    f1: number[];
  };
  /** Rows = truth, columns = prediction; the last of each = background. */
  confusion?: {
    conf: number;
    iou: number;
    labels: string[];
    matrix: number[][] | null;
  };
  wrong_images?: WrongImage[];
  wrong_images_total?: number;
}

export interface ValScore {
  id: string;
  modelId: string;
  setId: string;
  mode: "plain" | "slice";
  settings: ValSettings;
  metrics: ValMetrics;
  perClass: ({
    cls: number;
    images: number;
    instances: number;
    tp?: number;
    fp?: number;
    fn?: number;
  } & ValMetrics)[];
  images: number;
  instances: number;
  namesDiffer: boolean;
  /** Slice only: boxes wider than the tile overlap. */
  wideObjects: number | null;
  ultralytics: string | null;
  device: string;
  createdAt: number;
  detail: ValDetail | null;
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
