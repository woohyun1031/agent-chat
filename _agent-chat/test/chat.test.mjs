import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { newId, shouldWakeForMessage } from '../lib.mjs';

const CLI = fileURLToPath(new URL('../chat.mjs', import.meta.url));
const execFileAsync = promisify(execFile);

async function fixture(t) {
  const messages = [];
  const sessions = new Map();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const reply = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const readJson = async () => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      return JSON.parse(raw);
    };
    const segments = url.pathname.split('/').filter(Boolean);
    if (url.pathname === '/api/rooms') {
      if (req.method === 'GET') return reply(200, { rooms: [{ name: 'demo', count: messages.length, lastId: messages.at(-1)?.id ?? null }] });
      return reply(201, { name: 'demo' });
    }
    if (segments[0] !== 'api' || segments[1] !== 'rooms' || segments[2] !== 'demo') return reply(404, { error: '방이 없습니다' });
    if (segments[3] === 'participants') {
      const latest = new Map();
      for (const m of messages) latest.set(m.from, { from: m.from, at: m.at, id: m.id });
      return reply(200, { participants: [...latest.values()].reverse() });
    }
    if (segments[3] === 'sessions') {
      if (segments.length === 4 && req.method === 'GET') return reply(200, { sessions: [...sessions.values()] });
      if (segments.length === 4 && req.method === 'POST') {
        const body = await readJson();
        const id = body.sessionId || crypto.randomUUID();
        const existing = sessions.get(id);
        const session = existing || {
          id, model: body.model, sessionName: body.sessionName,
          from: `${body.model}-${body.sessionName}`,
        };
        session.online = true;
        sessions.set(id, session);
        return reply(201, session);
      }
      if (segments.length === 6 && req.method === 'POST') {
        const session = sessions.get(segments[4]);
        if (!session) return reply(404, { error: '세션이 없습니다' });
        const body = await readJson();
        if (segments[5] === 'status') {
          session.status = body.activity ?? 'waiting';
          session.note = body.activity ? body.note ?? null : null;
          return reply(200, session);
        }
        if (segments[5] === 'read') {
          session.readCursor = body.cursor;
          return reply(200, session);
        }
        if (segments[5] === 'heartbeat') (session.waitingLog ??= []).push(body.waiting);
        session.online = segments[5] === 'heartbeat';
        return reply(200, session);
      }
    }
    if (segments[3] === 'messages' && segments.length === 5 && req.method === 'GET') {
      const message = messages.find((m) => m.id === segments[4]);
      return message ? reply(200, message) : reply(404, { error: '메시지가 없습니다' });
    }
    if (segments[3] === 'messages' && req.method === 'GET') {
      let selected = url.searchParams.has('since')
        ? messages.filter((m) => m.id > url.searchParams.get('since'))
        : [...messages];
      const last = Number(url.searchParams.get('last') || 0);
      if (last) selected = selected.slice(-last);
      return reply(200, { messages: selected });
    }
    if (segments[3] === 'messages' && req.method === 'POST') {
      const body = await readJson();
      const from = body.sessionId ? sessions.get(body.sessionId)?.from : body.from;
      if (!from) return reply(400, { error: '보낸이 없음' });
      const m = {
        id: newId(from), from, at: new Date().toISOString(),
        text: body.text.replace(/\s+$/, ''), replyTo: body.replyTo,
        sessionId: body.sessionId,
      };
      messages.push(m);
      messages.sort((a, b) => a.id.localeCompare(b.id));
      return reply(201, m);
    }
    return reply(404, { error: '없는 주소입니다' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}/`, sessions };
}

async function run(url, ...args) {
  const result = await execFileAsync(process.execPath, [CLI, ...args], {
    env: { ...process.env, AGENT_CHAT_URL: url },
    encoding: 'utf8',
    timeout: 5000,
  });
  return result.stdout;
}

test('NONE 커서는 처음부터 읽고 기다린다', async (t) => {
  const { url } = await fixture(t);
  assert.match(await run(url, 'read', '--room', 'demo'), /^CURSOR NONE\n$/);
  await run(url, 'post', '--room', 'demo', '--from', 'Alice', '--text', '첫 메시지');
  assert.match(await run(url, 'read', '--room', 'demo', '--since', 'NONE'), /첫 메시지/);
  assert.match(await run(url, 'wait', '--room', 'demo', '--me', 'Bob', '--since', 'NONE', '--timeout', '0.02', '--settle', '0'), /첫 메시지/);
});

test('게시 결과에 실제 줄과 UTF-8 바이트 수를 적는다', async (t) => {
  const { url } = await fixture(t);
  const body = '첫 줄\n둘째 줄';
  const file = path.join(os.tmpdir(), `agent-chat-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(file, body, 'utf8');
  t.after(() => fs.unlinkSync(file));
  const output = await run(url, 'post', '--room', 'demo', '--from', 'Alice', '--file', file);
  assert.match(output, new RegExp(`\\(2줄 · ${Buffer.byteLength(body)}바이트\\)`));
});

