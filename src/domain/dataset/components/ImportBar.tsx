import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useCancelImport,
  useImportProgress,
} from "@/domain/dataset/queries/dataset";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";
import { countRejects } from "@/utils/media";

/** Progress of the running import, then what was imported and why files were skipped. */
export default function ImportBar({ session }: Readonly<{ session: string }>) {
  // hooks
  const { t } = useI18n();

  // queries
  const { event, dismiss } = useImportProgress(session);
  const { cancelImport } = useCancelImport();

  if (!event) {
    return null;
  }

  if (!event.finished) {
    return (
      <div className={styles.importBar} role="status">
        <progress value={event.done} max={event.total} />
        <span>{t.datasets.importing(event.done, event.total)}</span>
        <button type="button" onClick={() => cancelImport()}>
          {t.datasets.stop}
        </button>
      </div>
    );
  }

  const rejects = countRejects(event.rejected ?? []);

  return (
    <div className={styles.importBar} role="status">
      <span>
        {event.error
          ? errorMessage({ code: event.error, message: "" }, t.errors)
          : event.cancelled
            ? t.datasets.importStopped(event.imported)
            : t.datasets.importDone(event.imported)}
      </span>
      {event.rejectedCount > 0 && (
        <span>{t.datasets.skipped(event.rejectedCount)}</span>
      )}
      <button type="button" onClick={dismiss}>
        {t.errors.dismiss}
      </button>
      {rejects.length > 0 && (
        <ul>
          {rejects.map(([code, n]) => (
            <li key={code}>
              {t.datasets.rejects[code]} ({n})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
