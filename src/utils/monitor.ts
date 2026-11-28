import type { MonitorJob, Usage } from "@/domain/monitor/apis/monitor.dto";

/** Memory as Activity Monitor shows it (1 GB = 2^30 B): "12.1", "16". */
export function gib(bytes: number): string {
  const g = bytes / 2 ** 30;
  return Math.abs(g - Math.round(g)) < 0.05 ? g.toFixed(0) : g.toFixed(1);
}

/** Whole %, or null when either side wasn't read. */
export function pct(used: number | null, total: number | null): number | null {
  return used === null || total === null || total <= 0
    ? null
    : Math.round((used * 100) / total);
}

export const memPct = (u: Usage | null) =>
  u ? pct(u.memUsed, u.memTotal) : null;

/** 0..1 for the progress bar; 0 before the first progress. */
export function fraction(j: MonitorJob): number {
  return j.done !== null && j.total ? Math.min(1, j.done / j.total) : 0;
}

/** "14:02" under an hour, "1:14:02" over. */
export function elapsed(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const ms = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return h > 0 ? `${h}:${ms}` : ms;
}

/** The job a memory warning should be announced for: once per job (D2 ⑤). */
export function warnToAnnounce(
  warn: boolean,
  job: MonitorJob | null,
  announced: ReadonlySet<string>,
): string | null {
  return warn && job && !announced.has(job.id) ? job.id : null;
}
