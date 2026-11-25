import { useState } from "react";

import BuildView from "@/domain/training/components/BuildView";
import NewSetSheet from "@/domain/training/components/NewSetSheet";
import SetDetail from "@/domain/training/components/SetDetail";
import styles from "@/domain/training/components/TrainingSets.module.css";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import type {
  NewTrainingSet,
  SetItem,
} from "@/domain/training/apis/training.dto";
import { useClasses } from "@/domain/labeling/queries/labeling";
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
import Dialog from "@/shared/components/ui/Dialog";
import { EmptyState } from "@/shared/components/ui/Feedback";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { buildNeedsEngine, canBuild, setChips } from "@/utils/trainingSet";

import { Menu } from "@tauri-apps/api/menu";

type View =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "build"; id: string; error: string | null };

type Confirm =
  | { kind: "files" | "set"; item: SetItem }
  | { kind: "copy"; id: string; needed: number; free: number };

/** F4 training data (S08–S10) of one dataset. */
export default function TrainingSetsPage({
  session,
  dataset,
  creating,
  onCreating,
  engineReady,
  onNeedEngine,
  onOpenImages,
}: Readonly<{
  session: string;
  dataset: Dataset;
  creating: boolean;
  onCreating: (v: boolean) => void;
  engineReady: boolean;
  onNeedEngine: () => void;
  onOpenImages: () => void;
}>) {
  const { t, locale } = useI18n();
  const ts = t.trainingSets;
  const { sets } = useTrainingSets(session, dataset.id);
  const defaults = useTrainingDefaults();
  const create = useCreateTrainingSet(session);
  const classIds = useClasses(session, dataset.id).classes.map((c) => c.id);
  const files = useBuildFiles(session);
  const deleteFiles = useDeleteSetFiles(session);
  const deleteSet = useDeleteSet(session);
  const [view, setView] = useState<View>({ kind: "list" });
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  // "Just made" is judged against when the page opened.
  const [now] = useState(() => Date.now());
  const toast = useStore((s) => s.toast);
  const showError = (e: AppError) =>
    toast({ tone: "err", title: errorMessage(e, t.errors) });

  const build = (item: SetItem | { id: string }, allowCopy = false) => {
    const id = "set" in item ? item.set.id : item.id;
    const tile = sets.find((s) => s.set.id === id)?.set.tile ?? null;
    if (buildNeedsEngine(tile) && !engineReady) {
      onNeedEngine();
      return;
    }
    setView({ kind: "build", id, error: null });
    files.build({ id, allowCopy }).then(
      (r) => {
        if (r.kind === "needsCopy") {
          setView({ kind: "list" });
          setConfirm({ kind: "copy", id, needed: r.needed, free: r.free });
        } else {
          setView({ kind: "detail", id });
        }
      },
      (e: AppError) => {
        if (e.code === "ENGINE_MISSING") {
          setView({ kind: "list" });
          onNeedEngine();
        } else {
          setView({ kind: "build", id, error: errorMessage(e, t.errors) });
        }
      },
    );
  };

  const onCreate = (n: NewTrainingSet) => {
    create.create(n).then(
      (s) => {
        onCreating(false);
        create.reset();
        build({ id: s.id });
      },
      () => {},
    );
  };

  const rowMenu = async (item: SetItem) => {
    const busy = item.set.files === "building";
    const menu = await Menu.new({
      items: [
        {
          id: "open",
          text: ts.open,
          action: () => setView({ kind: "detail", id: item.set.id }),
        },
        {
          id: "files",
          text: ts.deleteFiles,
          enabled: item.set.files === "ready" || item.set.files === "failed",
          action: () => setConfirm({ kind: "files", item }),
        },
        {
          id: "set",
          text: ts.deleteSet,
          enabled: !busy && item.runs === 0,
          action: () => setConfirm({ kind: "set", item }),
        },
      ],
    });
    await menu.popup();
  };

  const current =
    view.kind !== "list" ? sets.find((s) => s.set.id === view.id) : undefined;
  let body;
  if (view.kind === "build" && current) {
    body = (
      <BuildView
        name={current.set.name}
        train={current.trainImages}
        val={current.valImages}
        tiled={current.set.tile !== null}
        progress={
          files.progress?.setId === current.set.id ? files.progress : null
        }
        error={view.error}
        onStop={files.stop}
        onList={() => setView({ kind: "list" })}
        onRetry={() => build(current)}
      />
    );
  } else if (view.kind === "detail" && current) {
    body = (
      <SetDetail
        session={session}
        item={current}
        onBack={() => setView({ kind: "list" })}
        onFix={onOpenImages}
      />
    );
  } else if (sets.length === 0) {
    body = (
      <EmptyState
        icon="layers"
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
    );
  } else {
    const total = sets.reduce(
      (n, s) => n + (s.set.files === "ready" ? s.bytes : 0),
      0,
    );
    body = (
      <>
        <div className={styles.phead}>
          <h2>{ts.title}</h2>
          <span className={`${styles.sub} ${styles.num}`}>
            {ts.count(sets.length, formatBytes(total))}
          </span>
          <span className={styles.sp} />
          <Button
            variant="primary"
            icon="plus"
            onClick={() => onCreating(true)}
          >
            {ts.newSet}
          </Button>
        </div>
        <div className={styles.pbody}>
          <table className={styles.tbl} aria-label={ts.title}>
            <thead>
              <tr>
                <th>{ts.cols.name}</th>
                <th className={styles.r}>{ts.cols.images}</th>
                <th className={styles.r}>{ts.cols.split}</th>
                <th className={styles.wideOnly}>{ts.cols.tiles}</th>
                <th>{ts.cols.files}</th>
                <th>{ts.cols.state}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sets.map((item) => {
                const { set } = item;
                return (
                  <tr
                    key={set.id}
                    onDoubleClick={() =>
                      setView({ kind: "detail", id: set.id })
                    }
                  >
                    <td>
                      <button
                        type="button"
                        className={styles.rowName}
                        onClick={() => setView({ kind: "detail", id: set.id })}
                      >
                        {set.name}
                      </button>
                    </td>
                    <td className={`${styles.r} ${styles.num}`}>
                      {(item.trainImages + item.valImages).toLocaleString(
                        locale,
                      )}
                    </td>
                    <td className={`${styles.r} ${styles.num}`}>
                      {item.trainImages.toLocaleString(locale)} /{" "}
                      {item.valImages.toLocaleString(locale)}
                    </td>
                    <td className={`${styles.num} ${styles.wideOnly}`}>
                      {set.tile
                        ? ts.tileValue(set.tile.size, set.tile.stride)
                        : ts.none}
                    </td>
                    <td>
                      {set.files === "ready" ? (
                        <span className={styles.num}>
                          {formatBytes(item.bytes)}
                        </span>
                      ) : set.files === "building" ? null : (
                        <>
                          <span className={styles.muted}>
                            {set.files === "deleted"
                              ? ts.filesDeleted
                              : ts.filesFailed}
                          </span>
                          {canBuild(item) && (
                            <>
                              {" · "}
                              <button
                                type="button"
                                className={styles.linkb}
                                onClick={() => build(item)}
                              >
                                {ts.rebuild}
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </td>
                    <td>
                      <div className={styles.chips}>
                        {setChips(item, now).map((c) => (
                          <span
                            key={c.kind}
                            className={`${styles.chip} ${
                              c.kind === "new"
                                ? styles.ok
                                : c.kind === "changed" || c.kind === "building"
                                  ? styles.info
                                  : c.kind === "failed" || c.kind === "missing"
                                    ? styles.warn
                                    : ""
                            }`}
                          >
                            {c.kind === "changed"
                              ? ts.chip.changed(c.labels)
                              : c.kind === "runs"
                                ? ts.chip.runs(c.count)
                                : c.kind === "missing"
                                  ? ts.chip.missing(c.count)
                                  : ts.chip[c.kind]}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className={styles.r}>
                      <IconButton
                        icon="more"
                        label={ts.menu(set.name)}
                        onClick={() => void rowMenu(item)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className={styles.foot}>
            <span>{ts.foot1}</span>
            <span>{ts.foot2}</span>
          </p>
        </div>
      </>
    );
  }

  return (
    <div className={styles.page}>
      {body}
      {creating && defaults && (
        <NewSetSheet
          dataset={dataset}
          classIds={classIds}
          defaults={defaults}
          suggestedName={`${dataset.name}-v${sets.length + 1}`}
          pending={create.isPending}
          error={create.error}
          onCreate={onCreate}
          onClose={() => {
            create.reset();
            onCreating(false);
          }}
        />
      )}
      {confirm?.kind === "files" && (
        <Dialog
          kind="alert"
          title={ts.deleteFilesTitle(confirm.item.set.name)}
          description={ts.deleteFilesText(formatBytes(confirm.item.bytes))}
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
        />
      )}
      {confirm?.kind === "set" && (
        <Dialog
          kind="alert"
          title={ts.deleteSetTitle(confirm.item.set.name)}
          description={ts.deleteSetText}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>{ts.cancel}</Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirm(null);
                  deleteSet(confirm.item.set.id).catch(showError);
                }}
              >
                {ts.deleteSetConfirm}
              </Button>
            </>
          }
        />
      )}
      {confirm?.kind === "copy" && (
        <Dialog
          kind="alert"
          title={ts.copyTitle}
          description={ts.copyText(
            formatBytes(confirm.needed),
            formatBytes(confirm.free),
          )}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>{ts.cancel}</Button>
              <Button
                variant="primary"
                disabled={confirm.needed > confirm.free}
                onClick={() => {
                  setConfirm(null);
                  build({ id: confirm.id }, true);
                }}
              >
                {ts.copyConfirm}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
