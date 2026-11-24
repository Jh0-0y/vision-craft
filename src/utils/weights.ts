/** "yolo26n" → "YOLO26": weights are named family + one size letter (components.json). */
export const weightFamily = (name: string) => name.slice(0, -1).toUpperCase();

/** Weights grouped by family, families and weights in catalog order (yolo26 first, PM 13:47). */
export function byFamily<T extends { name: string }>(
  ws: readonly T[],
): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const w of ws) {
    const f = weightFamily(w.name);
    m.set(f, [...(m.get(f) ?? []), w]);
  }
  return [...m];
}
