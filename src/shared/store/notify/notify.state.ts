import type { IconName } from "@/shared/components/ui/Icon";
import type { Inbox, Tone } from "@/utils/notify";

export interface NotifyAction {
  label: string;
  primary?: boolean;
  run: () => void;
}

export interface NotifyInput {
  tone: Tone;
  /** Inbox icon; the tone's icon when left out. */
  icon?: IconName;
  title: string;
  text?: string;
  /** Toast buttons and inbox links, two at most. */
  actions?: NotifyAction[];
}

export interface ToastItem extends NotifyInput {
  id: number;
  /** A long job's end (`notify`): 8 s. */
  job?: boolean;
}

/** A running data job in the progress stack (D9-01). Its end goes through `notify`. */
export interface ProgressJob {
  /** One per kind of job ("import", "video", "autolabel", "export", "build", "get:<name>"). */
  id: string;
  icon: IconName;
  title: string;
  /** null: the size is not known yet, a moving bar. */
  pct: number | null;
  /** "42 / 120장 · 약 3분 남음" or what it is doing. */
  line: string;
  /** No stop when left out. The confirmation's title and what stays (D9-08). */
  stop?: { title: string; text: string; run: () => void };
}

export interface NoteItem extends NotifyInput {
  id: number;
  at: number;
  unread: boolean;
}

export interface NotifyState {
  /** Newest first, `TOAST_LIMIT` at most. Each toast times itself out (`Toaster`). */
  toasts: ToastItem[];
  /** Notification center per project path, in memory only (gone when the app quits). */
  inboxes: Record<string, Inbox<NoteItem>>;
  project: string;
  /** A toast only: a click's own result such as "Copied" or an action that failed. */
  toast: (t: NotifyInput) => void;
  /** A long job ended: the inbox, a toast unless the screen already shows a band,
   * and an OS notification unless the main window is in front. */
  notify: (n: NotifyInput, how?: { toast?: boolean; os?: boolean }) => void;
  dismissToast: (id: number) => void;
  /** Running data jobs, oldest first (`useProgressJob`). */
  jobs: ProgressJob[];
  /** Folded to a pill; a new job starts the way the last fold left it. */
  folded: Record<string, boolean>;
  foldNew: boolean;
  /** The "N more jobs" line was pressed. */
  allJobs: boolean;
  /** The job whose stop confirmation is open (its Stop…, the tray or the job chip). */
  stopAsk: string | null;
  /** Confirmed stops, until the job ends. */
  stopping: Record<string, boolean>;
  putJob: (job: ProgressJob) => void;
  dropJob: (id: string) => void;
  foldJob: (id: string, folded: boolean) => void;
  showAllJobs: () => void;
  askStop: (id: string | null) => void;
  markStopping: (id: string) => void;
  openInbox: (open: boolean) => void;
  readAll: () => void;
  clearNotes: () => void;
  setProject: (path: string) => void;
}
