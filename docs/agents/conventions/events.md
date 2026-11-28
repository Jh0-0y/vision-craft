---
title: 창 사이 이벤트
description: Rust 이벤트로 창 사이 상태를 맞추는 규칙. 여러 창이 같은 값을 써야 할 때
---

# 창 사이 이벤트

## 규칙
- 이벤트 이름은 `<영역>://<이름>`이다. 예: `settings://theme-changed`, `settings://locale-changed`, `update://status`.
- 이름은 Rust 쪽 상수(`THEME_CHANGED`, `UPDATE_STATUS` 등)로 둔다.
- 값을 바꾸는 Rust 명령이 모든 창에 이벤트를 보낸다(`app.emit`). 화면은 `listen`으로 받아 React Query 캐시에 `setQueryData`로 넣는다.
- `listen`은 `useEffect` 안에서 부르고, 정리할 때 해제한다.
- 작업자 일의 이벤트는 명령이 아니라 작업이 보낸다. 값에 어느 일인지 밝히는 id를 붙인다.
  - `job://status`(`run::commands::JOB_STATUS`): 학습은 `{ runId, status }`, 검증은 `{ valId, status }`, 오토라벨은 `{ autolabelId, status, stopped, tally }`. 화면은 자기 id가 있는 것만 받는다(학습 화면은 `valId`가 붙은 것을 학습 진행으로 받지 않는다). 검증의 끝 상태는 점수를 DB에 넣은 뒤에 간다. `status`는 `job::Status`(`state` 태그). `failed`면 `code`·`message`에 더해 작업자 `failed` 줄의 나머지 필드(`stage`·`reason`·`names` 등, `job`·`seq` 뺌)가 `fields`로 붙는다. 없으면 `fields`를 넣지 않는다.
  - `job://progress`(`run::commands::JOB_PROGRESS`): 작업자 `progress` 줄 그대로에 `runId`, `valId` 또는 `autolabelId`를 더한 것. 오토라벨은 `tally`(`done`·`written`·`boxes`·`empty`·`stale`·`errors`, `empty`는 박스가 0개로 끝난 장)도 붙인다. 오토라벨 결과는 `stage: "write"` 진행마다 Rust가 리비전으로 쓰고, 끝 상태는 마지막 묶음까지 쓴 뒤에 간다.
  - 모델 가져오기 검사와 이미지 추론은 이벤트를 보내지 않는다. 명령이 끝까지 기다려 결과를 돌려준다.
  - `dataset://import`(`dataset::commands::IMPORT`): 이미지·라벨링된 데이터 넣기 진행과 끝(`finished`). 수(`imported`·`existing`·`unchanged`·`attached`·`replaced` 등)와 만든 클래스 수 `newClasses`. 큰 목록 `rejected`(못 넣은 파일)와 `changed`(라벨을 쓴 이미 있던 이미지 ID, UI-15 바뀐 것 보기)는 끝 이벤트에만 싣고 진행 중에는 `null`이다.
  - `training://tile-progress`(`training::commands::TILE_PROGRESS`): `{ setId, done, total }`. 학습 데이터를 만들며 타일을 자르는 동안.
  - `monitor://tick`(`monitor::TICK`): `{ job, usage, warn, run }`. 지금 도는 작업 하나(학습·검증·오토라벨·추론, 없으면 `null`)와 CPU·메모리·GPU 사용량(못 읽은 값은 `null`, 첫 읽기 전은 `usage: null`). 작업이 도는 동안과 사용량 팝오버가 열린 동안(`set_usage_watch`) 2초마다, 값이 바뀔 때만. 화면은 `["monitor"]` 캐시에 넣고, 트레이 글·메뉴도 같은 값으로 Rust가 고친다.
  - `monitor://open-job`·`monitor://stop-job`(`monitor::OPEN_JOB`·`STOP_JOB`): 트레이의 "작업 화면 열기"·"작업 중지…". 값 없음. 메인 창이 받아 칩과 같은 이동·중지 확인을 한다.

## 왜
- Tauri 창마다 JS 실행 환경과 React Query 캐시가 따로다. 한 창에서 바꾼 값은 이벤트 없이는 다른 창에 보이지 않는다.
