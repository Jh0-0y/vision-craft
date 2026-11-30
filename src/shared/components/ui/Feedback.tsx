import type { CSSProperties, ReactNode } from "react";

import styles from "@/shared/components/ui/Feedback.module.css";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Thin bar. `max` 0 shows an empty track. `done` turns it green; failure never colours it.
 * `value` null: the size is not known yet, one moving bar (D9 #22). */
export function ProgressBar({
  value,
  max,
  label,
  done,
}: Readonly<{
  value: number | null;
  max: number;
  label: string;
  done?: boolean;
}>) {
  if (value === null) {
    return (
      <div
        className={`${styles.track} ${styles.indeterminate}`}
        role="progressbar"
        aria-label={label}
      >
        <i />
      </div>
    );
  }
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div
      className={`${styles.track} ${done ? styles.done : ""}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Grey placeholder line while something loads (instead of an empty state). */
export function Skeleton({
  width,
}: Readonly<{ width?: CSSProperties["width"] }>) {
  return <span className={styles.skel} style={{ width }} aria-hidden="true" />;
}

/** Centered message for an empty or filtered-out area: icon tile, title, text, one main action. */
export function EmptyState({
  icon,
  title,
  text,
  actions,
}: Readonly<{
  icon: IconName;
  title: ReactNode;
  text?: ReactNode;
  actions?: ReactNode;
}>) {
  return (
    <div className={styles.empty}>
      <div className={styles.tile}>
        <Icon name={icon} size="lg" />
      </div>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}

const TOAST_ICON = {
  ok: "check-circle",
  err: "alert-circle",
  info: "info",
  warn: "alert-triangle",
} as const;

/** Card in the `Toaster` stack. The close X is always there when `onClose` is given.
 * With `ms` a thin bar shows the time left; it stops while hovered or focused and
 * `onClose` runs when it runs out. A failure is an alert (D9 #5). */
export function Toast({
  tone = "ok",
  title,
  text,
  actions,
  ms,
  onClose,
}: Readonly<{
  tone?: "ok" | "err" | "info" | "warn";
  title: ReactNode;
  text?: ReactNode;
  actions?: ReactNode;
  ms?: number;
  onClose?: () => void;
}>) {
  const { t } = useI18n();
  return (
    <div className={styles.toast} role={tone === "err" ? "alert" : "status"}>
      {ms !== undefined && (
        <span
          className={styles.tm}
          style={{ animationDuration: `${ms}ms` }}
          onAnimationEnd={onClose}
          aria-hidden="true"
        />
      )}
      <span className={`${styles.ti} ${styles[tone]}`}>
        <Icon name={TOAST_ICON[tone]} />
      </span>
      <div className={styles.grow}>
        <b>{title}</b>
        {text && <p>{text}</p>}
        {actions && <div className={styles.acts}>{actions}</div>}
      </div>
      {onClose && (
        <button
          type="button"
          className={styles.x}
          aria-label={t.notify.job.close}
          onClick={onClose}
        >
          <Icon name="close" size="sm" />
        </button>
      )}
    </div>
  );
}

/** Banner (`.banner`) across the top of the body: info, warning or danger, an optional button at the end. */
export function Note({
  tone = "info",
  actions,
  children,
}: Readonly<{
  tone?: "info" | "warning" | "danger";
  actions?: ReactNode;
  children: ReactNode;
}>) {
  const icon =
    tone === "info"
      ? "info"
      : tone === "warning"
        ? "alert-triangle"
        : "alert-circle";
  return (
    <div className={`${styles.note} ${styles[tone]}`}>
      <Icon name={icon} size="sm" />
      <div className={styles.grow}>{children}</div>
      {actions}
    </div>
  );
}
