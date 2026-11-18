import { useEffect } from "react";

import call from "@/shared/api";

/**
 * Ctrl+, (Cmd+,) opens the settings window. Where the app menu is attached its accelerator
 * handles the key first; this covers the Windows settings window, which has no menu bar.
 */
export default function useSettingsShortcut() {
  // useEffect
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        void call("open_settings");
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
