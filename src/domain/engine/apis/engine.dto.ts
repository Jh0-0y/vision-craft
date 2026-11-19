/** Mirrors src-tauri/src/domain/engine/model.rs. */
export type Variant = "mac-arm64" | "win-cuda" | "win-cpu";

export type VariantReason =
  "old-macos" | "old-gpu" | "old-driver" | "no-gpu" | "read-failed";

export type Choice = {
  /** `null`: this machine can't run the engine (macOS 14 or older). */
  variant: Variant | null;
  reason: VariantReason | null;
  gpu: string | null;
};

export type InstalledEngine = {
  variant: Variant;
  lockSha256: string;
  device: string;
  python: string;
  pythonFull: string;
  torch: string;
  ultralytics: string;
  gpu: string | null;
};

export type EngineStatus = {
  choice: Choice;
  installed: InstalledEngine | null;
  updateNeeded: boolean;
  installing: boolean;
  diskBytes: number;
  /** About how much installing or updating downloads; null if the app has no number. */
  downloadBytes: number | null;
};

export const ENGINE_PROGRESS_EVENT = "engine://progress";
export const ENGINE_FINISHED_EVENT = "engine://finished";

export type EngineFinished = {
  error: { code: string; message: string } | null;
};
