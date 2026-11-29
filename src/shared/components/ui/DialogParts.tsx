import type { ReactNode } from "react";

import styles from "@/shared/components/ui/DialogParts.module.css";
import { Radio } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";

/** D3 group: a small heading over a grey box of rows. */
export function Group({
  title,
  extra,
  danger,
  children,
}: Readonly<{
  title?: ReactNode;
  extra?: ReactNode;
  /** D3-17: the red box for what can't be undone, kept apart from other rows. */
  danger?: boolean;
  children: ReactNode;
}>) {
  return (
    <section className={styles.group}>
      {title && (
        <h3 className={styles.groupTitle}>
          {title}
          {extra && <span className={styles.extra}>{extra}</span>}
        </h3>
      )}
      <div className={`${styles.box} ${danger ? styles.boxDanger : ""}`}>
        {children}
      </div>
    </section>
  );
}

/** The small heading used over a group and in the summary column. */
export function Heading({ children }: Readonly<{ children: ReactNode }>) {
  return <h3 className={styles.groupTitle}>{children}</h3>;
}

/** D3 row: label and a short line on the left, the value on the right; the error goes under the label. */
export function Row({
  label,
  help,
  error,
  wide,
  children,
}: Readonly<{
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  /** Label above, value below (chips, long lists). */
  wide?: boolean;
  children?: ReactNode;
}>) {
  return (
    <div className={`${styles.row} ${wide ? styles.wide : ""}`}>
      <div className={styles.l}>
        <b className={error ? styles.errLabel : undefined}>{label}</b>
        {help && <span className={styles.help}>{help}</span>}
        {error && (
          <span className={styles.err}>
            <Icon name="alert-circle" size="sm" />
            {error}
          </span>
        )}
      </div>
      {children !== undefined && <div className={styles.c}>{children}</div>}
    </div>
  );
}

/** A D3 row that is a radio: the circle, label and line on the left, a value on the right. */
export function RadioRow({
  label,
  help,
  value,
  ...radio
}: Readonly<
  Omit<Parameters<typeof Radio>[0], "label"> & {
    label: ReactNode;
    help?: ReactNode;
    value?: ReactNode;
  }
>) {
  return (
    <Radio
      {...radio}
      className={`${styles.row} ${styles.radioRow}`}
      label={
        <span className={styles.radioBody}>
          <span className={styles.l}>
            <b>{label}</b>
            {help && <span className={styles.help}>{help}</span>}
          </span>
          {value !== undefined && <span className={styles.help}>{value}</span>}
        </span>
      }
    />
  );
}

/** A padded line inside a group box that is not a label/value row (chips, a button with a note). */
export function Inset({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.inset}>{children}</div>;
}

/** D3 folded advanced settings: the head says "unchanged" or how many changed. */
export function Advanced({
  title,
  note,
  open,
  onToggle,
  children,
}: Readonly<{
  title: ReactNode;
  note: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}>) {
  return (
    <div className={styles.box}>
      <button
        type="button"
        className={styles.advHead}
        aria-expanded={open}
        onClick={onToggle}
      >
        <Icon name={open ? "chevron-down" : "chevron-right"} size="sm" />
        <span className={styles.advTitle}>{title}</span>
        <span className={styles.help}>{note}</span>
      </button>
      {open && <div className={styles.advBody}>{children}</div>}
    </div>
  );
}

/** D3 band at the top of the body: what is wrong, how to fix it, one button. */
export function Band({
  tone = "info",
  title,
  action,
  children,
}: Readonly<{
  tone?: "info" | "warning" | "danger" | "neutral";
  title?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}>) {
  const icon =
    tone === "warning"
      ? "alert-triangle"
      : tone === "danger"
        ? "alert-circle"
        : "info";
  return (
    <div
      className={`${styles.band} ${styles[tone]}`}
      role={tone === "danger" ? "alert" : undefined}
    >
      <Icon name={icon} size="sm" />
      <div className={styles.bandText}>
        {title && <b>{title}</b>}
        {children && <span>{children}</span>}
      </div>
      {action}
    </div>
  );
}

/** Summary column: key / value pairs. */
export function Kv({ rows }: Readonly<{ rows: [ReactNode, ReactNode][] }>) {
  return (
    <dl className={styles.kv}>
      {rows.map(([k, v], i) => (
        <div key={i} className={styles.kvRow}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** train : val bar. */
export function RatioBar({
  train,
  val,
  label,
}: Readonly<{ train: number; val: number; label: string }>) {
  return (
    <div className={styles.ratio} role="img" aria-label={label}>
      <span style={{ flexGrow: Math.max(train, 0) }} className={styles.train} />
      <span style={{ flexGrow: Math.max(val, 0) }} className={styles.val} />
    </div>
  );
}

export type StepMark = "now" | "done" | "error" | "todo";

/** D3 step list on the left of a wide sheet; any step can be pressed. */
export function StepRail({
  label,
  steps,
  onPick,
}: Readonly<{
  label: string;
  steps: { title: string; mark: StepMark }[];
  onPick: (i: number) => void;
}>) {
  return (
    <nav className={styles.rail} aria-label={label}>
      <ol>
        {steps.map((s, i) => (
          <li key={s.title}>
            <button
              type="button"
              className={`${styles.step} ${styles[s.mark] ?? ""}`}
              aria-current={s.mark === "now" ? "step" : undefined}
              aria-invalid={s.mark === "error" || undefined}
              onClick={() => onPick(i)}
            >
              <span className={styles.num}>
                {s.mark === "done" ? <Icon name="check" size="sm" /> : i + 1}
              </span>
              {s.title}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Alert body: grey box of lines, each with an icon; a danger line is what a delete takes away. */
export function Conseq({
  rows,
}: Readonly<{
  rows: {
    icon: Parameters<typeof Icon>[0]["name"];
    text: ReactNode;
    tone?: "danger";
  }[];
}>) {
  return (
    <ul className={styles.conseq}>
      {rows.map((r, i) => (
        <li key={i} className={r.tone && styles.gone}>
          <Icon name={r.icon} size="sm" />
          <span>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** A grey caption line in a dialog body. */
export function Caption({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.help}>{children}</span>;
}

/** D3 delete confirm body: what goes (red bin), what stays (check), then "can't be undone". */
export function DeleteConseq({
  gone,
  keep = [],
  note,
}: Readonly<{ gone: ReactNode[]; keep?: ReactNode[]; note?: ReactNode }>) {
  return (
    <>
      <Conseq
        rows={[
          ...gone.map((text) => ({
            icon: "trash" as const,
            text,
            tone: "danger" as const,
          })),
          ...keep.map((text) => ({ icon: "check-circle" as const, text })),
        ]}
      />
      {note && <Caption>{note}</Caption>}
    </>
  );
}
