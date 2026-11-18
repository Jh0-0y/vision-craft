//! Native (tray / app menu) labels. Frontend strings live in src/shared/i18n.

use crate::app::state::AppState;
use crate::domain::settings::{self, LocalePref};
use tauri::{AppHandle, Manager};

pub struct Labels {
    pub open: &'static str,
    pub settings: &'static str,
    pub settings_menu: &'static str,
    pub check_update: &'static str,
    pub restart_update: &'static str,
    pub quit: &'static str,
    pub label_menu: &'static str,
    pub mark_negative: &'static str,
    // Windows menu bar only; macOS uses the default menu's File and View.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub file_menu: &'static str,
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub view_menu: &'static str,
    pub import_images: &'static str,
    pub import_yolo: &'static str,
    pub toggle_sidebar: &'static str,
    pub zoom_in: &'static str,
    pub zoom_out: &'static str,
    pub zoom_fit: &'static str,
}

/// Same rule as the frontend `resolveLocale`: "system" follows the OS language.
pub fn resolve(pref: LocalePref) -> &'static str {
    match pref {
        LocalePref::Ko => "ko",
        LocalePref::En => "en",
        LocalePref::System
            if sys_locale::get_locale().is_some_and(|l| l.to_lowercase().starts_with("ko")) =>
        {
            "ko"
        }
        LocalePref::System => "en",
    }
}

pub fn labels(locale: &str) -> Labels {
    if locale == "ko" {
        Labels {
            open: "열기",
            settings: "설정",
            settings_menu: "설정…",
            check_update: "업데이트 확인",
            restart_update: "업데이트 후 재시작",
            quit: "종료",
            label_menu: "라벨",
            mark_negative: "네거티브로 표시 / 표시 풀기 (⇧N)",
            file_menu: "파일",
            view_menu: "보기",
            import_images: "이미지 가져오기…",
            import_yolo: "YOLO 데이터셋 가져오기…",
            toggle_sidebar: "사이드바 보기 / 숨기기",
            zoom_in: "확대",
            zoom_out: "축소",
            zoom_fit: "창에 맞추기",
        }
    } else {
        Labels {
            open: "Open",
            settings: "Settings",
            settings_menu: "Settings…",
            check_update: "Check for Updates",
            restart_update: "Restart to Update",
            quit: "Quit",
            label_menu: "Label",
            mark_negative: "Mark as Negative / Unmark (⇧N)",
            file_menu: "File",
            view_menu: "View",
            import_images: "Import Images…",
            import_yolo: "Import YOLO Dataset…",
            toggle_sidebar: "Show / Hide Sidebar",
            zoom_in: "Zoom In",
            zoom_out: "Zoom Out",
            zoom_fit: "Zoom to Fit",
        }
    }
}

/// Labels for the stored locale preference.
pub fn current(app: &AppHandle) -> Labels {
    let pref = app
        .try_state::<AppState>()
        .and_then(|state| settings::locale(&state.db.lock().unwrap()).ok())
        .unwrap_or(LocalePref::System);
    labels(resolve(pref))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::settings::LocalePref;

    #[test]
    fn explicit_pref_wins_over_os() {
        assert_eq!(resolve(LocalePref::Ko), "ko");
        assert_eq!(resolve(LocalePref::En), "en");
    }

    #[test]
    fn korean_labels() {
        assert_eq!(labels("ko").settings, "설정");
        assert_eq!(labels("en").settings, "Settings");
        assert_eq!(labels("xx").quit, "Quit");
    }
}
