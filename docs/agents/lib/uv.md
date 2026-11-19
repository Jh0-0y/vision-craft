---
title: uv
description: 학습 엔진을 설치하는 uv 사이드카 규칙. 엔진 설치나 lock 파일, uv 버전을 다룰 때
---

# uv

## 규칙
- uv는 앱에 사이드카로 넣는다(`tauri.conf.json`의 `bundle.externalBin: ["binaries/uv"]`). 파일은 `node scripts/fetch-uv.mjs`가 `src-tauri/binaries/uv-<triple>`로 받는다(저장소에 넣지 않음). 버전과 해시는 [configuration](../configuration.md).
- 엔진 변형마다 `src-tauri/resources/engine/<변형>/`에 `pyproject.toml`과 `uv.lock`이 있다. 이 둘은 ai가 정한다. desktop은 고치지 않고 받은 그대로 넣는다.
- 설치 명령은 `engine::sync_command`로만 만든다: `uv sync --frozen --no-build --managed-python --no-config`.
  - `--frozen`: lock 그대로만 설치한다. `--no-build`: 소스 빌드를 하지 않는다. `--managed-python`: 시스템 Python을 쓰지 않는다. `--no-config`: 사용자 `uv.toml`을 읽지 않는다.
  - 환경 변수의 `UV_*`는 모두 지우고 `UV_CACHE_DIR`, `UV_PYTHON_INSTALL_DIR`, `UV_PROJECT_ENVIRONMENT`만 앱 데이터 폴더로 준다.
- 설치 순서(`engine::install`): lock 복사 → `uv sync` → 캐시 지우기 → Ultralytics 설정 → 글꼴 → 작업자 `hello`로 확인 → 앱 DB에 `engine.installed` 저장. 중간에 실패하면 `ENGINE_INSTALL`(uv 마지막 줄들을 담음).
- 설치된 lock 사본의 sha256이 앱에 든 lock과 다르면 "업데이트 필요"(S18b)로 보고 학습을 막는다.

## 왜
- 사용자 PC의 Python·pip·uv 설정에 기대지 않고 어느 기기에서나 같은 패키지를 설치하기 위해서다.
