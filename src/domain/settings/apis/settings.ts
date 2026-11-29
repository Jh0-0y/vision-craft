import type {
  LocalePref,
  ThemePref,
} from "@/domain/settings/apis/settings.dto";
import call from "@/shared/api";

export async function getGreeting() {
  return call<string>("get_greeting");
}

export async function getTheme() {
  return call<ThemePref>("get_theme");
}

export async function setTheme(theme: ThemePref) {
  return call<ThemePref>("set_theme", { theme });
}

export async function getAutoUpdate() {
  return call<boolean>("get_auto_update");
}

export async function setAutoUpdate(enabled: boolean) {
  return call<boolean>("set_auto_update", { enabled });
}

export async function getLocale() {
  return call<LocalePref>("get_locale");
}

export async function setLocale(locale: LocalePref) {
  return call<LocalePref>("set_locale", { locale });
}

export async function getAutostart() {
  return call<boolean>("get_autostart");
}

export async function setAutostart(enabled: boolean) {
  return call<boolean>("set_autostart", { enabled });
}

/** On/off preferences (UI-61). Mirrors `Flag` in src-tauri/src/domain/settings/mod.rs. */
export type Flag =
  | "notifyFinish"
  | "openLastProject"
  | "inspectorImages"
  | "inspectorLabeling"
  | "inspectorSet";

export async function getFlag(flag: Flag) {
  return call<boolean>("get_flag", { flag });
}

export async function setFlag({ flag, on }: { flag: Flag; on: boolean }) {
  return call<boolean>("set_flag", { flag, on });
}

/** Opens the bundled third-party notices (About › Open Source Licenses). */
export async function openLicenses() {
  return call<void>("open_licenses");
}

/** Shows the settings window, on `tab` when given (Components, Updates, About …). */
export async function openSettings(tab?: string) {
  return call<void>("open_settings", { tab: tab ?? null });
}

/** On macOS, titles the settings window after its tab (the window stays 720×520). */
export async function titleSettings(title: string) {
  return call<void>("title_settings", { title });
}
