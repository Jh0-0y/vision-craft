import styles from "@/domain/workspace/components/Workspace.module.css";
import {
  useCreateDefaultWorkspace,
  usePickWorkspace,
  useWorkspace,
} from "@/domain/workspace/queries/workspace";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";

/** Shows `children` once a workspace is open; otherwise the first-run picker or the reconnect screen. */
export default function WorkspaceGate({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // hooks
  const { t } = useI18n();

  // queries
  const { workspace, isLoading, retry, isRetrying } = useWorkspace();
  const { createDefault, isLoading: isCreating } = useCreateDefaultWorkspace();
  const { pick, isLoading: isPicking } = usePickWorkspace();

  if (isLoading || !workspace) {
    return null;
  }

  if (workspace.kind === "open") {
    return children;
  }

  const busy = isCreating || isPicking || isRetrying;
  const pickButton = (
    <button type="button" disabled={busy} onClick={() => pick()}>
      {t.workspace.pickOther}
    </button>
  );

  if (workspace.kind === "none") {
    return (
      <main className={styles.screen}>
        <h1>{t.workspace.firstRunTitle}</h1>
        <p>{t.workspace.firstRunBody}</p>
        <p className={styles.path}>{t.workspace.defaultLocation}</p>
        <ErrorAlert />
        <div className={styles.actions}>
          <button type="button" disabled={busy} onClick={() => createDefault()}>
            {t.workspace.createHere}
          </button>
          {pickButton}
        </div>
      </main>
    );
  }

  return (
    <main className={styles.screen}>
      <h1>{t.workspace.unavailableTitle}</h1>
      <p>{errorMessage({ code: workspace.code, message: "" }, t.errors)}</p>
      <code className={styles.path}>{workspace.path}</code>
      <ErrorAlert />
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={() => void retry()}>
          {t.workspace.retry}
        </button>
        {pickButton}
      </div>
    </main>
  );
}
