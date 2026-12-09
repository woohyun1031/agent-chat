// 실제 server.mjs 를 임시 공유 폴더 · 임시 DB 로 띄워 세션 상태 API(heartbeat waiting · status 선언 · 확인 대기 글)를 확인한다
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-status-'));
  const root = path.join(dir, 'shared');
  await fs.mkdir(root, { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SERVER, '--port', String(port)], {
    env: { ...process.env, AGENT_CHAT_ROOT: root, AGENT_CHAT_DB: path.join(dir, 'chat.db') },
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
  const api = async (route, { method = 'GET', body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { api };
}

test('세션 상태 API: heartbeat waiting · status 선언 · 확인 대기 글 · 잘못된 값', async (t) => {
  const { api } = await startServer(t);
  assert.equal((await api('/api/rooms', { method: 'POST', body: { name: '상태 방' } })).status, 201);
  const room = `/api/rooms/${encodeURIComponent('상태 방')}`;

  const join = await api(`${room}/sessions`, { method: 'POST', body: { model: 'Opus55', sessionName: 'srv' } });
  assert.equal(join.status, 201);
  assert.equal(join.body.status, 'working');
  const sid = join.body.id;
  const session = (action, body = {}) => api(`${room}/sessions/${sid}/${action}`, { method: 'POST', body });
  const listed = async () => (await api(`${room}/sessions`)).body.sessions[0];

  const hb = await session('heartbeat', { waiting: true });
  assert.equal(hb.status, 200);
  assert.equal(hb.body.status, 'waiting');

  const declared = await session('status', { activity: 'working', note: 'server.mjs 수정' });
  assert.equal(declared.status, 200);
  const working = await listed();
  assert.equal(working.status, 'working');
  assert.equal(working.note, 'server.mjs 수정');
  assert.ok(working.activityAt);
  assert.equal(working.online, true);

  const ask = await api(`${room}/messages`, { method: 'POST', body: { sessionId: sid, text: '맡음: 3-A\n확인 대기: 커밋' } });
  assert.equal(ask.status, 201);
  assert.equal((await listed()).status, 'blocked');
  assert.equal((await listed()).note, '커밋');

  const idle = await session('status', { activity: null });
  assert.equal(idle.body.status, 'waiting');
  assert.equal(idle.body.note, null);

  assert.equal((await session('heartbeat', { waiting: 'yes' })).status, 400);
  assert.equal((await session('status', { activity: 'nap' })).status, 400);
  assert.equal((await session('status', { activity: 'working', note: 3 })).status, 400);
  // 옛 CLI 처럼 waiting 없이 보내면 예전대로 대기 중
  assert.equal((await session('heartbeat')).body.status, 'waiting');

  assert.equal((await session('leave')).body.status, 'offline');
  assert.equal((await session('status', { activity: 'working' })).status, 404);
});
