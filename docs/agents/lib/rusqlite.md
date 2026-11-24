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
- 쓰기 트랜잭션은 `conn.transaction()`으로 연다. `shared::db::open`이 연결마다 기본을 `IMMEDIATE`로 정해 두어 처음에 쓰기 잠금을 잡는다. 지연(DEFERRED) 트랜잭션은 읽은 뒤 쓸 때 그사이 다른 연결(넣기·학습 기록)이 커밋했으면 `busy_timeout`을 기다리지 않고 바로 `database is locked`가 난다. `TransactionBehavior::Deferred`로 따로 열지 않는다.
- 다른 연결에서 오래 쓰는 일(넣기)은 느린 일(복사·해시·검사)을 트랜잭션 밖에서 하고, 쓰기 잠금은 배치의 DB 쓰기 동안만 쥔다. 그래야 다른 쓰기가 배치 사이에 끼어든다(`busy_timeout` 5초).
