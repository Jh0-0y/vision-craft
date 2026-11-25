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
    /// macOS app menu (⌘Q).
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub quit_app: &'static str,
    pub label_menu: &'static str,
    pub mark_negative: &'static str,
    // Windows menu bar only; macOS uses the default menu's File and View.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub file_menu: &'static str,
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub view_menu: &'static str,
    pub import_images: &'static str,
    pub import_yolo: &'static str,
    pub import_video: &'static str,
    pub zoom_in: &'static str,
    pub zoom_out: &'static str,
    pub zoom_fit: &'static str,
    pub new_project: &'static str,
    pub open_project: &'static str,
    pub start_from_yolo: &'static str,
    pub toggle_inspector: &'static str,
    pub tools_menu: &'static str,
    pub tool_select: &'static str,
    pub tool_box: &'static str,
    pub tool_hand: &'static str,
    pub prev_image: &'static str,
    pub next_image: &'static str,
    /// Followed by the class number, e.g. "클래스 3".
    pub class_item: &'static str,
    pub class_menu: &'static str,
    pub duplicate: &'static str,
    pub delete_box: &'static str,
    pub manage_classes: &'static str,
    pub train_menu: &'static str,
    pub new_train_data: &'static str,
    pub start_training: &'static str,
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub help_menu: &'static str,
    pub copy_engine_status: &'static str,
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
            quit: "끝내기",
            quit_app: "VisionCraft 끝내기",
            label_menu: "라벨",
            mark_negative: "네거티브로 표시 / 표시 풀기",
            file_menu: "파일",
            view_menu: "보기",
            import_images: "이미지 넣기…",
            import_yolo: "YOLO 데이터셋 넣기…",
            import_video: "동영상 넣기…",
            zoom_in: "확대",
            zoom_out: "축소",
            zoom_fit: "화면에 맞춤",
            new_project: "새 프로젝트…",
            open_project: "프로젝트 열기…",
            start_from_yolo: "YOLO 폴더로 시작…",
            toggle_inspector: "보조 패널 보기 / 숨기기",
            tools_menu: "도구",
            tool_select: "선택",
            tool_box: "박스 그리기",
            tool_hand: "손",
            prev_image: "이전 이미지",
            next_image: "다음 이미지",
            class_item: "클래스",
            class_menu: "클래스",
            duplicate: "복제",
            delete_box: "박스 지우기",
            manage_classes: "클래스 관리…",
            train_menu: "학습",
            new_train_data: "새 학습 데이터…",
            start_training: "학습 시작…",
            help_menu: "도움말",
            copy_engine_status: "엔진 상태 복사",
        }
    } else {
        Labels {
            open: "Open",
            settings: "Settings",
            settings_menu: "Settings…",
            check_update: "Check for Updates",
            restart_update: "Restart to Update",
            quit: "Quit",
            quit_app: "Quit VisionCraft",
            label_menu: "Label",
            mark_negative: "Mark as Negative / Unmark",
            file_menu: "File",
            view_menu: "View",
            import_images: "Import Images…",
            import_yolo: "Import YOLO Dataset…",
            import_video: "Import Video…",
            zoom_in: "Zoom In",
            zoom_out: "Zoom Out",
            zoom_fit: "Zoom to Fit",
            new_project: "New Project…",
            open_project: "Open Project…",
            start_from_yolo: "Start from YOLO Folder…",
            toggle_inspector: "Show / Hide Inspector",
            tools_menu: "Tools",
            tool_select: "Select",
            tool_box: "Draw Box",
            tool_hand: "Hand",
            prev_image: "Previous Image",
            next_image: "Next Image",
            class_item: "Class",
            class_menu: "Class",
            duplicate: "Duplicate",
            delete_box: "Delete Box",
            manage_classes: "Manage Classes…",
            train_menu: "Train",
            new_train_data: "New Training Data…",
            start_training: "Start Training…",
            help_menu: "Help",
            copy_engine_status: "Copy Engine Status",
        }
    }
}

/// Labels for the stored locale preference.
pub fn current(app: &AppHandle) -> Labels {
    let pref = app
        .try_state::<AppState>()
        .and_then(|state| settings::locale(&state.db.lock().unwrap()).ok())
        .unwrap_or(LocalePref::DEFAULT);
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
    fn new_user_menus_are_korean() {
        assert_eq!(labels(resolve(LocalePref::DEFAULT)).settings, "설정");
    }

    #[test]
    fn korean_labels() {
        assert_eq!(labels("ko").settings, "설정");
        assert_eq!(labels("en").settings, "Settings");
        assert_eq!(labels("xx").quit, "Quit");
    }
}
