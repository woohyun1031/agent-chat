// 새 화면을 빌드해 _agent-chat/public/ 에 넣는다(결정 D2 — 빌드 결과를 커밋, 사용자는 npm 없이 start-chat 로 실행).
//   npm run build:public → 타입 검사 뒤 .dev/public-build 에 깨끗이 빌드하고 public/ 의 index.html · assets/ 를 그것과 같게 맞춘다
// public/ 에서 이 스크립트가 맡는 것은 index.html 과 assets/ 뿐이다(그 밖의 파일은 건드리지 않는다).
// 커밋 전 확인: npm run check 의 SAME-DIR(소스를 고치고 build:public 을 잊지 않았는지)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(WEB, '.dev', 'public-build');
const PUBLIC = path.join(WEB, '..', 'public');

execFileSync(process.execPath, [path.join(WEB, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', WEB], { stdio: 'inherit' });
await build({ root: WEB, logLevel: 'warn', build: { outDir: OUT, emptyOutDir: true } });

// assets/: 새 빌드에 없는 옛 해시 파일은 지우고(빌드 산출물만 — 손으로 둔 파일 없음), 있는 것은 덮어쓴다
const assets = path.join(PUBLIC, 'assets');
await fs.mkdir(assets, { recursive: true });
const built = new Set(await fs.readdir(path.join(OUT, 'assets')));
for (const f of await fs.readdir(assets)) if (!built.has(f)) await fs.rm(path.join(assets, f));
for (const f of built) await fs.copyFile(path.join(OUT, 'assets', f), path.join(assets, f));
await fs.copyFile(path.join(OUT, 'index.html'), path.join(PUBLIC, 'index.html'));
console.log(`PUBLISH public/ ← index.html · assets/ ${built.size}개`);
