import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openStore } from '../db.mjs';
import { createManagedAgents } from '../managed-agents.mjs';

test('managed Claude agents: auth, memory, fixed argv, persistence and stop', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-managed-'));
  const dbPath = path.join(dir, 'chat.db');
  let store = await openStore({ root: dir, dbPath });
  t.after(async () => { store.close(); await fs.rm(dir, { recursive: true, force: true }); });
  await store.createRoom('test-room');
  const calls = [];
  const live = [];
  let loggedIn = false;
  let free = 1024 ** 3;
  const run = async (args, options) => {
    calls.push({ args, options });
    if (args[0] === 'auth') return { stdout: JSON.stringify({ loggedIn }) };
    if (args[0] === 'agents') return { stdout: JSON.stringify(live) };
    if (args[0] === '--bg') {
      live.push({ id: `a1b2c3d${live.length}`, sessionId: crypto.randomUUID(), cwd: dir,
        kind: 'background', state: 'working' }); // Claude 는 요청한 sessionId 와 다른 실제 ID를 만든다
      return { stdout: 'Started background session\n' };
    }
    if (args[0] === 'stop') { live.length = 0; return { stdout: '' }; }
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  const opened = [];
  const manager = createManagedAgents({ store, chatCli: path.join(dir, 'chat.mjs'), repoRoot: dir, roomRoot: dir,
    run, freeMemory: () => free, openConsole: (args) => opened.push(args) });

  assert.deepEqual(await manager.auth(), { loggedIn: false });
  await assert.rejects(manager.start('test-room', { model: 'opus' }), (e) => e.status === 409 && /로그인/.test(e.message));
  loggedIn = true;
  await assert.rejects(manager.start('test-room', { model: 'opus' }), (e) => e.status === 409 && /1.5GB/.test(e.message));
  free = 2 * 1024 ** 3;
  await assert.rejects(manager.start('test-room', { model: 'fake' }), (e) => e.status === 400);
  const agent = await manager.start('test-room', { model: 'opus', firstTask: 'Review the room', autoCompact: 200000 });
  assert.equal(agent.name, `Opus-${agent.sessionId.slice(0, 8)}`);
  assert.equal(agent.bgId, 'a1b2c3d0');
  assert.equal(agent.bgSessionId, live[0].sessionId);
  assert.notEqual(agent.bgSessionId, agent.sessionId);
  const start = calls.find((c) => c.args[0] === '--bg');
  assert.deepEqual(start.args.slice(0, 7), ['--bg', '--session-id', agent.sessionId, '--model', 'opus', '--autocompact', '200000']);
  assert.match(start.args[7], /Review the room/);
  assert.equal(start.options.env.AGENT_CHAT_ROOT, dir);
  assert.equal(start.options.env.CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP, undefined);
  assert.equal((await manager.list('test-room'))[0].status, 'running');
  live[0].sessionId = crypto.randomUUID();
  assert.equal((await manager.list('test-room'))[0].status, 'running', '실제 짧은 ID로도 연결한다');
  live[0].state = 'blocked';
  assert.equal((await manager.list('test-room'))[0].status, 'blocked', '백그라운드 state 를 그대로 보인다');
  // 끝난 백그라운드 · interactive 세션은 4개 제한에 세지 않는다
  live.push({ id: 'done-1', kind: 'background', state: 'done' }, { id: 'done-2', kind: 'background', state: 'stopped' },
    { pid: 1, kind: 'interactive', status: 'busy' });
  live.push(...Array.from({ length: 2 }, (_, i) => ({ id: `other-${i}`, kind: 'background', state: 'running' })));
  const third = await manager.start('test-room', { model: 'sonnet' });
  assert.equal(third.model, 'sonnet', '활성 3개면 시작된다');
  await assert.rejects(manager.start('test-room', { model: 'sonnet' }), (e) => e.status === 409 && /4개/.test(e.message));
  live.splice(1);
  assert.deepEqual(manager.attach('test-room', agent.sessionId), { opened: true });
  assert.deepEqual(opened[0], ['attach', 'a1b2c3d0']);
  assert.deepEqual(manager.login(), { opened: true });
  assert.deepEqual(opened[1], ['auth', 'login']);

  store.close();
  store = await openStore({ root: dir, dbPath });
  assert.equal(store.getManagedAgent('test-room', agent.sessionId).bgId, 'a1b2c3d0', 'survives restart');
  assert.equal(store.getManagedAgent('test-room', agent.sessionId).bgSessionId, agent.bgSessionId);
  const afterRestart = createManagedAgents({ store, chatCli: path.join(dir, 'chat.mjs'), repoRoot: dir, roomRoot: dir,
    run, freeMemory: () => free, openConsole: (args) => opened.push(args) });
  assert.equal((await afterRestart.stop('test-room', agent.sessionId)).stoppedAt !== null, true);
  assert.deepEqual(calls.at(-1).args, ['stop', 'a1b2c3d0']);
  assert.equal((await afterRestart.list('test-room')).find((a) => a.sessionId === agent.sessionId).status, 'stopped');
  await assert.rejects(afterRestart.stop('test-room', 'unknown'), (e) => e.status === 404);
});

