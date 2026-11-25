import call from "@/shared/api";
import type { NotifyState } from "@/shared/store/notify/notify.state";
import type { BoundState } from "@/shared/store/rootStore";
import {
  type Inbox,
  TOAST_LIMIT,
  addNote,
  pushCapped,
  toggleInbox,
} from "@/utils/notify";

import type { SlicePattern } from "zustand";

let nextId = 1;

export const EMPTY_INBOX: Inbox<never> = { notes: [], dot: false, open: false };

const createNotifySlice: SlicePattern<NotifyState, BoundState> = (set) => {
  const inbox = (s: NotifyState) => s.inboxes[s.project] ?? EMPTY_INBOX;
  const toast: NotifyState["toast"] = (t) =>
    set(
      (s) => {
        s.toasts = pushCapped(s.toasts, { ...t, id: nextId++ }, TOAST_LIMIT);
      },
      false,
      "notify/toast",
    );

  return {
    toasts: [],
    inboxes: {},
    project: "",
    toast,
    notify: (n, how) => {
      if (how?.toast !== false) toast(n);
      set(
        (s) => {
          s.inboxes[s.project] = addNote(inbox(s), {
            ...n,
            id: nextId++,
            at: Date.now(),
            unread: true,
          });
        },
        false,
        "notify/note",
      );
      // Rust skips it while the main window is in front (the toast is enough there).
      if (how?.os !== false) {
        call("notify_os", { title: n.title, body: n.text ?? "" }).catch(
          () => undefined,
        );
      }
    },
    dismissToast: (id) =>
      set(
        (s) => {
          s.toasts = s.toasts.filter((t) => t.id !== id);
        },
        false,
        "notify/dismissToast",
      ),
    openInbox: (open) =>
      set(
        (s) => {
          s.inboxes[s.project] = toggleInbox(inbox(s), open);
        },
        false,
        "notify/openInbox",
      ),
    readAll: () =>
      set(
        (s) => {
          const box = toggleInbox(inbox(s), false);
          s.inboxes[s.project] = { ...box, open: inbox(s).open, dot: false };
        },
        false,
        "notify/readAll",
      ),
    clearNotes: () =>
      set(
        (s) => {
          s.inboxes[s.project] = { ...inbox(s), notes: [], dot: false };
        },
        false,
        "notify/clearNotes",
      ),
    setProject: (path) =>
      set(
        (s) => {
          if (s.project === path) return;
          // Leaving closes the panel but keeps unread notes unread (the dot stays true).
          s.inboxes[s.project] = { ...inbox(s), open: false };
          s.project = path;
        },
        false,
        "notify/setProject",
      ),
  };
};

export default createNotifySlice;
