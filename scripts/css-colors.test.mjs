// Component CSS takes colors only from design tokens (docs/agents/forbidden.md).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const TOKENS = join("src", "shared", "styles", "tokens.css");
const COLOR =
  /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;

const cssFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return cssFiles(p);
    return p.endsWith(".css") && p !== TOKENS ? [p] : [];
  });

test("no literal colors outside tokens.css", () => {
  const bad = cssFiles("src").flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .map((line, i) => [line.replace(/\/\*.*?\*\//g, ""), i + 1])
      .filter(([line]) => COLOR.test(line))
      .map(([line, n]) => `${file}:${n}: ${line.trim()}`),
  );
  assert.deepEqual(bad, []);
});
