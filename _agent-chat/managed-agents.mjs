// The browser can manage only Claude Code sessions started by this server.
// Commands are fixed argv arrays; the browser never supplies a command line.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ChatError } from './lib.mjs';

const exec = promisify(execFile);
const MODELS = { opus: 'Opus', sonnet: 'Sonnet', fable: 'Fable' };
const MIN_FREE_BYTES = 1.5 * 1024 ** 3;
const MAX_ACTIVE = 4;
const BG_ID_RE = /^[0-9a-f]{8,64}$/i;
const BG_SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INACTIVE = ['stopped', 'offline', 'completed', 'failed'];
// `claude agents --json` 은 백그라운드 세션의 상태를 state 에, interactive 세션은 status 에 담는다
const liveState = (a) => {
  const state = a.state ?? a.status ?? null;
  return state === 'working' ? 'running' : state === 'done' ? 'completed' : state;
};
const verified = (agent) => BG_ID_RE.test(agent.bgId) && BG_SESSION_RE.test(agent.bgSessionId);

export function createManagedAgents({ store, chatCli, repoRoot, roomRoot, claude = process.env.AGENT_CHAT_CLAUDE_BIN || 'claude',
  run = (args, options) => exec(claude, args, { windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024, ...options }),
  freeMemory = () => os.freemem(),
  openConsole = (args, { cwd, env } = {}) => {
    if (process.platform !== 'win32') throw new ChatError(501, '로그인·열기는 현재 Windows에서만 지원합니다');
    const child = spawn('cmd.exe', ['/k', claude, ...args], { cwd, env, detached: true, stdio: 'ignore', windowsHide: false });
    if (!child.pid) throw new ChatError(500, '터미널 창을 열지 못했습니다');
    child.unref();
    return true;
  } } = {}) {
  if (!store || !chatCli || !repoRoot || !roomRoot) throw new Error('managed agents 설정이 부족합니다');
  let pendingStarts = 0;
  let launchQueue = Promise.resolve();

  async function serializeLaunch(action) {
    const previous = launchQueue;
    let release;
    launchQueue = new Promise((resolve) => { release = resolve; });
    await previous;
    try { return await action(); }
    finally { release(); }
  }

  async function auth() {
    try {
      const { stdout } = await run(['auth', 'status']);
      const data = JSON.parse(stdout);
      return { loggedIn: data.loggedIn === true };
    } catch (err) {
      if (err instanceof SyntaxError) throw new ChatError(502, 'Claude 인증 상태 응답을 읽을 수 없습니다');
      throw new ChatError(503, `Claude 인증 상태를 확인하지 못했습니다: ${err.message}`);
    }
  }

  async function cliAgents() {
    try {
      const { stdout } = await run(['agents', '--json']);
      const rows = JSON.parse(stdout);
      if (!Array.isArray(rows)) throw new Error('목록 형식이 아닙니다');
      return rows;
    } catch (err) {
      throw new ChatError(503, `Claude 에이전트 목록을 읽지 못했습니다: ${err.message}`);
    }
  }

  async function list(room) {
    const stored = store.listManagedAgents(room);
    const live = await cliAgents();
    return stored.map((row) => {
      const current = verified(row) && live.find((a) => a.kind === 'background'
        && (a.id === row.bgId || a.sessionId === row.bgSessionId));
      const status = row.stoppedAt ? 'stopped' : !verified(row) ? 'unverified'
        : current ? liveState(current) || 'running' : 'offline';
      return { ...row, status };
    });
  }

  async function start(room, options = {}) {
    const model = String(options.model || '').toLowerCase();
    if (!Object.hasOwn(MODELS, model)) throw new ChatError(400, '모델은 opus · sonnet · fable 중 하나여야 합니다');
    const firstTask = String(options.firstTask ?? '').trim();
    if (firstTask.length > 2000) throw new ChatError(400, '첫 일은 2000자까지입니다');
    if (options.keepUnderPressure !== undefined && typeof options.keepUnderPressure !== 'boolean') {
      throw new ChatError(400, '메모리 보호 설정이 올바르지 않습니다');
    }
    const compact = options.autoCompact ?? 200000;
    if (!Number.isSafeInteger(compact) || compact < 100000 || compact > 1000000) {
      throw new ChatError(400, '자동 압축은 100000~1000000 토큰이어야 합니다');
    }
    if (!(await auth()).loggedIn) throw new ChatError(409, 'Claude Code 로그인이 필요합니다');
    const free = freeMemory();
    if (free < MIN_FREE_BYTES) throw new ChatError(409, `가용 메모리 1.5GB 이상이 필요합니다(현재 ${(free / 1024 ** 3).toFixed(2)}GB)`);
    store.listManagedAgents(room); // also verifies that the room exists
    const allLive = await cliAgents();
    const active = allLive.filter((a) => a.kind === 'background' && !INACTIVE.includes(liveState(a))).length;
    if (active + pendingStarts >= MAX_ACTIVE) {
      throw new ChatError(409, `이 PC에서 백그라운드 에이전트는 ${MAX_ACTIVE}개까지입니다`);
    }
    pendingStarts++;

    try {
      return await serializeLaunch(async () => {
        const before = await cliAgents();
        const previousIds = new Set(before.filter((a) => a.kind === 'background').map((a) => a.id));
        const sessionId = crypto.randomUUID();
        const sessionName = sessionId.slice(0, 8);
        const name = `${MODELS[model]}-${sessionName}`;
        const prompt = [
          `Read ${path.join(repoRoot, 'AGENTS.md')} and follow it.`,
          `Join the room "${room}" with ${chatCli}. Use model ${MODELS[model]} and session ${sessionName}; your room name is ${name}.`,
          `The room document root is ${roomRoot}. After joining, read recent messages, post your arrival and keep wait running as AGENTS.md directs.`,
          'If a Claude Code permission prompt needs a person, post a confirmation request in the room and ask the user to open your session with [열기].',
          firstTask ? `First task from the user: ${firstTask}` : 'Wait for the room leader to assign work.',
        ].join('\n');
        const env = { ...process.env, AGENT_CHAT_ROOT: roomRoot };
        delete env.CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP;
        if (options.keepUnderPressure) env.CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP = '1';
        try {
          await run(['--bg', '--session-id', sessionId, '--model', model, '--autocompact', String(compact), prompt],
            { cwd: repoRoot, env });
        } catch (err) {
          const detail = `${err.message || ''}\n${err.stderr || ''}`;
          if (/Workspace not trusted/i.test(detail)) {
            const config = process.env.CLAUDE_CONFIG_DIR
              ? `CLAUDE_CONFIG_DIR=${process.env.CLAUDE_CONFIG_DIR}` : '기본 Claude 설정';
            throw new ChatError(409, `작업 폴더 신뢰 필요 (${config}). [신뢰 확인 창 열기]에서 ${repoRoot}를 직접 승인한 뒤 다시 시작하세요`);
          }
          throw new ChatError(502, `Claude Code를 시작하지 못했습니다: ${err.message}`);
        }
        let matches = [];
        for (let attempt = 0; attempt < 20; attempt++) {
          let after;
          try { after = await cliAgents(); }
          catch { throw new ChatError(502, '시작된 Claude 에이전트 목록을 확인하지 못했습니다'); }
          matches = after.filter((a) => a.kind === 'background' && !previousIds.has(a.id)
            && typeof a.cwd === 'string' && path.resolve(a.cwd).toLowerCase() === path.resolve(repoRoot).toLowerCase());
          if (matches.length !== 0) break;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        const [started] = matches;
        if (matches.length !== 1 || !BG_ID_RE.test(started.id) || !BG_SESSION_RE.test(started.sessionId)) {
          throw new ChatError(502, '시작된 Claude 에이전트를 하나로 특정하지 못했습니다');
        }
        return store.addManagedAgent(room, { sessionId, bgId: started.id, bgSessionId: started.sessionId, model, name });
      });
    } finally {
      pendingStarts--;
    }
  }

  async function stop(room, sessionId) {
    const agent = store.getManagedAgent(room, sessionId);
    if (!agent) throw new ChatError(404, '서버가 시작한 에이전트가 아닙니다');
    if (agent.stoppedAt) return agent;
    if (!verified(agent)) throw new ChatError(400, 'Claude 에이전트 ID를 확인할 수 없어 중지할 수 없습니다');
    try { await run(['stop', agent.bgId]); }
    catch (err) { throw new ChatError(502, `Claude 에이전트를 중지하지 못했습니다: ${err.message}`); }
    return store.stopManagedAgent(room, sessionId);
  }

  function attach(room, sessionId) {
    const agent = store.getManagedAgent(room, sessionId);
    if (!agent) throw new ChatError(404, '서버가 시작한 에이전트가 아닙니다');
    if (!verified(agent)) throw new ChatError(400, 'Claude 에이전트 ID를 확인할 수 없어 열 수 없습니다');
    openConsole(['attach', agent.bgId]);
    return { opened: true };
  }

  function login() {
    openConsole(['auth', 'login']);
    return { opened: true };
  }

  function trust(room) {
    store.listManagedAgents(room); // 방이 있는지 확인한다
    // 서버와 같은 환경(CLAUDE_CONFIG_DIR 포함)을 물려받아, 사용자가 직접 신뢰 여부를 결정한다.
    openConsole([], { cwd: repoRoot, env: { ...process.env } });
    return { opened: true };
  }

  return { auth, list, start, stop, attach, login, trust };
}
