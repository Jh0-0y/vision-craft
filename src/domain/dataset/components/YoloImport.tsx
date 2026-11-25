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
import { Badge } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import { Note } from "@/shared/components/ui/Feedback";
import {
  Checkbox,
  Field,
  Select,
  Switch,
  TextInput,
} from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Value of a mapping select: an existing class ID, `new` or `""` (not chosen yet). */
const NEW = "new";

/**
 * UI-14: a picked YOLO folder — connect its classes, import. Progress shows in the import band.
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
        title={y.sheetTitle}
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

  const chips = t.images.chips;
  const nr = chips.nr;
  const rows = [
    [y.rowBoxes, reviewed ? chips.objects : nr, s.withBoxes],
    [y.rowEmpty, reviewed ? chips.empty : nr, s.emptyLabels],
    [
      y.rowMissing,
      missingAsNegative && reviewed ? chips.empty : nr,
      s.missingLabels,
    ],
  ] as const;

  return (
    <Dialog
      width={720}
      title={y.sheetTitle}
      onClose={close}
      footer={
        <>
          <span className={`${styles.grow} ${styles.muted}`}>
            {y.footer(s.images)}
          </span>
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
            {y.importButton}
          </Button>
        </>
      }
    >
      <Field
        label={y.folder}
        group
        help={y.folderInfo(
          s.images,
          s.withBoxes + s.emptyLabels,
          preview.classes.length,
        )}
      >
        <span className={styles.pickRow}>
          <TextInput
            className={styles.pickName}
            readOnly
            aria-label={y.folder}
            value={preview.folderName}
          />
          <Button onClick={onPickAnother}>{t.images.sheet.choose}</Button>
        </span>
      </Field>
      {datasetId === null && (
        <Field label={y.datasetName}>
          <TextInput
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      )}
      <Field label={y.classesHeading} group>
        <div className={styles.ltable} role="table">
          <div className={`${styles.lrow} ${styles.lhead}`} role="row">
            <span role="columnheader">{y.colId}</span>
            <span role="columnheader">{y.colName}</span>
            <span role="columnheader">{y.colTarget}</span>
          </div>
          {preview.classes.map((c, i) => (
            <div key={c.index} className={styles.lrow} role="row">
              <span className={styles.index} role="cell">
                {c.index}
              </span>
              <span className={styles.yoloClass} role="cell">
                <b>{c.name}</b>
                <span className={styles.muted}>{y.boxes(c.boxes)}</span>
              </span>
              <span className={styles.ltarget} role="cell">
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
                {choices[i] === NEW && (
                  <Badge tone="accent">{y.newBadge}</Badge>
                )}
              </span>
            </div>
          ))}
        </div>
      </Field>
      <Field label={y.review} group help={y.reviewedHint}>
        <Switch
          label={y.reviewedSwitch}
          checked={reviewed}
          onChange={setReviewed}
        />
      </Field>
      <div className={styles.ltable} role="table">
        <div className={`${styles.lrow} ${styles.lhead}`} role="row">
          <span role="columnheader">{y.colFile}</span>
          <span role="columnheader">{y.colTo}</span>
          <span role="columnheader" className={styles.lnum}>
            {y.colCount}
          </span>
        </div>
        {rows.map(([file, to, n]) => (
          <div key={file} className={styles.lrow} role="row">
            <span role="cell">{file}</span>
            <span role="cell">{to}</span>
            <span role="cell" className={styles.lnum}>
              {n.toLocaleString()}
            </span>
          </div>
        ))}
      </div>
      {preview.duplicates > 0 && (
        <p className={styles.muted}>{y.duplicates(preview.duplicates)}</p>
      )}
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
      <Note tone="info">{y.splitNote}</Note>
    </Dialog>
  );
}
