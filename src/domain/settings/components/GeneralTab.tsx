import styles from "@/domain/settings/components/SettingsScreen.module.css";
import type {
  LocalePref,
  ThemePref,
} from "@/domain/settings/apis/settings.dto";
import {
  useAutostart,
  useAutostartUpdate,
  useFlag,
  useLocalePref,
  useLocaleUpdate,
  useThemePref,
  useThemeUpdate,
} from "@/domain/settings/queries/settings";
import { Select, Switch } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

// Language names are written in their own language (docs/agents/conventions/i18n.md).
const LANGUAGE_NAMES = { ko: "한국어", en: "English" } as const;

/** UI-61 */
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
  const notify = useFlag("notifyFinish");
  const openLast = useFlag("openLastProject");

  const s = t.settings;

  return (
    <>
      <div className={styles.row}>
        <span className={styles.lab}>{s.theme}</span>
        <div className={styles.ctl}>
          <Segmented<ThemePref>
            label={s.theme}
            value={theme}
            onChange={updateTheme}
            options={[
              { value: "system", label: s.system },
              { value: "light", label: s.light },
              { value: "dark", label: s.dark },
            ]}
          />
        </div>
      </div>
      <div className={styles.row}>
        <label htmlFor="language" className={styles.lab}>
          {s.language}
        </label>
        <div className={styles.ctl}>
          <Select
            id="language"
            className={styles.sel}
            value={locale}
            aria-describedby="language-help"
            onChange={(e) => updateLocale(e.target.value as LocalePref)}
          >
            <option value="ko">{`${LANGUAGE_NAMES.ko} ${s.defaultTag}`}</option>
            <option value="en">{LANGUAGE_NAMES.en}</option>
            <option value="system">{s.system}</option>
          </Select>
          <span id="language-help" className={styles.help}>
            {s.languageHelp}
          </span>
        </div>
      </div>
      <hr className={styles.hr} />
      <div className={styles.row}>
        <span />
        <div className={styles.ctl}>
          <Switch
            label={s.notifyFinish}
            checked={notify.on}
            disabled={notify.isSaving}
            aria-describedby="notify-help"
            onChange={notify.set}
          />
          <span id="notify-help" className={styles.help}>
            {s.notifyFinishHelp}
          </span>
        </div>
      </div>
      <div className={styles.row}>
        <span />
        <Switch
          label={s.launchAtLogin}
          checked={autostart}
          disabled={isSavingAutostart}
          onChange={updateAutostart}
        />
      </div>
      <div className={styles.row}>
        <span />
        <Switch
          label={s.openLast}
          checked={openLast.on}
          disabled={openLast.isSaving}
          onChange={openLast.set}
        />
      </div>
    </>
  );
}
