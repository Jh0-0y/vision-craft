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
- 버튼, 입력, 고르기, 체크, 대화상자, 알림, 진행 막대, 빈 화면, 나눔 단추는 `src/shared/components/ui/`의 부품을 쓴다. 같은 모양을 화면마다 새로 만들지 않는다.
  - `Button`, `IconButton`(아이콘만, `label`이 이름과 툴팁) — `Button.tsx`
  - `Field`, `TextInput`, `Select`, `Checkbox` — `Field.tsx`
  - `Dialog` — 네이티브 `<dialog>`의 `showModal()`. `kind="sheet"`는 툴바 아래로 내려오는 시트, `kind="alert"`는 가운데 작은 확인 창. Esc는 `onClose`를 부른다.
  - `ProgressBar`, `EmptyState`, `Toast`, `Note`(info·warning·danger 안내 줄) — `Feedback.tsx`
  - `Segmented` — 몇 개 중 하나 고르기
- 아이콘은 `Icon`(`name`, `size`)으로 그린다. 그림은 `public/icons.svg` 스프라이트 하나에 있고, 시안 아이콘 폴더에서 `node scripts/build-icon-sprite.mjs`로 다시 만든다. 새 아이콘은 그 스크립트 목록과 `Icon.tsx`의 `IconName`에 함께 더한다.
- 글꼴은 Pretendard Variable(`src/assets/fonts/`)을 `globals.css`의 `@font-face`로 싣는다.
- 메뉴(우클릭, 넣기, 클래스 거르기 등)는 HTML로 그리지 않고 Tauri 메뉴(`Menu.new(...).popup()`)로 띄운다. OS 메뉴 모양을 따르기 위해서다.

## 창 모양
- 주 창은 macOS에서 제목 표시줄을 숨기고(`titleBarStyle: Overlay`) 창 단추가 사이드바 위 칸에 겹친다. 끌어 옮길 곳(사이드바 위 칸, 툴바)에 `data-tauri-drag-region`을 단다.
- 폭 1280보다 좁으면(`@media (width < 1280px)`) 사이드바 200px, 이전·다음 단추는 화살표만, 라벨링 속성 패널은 접힌 채로 연다.
- `main.tsx`가 Windows에서 `<html data-os="win">`을 단다. Windows 값은 토큰 파일이 그 속성으로 바꾼다.
