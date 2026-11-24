/** Mirrors `training::model` and `training::manage` (src-tauri/src/domain/training/). */

export type Split = "train" | "val";

export type EmptyTiles = { mode: "all" } | { mode: "some"; targetPct: number };

export interface TileSettings {
  size: number;
  stride: number;
  /** A box cut by a tile edge stays when this % of it is inside. */
  keepPct: number;
  empty: EmptyTiles;
}

export interface NewTrainingSet {
  name: string;
  datasetId: string;
  seed: number;
  valPct: number;
  tile: TileSettings | null;
  bgWarnPct: number;
  /** Reviewed images only (ADR-011 decision 3). */
  reviewedOnly: boolean;
}

export interface ClassNo {
  no: number;
  classId: string;
  name: string;
}

/** `none` → `building` → `ready` | `failed`; `deleted` after "delete files only". */
export type FilesState = "none" | "building" | "ready" | "failed" | "deleted";

export interface TrainingSet {
  id: string;
  name: string;
  datasetId: string;
  datasetChangeNo: number;
  seed: number;
  valPct: number;
  tile: TileSettings | null;
  tileRule: string | null;
  bgWarnPct: number;
  classes: ClassNo[];
  excludedUnlabeled: number;
  reviewedOnly: boolean;
  files: FilesState;
  createdAt: number;
}

/** One row of the list (S10). */
export interface SetItem {
  set: TrainingSet;
  datasetChanged: boolean;
  missingOriginals: number;
  runs: number;
  trainImages: number;
  valImages: number;
  labelsChanged: number;
  /** What deleting the files frees. */
  bytes: number;
}

export interface SideCounts {
  images: number;
  withBoxes: number;
  negatives: number;
  boxes: number;
}

export interface ClassCount {
  no: number;
  classId: string;
  name: string;
  trainBoxes: number;
  valBoxes: number;
  trainImages: number;
  valImages: number;
}

export type Warning =
  | { kind: "valEmpty" }
  | { kind: "classMissingInVal"; classId: string }
  | { kind: "noValNegatives" }
  | { kind: "noTrainBoxes" }
  | { kind: "backgroundHigh"; split: Split; pct: number }
  | { kind: "tileBackgroundHigh"; split: Split; pct: number };

export interface TileCounts {
  used: number;
  empty: number;
  dropped: number;
}

export interface Summary {
  train: SideCounts;
  val: SideCounts;
  classes: ClassCount[];
  trainTiles: TileCounts | null;
  valTiles: TileCounts | null;
  excludedUnlabeled: number;
  warnings: Warning[];
}

export type LinkMode = "clone" | "hardlink" | "copy";

export type BuildResult =
  | { kind: "built"; linkMode: LinkMode }
  | { kind: "needsCopy"; needed: number; free: number };

/** Suggested values (`training::defaults`), not evaluated. */
export interface Defaults {
  valPct: number;
  seed: number;
  tileSize: number;
  tileStride: number;
  keepPct: number;
  emptyTargetPct: number;
  bgWarnPct: number;
  epochs: number;
  imgsz: number;
  batch: number;
  trainSeed: number;
}

/** `{ setId, done, total }` while the worker cuts tiles. */
export interface TileProgress {
  setId: string;
  done: number | null;
  total: number | null;
}

export const TILE_PROGRESS_EVENT = "training://tile-progress";
