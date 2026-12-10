// 응답 없는 에이전트 지우기(에이전트 대화방 고도화/응답 없는 에이전트 지우기 — 기준·범위 안.md 4절):
// POST …/sessions/:id/remove · …/sessions/remove-offline 과 GET …/sessions?all=1 을 실제 server.mjs 로 확인한다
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-remove-'));
  const root = path.join(dir, 'shared');
  await fs.mkdir(root, { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SERVER, '--port', String(port)], {
    env: { ...process.env, AGENT_CHAT_ROOT: root, AGENT_CHAT_DB: path.join(dir, 'chat.db') },
    stdio: 'ignore',
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/info`)).ok) break; } catch { /* 아직 안 떴다 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const api = async (route, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + route, {
      method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { base, api };
}

test('목록에서 지우기는 화면(Origin)에서만, 나감만 지우고, 목록은 기본으로 지운 세션을 뺀다', async (t) => {
  const { base, api } = await startServer(t);
  const room = `/api/rooms/${encodeURIComponent('지우기')}`;
  assert.equal((await api('/api/rooms', { method: 'POST', body: { name: '지우기' } })).status, 201);
  const join = async (sessionName) => (await api(`${room}/sessions`, { method: 'POST', body: { model: 'Opus55', sessionName } })).body.id;
  const left1 = await join('left');
  const left2 = await join('left'); // 같은 이름으로 다시 참여
  const other = await join('other');
  const live = await join('live');
  for (const id of [left1, left2, other]) assert.equal((await api(`${room}/sessions/${id}/leave`, { method: 'POST', body: {} })).status, 200);

  const origin = { Origin: base };
  const remove = (id, headers = origin) => api(`${room}/sessions/${id}/remove`, { method: 'POST', body: {}, headers });
  assert.equal((await remove(left1, {})).status, 403, 'Origin 없음(CLI)');
  assert.equal((await remove(left1, { Origin: 'http://evil.example' })).status, 403, '다른 Origin');
  assert.equal((await remove(live)).status, 409, '나감이 아님');
  assert.equal((await remove('00000000-0000-4000-8000-000000000000')).status, 404);
  assert.equal((await remove('not-a-uuid')).status, 400);

  const res = await remove(left1);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.removed.sort(), [left1, left2].sort());
  const list = (await api(`${room}/sessions`)).body.sessions.map((s) => s.id).sort();
  assert.deepEqual(list, [other, live].sort());
  const all = (await api(`${room}/sessions?all=1`)).body.sessions;
  assert.equal(all.length, 4);
  assert.ok(all.find((s) => s.id === left1).removedAt);

  const offline = (headers = origin) => api(`${room}/sessions/remove-offline`, { method: 'POST', body: {}, headers });
  assert.equal((await offline({})).status, 403);
  assert.deepEqual((await offline()).body.removed, [other]);
  assert.deepEqual((await api(`${room}/sessions`)).body.sessions.map((s) => s.id), [live]);
  assert.deepEqual((await offline()).body.removed, []);

  // 다시 참여하면 다시 보인다
  assert.equal((await api(`${room}/sessions`, { method: 'POST', body: { sessionId: other } })).status, 201);
  assert.deepEqual((await api(`${room}/sessions`)).body.sessions.map((s) => s.id).sort(), [other, live].sort());
});
