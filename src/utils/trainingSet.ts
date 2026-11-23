import type {
  SetItem,
  Split,
  TileSettings,
  Warning,
} from "@/domain/training/apis/training.dto";

/** What the S10 status column says, in order. */
export type SetChip =
  | { kind: "new" }
  | { kind: "building" }
  | { kind: "failed" }
  | { kind: "changed"; labels: number }
  | { kind: "runs"; count: number }
  | { kind: "missing"; count: number };

/** "Just made" for an hour after the files became ready. */
const NEW_MS = 60 * 60 * 1000;

export function setChips(item: SetItem, now: number): SetChip[] {
  const { set } = item;
  const chips: SetChip[] = [];
  if (set.files === "building") chips.push({ kind: "building" });
  if (set.files === "failed") chips.push({ kind: "failed" });
  if (set.files === "ready" && now - set.createdAt < NEW_MS && !item.runs) {
    chips.push({ kind: "new" });
  }
  if (item.datasetChanged) {
    chips.push({ kind: "changed", labels: item.labelsChanged });
  }
  if (item.runs > 0) chips.push({ kind: "runs", count: item.runs });
  if (item.missingOriginals > 0) {
    chips.push({ kind: "missing", count: item.missingOriginals });
  }
  return chips;
}

/** Files can be built (again) unless an original is gone. */
export const canBuild = (item: SetItem) =>
  item.missingOriginals === 0 &&
  (item.set.files === "none" ||
    item.set.files === "deleted" ||
    item.set.files === "failed");

/** Only tile cutting runs the worker, so only a tiled set needs the engine. */
export const buildNeedsEngine = (tile: TileSettings | null) => tile !== null;

/** 80 % of T on the 32 grid (tiling-v1), as `training::defaults::stride_for`. */
export const strideFor = (tile: number) =>
  Math.max(32, Math.floor((tile * 0.8) / 32) * 32);

export interface SetForm {
  name: string;
  valPct: number;
  seed: number;
  tile: boolean;
  tileSize: number;
  tileStride: number;
  keepPct: number;
  emptySome: boolean;
  emptyTargetPct: number;
  bgWarnPct: number;
}

export type FormProblem =
  | "name"
  | "valPct"
  | "seed"
  | "tileSize"
  | "tileStride"
  | "keepPct"
  | "emptyTargetPct"
  | "bgWarnPct";

const inRange = (v: number, lo: number, hi: number, step = 1) =>
  Number.isInteger(v) && v >= lo && v <= hi && v % step === 0;

/** The same checks as `training::create`, so the sheet can point at the field. */
export function formProblems(f: SetForm): FormProblem[] {
  const out: FormProblem[] = [];
  if (!f.name.trim()) out.push("name");
  if (!inRange(f.valPct, 1, 50)) out.push("valPct");
  if (!inRange(f.seed, 0, 4294967295)) out.push("seed");
  if (!inRange(f.bgWarnPct, 10, 90, 5)) out.push("bgWarnPct");
  if (f.tile) {
    if (!inRange(f.tileSize, 320, 1280, 32)) out.push("tileSize");
    if (!inRange(f.tileStride, 1, f.tileSize)) out.push("tileStride");
    if (!inRange(f.keepPct, 5, 100, 5)) out.push("keepPct");
    if (f.emptySome && !inRange(f.emptyTargetPct, 5, 50, 5)) {
      out.push("emptyTargetPct");
    }
  }
  return out;
}

export function tileSettings(f: SetForm): TileSettings | null {
  if (!f.tile) return null;
  return {
    size: f.tileSize,
    stride: f.tileStride,
    keepPct: f.keepPct,
    empty: f.emptySome
      ? { mode: "some", targetPct: f.emptyTargetPct }
      : { mode: "all" },
  };
}

/** Background share in %, one decimal (S09 table). */
export const pct = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

/** The S09 banner shows the warnings that need action; the rest are inline notes. */
export const isBanner = (w: Warning) =>
  w.kind === "noTrainBoxes" ||
  w.kind === "valEmpty" ||
  w.kind === "classMissingInVal";

/** Val numbers shown in warning colour: classes with no val boxes. */
export const missingInVal = (warnings: Warning[]) =>
  new Set(
    warnings.flatMap((w) =>
      w.kind === "classMissingInVal" ? [w.classId] : [],
    ),
  );

export const backgroundHigh = (
  warnings: Warning[],
  split: Split,
  tiles: boolean,
) =>
  warnings.some(
    (w) =>
      w.kind === (tiles ? "tileBackgroundHigh" : "backgroundHigh") &&
      "split" in w &&
      w.split === split,
  );
