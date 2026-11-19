# 프로젝트 지침

작업에 맞는 문서를 열어 읽는다.

- [overview](docs/agents/overview.md) — 프로젝트 소개와 기술 버전. 처음 시작할 때, 버전을 확인할 때
- [architecture](docs/agents/architecture.md) — 프로젝트 전체 구조. 전체 구조를 알아야 할 때
- [structure-dir](docs/agents/structure-dir.md) — 폴더별 역할. 파일을 어디에 둘지 정할 때
- [build-run](docs/agents/build-run.md) — 빌드·실행·테스트 명령. 명령을 실행할 때
- [configuration](docs/agents/configuration.md) — 설정 파일과 비밀값 다루는 규칙. 설정을 바꾸거나 더할 때
- [forbidden](docs/agents/forbidden.md) — 하면 안 되는 것. 작업을 시작하기 전에, 커밋·PR을 올리기 전에
- [glossary](docs/agents/glossary.md) — 도메인 용어와 코드 이름. 낯선 이름을 만났을 때
- [conventions/styling](docs/agents/conventions/styling.md) — CSS를 쓰는 규칙. 화면을 만들거나 스타일을 바꿀 때
- [conventions/tauri-commands](docs/agents/conventions/tauri-commands.md) — 화면과 Rust 사이 명령 호출 규칙. Rust 명령을 더하거나 부를 때
- [conventions/error-handling](docs/agents/conventions/error-handling.md) — 오류 형식과 화면에 오류를 보내는 규칙. 오류를 더하거나 다룰 때
- [conventions/frontend-structure](docs/agents/conventions/frontend-structure.md) — 화면 코드를 나누는 규칙. 새 기능이나 파일을 더할 때
- [conventions/rust-modules](docs/agents/conventions/rust-modules.md) — Rust 코드를 나누는 규칙. Rust 파일을 더할 때
- [conventions/sqlite-migrations](docs/agents/conventions/sqlite-migrations.md) — DB 스키마를 바꾸는 규칙. 표나 열을 바꿀 때
- [conventions/i18n](docs/agents/conventions/i18n.md) — 화면과 트레이·메뉴 문구 규칙. 문구를 더하거나 바꿀 때
- [conventions/events](docs/agents/conventions/events.md) — Rust 이벤트로 창 사이 상태를 맞추는 규칙. 여러 창이 같은 값을 써야 할 때
- [conventions/labels](docs/agents/conventions/labels.md) — 라벨·클래스를 저장하고 바꾸는 규칙과 YOLO 넣기 규칙. 라벨이나 클래스를 읽고 쓸 때
- [conventions/worker-protocol](docs/agents/conventions/worker-protocol.md) — Python 작업자를 띄우고 말을 주고받고 멈추는 규칙. 작업자를 부르거나 메시지·환경 변수·중지 처리를 고칠 때
- [conventions/components](docs/agents/conventions/components.md) — 가중치·글꼴·엔진을 받아 두는 규칙과 앱 데이터 폴더 모양. 받을 것을 더하거나 받는 코드를 고칠 때
- [conventions/media-protocol](docs/agents/conventions/media-protocol.md) — 화면이 작업 폴더의 이미지를 읽는 규칙. 화면에 이미지·동영상을 보이거나 미디어 프로토콜을 고칠 때
- [lib/tauri](docs/agents/lib/tauri.md) — Tauri 2와 플러그인 사용 규칙. 창·트레이·플러그인을 다룰 때
- [lib/uv](docs/agents/lib/uv.md) — 학습 엔진을 설치하는 uv 사이드카 규칙. 엔진 설치나 lock 파일, uv 버전을 다룰 때
- [lib/react-query](docs/agents/lib/react-query.md) — React Query 사용 규칙. Rust에서 읽는 값을 화면에 쓸 때
- [lib/zustand](docs/agents/lib/zustand.md) — zustand 저장소와 슬라이스 규칙. 화면 전역 상태를 더할 때
- [lib/rusqlite](docs/agents/lib/rusqlite.md) — SQLite 접근 규칙. DB를 읽고 쓸 때
- [lib/typescript](docs/agents/lib/typescript.md) — TypeScript 설정과 쓰는 규칙. 타입이나 import를 쓸 때
- [lib/vite](docs/agents/lib/vite.md) — Vite 개발 서버와 빌드 설정. 개발 서버나 빌드를 바꿀 때
- [lib/eslint](docs/agents/lib/eslint.md) — 린트 규칙. 린트를 돌리거나 규칙을 바꿀 때
- [lib/prettier](docs/agents/lib/prettier.md) — 코드 포맷 규칙. 포맷을 맞추거나 검사할 때
- [version/branching](docs/agents/version/branching.md) — 브랜치를 따는 곳과 흐름. 브랜치를 만들 때
- [version/commit-messages](docs/agents/version/commit-messages.md) — 커밋 메시지 모양. 커밋할 때
- [version/pr](docs/agents/version/pr.md) — PR 대상 브랜치와 제목·본문. PR을 열 때
- [version/versioning](docs/agents/version/versioning.md) — 버전 번호와 버전 올리기, 릴리스. 버전을 올리거나 릴리스할 때
