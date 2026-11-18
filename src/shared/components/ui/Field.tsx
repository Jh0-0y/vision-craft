import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";

import styles from "@/shared/components/ui/Field.module.css";
import Icon from "@/shared/components/ui/Icon";

/** Label above a control (`.field`). */
export function Field({
  label,
  children,
}: Readonly<{ label: ReactNode; children: ReactNode }>) {
  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      {children}
    </label>
  );
}

export function TextInput({
  className,
  ...rest
}: Readonly<InputHTMLAttributes<HTMLInputElement>>) {
  return <input className={`${styles.input} ${className ?? ""}`} {...rest} />;
}

/** Native select (keeps the OS list and keyboard) drawn as the design's pop-up button. */
export function Select({
  className,
  ...rest
}: Readonly<SelectHTMLAttributes<HTMLSelectElement>>) {
  return (
    <span className={`${styles.select} ${className ?? ""}`}>
      <select {...rest} />
      <Icon name="chevron-down" size="sm" />
    </span>
  );
}

export function Checkbox({
  label,
  className,
  ...rest
}: Readonly<
  Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode }
>) {
  return (
    <label className={`${styles.check} ${className ?? ""}`}>
      <input type="checkbox" {...rest} />
      <span>{label}</span>
    </label>
  );
}
