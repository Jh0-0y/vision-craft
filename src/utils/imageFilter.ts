// Type-only imports: erased at runtime, so node --test needs no alias resolution.
import type { ImageItem, LabelState } from "@/domain/dataset/apis/dataset.dto";

export type StateFilter = "all" | LabelState;

/** Image list filter (S03). Classes match when an image has any of them. */
export interface ImageFilter {
  state: StateFilter;
  classIds: string[];
}

export const NO_FILTER: ImageFilter = { state: "all", classIds: [] };

/** States that can't hold any class: off while classes are picked (the result would be empty). */
export function stateDisabled(f: ImageFilter, state: StateFilter): boolean {
  return f.classIds.length > 0 && (state === "none" || state === "negative");
}

export function pickState(f: ImageFilter, state: StateFilter): ImageFilter {
  return stateDisabled(f, state) ? f : { ...f, state };
}

/** Picking a class switches the state to "labeled" (S03 a3). */
export function toggleClass(f: ImageFilter, classId: string): ImageFilter {
  const classIds = f.classIds.includes(classId)
    ? f.classIds.filter((c) => c !== classId)
    : [...f.classIds, classId];

  return {
    state: classIds.length > 0 ? "labeled" : f.state,
    classIds,
  };
}

export function applyFilter(images: ImageItem[], f: ImageFilter): ImageItem[] {
  return images.filter(
    (img) =>
      (f.state === "all" || img.labelState === f.state) &&
      (f.classIds.length === 0 ||
        img.classIds.some((c) => f.classIds.includes(c))),
  );
}
