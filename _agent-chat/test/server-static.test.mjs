// 화면 파일 내보내기: AGENT_CHAT_PUBLIC 폴더의 index.html(CSP) · /assets/<이름>(형식 표 · 경로 탈출 차단)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    }).on('error', reject);
  });
}

async function startServer(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-static-'));
  const root = path.join(dir, 'shared');
  const pub = path.join(dir, 'dist');
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(path.join(pub, 'assets'), { recursive: true });
  await fs.writeFile(path.join(pub, 'index.html'), '<!doctype html><title>새 화면</title>');
  await fs.writeFile(path.join(pub, 'assets', 'index-AbC123.js'), 'console.log(1)');
  await fs.writeFile(path.join(pub, 'assets', 'index-AbC123.css'), 'body{}');
  await fs.writeFile(path.join(pub, 'assets', 'note.txt'), '형식 표에 없음');
  await fs.writeFile(path.join(dir, 'secret.js'), '밖에 있는 파일');
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER, '--port', String(port)], {
    env: { ...process.env, AGENT_CHAT_ROOT: root, AGENT_CHAT_DB: path.join(dir, 'chat.db'), AGENT_CHAT_PUBLIC: pub },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    await new Promise((r) => child.once('exit', r));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/info`)).ok) break; } catch { /* 아직 안 떴다 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return base;
}

test('AGENT_CHAT_PUBLIC 의 index.html 을 CSP · no-store 로 준다', async (t) => {
  const base = await startServer(t);
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /새 화면/);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  // 새 화면 폴더에는 옛 app.js 가 없다 — 500 이 아니라 404
  assert.equal((await fetch(`${base}/app.js`)).status, 404);
});

test('/assets/<이름> 은 형식 표의 파일만 오래 캐시해 주고 나머지는 404', async (t) => {
  const base = await startServer(t);
  const js = await fetch(`${base}/assets/index-AbC123.js`);
  assert.equal(js.status, 200);
  assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(js.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(js.headers.get('content-security-policy'), null);
  assert.equal((await fetch(`${base}/assets/index-AbC123.css`)).headers.get('content-type'), 'text/css; charset=utf-8');

  for (const bad of [
    '/assets/note.txt', // 형식 표에 없음
    '/assets/없음.js', // 없는 파일
    '/assets/..%2Fsecret.js', // 인코딩한 경로 탈출
    '/assets/%2e%2e%2fsecret.js',
    '/assets/.hidden.js', // 점으로 시작
    '/assets/a/b.js', // 두 단계
  ]) {
    const res = await fetch(base + bad);
    assert.equal(res.status, 404, bad);
  }
});
