import type {
  LabelClass,
  Labels,
  NegativeResult,
  ReviewResult,
  Shape,
} from "@/domain/labeling/apis/labeling.dto";
import call from "@/shared/api";

export async function getLabels(imageId: string) {
  return call<Labels>("get_labels", { imageId });
}

/** Where the image's file should be (it may be missing); `null` for an unknown image. */
export async function getImageFilePath(imageId: string) {
  return call<string | null>("image_file_path", { imageId });
}

/** Resolves to the new revision. Fails with `STALE_LABELS` when `baseRev` is no longer current.
 * `reviewed` null keeps the image's review mark. */
export async function saveLabels(args: {
  imageId: string;
  baseRev: number | null;
  shapes: Shape[];
  negative: boolean;
  reviewed: boolean | null;
}) {
  return call<number>("save_labels", args);
}

export async function setNegative(args: {
  datasetId: string;
  imageIds: string[];
  negative: boolean;
}) {
  return call<NegativeResult>("set_negative", args);
}

export async function setReviewed(args: {
  datasetId: string;
  imageIds: string[];
  reviewed: boolean;
}) {
  return call<ReviewResult>("set_reviewed", args);
}

export async function listClasses(datasetId: string) {
  return call<LabelClass[]>("list_classes", { datasetId });
}

export async function createClass(args: { datasetId: string; name: string }) {
  return call<LabelClass>("create_class", args);
}

export async function renameClass(args: { classId: string; name: string }) {
  return call<null>("rename_class", args);
}

export async function setClassColor(args: { classId: string; color: number }) {
  return call<null>("set_class_color", args);
}

/** Resolves to how many images changed. */
export async function deleteClass(classId: string) {
  return call<number>("delete_class", { classId });
}

/** Resolves to how many images changed. */
export async function mergeClass(args: { from: string; into: string }) {
  return call<number>("merge_class", args);
}
