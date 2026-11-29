---
title: 빌드·실행
description: 빌드·실행·테스트 명령. 명령을 실행할 때
---

# 빌드·실행

처음 한 번 `mise install`로 도구를 설치한다. 셸에서 mise를 켜지 않았으면 명령 앞에 `mise exec --`를 붙인다.

| 할 일 | 명령 |
|---|---|
| 도구 설치 | `mise install` |
| 의존성 설치 | `yarn install` |
| uv 사이드카 받기 | `node scripts/fetch-uv.mjs` (이 기기용. `--all`은 모든 대상) |
| 개발 실행 | `yarn tauri dev` (Vite 1420 포트 + Rust 빌드 후 앱 실행) |
| 타입 검사 | `yarn typecheck` |
| 프런트·스크립트 테스트 | `yarn test` (`node --test`) |
| 린트 | `yarn lint` (`src/`만) |
| 포맷 검사 | `yarn exec prettier --check .` |
| 포맷 고치기 | `yarn exec prettier --write .` |
| Rust 검사 | `cd src-tauri && cargo check` |
| Rust 테스트 | `cd src-tauri && cargo test` |
| Rust 린트 | `cd src-tauri && cargo clippy --all-targets -- -D warnings` |
| 작업자 Python 시험 | `cd src-tauri && <엔진 python> -I -B -m unittest discover -s tests/worker -t tests/worker` |
| 작업자 Python 시험 (PR 전) | `cd src-tauri && VC_FFMPEG=<ffmpeg> VC_FFPROBE=<ffprobe> VC_BAD_PT_DIR=<나쁜 .pt 시료 폴더> VC_GOOD_PT_DIR=<정상 .pt 폴더> <엔진 python> -I -B tests/worker/require_all.py` (건너뛴 시험이 하나라도 있으면 실패. PR 전에는 이 명령으로, 건너뜀 0) |
| 고아 프로세스 시험 | `cd src-tauri && VC_ENGINE_PYTHON=<엔진 python> cargo test -- --ignored job_orphan` |
| 오픈 소스 고지 다시 만들기 | `node scripts/licenses.mjs` (npm `dependencies`나 Cargo 의존성을 바꾼 뒤. `src-tauri/resources/THIRD-PARTY-NOTICES.txt`를 다시 쓴다. 안 하면 `yarn test`가 실패) |
| 엔진 받기 크기 다시 재기 | `node scripts/engine-size.mjs` (`resources/engine/*/uv.lock`이나 Python 고정 버전을 바꾼 뒤. 인터넷·uv 사이드카 필요. 안 하면 `yarn test`가 실패) |
| 동영상 시험(실제 ffmpeg) | `cd src-tauri && VC_FFMPEG=<ffmpeg> VC_FFPROBE=<ffprobe> VC_P6_SAMPLES=<security 시료 폴더> cargo test` (세 변수가 없으면 실제 ffmpeg 시험은 그냥 통과) |
| 동영상 넣기·추론 실제 엔진 시험 | 위 변수에 `VC_ENGINE_PYTHON=<엔진 python> VC_WEIGHTS=<yolo .pt>`를 더해 `cargo test -- --ignored real_video_import`, `… real_predict_video` |
| S16 프레임 번호 대조 | `sh src-tauri/tests/video_frames/make.sh <폴더>` → `VC_FRAMES_DIR=<폴더> cargo test -- --ignored real_frame_check_files`(VC_FFMPEG·VC_FFPROBE도) → `VC_PUPPETEER=<puppeteer-core가 있는 폴더> node src-tauri/tests/video_frames/run.mjs <폴더>/app` (Chrome 필요. `make.sh`는 만든 시료의 pts를 ffprobe로 확인. `run.mjs`는 `src/utils/video.ts`를 바로 import하므로 형 지우기가 기본인 Node 22.18 이상, mise의 Node면 된다. 끝에 1배속 앞선 비율을 값으로만 찍는다) |
| 검증 상세 실제 엔진 시험 | `cd src-tauri && VC_ENGINE_PYTHON=<엔진 python> VC_WEIGHTS=<yolo26n.pt> VC_VAL_YAML=<b0.png·b1.png를 가리키는 data.yaml> cargo test -- --ignored real_val_detail --nocapture` (곡선·혼동행렬·틀린 이미지가 저장되고 틀린 이미지가 이미지 ID로 바뀌는지) |
| 진짜 받기·설치 시험 | `cd src-tauri && cargo test -- --ignored real_components --nocapture`, `… real_engine --nocapture` (인터넷 필요, 엔진은 macOS만, 약 1 GB) |

- `package.json`의 `prettier` 스크립트는 `src/`만 `--write`한다. 저장소 전체는 위 `yarn exec prettier` 명령을 쓴다.
- macOS 빌드에는 Xcode Command Line Tools가 필요하다.
- Rust 빌드(`cargo check`·`test`·`tauri dev`)는 `src-tauri/binaries/`에 uv가 있어야 한다(`externalBin`). 처음 한 번 `node scripts/fetch-uv.mjs`.
- `<엔진 python>`은 설치된 엔진의 `.venv/bin/python`(Windows는 `.venv\Scripts\python.exe`)이다. torch가 없는 Python이면 torch 시험은 건너뛴다.
- 큰 `.pt` 시료는 저장소에 없다. `VC_BAD_PT_DIR`는 `docs/heygent/shared/p3-bad-pt-samples`(vc-ai가 만든 11개, 저장소에 올리지 않는 폴더라 그 컴퓨터에만 있다. 파일 목록·sha256은 그 폴더의 README.md), `VC_GOOD_PT_DIR`는 정상 `.pt`를 모은 폴더(yolo26 n~x, yolo11n, yolov8n 등 Ultralytics 공개 가중치).
- 릴리스 빌드: 미정([versioning](version/versioning.md))

## 시험 앱 따로 띄우기

본 앱의 데이터를 건드리지 않고 시험할 때는 identifier를 바꿔 App Support 폴더를 따로 쓴다.

- 띄우기: `yarn tauri dev --config '{"identifier":"com.ooy.visioncraft.<이름>","build":{"devUrl":"http://localhost:<포트>","beforeDevCommand":"yarn dev --port <포트> --strictPort"}}'`
- 본 앱 폴더(`~/Library/Application Support/com.ooy.visioncraft`)의 내용을 쓰려면 **복사한다.** `engine/`처럼 큰 폴더는 `cp -cR`(APFS 복제, 공간을 거의 쓰지 않음)로 복사한다. 심볼릭 링크로 이어 붙이지 않는다.
- 사본 안에 본 앱 폴더로 가는 링크가 이미 있으면, 그 아래에서는 옮기기·지우기·엔진 받기 취소·엔진 지우기를 하지 않는다. 링크 너머의 본 앱 파일이 지워진다(엔진 받기를 취소하면 `engine/` 아래가 지워진다).
- 사본을 다른 사본에서 `cp -R`로 만들면 링크도 그대로 따라오므로, 만든 뒤 `find <사본> -type l`로 링크가 없는지 본다.
