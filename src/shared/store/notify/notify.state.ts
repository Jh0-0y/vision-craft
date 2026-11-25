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
  openInbox: (open: boolean) => void;
  readAll: () => void;
  clearNotes: () => void;
  setProject: (path: string) => void;
}
