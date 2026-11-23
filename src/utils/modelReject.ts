// Type-only imports: erased at runtime, so node --test needs no alias resolution.
import type { Failure } from "@/domain/model_import/apis/model_import.dto";

/** Screen branches of a refused model file (handoff.md 6, vc-ai reject table). */
export type RejectBranch =
  | "tooLarge"
  | "link"
  | "notFile"
  | "corrupt"
  | "format"
  | "kind"
  | "unsafe"
  | "noModel"
  | "unknown";

/** Branches about what was picked, not the file's content: no "what you can do", no names. */
export const pickBranch = (b: RejectBranch) => b === "link" || b === "notFile";

/** `(stage, reason)` from the worker (or Rust's stage 0) → branch. */
export function rejectBranch(stage: number, reason: string): RejectBranch {
  if (stage === 0 && reason === "too_large") return "tooLarge";
  if (stage === 0 && reason === "symlink") return "link";
  if (stage === 0 && reason === "not_file") return "notFile";
  if (reason === "corrupt" && [1, 3, 4, 5].includes(stage)) return "corrupt";
  if (stage === 5 && reason === "bad_tensor") return "corrupt";
  if (stage === 2 && reason === "torchscript") return "format";
  if (reason === "unsupported_kind" && (stage === 3 || stage === 6))
    return "kind";
  if (reason === "unsafe" && [3, 4, 6].includes(stage)) return "unsafe";
  if (stage === 5 && reason === "no_model") return "noModel";
  // (6, unknown) and anything new.
  return "unknown";
}

/** A failed job that refused the model file, or null for other failures. */
export function failureBranch(f: Failure): RejectBranch | null {
  if (f.code === "wrong_task") return "kind";
  if (f.code === "checkpoint_rejected")
    return rejectBranch(Number(f.stage), String(f.reason));
  return null;
}

/** Text keys for other job failures (validation, inference). */
export type JobFailKey =
  "classMismatch" | "data" | "memory" | "update" | "failed";

export function jobFailKey(code: string): JobFailKey {
  if (code === "class_mismatch") return "classMismatch";
  if (code === "data_error") return "data";
  if (code === "out_of_memory") return "memory";
  if (code === "update_needed" || code === "update-needed") return "update";
  return "failed";
}
