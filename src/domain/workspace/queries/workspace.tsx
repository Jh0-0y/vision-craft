import { useEffect } from "react";

import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import {
  changeProjectLocation,
  clearRecentProjects,
  deleteHiddenData,
  forgetRecentProject,
  getWorkspace,
  hiddenDataSummary,
  listHiddenDatasets,
  listRecentProjects,
  newProject,
  openProject,
  pickProjectLocation,
  pickWorkspace,
  projectDisk,
  projectLocation,
  switchDataset,
} from "@/domain/workspace/apis/workspace";
import type {
  HiddenSummary,
  ProjectDisk,
  RecentProject,
  WorkspaceStatus,
} from "@/domain/workspace/apis/workspace.dto";
import type { AppError } from "@/shared/api/common.dto";

import { listen } from "@tauri-apps/api/event";

const WORKSPACE_QUERY_KEY = ["workspace", "status"];
const RECENT_QUERY_KEY = ["workspace", "recent"];
const LOCATION_QUERY_KEY = ["workspace", "location"];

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
        // New Project keeps its location for the next one.
        void queryClient.invalidateQueries({ queryKey: LOCATION_QUERY_KEY });
      }
    },
  });
}

export function usePickWorkspace() {
  const { mutate, isPending } = useSwitch<void>("pick", pickWorkspace);

  return { pick: mutate, isLoading: isPending };
}

/** Locate… for a gone Recent row: Open Project…, then the old row leaves once a project opens
 * from another place (H14 5). In the mutation, since the switch remounts the picker. */
export function useLocateProject() {
  const { mutate } = useSwitch<string>("locate", async (old) => {
    const s = await pickWorkspace();
    if (s?.kind === "open" && s.path !== old) await forgetRecentProject(old);
    return s;
  });

  return mutate;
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
  // Read again on each open: Settings › Project may have changed it in the other window.
  const { data } = useQuery<string | null>({
    queryKey: LOCATION_QUERY_KEY,
    queryFn: projectLocation,
    staleTime: 0,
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

export function useClearRecent() {
  const queryClient = useQueryClient();

  const { mutate } = useMutation<null, AppError>({
    mutationKey: ["workspace", "clearRecent"],
    mutationFn: clearRecentProjects,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: RECENT_QUERY_KEY }),
  });

  return () => mutate();
}

/** The project being opened from the recent list, while it opens. */
export function useOpeningProject() {
  const paths = useMutationState({
    filters: { mutationKey: ["workspace", "open"], status: "pending" },
    select: (m) => m.state.variables as string,
  });

  return paths.at(-1) ?? null;
}

export function useChangeProjectLocation() {
  const queryClient = useQueryClient();
  const { mutate, isPending } = useMutation<string | null, AppError>({
    mutationKey: ["workspace", "changeLocation"],
    mutationFn: changeProjectLocation,
    onSuccess: (path) => {
      if (path) queryClient.setQueryData(LOCATION_QUERY_KEY, path);
    },
  });

  return { change: () => mutate(), isLoading: isPending };
}

/** Settings › Project: the hidden datasets and the disk use, read again each time the tab shows. */
export function useProjectFacts(open: boolean) {
  const hidden = useQuery<Dataset[]>({
    queryKey: ["workspace", "hidden"],
    queryFn: listHiddenDatasets,
    enabled: open,
    staleTime: 0,
  });
  const disk = useQuery<ProjectDisk>({
    queryKey: ["workspace", "disk"],
    queryFn: projectDisk,
    enabled: open,
    staleTime: 0,
  });

  return { hidden: hidden.data, disk: disk.data };
}

/** Delete…'s numbers for the hidden data `ids`. */
export function useHiddenSummary(ids: string[]) {
  const { data } = useQuery<HiddenSummary>({
    queryKey: ["workspace", "hidden-summary", ids],
    queryFn: () => hiddenDataSummary(ids),
    staleTime: 0,
  });
  return data;
}

export function useDeleteHiddenData() {
  const queryClient = useQueryClient();

  const { mutate, isPending, error } = useMutation<null, AppError, string[]>({
    mutationKey: ["workspace", "deleteHidden"],
    mutationFn: deleteHiddenData,
    meta: { ownError: true },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["workspace", "hidden"] });
      void queryClient.invalidateQueries({ queryKey: ["workspace", "disk"] });
    },
  });

  return { remove: mutate, isDeleting: isPending, error };
}

export function useSwitchDataset() {
  const { mutate, isPending, error } = useSwitch<string>(
    "switchDataset",
    switchDataset,
  );

  return { switchTo: mutate, isLoading: isPending, error };
}
