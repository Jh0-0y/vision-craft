import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { useQuery } from "@tanstack/react-query";

import RunChart, {
  type ChartLine,
} from "@/domain/training/components/RunChart";
import styles from "@/domain/training/components/Runs.module.css";
import sets from "@/domain/training/components/TrainingSets.module.css";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import {
  copyRunCommand,
  copyRunLog,
  readRunPlot,
  revealRunLog,
} from "@/domain/training/apis/run";
import type {
  Epoch,
  Model,
  Run,
  RunProgress,
} from "@/domain/training/apis/run.dto";
import type { SetItem } from "@/domain/training/apis/training.dto";
import { useRunLog, useRunPlots } from "@/domain/training/queries/run";
import { useTrainingSetItems } from "@/domain/training/queries/training";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import PageHead, {
  PageBack,
  PageHeadGrow,
} from "@/shared/components/ui/PageHead";
import Dialog from "@/shared/components/ui/Dialog";
import {
  EmptyState,
  ProgressBar,
  Skeleton,
} from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { errorMessage } from "@/utils/errorMessage";
import {
  axisOf,
  bestEpoch,
  failKey,
  hms,
  progressOf,
  runBanner,
  seriesOf,
  weightsOf,
  withLoss,
} from "@/utils/trainingRun";
import { gib, pct } from "@/utils/monitor";

type Tab = "metrics" | "perClass" | "plots" | "log" | "args";
const TABS: Tab[] = ["metrics", "perClass", "plots", "log", "args"];
const MAX_CLASS_LINES = 8;
const isMac = navigator.userAgent.includes("Mac");

