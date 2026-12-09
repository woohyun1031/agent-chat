// 방의 구조화된 맥락(에이전트 공유 작업소/맥락-3단계-계약.md): D 결정 · 계약 고정 · C 임무 보드 · 대화 기록 요약 · 진행 현황.md 자동 생성.
// db.mjs 의 openStore 가 같은 DatabaseSync 로 만든다. 요약 · 진행 현황 파일은 방 문서 폴더(공유 폴더)에 쓴다
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ChatError, formatLocal, validId } from './lib.mjs';

// 글 첫 줄이 "결정:" · "계약:" 이면 올라갈 때 고정한다
const AUTO_PIN_RE = /^\s*(결정|계약)\s*[:：]/u;
export const PIN_KINDS = new Set(['결정', '계약', '고정']);
export const TASK_STATUSES = ['doing', 'blocked', 'todo', 'done']; // 목록 정렬 순서이기도 하다
const TITLE_MAX = 120;
const FILES_MAX = 20;
const FILE_MAX = 200;
const DONE_KEEP_MS = 24 * 60 * 60_000; // 기본 목록에 끝난 임무를 남겨 두는 시간
export const SUMMARY_EVERY = 200; // 요약 지점 뒤 글이 이만큼을 넘으면 요약할 때
const SUMMARY_MAX = 256 * 1024;
export const SUMMARY_DIR = '요약';
export const PROGRESS_FILE = '진행 현황.md';
export const PROGRESS_FALLBACK = '진행 현황 (자동).md';
export const AUTO_MARK = '<!-- agent-chat:auto';
const PROGRESS_DELAY_MS = 5000;

/** 글 첫 줄이 자동 고정 대상이면 '결정' | '계약', 아니면 null */
export function autoPinKind(text) {
  return AUTO_PIN_RE.exec(String(text ?? '').split('\n', 1)[0])?.[1] ?? null;
}

// 임무 파일 목록: 문자열 배열 또는 쉼표 구분 문자열. 역슬래시는 / 로, 앞뒤 공백 · 앞의 ./ 는 뗀다
export function normalizeFiles(raw) {
  if (raw == null) return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(',');
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') throw new ChatError(400, 'files 는 경로 문자열 목록이어야 합니다');
    const p = item.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!p) continue;
    if (p.length > FILE_MAX || /[\u0000-\u001f]/.test(p)) throw new ChatError(400, `파일 경로가 올바르지 않습니다: ${p.slice(0, 40)}`);
    if (!out.includes(p)) out.push(p);
  }
  if (out.length > FILES_MAX) throw new ChatError(400, `파일은 임무 하나에 ${FILES_MAX}개까지입니다`);
  return out;
}

// 두 경로가 겹치는가: 같거나, 한쪽이 / 로 끝나는 폴더이고 다른 쪽이 그 아래
export function filesOverlap(a, b) {
  for (const x of a) {
    for (const y of b) {
      if (x === y || (x.endsWith('/') && y.startsWith(x)) || (y.endsWith('/') && x.startsWith(y))) return [x, y];
    }
  }
  return null;
}

function oneLine(raw, key, max, { optional = false } = {}) {
  if (raw == null && optional) return null;
  if (typeof raw !== 'string') throw new ChatError(400, `${key} 는 문자열이어야 합니다`);
  const v = raw.replace(/\s+/g, ' ').trim();
  if (!v) {
    if (optional) return null;
    throw new ChatError(400, `${key} 가 비어 있습니다`);
  }
  if ([...v].length > max) throw new ChatError(400, `${key} 는 ${max}자까지입니다`);
  return v;
}

function taskView(row) {
  return {
    id: row.id,
    title: row.title,
    owner: row.owner ?? null,
    status: row.status,
    files: JSON.parse(row.files || '[]'),
    commit: row.commit_hash ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    doneAt: row.done_at ?? null,
  };
}

function summaryView(row) {
  return { no: row.no, uptoId: row.upto_id, file: row.file, createdBy: row.created_by, createdAt: row.created_at };
}

// 표 칸 안에서 표를 깨지 않게: | 와 줄바꿈을 바꾼다
const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const firstLine = (text, max = 80) => {
  const line = String(text ?? '').split('\n').find((l) => l.trim()) ?? '';
  const chars = [...line.trim()];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
};
const STATUS_TEXT = { waiting: '대기 중', working: '작업 중', blocked: '확인 대기', unresponsive: '응답 없음', offline: '나감' };
const TASK_TEXT = { todo: '할 일', doing: '진행 중', blocked: '막힘', done: '끝남' };

