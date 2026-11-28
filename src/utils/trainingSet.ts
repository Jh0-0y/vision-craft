import type {
  NewTrainingSet,
  SetItem,
  Split,
  TileInput,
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

/** The New Training Set sheet (UI-29~32). `trainPct` is the train side of the split. */
export interface SetForm {
  name: string;
  /** The user typed a name: it no longer follows the classes and Tile. */
  nameEdited: boolean;
  classIds: string[];
  trainPct: number;
  seed: number;
  reviewedOnly: boolean;
  tile: boolean;
  tileSize: number;
  /** px a tile shares with the next (0 … half the tile); the stride is tileSize − overlap. */
  overlap: number;
  /** Add Background. */
  bg: boolean;
  picked: string[];
  autoFill: boolean;
  autoPct: number;
}

export type FormProblem =
  "name" | "classes" | "trainPct" | "seed" | "tileSize" | "overlap" | "autoPct";

const inRange = (v: number, lo: number, hi: number, step = 1) =>
  Number.isInteger(v) && v >= lo && v <= hi && v % step === 0;

/** The sheet's ranges (UI-29~32), inside what `training::create` takes. */
export function formProblems(f: SetForm): FormProblem[] {
  const out: FormProblem[] = [];
  if (!f.name.trim()) out.push("name");
  if (f.classIds.length === 0) out.push("classes");
  if (!inRange(f.trainPct, 50, 95, 5)) out.push("trainPct");
  if (!inRange(f.seed, 0, 4294967295)) out.push("seed");
  if (f.tile) {
    if (!inRange(f.tileSize, 320, 1280, 32)) out.push("tileSize");
    if (!inRange(f.overlap, 0, Math.floor(f.tileSize / 2))) out.push("overlap");
  }
  if (f.bg && f.autoFill && !inRange(f.autoPct, 1, 30)) out.push("autoPct");
  return out;
}

export function tileInput(f: SetForm): TileInput | null {
  if (!f.tile) return null;
  return { size: f.tileSize, stride: f.tileSize - f.overlap };
}

/** What Rust gets; the Background warning line keeps its suggested value (not in the sheet). */
export function toNewSet(
  f: SetForm,
  datasetId: string,
  bgWarnPct: number,
): NewTrainingSet {
  return {
    name: f.name.trim(),
    datasetId,
    seed: f.seed,
    valPct: 100 - f.trainPct,
    classIds: f.classIds,
    background: f.bg
      ? { picked: f.picked, autoFill: f.autoFill, autoPct: f.autoPct }
      : null,
    tile: tileInput(f),
    bgWarnPct,
    reviewedOnly: f.reviewedOnly,
  };
}

/** UI-29 name: "{day} · Helmet·Vest", "{day} · {all}" when every class (2+) is chosen, " · Tile" when tiled. */
export function autoName(
  day: string,
  chosen: string[],
  classCount: number,
  allWord: string,
  tile: boolean,
) {
  const all = chosen.length === classCount && classCount > 1;
  return `${day} · ${all ? allWord : chosen.join("·")}${tile ? " · Tile" : ""}`;
}

/** Tiles along one side (tiling-v1): one when it fits, else steps plus the last tile at the edge. */
const along = (side: number, size: number, stride: number) =>
  side <= size ? 1 : Math.ceil((side - size) / stride) + 1;

/** px a tile starting at `start` shares with its nearest neighbor along one side (tiling-v1:
 * the last tile is pulled inside, so it overlaps its neighbor by more). */
export function overlapAlong(
  start: number,
  side: number,
  size: number,
  stride: number,
) {
  const n = along(side, size, stride);
  const starts = Array.from({ length: n - 1 }, (_, i) => i * stride);
  starts.push(Math.max(0, side - size));
  const i = starts.indexOf(start);
  const near = [starts[i - 1], starts[i + 1]].filter((v) => v !== undefined);
  return Math.max(0, ...near.map((v) => size - Math.abs(start - v)));
}

/** Overlap for one 1920×1080 photo (H17, 대표님 640 → 200 · 4×2): each side that needs tiles takes
 * the fewest lines (from 2) whose exact-fit overlap is 20 % … half the tile, and the smaller of the
 * two sides is used — the larger would add a line on the other side. When no side has such a line
 * count (1024) it falls back to H13's fit (`fitStride`). 0 when the tile covers the whole photo. */
export function fitOverlap(size: number, w = 1920, h = 1080) {
  const sides = [w, h].filter((side) => side > size);
  if (!sides.length) return 0;
  const fits = sides.flatMap((side) => {
    for (let n = 2; (n * size - side) / (n - 1) <= size / 2; n++) {
      const o = (n * size - side) / (n - 1);
      if (o >= size * 0.2) return [Math.floor(o)];
    }
    return [];
  });
  return Math.min(
    ...(fits.length ? fits : sides.map((side) => size - fitStride(size, side))),
  );
}

/** Stride that fits `side` (1920 on the sheet) exactly: as many tiles as the suggested stride
 * (80 % of the tile on the 32 grid, Rust `defaults::stride_for`) gives, spaced evenly so the
 * last tile ends at the edge without being pulled in. A tile step fewer when that keeps the
 * overlap within half the tile (992~1056: 2 steps would overlap more than half, 1 step fits). */
export function fitStride(size: number, side = 1920) {
  if (side <= size) return size;
  const rest = side - size;
  let steps = Math.ceil(
    rest / Math.max(32, Math.floor((size * 0.8) / 32) * 32),
  );
  while (
    steps > 1 &&
    Math.ceil(rest / steps) < size / 2 &&
    Math.ceil(rest / (steps - 1)) <= size
  )
    steps--;
  return Math.ceil(rest / steps);
}

/** Overlap the Fit button offers, or null when there is none to offer (H14 3): from 1312 the fit
 * is past half the tile, and from 1920 the photo's width is one tile. */
export function fitPx(size: number) {
  const px = fitOverlap(size);
  return size < 1920 && overlapOk(size, px) ? px : null;
}

/** Overlap is 0 … half the tile in whole px (H7b; PM H12 for every tile field). */
export const overlapOk = (size: number, overlap: number) =>
  Number.isInteger(overlap) && overlap >= 0 && overlap <= Math.floor(size / 2);

/** Overlap a model's tiles start with (PM H12): its training set's when that set was cut at this
 * Tile Size, else what the 80 % stride leaves (Rust `slice_message` given no overlap). */
export function startOverlap(
  size: number,
  model?: { tileSize?: number | null; tileStride?: number | null },
) {
  if (model?.tileSize === size && model.tileStride)
    return size - model.tileStride;
  return size - Math.max(32, Math.floor((size * 4) / 5 / 32) * 32);
}

/** Rust takes the overlap as a share of the tile and makes stride = round(size × (1 − share)),
 * which gives back exactly size − overlap px (trainingSet.test). */
export const overlapShare = (size: number, overlap: number) => overlap / size;

/** UI-32 example: tiles across and down a `w`×`h` image. */
export function tileAxes(w: number, h: number, size: number, stride: number) {
  return { x: along(w, size, stride), y: along(h, size, stride) };
}

/** Background the auto fill aims at: ⌊training × % / 100⌋ (Rust `background::target`). */
export const bgTarget = (training: number, pct: number) =>
  Math.floor((training * pct) / 100);

/** Sheet summary: train and val of a total, the split as the sheet shows it (the hash split is close). */
export function splitOf(total: number, trainPct: number) {
  const train = Math.round((total * trainPct) / 100);
  return { train, val: total - train };
}

/** "Bring a past list" (UI-33 ②): adds the ids that are candidates now, keeps the order. */
export function addPicked(
  now: string[],
  past: string[],
  candidates: Set<string>,
) {
  const have = new Set(now);
  return [...now, ...past.filter((id) => candidates.has(id) && !have.has(id))];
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

/** D3-03's five steps: name and data · split · tiles · Background · advanced and check. */
export const SET_STEPS = 5;
const STEP_OF: Record<FormProblem, number> = {
  name: 0,
  classes: 0,
  trainPct: 1,
  tileSize: 2,
  overlap: 2,
  autoPct: 3,
  seed: 4,
};

/** Which steps show a red number: the form's problems, no images (step 1), a short val (step 2). */
export function stepProblems(
  problems: readonly FormProblem[],
  noImages: boolean,
  valShort: boolean,
): boolean[] {
  const out = Array.from({ length: SET_STEPS }, () => false);
  for (const p of problems) out[STEP_OF[p]] = true;
  if (noImages) out[0] = true;
  if (valShort) out[1] = true;
  return out;
}
