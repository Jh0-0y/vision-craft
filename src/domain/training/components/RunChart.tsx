import styles from "@/domain/training/components/Runs.module.css";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { ticksOf } from "@/utils/trainingRun";

export type ChartLine = {
  key: string;
  /** Drawn at the line's end (UI-42 Precision · Recall, UI-43 classes). */
  name?: string;
  /** A CSS colour, `var(--chart-1)` and the like. */
  color: string;
  /** Value of epoch i+1 at i. */
  values: (number | undefined)[];
};

const W = 600;
const H = 200;

/**
 * One chart of a run (UI-41·42·43): the raw value of every epoch (no smoothing), x fixed at
 * 0..total so a running line grows to the right, the last value at the end. `hover` is shared by
 * the charts of the page; only the chart that has it (`tipped`) shows the tooltip.
 */
export default function RunChart({
  title,
  lines,
  axis,
  total,
  digits,
  best,
  hover,
  tipped,
  tip,
  onHover,
  wide,
  x: xAxis,
}: Readonly<{
  title: string;
  lines: ChartLine[];
  axis: [number, number];
  total: number;
  digits: number;
  /** The best epoch, drawn as a hollow point with its value (mAP50-95). */
  best?: number | null;
  hover: number | null;
  tipped: boolean;
  tip?: (epoch: number) => [string, string][];
  onHover: (epoch: number | null, here: boolean) => void;
  wide?: boolean;
  /** Another x than epochs (UI-52 Confidence): its name and the label of step i (1..total). */
  x?: { name: string; label: (i: number) => string };
}>) {
  const { t } = useI18n();
  const [lo, hi] = axis;
  const last = Math.max(0, ...lines.map((l) => l.values.length));
  const x = (epoch: number) => (epoch / Math.max(1, total)) * 100;
  const y = (v: number) => (1 - (v - lo) / (hi - lo || 1)) * 100;
  const fmt = (v: number) => v.toFixed(digits);
  const at = (i: number) =>
    xAxis ? `${xAxis.name} ${xAxis.label(i)}` : t.runs.tipTitle(i);
  const tick = (v: number) =>
    hi >= 10
      ? v.toFixed(0)
      : hi >= 1
        ? v.toFixed(1)
        : String(+v.toPrecision(2));
  const points = (vs: (number | undefined)[]) =>
    vs
      .map((v, i) =>
        v === undefined
          ? null
          : `${((x(i + 1) / 100) * W).toFixed(1)},${((y(v) / 100) * H).toFixed(1)}`,
      )
      .filter(Boolean)
      .join(" ");
  const lastOf = (l: ChartLine) => {
    for (let i = l.values.length - 1; i >= 0; i--) {
      const v = l.values[i];
      if (v !== undefined) return { epoch: i + 1, v };
    }
    return null;
  };
  // End labels may sit on top of each other: push them 9% apart (design chartV).
  const ends = lines
    .map((l) => ({ l, end: lastOf(l) }))
    .filter((e) => e.end !== null) as {
    l: ChartLine;
    end: { epoch: number; v: number };
  }[];
  const tops = ends.map((e) => y(e.end.v));
  const order = tops.map((_, i) => i).sort((a, b) => tops[a] - tops[b]);
  for (let k = 1; k < order.length; k++) {
    const [p, c] = [order[k - 1], order[k]];
    if (tops[c] - tops[p] < 9) tops[c] = tops[p] + 9;
  }
  const bestV = best != null ? lines[0]?.values[best - 1] : undefined;
  const h = hover !== null && hover <= last ? hover : null;
  const ticks = ticksOf(axis);
  const xs = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(total * f));

  const fromMouse = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const ep = Math.round(((e.clientX - r.left) / r.width) * total);
    onHover(Math.min(last, Math.max(1, ep)), true);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && hover !== null) {
      e.stopPropagation();
      onHover(null, false);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const d = e.key === "ArrowLeft" ? -1 : 1;
      onHover(
        Math.min(last, Math.max(1, (h ?? last) + (h === null ? 0 : d))),
        true,
      );
    }
  };

  return (
    <div
      className={`${styles.ccard} ${wide ? styles.wide : ""}`}
      tabIndex={0}
      role="img"
      aria-label={xAxis ? title : t.runs.chartLabel(title, last)}
      onKeyDown={onKey}
      onBlur={() => tipped && onHover(null, false)}
    >
      <div className={styles.ch}>
        <b>{title}</b>
        <span className={styles.muted}>{last > 0 && at(h ?? last)}</span>
        {lines.length > 1 && (
          <span className={styles.legend}>
            {lines.map((l) => (
              <span key={l.key}>
                <i style={{ background: l.color }} />
                {l.name}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className={styles.cplot}>
        <div className={styles.yl}>
          {ticks.map((v) => (
            <span key={v} style={{ top: `${y(v)}%` }}>
              {tick(v)}
            </span>
          ))}
        </div>
        <div
          className={`${styles.pa} ${lines.some((l) => l.name) ? styles.endn : ""}`}
          onMouseMove={fromMouse}
          onMouseLeave={() => onHover(null, false)}
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {ticks.map((v) => (
              <line
                key={v}
                className={styles.gl}
                x1={0}
                x2={W}
                y1={(y(v) / 100) * H}
                y2={(y(v) / 100) * H}
              />
            ))}
            {lines.map((l) => (
              <polyline
                key={l.key}
                className={styles.ln}
                points={points(l.values)}
                style={{ stroke: l.color }}
              />
            ))}
          </svg>
          {h !== null && (
            <i className={styles.rule} style={{ left: `${x(h)}%` }} />
          )}
          {h !== null &&
            lines.map((l) => {
              const v = l.values[h - 1];
              return (
                v !== undefined && (
                  <i
                    key={l.key}
                    className={styles.pt}
                    style={{
                      left: `${x(h)}%`,
                      top: `${y(v)}%`,
                      background: l.color,
                    }}
                  />
                )
              );
            })}
          {best != null && bestV !== undefined && (
            <>
              <i
                className={styles.bestpt}
                style={{
                  left: `${x(best)}%`,
                  top: `${y(bestV)}%`,
                  borderColor: lines[0].color,
                }}
              />
              <b
                className={`${styles.pv} ${styles.pvBest}`}
                style={{ left: `${x(best)}%`, top: `${y(bestV)}%` }}
              >
                {fmt(bestV)}
              </b>
            </>
          )}
          {ends.map(({ l, end }, i) => (
            <span key={l.key}>
              <i
                className={styles.pt}
                style={{
                  left: `${x(end.epoch)}%`,
                  top: `${y(end.v)}%`,
                  background: l.color,
                }}
              />
              {(best == null || l !== lines[0]) && (
                <b
                  className={`${styles.pv} ${l.name ? styles.pvName : ""}`}
                  style={{ left: `${x(end.epoch)}%`, top: `${tops[i]}%` }}
                >
                  {l.name && (
                    <>
                      <i style={{ background: l.color }} />
                      <span>{l.name}</span>{" "}
                    </>
                  )}
                  <span className={styles.num}>{fmt(end.v)}</span>
                </b>
              )}
            </span>
          ))}
          {tipped && h !== null && tip && (
            <div
              className={`${styles.ctip} ${x(h) < 36 ? styles.ctipRight : ""}`}
              style={{ left: `${x(h)}%` }}
            >
              <b>{at(h)}</b>
              <div className={styles.kvs}>
                {tip(h).map(([k, v]) => (
                  <span key={k} className={styles.kv}>
                    <span>{k}</span>
                    <b className={styles.num}>{v}</b>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
        <div
          className={`${styles.xl} ${lines.some((l) => l.name) ? styles.endn : ""}`}
        >
          {xs.map((v, i) => (
            <span key={i} style={{ left: `${i * 25}%` }}>
              {xAxis ? xAxis.label(v) : v}
            </span>
          ))}
        </div>
      </div>
      <div className={styles.xt}>{xAxis?.name ?? t.runs.epoch}</div>
    </div>
  );
}
