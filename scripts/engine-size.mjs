// Writes src-tauri/resources/engine/<variant>/size.json: about how many bytes `uv sync` downloads
// for that build (the wheels this platform picks from uv.lock, plus the managed Python).
// Usage: node scripts/engine-size.mjs   (rerun after any uv.lock or Python pin change;
// scripts/engine-size.test.mjs fails until you do). Needs the network and the uv sidecar.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ENGINE = new URL("../src-tauri/resources/engine/", import.meta.url);

/** Wheel platform tags each build installs (ADR-002: Apple Silicon macOS 15+, Windows x64). */
export const PLATFORMS = {
  "mac-arm64": {
    wheel: /^macosx_\d+_\d+_(arm64|universal2)$/,
    python: "macos-aarch64-none",
  },
  "win-cpu": { wheel: /^win_amd64$/, python: "windows-x86_64-none" },
  "win-cuda": { wheel: /^win_amd64$/, python: "windows-x86_64-none" },
};

// shortcut: tag matching covers what these locks hold (cp313, abi3, py3, none-any); a lock with
// other tags (cp312-abi3 ranges, manylinux…) needs uv's own resolver.
const fits = (file, platform) => {
  const [py, abi, plat] = file
    .replace(/\.whl$/, "")
    .split("-")
    .slice(-3);
  const pyOk = py
    .split(".")
    .some(
      (p) =>
        p === "cp313" || p === "py3" || (/^cp3\d+$/.test(p) && abi === "abi3"),
    );
  const abiOk = abi === "cp313" || abi === "abi3" || abi === "none";
  const platOk = plat.split(".").some((p) => p === "any" || platform.test(p));
  return pyOk && abiOk && platOk;
};

/** Each lock package's wheel for `platform`: { file, size } (size null when the index gave none). */
export function wheelsFor(lock, platform) {
  const out = [];
  for (const pkg of lock.split("\n[[package]]\n").slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(pkg)[1];
    if (/^source = \{ virtual = /m.test(pkg)) continue; // the build's own project
    const wheels = [...pkg.matchAll(/\{ url = "([^"]+\.whl)"([^}]*)\}/g)]
      .map(([, url, rest]) => {
        const size = /size = (\d+)/.exec(rest)?.[1];
        return {
          file: decodeURIComponent(url.split("/").pop()),
          url,
          size: size ? +size : null,
        };
      })
      .filter((w) => fits(w.file, platform));
    if (!wheels.length) throw new Error(`no wheel for ${name}`);
    // Several fit (e.g. macosx_11 and macosx_14): uv takes one; the biggest keeps "about" honest.
    out.push(wheels.reduce((a, b) => ((b.size ?? 0) > (a.size ?? 0) ? b : a)));
  }
  return out;
}

/** Total from a size.json and its lock; throws when the lock has wheels the json doesn't know. */
export function total(json, lock, platform) {
  let sum = json.python.bytes;
  for (const w of wheelsFor(lock, platform)) {
    const size = w.size ?? json.unsized[w.file];
    if (size === undefined)
      throw new Error(`size.json has no size for ${w.file}`);
    sum += size;
  }
  return sum;
}

async function head(url) {
  const res = await fetch(url, { method: "HEAD" });
  const n = Number(res.headers.get("content-length"));
  if (!res.ok || !n) throw new Error(`HEAD ${url}: ${res.status}`);
  return n;
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const uv = fileURLToPath(
    new URL("../src-tauri/binaries/uv-aarch64-apple-darwin", import.meta.url),
  );
  for (const [variant, { wheel, python }] of Object.entries(PLATFORMS)) {
    const dir = new URL(`${variant}/`, ENGINE);
    const lock = readFileSync(new URL("uv.lock", dir), "utf8");
    const version = /^requires-python = "==([^"]+)"/m.exec(lock)[1];
    const listing = execFileSync(
      uv,
      [
        "python",
        "list",
        version,
        "--all-platforms",
        "--only-downloads",
        "--show-urls",
        "--no-config",
      ],
      { encoding: "utf8" },
    );
    const url = listing
      .split("\n")
      .find((l) => l.startsWith(`cpython-${version}-${python} `))
      ?.trim()
      .split(/\s+/)[1];
    if (!url) throw new Error(`no Python ${version} download for ${python}`);
    const json = {
      python: { version, url, bytes: await head(url) },
      unsized: {},
    };
    for (const w of wheelsFor(lock, wheel).filter((w) => w.size === null)) {
      json.unsized[w.file] = await head(w.url);
    }
    json.bytes = total(json, lock, wheel);
    writeFileSync(
      new URL("size.json", dir),
      `${JSON.stringify(json, null, 2)}\n`,
    );
    console.log(`${variant}: ${(json.bytes / 1e9).toFixed(2)} GB`);
  }
}
