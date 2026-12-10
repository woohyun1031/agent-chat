# 화면 소스(React + Vite)

`_agent-chat/public/` 은 이 폴더의 빌드 결과입니다(커밋함). 사용자는 지금처럼 `start-chat.cmd` 로 쓰고 npm 이 필요 없습니다.
화면을 고치는 사람만 이 폴더에서 `npm install` 합니다(Node 22.18 이상). 고친 뒤 `npm run build:public` → `npm run check` → 소스와 `public/` 을 함께 커밋합니다.
계획 · 결정: 방 문서 `web-전환-계획.md`(D1~D5 모두 a — TypeScript · 빌드 결과 커밋 · `_agent-chat/web/` · 옛 렌더러 이식 · 의존성 없는 저장소).

## 단계

| 단계 | 상태 | 내용 |
|---|---|---|
| ① 뼈대 | 끝 | 설정 · `lib/*` · `api/*` · `store/*` · App 배치(빈 자리) · 골든 비교 · 개발 서버 스크립트 · 서버 W1~W3 |
| ② 화면 | 끝 | `components/` 묶음 A 사이드바 · B 메시지 · C 입력 · 패널 · 창. 같은 시드에서 옛 화면과 DOM · 스크린샷 · 동작 비교 |
| ③ 교체 | 진행 중 | 빌드 출력을 `public/` 로(끝), 문서 갱신(끝). 옛 `public/app.js` · `style.css` 삭제와 공유 서버 4317 재시작은 사용자 확인 뒤 |

## 명령

| 명령 | 하는 일 |
|---|---|
| `npm run dev:was` + `npm run dev` | 개발 서버 4318(복사 DB) + vite 5173. 공유 4317 에 붙지 않음 |
| `npm run was -- --as old` / `--as new` | 옛 화면 4319(git `51dccf3` 의 public 을 `.dev/old-public` 에 꺼내 씀) · 새 화면 4320(`dist`, 실제 CSP). `--fresh` 는 시드에서 다시 복사 |
| `npm run build` | 타입 검사 + `dist/` 빌드(시험 서버용) |
| `npm run build:public` | 타입 검사 + 빌드해 `public/` 의 `index.html` · `assets/` 를 맞춤(옛 해시 파일은 지움) |
| `npm run check` | 타입 · Vitest · 골든 · 임시 빌드 · `public/` 과 바이트 비교(build:public 을 잊었는지) |
| `npm run golden` | 옛 화면(git `51dccf3`)으로 골든 다시 만들기 — 옛 화면은 더 바뀌지 않으므로 보통 쓸 일 없음 |
| `node scripts/golden-check.mjs` | npm 없이 새 `lib/*` 와 골든 비교 |
| `npm run golden:local` | 이 PC 의 실제 대화로 옛 · 새 비교. 결과는 숫자만, 자세한 것은 무시되는 `.dev/golden/` |

## 규칙

- **DOM id · class 는 옛 화면과 같게.** `style.css` 와 Playwright 셀렉터가 그대로 통해야 한다.
- **CSP**(`server.mjs` PAGE_CSP): 인라인 `<script>` · CSS-in-JS(`<style>` 주입) · HTML 문자열 안 `style="…"` · `data:` 글꼴 금지. `style={{ '--c': … }}` 같은 동적 값은 된다. CSP 확인은 `--as new`(4320)에서.
- **상태**: `store/state.ts` 의 `useApp(s => s.필드)` 로 읽는다. 고르는 함수는 새 객체를 만들지 않는다. 바꿀 때는 새 Map · Set · 배열로.
- **본문**: `renderText(text, { room, byId })` 결과를 `dangerouslySetInnerHTML` 로. 링크 · 지목 클릭은 목록에서 위임으로.
- **`public/` 을 손으로 고치지 않는다.** 화면 기능 · 버그 수정은 `src/` 에서 하고 `build:public`.
