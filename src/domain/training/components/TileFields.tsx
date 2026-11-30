import styles from "@/domain/training/components/TrainingSets.module.css";
import Button from "@/shared/components/ui/Button";
import { Row } from "@/shared/components/ui/DialogParts";
import { NumberInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { fitPx, overlapOk, tileAxes } from "@/utils/trainingSet";

export const tileOk = (size: number, max: number) =>
  Number.isInteger(size) && size >= 320 && size <= max && size % 32 === 0;

/** Tile Size and overlap in px are both right (the training sheet's rule, PM H12). */
export const tileFieldsOk = (size: number, overlap: number, max = 1920) =>
  tileOk(size, max) && overlapOk(size, overlap);

/** Fit one 1920×1080 photo, shown while the Tile Size is right and the overlap is not that already. */
function FitButton({
  size,
  overlap,
  max,
  onOverlap,
  disabled,
}: Readonly<{
  size: number;
  overlap: number;
  max: number;
  onOverlap: (v: number) => void;
  disabled?: boolean;
}>) {
  const ns = useI18n().t.trainingSets.sheet;
  const px = fitPx(size);
  if (!tileOk(size, max) || px === null || px === overlap) return null;
  const axes = tileAxes(1920, 1080, size, size - px);
  return (
    <Button variant="plain" disabled={disabled} onClick={() => onOverlap(px)}>
      {ns.fitOverlap(px, axes.x * axes.y)}
    </Button>
  );
}

/** The training sheet's Tile Size + overlap (px) fields and Fit 1920px button (H7b), shared by
 * Validation, Compare, Inference and Auto-label (PM H12). Wrap it in a row. `auto`: the overlap
 * is the start value and follows the size, so a smaller tile must not pin it. `rows`: two D9
 * sub rows (each with its own error line) under the switch that turns tiling on. */
export function TileFields({
  size,
  overlap,
  max = 1920,
  onChange,
  auto,
  names = true,
  fit = true,
  label,
  disabled,
  rows,
}: Readonly<{
  size: number;
  overlap: number;
  /** 1280 on the training sheet, else 1920 like Image Size (PM H12 2). */
  max?: number;
  onChange: (part: { size?: number; overlap?: number }) => void;
  auto?: boolean;
  /** Show the value names; the Compare table's columns say them. */
  names?: boolean;
  /** Fit 1920px beside the fields; Compare shows it under the table. */
  fit?: boolean;
  /** Accessible-name prefix (a model's name in the table). */
  label?: string;
  /** Locked while inference runs (H23b). */
  disabled?: boolean;
  rows?: boolean;
}>) {
  const { t } = useI18n();
  const ns = t.trainingSets.sheet;
  const name = (s: string) => (label ? `${label} ${s}` : s);
  const sizeInput = (
    <NumberInput
      label={name(t.terms.tileSize.name)}
      value={Number.isNaN(size) ? null : size}
      min={320}
      max={max}
      step={32}
      invalid={!tileOk(size, max)}
      disabled={disabled}
      // The overlap follows a valid tile down so it stays within half of it; values
      // typed on the way (6, 64 …) leave it alone.
      onChange={(v) =>
        onChange(
          !auto && tileOk(v, max) && overlap > v / 2
            ? { size: v, overlap: Math.floor(v / 2) }
            : { size: v },
        )
      }
      onClear={() => onChange({ size: NaN })}
      unit="px"
    />
  );
  const overlapInput = (
    <NumberInput
      label={name(t.terms.overlapPx.name)}
      value={Number.isNaN(overlap) ? null : overlap}
      min={0}
      max={Number.isNaN(size) ? undefined : Math.floor(size / 2)}
      step={32}
      invalid={!overlapOk(size, overlap)}
      disabled={disabled}
      onChange={(v) => onChange({ overlap: v })}
      onClear={() => onChange({ overlap: NaN })}
      unit="px"
    />
  );
  const fitButton = fit && (
    <FitButton
      size={size}
      overlap={overlap}
      max={max}
      disabled={disabled}
      onOverlap={(v) => onChange({ overlap: v })}
    />
  );
  if (rows)
    return (
      <>
        <Row
          sub
          label={<Term id="tileSize" />}
          error={tileOk(size, max) ? undefined : ns.tileBad(max)}
        >
          {sizeInput}
        </Row>
        <Row
          sub
          label={<Term id="overlapPx" />}
          help={
            fit && tileOk(size, max) && ![null, overlap].includes(fitPx(size))
              ? fitButton
              : undefined
          }
          error={
            tileOk(size, max) && !overlapOk(size, overlap)
              ? ns.overlapBad(size)
              : undefined
          }
        >
          {overlapInput}
        </Row>
      </>
    );
  return (
    <>
      {names && <Term id="tileSize" />}
      {sizeInput}
      {names && <Term id="overlapPx" />}
      {overlapInput}
      {fitButton}
    </>
  );
}

/** The example line under the fields (UI-32), or why the values are refused. `onOverlap` adds
 * the Fit 1920px button here (Compare, PM H12 3). */
export function TileNote({
  size,
  overlap,
  max = 1920,
  onOverlap,
}: Readonly<{
  size: number;
  overlap: number;
  max?: number;
  onOverlap?: (v: number) => void;
}>) {
  const ns = useI18n().t.trainingSets.sheet;
  if (!tileFieldsOk(size, overlap, max))
    return (
      <span className={styles.problem} role="alert">
        {tileOk(size, max) ? ns.overlapBad(size) : ns.tileBad(max)}
      </span>
    );
  const axes = tileAxes(1920, 1080, size, size - overlap);
  return (
    <>
      {onOverlap && (
        <FitButton
          size={size}
          overlap={overlap}
          max={max}
          onOverlap={onOverlap}
        />
      )}
      <div className={styles.tex}>
        <Icon name="grid" size="sm" />
        <span>
          {ns.tileExample} <b>{ns.tileAxes(axes.x, axes.y, axes.x * axes.y)}</b>{" "}
          {ns.tileEdge}
        </span>
      </div>
    </>
  );
}
