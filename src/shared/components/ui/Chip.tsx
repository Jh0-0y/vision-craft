import type { ButtonHTMLAttributes, ReactNode } from "react";

import styles from "@/shared/components/ui/Chip.module.css";

/** Filter chip (`.fchip`): a toggle in a filter row, with an optional count. */
export function Chip({
  pressed,
  count,
  children,
  className,
  type = "button",
  ...rest
}: Readonly<
  ButtonHTMLAttributes<HTMLButtonElement> & { pressed: boolean; count?: number }
>) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={`${styles.chip} ${className ?? ""}`}
      {...rest}
    >
      {children}
      {count !== undefined && (
        <span className={styles.n}>{count.toLocaleString()}</span>
      )}
    </button>
  );
}

/** Status badge (`.pill`) in one of the six status colours. */
export function Badge({
  tone,
  children,
}: Readonly<{
  tone: "ok" | "warn" | "err" | "info" | "neutral" | "accent";
  children: ReactNode;
}>) {
  return <span className={`${styles.pill} ${styles[tone]}`}>{children}</span>;
}
