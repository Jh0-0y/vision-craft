import { useState } from "react";

import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import { EngineNeedDialog } from "@/domain/engine/components/EngineDialogs";
import Button, { IconButton } from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Band } from "@/shared/components/ui/DialogParts";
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
    <>
      <Band
        flush
        title={t.install.switchTitle}
        action={
          <Button variant="primary" onClick={() => setAsking(true)}>
            {t.install.switchAction}
          </Button>
        }
      >
        {t.install.switchNote}
      </Band>
      {asking && (
        <Dialog
          kind="alert"
          size="alert"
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
    </>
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
    <Band
      flush
      title={t.install.updateTitle}
      action={
        <>
          <Button variant="primary" icon="package" onClick={onOpen}>
            {t.install.toInstall}
          </Button>
          <IconButton
            icon="close"
            label={t.install.close}
            onClick={() => setClosed(true)}
          />
        </>
      }
    >
      {t.install.updateNote}
    </Band>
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
