import styles from "@/domain/workspace/components/Workspace.module.css";
import {
  useCreateDefaultWorkspace,
  usePickWorkspace,
  useWorkspace,
} from "@/domain/workspace/queries/workspace";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import Button from "@/shared/components/ui/Button";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";

/** Shows `children` once a workspace is open; otherwise the first-run picker (S01) or the
 * reconnect screen (S01b, S01c). */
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
  const w = t.workspace;
  const pickButton = (label: string) => (
    <Button icon="folder-open" disabled={busy} onClick={() => pick()}>
      {label}
    </Button>
  );

  return (
    <main className={styles.screen}>
      <div className={styles.titleBar} data-tauri-drag-region>
        <b>VisionCraft</b>
      </div>
      <div className={styles.center}>
        <div className={styles.column}>
          {workspace.kind === "none" ? (
            <>
              <Icon name="folder-plus" size="xl" />
              <h1>{w.firstRunTitle}</h1>
              <p>{w.firstRunBody}</p>
              <div className={styles.card}>
                <span className={styles.muted}>{w.location}</span>
                <div className={styles.pathBox}>{w.defaultLocation}</div>
              </div>
              <ErrorAlert />
              <div className={styles.actions}>
                {pickButton(w.openExisting)}
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => createDefault()}
                >
                  {w.createHere}
                </Button>
              </div>
            </>
          ) : (
            <>
              <Icon name="folder-x" size="xl" />
              <h1>{w.unavailableTitle}</h1>
              <p>
                {errorMessage({ code: workspace.code, message: "" }, t.errors)}
              </p>
              <code className={styles.path} data-selectable>
                {workspace.path}
              </code>
              <ErrorAlert />
              <div className={styles.actions}>
                {pickButton(w.pickOther)}
                <Button
                  variant="primary"
                  icon="refresh"
                  disabled={busy}
                  onClick={() => void retry()}
                >
                  {w.retry}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
