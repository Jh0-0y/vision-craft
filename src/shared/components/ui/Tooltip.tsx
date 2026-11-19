import type { ReactNode } from "react";

import styles from "@/shared/components/ui/Tooltip.module.css";
import { splitKey } from "@/utils/shortcut";

/**
 * Shows `label` under the child on hover or keyboard focus (H22).
 * The child keeps its own accessible name; the tip is visual only.
 */
export default function Tooltip({
  label,
  children,
}: Readonly<{ label: string; children: ReactNode }>) {
  const [text, key] = splitKey(label);
  return (
    <span className={styles.wrap}>
      {children}
      <span className={styles.tip} aria-hidden="true">
        {text}
        {key && <span className={styles.key}>{key}</span>}
      </span>
    </span>
  );
}