test('동시에 추가해도 백그라운드 에이전트는 4개를 넘지 않는다', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let launched = 0;
  const live = [];
  const manager = createManagedAgents({
    store: { listManagedAgents: () => [], addManagedAgent: (_room, row) => row },
    chatCli: 'chat.mjs', repoRoot: 'C:\\repo', roomRoot: 'G:\\room',
    freeMemory: () => 2 * 1024 ** 3,
    run: async (args) => {
      if (args[0] === 'auth') return { stdout: '{"loggedIn":true}' };
      if (args[0] === 'agents') return { stdout: JSON.stringify(live) };
      if (args[0] === '--bg') {
        launched++;
        await gate;
        live.push({ id: `abcdef0${launched}`, sessionId: crypto.randomUUID(), cwd: 'C:\\repo',
          kind: 'background', state: 'working' });
        return { stdout: 'Started background session' };
      }
      throw new Error('unexpected command');
    },
  });
  const requests = Array.from({ length: 5 }, () => manager.start('room', { model: 'sonnet' }));
  const settled = Promise.allSettled(requests);
  await new Promise(setImmediate);
  release();
  const results = await settled;
  assert.equal(launched, 4);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 4);
  assert.equal(results.filter((r) => r.status === 'rejected' && r.reason.status === 409).length, 1);
});

test('새 백그라운드 행이 여럿이면 출력에서 ID를 추측하거나 저장하지 않는다', async () => {
  const live = [];
  let saved = 0;
  const manager = createManagedAgents({
    store: { listManagedAgents: () => [], addManagedAgent: () => { saved++; } },
    chatCli: 'chat.mjs', repoRoot: 'C:\\repo', roomRoot: 'G:\\room',
    freeMemory: () => 2 * 1024 ** 3,
    run: async (args) => {
      if (args[0] === 'auth') return { stdout: '{"loggedIn":true}' };
      if (args[0] === 'agents') return { stdout: JSON.stringify(live) };
      if (args[0] === '--bg') {
        live.push(...['abcdef01', 'abcdef02'].map((id) => ({ id, sessionId: crypto.randomUUID(),
          cwd: 'C:\\repo', kind: 'background', state: 'working' })));
        return { stdout: 'Started background session' };
      }
      throw new Error('unexpected command');
    },
  });
  await assert.rejects(manager.start('room', { model: 'sonnet' }), (e) => e.status === 502 && /특정/.test(e.message));
  assert.equal(saved, 0);
});

test('기존의 잘못된 ID는 확인 불가로 표시하고 중지·열기를 막는다', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-managed-legacy-'));
  const dbPath = path.join(dir, 'chat.db');
  const store = await openStore({ root: dir, dbPath });
  t.after(async () => { store.close(); await fs.rm(dir, { recursive: true, force: true }); });
  await store.createRoom('test-room');
  const sessionId = crypto.randomUUID();
  store.addManagedAgent('test-room', { sessionId, bgId: 'session', model: 'sonnet', name: 'Sonnet-old' });
  const calls = [];
  const manager = createManagedAgents({ store, chatCli: 'chat.mjs', repoRoot: dir, roomRoot: dir,
    openConsole: (args) => calls.push(args),
    run: async (args) => { calls.push(args); return { stdout: '[]' }; } });
  assert.equal((await manager.list('test-room'))[0].status, 'unverified');
  await assert.rejects(manager.stop('test-room', sessionId), (e) => e.status === 400);
  assert.throws(() => manager.attach('test-room', sessionId), (e) => e.status === 400);
  assert.deepEqual(calls, [['agents', '--json']]);
});

test('기존 관리 에이전트 DB에 실제 세션 ID 열을 추가하고 행을 보존한다', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-managed-migration-'));
  const dbPath = path.join(dir, 'chat.db');
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const old = new DatabaseSync(dbPath);
  old.exec(`CREATE TABLE managed_agents (
    session_id TEXT PRIMARY KEY, room TEXT NOT NULL, bg_id TEXT NOT NULL,
    model TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, stopped_at TEXT
  )`);
  const sessionId = crypto.randomUUID();
  old.prepare('INSERT INTO managed_agents VALUES (?,?,?,?,?,?,?)')
    .run(sessionId, 'test-room', 'session', 'sonnet', 'Sonnet-old', new Date().toISOString(), null);
  old.close();
  const store = await openStore({ root: dir, dbPath });
  await store.createRoom('test-room');
  assert.equal(store.getManagedAgent('test-room', sessionId).bgId, 'session');
  assert.equal(store.getManagedAgent('test-room', sessionId).bgSessionId, null);
  store.close();
});

test('신뢰하지 않은 작업 폴더는 409로 안내하고 같은 설정의 수동 확인 창을 연다', async (t) => {
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = 'C:\\test-claude-work';
  t.after(() => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
  });
  let launchError = 'Workspace not trusted.';
  const opened = [];
  const manager = createManagedAgents({
    store: { listManagedAgents: () => [] },
    chatCli: 'chat.mjs', repoRoot: 'C:\\repo', roomRoot: 'G:\\room',
    freeMemory: () => 2 * 1024 ** 3,
    openConsole: (args, options) => opened.push({ args, options }),
    run: async (args, options) => {
      if (args[0] === 'auth') return { stdout: '{"loggedIn":true}' };
      if (args[0] === 'agents') return { stdout: '[]' };
      if (args[0] === '--bg') {
        assert.equal(options.env.CLAUDE_CONFIG_DIR, 'C:\\test-claude-work');
        throw Object.assign(new Error('Command failed'), { stderr: launchError });
      }
      throw new Error('unexpected command');
    },
  });
  await assert.rejects(manager.start('room', { model: 'sonnet' }),
    (e) => e.status === 409 && /작업 폴더 신뢰 필요/.test(e.message)
      && e.message.includes('CLAUDE_CONFIG_DIR=C:\\test-claude-work'));
  assert.deepEqual(manager.trust('room'), { opened: true });
  assert.deepEqual(opened[0].args, []);
  assert.equal(opened[0].options.cwd, 'C:\\repo');
  assert.equal(opened[0].options.env.CLAUDE_CONFIG_DIR, 'C:\\test-claude-work');
  launchError = 'Other launch failure';
  await assert.rejects(manager.start('room', { model: 'sonnet' }), (e) => e.status === 502);
});
