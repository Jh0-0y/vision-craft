import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import type {
  HiddenSummary,
  ProjectDisk,
  RecentProject,
  WorkspaceStatus,
} from "@/domain/workspace/apis/workspace.dto";
import call from "@/shared/api";

export async function getWorkspace() {
  return call<WorkspaceStatus>("get_workspace");
}

/** Open Project…: only an existing project opens. `null` when the user cancels the picker. */
export async function pickWorkspace() {
  return call<WorkspaceStatus | null>("pick_workspace");
}

export async function openProject(path: string) {
  return call<WorkspaceStatus>("open_project", { path });
}

export async function newProject({
  location,
  name,
}: {
  location: string;
  name: string;
}) {
  return call<WorkspaceStatus>("new_project", { location, name });
}

/** New Project's Location: the last one used or set in Settings; null until one is picked. */
export async function projectLocation() {
  return call<string | null>("project_location");
}

/** `null` when the user cancels the picker. */
export async function pickProjectLocation() {
  return call<string | null>("pick_project_location");
}

export async function listRecentProjects() {
  return call<RecentProject[]>("list_recent_projects");
}

export async function forgetRecentProject(path: string) {
  return call<null>("forget_recent_project", { path });
}

/** Clear Recent Projects: keeps the open project only. */
export async function clearRecentProjects() {
  return call<null>("clear_recent_projects");
}

export async function revealProject() {
  return call<null>("reveal_project");
}

/** Settings › Project "Change…": picks and keeps the New Projects Location. `null` when cancelled. */
export async function changeProjectLocation() {
  return call<string | null>("change_project_location");
}

/** The project's other datasets that hold data (hidden, ADR-012). */
export async function listHiddenDatasets() {
  return call<Dataset[]>("list_hidden_datasets");
}

export async function hiddenDataSummary(ids: string[]) {
  return call<HiddenSummary>("hidden_data_summary", { ids });
}

/** Deletes hidden data for good (H10). */
export async function deleteHiddenData(ids: string[]) {
  return call<null>("delete_hidden_data", { ids });
}

/** Use another dataset; the project reopens (a new session) in every window. */
export async function switchDataset(id: string) {
  return call<WorkspaceStatus>("switch_dataset", { id });
}

export async function projectDisk() {
  return call<ProjectDisk>("project_disk");
}
