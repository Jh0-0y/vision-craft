import { useState } from "react";

import type {
  ClassTarget,
  YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useImportYolo,
  usePickYoloFolder,
} from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Value of a mapping select: an existing class ID, `new` or `""` (not chosen yet). */
const NEW = "new";

/** S05: pick a YOLO folder, connect its classes, import. Progress shows in the import bar. */
export default function YoloImport({
  datasetId,
  classes,
}: Readonly<{ datasetId: string; classes: LabelClass[] }>) {
  // hooks
  const { t } = useI18n();
  const [preview, setPreview] = useState<YoloPreview | null>(null);
  const [choices, setChoices] = useState<string[]>([]);
  const [missingAsNegative, setMissingAsNegative] = useState(false);

  // queries
  const { pickYoloFolder, isReading } = usePickYoloFolder();
  const { importYolo, isLoading: isImporting } = useImportYolo();

  const pick = () =>
    pickYoloFolder(undefined, {
      onSuccess: (p) => {
        if (!p) {
          return;
        }
        setPreview(p);
        setMissingAsNegative(false);
        // Same name → that class; anything else waits for a choice (S05 "Choose…").
        setChoices(
          p.classes.map(
            (c) => classes.find((x) => x.name === c.name.trim())?.id ?? "",
          ),
        );
      },
    });

  if (!preview) {
    return (
      <button type="button" disabled={isReading} onClick={pick}>
        {isReading ? t.datasets.yolo.reading : t.datasets.yolo.open}
      </button>
    );
  }

  const y = t.datasets.yolo;
  const s = preview.summary;
  const close = () => setPreview(null);

  if (preview.problem) {
    return (
      <div
        role="dialog"
        aria-label={y.title(preview.folderName)}
        className={styles.sheet}
      >
        <h2>{y.title(preview.folderName)}</h2>
        <p role="alert">{y.problems[preview.problem]}</p>
        <button type="button" onClick={pick}>
          {y.pickAnother}
        </button>
        <button type="button" onClick={close}>
          {y.cancel}
        </button>
      </div>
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
    <div
      role="dialog"
      aria-label={y.title(preview.folderName)}
      className={styles.sheet}
    >
      <h2>{y.title(preview.folderName)}</h2>
      <p>{y.splitNote}</p>
      <h3>{y.classesHeading}</h3>
      <ul className={styles.mapping}>
        {preview.classes.map((c, i) => (
          <li key={c.index}>
            <span>
              {c.index} {c.name} · {y.boxes(c.boxes)}
            </span>
            <select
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
            </select>
          </li>
        ))}
      </ul>
      <ul>
        <li>{y.images(s.images)}</li>
        <li>{y.withBoxes(s.withBoxes)}</li>
        <li>{y.emptyLabels(s.emptyLabels)}</li>
        <li>{y.missingLabels(s.missingLabels, missingAsNegative)}</li>
        {s.unusableLabels > 0 && <li>{y.unusableLabels(s.unusableLabels)}</li>}
        {s.skippedLines > 0 && <li>{y.skippedLines(s.skippedLines)}</li>}
        {s.otherShapeLines > 0 && <li>{y.otherShapes(s.otherShapeLines)}</li>}
      </ul>
      {s.missingLabels > 0 && (
        <label>
          <input
            type="checkbox"
            checked={missingAsNegative}
            onChange={(e) => setMissingAsNegative(e.target.checked)}
          />
          {y.missingAsNegative(s.missingLabels)}
        </label>
      )}
      <div>
        <button
          type="button"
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
          {y.import}
        </button>
        <button type="button" onClick={close}>
          {y.cancel}
        </button>
      </div>
    </div>
  );
}