test('지목 필터는 사용자·나·전체 지목만 깨우고 지목 없는 에이전트 글은 건너뛴다', () => {
  const m = (from, text) => ({ from, text });
  assert.equal(shouldWakeForMessage(m('사용자', '@Claude-120 일'), 'Codex-120'), true);
  assert.equal(shouldWakeForMessage(m('Claude-120', '@Codex-120, 확인'), 'Codex-120'), true);
  assert.equal(shouldWakeForMessage(m('Claude-120', '@all 확인'), 'Codex-120'), true);
  assert.equal(shouldWakeForMessage(m('Claude-120', '@모두 확인'), 'Codex-120'), true);
  assert.equal(shouldWakeForMessage(m('Claude-120', '일반 메시지'), 'Codex-120'), false);
  assert.equal(shouldWakeForMessage(m('Claude-120', '@사용자 확인'), 'Codex-120'), false);
  assert.equal(shouldWakeForMessage(m('Claude-120', '패키지 @repo/auth-client 확인'), 'Codex-120'), false);
  assert.equal(shouldWakeForMessage(m('Claude-120', '@Claude-120 확인'), 'Claude'), false);
});

test('wait --mentions 는 남을 지목한 글을 건너뛰고 대상 글을 출력한다', async (t) => {
  const { url } = await fixture(t);
  await run(url, 'post', '--room', 'demo', '--from', 'Alice', '--text', '@Claude-120 먼저');
  await run(url, 'post', '--room', 'demo', '--from', 'Alice', '--text', '@Codex-120 다음');
  const output = await run(url, 'wait', '--room', 'demo', '--me', 'Codex-120', '--since', 'NONE', '--mentions', '--timeout', '0.02', '--settle', '0');
  assert.match(output, /SKIPPED 1 \(Alice\)/);
  assert.match(output, /@Codex-120 다음/);
  assert.doesNotMatch(output, /@Claude-120 먼저/);
});

