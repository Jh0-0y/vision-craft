import { useState } from "react";

import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import { EngineNeedDialog } from "@/domain/engine/components/EngineDialogs";
import styles from "@/domain/engine/components/EngineBanners.module.css";
import Button, { IconButton } from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** H15: switch the CPU build to the GPU build after a new driver arrived.
 * Windows only (win-cpu → win-cuda); not mounted anywhere yet, kept for the Windows build. */
export function SwitchBanner({
  engine,
  onSwitch,
}: Readonly<{ engine: EngineStatus | undefined; onSwitch: () => void }>) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);

  if (
    !engine ||
    engine.installing ||
    engine.installed?.variant !== "win-cpu" ||
    engine.choice.variant !== "win-cuda"
  ) {
    return null;
  }

  return (
    <div className={styles.banner} role="status">
      <Icon name="gpu" size="sm" />
      <b>{t.install.switchTitle}</b>
      <span>{t.install.switchNote}</span>
      <span className={styles.grow} />
      <Button variant="primary" onClick={() => setAsking(true)}>
        {t.install.switchAction}
      </Button>
      {asking && (
        <Dialog
          kind="alert"
          title={t.install.switchAsk}
          description={t.install.switchBody}
          onClose={() => setAsking(false)}
          footer={
            <>
              <Button onClick={() => setAsking(false)}>
                {t.install.later}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setAsking(false);
                  onSwitch();
                }}
              >
                {t.install.switchConfirm}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}

/** S18b: the installed engine doesn't match this app; dismissible. */
export function UpdateBanner({
  engine,
  onOpen,
}: Readonly<{ engine: EngineStatus | undefined; onOpen: () => void }>) {
  const { t } = useI18n();
  const [closed, setClosed] = useState(false);

  if (!engine?.updateNeeded || engine.installing || closed) {
    return null;
  }

  return (
    <div className={styles.banner} role="status">
      <Icon name="info" size="sm" />
      <b>{t.install.updateTitle}</b>
      <span>{t.install.updateNote}</span>
      <span className={styles.grow} />
      <Button variant="primary" icon="package" onClick={onOpen}>
        {t.install.toInstall}
      </Button>
      <IconButton
        icon="close"
        label={t.install.close}
        onClick={() => setClosed(true)}
      />
    </div>
  );
}

/** S18a (H13): a training command without a usable engine. */
export function EngineMissingDialog({
  reason,
  onClose,
  onOpen,
}: Readonly<{
  reason: "train" | "data";
  onClose: () => void;
  onOpen: () => void;
}>) {
  const { t } = useI18n();

  return (
    <EngineNeedDialog
      lead={
        reason === "data"
          ? t.install.missingLeadData
          : t.install.missingLeadTrain
      }
      size=""
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t.install.close}</Button>
          <Button variant="primary" icon="package" onClick={onOpen}>
            {t.install.toInstall}
          </Button>
        </>
      }
    />
  );
}
