import type { ImagesPreview } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Field } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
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

  return (
    <Dialog
      title={s.title}
      onClose={onClose}
      footer={
        <>
          <span className={`${styles.grow} ${styles.muted}`}>
            {s.count(p.newImages)}
          </span>
          <Button onClick={onClose}>{s.cancel}</Button>
          <Button
            variant="primary"
            busy={starting}
            disabled={p.newImages === 0 || picking}
            onClick={onImport}
          >
            {s.import}
          </Button>
        </>
      }
    >
      <Field label={s.files} group help={s.found(p.files)}>
        <span className={styles.pickRow}>
          <span className={styles.pickName}>{s.picked(p.name, p.picked)}</span>
          <Button busy={picking} onClick={onChoose}>
            {s.choose}
          </Button>
        </span>
      </Field>
      <div className={styles.estimate}>
        <Icon name="images" />
        <div className={styles.grow}>
          <div>{s.est(p.files, p.newImages, p.existing + p.duplicates)}</div>
          <div className={styles.muted}>{s.estNote}</div>
        </div>
      </div>
    </Dialog>
  );
}
