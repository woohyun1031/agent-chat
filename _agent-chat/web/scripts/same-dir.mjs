// 두 폴더가 파일 목록 · 바이트까지 같은지 본다 — 깨끗한 임시 빌드와 커밋할 public/ 비교(빌드를 잊고 소스만 고쳤는지).
//   node scripts/same-dir.mjs <빌드 폴더> <public 폴더> [--if-built]
//   --if-built: public 이 아직 빌드 결과가 아니면(assets/ 없음 — ③ 교체 전) 건너뛴다
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const [a, b] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
if (!a || !b) {
  console.error('쓰는 법: node scripts/same-dir.mjs <빌드 폴더> <public 폴더> [--if-built]');
  process.exit(2);
}

async function list(dir) {
  const out = new Map();
  for (const ent of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!ent.isFile()) continue;
    const full = path.join(ent.parentPath ?? ent.path, ent.name);
    const rel = path.relative(dir, full).split(path.sep).join('/');
    out.set(rel, crypto.createHash('sha256').update(await fs.readFile(full)).digest('hex'));
  }
  return out;
}

if (process.argv.includes('--if-built') && !(await fs.stat(path.join(b, 'assets')).then(() => true, () => false))) {
  console.log(`SAME-DIR 건너뜀 — ${b} 는 아직 빌드 결과가 아닙니다(③ 교체 전)`);
  process.exit(0);
}

const [x, y] = await Promise.all([list(a), list(b)]);
const diffs = [];
for (const [f, h] of x) if (!y.has(f)) diffs.push(`없음(public): ${f}`); else if (y.get(f) !== h) diffs.push(`다름: ${f}`);
for (const f of y.keys()) if (!x.has(f)) diffs.push(`남음(public): ${f}`);
if (diffs.length) {
  console.log(diffs.join('\n'));
  console.log(`SAME-DIR 다름 ${diffs.length}곳 — npm run build:public 으로 public 을 다시 만들고 소스와 함께 스테이징하세요`);
  process.exit(1);
}
console.log(`SAME-DIR 같음 — 파일 ${x.size}개`);
