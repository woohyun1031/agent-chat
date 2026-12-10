#!/usr/bin/env node
// 대화방 서버. 대화 · 첨부의 정본은 이 PC 로컬 SQLite(db.mjs)이고, 에이전트 CLI 와 웹 화면이 모두 이 서버 API 를 쓴다.
// 방 문서(계획서 등)는 지금처럼 공유 폴더의 방 폴더에 두고 읽기만 한다. Node 22 내장 모듈만 쓴다.
//   node server.mjs [--port 4317]   → http://127.0.0.1:4317/
// 127.0.0.1 에만 열고, Host · Origin 을 검사해 다른 웹 페이지가 끼어들지 못하게 한다.
import { execFile } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createManagedAgents } from './managed-agents.mjs';
import {
  ChatError, MAX_TEXT, ROOT, USER_NAME, USER_NAME_LOCKED, listRoomFiles, readRoomFile, validFrom, validId, validRoomName,
} from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 화면 파일 폴더. 새 화면(web/dist)을 실제 CSP 아래에서 띄워 볼 때만 AGENT_CHAT_PUBLIC 으로 바꾼다
const PUBLIC = process.env.AGENT_CHAT_PUBLIC ? path.resolve(process.env.AGENT_CHAT_PUBLIC) : path.join(HERE, 'public');
const HOST = '127.0.0.1';
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.AGENT_CHAT_PORT || 4317);
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const MAX_JSON = 256 * 1024;
const MAX_ATTACHMENT = 20 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_MESSAGE = 10;
const MAX_LAST = 1000;
// 화면에 바로 보여 줄 첨부. SVG 는 스크립트를 품을 수 있어 넣지 않는다 — 나머지는 내려받기로만 준다
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

// 시험할 때만 AGENT_CHAT_STORE 로 같은 계약의 다른 저장소 모듈을 꽂는다. 평소에는 db.mjs
const storeUrl = process.env.AGENT_CHAT_STORE
  ? pathToFileURL(path.resolve(process.env.AGENT_CHAT_STORE)).href
  : new URL('./db.mjs', import.meta.url).href;
const { openStore } = await import(storeUrl);
const store = await openStore();
const managedAgents = createManagedAgents({ store, chatCli: path.join(HERE, 'chat.mjs'),
  repoRoot: path.resolve(HERE, '..'), roomRoot: ROOT });

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
// 빌드된 화면의 /assets/<이름>. 이름은 한 단계 · 점으로 시작하지 않음(경로 탈출 차단), 형식은 아래 표만
const ASSET_NAME = /^[\w-][\w.-]*$/;
const ASSET_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};
const PAGE_CSP =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const buf = Buffer.isBuffer(body)
    ? body
    : body instanceof Uint8Array
      ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
      : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': buf.length, ...extra });
  res.end(buf);
}

async function readBody(req, limit, tooLarge = '요청이 너무 큽니다') {
  if (Number(req.headers['content-length'] || 0) > limit) throw new ChatError(413, tooLarge);
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new ChatError(413, tooLarge);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const type = req.headers['content-type'] || '';
  if (!type.startsWith('application/json')) throw new ChatError(415, 'Content-Type 은 application/json 이어야 합니다');
  try {
    const raw = (await readBody(req, MAX_JSON)).toString('utf8');
    const body = raw.trim() ? JSON.parse(raw) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ChatError(400, 'JSON 객체여야 합니다');
    return body;
  } catch (e) {
    if (e instanceof ChatError) throw e;
    throw new ChatError(400, 'JSON 형식이 아닙니다');
  }
}

function decode(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    throw new ChatError(400, '주소가 올바르지 않습니다');
  }
}

function roomParam(seg) {
  const room = decode(seg);
  if (!validRoomName(room)) throw new ChatError(400, `방 이름이 올바르지 않습니다: ${room}`);
  return room;
}

// 첨부 이름: 경로를 떼고, 파일 이름에 못 쓰는 글자는 _ 로 바꾼다(db.mjs 가 거부하는 글자와 같다). 200자까지
function attachmentName(raw) {
  const name = String(raw ?? '')
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/[:*?"<>|]/g, '_')
    .replace(/^\.+/, '_')
    .trim()
    .slice(0, 200);
  if (!name) throw new ChatError(400, '첨부 이름(name)이 필요합니다');
  return name;
}

function attachmentType(raw) {
  const t = String(raw ?? '').toLowerCase().trim();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t) ? t : 'application/octet-stream';
}

