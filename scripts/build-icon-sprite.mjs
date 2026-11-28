// Builds public/icons.svg from the design team's tootti icon SVGs.
// Usage: node scripts/build-icon-sprite.mjs  (rerun when the icon list or the design files change)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DESIGN = "docs/heygent/design/vc-designer/outputs/design/icons";
const BASE = [
  "alert-circle",
  "alert-triangle",
  "arrow-left",
  "arrow-right",
  "chart-line",
  "check-circle",
  "check",
  "chevron-down",
  "chevron-left",
  "chevron-right",
  "chevron-up",
  "circle",
  "close",
  "copy",
  "database",
  "download",
  "edit",
  "external-link",
  "filter",
  "folder-open",
  "folder-plus",
  "folder",
  "grid",
  "hourglass",
  "image",
  "info",
  "layers",
  "loader",
  "lock",
  "menu",
  "minus",
  "more",
  "play",
  "plus",
  "redo",
  "refresh",
  "search",
  "shield-check",
  "shield",
  "sidebar",
  "sliders",
  "sparkles",
  "tag",
  "trash",
  "undo",
  "upload",
  "x-circle",
  "zoom-in",
  "zoom-out",
];
// New icons the first version uses (handoff 5).
const ADDED = [
  "bounding-box",
  "cpu",
  "database-plus",
  "film",
  "folder-x",
  "gpu",
  "hand",
  "hard-drive",
  "image-off",
  "images",
  "merge",
  "memory",
  "mps",
  "package",
  "pointer",
  "repeat",
  "scan-eye",
  "stop",
  "wand",
  "weight",
];

// Taken straight from the tootti canvas (source/svg) where the design has no copy yet:
// pause for the S16 play button while playing, the rest for the v13 screens (publish/icons/icons.json).
const SOURCE = [
  "pause",
  "arrow-down",
  "arrow-up",
  "bell",
  "chart-bar",
  "circle-dot",
  "clipboard-check",
  "eye-off",
  "file",
  "file-text",
  "gauge",
  "history",
  "list-checks",
  "maximize",
  "settings",
  "square",
  "stop-circle",
  "tag-plus",
];

const PAINT =
  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

const symbol = (name, file) => {
  const svg = readFileSync(file, "utf8");
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1];
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1].trim();
  if (viewBox !== "0 0 24 24" || !inner) {
    throw new Error(`unexpected icon file: ${file}`);
  }
  // Paint goes on each symbol: <use> clones only the symbol, so attributes on the sprite root
  // never reach it and the paths would render as black fills with no stroke.
  return `<symbol id="${name}" viewBox="${viewBox}" ${PAINT}>${inner}</symbol>`;
};

const symbols = [
  ...BASE.map((n) => symbol(n, join(DESIGN, "base/svg", `${n}.svg`))),
  ...ADDED.map((n) => symbol(n, join(DESIGN, "added/svg", `${n}.svg`))),
  ...SOURCE.map((n) => symbol(n, join(DESIGN, "source/svg", `${n}.svg`))),
];
writeFileSync(
  "public/icons.svg",
  `<svg xmlns="http://www.w3.org/2000/svg">\n${symbols.join("\n")}\n</svg>\n`,
);
console.log(`public/icons.svg: ${symbols.length} icons`);
