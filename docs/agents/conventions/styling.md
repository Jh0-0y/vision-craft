---
title: 화면 꾸미기
description: CSS를 쓰는 규칙. 화면을 만들거나 스타일을 바꿀 때
---

# 화면 꾸미기

## 규칙
- 네이티브 CSS + CSS Modules로 꾸민다. 컴포넌트 스타일은 컴포넌트 옆 `<이름>.module.css` 하나에 두고 `import styles from "@/<경로>/<이름>.module.css"`로 가져와 `className={styles.<클래스>}`로 쓴다.
- `src/app/globals.css`에는 색이 아닌 바탕 규칙만 둔다(높이, 여백, 텍스트 선택, `color-scheme`).
- 디자인 토큰과 색은 CSS 변수로 한 곳에 둔다. 컴포넌트 CSS는 그 변수만 쓰고 색 값을 직접 쓰지 않는다.
- 토큰은 `src/shared/styles/tokens.css`에 있다. 디자인 시안의 `tokens.css`를 그대로 복사한 파일이라 손으로 고치지 않는다. 값이 바뀌면 시안 파일을 다시 복사한다.
- 색은 의미 이름(`--surface`, `--text-muted`, `--accent`, `--danger` …)으로 쓴다. 클래스 색은 `--category-1`…`--category-8`이고 클래스의 색 칸 번호(0–7)에 1을 더해 고른다.
- 크기·간격·글자도 토큰을 쓴다: `--space-1`…`--space-8`, `--radius-*`, `--control-height`, `--row-height`, `--toolbar-height`, `--icon-sm|md|lg|xl`, `--type-<역할>-size|line-height|weight`, `--shadow-sm|md|lg`, `--z-*`.
- 색 검사: `scripts/css-colors.test.mjs`가 `src/**/*.css`(토큰 파일 빼고)에서 `#hex`, `rgb()`, `hsl()` 같은 색 값을 찾으면 실패한다. `yarn test`에 들어 있다.
- CSS 프레임워크(Tailwind, daisyUI 등)는 쓰지 않는다.

## 테마
- `ThemeProvider`가 `<html data-theme="light|dark">`을 정한다. 토큰 파일이 이 속성을 보고 색을 바꾼다. `globals.css`는 `color-scheme`을 맞춘다.

## 부품
- 버튼, 입력, 고르기, 체크, 대화상자, 알림, 진행 막대, 빈 화면, 나눔 단추, 칩은 `src/shared/components/ui/`의 부품을 쓴다. 같은 모양을 화면마다 새로 만들지 않는다. 모양과 상태(기본·올림·포커스·눌림·비활성·불러오는 중·오류·창 비활성)의 기준은 디자인 부품 상태표(`docs/heygent/design/vc-designer/outputs/design/publish/components.html`)다.
  - `Button`(`busy`면 폭 그대로 돌림표, 눌리지 않음), `IconButton`(아이콘만, `label`이 이름과 툴팁. `variant="bar"`는 맨 윗줄의 테두리 없는 단추, `dot`은 새 알림 점) — `Button.tsx`
  - `Field`(이름표 왼쪽 148px, 아래 `help`·`error`·`warning` 한 줄. 좁은 옆 패널은 `stacked`), `TextInput`(`icon`, `busy`, 오류는 `aria-invalid`), `NumberInput`(−/+), `Select`, `Checkbox`, `Radio`, `Switch` — `Field.tsx`
  - `Dialog` — 네이티브 `<dialog>`의 `showModal()`. `kind="sheet"`는 툴바 아래로 내려오는 시트, `kind="alert"`는 앱 아이콘이 있는 작은 확인 창. Esc는 `onClose`, Enter는 footer 마지막 단추(빨간 `destructive`면 안 누름). Enter를 스스로 쓰는 칸은 `preventDefault()`를 부른다.
  - `ProgressBar`(`done`이면 초록, 실패 색은 없음), `Skeleton`, `EmptyState`, `Toast`(`tone`, `onClose`면 X, `ms`면 남은 시간 막대·올리면 멈춤), `Note`(본문 맨 위 배너, info·warning·danger, `actions`) — `Feedback.tsx`
  - 토스트·알림함은 직접 그리지 않고 저장소로 보낸다: `useStore(s => s.toast)`(누른 일의 결과, 알림함에 안 남음), `notify()`(긴 작업 끝: 알림함 + 토스트 + OS 알림). 끝난 작업 객체 하나에 한 번은 `useNotifyOnce`. 그리는 곳은 `NotificationCenter.tsx`의 `Toaster`·`NotificationBell` — 4초, 단추가 있거나 작업 끝(`notify`)이면 8초, 실패는 닫을 때까지(role=alert), 3개까지
  - 자기 화면이 없는 데이터 작업(사진 추가·라벨 데이터·동영상·오토라벨·받기·내보내기·학습 데이터 만들기)의 진행은 `useProgressJob(id, job)`으로 진행 토스트에 올린다(본문 맨 위 띠를 만들지 않는다). 중지는 `job.stop`(확인 창 문구)으로, 확인 창은 `StopConfirm`. 학습·검증·비교·추론은 자기 화면과 작업 칩에서 진행을 보인다. 개발 빌드에서는 `window.vcToastDemo(상태)`로 상태 8개를 그린다
  - `Segmented` — 몇 개 중 하나 고르기
  - `Chip`(거르기 칩, `count`), `Badge`(상태 배지 여섯 색) — `Chip.tsx`
- 토큰에 없는 부품 크기(px)는 상태표의 "토큰 밖 px"대로 그 부품의 모듈 CSS에 쓴다. 토큰을 더하지 않는다.
- 아이콘은 `Icon`(`name`, `size`)으로 그린다. 그림은 `public/icons.svg` 스프라이트 하나에 있고, 시안 아이콘 폴더에서 `node scripts/build-icon-sprite.mjs`로 다시 만든다. 새 아이콘은 그 스크립트 목록과 `Icon.tsx`의 `IconName`에 함께 더한다.
- 글꼴은 Pretendard Variable(`src/assets/fonts/`)을 `globals.css`의 `@font-face`로 싣는다.
- 메뉴(우클릭, 넣기, 클래스 거르기 등)는 HTML로 그리지 않고 Tauri 메뉴(`Menu.new(...).popup()`)로 띄운다. OS 메뉴 모양을 따르기 위해서다.

## 창 모양
- 주 창은 macOS에서 제목 표시줄을 숨기고(`titleBarStyle: Overlay`) 창 단추가 사이드바 위 칸에 겹친다. 끌어 옮길 곳(사이드바 위 칸, 툴바)에 `data-tauri-drag-region`을 단다.
- 폭 1280보다 좁으면(`@media (width < 1280px)`) 사이드바 200px, 이전·다음 단추는 화살표만, 라벨링 속성 패널은 접힌 채로 연다.
- `main.tsx`가 Windows에서 `<html data-os="win">`을 단다. Windows 값은 토큰 파일이 그 속성으로 바꾼다.