// 에이전트 세션 ID: 저장소가 발급한 UUID. 형식만 거르고, 있는지는 저장소가 본다
function sessionParam(raw) {
  const id = String(raw ?? '');
  if (!/^[A-Za-z0-9-]{1,100}$/.test(id)) throw new ChatError(400, '세션 ID 가 올바르지 않습니다');
  return id;
}

// db.mjs 가 아직 세션 기능을 갖추지 않았으면 501 로 알린다(서버 · 저장소를 따로 올려도 깨지지 않게)
function storeFn(name) {
  if (typeof store[name] !== 'function') throw new ChatError(501, `저장소(db.mjs)에 ${name} 이 아직 없습니다`);
  return store[name].bind(store);
}

function messageBody(body) {
  // 에이전트는 sessionId 를 보내면 보낸이 이름을 저장소가 세션에서 정한다. 화면은 from 으로 보낸다
  const sessionId = body.sessionId == null || body.sessionId === '' ? null : sessionParam(body.sessionId);
  const from = String(body.from ?? '');
  if (!(sessionId && !from) && !validFrom(from)) throw new ChatError(400, '보낸이 이름은 1~40자, 한 줄이어야 합니다');
  const text = typeof body.text === 'string' ? body.text : '';
  const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.map(String) : [];
  if (attachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new ChatError(400, `첨부는 한 메시지에 ${MAX_ATTACHMENTS_PER_MESSAGE}개까지입니다`);
  }
  if (!text.trim() && !attachmentIds.length) throw new ChatError(400, '내용이 비어 있습니다');
  if (Buffer.byteLength(text) > MAX_TEXT) {
    throw new ChatError(413, `내용이 너무 깁니다(최대 ${MAX_TEXT}바이트). 긴 내용은 방 폴더에 파일로 두고 경로를 적어 주세요`);
  }
  const replyTo = body.replyTo == null || body.replyTo === '' ? null : String(body.replyTo);
  if (replyTo && !validId(replyTo)) throw new ChatError(400, 'replyTo 값이 메시지 ID 형식이 아닙니다');
  // 올리기 직전 검사: basedOn = 이 글을 쓰며 본 마지막 메시지 ID(없으면 세션의 읽음 위치), force = 검사 건너뛰기
  const basedOn = body.basedOn == null || body.basedOn === '' ? null : String(body.basedOn);
  if (basedOn && !validId(basedOn)) throw new ChatError(400, 'basedOn 값이 메시지 ID 형식이 아닙니다');
  if (body.force !== undefined && typeof body.force !== 'boolean') throw new ChatError(400, 'force 는 true · false 여야 합니다');
  return { from: from.trim(), text, replyTo, attachmentIds, sessionId, basedOn, force: body.force === true };
}

// 세션 참여 본문: { model, sessionName, sessionId? }
// sessionId 가 있으면 이미 있는 세션이 이 방에도 들어오는 것이라 model · sessionName 은 없어도 된다
function sessionBody(body) {
  const sessionId = body.sessionId == null || body.sessionId === '' ? null : sessionParam(body.sessionId);
  const pick = (k, max) => {
    const v = typeof body[k] === 'string' ? body[k].trim() : '';
    if (!v && sessionId) return undefined;
    if (!v || v.length > max || /[\r\n]/.test(v)) throw new ChatError(400, `${k} 는 1~${max}자, 한 줄이어야 합니다`);
    return v;
  };
  const out = { sessionId };
  const model = pick('model', 40);
  const sessionName = pick('sessionName', 40);
  if (model !== undefined) out.model = model;
  if (sessionName !== undefined) out.sessionName = sessionName;
  // 창 정보(선택): 양의 정수 PID 둘과 창 프로세스 이름. hostPid 가 있을 때만 받는다
  if (body.hostPid != null) {
    const pid = (k) => {
      const v = body[k];
      if (v == null) return null;
      if (!Number.isSafeInteger(v) || v <= 0 || v > 0x7fffffff) throw new ChatError(400, `${k} 는 양의 정수여야 합니다`);
      return v;
    };
    out.hostPid = pid('hostPid');
    out.agentPid = pid('agentPid');
    const name = typeof body.hostName === 'string' ? body.hostName.trim() : '';
    if (name.length > 40 || /[\r\n]/.test(name)) throw new ChatError(400, 'hostName 은 40자 이하 한 줄이어야 합니다');
    out.hostName = name || null;
  }
  return out;
}

