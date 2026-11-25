import { useEffect } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createDefaultWorkspace,
  forgetRecentProject,
  getWorkspace,
  listRecentProjects,
  newProject,
  openProject,
  pickProjectLocation,
  pickWorkspace,
  projectLocation,
} from "@/domain/workspace/apis/workspace";
import type {
  RecentProject,
  WorkspaceStatus,
} from "@/domain/workspace/apis/workspace.dto";
import type { AppError } from "@/shared/api/common.dto";

import { listen } from "@tauri-apps/api/event";

const WORKSPACE_QUERY_KEY = ["workspace", "status"];
const RECENT_QUERY_KEY = ["workspace", "recent"];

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

/** Open Project…, a Recent row and New Project all switch the open project. */
function useSwitch<V>(
  key: string,
  fn: (v: V) => Promise<WorkspaceStatus | null>,
) {
  const queryClient = useQueryClient();

  return useMutation<WorkspaceStatus | null, AppError, V>({
    mutationKey: ["workspace", key],
    mutationFn: fn,
    onSuccess: (data) => {
      if (data) {
        queryClient.setQueryData(WORKSPACE_QUERY_KEY, data);
        void queryClient.invalidateQueries({ queryKey: RECENT_QUERY_KEY });
      }
    },
  });
}

export function usePickWorkspace() {
  const { mutate, isPending } = useSwitch<void>("pick", pickWorkspace);

  return { pick: mutate, isLoading: isPending };
}

export function useOpenProject() {
  const { mutate, isPending } = useSwitch<string>("open", openProject);

  return { open: mutate, isLoading: isPending };
}

export function useNewProject() {
  const { mutate, isPending } = useSwitch<{ location: string; name: string }>(
    "new",
    newProject,
  );

  return { create: mutate, isLoading: isPending };
}

export function useProjectLocation() {
  const { data } = useQuery<string>({
    queryKey: ["workspace", "location"],
    queryFn: projectLocation,
    staleTime: Infinity,
  });

  return data;
}

export function usePickProjectLocation() {
  const { mutate, isPending } = useMutation<string | null, AppError>({
    mutationKey: ["workspace", "pickLocation"],
    mutationFn: pickProjectLocation,
  });

  return { pickLocation: mutate, isLoading: isPending };
}

export function useRecentProjects() {
  const { data } = useQuery<RecentProject[]>({
    queryKey: RECENT_QUERY_KEY,
    queryFn: listRecentProjects,
  });

  return data ?? [];
}

export function useForgetRecent() {
  const queryClient = useQueryClient();

  const { mutate } = useMutation<null, AppError, string>({
    mutationKey: ["workspace", "forget"],
    mutationFn: forgetRecentProject,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: RECENT_QUERY_KEY }),
  });

  return mutate;
}
