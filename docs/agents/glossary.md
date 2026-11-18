---
title: 용어
description: 도메인 용어와 코드 이름. 낯선 이름을 만났을 때
---

# 용어

## 코드 이름

| 이름 | 뜻 |
|---|---|
| greeting | hello 화면에 보이는 인사말. SQLite `settings` 표의 `greeting` 키 |
| `ThemePref` / `Theme` | 테마 선택: `system`, `light`, `dark` (프런트 / Rust) |
| `LocalePref` | 언어 선택: `system`, `en`, `ko`. `system`은 OS 언어를 따른다 |
| `AppError` | Rust 명령의 오류. `{ code, message }`. 코드는 `INVALID_INPUT`, `DB`, `IO`, `SCHEMA_TOO_NEW`, `NO_WORKSPACE`, `WORKSPACE_NOT_FOUND`, `NOT_A_WORKSPACE` (프런트에서 알 수 없는 오류는 `UNKNOWN`) |
| `UpdateStatus` | 업데이트 상태: `idle`, `checking`, `upToDate`, `ready`, `failed` |
| `main`, `settings` | 창 라벨 |
| `AppState` | Rust 공유 상태: 앱 DB 연결(`db`)과 열린 작업 폴더(`workspace`) |
| `Workspace` | 열린 작업 폴더: 정규화한 경로(`root`), 작업 폴더 DB 연결(`conn`), 세션 ID |
| `WorkspaceStatus` | 화면에 보내는 작업 폴더 상태: `none`(고른 적 없음), `open`, `unavailable`(기억한 폴더를 열 수 없음, 오류 코드 함께) |
| 세션 ID | 작업 폴더를 열 때마다 새로 정하는 값. 미디어 주소에 들어가 작업 폴더를 바꾸면 이전 주소가 실패하게 한다 |
| 미디어 ID | 미디어 주소에 쓰는 이미지 ID(`images.id`). 소문자 16진수 32자 |
| `vcmedia` | 화면이 작업 폴더 이미지를 읽는 앱 전용 프로토콜 |
| `UpdateState` | Rust 업데이트 상태와 받아 둔 업데이트 |

## 도메인 용어

| 용어 | 뜻 |
|---|---|
| 작업 폴더 | 사용자가 고른 폴더 하나. 데이터셋, 이미지, 라벨, 모델을 모두 담는다. 처음 기본값은 `문서/VisionCraft` |
| 데이터셋 | 작업 폴더 안 이미지 묶음(`datasets` 표) |
