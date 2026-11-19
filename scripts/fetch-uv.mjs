// Downloads the uv sidecar for Tauri's `externalBin` into src-tauri/binaries/uv-<triple>[.exe].
// Usage: node scripts/fetch-uv.mjs [--all | <triple>...]   (default: this machine's triple)
// Version and archive sha256 are pinned below; change both together (docs/agents/configuration.md).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VERSION = "0.11.30";
// From the release's `<archive>.sha256` files.
const RELEASES = {
  "aarch64-apple-darwin": {
    archive: "uv-aarch64-apple-darwin.tar.gz",
    sha256: "9bed3567d496d8dab84ecf7a1247551ac94ef1baaebb7b65df008dd93e9dc357",
  },
  "x86_64-pc-windows-msvc": {
    archive: "uv-x86_64-pc-windows-msvc.zip",
    sha256: "be8d78c992312212e5cc05e9f9de3fa996db73b7c86a186dfb9231eb9f91d33e",
  },
};
// Tests point these at a local server and a temp folder.
const BASE =
  process.env.VC_UV_BASE_URL ??
  `https://github.com/astral-sh/uv/releases/download/${VERSION}`;
const OUT = process.env.VC_UV_OUT_DIR ?? join("src-tauri", "binaries");

const host = () => {
  if (process.platform === "darwin" && process.arch === "arm64")
    return "aarch64-apple-darwin";
  if (process.platform === "win32" && process.arch === "x64")
    return "x86_64-pc-windows-msvc";
  throw new Error(`no uv sidecar for ${process.platform}-${process.arch}`);
};

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );

async function fetchOne(triple) {
  const rel = RELEASES[triple];
  if (!rel) throw new Error(`unknown target ${triple}`);
  const res = await fetch(`${BASE}/${rel.archive}`);
  if (!res.ok) throw new Error(`${rel.archive}: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  const sha = createHash("sha256").update(data).digest("hex");
  // Nothing is written before the hash matches.
  if (sha !== rel.sha256)
    throw new Error(`${rel.archive}: sha256 ${sha}, expected ${rel.sha256}`);

  const work = mkdtempSync(join(tmpdir(), "fetch-uv-"));
  try {
    const archive = join(work, rel.archive);
    writeFileSync(archive, data);
    execFileSync("tar", ["-xf", archive, "-C", work]); // bsdtar reads zip too (macOS, Windows 10+)
    const exe = triple.includes("windows") ? "uv.exe" : "uv";
    const bin = files(work).find(
      (p) => p.endsWith(`/${exe}`) || p.endsWith(`\\${exe}`),
    );
    if (!bin) throw new Error(`${rel.archive}: no ${exe} inside`);
    mkdirSync(OUT, { recursive: true });
    const dest = join(
      OUT,
      `uv-${triple}${triple.includes("windows") ? ".exe" : ""}`,
    );
    copyFileSync(bin, dest);
    chmodSync(dest, 0o755);
    console.log(`uv ${VERSION} -> ${dest}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const targets = args.includes("--all")
  ? Object.keys(RELEASES)
  : args.length
    ? args
    : [host()];
try {
  for (const t of targets) await fetchOne(t);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
