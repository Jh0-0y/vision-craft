import type { ReactNode } from "react";

import appIcon from "@/assets/appicon/inapp-T.svg";
import styles from "@/shared/components/ui/TitleBar.module.css";

/** Mac title bar row (WC0): window buttons, app icon and name only. All of it drags the window.
 * Hidden where the OS draws the title bar (Windows) or there is none (full screen).
 * `children` sit at the right end (the bell until P5 moves it). */
export default function TitleBar({
  children,
}: Readonly<{ children?: ReactNode }>) {
  return (
    <div className={styles.bar} data-tauri-drag-region>
      <img src={appIcon} alt="" width={16} height={16} />
      <span>VisionCraft</span>
      {children}
    </div>
  );
}
