import { Menu } from "@tauri-apps/api/menu";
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
import {
  Band,
  Group,
  Heading,
  Inset,
  Kv,
  Row,
} from "@/shared/components/ui/DialogParts";
import {
  Checkbox,
  Select,
  Switch,
  TextInput,
} from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Value of a mapping select: an existing class ID, `new`, `ignore` or `""` (not chosen yet). */
const NEW = "new";
const IGNORE = "ignore";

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
  /** Pick another folder, or a zip file when `zip`. */
  onPickAnother: (zip: boolean) => void;
  onCreated?: (id: string) => void;
  onClose: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  // Without data.yaml the user types each number's name (UI-14 ②); a class left unnamed is ignored.
  const manual = preview.namesProblem !== null;
  const [names, setNames] = useState(() => preview.classes.map((c) => c.name));
  const byName = (n: string) => classes.find((x) => x.name === n.trim())?.id;
  // Same name → that class; anything else waits for a choice (S05 "Choose…"), except in a new
  // dataset where every class is new.
  const [initial] = useState(() =>
    preview.classes.map((c) =>
      manual ? IGNORE : (byName(c.name) ?? (datasetId ? "" : NEW)),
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

  const pickMenu = async () => {
    const menu = await Menu.new({
      items: [
        {
          id: "folder",
          text: y.chooseFolder,
          action: () => onPickAnother(false),
        },
        { id: "zip", text: y.chooseZip, action: () => onPickAnother(true) },
      ],
    });
    await menu.popup();
  };

  if (preview.problem) {
    return (
      <Dialog
        size="alert"
        warn="warning"
        title={y.badTitle}
        description={y.problems[preview.problem]}
        onClose={close}
        footer={
          <>
            <Button onClick={close}>{y.cancel}</Button>
            <Button
              variant="primary"
              aria-haspopup="menu"
              onClick={() => void pickMenu()}
            >
              {y.pickAnother}
            </Button>
          </>
        }
      />
    );
  }

  const ready =
    choices.every((c, i) => c !== "" && (c !== NEW || names[i].trim())) &&
    // Ignoring every class would bring each boxed image in as Empty.
    (choices.length === 0 || choices.some((c) => c !== IGNORE)) &&
    (datasetId !== null || name.trim() !== "");
  const rename = (i: number, v: string) => {
    setNames(names.map((n, j) => (j === i ? v : n)));
    setChoices(
      choices.map((c, j) =>
        j === i ? (v.trim() ? (byName(v) ?? NEW) : IGNORE) : c,
      ),
    );
  };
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
  const targets = (): (ClassTarget | null)[] =>
    choices.map((c, i) =>
      c === IGNORE
        ? null
        : c === NEW
          ? { kind: "new", name: names[i].trim() }
          : { kind: "existing", classId: c },
    );
  // Images whose boxes are all of ignored classes come in as Empty.
  const ignored = new Set(choices.flatMap((c, i) => (c === IGNORE ? [i] : [])));
  const objects = preview.boxSets
    .filter((b) => b.classes.some((k) => !ignored.has(k)))
    .reduce((n, b) => n + b.images, 0);
  const onlyIgnored = s.withBoxes - objects;

  const chips = t.images.chips;
  const nr = chips.nr;
  const rows = [
    [y.rowBoxes, reviewed ? chips.objects : nr, objects],
    ...(onlyIgnored > 0
      ? ([[y.rowIgnored, reviewed ? chips.empty : nr, onlyIgnored]] as const)
      : []),
    [y.rowEmpty, reviewed ? chips.empty : nr, s.emptyLabels],
    [
      y.rowMissing,
      missingAsNegative && reviewed ? chips.empty : nr,
      s.missingLabels,
    ],
  ] as const;

  const newCount = choices.filter((c) => c === NEW).length;
  const ignoreCount = choices.filter((c) => c === IGNORE).length;
  const warnings = [
    s.unusableLabels > 0 && y.unusableLabels(s.unusableLabels),
    s.skippedLines > 0 && y.skippedLines(s.skippedLines),
    s.otherShapeLines > 0 && y.otherShapes(s.otherShapeLines),
  ].filter(Boolean);

  return (
    <Dialog
      size="lg"
      title={y.sheetTitle}
      description={y.lead}
      onClose={close}
      status={{
        text: reviewed ? y.footerReviewed(s.images) : y.footer(s.images),
      }}
      aside={
        <>
          <Heading>{y.colTo}</Heading>
          <div className={styles.sumHead}>
            <b className={styles.big}>{y.footer(s.images)}</b>
          </div>
          <Kv
            rows={rows.map(([file, to, n]) => [
              file,
              `${to} ${n.toLocaleString()}`,
            ])}
          />
          <Kv
            rows={[
              [y.newCount, y.count(newCount)],
              [y.ignore, y.count(ignoreCount)],
            ]}
          />
          {a && (
            <>
              <Heading>{y.againstHeading}</Heading>
              <Kv
                rows={[
                  [y.newImagesRow, a.newImages.toLocaleString()],
                  [y.existingRow, a.existing.toLocaleString()],
                  ...(a.existing > 0
                    ? ([
                        [y.sameRow, a.unchanged.toLocaleString()],
                        [y.attachRow, a.attach.toLocaleString()],
                        [y.differRow, a.differ.toLocaleString()],
                      ] as [string, string][])
                    : []),
                ]}
              />
              {countsMayChange && (
                <span className={styles.muted}>{y.countsMayChange}</span>
              )}
            </>
          )}
        </>
      }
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
            {y.importButton}
          </Button>
        </>
      }
    >
      {warnings.length > 0 && (
        <Band tone="warning" title={warnings.join(" · ")} />
      )}
      <Group title={y.source}>
        <Row
          label={preview.folderName}
          help={
            manual
              ? y.noNamesInfo(s.images, s.withBoxes + s.emptyLabels)
              : y.folderInfo(
                  s.images,
                  s.withBoxes + s.emptyLabels,
                  preview.classes.length,
                )
          }
        >
          <Button aria-haspopup="menu" onClick={() => void pickMenu()}>
            {y.change}
          </Button>
        </Row>
        {datasetId === null && (
          <Row label={y.datasetName}>
            <TextInput
              aria-label={y.datasetName}
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
            />
          </Row>
        )}
      </Group>
      <Group title={y.classesHeading}>
        <Inset>
          {manual && <span className={styles.muted}>{y.namesHelp}</span>}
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
                  {manual ? (
                    <TextInput
                      aria-label={`${y.colName} ${c.index}`}
                      value={names[i]}
                      maxLength={100}
                      onChange={(e) => rename(i, e.target.value)}
                    />
                  ) : (
                    <b>{c.name}</b>
                  )}
                  <span className={styles.muted}>{y.boxes(c.boxes)}</span>
                </span>
                <span className={styles.ltarget} role="cell">
                  <Select
                    aria-label={names[i] || `${y.colId} ${c.index}`}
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
                    {names[i].trim() && byName(names[i]) === undefined && (
                      <option value={NEW}>{y.newClass(names[i].trim())}</option>
                    )}
                    <option value={IGNORE}>{y.ignore}</option>
                  </Select>
                  {choices[i] === NEW && (
                    <Badge tone="accent">{y.newBadge}</Badge>
                  )}
                </span>
              </div>
            ))}
          </div>
        </Inset>
      </Group>
      <Group title={y.labelsGroup}>
        <Inset>
          <Switch
            checked={reviewed}
            onChange={setReviewed}
            label={
              <>
                {y.reviewedSwitch}{" "}
                <span className={styles.muted}>{y.reviewedHint}</span>
              </>
            }
          />
        </Inset>
        {s.missingLabels > 0 && (
          <Inset>
            <Checkbox
              label={y.missingAsNegative(s.missingLabels)}
              checked={missingAsNegative}
              onChange={(e) => setMissingAsNegative(e.target.checked)}
            />
          </Inset>
        )}
        {a && a.differ > 0 && (
          <Inset>
            <Checkbox
              label={y.replaceLabels(a.differ)}
              checked={replaceLabels}
              onChange={(e) => setReplaceLabels(e.target.checked)}
            />
          </Inset>
        )}
      </Group>
      {preview.duplicates > 0 && (
        <span className={styles.muted}>{y.duplicates(preview.duplicates)}</span>
      )}
      <Band tone="neutral">{y.splitNote}</Band>
    </Dialog>
  );
}
