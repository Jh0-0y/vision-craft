import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Conseq } from "@/shared/components/ui/DialogParts";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import type { GpuHolder } from "@/utils/trainingRun";

/** D3-15 (UI-39): another job holds the GPU. Stop … and Start is red (it stops that job) and
 * Cancel takes the first focus; a job that can't be stopped from here only gets OK. */
export default function GpuBusyDialog({
  holder,
  runName,
  freeing,
  onCancel,
  onStop,
}: Readonly<{
  holder: GpuHolder;
  runName: (id: string) => string;
  freeing: boolean;
  onCancel: () => void;
  onStop: () => void;
}>) {
  const { t } = useI18n();
  const r = t.runs;
  if (holder.kind === "other") {
    return (
      <Dialog
        size="alert"
        title={r.busyOtherTitle}
        description={r.busyOtherLead}
        onClose={onCancel}
        footer={
          <Button variant="primary" onClick={onCancel}>
            {t.dialog.ok}
          </Button>
        }
      />
    );
  }
  const al = holder.kind === "autolabel";
  const name = al ? r.alName : runName(holder.id);
  return (
    <Dialog
      size="alert"
      warn="warning"
      title={r.busyTitle}
      description={r.busyLead}
      busy={freeing}
      onClose={onCancel}
      footer={
        <>
          <Button disabled={freeing} onClick={onCancel}>
            {r.cancel}
          </Button>
          <Button variant="destructive" busy={freeing} onClick={onStop}>
            {al ? r.stopAlStart : r.stopRunStart(name)}
          </Button>
        </>
      }
    >
      <Conseq
        rows={[
          {
            icon: "loader",
            text: (
              <>
                <b>{name}</b> ·{" "}
                {al
                  ? r.alProg(holder.done, holder.total)
                  : r.epochOf(holder.epoch, holder.epochs)}
              </>
            ),
          },
          {
            icon: "check-circle",
            text: al
              ? r.busyKeepAl(holder.done)
              : holder.kept === null
                ? r.stopNoneLine
                : r.busyKeepRun(holder.kept),
          },
        ]}
      />
    </Dialog>
  );
}
