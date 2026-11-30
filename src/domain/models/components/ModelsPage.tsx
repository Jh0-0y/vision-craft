import { useState } from "react";

import { Menu } from "@tauri-apps/api/menu";

import styles from "@/domain/models/components/Models.module.css";
import type { ComponentState } from "@/domain/components/apis/components.dto";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import ImportModel from "@/domain/model_import/components/ImportModel";
import { exportModel } from "@/domain/training/apis/run";
import type { Model, Run } from "@/domain/training/apis/run.dto";
import type { SetItem } from "@/domain/training/apis/training.dto";
import sets from "@/domain/training/components/TrainingSets.module.css";
import { openSettings } from "@/domain/settings/apis/settings";
import {
  useModelEdits,
  useModelName,
  useModelList,
  useRuns,
} from "@/domain/training/queries/run";
import type { AppError } from "@/shared/api/common.dto";
import Button, { IconButton } from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { DeleteConseq } from "@/shared/components/ui/DialogParts";
import { EmptyState, Note } from "@/shared/components/ui/Feedback";
import { TextInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import PageHead, {
  PageBack,
  PageHeadGrow,
} from "@/shared/components/ui/PageHead";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { myModels } from "@/utils/evaluate";
import { runNumbers, weightsOf } from "@/utils/trainingRun";

/** UI-53~56 Models: the list (my models, then the downloaded base models), one model, delete. */
export default function ModelsPage({
  session,
  sets: allSets,
  classes,
  weights,
  open,
  onOpen,
  onOpenRun,
  onAutolabel,
  onInference,
}: Readonly<{
  session: string;
  sets: SetItem[];
  classes: LabelClass[];
  /** Official weights (components of kind `weight`), catalog order. */
  weights: ComponentState[];
  /** Not used since D9b-04 (base models are got in Settings › Components). */
  gettingWeights: string[];
  onGetWeights: (name: string) => void;
  /** The model whose detail shows (UI-54), null for the list. */
  open: string | null;
  onOpen: (id: string | null) => void;
  onOpenRun: (runId: string) => void;
  onAutolabel: (m: Model) => void;
  onInference: (m: Model) => void;
}>) {
  const { t, locale } = useI18n();
  const mp = t.modelsPage;
  const toast = useStore((s) => s.toast);
  const {
    models: all,
    isLoading: modelsLoading,
    isError: readFailed,
    refetch,
  } = useModelList(session);
  const { runs, isLoading } = useRuns(session);
  const nameOf = useModelName(session);
  const { rename, remove } = useModelEdits(session);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Model | null>(null);
  const showError = (e: AppError) =>
    toast({ tone: "err", title: errorMessage(e, t.errors) });

  const mine = myModels(all);
  const numbers = runNumbers(runs);
  const runOf = (m: Model) => runs.find((r) => r.id === m.runId);
  const lastOf = (m: Model) =>
    m.runId
      ? all.find((x) => x.runId === m.runId && x.kind === "last")
      : undefined;
  // D9b-04: only the base models already downloaded; the rest are got in Components.
  const got = weights.filter((w) => w.installed === "yes");
  const more = weights.some((w) => w.installed !== "yes");
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { month: "short", day: "numeric" });
  const size = (b: number | null | undefined) =>
    b === null || b === undefined ? "—" : formatBytes(b);
  /** "학습 N (11월 20일)": the run a model came from (UI-54 From). */
  const runLink = (r: Run) => (
    <button
      type="button"
      className={styles.link}
      onClick={(e) => {
        e.stopPropagation();
        onOpenRun(r.id);
      }}
    >
      {t.runs.runName(numbers.get(r.id) ?? 0)}
    </button>
  );

  const model = open ? mine.find((m) => m.id === open) : undefined;
  const dialog = deleting && (
    <Dialog
      size="alert"
      warn="danger"
      title={mp.deleteTitle(nameOf(deleting))}
      onClose={() => setDeleting(null)}
      footer={
        <>
          <Button onClick={() => setDeleting(null)}>{mp.cancel}</Button>
          <Button
            variant="destructive"
            onClick={() => {
              const id = deleting.id;
              setDeleting(null);
              remove(id).then(() => onOpen(null), showError);
            }}
          >
            {mp.deleteConfirm}
          </Button>
        </>
      }
    >
      <DeleteConseq
        gone={[
          deleting.runId
            ? mp.deleteRunGone(
                size((deleting.bytes ?? 0) + (lastOf(deleting)?.bytes ?? 0)),
              )
            : mp.deleteImportedGone(
                deleting.originalName ?? "",
                size(deleting.bytes),
              ),
        ]}
        keep={deleting.runId ? [mp.deleteRunKeep] : []}
        note={t.dialog.cantUndo}
      />
    </Dialog>
  );

  if (model) {
    const name = nameOf(model);
    const run = runOf(model);
    const last = lastOf(model);
    const missing = model.bytes === null;
    const set = allSets.find((s) => s.set.id === model.setId);
    const base = run ? weightsOf(run.startWeights) : null;
    const baseName = !base
      ? "—"
      : base.kind === "pretrained"
        ? base.name
        : base.kind === "checkpoint"
          ? numbers.has(base.name)
            ? t.runs.runName(numbers.get(base.name) ?? 0)
            : "—"
          : (() => {
              const b = all.find((x) => x.id === base.name);
              return b ? nameOf(b) : "—";
            })();
    const taken = (n: string) =>
      all.some((x) => x.id !== model.id && nameOf(x) === n) ||
      weights.some((w) => w.name === n);
    const save = (value: string) => {
      setEditing(null);
      const v = value.trim();
      // UI-54: an empty or used name quietly goes back (app.js mRenApply).
      if (!v || v === name || taken(v)) return;
      rename({ id: model.id, name: v }).catch(showError);
    };
    const files = (
      model.runId
        ? [
            { m: model, file: "best.pt" },
            ...(last ? [{ m: last, file: "last.pt" }] : []),
          ]
        : [{ m: model, file: model.originalName ?? "model.pt" }]
    ).filter((f) => f.m.bytes !== null);
    const exportMenu = async () => {
      const menu = await Menu.new({
        items: files.map((f) => ({
          id: f.m.id,
          text: `${f.file} · ${size(f.m.bytes)}`,
          action: () => {
            const stem = name.replace(/\.pt$/i, "");
            const fileName = model.runId ? `${stem}-${f.file}` : `${stem}.pt`;
            exportModel({ id: f.m.id, fileName }).catch(showError);
          },
        })),
      });
      await menu.popup();
    };
    const known = (n: string) =>
      classes.find((c) => c.name.toLowerCase() === n.toLowerCase());

    return (
      <div className={sets.page}>
        <PageHead>
          <PageBack onClick={() => onOpen(null)}>{mp.back}</PageBack>
          {editing === model.id ? (
            <TextInput
              className={styles.nameInput}
              aria-label={mp.nameLabel}
              defaultValue={name}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => save(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(null);
                }
              }}
            />
          ) : (
            <h2 className={styles.title}>{name}</h2>
          )}
          <IconButton
            icon="edit"
            label={mp.rename}
            title={mp.rename}
            onClick={() => setEditing(model.id)}
          />
          <PageHeadGrow />
          <Button
            icon="download"
            aria-haspopup="menu"
            disabled={missing || files.length === 0}
            onClick={() => void exportMenu()}
          >
            {mp.exportBtn} ▾
          </Button>
          <Button icon="trash" onClick={() => setDeleting(model)}>
            {mp.deleteBtn}
          </Button>
          <Button
            icon="sparkles"
            disabled={missing}
            onClick={() => onAutolabel(model)}
          >
            {t.runs.autolabelWith}
          </Button>
          <Button
            variant="primary"
            icon="scan-eye"
            disabled={missing}
            onClick={() => onInference(model)}
          >
            {mp.useInference}
          </Button>
        </PageHead>
        <div className={sets.pbody}>
          {missing && (
            <Note
              tone="danger"
              actions={
                <Button onClick={() => setDeleting(model)}>
                  {mp.deleteBtn}
                </Button>
              }
            >
              {mp.missing}
            </Note>
          )}
          <dl className={styles.info}>
            <dt>{mp.from}</dt>
            <dd>
              {run ? (
                <>
                  {mp.training} {runLink(run)}{" "}
                  <span className={sets.muted}>({day(run.createdAt)})</span>
                </>
              ) : (
                mp.imported
              )}
            </dd>
            <dt>{mp.base}</dt>
            <dd className={styles.mono}>{baseName}</dd>
            <dt>Trained Size</dt>
            <dd>
              <b className={styles.num}>{model.imgsz}px</b>{" "}
              <span className={sets.muted}>{mp.trainedNote}</span>
            </dd>
            <dt>{t.modelsPage.cols.classes}</dt>
            <dd className={styles.classes}>
              {model.classes.map((c) => {
                const k = known(c);
                return (
                  <span key={c} className={styles.cls}>
                    {k && (
                      <span className={styles.dot} style={swatch(k.color)} />
                    )}
                    {c}
                  </span>
                );
              })}
            </dd>
            <dt>mAP50-95</dt>
            <dd>
              {run?.bestMap !== null && run?.bestMap !== undefined ? (
                <>
                  <b className={styles.num}>{run.bestMap.toFixed(3)}</b>{" "}
                  {set && (
                    <span className={sets.muted}>
                      {mp.valCount(set.valImages)}
                    </span>
                  )}
                </>
              ) : (
                <span className={sets.muted}>—</span>
              )}
            </dd>
            <dt>{mp.files}</dt>
            <dd className={styles.num}>
              {model.runId
                ? `best.pt ${size(model.bytes)}${last ? ` · last.pt ${size(last.bytes)}` : ""}`
                : `${model.originalName ?? ""} ${size(model.bytes)}`}
            </dd>
          </dl>
          <p className={`${sets.muted} ${styles.under}`}>{mp.renameNote}</p>
        </div>
        {dialog}
      </div>
    );
  }

  const cols = 5;
  const loading = modelsLoading || isLoading;
  const toComponents = () => void openSettings("weights");
  const head = (button: boolean) => (
    <PageHead>
      <h2>{t.shell.items.models}</h2>
      <PageHeadGrow />
      {button && <ImportModel session={session} />}
    </PageHead>
  );
  const groupRow = (title: string) => (
    <tr>
      <th scope="rowgroup" colSpan={cols}>
        {title}
      </th>
    </tr>
  );

  if (readFailed) {
    return (
      <div className={sets.page}>
        {head(true)}
        <div className={sets.pbody}>
          <Note
            tone="danger"
            actions={
              <Button icon="refresh" onClick={() => void refetch()}>
                {t.install.retry}
              </Button>
            }
          >
            {mp.readFailed}
          </Note>
        </div>
      </div>
    );
  }

  // D9b-04: nothing at all is an empty screen; the header's import button moves into it (D8-02).
  if (!loading && mine.length === 0 && got.length === 0) {
    return (
      <div className={sets.page}>
        {head(false)}
        <EmptyState
          icon="layers"
          title={mp.emptyTitle}
          text={mp.emptyText}
          actions={
            <>
              <Button variant="primary" icon="download" onClick={toComponents}>
                {mp.emptyGet}
              </Button>
              <ImportModel session={session} />
            </>
          }
        />
      </div>
    );
  }

  return (
    <div className={sets.page}>
      {head(true)}
      <div className={sets.pbody}>
        <div>
          <table
            className={`${sets.tbl} ${styles.tbl}`}
            aria-label={t.shell.items.models}
          >
            <thead>
              <tr>
                <th>{mp.cols.model}</th>
                <th>{mp.cols.from}</th>
                <th className={sets.r}>{mp.cols.classes}</th>
                <th className={sets.r}>mAP50-95</th>
                <th className={sets.r}>{mp.cols.size}</th>
              </tr>
            </thead>
            <tbody>
              {groupRow(mp.mine)}
              {loading &&
                [120, 96, 140].map((w) => (
                  <tr key={w} aria-hidden="true">
                    <td>
                      <span className={styles.sk} style={{ width: w }} />
                    </td>
                    <td>
                      <span className={styles.sk} style={{ width: 60 }} />
                    </td>
                    <td />
                    <td />
                    <td />
                  </tr>
                ))}
              {!loading && mine.length === 0 && (
                <>
                  <tr>
                    <td colSpan={cols} className={sets.muted}>
                      {mp.mineEmpty}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={cols}>
                      <ImportModel session={session} variant="plain" />
                    </td>
                  </tr>
                </>
              )}
              {!loading &&
                mine.map((m) => {
                  const run = runOf(m);
                  return (
                    <tr
                      key={m.id}
                      className={styles.row}
                      tabIndex={0}
                      onClick={() => onOpen(m.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && e.target === e.currentTarget)
                          onOpen(m.id);
                      }}
                    >
                      <td>
                        <span className={styles.name}>
                          <Icon name="layers" size="sm" />
                          <b>{nameOf(m)}</b>
                        </span>
                      </td>
                      <td>
                        {run ? (
                          <>
                            {mp.training} {runLink(run)}
                          </>
                        ) : (
                          mp.imported
                        )}
                      </td>
                      <td className={`${sets.r} ${styles.num}`}>
                        {m.classes.length}
                      </td>
                      <td className={`${sets.r} ${styles.num}`}>
                        {run?.bestMap?.toFixed(3) ?? (
                          <span className={sets.muted}>—</span>
                        )}
                      </td>
                      <td className={`${sets.r} ${styles.num}`}>
                        {size(m.bytes)}
                      </td>
                    </tr>
                  );
                })}
              {!loading && groupRow(mp.baseGroup)}
              {!loading && got.length === 0 && (
                <tr>
                  <td colSpan={cols} className={sets.muted}>
                    {mp.noBase}
                  </td>
                </tr>
              )}
              {!loading &&
                got.map((w) => (
                  <tr key={w.name}>
                    <td>
                      <span className={styles.name}>
                        <Icon name="layers" size="sm" />
                        <b>{w.name}</b>
                      </span>
                    </td>
                    <td>{mp.official}</td>
                    <td className={`${sets.r} ${styles.num}`}>80</td>
                    <td className={`${sets.r} ${sets.muted}`}>—</td>
                    <td className={`${sets.r} ${styles.num}`}>
                      {size(w.bytes)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          {!loading && more && (
            <div className={styles.more}>
              <Icon name="download" size="sm" />
              <span>{mp.more}</span>
              <Button variant="plain" icon="arrow-right" onClick={toComponents}>
                {mp.openComponents}
              </Button>
            </div>
          )}
        </div>
      </div>
      {dialog}
    </div>
  );
}
