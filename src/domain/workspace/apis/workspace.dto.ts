/** Mirrors `WorkspaceStatus` (src-tauri/src/domain/workspace/model.rs). */
export type WorkspaceStatus =
  | { kind: "none" }
  | { kind: "open"; path: string; mediaSession: string }
  | { kind: "unavailable"; path: string; code: string };
