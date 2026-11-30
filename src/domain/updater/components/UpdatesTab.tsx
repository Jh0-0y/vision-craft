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
import { ProgressBar } from "@/shared/components/ui/Feedback";
import { Group, Row } from "@/shared/components/ui/DialogParts";
import { Switch } from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** UI-65 (check) and UI-65a (downloaded, Restart to Update). */
export default function UpdatesTab() {
  // hooks
  const { t, locale } = useI18n();

  // queries
  const { data: version = "" } = useQuery<string>({
    queryKey: ["updater", "version"],
    queryFn: getAppVersion,
    staleTime: Infinity,
  });
  const { status, percent } = useUpdateStatus();
  const { checkUpdate } = useUpdateCheck();
  const { installUpdate, isLoading: isInstalling } = useUpdateInstall();
  const { autoUpdate } = useAutoUpdate();
  const { updateAutoUpdate, isLoading: isSavingAuto } = useAutoUpdateUpdate();

  const s = t.settings;
  const at = (ms: number) =>
    new Date(ms).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });

  // D9-06: one box of rows; what the check found is the line under the version.
  const help =
    percent !== null ? (
      <>
        {t.updates.downloading(percent)}
        <ProgressBar
          value={percent}
          max={100}
          label={t.updates.downloading(percent)}
        />
      </>
    ) : status.status === "ready" ? (
      s.readyText(status.version)
    ) : status.status === "checking" ? (
      <i className={styles.spinner} aria-hidden="true" />
    ) : status.status === "upToDate" ? (
      `${s.upToDate} · ${s.checkedAt(at(status.checkedAt))}`
    ) : status.status === "failed" ? (
      <span className={styles.danger}>{s.checkFailed}</span>
    ) : (
      t.updates.idle
    );

  return (
    <Group>
      <Row
        label={`VisionCraft ${version}`}
        help={<span role="status">{help}</span>}
      >
        {status.status === "ready" ? (
          <Button
            variant="primary"
            icon="refresh"
            busy={isInstalling}
            onClick={installUpdate}
          >
            {t.updates.restart}
          </Button>
        ) : (
          percent === null && (
            <Button
              disabled={status.status === "checking"}
              onClick={checkUpdate}
            >
              {status.status === "failed" ? t.install.retry : s.checkNow}
            </Button>
          )
        )}
      </Row>
      <Row label={<label htmlFor="auto-update">{s.autoCheck}</label>}>
        <Switch
          id="auto-update"
          label={null}
          checked={autoUpdate}
          disabled={isSavingAuto}
          onChange={updateAutoUpdate}
        />
      </Row>
    </Group>
  );
}
