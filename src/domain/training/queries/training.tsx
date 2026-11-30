import { useEffect, useState } from "react";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import {
  buildTrainingSetFiles,
  createTrainingSet,
  deleteTrainingSet,
  deleteTrainingSetFiles,
  getTrainingDefaults,
  getTileCount,
  getTrainingSetSummary,
  listTrainingSetItems,
  listTrainingSets,
  previewTrainingSet,
  stopJob,
} from "@/domain/training/apis/training";
import {
  TILE_PROGRESS_EVENT,
  type BuildResult,
  type Defaults,
  type NewTrainingSet,
  type Preview,
  type SetImageItem,
  type SetItem,
  type Summary,
  type TileInput,
  type TileProgress,
  type TrainingSet,
} from "@/domain/training/apis/training.dto";
import type { AppError } from "@/shared/api/common.dto";

import { listen } from "@tauri-apps/api/event";

// The workspace session is in every key, so another workspace never shows old rows.
const setsKey = (session: string) => ["training", session, "sets"];
const summaryKey = (session: string, id: string) => [
  "training",
  session,
  "summary",
  id,
];

export function useTrainingDefaults() {
  const { data } = useQuery<Defaults>({
    queryKey: ["training", "defaults"],
    queryFn: getTrainingDefaults,
    staleTime: Infinity,
  });
  return data;
}

/** Sets of one dataset, newest first. */
export function useTrainingSets(session: string, datasetId: string) {
  const { data, isLoading } = useQuery<SetItem[]>({
    queryKey: setsKey(session),
    queryFn: listTrainingSets,
  });
  return {
    sets: (data ?? []).filter((i) => i.set.datasetId === datasetId),
    all: data ?? [],
    isLoading,
  };
}

export function useTrainingSetSummary(session: string, id: string) {
  const { data, error } = useQuery<Summary, AppError>({
    queryKey: summaryKey(session, id),
    queryFn: () => getTrainingSetSummary(id),
  });
  return { summary: data, error };
}

/** Sheet numbers for the form as it is; off while no class is chosen. */
export function useTrainingSetPreview(session: string, form: NewTrainingSet) {
  // The name doesn't change the numbers.
  const { data, error, isFetching } = useQuery<Preview, AppError>({
    queryKey: ["training", session, "preview", { ...form, name: "" }],
    queryFn: () => previewTrainingSet(form),
    enabled: form.classIds.length > 0,
    // Typing keeps the last numbers instead of blanking them.
    placeholderData: keepPreviousData,
  });
  return { preview: data, error, isFetching };
}

/** "W×H px → N tiles" (rule tiling-v1, counted in Rust). */
export function useTileCount(width: number, height: number, tile: TileInput) {
  const { data } = useQuery<number, AppError>({
    queryKey: ["training", "tile-count", width, height, tile],
    queryFn: () => getTileCount(width, height, tile),
    staleTime: Infinity,
  });
  return data;
}

/** Train and val lists of a made set (read-only). */
export function useTrainingSetItems(session: string, id: string) {
  const { data, error, isLoading } = useQuery<SetImageItem[], AppError>({
    queryKey: ["training", session, "items", id],
    queryFn: () => listTrainingSetItems(id),
  });
  return { items: data ?? [], error, isLoading };
}

export function useCreateTrainingSet(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync, isPending, error, reset } = useMutation<
    TrainingSet,
    AppError,
    NewTrainingSet
  >({
    mutationKey: ["training", "create"],
    mutationFn: createTrainingSet,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: setsKey(session) }),
  });
  return { create: mutateAsync, isPending, error, reset };
}

/** Builds a set's files; `progress` is the tile job's while it runs. */
export function useBuildFiles(session: string) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<TileProgress | null>(null);

  useEffect(() => {
    const un = listen<TileProgress>(TILE_PROGRESS_EVENT, (e) =>
      setProgress(e.payload),
    );
    return () => void un.then((fn) => fn());
  }, []);

  const { mutateAsync } = useMutation<
    BuildResult,
    AppError,
    { id: string; allowCopy: boolean }
  >({
    mutationKey: ["training", "build"],
    mutationFn: ({ id, allowCopy }) => buildTrainingSetFiles(id, allowCopy),
    onMutate: () => {
      setProgress(null);
      // The list shows "building" right away.
      void queryClient.invalidateQueries({ queryKey: setsKey(session) });
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["training", session] }),
  });

  return { build: mutateAsync, progress, stop: () => void stopJob() };
}

function useSetMutation(session: string, fn: (id: string) => Promise<void>) {
  const queryClient = useQueryClient();
  const { mutateAsync } = useMutation<void, AppError, string>({
    mutationFn: fn,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: setsKey(session) }),
  });
  return mutateAsync;
}

export const useDeleteSetFiles = (session: string) =>
  useSetMutation(session, deleteTrainingSetFiles);

/** H26: `withRuns` deletes the runs made from it too, so runs and scores read again. */
export function useDeleteSet(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync } = useMutation<
    void,
    AppError,
    { id: string; withRuns: boolean }
  >({
    mutationFn: (v) => deleteTrainingSet(v.id, v.withRuns),
    onSettled: () =>
      Promise.all(
        ["run", "training", "validation"].map((k) =>
          queryClient.invalidateQueries({ queryKey: [k, session] }),
        ),
      ),
  });
  return (id: string, withRuns = false) => mutateAsync({ id, withRuns });
}
