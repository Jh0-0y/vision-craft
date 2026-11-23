import assert from "node:assert/strict";
import { test } from "node:test";

import { failureBranch, jobFailKey, rejectBranch } from "./modelReject.ts";

test("reject table rows map to their branch", () => {
  const rows: [number, string, string][] = [
    [0, "too_large", "tooLarge"],
    [0, "symlink", "unknown"],
    [0, "not_file", "unknown"],
    [1, "corrupt", "corrupt"],
    [3, "corrupt", "corrupt"],
    [4, "corrupt", "corrupt"],
    [5, "corrupt", "corrupt"],
    [5, "bad_tensor", "corrupt"],
    [2, "torchscript", "format"],
    [3, "unsupported_kind", "kind"],
    [6, "unsupported_kind", "kind"],
    [3, "unsafe", "unsafe"],
    [4, "unsafe", "unsafe"],
    [6, "unsafe", "unsafe"],
    [5, "no_model", "noModel"],
    [6, "unknown", "unknown"],
    [9, "new_reason", "unknown"],
  ];
  for (const [stage, reason, want] of rows) {
    assert.equal(rejectBranch(stage, reason), want, `${stage} ${reason}`);
  }
});

test("failed jobs that refused the file share the branches", () => {
  assert.equal(failureBranch({ code: "wrong_task", task: "pose" }), "kind");
  assert.equal(
    failureBranch({
      code: "checkpoint_rejected",
      stage: 4,
      reason: "unsafe",
      names: ["x"],
    }),
    "unsafe",
  );
  assert.equal(failureBranch({ code: "out_of_memory" }), null);
  assert.equal(jobFailKey("class_mismatch"), "classMismatch");
  assert.equal(jobFailKey("killed"), "failed");
  assert.equal(jobFailKey("update-needed"), "update");
});
