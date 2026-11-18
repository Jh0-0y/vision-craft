import styles from "@/domain/settings/components/SettingsScreen.module.css";
import workspaceStyles from "@/domain/workspace/components/Workspace.module.css";
import {
  usePickWorkspace,
  useWorkspace,
} from "@/domain/workspace/queries/workspace";
import Button from "@/shared/components/ui/Button";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** S02: the current workspace folder and the way to switch to another. */
export default function WorkspaceTab() {
  // hooks
  const { t } = useI18n();

  // queries
  const { workspace } = useWorkspace();
  const { pick, isLoading: isPicking } = usePickWorkspace();

  const path = workspace && workspace.kind !== "none" ? workspace.path : null;
  const w = t.workspace;

  return (
    <>
      <div className={styles.row}>
        <span>{w.current}</span>
        <div className={styles.value}>
          <code className={workspaceStyles.pathBox} data-selectable>
            {path ?? w.notChosen}
          </code>
          <Button
            icon="folder-open"
            disabled={isPicking}
            onClick={() => pick()}
          >
            {isPicking ? w.changing : w.change}
          </Button>
        </div>
      </div>
      <div className={styles.hint}>
        <Icon name="info" size="sm" />
        <span>{w.changeNote}</span>
      </div>
    </>
  );
}
