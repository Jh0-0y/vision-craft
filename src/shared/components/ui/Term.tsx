import { useId } from "react";

import styles from "@/shared/components/ui/Term.module.css";
import tip from "@/shared/components/ui/Tooltip.module.css";
import type { Dict } from "@/shared/i18n";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

export type TermId = Exclude<keyof Dict["terms"], "words">;

/**
 * A technical value name (IoU, Seed…) kept in English, with its explanation
 * in the current language on hover or keyboard focus.
 */
export default function Term({ id }: Readonly<{ id: TermId }>) {
  const { t } = useI18n();
  const tipId = useId();
  const term = t.terms[id];
  return (
    <span className={tip.wrap}>
      {/* Focusable so keyboard users can read the explanation too. */}
      <span className={styles.name} tabIndex={0} aria-describedby={tipId}>
        {term.name}
      </span>
      <span id={tipId} role="tooltip" className={`${tip.tip} ${styles.tip}`}>
        {term.tip}
      </span>
    </span>
  );
}
