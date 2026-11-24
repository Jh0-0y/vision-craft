import styles from "@/shared/components/ui/TitleBar.module.css";

/** Mac title bar row (WC0): window buttons, app icon and name only. All of it drags the window.
 * Hidden where the OS draws the title bar (Windows) or there is none (full screen). */
export default function TitleBar() {
  return (
    <div className={styles.bar} data-tauri-drag-region>
      <img src="/app-icon.png" alt="" width={16} height={16} />
      <span>VisionCraft</span>
    </div>
  );
}
