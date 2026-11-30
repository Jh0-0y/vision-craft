import { Fragment, useEffect, useState } from "react";

import type {
  ExportFormat,
  ExportScope,
  ExportSpec,
} from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import { useExport, useExportSummary } from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import type { SetItem } from "@/domain/training/apis/training.dto";
import Button from "@/shared/components/ui/Button";
import { Chip } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Group,
  Inset,
  RadioRow,
  Row,
  focusFirstInvalid,
} from "@/shared/components/ui/DialogParts";
import { Select, Switch } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useWorkspace } from "@/domain/workspace/queries/workspace";
import { formatBytes } from "@/utils/bytes";

type Kind = ExportScope["kind"];

/** UI-19: reviewed, picked or a training set's images as a YOLO zip or folder. The save panel
 * opens from Export…; progress shows in the footer, the end in a toast with Show in Finder. */
export default function ExportSheet({
  session,
  datasetId,
  classes,
  reviewed,
  selectedIds,
  sets,
  initialSetId,
  onClose,
}: Readonly<{
  session: string;
  datasetId: string;
  classes: LabelClass[];
  /** Visible reviewed images. */
  reviewed: number;
  selectedIds: string[];
  sets: SetItem[];
  /** Opened from a training set (UI-34 Export…): Images = Training Set with it chosen. */
  initialSetId?: string;
  onClose: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  const [kind, setKind] = useState<Kind>(
    initialSetId ? "set" : selectedIds.length > 1 ? "selected" : "reviewed",
  );
  const [setId, setSetId] = useState(initialSetId ?? sets[0]?.set.id ?? "");
  const [split, setSplit] = useState(true);
  const [format, setFormat] = useState<ExportFormat>("zip");
  /** Classes turned off; the rest are written, in the list's order. */
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());

  const e = t.exporting;
  const set = sets.find((s) => s.set.id === setId)?.set;
  const shown =
    kind === "set"
      ? (set?.classes ?? []).map((c) => {
          const cls = classes.find((x) => x.id === c.classId);
          return { id: c.classId, name: c.name, color: cls?.color ?? c.no };
        })
      : classes.map((c) => ({ id: c.id, name: c.name, color: c.color }));
  const classIds = shown.filter((c) => !off.has(c.id)).map((c) => c.id);
  const scope: ExportScope | null =
    kind === "reviewed"
      ? { kind }
      : kind === "selected"
        ? { kind, imageIds: selectedIds }
        : set
          ? { kind, setId: set.id, split }
          : null;
  const spec: ExportSpec | null =
    scope && classIds.length > 0 ? { datasetId, scope, classIds } : null;

  // queries
  const { summary } = useExportSummary(session, spec);
  const ex = useExport();
  const { workspace } = useWorkspace();

  const size = formatBytes(summary?.bytes ?? 0);
  const divided = kind === "set" && split;
  const path = workspace?.kind === "open" ? workspace.path : "";
  // Rust names the export "<project folder>_export" (dataset::commands::export_dataset).
  const base = `${path.split(/[\\/]/).pop() || "visioncraft"}_export`;
  const pick = (k: Kind) => {
    setKind(k);
    setOff(new Set());
    ex.reset();
  };
  const noSpace = ex.error?.code === "NO_SPACE";
  const start = () =>
    spec &&
    ex.start(
      { spec, format },
      {
        // The end toast is ExportJob's (D9-01).
        onSuccess: (done) => {
          if (done) onClose();
        },
      },
    );
  const close = () => {
    if (ex.isExporting) ex.cancel();
    onClose();
  };
  // D9-01: once files are being written the sheet closes and the progress toast takes over.
  const writing = ex.progress !== null;
  useEffect(() => {
    if (writing) onClose();
  }, [writing, onClose]);

  return (
    <Dialog
      size="md"
      title={e.title}
      description={e.lead}
      onClose={close}
      status={
        ex.isExporting
          ? { text: e.writingShort }
          : noSpace
            ? { text: e.noSpace(size), tone: "danger" }
            : classIds.length === 0
              ? { text: t.dialog.toFix(1), tone: "danger" }
              : summary
                ? {
                    text: divided
                      ? e.countSplit(summary.train, summary.val, size)
                      : e.count(summary.images, size),
                  }
                : null
      }
      footer={
        <>
          <Button onClick={close}>{e.cancel}</Button>
          <Button
            variant="primary"
            busy={ex.isExporting}
            // Only nothing to export turns it off; no classes is a value to fix (D9).
            disabled={!scope || (!!spec && !summary?.images)}
            onClick={(ev) => {
              if (!focusFirstInvalid(ev.currentTarget.closest("dialog")))
                start();
            }}
          >
            {e.export}
          </Button>
        </>
      }
    >
      <Group title={e.imagesGroup}>
        <RadioRow
          name="exportKind"
          label={e.reviewed}
          value={e.n(reviewed)}
          checked={kind === "reviewed"}
          onChange={() => pick("reviewed")}
        />
        <RadioRow
          name="exportKind"
          label={e.selected}
          help={selectedIds.length === 0 ? e.selectedNone : undefined}
          value={e.n(selectedIds.length)}
          checked={kind === "selected"}
          disabled={selectedIds.length === 0}
          onChange={() => pick("selected")}
        />
        <RadioRow
          name="exportKind"
          label={e.set}
          help={sets.length === 0 ? e.noSets : undefined}
          checked={kind === "set"}
          disabled={sets.length === 0}
          onChange={() => pick("set")}
        />
        {kind === "set" && (
          <Row label={e.set} sub>
            <Select
              aria-label={e.set}
              value={setId}
              onChange={(ev) => {
                setSetId(ev.target.value);
                setOff(new Set());
              }}
            >
              {sets.map((s) => (
                <option key={s.set.id} value={s.set.id}>
                  {e.setOption(s.set.name, s.trainImages + s.valImages)}
                </option>
              ))}
            </Select>
          </Row>
        )}
        {kind === "set" && (
          <Row label={e.split} help={e.splitHelp} sub>
            <Switch
              aria-label={e.split}
              label={null}
              checked={split}
              onChange={setSplit}
            />
          </Row>
        )}
      </Group>
      <Group title={e.classes}>
        <Row
          label=""
          wide
          help={classIds.length > 0 ? e.classesHelp : undefined}
          error={classIds.length === 0 ? e.noClass : undefined}
        >
          <span className={styles.exportChips}>
            {shown.map((c, i) => {
              const on = !off.has(c.id);
              return (
                <Chip
                  key={c.id}
                  pressed={on}
                  aria-invalid={(classIds.length === 0 && i === 0) || undefined}
                  onClick={() => {
                    const next = new Set(off);
                    if (on) next.add(c.id);
                    else next.delete(c.id);
                    setOff(next);
                  }}
                >
                  <span className={styles.exportDot} style={swatch(c.color)} />
                  {c.name}
                </Chip>
              );
            })}
          </span>
        </Row>
      </Group>
      <Group title={e.file}>
        <Row label={e.format}>
          <Segmented<ExportFormat>
            label={e.format}
            value={format}
            onChange={setFormat}
            options={[
              { value: "zip", label: e.zip },
              { value: "folder", label: e.folder },
            ]}
          />
        </Row>
        <Inset>
          <div className={styles.exportTree}>
            <span className={styles.muted}>{e.treeLead}</span>
            <code>
              <span className={styles.treeRoot}>
                {format === "zip" ? `${base}.zip` : `${base}/`}
              </span>
              {(divided
                ? [
                    ["├ images/train/", e.n(summary?.train ?? 0)],
                    ["├ images/val/", e.n(summary?.val ?? 0)],
                    ["├ labels/train/ · labels/val/", ""],
                    ["└ data.yaml", e.classCount(classIds.length)],
                  ]
                : [
                    ["├ images/", e.n(summary?.images ?? 0)],
                    ["├ labels/", e.labelFiles(summary?.images ?? 0)],
                    ["└ data.yaml", e.classCount(classIds.length)],
                  ]
              ).map(([path, note]) => (
                <Fragment key={path}>
                  <span>{path}</span>
                  <span className={styles.muted}>{note}</span>
                </Fragment>
              ))}
            </code>
          </div>
        </Inset>
      </Group>
    </Dialog>
  );
}
