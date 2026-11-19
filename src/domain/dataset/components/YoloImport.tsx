import { useState } from "react";

import type {
  ClassTarget,
  YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import { useImportYolo } from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Note } from "@/shared/components/ui/Feedback";
import { Checkbox, Select } from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Value of a mapping select: an existing class ID, `new` or `""` (not chosen yet). */
const NEW = "new";

/** S05: a picked YOLO folder — connect its classes, import. Progress shows in the import band. */
export default function YoloImport({
  datasetId,
  classes,
  preview,
  onPickAnother,
  onClose,
}: Readonly<{
  datasetId: string;
  classes: LabelClass[];
  preview: YoloPreview;
  onPickAnother: () => void;
  onClose: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  // Same name → that class; anything else waits for a choice (S05 "Choose…").
  const [choices, setChoices] = useState(() =>
    preview.classes.map(
      (c) => classes.find((x) => x.name === c.name.trim())?.id ?? "",
    ),
  );
  const [missingAsNegative, setMissingAsNegative] = useState(false);

  // queries
  const { importYolo, isLoading: isImporting } = useImportYolo();

  const y = t.datasets.yolo;
  const s = preview.summary;
  const close = onClose;

  if (preview.problem) {
    return (
      <Dialog
        width={520}
        title={y.title(preview.folderName)}
        description={y.problems[preview.problem]}
        onClose={close}
        footer={
          <>
            <Button onClick={close}>{y.cancel}</Button>
            <Button variant="primary" onClick={onPickAnother}>
              {y.pickAnother}
            </Button>
          </>
        }
      />
    );
  }

  const ready = choices.every((c) => c !== "");
  const targets = (): ClassTarget[] =>
    choices.map((c, i) =>
      c === NEW
        ? { kind: "new", name: preview.classes[i].name }
        : { kind: "existing", classId: c },
    );

  return (
    <Dialog
      title={y.title(preview.folderName)}
      description={y.splitNote}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{y.cancel}</Button>
          <Button
            variant="primary"
            disabled={!ready || isImporting}
            onClick={() =>
              importYolo(
                {
                  datasetId,
                  targets: targets(),
                  negativeWhenMissing: missingAsNegative,
                },
                { onSuccess: close },
              )
            }
          >
            {y.import(s.images)}
          </Button>
        </>
      }
    >
      <section className={styles.section}>
        <h3>{y.classesHeading}</h3>
        <ul className={styles.mapping}>
          {preview.classes.map((c, i) => (
            <li key={c.index}>
              <span className={styles.yoloClass}>
                <span className={styles.index}>{c.index}</span>
                <b>{c.name}</b>
                <span className={styles.muted}>{y.boxes(c.boxes)}</span>
              </span>
              <Select
                aria-label={c.name}
                aria-invalid={choices[i] === ""}
                value={choices[i]}
                onChange={(e) =>
                  setChoices(
                    choices.map((v, j) => (j === i ? e.target.value : v)),
                  )
                }
              >
                <option value="">{y.choose}</option>
                {classes.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
                {/* A new class can't take a name already used in the dataset. */}
                {!classes.some((x) => x.name === c.name.trim()) && (
                  <option value={NEW}>{y.newClass(c.name)}</option>
                )}
              </Select>
            </li>
          ))}
        </ul>
      </section>
      <ul className={styles.summary}>
        <li>{y.images(s.images)}</li>
        <li>{y.withBoxes(s.withBoxes)}</li>
        <li>{y.emptyLabels(s.emptyLabels)}</li>
        <li>{y.missingLabels(s.missingLabels, missingAsNegative)}</li>
      </ul>
      {(s.unusableLabels > 0 ||
        s.skippedLines > 0 ||
        s.otherShapeLines > 0) && (
        <Note tone="warning">
          {[
            s.unusableLabels > 0 && y.unusableLabels(s.unusableLabels),
            s.skippedLines > 0 && y.skippedLines(s.skippedLines),
            s.otherShapeLines > 0 && y.otherShapes(s.otherShapeLines),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Note>
      )}
      {s.missingLabels > 0 && (
        <Checkbox
          className={styles.checkRow}
          label={y.missingAsNegative(s.missingLabels)}
          checked={missingAsNegative}
          onChange={(e) => setMissingAsNegative(e.target.checked)}
        />
      )}
    </Dialog>
  );
}
