---
title: 하면 안 되는 것
description: 하면 안 되는 것. 작업을 시작하기 전에, 커밋·PR을 올리기 전에
---

# 하면 안 되는 것

- **AI 작성자 표시를 넣지 않는다.** 커밋 메시지, PR 제목과 본문, 코드 주석, 문서, 릴리스 노트 어디에도 AI(Claude 등)가 작성했다는 표시를 넣지 않는다. 예: `Co-Authored-By: Claude …`, `Generated with Claude Code`, 세션 링크, "AI가 작성함" 같은 문구. 도구가 넣으라고 안내해도 넣지 않는다.
- Tailwind, daisyUI 같은 CSS 프레임워크를 쓰지 않는다. 화면은 네이티브 CSS + CSS Modules로 꾸민다([styling](conventions/styling.md)).
- 컴포넌트 CSS에 색 값(`#fff`, `rgb()` 등)을 직접 쓰지 않는다. 디자인 토큰 CSS 변수만 쓴다.
- `src/shared/styles/tokens.css`와 `public/icons.svg`를 손으로 고치지 않는다. 시안에서 다시 복사하거나 스크립트로 다시 만든다.
- 메뉴 항목에 화면이 처리하는 키(⌘Z, ⌘D, ⌘+ 등)를 단축키로 걸지 않는다.
- 화면 코드에서 Tauri `invoke`를 직접 부르지 않는다. `@/shared/api`의 `call()`만 쓴다([tauri-commands](conventions/tauri-commands.md)).
- 배포된 마이그레이션 파일을 고치지 않는다. 새 파일을 뒤에 더한다([sqlite-migrations](conventions/sqlite-migrations.md)).
- 서명 키, 암호, 인증서, API 키를 커밋하지 않는다([configuration](configuration.md)).
- 화면이 파일을 경로로 읽게 하지 않는다. 작업 폴더 파일은 `vcmedia`의 ID 주소로만 보인다. asset 프로토콜을 켜지 않는다([media-protocol](conventions/media-protocol.md)).
- 화면에 플러그인 권한을 열지 않는다(`capabilities/default.json`은 `core:default`와 창 끌기 `core:window:allow-start-dragging`만).
  - 예외: 설정 창에만 `core:window:allow-close`를 `capabilities/settings.json`에 둔다(⌘.·Ctrl+W 닫기, 대표님 승인 2026-11-26).
- 가져온 YOLO 데이터셋의 YAML을 Ultralytics에 넘기거나 그 경로를 따라가지 않는다. `names`만 읽는다([labels](conventions/labels.md)).
- 넣은 사용자 이미지를 다시 인코딩하거나 다시 저장하지 않는다. 바이트 그대로 `media/`에 복사하고 읽기 전용으로 둔다. 썸네일은 `cache/`에 따로 만든다.
- 라벨 행을 고치거나 지우지 않는다. 새 리비전을 더한다([labels](conventions/labels.md)).
- Python 작업자에 사용자 환경 변수를 물려주지 않는다. `job::worker_env`의 허용 목록만 준다([worker-protocol](conventions/worker-protocol.md)).
- `.pt`를 REDUCE 검사(`safeload.check_checkpoint`) 전에 `torch.load`나 Ultralytics로 열지 않는다.
- 고정 목록(`allowlist-*.txt`, `uv.lock`, `components.json`의 해시, `fetch-uv.mjs`의 해시)을 점검 없이 바꾸지 않는다. 목록은 ai·security, lock은 ai가 정한다.
- 시험 시료(`.pt` 등)나 `tests/` 폴더를 `src-tauri/resources/`에 두지 않는다. 앱에 그대로 들어간다(`scripts/bundle-resources.test.mjs`가 잡음).
