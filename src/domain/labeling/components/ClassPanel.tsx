import type { CSSProperties } from "react";

import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import styles from "@/domain/labeling/components/Labeling.module.css";
import Button from "@/shared/components/ui/Button";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Palette slots in the design tokens (`--category-1`…`--category-8`). */
export const COLOR_SLOTS = 8;

/** Swatch color of a class, as a CSS variable for `.swatch` and boxes. */
export const swatch = (color: number) =>
  ({ "--c": `var(--category-${(color % COLOR_SLOTS) + 1})` }) as CSSProperties;

/** Inspector section: the class to draw with (1–9) and the way into class management. */
export default function ClassPanel({
  classes,
  current,
  onPick,
  onManage,
}: Readonly<{
  classes: LabelClass[];
  current: string | undefined;
  onPick: (id: string) => void;
  onManage: () => void;
}>) {
  const { t } = useI18n();

  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        {t.labeling.classes}
        <kbd>1–9</kbd>
      </div>
      {classes.length === 0 ? (
        <p className={styles.muted}>{t.labeling.needClass}</p>
      ) : (
        <div
          className={styles.rows}
          role="radiogroup"
          aria-label={t.labeling.classes}
        >
          {classes.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={c.id === current}
              className={styles.row}
              onClick={() => onPick(c.id)}
            >
              <span className={styles.swatch} style={swatch(c.color)} />
              <span className={styles.label}>{c.name}</span>
              <span className={styles.count}>
                {c.boxCount.toLocaleString()}
              </span>
              {i < 9 && <kbd className={styles.key}>{i + 1}</kbd>}
            </button>
          ))}
        </div>
      )}
      <Button icon="tag" onClick={onManage}>
        {t.labeling.manageClasses}
      </Button>
    </section>
  );
}
