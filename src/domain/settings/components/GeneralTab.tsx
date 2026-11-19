import styles from "@/domain/settings/components/SettingsScreen.module.css";
import type {
  LocalePref,
  ThemePref,
} from "@/domain/settings/apis/settings.dto";
import {
  useAutostart,
  useAutostartUpdate,
  useLocalePref,
  useLocaleUpdate,
  useThemePref,
  useThemeUpdate,
} from "@/domain/settings/queries/settings";
import { Checkbox, Select } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

// Language names are written in their own language (docs/agents/conventions/i18n.md).
const LANGUAGE_NAMES = { ko: "한국어", en: "English" } as const;

export default function GeneralTab() {
  // hooks
  const { t } = useI18n();

  // queries
  const { theme } = useThemePref();
  const { updateTheme } = useThemeUpdate();
  const { locale } = useLocalePref();
  const { updateLocale } = useLocaleUpdate();
  const { autostart } = useAutostart();
  const { updateAutostart, isLoading: isSavingAutostart } =
    useAutostartUpdate();

  const s = t.settings;

  return (
    <>
      <div className={styles.row}>
        <span>{s.theme}</span>
        <div className={styles.value}>
          <Segmented<ThemePref>
            label={s.theme}
            value={theme}
            onChange={updateTheme}
            options={[
              { value: "light", label: s.light },
              { value: "dark", label: s.dark },
              { value: "system", label: s.system },
            ]}
          />
        </div>
      </div>
      <div className={styles.row}>
        <label htmlFor="language">{s.language}</label>
        <div className={styles.value}>
          <Select
            id="language"
            className={styles.select}
            value={locale}
            onChange={(e) => updateLocale(e.target.value as LocalePref)}
          >
            <option value="system">{s.system}</option>
            <option value="ko">{LANGUAGE_NAMES.ko}</option>
            <option value="en">{LANGUAGE_NAMES.en}</option>
          </Select>
          <span className={styles.note}>{s.languageNote}</span>
        </div>
      </div>
      <div className={styles.row}>
        <span />
        <Checkbox
          label={s.launchAtLogin}
          checked={autostart}
          disabled={isSavingAutostart}
          onChange={(e) => updateAutostart(e.target.checked)}
        />
      </div>
    </>
  );
}
