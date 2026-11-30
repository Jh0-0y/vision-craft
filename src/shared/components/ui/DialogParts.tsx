import type { ReactNode } from "react";

import styles from "@/shared/components/ui/DialogParts.module.css";
import { Radio } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Tooltip from "@/shared/components/ui/Tooltip";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** D9: the primary button stays on while only values are wrong; pressing it lands on the first one.
 * Returns true when it moved focus (the caller then does not run). */
export function focusFirstInvalid(root: ParentNode | null | undefined) {
  const bad = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
  bad?.focus();
  return !!bad;
}

/** D3 group: a small heading over a grey box of rows. `locked`: a lock at the heading's end (D9 잠김). */
export function Group({
  title,
  extra,
  danger,
  locked,
  children,
}: Readonly<{
  title?: ReactNode;
  extra?: ReactNode;
  /** D3-17: the red box for what can't be undone, kept apart from other rows. */
  danger?: boolean;
  locked?: boolean;
  children: ReactNode;
}>) {
  const { t } = useI18n();
  return (
    <section className={styles.group}>
      {(title || locked) && (
        <h3 className={styles.groupTitle}>
          {title}
          {extra && <span className={styles.extra}>{extra}</span>}
          {locked && (
            <Tooltip label={t.dialog.locked}>
              <span
                className={styles.lock}
                role="img"
                tabIndex={0}
                aria-label={t.dialog.locked}
              >
                <Icon name="lock" size="sm" />
              </span>
            </Tooltip>
          )}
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

/** D9 row: label and a short line on the left, the value on the right (96 number · 160 `short` ·
 * 240 select or text); the error line goes under the whole row and the label stays as it is.
 * `sub`: a value that belongs to the row above, indented 32. `changed`: a dot (differs from default).
 * `off`: the label greys with the value. */
export function Row({
  label,
  help,
  error,
  wide,
  sub,
  short,
  changed,
  off,
  children,
}: Readonly<{
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  /** Label above, value below (chips, long lists). */
  wide?: boolean;
  sub?: boolean;
  short?: boolean;
  changed?: boolean;
  off?: boolean;
  children?: ReactNode;
}>) {
  const { t } = useI18n();
  return (
    <div
      className={`${styles.row} ${wide ? styles.wide : ""} ${sub ? styles.sub : ""} ${short ? styles.short : ""} ${off ? styles.rowOff : ""}`}
    >
      <div className={styles.l}>
        <b>
          {label}
          {changed && (
            <i
              className={styles.dot}
              role="img"
              aria-label={t.dialog.changed}
            />
          )}
        </b>
        {help && <span className={styles.help}>{help}</span>}
      </div>
      {children !== undefined && <div className={styles.c}>{children}</div>}
      {error && (
        <span className={styles.err}>
          <Icon name="alert-circle" size="sm" />
          {error}
        </span>
      )}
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

/** D9 advanced box: always last, folded at first. The head says "defaults" or how many changed;
 * open and changed, it offers "restore defaults". */
export function Advanced({
  title,
  note,
  changed,
  open,
  onToggle,
  onReset,
  children,
}: Readonly<{
  title?: ReactNode;
  /** Overrides the default "defaults" / "N changed" note. */
  note?: ReactNode;
  changed?: number;
  open: boolean;
  onToggle: () => void;
  onReset?: () => void;
  children: ReactNode;
}>) {
  const { t } = useI18n();
  const n = changed ?? 0;
  return (
    <div className={styles.box}>
      <div className={styles.advHead} data-open={open || undefined}>
        <button
          type="button"
          className={styles.advToggle}
          aria-expanded={open}
          onClick={onToggle}
        >
          <Icon name={open ? "chevron-down" : "chevron-right"} size="sm" />
          <span className={styles.advTitle}>{title ?? t.dialog.advanced}</span>
        </button>
        {open && n > 0 && onReset && (
          <button type="button" className={styles.advReset} onClick={onReset}>
            {t.dialog.advancedReset}
          </button>
        )}
        <span className={n > 0 ? styles.advChanged : styles.help}>
          {note ??
            (n > 0 ? t.dialog.advancedChanged(n) : t.dialog.advancedSame)}
        </span>
      </div>
      {open && <div className={styles.advBody}>{children}</div>}
    </div>
  );
}

/** D9 band: what is wrong, how to fix it, one action at the end.
 * `flush` = right under a page head (D8): full width, no corners, rule below. */
export function Band({
  tone = "info",
  title,
  action,
  flush,
  children,
}: Readonly<{
  tone?: "info" | "warning" | "danger" | "neutral";
  title?: ReactNode;
  action?: ReactNode;
  flush?: boolean;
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
      className={`${styles.band} ${styles[tone]} ${flush ? styles.flush : ""}`}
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
