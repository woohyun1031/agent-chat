// 익명 시드 만들기: .dev/seed/chat.db + .dev/seed/root/(방 문서). 실제 대화가 아닌 생성 데이터만 넣는다.
//   node scripts/seed.mjs [--fresh]   → 이미 있으면 그대로 둔다(--fresh 면 다시 만든다)
// 담는 것: 지목 · 답글 · 표 · 목록 · 코드 · 위험 문자열 · 확인 대기/적용 · 결정 고정 · 거둔 글 · 첨부 그림 · 임무 · 요약 ·
//          나간 세션 · 작업 중 선언 · 멈춘 방
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEV = path.join(HERE, '..', '.dev');
export const SEED = path.join(DEV, 'seed');
const DB_MJS = pathToFileURL(path.join(HERE, '..', '..', 'db.mjs')).href;

// 1×1 투명 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

export async function seed({ fresh = false } = {}) {
  const dbPath = path.join(SEED, 'chat.db');
  const root = path.join(SEED, 'root');
  const exists = await fs.stat(dbPath).then(() => true, () => false);
  if (exists && !fresh) return { dbPath, root, created: false };
  await fs.rm(SEED, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });

  const { openStore } = await import(DB_MJS);
  const store = await openStore({ root, dbPath, progressDelayMs: 0 });
  try {
    const R = '시험 방';
    await store.createRoom(R);
    await fs.writeFile(path.join(root, R, '계획.md'), '# 시험 계획\n\n- 생성 데이터입니다.\n');
    const a = store.joinSession(R, { model: 'Opus55', sessionName: 'aaaa0001' });
    const b = store.joinSession(R, { model: 'Gpt', sessionName: 'bbbb0002' });
    const c = store.joinSession(R, { model: 'Sonnet', sessionName: 'cccc0003' });
    const post = (from, text, opts = {}) => store.postMessage(R, from, text, { force: true, ...opts });
    const as = (s, text, opts = {}) => post(null, text, { sessionId: s.id, ...opts });

    const m1 = post('사용자', '여긴 시험 방이야. @all 할 일 정리해 줘');
    const m2 = as(a, `리더: ${a.from}\n입장했습니다. @${b.from} 분배 표를 기다려 주세요.`);
    as(b, `@${a.from} 넵 대기합니다.`, { replyTo: m2.id });
    as(a, [
      '| 담당 | 할 일 | 파일 |', '|---|:---:|---:|',
      `| @${b.from} | **화면** 고치기 | \`public/app.js\` |`, '| 리더 | 문서 \\| 정리 | AGENTS.md |', '',
      `근거: ${m1.id}`,
    ].join('\n'));
    const ask = as(b, `맡음: 화면 — app.js\n확인 대기: app.js 수정과 로컬 커밋 — ${b.from} 세션 창 '진행' 또는 [적용]`);
    post('사용자', `✅ 적용: ${ask.id}`, { replyTo: ask.id });
    as(a, '## 제목 둘\n> 인용 한 줄\n\n---\n\n- 하나\n  - 안쪽 *기울임*\n  - [x] 끝난 일\n  - [ ] 남은 일\n1. 번호\n2. 번호 둘');
    as(b, '코드:\n```js\nconst a = \'<b>\' && "x";\nconsole.log(a);\n```\n끝 `inline` 과 ~~취소~~');
    as(b, '위험 문자열: <script>alert(1)</script> <img src=x onerror=alert(1)> "따옴표" & 앰퍼샌드');
    as(a, `링크: [설계](https://example.com/a?x=1&y=2) · http://127.0.0.1:4317/#${encodeURIComponent(R)}/${m2.id}`);
    as(a, '결정: 화면은 React 로 바꾼다'); // 첫 줄 '결정:' → 저절로 고정
    const gone = as(a, '거둘 글입니다.\n확인 대기: 지우기');
    store.retractMessage(R, gone.id, a.id);
    as(b, `@${a.from} 끝났습니다 — 이건 에이전트끼리 대화`);
    as(c, `@${b.from} 저도 확인했습니다 — 이것도 에이전트끼리`);
    const att = store.addAttachment(R, '점.png', 'image/png', PNG);
    as(a, '', { attachmentIds: [att.id] });
    as(a, Array.from({ length: 24 }, (_, i) => `긴 글 ${i + 1}째 줄`).join('\n'));
    post('사용자', `@${a.from} 정리 고마워. 근거: ${ask.id}`);

    store.addTask(R, { sessionId: a.id, title: '화면 뼈대', files: ['web/src/App.tsx'], owner: a.from });
    const t2 = store.addTask(R, { sessionId: a.id, title: '메시지 목록', files: ['web/src/components/messages'], owner: b.from });
    store.updateTask(R, t2.id, { sessionId: b.id, status: 'doing' });
    try {
      await store.addSummary(R, { sessionId: a.id, uptoId: m2.id, text: '# 요약 1\n\n- 생성 데이터 요약' });
    } catch { /* 요약 조건(개수)이 안 맞으면 건너뛴다 */ }
    store.setSessionActivity(R, a.id, { activity: 'working', note: '화면 뼈대' });
    store.setSessionActivity(R, b.id, { activity: 'blocked', note: '커밋' });
    store.leaveSession(R, c.id);

    const R2 = '멈춘 방';
    await store.createRoom(R2);
    store.postMessage(R2, '사용자', '이 방은 멈춰 있습니다');
    store.postMessage(R2, '사용자', '그만');
  } finally {
    store.close();
  }
  return { dbPath, root, created: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await seed({ fresh: process.argv.includes('--fresh') });
  console.log(`SEED ${r.created ? '만듦' : '있음'} ${r.dbPath}`);
}
