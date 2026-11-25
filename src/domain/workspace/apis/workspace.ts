import type {
  RecentProject,
  WorkspaceStatus,
} from "@/domain/workspace/apis/workspace.dto";
import call from "@/shared/api";

export async function getWorkspace() {
  return call<WorkspaceStatus>("get_workspace");
}

export async function createDefaultWorkspace() {
  return call<WorkspaceStatus>("create_default_workspace");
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

/** New Project's default Location (`~/VisionCraft`). */
export async function projectLocation() {
  return call<string>("project_location");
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

export async function revealProject() {
  return call<null>("reveal_project");
}
