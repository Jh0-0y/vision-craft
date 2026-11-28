import { useState } from "react";

import AgainSheet, {
  type Again,
} from "@/domain/training/components/AgainSheet";
import RunView from "@/domain/training/components/RunView";
import StartSheet from "@/domain/training/components/StartSheet";
import styles from "@/domain/training/components/Runs.module.css";
import sets from "@/domain/training/components/TrainingSets.module.css";
import type { AutolabelLive } from "@/domain/autolabel/queries/autolabel";
import { useComponents } from "@/domain/components/queries/components";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import type {
  Model,
  NewRun,
  Run,
  RunProgress,
} from "@/domain/training/apis/run.dto";
import {
  stopTraining,
  useModelName,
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
import { Badge } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import {
  EmptyState,
  ProgressBar,
  Skeleton,
} from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import {
  type BusyJob,
  type RunChip,
  progressOf,
  runChip,
  runNumbers,
  smallerBatch,
  weightsOf,
} from "@/utils/trainingRun";

const CHIP_TONE: Record<RunChip, "accent" | "ok" | "err" | "warn" | "neutral"> =
  {
    running: "accent",
    done: "ok",
    failed: "err",
    interrupted: "warn",
    cantResume: "warn",
    stopped: "neutral",
    noModel: "neutral",
  };
/** How long Stop … and Start waits for the worker to let go. */
const FREE_TRIES = 60;

/** What waits for the engine or for another job: a new run or a resume. */
type Pending = { kind: "new"; n: NewRun } | { kind: "resume"; run: Run };

/** UI-36~47 Training of one dataset: the runs, Start Training, one run. */
export default function TrainingPage({
  session,
  dataset,
  classes,
  progress,
  busy,
  engine,
  engineLine,
  engineDone,
  engineLeft,
  engineError,
  starting,
  onStarting,
  autolabel,
  gettingWeights,
  onGetWeights,
  onGetEngine,
  onViewComponents,
  onOpenSets,
  onAutolabel,
  onOpenModel,
  initialRun,
  stopAsked = false,
  onStopAsked,
}: Readonly<{
  session: string;
  dataset: Dataset;
  classes: LabelClass[];
  progress: RunProgress | null;
  busy: BusyJob | null;
  engine: EngineStatus | undefined;
  /** The engine install's latest line, null when none runs. */
  engineLine: string | null;
  /** Engine bytes downloaded so far and seconds left (null: unknown), from uv's lines. */
  engineDone: number;
  engineLeft: number | null;
  engineError: AppError | null;
  /** A set ID opens the sheet with that set chosen. */
  starting: boolean | string;
  onStarting: (v: boolean) => void;
  autolabel: {
    live: AutolabelLive | null;
    running: boolean;
    stop: () => Promise<unknown>;
  };
  gettingWeights: string[];
  onGetWeights: (name: string) => void;
  /** Get Now / Update Now: install the engine, then `then`. */
  onGetEngine: (then: () => void) => void;
  onViewComponents: () => void;
  onOpenSets: () => void;
  onAutolabel: (m: Model) => void;
  onOpenModel: (m: Model) => void;
  /** Opens on this run (Models' From link, the job chip's Go to Job). */
  initialRun?: string | null;
  /** The job chip's Stop… (H16): the stop confirmation opens; `onStopAsked` when it closes. */
  stopAsked?: boolean;
  onStopAsked?: () => void;
}>) {
  const { t, locale } = useI18n();
  const r = t.runs;
  const toast = useStore((s) => s.toast);
  const { sets: mine, all } = useTrainingSets(session, dataset.id);
  const { runs: allRuns, isLoading } = useRuns(session);
  const models = useModels(session);
  const { components } = useComponents();
  const defaults = useTrainingDefaults();
  const start = useStartTraining(session);
  const resume = useResumeTraining(session);
  const runs = allRuns.filter((x) => mine.some((s) => s.set.id === x.setId));
  const numbers = runNumbers(allRuns);
  const nameOf = (id: string) => r.runName(numbers.get(id) ?? 0);
  const nameOfModel = useModelName(session);
  const [selected, setSelected] = useState<string | null>(initialRun ?? null);
  // A later Go to Job on this page moves to that run too.
  const [shownRun, setShownRun] = useState(initialRun);
  if (initialRun !== shownRun) {
    setShownRun(initialRun);
    if (initialRun) setSelected(initialRun);
  }
  const [from, setFrom] = useState<Partial<NewRun>>({});
  const [again, setAgain] = useState<Run | null>(null);
  const [askEngine, setAskEngine] = useState<(() => void) | null>(null);
  const [askUpdate, setAskUpdate] = useState<(() => void) | null>(null);
  const [askBusy, setAskBusy] = useState<Pending | null>(null);
  const [askStopHere, setAskStopHere] = useState(false);
  const askStop = askStopHere || stopAsked;
  const setAskStop = (v: boolean) => {
    setAskStopHere(v);
    if (!v) onStopAsked?.();
  };
  const [freeing, setFreeing] = useState(false);

  const running = allRuns.find((x) => x.state === "running");
  const current = runs.find((x) => x.id === selected);
  const epochs = useRunEpochs(session, current?.id);
  const setOf = (x: Run) => all.find((s) => s.set.id === x.setId);
  const ready = mine.some((s) => s.set.files === "ready");
  const engineSize = engine?.downloadBytes
    ? formatBytes(engine.downloadBytes)
    : "";
  const updating = engineLine !== null;

  /** The engine first: missing (UI-38) or out of date (UI-38a). */
  const withEngine = (then: () => void) => {
    if (!engine?.installed) setAskEngine(() => then);
    else if (engine.updateNeeded) setAskUpdate(() => then);
    else then();
  };
  const openSheet = (f: Partial<NewRun>) =>
    withEngine(() => {
      setFrom(f);
      start.reset();
      onStarting(true);
    });

  const launch = async (p: Pending): Promise<void> => {
    if (p.kind === "resume") {
      await resume.resume(p.run.id);
      setSelected(p.run.id);
    } else {
      const s = await start.start(p.n);
      onStarting(false);
      setSelected(s.run.id);
    }
  };
  const fail = (e: AppError) =>
    toast({ tone: "err", title: errorMessage(e, t.errors) });
  /** UI-39 first when another job holds the GPU. */
  const begin = (p: Pending) =>
    withEngine(() => {
      if (busy !== null || autolabel.running) setAskBusy(p);
      else
        launch(p).catch((e: AppError) => {
          // The sheet shows its own error; a resume or Train Again the Same Way has none.
          if (p.kind === "resume" || !starting) fail(e);
        });
    });
  const stopAndStart = async (p: Pending) => {
    setFreeing(true);
    try {
      await (autolabel.running ? autolabel.stop() : stopTraining());
      // shortcut: retries every second until the stopped job lets the worker go (no "freed"
      // event yet); add one to the job module if this ever waits visibly long.
      for (let i = 0; ; i++) {
        try {
          await launch(p);
          return;
        } catch (e) {
          if ((e as AppError).code !== "JOB_BUSY" || i >= FREE_TRIES) throw e;
          await new Promise((ok) => setTimeout(ok, 1000));
        }
      }
    } catch (e) {
      fail(e as AppError);
    } finally {
      setFreeing(false);
      setAskBusy(null);
    }
  };

  const sameAs = (x: Run): Partial<NewRun> => {
    const w = weightsOf(x.startWeights);
    return {
      setId: x.setId,
      weights:
        w.kind === "pretrained"
          ? { kind: "pretrained", file: `${w.name}.pt` }
          : w.kind === "model"
            ? { kind: "model", id: w.name }
            : { kind: "checkpoint", runId: w.name },
      epochs: x.epochs,
      imgsz: x.imgsz,
      batch: x.batch,
      seed: x.seed,
      device: x.device,
      advanced: x.advanced,
    };
  };
  const onAgain = (x: Run, a: Again) => {
    setAgain(null);
    if (a === "resume") begin({ kind: "resume", run: x });
    else if (a === "same") {
      const n = sameAs(x) as NewRun;
      begin({ kind: "new", n });
    } else {
      const best = models.find((m) => m.runId === x.id && m.kind === "best");
      openSheet({
        ...sameAs(x),
        weights:
          x.state === "done" && best
            ? { kind: "model", id: best.id }
            : { kind: "checkpoint", runId: x.id },
      });
    }
  };

  const baseOf = (x: Run) => {
    const w = weightsOf(x.startWeights);
    if (w.kind === "pretrained") return w.name;
    if (w.kind === "checkpoint") return nameOf(w.name);
    const m = models.find((y) => y.id === w.name);
    return m ? nameOfModel(m) : "—";
  };
  const when = (ms: number) => {
    const d = new Date(ms);
    return d.toDateString() === new Date().toDateString()
      ? d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString(locale, { month: "short", day: "numeric" });
  };

  const updateBar = engine?.updateNeeded && (
    <div className={`${styles.alertBar} ${styles.warnBar}`} role="status">
      <Icon name="alert-triangle" size="sm" />
      <div>
        {updating && engineDone > 0 && engine?.downloadBytes ? (
          <>
            <b>
              {r.updatingPct(
                Math.min(
                  100,
                  Math.round((engineDone / engine.downloadBytes) * 100),
                ),
                engineLeft === null ? null : Math.ceil(engineLeft / 60),
              )}
            </b>
            <ProgressBar
              value={engineDone}
              max={engine.downloadBytes}
              label={r.update}
            />
          </>
        ) : updating ? (
          <b>{r.updating(engineLine || "…", engineSize)}</b>
        ) : engineError ? (
          <b>
            {r.updateFailed} {errorMessage(engineError, t.errors)}
          </b>
        ) : (
          <span>{r.updateBanner}</span>
        )}
      </div>
      {!updating && (
        <Button
          icon="download"
          onClick={() => setAskUpdate(() => () => undefined)}
        >
          {engineError ? r.retry : r.update}
        </Button>
      )}
    </div>
  );
  const startOff = !ready || !!engine?.updateNeeded;
  // ⌘R and Training Sets' Start Training open the sheet from outside: the engine comes first.
  const needEngine = starting && !engine?.installed;
  const needUpdate = starting && !!engine?.installed && engine.updateNeeded;
  const engineAsk = askEngine ?? (needEngine ? () => onStarting(true) : null);
  const updateAsk = askUpdate ?? (needUpdate ? () => onStarting(true) : null);
  const closeEngine = () => {
    setAskEngine(null);
    setAskUpdate(null);
    if (needEngine || needUpdate) onStarting(false);
  };

  let body;
  if (current) {
    body = (
      <RunView
        key={current.id}
        session={session}
        run={current}
        name={nameOf(current.id)}
        set={setOf(current)}
        classes={classes}
        models={models}
        epochs={epochs}
        progress={progress?.runId === current.id ? progress : null}
        onBack={() => setSelected(null)}
        onStop={() => setAskStop(true)}
        onAgain={() => setAgain(current)}
        onSmallerBatch={() =>
          openSheet({ ...sameAs(current), batch: smallerBatch(current.batch) })
        }
        onBuildAgain={onOpenSets}
        onAutolabel={onAutolabel}
        onOpenModel={onOpenModel}
      />
    );
  } else if (!isLoading && runs.length === 0) {
    body = (
      <>
        {updateBar}
        {ready ? (
          <EmptyState
            icon="chart-line"
            title={r.emptyTitle}
            text={r.emptyText}
            actions={
              <Button
                variant="primary"
                icon="play"
                disabled={startOff}
                onClick={() => openSheet({})}
              >
                {r.start}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon="chart-line"
            title={r.noSetTitle}
            text={r.noSetText}
            actions={
              <Button variant="primary" onClick={onOpenSets}>
                {r.toSets}
              </Button>
            }
          />
        )}
      </>
    );
  } else {
    body = (
      <>
        <div className={sets.phead}>
          <h2>{r.title}</h2>
          <span className={`${sets.sub} ${sets.num}`}>{runs.length}</span>
          <span className={sets.sp} />
          <Button
            variant="primary"
            icon="play"
            disabled={startOff}
            title="⌘R"
            onClick={() => openSheet({})}
          >
            {r.start}
          </Button>
        </div>
        {updateBar}
        <div className={sets.pbody}>
          <table className={sets.tbl} aria-label={r.title}>
            <thead>
              <tr>
                <th>{r.cols.run}</th>
                <th>{r.cols.set}</th>
                <th>{r.cols.base}</th>
                <th className={sets.r}>Epochs</th>
                <th className={sets.r}>mAP50-95</th>
                <th>{r.cols.status}</th>
                <th>{r.cols.start}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading &&
                [0, 1, 2].map((i) => (
                  <tr key={i}>
                    {[80, 140, 70, 50, 50, 70, 50].map((w, k) => (
                      <td key={k}>
                        <Skeleton width={w} />
                      </td>
                    ))}
                  </tr>
                ))}
              {runs.map((x) => {
                const chip = runChip(x);
                const live =
                  x.state === "running" && progress?.runId === x.id
                    ? progressOf(progress, x.epochs).share
                    : null;
                return (
                  <tr
                    key={x.id}
                    // The whole row opens (like training sets); keyboard users use the name button.
                    onClick={(e) => {
                      // Text dragged to select it is not a click on the row.
                      if (window.getSelection()?.isCollapsed === false) return;
                      if (!(e.target as Element).closest("button"))
                        setSelected(x.id);
                    }}
                  >
                    <td>
                      <button
                        type="button"
                        className={`${sets.rowName} ${styles.runName}`}
                        onClick={() => setSelected(x.id)}
                      >
                        {nameOf(x.id)}
                      </button>
                    </td>
                    <td>{setOf(x)?.set.name ?? r.deletedSet}</td>
                    <td className={styles.mono}>{baseOf(x)}</td>
                    <td className={`${sets.r} ${styles.num}`}>
                      {x.state === "done"
                        ? x.epochs
                        : `${x.epochsDone} / ${x.epochs}`}
                    </td>
                    <td className={`${sets.r} ${styles.num}`}>
                      {x.bestMap?.toFixed(3) ?? "—"}
                    </td>
                    <td>
                      {chip === "running" ? (
                        <span className={styles.runBar}>
                          <Badge tone="accent">{r.chip.running}</Badge>
                          <div>
                            <ProgressBar
                              value={Math.round((live ?? 0) * 100)}
                              max={100}
                              label={nameOf(x.id)}
                            />
                          </div>
                          <span className={styles.num}>
                            {Math.round((live ?? 0) * 100)}%
                          </span>
                        </span>
                      ) : (
                        <Badge tone={CHIP_TONE[chip]}>{r.chip[chip]}</Badge>
                      )}
                    </td>
                    <td className={styles.num}>{when(x.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className={styles.under}>{r.importedHere}</p>
        </div>
      </>
    );
  }

  const busyText = autolabel.running
    ? r.busyAutolabel(
        autolabel.live?.tally.done ?? 0,
        autolabel.live?.total ?? 0,
      )
    : running
      ? r.busyRun(
          nameOf(running.id),
          progress?.runId === running.id && progress.epoch
            ? progress.epoch
            : (running.checkpointEpoch ?? 0) + 1,
          running.epochs,
          // Same as the stop confirm: what a stop keeps is the checkpoint.
          running.checkpointEpoch,
        )
      : r.busyOther;
  const canStopOther = autolabel.running || !!running;

  return (
    <div className={sets.page}>
      {body}
      {starting && defaults && !needEngine && !needUpdate && (
        <StartSheet
          session={session}
          sets={mine}
          runs={allRuns}
          runName={nameOf}
          models={models}
          weights={components.filter((c) => c.kind === "weight")}
          getting={gettingWeights}
          defaults={defaults}
          device={engine?.installed?.device ?? "cpu"}
          from={
            typeof starting === "string" && !from.setId
              ? { ...from, setId: starting }
              : from
          }
          pending={start.isPending}
          error={start.error}
          onStart={(n) => begin({ kind: "new", n })}
          onGetWeights={onGetWeights}
          onOpenSets={() => {
            onStarting(false);
            onOpenSets();
          }}
          onClose={() => onStarting(false)}
        />
      )}
      {again && (
        <AgainSheet
          run={again}
          name={nameOf(again.id)}
          hasBest={models.some(
            (m) => m.runId === again.id && m.kind === "best",
          )}
          pending={resume.isPending || start.isPending}
          onPick={(a) => onAgain(again, a)}
          onClose={() => setAgain(null)}
        />
      )}
      {engineAsk && (
        <Dialog
          kind="alert"
          title={r.engineTitle}
          description={r.engineText(engineSize)}
          onClose={closeEngine}
          footer={
            <>
              <Button onClick={closeEngine}>{r.cancel}</Button>
              <Button onClick={onViewComponents}>
                {t.trainingSets.sheet.viewComponents}
              </Button>
              <Button
                variant="primary"
                icon="cpu"
                autoFocus
                onClick={() => {
                  const then = engineAsk;
                  closeEngine();
                  onGetEngine(then);
                }}
              >
                {t.trainingSets.sheet.getNow(engineSize)}
              </Button>
            </>
          }
        />
      )}
      {updateAsk && !engineAsk && (
        <Dialog
          kind="alert"
          title={r.updateTitle}
          description={`${t.install.updateNote} ${t.install.updateCancelNote}`}
          onClose={closeEngine}
          footer={
            <>
              <Button onClick={closeEngine}>{r.later}</Button>
              <Button
                variant="primary"
                icon="download"
                autoFocus
                onClick={() => {
                  const then = updateAsk;
                  closeEngine();
                  onGetEngine(then);
                }}
              >
                {r.updateNow(engineSize)}
              </Button>
            </>
          }
        />
      )}
      {askBusy && (
        <Dialog
          kind="alert"
          title={r.busyTitle}
          description={busyText}
          onClose={() => !freeing && setAskBusy(null)}
          footer={
            <>
              <Button
                autoFocus
                disabled={freeing}
                onClick={() => setAskBusy(null)}
              >
                {r.cancel}
              </Button>
              {canStopOther && (
                <Button
                  variant="primary"
                  disabled={freeing}
                  onClick={() => void stopAndStart(askBusy)}
                >
                  {autolabel.running
                    ? r.stopAutolabelStart
                    : r.stopRunStart(nameOf(running!.id))}
                </Button>
              )}
            </>
          }
        />
      )}
      {askStop && current && (
        <Dialog
          kind="alert"
          title={r.stopTitle}
          description={
            current.checkpointEpoch !== null
              ? r.stopKept(current.checkpointEpoch)
              : r.stopNone
          }
          onClose={() => setAskStop(false)}
          footer={
            <>
              <Button autoFocus onClick={() => setAskStop(false)}>
                {r.keepGoing}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setAskStop(false);
                  void stopTraining();
                }}
              >
                {r.stopConfirm}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
