import { useEffect, useRef, useState } from "react";

import Button, { IconButton } from "@/shared/components/ui/Button";
import { Toast } from "@/shared/components/ui/Feedback";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import styles from "@/shared/components/ui/NotificationCenter.module.css";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import type { NoteItem } from "@/shared/store/notify/notify.state";
import { EMPTY_INBOX } from "@/shared/store/notify/slice";
import { useStore } from "@/shared/store/rootStore";
import { type Tone, dayGroup, toastMs } from "@/utils/notify";

const TONE_ICON: Record<Tone, IconName> = {
  ok: "check-circle",
  err: "alert-circle",
  info: "info",
  warn: "alert-triangle",
};

/** The toast stack at the bottom right of the main window (components.html Toast). */
export function Toaster() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className={styles.toasts}>
      {toasts.map((t) => (
        <Toast
          key={t.id}
          tone={t.tone}
          title={t.title}
          text={t.text}
          ms={toastMs(t)}
          onClose={() => dismiss(t.id)}
          actions={t.actions?.map((a) => (
            <Button
              key={a.label}
              variant={a.primary ? "primary" : "default"}
              onClick={() => {
                dismiss(t.id);
                a.run();
              }}
            >
              {a.label}
            </Button>
          ))}
        />
      ))}
    </div>
  );
}

/** Bell with a dot for a new note, and the notification center under it (UI 67~69). */
/** `side`: Windows keeps the OS title bar, so the bell sits at the sidebar foot and opens upward. */
export function NotificationBell({
  side = false,
}: Readonly<{ side?: boolean }>) {
  const { t } = useI18n();
  const box = useStore((s) => s.inboxes[s.project] ?? EMPTY_INBOX);
  const openInbox = useStore((s) => s.openInbox);
  const ref = useRef<HTMLDivElement>(null);

  // Closes on a press outside or Esc, like a popover.
  useEffect(() => {
    if (!box.open) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) openInbox(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") openInbox(false);
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [box.open, openInbox]);

  return (
    <div className={side ? styles.bellSide : styles.bell} ref={ref}>
      <IconButton
        icon="bell"
        label={t.notify.title}
        variant="bar"
        dot={box.dot}
        pressed={box.open}
        aria-expanded={box.open}
        onClick={() => openInbox(!box.open)}
      />
      {box.open && <Panel notes={box.notes} onLink={() => openInbox(false)} />}
    </div>
  );
}

function Panel({
  notes,
  onLink,
}: Readonly<{ notes: NoteItem[]; onLink: () => void }>) {
  const { t, locale } = useI18n();
  const n = t.notify;
  const readAll = useStore((s) => s.readAll);
  const clearNotes = useStore((s) => s.clearNotes);
  // Groups are judged against when the panel opened.
  const [now] = useState(() => Date.now());
  const time = (at: number) =>
    new Date(at).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
  const groupName = (at: number) => {
    const g = dayGroup(at, now);
    return g === "earlier" ? new Date(at).toLocaleDateString(locale) : n[g];
  };

  return (
    <div className={styles.panel} role="dialog" aria-label={n.title}>
      <div className={styles.head}>
        <b>{n.title}</b>
        {notes.length > 0 && (
          <>
            <Button variant="plain" onClick={readAll}>
              {n.readAll}
            </Button>
            <Button variant="plain" onClick={clearNotes}>
              {n.clear}
            </Button>
          </>
        )}
      </div>
      {notes.map((note, i) => {
        const g = groupName(note.at);
        const prev = notes[i - 1];
        return (
          <NoteRow
            key={note.id}
            note={note}
            group={prev && groupName(prev.at) === g ? null : g}
            time={time(note.at)}
            onLink={onLink}
          />
        );
      })}
      {notes.length === 0 && (
        <div className={styles.none}>
          <Icon name="bell" size="xl" />
          <b>{n.emptyTitle}</b>
          <span>{n.emptyText}</span>
        </div>
      )}
    </div>
  );
}

function NoteRow({
  note,
  group,
  time,
  onLink,
}: Readonly<{
  note: NoteItem;
  group: string | null;
  time: string;
  onLink: () => void;
}>) {
  return (
    <>
      {group && <div className={styles.group}>{group}</div>}
      <div className={styles.item}>
        <span className={note.unread ? styles.unread : undefined} />
        <span className={`${styles.ico} ${styles[note.tone]}`}>
          <Icon name={note.icon ?? TONE_ICON[note.tone]} size="sm" />
        </span>
        <span className={styles.tx}>
          <b>{note.title}</b>
          {note.text && <span>{note.text}</span>}
          <span className={styles.meta}>
            {time}
            {note.actions?.map((a) => (
              <button
                key={a.label}
                type="button"
                className={styles.link}
                onClick={() => {
                  onLink();
                  a.run();
                }}
              >
                {a.label}
              </button>
            ))}
          </span>
        </span>
      </div>
    </>
  );
}
