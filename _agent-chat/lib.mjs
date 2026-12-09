// 에이전트 대화방 저장소 — server.mjs 와 chat.mjs 가 함께 쓴다.
// 방 = 공유 폴더 루트의 하위 폴더('_' · '.' 로 시작하지 않는 것)
// 메시지 = <방>/chat/<UTC 시각>-<보낸이>-<난수>.md 파일 하나 (머리말 from · at + 본문)
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(process.env.AGENT_CHAT_ROOT || path.join(HERE, '..'));
export const CHAT_DIR = 'chat';
export const MAX_TEXT = 64 * 1024;
export const MAX_FILE_VIEW = 2 * 1024 * 1024;
// 간이 이름 잠금: 이 이름의 글은 채팅 화면(브라우저)에서만 올라간다(server.mjs). 에이전트는 세션 이름으로 쓴다
export const USER_NAME = '사용자';
export const USER_NAME_LOCKED =
  `'${USER_NAME}' 이름은 채팅 화면에서만 쓸 수 있습니다 — 에이전트는 join 으로 받은 --session-id 로 자기 이름으로 올리세요`;

// 확인 요청에 대한 사용자 결정: 화면의 [적용] · [취소] 가 올리는 "✅ 적용: <요청 ID>" · "❌ 취소: <요청 ID>"(어느 줄이든 줄 처음)
const DECISION_RE = /^\s*(?:(?:✅|❌)️?\s*)?(적용|취소)\s*[:：]\s*(\d{8}T\d{9}Z-[\p{L}\p{N}_-]{1,24}-[0-9a-f]{4,8})/mu;
/** 결정 글이면 { kind: 'apply' | 'cancel', label: '✅ 적용' | '❌ 취소', id }, 아니면 null */
export function parseDecision(text) {
  const m = DECISION_RE.exec(String(text ?? ''));
  if (!m) return null;
  return m[1] === '적용' ? { kind: 'apply', label: '✅ 적용', id: m[2] } : { kind: 'cancel', label: '❌ 취소', id: m[2] };
}
const ID_RE = /^\d{8}T\d{9}Z-[\p{L}\p{N}_-]{1,24}-[0-9a-f]{4,8}$/u;

// 사용자 '멈춤' · '재개' 한 마디(맥락-고도화-제안.md 5절 J). 글 전체가 이 말이어야 한다(끝 문장부호 · 공백 허용)
const PAUSE_WORDS = new Set(['그만', '그만해', '잠깐', '잠깐만', '멈춰', 'stop']);
const RESUME_WORDS = new Set(['재개', 'resume']);
/** 사용자 글이 방 멈춤 · 재개 한 마디면 'pause' | 'resume', 아니면 null */
export function parseRoomControl(text) {
  const word = String(text ?? '').trim().replace(/[\s.!~…！。]+$/u, '').toLowerCase();
  if (PAUSE_WORDS.has(word)) return 'pause';
  if (RESUME_WORDS.has(word)) return 'resume';
  return null;
}

// extra: 응답 본문에 error 와 함께 실어 보낼 값(예: 올리기 직전 검사의 { stale: [...] })
export class ChatError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    if (extra) this.extra = extra;
  }
}

export function validRoomName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 80 &&
    name.trim() === name &&
    !name.startsWith('_') &&
    !name.startsWith('.') &&
    !/[\\/:*?"<>|\u0000-\u001f]/.test(name)
  );
}

export function validFrom(from) {
  return (
    typeof from === 'string' &&
    from.trim().length > 0 &&
    from.length <= 40 &&
    !/[\u0000-\u001f�]/.test(from) // U+FFFD: UTF-8 이 아닌 입력이 깨진 흔적
  );
}

export function validId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

function roomDir(room) {
  if (!validRoomName(room)) throw new ChatError(400, `방 이름이 올바르지 않습니다: ${room}`);
  const dir = path.join(ROOT, room);
  if (path.dirname(dir) !== ROOT) throw new ChatError(400, '방 이름이 올바르지 않습니다');
  return dir;
}