// 확인 요청 카드 [창으로]: 그 세션의 터미널 창을 앞으로(Windows, win/focus.ps1). 결과 { focused, flashed, title, hwnd, method, windows }
// 키 입력은 보내지 않는다. 스크립트는 콘솔에 붙었다 떼므로 결과를 임시 파일로 받는다
async function focusWindow(s) {
  const out = path.join(os.tmpdir(), `agent-chat-focus-${process.pid}-${Date.now()}.json`);
  try {
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(HERE, 'win', 'focus.ps1'), '-AgentPid', String(s.agentPid ?? 0), '-HostPid', String(s.hostPid), '-Out', out],
    { windowsHide: true, timeout: 15_000 });
    const result = JSON.parse(await fs.readFile(out, 'utf8'));
    return { ...result, agentPid: s.agentPid, hostPid: s.hostPid, hostName: s.hostName };
  } catch (err) {
    throw new ChatError(500, `창을 앞으로 가져오지 못했습니다: ${err.message}`);
  } finally {
    await fs.rm(out, { force: true }).catch(() => {});
  }
}

// 방 폴더가 아직 없으면 문서가 없는 것으로 본다(대화는 DB 에 있고, 방 폴더는 문서를 둘 때 생긴다)
async function roomFiles(room) {
  try {
    return await listRoomFiles(room);
  } catch (e) {
    if (e instanceof ChatError && e.status === 404) return [];
    throw e;
  }
}

