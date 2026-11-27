import assert from "node:assert/strict";
import { test } from "node:test";

import { errorMessage } from "./errorMessage.ts";

const errors = {
  INVALID_INPUT: "invalid",
  DB: "db",
  IO: "io",
  SCHEMA_TOO_NEW: "too new",
  NO_WORKSPACE: "no workspace",
  WORKSPACE_NOT_FOUND: "not found",
  NOT_A_WORKSPACE: "not a workspace",
  FOLDER_EXISTS: "folder exists",
  STALE_LABELS: "stale",
  JOB_BUSY: "busy",
  FFMPEG_MISSING: "no ffmpeg",
  FFMPEG_BROKEN: "ffmpeg broken",
  VIDEO_REJECTED: "bad video",
  NETWORK: "network",
  CHECKSUM: "checksum",
  NO_SPACE: "no space",
  DOWNLOADING: "downloading",
  ENGINE_INSTALL: "engine install",
  ENGINE_UNSUPPORTED: "engine unsupported",
  ENGINE_MISSING: "engine missing",
  JOB_FAILED: "job failed",
  SET_FILES_MISSING: "set files missing",
  NO_TRAIN_BOXES: "no train boxes",
  VAL_EMPTY: "val empty",
  WEIGHTS_MISSING: "weights missing",
  MODEL_MISSING: "model missing",
  TRAINING_SET_IN_USE: "training set in use",
  TRAINING_SET_HAS_RUNS: "training set has runs",
  RUN_NOT_RESUMABLE: "run not resumable",
  RESUME_VERSION_MISMATCH: "resume version mismatch",
  CLASS_MISMATCH: "class mismatch",
  UNKNOWN: "unknown",
  dismiss: "dismiss",
};

void test("errorMessage maps a known code", () => {
  assert.equal(
    errorMessage({ code: "DB", message: "disk I/O error" }, errors),
    "db",
  );
});

void test("errorMessage falls back for an unknown code", () => {
  assert.equal(
    errorMessage({ code: "NEW_CODE", message: "x" }, errors),
    "unknown",
  );
});
