import type { ButtonHTMLAttributes } from "react";

import styles from "@/shared/components/ui/Button.module.css";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import Tooltip from "@/shared/components/ui/Tooltip";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "plain" | "danger" | "destructive";
  icon?: IconName;
};

/** Push button. `type` defaults to "button" so it never submits by accident. */
export default function Button({
  variant = "default",
  icon,
  className,
  children,
  type = "button",
  ...rest
}: Readonly<Props>) {
  return (
    <button
      type={type}
      className={`${styles.btn} ${styles[variant] ?? ""} ${className ?? ""}`}
      {...rest}
    >
      {icon && <Icon name={icon} size="sm" />}
      {children}
    </button>
  );
}

/** Icon-only button. `label` is its accessible name and tooltip. */
export function IconButton({
  icon,
  label,
  pressed,
  className,
  type = "button",
  ...rest
}: Readonly<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    icon: IconName;
    label: string;
    pressed?: boolean;
  }
>) {
  return (
    <Tooltip label={label}>
      <button
        type={type}
        aria-label={label}
        aria-pressed={pressed}
        className={`${styles.ibtn} ${className ?? ""}`}
        {...rest}
      >
        <Icon name={icon} />
      </button>
    </Tooltip>
  );
}
