import { useEffect, useState } from "react";

import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import {
  getAutolabelGroups,
  getModelClasses,
  startAutolabel,
} from "@/domain/autolabel/apis/autolabel";
import type {
  AutolabelProgress,
  AutolabelStatus,
  Groups,
  ModelRef,
  NewAutolabel,
  Started,
  Tally,
} from "@/domain/autolabel/apis/autolabel.dto";
import {
  JOB_PROGRESS_EVENT,
  JOB_STATUS_EVENT,
} from "@/domain/training/apis/run.dto";
import { stopJob } from "@/domain/training/apis/training";
import type { AppError } from "@/shared/api/common.dto";

import { listen } from "@tauri-apps/api/event";

export function useAutolabelGroups(
  session: string,
  datasetId: string,
  scope: NewAutolabel["scope"],
  imageIds: string[],
) {
  const { data } = useQuery<Groups>({
    // The images list key prefix, so label changes refresh the counts too.
    queryKey: ["dataset", session, "autolabel", datasetId, scope, imageIds],
    queryFn: () => getAutolabelGroups(datasetId, scope, imageIds),
  });
  return data;
}

const refKey = (w: ModelRef) => (w.kind === "model" ? w.id : w.file);

/** Class names of each picked model (undefined while loading). */
export function useModelClasses(session: string, weights: ModelRef[]) {
  return useQueries({
    queries: weights.map((w) => ({
      queryKey: ["autolabel", session, "classes", w.kind, refKey(w)],
      queryFn: () => getModelClasses(w),
      staleTime: Infinity,
    })),
  }).map((q) => q.data as string[] | undefined);
}

/** What the screen knows of the run it started. */
export interface AutolabelLive {
  id: string;
  datasetId: string;
  /** Model names for the banner. */
  label: string;
  total: number;
  /** Date.now() at the start, for the time left. */
  startedAt: number;
  tally: Tally;
  end: { state: string; code?: string; stopped: boolean } | null;
}

const ZERO: Tally = {
  done: 0,
  written: 0,
  boxes: 0,
  empty: 0,
  stale: 0,
  errors: 0,
};

/**
 * Starts autolabel runs and follows their events (`autolabelId`). Results land in the list as
 * each batch is written, so the images are read again on every written batch.
 */
export function useAutolabel(session: string) {
  const queryClient = useQueryClient();
  const [live, setLive] = useState<AutolabelLive | null>(null);
  const { mutateAsync, isPending, error, reset } = useMutation<
    Started,
    AppError,
    NewAutolabel
  >({ mutationFn: startAutolabel });

  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["dataset", session] });
      void queryClient.invalidateQueries({ queryKey: ["labeling", session] });
    };
    const unProgress = listen<AutolabelProgress>(JOB_PROGRESS_EVENT, (e) => {
      const { autolabelId, tally, stage } = e.payload;
      if (!autolabelId || !tally) return;
      setLive((l) => (l?.id === autolabelId ? { ...l, tally } : l));
      if (stage === "write") refresh();
    });
    const unStatus = listen<AutolabelStatus>(JOB_STATUS_EVENT, (e) => {
      const { autolabelId, status, stopped, tally } = e.payload;
      if (!autolabelId || !tally) return;
      setLive((l) =>
        l?.id === autolabelId
          ? {
              ...l,
              tally,
              end: { ...status, stopped: !!stopped },
            }
          : l,
      );
      refresh();
    });
    return () => {
      void unProgress.then((fn) => fn());
      void unStatus.then((fn) => fn());
    };
  }, [queryClient, session]);

  const start = (n: NewAutolabel, label: string) =>
    mutateAsync(n).then((s) => {
      setLive({
        id: s.id,
        datasetId: n.datasetId,
        label,
        total: s.total,
        startedAt: Date.now(),
        tally: ZERO,
        end: null,
      });
      // New classes may have been made.
      void queryClient.invalidateQueries({ queryKey: ["labeling", session] });
    });
  return {
    live,
    running: !!live && !live.end,
    start,
    clear: () => setLive(null),
    stop: stopJob,
    isPending,
    error,
    reset,
  };
}
