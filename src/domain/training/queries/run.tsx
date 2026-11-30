import { useEffect, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  checkTrainingStart,
  getRunLog,
  getRunEpochs,
  listRunPlots,
  deleteModel,
  deleteTrainingRuns,
  listModels,
  listTrainingRuns,
  renameModel,
  resumeTraining,
  startTraining,
} from "@/domain/training/apis/run";
import {
  JOB_PROGRESS_EVENT,
  JOB_STATUS_EVENT,
  type Epoch,
  type Model,
  type NewRun,
  type Run,
  type RunProgress,
  type RunStatus,
  type RunWarning,
  type Started,
} from "@/domain/training/apis/run.dto";
import { stopJob } from "@/domain/training/apis/training";
import type { AppError } from "@/shared/api/common.dto";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { modelName } from "@/utils/evaluate";
import { runNumbers } from "@/utils/trainingRun";

import { listen } from "@tauri-apps/api/event";

const runsKey = (session: string) => ["run", session, "list"];
const epochsKey = (session: string, id: string) => [
  "run",
  session,
  "epochs",
  id,
];

/** All runs, newest first. */
export function useRuns(session: string) {
  const { data, isLoading } = useQuery<Run[]>({
    queryKey: runsKey(session),
    queryFn: listTrainingRuns,
  });
  return { runs: data ?? [], isLoading };
}

export function useModels(session: string) {
  return useModelList(session).models;
}

/** The model list with its read state (Models page: loading and read failure). */
export function useModelList(session: string) {
  const { data, isLoading, isError, refetch } = useQuery<Model[]>({
    queryKey: ["run", session, "models"],
    queryFn: listModels,
  });
  return { models: data ?? [], isLoading, isError, refetch };
}

/** How every screen names a model (UI-54: its own name, else "Training N" or the file). */
export function useModelName(session: string) {
  const { t } = useI18n();
  const { runs } = useRuns(session);
  const numbers = runNumbers(runs);
  return (m: Model) => modelName(m, numbers, t.runs.runName);
}

/** UI-54 Rename and UI-56 Delete (errors go to the caller). */
export function useModelEdits(session: string) {
  const queryClient = useQueryClient();
  const settled = () =>
    queryClient.invalidateQueries({ queryKey: ["run", session, "models"] });
  const rename = useMutation<void, AppError, { id: string; name: string }>({
    mutationFn: renameModel,
    onSettled: settled,
  });
  const remove = useMutation<void, AppError, string>({
    mutationFn: deleteModel,
    onSettled: settled,
  });
  return { rename: rename.mutateAsync, remove: remove.mutateAsync };
}

/** H26: deletes runs whole; every list that shows runs, models or scores reads again. */
export function useDeleteRuns(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync } = useMutation<void, AppError, string[]>({
    mutationFn: deleteTrainingRuns,
    onSettled: () =>
      Promise.all(
        ["run", "training", "validation"].map((k) =>
          queryClient.invalidateQueries({ queryKey: [k, session] }),
        ),
      ),
  });
  return mutateAsync;
}

export function useRunEpochs(session: string, id: string | undefined) {
  const { data } = useQuery<Epoch[]>({
    queryKey: epochsKey(session, id ?? ""),
    queryFn: () => getRunEpochs(id!),
    enabled: !!id,
  });
  return data ?? [];
}

/**
 * The training job's latest batch progress; keeps runs and epochs fresh as epochs end and
 * the job finishes. Mounted once, above the tabs (the tab shows the share too).
 */
export function useRunLive(session: string) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<RunProgress | null>(null);

  useEffect(() => {
    const unProgress = listen<RunProgress>(JOB_PROGRESS_EVENT, (e) => {
      const p = e.payload;
      // Validation jobs share the events with `valId` instead of `runId`.
      if (!p.runId) return;
      if (p.epoch_end !== undefined) {
        void queryClient.invalidateQueries({
          queryKey: epochsKey(session, p.runId),
        });
        // checkpointEpoch moved (the stop dialog says where a resume starts).
        void queryClient.invalidateQueries({ queryKey: runsKey(session) });
      } else {
        setProgress(p);
      }
    });
    const unStatus = listen<RunStatus>(JOB_STATUS_EVENT, (e) => {
      if (!e.payload.runId) return;
      const s = e.payload.status.state;
      if (s !== "starting" && s !== "running" && s !== "stopping") {
        setProgress(null);
        void queryClient.invalidateQueries({ queryKey: ["run", session] });
        // A finished run used a training set ("used in N trainings").
        void queryClient.invalidateQueries({ queryKey: ["training", session] });
      }
    });
    return () => {
      void unProgress.then((fn) => fn());
      void unStatus.then((fn) => fn());
    };
  }, [queryClient, session]);

  return progress;
}

export function useStartTraining(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync, isPending, error, reset } = useMutation<
    Started,
    AppError,
    NewRun
  >({
    mutationFn: startTraining,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: runsKey(session) }),
  });
  return { start: mutateAsync, isPending, error, reset };
}

export function useResumeTraining(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync, isPending } = useMutation<Run, AppError, string>({
    mutationFn: resumeTraining,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: runsKey(session) }),
  });
  return { resume: mutateAsync, isPending };
}

export const stopTraining = () => stopJob();

/** UI-37: what Start would say about these settings, before pressing it (errors as `error`). */
export function useStartCheck(session: string, n: NewRun | null) {
  const { data, error, isFetching } = useQuery<RunWarning[], AppError>({
    queryKey: ["run", session, "check", n],
    queryFn: () => checkTrainingStart(n!),
    enabled: n !== null,
    retry: false,
    staleTime: 2000,
  });
  return { warnings: data ?? [], error: error ?? null, checking: isFetching };
}

/** UI-45: the log, read again every 2 s while the run trains. */
export function useRunLog(session: string, id: string, live: boolean) {
  const { data, isLoading } = useQuery<string | null>({
    queryKey: ["run", session, "log", id],
    queryFn: () => getRunLog(id),
    refetchInterval: live ? 2000 : false,
  });
  return { log: data ?? null, isLoading };
}

export function useRunPlots(session: string, id: string, live: boolean) {
  const { data, isLoading } = useQuery<string[]>({
    queryKey: ["run", session, "plots", id],
    queryFn: () => listRunPlots(id),
    refetchInterval: live ? 10000 : false,
  });
  return { plots: data ?? [], isLoading };
}
