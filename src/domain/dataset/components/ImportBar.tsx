import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useCancelImport,
  useImportProgress,
} from "@/domain/dataset/queries/dataset";
import Button from "@/shared/components/ui/Button";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";
import { countRejects } from "@/utils/media";

/** H04: floating band with the running import, then what was imported and why files were skipped. */
export default function ImportBar({
  session,
  datasets,
  onAutolabel,
}: Readonly<{
  session: string;
  datasets: Dataset[];
  /** "Auto-label Unlabeled" on the end band (prototype toast). */
  onAutolabel: (datasetId: string) => void;
}>) {
  // hooks
  const { t } = useI18n();

  // queries
  const { event, dismiss } = useImportProgress(session);
  const { cancelImport } = useCancelImport();
  // The band below shows the end; the inbox keeps it and the OS tells a window in the back.
  useNotifyOnce(
    event?.finished ? event : null,
    () => ({
      tone: event?.error ? "err" : event?.cancelled ? "info" : "ok",
      icon: "images",
      title: !event
        ? ""
        : event.error
          ? errorMessage({ code: event.error, message: "" }, t.errors)
          : event.cancelled
            ? t.datasets.importStopped(event.imported)
            : t.datasets.importDone(event.imported),
      text: datasets.find((d) => d.id === event?.datasetId)?.name,
    }),
    { toast: false },
  );

  if (!event) {
    return null;
  }

  const name = datasets.find((d) => d.id === event.datasetId)?.name ?? "";
  const skipped = event.rejectedCount > 0 && (
    <span className={styles.warn}>
      <Icon name="alert-triangle" size="sm" />
      {t.datasets.skippedCount(event.rejectedCount)}
    </span>
  );

  if (!event.finished) {
    return (
      <div className={`${styles.progress} ${styles.running}`} role="status">
        <Icon name="upload" size="lg" />
        <div className={styles.progressText}>
          <b>{t.datasets.importingInto(name)}</b>
          <span>{t.datasets.progress(event.done, event.total)}</span>
        </div>
        <ProgressBar
          value={event.done}
          max={event.total}
          label={t.datasets.importingInto(name)}
        />
        {skipped}
        <Button onClick={() => cancelImport()}>{t.datasets.stop}</Button>
      </div>
    );
  }

  const rejects = countRejects(event.rejected ?? []);

  return (
    <div className={styles.progress} role="status">
      <Icon name={event.error ? "alert-circle" : "check-circle"} size="md" />
      <div className={styles.progressText}>
        <b>
          {event.error
            ? errorMessage({ code: event.error, message: "" }, t.errors)
            : event.cancelled
              ? t.datasets.importStopped(event.imported)
              : t.datasets.importDone(event.imported)}
        </b>
        {event.existing + event.hidden + event.duplicates > 0 && (
          <span>
            {t.datasets.importAgain(
              event.existing,
              event.hidden,
              event.duplicates,
            )}
          </span>
        )}
        {event.attached + event.replaced + event.differ > 0 && (
          <span>
            {t.datasets.importLabels(
              event.attached,
              event.replaced,
              event.differ,
            )}
          </span>
        )}
        {rejects.length > 0 && (
          <span>
            {t.datasets.skipped(event.rejectedCount)}{" "}
            {rejects
              .map(([code, n]) => `${t.datasets.rejects[code]} (${n})`)
              .join(", ")}
          </span>
        )}
      </div>
      {!event.error && event.imported > 0 && (
        <Button
          icon="sparkles"
          onClick={() => {
            onAutolabel(event.datasetId);
            dismiss();
          }}
        >
          {t.autolabel.openUnlabeled}
        </Button>
      )}
      <Button onClick={dismiss}>{t.errors.dismiss}</Button>
    </div>
  );
}
