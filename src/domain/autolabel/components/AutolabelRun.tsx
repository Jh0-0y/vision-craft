import { useEffect, useState } from "react";

import type { AutolabelLive } from "@/domain/autolabel/queries/autolabel";
import call from "@/shared/api";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import useProgressJob from "@/shared/hooks/useProgressJob";
import { useStore } from "@/shared/store/rootStore";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { secondsLeft } from "@/utils/autolabel";
import { jobPct } from "@/utils/notify";

/** The worker stopped on its own (not a Stop). */
export function autolabelFailed(live: AutolabelLive | null) {
  const e = live?.end;
  return !!e && !e.stopped && (e.state === "failed" || e.state === "aborted");
}

/** UI-17 as a progress toast (D9-01): done / total, time left and Stop… with its confirmation.
 * The tray's Stop Job… opens the same confirmation (`askStop("autolabel")`). */
export function useAutolabelProgress(
  live: AutolabelLive | null,
  onStop: () => void,
) {
  const { t } = useI18n();
  const al = t.autolabel;
  const j = t.notify.job;
  const running = live && !live.end ? live : null;
  const [now, setNow] = useState(() => Date.now());
  const on = !!running;
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [on]);
  const done = running?.tally.done ?? 0;
  const total = running?.total ?? 0;
  const left = running
    ? secondsLeft(running.startedAt, now, done, total)
    : null;
  useProgressJob(
    "autolabel",
    running && {
      icon: "sparkles",
      title: j.names.autolabel,
      pct: jobPct(done, total),
      line:
        left === null
          ? al.progress(done, total)
          : `${al.progress(done, total)} · ${t.notify.left(left)}`,
      stop: {
        title: j.ask(j.names.autolabel),
        text: j.kept.autolabel(done, Math.max(0, total - done)),
        run: onStop,
      },
    },
  );
}

/** UI-18: the end of a run as a toast with Review Images, the inbox and (window behind) the OS.
 * D9-01: a Stop says what stayed; a failure keeps View Log and stays until closed. */
export function useAutolabelEnd(
  live: AutolabelLive | null,
  onReview: () => void,
) {
  const { t } = useI18n();
  const al = t.autolabel;
  const toast = useStore((s) => s.toast);
  const end = live?.end;
  useNotifyOnce(
    end ?? null,
    () => {
      const e = live!.end!;
      const { done, empty, stale, errors } = live!.tally;
      const finished = done - stale - errors;
      const skipped = al.skipped(stale, errors);
      if (e.stopped) {
        const note = {
          tone: "info" as const,
          icon: "sparkles" as const,
          title: al.stoppedTitle,
          text: al.stoppedText(finished),
          actions:
            finished > 0
              ? [{ label: al.reviewImages, run: onReview }]
              : undefined,
        };
        toast(note);
        return note;
      }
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
        actions: [
          ...(finished > 0
            ? [{ label: al.reviewImages, primary: !failed, run: onReview }]
            : []),
          ...(failed
            ? [
                {
                  label: t.runs.viewLog,
                  run: () => void call("reveal_job_log", { id: live!.id }),
                },
              ]
            : []),
        ],
      };
      toast(note);
      // The inbox keeps a shorter line than the toast (F16).
      return failed ? note : { ...note, text: al.doneInbox(finished) };
    },
    { toast: false },
  );
}
