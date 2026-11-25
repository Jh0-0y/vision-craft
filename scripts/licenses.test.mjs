import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const file = (p) => new URL(`../${p}`, import.meta.url);
const NOTICES = file("src-tauri/resources/THIRD-PARTY-NOTICES.txt");

test("THIRD-PARTY-NOTICES.txt lists every direct dependency (rerun node scripts/licenses.mjs if not)", () => {
  assert.ok(
    existsSync(NOTICES),
    "notice file missing: run node scripts/licenses.mjs",
  );
  const listed = new Set(
    readFileSync(NOTICES, "utf8")
      .split("\n")
      .map((l) => l.split(" ")[0]),
  );
  const npm = Object.keys(
    JSON.parse(readFileSync(file("package.json"), "utf8")).dependencies,
  );
  const cargo = readFileSync(file("src-tauri/Cargo.toml"), "utf8");
  // shortcut: only the plain [dependencies] table; add target tables here if they grow.
  const crates = [
    ...(
      /^\[dependencies\]\n([\s\S]*?)(?=^\[)/m.exec(cargo)?.[1] ?? ""
    ).matchAll(/^([\w-]+)\s*=/gm),
  ].map((m) => m[1]);
  const missing = [...npm, ...crates].filter((n) => !listed.has(n));
  assert.deepEqual(missing, [], "run node scripts/licenses.mjs");
});
