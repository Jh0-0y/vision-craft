import { useState } from "react";

import RunCharts from "@/domain/training/components/RunCharts";
import StartSheet from "@/domain/training/components/StartSheet";
import styles from "@/domain/training/components/Training.module.css";
import sets from "@/domain/training/components/TrainingSets.module.css";
import { useComponents } from "@/domain/components/queries/components";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import ImportModel, {
  classLine,
} from "@/domain/model_import/components/ImportModel";
import ScoresPanel from "@/domain/validation/components/ScoresPanel";
import type { useValidation } from "@/domain/validation/queries/validation";
import type {
  Model,
  NewRun,
  Run,
  RunProgress,
  RunWarning,
} from "@/domain/training/apis/run.dto";
import {
  stopTraining,
  useModels,
  useResumeTraining,
  useRunEpochs,
  useRuns,
  useStartTraining,
} from "@/domain/training/queries/run";
import {
  useTrainingDefaults,
  useTrainingSets,
} from "@/domain/training/queries/training";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import Icon from "@/shared/components/ui/Icon";
import { EmptyState, Note, Toast } from "@/shared/components/ui/Feedback";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";
import {
  RUN_CHIP,
  type BusyJob,
  bestEpoch,
  failKey,
  lendsWeights,
  minutes,
  progressOf,
  resumeFrom,
  runBanner,
  weightsOf,
} from "@/utils/trainingRun";

const CHIP_CLASS = {
  info: sets.info,
  neutral: "",
  warn: sets.warn,
  danger: sets.danger,
};

