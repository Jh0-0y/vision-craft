// Writes src-tauri/resources/THIRD-PARTY-NOTICES.txt: the licenses of everything the app ships
// (production npm packages, Rust crates the app links, the Pretendard font and the uv sidecar).
// Usage: node scripts/licenses.mjs   (rerun after any dependency change;
// scripts/licenses.test.mjs fails until you do). Needs node_modules and cargo.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, "src-tauri/resources/THIRD-PARTY-NOTICES.txt");
const LICENSE_FILE = /^(LICEN[CS]E|COPYING|NOTICE)/i;

const read = (p) => readFileSync(p, "utf8").replace(/\r\n?/g, "\n").trim();
const byName = (a, b) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1;

/** The license/notice files in `dir`, joined into one text ("" when there are none). */
const licenseText = (dir) =>
  readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f) && statSync(join(dir, f)).isFile())
    .sort()
    .map((f, _, all) => (all.length > 1 ? `[${f}]\n` : "") + read(join(dir, f)))
    .join("\n\n");

/** Production npm packages: package.json `dependencies`, walked through node_modules the Node way. */
function npmPackages() {
  const found = new Map(); // package dir -> entry
  const visit = (name, from) => {
    for (
      let dir = from;
      dir.startsWith(ROOT.replace(/\/$/, ""));
      dir = dirname(dir)
    ) {
      const p = join(dir, "node_modules", name);
      if (existsSync(join(p, "package.json"))) return walk(p);
    } // not found: an optional dependency for another platform
  };
  const walk = (dir) => {
    if (found.has(dir)) return;
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    found.set(dir, {
      name: pkg.name,
      version: pkg.version,
      license: pkg.license?.type ?? pkg.license ?? "UNKNOWN",
      text: licenseText(dir),
    });
    for (const d of Object.keys({
      ...pkg.dependencies,
      ...pkg.optionalDependencies,
    }))
      visit(d, dir);
  };
  const root = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  for (const d of Object.keys(root.dependencies)) visit(d, ROOT);
  return [...found.values()].filter(Boolean).sort(byName);
}

/** Registry crates reachable from the root crate through normal (non-dev, non-build) edges. */
function crates() {
  const meta = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version",
        "1",
        "--manifest-path",
        join(ROOT, "src-tauri/Cargo.toml"),
      ],
      { maxBuffer: 1 << 30, encoding: "utf8" },
    ),
  );
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const reach = new Set([meta.resolve.root]);
  for (const id of reach)
    for (const d of nodes.get(id).deps)
      if (d.dep_kinds.some((k) => k.kind === null)) reach.add(d.pkg);
  return meta.packages
    .filter((p) => reach.has(p.id) && p.source) // source null = the app or a path crate
    .map((p) => ({
      name: p.name,
      version: p.version,
      license:
        p.license ?? (p.license_file ? `see ${p.license_file}` : "UNKNOWN"),
      text: licenseText(dirname(p.manifest_path)),
    }))
    .sort(byName);
}

const uvVersion = /const VERSION = "([^"]+)"/.exec(
  read(join(ROOT, "scripts/fetch-uv.mjs")),
)[1];
// shortcut: uv's archive ships no license file; this is uv's LICENSE-MIT as published in its repo.
const UV_MIT = `MIT License

Copyright (c) 2025 Astral Software Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const sections = {
  "npm packages": npmPackages(),
  "Rust crates": crates(),
  Other: [
    {
      name: "Pretendard (font)",
      version: "",
      license: "OFL-1.1",
      text: read(join(ROOT, "src/assets/fonts/LICENSE.txt")),
    },
    {
      name: "uv (sidecar, by Astral)",
      version: uvVersion,
      license: "MIT OR Apache-2.0",
      text: UV_MIT,
    },
  ],
};

// Identical texts are printed once; each package points at its text by number.
const texts = new Map(); // text -> { n, users }
const lines = [
  "VisionCraft — third-party software notices",
  "Generated by `node scripts/licenses.mjs`; do not edit by hand.",
  "",
];
for (const [title, list] of Object.entries(sections)) {
  lines.push(`== ${title} (${list.length}) ==`);
  for (const p of list) {
    const label = p.version ? `${p.name} ${p.version}` : p.name;
    let ref = "no license file shipped; license: " + p.license;
    if (p.text) {
      if (!texts.has(p.text))
        texts.set(p.text, { n: texts.size + 1, users: [] });
      const t = texts.get(p.text);
      t.users.push(label);
      ref = `${p.license}, text [${t.n}]`;
    }
    lines.push(`${label} — ${ref}`);
  }
  lines.push("");
}
lines.push("== License texts ==", "");
for (const [text, { n, users }] of texts)
  lines.push(`---------- [${n}] ${users.join(", ")}`, "", text, "");

const out = lines.join("\n");
writeFileSync(OUT, out);
console.log(
  `${sections["npm packages"].length} npm, ${sections["Rust crates"].length} crates, ` +
    `${texts.size} license texts, ${Buffer.byteLength(out)} bytes -> ${OUT.slice(ROOT.length)}`,
);
