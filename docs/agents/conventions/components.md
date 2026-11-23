---
title: 구성 요소 받기
description: 가중치·글꼴·ffmpeg·학습 엔진을 받아 두는 규칙과 앱 데이터 폴더 모양. 받을 것을 더하거나 받는 코드를 고칠 때
---

# 구성 요소 받기

## 규칙
- 받을 것의 목록은 `src-tauri/resources/components.json` 하나다. 항목마다 `name`, `kind`(`weight`, `font`, `ffmpeg`), `filename`, `url`(아직 안 주면 `null`), `version`, `bytes`, `sha256`. 코드에 주소나 해시를 박지 않는다.
  - 실행 파일 여러 개가 한 폴더에 있어야 하는 것(ffmpeg)은 `executables`(예: `["ffmpeg", "ffprobe"]`, Windows는 `.exe`를 붙여 찾음)를 적는다. 그 파일이 모두 있으면 누가 두었든 "설치됨"이다.
  - OS마다 받을 파일이 다른 것은 `platforms`(`macos-aarch64`, `windows-x86_64`)에 `url`·`bytes`·`sha256`을 적는다. ffmpeg은 배포 위치가 정해질 때까지 모두 `null`이고 화면은 "준비 중"이다.
- ffmpeg은 `components::ffmpeg`로만 찾는다(`components/ffmpeg/`의 `ffmpeg`·`ffprobe`). 없으면 `FFMPEG_MISSING`. 개발할 때는 그 폴더에 이 컴퓨터의 ffmpeg 두 파일을 링크해 둔다. 시험은 `VC_FFPROBE`(그리고 보안 시료 폴더 `VC_P6_SAMPLES`)로 경로를 받는다.
- 받기는 `components::install`만 쓴다.
  - `<파일>.part`에 받고, 다시 받으면 `Range`로 이어 받는다. 서버가 200으로 답하면 처음부터 받는다. `Content-Range`가 맞지 않으면 실패.
  - 다 받으면 크기와 sha256이 목록과 같을 때만 이름을 바꾼다. 다르면 `.part`를 지우고 `CHECKSUM`.
  - 받기 전에 남은 공간을 보고 모자라면 `NO_SPACE`.
  - 같은 이름을 두 번 받으면 `DOWNLOADING`.
  - 다 받은 것은 앱 DB `components` 표에 이름·버전·크기·해시·시각으로 남긴다.
- 화면에는 진행을 `components://progress`(`name`, `done`, `total`, 150 ms마다)로, 끝을 `components://finished`(`name`, `error`)로 알린다.
- 학습 엔진은 받는 것이 아니라 설치한다([uv](../lib/uv.md)). 끝나면 `engine://finished`. 글꼴은 엔진 설치가 함께 받는다.

## 앱 데이터 폴더 모양

| 경로 | 무엇 |
|---|---|
| `app.db` | 앱 DB(설정, `components` 표, 설치된 엔진 `engine.installed`) |
| `engine/<변형>/` | 엔진 `.venv`와 설치한 `uv.lock` 사본. 변형은 `mac-arm64`, `win-cuda`, `win-cpu` |
| `engine/python/` | uv가 받은 Python |
| `engine/uv-cache/` | 설치 중에만 있음. 끝나면 지움 |
| `components/weights/` | 사전학습 가중치 `.pt` |
| `components/ffmpeg/` | `ffmpeg`, `ffprobe`(Windows는 `.exe`). 동영상 넣기·추론 |
| `yolo-config/Ultralytics/` | Ultralytics 설정 `settings.json`과 글꼴 |
| `jobs/` | 작업자 `cwd/`, `logs/`, `torch-home/`, `matplotlib/`, `datasets/`, `runs/` |

## 왜
- 받는 곳과 해시를 앱에 묶어 두면, 주소가 바뀌거나 중간에서 바뀐 파일을 쓰지 않는다.
- 이어 받기는 느린 연결에서 수백 MB를 다시 받지 않게 한다.

## 시험
- `cargo test`가 로컬 HTTP 서버로 이어 받기·200 다시 받기·해시 불일치를 본다.
- 진짜 주소로 받기: `cargo test -- --ignored real_components --nocapture`(인터넷 필요).
