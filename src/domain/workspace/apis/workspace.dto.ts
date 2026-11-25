/** Mirrors `WorkspaceStatus` (src-tauri/src/domain/workspace/model.rs). */
export type WorkspaceStatus =
  | { kind: "none" }
  | { kind: "open"; path: string; mediaSession: string }
  | { kind: "unavailable"; path: string; code: string };

/** Mirrors `Recent` (workspace/model.rs): a project opened before, newest first. */
export interface RecentProject {
  path: string;
  name: string;
  /** The folder or its DB is gone. */
  missing: boolean;
}

/** Mirrors `Disk` (workspace/mod.rs): bytes on disk by kind (UI-62). */
export interface ProjectDisk {
  images: number;
  trainingSets: number;
  runs: number;
}
