---
title: 구성 요소 받기
description: 가중치·글꼴·ffmpeg·학습 엔진을 받아 두는 규칙과 앱 데이터 폴더 모양. 받을 것을 더하거나 받는 코드를 고칠 때
---

# 구성 요소 받기

## 규칙
- 받을 것의 목록은 `src-tauri/resources/components.json` 하나다. 항목마다 `name`, `kind`(`weight`, `font`, `ffmpeg`), `filename`, `url`(아직 안 주면 `null`), `version`, `bytes`, `sha256`. 코드에 주소나 해시를 박지 않는다.
  - ffmpeg은 버전을 고정하지 않고 이 OS의 최신 빌드를 받는다(대표님 2026-11-24). 항목의 `platforms`(`macos-aarch64`, `windows-x86_64`)에 배포처 `kind`와 `base`만 적고, 받을 주소·크기·sha256은 받을 때 배포처에서 읽는다. 이 OS 항목이 없으면 화면은 "준비 중"이다.
    - `riedl`(macOS arm64): `<base>ffmpeg.zip`·`ffprobe.zip`이 빌드 주소로 넘겨 주고, 그 주소 뒤에 `.sha256`이 있다. 두 파일이 같은 빌드여야 한다.
    - `btbn`(Windows x64): `<base>checksums.sha256`에서 가장 새 `ffmpeg-n<V>-latest-win64-lgpl-<V>.zip`을 고르고, zip 안의 `bin/ffmpeg.exe`·`ffprobe.exe`만 꺼낸다.
- ffmpeg 설치(`components::ffmpeg::install`): 받기(이어 받기, 배포처 sha256 대조) → OS의 `tar`(macOS `/usr/bin/tar`, Windows `%SystemRoot%\System32\tar.exe`)로 목록을 보고 절대 경로·`..`가 있으면 거부 → 두 프로그램만 꺼내 보통 파일인지 확인, 0755 → macOS(`riedl`)는 실행 전에 `/usr/bin/codesign --verify --strict -R=…`로 Developer ID 팀 `KU3N25YGLU`(Martin Riedl)의 서명인지 확인(아니면 `FFMPEG_BROKEN`, Windows `btbn`은 배포처 sha256만) → 실행 확인(`-version`이 5.1 이상, 이 OS 인코더 `h264_videotoolbox`/`h264_mf`, h264·hevc·vp9·av1 디코더) → `components/ffmpeg.new/`를 `components/ffmpeg/`로 바꾸고 두 파일의 sha256을 `components` 표에 적는다. 어느 단계든 실패하면 하던 것을 지우고 `FFMPEG_BROKEN`(이유 포함)이나 `NETWORK`·`CHECKSUM`·`NO_SPACE`를 낸다. 있던 ffmpeg은 새것이 다 통과할 때만 바뀐다.
- ffmpeg은 `components::ffmpeg(conn, data)`로만 찾는다. 쓰기 전마다 두 파일이 설치 때 적은 sha256과 같은지 본다(크기·수정 시각(유닉스는 ctime도)이 이번 실행에서 지난번 맞았을 때와 같으면 다시 재지 않는다. stamp에 실행마다 다른 값을 넣으므로 앱을 다시 켜면 한 번 잰다). 다르거나 없으면 `FFMPEG_MISSING`. 손으로 둔 파일은 기록이 없으니 쓰지 않는다. 개발할 때도 설치 화면에서 받는다.
- 시험은 `VC_FFMPEG`·`VC_FFPROBE`(그리고 보안 시료 폴더 `VC_P6_SAMPLES`)로 경로를 받는다. 실제 받기는 `cargo test -- --ignored real_ffmpeg`(`VC_KEEP_FFMPEG=<폴더>`면 그 폴더의 `components/ffmpeg/`에 남긴다).
- 받기는 https만 쓰고, redirect는 `components::HOSTS`(github.com, release-assets·objects.githubusercontent.com, ffmpeg.martin-riedl.de)로만 따라간다. 새 배포처를 더하면 그 호스트도 더한다.
- 받는 중인 ffmpeg zip은 `components/ffmpeg-download/<sha256>.zip(.part)`에 두고, 최신 빌드가 바뀌면 옛 `.part`는 버린다.
- 가중치·글꼴 받기는 `components::install`만 쓴다.
  - `<파일>.part`에 받고, 다시 받으면 `Range`로 이어 받는다. 서버가 200으로 답하면 처음부터 받는다. `Content-Range`가 맞지 않으면 실패.
  - 다 받으면 크기와 sha256이 목록과 같을 때만 이름을 바꾼다. 다르면 `.part`를 지우고 `CHECKSUM`.
  - 받기 전에 남은 공간을 보고 모자라면 `NO_SPACE`.
  - 같은 이름을 두 번 받으면 `DOWNLOADING`.
  - `cancel_download`로 멈추면(ffmpeg도 같음) `.part`를 남기고 `CANCELLED`로 끝난다. 다음 받기가 이어 받는다. 화면은 `CANCELLED`를 실패로 보이지 않는다.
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
