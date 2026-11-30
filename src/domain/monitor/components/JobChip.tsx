import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { setUsageWatch } from "@/domain/monitor/apis/monitor";
import type {
  JobKind,
  MonitorJob,
  Tick,
  Usage,
} from "@/domain/monitor/apis/monitor.dto";
import styles from "@/domain/monitor/components/JobChip.module.css";
import { useMonitor } from "@/domain/monitor/queries/monitor";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import {
  elapsed,
  fraction,
  gib,
  memPct,
  pct,
  warnToAnnounce,
} from "@/utils/monitor";

/** A validation job run by Compare Models reads as "compare" (D4-13). */
type ShownKind = JobKind | "compare";

const KIND_ICON: Record<ShownKind, IconName> = {
  train: "chart-line",
  val: "gauge",
  compare: "chart-bar",
  autolabel: "wand",
  infer: "scan-eye",
};

type T = ReturnType<typeof useI18n>["t"]["monitor"];

const count = (j: MonitorJob) =>
  j.done !== null && j.total !== null ? `${j.done} / ${j.total}` : null;

/** "에포크 12 / 100", "준비 중" or "중지하는 중…". */
function stepText(m: T, j: MonitorJob) {
  if (j.stopping) return m.stopping;
  if (j.done === null || j.total === null) return m.preparing;
  return m.units[j.unit](j.done, j.total);
}

/** Jobs already warned about, outside the component so a remounted screen does not warn again. */
const announced = new Set<string>();

/** "지금 도는 작업" (H16, D2): a chip next to the bell (macOS) or a row above Settings
 * (Windows, `side`), a gauge button with no job. Either opens the job and usage popover.
 * Stop lives on the job's screen only (D3 ②); `here` = that screen is open (D3-16). */
export default function JobChip({
  side = false,
  here = false,
  compare = false,
  onOpenJob,
}: Readonly<{
  side?: boolean;
  here?: boolean;
  /** The running validation is Compare Models'. */
  compare?: boolean;
  onOpenJob: (j: MonitorJob) => void;
}>) {
  const { t } = useI18n();
  const m = t.monitor;
  const live = useMonitor();
  const notify = useStore((s) => s.notify);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // D9-01: auto-label shows as a progress toast, so the chip and its popover leave it out.
  const ownJob = live.job?.kind === "autolabel" ? null : live.job;
  const tick = ownJob === live.job ? live : { ...live, job: null };
  const { job, usage, warn } = tick;

  // With no job, usage is read only while the popover is open.
  useEffect(() => {
    void setUsageWatch(open);
  }, [open]);
  useEffect(() => () => void setUsageWatch(false), []);

  // D2 ⑤: toast and inbox once per job, no OS notification.
  const onWarn = useEffectEvent(() => {
    // The memory warning still covers auto-label.
    const id = warnToAnnounce(warn, live.job, announced);
    if (!id || !live.job) return;
    announced.add(id);
    notify(
      {
        tone: "warn",
        title: m.warnTitle,
        text: m.warnText(live.job.kind === "train"),
      },
      { os: false },
    );
  });
  const jobId = live.job?.id;
  useEffect(() => {
    if (warn) onWarn();
  }, [warn, jobId]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) box.current?.querySelector("button")?.focus();
  };

  // A press outside closes it, like the bell's.
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]);

  const mem = memPct(usage);
  const kind: ShownKind | null = job
    ? compare && job.kind === "val"
      ? "compare"
      : job.kind
    : null;
  const name = kind ? m.kinds[kind] : m.usageTitle;
  const label = job
    ? m.chipLabel(
        name,
        job.stopping ? m.stopping : (count(job) ?? m.preparing),
        mem,
      )
    : m.usageTitle;
  const toggle = () => setOpen((o) => !o);

  let face;
  if (!job) {
    face = (
      <IconButton
        icon="gauge"
        label={m.usageTitle}
        variant="bar"
        pressed={open}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      />
    );
  } else if (side) {
    face = (
      <button
        type="button"
        className={`${styles.row} ${warn ? styles.warn : ""} ${here ? styles.here : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        onClick={toggle}
      >
        <Icon name={warn ? "alert-triangle" : KIND_ICON[kind!]} size="sm" />
        <span className={styles.rowName}>{m.running[kind!]}</span>
        <span>{job.stopping ? m.stopping : (count(job) ?? m.preparing)}</span>
        {mem !== null && <span className={styles.rowMem}>{m.memory(mem)}</span>}
        <span className={styles.rowBar}>
          <ProgressBar value={fraction(job) * 100} max={100} label={name} />
        </span>
      </button>
    );
  } else {
    face = (
      <button
        type="button"
        className={`${styles.chip} ${warn ? styles.warn : ""} ${job.stopping ? styles.stopping : ""} ${here ? styles.here : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        onClick={toggle}
      >
        {job.stopping ? (
          <>
            <span className={styles.spin} aria-hidden="true" />
            <span className={styles.name}>{m.stopping}</span>
          </>
        ) : (
          <>
            <Icon name={warn ? "alert-triangle" : KIND_ICON[kind!]} size="sm" />
            <span className={styles.name}>{name}</span>
            {count(job) ? (
              <span>{count(job)}</span>
            ) : (
              <span className={styles.mem}>{m.preparing}</span>
            )}
            {count(job) && mem !== null && !here && (
              <span className={styles.wide}>
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.mem}>{m.memory(mem)}</span>
              </span>
            )}
            <span className={styles.bar} aria-hidden="true">
              <i style={{ width: `${fraction(job) * 100}%` }} />
            </span>
          </>
        )}
      </button>
    );
  }

  return (
    <div
      ref={box}
      className={`${styles.box} ${job ? "" : styles.gauge} ${side ? (job ? styles.sideRow : styles.sideGauge) : ""}`}
    >
      {face}
      {open && (
        <Popover
          tick={tick}
          here={here}
          kind={kind}
          onClose={close}
          onOpenJob={(j) => {
            close(false);
            onOpenJob(j);
          }}
        />
      )}
    </div>
  );
}

