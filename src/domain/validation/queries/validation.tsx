import { useEffect, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  JOB_PROGRESS_EVENT,
  JOB_STATUS_EVENT,
} from "@/domain/training/apis/run.dto";
import {
  listValScores,
  startValidation,
} from "@/domain/validation/apis/validation";
import type {
  NewVal,
  ValProgress,
  ValScore,
  ValStatus,
} from "@/domain/validation/apis/validation.dto";
import { stopJob } from "@/domain/training/apis/training";
import type { AppError } from "@/shared/api/common.dto";

import { listen } from "@tauri-apps/api/event";

const scoresKey = (session: string, modelId: string) => [
  "validation",
  session,
  "scores",
  modelId,
];

export function useValScores(session: string, modelId: string | undefined) {
  const { data } = useQuery<ValScore[]>({
    queryKey: scoresKey(session, modelId ?? ""),
    queryFn: () => listValScores(modelId!),
    enabled: !!modelId,
  });
  return data ?? [];
}

/** What the screen knows of the validation it started: running (with the last
 * worker line) or how it ended. */
export interface ValLive {
  valId: string;
  /** Validation (UI-49) or a Compare Models row (UI-51). */
  source: "val" | "compare";
  newVal: NewVal;
  progress: ValProgress | null;
  end: ValStatus["status"] | null;
}

/**
 * Starts validations and follows their events (`valId`); the final status comes after the
 * score is recorded, so the scores are read again then.
 */
export function useValidation(session: string) {
  const queryClient = useQueryClient();
  const [live, setLive] = useState<ValLive | null>(null);
  const { mutateAsync, isPending, error, reset } = useMutation<
    string,
    AppError,
    NewVal
  >({ mutationFn: startValidation });

  useEffect(() => {
    const unProgress = listen<ValProgress>(JOB_PROGRESS_EVENT, (e) => {
      const p = e.payload;
      if (!p.valId) return;
      setLive((l) => (l?.valId === p.valId ? { ...l, progress: p } : l));
    });
    const unStatus = listen<ValStatus>(JOB_STATUS_EVENT, (e) => {
      const { valId, status } = e.payload;
      if (!valId) return;
      const s = status.state;
      if (s === "starting" || s === "running" || s === "stopping") return;
      setLive((l) => (l?.valId === valId ? { ...l, end: status } : l));
      void queryClient.invalidateQueries({ queryKey: ["validation", session] });
      // The job may have scrubbed an imported model (`cleaned`).
      void queryClient.invalidateQueries({ queryKey: ["run", session] });
    });
    return () => {
      void unProgress.then((fn) => fn());
      void unStatus.then((fn) => fn());
    };
  }, [queryClient, session]);

  const start = (newVal: NewVal, source: ValLive["source"] = "val") =>
    mutateAsync(newVal).then((valId) => {
      setLive({ valId, source, newVal, progress: null, end: null });
      return valId;
    });
  return {
    live,
    start,
    clear: () => setLive(null),
    stop: stopJob,
    isPending,
    error,
    reset,
  };
}
