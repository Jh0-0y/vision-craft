import type {
  ClassTarget,
  Dataset,
  ExportFormat,
  ExportSpec,
  ExportSummary,
  Exported,
  ImageItem,
  ImagesPreview,
  Project,
  YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import call from "@/shared/api";

export async function getProject() {
  return call<Project>("get_project");
}

export async function chooseDataset(id: string) {
  return call<Dataset>("choose_dataset", { id });
}

/** The project's one dataset (empty while `getProject` asks to choose). */
export async function listDatasets() {
  return call<Dataset[]>("list_datasets");
}

export async function createDataset(name: string) {
  return call<Dataset>("create_dataset", { name });
}

export async function renameDataset({
  id,
  name,
}: {
  id: string;
  name: string;
}) {
  return call<null>("rename_dataset", { id, name });
}

export async function listImages(datasetId: string, search: string) {
  return call<ImageItem[]>("list_images", { datasetId, search });
}

/** Opens the file picker and counts the files against the dataset (UI-11); Rust keeps them for
 * `importDropped`. `null` when the user cancels. */
export async function pickImages(datasetId: string) {
  return call<ImagesPreview | null>("pick_images", { datasetId });
}

/** Counts what was last dropped on this window, leaving it for `importDropped`. */
export async function previewDropped(datasetId: string) {
  return call<ImagesPreview | null>("preview_dropped", { datasetId });
}

/** What was last dropped on this window as labeled data (F11): one zip or one labeled folder.
 * `null` when it isn't: the photo sheet takes it. */
export async function previewDroppedYolo(datasetId: string | null) {
  return call<YoloPreview | null>("preview_dropped_yolo", { datasetId });
}

/** Imports what was last dropped on (or picked for) this window. `null` when nothing is waiting. */
export async function importDropped(datasetId: string) {
  return call<string | null>("import_dropped", { datasetId });
}

/** The unread files list onto the clipboard (Rust writes it). */
export async function copyRejects(text: string) {
  return call<void>("copy_rejects", { text });
}

export async function cancelImport() {
  return call<null>("cancel_import");
}

/** Deletes images for good (ADR-014); `JOB_BUSY` while any job runs. Returns how many went. */
export async function deleteImages({
  datasetId,
  imageIds,
}: {
  datasetId: string;
  imageIds: string[];
}) {
  return call<number>("delete_images", { datasetId, imageIds });
}

/**
 * Opens the folder picker (a zip file picker when `zip`) and reads it, comparing it with
 * `datasetId` (`null` for a new dataset). `null` when the user cancels.
 */
export async function pickYoloFolder(args: {
  datasetId: string | null;
  zip: boolean;
}) {
  return call<YoloPreview | null>("pick_yolo_folder", args);
}

/** Imports the folder this window read last. Resolves to the job ID. */
export async function importYolo(args: {
  datasetId: string;
  /** `null`: leave that class's boxes out (Ignore). */
  targets: (ClassTarget | null)[];
  negativeWhenMissing: boolean;
  replaceLabels: boolean;
  /** "Take as reviewed data" (ADR-011 decision 1). */
  reviewed: boolean;
  /** `datasetId` was made for this import: Rust deletes it again if the import fails. */
  newDataset: boolean;
}) {
  return call<string>("import_yolo", args);
}

export async function exportSummary(spec: ExportSpec) {
  return call<ExportSummary>("export_summary", { spec });
}

/** Opens the save panel, then writes. `null` when the panel was cancelled. */
export async function exportDataset(args: {
  spec: ExportSpec;
  format: ExportFormat;
}) {
  return call<Exported | null>("export_dataset", args);
}

export async function cancelExport() {
  return call<null>("cancel_export");
}

/** Show in Finder / Explorer for the last export. */
export async function revealExport() {
  return call<null>("reveal_export");
}
