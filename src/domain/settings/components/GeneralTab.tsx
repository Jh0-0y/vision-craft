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
import { Group, Row } from "@/shared/components/ui/DialogParts";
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
      <Group title={s.groupDisplay}>
        <Row label={s.theme}>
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
        </Row>
        <Row
          label={<label htmlFor="language">{s.language}</label>}
          help={<span id="language-help">{s.languageHelp}</span>}
        >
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
        </Row>
      </Group>
      <Group title={s.groupStart}>
        <Row
          label={<label htmlFor="notify">{s.notifyFinish}</label>}
          help={<span id="notify-help">{s.notifyFinishHelp}</span>}
        >
          <Switch
            id="notify"
            label={null}
            checked={notify.on}
            disabled={notify.isSaving}
            aria-describedby="notify-help"
            onChange={notify.set}
          />
        </Row>
        <Row label={<label htmlFor="autostart">{s.launchAtLogin}</label>}>
          <Switch
            id="autostart"
            label={null}
            checked={autostart}
            disabled={isSavingAutostart}
            onChange={updateAutostart}
          />
        </Row>
        <Row label={<label htmlFor="open-last">{s.openLast}</label>}>
          <Switch
            id="open-last"
            label={null}
            checked={openLast.on}
            disabled={openLast.isSaving}
            onChange={openLast.set}
          />
        </Row>
      </Group>
    </>
  );
}
