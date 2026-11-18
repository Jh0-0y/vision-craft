import { useQuery } from "@tanstack/react-query";

import styles from "@/domain/settings/components/SettingsScreen.module.css";
import {
  useAutoUpdate,
  useAutoUpdateUpdate,
} from "@/domain/settings/queries/settings";
import { getAppVersion } from "@/domain/updater/apis/updater";
import {
  useUpdateCheck,
  useUpdateInstall,
  useUpdateStatus,
} from "@/domain/updater/queries/updater";
import Button from "@/shared/components/ui/Button";
import { Checkbox } from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { describeUpdateStatus } from "@/utils/updateStatus";

export default function UpdatesTab() {
  // hooks
  const { t } = useI18n();

  // queries
  const { data: version } = useQuery<string>({
    queryKey: ["updater", "version"],
    queryFn: getAppVersion,
    staleTime: Infinity,
  });
  const { status } = useUpdateStatus();
  const { checkUpdate } = useUpdateCheck();
  const { installUpdate, isLoading: isInstalling } = useUpdateInstall();
  const { autoUpdate } = useAutoUpdate();
  const { updateAutoUpdate, isLoading: isSavingAuto } = useAutoUpdateUpdate();

  const u = t.updates;

  return (
    <>
      <div className={styles.row}>
        <span>{u.auto}</span>
        <div className={styles.value}>
          <Checkbox
            label={u.autoNote}
            checked={autoUpdate}
            disabled={isSavingAuto}
            onChange={(e) => updateAutoUpdate(e.target.checked)}
          />
        </div>
      </div>
      <div className={styles.row}>
        <span>{u.currentVersion}</span>
        <div className={styles.value}>
          <span data-selectable>{version ?? " "}</span>
          <span className={styles.note} role="status">
            {describeUpdateStatus(status, u)}
          </span>
          <div className={styles.buttons}>
            <Button
              disabled={status.status === "checking"}
              onClick={checkUpdate}
            >
              {u.check}
            </Button>
            {status.status === "ready" && (
              <Button
                variant="primary"
                disabled={isInstalling}
                onClick={installUpdate}
              >
                {u.restart}
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
