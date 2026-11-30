import { useState } from "react";

import { Menu } from "@tauri-apps/api/menu";

import ExportSheet from "@/domain/dataset/components/ExportSheet";
import NewSetSheet from "@/domain/training/components/NewSetSheet";
import SetDetail from "@/domain/training/components/SetDetail";
import styles from "@/domain/training/components/TrainingSets.module.css";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import { checkTrainingSetCopy } from "@/domain/training/apis/training";
import type {
  NewTrainingSet,
  SetItem,
  TrainingSet,
} from "@/domain/training/apis/training.dto";
import { useClasses } from "@/domain/labeling/queries/labeling";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import {
  useBuildFiles,
  useCreateTrainingSet,
  useDeleteSet,
  useDeleteSetFiles,
  useTrainingDefaults,
  useTrainingSets,
} from "@/domain/training/queries/training";
import type { AppError } from "@/shared/api/common.dto";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import { Checkbox } from "@/shared/components/ui/Field";
import PageHead, { PageHeadGrow } from "@/shared/components/ui/PageHead";
import {
  Caption,
  Conseq,
  DeleteConseq,
} from "@/shared/components/ui/DialogParts";
import {
  EmptyState,
  ProgressBar,
  Skeleton,
} from "@/shared/components/ui/Feedback";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import useProgressJob from "@/shared/hooks/useProgressJob";
import { useStore } from "@/shared/store/rootStore";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { jobPct } from "@/utils/notify";
import { buildNeedsEngine, canBuild, setChips } from "@/utils/trainingSet";

type Confirm =
  | { kind: "files" | "set"; item: SetItem }
  /** `sheet`: asked over New Training Set before it closes (Cancel drops the new record). */
  | {
      kind: "copy";
      id: string;
      name: string;
      needed: number;
      free: number;
      sheet: boolean;
    };

