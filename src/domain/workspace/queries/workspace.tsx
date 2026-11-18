import { useEffect } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createDefaultWorkspace,
  getWorkspace,
  pickWorkspace,
} from "@/domain/workspace/apis/workspace";
import type { WorkspaceStatus } from "@/domain/workspace/apis/workspace.dto";
import type { AppError } from "@/shared/api/common.dto";

import { listen } from "@tauri-apps/api/event";

const WORKSPACE_QUERY_KEY = ["workspace", "status"];

/** Current workspace, kept live by `workspace://changed` (a switch from the settings window). */
export function useWorkspace() {
  const queryClient = useQueryClient();

  const { data, isLoading, refetch, isFetching } = useQuery<WorkspaceStatus>({
    queryKey: WORKSPACE_QUERY_KEY,
    queryFn: getWorkspace,
  });

  useEffect(() => {
    const unlisten = listen<WorkspaceStatus>("workspace://changed", (e) =>
      queryClient.setQueryData(WORKSPACE_QUERY_KEY, e.payload),
    );

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [queryClient]);

  // `get_workspace` retries the remembered folder, so refetching is "look again".
  return { workspace: data, isLoading, retry: refetch, isRetrying: isFetching };
}

export function useCreateDefaultWorkspace() {
  const queryClient = useQueryClient();

  const { mutate, isPending } = useMutation<WorkspaceStatus, AppError>({
    mutationKey: ["workspace", "createDefault"],
    mutationFn: createDefaultWorkspace,
    onSuccess: (data) => queryClient.setQueryData(WORKSPACE_QUERY_KEY, data),
  });

  return { createDefault: mutate, isLoading: isPending };
}

export function usePickWorkspace() {
  const queryClient = useQueryClient();

  const { mutate, isPending } = useMutation<WorkspaceStatus | null, AppError>({
    mutationKey: ["workspace", "pick"],
    mutationFn: pickWorkspace,
    onSuccess: (data) => {
      if (data) {
        queryClient.setQueryData(WORKSPACE_QUERY_KEY, data);
      }
    },
  });

  return { pick: mutate, isLoading: isPending };
}
