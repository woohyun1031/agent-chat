import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
      live.push({ id: 'bg-test-123', sessionId: args[2], kind: 'background', state: 'running' }); // 실제 모양: 백그라운드는 state
      return { stdout: 'bg-test-123\n' };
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
  assert.equal(agent.bgId, 'bg-test-123');
  const start = calls.find((c) => c.args[0] === '--bg');
  assert.deepEqual(start.args.slice(0, 7), ['--bg', '--session-id', agent.sessionId, '--model', 'opus', '--autocompact', '200000']);
  assert.match(start.args[7], /Review the room/);
  assert.equal(start.options.env.AGENT_CHAT_ROOT, dir);
  assert.equal(start.options.env.CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP, undefined);
  assert.equal((await manager.list('test-room'))[0].status, 'running');
  live[0].state = 'blocked';
  assert.equal((await manager.list('test-room'))[0].status, 'blocked', '백그라운드 state 를 그대로 보인다');
  // 끝난 백그라운드 · interactive 세션은 4개 제한에 세지 않는다
  live.push({ id: 'done-1', kind: 'background', state: 'completed' }, { id: 'done-2', kind: 'background', state: 'stopped' },
    { pid: 1, kind: 'interactive', status: 'busy' });
  live.push(...Array.from({ length: 2 }, (_, i) => ({ id: `other-${i}`, kind: 'background', state: 'running' })));
  const third = await manager.start('test-room', { model: 'sonnet' });
  assert.equal(third.model, 'sonnet', '활성 3개면 시작된다');
  await assert.rejects(manager.start('test-room', { model: 'sonnet' }), (e) => e.status === 409 && /4개/.test(e.message));
  live.splice(1);
  assert.deepEqual(manager.attach('test-room', agent.sessionId), { opened: true });
  assert.deepEqual(opened[0], ['attach', 'bg-test-123']);
  assert.deepEqual(manager.login(), { opened: true });
  assert.deepEqual(opened[1], ['auth', 'login']);

  store.close();
  store = await openStore({ root: dir, dbPath });
  assert.equal(store.getManagedAgent('test-room', agent.sessionId).bgId, 'bg-test-123', 'survives restart');
  const afterRestart = createManagedAgents({ store, chatCli: path.join(dir, 'chat.mjs'), repoRoot: dir, roomRoot: dir,
    run, freeMemory: () => free, openConsole: (args) => opened.push(args) });
  assert.equal((await afterRestart.stop('test-room', agent.sessionId)).stoppedAt !== null, true);
  assert.deepEqual(calls.at(-1).args, ['stop', 'bg-test-123']);
  assert.equal((await afterRestart.list('test-room')).find((a) => a.sessionId === agent.sessionId).status, 'stopped');
  await assert.rejects(afterRestart.stop('test-room', 'unknown'), (e) => e.status === 404);
});

test('동시에 추가해도 백그라운드 에이전트는 4개를 넘지 않는다', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let launched = 0;
  const manager = createManagedAgents({
    store: { listManagedAgents: () => [], addManagedAgent: (_room, row) => row },
    chatCli: 'chat.mjs', repoRoot: 'C:\\repo', roomRoot: 'G:\\room',
    freeMemory: () => 2 * 1024 ** 3,
    run: async (args) => {
      if (args[0] === 'auth') return { stdout: '{"loggedIn":true}' };
      if (args[0] === 'agents') return { stdout: '[]' };
      if (args[0] === '--bg') { launched++; await gate; return { stdout: 'bg-test' }; }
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
