// fetch-uv refuses an archive whose sha256 doesn't match and leaves no file behind.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("fetch-uv rejects a tampered archive", async () => {
  const server = createServer((_req, res) => res.end("not uv"));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const out = mkdtempSync(join(tmpdir(), "fetch-uv-test-"));
  try {
    const { code, stderr } = await new Promise((resolve) => {
      const p = spawn(
        process.execPath,
        ["scripts/fetch-uv.mjs", "aarch64-apple-darwin"],
        {
          env: {
            ...process.env,
            VC_UV_BASE_URL: `http://127.0.0.1:${server.address().port}`,
            VC_UV_OUT_DIR: out,
          },
        },
      );
      let stderr = "";
      p.stderr.on("data", (d) => (stderr += d));
      p.on("close", (code) => resolve({ code, stderr }));
    });
    assert.notEqual(code, 0);
    assert.match(stderr, /sha256/);
    assert.deepEqual(readdirSync(out), []);
  } finally {
    server.close();
  }
});
