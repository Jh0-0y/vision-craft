import { useEffect, useRef } from "react";

import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Menu commands from Rust (`menu.rs`), sent to the main window. */
export const MENU = {
  markNegative: "menu://mark-negative",
  importImages: "menu://import-images",
  importYolo: "menu://import-yolo",
  importVideo: "menu://import-video",
  toggleSidebar: "menu://toggle-sidebar",
  /** Payload `"in"`, `"out"` or `"fit"`. */
  zoom: "menu://zoom",
  /** Payload is the item id: `new_dataset`, `tool_box`, `class_3`, … (`COMMANDS` in menu.rs). */
  command: "menu://command",
} as const;

/** Runs `handler` with the payload each time the menu sends `name` while mounted. */
export default function useMenuEvent(
  name: (typeof MENU)[keyof typeof MENU],
  handler: (payload: string) => void,
) {
  const latest = useRef(handler);

  useEffect(() => {
    latest.current = handler;
  });

  useEffect(() => {
    const unlisten = getCurrentWebviewWindow().listen<string>(name, (e) =>
      latest.current(e.payload),
    );

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [name]);
}
