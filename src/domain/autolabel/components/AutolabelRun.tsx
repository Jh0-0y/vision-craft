import { useEffect, useState } from "react";

import styles from "@/domain/autolabel/components/Autolabel.module.css";
import type { AutolabelLive } from "@/domain/autolabel/queries/autolabel";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Conseq } from "@/shared/components/ui/DialogParts";
import { Note, ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import call from "@/shared/api";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import { useStore } from "@/shared/store/rootStore";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { secondsLeft } from "@/utils/autolabel";

/** The worker stopped on its own (not a Stop): a red band that stays after the toast (F16). */
export function autolabelFailed(live: AutolabelLive | null) {
  const e = live?.end;
  return !!e && !e.stopped && (e.state === "failed" || e.state === "aborted");
}

/** UI-17: the run across the top of the main area, with Stop behind a confirmation; a run the
 * worker gave up on stays as a red band with View Log until closed. */
export function AutolabelBanner({
  live,
  onStop,
  onClose,
  stopAsked = false,
  onStopAsked,
}: Readonly<{
  live: AutolabelLive;
  onStop: () => void;
  onClose: () => void;
  /** The job chip's Stop… (H16) opens the same confirmation; `onStopAsked` when it closes. */
  stopAsked?: boolean;
  onStopAsked?: () => void;
}>) {
  const { t } = useI18n();
  const al = t.autolabel;
  if (live.end) {
    const { done, stale, errors } = live.tally;
    return (
      <Note
        tone="danger"
        actions={
          <>
            <Button
              onClick={() => void call("reveal_job_log", { id: live.id })}
            >
              {t.runs.viewLog}
            </Button>
            <Button variant="plain" onClick={onClose}>
              {t.errors.dismiss}
            </Button>
          </>
        }
      >
        <b>{al.failedTitle}</b> {al.failedText(done - stale - errors)}
      </Note>
    );
  }
  return (
    <Running
      live={live}
      onStop={onStop}
      stopAsked={stopAsked}
      onStopAsked={onStopAsked}
    />
  );
}

function Running({
  live,
  onStop,
  stopAsked,
  onStopAsked,
}: Readonly<{
  live: AutolabelLive;
  onStop: () => void;
  stopAsked: boolean;
  onStopAsked?: () => void;
}>) {
  const { t } = useI18n();
  const al = t.autolabel;
  const [askingHere, setAskingHere] = useState(false);
  const asking = askingHere || stopAsked;
  const setAsking = (v: boolean) => {
    setAskingHere(v);
    if (!v) onStopAsked?.();
  };
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const { done } = live.tally;
  const left = secondsLeft(live.startedAt, now, done, live.total);

  return (
    <div className={styles.banner} role="status">
      <Icon name="sparkles" size="sm" />
      <b>{al.running}</b>
      <span className={styles.num}>{al.progress(done, live.total)}</span>
      <span className={styles.bar}>
        <ProgressBar value={done} max={live.total} label={al.running} />
      </span>
      {left !== null && <span className={styles.muted}>{al.left(left)}</span>}
      <span className={styles.sp} />
      <Button icon="stop" onClick={() => setAsking(true)}>
        {al.stop}
      </Button>
      {asking && (
        <Dialog
          size="alert"
          title={al.stopTitle}
          onClose={() => setAsking(false)}
          footer={
            <>
              <Button onClick={() => setAsking(false)}>{al.keepGoing}</Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setAsking(false);
                  onStop();
                }}
              >
                {al.stop}
              </Button>
            </>
          }
        >
          <Conseq
            rows={[
              { icon: "check-circle", text: al.stopDone(done) },
              {
                icon: "hourglass",
                text: al.stopLeft(Math.max(0, live.total - done)),
              },
            ]}
          />
        </Dialog>
      )}
    </div>
  );
}

/** UI-18: the end of a run as a toast with Review Images, the inbox and (window behind) the OS.
 * A Stop only takes the banner away (vc-pm). */
export function useAutolabelEnd(
  live: AutolabelLive | null,
  onReview: () => void,
) {
  const { t } = useI18n();
  const al = t.autolabel;
  const toast = useStore((s) => s.toast);
  const end = live?.end;
  useNotifyOnce(
    end && !end.stopped ? end : null,
    () => {
      const e = live!.end!;
      const { done, empty, stale, errors } = live!.tally;
      const finished = done - stale - errors;
      const skipped = al.skipped(stale, errors);
      const failed = e.state === "failed" || e.state === "aborted";
      const text = failed
        ? e.code === "out_of_memory"
          ? al.oom
          : e.code === "checkpoint_rejected"
            ? al.rejected
            : al.failedText(finished)
        : al.doneText(finished, empty);
      const note = {
        tone: failed ? ("err" as const) : ("ok" as const),
        icon: "sparkles" as const,
        title: failed ? al.failedTitle : al.doneTitle,
        text: skipped ? `${text} ${skipped}` : text,
        actions:
          finished > 0
            ? [{ label: al.reviewImages, run: onReview }]
            : undefined,
      };
      toast(note);
      // The inbox keeps a shorter line than the toast (F16).
      return failed ? note : { ...note, text: al.doneInbox(finished) };
    },
    { toast: false },
  );
}
