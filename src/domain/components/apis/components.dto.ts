/** Mirrors `State` in src-tauri/src/domain/components/model.rs. */
export type ComponentKind = "weight" | "font" | "ffmpeg";

export type ComponentState = {
  name: string;
  kind: ComponentKind;
  bytes: number;
  installed: "yes" | "no" | "partial" | "unavailable";
  /** Bytes on disk: the `.part` size, or `bytes` when installed. */
  have: number;
};

export const PROGRESS_EVENT = "components://progress";
export const FINISHED_EVENT = "components://finished";

export type ComponentProgress = { name: string; done: number; total: number };
export type ComponentFinished = {
  name: string;
  error: { code: string; message: string } | null;
};
