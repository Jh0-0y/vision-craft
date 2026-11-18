---
title: rusqlite
description: SQLite 접근 규칙. DB를 읽고 쓸 때
---

# rusqlite

## 규칙
- `rusqlite`는 `bundled`로 SQLite를 함께 빌드한다.
- 연결은 둘이다. 앱 DB는 `AppState.db: Mutex<Connection>`, 작업 폴더 DB는 열린 `Workspace`의 `conn`이다.
- 작업 폴더 DB는 `domain::workspace::with_conn`으로 꺼낸다. 열린 작업 폴더가 없으면 `NO_WORKSPACE` 오류가 난다.
- SQL은 `domain/<이름>/repository.rs`에만 쓴다. 값은 `params!`나 `?1`로 넘긴다(문자열을 이어 붙이지 않는다).
- DB에 적힌 작업 폴더 안 경로는 믿지 않는다. 파일을 열기 전에 `domain::workspace::resolve_inside`로 정규화하고 작업 폴더 안인지 확인한다.
- 스키마 변경은 [sqlite-migrations](../conventions/sqlite-migrations.md).
