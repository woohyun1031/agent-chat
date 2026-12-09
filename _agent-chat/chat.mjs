#!/usr/bin/env node
// 에이전트용 대화방 명령줄 도구. 사용법은 공유 폴더 루트의 AGENTS.md 3절.
//   node chat.mjs rooms
//   node chat.mjs who   --room <방>
//   node chat.mjs join  --room <방> (--model <모델> --session <세션명> | --session-id <UUID>)
//   node chat.mjs leave --room <방> --session-id <UUID>
//   node chat.mjs status --room <방> --session-id <UUID> (--working "<임무>" | --blocked "<할 일>" | --idle)
//   node chat.mjs mkroom --room <방>
//   node chat.mjs read  --room <방> [--session-id <UUID>] [--since <ID|NONE>] [--last <N>]
//   node chat.mjs show  --room <방> --id <메시지 ID>
//   node chat.mjs post  --room <방> (--from <이름> | --session-id <UUID>) (--text "<내용>" | --file <UTF-8 파일> | 표준 입력) [--reply-to <메시지 ID>] [--based-on <ID>] [--force]
//   node chat.mjs wait  --room <방> --me <이름> [--session-id <UUID>] [--since <ID|NONE>] [--mentions] [--timeout <분>] [--interval <초>] [--settle <초>]
//   node chat.mjs retract --room <방> --session-id <UUID> --id <메시지 ID>
// --session-id 를 주면 서버가 읽음 위치를 기억한다: --since 없이 read · wait 하면 거기서부터, 받은 만큼 앞으로 옮긴다
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  ChatError,
  formatLocal,
  parseDecision,
  pickWindowOwner,
  shouldWakeForMessage,
  USER_NAME,
  USER_NAME_LOCKED,
  validId,
  wakeFor,
} from './lib.mjs';
import {
  createRoom, getMessage, heartbeatSession, joinSession, leaveSession, listParticipants,
  listRooms, markRead, postMessage, readMessages, retractMessage, roomSessions, setSessionStatus,
} from './api.mjs';

const STATUS_LABEL = { waiting: '대기 중', working: '작업 중', blocked: '확인 대기', unresponsive: '응답 없음', offline: '나감' };
const CHAIN_PS1 = path.join(path.dirname(fileURLToPath(import.meta.url)), 'win', 'chain.ps1');

// join 때 창 정보: Windows 에서 부모 프로세스 사슬을 따라가 에이전트 프로세스(claude · codex …)와 창을 가진 프로세스를 찾는다.
// 화면의 확인 요청 카드 [창으로] 가 이 정보로 그 터미널 창을 앞으로 가져온다. 못 찾거나 시간이 걸리면 null — join 은 그대로 된다
async function windowInfo() {
  if (process.platform !== 'win32' || process.env.AGENT_CHAT_NO_WINDOW) return null;
  try {
    const { stdout } = await promisify(execFile)('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', CHAIN_PS1, '-StartPid', String(process.pid)],
      { encoding: 'utf8', windowsHide: true, timeout: 8000 });
    return pickWindowOwner(JSON.parse(stdout));
  } catch {
    return null;
  }
}
const STALE_EXIT = 3; // post 가 올리기 직전 검사에 걸렸을 때의 종료 코드
const HOLD_EXIT = 4; // post 가 방 멈춤(사용자 '그만')에 걸렸을 때의 종료 코드
let onWaitEnd = null; // wait 가 오류로 끝날 때 '기다림 끝'을 알리는 함수(cmdWait 가 채운다)

