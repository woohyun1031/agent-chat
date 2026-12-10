// 실제 로컬 DB 본문으로 옛 화면 함수와 새 lib/* 를 비교한다(읽기 전용). 대화 내용은 추적 파일 · 방 글에 남기지 않는다:
// 다른 곳의 자세한 내용은 무시되는 .dev/golden/ 에만 쓰고, 화면에는 "N건 중 차이 M건" 숫자만 낸다.
//   node scripts/golden-local.mjs [DB 경로]   기본: AGENT_CHAT_DB 또는 %LOCALAPPDATA%\agent-chat\chat.db
process.env.TZ = 'UTC';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { loadOldLib } from './old-lib.mjs';
import { ensureOldPublic } from './old-public.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_JS = path.join(ensureOldPublic(), 'app.js'); // 옛 화면은 git 의 OLD_REF 에서 꺼낸다(③ 교체 뒤에도 같은 기준)
const OUT = path.join(HERE, '..', '.dev', 'golden');
const ME = '사용자';

const defaultDb = process.env.AGENT_CHAT_DB
  || (process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agent-chat', 'chat.db')
    : path.join(os.homedir(), '.local', 'share', 'agent-chat', 'chat.db'));
const dbPath = path.resolve(process.argv[2] || defaultDb);

const { renderText, plainText } = await import('../src/lib/markdown.ts');
const { askOf, decisionOf } = await import('../src/lib/ask.ts');
const { isChatter } = await import('../src/lib/fold.ts');

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare(`SELECT m.room, m.id, m.from_name, m.at, m.text, m.reply_to, m.retracted_at, p.kind AS pin
  FROM messages m LEFT JOIN pins p ON p.message_id = m.id ORDER BY m.room, m.id`).all();
db.close();

const byRoom = new Map();
for (const r of rows) {
  const m = { id: r.id, from: r.from_name, at: r.at, text: r.text ?? '', replyTo: r.reply_to, retractedAt: r.retracted_at ?? null, pinned: r.pin ?? null };
  if (!byRoom.has(r.room)) byRoom.set(r.room, []);
  byRoom.get(r.room).push(m);
}

const now = new Date().toISOString();
const checks = ['renderText', 'plainText', 'askOf', 'decisionOf', 'isChatter'];
let total = 0;
const diffs = [];
for (const [room, messages] of byRoom) {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const old = loadOldLib(APP_JS, { room, me: ME, byId, now });
  const ctx = { room, byId };
  for (const m of messages) {
    total++;
    const pairs = {
      renderText: [old.renderText(m.text), renderText(m.text, ctx)],
      plainText: [old.plainText(m.text), plainText(m.text)],
      askOf: [old.askOf(m), askOf(m)],
      decisionOf: [old.decisionOf(m), decisionOf(m)],
      isChatter: [old.isChatter(m), isChatter(m, ME, byId)],
    };
    const bad = checks.filter((k) => JSON.stringify(pairs[k][0]) !== JSON.stringify(pairs[k][1]));
    if (bad.length) diffs.push({ room, id: m.id, checks: bad, pairs: Object.fromEntries(bad.map((k) => [k, pairs[k]])) });
  }
}

fs.mkdirSync(OUT, { recursive: true });
const report = path.join(OUT, 'local-diff.json');
fs.writeFileSync(report, JSON.stringify({ dbPath, at: now, total, diffs }, null, 2));
console.log(`GOLDEN-LOCAL 방 ${byRoom.size}개 · 메시지 ${total}건 중 차이 ${diffs.length}건 (항목 ${checks.length}개씩 비교)`);
if (diffs.length) console.log(`자세한 것: ${path.relative(process.cwd(), report)} (무시되는 폴더 — 방 글에 옮기지 않기)`);
process.exit(diffs.length ? 1 : 0);