/** UI-27~28a: the project's Training Sets, New Training Set and the made result. */
export default function TrainingSetsPage({
  session,
  dataset,
  creating,
  onCreating,
  engineReady,
  engineInstalling,
  engineDone,
  engineSize,
  onGetEngine,
  onViewComponents,
  onNeedEngine,
  onReviewImages,
  onOpenOriginal,
  onStartTraining,
  onOpenTraining,
}: Readonly<{
  session: string;
  dataset: Dataset;
  creating: boolean;
  onCreating: (v: boolean) => void;
  engineReady: boolean;
  engineInstalling: boolean;
  /** Engine bytes downloaded so far, "" when unknown. */
  engineDone: string;
  engineSize: string;
  /** Installs the engine; `then` runs once it is in. */
  onGetEngine: (then: () => void) => void;
  onViewComponents: () => void;
  onNeedEngine: () => void;
  /** Images with the Not Reviewed filter, at its first image (UI-27 ①). */
  onReviewImages: () => void;
  onOpenOriginal: (imageId: string) => void;
  onStartTraining: (setId: string) => void;
  onOpenTraining: () => void;
}>) {
  const { t, locale } = useI18n();
  const ts = t.trainingSets;
  const { sets, isLoading } = useTrainingSets(session, dataset.id);
  const defaults = useTrainingDefaults();
  const create = useCreateTrainingSet(session);
  const { classes } = useClasses(session, dataset.id);
  const files = useBuildFiles(session);
  // D9-01: building a set's files is a progress toast (no stop: the build has none here).
  const buildingSet = sets.find((s) => s.set.files === "building")?.set;
  const bp =
    buildingSet && files.progress?.setId === buildingSet.id
      ? files.progress
      : null;
  useProgressJob(
    "build",
    buildingSet
      ? {
          icon: "list-checks",
          title: `${t.notify.job.names.build} · ${buildingSet.name}`,
          pct: bp ? jobPct(bp.done, bp.total) : null,
          line: bp ? ts.stepTiles : ts.stepFiles,
        }
      : null,
  );
  const deleteFiles = useDeleteSetFiles(session);
  const deleteSet = useDeleteSet(session);
  const [detail, setDetail] = useState<string | null>(null);
  const [from, setFrom] = useState<TrainingSet | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  // H26: off each time the delete dialog opens.
  const [withRuns, setWithRuns] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** The set the Export sheet (UI-19) opens with. */
  const [exporting, setExporting] = useState<string | null>(null);
  /** Sets whose result was opened: their "new" chip goes. */
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [now] = useState(() => Date.now());
  const toast = useStore((s) => s.toast);
  const notify = useStore((s) => s.notify);
  const showError = (e: AppError) =>
    toast({ tone: "err", title: errorMessage(e, t.errors) });
  const fmt = (n: number) => n.toLocaleString(locale);

  const open = (id: string) => {
    setSeen((s) => new Set(s).add(id));
    setDetail(id);
  };
  const closeSheet = () => {
    create.reset();
    setFrom(null);
    onCreating(false);
  };

  const build = (id: string, name: string, allowCopy: boolean) => {
    files.build({ id, allowCopy }).then(
      (r) => {
        if (r.kind === "needsCopy") {
          setConfirm({
            kind: "copy",
            id,
            name,
            needed: r.needed,
            free: r.free,
            sheet: false,
          });
          return;
        }
        // In the app only: no OS notification for a set (UI-28 ⑥).
        notify(
          {
            tone: "ok",
            icon: "list-checks",
            title: ts.built,
            text: name,
            actions: [{ label: ts.open, primary: true, run: () => open(id) }],
          },
          { os: false },
        );
      },
      (e: AppError) => {
        if (e.code === "ENGINE_MISSING") {
          onNeedEngine();
          return;
        }
        notify(
          {
            tone: "err",
            icon: "list-checks",
            title: ts.buildFailed(name),
            text: errorMessage(e, t.errors),
          },
          { os: false },
        );
      },
    );
  };

  const buildAgain = (item: SetItem) => {
    if (buildNeedsEngine(item.set.tile) && !engineReady) {
      onNeedEngine();
      return;
    }
    build(item.set.id, item.set.name, false);
  };

  // Create: the copy question comes over the sheet; otherwise the sheet closes and the row builds.
  const onCreate = (n: NewTrainingSet) => {
    setChecking(true);
    create
      .create(n)
      .then(async (s) => {
        const ask = await checkTrainingSetCopy(s.id);
        if (ask?.kind === "needsCopy") {
          setConfirm({
            kind: "copy",
            id: s.id,
            name: s.name,
            needed: ask.needed,
            free: ask.free,
            sheet: true,
          });
          return;
        }
        closeSheet();
        build(s.id, s.name, false);
      })
      .catch(showError)
      .finally(() => setChecking(false));
  };

  const remove = (item: SetItem, runsToo: boolean) => {
    setDeleting(item.set.id);
    deleteSet(item.set.id, runsToo)
      .then(() => {
        if (detail === item.set.id) setDetail(null);
        toast({
          tone: "ok",
          title: ts.deleted,
          text: ts.deletedText(item.set.name, formatBytes(item.bytes)),
        });
      }, showError)
      .finally(() => setDeleting(null));
  };

  const duplicate = (set: TrainingSet) => {
    setFrom(set);
    onCreating(true);
  };

  const rowMenu = async (item: SetItem) => {
    const busy = item.set.files === "building";
    const menu = await Menu.new({
      items: [
        { id: "open", text: ts.open, action: () => open(item.set.id) },
        {
          id: "train",
          text: ts.startTraining,
          enabled: item.set.files === "ready",
          action: () => onStartTraining(item.set.id),
        },
        {
          id: "export",
          text: ts.export,
          enabled: !busy,
          action: () => setExporting(item.set.id),
        },
        {
          id: "dup",
          text: ts.duplicate,
          action: () => duplicate(item.set),
        },
        {
          id: "files",
          text: ts.deleteFiles,
          enabled: item.set.files === "ready" || item.set.files === "failed",
          action: () => setConfirm({ kind: "files", item }),
        },
        { item: "Separator" as const },
        {
          id: "set",
          text: ts.deleteSet,
          enabled: !busy,
          action: () => {
            setWithRuns(false);
            setConfirm({ kind: "set", item });
          },
        },
      ],
    });
    await menu.popup();
  };

  const created = (ms: number) => {
    const d = new Date(ms);
    return d.toDateString() === new Date().toDateString()
      ? ts.today(
          d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
        )
      : d.toLocaleDateString(locale, { month: "long", day: "numeric" });
  };

  // D8-02: no New when the empty body has the same button; off while the list loads.
  const head = (withNew = true) => (
    <PageHead>
      <h2>{ts.title}</h2>
      <PageHeadGrow />
      {withNew && (
        <Button
          variant="primary"
          icon="plus"
          disabled={isLoading || dataset.reviewedCount === 0}
          onClick={() => onCreating(true)}
        >
          {ts.newSet}
        </Button>
      )}
    </PageHead>
  );

  const current = detail ? sets.find((s) => s.set.id === detail) : undefined;
  const reviewed = dataset.reviewedCount;
  let body;
  if (current) {
    body = (
      <SetDetail
        key={current.set.id}
        session={session}
        item={current}
        classes={classes}
        progress={
          files.progress?.setId === current.set.id ? files.progress : null
        }
        onBack={() => setDetail(null)}
        onDuplicate={() => duplicate(current.set)}
        onStartTraining={() => onStartTraining(current.set.id)}
        onOpenTraining={onOpenTraining}
        onOpenOriginal={onOpenOriginal}
        onBuildAgain={() => buildAgain(current)}
        onExport={() => setExporting(current.set.id)}
      />
    );
  } else if (!isLoading && sets.length === 0) {
    body = (
      <>
        {head(reviewed === 0)}
        {reviewed === 0 ? (
          <EmptyState
            icon="list-checks"
            title={ts.noReviewedTitle}
            text={ts.noReviewedText}
            actions={
              <Button variant="primary" onClick={onReviewImages}>
                {ts.reviewImages}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon="list-checks"
            title={ts.emptyTitle}
            text={ts.emptyText}
            actions={
              <Button
                variant="primary"
                icon="plus"
                onClick={() => onCreating(true)}
              >
                {ts.newSet}
              </Button>
            }
          />
        )}
      </>
    );
  } else {
    body = (
      <>
        {head()}
        <div className={styles.pbody}>
          <table className={styles.tbl} aria-label={ts.title}>
            <thead>
              <tr>
                <th>{ts.cols.name}</th>
                <th>{ts.cols.classes}</th>
                <th className={styles.r}>{ts.cols.size}</th>
                <th className={styles.r}>train / val</th>
                <th className={`${styles.r} ${styles.wideOnly}`}>Background</th>
                <th className={styles.wideOnly}>{ts.cols.tile}</th>
                <th>{ts.cols.created}</th>
                <th className={styles.more} />
              </tr>
            </thead>
            <tbody>
              {isLoading &&
                [0, 1, 2].map((i) => (
                  <tr key={i}>
                    {[200, 90, 80, 90, 40, 70, 60].map((w, k) => (
                      <td key={k}>
                        <Skeleton width={w} />
                      </td>
                    ))}
                    <td />
                  </tr>
                ))}
              {sets.map((item) => {
                const { set } = item;
                const building = set.files === "building";
                const chips = setChips(item, now).filter(
                  (c) =>
                    c.kind !== "building" &&
                    c.kind !== "runs" &&
                    (c.kind !== "new" || !seen.has(set.id)),
                );
                const prog =
                  files.progress?.setId === set.id ? files.progress : null;
                const pct =
                  prog?.total && prog.done !== null
                    ? Math.floor((prog.done / prog.total) * 100)
                    : null;
                const names = set.classes.map((c) => c.name);
                return (
                  <tr
                    key={set.id}
                    // The whole row opens; its buttons (name, Build Again, ⋯) do their own job.
                    // Keyboard users reach the same through the name button.
                    onClick={(e) => {
                      // Text dragged to select it is not a click on the row.
                      if (window.getSelection()?.isCollapsed === false) return;
                      if (!(e.target as Element).closest("button"))
                        open(set.id);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      void rowMenu(item);
                    }}
                  >
                    <td>
                      <span className={styles.fl}>
                        <button
                          type="button"
                          className={styles.rowName}
                          onClick={() => open(set.id)}
                        >
                          {set.name}
                        </button>
                        {chips.map((c) =>
                          c.kind === "new" ? (
                            <Badge key="new" tone="accent">
                              {ts.chip.new}
                            </Badge>
                          ) : c.kind === "changed" ? (
                            <Badge key="changed" tone="warn">
                              {ts.chip.changed(c.labels)}
                            </Badge>
                          ) : c.kind === "missing" ? (
                            <Badge key="missing" tone="err">
                              {ts.chip.missing(c.count)}
                            </Badge>
                          ) : null,
                        )}
                        {set.files !== "ready" &&
                          !building &&
                          canBuild(item) && (
                            <Button
                              className={styles.small}
                              onClick={() => buildAgain(item)}
                            >
                              {ts.rebuild}
                            </Button>
                          )}
                      </span>
                    </td>
                    <td>
                      <span className={styles.fl} title={names.join(", ")}>
                        {set.classes.map((c) => {
                          const k = classes.find((x) => x.id === c.classId);
                          return (
                            <span
                              key={c.classId}
                              className={styles.dot}
                              style={k ? swatch(k.color) : undefined}
                            />
                          );
                        })}
                        {names.length > 2 ? names.length : names.join(", ")}
                      </span>
                    </td>
                    <td className={`${styles.r} ${styles.num}`}>
                      {building ? (
                        <span className={styles.fl}>
                          <span className={styles.rowBar}>
                            <ProgressBar
                              value={prog?.done ?? 0}
                              max={prog?.total ?? 0}
                              label={ts.chip.building}
                            />
                          </span>
                          {pct === null ? ts.chip.building : `${pct}%`}
                        </span>
                      ) : set.files === "failed" ? (
                        <span className={styles.muted}>{ts.filesFailed}</span>
                      ) : item.tiles !== null ? (
                        ts.tilesN(fmt(item.tiles))
                      ) : (
                        ts.imagesN(fmt(item.trainImages + item.valImages))
                      )}
                    </td>
                    <td className={`${styles.r} ${styles.num}`}>
                      {building
                        ? "— / —"
                        : `${fmt(item.trainImages)} / ${fmt(item.valImages)}`}
                    </td>
                    <td
                      className={`${styles.r} ${styles.num} ${styles.wideOnly}`}
                    >
                      {building ? "—" : fmt(item.background)}
                    </td>
                    <td className={`${styles.num} ${styles.wideOnly}`}>
                      {set.tile
                        ? ts.tileOverlapValue(
                            set.tile.size,
                            set.tile.size - set.tile.stride,
                          )
                        : "—"}
                    </td>
                    <td className={styles.muted}>{created(set.createdAt)}</td>
                    <td className={styles.r}>
                      {building || deleting === set.id ? (
                        <span className={styles.spin} aria-hidden="true" />
                      ) : (
                        <IconButton
                          icon="more"
                          label={ts.menu(set.name)}
                          onClick={() => void rowMenu(item)}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className={styles.chint}>{ts.listHint}</p>
        </div>
      </>
    );
  }

  return (
    <div className={styles.page}>
      {body}
      {creating && defaults && (
        <NewSetSheet
          session={session}
          dataset={dataset}
          classes={classes}
          defaults={defaults}
          from={from}
          pastSets={sets}
          pending={create.isPending || checking || confirm?.kind === "copy"}
          error={create.error}
          engineReady={engineReady}
          engineInstalling={engineInstalling}
          engineDone={engineDone}
          engineSize={engineSize}
          onCreate={onCreate}
          onGetEngine={onGetEngine}
          onViewComponents={onViewComponents}
          onClose={closeSheet}
        />
      )}
      {confirm?.kind === "files" && (
        <Dialog
          size="alert"
          warn="danger"
          title={ts.deleteFilesTitle(confirm.item.set.name)}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>{ts.cancel}</Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirm(null);
                  deleteFiles(confirm.item.set.id).catch(showError);
                }}
              >
                {ts.deleteFilesConfirm(formatBytes(confirm.item.bytes))}
              </Button>
            </>
          }
        >
          <DeleteConseq
            gone={[ts.deleteFilesGone(formatBytes(confirm.item.bytes))]}
            keep={[ts.deleteFilesKeep]}
          />
        </Dialog>
      )}
      {confirm?.kind === "set" && (
        <Dialog
          size="alert"
          warn="danger"
          title={ts.deleteSetTitle(confirm.item.set.name)}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>{ts.cancel}</Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirm(null);
                  remove(confirm.item, withRuns);
                }}
              >
                {ts.deleteSetButton}
              </Button>
            </>
          }
        >
          <DeleteConseq
            gone={[
              ts.deleteSetGone(formatBytes(confirm.item.bytes)),
              ...(withRuns ? [ts.deleteSetRunsGone(confirm.item.runs)] : []),
            ]}
            keep={[
              ts.deleteSetKeep,
              ...(confirm.item.runs > 0 && !withRuns
                ? [ts.deleteSetRunsKeep(confirm.item.runs)]
                : []),
            ]}
          />
          {confirm.item.runs > 0 && (
            <Checkbox
              label={ts.deleteSetWithRuns(confirm.item.runs)}
              checked={withRuns}
              onChange={(e) => setWithRuns(e.target.checked)}
            />
          )}
          <Caption>{t.dialog.cantUndo}</Caption>
        </Dialog>
      )}
      {confirm?.kind === "copy" && (
        <Dialog
          size="alert"
          title={ts.copyTitle}
          description={ts.copyText}
          warn={confirm.needed > confirm.free ? "warning" : undefined}
          onClose={() => {
            // Over the sheet, Cancel drops the record made for the question and goes back to it.
            if (confirm.sheet) deleteSet(confirm.id).catch(showError);
            setConfirm(null);
          }}
          footer={
            <>
              <Button
                onClick={() => {
                  if (confirm.sheet) deleteSet(confirm.id).catch(showError);
                  setConfirm(null);
                }}
              >
                {ts.cancel}
              </Button>
              <Button
                variant="primary"
                disabled={confirm.needed > confirm.free}
                onClick={() => {
                  setConfirm(null);
                  if (confirm.sheet) closeSheet();
                  build(confirm.id, confirm.name, true);
                }}
              >
                {ts.copyConfirm}
              </Button>
            </>
          }
        >
          <Conseq
            rows={[
              {
                icon: "hard-drive",
                text: ts.copyNeeded(formatBytes(confirm.needed)),
              },
              {
                icon: "database",
                text: ts.copyFree(formatBytes(confirm.free)),
              },
            ]}
          />
        </Dialog>
      )}
      {exporting && (
        <ExportSheet
          session={session}
          datasetId={dataset.id}
          classes={classes}
          reviewed={reviewed}
          selectedIds={[]}
          sets={sets}
          initialSetId={exporting}
          onClose={() => setExporting(null)}
        />
      )}
    </div>
  );
}
