import { useEffect, useRef, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  deleteEngine,
  getEngineStatus,
  installEngine,
  cancelEngineInstall,
} from "@/domain/engine/apis/engine";
import {
  ENGINE_FINISHED_EVENT,
  ENGINE_PROGRESS_EVENT,
  type EngineFinished,
  type EngineStatus,
  type Variant,
} from "@/domain/engine/apis/engine.dto";
import { COMPONENTS_QUERY_KEY } from "@/domain/components/queries/components";
import type { AppError } from "@/shared/api/common.dto";
import { NO_UV, type Start, secondsLeft, uvLine } from "@/utils/progress";

import { listen } from "@tauri-apps/api/event";

export const ENGINE_QUERY_KEY = ["engine", "status"];

export function useEngineStatus() {
  const { data, isLoading } = useQuery<EngineStatus>({
    queryKey: ENGINE_QUERY_KEY,
    queryFn: getEngineStatus,
  });

  return { engine: data, isLoading };
}

/** The install in flight: uv's latest line, the bytes it has downloaded and since when, and the
 * failure if the last one failed. */
export function useEngineInstall(
  onFinished?: (e: EngineFinished) => void,
  /** About how many bytes the install downloads (`EngineStatus.downloadBytes`), for time left. */
  total?: number | null,
) {
  const queryClient = useQueryClient();
  const [line, setLine] = useState<string | null>(null);
  const [tally, setTally] = useState(NO_UV);
  // Set at the first line this window sees (the install may have started in the other window).
  const start = useRef<Start | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  // Set on the click itself: two clicks in one tick both run before onMutate's line renders.
  const asked = useRef(false);

  useEffect(() => {
    const unProgress = listen<string>(ENGINE_PROGRESS_EVENT, (e) => {
      const now = Date.now();
      start.current ??= { ms: now, done: 0 };
      const from = start.current;
      setLine(e.payload);
      setTally((t) => {
        const next = uvLine(t, e.payload);
        setLeft(total ? secondsLeft(from, now, next.done, total) : null);
        return next;
      });
    });
    const unFinished = listen<EngineFinished>(ENGINE_FINISHED_EVENT, (e) => {
      asked.current = false;
      setLine(null);
      setTally(NO_UV);
      setLeft(null);
      start.current = null;
      // A cancel is the user's choice: back to the start, not a failure.
      setError(e.payload.error?.code === "CANCELLED" ? null : e.payload.error);
      void queryClient.invalidateQueries({ queryKey: ENGINE_QUERY_KEY });
      // Fonts come with the engine.
      void queryClient.invalidateQueries({ queryKey: COMPONENTS_QUERY_KEY });
      onFinished?.(e.payload);
    });

    return () => {
      void unProgress.then((fn) => fn());
      void unFinished.then((fn) => fn());
    };
  }, [queryClient, onFinished, total]);

  const { mutate } = useMutation<void, AppError, Variant | undefined>({
    mutationKey: ["engine", "install"],
    mutationFn: installEngine,
    onMutate: () => {
      setError(null);
      setLine("");
      setTally(NO_UV);
      setLeft(null);
      start.current = { ms: Date.now(), done: 0 };
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ENGINE_QUERY_KEY }),
    onError: (err) => {
      asked.current = false;
      setLine(null);
      setError(err);
    },
  });

  return {
    line,
    /** Bytes downloaded so far (large files only, see `uvLine`). */
    done: tally.done,
    /** Seconds left at the speed so far, against `total`; null when unknown. */
    left,
    error,
    /** False when an install is already asked for or running (the click does nothing). */
    install: (v?: Variant) => {
      if (asked.current || line !== null) return false;
      asked.current = true;
      mutate(v);
      return true;
    },
    cancel: () => void cancelEngineInstall(),
  };
}

export function useDeleteEngine() {
  const queryClient = useQueryClient();
  const { mutate } = useMutation<void, AppError>({
    mutationKey: ["engine", "delete"],
    mutationFn: deleteEngine,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ENGINE_QUERY_KEY }),
  });

  return { remove: () => mutate() };
}
