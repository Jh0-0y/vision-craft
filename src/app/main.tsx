import { StrictMode } from "react";

import App from "@/app/App";
import {
  type Flag,
  getFlag,
  getLocale,
  getTheme,
} from "@/domain/settings/apis/settings";
import {
  LOCALE_QUERY_KEY,
  THEME_QUERY_KEY,
  flagKey,
} from "@/domain/settings/queries/settings";
import RQProvider, {
  queryClient,
} from "@/shared/components/queries/RQProvider";
import I18nProvider from "@/shared/providers/i18n/I18nProvider";
import ThemeProvider, {
  applyTheme,
} from "@/shared/providers/theme/ThemeProvider";

import { getCurrentWindow } from "@tauri-apps/api/window";
import { createRoot } from "react-dom/client";

import "./globals.css";

// Windows sizes and radii come from `:root[data-os="win"]` in the design tokens.
if (navigator.userAgent.includes("Windows")) {
  document.documentElement.dataset.os = "win";
}

// Window chrome (WC0): the settings window keeps the OS title bar, so it draws none; the main
// window keeps its bar in full screen without the window buttons' room (D1 1) and greys it
// while inactive (H19).
const root = document.documentElement;
const win = getCurrentWindow();
if (win.label === "settings") {
  root.dataset.chrome = "none";
} else {
  const fullscreen = () =>
    void win.isFullscreen().then((fs) => {
      if (fs) root.dataset.chrome = "fullscreen";
      else delete root.dataset.chrome;
    });
  fullscreen();
  void win.onResized(fullscreen);
}
const focus = () => {
  if (document.hasFocus()) delete root.dataset.inactive;
  else root.dataset.inactive = "";
};
window.addEventListener("focus", focus);
window.addEventListener("blur", focus);

// Seed theme and language before the first paint so there is no flash of the wrong ones.
const [theme, locale] = await Promise.all([
  getTheme().catch(() => "system" as const),
  getLocale().catch(() => "ko" as const),
]);
queryClient.setQueryData(THEME_QUERY_KEY, theme);
queryClient.setQueryData(LOCALE_QUERY_KEY, locale);
applyTheme(theme);

// The side panels' open state too, so a panel the person closed never shows for a frame (H19f).
// A read that fails stays unseeded and the screen reads it as usual.
if (win.label !== "settings") {
  // A seeded flag no screen has read yet must not drop out after gcTime either.
  queryClient.setQueryDefaults(["settings", "flag"], {
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const panels: Flag[] = [
    "inspectorImages",
    "inspectorLabeling",
    "inspectorSet",
  ];
  await Promise.all(
    panels.map((f) =>
      getFlag(f).then(
        (on) => queryClient.setQueryData(flagKey(f), on),
        () => {},
      ),
    ),
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RQProvider>
      <ThemeProvider>
        <I18nProvider>
          <App />
        </I18nProvider>
      </ThemeProvider>
    </RQProvider>
  </StrictMode>,
);
