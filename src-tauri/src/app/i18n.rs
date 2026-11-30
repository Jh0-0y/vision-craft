//! Native (tray / app menu) labels. Frontend strings live in src/shared/i18n.

use crate::app::state::AppState;
use crate::domain::settings::{self, LocalePref};
use tauri::{AppHandle, Manager};

/// Native labels for one language; `t(id)` gives the text of a menu or tray item.
pub struct Labels(bool);

impl Labels {
    pub fn t(&self, id: &str) -> &'static str {
        TEXTS
            .iter()
            .find(|r| r.0 == id)
            .map_or("", |r| if self.0 { r.2 } else { r.1 })
    }
}

/// (id, English, Korean). Menu words follow UI-72·73 (native.md 1·3).
pub(crate) const TEXTS: &[(&str, &str, &str)] = &[
    // Tray: the running job (H16, D2-05/06).
    ("job_train", "Training", "학습 중"),
    ("job_val", "Validation", "검증 중"),
    ("job_autolabel", "Auto-label", "오토라벨 중"),
    ("job_infer", "Inference", "추론 중"),
    ("unit_epoch", "Epoch", "에포크"),
    ("unit_image", "Image", "장"),
    ("unit_batch", "Batch", "배치"),
    ("job_preparing", "Preparing", "준비 중"),
    ("job_stopping", "Stopping…", "중지하는 중…"),
    ("memory", "Memory", "메모리"),
    ("usage_reading", "Reading…", "불러오는 중…"),
    ("open_job", "Open Job", "작업 화면 열기"),
    ("stop_job", "Stop Job…", "작업 중지…"),
    (
        "mem_warn",
        "⚠︎ Memory is almost full",
        "⚠︎ 메모리가 거의 찼습니다",
    ),
    ("mem_warn_short", "Memory almost full", "메모리 거의 참"),
    // App menu (macOS) and Windows File's last part.
    ("about", "About VisionCraft", "VisionCraft에 관하여"),
    ("settings", "Settings…", "설정…"),
    ("hide", "Hide VisionCraft", "VisionCraft 가리기"),
    ("hide_others", "Hide Others", "기타 가리기"),
    ("quit_app", "Quit VisionCraft", "VisionCraft 종료"),
    ("exit", "Exit", "끝내기"),
    // Menus.
    ("file", "File", "파일"),
    ("edit", "Edit", "편집"),
    ("view", "View", "보기"),
    ("label", "Label", "라벨"),
    ("train", "Train", "학습"),
    ("window", "Window", "윈도우"),
    ("help", "Help", "도움말"),
    // File.
    ("new_project", "New Project…", "새 프로젝트…"),
    ("open_project", "Open Project…", "프로젝트 열기…"),
    (
        "start_from_yolo",
        "Start from Labeled Data…",
        "라벨링된 데이터로 시작…",
    ),
    ("import_images", "Import Images…", "이미지 추가…"),
    ("import_video", "Import Video…", "동영상 추가…"),
    (
        "import_labeled",
        "Import Labeled Data",
        "라벨링된 데이터 가져오기",
    ),
    ("import_labeled_folder", "Folder…", "폴더…"),
    ("import_labeled_zip", "Zip File…", "Zip 파일…"),
    ("export", "Export…", "내보내기…"),
    (
        "reveal_project",
        "Reveal Project in Finder",
        "Finder에서 프로젝트 보기",
    ),
    (
        "reveal_project_win",
        "Show Project in Explorer",
        "탐색기에서 프로젝트 보기",
    ),
    ("close_window", "Close Window", "창 닫기"),
    // Edit.
    ("undo", "Undo", "실행 취소"),
    ("redo", "Redo", "실행 복귀"),
    ("cut", "Cut", "오려두기"),
    ("copy", "Copy", "복사하기"),
    ("paste", "Paste", "붙여넣기"),
    ("select_all", "Select All", "전체 선택"),
    // View.
    ("zoom_in", "Zoom In", "확대"),
    ("zoom_out", "Zoom Out", "축소"),
    ("zoom_fit", "Fit", "맞춤"),
    ("show_inspector", "Show Inspector", "정보 패널 보기"),
    ("nav_images", "Images", "이미지"),
    ("nav_classes", "Classes", "클래스"),
    ("nav_sets", "Training Sets", "학습 데이터"),
    ("nav_training", "Training", "학습"),
    ("nav_validation", "Validation", "검증"),
    ("nav_compare", "Compare Models", "모델 비교"),
    ("nav_models", "Models", "모델"),
    ("nav_inference", "Inference", "추론"),
    // Label.
    ("tool_select", "Select", "선택"),
    ("tool_box", "Box", "박스"),
    ("tool_hand", "Hand", "손"),
    ("class", "Class", "클래스"),
    ("prev_image", "Previous Image", "이전 이미지"),
    ("next_image", "Next Image", "다음 이미지"),
    ("duplicate_box", "Duplicate Box", "박스 복제"),
    ("delete_box", "Delete Box", "박스 삭제"),
    (
        "mark_reviewed_next",
        "Mark Reviewed and Next",
        "검수 완료하고 다음",
    ),
    (
        "mark_not_reviewed",
        "Mark Not Reviewed",
        "미검수로 되돌리기",
    ),
    ("manage_classes", "Manage Classes…", "클래스 관리…"),
    // Train.
    ("new_training_set", "New Training Set…", "새 학습 데이터…"),
    ("start_training", "Start Training…", "학습 시작…"),
    ("auto_label", "Auto-label…", "오토라벨…"),
    // Window.
    ("minimize", "Minimize", "최소화"),
    ("zoom", "Zoom", "확대/축소"),
    (
        "bring_all_to_front",
        "Bring All to Front",
        "모두 앞으로 가져오기",
    ),
    // Help.
    ("help_app", "VisionCraft Help", "VisionCraft 도움말"),
    ("copy_engine_status", "Copy Engine Status", "엔진 상태 복사"),
    ("open_log_folder", "Open Log Folder", "로그 폴더 열기"),
    // Tray.
    ("open_app", "Open VisionCraft", "VisionCraft 열기"),
    ("check_update", "Check for Updates…", "업데이트 확인…"),
    ("restart_update", "Restart to Update", "재시작하여 업데이트"),
    // Settings window title.
    ("settings_title", "Settings", "설정"),
    // File dialog type names (D8-04); Zip, PNG and PyTorch are format names, the same in both.
    ("filter_video", "Video", "동영상"),
    ("filter_images", "Images", "이미지"),
    ("filter_image", "Image", "이미지"),
    // First close of the main window (W5).
    (
        "still_running",
        "VisionCraft is still running. You can open it again from the tray icon.",
        "VisionCraft는 계속 실행 중입니다. 트레이 아이콘에서 다시 열 수 있습니다.",
    ),
];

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
    Labels(locale == "ko")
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
        assert_eq!(
            labels(resolve(LocalePref::DEFAULT)).t("settings_title"),
            "설정"
        );
    }

    #[test]
    fn korean_labels() {
        assert_eq!(labels("ko").t("settings_title"), "설정");
        assert_eq!(labels("en").t("settings_title"), "Settings");
        assert_eq!(labels("xx").t("exit"), "Exit");
    }

    #[test]
    fn every_text_has_both_languages_once() {
        let mut seen = std::collections::HashSet::new();
        for (id, en, ko) in TEXTS {
            assert!(seen.insert(id), "{id} twice");
            assert!(!en.is_empty() && !ko.is_empty(), "{id}");
        }
    }
}
