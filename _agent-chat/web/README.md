# 새 화면(React + Vite) — 전환 중

사용자는 지금처럼 `start-chat.cmd` 로 `public/` 를 씁니다. 이 폴더는 화면을 고치는 사람만 `npm install` 합니다(Node 22.18 이상).
계획 · 결정: 방 문서 `web-전환-계획.md`(D1~D5 모두 a — TypeScript · 빌드 결과 커밋 · `_agent-chat/web/` · 옛 렌더러 이식 · 의존성 없는 저장소).

## 단계

| 단계 | 상태 | 내용 |
|---|---|---|
| ① 뼈대 | 끝 | 설정 · `lib/*` · `api/*` · `store/*` · App 배치(빈 자리) · 골든 비교 · 개발 서버 스크립트 · 서버 W1~W3 |
| ② 화면 | 다음 | `components/` 묶음 A 사이드바 · B 메시지 · C 입력 · 패널 · 창 — 각자 자기 폴더만 |
| ③ 교체 | 그 뒤 | 동등 확인 → 빌드 출력을 `public/` 로, 옛 `app.js` · `style.css` 삭제, 문서 갱신 |

## 명령

| 명령 | 하는 일 |
|---|---|
| `npm run dev:was` + `npm run dev` | 개발 서버 4318(복사 DB) + vite 5173. 공유 4317 에 붙지 않음 |
| `npm run was -- --as old` / `--as new` | 옛 화면 4319 · 새 화면 4320(`dist`, 실제 CSP). `--fresh` 는 시드에서 다시 복사 |
| `npm run build` | 타입 검사 + `dist/` 빌드 |
| `npm run check` | 타입 · Vitest · 골든 · 임시 빌드 · (③ 뒤) `public/` 과 바이트 비교 |
| `npm run golden` | 옛 `public/app.js` 로 골든 다시 만들기(옛 화면을 고쳤을 때) |
| `node scripts/golden-check.mjs` | npm 없이 새 `lib/*` 와 골든 비교 |
| `npm run golden:local` | 이 PC 의 실제 대화로 옛 · 새 비교. 결과는 숫자만, 자세한 것은 무시되는 `.dev/golden/` |

## 규칙

- **DOM id · class 는 옛 화면과 같게.** `style.css` 와 Playwright 셀렉터가 그대로 통해야 한다.
- **CSP**(`server.mjs` PAGE_CSP): 인라인 `<script>` · CSS-in-JS(`<style>` 주입) · HTML 문자열 안 `style="…"` · `data:` 글꼴 금지. `style={{ '--c': … }}` 같은 동적 값은 된다. CSP 확인은 `--as new`(4320)에서.
- **소유**: `App.tsx` · `store/*` · `style.css` · `lib/*` 는 ① 담당. 고칠 일이 있으면 ① 담당에게 요청.
- **상태**: `store/state.ts` 의 `useApp(s => s.필드)` 로 읽는다. 고르는 함수는 새 객체를 만들지 않는다. 바꿀 때는 새 Map · Set · 배열로.
- **본문**: `renderText(text, { room, byId })` 결과를 `dangerouslySetInnerHTML` 로. 링크 · 지목 클릭은 목록에서 위임으로.
- 전환 동안 `public/*` 기능 추가는 멈춘다. 급한 버그 수정은 커밋 메시지에 `web 반영 필요`.
