// Type-only imports: erased at runtime, so node --test needs no alias resolution.
import type { ImageItem } from "@/domain/dataset/apis/dataset.dto";

/** Review state of an image (ADR-011 decision 1). Labels without review are "unreviewed". */
export type ReviewState = "none" | "unreviewed" | "reviewed";
export type StateFilter = "all" | ReviewState;
export type SortKey = "imported" | "newest" | "name" | "boxes";

export const SORT_KEYS: SortKey[] = ["imported", "newest", "name", "boxes"];

/** Image list filter (S03, v2 B6). Classes match when an image has any of them. */
export interface ImageFilter {
  state: StateFilter;
  classIds: string[];
}

export const NO_FILTER: ImageFilter = { state: "all", classIds: [] };

export function reviewState(img: ImageItem): ReviewState {
  if (img.labelState === "none") {
    return "none";
  }

  return img.reviewed ? "reviewed" : "unreviewed";
}

/** "No labels" can't hold any class: off while classes are picked (the result would be empty). */
export function stateDisabled(f: ImageFilter, state: StateFilter): boolean {
  return f.classIds.length > 0 && state === "none";
}

export function pickState(f: ImageFilter, state: StateFilter): ImageFilter {
  return stateDisabled(f, state) ? f : { ...f, state };
}

/** Picking a class leaves "no labels" for "all". */
export function toggleClass(f: ImageFilter, classId: string): ImageFilter {
  const classIds = f.classIds.includes(classId)
    ? f.classIds.filter((c) => c !== classId)
    : [...f.classIds, classId];

  return {
    state: classIds.length > 0 && f.state === "none" ? "all" : f.state,
    classIds,
  };
}

export function applyFilter(images: ImageItem[], f: ImageFilter): ImageItem[] {
  return images.filter(
    (img) =>
      (f.state === "all" || reviewState(img) === f.state) &&
      (f.classIds.length === 0 ||
        img.classIds.some((c) => f.classIds.includes(c))),
  );
}

export function countStates(images: ImageItem[]): Record<StateFilter, number> {
  const n = { all: images.length, none: 0, unreviewed: 0, reviewed: 0 };
  for (const img of images) {
    n[reviewState(img)] += 1;
  }

  return n;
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
