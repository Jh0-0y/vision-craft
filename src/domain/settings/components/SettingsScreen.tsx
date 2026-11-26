import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import ComponentsTab from "@/domain/components/components/ComponentsTab";
import DeviceTab from "@/domain/engine/components/DeviceTab";
import { useEngineStatus } from "@/domain/engine/queries/engine";
import { fitSettings } from "@/domain/settings/apis/settings";
import AboutTab from "@/domain/settings/components/AboutTab";
import GeneralTab from "@/domain/settings/components/GeneralTab";
import styles from "@/domain/settings/components/SettingsScreen.module.css";
import UpdatesTab from "@/domain/updater/components/UpdatesTab";
import ProjectTab from "@/domain/workspace/components/ProjectTab";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { isCloseKey } from "@/utils/shortcut";

export type Tab =
  "general" | "project" | "device" | "components" | "updates" | "about";

const TABS: [Tab, IconName][] = [
  ["general", "sliders"],
  ["project", "folder"],
  ["device", "cpu"],
  ["components", "package"],
  ["updates", "refresh"],
  ["about", "info"],
];

export default function SettingsScreen() {
  // hooks
  const { t } = useI18n();
  const root = useRef<HTMLElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // state: the window is hidden, not destroyed, on close, so it reopens on the last tab (native.md 105)
  const [tab, setTab] = useState<Tab>("general");

  // queries
  const { engine } = useEngineStatus();
  const engineNeeded =
    !!engine &&
    engine.choice.variant !== null &&
    (!engine.installed || engine.updateNeeded);

  const title = t.settings.tabs[tab];

  // Another window or the tray asks for a tab (settings://open-tab).
  useEffect(() => {
    const unlisten = listen<Tab>("settings://open-tab", (e) =>
      setTab(e.payload),
    );
    return () => void unlisten.then((fn) => fn());
  }, []);

  // ⌘. (macOS) and Ctrl+W (Windows) close the window; Rust hides it instead (hide_on_close).
  useEffect(() => {
    const mac = navigator.userAgent.includes("Mac");
    const onClose = (e: globalThis.KeyboardEvent) => {
      if (!isCloseKey(e, mac)) return;
      e.preventDefault();
      void getCurrentWindow().close();
    };
    document.addEventListener("keydown", onClose);
    return () => document.removeEventListener("keydown", onClose);
  }, []);

  // The window is as tall as the tab, and follows it when the tab grows (a progress line, a note).
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => void fitSettings(title, el.offsetHeight);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [title]);

  // ← → move between tabs and wrap (native.md 81).
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i =
      (TABS.findIndex(([id]) => id === tab) + step + TABS.length) % TABS.length;
    setTab(TABS[i][0]);
    tabRefs.current[i]?.focus();
  };

  return (
    <main ref={root} className={styles.screen}>
      <nav
        role="tablist"
        aria-label={t.settings.title}
        className={styles.tabs}
        onKeyDown={onKey}
      >
        {TABS.map(([id, icon], i) => (
          <button
            key={id}
            ref={(b) => {
              tabRefs.current[i] = b;
            }}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className={styles.tab}
            onClick={() => setTab(id)}
          >
            <span className={styles.ti}>
              <Icon name={icon} size="md" />
              {id === "components" && engineNeeded && (
                <i className={styles.dot} aria-hidden="true" />
              )}
            </span>
            {t.settings.tabs[id]}
          </button>
        ))}
      </nav>
      <section
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className={styles.pane}
      >
        <ErrorAlert />
        {tab === "general" && <GeneralTab />}
        {tab === "project" && <ProjectTab />}
        {tab === "device" && (
          <DeviceTab onComponents={() => setTab("components")} />
        )}
        {tab === "components" && <ComponentsTab />}
        {tab === "updates" && <UpdatesTab />}
        {tab === "about" && <AboutTab />}
      </section>
    </main>
  );
}
