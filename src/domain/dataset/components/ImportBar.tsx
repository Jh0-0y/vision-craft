import type { ImportEvent } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useCancelImport,
  useImportProgress,
} from "@/domain/dataset/queries/dataset";
import Button from "@/shared/components/ui/Button";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import type { Dict } from "@/shared/i18n";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";
import { countRejects } from "@/utils/media";

/** Import progress band across the top of the main area (UI-11 ①); the end goes to a toast and
 * the inbox with Show Images (UI-11, UI-15). */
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

  // queries
  const { event } = useImportProgress(session);
  const { cancelImport } = useCancelImport();
  useNotifyOnce(event?.finished ? event : null, () =>
    endNote(event!, t, onShowImages, onShowChanged),
  );

  if (!event || event.finished) {
    return null;
  }
  const b = t.images.banner;

  return (
    <div className={styles.importBand} role="status">
      <b>{b[event.kind]}</b>
      <span className={styles.num}>{b.count(event.done, event.total)}</span>
      <span className={styles.bar}>
        <ProgressBar
          value={event.done}
          max={event.total}
          label={b[event.kind]}
        />
      </span>
      <span className={styles.grow} />
      <Button onClick={() => cancelImport()}>{b.cancel}</Button>
    </div>
  );
}

/** The end of an import as a notification. Unread files are named by reason in the text. */
function endNote(
  e: ImportEvent,
  t: Dict,
  onShowImages: () => void,
  onShowChanged: (ids: string[]) => void,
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
  const skipped = e.existing + e.hidden + e.duplicates;
  // UI-15: a labeled-data import says what happened to images already there.
  const text =
    e.kind === "yolo"
      ? im.labeledText(
          e.imported,
          e.replaced,
          e.attached,
          e.differ,
          e.unchanged + e.hidden + e.duplicates,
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
      actions,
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
