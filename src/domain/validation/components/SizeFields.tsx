import styles from "@/domain/validation/components/Evaluate.module.css";
import { NumberInput } from "@/shared/components/ui/Field";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { sizeOk } from "@/utils/autolabel";
import type { Combo } from "@/utils/evaluate";

export const overlapOk = (v: number) =>
  Number.isInteger(v) && v >= 0 && v <= 50;
export const comboOk = (c: Pick<Combo, "mode" | "size" | "overlap">) =>
  sizeOk(c.size) && (c.mode === "full" || overlapOk(c.overlap));

/** UI-49·50: Full → Image Size; Tiled → Tile Size and Overlap. 320~1920 in 32s, 0~50 in 5s. */
export default function SizeFields({
  mode,
  size,
  overlap,
  onSize,
  onOverlap,
  names,
  label,
}: Readonly<{
  mode: Combo["mode"];
  size: number;
  overlap: number;
  onSize: (v: number) => void;
  onOverlap: (v: number) => void;
  /** Show the value names (UI-49); the table's column says them (UI-50). */
  names?: boolean;
  /** Accessible-name prefix (a model's name in the table). */
  label?: string;
}>) {
  const { t } = useI18n();
  const sizeTerm = mode === "tiled" ? "tileSize" : "imageSize";
  const name = (s: string) => (label ? `${label} ${s}` : s);
  return (
    <>
      <span className={styles.fl}>
        {names && <Term id={sizeTerm} />}
        <NumberInput
          label={name(t.terms[sizeTerm].name)}
          value={Number.isNaN(size) ? null : size}
          min={320}
          max={1920}
          step={32}
          invalid={!sizeOk(size)}
          onChange={onSize}
          onClear={() => onSize(NaN)}
        />
        <span className={styles.muted}>px</span>
      </span>
      {mode === "tiled" && (
        <span className={styles.fl}>
          {names && <Term id="overlap" />}
          <NumberInput
            label={name(t.terms.overlap.name)}
            value={Number.isNaN(overlap) ? null : overlap}
            min={0}
            max={50}
            step={5}
            invalid={!overlapOk(overlap)}
            onChange={onOverlap}
            onClear={() => onOverlap(NaN)}
          />
          <span className={styles.muted}>%</span>
        </span>
      )}
    </>
  );
}