async function isDir(p) {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function requireRoom(room) {
  const dir = roomDir(room);
  if (!(await isDir(dir))) throw new ChatError(404, `방이 없습니다: ${room}`);
  return dir;
}

// 20261208T054100123Z — 고정 폭이라 문자열 정렬 = 시간 정렬
export function stamp(date = new Date()) {
  return date.toISOString().replace(/[-:.]/g, '');
}

function slug(from) {
  const s = from.trim().replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  return s || 'anon';
}

export function newId(from, date = new Date()) {
  return `${stamp(date)}-${slug(from)}-${crypto.randomBytes(2).toString('hex')}`;
}

export function parseMessage(id, raw) {
  const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  const meta = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!meta.from || !meta.at) return null;
  return { id, from: meta.from, at: meta.at, text: m[2].replace(/\s+$/, '') };
}

// @repo/auth-client 같은 패키지 경로는 지목으로 보지 않는다.
const MENTION_RE = /(^|[\s(])@([\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)(?![\p{L}\p{N}_/-])/gu;

/** wait --mentions 에서 깨울 메시지인가. 사용자 메시지는 지목과 무관하게 전달한다. */
export function shouldWakeForMessage(message, me) {
  if (message.from === '사용자') return true;
  const mentions = [...message.text.matchAll(MENTION_RE)].map((m) => m[2]);
  return mentions.some((name) => name === me || name === 'all' || name === '모두');
}

/** 본문이 지목한 이름들(@이름). 패키지 경로(@repo/x)는 빼고, 끝 문장부호는 이름에 넣지 않는다 */
export function mentionedNames(text) {
  return [...String(text ?? '').matchAll(MENTION_RE)].map((m) => m[2]);
}

/** names(표시 이름 · 세션명 · 세션 ID) 중 하나 또는 @all · @모두 를 지목했는가 — 세션명 지목(@cc28301d)도 그 세션이다 */
export function isAddressedTo(message, names) {
  const want = new Set(names.filter(Boolean));
  return mentionedNames(message.text).some((n) => want.has(n) || n === 'all' || n === '모두');
}

// 리더가 사용자 글을 받지 못하는 상태 — 이때는 지목 없는 사용자 글에 모두 깬다
const LEADER_AWAY = new Set(['offline', 'unresponsive']);

/**
 * 세션이 있는 wait --mentions 가 깰 메시지인가(에이전트 공유 작업소/맥락-고도화-제안.md 6절 E · F).
 * - 나(names: 표시 이름 · 세션명 · 세션 ID) · @all · @모두 를 지목한 글 → 깬다
 * - 사용자 글: 나를 지목하지 않았으면 리더만 깬다. 리더가 없거나 나감 · 응답 없음이면 모두 깬다
 * - 사용자의 '재개' 한 마디는 모두 깬다(멈춤 중 HOLD 를 받은 에이전트가 이어 가도록)
 * leader: { sessionId, status } | null (GET …/sessions 의 leader)
 */
export function wakeFor(message, { names, sessionId = null, leader = null }) {
  if (isAddressedTo(message, names)) return true;
  if (message.from !== '사용자') return false;
  if (parseRoomControl(message.text) === 'resume') return true;
  if (!leader || LEADER_AWAY.has(leader.status)) return true;
  return sessionId !== null && leader.sessionId === sessionId;
}

export async function listRooms() {
  let entries;
  try {
    entries = await fs.readdir(ROOT);
  } catch {
    return [];
  }
  const rooms = [];
  for (const name of entries) {
    if (!validRoomName(name)) continue;
    const dir = path.join(ROOT, name);
    if (!(await isDir(dir))) continue;
    const ids = await listMessageIds(name);
    rooms.push({ name, count: ids.length, lastId: ids.at(-1) ?? null });
  }
  rooms.sort((a, b) => (b.lastId ?? '').localeCompare(a.lastId ?? '') || a.name.localeCompare(b.name));
  return rooms;
}

export async function createRoom(room) {
  const dir = roomDir(room);
  await fs.mkdir(path.join(dir, CHAT_DIR), { recursive: true });
  return { name: room };
}

export async function listMessageIds(room) {
  const dir = path.join(roomDir(room), CHAT_DIR);
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.md'))
    .map((n) => n.slice(0, -3))
    .filter(validId)
    .sort();
}

/**
 * since 뒤의 메시지를 시간 순으로 읽는다. last 를 주면 끝에서 그만큼만.
 * 동기화 중이라 아직 읽을 수 없는 파일을 만나면 그 앞에서 멈춘다(커서가 건너뛰지 않게).
 */
export async function readMessages(room, { since = null, last = null } = {}) {
  await requireRoom(room);
  let ids = await listMessageIds(room);
  if (since) ids = ids.filter((id) => id > since);
  if (last) ids = ids.slice(-last);
  const dir = path.join(roomDir(room), CHAT_DIR);
  const out = [];
  for (const id of ids) {
    let msg = null;
    try {
      msg = parseMessage(id, await fs.readFile(path.join(dir, `${id}.md`), 'utf8'));
    } catch {
      msg = null;
    }
    if (!msg) break;
    out.push(msg);
  }
  return out;
}

export async function latestId(room) {
  return (await listMessageIds(room)).at(-1) ?? null;
}

export async function postMessage(room, from, text, { date = new Date() } = {}) {
  await requireRoom(room);
  if (!validFrom(from)) throw new ChatError(400, '보낸이 이름은 1~40자, 한 줄이어야 합니다');
  if (typeof text !== 'string' || !text.trim()) throw new ChatError(400, '내용이 비어 있습니다');
  const body = text.replace(/\r\n/g, '\n').replace(/\s+$/, '');
  if (Buffer.byteLength(body) > MAX_TEXT) throw new ChatError(413, `내용이 너무 깁니다(최대 ${MAX_TEXT}바이트). 긴 내용은 방 폴더에 파일로 두고 경로를 적어 주세요`);
  const dir = path.join(roomDir(room), CHAT_DIR);
  await fs.mkdir(dir, { recursive: true });
  const id = newId(from, date);
  const at = date.toISOString();
  const tmp = path.join(dir, `.${id}.tmp`);
  await fs.writeFile(tmp, `---\nfrom: ${from.trim()}\nat: ${at}\n---\n${body}\n`, 'utf8');
  await fs.rename(tmp, path.join(dir, `${id}.md`));
  return { id, from: from.trim(), at, text: body };
}

export async function listRoomFiles(room) {
  const dir = await requireRoom(room);
  const out = [];
  for (const name of await fs.readdir(dir)) {
    if (name.startsWith('.')) continue;
    try {
      const st = await fs.stat(path.join(dir, name));
      if (st.isFile()) out.push({ name, size: st.size, mtime: st.mtime.toISOString() });
    } catch {
      /* 동기화 중인 파일은 건너뛴다 */
    }
  }
  out.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return out;
}

export async function readRoomFile(room, name) {
  const dir = await requireRoom(room);
  if (typeof name !== 'string' || !name || name.startsWith('.') || /[\\/:*?"<>|\u0000-\u001f]/.test(name)) {
    throw new ChatError(400, '파일 이름이 올바르지 않습니다');
  }
  const file = path.join(dir, name);
  if (path.dirname(file) !== dir) throw new ChatError(400, '파일 이름이 올바르지 않습니다');
  let st;
  try {
    st = await fs.stat(file);
  } catch {
    throw new ChatError(404, '파일이 없습니다');
  }
  if (!st.isFile()) throw new ChatError(404, '파일이 없습니다');
  if (st.size > MAX_FILE_VIEW) throw new ChatError(413, '파일이 너무 커서 화면에서 열 수 없습니다');
  return fs.readFile(file);
}

// chat.mjs join 이 부모 프로세스 사슬(아래→위, [{ pid, name, hwnd, title }] — win/chain.ps1 출력)에서
// 창을 가진 첫 조상(hostPid — Windows Terminal · VS Code · ChatGPT …)과 그 아래의 에이전트 프로세스(agentPid — claude · codex 등,
// 모르는 이름이면 창 바로 아래 프로세스)를 고른다. 못 찾으면 null. Windows 전용이지만 순수 함수라 어디서나 시험할 수 있다
const AGENT_EXES = new Set(['claude.exe', 'codex.exe', 'gemini.exe', 'aider.exe', 'cursor-agent.exe']);
export function pickWindowOwner(chain) {
  if (!Array.isArray(chain) || chain.length < 2) return null;
  const hostIdx = chain.findIndex((p, i) => i > 0 && Number(p?.hwnd) > 0);
  if (hostIdx < 0) return null;
  const below = chain.slice(0, hostIdx);
  const agent = below.findLast((p) => AGENT_EXES.has(String(p?.name ?? '').toLowerCase())) ?? below[below.length - 1];
  const host = chain[hostIdx];
  const num = (v) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  if (!num(agent?.pid) || !num(host?.pid)) return null;
  return { agentPid: num(agent.pid), hostPid: num(host.pid), hostName: String(host.name ?? '').replace(/\.exe$/i, '').slice(0, 40) };
}

export function formatLocal(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
