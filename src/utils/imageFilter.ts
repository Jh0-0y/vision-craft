// Type-only imports: erased at runtime, so node --test needs no alias resolution.
import type { ImageItem } from "@/domain/dataset/apis/dataset.dto";

/** Review state of an image (ADR-011 decision 1). Labels without review are "unreviewed". */
export type ReviewState = "none" | "unreviewed" | "reviewed";
/** Images list state (ADR-012 decision 7): Not Reviewed, else Objects (boxes) or Empty (none). */
export type ImageState = "nr" | "objects" | "empty";
/** `reviewed` gathers Objects and Empty (H8: one chip for every reviewed image). */
export type StateFilter = "all" | "reviewed" | ImageState;
export type SortKey = "imported" | "newest" | "name" | "boxes";

export const STATES: StateFilter[] = [
  "all",
  "objects",
  "empty",
  "reviewed",
  "nr",
];
export const SORT_KEYS: SortKey[] = ["imported", "newest", "name", "boxes"];

/** Image list filter (UI-08). Classes match when an image has any of them; `source` is a
 * `sourceKey`; `ids` keeps only those images (an import's Show Changed, UI-15). */
export interface ImageFilter {
  state: StateFilter;
  classIds: string[];
  source: string | null;
  ids: string[] | null;
}

export const NO_FILTER: ImageFilter = {
  state: "all",
  classIds: [],
  source: null,
  ids: null,
};

export function reviewState(img: ImageItem): ReviewState {
  if (img.labelState === "none") {
    return "none";
  }

  return img.reviewed ? "reviewed" : "unreviewed";
}

export function imageState(img: ImageItem): ImageState {
  if (!img.reviewed) {
    return "nr";
  }

  return img.shapeCount > 0 ? "objects" : "empty";
}

/** Where an image came from: `files`, or the video or YOLO folder it came in from. */
export function sourceKey(img: ImageItem): string {
  return img.sourceName ? `${img.source}:${img.sourceName}` : "files";
}

/** The sources present, in first-seen order. */
export function sources(images: ImageItem[]): string[] {
  return [...new Set(images.map(sourceKey))];
}

/** Empty can't hold any class: off while classes are picked (the result would be empty). */
export function stateDisabled(f: ImageFilter, state: StateFilter): boolean {
  return f.classIds.length > 0 && state === "empty";
}

export function pickState(f: ImageFilter, state: StateFilter): ImageFilter {
  return stateDisabled(f, state) ? f : { ...f, state };
}

/** Picking a class leaves Empty for All. */
export function toggleClass(f: ImageFilter, classId: string): ImageFilter {
  const classIds = f.classIds.includes(classId)
    ? f.classIds.filter((c) => c !== classId)
    : [...f.classIds, classId];

  return {
    ...f,
    state: classIds.length > 0 && f.state === "empty" ? "all" : f.state,
    classIds,
  };
}

/** Every filter but the state chips: their counts follow the other filters. */
function others(images: ImageItem[], f: ImageFilter): ImageItem[] {
  const keep = f.ids && new Set(f.ids);
  return images.filter(
    (img) =>
      (keep === null || keep.has(img.id)) &&
      (f.source === null || sourceKey(img) === f.source) &&
      (f.classIds.length === 0 ||
        img.classIds.some((c) => f.classIds.includes(c))),
  );
}

export function applyFilter(images: ImageItem[], f: ImageFilter): ImageItem[] {
  return others(images, f).filter(
    (img) =>
      f.state === "all" ||
      (f.state === "reviewed" ? img.reviewed : imageState(img) === f.state),
  );
}

export function countStates(images: ImageItem[]): Record<StateFilter, number> {
  const n = { all: images.length, objects: 0, empty: 0, reviewed: 0, nr: 0 };
  for (const img of images) {
    n[imageState(img)] += 1;
  }
  n.reviewed = n.objects + n.empty;

  return n;
}

/** Chip counts: the images the source and class filters leave. */
export function chipCounts(images: ImageItem[], f: ImageFilter) {
  return countStates(others(images, f));
}

/** The server lists in import order; the other orders are made here. Stable. */
export function sortImages(images: ImageItem[], key: SortKey): ImageItem[] {
  switch (key) {
    case "imported":
      return images;
    case "newest":
      return [...images].reverse();
    case "name":
      return [...images].sort((a, b) =>
        a.originalName.localeCompare(b.originalName, undefined, {
          numeric: true,
        }),
      );
    case "boxes":
      return [...images].sort((a, b) => b.shapeCount - a.shapeCount);
  }
}
