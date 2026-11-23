import styles from "@/domain/training/components/Training.module.css";
import type { Epoch } from "@/domain/training/apis/run.dto";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { linePoints, rangeOf, withLoss } from "@/utils/trainingRun";

const W = 400;
const H = 140;

type Series = { key: string; label: string; color: string; dash?: boolean };

function Chart({
  title,
  hint,
  epochs,
  total,
  series,
}: Readonly<{
  title: string;
  hint: string;
  epochs: Epoch[];
  total: number;
  series: Series[];
}>) {
  const { t } = useI18n();
  const last = epochs.at(-1)?.epoch ?? 0;
  const range = rangeOf(
    epochs,
    series.map((s) => s.key),
  );
  const label = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(2));

  return (
    <figure
      className={styles.chartc}
      aria-label={t.training.chartLabel(title, last)}
    >
      <div className={styles.ch}>
        <b>{title}</b>
        <span className={styles.hint}>{hint}</span>
        <div className={styles.legend}>
          {series.map((s) => (
            <span key={s.key} style={{ "--c": s.color } as React.CSSProperties}>
              <i className={s.dash ? styles.dash : undefined} />
              {s.label}
            </span>
          ))}
        </div>
      </div>
      {epochs.length === 0 ? (
        <span className={styles.empty}>{t.training.noEpochYet}</span>
      ) : (
        <svg viewBox={`-28 -6 ${W + 34} ${H + 24}`} aria-hidden="true">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line
                className={styles.grid}
                x1={0}
                x2={W}
                y1={H * f}
                y2={H * f}
              />
              <text
                className={styles.axis}
                x={-6}
                y={H * f + 4}
                textAnchor="end"
              >
                {label(range[1] - (range[1] - range[0]) * f)}
              </text>
            </g>
          ))}
          <text className={styles.axis} x={0} y={H + 16}>
            1
          </text>
          <text className={styles.axis} x={W} y={H + 16} textAnchor="end">
            {total}
          </text>
          {series.map((s) => (
            <polyline
              key={s.key}
              className={`${styles.line} ${s.dash ? styles.dashed : ""}`}
              style={{ "--c": s.color } as React.CSSProperties}
              points={linePoints(epochs, s.key, total, range, W, H)}
            />
          ))}
        </svg>
      )}
    </figure>
  );
}

/** S12 / S13 graphs: train loss (summed) and val mAP. */
export default function RunCharts({
  epochs,
  total,
}: Readonly<{ epochs: Epoch[]; total: number }>) {
  const { t } = useI18n();
  const es = withLoss(epochs);
  return (
    <div className={styles.charts}>
      <Chart
        title={t.training.loss}
        hint={t.training.lossHint}
        epochs={es}
        total={total}
        series={[{ key: "loss", label: "train", color: "var(--chart-1)" }]}
      />
      <Chart
        title={t.training.map}
        hint={t.training.mapHint}
        epochs={es}
        total={total}
        series={[
          { key: "mAP50", label: "mAP50", color: "var(--chart-3)" },
          { key: "mAP50-95", label: "mAP50-95", color: "var(--chart-4)" },
        ]}
      />
    </div>
  );
}