/** UI-41~47: one run, while it trains and after. */
export default function RunView({
  session,
  run,
  name,
  set,
  classes,
  models,
  epochs,
  progress,
  onBack,
  onStop,
  onAgain,
  onSmallerBatch,
  onBuildAgain,
  onAutolabel,
  onOpenModel,
}: Readonly<{
  session: string;
  run: Run;
  name: string;
  set: SetItem | undefined;
  classes: LabelClass[];
  models: Model[];
  epochs: Epoch[];
  progress: RunProgress | null;
  onBack: () => void;
  onStop: () => void;
  onAgain: () => void;
  onSmallerBatch: () => void;
  onBuildAgain: () => void;
  onAutolabel: (m: Model) => void;
  onOpenModel: (m: Model) => void;
}>) {
  const { t, locale } = useI18n();
  const r = t.runs;
  const [tab, setTab] = useState<Tab>("metrics");
  const running = run.state === "running";
  const failed = run.state === "failed";
  const best = models.find((m) => m.runId === run.id && m.kind === "best");
  const kept = run.checkpointEpoch ?? run.epochsDone;

  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    const next = (i + d + TABS.length) % TABS.length;
    setTab(TABS[next]);
    tabRefs.current[next]?.focus();
  };

  const head = (
    <PageHead>
      <PageBack onClick={onBack}>{r.back}</PageBack>
      <h2>{name}</h2>
      <PageHeadGrow />
      {running ? (
        <Button variant="danger" icon="stop" onClick={onStop}>
          {t.notify.job.stop}
        </Button>
      ) : failed ? (
        <>
          <Button icon="file-text" onClick={() => setTab("log")}>
            {r.viewLog}
          </Button>
          <Button
            icon="refresh"
            variant={
              run.failCode === "out_of_memory" || run.failCode === "data_error"
                ? undefined
                : "primary"
            }
            onClick={onAgain}
          >
            {r.again}
          </Button>
          {run.failCode === "out_of_memory" && (
            <Button variant="primary" onClick={onSmallerBatch}>
              {r.smallerBatch}
            </Button>
          )}
          {run.failCode === "data_error" && (
            <Button variant="primary" onClick={onBuildAgain}>
              {r.buildAgain}
            </Button>
          )}
        </>
      ) : (
        <>
          <Button
            icon="refresh"
            variant={best ? undefined : "primary"}
            onClick={onAgain}
          >
            {r.again}
          </Button>
          {best && (
            <>
              <Button icon="sparkles" onClick={() => onAutolabel(best)}>
                {r.autolabelWith}
              </Button>
              <Button
                variant="primary"
                icon="arrow-right"
                onClick={() => onOpenModel(best)}
              >
                {r.openModel}
              </Button>
            </>
          )}
        </>
      )}
    </PageHead>
  );

  let bar = null;
  if (running) {
    const { share, left } = progressOf(progress, run.epochs);
    const epoch = progress?.epoch ?? (run.checkpointEpoch ?? 0) + 1;
    bar = (
      <div className={styles.runBanner} role="status">
        <Icon name="chart-line" size="sm" />
        <b className={styles.num}>
          {progress?.epoch ? r.epochOf(epoch, run.epochs) : r.starting}
        </b>
        <div>
          <ProgressBar
            value={Math.round(share * 1000)}
            max={1000}
            label={r.epochOf(epoch, run.epochs)}
          />
        </div>
        {left !== null && (
          <span className={styles.muted}>{t.notify.left(left)}</span>
        )}
      </div>
    );
  } else if (failed) {
    const at = (run.stoppedAtEpoch ?? run.epochsDone) || 0;
    bar = (
      <div className={styles.alertBar} role="alert">
        <Icon name="alert-circle" size="sm" />
        <div>
          <b>
            {at > 0 ? r.failedAt(at) : r.failedBefore}
            {" — "}
            {r.fail[failKey(run.failCode)]}
          </b>
          {run.checkpointEpoch !== null && <span>{r.keptLast}</span>}
        </div>
      </div>
    );
  } else {
    const banner = runBanner(run);
    if (banner)
      bar = (
        <div className={`${styles.alertBar} ${styles.warnBar}`} role="status">
          <Icon name="alert-triangle" size="sm" />
          <div>
            <b>
              {banner === "cut"
                ? r.cutAt(run.stoppedAtEpoch ?? kept + 1)
                : t.training.banner.cannot}
            </b>
            {banner !== "cut" && <span>{t.training.banner[banner]}</span>}
          </div>
        </div>
      );
  }

  return (
    <>
      {head}
      {bar}
      <div className={styles.utabs} role="tablist" aria-label={name}>
        {TABS.map((k, i) => (
          <button
            key={k}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={tab === k}
            tabIndex={tab === k ? 0 : -1}
            onClick={() => setTab(k)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {r.tabs[k]}
          </button>
        ))}
      </div>
      <div className={sets.pbody} role="tabpanel">
        {tab === "metrics" && (
          <Metrics
            run={run}
            set={set}
            epochs={epochs}
            best={best}
            locale={locale}
          />
        )}
        {tab === "perClass" && (
          <PerClass
            session={session}
            run={run}
            set={set}
            classes={classes}
            epochs={epochs}
          />
        )}
        {tab === "plots" && (
          <Plots session={session} id={run.id} live={running} />
        )}
        {tab === "log" && <Log session={session} id={run.id} live={running} />}
        {tab === "args" && <Args run={run} models={models} />}
      </div>
    </>
  );
}

function useHover() {
  const [hover, setHover] = useState<number | null>(null);
  const [hc, setHc] = useState<string | null>(null);
  const on = (key: string) => (epoch: number | null, here: boolean) => {
    setHover(epoch);
    setHc(here ? key : null);
  };
  return { hover, hc, on };
}

