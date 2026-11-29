---
title: Tauri
description: Tauri 2와 플러그인 사용 규칙. 창·트레이·플러그인을 다룰 때
---

# Tauri

## 규칙
- 플러그인은 `lib.rs`에서 등록한다: `single-instance`(맨 먼저), `log`, `autostart`(macOS LaunchAgent), `updater`, `dialog`, `window-state`, `clipboard-manager`, `notification`.
- `window-state`는 주 창의 크기·위치만 기억한다. 설정 창은 빼고(`with_denylist`), 보이기 여부는 기억하지 않는다.
- 화면 권한은 `core:default`와 창 끌기(`core:window:allow-start-dragging`)만 연다. 예외로 설정 창에만 `capabilities/settings.json`에서 `core:window:allow-close`를 연다(⌘.·Ctrl+W로 닫기). 플러그인 기능은 Rust 명령으로 감싸 화면에 준다.
- 창은 `tauri.conf.json`에서 `create: false`로 두고, `setup`에서 공유 상태(`AppState`)를 넣은 뒤 `window::build_all`로 만든다. 상태가 준비되기 전에 화면이 명령을 부르지 않게 하기 위해서다.
- OS 알림은 `app/notify.rs`의 `notify_os` 하나로 보낸다. 주 창이 앞에 있으면(보임·안 최소화·포커스) 보내지 않는다. 화면은 알림 저장소의 `notify()`로만 부른다.
- 창을 닫으면 숨긴다(`hide_on_close`). 앱 종료는 트레이 "종료"로 한다.
- macOS만의 동작(Dock 클릭 시 창 다시 열기, 트레이 템플릿 아이콘)은 `#[cfg(target_os = "macos")]`로 나눈다.
- 창 크기: 주 창 1280×800(최소 1024×640). 설정 창은 720×520 고정(D3-17, 토큰 `--settings-window-height`)이고 탭 내용이 넘치면 본문만 스크롤한다. macOS는 `title_settings`로 제목을 탭 이름으로 바꾼다.
- 앱 메뉴(`menu.rs`): macOS는 Tauri 기본 메뉴에 항목을 끼워 넣는다. Windows는 주 창 안 메뉴 막대로 파일·보기·라벨만 둔다(편집 메뉴를 두면 Ctrl+Z/C/V를 화면보다 먼저 가져간다). 설정 창에서는 메뉴 막대를 뗀다.
- 화면이 이미 처리하는 키(확대·축소, 사이드바, 도구 V·B·H, 클래스 1~9, ⌘D, ⌫, ⇧N)는 메뉴 항목에 단축키를 걸지 않고 글자에만 적는다. 메뉴가 키를 먼저 가져가지 않게 하기 위해서다. 메뉴 항목은 주 창에 `menu://…` 이벤트를 보내고 화면은 `useMenuEvent`로 받는다. 따로 이름이 없는 항목은 `menu://command`에 항목 id(`menu.rs`의 `COMMANDS`, `class_N`)를 실어 보낸다.
- 메뉴 문구는 `app/i18n.rs`에 ko·en 둘 다 둔다.
- 번들 대상은 `app`, `dmg`, `nsis`이고 `createUpdaterArtifacts`가 켜져 있다.