/** 진행 현황.md 본문. snap = { room, leader, sessions, tasks, pins, summaries, at } */
export function renderProgress(snap) {
  const lines = [
    `${AUTO_MARK} — 서버가 임무 보드 · 고정 글로 새로 씁니다. 손으로 고치면 다음 변경 때 덮입니다 -->`,
    `# 진행 현황 — ${snap.room}`,
    '',
    `갱신: ${formatLocal(snap.at)}${snap.leader ? ` · 리더: ${snap.leader.from} (${STATUS_TEXT[snap.leader.status] ?? snap.leader.status})` : ''}`,
    '',
    '## 에이전트',
    '',
  ];
  const online = snap.sessions.filter((s) => s.status !== 'offline');
  if (online.length) {
    lines.push('| 이름 | 상태 | 메모 |', '|---|---|---|');
    for (const s of online) lines.push(`| ${cell(s.from)} | ${STATUS_TEXT[s.status] ?? s.status} | ${cell(s.note ?? '')} |`);
  } else lines.push('(접속한 에이전트 없음)');
  lines.push('', '## 임무', '');
  if (snap.tasks.length) {
    lines.push('| # | 임무 | 담당 | 상태 | 파일 | 커밋 |', '|---|---|---|---|---|---|');
    for (const t of snap.tasks) {
      lines.push(`| ${t.id} | ${cell(t.title)} | ${cell(t.owner ?? '-')} | ${TASK_TEXT[t.status]} | ${cell(t.files.join(', ') || '-')} | ${cell(t.commit ?? '-')} |`);
    }
  } else lines.push('(임무 없음)');
  lines.push('', '## 고정된 결정 · 계약', '');
  if (snap.pins.length) {
    for (const p of snap.pins) {
      lines.push(`- [${p.kind}] ${cell(firstLine(p.message.text, 120))} — ${p.message.from} · ${formatLocal(p.message.at)} (${p.messageId})`);
    }
  } else lines.push('(고정 없음)');
  lines.push('', '## 대화 요약', '');
  if (snap.summaries.length) {
    for (const s of snap.summaries) lines.push(`- ${s.file} — ${s.uptoId} 까지 (${s.createdBy} · ${formatLocal(s.createdAt)})`);
  } else lines.push('(요약 없음)');
  return `${lines.join('\n')}\n`;
}

const dirExists = (dir) => fs.stat(dir).then((s) => s.isDirectory(), () => false);

// 방 폴더(roomDir) 안에만 쓴다. 방 폴더가 없으면(삭제돼 _삭제됨-… 으로 옮겨짐 등) 만들지 않고 false.
// 하위 폴더(요약/)만 재귀 없이 만들므로, 쓰는 도중 방 폴더가 옮겨져도 방 폴더를 되살리지 않는다(ENOENT → false)
async function writeAtomic(roomDir, file, text) {
  if (!(await dirExists(roomDir))) return false;
  const dir = path.dirname(file);
  // 요청마다 다른 임시 파일(같은 파일을 동시에 써도 서로의 임시 파일을 덮지 않게)
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    if (dir !== roomDir) await fs.mkdir(dir).catch((err) => { if (err.code !== 'EEXIST') throw err; });
    await fs.writeFile(tmp, text, 'utf8');
    await fs.rename(tmp, file);
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
  return true;
}

/**
 * db: DatabaseSync(rooms · messages 표가 이미 있음) · root: 방 문서 폴더의 부모 · getMessage(room, id): 메시지 객체
 * snapshot(room): 진행 현황에 쓸 { leader, sessions } — openStore 가 나중에 채운다
 * progressDelayMs: 진행 현황을 모아 쓰는 시간(0 이면 바로 쓰지 않고 writeProgress 를 직접 부른다 — 시험용)
 * 방이 DB 에 아직 있는지는 rooms 표로 본다(삭제 중 예약 쓰기가 방 폴더를 되살리지 않게)
 */
