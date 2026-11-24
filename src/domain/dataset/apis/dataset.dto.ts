/** Mirrors `Dataset` (src-tauri/src/domain/dataset/model.rs). */
export interface Dataset {
  id: string;
  name: string;
  /** Visible images; the next two split them by label state (the rest are not labeled). */
  imageCount: number;
  labeledCount: number;
  negativeCount: number;
  createdAt: number;
}

/** Mirrors `ImageItem`. Width and height are after EXIF orientation. */
export interface ImageItem {
  id: string;
  originalName: string;
  width: number;
  height: number;
  importedAt: number;
  labelState: LabelState;
  /** Classes in the current labels. */
  classIds: string[];
  /** Shapes in the current labels. */
  shapeCount: number;
}

/** Mirrors `labeling::LabelState`. */
export type LabelState = "none" | "labeled" | "negative";

/** Mirrors `inspect::Reject`. */
export type RejectCode =
  | "UNSUPPORTED_FORMAT"
  | "TOO_SMALL"
  | "TOO_LARGE"
  | "FILE_TOO_BIG"
  | "TRUNCATED_JPEG"
  | "CMYK_JPEG"
  | "CORRUPT"
  | "UNREADABLE";

export interface Rejected {
  name: string;
  code: RejectCode;
}

/** Payload of `dataset://import` (`ImportEvent` in dataset/commands.rs). */
export interface ImportEvent {
  jobId: string;
  datasetId: string;
  done: number;
  total: number;
  imported: number;
  rejectedCount: number;
  finished: boolean;
  cancelled: boolean;
  /** Only on the last event. */
  rejected: Rejected[] | null;
  /** `AppError` code when the import stopped on a DB or disk error. */
  error: string | null;
}

export const IMPORT_EVENT = "dataset://import";
/** Files were dropped on this window; payload is the file count. */
export const DROPPED_EVENT = "dataset://dropped";

/** Mirrors `yolo::Problem`: why a folder can't be imported. */
export type YoloProblem = "NO_DATA_YAML" | "BAD_DATA_YAML" | "NO_IMAGES";

export interface YoloClass {
  index: number;
  name: string;
  boxes: number;
}

/** Mirrors `yolo::Summary`. */
export interface YoloSummary {
  images: number;
  withBoxes: number;
  emptyLabels: number;
  missingLabels: number;
  unusableLabels: number;
  skippedLines: number;
  otherShapeLines: number;
}

/** Mirrors `YoloPreview` (dataset/commands.rs). The folder path stays in Rust. */
export interface YoloPreview {
  folderName: string;
  problem: YoloProblem | null;
  classes: YoloClass[];
  summary: YoloSummary;
}

/** Mirrors `labeling::ClassTarget`. */
export type ClassTarget =
  { kind: "existing"; classId: string } | { kind: "new"; name: string };
