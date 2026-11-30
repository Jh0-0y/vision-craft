import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** D9-08: every job's Stop… asks the same way. Title "…을 중지할까요?", what stays,
 * [Keep Going] [Stop] in red; Esc keeps going. */
export default function StopConfirm({
  title,
  text,
  onKeep,
  onStop,
}: Readonly<{
  title: string;
  text: string;
  onKeep: () => void;
  onStop: () => void;
}>) {
  const { t } = useI18n();
  const j = t.notify.job;
  return (
    <Dialog
      size="alert"
      title={title}
      description={text}
      onClose={onKeep}
      footer={
        <>
          <Button onClick={onKeep}>{j.keepGoing}</Button>
          <Button variant="destructive" onClick={onStop}>
            {j.stopConfirm}
          </Button>
        </>
      }
    />
  );
}