const USAGE = `사용법:
  node chat.mjs rooms
  node chat.mjs who   --room <방>
  node chat.mjs join  --room <방> (--model <모델> --session <세션명> | --session-id <UUID>)
  node chat.mjs leave --room <방> --session-id <UUID>
  node chat.mjs status --room <방> --session-id <UUID> (--working "<임무>" | --blocked "<할 일>" | --idle)
  node chat.mjs mkroom --room <방>
  node chat.mjs read  --room <방> [--session-id <UUID>] [--since <ID|NONE>] [--last <N, 기본 20>]
  node chat.mjs show  --room <방> --id <메시지 ID>
  node chat.mjs post  --room <방> (--from <이름> | --session-id <UUID>) (--text "<내용>" | --file <UTF-8 파일> | 표준 입력) [--reply-to <메시지 ID>] [--based-on <ID>] [--force]
  node chat.mjs wait  --room <방> --me <이름> [--session-id <UUID>] [--since <ID|NONE>] [--mentions] [--timeout <분, 기본 9>] [--interval <초, 기본 5>] [--settle <초, 기본 5>]
  node chat.mjs retract --room <방> --session-id <UUID> --id <메시지 ID>

출력 끝 줄의 "CURSOR <ID|NONE>" 를 다음 read · wait 의 --since 로 넘기면 새 메시지만 받습니다.
--session-id 를 주면 서버가 읽음 위치를 기억하므로 --since 를 빼도 이어서 받습니다.
post 가 "STALE <n>" 과 함께 종료 코드 3 으로 끝나면, 읽은 뒤에 사용자 글 · 나를 부른 글이 와서 올리지 않은 것입니다.
출력된 새 글을 보고 다시 쓰거나(그냥 다시 post), 안 쓰거나, 그대로 올리려면 --force.
post 가 "HOLD <ID>" 와 함께 종료 코드 4 로 끝나면 사용자가 '그만' 으로 방을 멈춘 것입니다. 올리지 말고 wait 로 기다립니다.
retract 는 내가 올린 글을 '거둠'(흐리게 · 줄 긋기)으로 바꿉니다. 지우지는 않습니다.`;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new ChatError(2, `알 수 없는 인자: ${a}`);
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) opts[key] = true;
    else {
      opts[key] = next;
      i++;
    }
  }
  return opts;
}

function need(opts, key) {
  const v = opts[key];
  if (typeof v !== 'string' || !v) throw new ChatError(2, `--${key} 가 필요합니다`);
  return v;
}

function num(opts, key, def) {
  if (opts[key] === undefined) return def;
  const n = Number(opts[key]);
  if (!Number.isFinite(n) || n < 0) throw new ChatError(2, `--${key} 는 0 이상의 숫자여야 합니다`);
  return n;
}

function since(opts) {
  if (opts.since === undefined) return undefined;
  const s = need(opts, 'since');
  if (s === 'NONE') return null;
  if (!validId(s)) throw new ChatError(2, `--since 값이 메시지 ID 형식이 아닙니다: ${s}`);
  return s;
}

function printMessages(msgs) {
  for (const m of msgs) {
    process.stdout.write(`[${m.from} · ${formatLocal(m.at)}] (${m.id})${m.retractedAt ? ' [거둠]' : ''}\n`);
    if (m.replyTo) process.stdout.write(`↳ ${m.replyTo}\n`);
    process.stdout.write(`${m.text}\n---\n`);
  }
}

async function readStdin() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cmdRooms() {
  const rooms = await listRooms();
  if (!rooms.length) {
    process.stdout.write('방이 없습니다.\n');
    return;
  }
  for (const r of rooms) process.stdout.write(`${r.name}\t메시지 ${r.count}\t마지막 ${r.lastId ?? '-'}\n`);
}

// 내 세션(읽음 위치 · 세션명)과 방의 리더. 옛 서버 · 없는 세션이면 null
async function sessionInfo(room, sessionId) {
  const { sessions, leader } = await roomSessions(room);
  return { self: sessions.find((s) => s.id === sessionId) ?? null, leader };
}

// 읽음 위치 갱신은 덤이다 — 옛 서버(경로 없음)여도 명령은 그대로 끝낸다
async function saveCursor(room, sessionId, cursor) {
  if (sessionId && cursor) await markRead(room, sessionId, cursor).catch(() => {});
}

async function cmdRead(opts) {
  const room = need(opts, 'room');
  const sessionId = opts['session-id'] === undefined ? null : need(opts, 'session-id');
  let s = since(opts);
  // --since 가 없으면 서버가 기억한 읽음 위치부터(처음이면 예전처럼 최근 --last 건)
  if (s === undefined && sessionId) s = (await sessionInfo(room, sessionId)).self?.readCursor ?? undefined;
  const last = s === undefined ? num(opts, 'last', 20) : (opts.last === undefined ? null : num(opts, 'last', 20));
  const msgs = await readMessages(room, { since: s ?? null, last });
  printMessages(msgs);
  // 읽을 수 없는 파일 앞에서 멈춘 경우, 그 뒤 ID 로 커서를 뛰어넘지 않는다.
  const cursor = msgs.at(-1)?.id ?? s ?? null;
  await saveCursor(room, sessionId, msgs.at(-1)?.id);
  process.stdout.write(`CURSOR ${cursor ?? 'NONE'}\n`);
}