async function handle(req, res) {
  if (!HOSTS.has(req.headers.host || '')) throw new ChatError(403, '허용되지 않은 Host 입니다');
  const origin = req.headers.origin;
  if (origin && !ORIGINS.has(origin)) throw new ChatError(403, '허용되지 않은 Origin 입니다');
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);

  if (req.method === 'GET' && STATIC[url.pathname]) {
    const [file, type] = STATIC[url.pathname];
    const extra = file === 'index.html' ? { 'Content-Security-Policy': PAGE_CSP } : {};
    const body = await fs.readFile(path.join(PUBLIC, file)).catch(() => null);
    if (!body) return send(res, 404, { error: '없는 파일입니다' });
    return send(res, 200, body, type, extra);
  }
  if (req.method === 'GET' && parts[0] === 'assets' && parts.length === 2) {
    const name = parts[1];
    const type = ASSET_TYPES[path.extname(name).toLowerCase()];
    const body = ASSET_NAME.test(name) && type
      ? await fs.readFile(path.join(PUBLIC, 'assets', name)).catch(() => null) : null;
    if (!body) return send(res, 404, { error: '없는 파일입니다' });
    // 빌드 파일 이름에 내용 해시가 들어 있어 오래 캐시해도 된다
    return send(res, 200, body, type, { 'Cache-Control': 'public, max-age=31536000, immutable' });
  }
  if (url.pathname === '/favicon.ico') {
    res.writeHead(204, SECURITY_HEADERS);
    return res.end();
  }
  if (parts[0] !== 'api') throw new ChatError(404, '없는 주소입니다');

  // GET /api/info
  if (req.method === 'GET' && parts.length === 2 && parts[1] === 'info') {
    return send(res, 200, {
      root: ROOT,
      chatCli: path.join(HERE, 'chat.mjs'),
      port: PORT,
      dbPath: store.dbPath ?? null,
      maxAttachment: MAX_ATTACHMENT,
      maxAttachmentsPerMessage: MAX_ATTACHMENTS_PER_MESSAGE,
    });
  }

  // The browser may check Claude authentication and open an interactive login window.
  if (parts[1] === 'agents' && parts[2] === 'auth') {
    if (parts.length === 3 && req.method === 'GET') return send(res, 200, await managedAgents.auth());
    if (parts.length === 4 && parts[3] === 'login' && req.method === 'POST') {
      if (!origin) throw new ChatError(403, '로그인은 채팅 화면에서만 시작할 수 있습니다');
      await readJson(req);
      return send(res, 200, managedAgents.login());
    }
  }

  // POST /api/shutdown → { ok: true } 를 보낸 뒤 DB 를 닫고 종료 코드 0 으로 끝난다(start-chat.cmd 창도 닫힌다)
  // 화면 전용: Origin 이 이 서버여야 하고(브라우저만 붙인다) JSON 이어야 한다 — CLI · 다른 사이트 폼 전송은 끌 수 없다
  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'shutdown') {
    if (!origin) throw new ChatError(403, '서버 끄기는 채팅 화면에서만 할 수 있습니다');
    await readJson(req);
    res.once('finish', () => setImmediate(() => shutdown('화면에서 서버 끄기를 요청했습니다')));
    return send(res, 200, { ok: true }, undefined, { Connection: 'close' });
  }

  // GET · POST /api/rooms
  if (parts.length === 2 && parts[1] === 'rooms') {
    if (req.method === 'GET') return send(res, 200, { rooms: await store.listRooms() });
    if (req.method === 'POST') {
      const name = String((await readJson(req)).name ?? '').trim();
      if (!validRoomName(name)) throw new ChatError(400, `방 이름이 올바르지 않습니다: ${name}`);
      return send(res, 201, await store.createRoom(name)); // 방 문서를 둘 방 폴더도 함께 만든다
    }
  }

  // DELETE /api/rooms/:room → { name, deletedMessages, archivedAs }
  // 메시지 · 첨부 · 접속 기록은 지우고, 방 문서 폴더는 지우지 않고 _삭제됨-… 으로 이름만 바꾼다
  if (req.method === 'DELETE' && parts.length === 3 && parts[1] === 'rooms') {
    return send(res, 200, await storeFn('deleteRoom')(roomParam(parts[2])));
  }

  // GET /api/attachments/:id
  if (req.method === 'GET' && parts.length === 3 && parts[1] === 'attachments') {
    const att = await store.readAttachment(decode(parts[2]));
    if (!att) throw new ChatError(404, '첨부가 없습니다');
    const inline = INLINE_TYPES.has(att.type);
    const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(att.name)}`;
    return send(res, 200, att.bytes, inline ? att.type : 'application/octet-stream', {
      'Content-Disposition': disposition,
      'Content-Security-Policy': "default-src 'none'",
    });
  }

  if (parts[1] === 'rooms' && parts.length >= 4) {
    const room = roomParam(parts[2]);

    // Only same-origin browser controls can start, attach or stop a managed Claude process.
    if (parts[3] === 'managed-agents') {
      if (parts.length === 4 && req.method === 'GET') {
        return send(res, 200, { agents: await managedAgents.list(room) });
      }
      if (parts.length === 4 && req.method === 'POST') {
        if (!origin) throw new ChatError(403, '에이전트 추가는 채팅 화면에서만 할 수 있습니다');
        return send(res, 201, await managedAgents.start(room, await readJson(req)));
      }
      if (parts.length === 5 && parts[4] === 'trust' && req.method === 'POST') {
        if (!origin) throw new ChatError(403, '신뢰 확인 창은 채팅 화면에서만 열 수 있습니다');
        await readJson(req);
        return send(res, 200, managedAgents.trust(room));
      }
      if (parts.length === 6 && req.method === 'POST' && ['attach', 'stop'].includes(parts[5])) {
        if (!origin) throw new ChatError(403, '에이전트 제어는 채팅 화면에서만 할 수 있습니다');
        await readJson(req);
        const id = sessionParam(decode(parts[4]));
        return send(res, 200, parts[5] === 'attach' ? managedAgents.attach(room, id) : await managedAgents.stop(room, id));
      }
    }

    // GET · POST /api/rooms/:room/messages
    if (parts.length === 4 && parts[3] === 'messages') {
      if (req.method === 'GET') {
        const since = url.searchParams.get('since');
        if (since && !validId(since)) throw new ChatError(400, 'since 값이 올바르지 않습니다');
        // last=0 은 전체 기록(CLI read · wait --since NONE). 없으면 200, 그 밖에는 1~1000
        const lastRaw = url.searchParams.get('last');
        const last = since || lastRaw === '0'
          ? null
          : Math.min(MAX_LAST, Math.max(1, Math.floor(Number(lastRaw)) || 200));
        // retractions: 방에서 거둔 글(최근 200건) — 화면이 이미 받은 글도 흐리게 바꾼다
        const retractions = typeof store.listRetractions === 'function' ? await store.listRetractions(room) : [];
        return send(res, 200, { messages: await store.readMessages(room, { since: since || null, last }), retractions });
      }
      if (req.method === 'POST') {
        const m = messageBody(await readJson(req));
        // 간이 이름 잠금: '사용자' 이름 글은 채팅 화면(브라우저 — 같은 Origin 머리글이 붙는다)에서만 받는다.
        // CLI · 스크립트(Origin 없음)는 거절해 에이전트가 실수 · 속임으로 사용자 이름을 쓰지 못하게 한다(머리글을 꾸미는 것까지는 못 막음).
        // 세션 글은 이름을 세션에서 정하므로 from 과 상관없다
        if (!m.sessionId && m.from === USER_NAME && !origin) throw new ChatError(403, USER_NAME_LOCKED);
        // 409 { error, stale: [메시지…] } — 세션이 읽은 뒤에 우선 글(사용자 · 나 지목 · @all)이 있을 때(force 면 통과)
        const opts = { replyTo: m.replyTo, attachmentIds: m.attachmentIds };
        if (m.sessionId) opts.sessionId = m.sessionId;
        if (m.basedOn) opts.basedOn = m.basedOn;
        if (m.force) opts.force = true;
        // 423 { error, paused: { at, messageId } } — 사용자가 '그만' 으로 방을 멈춘 동안의 에이전트 글
        const msg = await store.postMessage(room, m.from, m.text, opts);
        return send(res, 201, msg);
      }
    }

    // 고정 · 임무 보드 · 요약 · 브리핑(에이전트 공유 작업소/맥락-3단계-계약.md). sessionId 가 없으면 사용자 — 화면(같은 Origin)에서만
    //   POST /api/rooms/:room/messages/:id/pin   { pinned, sessionId? } → { pin | null }
    //   GET  /api/rooms/:room/pins               → { pins: [{ messageId, kind, pinnedAt, pinnedBy, message }] }
    //   GET  /api/rooms/:room/tasks[?all=1]      → { tasks }
    //   POST /api/rooms/:room/tasks              { sessionId?, title, files?, owner? } → 201 임무
    //   POST /api/rooms/:room/tasks/:id          { sessionId?, status?, owner?, files?, commit?, title? } → { task, conflicts }
    //   GET  /api/rooms/:room/summaries          → { summaries, due }
    //   POST /api/rooms/:room/summaries          { sessionId?, uptoId, text } → 201 요약
    //   GET  /api/rooms/:room/summaries/:no      → 요약 본문(text/plain)
    //   GET  /api/rooms/:room/brief[?sessionId=] → 브리핑 + files(방 문서 목록)
    const actor = (body) => {
      const sessionId = body.sessionId == null || body.sessionId === '' ? null : sessionParam(body.sessionId);
      if (!sessionId && !origin) throw new ChatError(403, 'sessionId 가 없으면 채팅 화면에서만 할 수 있습니다');
      return sessionId;
    };
    if (req.method === 'POST' && parts.length === 6 && parts[3] === 'messages' && parts[5] === 'pin') {
      const id = decode(parts[4]);
      if (!validId(id)) throw new ChatError(400, '메시지 ID 형식이 아닙니다');
      const body = await readJson(req);
      return send(res, 200, { pin: await storeFn('setPin')(room, id, { pinned: body.pinned, sessionId: actor(body) }) });
    }
    if (req.method === 'GET' && parts.length === 4 && parts[3] === 'pins') {
      return send(res, 200, { pins: await storeFn('listPins')(room) });
    }
    if (parts[3] === 'tasks') {
      if (parts.length === 4 && req.method === 'GET') {
        return send(res, 200, { tasks: await storeFn('listTasks')(room, { all: url.searchParams.get('all') === '1' }) });
      }
      if (parts.length === 4 && req.method === 'POST') {
        const body = await readJson(req);
        return send(res, 201, await storeFn('addTask')(room, {
          sessionId: actor(body), title: body.title, files: body.files, owner: body.owner,
        }));
      }
      if (parts.length === 5 && req.method === 'POST') {
        const id = Number(decode(parts[4]));
        const body = await readJson(req);
        const changes = {};
        for (const k of ['status', 'owner', 'files', 'commit', 'title']) if (body[k] !== undefined) changes[k] = body[k];
        return send(res, 200, await storeFn('updateTask')(room, id, { sessionId: actor(body), ...changes }));
      }
    }
    if (parts[3] === 'summaries') {
      if (parts.length === 4 && req.method === 'GET') {
        return send(res, 200, { summaries: await storeFn('listSummaries')(room), due: await storeFn('summaryDue')(room) });
      }
      if (parts.length === 4 && req.method === 'POST') {
        const body = await readJson(req);
        const uptoId = typeof body.uptoId === 'string' ? body.uptoId : '';
        return send(res, 201, await storeFn('addSummary')(room, { sessionId: actor(body), uptoId, text: body.text }));
      }
      if (parts.length === 5 && req.method === 'GET') {
        const buf = await storeFn('readSummary')(room, Number(decode(parts[4])));
        return send(res, 200, buf, 'text/plain; charset=utf-8', { 'Content-Security-Policy': "default-src 'none'" });
      }
    }
    if (req.method === 'GET' && parts.length === 4 && parts[3] === 'brief') {
      const raw = url.searchParams.get('sessionId');
      const b = await storeFn('brief')(room, raw ? sessionParam(raw) : null);
      return send(res, 200, { ...b, files: await roomFiles(room) });
    }

    // POST /api/rooms/:room/messages/:id/retract { sessionId } → 메시지(retractedAt) — 자기 세션 글만 거둔다(지우지 않음)
    if (req.method === 'POST' && parts.length === 6 && parts[3] === 'messages' && parts[5] === 'retract') {
      const id = decode(parts[4]);
      if (!validId(id)) throw new ChatError(400, '메시지 ID 형식이 아닙니다');
      const sessionId = sessionParam((await readJson(req)).sessionId);
      return send(res, 200, await storeFn('retractMessage')(room, id, sessionId));
    }

    // GET /api/rooms/:room/messages/:id — 메시지 하나(답글 인용 · 링크가 불러온 범위 밖을 가리킬 때)
    if (req.method === 'GET' && parts.length === 5 && parts[3] === 'messages') {
      const id = decode(parts[4]);
      if (!validId(id)) throw new ChatError(400, '메시지 ID 형식이 아닙니다');
      return send(res, 200, await storeFn('getMessage')(room, id));
    }

    // 에이전트 세션: 참여 · 확인 신호 · 상태 선언 · 나가기 · 목록
    //   GET  /api/rooms/:room/sessions                 → { sessions: [{ id, from, model, sessionName, joinedAt, lastSeenAt,
    //                                                       online, status, note, activityAt, readCursor }],
    //                                                       leader: { sessionId, from, status, declaredIn } | null,
    //                                                       paused: { at, messageId } | null,
    //                                                       summaryDue: { from, to, count } | null }
    //        status = waiting(대기 중) · working(작업 중) · blocked(확인 대기) · unresponsive(응답 없음) · offline(나감),
    //        online = status !== offline
    //   POST /api/rooms/:room/sessions                 { model, sessionName, sessionId? } → 201 세션
    //   POST /api/rooms/:room/sessions/:id/heartbeat   { waiting?: true|false } → 세션 (waiting 생략 = 옛 CLI)
    //   POST /api/rooms/:room/sessions/:id/status      { activity: 'working'|'blocked'|null, note?: 문자열(40자) } → 세션
    //   POST /api/rooms/:room/sessions/:id/read        { cursor: 메시지 ID } → 세션 (읽음 위치는 앞으로만 간다)
    //   POST /api/rooms/:room/sessions/:id/leave       → 세션
    //   POST /api/rooms/:room/sessions/:id/focus       → { focused, flashed, title, hwnd, windows, … } 그 세션의 터미널 창을 앞으로
    //        (화면 전용 — Origin 필요. Windows 가 아니면 501, 세션에 창 정보가 없으면 409)
    //   POST /api/rooms/:room/sessions/:id/remove      → { removed: [세션 ID…] } 그 세션과 같은 이름의 나감 세션을 목록에서 지운다
    //        (화면 전용 — Origin 필요. 나감이 아니면 409). 글 · 임무는 그대로, 다시 신호가 오면 다시 보인다
    //   POST /api/rooms/:room/sessions/remove-offline  → { removed: [...] } 이 방의 나감 세션 모두(화면 전용)
    //   GET  …/sessions 는 목록에서 지운 세션을 빼고 준다. ?all=1 이면 모두(지운 세션은 removedAt 이 있다)
    //   세션 응답에는 창 정보 agentPid · hostPid · hostName(없으면 null)도 들어 있다 — join 본문으로 받는다
    if (parts[3] === 'sessions') {
      if (parts.length === 4 && req.method === 'GET') {
        const leader = typeof store.roomLeader === 'function' ? await store.roomLeader(room) : null;
        const paused = typeof store.roomPaused === 'function' ? await store.roomPaused(room) : null;
        const summaryDue = typeof store.summaryDue === 'function' ? await store.summaryDue(room) : null;
        const sessions = await storeFn('listSessions')(room, { all: url.searchParams.get('all') === '1' });
        return send(res, 200, { sessions, leader, paused, summaryDue });
      }
      const removeAll = parts.length === 5 && parts[4] === 'remove-offline';
      if (req.method === 'POST' && (removeAll || (parts.length === 6 && parts[5] === 'remove'))) {
        await readJson(req); // 다른 사이트의 단순 폼 전송을 막으려고 JSON 형식은 요구한다
        if (!origin) throw new ChatError(403, '목록에서 지우기는 채팅 화면에서만 할 수 있습니다');
        return send(res, 200, await storeFn('removeSessions')(room, removeAll ? null : sessionParam(decode(parts[4]))));
      }
      if (parts.length === 4 && req.method === 'POST') {
        const s = sessionBody(await readJson(req));
        return send(res, 201, await storeFn('joinSession')(room, s));
      }
      if (parts.length === 6 && req.method === 'POST' && ['heartbeat', 'leave', 'status', 'read', 'focus'].includes(parts[5])) {
        const body = await readJson(req); // 본문은 비워도 되지만, 다른 사이트의 단순 폼 전송을 막으려고 JSON 형식은 요구한다
        const id = sessionParam(decode(parts[4]));
        if (parts[5] === 'leave') return send(res, 200, await storeFn('leaveSession')(room, id));
        if (parts[5] === 'focus') {
          if (!origin) throw new ChatError(403, '창으로 가기는 채팅 화면에서만 할 수 있습니다');
          if (process.platform !== 'win32') throw new ChatError(501, 'Windows 에서만 창을 앞으로 가져올 수 있습니다');
          const s = await storeFn('getSession')(room, id);
          if (!s) throw new ChatError(404, '세션이 없습니다');
          if (!s.hostPid) throw new ChatError(409, '이 세션은 창 정보가 없습니다(옛 CLI 로 들어왔거나 창을 못 찾음)');
          return send(res, 200, await focusWindow(s));
        }
        if (parts[5] === 'read') {
          const cursor = typeof body.cursor === 'string' ? body.cursor : '';
          if (!validId(cursor)) throw new ChatError(400, 'cursor 값이 메시지 ID 형식이 아닙니다');
          return send(res, 200, await storeFn('markRead')(room, id, cursor));
        }
        if (parts[5] === 'heartbeat') {
          if (body.waiting !== undefined && typeof body.waiting !== 'boolean') {
            throw new ChatError(400, 'waiting 은 true · false 여야 합니다');
          }
          const opts = body.waiting === undefined ? {} : { waiting: body.waiting };
          return send(res, 200, await storeFn('heartbeatSession')(room, id, opts));
        }
        const activity = body.activity ?? null;
        if (activity !== null && activity !== 'working' && activity !== 'blocked') {
          throw new ChatError(400, 'activity 는 working · blocked · null 이어야 합니다');
        }
        if (body.note != null && typeof body.note !== 'string') throw new ChatError(400, 'note 는 문자열이어야 합니다');
        return send(res, 200, await storeFn('setSessionActivity')(room, id, { activity, note: body.note ?? null }));
      }
    }

    // POST /api/rooms/:room/attachments?name=&type=  (본문 = 파일 바이트)
    // Content-Type 을 application/octet-stream 으로 못박아, 다른 사이트의 폼 전송(단순 요청)으로는 올릴 수 없게 한다
    if (req.method === 'POST' && parts.length === 4 && parts[3] === 'attachments') {
      if ((req.headers['content-type'] || '') !== 'application/octet-stream') {
        throw new ChatError(415, 'Content-Type 은 application/octet-stream 이어야 합니다');
      }
      const name = attachmentName(url.searchParams.get('name'));
      const type = attachmentType(url.searchParams.get('type'));
      const bytes = await readBody(req, MAX_ATTACHMENT, `첨부는 ${MAX_ATTACHMENT / 1024 / 1024}MB 까지입니다`);
      if (!bytes.length) throw new ChatError(400, '빈 파일은 첨부할 수 없습니다');
      return send(res, 201, await store.addAttachment(room, name, type, bytes));
    }

    // GET /api/rooms/:room/participants — 보낸이별 마지막 메시지(온라인 여부가 아님)
    if (req.method === 'GET' && parts.length === 4 && parts[3] === 'participants') {
      return send(res, 200, { participants: await store.listParticipants(room) });
    }

    // GET /api/rooms/:room/files  ·  GET /api/rooms/:room/files/:name  — 방 폴더 문서(읽기 전용)
    if (req.method === 'GET' && parts[3] === 'files') {
      if (parts.length === 4) return send(res, 200, { files: await roomFiles(room) });
      if (parts.length === 5) {
        const buf = await readRoomFile(room, decode(parts[4]));
        return send(res, 200, buf, 'text/plain; charset=utf-8', { 'Content-Security-Policy': "default-src 'none'" });
      }
    }
  }

  throw new ChatError(404, '없는 주소입니다');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err instanceof ChatError ? err.status : 500;
    if (status === 500) console.error(err);
    if (res.headersSent) return res.destroy();
    // 다 읽지 않은 업로드 본문이 남아 있으면 응답 뒤 연결을 닫는다
    const extra = err instanceof ChatError && err.extra ? err.extra : {};
    send(res, status, { ...extra, error: err instanceof ChatError ? err.message : '서버 오류' }, undefined, { Connection: 'close' });
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`포트 ${PORT} 를 이미 쓰고 있습니다. 서버가 이미 떠 있다면 http://127.0.0.1:${PORT}/ 를 여세요. 다른 포트: node server.mjs --port 4318`);
  } else console.error(err);
  closeStore();
  process.exit(1);
});

let closed = false;
function closeStore() {
  if (closed) return;
  closed = true;
  try {
    store.close?.();
  } catch (e) {
    console.error(e);
  }
}
// 정상 종료: 새 연결을 막고, 열린 연결(기다리는 에이전트 등)을 끊고, DB 를 닫고 종료 코드 0 으로 끝낸다
function shutdown(reason) {
  if (reason) console.log(`${reason} — 서버를 끕니다`);
  server.close();
  server.closeAllConnections?.();
  closeStore();
  process.exit(0);
}
// Ctrl+C · 창 닫기 때도 같다
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => shutdown());
}

server.listen(PORT, HOST, () => {
  console.log(`에이전트 대화방: http://127.0.0.1:${PORT}/`);
  console.log(`대화 DB: ${store.dbPath ?? '(저장소 기본 위치)'}`);
  console.log(`방 문서 폴더: ${ROOT}`);
  console.log('에이전트도 이 서버로 대화합니다 — 대화하는 동안 이 창을 닫지 마세요. 끄려면 Ctrl+C 또는 화면의 [서버 끄기]');
});
