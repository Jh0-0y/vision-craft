/** Mirrors `model_import` and `job::Failure` (src-tauri/src/domain/). */
import type { Model } from "@/domain/training/apis/run.dto";

/** A worker `failed` line: `code` plus its fields spread in (e.g. `stage`, `reason`, `names`). */
export interface Failure {
  code: string;
  [field: string]: unknown;
}

export type ImportOutcome =
  | { kind: "imported"; model: Model }
  /** `names`: outside text from the file, render as text only. */
  | { kind: "rejected"; stage: number; reason: string; names: string[] }
  | { kind: "failed"; failure: Failure };
