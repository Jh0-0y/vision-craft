import {
  TileFields,
  tileFieldsOk,
} from "@/domain/training/components/TileFields";
import styles from "@/domain/validation/components/Evaluate.module.css";
import { NumberInput } from "@/shared/components/ui/Field";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { sizeOk } from "@/utils/autolabel";
import type { Combo } from "@/utils/evaluate";

export const comboOk = (c: Pick<Combo, "mode" | "size" | "overlap">) =>
  c.mode === "full" ? sizeOk(c.size) : tileFieldsOk(c.size, c.overlap);

/** UI-49·50: Full → Image Size (320~1920 in 32s); Tiled → the training sheet's Tile Size and
 * overlap px fields (PM H12). */
export default function SizeFields({
  mode,
  size,
  overlap,
  onChange,
  auto,
  names,
  fit,
  label,
  disabled,
}: Readonly<{
  mode: Combo["mode"];
  size: number;
  overlap: number;
  onChange: (part: { size?: number; overlap?: number }) => void;
  /** The overlap is the start value, following the size. */
  auto?: boolean;
  /** Show the value names (UI-49); the table's column says them (UI-50). */
  names?: boolean;
  fit?: boolean;
  /** Accessible-name prefix (a model's name in the table). */
  label?: string;
  disabled?: boolean;
}>) {
  const { t } = useI18n();
  if (mode === "tiled")
    return (
      <span className={styles.fl}>
        <TileFields
          size={size}
          overlap={overlap}
          onChange={onChange}
          auto={auto}
          names={!!names}
          fit={fit}
          label={label}
          disabled={disabled}
        />
      </span>
    );
  const name = t.terms.imageSize.name;
  return (
    <span className={styles.fl}>
      {names && <Term id="imageSize" />}
      <NumberInput
        label={label ? `${label} ${name}` : name}
        value={Number.isNaN(size) ? null : size}
        min={320}
        max={1920}
        step={32}
        invalid={!sizeOk(size)}
        disabled={disabled}
        onChange={(size) => onChange({ size })}
        onClear={() => onChange({ size: NaN })}
      />
      <span className={styles.muted}>px</span>
    </span>
  );
}
