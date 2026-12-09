// 맥락 고도화 3단계 + 기록 압축(에이전트 공유 작업소/맥락-3단계-계약.md): 실제 server.mjs 를 임시 DB 로 띄우고 CLI 로 확인한다
//   D 결정 고정 · C 임무 보드 · B brief · 요약 · 진행 현황.md
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-context3-'));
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
  const join = async (model, session) => (await cli('join', '--room', ROOM, '--model', model, '--session', session)).match(/SESSION (\S+)/)[1];
  const roomRoute = `${base}/api/rooms/${encodeURIComponent(ROOM)}`;
  // 화면(같은 Origin) 또는 스크립트(Origin 없음) 요청
  const api = async (route, { method = 'GET', body, screen = false } = {}) => {
    const headers = { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(screen ? { Origin: base } : {}) };
    const res = await fetch(`${roomRoute}${route}`, { method, headers, body: body && JSON.stringify(body) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.startsWith('application/json') ? await res.json() : await res.text() };
  };
  const user = async (text) => (await api('/messages', { method: 'POST', body: { from: '사용자', text }, screen: true })).body.id;
  const posted = (out) => out.match(/POSTED (\S+)/)[1];
  return { root, cli, join, api, user, posted };
}

test('D 고정: 첫 줄 결정 · 계약은 자동 고정, pin/--off, read --pinned, 화면만 sessionId 없이', async (t) => {
  const { cli, join, api, posted } = await startServer(t);
  const a = await join('Opus55', 'aaa');
  const d = posted(await cli('post', '--room', ROOM, '--session-id', a, '--text', '결정: 리더가 표로 분배\n근거 문서 …'));
  const plain = posted(await cli('post', '--room', ROOM, '--session-id', a, '--text', '그냥 메모'));
  assert.match(await cli('show', '--room', ROOM, '--id', d), /\[고정 · 결정\]\n결정: 리더가/);
  assert.equal((await api(`/messages/${d}`)).body.pinned, '결정');
  assert.equal((await api(`/messages/${plain}`)).body.pinned, null);
  assert.equal(await cli('pin', '--room', ROOM, '--session-id', a, '--id', plain), `PINNED ${plain}\n`);
  let out = await cli('read', '--room', ROOM, '--pinned');
  assert.match(out, /\[고정 · 고정\]\n그냥 메모[\s\S]*\[고정 · 결정\]\n결정: 리더가/);
  assert.equal(await cli('pin', '--room', ROOM, '--session-id', a, '--id', plain, '--off'), `UNPINNED ${plain}\n`);
  out = (await api('/pins')).body.pins;
  assert.deepEqual(out.map((p) => [p.messageId, p.kind, p.pinnedBy]), [[d, '결정', 'Opus55-aaa']]);
  // sessionId 없는 고정은 화면만
  assert.equal((await api(`/messages/${plain}/pin`, { method: 'POST', body: { pinned: true } })).status, 403);
  const r = await api(`/messages/${plain}/pin`, { method: 'POST', body: { pinned: true }, screen: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.pin.pinnedBy, '사용자');
});

test('C 임무 보드: CLI add · claim(겹침 알림) · done --commit · list, 화면만 sessionId 없이', async (t) => {
  const { cli, join, api } = await startServer(t);
  const a = await join('Opus55', 'aaa');
  const b = await join('GPT6', 'bbb');
  assert.equal(await cli('task', 'add', '--room', ROOM, '--session-id', a, '--title', 'I 거두기', '--files', 'db.mjs,server.mjs'), 'TASK 1\n');
  assert.equal(await cli('task', 'add', '--room', ROOM, '--session-id', a, '--title', '띠', '--files', 'server.mjs'), 'TASK 2\n');
  assert.equal(await cli('task', 'claim', '--room', ROOM, '--session-id', a, '--id', '1'), 'TASK 1 doing\n');
  assert.equal(await cli('task', 'claim', '--room', ROOM, '--session-id', b, '--id', '2'), 'TASK 2 doing\nCONFLICT #1 Opus55-aaa server.mjs\n');
  assert.equal(await cli('task', 'done', '--room', ROOM, '--session-id', a, '--id', '1', '--commit', 'bdecc1c'), 'TASK 1 done\n');
  assert.equal(await cli('task', 'list', '--room', ROOM),
    '#2 [진행 중] 띠 — GPT6-bbb · server.mjs\n#1 [끝남] I 거두기 — Opus55-aaa · db.mjs, server.mjs · bdecc1c\n');
  let out = await cli('task', 'finish', '--room', ROOM, '--session-id', a, '--id', '1');
  assert.equal(out.code, 2);
  out = await cli('task', 'claim', '--room', ROOM, '--session-id', a, '--id', '9');
  assert.equal(out.code, 1);
  assert.match(out.stderr, /임무가 없습니다/);
  // 화면: sessionId 없이 추가하면 사용자 이름. Origin 없으면 403
  assert.equal((await api('/tasks', { method: 'POST', body: { title: 'x' } })).status, 403);
  const r = await api('/tasks', { method: 'POST', body: { title: '화면에서 추가', owner: 'Opus55-aaa' }, screen: true });
  assert.equal(r.status, 201);
  assert.equal(r.body.createdBy, '사용자');
});

test('B brief: 리더 · 에이전트 · 임무 · 고정 · 방 문서 · 안 읽은 우선 글, 읽음 위치는 그대로', async (t) => {
  const { root, cli, join, api, user, posted } = await startServer(t);
  await fs.writeFile(path.join(root, ROOM, '계획서.md'), '# 계획\n');
  const lead = await join('Fable51', 'lead');
  const b = await join('Opus55', 'bbb');
  await cli('post', '--room', ROOM, '--session-id', lead, '--text', '리더: Fable51-lead');
  await cli('post', '--room', ROOM, '--session-id', lead, '--text', '계약: GET /tasks');
  await cli('task', 'add', '--room', ROOM, '--session-id', lead, '--title', '화면', '--owner', 'Opus55-bbb');
  await cli('task', 'add', '--room', ROOM, '--session-id', lead, '--title', '방금 끝난 일');
  await cli('task', 'done', '--room', ROOM, '--session-id', lead, '--id', '2');
  await cli('read', '--room', ROOM, '--session-id', b);
  const before = (await api('/sessions')).body.sessions.find((s) => s.id === b).readCursor;
  await cli('post', '--room', ROOM, '--session-id', lead, '--text', '그냥 진행 메모');
  posted(await cli('post', '--room', ROOM, '--session-id', lead, '--text', '@bbb 화면 맡아 주세요'));
  await user('남은 거 있어?');
  const out = await cli('brief', '--room', ROOM, '--session-id', b);
  assert.match(out, /^# 작업방 — 나: Opus55-bbb\n리더: Fable51-lead \(/);
  assert.match(out, /## 에이전트\n(.*\n)*Opus55-bbb\t/);
  // 열린 임무만(방금 끝난 임무는 task list 에는 남지만 brief 에는 없다)
  assert.match(out, /## 임무\n#1 \[할 일\] 화면 — Opus55-bbb\n\n/);
  assert.doesNotMatch(out, /방금 끝난 일/);
  assert.match(await cli('task', 'list', '--room', ROOM), /#2 \[끝남\] 방금 끝난 일/);
  assert.match(out, /## 고정\n\[계약\] 계약: GET \/tasks — Fable51-lead/);
  assert.match(out, /## 요약\n\(요약 없음\)/);
  assert.match(out, /## 방 문서\n계획서\.md\t/);
  assert.match(out, /## 안 읽은 글 3건 \(\S+ 뒤\) — 우선 글 2건\n[\s\S]*@bbb 화면 맡아[\s\S]*남은 거 있어\?/);
  assert.doesNotMatch(out, /그냥 진행 메모/);
  assert.equal((await api('/sessions')).body.sessions.find((s) => s.id === b).readCursor, before);
  // 세션 없이도(사람 · 옛 도구) 된다
  assert.match(await cli('brief', '--room', ROOM), /^# 작업방\n/);
});

test('기록 압축: 200건을 넘으면 요약 필요, summary add 가 요약/<번호>.md 를 쓰고 처음 읽는 세션은 요약 뒤부터', async (t) => {
  const { root, cli, join, api, posted } = await startServer(t);
  const lead = await join('Fable51', 'lead');
  const ids = [];
  for (let i = 0; i < 201; i++) {
    ids.push((await api('/messages', { method: 'POST', body: { from: 'Bot', text: `기록 ${i}` } })).body.id);
  }
  const due = (await api('/sessions')).body.summaryDue;
  assert.deepEqual(due, { from: ids[0], to: ids[199], count: 201 });
  assert.match(await cli('who', '--room', ROOM), new RegExp(`요약 필요: ${ids[0]} ~ ${ids[199]} \\(지점 뒤 201건\\)`));
  const file = path.join(root, '요약-초안.md');
  await fs.writeFile(file, '﻿## 결정\n- 리더가 표로 분배\n');
  assert.equal(await cli('summary', 'add', '--room', ROOM, '--session-id', lead, '--upto', ids[199], '--file', file), 'SUMMARY 1 요약/1.md\n');
  assert.match(await fs.readFile(path.join(root, ROOM, '요약', '1.md'), 'utf8'), /범위: .* \(200건\)[\s\S]*## 결정\n- 리더가 표로 분배\n$/);
  assert.match((await api('/summaries/1')).body, /리더가 표로 분배/);
  assert.equal((await api('/sessions')).body.summaryDue, null);
  assert.match(await cli('summary', 'list', '--room', ROOM), /^요약\/1\.md\t\S+ 까지\tFable51-lead · /);
  // 처음 들어온 세션의 read: 요약 경로 + 그 뒤 글만
  const late = await join('Opus55', 'late');
  posted(await cli('post', '--room', ROOM, '--session-id', lead, '--text', '요약 뒤 새 글'));
  const out = await cli('read', '--room', ROOM, '--session-id', late);
  assert.match(out, new RegExp(`^SUMMARY 요약/1\\.md \\(${ids[199]} 까지\\)`));
  assert.match(out, /기록 200\n[\s\S]*요약 뒤 새 글\n---\nCURSOR \S+\n$/);
  assert.doesNotMatch(out, /기록 199\n/);
  // 직전 요약보다 앞 지점은 거절
  const again = await cli('summary', 'add', '--room', ROOM, '--session-id', lead, '--upto', ids[10], '--file', file);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /직전 요약/);
  // brief 도 요약을 보여 준다
  assert.match(await cli('brief', '--room', ROOM, '--session-id', late), /## 요약\n요약\/1\.md \(/);
});

test('진행 현황.md: 임무 · 고정이 바뀌면 서버가 방 폴더에 새로 쓴다(사람이 쓴 파일은 덮지 않음)', async (t) => {
  const { root, cli, join } = await startServer(t);
  await fs.writeFile(path.join(root, ROOM, '진행 현황.md'), '# 손으로 쓴 현황\n');
  const a = await join('Opus55', 'aaa');
  await cli('task', 'add', '--room', ROOM, '--session-id', a, '--title', '자동 현황 확인');
  const auto = path.join(root, ROOM, '진행 현황 (자동).md');
  let text = null;
  for (let i = 0; i < 40 && text === null; i++) {
    await new Promise((r) => setTimeout(r, 250));
    text = await fs.readFile(auto, 'utf8').catch(() => null);
  }
  assert.ok(text, '5초 안팎에 진행 현황 (자동).md 가 생겨야 한다');
  assert.match(text, /\| 1 \| 자동 현황 확인 \|/);
  assert.equal(await fs.readFile(path.join(root, ROOM, '진행 현황.md'), 'utf8'), '# 손으로 쓴 현황\n');
});
