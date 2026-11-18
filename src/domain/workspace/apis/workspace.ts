import type { WorkspaceStatus } from "@/domain/workspace/apis/workspace.dto";
import call from "@/shared/api";

export async function getWorkspace() {
  return call<WorkspaceStatus>("get_workspace");
}

export async function createDefaultWorkspace() {
  return call<WorkspaceStatus>("create_default_workspace");
}

/** `null` when the user cancels the folder picker. */
export async function pickWorkspace() {
  return call<WorkspaceStatus | null>("pick_workspace");
}
