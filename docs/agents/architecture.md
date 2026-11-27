---
title: 아키텍처
description: 프로젝트 전체 구조. 전체 구조를 알아야 할 때
---

# 아키텍처

## 데스크탑 앱

```
React 화면 (src/)
  └─ call("명령", 인자)  ── Tauri invoke ──▶  Rust 명령 (src-tauri/src/domain/<이름>/commands.rs)
                                               └─ 도메인 로직 (domain/<이름>/mod.rs)
                                                    └─ SQL (domain/<이름>/repository.rs) ─▶ app.db / 작업 폴더 visioncraft.db
  ◀─ 이벤트 (<영역>://<이름>) ── app.emit ───  Rust
  <img src="vcmedia://…"> ── 미디어 프로토콜 ──▶  Rust (domain/media) ─▶ 작업 폴더 media/

Rust (domain/job) ── stdin/stdout JSON Lines ──▶ Python 작업자 (resources/worker, 엔진 .venv)
Rust (domain/engine) ── uv 사이드카 ──▶ 앱 데이터 engine/<변형>/
Rust (domain/components) ── HTTPS 받기 ──▶ 앱 데이터 components/
```

- 화면은 Rust 명령으로만 데이터를 읽고 쓴다. 화면에는 시스템 권한을 열지 않는다. 열린 권한은 `core:default`, 창 끌기, 설정 창의 닫기(`core:window:allow-close`)뿐이다.
- Rust는 두 층이다. `app/`은 앱 껍데기(창, 트레이, macOS 메뉴, 자동 실행, 자동 업데이트, 공유 상태)이고 도메인이 아니다. `domain/<이름>/`은 기능이다. 공용 기반은 `shared/`(DB, 오류)다.
- 프런트도 같은 이름으로 나눈다: `src/domain/<이름>/`이 Rust의 `domain/<이름>/`과 짝이다.
- 창은 `main`과 `settings` 두 개가 `tauri.conf.json`에 있다. 두 창 모두 `src/app/App.tsx`를 불러오고, 창 이름(`settings`)을 보고 설정 화면 또는 메인 화면을 고른다. 창마다 JS 실행 환경이 따로라, 창 사이 상태는 Rust 이벤트로 맞춘다([events](conventions/events.md)).
- 창을 닫으면 숨기고 트레이에 남는다. 앱은 하나만 뜬다(두 번째 실행은 기존 창을 앞으로).
- DB는 둘이다. 앱 DB `app.db`는 OS의 앱 데이터 폴더(식별자 `com.ooy.visioncraft` 기준)에 있고 앱 설정과 마지막 작업 폴더 경로를 담는다. 작업 폴더 DB `visioncraft.db`는 사용자가 고른 작업 폴더 안에 있고 데이터셋·이미지·라벨을 담는다.
- `AppState`는 앱 DB 연결(`db`)과 열린 작업 폴더(`workspace`, 없으면 `None`)를 갖는다. 작업 폴더를 바꾸면 이전 것은 닫히고 `workspace://changed`가 모든 창에 간다.
- 메인 창은 작업 폴더가 열리기 전에는 처음 고르기 또는 다시 연결 화면을 보인다.
- 화면은 작업 폴더의 파일을 미디어 프로토콜 `vcmedia`로만 읽는다([media-protocol](conventions/media-protocol.md)).
- 자동 업데이트는 GitHub Releases의 `latest.json`을 확인한다([versioning](version/versioning.md)).
- 학습·추론은 Python 작업자가 한다. 작업자는 학습 엔진(uv로 설치한 Python·PyTorch·Ultralytics) 위에서 돌고, 한 번에 하나만 뜬다([worker-protocol](conventions/worker-protocol.md), [uv](lib/uv.md)).
- 엔진·가중치·글꼴은 앱에 넣지 않고 설치 페이지(S17)에서 받는다. 받는 곳과 해시는 `resources/components.json`과 엔진 lock에 있다([components](conventions/components.md)).

## 그 밖의 영역

미정