export function createBoard({ db, root, getMessage, snapshot = () => ({ leader: null, sessions: [] }), progressDelayMs = PROGRESS_DELAY_MS }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pins (
      message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      room TEXT NOT NULL REFERENCES rooms(name) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      pinned_at TEXT NOT NULL,
      pinned_by TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pins_room ON pins(room, pinned_at);
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room TEXT NOT NULL REFERENCES rooms(name) ON DELETE CASCADE,
      title TEXT NOT NULL,
      owner TEXT,
      status TEXT NOT NULL DEFAULT 'todo',
      files TEXT NOT NULL DEFAULT '[]',
      commit_hash TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      done_at TEXT
    );
    CREATE INDEX IF NOT EXISTS tasks_room ON tasks(room, status);
    CREATE TABLE IF NOT EXISTS summaries (
      room TEXT NOT NULL REFERENCES rooms(name) ON DELETE CASCADE,
      no INTEGER NOT NULL,
      upto_id TEXT NOT NULL,
      file TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(room, no)
    );
  `);
  const getTaskRow = db.prepare('SELECT * FROM tasks WHERE room = ? AND id = ?');
  const pinOf = db.prepare('SELECT kind FROM pins WHERE message_id = ?');
  const timers = new Map(); // 방 → 진행 현황 쓰기 예약

  // ── D 고정 ──
  // postMessage 의 트랜잭션 안에서 부른다
  function autoPin(room, id, text, by, at) {
    const kind = autoPinKind(text);
    if (!kind) return null;
    db.prepare('INSERT OR IGNORE INTO pins(message_id,room,kind,pinned_at,pinned_by) VALUES (?,?,?,?,?)').run(id, room, kind, at, by);
    scheduleProgress(room);
    return kind;
  }

  function pinKindOf(messageId) {
    return pinOf.get(messageId)?.kind ?? null;
  }

  function setPin(room, messageId, { pinned, by }) {
    if (!validId(messageId)) throw new ChatError(400, '메시지 ID가 올바르지 않습니다');
    if (typeof pinned !== 'boolean') throw new ChatError(400, 'pinned 는 true · false 여야 합니다');
    const message = getMessage(room, messageId); // 없으면 404
    if (pinned && message.retractedAt) throw new ChatError(409, '거둔 글은 고정할 수 없습니다');
    if (pinned) {
      db.prepare('INSERT OR IGNORE INTO pins(message_id,room,kind,pinned_at,pinned_by) VALUES (?,?,?,?,?)')
        .run(messageId, room, autoPinKind(message.text) ?? '고정', new Date().toISOString(), by);
    } else {
      db.prepare('DELETE FROM pins WHERE room = ? AND message_id = ?').run(room, messageId);
    }
    scheduleProgress(room);
    return pinned ? pinView(db.prepare('SELECT * FROM pins WHERE message_id = ?').get(messageId), room) : null;
  }

  function pinView(row, room) {
    return { messageId: row.message_id, kind: row.kind, pinnedAt: row.pinned_at, pinnedBy: row.pinned_by, message: getMessage(room, row.message_id) };
  }

  // 최신 고정 먼저. 거둔 글은 뺀다
  function listPins(room, { limit = 100 } = {}) {
    return db.prepare(`SELECT p.* FROM pins p JOIN messages m ON m.id = p.message_id
      WHERE p.room = ? AND m.retracted_at IS NULL ORDER BY p.pinned_at DESC, p.message_id DESC LIMIT ?`)
      .all(room, limit).map((row) => pinView(row, room));
  }

  // ── C 임무 보드 ──
  function addTask(room, { title, files, owner, by }) {
    const now = new Date().toISOString();
    const t = oneLine(title, 'title', TITLE_MAX);
    const o = oneLine(owner ?? null, 'owner', 40, { optional: true });
    const f = normalizeFiles(files);
    const { lastInsertRowid } = db.prepare(`INSERT INTO tasks(room,title,owner,status,files,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(room, t, o, 'todo', JSON.stringify(f), by, now, now);
    scheduleProgress(room);
    return taskView(getTaskRow.get(room, Number(lastInsertRowid)));
  }

  // 다른 담당의 진행 중 임무 중 파일이 겹치는 것 — 막지는 않고 알린다
  function conflictsFor(room, task) {
    if (task.status !== 'doing' || !task.files.length) return [];
    return db.prepare("SELECT * FROM tasks WHERE room = ? AND status = 'doing' AND id != ?").all(room, task.id)
      .map(taskView)
      .filter((o) => o.owner !== task.owner)
      .map((o) => ({ task: o, files: filesOverlap(task.files, o.files) }))
      .filter((c) => c.files);
  }

  function updateTask(room, id, { status, owner, files, commit, title, by }) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new ChatError(400, '임무 번호가 올바르지 않습니다');
    const row = getTaskRow.get(room, id);
    if (!row) throw new ChatError(404, `임무가 없습니다: ${id}`);
    const next = taskView(row);
    if (status !== undefined) {
      if (!TASK_STATUSES.includes(status)) throw new ChatError(400, 'status 는 todo · doing · blocked · done 이어야 합니다');
      next.status = status;
    }
    if (owner !== undefined) next.owner = oneLine(owner, 'owner', 40, { optional: true });
    else if (status === 'doing' && !next.owner) next.owner = by; // 맡기: 담당이 없으면 맡은 사람이 담당
    if (files !== undefined) next.files = normalizeFiles(files);
    if (title !== undefined) next.title = oneLine(title, 'title', TITLE_MAX);
    if (commit !== undefined) {
      next.commit = oneLine(commit, 'commit', 40, { optional: true });
      if (next.commit && !/^[0-9a-f]{4,40}$/i.test(next.commit)) throw new ChatError(400, 'commit 은 커밋 해시여야 합니다');
    }
    const now = new Date().toISOString();
    const doneAt = next.status === 'done' ? (row.status === 'done' ? row.done_at : now) : null;
    db.prepare(`UPDATE tasks SET title = ?, owner = ?, status = ?, files = ?, commit_hash = ?, updated_at = ?, done_at = ?
      WHERE room = ? AND id = ?`).run(next.title, next.owner, next.status, JSON.stringify(next.files), next.commit, now, doneAt, room, id);
    scheduleProgress(room);
    const task = taskView(getTaskRow.get(room, id));
    return { task, conflicts: conflictsFor(room, task) };
  }

  // 기본: 끝나지 않은 임무 + 하루 안에 끝난 임무. all 이면 전부. 진행 중 → 막힘 → 할 일 → 끝남, 같은 상태는 번호 순
  function listTasks(room, { all = false } = {}) {
    const since = new Date(Date.now() - DONE_KEEP_MS).toISOString();
    const rows = all
      ? db.prepare('SELECT * FROM tasks WHERE room = ?').all(room)
      : db.prepare("SELECT * FROM tasks WHERE room = ? AND (status != 'done' OR done_at > ?)").all(room, since);
    return rows.map(taskView)
      .sort((a, b) => TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status) || a.id - b.id);
  }

  // ── 대화 기록 요약 ──
  function listSummaries(room) {
    return db.prepare('SELECT * FROM summaries WHERE room = ? ORDER BY no').all(room).map(summaryView);
  }

  function latestSummary(room) {
    const row = db.prepare('SELECT * FROM summaries WHERE room = ? ORDER BY no DESC LIMIT 1').get(room);
    return row ? summaryView(row) : null;
  }

  // 마지막 요약 지점 뒤 글이 SUMMARY_EVERY 건을 넘으면 { from, to, count } — to 는 그 뒤 SUMMARY_EVERY 번째 글
  function summaryDue(room) {
    const after = latestSummary(room)?.uptoId ?? '';
    const count = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room = ? AND id > ?').get(room, after).n;
    if (count <= SUMMARY_EVERY) return null;
    const pick = (offset) => db.prepare('SELECT id FROM messages WHERE room = ? AND id > ? ORDER BY id LIMIT 1 OFFSET ?')
      .get(room, after, offset).id;
    return { from: pick(0), to: pick(SUMMARY_EVERY - 1), count };
  }

  // 방마다 요약 올리기를 한 줄로 세운다: 검사 → 파일 → DB 가 끝나야 다음 요청이 직전 요약을 읽는다
  const summaryQueues = new Map();
  function addSummary(room, args) {
    const prev = summaryQueues.get(room) ?? Promise.resolve();
    const run = prev.then(() => addSummaryNow(room, args));
    const tail = run.catch(() => {});
    summaryQueues.set(room, tail);
    tail.then(() => { if (summaryQueues.get(room) === tail) summaryQueues.delete(room); });
    return run;
  }

  async function addSummaryNow(room, { uptoId, text, by }) {
    if (!validId(uptoId)) throw new ChatError(400, 'uptoId 가 메시지 ID 형식이 아닙니다');
    getMessage(room, uptoId); // 없으면 404
    if (typeof text !== 'string' || !text.trim()) throw new ChatError(400, '요약 내용이 비어 있습니다');
    if (Buffer.byteLength(text) > SUMMARY_MAX) throw new ChatError(413, `요약은 ${SUMMARY_MAX / 1024}KB 까지입니다`);
    const prev = latestSummary(room);
    if (prev && uptoId <= prev.uptoId) throw new ChatError(409, `요약 지점은 직전 요약(${prev.uptoId}) 뒤여야 합니다`);
    const after = prev?.uptoId ?? '';
    const range = db.prepare('SELECT MIN(id) AS first, COUNT(*) AS n FROM messages WHERE room = ? AND id > ? AND id <= ?')
      .get(room, after, uptoId);
    const no = (prev?.no ?? 0) + 1;
    const file = `${SUMMARY_DIR}/${no}.md`;
    const now = new Date().toISOString();
    const head = [
      `<!-- agent-chat:summary no=${no} from=${range.first} upto=${uptoId} by=${by} at=${now} -->`,
      `# 대화 요약 ${no} — ${room}`,
      '',
      `범위: ${range.first} ~ ${uptoId} (${range.n}건) · 작성: ${by} · ${formatLocal(now)}`,
      '',
    ].join('\n');
    const wrote = await writeAtomic(path.join(root, room), path.join(root, room, SUMMARY_DIR, `${no}.md`),
      `${head}\n${text.replace(/\r\n/g, '\n').trim()}\n`);
    if (!wrote) throw new ChatError(409, `방 문서 폴더가 없어 요약을 쓸 수 없습니다: ${room}`);
    db.prepare('INSERT INTO summaries(room,no,upto_id,file,created_by,created_at) VALUES (?,?,?,?,?,?)')
      .run(room, no, uptoId, file, by, now);
    scheduleProgress(room);
    return summaryView(db.prepare('SELECT * FROM summaries WHERE room = ? AND no = ?').get(room, no));
  }

  async function readSummary(room, no) {
    if (!Number.isSafeInteger(no) || no <= 0) throw new ChatError(400, '요약 번호가 올바르지 않습니다');
    const row = db.prepare('SELECT * FROM summaries WHERE room = ? AND no = ?').get(room, no);
    if (!row) throw new ChatError(404, `요약이 없습니다: ${no}`);
    try {
      return await fs.readFile(path.join(root, room, SUMMARY_DIR, `${no}.md`));
    } catch {
      throw new ChatError(404, `요약 파일이 없습니다: ${row.file}`);
    }
  }

  // ── 진행 현황.md ──
  // 사람이 쓴 진행 현황.md(첫 줄이 자동 표시가 아님)는 덮지 않고 진행 현황 (자동).md 에 쓴다. 쓴 파일 이름을 돌려준다.
  // 방이 지워졌거나 방 폴더가 없으면 쓰지 않고 null
  const roomAlive = (room) => Boolean(db.prepare('SELECT 1 FROM rooms WHERE name = ?').get(room));
  async function writeProgress(room) {
    if (!roomAlive(room)) return null;
    const dir = path.join(root, room);
    const { leader, sessions } = await snapshot(room);
    const text = renderProgress({
      room, leader, sessions, tasks: listTasks(room), pins: listPins(room, { limit: 30 }), summaries: listSummaries(room),
      at: new Date().toISOString(),
    });
    let name = PROGRESS_FILE;
    try {
      const head = (await fs.readFile(path.join(dir, PROGRESS_FILE), 'utf8')).replace(/^﻿/, '');
      if (!head.startsWith(AUTO_MARK)) name = PROGRESS_FALLBACK;
    } catch (err) {
      if (err.code !== 'ENOENT') name = PROGRESS_FALLBACK; // 동기화 중이라 못 읽으면 덮지 않는다
    }
    if (!roomAlive(room)) return null; // 파일을 읽는 사이 방이 지워졌다
    return (await writeAtomic(dir, path.join(dir, name), text)) ? name : null;
  }

  // 방을 지울 때: 예약된 진행 현황 쓰기를 취소한다
  function cancelProgress(room) {
    clearTimeout(timers.get(room));
    timers.delete(room);
  }

  function scheduleProgress(room) {
    if (!progressDelayMs || timers.has(room)) return;
    const timer = setTimeout(() => {
      timers.delete(room);
      writeProgress(room).catch((err) => console.error(`진행 현황을 쓰지 못했습니다(${room}): ${err.message}`));
    }, progressDelayMs);
    timer.unref?.();
    timers.set(room, timer);
  }

  function close() {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
  }

  return {
    autoPin, pinKindOf, setPin, listPins,
    addTask, updateTask, listTasks,
    listSummaries, latestSummary, summaryDue, addSummary, readSummary,
    writeProgress, scheduleProgress, cancelProgress, close,
  };
}
