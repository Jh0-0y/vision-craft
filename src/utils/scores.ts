/** Slice overlap threshold: 0.1..=0.9 in steps of 0.05 (Rust checks again). */
export function sliceThresholdOk(t: number): boolean {
  return (
    Number.isFinite(t) &&
    t >= 0.1 - 1e-9 &&
    t <= 0.9 + 1e-9 &&
    Math.abs(t * 20 - Math.round(t * 20)) < 1e-6
  );
}

/** Inference confidence filter: results start at 0.25 (the worker's conf). */
export function confOk(c: number): boolean {
  return Number.isFinite(c) && c >= 0.25 && c <= 1;
}
