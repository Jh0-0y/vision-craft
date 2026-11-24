import { useState } from "react";

import type {
  ClassTarget,
  YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useCreateDataset,
  useImportYolo,
} from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Note } from "@/shared/components/ui/Feedback";
import {
  Checkbox,
  Field,
  Select,
  TextInput,
} from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Value of a mapping select: an existing class ID, `new` or `""` (not chosen yet). */
const NEW = "new";

/**
 * S05: a picked YOLO folder — connect its classes, import. Progress shows in the import band.
 * Without `datasetId` the sheet names a new dataset, made when the user imports.
 */
export default function YoloImport({
  datasetId,
  session,
  classes,
  preview,
  onPickAnother,
  onCreated,
  onClose,
}: Readonly<{
  datasetId: string | null;
  session: string;
  classes: LabelClass[];
  preview: YoloPreview;
  onPickAnother: () => void;
  onCreated?: (id: string) => void;
  onClose: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  // Same name → that class; anything else waits for a choice (S05 "Choose…"), except in a new
  // dataset where every class is new.
  const [initial] = useState(() =>
    preview.classes.map(
      (c) =>
        classes.find((x) => x.name === c.name.trim())?.id ??
        (datasetId ? "" : NEW),
    ),
  );
  const [choices, setChoices] = useState(initial);
  const [missingAsNegative, setMissingAsNegative] = useState(false);
  const [replaceLabels, setReplaceLabels] = useState(false);
  // People made these labels, so they come in reviewed by default (ADR-011 decision 1).
  const [reviewed, setReviewed] = useState(true);
  const [name, setName] = useState(preview.folderName);

  // queries
  const { importYolo, isLoading: isImporting } = useImportYolo();
  const { create, isLoading: isCreating } = useCreateDataset(session);

  const y = t.datasets.yolo;
  const s = preview.summary;
  const a = preview.against;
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

  const ready =
    choices.every((c) => c !== "") &&
    (datasetId !== null || name.trim() !== "");
  // Preview counts used the by-name connection and no negatives for missing files.
  const countsMayChange =
    a !== null &&
    a.existing > 0 &&
    (missingAsNegative || choices.some((c, i) => c !== initial[i]));
  const start = (id: string) =>
    importYolo(
      {
        datasetId: id,
        targets: targets(),
        negativeWhenMissing: missingAsNegative,
        replaceLabels,
        reviewed,
        newDataset: datasetId === null,
      },
      { onSuccess: close },
    );
  const targets = (): ClassTarget[] =>
    choices.map((c, i) =>
      c === NEW
        ? { kind: "new", name: preview.classes[i].name }
        : { kind: "existing", classId: c },
    );

  return (
    <Dialog
      width="var(--sheet-width-wide)"
      title={y.title(preview.folderName)}
      description={y.splitNote}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{y.cancel}</Button>
          <Button
            variant="primary"
            disabled={!ready || isImporting || isCreating}
            onClick={() =>
              datasetId
                ? start(datasetId)
                : create(name, {
                    onSuccess: (d) => {
                      onCreated?.(d.id);
                      start(d.id);
                    },
                  })
            }
          >
            {y.import(s.images)}
          </Button>
        </>
      }
    >
      {datasetId === null && (
        <Field label={y.datasetName}>
          <TextInput
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      )}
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
        {preview.duplicates > 0 && <li>{y.duplicates(preview.duplicates)}</li>}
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
      <Checkbox
        className={styles.checkRow}
        label={
          <>
            {y.reviewed}
            <span className={styles.muted}>{y.reviewedHint}</span>
          </>
        }
        checked={reviewed}
        onChange={(e) => setReviewed(e.target.checked)}
      />
      {a && (
        <section className={styles.section}>
          <h3>{y.againstHeading}</h3>
          <ul className={styles.summary}>
            <li>{y.newImages(a.newImages)}</li>
            <li>{y.existing(a.existing)}</li>
            {a.existing > 0 && (
              <>
                <li>{y.sameLabels(a.unchanged)}</li>
                <li>{y.attachLabels(a.attach)}</li>
                <li>{y.differLabels(a.differ)}</li>
              </>
            )}
            {a.hidden > 0 && <li>{y.hiddenSame(a.hidden)}</li>}
          </ul>
          {countsMayChange && <Note tone="info">{y.countsMayChange}</Note>}
          {a.differ > 0 && (
            <Checkbox
              className={styles.checkRow}
              label={y.replaceLabels(a.differ)}
              checked={replaceLabels}
              onChange={(e) => setReplaceLabels(e.target.checked)}
            />
          )}
        </section>
      )}
    </Dialog>
  );
}
