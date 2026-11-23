---
title: 폴더 구조
description: 폴더별 역할. 파일을 어디에 둘지 정할 때
---

# 폴더 구조

| 폴더 | 역할 |
|---|---|
| `src/app/` | 진입점 `main.tsx`, 화면 `App.tsx`(+`App.module.css`), 바탕 CSS `globals.css` |
| `src/domain/<이름>/apis/` | Rust 명령을 부르는 함수(`<이름>.ts`)와 주고받는 타입(`<이름>.dto.ts`) |
| `src/domain/<이름>/queries/` | React Query 훅(`<이름>.tsx`) |
| `src/domain/<이름>/components/` | 그 기능의 화면 조각 |
| `src/domain/<이름>/store/` | 그 기능의 zustand 슬라이스(`labeling`의 라벨 편집 기록). 없는 기능은 비어 있음 |
| `src/shared/api/` | Rust 호출 창구 `call()`과 `AppError` 타입 |
| `src/shared/providers/` | 테마(`theme/`), 언어(`i18n/`) 공급자 |
| `src/shared/i18n/` | 화면 문구 사전(`en.ts`, `ko.ts`)과 언어 결정(`locale.ts`) |
| `src/shared/store/` | zustand 저장소(`rootStore.ts`)와 공용 슬라이스(`error/`) |
| `src/shared/components/queries/` | React Query 공급자 |
| `src/shared/components/ui/` | 공용 화면 부품(단추, 입력, 대화상자, 알림, 아이콘) |
| `src/shared/components/error/` | 실패한 작업 알림(`ErrorAlert`) |
| `src/shared/styles/` | 디자인 토큰 `tokens.css`(시안에서 복사, 고치지 않음) |
| `src/assets/fonts/` | Pretendard 글꼴과 라이선스 |
| `public/icons.svg` | 아이콘 스프라이트(`scripts/build-icon-sprite.mjs`로 만듦) |
| `src/shared/queries/`, `src/shared/hooks/` | 공용 쿼리 타입, 공용 훅(`useMenuEvent`: 메뉴 명령 받기) |
| `src/utils/` | 순수 함수와 그 테스트(`*.test.ts`) |
| `src-tauri/src/app/` | 앱 껍데기: `window.rs`, `tray.rs`, `menu.rs`, `autostart.rs`, `updater.rs`, `i18n.rs`(트레이·메뉴 문구), `state.rs` |
| `src-tauri/src/domain/<이름>/` | `commands.rs`(Tauri 명령), `mod.rs`(로직), `model.rs`, `repository.rs`(SQL) |
| `src-tauri/src/shared/` | `db.rs`(연결·마이그레이션), `migrations/app/`(앱 DB), `migrations/workspace/`(작업 폴더 DB), `error.rs` |
| `src-tauri/src/domain/media/` | 미디어 프로토콜 `vcmedia` |
| `src-tauri/src/domain/job/` | Python 작업자 띄우기·말 주고받기·멈추기(`winjob.rs`: Windows Job Object) |
| `src-tauri/src/domain/engine/` | 학습 엔진 변형 고르기·설치·상태 |
| `src-tauri/src/domain/components/` | 가중치·글꼴·ffmpeg 받기 |
| `src-tauri/resources/worker/` | Python 작업자(`main.py`, `guard.py`, `safeload/`). 앱에 들어감 |
| `src-tauri/resources/engine/` | 변형별 `pyproject.toml`·`uv.lock`, `.pt` 검사 목록(`allowlist-*.txt`)과 `safeload.json`. 앱에 들어감 |
| `src-tauri/resources/components.json` | 받을 구성 요소 목록(주소·크기·sha256) |
| `src-tauri/tests/worker/` | 작업자 Python 시험과 `.pt` 시료. 앱에 넣지 않음 |
| `src-tauri/binaries/` | uv 사이드카(`fetch-uv.mjs`가 받음, 저장소에 없음) |
| `src-tauri/capabilities/` | 창별 권한 |
| `src-tauri/icons/` | 앱·트레이 아이콘 |
| `scripts/` | 릴리스 스크립트, 아이콘 스프라이트 만들기, 색 값 검사, uv 받기(`fetch-uv.mjs`), 번들 리소스 검사와 그 테스트 |
| `docs/agents/` | 이 지침 |

`@/`는 `src/`를 가리킨다(`tsconfig.json`, `vite.config.ts`).

## 작업 폴더 안

| 경로 | 역할 |
|---|---|
| `visioncraft.db` | 작업 폴더 DB |
| `media/` | 넣은 이미지 원본(복사본). DB의 `images.file`은 작업 폴더 기준 상대 경로 |
| `media/probe/` | 이미지 추론에 고른 바깥 이미지의 확인된 복사본(`probe_images` 표). 새것 20개만 두고, 작업 폴더를 열 때 모두 지운다 |
| `media/videos/` | 데이터셋에 넣은 동영상의 확인된 복사본 `<ID>.mp4`·`.mkv`(`videos` 표)와 추출 중의 `<ID>.frames/`. 프레임은 `media/<데이터셋>/`의 PNG 이미지가 된다(`images.video_id`·`frame_no`·`time_ms`). 작업 폴더를 열 때 표에 없는 것은 지운다 |
| `cache/thumbs/` | 썸네일. 지워도 다시 만든다 |
| `training-sets/<ID>/` | 학습 데이터 폴더와 `data.yaml`. 타일 학습 데이터는 슬라이스 점수용 원본 val(`val-full/`, `data-full.yaml`)도 둔다 |
| `runs/<ID>/` | 학습 하나의 Ultralytics 출력(가중치, `args.yaml`) |
| `models/<ID>.pt` | 가져온 모델(`models.source = 'imported'`). 작업 폴더를 열 때 `.pt`로 끝나는 이름(폴더 포함) 중 등록되지 않은 것, `.<ID>.part`, 작업자가 남긴 `<ID>.pt.scrub.tmp`를 지운다 |
| `jobs/<작업 ID>/` | 검증·추론 중 Ultralytics가 쓰는 임시 폴더. 끝나면 지우고, 남은 것은 작업 폴더를 열 때 지운다 |
