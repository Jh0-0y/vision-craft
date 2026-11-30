import call from "@/shared/api";
import type { NotifyState } from "@/shared/store/notify/notify.state";
import type { BoundState } from "@/shared/store/rootStore";
import {
  type Inbox,
  JOBS_SHOWN,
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
  const push = (t: Parameters<NotifyState["toast"]>[0], job: boolean) =>
    set(
      (s) => {
        s.toasts = pushCapped(
          s.toasts,
          { ...t, id: nextId++, job },
          TOAST_LIMIT,
        );
      },
      false,
      "notify/toast",
    );
  const toast: NotifyState["toast"] = (t) => push(t, false);

  return {
    toasts: [],
    inboxes: {},
    project: "",
    jobs: [],
    folded: {},
    foldNew: false,
    allJobs: false,
    stopAsk: null,
    stopping: {},
    toast,
    notify: (n, how) => {
      if (how?.toast !== false) push(n, true);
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
    putJob: (job) =>
      set(
        (s) => {
          const i = s.jobs.findIndex((j) => j.id === job.id);
          if (i >= 0) {
            s.jobs[i] = job;
            return;
          }
          s.jobs.push(job);
          s.folded[job.id] = s.foldNew;
        },
        false,
        "notify/putJob",
      ),
    dropJob: (id) =>
      set(
        (s) => {
          s.jobs = s.jobs.filter((j) => j.id !== id);
          delete s.folded[id];
          delete s.stopping[id];
          if (s.stopAsk === id) s.stopAsk = null;
          if (s.jobs.length <= JOBS_SHOWN) s.allJobs = false;
        },
        false,
        "notify/dropJob",
      ),
    foldJob: (id, folded) =>
      set(
        (s) => {
          s.folded[id] = folded;
          s.foldNew = folded;
        },
        false,
        "notify/foldJob",
      ),
    showAllJobs: () =>
      set(
        (s) => {
          s.allJobs = true;
        },
        false,
        "notify/showAllJobs",
      ),
    askStop: (id) =>
      set(
        (s) => {
          s.stopAsk = id;
        },
        false,
        "notify/askStop",
      ),
    markStopping: (id) =>
      set(
        (s) => {
          s.stopping[id] = true;
          s.stopAsk = null;
        },
        false,
        "notify/markStopping",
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
