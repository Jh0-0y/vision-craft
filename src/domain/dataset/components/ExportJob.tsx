import { useEffect, useState } from "react";

import { useMutationState } from "@tanstack/react-query";

import { cancelExport, revealExport } from "@/domain/dataset/apis/dataset";
import {
  EXPORT_EVENT,
  type ExportProgress,
  type Exported,
} from "@/domain/dataset/apis/dataset.dto";
import type { AppError } from "@/shared/api/common.dto";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import useProgressJob from "@/shared/hooks/useProgressJob";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { jobPct } from "@/utils/notify";

import { listen } from "@tauri-apps/api/event";

const isWindows = navigator.userAgent.includes("Windows");

/** D9-01: an export keeps going after its sheet closes; its progress is a progress toast and
 * its end a toast with Show in Finder. A stop or failure before writing began stays in the sheet. */
export default function ExportJob() {
  const { t } = useI18n();
  const e = t.exporting;
  const j = t.notify.job;
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  useEffect(() => {
    const un = listen<ExportProgress>(EXPORT_EVENT, (ev) =>
      setProgress(ev.payload),
    );
    return () => void un.then((fn) => fn());
  }, []);
  const last = useMutationState({
    filters: { mutationKey: ["dataset", "export"] },
    select: (m) => m.state,
  }).at(-1);
  const running = last?.status === "pending";
  // Which export started writing: only those end in a toast when stopped or failed.
  const [wroteAt, setWroteAt] = useState(0);
  if (running && progress && wroteAt !== last.submittedAt) {
    setWroteAt(last.submittedAt);
  }
  if (!running && progress) setProgress(null);

  useProgressJob(
    "export",
    running && progress
      ? {
          icon: "download",
          title: j.names.export,
          pct: jobPct(progress.done, progress.total),
          line: e.writing(progress.done, progress.total),
          stop: {
            title: j.ask(j.names.export),
            text: j.kept.export,
            run: () => void cancelExport(),
          },
        }
      : null,
  );

  const settled =
    last && (last.status === "success" || last.status === "error")
      ? last
      : null;
  const done = settled?.data as Exported | null | undefined;
  useNotifyOnce(
    settled && (done || wroteAt === settled.submittedAt) ? settled : null,
    () => {
      if (done) {
        return {
          tone: "ok",
          icon: "download",
          title: e.doneTitle,
          text: e.doneText(done.images, done.name, formatBytes(done.bytes)),
          actions: [
            {
              label: isWindows ? e.revealWin : e.revealMac,
              run: () => void revealExport(),
            },
          ],
        };
      }
      const err = settled!.error as AppError | null;
      return err
        ? {
            tone: "err",
            icon: "download",
            title: j.failedTitle(j.names.export),
            text: errorMessage(err, t.errors),
          }
        : {
            tone: "info",
            icon: "download",
            title: j.stoppedTitle(j.names.export),
            text: j.kept.export,
          };
    },
  );
  return null;
}
