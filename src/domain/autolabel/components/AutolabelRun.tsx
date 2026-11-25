import { useState } from "react";

import styles from "@/domain/autolabel/components/Autolabel.module.css";
import type { AutolabelLive } from "@/domain/autolabel/queries/autolabel";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** C2: the run above the image list, with Stop behind a confirmation. */
export function AutolabelBanner({
  live,
  onStop,
}: Readonly<{ live: AutolabelLive; onStop: () => void }>) {
  const { t } = useI18n();
  const al = t.autolabel;
  const [asking, setAsking] = useState(false);
  const { done } = live.tally;

  return (
    <div className={styles.banner} role="status">
      <Icon name="sparkles" size="sm" />
      <b>{al.running}</b>
      <span>{al.progress(done, live.total)}</span>
      <span className={styles.bar}>
        <ProgressBar value={done} max={live.total} label={al.running} />
      </span>
      <span className={styles.text}>{al.bannerText(live.label)}</span>
      <Button icon="stop" onClick={() => setAsking(true)}>
        {al.stop}
      </Button>
      {asking && (
        <Dialog
          kind="alert"
          title={al.stopTitle}
          description={al.stopText(done, Math.max(0, live.total - done))}
          onClose={() => setAsking(false)}
          footer={
            <>
              <Button onClick={() => setAsking(false)}>{al.continue}</Button>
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
        />
      )}
    </div>
  );
}

/** C3: how the run ended, with "Start Review" after boxes were added. */
/** The end of a run: a toast with Start Review, the inbox and an OS notification. */
export function useAutolabelEnd(
  live: AutolabelLive | null,
  onReview: () => void,
) {
  const { t } = useI18n();
  const al = t.autolabel;
  useNotifyOnce(live?.end, () => {
    const end = live!.end!;
    const { written, boxes, stale, errors } = live!.tally;
    const failed = end.state === "failed" || end.state === "aborted";
    const skipped = al.skipped(stale, errors);
    const text = failed
      ? end.code === "out_of_memory"
        ? al.oom
        : end.code === "checkpoint_rejected"
          ? al.rejected
          : al.failed
      : end.stopped
        ? al.stoppedText(written)
        : al.doneText;
    return {
      tone: failed ? "err" : end.stopped ? "info" : "ok",
      icon: "sparkles",
      title: failed
        ? al.failedTitle
        : end.stopped
          ? al.stoppedTitle
          : al.doneTitle(written, boxes),
      text: skipped ? `${text} ${skipped}` : text,
      actions:
        written > 0
          ? [{ label: al.startReview, primary: true, run: onReview }]
          : undefined,
    };
  });
}
