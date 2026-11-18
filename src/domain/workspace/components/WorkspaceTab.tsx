import styles from "@/domain/settings/components/SettingsScreen.module.css";
import workspaceStyles from "@/domain/workspace/components/Workspace.module.css";
import {
  usePickWorkspace,
  useWorkspace,
} from "@/domain/workspace/queries/workspace";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

export default function WorkspaceTab() {
  // hooks
  const { t } = useI18n();

  // queries
  const { workspace } = useWorkspace();
  const { pick, isLoading: isPicking } = usePickWorkspace();

  const path = workspace && workspace.kind !== "none" ? workspace.path : null;

  return (
    <>
      <div className={styles.row}>
        {t.workspace.current}
        <code className={workspaceStyles.path}>
          {path ?? t.workspace.notChosen}
        </code>
      </div>
      <div className={styles.row}>
        <button type="button" disabled={isPicking} onClick={() => pick()}>
          {isPicking ? t.workspace.changing : t.workspace.change}
        </button>
      </div>
    </>
  );
}
