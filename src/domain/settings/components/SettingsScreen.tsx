import { useEffect, useState } from "react";

import styles from "@/domain/settings/components/SettingsScreen.module.css";
import GeneralTab from "@/domain/settings/components/GeneralTab";
import UpdatesTab from "@/domain/updater/components/UpdatesTab";
import WorkspaceTab from "@/domain/workspace/components/WorkspaceTab";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { listen } from "@tauri-apps/api/event";

type Tab = "general" | "workspace" | "updates";

const TABS: [Tab, IconName][] = [
  ["general", "sliders"],
  ["workspace", "folder"],
  ["updates", "download"],
];

export default function SettingsScreen() {
  // hooks
  const { t } = useI18n();

  // state
  const [tab, setTab] = useState<Tab>("general");

  // useEffect
  useEffect(() => {
    // The window is hidden, not destroyed, on close; start over on the first tab when reopened.
    const unlisten = listen("settings://opened", () => setTab("general"));

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  return (
    <main className={styles.screen}>
      <nav
        role="tablist"
        aria-orientation="vertical"
        aria-label={t.settings.title}
        className={styles.nav}
      >
        {TABS.map(([id, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            className={styles.tab}
            onClick={() => setTab(id)}
          >
            <Icon name={icon} size="sm" />
            {t.settings.tabs[id]}
          </button>
        ))}
      </nav>
      <section
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className={styles.panel}
      >
        <h2>{t.settings.tabs[tab]}</h2>
        <ErrorAlert />
        {tab === "general" && <GeneralTab />}
        {tab === "workspace" && <WorkspaceTab />}
        {tab === "updates" && <UpdatesTab />}
      </section>
    </main>
  );
}
