import type { ImagesPreview } from "@/domain/dataset/apis/dataset.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Group, Inset, Kv, Row } from "@/shared/components/ui/DialogParts";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** UI-11: picked or dropped image files counted against the project, before they go in.
 * Rust keeps the paths; Import starts `import_dropped`. */
export default function ImportImagesSheet({
  preview,
  picking,
  starting,
  onChoose,
  onImport,
  onClose,
}: Readonly<{
  preview: ImagesPreview;
  picking: boolean;
  starting: boolean;
  onChoose: () => void;
  onImport: () => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const s = t.images.sheet;
  const p = preview;
  const none = p.newImages === 0;

  return (
    <Dialog
      size="sm"
      title={s.title}
      description={s.lead}
      onClose={onClose}
      busy={starting}
      status={
        none
          ? { text: s.noneNew, tone: "warning" }
          : { text: s.count(p.newImages) }
      }
      footer={
        <>
          <Button disabled={starting} onClick={onClose}>
            {s.cancel}
          </Button>
          <Button
            variant="primary"
            busy={starting}
            disabled={none || picking}
            onClick={onImport}
          >
            {s.import}
          </Button>
        </>
      }
    >
      <Group title={s.files}>
        <Row label={s.picked(p.name, p.picked)} help={s.found(p.files)}>
          {/* No new images: Import is off, so start on Choose… */}
          <Button
            busy={picking}
            data-autofocus={none || undefined}
            onClick={onChoose}
          >
            {s.choose}
          </Button>
        </Row>
      </Group>
      <Group title={s.into}>
        <Inset>
          <Kv
            rows={[
              [s.newRow, <b key="n">{s.count(p.newImages)}</b>],
              [s.skipRow, s.count(p.existing + p.duplicates)],
              ...(none
                ? []
                : ([[s.whereRow, s.notReviewed]] as [string, string][])),
            ]}
          />
        </Inset>
      </Group>
    </Dialog>
  );
}
