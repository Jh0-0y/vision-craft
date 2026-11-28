/** Toasts and the notification center (P6, components.html Toast, UI 67~69). */

export type Tone = "ok" | "err" | "info" | "warn";

/** Toasts on screen at once; the oldest leaves first. */
export const TOAST_LIMIT = 3;
/** Notes kept per project, in memory only. */
export const NOTE_LIMIT = 100;

/** 4 s; 8 s when the toast has buttons or tells of a failure. */
export function toastMs(t: Readonly<{ tone?: Tone; actions?: unknown[] }>) {
  return t.tone === "err" || (t.actions?.length ?? 0) > 0 ? 8000 : 4000;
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