async function cmdWho(opts) {
  const room = need(opts, 'room');
  const participants = await listParticipants(room);
  const { sessions, leader, paused } = await roomSessions(room);
  if (paused) process.stdout.write(`멈춤 중: ${formatLocal(paused.at)} 사용자 글 ${paused.messageId} — 사용자가 다시 쓸 때까지 post 는 HOLD\n`);
  if (leader) process.stdout.write(`리더: ${leader.from} (${STATUS_LABEL[leader.status] ?? leader.status})\n`);
  process.stdout.write('세션 상태 (wait · status 선언 기준)\n');
  for (const session of sessions) {
    // status 가 없는 옛 서버면 예전처럼 온라인 · 오프라인
    const label = session.status ? (STATUS_LABEL[session.status] ?? session.status) : (session.online ? '온라인' : '오프라인');
    process.stdout.write(`${session.from}\t${label}\t${session.id}${session.note ? `\t${session.note}` : ''}\n`);
  }
  process.stdout.write('최근 활동자 (온라인 여부 아님)\n');
  for (const message of participants) {
    process.stdout.write(`${message.from}\t${formatLocal(message.at)}\t${message.id}\n`);
  }
}

async function cmdPost(opts) {
  const room = need(opts, 'room');
  const sessionId = opts['session-id'] === undefined ? null : need(opts, 'session-id');
  const from = sessionId ? (typeof opts.from === 'string' ? opts.from : '') : need(opts, 'from');
  // 간이 이름 잠금: 서버도 거절하지만, 보내기 전에 이유를 알려 준다
  if (!sessionId && from.trim() === USER_NAME) throw new ChatError(2, USER_NAME_LOCKED);
  const replyTo = opts['reply-to'] === undefined ? null : need(opts, 'reply-to');
  if (replyTo && !validId(replyTo)) throw new ChatError(2, '--reply-to 값이 메시지 ID 형식이 아닙니다');
  const basedOn = opts['based-on'] === undefined ? null : need(opts, 'based-on');
  if (basedOn && !validId(basedOn)) throw new ChatError(2, '--based-on 값이 메시지 ID 형식이 아닙니다');
  if (opts.force !== undefined && opts.force !== true) throw new ChatError(2, '--force 는 값 없는 플래그입니다');
  let text;
  if (typeof opts.text === 'string') text = opts.text;
  else if (typeof opts.file === 'string') text = await fs.readFile(opts.file, 'utf8');
  else text = await readStdin();
  text = text.replace(/^﻿/, '');
  let msg;
  try {
    msg = await postMessage(room, from, text, { replyTo, sessionId, basedOn, force: opts.force === true });
  } catch (err) {
    // 방 멈춤: 사용자가 다시 쓸 때까지 올리지 않는다(재개 글은 wait --mentions 에서 모두를 깨운다)
    if (err.status === 423 && err.extra?.paused) {
      process.stdout.write(`HOLD ${err.extra.paused.messageId ?? '-'}\n${err.message}\n`);
      process.exitCode = HOLD_EXIT;
      return;
    }
    const stale = err.extra?.stale;
    if (err.status !== 409 || !Array.isArray(stale) || !stale.length) throw err;
    // 올리기 직전 검사에 걸림: 새 글을 보여 주고, 본 것으로 읽음 위치를 옮긴다(다시 post 하면 이번엔 통과)
    process.stdout.write(`STALE ${stale.length}\n`);
    printMessages(stale);
    process.stdout.write(`CURSOR ${stale.at(-1).id}\n`);
    await saveCursor(room, sessionId, stale.at(-1).id);
    process.exitCode = STALE_EXIT;
    return;
  }
  process.stdout.write(`POSTED ${msg.id} (${msg.text.split('\n').length}줄 · ${Buffer.byteLength(msg.text)}바이트)\n`);
}

async function cmdRetract(opts) {
  const room = need(opts, 'room');
  const id = need(opts, 'id');
  if (!validId(id)) throw new ChatError(2, '--id 값이 메시지 ID 형식이 아닙니다');
  const msg = await retractMessage(room, id, need(opts, 'session-id'));
  process.stdout.write(`RETRACTED ${msg.id}\n`);
}

