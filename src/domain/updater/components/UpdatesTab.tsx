import { useQuery } from "@tanstack/react-query";

import appIcon from "@/assets/appicon/inapp-S.svg";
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
import { Switch } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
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
  const icon = <img src={appIcon} alt="" width={40} height={40} />;
  const at = (ms: number) =>
    new Date(ms).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });

  return (
    <>
      {status.status === "ready" ? (
        <div className={`${styles.upd} ${styles.upd2}`}>
          {icon}
          <div className={styles.us2} role="status">
            <span>
              {s.readyText(status.version)}{" "}
              <span className={styles.muted}>{s.nowVersion(version)}</span>
            </span>
            <div className={styles.ua}>
              <Button
                variant="primary"
                icon="refresh"
                busy={isInstalling}
                onClick={installUpdate}
              >
                {t.updates.restart}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className={styles.upd}>
          {icon}
          <span className={styles.us} role="status">
            {percent !== null && (
              <>
                {t.updates.downloading(percent)}
                <ProgressBar
                  value={percent}
                  max={100}
                  label={t.updates.downloading(percent)}
                />
              </>
            )}
            {status.status === "checking" && percent === null && (
              <>
                <i className={styles.spinner} aria-hidden="true" />
                {`VisionCraft ${version}`}
              </>
            )}
            {status.status === "upToDate" && (
              <>
                <span className={styles.ok}>
                  <Icon name="check-circle" size="md" />
                </span>
                {s.upToDate(version)}
                <span className={styles.muted}>
                  {s.checkedAt(at(status.checkedAt))}
                </span>
              </>
            )}
            {status.status === "failed" && (
              <>
                <span className={styles.ei}>
                  <Icon name="alert-circle" size="md" />
                </span>
                {s.checkFailed}
              </>
            )}
            {status.status === "idle" && (
              <>
                {`VisionCraft ${version}`}
                <span className={styles.muted}>{t.updates.idle}</span>
              </>
            )}
          </span>
          {percent === null && (
            <Button
              variant="primary"
              disabled={status.status === "checking"}
              onClick={checkUpdate}
            >
              {status.status === "failed" ? t.install.retry : s.checkNow}
            </Button>
          )}
        </div>
      )}
      <hr className={styles.hr} />
      <Switch
        label={s.autoCheck}
        checked={autoUpdate}
        disabled={isSavingAuto}
        onChange={updateAutoUpdate}
      />
    </>
  );
}
