// 새 lib/* 결과를 golden.json(옛 app.js 결과)과 비교한다 — npm 없이 Node 22.18+ 의 TypeScript 타입 지우기로 돈다.
//   node scripts/golden-check.mjs   → "GOLDEN 같음 N항목" 또는 다른 곳을 보이고 종료 코드 1
process.env.TZ = 'UTC';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, '..', 'src', 'lib', '__fixtures__');
const fixture = JSON.parse(fs.readFileSync(path.join(FIX, 'messages.json'), 'utf8'));
const golden = JSON.parse(fs.readFileSync(path.join(FIX, 'golden.json'), 'utf8'));

// 지금 시각을 픽스처 값으로 고정한 뒤 lib 를 불러온다(ago · dur · fmtWhen)
const NOW = Date.parse(fixture.now);
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [NOW])); }
  static now() { return NOW; }
};
const { buildNew, diffGolden } = await import('../src/lib/golden.ts');

const diffs = diffGolden(golden, JSON.parse(JSON.stringify(buildNew(fixture))));
if (diffs.length) {
  for (const d of diffs.slice(0, 20)) console.log(`다름 ${d.at}\n  옛: ${JSON.stringify(d.old)}\n  새: ${JSON.stringify(d.new)}`);
  console.log(`GOLDEN 다름 ${diffs.length}곳`);
  process.exit(1);
}
console.log(`GOLDEN 같음 — 메시지 ${golden.messages.length} · 세션 ${golden.sessions.length} · 기타 ${Object.keys(golden.misc).length}`);