function Popover({
  tick,
  here,
  kind,
  onClose,
  onOpenJob,
}: Readonly<{
  tick: Tick;
  here: boolean;
  kind: ShownKind | null;
  onClose: (refocus: boolean) => void;
  onOpenJob: (j: MonitorJob) => void;
}>) {
  const { t } = useI18n();
  const m = t.monitor;
  const panel = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const { job, usage, warn } = tick;

  // Focus goes to Go to Job (or the panel); Tab stays inside; Esc closes back to the chip.
  useEffect(() => {
    (first.current ?? panel.current)?.focus();
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose(true);
      return;
    }
    if (e.key !== "Tab") return;
    const items = [
      ...(panel.current?.querySelectorAll<HTMLElement>("button") ?? []),
    ];
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey
      ? at <= 0
        ? items.length - 1
        : at - 1
      : (at + 1) % items.length;
    e.preventDefault();
    items[next].focus();
  };

  return (
    <div
      ref={panel}
      className={styles.pop}
      role="dialog"
      aria-label={m.popoverLabel}
      tabIndex={-1}
      onKeyDown={onKey}
    >
      <div className={styles.head}>
        {job ? (
          <>
            <div className={styles.headTop}>
              <Icon name={KIND_ICON[kind!]} size="sm" />
              {m.running[kind!]}
              <span className={styles.step}>{stepText(m, job)}</span>
            </div>
            <div className={styles.sub}>
              {m.elapsed(elapsed(job.elapsedSecs))}
            </div>
            <div className={`${styles.headBar} ${warn ? styles.warnBar : ""}`}>
              <ProgressBar
                value={fraction(job) * 100}
                max={100}
                label={m.running[kind!]}
              />
            </div>
          </>
        ) : (
          <>
            <div className={styles.headTop}>
              <Icon name="gauge" size="sm" />
              {m.usageTitle}
            </div>
            <div className={styles.empty}>{m.noJob}</div>
          </>
        )}
      </div>
      <Rows usage={usage} warn={warn} />
      {warn && (
        <div className={styles.warnLine}>
          <Icon name="alert-triangle" size="sm" />
          <span>
            <b>{m.warnTitle}.</b> {m.warnText(job?.kind === "train")}
          </span>
        </div>
      )}
      <div className={styles.foot}>
        <span className={styles.cap}>{m.every}</span>
        {job && !here && (
          <Button ref={first} variant="primary" onClick={() => onOpenJob(job)}>
            {m.goTo(m.kinds[kind!])}
            <Icon name="arrow-right" size="sm" />
          </Button>
        )}
      </div>
      {job && !here && (
        <div className={styles.hint}>{m.stopThere(m.kinds[kind!])}</div>
      )}
    </div>
  );
}