function Metrics({
  run,
  set,
  epochs,
  best,
  locale,
}: Readonly<{
  run: Run;
  set: SetItem | undefined;
  epochs: Epoch[];
  best: Model | undefined;
  locale: string;
}>) {
  const { t } = useI18n();
  const r = t.runs;
  const [table, setTable] = useState(false);
  const { hover, hc, on } = useHover();
  const es = withLoss(epochs);
  const map = seriesOf(es, "mAP50-95");
  const loss = seriesOf(es, "loss");
  const p = seriesOf(es, "precision");
  const rc = seriesOf(es, "recall");
  const lr = seriesOf(es, "lr");
  const top = bestEpoch(epochs);
  const total = run.epochs;
  const done = run.state !== "running" && run.state !== "failed";
  const f = (v: number | undefined, d: number) =>
    v === undefined ? "—" : v.toFixed(d);
  const tip = (e: number): [string, string][] => [
    ["mAP50-95", f(map[e - 1], 3)],
    ["Precision", f(p[e - 1], 2)],
    ["Recall", f(rc[e - 1], 2)],
    ["Loss", f(loss[e - 1], 2)],
    ["LR", f(lr[e - 1], 4)],
  ];

  if (epochs.length === 0)
    return run.state === "running" ? (
      <div className={styles.charts}>
        {[r.lossChart, "mAP50-95"].map((title) => (
          <div key={title} className={styles.ccard}>
            <div className={styles.ch}>
              <b>{title}</b>
            </div>
            <div className={styles.cwait}>
              <Icon name="chart-line" size="lg" />
              {r.chartsWait}
            </div>
          </div>
        ))}
      </div>
    ) : (
      <EmptyState icon="chart-line" title={t.training.scoresNone} />
    );

  const chart = (
    key: string,
    title: string,
    lines: ChartLine[],
    kind: "score" | "loss" | "lr",
    digits: number,
    extra: { best?: number | null } = {},
  ) => (
    <RunChart
      key={key}
      title={title}
      lines={lines}
      axis={axisOf(
        kind,
        lines.flatMap((l) => l.values),
      )}
      total={total}
      digits={digits}
      hover={hover}
      tipped={hc === key}
      tip={tip}
      onHover={on(key)}
      {...extra}
    />
  );
  const c1 = "var(--chart-1)";
  const c2 = "var(--chart-2)";

  if (run.state === "running")
    return (
      <div className={styles.charts}>
        {chart(
          "loss",
          r.lossChart,
          [{ key: "loss", color: c1, values: loss }],
          "loss",
          3,
        )}
        {chart(
          "map",
          "mAP50-95",
          [{ key: "map", color: c1, values: map }],
          "score",
          3,
        )}
      </div>
    );

  const w = weightsOf(run.startWeights);
  const pick = hover ?? top?.epoch ?? epochs.at(-1)!.epoch;
  const rows = es.filter((e) => Math.abs(e.epoch - pick) <= 4).slice(0, 8);
  const took =
    run.endedAt !== null ? hms((run.endedAt - run.createdAt) / 1000) : "—";

  return (
    <>
      {done && (
        <div className={styles.rsum}>
          <div>
            <span>{r.sum.set}</span>
            <b>{set?.set.name ?? r.deletedSet}</b>
          </div>
          <div>
            <span>{r.sum.base}</span>
            <b className={styles.mono}>
              {w.kind === "pretrained"
                ? w.name
                : w.kind === "model"
                  ? r.myModel
                  : r.checkpoint}
            </b>
            {w.kind === "pretrained" && <small>{r.officialShort}</small>}
          </div>
          <div>
            <span>{r.sum.settings}</span>
            <b className={styles.num}>
              {`${run.epochs} · ${run.imgsz} · ${run.batch === -1 ? t.training.batchAuto : run.batch}`}
            </b>
            <small>{run.device.toUpperCase()}</small>
          </div>
          <div>
            <span>{r.sum.map}</span>
            <b className={styles.num}>{f(run.bestMap ?? undefined, 3)}</b>
            {top && <small>{r.bestAt(top.epoch)}</small>}
          </div>
          <div>
            <span>{r.sum.model}</span>
            <b className={styles.mono}>{best ? "best.pt" : "—"}</b>
          </div>
          <div>
            <span>{r.sum.time}</span>
            <b className={styles.num}>{took}</b>
            <small>
              {new Date(run.createdAt).toLocaleDateString(locale, {
                month: "short",
                day: "numeric",
              })}
            </small>
          </div>
          {/* H16 (D2-07): a value never read leaves its cell out. */}
          {run.peakMemBytes !== null && (
            <PeakMem peak={run.peakMemBytes} total={run.memTotalBytes} />
          )}
          {run.avgGpuPct !== null && (
            <div>
              <span>{t.monitor.avgGpu}</span>
              <b className={styles.num}>{Math.round(run.avgGpuPct)}%</b>
              <small>{t.monitor.wholeRun}</small>
            </div>
          )}
        </div>
      )}
      <div className={styles.charts}>
        {chart(
          "map",
          "mAP50-95",
          [{ key: "map", color: c1, values: map }],
          "score",
          3,
          {
            best: top?.epoch ?? null,
          },
        )}
        {chart(
          "pr",
          r.prChart,
          [
            { key: "p", name: "Precision", color: c1, values: p },
            { key: "r", name: "Recall", color: c2, values: rc },
          ],
          "score",
          2,
        )}
        {chart(
          "loss",
          r.lossChart,
          [{ key: "loss", color: c1, values: loss }],
          "loss",
          2,
        )}
        {chart(
          "lr",
          r.lrChart,
          [{ key: "lr", color: c1, values: lr }],
          "lr",
          4,
        )}
      </div>
      <button
        type="button"
        className={styles.etoggle}
        aria-expanded={table}
        onClick={() => setTable((v) => !v)}
      >
        <Icon name={table ? "chevron-down" : "chevron-right"} size="sm" />
        {r.epochTable}
      </button>
      {table && (
        <table className={sets.tbl}>
          <thead>
            <tr>
              <th>{r.epoch}</th>
              <th className={sets.r}>mAP50-95</th>
              <th className={sets.r}>Precision</th>
              <th className={sets.r}>Recall</th>
              <th className={sets.r}>Loss</th>
              <th className={sets.r}>LR</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr
                key={e.epoch}
                className={e.epoch === pick ? styles.picked : undefined}
              >
                <td className={styles.num}>{e.epoch}</td>
                <td className={`${sets.r} ${styles.num}`}>
                  {f(e.metrics["mAP50-95"], 3)}
                </td>
                <td className={`${sets.r} ${styles.num}`}>
                  {f(e.metrics.precision, 2)}
                </td>
                <td className={`${sets.r} ${styles.num}`}>
                  {f(e.metrics.recall, 2)}
                </td>
                <td className={`${sets.r} ${styles.num}`}>
                  {f(e.metrics.loss, 2)}
                </td>
                <td className={`${sets.r} ${styles.num}`}>
                  {f(e.metrics.lr, 4)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function PerClass({
  session,
  run,
  set,
  classes,
  epochs,
}: Readonly<{
  session: string;
  run: Run;
  set: SetItem | undefined;
  classes: LabelClass[];
  epochs: Epoch[];
}>) {
  const { t } = useI18n();
  const r = t.runs;
  const { hover, hc, on } = useHover();
  const { items } = useTrainingSetItems(session, set?.set.id ?? "");
  const top = bestEpoch(epochs) ?? epochs.at(-1);
  const rows = top?.perClass ?? null;
  if (!rows || rows.length === 0)
    return <EmptyState icon="chart-line" title={r.perClassNone} />;

  // Snapshot class number → the dataset's class (its colour) and val images with it.
  const snap = (no: number) => set?.set.classes.find((c) => c.no === no);
  const color = (no: number) => {
    const k = classes.find((c) => c.id === snap(no)?.classId);
    return k
      ? (swatch(k.color) as Record<string, string>)["--c"]
      : "var(--chart-1)";
  };
  const images = (no: number) => {
    const id = snap(no)?.classId;
    if (!id || items.length === 0) return null;
    return items.filter((i) => i.split === "val" && i.classIds.includes(id))
      .length;
  };
  const lines: ChartLine[] = rows.slice(0, MAX_CLASS_LINES).map((c) => {
    const values: (number | undefined)[] = [];
    for (const e of epochs)
      values[e.epoch - 1] = e.perClass?.find((x) => x.cls === c.cls)?.ap;
    return { key: String(c.cls), name: c.name, color: color(c.cls), values };
  });

  return (
    <>
      <table className={sets.tbl}>
        <thead>
          <tr>
            <th>{r.classCol}</th>
            <th className={sets.r}>{r.imagesCol}</th>
            <th className={sets.r}>{r.boxesCol}</th>
            <th className={sets.r}>P</th>
            <th className={sets.r}>R</th>
            <th className={sets.r}>mAP50</th>
            <th className={sets.r}>mAP50-95</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.cls}>
              <td>
                <span
                  className={styles.dot}
                  style={{ "--c": color(c.cls) } as React.CSSProperties}
                />
                {c.name}
              </td>
              <td className={`${sets.r} ${styles.num}`}>
                {images(c.cls) ?? "—"}
              </td>
              <td className={`${sets.r} ${styles.num}`}>
                {c.instances ?? "—"}
              </td>
              <td className={`${sets.r} ${styles.num}`}>{c.p.toFixed(2)}</td>
              <td className={`${sets.r} ${styles.num}`}>{c.r.toFixed(2)}</td>
              <td className={`${sets.r} ${styles.num}`}>{c.ap50.toFixed(3)}</td>
              <td className={`${sets.r} ${styles.num}`}>{c.ap.toFixed(3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={styles.charts}>
        <RunChart
          wide
          title={r.perClassChart}
          lines={lines}
          axis={[0, 1]}
          total={run.epochs}
          digits={3}
          hover={hover}
          tipped={hc === "pc"}
          tip={(e) =>
            lines.map((l) => [l.name!, l.values[e - 1]?.toFixed(3) ?? "—"])
          }
          onHover={on("pc")}
        />
      </div>
      {rows.length > MAX_CLASS_LINES && (
        <p className={styles.under}>
          {r.moreClasses(rows.length - MAX_CLASS_LINES)}
        </p>
      )}
    </>
  );
}

/** A plot as a blob URL (CSP img-src has blob:). */
function usePlot(session: string, id: string, name: string) {
  // shortcut: one URL per plot opened, kept for the session (a run has about ten small
  // pictures); revoke them on query removal if runs ever carry many more.
  const { data } = useQuery({
    queryKey: ["run", session, "plot", id, name],
    queryFn: async () =>
      URL.createObjectURL(new Blob([await readRunPlot(id, name)])),
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data ?? null;
}

function PlotImg({
  session,
  id,
  name,
}: Readonly<{ session: string; id: string; name: string }>) {
  const url = usePlot(session, id, name);
  return url ? <img src={url} alt={name} /> : <Skeleton width="60%" />;
}

function Plots({
  session,
  id,
  live,
}: Readonly<{ session: string; id: string; live: boolean }>) {
  const { t } = useI18n();
  const r = t.runs;
  const { plots, isLoading } = useRunPlots(session, id, live);
  const [open, setOpen] = useState<number | null>(null);
  const shown = open !== null;
  // ← → page through wherever focus is in the sheet (it starts on Close).
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (d)
        setOpen((i) =>
          i === null ? i : (i + d + plots.length) % plots.length,
        );
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shown, plots.length]);
  if (isLoading) return <Skeleton width={240} />;
  if (plots.length === 0)
    return <EmptyState icon="image-off" title={r.noPlots} />;
  const go = (d: number) =>
    setOpen((i) => (i === null ? i : (i + d + plots.length) % plots.length));

  return (
    <>
      <div className={styles.plots}>
        {plots.map((p, i) => (
          <button
            key={p}
            type="button"
            className={styles.plot}
            onClick={() => setOpen(i)}
          >
            <span className={styles.plotImg}>
              <PlotImg session={session} id={id} name={p} />
            </span>
            <span title={p}>{p}</span>
          </button>
        ))}
      </div>
      {open !== null && (
        <Dialog
          size="lg"
          title={plots[open]}
          onClose={() => setOpen(null)}
          status={{ text: r.plotStatus(open + 1, plots.length) }}
          footer={
            <>
              <Button icon="chevron-left" onClick={() => go(-1)}>
                {r.prev}
              </Button>
              <Button icon="chevron-right" onClick={() => go(1)}>
                {r.next}
              </Button>
              <Button variant="primary" onClick={() => setOpen(null)}>
                {r.close}
              </Button>
            </>
          }
        >
          <div className={styles.pview}>
            <PlotImg session={session} id={id} name={plots[open]} />
          </div>
        </Dialog>
      )}
    </>
  );
}

function Log({
  session,
  id,
  live,
}: Readonly<{ session: string; id: string; live: boolean }>) {
  const { t } = useI18n();
  const r = t.runs;
  const toast = useStore((s) => s.toast);
  const { log, isLoading } = useRunLog(session, id, live);
  const pre = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  // Follows the end while the run trains, unless the reader scrolled up.
  useLayoutEffect(() => {
    const el = pre.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [log]);
  const fail = (e: AppError) =>
    toast({ tone: "err", title: errorMessage(e, t.errors) });

  return (
    <div className={styles.fill}>
      <div className={styles.toolRow}>
        <Button
          icon="copy"
          disabled={!log}
          onClick={() =>
            copyRunLog(id).then(
              () => toast({ tone: "ok", title: r.copied }),
              fail,
            )
          }
        >
          {r.copy}
        </Button>
        <Button
          icon="folder-open"
          disabled={!log}
          onClick={() => revealRunLog(id).catch(fail)}
        >
          {isMac ? r.reveal : r.revealWin}
        </Button>
      </div>
      {isLoading ? (
        <Skeleton width={240} />
      ) : (
        <pre
          ref={pre}
          className={styles.log}
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            atEnd.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {log || r.noLog}
        </pre>
      )}
    </div>
  );
}

function Args({ run, models }: Readonly<{ run: Run; models: Model[] }>) {
  const { t } = useI18n();
  const r = t.runs;
  const toast = useStore((s) => s.toast);
  const w = weightsOf(run.startWeights);
  const rows: [string, string][] = [
    [
      "model",
      w.kind === "pretrained"
        ? `${w.name}.pt`
        : w.kind === "checkpoint"
          ? `runs/${w.name}/weights/checkpoint.pt`
          : (models.find((m) => m.id === w.name)?.file ?? w.name),
    ],
    ["data", `training-sets/${run.setId}/data.yaml`],
    ["epochs", String(run.epochs)],
    ["imgsz", String(run.imgsz)],
    ["batch", run.batch === -1 ? `-1 (${r.optimizerAuto})` : String(run.batch)],
    ["seed", String(run.seed)],
    ["device", run.device],
    ...Object.entries(run.advanced).map(
      ([k, v]) => [k, String(v)] as [string, string],
    ),
  ];
  return (
    <>
      <table className={sets.tbl}>
        <thead>
          <tr>
            <th>{r.argCol}</th>
            <th>{r.valueCol}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td className={styles.mono}>{k}</td>
              <td className={styles.mono}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={styles.toolRow}>
        <Button
          icon="copy"
          onClick={() =>
            copyRunCommand(run.id).then(
              () => toast({ tone: "ok", title: r.copied }),
              (e: AppError) =>
                toast({ tone: "err", title: errorMessage(e, t.errors) }),
            )
          }
        >
          {r.copyCommand}
        </Button>
      </div>
    </>
  );
}

/**
 * D9b-01: the run's peak memory as % of the machine's memory then; pressing it shows the GB.
 * A run from before H27 has no total and shows GB as before.
 */
function PeakMem({
  peak,
  total,
}: Readonly<{ peak: number; total: number | null }>) {
  const { t } = useI18n();
  const m = t.monitor;
  const [open, setOpen] = useState(false);
  const id = useId();
  const p = pct(peak, total);
  if (p === null || total === null) {
    return (
      <div>
        <span>{m.peakMem}</span>
        <b className={styles.num}>{gib(peak)} GB</b>
        <small>{m.wholeRun}</small>
      </div>
    );
  }
  return (
    <div>
      <span>{m.peakMem}</span>
      <button
        type="button"
        className={styles.memBtn}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <b className={styles.num}>{p}%</b>
        <span className={open ? styles.chevOpen : undefined}>
          <Icon name="chevron-down" size="sm" />
        </span>
      </button>
      <small id={id} hidden={!open}>
        {m.peakOfTotal(gib(peak), gib(total))}
      </small>
      <small>{m.wholeRun}</small>
    </div>
  );
}
