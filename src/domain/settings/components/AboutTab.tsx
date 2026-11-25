import { useQuery } from "@tanstack/react-query";

import appIcon from "@/assets/appicon/inapp-M.svg";
import { openLicenses } from "@/domain/settings/apis/settings";
import styles from "@/domain/settings/components/SettingsScreen.module.css";
import { getAppVersion } from "@/domain/updater/apis/updater";
import Button from "@/shared/components/ui/Button";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** UI-66 */
export default function AboutTab() {
  // hooks
  const { t } = useI18n();

  // queries
  const { data: version } = useQuery<string>({
    queryKey: ["updater", "version"],
    queryFn: getAppVersion,
    staleTime: Infinity,
  });

  return (
    <div className={styles.about}>
      <img src={appIcon} alt="" width={64} height={64} />
      <h3>VisionCraft</h3>
      <span className={`${styles.muted} ${styles.n}`} data-selectable>
        {version ? t.settings.version(version) : " "}
      </span>
      <Button onClick={() => void openLicenses()}>{t.settings.licenses}</Button>
    </div>
  );
}