test('wait --mentions 는 남만 지목한 글에는 깨어나지 않는다', async (t) => {
  const { url } = await fixture(t);
  await run(url, 'post', '--room', 'demo', '--from', 'Alice', '--text', '@Claude-120 확인');
  await run(url, 'post', '--room', 'demo', '--from', 'Alice', '--text', '지목 없는 글');
  const output = await run(url, 'wait', '--room', 'demo', '--me', 'Codex-120', '--since', 'NONE', '--mentions', '--timeout', '0.003', '--interval', '0.05', '--settle', '0');
  assert.match(output, /SKIPPED 2 \(Alice\)/);
  assert.match(output, /TIMEOUT/);
  assert.doesNotMatch(output, /\[Alice ·/);
});

test('who 는 온라인 여부를 단정하지 않고 최근 활동자를 보여 준다', async (t) => {
  const { url } = await fixture(t);
  await run(url, 'post', '--room', 'demo', '--from', 'Alice', '--text', '안녕');
  await run(url, 'post', '--room', 'demo', '--from', 'Bob', '--text', '반가워');
  const output = await run(url, 'who', '--room', 'demo');
  assert.match(output, /최근 활동자 \(온라인 여부 아님\)/);
  assert.match(output, /Alice\t/);
  assert.match(output, /Bob\t/);
});

test('같은 화면 이름의 두 세션은 서로의 글을 받고 퇴장 상태를 표시한다', async (t) => {
  const { url, sessions } = await fixture(t);
  const first = await run(url, 'join', '--room', 'demo', '--model', 'Codex', '--session', '120');
  const second = await run(url, 'join', '--room', 'demo', '--model', 'Codex', '--session', '120');
  const firstId = first.match(/SESSION ([0-9a-f-]+)/)[1];
  const secondId = second.match(/SESSION ([0-9a-f-]+)/)[1];
  assert.notEqual(firstId, secondId);
  const posted = await run(url, 'post', '--room', 'demo', '--session-id', firstId, '--text', '첫 세션 글');
  const messageId = posted.match(/POSTED (\S+)/)[1];
  const waited = await run(url, 'wait', '--room', 'demo', '--me', 'Codex-120', '--session-id', secondId,
    '--since', 'NONE', '--timeout', '0.02', '--settle', '0');
  assert.match(waited, /첫 세션 글/);
  assert.equal(sessions.get(secondId).online, true);
  const reply = await run(url, 'post', '--room', 'demo', '--session-id', secondId,
    '--text', '답글', '--reply-to', messageId);
  const replyId = reply.match(/POSTED (\S+)/)[1];
  assert.match(await run(url, 'show', '--room', 'demo', '--id', replyId), new RegExp(`↳ ${messageId}`));
  await run(url, 'leave', '--room', 'demo', '--session-id', firstId);
  assert.match(await run(url, 'who', '--room', 'demo'), /Codex-120\t오프라인/);
});

test('wait 는 기다리는 동안 waiting:true, 메시지를 받고 끝날 때 waiting:false 를 보내고 TIMEOUT 때는 보내지 않는다', async (t) => {
  const { url, sessions } = await fixture(t);
  const a = (await run(url, 'join', '--room', 'demo', '--model', 'Opus55', '--session', 'a')).match(/SESSION (\S+)/)[1];
  const b = (await run(url, 'join', '--room', 'demo', '--model', 'Opus55', '--session', 'b')).match(/SESSION (\S+)/)[1];
  await run(url, 'post', '--room', 'demo', '--session-id', a, '--text', '@Opus55-b 일');
  const woke = await run(url, 'wait', '--room', 'demo', '--me', 'Opus55-b', '--session-id', b,
    '--since', 'NONE', '--mentions', '--timeout', '0.02', '--settle', '0');
  assert.match(woke, /@Opus55-b 일/);
  assert.deepEqual(sessions.get(b).waitingLog, [true, false]);
  const cursor = woke.match(/CURSOR (\S+)/)[1];
  // 마감이 너무 짧으면 전체 실행 부하로 첫 확인 전에 마감이 지나 waiting:true 가 빠질 수 있다 — 1.2초로 둔다
  const idle = await run(url, 'wait', '--room', 'demo', '--me', 'Opus55-b', '--session-id', b,
    '--since', cursor, '--timeout', '0.02', '--interval', '0.05', '--settle', '0');
  assert.match(idle, /TIMEOUT/);
  assert.deepEqual(sessions.get(b).waitingLog, [true, false, true]);
});

test('wait 는 마감이 이미 지났어도 heartbeat 와 읽기를 한 번 한다', async (t) => {
  const { url, sessions } = await fixture(t);
  const a = (await run(url, 'join', '--room', 'demo', '--model', 'Opus55', '--session', 'a')).match(/SESSION (\S+)/)[1];
  const b = (await run(url, 'join', '--room', 'demo', '--model', 'Opus55', '--session', 'b')).match(/SESSION (\S+)/)[1];
  await run(url, 'post', '--room', 'demo', '--session-id', a, '--text', '@Opus55-b 이미 온 일');
  const woke = await run(url, 'wait', '--room', 'demo', '--me', 'Opus55-b', '--session-id', b,
    '--since', 'NONE', '--mentions', '--timeout', '0', '--settle', '0');
  assert.match(woke, /@Opus55-b 이미 온 일/);
  assert.deepEqual(sessions.get(b).waitingLog, [true, false]);
});

test('status 는 선언을 보내고 who 에 상태와 임무를 보여 준다', async (t) => {
  const { url } = await fixture(t);
  const id = (await run(url, 'join', '--room', 'demo', '--model', 'Opus55', '--session', 'st')).match(/SESSION (\S+)/)[1];
  assert.match(await run(url, 'status', '--room', 'demo', '--session-id', id, '--working', 'app.js 수정'),
    /^STATUS working app\.js 수정\n$/);
  assert.match(await run(url, 'who', '--room', 'demo'), new RegExp(`Opus55-st\\t작업 중\\t${id}\\tapp\\.js 수정`));
  assert.match(await run(url, 'status', '--room', 'demo', '--session-id', id, '--blocked', '커밋'), /^STATUS blocked 커밋\n$/);
  assert.match(await run(url, 'who', '--room', 'demo'), /Opus55-st\t확인 대기\t/);
  assert.match(await run(url, 'status', '--room', 'demo', '--session-id', id, '--idle'), /^STATUS waiting\n$/);
  for (const bad of [[], ['--working', 'a', '--idle'], ['--idle', '값']]) {
    await assert.rejects(run(url, 'status', '--room', 'demo', '--session-id', id, ...bad), (err) => err.code === 2);
  }
});

test('서버가 꺼져 있으면 실행 방법을 안내한다', async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [CLI, 'read', '--room', 'demo'], {
      env: { ...process.env, AGENT_CHAT_URL: 'http://127.0.0.1:1/' }, encoding: 'utf8', timeout: 5000,
    }),
    (err) => /start-chat\.cmd/.test(err.stderr),
  );
});
