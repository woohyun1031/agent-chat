// 골든 만들기: 익명 픽스처(src/lib/__fixtures__/messages.json)를 옛 화면 함수로 그려 golden.json 에 쓴다.
//   node scripts/golden-old.mjs          → 다시 만든다
//   node scripts/golden-old.mjs --check  → 지금 golden.json 과 다르면 실패(옛 app.js 가 바뀌었는지)
// 시간대는 UTC 로 고정한다(시각 표시가 PC 마다 달라지지 않게). 새 lib 의 Vitest 도 같은 값을 쓴다
process.env.TZ = 'UTC';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOldLib } from './old-lib.mjs';
import { ensureOldPublic } from './old-public.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, '..', 'src', 'lib', '__fixtures__');
const APP_JS = path.join(ensureOldPublic(), 'app.js'); // 옛 화면은 git 의 OLD_REF 에서 꺼낸다(③ 교체 뒤에도 같은 기준)

export function buildGolden(fixture, appJs = APP_JS) {
  const byId = new Map(fixture.messages.map((m) => [m.id, m]));
  const old = loadOldLib(appJs, { room: fixture.room, me: fixture.me, byId, now: fixture.now });
  const messages = fixture.messages.map((m) => ({
    id: m.id,
    renderText: old.renderText(m.text || ''),
    plainText: old.plainText(m.text),
    snippet: old.snippet(m),
    askOf: old.askOf(m),
    decisionOf: old.decisionOf(m),
    decisionSummary: old.decisionSummary(m.text),
    mentionsMe: old.mentionsMe(m.text || ''),
    isHit: old.isHit(m),
    isChatter: old.isChatter(m),
    fmtTime: old.fmtTime(new Date(m.at)),
    fmtWhen: old.fmtWhen(new Date(m.at)),
    fmtDay: old.fmtDay(new Date(m.at)),
    idToDate: old.idToDate(m.id).toISOString(),
  }));
  const sessions = fixture.sessions.map((s) => ({
    id: s.id, statusOf: old.statusOf(s), statusText: old.statusText(s), isOnline: old.isOnline(s),
  }));
  const misc = {
    fmtSize: [0, 1023, 1024, 1536, 1048576, 20 * 1024 * 1024].map(old.fmtSize),
    ago: ['2026-12-10T02:59:30.000Z', '2026-12-10T02:00:00.000Z', '2026-12-09T03:00:00.000Z', '2026-12-01T00:00:00.000Z'].map(old.ago),
    dur: ['2026-12-10T02:59:30.000Z', '2026-12-10T02:48:00.000Z', '2026-12-10T01:55:00.000Z', 'x'].map(old.dur),
    idToDateBad: String(old.idToDate('없는-ID').getTime()),
    iconHtml: ['sun', 'moon', 'trash', 'reply', 'window', 'x', 'arrow', 'chevron'].map((n) => old.iconHtml(n)),
    safeDecode: ['%EA%B0%80', '%E0%A4%A', 'plain'].map(old.safeDecode),
    STATUS_LABEL: old.STATUS_LABEL,
    STATUS_ORDER: old.STATUS_ORDER,
  };
  return { source: 'public/app.js', messages, sessions, misc }; // 기록용 이름은 그대로(golden.json 바이트 유지)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fixture = JSON.parse(fs.readFileSync(path.join(FIX, 'messages.json'), 'utf8'));
  const out = `${JSON.stringify(buildGolden(fixture), null, 2)}\n`;
  const file = path.join(FIX, 'golden.json');
  if (process.argv.includes('--check')) {
    const same = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === out;
    console.log(same ? 'GOLDEN 같음' : 'GOLDEN 다름 — 옛 app.js 가 바뀌었습니다. 새 lib 에 반영한 뒤 다시 만드세요');
    process.exit(same ? 0 : 1);
  }
  fs.writeFileSync(file, out);
  console.log(`GOLDEN ${file} (메시지 ${fixture.messages.length} · 세션 ${fixture.sessions.length})`);
}
