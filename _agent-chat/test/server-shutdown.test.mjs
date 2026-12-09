// 실제 server.mjs 를 임시 공유 폴더 · 임시 DB 로 띄워 POST /api/shutdown 을 확인한다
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-shutdown-'));
  const root = path.join(dir, 'shared');
  await fs.mkdir(root, { recursive: true });
  const port = await freePort();
  const dbPath = path.join(dir, 'chat.db');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SERVER, '--port', String(port)], {
    env: { ...process.env, AGENT_CHAT_ROOT: root, AGENT_CHAT_DB: dbPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (c) => { stdout += c; });
  const exited = new Promise((r) => child.once('exit', (code, signal) => r({ code, signal })));
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await exited;
    }
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/info`)).ok) break; } catch { /* 아직 안 떴다 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const shutdown = async (headers = {}, body = '{}') => {
    const res = await fetch(`${base}/api/shutdown`, { method: 'POST', headers, body });
    return { status: res.status, body: await res.json() };
  };
  return { base, dbPath, child, exited, shutdown, stdout: () => stdout };
}

test('POST /api/shutdown 은 화면(같은 Origin · JSON) 요청만 받고, 다른 요청에는 서버가 계속 돈다', async (t) => {
  const { base, child, shutdown } = await startServer(t);
  const json = { 'Content-Type': 'application/json' };

  // Origin 이 없으면(CLI · curl) 거부
  assert.equal((await shutdown(json)).status, 403);
  // 다른 사이트
  assert.equal((await shutdown({ ...json, Origin: 'http://evil.example' })).status, 403);
  // 같은 Origin 이라도 단순 폼 전송(JSON 아님)은 거부
  assert.equal((await shutdown({ 'Content-Type': 'text/plain', Origin: base }, 'x')).status, 415);
  // GET 으로는 끌 수 없다
  assert.equal((await fetch(`${base}/api/shutdown`)).status, 404);

  assert.equal(child.exitCode, null);
  assert.equal((await fetch(`${base}/api/info`)).status, 200);
});

test('POST /api/shutdown 은 응답을 보낸 뒤 DB 를 닫고 종료 코드 0 으로 끝난다', async (t) => {
  const { base, dbPath, exited, shutdown, stdout } = await startServer(t);
  // 종료 전에 쓴 메시지가 DB 에 남는지 본다
  const room = encodeURIComponent('끌 방');
  const made = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '끌 방' }),
  });
  assert.equal(made.status, 201);
  const post = await fetch(`${base}/api/rooms/${room}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base }, // '사용자' 글은 화면에서만(간이 이름 잠금)
    body: JSON.stringify({ from: '사용자', text: '끄기 전 메시지' }),
  });
  assert.equal(post.status, 201);

  const res = await shutdown({ 'Content-Type': 'application/json', Origin: base });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });

  const { code, signal } = await Promise.race([
    exited,
    new Promise((_, reject) => setTimeout(() => reject(new Error('5초 안에 끝나지 않았습니다')), 5000)),
  ]);
  assert.equal(signal, null);
  assert.equal(code, 0);
  assert.match(stdout(), /서버를 끕니다/);

  // 서버가 정말 내려갔다
  await assert.rejects(fetch(`${base}/api/info`));

  // DB 가 깨끗이 닫혀 다시 열 수 있고, 메시지가 남아 있다
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    const rows = db.prepare('SELECT from_name FROM messages WHERE room = ?').all('끌 방');
    assert.deepEqual(rows.map((r) => r.from_name), ['사용자']);
  } finally {
    db.close();
  }
});
