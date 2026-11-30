/** Toasts and the notification center (P6, components.html Toast, UI 67~69). */

export type Tone = "ok" | "err" | "info" | "warn";

/** Toasts on screen at once; the oldest leaves first. */
export const TOAST_LIMIT = 3;
/** Notes kept per project, in memory only. */
export const NOTE_LIMIT = 100;

/** A failure stays until closed (D9 #5): undefined. A job's end or a toast with buttons 8 s,
 * anything else 4 s. */
export function toastMs(
  t: Readonly<{ tone?: Tone; actions?: unknown[]; job?: boolean }>,
) {
  if (t.tone === "err") return undefined;
  return t.job || (t.actions?.length ?? 0) > 0 ? 8000 : 4000;
}

/** Progress toasts open at once (D9-01); older ones fold into "N more jobs". */
export const JOBS_SHOWN = 2;

/** The progress stack, oldest first: the newest `JOBS_SHOWN` show, the rest go into the
 * "N more" line until it is pressed (`all`). */
export function stackJobs<J>(jobs: readonly J[], all: boolean) {
  const cut = all ? 0 : Math.max(0, jobs.length - JOBS_SHOWN);
  return { more: jobs.slice(0, cut), shown: jobs.slice(cut) };
}

/** Whole percent, or null when the size is not known yet (a moving bar). */
export function jobPct(done: number | null, total: number | null) {
  if (done === null || total === null || total <= 0) return null;
  return Math.min(100, Math.max(0, Math.floor((done / total) * 100)));
}

/** "약 N분 남음" parts (D9-08): under a minute is "soon", an hour or more gives hours too. */
export function leftParts(sec: number) {
  if (sec < 60) return { soon: true, h: 0, m: 0 };
  const min = Math.round(sec / 60);
  return { soon: false, h: Math.floor(min / 60), m: min % 60 };
}

/** Newest first, at most `limit`. */
export function pushCapped<T>(list: readonly T[], item: T, limit: number) {
  return [item, ...list].slice(0, limit);
}

/** Inbox group of a note: today, yesterday or an earlier day (local time). */
export function dayGroup(at: number, now: number) {
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : "earlier";
}

export interface Inbox<N extends { unread: boolean }> {
  notes: N[];
  /** The bell dot: a note came while the inbox was closed and it has not been opened since. */
  dot: boolean;
  open: boolean;
}

export function addNote<N extends { unread: boolean }>(
  box: Inbox<N>,
  note: N,
): Inbox<N> {
  return {
    ...box,
    notes: pushCapped(box.notes, note, NOTE_LIMIT),
    dot: box.dot || !box.open,
  };
}

/** Opening clears the dot; closing marks every note read (the prototype's `bell`). */
export function toggleInbox<N extends { unread: boolean }>(
  box: Inbox<N>,
  open: boolean,
): Inbox<N> {
  if (open) return { ...box, open, dot: false };
  return {
    ...box,
    open,
    notes: box.notes.map((n) => (n.unread ? { ...n, unread: false } : n)),
  };
}