/** F5 training of one dataset: history (S13), start (S11), progress (S12), failure (S12b). */
export default function TrainingPage({
  session,
  dataset,
  progress,
  device,
  engineReady,
  starting,
  onStarting,
  onNeedEngine,
  onOpenSets,
  onOpenInference,
  validation,
  busy,
}: Readonly<{
  session: string;
  dataset: Dataset;
  progress: RunProgress | null;
  device: string;
  engineReady: boolean;
  starting: boolean;
  onStarting: (v: boolean) => void;
  onNeedEngine: () => void;
  onOpenSets: () => void;
  onOpenInference: (modelId: string) => void;
  validation: ReturnType<typeof useValidation>;
  busy: BusyJob | null;
}>) {
  const { t, locale } = useI18n();
  const tr = t.training;
  const { sets: mine, all } = useTrainingSets(session, dataset.id);
  const { runs: allRuns } = useRuns(session);
  const models = useModels(session);
  const { components } = useComponents();
  const defaults = useTrainingDefaults();
  const start = useStartTraining(session);
  const resume = useResumeTraining(session);
  const imported = models.filter((m) => m.source === "imported");
  const runs = allRuns.filter((r) => mine.some((s) => s.set.id === r.setId));
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "scores" | "graphs">("overview");
  const [from, setFrom] = useState<Partial<NewRun>>({});
  const [watched, setWatched] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<RunWarning[]>([]);
  const [askStop, setAskStop] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const running = runs.find((r) => r.state === "running");
  // Any job (another dataset's training, tiles, a validation, an inference) holds the one worker.
  const jobBusy = busy !== null;
  const failed = !running
    ? runs.find((r) => r.id === watched && r.state === "failed")
    : undefined;
  // Imported models sit in the history list among the runs, newest first (S13-imp).
  const entries = [
    ...runs.map((x) => ({ id: x.id, at: x.createdAt, run: x, model: null })),
    ...imported.map((m) => ({
      id: m.id,
      at: m.createdAt,
      run: null,
      model: m,
    })),
  ].sort((a, b) => b.at - a.at);
  const pickedImport = !running
    ? imported.find((m) => m.id === selected)
    : undefined;
  const current =
    running ??
    runs.find((r) => r.id === selected) ??
    (pickedImport ? undefined : (entries[0]?.run ?? undefined));
  const shownImport =
    pickedImport ?? (!current && !running ? entries[0]?.model : undefined);
  const epochs = useRunEpochs(session, current?.id);
  const setOf = (r: Run) => all.find((s) => s.set.id === r.setId)?.set;
  const when = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const checkpointLabel = (runId: string) => {
    const src = allRuns.find((x) => x.id === runId);
    return tr.fromCheckpoint(
      when(src?.createdAt ?? 0),
      (src && setOf(src)?.name) ?? "",
      src?.checkpointEpoch ?? 0,
    );
  };
  const weightsLabel = (r: Run) => {
    const w = weightsOf(r.startWeights);
    return w.kind === "pretrained"
      ? w.name
      : w.kind === "checkpoint"
        ? checkpointLabel(w.name)
        : tr.myModel(
            when(models.find((m) => m.id === w.name)?.createdAt ?? 0),
            models.find((m) => m.id === w.name)?.kind ?? "",
          );
  };

  const openSheet = (f: Partial<NewRun>) => {
    if (!engineReady) {
      onNeedEngine();
      return;
    }
    setFrom(f);
    start.reset();
    onStarting(true);
  };
  const again = (r: Run): Partial<NewRun> => {
    const w = weightsOf(r.startWeights);
    return {
      setId: r.setId,
      weights:
        w.kind === "pretrained"
          ? { kind: "pretrained", file: `${w.name}.pt` }
          : w.kind === "model"
            ? { kind: "model", id: w.name }
            : { kind: "checkpoint", runId: w.name },
      epochs: r.epochs,
      imgsz: r.imgsz,
      batch: r.batch,
      seed: r.seed,
    };
  };
  const onStart = (n: NewRun) => {
    start.start(n).then(
      (s) => {
        onStarting(false);
        setWarnings(s.warnings);
        setWatched(s.run.id);
        setSelected(s.run.id);
      },
      () => {},
    );
  };
  const onResume = (r: Run) => {
    resume.resume(r.id).then(
      () => {
        setWarnings([]);
        setWatched(r.id);
      },
      (e: AppError) => setToast(errorMessage(e, t.errors)),
    );
  };

  const sheet = starting && defaults && (
    <StartSheet
      readySets={mine.filter((s) => s.set.files === "ready")}
      allSets={all}
      runs={allRuns}
      models={models}
      weights={components.filter((c) => c.kind === "weight")}
      defaults={defaults}
      device={device}
      from={from}
      pending={start.isPending}
      error={start.error}
      onStart={onStart}
      onClose={() => onStarting(false)}
    />
  );

  let body;
  if (running) {
    const { share, left } = progressOf(progress, running.epochs);
    const epoch = progress?.epoch ?? (running.checkpointEpoch ?? 0) + 1;
    const last = epochs.at(-1);
    body = (
      <>
        <div className={sets.phead}>
          <h2>{tr.running}</h2>
          <span className={sets.sub}>
            {setOf(running)?.name} · {weightsLabel(running)} · {running.device}
          </span>
          <span className={sets.sp} />
          <Button variant="danger" icon="stop" onClick={() => setAskStop(true)}>
            {tr.stop}
          </Button>
        </div>
        <div className={styles.body}>
          <div
            className={styles.prog}
            role="progressbar"
            aria-label={tr.running}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            <b>{progress ? tr.epochOf(epoch, running.epochs) : tr.starting}</b>
            <div className={styles.track}>
              <i style={{ width: `${share * 100}%` }} />
            </div>
            {left !== null && <span>{tr.left(minutes(left))}</span>}
          </div>
          {warnings.map((w) => (
            <Note key={w.kind} tone="warning">
              {w.kind === "valMixed"
                ? tr.warnValMixed(w.images)
                : tr.warnImgsz(w.imgsz, w.tile)}
            </Note>
          ))}
          <RunCharts epochs={epochs} total={running.epochs} />
          <div className={styles.lastv}>
            {last && (
              <>
                <span>{tr.lastEpoch(last.epoch)}</span>
                {["mAP50", "mAP50-95"].map(
                  (k) =>
                    last.metrics[k] !== undefined && (
                      <span key={k}>
                        {k} <b>{last.metrics[k].toFixed(3)}</b>
                      </span>
                    ),
                )}
              </>
            )}
            <span>{tr.keepsRunning}</span>
          </div>
        </div>
        {askStop && (
          <Dialog
            kind="alert"
            title={tr.stopTitle}
            description={
              running.checkpointEpoch !== null
                ? tr.stopWithCheckpoint(epoch, running.checkpointEpoch + 1)
                : tr.stopNoCheckpoint
            }
            onClose={() => setAskStop(false)}
            footer={
              <>
                <Button onClick={() => setAskStop(false)}>
                  {tr.keepTraining}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setAskStop(false);
                    void stopTraining();
                  }}
                >
                  {tr.stopConfirm}
                </Button>
              </>
            }
          />
        )}
      </>
    );
  } else if (failed) {
    const kept = failed.checkpointEpoch;
    body = (
      <div className={sets.making}>
        <div className={sets.makingCol}>
          <h3>
            {failed.epochsDone > 0 || kept
              ? tr.failedAt((kept ?? failed.epochsDone) + 1)
              : tr.failedBefore}
          </h3>
          <div className={styles.errbox} role="alert">
            {tr.fail[failKey(failed.failCode)]}
          </div>
          {kept && <span className={styles.foot}>{tr.failKept(kept)}</span>}
          <div className={styles.acts}>
            <Button
              onClick={() => {
                setSelected(failed.id);
                setWatched(null);
              }}
            >
              {tr.viewRecord}
            </Button>
            <Button variant="primary" onClick={() => openSheet(again(failed))}>
              {tr.restartWith}
            </Button>
          </div>
        </div>
      </div>
    );
  } else if (!current && !shownImport) {
    const none = !mine.some((s) => s.set.files === "ready");
    body = (
      <EmptyState
        icon="chart-line"
        title={tr.emptyTitle}
        text={none ? tr.noSets : tr.emptyText}
        actions={
          <>
            {/* The first import needs no history (the header is not shown yet). */}
            <ImportModel
              session={session}
              disabled={jobBusy}
              onImported={(m) => setSelected(m.id)}
            />
            {none ? (
              <Button variant="primary" onClick={onOpenSets}>
                {t.trainingSets.tabs.sets}
              </Button>
            ) : (
              <Button
                variant="primary"
                icon="play"
                onClick={() => openSheet({})}
              >
                {tr.start}
              </Button>
            )}
          </>
        }
      />
    );
  } else {
    const runDetail = (r: Run) => {
      const best = bestEpoch(epochs);
      const from = resumeFrom(r);
      const banner = runBanner(r);
      const set = setOf(r);
      const took =
        r.endedAt !== null ? minutes((r.endedAt - r.createdAt) / 1000) : null;
      const bestModel = models.find(
        (m) => m.runId === r.id && m.kind === "best",
      );
      return (
        <div className={styles.det}>
          <Segmented
            label={tr.title}
            value={tab}
            options={[
              { value: "overview", label: tr.tabs.overview },
              { value: "scores", label: tr.tabs.scores },
              { value: "graphs", label: tr.tabs.graphs },
            ]}
            onChange={setTab}
          />
          {banner && (
            <div className={`${sets.banner} ${styles.banner2}`} role="status">
              <Icon name="alert-triangle" size="sm" />
              <div>
                <b>{banner === "cut" ? tr.banner.cut : tr.banner.cannot}</b>
                <span>
                  {banner === "cut"
                    ? tr.banner.cutText(from ?? 0)
                    : tr.banner[banner]}
                </span>
              </div>
            </div>
          )}
          {r.state === "no_model" && (
            <span className={styles.noModel}>
              <Icon name="info" size="sm" />
              {tr.noModel}
            </span>
          )}
          {tab === "overview" && (
            <>
              {best && (
                <div className={styles.stats}>
                  <div className={styles.stat}>
                    <span>{tr.mapVal}</span>
                    <b>{best.metrics["mAP50"]?.toFixed(3)}</b>
                  </div>
                  <div className={styles.stat}>
                    <span>{tr.map95Val}</span>
                    <b>{best.metrics["mAP50-95"]?.toFixed(3) ?? "–"}</b>
                  </div>
                  {took !== null && (
                    <div className={styles.stat}>
                      <span>{tr.took}</span>
                      <b>{tr.tookValue(took)}</b>
                    </div>
                  )}
                </div>
              )}
              <div className={sets.card}>
                <h3>{tr.record}</h3>
                <dl>
                  <dt>{tr.recSet}</dt>
                  <dd className={sets.num}>
                    {set
                      ? `${set.name}${set.tile ? ` · ${t.trainingSets.tileValue(set.tile.size, set.tile.stride)}` : ""}`
                      : tr.deletedSet}
                  </dd>
                  <dt>{tr.recModel}</dt>
                  <dd className={sets.num}>
                    {tr.recModelValue(
                      r.epochs,
                      r.imgsz,
                      r.batch === -1 ? tr.batchAuto : String(r.batch),
                    )}
                  </dd>
                  <dt>{tr.recWeights}</dt>
                  <dd className={sets.num}>{weightsLabel(r)}</dd>
                  <dt>{tr.recSeed}</dt>
                  <dd className={sets.num}>{r.seed}</dd>
                  <dt>{tr.recDevice}</dt>
                  <dd className={sets.num}>{r.device}</dd>
                  <dt>{tr.recEngine}</dt>
                  <dd className={sets.num}>
                    ultralytics {r.ultralytics ?? "–"}
                  </dd>
                  <dt>{tr.recFiles}</dt>
                  <dd className={sets.num}>
                    {r.state === "done"
                      ? "best.pt · last.pt"
                      : r.checkpointEpoch !== null
                        ? `checkpoint.pt (${tr.lastEpoch(r.checkpointEpoch)})`
                        : tr.recFilesNone}
                  </dd>
                </dl>
              </div>
            </>
          )}
          {tab === "scores" && (
            <>
              {bestModel ? (
                <ScoresPanel
                  key={bestModel.id}
                  session={session}
                  model={bestModel}
                  sets={all.filter((x) => x.set.id === r.setId)}
                  fixedSetId={r.setId}
                  validation={validation}
                  jobBusy={jobBusy}
                />
              ) : (
                <span className={styles.foot}>{t.scores.noModel}</span>
              )}

              {best ? (
                <table className={sets.tbl}>
                  <caption className={styles.foot}>
                    {tr.scoresAt(best.epoch)}
                  </caption>
                  <thead>
                    <tr>
                      <th>{tr.metric}</th>
                      <th className={sets.r}>{tr.value}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(best.metrics).map(([k, v]) => (
                      <tr key={k}>
                        <td>{k}</td>
                        <td className={`${sets.r} ${sets.num}`}>
                          {v.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <span className={styles.foot}>{tr.scoresNone}</span>
              )}
            </>
          )}
          {tab === "graphs" && <RunCharts epochs={epochs} total={r.epochs} />}
          <div className={styles.acts}>
            {from !== null && (
              <Button
                icon="play"
                disabled={resume.isPending || jobBusy}
                onClick={() => onResume(r)}
              >
                {tr.resume(from)}
              </Button>
            )}
            {lendsWeights(r) && (
              <Button
                icon="weight"
                onClick={() =>
                  openSheet({
                    ...again(r),
                    weights: { kind: "checkpoint", runId: r.id },
                  })
                }
              >
                {tr.newFromWeights}
              </Button>
            )}
            <Button onClick={() => openSheet(again(r))}>{tr.again}</Button>
            {bestModel && r.state === "done" && (
              <Button
                icon="scan-eye"
                onClick={() => onOpenInference(bestModel.id)}
              >
                {t.models.toInference}
              </Button>
            )}
          </div>
        </div>
      );
    };
    const importDetail = (m: Model) => (
      <div className={styles.det}>
        <div className={styles.stats}>
          <div className={styles.stat}>
            <span>{t.models.importedDetail}</span>
            <b className={styles.name} title={m.originalName ?? ""}>
              {m.originalName}
            </b>
          </div>
          <div className={styles.stat}>
            <span>{t.models.classes}</span>
            <b>{m.classes.length}</b>
          </div>
          <div className={styles.stat}>
            <span>{t.models.inputSize}</span>
            <b>{m.imgsz}</b>
          </div>
        </div>
        <div className={sets.card}>
          <h3>{t.models.record}</h3>
          <dl>
            <dt>{t.models.original}</dt>
            <dd className={sets.num}>{m.originalName}</dd>
            <dt>{t.models.classes}</dt>
            <dd>{classLine(m.classes)}</dd>
            <dt>{t.models.check}</dt>
            <dd>{t.models.checkValue(when(m.createdAt))}</dd>
            {m.ultralytics && (
              <>
                <dt>{t.models.madeWith}</dt>
                <dd className={sets.num}>ultralytics {m.ultralytics}</dd>
              </>
            )}
          </dl>
        </div>
        <ScoresPanel
          key={m.id}
          session={session}
          model={m}
          sets={mine.filter(
            (x) =>
              x.set.files === "ready" &&
              x.set.classes.length === m.classes.length,
          )}
          validation={validation}
          jobBusy={jobBusy}
        />
        <div className={styles.acts}>
          <Button icon="scan-eye" onClick={() => onOpenInference(m.id)}>
            {t.models.toInference}
          </Button>
          <Button
            icon="play"
            onClick={() => openSheet({ weights: { kind: "model", id: m.id } })}
          >
            {t.models.trainFrom}
          </Button>
        </div>
      </div>
    );
    const selectedId = current?.id ?? shownImport?.id;
    body = (
      <>
        <div className={sets.phead}>
          <h2>{tr.title}</h2>
          <span className={`${sets.sub} ${sets.num}`}>
            {tr.count(entries.length)}
          </span>
          <span className={sets.sp} />
          <ImportModel
            session={session}
            disabled={jobBusy}
            onImported={(m) => setSelected(m.id)}
          />
          <Button variant="primary" icon="play" onClick={() => openSheet({})}>
            {tr.start}
          </Button>
        </div>
        <div className={styles.hist}>
          <div className={styles.lst} role="listbox" aria-label={tr.title}>
            {entries.map(({ id, at, run: x, model: m }) => (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={id === selectedId}
                className={styles.row}
                onClick={() => {
                  setSelected(id);
                  setTab("overview");
                }}
              >
                <span className={styles.l1}>
                  <b className={sets.num}>{when(at)}</b>
                  <span className={styles.v}>
                    {m ? (
                      <span className={`${sets.chip} ${sets.info}`}>
                        <Icon name="download" size="sm" />
                        {t.models.imported}
                      </span>
                    ) : x.state === "done" ? null : (
                      <span
                        className={`${sets.chip} ${CHIP_CLASS[RUN_CHIP[x.state]]}`}
                      >
                        {tr.chip[x.state]}
                      </span>
                    )}
                  </span>
                </span>
                <span
                  className={styles.l2}
                  title={m?.originalName ?? undefined}
                >
                  {m
                    ? t.models.rowLine(m.originalName ?? "", m.classes.length)
                    : `${weightsLabel(x)} · ${setOf(x)?.name ?? tr.deletedSet}`}
                </span>
              </button>
            ))}
          </div>
          {current
            ? runDetail(current)
            : shownImport && importDetail(shownImport)}
        </div>
      </>
    );
  }

  return (
    <div className={sets.page}>
      {body}
      {sheet}
      {toast && (
        <Toast
          icon="alert-triangle"
          title={toast}
          actions={
            <Button onClick={() => setToast(null)}>{t.install.close}</Button>
          }
        />
      )}
    </div>
  );
}
