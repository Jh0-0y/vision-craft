import type {
  BuildResult,
  Defaults,
  NewTrainingSet,
  Preview,
  SetImageItem,
  SetItem,
  Summary,
  TileInput,
  TrainingSet,
} from "@/domain/training/apis/training.dto";
import call from "@/shared/api";

export const getTrainingDefaults = () =>
  call<Defaults>("get_training_defaults");

export const listTrainingSets = () => call<SetItem[]>("list_training_sets");

export const createTrainingSet = (newSet: NewTrainingSet) =>
  call<TrainingSet>("create_training_set", { new: newSet });

export const previewTrainingSet = (newSet: NewTrainingSet) =>
  call<Preview>("preview_training_set", { new: newSet });

export const getTileCount = (width: number, height: number, tile: TileInput) =>
  call<number>("get_tile_count", { width, height, tile });

export const listTrainingSetItems = (id: string) =>
  call<SetImageItem[]>("list_training_set_items", { id });

export const getTrainingSetSummary = (id: string) =>
  call<Summary>("get_training_set_summary", { id });

/** The copy question before Create closes the sheet; null when the originals can be linked. */
export const checkTrainingSetCopy = (id: string) =>
  call<BuildResult | null>("check_training_set_copy", { id });

export const buildTrainingSetFiles = (id: string, allowCopy: boolean) =>
  call<BuildResult>("build_training_set_files", { id, allowCopy });

export const deleteTrainingSetFiles = (id: string) =>
  call<void>("delete_training_set_files", { id });

/** H26: runs made from it stay unless `withRuns` deletes them too. */
export const deleteTrainingSet = (id: string, withRuns = false) =>
  call<void>("delete_training_set", { id, withRuns });

/** Stops the worker job (tile cutting now, training later). */
export const stopJob = () => call<void>("stop_job");