function Rows({
  usage,
  warn,
}: Readonly<{ usage: Usage | null; warn: boolean }>) {
  const { t } = useI18n();
  const m = t.monitor;
  if (!usage) {
    return (
      <div className={styles.rows}>
        {(["cpu", "memory", "gpu"] as const).map((k) => (
          <Row key={k} icon={k} name={m[k === "memory" ? "mem" : k]} />
        ))}
      </div>
    );
  }
  const { cpu, memUsed, memTotal, gpu, gpuMemUsed, gpuMemTotal } = usage;
  if (cpu === null && memUsed === null && gpu === null) {
    return (
      <div className={styles.rows}>
        <span className={styles.note}>{m.unreadable}</span>
      </div>
    );
  }
  const mp = pct(memUsed, memTotal);
  const gp = pct(gpuMemUsed, gpuMemTotal);
  return (
    <div className={styles.rows}>
      {cpu !== null && <Row icon="cpu" name={m.cpu} value={Math.round(cpu)} />}
      {mp !== null && memUsed !== null && memTotal !== null && (
        <Row
          icon="memory"
          name={m.mem}
          value={mp}
          warn={warn}
          detail={{
            used: memUsed,
            total: memTotal,
            note: usage.unified ? m.unified : undefined,
          }}
        />
      )}
      {gpu !== null ? (
        <>
          <Row icon="gpu" name={m.gpu} value={Math.round(gpu)} />
          {!usage.unified &&
            gp !== null &&
            gpuMemUsed !== null &&
            gpuMemTotal !== null && (
              <Row
                icon="gpu"
                name={m.gpuMem}
                value={gp}
                detail={{ used: gpuMemUsed, total: gpuMemTotal }}
              />
            )}
        </>
      ) : (
        <span className={styles.note}>{m.noGpu}</span>
      )}
    </div>
  );
}

/**
 * One usage line; no `value` = still reading (grey bar, "불러오는 중…"). With `detail`
 * (D9b-01) the line is a button that opens used · total · free in GB under it; the open state
 * lives while the popover is open. The value changes every 2 s, so no live region.
 */
function Row({
  icon,
  name,
  value,
  warn = false,
  detail,
}: Readonly<{
  icon: IconName;
  name: string;
  value?: number;
  warn?: boolean;
  detail?: { used: number; total: number; note?: string };
}>) {
  const { t } = useI18n();
  const m = t.monitor;
  const [open, setOpen] = useState(false);
  const id = useId();
  const reading = value === undefined;
  const cells = (
    <>
      <Icon name={icon} size="sm" />
      <span>{name}</span>
      {reading ? (
        <span className={styles.skel} />
      ) : (
        <span className={`${styles.meter} ${warn ? styles.warnBar : ""}`}>
          <i style={{ width: `${Math.min(100, value)}%` }} />
        </span>
      )}
      {reading ? (
        <span className={styles.readingCell}>{m.reading}</span>
      ) : (
        <span
          className={`${styles.value} ${warn ? styles.warnValue : ""}`}
        >{`${value}%`}</span>
      )}
      {detail && !reading ? (
        <span className={`${styles.chev} ${open ? styles.chevOpen : ""}`}>
          <Icon name="chevron-down" size="sm" />
        </span>
      ) : (
        !reading && <span />
      )}
    </>
  );
  if (!detail || reading) return <div className={styles.useRow}>{cells}</div>;
  return (
    <>
      <button
        type="button"
        className={`${styles.useRow} ${styles.useBtn} ${open ? styles.useOpen : ""}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        {cells}
      </button>
      <div id={id} className={styles.useDetail} hidden={!open}>
        <dl>
          <dt>{m.memUsed}</dt>
          <dd>{gib(detail.used)} GB</dd>
          <dt>{m.memTotal}</dt>
          <dd>{gib(detail.total)} GB</dd>
          <dt>{m.memFree}</dt>
          <dd>{gib(Math.max(0, detail.total - detail.used))} GB</dd>
        </dl>
        {detail.note && <p>{detail.note}</p>}
      </div>
    </>
  );
}
