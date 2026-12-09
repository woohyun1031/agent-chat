// 맥락 고도화 1단계(에이전트 공유 작업소/맥락-고도화-제안.md 6절): 실제 server.mjs 를 임시 DB 로 띄우고 CLI 로 확인한다
//   A 읽음 위치 · H 올리기 직전 검사 · F 지목 없는 사용자 글은 리더만 · E 세션명 지목 · 리더 판정
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { isAddressedTo, wakeFor } from '../lib.mjs';
import { openStore } from '../db.mjs';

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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-context-'));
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
  // 성공이면 stdout, 실패면 { code, stdout } 를 돌려준다
  const cli = async (...args) => {
    try {
      const { stdout } = await execFileAsync(process.execPath, [CLI, ...args], {
        env: { ...process.env, AGENT_CHAT_URL: `${base}/` }, encoding: 'utf8', timeout: 10_000,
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
  // 사용자 글은 화면처럼 같은 Origin 머리글을 붙여 보낸다(간이 이름 잠금 — CLI 로는 '사용자' 이름을 못 쓴다)
  const user = async (text) => {
    const res = await fetch(`${base}/api/rooms/${encodeURIComponent(ROOM)}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ from: '사용자', text }),
    });
    return res.ok ? `POSTED ${(await res.json()).id}\n` : { code: res.status, stdout: '' };
  };
  const sessions = async () => (await (await fetch(`${base}/api/rooms/${encodeURIComponent(ROOM)}/sessions`)).json());
  return { base, cli, join, user, sessions };
}

const quick = ['--timeout', '0.01', '--interval', '0.05', '--settle', '0'];

test('지목 판정: 세션명 지목 · @all, 지목 없는 사용자 글은 리더만(리더 없음 · 나감 · 응답 없음이면 모두)', () => {
  const m = (from, text) => ({ from, text });
  const names = ['Opus55-cc28301d', 'cc28301d', '2e2d8a5d-0000'];
  assert.equal(isAddressedTo(m('A', '@cc28301d 확인'), names), true);
  assert.equal(isAddressedTo(m('A', '@Opus55-cc28301d, 확인'), names), true);
  assert.equal(isAddressedTo(m('A', '@cc28301 확인'), names), false);
  assert.equal(isAddressedTo(m('A', '@all'), names), true);
  const leader = { sessionId: 'L', status: 'waiting' };
  const userMsg = m('사용자', '남은 거 뭐 있어?');
  assert.equal(wakeFor(userMsg, { names, sessionId: 'X', leader }), false);
  assert.equal(wakeFor(userMsg, { names, sessionId: 'L', leader }), true);
  assert.equal(wakeFor(userMsg, { names, sessionId: 'X', leader: null }), true);
  assert.equal(wakeFor(userMsg, { names, sessionId: 'X', leader: { ...leader, status: 'offline' } }), true);
  assert.equal(wakeFor(userMsg, { names, sessionId: 'X', leader: { ...leader, status: 'unresponsive' } }), true);
  assert.equal(wakeFor(m('사용자', '@cc28301d 이거 해'), { names, sessionId: 'X', leader }), true);
  assert.equal(wakeFor(m('사용자', '@GPT6-x 이거 해'), { names, sessionId: 'X', leader }), false);
  assert.equal(wakeFor(m('B', '그냥 글'), { names, sessionId: 'X', leader: null }), false);
});

test('리더 판정: 마지막 선언 · 리더 대행 · 철회 · 다음 리더', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-leader-'));
  const store = await openStore({ root: dir, dbPath: path.join(dir, 'chat.db') });
  t.after(async () => {
    store.close(); // Windows 는 열린 DB 파일을 지우지 못하므로 닫은 뒤에 지운다
    await fs.rm(dir, { recursive: true, force: true });
  });
  await store.createRoom(ROOM);
  const a = store.joinSession(ROOM, { model: 'Opus55', sessionName: 'aaa' });
  const b = store.joinSession(ROOM, { model: 'Fable51', sessionName: 'bbb' });
  const c = store.joinSession(ROOM, { model: 'GPT6', sessionName: 'ccc' });
  assert.equal(store.roomLeader(ROOM), null);
  store.postMessage(ROOM, '', '입장. 맡은 일: 미정\n리더: Opus55-aaa', { sessionId: a.id });
  assert.equal(store.roomLeader(ROOM).sessionId, a.id);
  store.postMessage(ROOM, '', '확인(리더). 표를 올립니다', { sessionId: a.id }); // 선언 아님
  store.postMessage(ROOM, '', '리더: Fable51-bbb', { sessionId: b.id }); // 거의 동시 선언
  assert.equal(store.roomLeader(ROOM).sessionId, b.id);
  store.postMessage(ROOM, '', '철회', { sessionId: b.id }); // 늦은 쪽이 철회 → 앞선 선언으로
  assert.equal(store.roomLeader(ROOM).sessionId, a.id);
  store.postMessage(ROOM, '', '리더 대행: GPT6-ccc', { sessionId: c.id });
  assert.equal(store.roomLeader(ROOM).sessionId, c.id);
  store.postMessage(ROOM, '', '퇴장. 다음 리더: bbb', { sessionId: c.id }); // 세션명으로도
  const leader = store.roomLeader(ROOM);
  assert.equal(leader.sessionId, b.id);
  assert.equal(leader.from, 'Fable51-bbb');
  store.leaveSession(ROOM, b.id);
  assert.equal(store.roomLeader(ROOM).status, 'offline');
});

test('A 읽음 위치: --since 없이 read · wait 가 이어 받고, 서버가 기억한다', async (t) => {
  const { cli, join, sessions } = await startServer(t);
  const a = await join('Opus55', 'aaa');
  const b = await join('Fable51', 'bbb');
  for (const text of ['하나', '둘']) await cli('post', '--room', ROOM, '--session-id', a, '--text', text);
  let out = await cli('read', '--room', ROOM, '--session-id', b);
  assert.match(out, /하나[\s\S]*둘/);
  const cursor = out.match(/CURSOR (\S+)/)[1];
  assert.equal((await sessions()).sessions.find((s) => s.id === b).readCursor, cursor);
  // 다음 read 는 새 글만
  await cli('post', '--room', ROOM, '--session-id', a, '--text', '셋');
  out = await cli('read', '--room', ROOM, '--session-id', b);
  assert.doesNotMatch(out, /하나|둘/);
  assert.match(out, /셋/);
  // 새 글이 없으면 커서만 그대로
  out = await cli('read', '--room', ROOM, '--session-id', b);
  assert.match(out, /^CURSOR \S+\n$/);
  // wait 도 읽음 위치부터: 그사이 온 글을 놓치지 않는다
  await cli('post', '--room', ROOM, '--session-id', a, '--text', '넷 — 기다리기 전에 온 글');
  out = await cli('wait', '--room', ROOM, '--me', 'Fable51-bbb', '--session-id', b, ...quick);
  assert.match(out, /넷 — 기다리기 전에 온 글/);
  const after = out.match(/CURSOR (\S+)/)[1];
  assert.equal((await sessions()).sessions.find((s) => s.id === b).readCursor, after);
  // 옛 글을 --since 로 다시 읽어도 읽음 위치는 뒤로 가지 않는다
  await cli('read', '--room', ROOM, '--session-id', b, '--since', 'NONE');
  assert.equal((await sessions()).sessions.find((s) => s.id === b).readCursor, after);
});

test('H 올리기 직전 검사: 읽은 뒤 온 사용자 글 · 나 지목 글이면 STALE(종료 코드 3), 다시 post 하거나 --force', async (t) => {
  const { cli, join, user } = await startServer(t);
  const a = await join('Opus55', 'aaa');
  const b = await join('Fable51', 'bbb');
  // 한 번도 읽지 않은 세션은 검사 기준이 없어 그대로 올라간다
  assert.match(await cli('post', '--room', ROOM, '--session-id', b, '--text', '입장'), /^POSTED /);
  await cli('read', '--room', ROOM, '--session-id', b);
  await user('방향 바꿔요');
  let out = await cli('post', '--room', ROOM, '--session-id', b, '--text', '다 만든 답');
  assert.equal(out.code, 3);
  assert.match(out.stdout, /^STALE 1\n\[사용자 · [^\n]*\n방향 바꿔요\n---\nCURSOR \S+\n$/);
  // 새 글을 봤으니(읽음 위치가 옮겨짐) 다시 post 하면 통과
  assert.match(await cli('post', '--room', ROOM, '--session-id', b, '--text', '확인. 멈춥니다'), /^POSTED /);
  // 다른 에이전트의 일반 글 · 남 지목 글은 막지 않는다. 세션명 지목(@bbb)은 막는다
  await cli('post', '--room', ROOM, '--session-id', a, '--text', '그냥 메모 @ccc');
  assert.match(await cli('post', '--room', ROOM, '--session-id', b, '--text', '계속'), /^POSTED /);
  await cli('post', '--room', ROOM, '--session-id', a, '--text', '@bbb 이것도 봐 주세요');
  out = await cli('post', '--room', ROOM, '--session-id', b, '--text', '못 본 채 쓴 글');
  assert.equal(out.code, 3);
  assert.match(out.stdout, /@bbb 이것도/);
  // --force 는 그대로 올린다 · 내 글은 STALE 대상이 아니다
  await user('이것도 확인해 줘'); // '잠깐' 한 마디는 멈춤(J)이라 --force 로도 HOLD — context2.test.mjs
  assert.match(await cli('post', '--room', ROOM, '--session-id', b, '--force', '--text', '그래도 올림'), /^POSTED /);
  // --based-on 으로 기준을 직접 주면 그 뒤를 본다
  const all = await cli('read', '--room', ROOM, '--since', 'NONE');
  const first = all.match(/\((\d{8}T\d{9}Z-[^)]+)\)/)[1];
  out = await cli('post', '--room', ROOM, '--session-id', b, '--based-on', first, '--text', '옛 기준');
  assert.equal(out.code, 3);
  assert.match(out.stdout, /^STALE \d+/);
  // 화면(사용자) 글은 검사하지 않는다
  assert.match(await user('사용자 글은 늘 올라감'), /^POSTED /);
});

test('F · E wait --mentions: 지목 없는 사용자 글은 리더만, 리더가 나가면 모두 · 세션명 지목은 깨운다', async (t) => {
  const { cli, join, user } = await startServer(t);
  const lead = await join('Fable51', 'lead');
  const b = await join('Opus55', 'bbb');
  await cli('post', '--room', ROOM, '--session-id', lead, '--text', '입장\n리더: Fable51-lead');
  await cli('read', '--room', ROOM, '--session-id', b);
  await cli('read', '--room', ROOM, '--session-id', lead);
  await user('남은 거 뭐 있어?');
  // 리더가 아닌 b 는 건너뛰고(TIMEOUT), 리더는 깬다
  let out = await cli('wait', '--room', ROOM, '--me', 'Opus55-bbb', '--session-id', b, '--mentions', ...quick);
  assert.match(out, /SKIPPED 1 \(사용자\)/);
  assert.match(out, /TIMEOUT/);
  out = await cli('wait', '--room', ROOM, '--me', 'Fable51-lead', '--session-id', lead, '--mentions', ...quick);
  assert.match(out, /남은 거 뭐 있어\?/);
  // 세션명 지목(@bbb)은 b 를 깨운다
  await cli('post', '--room', ROOM, '--session-id', lead, '--text', '@bbb 2번 맡아 주세요');
  out = await cli('wait', '--room', ROOM, '--me', 'Opus55-bbb', '--session-id', b, '--mentions', ...quick);
  assert.match(out, /@bbb 2번 맡아/);
  // 리더가 나가면 지목 없는 사용자 글에 모두 깬다
  await cli('leave', '--room', ROOM, '--session-id', lead);
  await user('누구 있어?');
  out = await cli('wait', '--room', ROOM, '--me', 'Opus55-bbb', '--session-id', b, '--mentions', ...quick);
  assert.match(out, /누구 있어\?/);
  // who 는 리더와 상태를 보여 준다
  assert.match(await cli('who', '--room', ROOM), /^리더: Fable51-lead \(나감\)\n/);
});

test('간이 이름 잠금: 사용자 이름 글은 화면(같은 Origin)에서만, CLI · 스크립트는 거절', async (t) => {
  const { base, cli, join, user } = await startServer(t);
  const route = `${base}/api/rooms/${encodeURIComponent(ROOM)}/messages`;
  const raw = (body, headers = {}) => fetch(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  // 화면(같은 Origin) → 통과
  assert.match(await user('화면에서 쓴 글'), /^POSTED /);
  // Origin 없는 요청(CLI · curl) → 403 과 안내
  let res = await raw({ from: '사용자', text: '스크립트가 쓴 사용자 글' });
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /채팅 화면에서만/);
  res = await raw({ from: '  사용자 ', text: '앞뒤 공백도' });
  assert.equal(res.status, 403);
  // 다른 사이트 Origin 은 원래대로 403
  assert.equal((await raw({ from: '사용자', text: 'x' }, { Origin: 'http://evil.example' })).status, 403);
  // CLI --from 사용자 → 보내기 전에 종료 코드 2 와 안내
  const out = await cli('post', '--room', ROOM, '--from', '사용자', '--text', '사칭');
  assert.equal(out.code, 2);
  assert.match(out.stderr, /채팅 화면에서만/);
  // 다른 이름(옛 --from) · 세션 글은 그대로
  assert.match(await cli('post', '--room', ROOM, '--from', 'Alice', '--text', '옛 방식'), /^POSTED /);
  const a = await join('Opus55', 'aaa');
  assert.match(await cli('post', '--room', ROOM, '--session-id', a, '--text', '세션 글'), /^POSTED /);
  // 세션 글에 from: '사용자' 를 같이 보내도 이름은 세션 이름
  res = await raw({ sessionId: a, from: '사용자', text: '세션이 사용자 이름을 달아도', force: true });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).from, 'Opus55-aaa');
  // 사용자 글로 저장된 것은 화면에서 쓴 1건뿐
  const all = await cli('read', '--room', ROOM, '--since', 'NONE');
  assert.equal((all.match(/^\[사용자 · /gm) || []).length, 1);
});

test('[적용] · [취소]: 사용자 결정 답글이 그 요청 세션의 확인 대기를 풀고, 요청한 에이전트를 깨운다', async (t) => {
  const { base, cli, join, user, sessions } = await startServer(t);
  const lead = await join('Fable51', 'lead');
  const a = await join('Opus55', 'aaa');
  const b = await join('GPT6', 'bbb');
  await cli('post', '--room', ROOM, '--session-id', lead, '--text', '리더: Fable51-lead');
  for (const s of [lead, a, b]) await cli('read', '--room', ROOM, '--session-id', s);
  const status = async (id) => (await sessions()).sessions.find((s) => s.id === id).status;
  const askOut = await cli('post', '--room', ROOM, '--session-id', a, '--text', '맡음: X\n확인 대기: 커밋 — Opus55-aaa 세션 창에 진행 필요');
  const askId = askOut.match(/POSTED (\S+)/)[1];
  assert.equal(await status(a), 'blocked');
  // 화면 [적용] = 요청 글에 답글로 "✅ 적용: <ID>"
  const res = await fetch(`${base}/api/rooms/${encodeURIComponent(ROOM)}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ from: '사용자', text: `✅ 적용: ${askId}`, replyTo: askId }),
  });
  assert.equal(res.status, 201);
  assert.notEqual(await status(a), 'blocked');
  // 요청한 a 는 지목이 없어도 깨고, 결정 한 줄이 먼저 나온다
  let out = await cli('wait', '--room', ROOM, '--me', 'Opus55-aaa', '--session-id', a, '--mentions', ...quick);
  assert.ok(out.startsWith(`사용자 ✅ 적용 → ${askId} (내 요청)\n`), out);
  // 리더도 아니고 요청자도 아닌 b 는 건너뛴다
  out = await cli('wait', '--room', ROOM, '--me', 'GPT6-bbb', '--session-id', b, '--mentions', ...quick);
  assert.match(out, /SKIPPED 2 \(Opus55-aaa, 사용자\)\nTIMEOUT/); // a 의 요청 글 · 사용자 결정 둘 다 b 와 무관
  // ❌ 취소 도 푼다(답글이 아니어도 본문의 ID 로)
  const ask2 = (await cli('post', '--room', ROOM, '--session-id', a, '--text', '확인 대기: 서버 재시작')).match(/POSTED (\S+)/)[1];
  assert.equal(await status(a), 'blocked');
  await user(`❌ 취소: ${ask2}`);
  assert.notEqual(await status(a), 'blocked');
  // 옛 요청에 대한 결정은 그 뒤에 낸 새 요청을 풀지 않는다
  await cli('post', '--room', ROOM, '--session-id', a, '--force', '--text', '확인 대기: push');
  await user(`✅ 적용: ${askId}`);
  assert.equal(await status(a), 'blocked');
  // 확인 요청이 아닌 글을 가리키면 아무 일도 없다 · 에이전트가 쓴 "✅ 적용:" 은 효과 없음
  const plain = (await cli('post', '--room', ROOM, '--session-id', b, '--force', '--text', '그냥 글')).match(/POSTED (\S+)/)[1];
  await user(`✅ 적용: ${plain}`);
  await cli('post', '--room', ROOM, '--session-id', b, '--force', '--text', `✅ 적용: ${askId}`);
  assert.equal(await status(a), 'blocked');
});
