/** Bytes uv has downloaded so far. uv prints no percentages: `Downloading torch (70.2MiB)` when
 * a large file starts and ` Downloaded torch` when it ends; small files print nothing. */
export type UvTally = { sizes: Record<string, number>; done: number };

export const NO_UV: UvTally = { sizes: {}, done: 0 };

const UNITS: Record<string, number> = {
  B: 1,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
};

export function uvLine(t: UvTally, line: string): UvTally {
  const s = line.trim();
  const start = /^Downloading (\S+) \(([\d.]+)(B|KiB|MiB|GiB)\)$/.exec(s);
  if (start) {
    const bytes = Number(start[2]) * UNITS[start[3]];
    return { ...t, sizes: { ...t.sizes, [start[1]]: bytes } };
  }
  const end = /^Downloaded (\S+)$/.exec(s);
  if (end && end[1] in t.sizes) {
    const { [end[1]]: bytes, ...sizes } = t.sizes;
    return { sizes, done: t.done + bytes };
  }
  return t;
}

/** Where a download started (time and bytes already there, for a resumed one). */
export type Start = { ms: number; done: number };

/** Seconds left at the average speed since `start`; null until there is a few seconds to go on. */
export function secondsLeft(
  start: Start,
  nowMs: number,
  done: number,
  total: number,
): number | null {
  const elapsed = (nowMs - start.ms) / 1000;
  const got = done - start.done;
  if (elapsed < 3 || got <= 0 || total <= done) return null;
  return Math.max(1, Math.round((elapsed * (total - done)) / got));
}
