/** Mirrors `training::model` and `training::manage` (src-tauri/src/domain/training/). */

export type Split = "train" | "val";

/** A set's tiles. `overlapPct` is the Overlap % of sets made between ADR-012 and H7, else null. */
export interface TileSettings {
  size: number;
  stride: number;
  /** A box cut by a tile edge stays when this % of it is inside. */
  keepPct: number;
  overlapPct: number | null;
}

/** Tiling as the user gives it: Tile Size and stride in px (H7 replaces ADR-012 11-2's Overlap %). */
export interface TileInput {
  size: number;
  stride: number;
}

/** Add Background: picked by hand, then optionally filled up to `autoPct` % of the training images (tiles). */
export interface Background {
  picked: string[];
  autoFill: boolean;
  autoPct: number;
}

export interface NewTrainingSet {
  name: string;
  datasetId: string;
  seed: number;
  valPct: number;
  /** Chosen classes (ADR-012 decision 10). */
  classIds: string[];
  /** null = Add Background off. */
  background: Background | null;
  tile: TileInput | null;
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
  background: Background | null;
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
  /** Background images, or empty tiles when tiled. */
  background: number;
  /** Used tiles; null when not tiled. */
  tiles: number | null;
}

export interface SideCounts {
  images: number;
  withBoxes: number;
  /** Images without a box of a chosen class. */
  background: number;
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
  | { kind: "noTrainBoxes" }
  | { kind: "backgroundHigh"; split: Split; pct: number }
  | { kind: "tileBackgroundHigh"; split: Split; pct: number };

export interface TileCounts {
  used: number;
  empty: number;
  dropped: number;
  /** Left out because a chosen-class box was cut away at the edge. */
  cut: number;
}

/** One image of a set (read-only result view). */
export interface SetImageItem {
  imageId: string;
  split: Split;
  /** null for a training image. */
  background: "picked" | "auto" | null;
  /** Used tiles; null when not tiled. */
  tiles: number | null;
  /** Chosen-class boxes as made, one class id per box. */
  classIds: string[];
  width: number;
  height: number;
  /** Path in the set folder; null for a tiled set's train originals (tiles only). */
  file: string | null;
  /** Chosen-class boxes as made, on the original. */
  boxes: SetBox[];
  /** Used tiles in tile order; null when not tiled. */
  tileList: SetTile[] | null;
}

/** A box as written, 0..1 of its image or tile, top-left corner. */
export interface SetBox {
  classId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A used tile: its place in the original (px), file and boxes as written. */
export interface SetTile {
  idx: number;
  x: number;
  y: number;
  w: number;
  h: number;
  file: string;
  boxes: SetBox[];
}

export interface Candidate {
  imageId: string;
  /** Has boxes of other classes only ("Other Classes" filter). */
  other: boolean;
}

/** Sheet numbers before making a set; tiles when tiled. */
export interface Preview {
  training: number;
  other: number;
  empty: number;
  picked: number;
  auto: number;
  /** The split the set will get, as Rust makes it (tiles when tiled). */
  train: number;
  val: number;
  /** Frames left out at a train/val span edge, same unit. */
  dropped: number;
  /** Set when val holds under half its share (ADR-015). */
  valShort: { kind: "oneGroup" } | { kind: "bigGroups"; groups: number } | null;
  candidates: Candidate[];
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
  bgAutoPct: number;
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
