import type {
  ComponentProps,
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";

import styles from "@/shared/components/ui/Field.module.css";
import Icon, { type IconName } from "@/shared/components/ui/Icon";

/** Form row (`.field2`): label on the left, control with one line of help, error or warning under it.
 * `group`: for a control that names itself (Segmented), so the label isn't wrapped around its buttons.
 * `stacked`: label above, for a narrow side panel. */
export function Field({
  label,
  group,
  stacked,
  help,
  error,
  warning,
  children,
}: Readonly<{
  label: ReactNode;
  group?: boolean;
  stacked?: boolean;
  help?: ReactNode;
  error?: ReactNode;
  warning?: ReactNode;
  children: ReactNode;
}>) {
  const Tag = group ? "div" : "label";
  const line = error ? "error" : warning ? "warning" : help ? "help" : null;
  return (
    <Tag className={stacked ? styles.stacked : styles.field}>
      <span className={styles.label}>{label}</span>
      <span className={styles.ctl}>
        {children}
        {line && (
          <span className={styles[line]} role={error ? "alert" : undefined}>
            {line !== "help" && (
              <Icon
                name={error ? "alert-circle" : "alert-triangle"}
                size="sm"
              />
            )}
            <span>{error ?? warning ?? help}</span>
          </span>
        )}
      </span>
    </Tag>
  );
}

/** `<input>` drawn as `.inp`. `icon` goes before the value; `busy` greys it and spins at the end.
 * Errors: `aria-invalid`. */
export function TextInput({
  className,
  icon,
  busy,
  ...rest
}: Readonly<ComponentProps<"input"> & { icon?: IconName; busy?: boolean }>) {
  if (!icon && !busy) {
    return <input className={`${styles.input} ${className ?? ""}`} {...rest} />;
  }
  return (
    <span
      className={`${styles.input} ${styles.box} ${busy ? styles.busy : ""} ${className ?? ""}`}
    >
      {icon && <Icon name={icon} size="sm" />}
      <input aria-busy={busy || undefined} {...rest} />
    </span>
  );
}

/** D9 number field: one 96 × control-height box, the value right-aligned, `unit` inside on the right.
 * No steppers: ↑ ↓ move one `step`, ⇧↑ ⇧↓ ten. With `onClear`, emptying the field calls it and a
 * `null` value shows `placeholder`. */
export function NumberInput({
  value,
  onChange,
  onClear,
  placeholder,
  min,
  max,
  step = 1,
  unit,
  label,
  invalid,
  disabled,
  id,
}: Readonly<{
  value: number | null;
  onChange: (v: number) => void;
  onClear?: () => void;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: ReactNode;
  /** Accessible name when no Field label wraps it. */
  label?: string;
  invalid?: boolean;
  disabled?: boolean;
  id?: string;
}>) {
  const clamp = (v: number) =>
    Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  return (
    <span
      className={`${styles.num} ${invalid ? styles.invalid : ""} ${disabled ? styles.off : ""}`}
    >
      <input
        id={id}
        type="number"
        aria-label={label}
        aria-invalid={invalid || undefined}
        value={value ?? ""}
        placeholder={placeholder}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onKeyDown={(e) => {
          if (!e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown"))
            return;
          e.preventDefault();
          const by = (e.key === "ArrowUp" ? 10 : -10) * step;
          onChange(clamp((value ?? min ?? 0) + by));
        }}
        onChange={(e) => {
          const v = e.target.valueAsNumber;
          if (!Number.isNaN(v)) onChange(v);
          else if (onClear && e.target.value === "") onClear();
        }}
      />
      {unit != null && <span className={styles.unit}>{unit}</span>}
    </span>
  );
}

/** Native select (keeps the OS list and keyboard) drawn as the closed `.sel2` pop-up button. */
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

/** Check box (`.cb`): a native checkbox drawn 16px, the label text clickable too. */
export function Checkbox({
  label,
  className,
  ...rest
}: Readonly<
  Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode }
>) {
  return (
    <label className={`${styles.check} ${className ?? ""}`}>
      <span className={styles.box16}>
        <input type="checkbox" className={styles.cb} {...rest} />
        <Icon name="check" size="sm" />
      </span>
      <span>{label}</span>
    </label>
  );
}

/** Radio (`.radio`). Group them with the same `name`. */
export function Radio({
  label,
  className,
  ...rest
}: Readonly<
  Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode }
>) {
  return (
    <label className={`${styles.check} ${className ?? ""}`}>
      <span className={styles.box16}>
        <input type="radio" className={styles.radio} {...rest} />
      </span>
      <span>{label}</span>
    </label>
  );
}

/** On/off switch (`.switch`, 32×18): a button with role="switch". */
export function Switch({
  checked,
  onChange,
  label,
  className,
  ...rest
}: Readonly<
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> & {
    checked: boolean;
    onChange: (v: boolean) => void;
    label: ReactNode;
  }
>) {
  return (
    <label className={`${styles.check} ${className ?? ""}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={styles.switch}
        onClick={() => onChange(!checked)}
        {...rest}
      />
      {label != null && <span>{label}</span>}
    </label>
  );
}
