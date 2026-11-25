/** Mirrors `Dataset` (src-tauri/src/domain/dataset/model.rs). */
export interface Dataset {
  id: string;
  name: string;
  /** Visible images; the next two split them by label state (the rest are not labeled). */
  imageCount: number;
  labeledCount: number;
  negativeCount: number;
  /** Labeled or negative images marked reviewed (ADR-011 decision 1). */
  reviewedCount: number;
  createdAt: number;
}

/** Mirrors `Active` (dataset/active.rs): the project's one dataset, or an older workspace's
 * datasets with data to pick from (ADR-012 decision 4). */
export type Project =
  | { kind: "ready"; dataset: Dataset }
  | { kind: "choose"; candidates: Dataset[] };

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
  /** ADR-011 decision 1. Never true without labels. */
  reviewed: boolean;
  /** A person saved or imported labels at least once (a revision other than `auto`). */
  human: boolean;
  source: "files" | "yolo" | "video";
  /** Video file name, or the YOLO folder path the image first came in from. */
  sourceName: string | null;
  /** Video frames only. */
  frameNo: number | null;
  timeMs: number | null;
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

/** Mirrors `ImagesPreview` (dataset/commands.rs): a pick or drop before it goes in (UI-11). */
export interface ImagesPreview {
  /** The one picked file or folder, else the first. */
  name: string;
  picked: number;
  /** Files found (folders expanded). */
  files: number;
  newImages: number;
  /** Same content as an image already in the project (visible or hidden). */
  existing: number;
  /** Same content as a file before it in this pick. */
  duplicates: number;
}

/** Payload of `dataset://import` (`ImportEvent` in dataset/commands.rs). */
export interface ImportEvent {
  jobId: string;
  /** What is coming in: picked images or a labeled (YOLO) folder. */
  kind: "files" | "yolo";
  datasetId: string;
  done: number;
  total: number;
  /** New images. */
  imported: number;
  /** Same content as a visible image: not added again. */
  existing: number;
  /** Same content as a hidden image: not added again. */
  hidden: number;
  /** Same content as a file before it in this import: only the first went in. */
  duplicates: number;
  /** Of `existing`: labels the same or nothing to import. */
  unchanged: number;
  /** Of `existing`: had no labels, the imported ones went on. */
  attached: number;
  /** Of `existing`: labels differ and were kept. */
  differ: number;
  /** Of `existing`: labels differ and were replaced. */
  replaced: number;
  rejectedCount: number;
  /** Classes a labeled-data import made. */
  newClasses: number;
  finished: boolean;
  cancelled: boolean;
  /** Only on the last event. */
  rejected: Rejected[] | null;
  /** Only on the last event: existing images whose labels a labeled-data import wrote (UI-15). */
  changed: string[] | null;
  /** `AppError` code when the import stopped on a DB or disk error. */
  error: string | null;
}

export const IMPORT_EVENT = "dataset://import";
/** Files were dropped on this window; payload is the file count. */
export const DROPPED_EVENT = "dataset://dropped";

/** Mirrors `yolo::Problem`: why a folder can't be imported. */
export type YoloProblem =
  | "NO_DATA_YAML"
  | "BAD_CLASSES_TXT"
  | "BAD_DATA_YAML"
  | "NO_IMAGES"
  | "BAD_ZIP";

/** Mirrors `yolo::BoxSet`: images whose boxes have exactly these class numbers. */
export interface YoloBoxSet {
  classes: number[];
  images: number;
}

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
  /** The folder or zip name. */
  folderName: string;
  problem: YoloProblem | null;
  /** No usable class names: `classes` come from the label numbers with empty names (UI-14 ②). */
  namesProblem: YoloProblem | null;
  classes: YoloClass[];
  boxSets: YoloBoxSet[];
  summary: YoloSummary;
  /** Images with the same content as one before them in the folder: only the first goes in. */
  duplicates: number;
  /** What importing into the dataset would do (classes connected by name); `null` for a new dataset. */
  against: YoloAgainst | null;
}

/** Mirrors `yolo::Against`. */
export interface YoloAgainst {
  newImages: number;
  existing: number;
  hidden: number;
  unchanged: number;
  attach: number;
  differ: number;
}

/** Mirrors `labeling::ClassTarget`. */
export type ClassTarget =
  { kind: "existing"; classId: string } | { kind: "new"; name: string };

/** Mirrors `export::Scope` (UI-19). */
export type ExportScope =
  | { kind: "reviewed" }
  | { kind: "selected"; imageIds: string[] }
  | { kind: "set"; setId: string; split: boolean };

export type ExportFormat = "zip" | "folder";

/** Mirrors `export::Spec`: boxes of classes not in `classIds` are left out. */
export interface ExportSpec {
  datasetId: string;
  scope: ExportScope;
  /** In the order they get YOLO numbers. */
  classIds: string[];
}

/** Mirrors `export::Summary`. `train`/`val` only for a training set with its split. */
export interface ExportSummary {
  images: number;
  bytes: number;
  train: number;
  val: number;
}

/** What `export_dataset` wrote; the path stays in Rust (`reveal_export`). */
export interface Exported {
  images: number;
  name: string;
  bytes: number;
}

export interface ExportProgress {
  done: number;
  total: number;
}

export const EXPORT_EVENT = "dataset://export";
