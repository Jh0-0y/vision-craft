import type { ComponentState } from "@/domain/components/apis/components.dto";
import call from "@/shared/api";

export async function listComponents() {
  return call<ComponentState[]>("list_components");
}

/** Returns at once; progress and the end come as events. */
export async function downloadComponent(name: string) {
  return call<void>("download_component", { name });
}

/** Stops a download; it ends with `CANCELLED` and resumes from where it stopped. */
export async function cancelDownload(name: string) {
  return call<void>("cancel_download", { name });
}

export async function deleteComponent(name: string) {
  return call<void>("delete_component", { name });
}
