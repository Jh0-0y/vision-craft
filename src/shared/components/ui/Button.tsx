import type { ButtonHTMLAttributes, Ref } from "react";

import styles from "@/shared/components/ui/Button.module.css";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import Tooltip from "@/shared/components/ui/Tooltip";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "plain" | "danger" | "destructive";
  icon?: IconName;
  /** `lg`: the taller button at the foot of a first-run screen (.btn.lg). */
  size?: "lg";
  /** Loading: keeps its width, shows a spinner, ignores clicks. */
  busy?: boolean;
  /** Focus goes back here (React 19 passes it as a prop). */
  ref?: Ref<HTMLButtonElement>;
};

/** Push button. `type` defaults to "button" so it never submits by accident. */
export default function Button({
  variant = "default",
  icon,
  size,
  busy,
  className,
  children,
  type = "button",
  onClick,
  ...rest
}: Readonly<Props>) {
  return (
    <button
      type={type}
      className={`${styles.btn} ${styles[variant] ?? ""} ${size ? styles[size] : ""} ${busy ? styles.busy : ""} ${className ?? ""}`}
      aria-busy={busy || undefined}
      // pointer-events stops the mouse; this stops Enter and Space.
      onClick={busy ? undefined : onClick}
      {...rest}
    >
      {icon && <Icon name={icon} size="sm" />}
      {children}
      {busy && <Spinner />}
    </button>
  );
}

/** The one inline spinner (the busy button's). */
export function Spinner() {
  return <span className={styles.spinner} aria-hidden="true" />;
}

/** Icon-only button. `label` is its accessible name and tooltip.
 * `bar` is the borderless top-bar look (.tbtn); `dot` marks something new. */
export function IconButton({
  icon,
  label,
  pressed,
  variant = "default",
  dot,
  className,
  type = "button",
  ...rest
}: Readonly<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    icon: IconName;
    label: string;
    pressed?: boolean;
    variant?: "default" | "bar";
    dot?: boolean;
  }
>) {
  const look = variant === "bar" ? styles.bar : `${styles.btn} ${styles.ico}`;
  return (
    <Tooltip label={label}>
      <button
        type={type}
        aria-label={label}
        aria-pressed={pressed}
        className={`${look} ${className ?? ""}`}
        {...rest}
      >
        <Icon name={icon} size="sm" />
        {dot && <span className={styles.dot} aria-hidden="true" />}
      </button>
    </Tooltip>
  );
}
