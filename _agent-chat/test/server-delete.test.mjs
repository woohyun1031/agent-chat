// 실제 server.mjs 를 임시 공유 폴더 · 임시 DB 로 띄워 DELETE /api/rooms/:room 을 확인한다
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-server-'));
  const root = path.join(dir, 'shared');
  await fs.mkdir(root, { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER, '--port', String(port)], {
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
  const api = async (route, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { root, base, api };
}

test('DELETE /api/rooms/:room 은 방을 지우고 폴더를 보관하며 계약대로 응답한다', async (t) => {
  const { root, base, api } = await startServer(t);
  const room = encodeURIComponent('지울 방');
  assert.equal((await api('/api/rooms', { method: 'POST', body: { name: '지울 방' } })).status, 201);
  // '사용자' 글은 화면(같은 Origin)에서만 받는다(간이 이름 잠금)
  const userPost = await api(`/api/rooms/${room}/messages`, {
    method: 'POST', body: { from: '사용자', text: '안녕' }, headers: { Origin: base },
  });
  assert.equal(userPost.status, 201);

  const res = await api(`/api/rooms/${room}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, '지울 방');
  assert.equal(res.body.deletedMessages, 1);
  assert.match(res.body.archivedAs, /^_삭제됨-지울 방-/);
  assert.equal((await fs.stat(path.join(root, res.body.archivedAs))).isDirectory(), true);
  assert.deepEqual((await api('/api/rooms')).body.rooms, []);

  assert.equal((await api(`/api/rooms/${room}`, { method: 'DELETE' })).status, 404);
  assert.equal((await api(`/api/rooms/${encodeURIComponent('_x')}`, { method: 'DELETE' })).status, 400);
  // 다른 사이트에서 온 요청은 막는다
  const cross = await api('/api/rooms/anything', { method: 'DELETE', headers: { Origin: 'http://evil.example' } });
  assert.equal(cross.status, 403);
});
