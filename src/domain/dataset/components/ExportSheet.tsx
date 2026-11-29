import { useState } from "react";

import type {
  ExportFormat,
  ExportScope,
  ExportSpec,
} from "@/domain/dataset/apis/dataset.dto";
import { revealExport } from "@/domain/dataset/apis/dataset";
import styles from "@/domain/dataset/components/Datasets.module.css";
import { useExport, useExportSummary } from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import type { SetItem } from "@/domain/training/apis/training.dto";
import Button from "@/shared/components/ui/Button";
import { Chip } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import { Group, Row } from "@/shared/components/ui/DialogParts";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import { Select, Switch } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { formatBytes } from "@/utils/bytes";

type Kind = ExportScope["kind"];

const isWindows = navigator.userAgent.includes("Windows");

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
  const notify = useStore((s) => s.notify);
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

  const size = formatBytes(summary?.bytes ?? 0);
  const noSpace = ex.error?.code === "NO_SPACE";
  const start = () =>
    spec &&
    ex.start(
      { spec, format },
      {
        onSuccess: (done) => {
          if (!done) return;
          notify({
            tone: "ok",
            icon: "download",
            title: e.doneTitle,
            text: e.doneText(done.images, done.name, formatBytes(done.bytes)),
            actions: [
              {
                label: isWindows ? e.revealWin : e.revealMac,
                run: () => void revealExport(),
              },
            ],
          });
          onClose();
        },
      },
    );
  const close = () => {
    if (ex.isExporting) ex.cancel();
    onClose();
  };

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
            : summary
              ? {
                  text:
                    kind === "set" && split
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
            disabled={!spec || !summary?.images}
            onClick={start}
          >
            {e.export}
          </Button>
        </>
      }
    >
      <Group title={e.what}>
        <Row label={e.images} wide>
          <Segmented<Kind>
            label={e.images}
            value={kind}
            onChange={(k) => {
              setKind(k);
              setOff(new Set());
              ex.reset();
            }}
            options={[
              { value: "reviewed", label: e.reviewed(reviewed) },
              {
                value: "selected",
                label: e.selected(selectedIds.length),
                disabled: selectedIds.length === 0,
              },
              { value: "set", label: e.set, disabled: sets.length === 0 },
            ]}
          />
        </Row>
        {kind === "set" && (
          <Row label={e.set}>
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
                  {s.set.name}
                </option>
              ))}
            </Select>
          </Row>
        )}
        <Row
          label={e.classes}
          wide
          help={classIds.length > 0 ? e.classesHelp : undefined}
          error={classIds.length === 0 ? e.noClass : undefined}
        >
          <span className={styles.exportChips}>
            {shown.map((c) => {
              const on = !off.has(c.id);
              return (
                <Chip
                  key={c.id}
                  pressed={on}
                  onClick={() => {
                    const next = new Set(off);
                    if (on) next.add(c.id);
                    else next.delete(c.id);
                    setOff(next);
                  }}
                >
                  {on ? (
                    <Icon name="check" size="sm" />
                  ) : (
                    <span
                      className={styles.exportDot}
                      style={swatch(c.color)}
                    />
                  )}
                  {c.name}
                </Chip>
              );
            })}
          </span>
        </Row>
      </Group>
      <Group title={e.how}>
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
        <Row label={e.split} help={kind === "set" ? undefined : e.splitHelp}>
          <Switch
            aria-label={e.split}
            label={null}
            checked={kind === "set" && split}
            disabled={kind !== "set"}
            onChange={setSplit}
          />
        </Row>
      </Group>
      {ex.isExporting && (
        <div className={styles.exportProgress}>
          <ProgressBar
            value={ex.progress?.done ?? 0}
            max={ex.progress?.total ?? 0}
            label={e.title}
          />
          <span className={styles.muted}>
            {e.writing(
              ex.progress?.done ?? 0,
              ex.progress?.total ?? summary?.images ?? 0,
            )}
          </span>
        </div>
      )}
    </Dialog>
  );
}
