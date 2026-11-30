import type {
  Epoch,
  RunWarning,
  Model,
  NewRun,
  Run,
  Started,
} from "@/domain/training/apis/run.dto";
import call from "@/shared/api";

export const listTrainingRuns = () => call<Run[]>("list_training_runs");

export const listModels = () => call<Model[]>("list_models");

export const renameModel = (v: { id: string; name: string }) =>
  call<void>("rename_model", v);

/** A run's model goes with its best and last; the run and scores stay. */
export const deleteModel = (id: string) => call<void>("delete_model", { id });

/** H26: the runs go whole — records, scores, weights, log and plots. */
export const deleteTrainingRuns = (ids: string[]) =>
  call<void>("delete_training_runs", { ids });

/** Save panel + copy; false when cancelled. */
export const exportModel = (v: { id: string; fileName: string }) =>
  call<boolean>("export_model", v);

export const getRunEpochs = (id: string) =>
  call<Epoch[]>("get_run_epochs", { id });

export const startTraining = (newRun: NewRun) =>
  call<Started>("start_training", { new: newRun });

export const resumeTraining = (id: string) =>
  call<Run>("resume_training", { id });

export const checkTrainingStart = (newRun: NewRun) =>
  call<RunWarning[]>("check_training_start", { new: newRun });

export const getRunLog = (id: string) =>
  call<string | null>("get_run_log", { id });

export const copyRunLog = (id: string) => call<void>("copy_run_log", { id });

export const revealRunLog = (id: string) =>
  call<void>("reveal_run_log", { id });

export const copyRunCommand = (id: string) =>
  call<void>("copy_run_command", { id });

export const listRunPlots = (id: string) =>
  call<string[]>("list_run_plots", { id });

/** The picture's bytes (a raw IPC response). */
export const readRunPlot = (id: string, name: string) =>
  call<ArrayBuffer>("read_run_plot", { id, name });
