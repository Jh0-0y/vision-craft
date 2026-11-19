import { useEffect, useState } from "react";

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

import { listen } from "@tauri-apps/api/event";

export const ENGINE_QUERY_KEY = ["engine", "status"];

export function useEngineStatus() {
  const { data, isLoading } = useQuery<EngineStatus>({
    queryKey: ENGINE_QUERY_KEY,
    queryFn: getEngineStatus,
  });

  return { engine: data, isLoading };
}

/** The install in flight: uv's latest line, and the failure if the last one failed. */
export function useEngineInstall(onFinished?: (e: EngineFinished) => void) {
  const queryClient = useQueryClient();
  const [line, setLine] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);

  useEffect(() => {
    const unProgress = listen<string>(ENGINE_PROGRESS_EVENT, (e) =>
      setLine(e.payload),
    );
    const unFinished = listen<EngineFinished>(ENGINE_FINISHED_EVENT, (e) => {
      setLine(null);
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
  }, [queryClient, onFinished]);

  const { mutate } = useMutation<void, AppError, Variant | undefined>({
    mutationKey: ["engine", "install"],
    mutationFn: installEngine,
    onMutate: () => {
      setError(null);
      setLine("");
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ENGINE_QUERY_KEY }),
    onError: (err) => {
      setLine(null);
      setError(err);
    },
  });

  return {
    line,
    error,
    install: (v?: Variant) => mutate(v),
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
