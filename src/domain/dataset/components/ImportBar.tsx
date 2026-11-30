import { useState } from "react";

import { copyRejects } from "@/domain/dataset/apis/dataset";
import type { ImportEvent, Rejected } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useCancelImport,
  useImportProgress,
} from "@/domain/dataset/queries/dataset";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Group, Row } from "@/shared/components/ui/DialogParts";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import useProgressJob from "@/shared/hooks/useProgressJob";
import type { Dict } from "@/shared/i18n";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { errorMessage } from "@/utils/errorMessage";
import { countRejects } from "@/utils/media";
import { jobPct } from "@/utils/notify";

/** Import progress as a progress toast (D9-01); the end goes to a toast and the inbox with
 * Show Images (UI-11, UI-15). */
export default function ImportBar({
  session,
  onShowImages,
  onShowChanged,
}: Readonly<{
  session: string;
  /** Show Images: the list, filtered to Not Reviewed. */
  onShowImages: () => void;
  /** Show Changed (UI-15): the list, only the images whose labels the import wrote. */
  onShowChanged: (ids: string[]) => void;
}>) {
  // hooks
  const { t } = useI18n();
  /** Files Not Imported list, opened from the end note's Show List (F9). */
  const [rejects, setRejects] = useState<Rejected[] | null>(null);
  const toast = useStore((s) => s.toast);

  // queries
  const { event } = useImportProgress(session);
  const { cancelImport } = useCancelImport();
  const j = t.notify.job;
  const running = event && !event.finished ? event : null;
  useProgressJob(
    "import",
    running && {
      icon: "images",
      title: j.names[running.kind],
      pct: jobPct(running.done, running.total),
      line: t.images.banner.count(running.done, running.total),
      stop: {
        title: j.ask(j.names[running.kind]),
        text: j.kept.files(running.done),
        run: () => cancelImport(),
      },
    },
  );
  useNotifyOnce(event?.finished ? event : null, () =>
    endNote(event!, t, onShowImages, onShowChanged, setRejects),
  );

  if (rejects) {
    const im = t.images;
    const text = rejects
      .map((r) => `${r.name} · ${t.datasets.rejects[r.code]}`)
      .join("\n");
    return (
      <Dialog
        size="sm"
        title={im.rejectsTitle(rejects.length)}
        description={im.rejectsLead}
        onClose={() => setRejects(null)}
        footer={
          <>
            <Button
              icon="copy"
              onClick={() =>
                void copyRejects(text).then(() =>
                  toast({ tone: "ok", title: im.rejectsCopied }),
                )
              }
            >
              {im.copyList}
            </Button>
            <Button variant="primary" onClick={() => setRejects(null)}>
              {im.closeList}
            </Button>
          </>
        }
      >
        <Group>
          <div className={styles.rejects}>
            {rejects.map((r, i) => (
              // Names can repeat (two folders); the order is the key.
              <Row key={i} label={r.name} help={t.datasets.rejects[r.code]} />
            ))}
          </div>
        </Group>
      </Dialog>
    );
  }
  return null;
}

/** The end of an import as a notification. Unread files are named by reason in the text. */
function endNote(
  e: ImportEvent,
  t: Dict,
  onShowImages: () => void,
  onShowChanged: (ids: string[]) => void,
  onShowRejects: (r: Rejected[]) => void,
) {
  const im = t.images;
  const changed = e.changed ?? [];
  const actions = [
    changed.length > 0
      ? {
          label: im.showChanged(changed.length),
          primary: true,
          run: () => onShowChanged(changed),
        }
      : { label: im.showImages, primary: true, run: onShowImages },
  ];
  if (e.error) {
    return {
      tone: "err" as const,
      icon: "images" as const,
      title: errorMessage({ code: e.error, message: "" }, t.errors),
    };
  }
  const skipped = e.existing + e.duplicates;
  // UI-15: a labeled-data import says what happened to images already there.
  const text =
    e.kind === "yolo"
      ? im.labeledText(
          e.imported,
          e.replaced,
          e.attached,
          e.differ,
          e.unchanged + e.duplicates,
          e.newClasses,
        )
      : im.doneText(e.imported, skipped);
  if (e.rejectedCount > 0) {
    const why = countRejects(e.rejected ?? [])
      .map(([code, n]) => `${t.datasets.rejects[code]} (${n})`)
      .join(", ");
    return {
      tone: "err" as const,
      icon: "images" as const,
      title: im.partialTitle,
      text: `${im.notImported(e.rejectedCount)} · ${text}. ${why}`,
      // Two buttons at most: Show List next to the first.
      actions: e.rejected?.length
        ? [
            actions[0],
            {
              label: im.showList,
              run: () => onShowRejects(e.rejected ?? []),
            },
          ]
        : actions,
    };
  }

  return {
    tone: e.cancelled ? ("info" as const) : ("ok" as const),
    icon: "images" as const,
    title: e.cancelled ? im.stopped : im.done,
    text,
    actions,
  };
}
