import type { ReactNode } from "react";

import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Caption, Conseq } from "@/shared/components/ui/DialogParts";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** D3-14: the one "engine needed" alert (training, validation, compare, training data): what it
 * is and how big in the grey box, Components as a text button in the body. */
export function EngineNeedDialog({
  lead,
  size,
  onView,
  onClose,
  footer,
}: Readonly<{
  lead: ReactNode;
  size: string;
  onView?: () => void;
  onClose: () => void;
  footer: ReactNode;
}>) {
  const { t } = useI18n();
  const e = t.install;
  return (
    <Dialog
      size="alert"
      title={e.missingTitle}
      description={lead}
      onClose={onClose}
      footer={footer}
    >
      <Conseq
        rows={[
          { icon: "package", text: e.needWhat },
          { icon: "download", text: e.needSize(size) },
        ]}
      />
      {onView && (
        <span>
          <Button variant="plain" onClick={onView}>
            {e.viewComponents}
          </Button>
        </span>
      )}
    </Dialog>
  );
}

/** D3-14: the engine must be updated after an app update. */
export function EngineUpdateDialog({
  size,
  onLater,
  onUpdate,
}: Readonly<{ size: string; onLater: () => void; onUpdate: () => void }>) {
  const { t } = useI18n();
  const e = t.install;
  return (
    <Dialog
      size="alert"
      title={e.updateAsk}
      onClose={onLater}
      footer={
        <>
          <Button onClick={onLater}>{t.runs.later}</Button>
          <Button variant="primary" icon="download" onClick={onUpdate}>
            {t.runs.updateNow(size)}
          </Button>
        </>
      }
    >
      <Conseq
        rows={[
          { icon: "refresh", text: e.updateWhy },
          { icon: "alert-triangle", text: e.updateBlocks },
        ]}
      />
      <Caption>{e.updateCancelShort}</Caption>
    </Dialog>
  );
}
