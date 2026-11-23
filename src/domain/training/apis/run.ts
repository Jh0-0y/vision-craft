import type {
  Epoch,
  Model,
  NewRun,
  Run,
  Started,
} from "@/domain/training/apis/run.dto";
import call from "@/shared/api";

export const listTrainingRuns = () => call<Run[]>("list_training_runs");

export const listModels = () => call<Model[]>("list_models");

export const getRunEpochs = (id: string) =>
  call<Epoch[]>("get_run_epochs", { id });

export const startTraining = (newRun: NewRun) =>
  call<Started>("start_training", { new: newRun });

export const resumeTraining = (id: string) =>
  call<Run>("resume_training", { id });
