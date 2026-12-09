// 확인 요청 카드 [창으로](에이전트 공유 작업소/창-포커스-제안.md 5절): join 의 창 정보(agentPid · hostPid · hostName)와
// POST …/sessions/:id/focus 를 실제 server.mjs 로 확인한다. 창을 실제로 움직이지 않도록 창이 없는 PID(이 시험 프로세스)만 쓴다
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { pickWindowOwner } from '../lib.mjs';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const CLI = fileURLToPath(new URL('../chat.mjs', import.meta.url));
const WIN = process.platform === 'win32';

test('pickWindowOwner 는 창을 가진 첫 조상과 그 아래 에이전트 프로세스를 고른다', () => {
  const wt = [{ pid: 1, name: 'node.exe', hwnd: 0 }, { pid: 2, name: 'bash.exe', hwnd: 0 }, { pid: 3, name: 'claude.exe', hwnd: 0 },
    { pid: 4, name: 'powershell.exe', hwnd: 0 }, { pid: 5, name: 'WindowsTerminal.exe', hwnd: 9506738, title: 'x' }, { pid: 6, name: 'svchost.exe', hwnd: 0 }];
  assert.deepEqual(pickWindowOwner(wt), { agentPid: 3, hostPid: 5, hostName: 'WindowsTerminal' });
  const code = [{ pid: 1, name: 'node.exe', hwnd: 0 }, { pid: 7, name: 'codex.exe', hwnd: 0 }, { pid: 8, name: 'Code.exe', hwnd: 77 }];
  assert.deepEqual(pickWindowOwner(code), { agentPid: 7, hostPid: 8, hostName: 'Code' });
  // 모르는 에이전트 이름이면 창 바로 아래 프로세스
  const cmd = [{ pid: 1, name: 'node.exe', hwnd: 0 }, { pid: 9, name: 'python.exe', hwnd: 0 }, { pid: 10, name: 'cmd.exe', hwnd: 5 }];
  assert.deepEqual(pickWindowOwner(cmd), { agentPid: 9, hostPid: 10, hostName: 'cmd' });
  assert.equal(pickWindowOwner([{ pid: 1, name: 'node.exe', hwnd: 0 }, { pid: 2, name: 'bash.exe', hwnd: 0 }]), null);
  assert.equal(pickWindowOwner([]), null);
  assert.equal(pickWindowOwner(null), null);
});

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    }).on('error', reject);
  });
}

async function startServer(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-focus-'));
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

test('join 은 창 정보를 받아 세션 응답에 돌려주고, focus 는 Origin · 창 정보 · 플랫폼을 검사한다', async (t) => {
  const { base, api } = await startServer(t);
  const room = encodeURIComponent('창');
  assert.equal((await api('/api/rooms', { method: 'POST', body: { name: '창' } })).status, 201);
  const joined = await api(`/api/rooms/${room}/sessions`, { method: 'POST', body: { model: 'Opus55', sessionName: 't1', agentPid: 123, hostPid: 456, hostName: 'WindowsTerminal' } });
  assert.equal(joined.status, 201);
  assert.deepEqual([joined.body.agentPid, joined.body.hostPid, joined.body.hostName], [123, 456, 'WindowsTerminal']);
  const plain = await api(`/api/rooms/${room}/sessions`, { method: 'POST', body: { model: 'Opus55', sessionName: 't2' } });
  assert.equal(plain.status, 201);
  assert.deepEqual([plain.body.agentPid, plain.body.hostPid, plain.body.hostName], [null, null, null]);
  // 같은 세션이 다시 들어오며 새 창 정보를 주면 갱신, 안 주면 유지
  const again = await api(`/api/rooms/${room}/sessions`, { method: 'POST', body: { sessionId: joined.body.id, agentPid: 124, hostPid: 457, hostName: 'Code' } });
  assert.deepEqual([again.body.agentPid, again.body.hostPid, again.body.hostName], [124, 457, 'Code']);
  const keep = await api(`/api/rooms/${room}/sessions`, { method: 'POST', body: { sessionId: joined.body.id } });
  assert.deepEqual([keep.body.agentPid, keep.body.hostPid], [124, 457]);
  const list = (await api(`/api/rooms/${room}/sessions`)).body.sessions;
  assert.equal(list.find((s) => s.id === joined.body.id).hostPid, 457);
  for (const bad of [{ hostPid: -1 }, { hostPid: 'x' }, { hostPid: 1, agentPid: 1.5 }, { hostPid: 1, hostName: 'a\nb' }]) {
    assert.equal((await api(`/api/rooms/${room}/sessions`, { method: 'POST', body: { model: 'M', sessionName: 'bad', ...bad } })).status, 400, JSON.stringify(bad));
  }
  const focus = (id, headers) => api(`/api/rooms/${room}/sessions/${id}/focus`, { method: 'POST', body: {}, headers });
  assert.equal((await focus(joined.body.id)).status, 403, 'Origin 없음');
  assert.equal((await focus(joined.body.id, { Origin: 'http://evil.example' })).status, 403, '다른 Origin');
  const origin = { Origin: base };
  assert.equal((await focus(plain.body.id, origin)).status, WIN ? 409 : 501);
  assert.equal((await focus('00000000-0000-4000-8000-000000000000', origin)).status, WIN ? 404 : 501);
  // 창이 없는 프로세스(이 시험 프로세스)를 가리키면 창을 못 찾아 focused · flashed 가 false — 화면이 바뀌지 않는다
  const me = await api(`/api/rooms/${room}/sessions`, { method: 'POST', body: { model: 'Test', sessionName: 'self', agentPid: process.pid, hostPid: process.pid, hostName: 'node' } });
  const res = await focus(me.body.id, origin);
  if (WIN) {
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.focused, false);
    assert.equal(res.body.flashed, false);
    assert.equal(res.body.windows, 0);
    assert.equal(res.body.hostPid, process.pid);
    assert.ok(res.body.title === null || typeof res.body.title === 'string');
  } else {
    assert.equal(res.status, 501);
  }
});

test('CLI join 은 Windows 에서 창 정보를 찾아 보내고, AGENT_CHAT_NO_WINDOW 면 보내지 않는다', async (t) => {
  const { base, api } = await startServer(t);
  await api('/api/rooms', { method: 'POST', body: { name: 'c' } });
  const run = (env) => promisify(execFile)(process.execPath, [CLI, 'join', '--room', 'c', '--model', 'T', '--session', 'w1'],
    { env: { ...process.env, AGENT_CHAT_URL: `${base}/`, ...env }, encoding: 'utf8', timeout: 30_000 });
  const off = (await run({ AGENT_CHAT_NO_WINDOW: '1' })).stdout;
  assert.match(off, /^SESSION /);
  assert.doesNotMatch(off, /WINDOW/);
  const on = (await run({})).stdout;
  assert.match(on, /^SESSION /);
  const sessions = (await api('/api/rooms/c/sessions')).body.sessions;
  const withWin = sessions.find((s) => s.hostPid);
  if (/WINDOW /.test(on)) {
    assert.ok(withWin && Number.isInteger(withWin.hostPid) && withWin.hostPid > 0 && typeof withWin.hostName === 'string');
    assert.match(on, new RegExp(`WINDOW ${withWin.hostName} pid ${withWin.hostPid}`));
  } else {
    assert.equal(withWin, undefined); // 창을 못 찾은 환경(CI · Windows 아님) — join 은 그대로 된다
  }
});
