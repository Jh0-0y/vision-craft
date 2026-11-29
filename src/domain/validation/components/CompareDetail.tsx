import { useState } from "react";

import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import RunChart from "@/domain/training/components/RunChart";
import runs from "@/domain/training/components/Runs.module.css";
import { Pic } from "@/domain/training/components/SetDetail";
import sets from "@/domain/training/components/TrainingSets.module.css";
import type {
  ValDetail,
  WrongBox,
  WrongImage,
} from "@/domain/validation/apis/validation.dto";
import styles from "@/domain/validation/components/Compare.module.css";
import Button from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import { Band } from "@/shared/components/ui/DialogParts";
import { EmptyState } from "@/shared/components/ui/Feedback";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { mediaUrl } from "@/utils/media";
import { shade } from "@/utils/evaluate";

const windows = navigator.userAgent.includes("Windows");

/** UI-52: one compared row's curves, confusion matrix and wrong images. */
export default function CompareDetail({
  session,
  detail,
  classes,
  onOpenImage,
}: Readonly<{
  session: string;
  detail: ValDetail | null;
  /** The project's classes, for box colours by name. */
  classes: LabelClass[];
  onOpenImage: (imageId: string) => void;
}>) {
  const { t } = useI18n();
  const dt = t.evaluate.detail;
  const [hover, setHover] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  if (!detail?.curves)
    return <EmptyState icon="chart-line" title={dt.noDetail} />;

  const c = detail.curves;
  // Step i (1..100) is conf i/100; conf 0 is left out (RunChart counts from 1).
  const lines = [
    { key: "p", name: "Precision", color: "var(--chart-1)", v: c.precision },
    { key: "r", name: "Recall", color: "var(--chart-2)", v: c.recall },
    { key: "f", name: "F1", color: "var(--chart-3)", v: c.f1 },
  ].map((l) => ({ ...l, values: l.v.slice(1) }));
  const labels = detail.confusion?.labels ?? [];
  const nameOf = (cls: number) => labels[cls] ?? String(cls);
  const wrong = detail.wrong_images ?? [];

  return (
    <div className={styles.detail}>
      <div className={styles.grid}>
        <RunChart
          title={dt.curves}
          lines={lines}
          axis={[0, 1]}
          total={100}
          digits={2}
          hover={hover}
          tipped={hover !== null}
          tip={(i) => lines.map((l) => [l.name, l.values[i - 1].toFixed(2)])}
          onHover={(i) => setHover(i)}
          x={{
            name: t.terms.confidence.name,
            label: (i) => String(+(i / 100).toFixed(2)),
          }}
        />
        <Matrix detail={detail} />
      </div>
      <section className={runs.ccard}>
        <div className={runs.ch}>
          <b>{dt.wrong}</b>
          {(detail.wrong_images_total ?? 0) > wrong.length && (
            <span className={runs.muted}>
              {dt.wrongOf(wrong.length, detail.wrong_images_total!)}
            </span>
          )}
        </div>
        {wrong.length === 0 ? (
          <p className={runs.muted}>{dt.noWrong}</p>
        ) : (
          <ul className={`${sets.pkgrid} ${styles.wgrid}`}>
            {wrong.map((w, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`${sets.pk} ${sets.rthumb}`}
                  onClick={() => setOpen(i)}
                  onDoubleClick={() => w.image_id && onOpenImage(w.image_id)}
                >
                  <span className={sets.pkImg}>
                    {w.image_id && w.width && w.height ? (
                      <Pic
                        src={mediaUrl(session, w.image_id, {
                          thumb: true,
                          windows,
                        })}
                        width={w.width}
                        height={w.height}
                        boxes={[]}
                        colorOf={() => undefined}
                        cell={4 / 3}
                      />
                    ) : null}
                    <span className={sets.rbadge}>
                      <Badge tone="neutral">{badge(w)}</Badge>
                    </span>
                  </span>
                  <span className={sets.pkName}>{w.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {open !== null && wrong[open] && (
        <Overlay
          session={session}
          image={wrong[open]}
          nameOf={nameOf}
          colorOf={(cls) =>
            classes.find(
              (k) => k.name.toLowerCase() === nameOf(cls).toLowerCase(),
            )?.color
          }
          at={open + 1}
          total={wrong.length}
          onPrev={open > 0 ? () => setOpen(open - 1) : undefined}
          onNext={open < wrong.length - 1 ? () => setOpen(open + 1) : undefined}
          onOpenImage={onOpenImage}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** "FP 4", "FN 3" or "FP 1 · FN 1" (a wrong class counts once in each). */
const badge = (w: WrongImage) =>
  [w.fp > 0 && `FP ${w.fp}`, w.fn > 0 && `FN ${w.fn}`]
    .filter(Boolean)
    .join(" · ");

function Matrix({ detail }: Readonly<{ detail: ValDetail }>) {
  const { t } = useI18n();
  const dt = t.evaluate.detail;
  const [hover, setHover] = useState<[number, number] | null>(null);
  const cm = detail.confusion;
  const m = cm?.matrix;
  if (!cm || !m)
    return (
      <section className={runs.ccard}>
        <div className={runs.ch}>
          <b>{dt.matrix}</b>
        </div>
        <p className={runs.muted}>{dt.matrixDropped}</p>
      </section>
    );
  const n = m.length - 1;
  // shortcut: classes with no truth and no prediction are left out (a COCO model has 80); a
  // scrolling grid if people want them all.
  const keep = m
    .map((_, i) => i)
    .filter(
      (i) => i === n || m[i].some((v) => v > 0) || m.some((r) => r[i] > 0),
    );
  const label = (i: number) => (i === n ? dt.bg : cm.labels[i]);
  const max = Math.max(1, ...m.flat());
  return (
    <section className={`${runs.ccard} ${styles.cm}`}>
      <div className={runs.ch}>
        <b>{dt.matrix}</b>
        <span className={runs.muted}>{dt.basis(cm.conf, cm.iou)}</span>
        <span className={styles.scale} aria-hidden="true">
          <span className={runs.num}>0</span>
          {[10, 22, 36, 54, 72].map((a) => (
            <i key={a} style={{ "--a": `${a}%` } as React.CSSProperties} />
          ))}
          <span className={runs.num}>{max}</span>
        </span>
      </div>
      <div className={styles.cmwrap}>
        <span className={styles.axx}>{dt.predicted}</span>
        <span className={styles.axy}>{dt.truth}</span>
        <table
          className={styles.cmg}
          aria-label={`${dt.matrix}: ${dt.truth} × ${dt.predicted}`}
        >
          <thead>
            <tr>
              <td />
              {keep.map((j) => (
                <th key={j} scope="col" className={styles.cx}>
                  {label(j)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keep.map((i) => (
              <tr key={i}>
                <th scope="row" className={styles.cy}>
                  {label(i)}
                </th>
                {keep.map((j) => {
                  const v = m[i][j];
                  const on = hover?.[0] === i && hover[1] === j;
                  return (
                    <td
                      key={j}
                      className={`${styles.cmc} ${on ? styles.on : ""}`}
                      style={
                        { "--a": `${shade(v, max)}%` } as React.CSSProperties
                      }
                      title={dt.cell(label(i), label(j), v)}
                      onMouseEnter={() => setHover([i, j])}
                      onMouseLeave={() => setHover(null)}
                    >
                      <b className={runs.num}>{i === n && j === n ? "" : v}</b>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {keep.length < m.length && (
        <p className={runs.muted}>{dt.hiddenClasses(m.length - keep.length)}</p>
      )}
    </section>
  );
}

/** UI-52 ①: the image with truth (solid) and predictions (dashed). */
function Overlay({
  session,
  image,
  nameOf,
  colorOf,
  at,
  total,
  onPrev,
  onNext,
  onOpenImage,
  onClose,
}: Readonly<{
  session: string;
  image: WrongImage;
  at: number;
  total: number;
  nameOf: (cls: number) => string;
  colorOf: (cls: number) => number | undefined;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenImage: (imageId: string) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const dt = t.evaluate.detail;
  const { width: w, height: h, image_id: id } = image;
  const rects: {
    key: string;
    cls: number;
    xyxy: WrongBox["xyxy"];
    pred: boolean;
  }[] = image.boxes.flatMap((b, i) => {
    const own = {
      key: `${i}`,
      cls: b.cls,
      xyxy: b.xyxy,
      pred: b.kind !== "fn",
    };
    return b.kind === "wrong_class" && b.true_xyxy
      ? [
          own,
          {
            key: `${i}t`,
            cls: b.true_cls ?? b.cls,
            xyxy: b.true_xyxy,
            pred: false,
          },
        ]
      : [own];
  });
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <Dialog
      size="lg"
      title={image.name}
      description={
        <span className={styles.ovleg}>
          {image.fp > 0 && <b className={styles.fp}>FP {image.fp}</b>}
          {image.fn > 0 && <b className={styles.fn}>FN {image.fn}</b>}
          <span>
            <i />
            {dt.truth}
          </span>
          <span>
            <i className={styles.da} />
            {dt.predicted}
          </span>
        </span>
      }
      onClose={onClose}
      status={{ text: t.runs.plotOf(at, total) }}
      footer={
        <>
          <Button
            icon="chevron-left"
            aria-label={dt.prev}
            disabled={!onPrev}
            onClick={onPrev}
          >
            {t.runs.prev}
          </Button>
          <Button
            icon="chevron-right"
            aria-label={dt.next}
            disabled={!onNext}
            onClick={onNext}
          >
            {t.runs.next}
          </Button>
          <Button onClick={onClose}>{dt.close}</Button>
          <Button
            variant="primary"
            disabled={!id}
            onClick={() => id && onOpenImage(id)}
          >
            {dt.openImage}
          </Button>
        </>
      }
    >
      {id && w && h ? (
        <Pic
          src={mediaUrl(session, id, { windows })}
          width={w}
          height={h}
          boxes={[]}
          colorOf={() => undefined}
        >
          {rects.map((r) => {
            const color = colorOf(r.cls);
            const [x1, y1, x2, y2] = r.xyxy;
            return (
              <i
                key={r.key}
                className={`${styles.box} ${r.pred ? styles.da : ""}`}
                title={`${r.pred ? dt.predicted : dt.truth} ${nameOf(r.cls)}`}
                style={{
                  ...(color !== undefined ? swatch(color) : {}),
                  left: pct(x1, w),
                  top: pct(y1, h),
                  width: pct(x2 - x1, w),
                  height: pct(y2 - y1, h),
                }}
              />
            );
          })}
        </Pic>
      ) : (
        <Band tone="neutral">{dt.imageGone}</Band>
      )}
      {image.boxes.length === 0 && image.fp + image.fn > 0 && (
        <p className={runs.muted}>{dt.boxesDropped}</p>
      )}
    </Dialog>
  );
}
