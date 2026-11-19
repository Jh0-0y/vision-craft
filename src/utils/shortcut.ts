/** "Draw Box (B)" → ["Draw Box", "B"]; a label without a trailing key stays whole. */
export function splitKey(label: string): [string, string] {
  const m = /^(.*) \(([^()]+)\)$/.exec(label);
  return m ? [m[1], m[2]] : [label, ""];
}
