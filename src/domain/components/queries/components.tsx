import { useEffect, useRef, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  cancelDownload,
  deleteComponent,
  downloadComponent,
  listComponents,
} from "@/domain/components/apis/components";
import {
  type ComponentFinished,
  type ComponentProgress,
  type ComponentState,
  FINISHED_EVENT,
  PROGRESS_EVENT,
} from "@/domain/components/apis/components.dto";
import type { AppError } from "@/shared/api/common.dto";
import { type Start, secondsLeft } from "@/utils/progress";

import { listen } from "@tauri-apps/api/event";

export const COMPONENTS_QUERY_KEY = ["components", "list"];

export function useComponents() {
  const { data } = useQuery<ComponentState[]>({
    queryKey: COMPONENTS_QUERY_KEY,
    queryFn: listComponents,
  });

  return { components: data ?? [], loaded: data !== undefined };
}

/** Live downloads by name, and the last failure per name. Refreshes the list when one ends. */
export function useDownloads(onFinished?: (e: ComponentFinished) => void) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<
    Record<string, ComponentProgress & { left?: number | null }>
  >({});
  const [failed, setFailed] = useState<Record<string, AppError>>({});
  // When each download started and from how many bytes (a resume starts past 0), for time left.
  const starts = useRef<Record<string, Start>>({});

  useEffect(() => {
    const unProgress = listen<ComponentProgress>(PROGRESS_EVENT, (e) => {
      const { name, done, total } = e.payload;
      const now = Date.now();
      starts.current[name] ??= { ms: now, done };
      const left = secondsLeft(starts.current[name], now, done, total);
      setProgress((p) => ({ ...p, [name]: { ...e.payload, left } }));
    });
    const unFinished = listen<ComponentFinished>(FINISHED_EVENT, (e) => {
      const { name, error } = e.payload;
      delete starts.current[name];
      setProgress((m) => without(m, name));
      // A cancel is the user's choice, not a failure.
      setFailed((m) =>
        error && error.code !== "CANCELLED"
          ? { ...m, [name]: error }
          : without(m, name),
      );
      void queryClient.invalidateQueries({ queryKey: COMPONENTS_QUERY_KEY });
      onFinished?.(e.payload);
    });

    return () => {
      void unProgress.then((fn) => fn());
      void unFinished.then((fn) => fn());
    };
  }, [queryClient, onFinished]);

  const { mutate: start } = useMutation<void, AppError, string>({
    mutationKey: ["components", "download"],
    mutationFn: downloadComponent,
    onMutate: (name) => {
      setFailed((m) => without(m, name));
      setProgress((p) => ({ ...p, [name]: { name, done: 0, total: 0 } }));
    },
    onError: (err, name) => {
      setProgress((m) => without(m, name));
      setFailed((f) => ({ ...f, [name]: err }));
    },
  });

  return {
    progress,
    failed,
    download: start,
    cancel: (name: string) => void cancelDownload(name),
  };
}

export function useDeleteComponent() {
  const queryClient = useQueryClient();
  const { mutate } = useMutation<void, AppError, string>({
    mutationKey: ["components", "delete"],
    mutationFn: deleteComponent,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: COMPONENTS_QUERY_KEY }),
  });

  return { remove: mutate };
}

function without<T>(m: Record<string, T>, name: string) {
  const next = { ...m };
  delete next[name];
  return next;
}
