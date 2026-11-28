import type { ReactNode } from "react";

import styles from "@/shared/components/ui/TitleBar.module.css";

/** Mac top bar (D1 1): window buttons, then `start` (the project picker), an empty middle and
 * `children` at the right end (the job chip and the bell, 8 apart). Every empty spot drags the window. Hidden where the OS
 * draws the title bar (Windows); kept in full screen, without the window buttons' room. */
export default function TitleBar({
  start,
  children,
}: Readonly<{ start?: ReactNode; children?: ReactNode }>) {
  return (
    <div className={styles.bar} data-tauri-drag-region>
      {start}
      {children && <div className={styles.end}>{children}</div>}
    </div>
  );
}
