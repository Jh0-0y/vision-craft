---
title: SQLite 마이그레이션
description: DB 스키마를 바꾸는 규칙. 표나 열을 바꿀 때
---

# SQLite 마이그레이션

## 규칙
- 마이그레이션은 두 벌이다. 앱 DB는 `src-tauri/src/shared/migrations/app/`, 작업 폴더 DB는 `migrations/workspace/`. 파일 이름은 `NNNN_<설명>.sql`, 번호는 그 폴더의 마지막 다음이다.
- 새 파일은 `shared/db.rs`의 목록(`APP` 또는 `WORKSPACE`) 끝에 더한다.
- 배포된 파일은 고치지 않는다. 바꿀 것이 있으면 새 파일을 더한다.
- 적용 위치는 DB마다 `PRAGMA user_version`으로 기록한다. 파일 하나를 트랜잭션 하나로 적용한다.
- DB의 `user_version`이 앱이 아는 것보다 크면 열기를 거부한다(`SCHEMA_TOO_NEW`). 작업 폴더 DB에서 나면 화면은 다시 연결 화면에 "앱을 업데이트해 주세요"를 보인다.

## 왜
- 작업 폴더는 다른 컴퓨터나 다른 버전의 앱이 열 수 있다. 앱 DB와 따로 번호를 매겨야 한쪽만 바뀌어도 맞게 올라간다.
