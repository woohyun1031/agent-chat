// board.mjs 단위 시험: D 고정 · C 임무 보드 · 요약 · 진행 현황.md (에이전트 공유 작업소/맥락-3단계-계약.md)
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { AUTO_MARK, SUMMARY_EVERY, autoPinKind, createBoard, filesOverlap, normalizeFiles } from '../board.mjs';
import { openStore } from '../db.mjs';
import { ChatError, newId } from '../lib.mjs';

const ROOM = '작업방';

async function fixture(t, opts = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-board-'));
  await fs.mkdir(path.join(dir, ROOM)); // 방 문서 폴더(createRoom 이 만든다)
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE rooms (name TEXT PRIMARY KEY);
    CREATE TABLE messages (id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(name), from_name TEXT NOT NULL,
      at TEXT NOT NULL, text TEXT NOT NULL, retracted_at TEXT);`);
  db.prepare('INSERT INTO rooms(name) VALUES (?)').run(ROOM);
  const getMessage = (room, id) => {
    const r = db.prepare('SELECT * FROM messages WHERE room = ? AND id = ?').get(room, id);
    if (!r) throw new ChatError(404, '메시지가 없습니다');
    return { id: r.id, from: r.from_name, at: r.at, text: r.text, retractedAt: r.retracted_at };
  };
  const board = createBoard({ db, root: dir, getMessage, progressDelayMs: 0, ...opts });
  t.after(async () => {
    board.close();
    db.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  let tick = Date.parse('2026-12-09T00:00:00.000Z');
  const post = (from, text) => {
    const date = new Date(tick += 1000);
    const id = newId(from, date);
    db.prepare('INSERT INTO messages(id,room,from_name,at,text) VALUES (?,?,?,?,?)').run(id, ROOM, from, date.toISOString(), text);
    board.autoPin(ROOM, id, text, from, date.toISOString());
    return id;
  };
  return { dir, db, board, post };
}

test('자동 고정 판정 · 파일 목록 정리 · 겹침', () => {
  assert.equal(autoPinKind('결정: A 안으로'), '결정');
  assert.equal(autoPinKind('  계약： GET /x'), '계약');
  assert.equal(autoPinKind('맡음\n결정: 둘째 줄은 아님'), null);
  assert.equal(autoPinKind('결정했어요'), null);
  assert.deepEqual(normalizeFiles(' a.mjs, .\\pub\\app.js ,a.mjs,'), ['a.mjs', 'pub/app.js']);
  assert.deepEqual(normalizeFiles(['x']), ['x']);
  assert.throws(() => normalizeFiles([1]), /files/);
  assert.deepEqual(filesOverlap(['public/'], ['public/app.js']), ['public/', 'public/app.js']);
  assert.equal(filesOverlap(['db.mjs'], ['server.mjs']), null);
});

test('D 고정: 첫 줄 결정 · 계약은 자동, 손 고정 · 해제, 거둔 글은 목록에서 빠짐', async (t) => {
  const { db, board, post } = await fixture(t);
  const d = post('A', '결정: 리더가 분배한다');
  post('A', '그냥 글');
  const c = post('B', '계약: POST /tasks');
  assert.deepEqual(board.listPins(ROOM).map((p) => [p.messageId, p.kind]), [[c, '계약'], [d, '결정']]);
  assert.equal(board.pinKindOf(d), '결정');
  const plain = post('B', '이것도 중요');
  assert.equal(board.setPin(ROOM, plain, { pinned: true, by: '사용자' }).kind, '고정');
  assert.equal(board.listPins(ROOM)[0].message.text, '이것도 중요');
  assert.equal(board.setPin(ROOM, d, { pinned: false, by: '사용자' }), null);
  assert.equal(board.pinKindOf(d), null);
  db.prepare('UPDATE messages SET retracted_at = ? WHERE id = ?').run(new Date().toISOString(), c);
  assert.deepEqual(board.listPins(ROOM).map((p) => p.messageId), [plain]);
  assert.throws(() => board.setPin(ROOM, c, { pinned: true, by: 'A' }), /거둔 글/);
  assert.throws(() => board.setPin(ROOM, plain, { pinned: 'yes', by: 'A' }), /pinned/);
});

test('C 임무 보드: 추가 · 맡기(담당 자동) · 파일 겹침 알림 · 끝내기와 커밋 · 정렬', async (t) => {
  const { board } = await fixture(t);
  const a = board.addTask(ROOM, { title: 'I 거두기', files: 'db.mjs, server.mjs', by: '리더' });
  assert.deepEqual([a.id, a.status, a.owner, a.files], [1, 'todo', null, ['db.mjs', 'server.mjs']]);
  const b = board.addTask(ROOM, { title: '화면', files: ['public/'], owner: 'Opus55-b', by: '리더' });
  const c = board.addTask(ROOM, { title: '띠', files: ['public/style.css', 'server.mjs'], by: '리더' });
  let r = board.updateTask(ROOM, a.id, { status: 'doing', by: 'Opus55-a' });
  assert.equal(r.task.owner, 'Opus55-a');
  assert.deepEqual(r.conflicts, []);
  board.updateTask(ROOM, b.id, { status: 'doing', by: 'Opus55-b' });
  r = board.updateTask(ROOM, c.id, { status: 'doing', by: 'Opus55-c' });
  assert.deepEqual(r.conflicts.map((x) => [x.task.id, x.files]).sort(), [[a.id, ['server.mjs', 'server.mjs']], [b.id, ['public/style.css', 'public/']]]);
  // 같은 담당끼리는 겹쳐도 알리지 않는다
  r = board.updateTask(ROOM, c.id, { owner: 'Opus55-a', by: '리더' });
  assert.deepEqual(r.conflicts.map((x) => x.task.id), [b.id]);
  r = board.updateTask(ROOM, a.id, { status: 'done', commit: 'abc1234', by: 'Opus55-a' });
  assert.equal(r.task.commit, 'abc1234');
  assert.ok(r.task.doneAt);
  board.updateTask(ROOM, b.id, { status: 'blocked', by: 'Opus55-b' });
  assert.deepEqual(board.listTasks(ROOM).map((x) => [x.id, x.status]), [[c.id, 'doing'], [b.id, 'blocked'], [a.id, 'done']]);
  assert.throws(() => board.updateTask(ROOM, a.id, { status: 'finished', by: 'x' }), /status/);
  assert.throws(() => board.updateTask(ROOM, a.id, { commit: 'not a hash!', by: 'x' }), /커밋 해시/);
  assert.throws(() => board.updateTask(ROOM, 99, { status: 'done', by: 'x' }), /임무가 없습니다/);
  assert.throws(() => board.addTask(ROOM, { title: '  ', by: 'x' }), /title/);
});

test('요약: 200건을 넘으면 요약할 때, 요약/<번호>.md 를 쓰고 지점은 앞으로만', async (t) => {
  const { dir, board, post } = await fixture(t);
  const ids = [];
  for (let i = 0; i < SUMMARY_EVERY; i++) ids.push(post('A', `글 ${i}`));
  assert.equal(board.summaryDue(ROOM), null);
  ids.push(post('A', '201번째'));
  assert.deepEqual(board.summaryDue(ROOM), { from: ids[0], to: ids[SUMMARY_EVERY - 1], count: SUMMARY_EVERY + 1 });
  const s = await board.addSummary(ROOM, { uptoId: ids[SUMMARY_EVERY - 1], text: '## 결정\n- 리더 분배', by: 'Opus55-a' });
  assert.deepEqual([s.no, s.file, s.uptoId], [1, '요약/1.md', ids[SUMMARY_EVERY - 1]]);
  const file = await fs.readFile(path.join(dir, ROOM, '요약', '1.md'), 'utf8');
  assert.match(file, new RegExp(`^<!-- agent-chat:summary no=1 from=${ids[0]} upto=${ids[SUMMARY_EVERY - 1]} `));
  assert.match(file, /범위: .* \(200건\)/);
  assert.match(file, /## 결정\n- 리더 분배\n$/);
  assert.equal((await board.readSummary(ROOM, 1)).toString('utf8'), file);
  assert.equal(board.summaryDue(ROOM), null);
  assert.equal(board.latestSummary(ROOM).no, 1);
  await assert.rejects(board.addSummary(ROOM, { uptoId: ids[5], text: 'x', by: 'A' }), /직전 요약/);
  await assert.rejects(board.addSummary(ROOM, { uptoId: ids.at(-1), text: '  ', by: 'A' }), /비어/);
  await assert.rejects(board.readSummary(ROOM, 2), /요약이 없습니다/);
});

test('진행 현황.md: 자동 표시가 있거나 없으면 그 파일에, 사람이 쓴 파일이면 (자동) 파일에 쓴다', async (t) => {
  const snapshot = () => ({
    leader: { from: 'Opus55-a', status: 'waiting' },
    sessions: [{ from: 'Opus55-a', status: 'waiting', note: null }, { from: 'GPT6-x', status: 'offline', note: null }],
  });
  const { dir, board, post } = await fixture(t, { snapshot });
  post('A', '결정: 표 | 칸');
  board.addTask(ROOM, { title: 'I 거두기', files: ['db.mjs'], by: '리더' });
  assert.equal(await board.writeProgress(ROOM), '진행 현황.md');
  let text = await fs.readFile(path.join(dir, ROOM, '진행 현황.md'), 'utf8');
  assert.ok(text.startsWith(AUTO_MARK));
  assert.match(text, /리더: Opus55-a \(대기 중\)/);
  assert.match(text, /\| Opus55-a \| 대기 중 \|/);
  assert.doesNotMatch(text, /GPT6-x/);
  assert.match(text, /\| 1 \| I 거두기 \| - \| 할 일 \| db\.mjs \| - \|/);
  assert.match(text, /- \[결정\] 결정: 표 \\\| 칸 — A ·/);
  // 다시 쓰면 같은 파일을 덮는다
  assert.equal(await board.writeProgress(ROOM), '진행 현황.md');
  // 사람이 쓴 파일이면 덮지 않는다
  await fs.writeFile(path.join(dir, ROOM, '진행 현황.md'), '# 손으로 쓴 현황\n');
  assert.equal(await board.writeProgress(ROOM), '진행 현황 (자동).md');
  assert.equal(await fs.readFile(path.join(dir, ROOM, '진행 현황.md'), 'utf8'), '# 손으로 쓴 현황\n');
  text = await fs.readFile(path.join(dir, ROOM, '진행 현황 (자동).md'), 'utf8');
  assert.ok(text.startsWith(AUTO_MARK));
});

test('진행 현황 모아 쓰기: 변경이 여러 번이어도 지정 시간 뒤 한 번', async (t) => {
  let calls = 0;
  const snapshot = () => { calls++; return { leader: null, sessions: [] }; };
  const { dir, board } = await fixture(t, { snapshot, progressDelayMs: 50 });
  board.addTask(ROOM, { title: '하나', by: 'x' });
  board.addTask(ROOM, { title: '둘', by: 'x' });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(calls, 1);
  assert.match(await fs.readFile(path.join(dir, ROOM, '진행 현황.md'), 'utf8'), /\| 2 \| 둘 \|/);
});

test('방 폴더가 없으면 진행 현황 · 요약을 쓰지 않고 폴더를 만들지 않는다', async (t) => {
  const { dir, board, post } = await fixture(t);
  const id = post('A', '글');
  await fs.rm(path.join(dir, ROOM), { recursive: true });
  assert.equal(await board.writeProgress(ROOM), null);
  await assert.rejects(board.addSummary(ROOM, { uptoId: id, text: '요약', by: 'A' }), /방 문서 폴더가 없어/);
  assert.equal(await fs.stat(path.join(dir, ROOM)).then(() => true, () => false), false);
});

test('방 삭제: 예약된 진행 현황 쓰기를 취소해 옮긴 방 폴더를 되살리지 않는다(db.mjs deleteRoom)', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-board-del-'));
  const root = path.join(dir, 'shared');
  await fs.mkdir(root);
  const store = await openStore({ root, dbPath: path.join(dir, 'chat.db'), progressDelayMs: 50 });
  t.after(async () => {
    store.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await store.createRoom(ROOM);
  store.addTask(ROOM, { title: '지우기 직전 임무' }); // 50ms 뒤 진행 현황 쓰기 예약
  const { archivedAs } = await store.deleteRoom(ROOM);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await fs.stat(path.join(root, ROOM)).then(() => true, () => false), false);
  assert.deepEqual(await fs.readdir(path.join(root, archivedAs)), []);
  // 예약 없이 직접 불러도 지운 방이면 쓰지 않는다
  await assert.rejects(store.writeProgress(ROOM), /방이 없습니다/);
});

test('요약 동시 요청: 방마다 한 줄로 처리해 번호 · 파일 · DB 가 엇갈리지 않는다', async (t) => {
  const { dir, board, post } = await fixture(t);
  const ids = [];
  for (let i = 0; i < 20; i++) ids.push(post('A', `글 ${i}`));
  // 다른 지점 둘: 부른 순서대로 1 · 2번
  const [s1, s2] = await Promise.all([
    board.addSummary(ROOM, { uptoId: ids[5], text: '앞 요약', by: 'A' }),
    board.addSummary(ROOM, { uptoId: ids[10], text: '뒤 요약', by: 'B' }),
  ]);
  assert.deepEqual([s1.no, s1.uptoId, s2.no, s2.uptoId], [1, ids[5], 2, ids[10]]);
  assert.match(await fs.readFile(path.join(dir, ROOM, '요약', '1.md'), 'utf8'), new RegExp(`upto=${ids[5]} by=A [\\s\\S]*앞 요약\\n$`));
  assert.match(await fs.readFile(path.join(dir, ROOM, '요약', '2.md'), 'utf8'), new RegExp(`upto=${ids[10]} by=B [\\s\\S]*뒤 요약\\n$`));
  // 같은 지점 둘: 하나만 3번이 되고 다른 하나는 직전 요약 뒤가 아니라 거절
  const results = await Promise.allSettled([
    board.addSummary(ROOM, { uptoId: ids[15], text: '가', by: 'A' }),
    board.addSummary(ROOM, { uptoId: ids[15], text: '나', by: 'B' }),
  ]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.match(results[1].reason.message, /직전 요약/);
  assert.deepEqual(board.listSummaries(ROOM).map((s) => [s.no, s.createdBy]), [[1, 'A'], [2, 'B'], [3, 'A']]);
  assert.match(await fs.readFile(path.join(dir, ROOM, '요약', '3.md'), 'utf8'), /\n가\n$/);
  // 임시 파일이 남지 않는다
  assert.deepEqual((await fs.readdir(path.join(dir, ROOM, '요약'))).sort(), ['1.md', '2.md', '3.md']);
});

test('고정된 글을 거두면 진행 현황.md 를 다시 써 고정 목록에서 뺀다(db.mjs retractMessage)', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-board-retract-'));
  const root = path.join(dir, 'shared');
  await fs.mkdir(root);
  const store = await openStore({ root, dbPath: path.join(dir, 'chat.db'), progressDelayMs: 50 });
  t.after(async () => {
    store.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await store.createRoom(ROOM);
  const a = store.joinSession(ROOM, { model: 'Opus55', sessionName: 'aaa' });
  const msg = store.postMessage(ROOM, '', '결정: 거둘 결정', { sessionId: a.id });
  const file = path.join(root, ROOM, '진행 현황.md');
  const settle = () => new Promise((r) => setTimeout(r, 200));
  await settle();
  assert.match(await fs.readFile(file, 'utf8'), /\[결정\] 결정: 거둘 결정/);
  store.retractMessage(ROOM, msg.id, a.id);
  await settle();
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /거둘 결정/);
  assert.match(await fs.readFile(file, 'utf8'), /## 고정된 결정 · 계약\n\n\(고정 없음\)/);
});
