import type { ReactNode } from "react";

import styles from "@/shared/components/ui/Feedback.module.css";
import Icon, { type IconName } from "@/shared/components/ui/Icon";

/** Thin determinate bar. `max` 0 shows an empty track. */
export function ProgressBar({
  value,
  max,
  label,
}: Readonly<{ value: number; max: number; label: string }>) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div
      className={styles.track}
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

/** Centered message for an empty or filtered-out area. */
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
      <Icon name={icon} size="xl" />
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}

/** Floating card at the bottom right (H23, notices with an action). */
export function Toast({
  icon = "check-circle",
  title,
  text,
  actions,
}: Readonly<{
  icon?: IconName;
  title: ReactNode;
  text?: ReactNode;
  actions?: ReactNode;
}>) {
  return (
    <div className={styles.toast} role="status">
      <div className={styles.toastTitle}>
        <Icon name={icon} size="sm" />
        <b>{title}</b>
      </div>
      {text && <div className={styles.muted}>{text}</div>}
      {actions && <div className={styles.toastActions}>{actions}</div>}
    </div>
  );
}

/** Inline note: info (blue) or warning (amber). */
export function Note({
  tone = "info",
  children,
}: Readonly<{ tone?: "info" | "warning" | "danger"; children: ReactNode }>) {
  const icon = tone === "info" ? "info" : "alert-triangle";
  return (
    <div className={`${styles.note} ${styles[tone]}`}>
      <Icon name={icon} size="sm" />
      <div>{children}</div>
    </div>
  );
}
