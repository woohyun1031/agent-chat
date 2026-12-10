// 개발 · 검증용 서버 — 공유 4317 과 분리된 포트 · 복사 DB · 복사 방 폴더로 server.mjs 를 띄운다.
//   node scripts/was.mjs --as dev   4318  (vite 5173 이 /api 를 여기로 보낸다)
//   node scripts/was.mjs --as old   4319  옛 화면(바꿔 끼우기 전 public — git 에서 꺼냄)
//   node scripts/was.mjs --as new   4320  새 화면(web/dist — npm run build 뒤). CSP 확인은 반드시 여기서
//   --fresh  시드에서 다시 복사(쓰기 시나리오 전에)   --port N  포트 바꾸기
// 환경 변수는 이 스크립트가 넣는다(Windows npm 의 cmd.exe 에서 VAR=값 접두 문법이 안 되므로). cross-env 같은 의존성 없음
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureOldPublic } from './old-public.mjs';
import { DEV, SEED, seed } from './seed.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..');
const APP = path.join(WEB, '..');
const MODES = {
  dev: { port: 4318, pub: path.join(APP, 'public') },
  old: { port: 4319, pub: null }, // 옛 화면 — git 에서 꺼낸 .dev/old-public(old-public.mjs)
  new: { port: 4320, pub: path.join(WEB, 'dist') },
};

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const as = arg('--as') || 'dev';
const mode = MODES[as];
if (!mode) {
  console.error(`--as 는 ${Object.keys(MODES).join(' · ')} 중 하나입니다`);
  process.exit(2);
}
if (as === 'old') mode.pub = ensureOldPublic();
const port = Number(arg('--port') || mode.port);
const fresh = process.argv.includes('--fresh');

if (as === 'new' && !(await fs.stat(path.join(mode.pub, 'index.html')).then(() => true, () => false))) {
  console.error('web/dist 가 없습니다 — 먼저 npm run build');
  process.exit(1);
}

await seed();
const dir = path.join(DEV, as);
const dbPath = path.join(dir, 'chat.db');
if (fresh || !(await fs.stat(dbPath).then(() => true, () => false))) {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  for (const f of await fs.readdir(SEED)) await fs.cp(path.join(SEED, f), path.join(dir, f), { recursive: true });
}

const env = {
  ...process.env,
  AGENT_CHAT_PORT: String(port),
  AGENT_CHAT_DB: dbPath,
  AGENT_CHAT_ROOT: path.join(dir, 'root'),
  AGENT_CHAT_PUBLIC: mode.pub,
};
// 이 세션의 Claude 설정 폴더가 서버로 넘어가면 서버가 띄우는 에이전트가 그 설정을 쓴다 — 늘 기본 설정으로
delete env.CLAUDE_CONFIG_DIR;
console.log(`WAS ${as} http://127.0.0.1:${port}/  DB ${dbPath}  화면 ${path.relative(APP, mode.pub)}`);
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(APP, 'server.mjs'), '--port', String(port)], {
  env, stdio: 'inherit',
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill());
child.on('exit', (code) => process.exit(code ?? 0));
