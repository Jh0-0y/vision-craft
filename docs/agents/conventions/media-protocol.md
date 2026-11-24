---
title: 미디어 프로토콜
description: 화면이 작업 폴더의 이미지를 읽는 규칙. 화면에 이미지·동영상을 보이거나 미디어 프로토콜을 고칠 때
---

# 미디어 프로토콜

## 규칙
- 화면이 작업 폴더의 파일을 읽는 길은 `vcmedia` 하나다(`src-tauri/src/domain/media/`). Tauri asset 프로토콜은 켜지 않는다(`assetProtocol.enable: false`).
- 주소는 `vcmedia://localhost/<세션 ID>/<이미지 ID>`이다(Windows 웹뷰에서는 `http://vcmedia.localhost/…`). 두 ID 모두 소문자 16진수 32자다. 주소에 파일 경로나 파일 이름을 넣지 않는다.
- 세션 ID는 작업 폴더를 열 때마다 새로 정한다. 작업 폴더를 닫거나 바꾸면 이전 주소는 모두 실패한다.
- Rust는 이미지 ID로 DB에서 파일을 찾는다. 찾는 표는 `images`(데이터셋 이미지)와 `probe_images`(이미지 추론에 고른 바깥 이미지의 복사본, `media/probe/`)다. `probe_images`에는 바깥 파일을 링크를 따라가지 않고 64 MiB까지 복사한 뒤 데이터셋 이미지와 같은 형식·픽셀 검사를 통과한 것만 들어간다. 다음을 모두 지킨다.
  - 파일은 작업 폴더의 `media/` 안이어야 한다(정규화한 뒤 확인). 심볼릭 링크는 거부한다. unix에서는 연 파일이 확인한 파일과 같은지(dev·inode) 본다.
  - `Content-Type`은 DB에 적힌 형식의 허용 목록(jpeg, png, bmp, webp)에서만 정한다. 목록 밖은 거부한다.
  - 응답에 `X-Content-Type-Options: nosniff`, 앱 출처만 허용하는 `Access-Control-Allow-Origin`, `Cache-Control: no-store`를 단다.
  - GET·HEAD만 받는다. 나머지는 405.
  - Range는 한 응답에 8 MiB까지. Range 없이 64 MiB(`FULL_CAP`)를 넘는 파일은 앞 8 MiB를 206으로 보낸다. 범위 밖은 416, 여러 범위나 잘못된 범위는 무시하고 전체로 보낸다.
  - 이미지를 넣는 길(데이터셋 가져오기, 추론 이미지)의 바이트 상한은 `FULL_CAP`과 같아야 한다. 같은 상수(`media::FULL_CAP`)를 쓰고, 넘는 파일은 `FILE_TOO_BIG`으로 거부한다.
  - 동시에 32개를 넘으면 503.
  - 그 밖의 실패는 모두 같은 404로 답하고 이유는 로그에만 남긴다.
- 새 종류의 미디어(썸네일, 동영상)를 더할 때도 ID로만 찾고 위 검사를 모두 거친다.

## 왜
- 웹뷰가 경로로 파일을 읽을 수 있으면, 화면에 들어간 스크립트 하나로 디스크의 아무 파일이나 읽힌다.
