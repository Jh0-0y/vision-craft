import { useEngineStatus } from "@/domain/engine/queries/engine";
import styles from "@/domain/settings/components/SettingsScreen.module.css";
import Button from "@/shared/components/ui/Button";
import { Note } from "@/shared/components/ui/Feedback";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** UI-63: the device the installed engine trains on. Choosing CPU for one run stays in Start
 * Training (UI-37), so this tab shows the device rather than keeping a second choice. */
export default function DeviceTab({
  onComponents,
}: Readonly<{ onComponents: () => void }>) {
  // hooks
  const { t } = useI18n();
  const s = t.settings;

  // queries
  const { engine } = useEngineStatus();

  const installed = engine?.installed;
  const reason = engine?.choice.reason;
  const device = installed
    ? installed.device === "cpu"
      ? "CPU"
      : `${installed.gpu ?? "GPU"} (${installed.device.split(":")[0].toUpperCase()})`
    : "—";

  return (
    <>
      <div className={styles.row}>
        <span className={styles.lab}>{s.device}</span>
        <div className={styles.ctl}>
          {!engine ? (
            <span className={styles.load} aria-label={t.install.installing}>
              <i className={styles.spinner} />
            </span>
          ) : (
            <span
              className={`${styles.t} ${installed ? "" : styles.muted}`}
              data-selectable
            >
              {device}
            </span>
          )}
          <span className={styles.help}>{s.deviceHelp}</span>
        </div>
      </div>
      {engine && reason === "old-macos" && <Note>{s.oldMacos}</Note>}
      {engine && !installed && reason !== "old-macos" && (
        <Note
          tone="warning"
          actions={
            <Button icon="arrow-right" onClick={onComponents}>
              {s.toComponents}
            </Button>
          }
        >
          {s.noEngine}
        </Note>
      )}
      {installed && installed.device === "cpu" && reason === "old-gpu" && (
        <Note>{s.cpuOnly}</Note>
      )}
    </>
  );
}
