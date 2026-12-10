// 사용자 화면 서버의 로컬 SQLite 저장소. Drive의 기존 md 메시지는 시작할 때 한 번씩 누락분만 이관한다.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createBoard } from './board.mjs';
import {
  ChatError, MAX_TEXT, ROOT, USER_NAME, isAddressedTo, newId, parseDecision, parseMessage, parseRoomControl, stamp,
  validFrom, validId, validRoomName,
} from './lib.mjs';

const MAX_ATTACHMENT = 20 * 1024 * 1024;
const SESSION_TTL_MS = 60_000;
// wait 가 끝난 뒤(답을 만드는 중) · 선언한 작업 중이 heartbeat 없이 살아 있다고 보는 시간. 지나면 나감
const WORK_GRACE_MS = 10 * 60_000;
// wait 없이 신호(글 · 상태 · heartbeat)가 이만큼 끊기면 '응답 없음'(답을 만들다 멈췄거나 wait 를 다시 걸지 않음)
const UNRESPONSIVE_MS = 2 * 60_000;
// 리더 선언: 줄 처음의 "리더: <이름>" · "리더 대행: <이름>"(쓴 세션이 리더), 어디서든 "다음 리더: <이름>"(그 이름이 리더)
const LEADER_RE = /^리더(?:\s*대행)?\s*[:：]\s*\S/mu;
const NEXT_LEADER_RE = /(?:^|[\s(·—.,])다음\s*리더\s*[:：]\s*@?([\p{L}\p{N}_-]+)/mu;
const WITHDRAW_RE = /^철회(?![\p{L}\p{N}])/mu;
const NOTE_MAX = 40;
const ACTIVITIES = new Set(['working', 'blocked']);
// 확인 요청 글: 어느 줄이든 줄 처음 또는 공백 · ( [ · — . - 뒤의 "확인 대기:" — 화면 카드(public/app.js ASK_RE)와 같은 규칙
const ASK_RE = /(^|[\s(\[·—.-])확인\s*대기\s*[:：]\s*(.+)/mu;
const OFFLINE = { status: 'offline', note: null, activityAt: null };
const SESSION_COLS = `s.id,s.model,s.session_name,s.from_name,s.agent_pid,s.host_pid,s.host_name,
    sr.joined_at,sr.last_seen_at,sr.left_at,sr.waiting,sr.waiting_at,sr.activity,sr.activity_note,sr.activity_at,
    sr.read_cursor,sr.removed_at`;
const MESSAGE_COLS = 'id,from_name,at,text,reply_to,session_id,retracted_at';
// 화면이 since 폴링 중에도 이미 받은 글의 거둠을 반영하도록 메시지 목록에 함께 주는 최근 거둠 수
const RETRACTIONS_MAX = 200;
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_PART_RE = /^[\p{L}\p{N}_-]{1,20}$/u;

export function defaultDbPath() {
  if (process.env.AGENT_CHAT_DB === ':memory:') return ':memory:';
  if (process.env.AGENT_CHAT_DB) return path.resolve(process.env.AGENT_CHAT_DB);
  const base = process.env.LOCALAPPDATA || (process.platform === 'win32'
    ? path.join(os.homedir(), 'AppData', 'Local')
    : path.join(os.homedir(), '.local', 'share'));
  return path.join(base, 'agent-chat', 'chat.db');
}

function roomPath(root, room) {
  if (!validRoomName(room)) throw new ChatError(400, `방 이름이 올바르지 않습니다: ${room}`);
  const dir = path.join(root, room);
  if (path.dirname(dir) !== root) throw new ChatError(400, '방 이름이 올바르지 않습니다');
  return dir;
}

function attachmentName(name) {
  if (typeof name !== 'string' || !name || name.length > 255 || name.startsWith('.') ||
      /[\\/:*?"<>|\u0000-\u001f]/.test(name)) {
    throw new ChatError(400, '첨부 파일 이름이 올바르지 않습니다');
  }
  return name;
}

// 임무 · 할 일 한 줄: 줄바꿈 · 연속 공백을 한 칸으로, 40자까지. 비면 null
function noteText(raw) {
  if (raw == null) return null;
  if (typeof raw !== 'string') throw new ChatError(400, 'note 는 문자열이어야 합니다');
  const line = raw.replace(/\s+/g, ' ').trim();
  return line ? [...line].slice(0, NOTE_MAX).join('') : null;
}

// 세션 상태(에이전트 공유 작업소/작업중-상태-제안.md 5절 · 맥락-고도화-제안.md 6절 결정):
//   나감(leave) → 선언(working · blocked, 10분 안 신호가 있을 때) → wait 중(60초 안 heartbeat)
//   → wait 없이 마지막 신호부터 2분은 작업 중 → 10분까지 응답 없음(unresponsive) → 나감
//   waiting 이 NULL 이면 waiting 을 모르는 옛 heartbeat — 예전처럼 60초 안이면 대기 중
function sessionStatus(row, now = Date.now()) {
  if (row.left_at !== null) return OFFLINE;
  const seen = Date.parse(row.last_seen_at);
  const fresh = seen > now - SESSION_TTL_MS;
  const recent = seen > now - WORK_GRACE_MS;
  if (ACTIVITIES.has(row.activity) && recent) {
    return { status: row.activity, note: row.activity_note ?? null, activityAt: row.activity_at ?? null };
  }
  if (row.waiting == null) return fresh ? { status: 'waiting', note: null, activityAt: null } : OFFLINE;
  if (row.waiting === 1 && fresh) return { status: 'waiting', note: null, activityAt: row.waiting_at ?? null };
  // wait 가 끝났다고 알렸거나(0), 알리지 못하고 죽었으면(1 인데 60초 넘음): 마지막 신호부터 2분은 작업 중, 10분까지 응답 없음
  if (seen > now - UNRESPONSIVE_MS) {
    return { status: 'working', note: null, activityAt: row.waiting === 0 ? row.waiting_at : row.last_seen_at };
  }
  if (recent) return { status: 'unresponsive', note: null, activityAt: row.last_seen_at };
  return OFFLINE;
}

// 목록에서 지움(응답 없는 에이전트 지우기 — 에이전트 대화방 고도화/응답 없는 에이전트 지우기 — 기준·범위 안.md):
// 지운 시각 뒤로 신호(join · wait · 글 · 상태)가 없을 때만 숨긴다 — 다시 신호가 오면 저절로 다시 보인다
// (지우는 세션은 나감 — 마지막 신호가 늘 지운 시각보다 앞이다)
const isRemoved = (row) => row.removed_at != null && row.last_seen_at < row.removed_at;

function messageFromRow(row, attachments) {
  return {
    id: row.id,
    from: row.from_name,
    at: row.at,
    text: row.text,
    replyTo: row.reply_to,
    sessionId: row.session_id,
    retractedAt: row.retracted_at ?? null,
    attachments: attachments.all(row.id).map(({ id, name, size, type }) => ({ id, name, size, type })),
  };
}

// 방 목록 미리보기: 공백을 하나로 줄이고 80자(글자 단위)까지
function previewText(text) {
  const chars = [...String(text ?? '').replace(/\s+/g, ' ').trim()];
  return chars.length > 80 ? `${chars.slice(0, 80).join('')}…` : chars.join('');
}

// progressDelayMs: 진행 현황.md 를 모아 쓰는 시간(board.mjs). 시험에서만 줄인다
export async function openStore({ root = ROOT, dbPath = defaultDbPath(), progressDelayMs } = {}) {
  root = path.resolve(root);
  if (dbPath !== ':memory:') {
    dbPath = path.resolve(dbPath);
    await fs.mkdir(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS rooms (
      name TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      model TEXT NOT NULL,
      session_name TEXT NOT NULL,
      from_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_rooms (
      session_id TEXT NOT NULL REFERENCES sessions(id),
      room TEXT NOT NULL REFERENCES rooms(name),
      joined_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      left_at TEXT,
      PRIMARY KEY(session_id, room)
    );
    CREATE INDEX IF NOT EXISTS session_rooms_room ON session_rooms(room, last_seen_at);
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      room TEXT NOT NULL REFERENCES rooms(name),
      from_name TEXT NOT NULL,
      at TEXT NOT NULL,
      text TEXT NOT NULL,
      reply_to TEXT REFERENCES messages(id),
      session_id TEXT REFERENCES sessions(id)
    );
    CREATE INDEX IF NOT EXISTS messages_room_id ON messages(room, id);
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      room TEXT NOT NULL REFERENCES rooms(name),
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      type TEXT NOT NULL,
      bytes BLOB NOT NULL,
      message_id TEXT REFERENCES messages(id)
    );
    CREATE INDEX IF NOT EXISTS attachments_message ON attachments(message_id);
    CREATE TABLE IF NOT EXISTS managed_agents (
      session_id TEXT PRIMARY KEY,
      room TEXT NOT NULL REFERENCES rooms(name) ON DELETE CASCADE,
      bg_id TEXT NOT NULL,
      bg_session_id TEXT,
      model TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      stopped_at TEXT
    );
    CREATE INDEX IF NOT EXISTS managed_agents_room ON managed_agents(room, created_at);
  `);
  if (!db.prepare('PRAGMA table_info(managed_agents)').all().some((column) => column.name === 'bg_session_id')) {
    db.exec('ALTER TABLE managed_agents ADD COLUMN bg_session_id TEXT');
  }
  // 이전 버전의 로컬 DB는 messages.session_id 열이 없다. 기존 행을 지우지 않고 추가한다.
  if (!db.prepare('PRAGMA table_info(messages)').all().some((column) => column.name === 'session_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN session_id TEXT REFERENCES sessions(id)');
  }
  db.exec('CREATE INDEX IF NOT EXISTS messages_session_id ON messages(session_id)');
  // 거두기(I): 지우지 않고 거둔 시각만 적는다
  if (!db.prepare('PRAGMA table_info(messages)').all().some((column) => column.name === 'retracted_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN retracted_at TEXT');
  }
  // 방 멈춤(J): 사용자의 '그만' 한 마디 글 ID 와 시각. 다른 사용자 글이 오면 비운다
  const roomCols = new Set(db.prepare('PRAGMA table_info(rooms)').all().map((c) => c.name));
  for (const col of ['paused_at', 'paused_msg']) {
    if (!roomCols.has(col)) db.exec(`ALTER TABLE rooms ADD COLUMN ${col} TEXT`);
  }
  // 세션 상태 열(대기 중 · 작업 중 · 확인 대기). 이전 DB 에는 없으므로 기존 행을 지우지 않고 추가한다
  const sessionRoomCols = new Set(db.prepare('PRAGMA table_info(session_rooms)').all().map((c) => c.name));
  for (const [col, type] of [['waiting', 'INTEGER'], ['waiting_at', 'TEXT'], ['activity', 'TEXT'],
    ['activity_note', 'TEXT'], ['activity_at', 'TEXT'], ['read_cursor', 'TEXT'], ['removed_at', 'TEXT']]) {
    if (!sessionRoomCols.has(col)) db.exec(`ALTER TABLE session_rooms ADD COLUMN ${col} ${type}`);
  }
  // 창 정보(확인 요청 카드 [창으로]): 에이전트 프로세스 PID 와 창을 가진 프로세스 PID · 이름. join 때 CLI 가 보낸다(Windows 만)
  const sessionCols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
  for (const [col, type] of [['agent_pid', 'INTEGER'], ['host_pid', 'INTEGER'], ['host_name', 'TEXT']]) {
    if (!sessionCols.has(col)) db.exec(`ALTER TABLE sessions ADD COLUMN ${col} ${type}`);
  }

  const insertRoom = db.prepare('INSERT OR IGNORE INTO rooms(name) VALUES (?)');
  const roomExists = db.prepare('SELECT 1 FROM rooms WHERE name = ?');
  const insertLegacy = db.prepare('INSERT OR IGNORE INTO messages(id,room,from_name,at,text,reply_to) VALUES (?,?,?,?,?,NULL)');
  const attachmentsForMessage = db.prepare('SELECT id,name,size,type FROM attachments WHERE message_id = ? ORDER BY rowid');
  const getMessageRow = db.prepare(`SELECT ${MESSAGE_COLS} FROM messages WHERE room = ? AND id = ?`);
  const getAttachment = db.prepare('SELECT id,room,name,size,type,bytes FROM attachments WHERE id = ?');
  const migration = { rooms: 0, messages: 0, skipped: 0 };

  // 이관은 원본 md 파일을 건드리지 않는다. 중간에 종료돼도 다음 시작에서 빠진 행을 다시 채운다.
  let entries = [];
  try { entries = await fs.readdir(root, { withFileTypes: true }); }
  catch (err) { db.close(); throw err; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !validRoomName(entry.name)) continue;
    insertRoom.run(entry.name);
    migration.rooms++;
    const dir = path.join(root, entry.name, 'chat');
    let names = [];
    try { names = await fs.readdir(dir); }
    catch (err) { if (err.code !== 'ENOENT') { db.close(); throw err; } }
    for (const name of names.sort()) {
      const id = name.endsWith('.md') ? name.slice(0, -3) : null;
      if (!validId(id)) continue;
      try {
        const message = parseMessage(id, await fs.readFile(path.join(dir, name), 'utf8'));
        if (!message) { migration.skipped++; continue; }
        migration.messages += Number(insertLegacy.run(id, entry.name, message.from, message.at, message.text).changes);
      } catch {
        migration.skipped++; // Drive 동기화 중인 파일은 다음 서버 시작에서 다시 시도한다.
      }
    }
  }

  // 고정 · 임무 보드 · 요약 · 진행 현황.md(board.mjs). 진행 현황에 쓸 리더 · 세션은 그때그때 읽는다
  const board = createBoard({
    db, root, getMessage: (room, id) => getMessage(room, id),
    snapshot: (room) => ({ leader: roomLeader(room), sessions: listSessions(room) }),
    ...(progressDelayMs === undefined ? {} : { progressDelayMs }),
  });
  // 메시지 객체: 행 + 첨부 + 고정 종류(결정 · 계약 · 고정 | null)
  const toMessage = (row) => ({ ...messageFromRow(row, attachmentsForMessage), pinned: board.pinKindOf(row.id) });

  function requireRoom(room) {
    roomPath(root, room);
    if (!roomExists.get(room)) throw new ChatError(404, `방이 없습니다: ${room}`);
  }

  // 고정 · 임무 · 요약을 바꾸는 이: 세션이면 그 표시 이름(활성 세션만), 없으면 사용자(화면 — server.mjs 가 Origin 을 본다)
  function actorName(room, sessionId) {
    if (sessionId == null) return USER_NAME;
    requireSessionId(sessionId);
    const s = sessionRow.get(room, sessionId);
    if (!s || s.left_at !== null) throw new ChatError(404, '활성 세션이 없습니다');
    return s.from_name;
  }

  function setPin(room, id, { pinned, sessionId = null } = {}) {
    requireRoom(room);
    return board.setPin(room, id, { pinned, by: actorName(room, sessionId) });
  }
  function listPins(room, opts) {
    requireRoom(room);
    return board.listPins(room, opts);
  }
  function listTasks(room, opts) {
    requireRoom(room);
    return board.listTasks(room, opts);
  }
  function addTask(room, { sessionId = null, title, files, owner } = {}) {
    requireRoom(room);
    return board.addTask(room, { title, files, owner, by: actorName(room, sessionId) });
  }
  function updateTask(room, id, { sessionId = null, ...changes } = {}) {
    requireRoom(room);
    return board.updateTask(room, id, { ...changes, by: actorName(room, sessionId) });
  }
  function listSummaries(room) {
    requireRoom(room);
    return board.listSummaries(room);
  }
  function summaryDue(room) {
    requireRoom(room);
    return board.summaryDue(room);
  }
  async function addSummary(room, { sessionId = null, uptoId, text } = {}) {
    requireRoom(room);
    return board.addSummary(room, { uptoId, text, by: actorName(room, sessionId) });
  }
  async function readSummary(room, no) {
    requireRoom(room);
    return board.readSummary(room, no);
  }

  // 브리핑(B): 새로 들어오거나 깨어난 에이전트용 한 화면. 읽음 위치는 옮기지 않는다.
  // 안 읽은 글 = 세션의 읽음 위치(없으면 최근 요약 지점, 그것도 없으면 처음) 뒤의 거두지 않은 글, 그중 우선 글(사용자 · 나 지목 · @all) 최근 10건
  function brief(room, sessionId = null) {
    requireRoom(room);
    let self = null;
    if (sessionId !== null) {
      requireSessionId(sessionId);
      self = sessionRow.get(room, sessionId) ?? null;
      if (!self) throw new ChatError(404, '이 방에 들어온 적 없는 세션입니다');
    }
    const summary = board.latestSummary(room);
    const since = self?.read_cursor ?? summary?.uptoId ?? '';
    const rows = db.prepare(`SELECT ${MESSAGE_COLS} FROM messages WHERE room = ? AND id > ? AND retracted_at IS NULL ORDER BY id`)
      .all(room, since);
    const names = self ? [self.from_name, self.session_name] : [];
    const priority = rows.filter((r) => r.session_id !== self?.id &&
      (r.from_name === USER_NAME || isAddressedTo({ text: r.text }, names)));
    return {
      room,
      self: self ? sessionView(self) : null,
      leader: roomLeader(room),
      paused: roomPaused(room),
      sessions: listSessions(room).filter((s) => s.status !== 'offline'),
      tasks: board.listTasks(room).filter((t) => t.status !== 'done'), // 열린 임무만(GET …/tasks 기본 목록은 최근 끝난 것도 준다)
      pins: board.listPins(room, { limit: 10 }),
      summary,
      summaryDue: board.summaryDue(room),
      unread: { since: since || null, count: rows.length, priority: priority.slice(-10).map(toMessage) },
    };
  }

  function readMessages(room, { since = null, last = null } = {}) {
    requireRoom(room);
    if (since !== null && !validId(since)) throw new ChatError(400, 'since 값이 올바르지 않습니다');
    if (last !== null && (!Number.isSafeInteger(last) || last < 0)) throw new ChatError(400, 'last 값이 올바르지 않습니다');
    let rows;
    if (since) {
      rows = db.prepare(`SELECT ${MESSAGE_COLS} FROM messages WHERE room = ? AND id > ? ORDER BY id`).all(room, since);
      if (last) rows = rows.slice(-last);
    } else if (last) {
      rows = db.prepare(`SELECT ${MESSAGE_COLS} FROM messages WHERE room = ? ORDER BY id DESC LIMIT ?`).all(room, last).reverse();
    } else {
      rows = db.prepare(`SELECT ${MESSAGE_COLS} FROM messages WHERE room = ? ORDER BY id`).all(room);
    }
    return rows.map((row) => toMessage(row));
  }

  // 방에서 거둔 글(최근 RETRACTIONS_MAX 건) — 화면이 이미 받은 글을 흐리게 바꾸는 데 쓴다
  function listRetractions(room) {
    requireRoom(room);
    return db.prepare(`SELECT id, retracted_at FROM messages WHERE room = ? AND retracted_at IS NOT NULL
      ORDER BY retracted_at DESC LIMIT ?`).all(room, RETRACTIONS_MAX)
      .map((r) => ({ id: r.id, retractedAt: r.retracted_at }));
  }

  // 올린 뒤 거두기(I): 자기 세션 글만. 지우지 않고 retracted_at 만 적는다(이미 거둔 글은 그대로).
  // 거둔 글이 확인 요청이고 그 요청으로 확인 대기 중이면 확인 대기도 푼다
  function retractMessage(room, id, sessionId) {
    requireRoom(room);
    if (!validId(id)) throw new ChatError(400, '메시지 ID가 올바르지 않습니다');
    requireSessionId(sessionId);
    const row = getMessageRow.get(room, id);
    if (!row) throw new ChatError(404, '메시지가 없습니다');
    if (row.session_id !== sessionId) throw new ChatError(403, '자기 세션이 올린 글만 거둘 수 있습니다');
    if (!row.retracted_at) {
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE messages SET retracted_at = ? WHERE room = ? AND id = ?').run(now, room, id);
        if (ASK_RE.test(row.text)) {
          db.prepare(`UPDATE session_rooms SET activity = NULL, activity_note = NULL, activity_at = NULL
            WHERE room = ? AND session_id = ? AND activity = 'blocked' AND activity_at = ?`).run(room, sessionId, row.at);
        }
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      // 고정된 글이면 진행 현황.md 의 고정 목록에서도 빠지게 다시 쓴다
      if (board.pinKindOf(id)) board.scheduleProgress(room);
    }
    return toMessage(getMessageRow.get(room, id));
  }

  // 방 멈춤(J) 상태: { at, messageId } | null
  function roomPaused(room) {
    requireRoom(room);
    const row = db.prepare('SELECT paused_at, paused_msg FROM rooms WHERE name = ?').get(room);
    return row?.paused_at ? { at: row.paused_at, messageId: row.paused_msg } : null;
  }

  function getMessage(room, id) {
    requireRoom(room);
    if (!validId(id)) throw new ChatError(400, '메시지 ID가 올바르지 않습니다');
    const row = getMessageRow.get(room, id);
    if (!row) throw new ChatError(404, '메시지가 없습니다');
    return toMessage(row);
  }

  // 방 목록 + 마지막 글 미리보기(보낸이 · 앞 80자, 줄바꿈은 공백으로). 글이 없으면 셋 다 null
  function listRooms() {
    return db.prepare(`WITH s AS (
        SELECT r.name AS name, COUNT(m.id) AS count, MAX(m.id) AS lastId
        FROM rooms r LEFT JOIN messages m ON m.room = r.name GROUP BY r.name)
      SELECT s.name, s.count, s.lastId, l.from_name AS lastFrom, l.text AS lastText, r.paused_at AS pausedAt, r.paused_msg AS pausedMsg
      FROM s JOIN rooms r ON r.name = s.name LEFT JOIN messages l ON l.id = s.lastId
      ORDER BY s.lastId DESC, s.name`).all().map(({ name, count, lastId, lastFrom, lastText, pausedAt, pausedMsg }) => ({
      name, count, lastId, lastFrom: lastFrom ?? null, lastText: lastId ? previewText(lastText) : null,
      paused: pausedAt ? { at: pausedAt, messageId: pausedMsg } : null,
    }));
  }

  async function createRoom(room) {
    const dir = roomPath(root, room);
    await fs.mkdir(dir, { recursive: true }); // 계획서 등 방 문서는 계속 Drive 폴더에 둔다.
    insertRoom.run(room);
    return { name: room };
  }

  // 방 폴더를 지우지 않고 _ 로 시작하는 이름으로 옮긴다. _ 폴더는 방으로 보지 않으므로(validRoomName)
  // 다음 서버 시작의 이관이 방을 되살리지 않고, 계획서 등 문서는 그대로 남아 이름만 되돌리면 복구된다.
  async function archiveRoomFolder(room) {
    const dir = roomPath(root, room);
    try { await fs.stat(dir); }
    catch (err) { if (err.code === 'ENOENT') return null; throw err; } // 방 폴더가 원래 없었다
    const base = `_삭제됨-${room}-${stamp()}`;
    let name = base;
    // Windows 는 이미 있는 폴더 이름으로 옮기면 EPERM 을 내므로 빈 이름을 먼저 고른다
    while (await fs.stat(path.join(root, name)).then(() => true, () => false)) {
      name = `${base}-${crypto.randomBytes(2).toString('hex')}`;
    }
    try {
      await fs.rename(dir, path.join(root, name));
    } catch (err) {
      throw new ChatError(409, `방 폴더를 옮기지 못했습니다(${err.code}). 폴더의 파일을 닫고 다시 시도하세요`);
    }
    return name;
  }

  async function deleteRoom(room) {
    requireRoom(room);
    board.cancelProgress(room); // 예약된 진행 현황 쓰기가 옮긴 방 폴더를 되살리지 않게
    const archivedAs = await archiveRoomFolder(room);
    let deletedMessages;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM attachments WHERE room = ?').run(room);
      deletedMessages = Number(db.prepare('DELETE FROM messages WHERE room = ?').run(room).changes);
      db.prepare('DELETE FROM session_rooms WHERE room = ?').run(room);
      db.prepare('DELETE FROM rooms WHERE name = ?').run(room);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      // DB 를 못 지웠으면 폴더도 제자리로 돌려 방이 반쯤 지워진 채 남지 않게 한다
      if (archivedAs) await fs.rename(path.join(root, archivedAs), roomPath(root, room)).catch(() => {});
      throw err;
    }
    return { name: room, deletedMessages, archivedAs };
  }

  const sessionRow = db.prepare(`SELECT ${SESSION_COLS} FROM sessions s
    JOIN session_rooms sr ON sr.session_id = s.id
    WHERE sr.room = ? AND s.id = ?`);

  function requireSessionId(id) {
    if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) throw new ChatError(400, '세션 ID가 올바르지 않습니다');
  }

  // online 은 예전 화면 · CLI 호환용(= status 가 offline 이 아님)
  function sessionView(row) {
    const { status, note, activityAt } = sessionStatus(row);
    return {
      id: row.id,
      from: row.from_name,
      model: row.model,
      sessionName: row.session_name,
      joinedAt: row.joined_at,
      lastSeenAt: row.last_seen_at,
      online: status !== 'offline',
      status,
      note,
      activityAt,
      readCursor: row.read_cursor ?? null,
      agentPid: row.agent_pid ?? null,
      hostPid: row.host_pid ?? null,
      hostName: row.host_name ?? null,
      removedAt: isRemoved(row) ? row.removed_at : null,
    };
  }

  // 세션 하나(이 방에 들어온 적 있는). 없으면 null
  function getSession(room, id) {
    requireRoom(room);
    requireSessionId(id);
    const row = sessionRow.get(room, id);
    return row ? sessionView(row) : null;
  }

  // 읽음 위치: 이 세션이 이 방에서 받아 본 마지막 메시지 ID. 앞으로만 간다(옛 글을 다시 읽어도 뒤로 가지 않음)
  function markRead(room, id, cursor) {
    requireRoom(room);
    requireSessionId(id);
    if (!validId(cursor)) throw new ChatError(400, 'cursor 값이 메시지 ID 형식이 아닙니다');
    const now = new Date().toISOString();
    const result = db.prepare(`UPDATE session_rooms SET last_seen_at = ?,
      read_cursor = CASE WHEN read_cursor IS NULL OR read_cursor < ? THEN ? ELSE read_cursor END
      WHERE room = ? AND session_id = ? AND left_at IS NULL`).run(now, cursor, cursor, room, id);
    if (!result.changes) throw new ChatError(404, '활성 세션이 없습니다');
    return sessionView(sessionRow.get(room, id));
  }

  // 방의 리더: 가장 최근의 유효한 선언. "리더:" · "리더 대행:" 은 쓴 세션, "다음 리더: X" 는 X(표시 이름 · 세션명).
  // 선언 뒤에 같은 세션이 "철회" 를 썼으면 그 선언은 무효(4.1절 — 동시 선언 때 늦은 쪽이 철회). 없으면 null
  function roomLeader(room) {
    requireRoom(room);
    // 거둔 글의 선언 · 철회는 없던 것으로 본다
    const rows = db.prepare(`SELECT id, from_name, session_id, text FROM messages
      WHERE room = ? AND retracted_at IS NULL AND (text LIKE '%리더%' OR text LIKE '%철회%') ORDER BY id DESC LIMIT 300`).all(room);
    const withdrawn = new Set();
    const sessionsInRoom = db.prepare(`SELECT ${SESSION_COLS} FROM sessions s
      JOIN session_rooms sr ON sr.session_id = s.id WHERE sr.room = ?`).all(room);
    const byName = (name) =>
      sessionsInRoom.filter((r) => r.from_name === name || r.session_name === name)
        .sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at))[0] ?? null;
    for (const m of rows) {
      const who = m.session_id ?? m.from_name;
      const next = NEXT_LEADER_RE.exec(m.text);
      if (next) {
        const r = byName(next[1]);
        return r ? leaderView(r, m.id) : { sessionId: null, from: next[1], status: 'offline', declaredIn: m.id };
      }
      if (WITHDRAW_RE.test(m.text)) { withdrawn.add(who); continue; }
      if (!LEADER_RE.test(m.text) || withdrawn.has(who)) continue;
      const r = (m.session_id && sessionsInRoom.find((s) => s.id === m.session_id)) || byName(m.from_name);
      return r ? leaderView(r, m.id) : { sessionId: null, from: m.from_name, status: 'offline', declaredIn: m.id };
    }
    return null;
  }
  function leaderView(row, declaredIn) {
    return { sessionId: row.id, from: row.from_name, status: sessionStatus(row).status, declaredIn };
  }

  // agentPid · hostPid · hostName: CLI 가 찾은 창 정보(없으면 null — 옛 CLI · Windows 아님 · 못 찾음). 다시 들어올 때 새로 주면 갱신한다
  function joinSession(room, { model, sessionName, sessionId = null, agentPid = null, hostPid = null, hostName = null } = {}) {
    requireRoom(room);
    let id = sessionId;
    let from;
    const now = new Date().toISOString();
    if (id !== null) {
      requireSessionId(id);
      const existing = db.prepare('SELECT from_name FROM sessions WHERE id = ?').get(id);
      if (!existing) throw new ChatError(404, '세션이 없습니다');
      from = existing.from_name;
    } else {
      if (!SESSION_PART_RE.test(model) || !SESSION_PART_RE.test(sessionName)) {
        throw new ChatError(400, '모델명과 세션명은 각각 1~20자의 글자·숫자·_·-여야 합니다');
      }
      from = `${model}-${sessionName}`;
      if (!validFrom(from)) throw new ChatError(400, '표시 이름이 너무 깁니다');
      id = crypto.randomUUID();
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (sessionId === null) {
        db.prepare('INSERT INTO sessions(id,model,session_name,from_name,created_at,agent_pid,host_pid,host_name) VALUES (?,?,?,?,?,?,?,?)')
          .run(id, model, sessionName, from, now, agentPid, hostPid, hostName);
      } else if (hostPid !== null) {
        db.prepare('UPDATE sessions SET agent_pid = ?, host_pid = ?, host_name = ? WHERE id = ?').run(agentPid, hostPid, hostName, id);
      }
      // 막 들어온 세션은 wait 를 걸기 전까지 읽고 쓰는 중이므로 waiting = 0(작업 중)에서 시작한다
      db.prepare(`INSERT INTO session_rooms(session_id,room,joined_at,last_seen_at,left_at,waiting,waiting_at)
        VALUES (?,?,?,?,NULL,0,?) ON CONFLICT(session_id,room) DO UPDATE SET
        joined_at = excluded.joined_at, last_seen_at = excluded.last_seen_at, left_at = NULL,
        waiting = 0, waiting_at = excluded.waiting_at`)
        .run(id, room, now, now, now);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    return sessionView(sessionRow.get(room, id));
  }

  // waiting: true(wait 가 도는 중) · false(wait 가 끝남) · 생략(옛 CLI — NULL 로 두어 예전처럼 본다)
  // waiting_at 은 값이 바뀔 때만 새로 적는다(대기 · 작업이 언제 시작됐는지)
  function heartbeatSession(room, id, { waiting } = {}) {
    requireRoom(room);
    requireSessionId(id);
    if (waiting !== undefined && typeof waiting !== 'boolean') throw new ChatError(400, 'waiting 은 true · false 여야 합니다');
    const w = waiting === undefined ? null : Number(waiting);
    const now = new Date().toISOString();
    const result = db.prepare(`UPDATE session_rooms SET last_seen_at = ?,
      waiting_at = CASE WHEN waiting IS ? THEN waiting_at ELSE ? END, waiting = ?
      WHERE room = ? AND session_id = ? AND left_at IS NULL`)
      .run(now, w, now, w, room, id);
    if (!result.changes) throw new ChatError(404, '활성 세션이 없습니다');
    return sessionView(sessionRow.get(room, id));
  }

  // 에이전트가 직접 선언: activity = 'working' | 'blocked' | null(해제). 선언은 wait 상태보다 우선하고 자동으로 풀리지 않는다
  function setSessionActivity(room, id, { activity = null, note = null } = {}) {
    requireRoom(room);
    requireSessionId(id);
    if (activity !== null && !ACTIVITIES.has(activity)) {
      throw new ChatError(400, 'activity 는 working · blocked · null 이어야 합니다');
    }
    const text = noteText(note);
    const now = new Date().toISOString();
    const result = db.prepare(`UPDATE session_rooms SET activity = ?, activity_note = ?, activity_at = ?, last_seen_at = ?
      WHERE room = ? AND session_id = ? AND left_at IS NULL`)
      .run(activity, activity === null ? null : text, activity === null ? null : now, now, room, id);
    if (!result.changes) throw new ChatError(404, '활성 세션이 없습니다');
    return sessionView(sessionRow.get(room, id));
  }

  function leaveSession(room, id) {
    requireRoom(room);
    requireSessionId(id);
    const now = new Date().toISOString();
    const result = db.prepare(`UPDATE session_rooms SET left_at = ?, last_seen_at = ?,
      activity = NULL, activity_note = NULL, activity_at = NULL WHERE room = ? AND session_id = ?`)
      .run(now, now, room, id);
    if (!result.changes) throw new ChatError(404, '세션이 없습니다');
    return sessionView(sessionRow.get(room, id));
  }

  // all: 목록에서 지운 세션도 함께(removedAt 이 붙어 있다). 기본은 지운 세션을 뺀다
  function listSessions(room, { all = false } = {}) {
    requireRoom(room);
    return db.prepare(`SELECT ${SESSION_COLS} FROM sessions s
      JOIN session_rooms sr ON sr.session_id = s.id
      WHERE sr.room = ? ORDER BY sr.last_seen_at DESC`).all(room)
      .filter((row) => all || !isRemoved(row)).map(sessionView);
  }

  // 목록에서 지우기: 나감(offline) 세션만. id 를 주면 그 세션과 같은 이름의 나감 세션 모두(화면은 이름마다 한 줄),
  // 주지 않으면 이 방의 나감 세션 모두. 글 · 임무 · 다른 방은 건드리지 않는다. → { removed: [세션 ID…] }
  function removeSessions(room, id = null) {
    requireRoom(room);
    if (id !== null) requireSessionId(id);
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      const rows = db.prepare(`SELECT ${SESSION_COLS} FROM sessions s
        JOIN session_rooms sr ON sr.session_id = s.id WHERE sr.room = ?`).all(room).filter((row) => !isRemoved(row));
      let targets = rows;
      if (id !== null) {
        const target = rows.find((row) => row.id === id);
        if (!target) throw new ChatError(404, '목록에 그 세션이 없습니다');
        if (sessionStatus(target).status !== 'offline') {
          throw new ChatError(409, '나감인 에이전트만 목록에서 지울 수 있습니다');
        }
        targets = rows.filter((row) => row.from_name === target.from_name);
      }
      const offline = targets.filter((row) => sessionStatus(row).status === 'offline');
      const mark = db.prepare('UPDATE session_rooms SET removed_at = ? WHERE room = ? AND session_id = ?');
      // 지운 시각은 마지막 신호보다 늘 뒤(막 leave 한 세션을 같은 밀리초에 지워도 숨겨지게)
      for (const row of offline) {
        const at = now > row.last_seen_at ? now : new Date(Date.parse(row.last_seen_at) + 1).toISOString();
        mark.run(at, room, row.id);
      }
      const removed = offline.map((row) => row.id);
      db.exec('COMMIT');
      return { removed };
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  }

  // 올리기 직전 검사(H): 세션이 basedOn(없으면 read_cursor)까지 보고 쓴 글인데, 그 뒤에 우선 글
  // (사용자 글 · 이 세션의 표시 이름 · 세션명 지목 · @all)이 있으면 올리지 않고 409 + stale 을 돌려준다.
  // 기준이 없으면(한 번도 읽지 않은 세션) 검사하지 않는다. force 면 통과
  function staleFor(room, session, basedOn) {
    const base = basedOn ?? session.read_cursor ?? null;
    if (!base) return [];
    const names = [session.from_name, session.session_name];
    return db.prepare(`SELECT ${MESSAGE_COLS} FROM messages WHERE room = ? AND id > ? AND retracted_at IS NULL ORDER BY id`)
      .all(room, base)
      .filter((r) => r.session_id !== session.id && (r.from_name === '사용자' || isAddressedTo({ text: r.text }, names)))
      .map((r) => toMessage(r));
  }

  function postMessage(room, from, text, { replyTo = null, attachmentIds = [], sessionId = null, basedOn = null, force = false } = {}) {
    requireRoom(room);
    let sender = from;
    if (basedOn !== null && !validId(basedOn)) throw new ChatError(400, 'basedOn 값이 메시지 ID 형식이 아닙니다');
    let session = null;
    if (sessionId !== null) {
      requireSessionId(sessionId);
      session = sessionRow.get(room, sessionId);
      if (!session || session.left_at !== null) throw new ChatError(404, '활성 세션이 없습니다');
      sender = session.from_name;
    }
    // 방 멈춤(J): 사용자가 '그만' 한 뒤 다시 쓰기 전까지 에이전트 글은 받지 않는다(force 로도 못 넘는다)
    const userPost = sessionId === null && String(sender).trim() === USER_NAME;
    if (!userPost) {
      const paused = roomPaused(room);
      if (paused) {
        throw new ChatError(423, '사용자가 대화방을 멈췄습니다. 사용자가 다시 쓸 때까지 올리지 말고 기다리세요', { paused });
      }
    }
    if (session) {
      if (!force) {
        const stale = staleFor(room, session, basedOn);
        if (stale.length) {
          throw new ChatError(409, `읽은 뒤에 먼저 볼 새 글이 ${stale.length}건 있어 올리지 않았습니다. 읽고 다시 쓰거나, 그대로 올리려면 force`, { stale });
        }
      }
    }
    if (!validFrom(sender)) throw new ChatError(400, '보낸이 이름은 1~40자, 한 줄이어야 합니다');
    if (typeof text !== 'string') throw new ChatError(400, '내용이 올바르지 않습니다');
    const body = text.replace(/\r\n/g, '\n').replace(/\s+$/, '');
    if (!Array.isArray(attachmentIds) || attachmentIds.length > 10 ||
        attachmentIds.some((id) => typeof id !== 'string') || new Set(attachmentIds).size !== attachmentIds.length) {
      throw new ChatError(400, '첨부 목록이 올바르지 않습니다');
    }
    if (!body.trim() && !attachmentIds.length) throw new ChatError(400, '내용이 비어 있습니다');
    if (Buffer.byteLength(body) > MAX_TEXT) throw new ChatError(413, `내용이 너무 깁니다(최대 ${MAX_TEXT}바이트)`);
    if (replyTo !== null && (!validId(replyTo) || !getMessageRow.get(room, replyTo))) {
      throw new ChatError(400, '답장 대상 메시지가 없습니다');
    }
    const available = db.prepare('SELECT 1 FROM attachments WHERE id = ? AND room = ? AND message_id IS NULL');
    for (const id of attachmentIds) if (!available.get(id, room)) throw new ChatError(400, '사용할 수 없는 첨부가 있습니다');
    const id = newId(sender);
    const at = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO messages(id,room,from_name,at,text,reply_to,session_id) VALUES (?,?,?,?,?,?,?)')
        .run(id, room, sender.trim(), at, body, replyTo, sessionId);
      if (sessionId !== null) {
        // "확인 대기:" 글이면 확인 대기로, 아니면 확인 대기만 해제한다(선언한 작업 중은 그대로)
        const ask = ASK_RE.exec(body);
        if (ask) {
          db.prepare(`UPDATE session_rooms SET last_seen_at = ?, activity = 'blocked', activity_note = ?, activity_at = ?
            WHERE room = ? AND session_id = ?`).run(at, noteText(ask[2]), at, room, sessionId);
        } else {
          db.prepare(`UPDATE session_rooms SET last_seen_at = ?,
            activity_note = CASE WHEN activity = 'blocked' THEN NULL ELSE activity_note END,
            activity_at = CASE WHEN activity = 'blocked' THEN NULL ELSE activity_at END,
            activity = CASE WHEN activity = 'blocked' THEN NULL ELSE activity END
            WHERE room = ? AND session_id = ?`).run(at, room, sessionId);
        }
      } else if (userPost) {
        // '그만' 한 마디면 방을 멈추고, 그 밖의 사용자 글이면 멈춤을 푼다
        const paused = parseRoomControl(body) === 'pause';
        db.prepare('UPDATE rooms SET paused_at = ?, paused_msg = ? WHERE name = ?')
          .run(paused ? at : null, paused ? id : null, room);
        // 사용자 결정("✅ 적용: <ID>" · "❌ 취소: <ID>" — 화면 [적용] · [취소]): 그 확인 요청을 낸 세션의 확인 대기를 푼다.
        // 사용자 이름 글은 화면에서만 들어오므로(server.mjs 간이 이름 잠금) 에이전트가 스스로 풀 수 없다.
        // 그 뒤에 낸 새 확인 요청(activity_at 이 더 늦음)은 그대로 둔다
        const decision = parseDecision(body);
        const request = decision && getMessageRow.get(room, decision.id);
        if (request?.session_id && ASK_RE.test(request.text)) {
          db.prepare(`UPDATE session_rooms SET activity = NULL, activity_note = NULL, activity_at = NULL
            WHERE room = ? AND session_id = ? AND activity = 'blocked' AND (activity_at IS NULL OR activity_at <= ?)`)
            .run(room, request.session_id, request.at);
        }
      }
      board.autoPin(room, id, body, sender.trim(), at); // 첫 줄 "결정:" · "계약:" 은 고정
      const attach = db.prepare('UPDATE attachments SET message_id = ? WHERE id = ? AND room = ? AND message_id IS NULL');
      for (const attachmentId of attachmentIds) {
        if (attach.run(id, attachmentId, room).changes !== 1) throw new ChatError(409, '첨부가 이미 사용되었습니다');
      }
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    return toMessage(getMessageRow.get(room, id));
  }

  function addAttachment(room, name, type, bytes) {
    requireRoom(room);
    attachmentName(name);
    if (!(bytes instanceof Uint8Array)) throw new ChatError(400, '첨부 데이터가 올바르지 않습니다');
    if (!bytes.byteLength) throw new ChatError(400, '첨부 파일이 비어 있습니다');
    if (bytes.byteLength > MAX_ATTACHMENT) throw new ChatError(413, '첨부 파일은 최대 20MB입니다');
    if (typeof type !== 'string' || !type || type.length > 100 || /[\r\n]/.test(type)) type = 'application/octet-stream';
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO attachments(id,room,name,size,type,bytes,message_id) VALUES (?,?,?,?,?,?,NULL)')
      .run(id, room, name, bytes.byteLength, type, Buffer.from(bytes));
    return { id, name, size: bytes.byteLength, type };
  }

  function readAttachment(id) {
    if (typeof id !== 'string' || id.length > 100) throw new ChatError(400, '첨부 ID가 올바르지 않습니다');
    const row = getAttachment.get(id);
    if (!row) throw new ChatError(404, '첨부가 없습니다');
    return { room: row.room, name: row.name, size: row.size, type: row.type, bytes: Buffer.from(row.bytes) };
  }

  function listParticipants(room) {
    requireRoom(room);
    return db.prepare(`SELECT m.from_name AS "from", m.at, m.id FROM messages m
      JOIN (SELECT from_name, MAX(id) AS id FROM messages WHERE room = ? GROUP BY from_name) latest
      ON m.id = latest.id AND m.from_name = latest.from_name
      WHERE m.room = ? ORDER BY m.id DESC`).all(room, room)
      .map(({ from, at, id }) => ({ from, at, id }));
  }

  function managedView(row) {
    return row && { sessionId: row.session_id, bgId: row.bg_id, bgSessionId: row.bg_session_id,
      model: row.model, name: row.name,
      createdAt: row.created_at, stoppedAt: row.stopped_at };
  }
  function listManagedAgents(room) {
    requireRoom(room);
    return db.prepare('SELECT * FROM managed_agents WHERE room = ? ORDER BY created_at DESC').all(room).map(managedView);
  }
  function getManagedAgent(room, sessionId) {
    requireRoom(room);
    return managedView(db.prepare('SELECT * FROM managed_agents WHERE room = ? AND session_id = ?').get(room, sessionId));
  }
  function addManagedAgent(room, { sessionId, bgId, bgSessionId, model, name }) {
    requireRoom(room);
    const now = new Date().toISOString();
    db.prepare('INSERT INTO managed_agents(session_id,room,bg_id,bg_session_id,model,name,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(sessionId, room, bgId, bgSessionId ?? null, model, name, now);
    return getManagedAgent(room, sessionId);
  }
  function stopManagedAgent(room, sessionId) {
    requireRoom(room);
    db.prepare('UPDATE managed_agents SET stopped_at = ? WHERE room = ? AND session_id = ?')
      .run(new Date().toISOString(), room, sessionId);
    return getManagedAgent(room, sessionId);
  }

  return {
    dbPath, migration, listRooms, createRoom, deleteRoom, readMessages, getMessage, postMessage,
    listRetractions, retractMessage, roomPaused,
    setPin, listPins, listTasks, addTask, updateTask, listSummaries, summaryDue, addSummary, readSummary, brief,
    writeProgress: async (room) => { requireRoom(room); return board.writeProgress(room); },
    addAttachment, readAttachment, listParticipants,
    joinSession, heartbeatSession, setSessionActivity, leaveSession, listSessions, removeSessions, getSession, markRead, roomLeader,
    listManagedAgents, getManagedAgent, addManagedAgent, stopManagedAgent,
    close: () => { board.close(); db.close(); },
  };
}
