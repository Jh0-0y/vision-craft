import { tileFieldsOk, tileOk } from "@/domain/training/components/TileFields";
import styles from "@/domain/validation/components/Evaluate.module.css";
import { NumberInput } from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { sizeOk } from "@/utils/autolabel";
import type { Combo } from "@/utils/evaluate";
import { overlapOk } from "@/utils/trainingSet";

export const comboOk = (c: Pick<Combo, "mode" | "size" | "overlap">) =>
  c.mode === "full" ? sizeOk(c.size) : tileFieldsOk(c.size, c.overlap);

/** What is wrong with a combo's values, one sentence per wrong field (D9: under its row). */
export function useComboErrors() {
  const { t } = useI18n();
  const ns = t.trainingSets.sheet;
  return (c: Pick<Combo, "mode" | "size" | "overlap">) => ({
    size:
      c.mode === "full"
        ? sizeOk(c.size)
          ? null
          : t.autolabel.sizeBad
        : tileOk(c.size, 1920)
          ? null
          : ns.tileBad(1920),
    overlap:
      c.mode === "tiled" &&
      tileOk(c.size, 1920) &&
      !overlapOk(c.size, c.overlap)
        ? ns.overlapBad(c.size)
        : null,
  });
}

/** Tile Size typed: the overlap follows a valid tile down so it stays within half of it (the
 * training sheet's rule); values typed on the way (6, 64 …) and a start overlap leave it alone. */
export const tileChange = (v: number, overlap: number, auto?: boolean) =>
  !auto && tileOk(v, 1920) && overlap > v / 2
    ? { size: v, overlap: Math.floor(v / 2) }
    : { size: v };

/** UI-50 table cell, D9 boxes: Full → Image Size; Tiled → Tile Size and overlap, each 96 wide with
 * px inside. `disabled` (the mode not picked) keeps the values in the off colour, never
 * marked wrong. */
export default function SizeFields({
  mode,
  size,
  overlap,
  onChange,
  auto,
  label,
  disabled,
}: Readonly<{
  mode: Combo["mode"];
  size: number;
  overlap: number;
  onChange: (part: { size?: number; overlap?: number }) => void;
  /** The overlap is the start value, following the size. */
  auto?: boolean;
  /** Accessible-name prefix (a model's name in the table). */
  label?: string;
  disabled?: boolean;
}>) {
  const { t } = useI18n();
  const errors = useComboErrors()({ mode, size, overlap });
  const name = (s: string) => (label ? `${label} ${s}` : s);
  const num = (v: number) => (Number.isNaN(v) ? null : v);
  if (mode === "full")
    return (
      <NumberInput
        label={name(t.terms.imageSize.name)}
        unit="px"
        value={num(size)}
        min={320}
        max={1920}
        step={32}
        invalid={!disabled && !!errors.size}
        disabled={disabled}
        onChange={(size) => onChange({ size })}
        onClear={() => onChange({ size: NaN })}
      />
    );
  return (
    <span className={styles.fl}>
      <NumberInput
        label={name(t.terms.tileSize.name)}
        unit="px"
        value={num(size)}
        min={320}
        max={1920}
        step={32}
        invalid={!disabled && !!errors.size}
        disabled={disabled}
        onChange={(v) => onChange(tileChange(v, overlap, auto))}
        onClear={() => onChange({ size: NaN })}
      />
      <NumberInput
        label={name(t.terms.overlapPx.name)}
        unit="px"
        value={num(overlap)}
        min={0}
        max={Number.isNaN(size) ? undefined : Math.floor(size / 2)}
        step={32}
        invalid={!disabled && !!errors.overlap}
        disabled={disabled}
        onChange={(overlap) => onChange({ overlap })}
        onClear={() => onChange({ overlap: NaN })}
      />
    </span>
  );
}
