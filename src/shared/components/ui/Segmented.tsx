import styles from "@/shared/components/ui/Segmented.module.css";

/** Segmented control (`.seg`): one of a few options, each a toggle button. */
export default function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: Readonly<{
  label: string;
  options: { value: T; label: string; title?: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  /** Every option off (a locked setting). */
  disabled?: boolean;
}>) {
  return (
    <div className={styles.seg} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          title={o.title}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
