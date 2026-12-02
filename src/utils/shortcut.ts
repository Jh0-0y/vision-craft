/** "Draw Box (B)" → ["Draw Box", "B"]; a label without a trailing key stays whole. */
export function splitKey(label: string): [string, string] {
  const m = /^(.*) \(([^()]+)\)$/.exec(label);
  return m ? [m[1], m[2]] : [label, ""];
}

type Keys = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

/** The settings window's close keys: ⌘. on macOS (⌘W comes from the menu), Ctrl+W on Windows,
 *  where the settings window has no menu bar. */
export function isCloseKey(e: Keys, mac: boolean): boolean {
  if (e.altKey || e.shiftKey) return false;
  return mac
    ? e.metaKey && !e.ctrlKey && e.key === "."
    : e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "w";
}

/** A toolbar's ←→ (D10): the index `dir` steps from `at` to the next enabled button, wrapping;
 *  `at` itself when none is enabled. */
export function toolbarStep(
  enabled: readonly boolean[],
  at: number,
  dir: 1 | -1,
): number {
  const n = enabled.length;
  for (let i = 1; i < n; i++) {
    const j = (at + dir * i + n) % n;
    if (enabled[j]) return j;
  }
  return at;
}
