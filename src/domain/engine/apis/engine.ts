import type { EngineStatus, Variant } from "@/domain/engine/apis/engine.dto";
import call from "@/shared/api";

export async function getEngineStatus() {
  return call<EngineStatus>("get_engine_status");
}

/** Installs the build this machine should use, or `variant` to switch. Returns at once. */
export async function installEngine(variant?: Variant) {
  return call<void>("install_engine", { variant: variant ?? null });
}

export async function deleteEngine() {
  return call<void>("delete_engine");
}

/** Variant, versions, device, GPU and lock hash onto the clipboard (Rust writes it). */
export async function copyEngineStatus() {
  return call<void>("copy_engine_status");
}
