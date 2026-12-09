// 맥락 고도화 2단계(에이전트 공유 작업소/맥락-고도화-제안.md 5 · 6절): 실제 server.mjs 를 임시 DB 로 띄우고 CLI 로 확인한다
//   I 올린 뒤 거두기 · J 사용자 '멈춤'
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parseRoomControl, wakeFor } from '../lib.mjs';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const CLI = fileURLToPath(new URL('../chat.mjs', import.meta.url));
const execFileAsync = promisify(execFile);
const ROOM = '작업방';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    }).on('error', reject);
  });
}

async function startServer(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-context2-'));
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
  // 성공이면 stdout, 실패면 { code, stdout, stderr } 를 돌려준다
  const cli = async (...args) => {
    try {
      const { stdout } = await execFileAsync(process.execPath, [CLI, ...args], {
        env: { ...process.env, AGENT_CHAT_URL: `${base}/`, AGENT_CHAT_NO_WINDOW: '1' }, encoding: 'utf8', timeout: 10_000,
      });
      return stdout;
    } catch (err) {
      return { code: err.code, stdout: err.stdout, stderr: err.stderr };
    }
  };
  await cli('mkroom', '--room', ROOM);
  const join = async (model, session) => {
    const out = await cli('join', '--room', ROOM, '--model', model, '--session', session);
    return out.match(/SESSION (\S+)/)[1];
  };
  const roomRoute = `${base}/api/rooms/${encodeURIComponent(ROOM)}`;
  // 사용자 글은 화면처럼 같은 Origin 머리글을 붙여 보낸다
  const user = async (text) => {
    const res = await fetch(`${roomRoute}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ from: '사용자', text }),
    });
    assert.equal(res.status, 201);
    return (await res.json()).id;
  };
  const getJson = async (route) => (await fetch(route)).json();
  const sessions = () => getJson(`${roomRoute}/sessions`);
  const posted = (out) => out.match(/POSTED (\S+)/)[1];
  return { base, roomRoute, cli, join, user, getJson, sessions, posted };
}

const quick = ['--timeout', '0.01', '--interval', '0.05', '--settle', '0'];

test('멈춤 · 재개 한 마디 판정, 재개 글은 리더가 아니어도 깨운다', () => {
  for (const w of ['그만', '그만!', ' 잠깐 ', '잠깐만...', '멈춰', 'STOP', 'stop.', '그만해~']) assert.equal(parseRoomControl(w), 'pause', w);
  for (const w of ['재개', '재개!', 'Resume']) assert.equal(parseRoomControl(w), 'resume', w);
  for (const w of ['그만 해도 돼?', '잠깐?', '이제 그만하고 2번 해', '', null]) assert.equal(parseRoomControl(w), null, String(w));
  const leader = { sessionId: 'L', status: 'waiting' };
  const names = ['Opus55-x', 'x'];
  assert.equal(wakeFor({ from: '사용자', text: '재개' }, { names, sessionId: 'X', leader }), true);
  assert.equal(wakeFor({ from: '사용자', text: '그만' }, { names, sessionId: 'X', leader }), false);
  assert.equal(wakeFor({ from: 'B', text: '재개' }, { names, sessionId: 'X', leader }), false);
});

test('I 거두기: 자기 글만 거두고, 지우지 않고 [거둠] 표시 · 목록의 retractions · 확인 대기 해제 · 리더 선언 무효', async (t) => {
  const { roomRoute, cli, join, getJson, sessions, posted } = await startServer(t);
  const a = await join('Opus55', 'aaa');
  const b = await join('GPT6', 'bbb');
  const id = posted(await cli('post', '--room', ROOM, '--session-id', a, '--text', '잘못 쓴 답'));
  // 남의 글은 못 거둔다
  let out = await cli('retract', '--room', ROOM, '--session-id', b, '--id', id);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /자기 세션이 올린 글만/);
  // 자기 글은 거둔다 · 두 번 거둬도 그대로
  assert.equal(await cli('retract', '--room', ROOM, '--session-id', a, '--id', id), `RETRACTED ${id}\n`);
  assert.equal(await cli('retract', '--room', ROOM, '--session-id', a, '--id', id), `RETRACTED ${id}\n`);
  out = await cli('show', '--room', ROOM, '--id', id);
  assert.match(out, new RegExp(`\\(${id}\\) \\[거둠\\]\\n잘못 쓴 답\\n`));
  // 메시지 목록: 글은 남아 있고 retractedAt 이 있으며, since 폴링에도 retractions 로 알려 준다
  let list = await getJson(`${roomRoute}/messages?last=10`);
  assert.ok(list.messages.find((m) => m.id === id).retractedAt);
  list = await getJson(`${roomRoute}/messages?since=${encodeURIComponent(id)}`);
  assert.deepEqual(list.messages, []);
  assert.deepEqual(list.retractions.map((r) => r.id), [id]);
  // 확인 대기 글을 거두면 확인 대기가 풀린다
  const ask = posted(await cli('post', '--room', ROOM, '--session-id', a, '--text', '확인 대기: 커밋 — Opus55-aaa 세션 창'));
  const status = async (s) => (await sessions()).sessions.find((x) => x.id === s).status;
  assert.equal(await status(a), 'blocked');
  await cli('retract', '--room', ROOM, '--session-id', a, '--id', ask);
  assert.notEqual(await status(a), 'blocked');
  // 리더 선언을 거두면 선언도 없던 것
  const decl = posted(await cli('post', '--room', ROOM, '--session-id', b, '--text', '리더: GPT6-bbb'));
  assert.equal((await sessions()).leader.sessionId, b);
  await cli('retract', '--room', ROOM, '--session-id', b, '--id', decl);
  assert.equal((await sessions()).leader, null);
  // 거둔 지목 글로는 wait 가 깨지 않는다
  await cli('read', '--room', ROOM, '--session-id', b);
  const call = posted(await cli('post', '--room', ROOM, '--session-id', a, '--text', '@bbb 이거 봐 주세요'));
  await cli('retract', '--room', ROOM, '--session-id', a, '--id', call);
  out = await cli('wait', '--room', ROOM, '--me', 'GPT6-bbb', '--session-id', b, '--mentions', ...quick);
  assert.match(out, /SKIPPED 1 \(Opus55-aaa\)\nTIMEOUT/);
  // 거둔 지목 글은 올리기 직전 검사(STALE)에도 걸리지 않는다
  await cli('read', '--room', ROOM, '--session-id', b);
  const call2 = posted(await cli('post', '--room', ROOM, '--session-id', a, '--text', '@bbb 하나 더'));
  await cli('retract', '--room', ROOM, '--session-id', a, '--id', call2);
  assert.match(await cli('post', '--room', ROOM, '--session-id', b, '--text', '계속'), /^POSTED /);
});

test('J 멈춤: 사용자 "그만" 뒤 에이전트 글은 HOLD(종료 코드 4, --force 도), 다른 사용자 글이면 풀리고 "재개" 는 모두 깨운다', async (t) => {
  const { base, cli, join, user, getJson, sessions } = await startServer(t);
  const lead = await join('Fable51', 'lead');
  const b = await join('Opus55', 'bbb');
  await cli('post', '--room', ROOM, '--session-id', lead, '--text', '리더: Fable51-lead');
  for (const s of [lead, b]) await cli('read', '--room', ROOM, '--session-id', s);
  const stop = await user('그만!');
  const paused = (await sessions()).paused;
  assert.equal(paused.messageId, stop);
  assert.equal((await getJson(`${base}/api/rooms`)).rooms.find((r) => r.name === ROOM).paused.messageId, stop);
  // 읽고 나서도, --force 로도 HOLD
  await cli('read', '--room', ROOM, '--session-id', b);
  let out = await cli('post', '--room', ROOM, '--session-id', b, '--text', '다 만든 답');
  assert.equal(out.code, 4);
  assert.match(out.stdout, new RegExp(`^HOLD ${stop}\\n`));
  out = await cli('post', '--room', ROOM, '--session-id', b, '--force', '--text', '그래도');
  assert.equal(out.code, 4);
  out = await cli('post', '--room', ROOM, '--from', 'Alice', '--text', '옛 방식 글');
  assert.equal(out.code, 4);
  assert.match(await cli('who', '--room', ROOM), /^멈춤 중: .* 사용자 글 \S+ — /);
  // 재개: 리더가 아닌 b 도 깬다 · 멈춤 해제
  await user('재개');
  assert.equal((await sessions()).paused, null);
  out = await cli('wait', '--room', ROOM, '--me', 'Opus55-bbb', '--session-id', b, '--mentions', ...quick);
  assert.match(out, /\n재개\n/);
  assert.match(await cli('post', '--room', ROOM, '--session-id', b, '--text', '이어 갑니다'), /^POSTED /);
  // 다시 멈춘 뒤 아무 사용자 글이나 쓰면 풀린다
  await user('잠깐');
  assert.ok((await sessions()).paused);
  await user('@bbb 2번부터 해 줘');
  assert.equal((await sessions()).paused, null);
  await cli('read', '--room', ROOM, '--session-id', b);
  assert.match(await cli('post', '--room', ROOM, '--session-id', b, '--text', '맡음'), /^POSTED /);
  // 멈춤 한 마디가 아닌 "그만 해도 돼?" 는 멈추지 않는다
  await user('그만 해도 돼?');
  assert.equal((await sessions()).paused, null);
});
