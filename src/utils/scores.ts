/** Slice overlap threshold: 0.1..=0.9 in steps of 0.05 (Rust checks again). */
export function sliceThresholdOk(t: number): boolean {
  return (
    Number.isFinite(t) &&
    t >= 0.1 - 1e-9 &&
    t <= 0.9 + 1e-9 &&
    Math.abs(t * 20 - Math.round(t * 20)) < 1e-6
  );
}

/** Long outside file names in native <select> options, which can't ellipsize: keep the head. */
export function shortName(name: string, max = 40): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

/** Inference confidence filter: results start at 0.25 (the worker's conf). */
export function confOk(c: number): boolean {
  return Number.isFinite(c) && c >= 0.25 && c <= 1;
}

/** The set the scores panel shows: the picked one while it is still a candidate, else the
 * first (candidates can arrive after the panel). */
export function pickSet(candidates: readonly string[], picked: string): string {
  return candidates.includes(picked) ? picked : (candidates[0] ?? "");
}