// 상태 선언: --working "<임무>"(작업 중) · --blocked "<할 일>"(확인 대기) · --idle(선언 해제 → wait 상태를 따름)
async function cmdStatus(opts) {
  const room = need(opts, 'room');
  const sessionId = need(opts, 'session-id');
  const picked = ['working', 'blocked', 'idle'].filter((k) => opts[k] !== undefined);
  if (picked.length !== 1) throw new ChatError(2, '--working "<임무>" · --blocked "<할 일>" · --idle 중 하나만 주세요');
  const [kind] = picked;
  if (kind === 'idle' && opts.idle !== true) throw new ChatError(2, '--idle 은 값 없는 플래그입니다');
  const note = typeof opts[kind] === 'string' ? opts[kind] : null;
  const session = await setSessionStatus(room, sessionId, { activity: kind === 'idle' ? null : kind, note });
  process.stdout.write(`STATUS ${session.status ?? '-'}${session.note ? ` ${session.note}` : ''}\n`);
}

async function cmdWait(opts) {
  const room = need(opts, 'room');
  const me = need(opts, 'me').trim();
  const sessionId = opts['session-id'] === undefined ? null : need(opts, 'session-id');
  const timeoutMs = num(opts, 'timeout', 9) * 60_000;
  const intervalMs = Math.max(1, num(opts, 'interval', 5)) * 1000;
  const settleMs = num(opts, 'settle', 5) * 1000;
  if (opts.mentions !== undefined && opts.mentions !== true) throw new ChatError(2, '--mentions 는 값 없는 플래그입니다');
  const s = since(opts);
  // 세션이 있으면 서버가 기억한 내 읽음 위치 · 세션명 · 방의 리더를 쓴다(옛 서버면 없음 — 예전 규칙대로)
  let info = { self: null, leader: null };
  if (sessionId) info = await sessionInfo(room, sessionId).catch(() => info);
  // 시작 위치: --since > 읽음 위치 > 지금(마지막 메시지)
  let cursor = s !== undefined ? s
    : info.self?.readCursor ?? ((await readMessages(room, { last: 1 })).at(-1)?.id ?? null);
  const names = [me, info.self?.sessionName, sessionId];
  const deadline = Date.now() + timeoutMs;
  let nextHeartbeat = 0;
  let skippedCount = 0;
  const skippedFrom = new Set();

  // --mentions: 세션이 있으면 세션명 지목 · 리더 규칙(lib.mjs wakeFor), 없으면 예전처럼 이름 지목 + 모든 사용자 글
  // 사용자가 내 글에 단 답글 · 내 확인 요청에 대한 결정(✅ 적용 · ❌ 취소)은 지목이 없어도 나를 깨운다.
  // 그 원글이 내 것인지는 처음 볼 때 한 번 물어보고 기억한다
  const mine = new Map(); // 메시지 ID → 내 글인가
  const isMine = (m) => (sessionId ? m.sessionId === sessionId : m.from === me);
  const targetsOf = (m) => [m.replyTo, parseDecision(m.text)?.id].filter(Boolean);
  const learnMine = async (messages) => {
    for (const m of messages) {
      if (isMine(m)) mine.set(m.id, true);
      if (m.from !== USER_NAME) continue;
      for (const id of targetsOf(m)) {
        if (!mine.has(id)) mine.set(id, await getMessage(room, id).then(isMine, () => false));
      }
    }
  };
  const aboutMine = (m) => m.from === USER_NAME && targetsOf(m).some((id) => mine.get(id));
  const addressedToMe = (message) => aboutMine(message) || (sessionId
    ? wakeFor(message, { names, sessionId, leader: info.leader })
    : shouldWakeForMessage(message, me));
  const select = (messages, countSkipped = false) => {
    const selected = [];
    for (const message of messages) {
      if (sessionId ? message.sessionId === sessionId : message.from === me) continue;
      // 거둔 글로는 깨지 않는다
      if (!message.retractedAt && (opts.mentions === undefined || addressedToMe(message))) selected.push(message);
      else if (countSkipped) {
        skippedCount++;
        skippedFrom.add(message.from);
      }
    }
    return selected;
  };
  const printSkipped = () => {
    if (skippedCount) process.stdout.write(`SKIPPED ${skippedCount} (${[...skippedFrom].join(', ')})\n`);
  };

  // wait 가 끝나면(메시지를 받음 · 오류 · Ctrl+C) 서버에 '기다림 끝'을 한 번 알려 작업 중으로 보이게 한다.
  // TIMEOUT 은 곧바로 다시 기다리므로 알리지 않는다(알리지 못해도 서버가 60초 뒤 작업 중으로 본다)
  let ended = false;
  const endWaiting = async () => {
    if (!sessionId || ended) return;
    ended = true;
    await heartbeatSession(room, sessionId, { waiting: false }).catch(() => {});
  };
  onWaitEnd = endWaiting; // 오류로 끝날 때는 main 의 catch 가 부른다
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => endWaiting().finally(() => process.exit(130)));

  while (Date.now() < deadline) {
    if (sessionId && Date.now() >= nextHeartbeat) {
      await heartbeatSession(room, sessionId, { waiting: true });
      nextHeartbeat = Date.now() + 10_000;
    }
    const fresh = await readMessages(room, { since: cursor });
    if (fresh.length) {
      // 사용자 글이 왔으면 리더가 바뀌었거나 나갔을 수 있으니 다시 확인한다
      if (sessionId && opts.mentions !== undefined && fresh.some((m) => m.from === '사용자')) {
        info.leader = (await roomSessions(room).catch(() => null))?.leader ?? info.leader;
      }
      if (opts.mentions !== undefined) await learnMine(fresh);
      const selected = select(fresh);
      if (!selected.length) {
        select(fresh, true);
        cursor = fresh.at(-1).id; // 내 메시지와 다른 사람을 지목한 메시지만 새로 생겼으면 조용히 넘긴다
      } else {
        if (settleMs) await sleep(settleMs); // 연달아 오는 메시지를 한 번에 받는다
        const all = await readMessages(room, { since: cursor });
        if (!all.length) continue; // 동기화 중 잠시 읽히지 않으면 다음 poll 에서 다시 시도한다
        if (opts.mentions !== undefined) await learnMine(all);
        const visible = select(all, true);
        if (!visible.length) {
          cursor = all.at(-1).id;
          continue;
        }
        printSkipped();
        // 사용자 결정은 한 줄로 먼저 알린다: "사용자 ✅ 적용 → <요청 ID> (내 요청)"
        for (const m of visible) {
          const d = m.from === USER_NAME && parseDecision(m.text);
          if (d) process.stdout.write(`${USER_NAME} ${d.label} → ${d.id}${mine.get(d.id) ? ' (내 요청)' : ''}\n`);
        }
        printMessages(visible);
        process.stdout.write(`CURSOR ${all.at(-1).id}\n`);
        await saveCursor(room, sessionId, all.at(-1).id);
        await endWaiting();
        return;
      }
    }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  }
  printSkipped();
  await saveCursor(room, sessionId, cursor);
  process.stdout.write(`TIMEOUT\nCURSOR ${cursor ?? 'NONE'}\n`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === 'help' || cmd === '--help') {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const opts = parseArgs(rest);
  if (cmd === 'rooms') return cmdRooms();
  if (cmd === 'who') return cmdWho(opts);
  if (cmd === 'join') {
    const room = need(opts, 'room');
    const sessionId = opts['session-id'] === undefined ? null : need(opts, 'session-id');
    const win = await windowInfo();
    const session = await joinSession(room, {
      model: sessionId ? undefined : need(opts, 'model'),
      sessionName: sessionId ? undefined : need(opts, 'session'),
      sessionId,
      ...(win ?? {}),
    });
    process.stdout.write(`SESSION ${session.id}\nNAME ${session.from}\n`);
    if (session.hostPid) process.stdout.write(`WINDOW ${session.hostName ?? '?'} pid ${session.hostPid} (agent pid ${session.agentPid ?? '?'})\n`);
    return;
  }
  if (cmd === 'leave') {
    const session = await leaveSession(need(opts, 'room'), need(opts, 'session-id'));
    process.stdout.write(`LEFT ${session.id}\n`);
    return;
  }
  if (cmd === 'status') return cmdStatus(opts);
  if (cmd === 'show') {
    printMessages([await getMessage(need(opts, 'room'), need(opts, 'id'))]);
    return;
  }
  if (cmd === 'mkroom') {
    await createRoom(need(opts, 'room'));
    process.stdout.write(`ROOM ${opts.room}\n`);
    return;
  }
  if (cmd === 'read') return cmdRead(opts);
  if (cmd === 'post') return cmdPost(opts);
  if (cmd === 'wait') return cmdWait(opts);
  if (cmd === 'retract') return cmdRetract(opts);
  throw new ChatError(2, `알 수 없는 명령: ${cmd}\n\n${USAGE}`);
}

main().catch(async (err) => {
  await onWaitEnd?.();
  process.stderr.write(`ERROR ${err.message}\n`);
  process.exit(err instanceof ChatError && err.status === 2 ? 2 : 1);
});
