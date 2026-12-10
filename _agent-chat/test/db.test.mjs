import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../db.mjs';

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-db-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'shared');
  const chat = path.join(root, 'semi-dispatch-120', 'chat');
  const dbPath = path.join(dir, 'local', 'chat.db');
  await fs.mkdir(chat, { recursive: true });
  const id = '20261208T010000000Z-User-aaaa';
  await fs.writeFile(path.join(chat, `${id}.md`), '---\nfrom: User\nat: 2026-12-08T01:00:00.000Z\n---\nlegacy message\n');
  return { root, dbPath, id };
}

test('기존 md를 보존하며 로컬 DB로 이관하고 재시작 시 중복하지 않는다', async (t) => {
  const { root, dbPath, id } = await fixture(t);
  let store = await openStore({ root, dbPath });
  assert.equal(store.migration.messages, 1);
  assert.deepEqual(store.listRooms(), [
    { name: 'semi-dispatch-120', count: 1, lastId: id, lastFrom: 'User', lastText: 'legacy message', paused: null },
  ]);
  assert.equal(store.readMessages('semi-dispatch-120')[0].text, 'legacy message');
  store.close();
  store = await openStore({ root, dbPath });
  assert.equal(store.migration.messages, 0);
  assert.equal(store.readMessages('semi-dispatch-120').length, 1);
  assert.equal((await fs.readdir(path.join(root, 'semi-dispatch-120', 'chat'))).length, 1);
  store.close();
});

test('메시지·답장·첨부를 DB에 저장하고 방 문서 폴더를 유지한다', async (t) => {
  const { root, dbPath, id } = await fixture(t);
  const store = await openStore({ root, dbPath });
  await store.createRoom('new-room');
  assert.equal((await fs.stat(path.join(root, 'new-room'))).isDirectory(), true);
  const attachment = store.addAttachment('semi-dispatch-120', 'note.txt', 'text/plain', Buffer.from('hello'));
  const message = store.postMessage('semi-dispatch-120', 'Codex-120', 'reply', {
    replyTo: id, attachmentIds: [attachment.id],
  });
  assert.equal(message.replyTo, id);
  assert.deepEqual(message.attachments, [attachment]);
  assert.equal(store.readAttachment(attachment.id).bytes.toString(), 'hello');
  assert.deepEqual(store.readMessages('semi-dispatch-120', { since: id }).map((m) => m.id), [message.id]);
  assert.equal(store.listParticipants('semi-dispatch-120')[0].from, 'Codex-120');
  assert.throws(() => store.postMessage('new-room', 'User', 'wrong room', { attachmentIds: [attachment.id] }), /첨부/);
  store.close();
  const reopened = await openStore({ root, dbPath });
  assert.equal(reopened.readMessages('semi-dispatch-120', { last: 1 })[0].id, message.id);
  reopened.close();
});

test('방 목록은 마지막 글의 보낸이와 앞 80자를 미리보기로 준다', async (t) => {
  const { root, dbPath } = await fixture(t);
  const store = await openStore({ root, dbPath });
  await store.createRoom('빈 방');
  store.postMessage('semi-dispatch-120', 'Codex-120', `첫 줄
둘째   줄 ${'가'.repeat(100)}`);
  const rooms = Object.fromEntries(store.listRooms().map((r) => [r.name, r]));
  assert.equal(rooms['semi-dispatch-120'].lastFrom, 'Codex-120');
  assert.equal(rooms['semi-dispatch-120'].lastText, `첫 줄 둘째 줄 ${'가'.repeat(71)}…`);
  assert.deepEqual(rooms['빈 방'], { name: '빈 방', count: 0, lastId: null, lastFrom: null, lastText: null, paused: null });
  // 첨부만 있는 글은 빈 문자열
  const att = store.addAttachment('semi-dispatch-120', 'a.png', 'image/png', Buffer.from('x'));
  store.postMessage('semi-dispatch-120', 'User', '', { attachmentIds: [att.id] });
  assert.equal(store.listRooms().find((r) => r.name === 'semi-dispatch-120').lastText, '');
  store.close();
});

test('같은 화면 이름도 고유 세션으로 구분하고 입·퇴장과 만료를 표시한다', async (t) => {
  const { root, dbPath, id } = await fixture(t);
  const store = await openStore({ root, dbPath });
  await store.createRoom('other-room');
  const first = store.joinSession('semi-dispatch-120', { model: 'Codex', sessionName: '120' });
  const second = store.joinSession('semi-dispatch-120', { model: 'Codex', sessionName: '120' });
  assert.notEqual(first.id, second.id);
  assert.equal(first.from, second.from);
  assert.equal(store.listSessions('semi-dispatch-120').filter((s) => s.online).length, 2);
  assert.equal(store.getMessage('semi-dispatch-120', id).sessionId, null);

  const message = store.postMessage('semi-dispatch-120', '다른 표시 이름', '세션 글', { sessionId: first.id, replyTo: id });
  assert.equal(message.from, 'Codex-120');
  assert.equal(message.sessionId, first.id);
  assert.equal(store.getMessage('semi-dispatch-120', message.id).replyTo, id);
  assert.equal(store.joinSession('other-room', { sessionId: first.id }).id, first.id);

  // 들어온 뒤 wait 를 안 걸었으면 10분까지는 작업 중(접속)으로 보고, 그 뒤에 나감으로 본다
  const sql = new DatabaseSync(dbPath);
  sql.prepare('UPDATE session_rooms SET last_seen_at = ? WHERE session_id = ? AND room = ?')
    .run(new Date(Date.now() - 11 * 60_000).toISOString(), first.id, 'semi-dispatch-120');
  sql.close();
  assert.equal(store.listSessions('semi-dispatch-120').find((s) => s.id === first.id).online, false);
  assert.equal(store.heartbeatSession('semi-dispatch-120', first.id).online, true);
  assert.equal(store.leaveSession('semi-dispatch-120', first.id).online, false);
  assert.throws(() => store.heartbeatSession('semi-dispatch-120', first.id), /활성 세션/);
  assert.equal(store.listSessions('other-room')[0].online, true);
  store.close();
});

test('상태: wait 중 대기 · 끝나면 작업 중 · 선언 우선 · 확인 대기 글 자동 · 10분 뒤 나감', async (t) => {
  const { root, dbPath } = await fixture(t);
  const store = await openStore({ root, dbPath });
  const room = 'semi-dispatch-120';
  const s = store.joinSession(room, { model: 'Opus55', sessionName: 'state' });
  assert.equal(s.status, 'working'); // 들어온 직후는 읽고 쓰는 중
  assert.equal(s.online, true);

  let v = store.heartbeatSession(room, s.id, { waiting: true });
  assert.equal(v.status, 'waiting');
  assert.ok(v.activityAt);
  const waitingSince = v.activityAt;
  assert.equal(store.heartbeatSession(room, s.id, { waiting: true }).activityAt, waitingSince); // 값이 같으면 시각 유지
  v = store.heartbeatSession(room, s.id, { waiting: false });
  assert.equal(v.status, 'working');
  assert.equal(v.note, null);

  v = store.setSessionActivity(room, s.id, { activity: 'working', note: `  app.js\n수정 ${'x'.repeat(60)}` });
  assert.equal(v.status, 'working');
  assert.equal([...v.note].length, 40);
  assert.match(v.note, /^app\.js 수정 x+$/);
  assert.equal(store.heartbeatSession(room, s.id, { waiting: true }).status, 'working'); // 선언이 wait 보다 우선

  // "확인 대기:" 가 끝줄에 있어도 확인 대기, 다음 일반 글에서 해제(선언했던 작업 중도 함께 풀림)
  store.postMessage(room, '', '맡음: 3-A\n확인 대기: 코드 수정 — 세션 창에 진행 필요', { sessionId: s.id });
  v = store.listSessions(room)[0];
  assert.equal(v.status, 'blocked');
  assert.equal(v.note, '코드 수정 — 세션 창에 진행 필요');
  store.postMessage(room, '', '(확인 대기： 전각 콜론)', { sessionId: s.id });
  assert.equal(store.listSessions(room)[0].note, '전각 콜론)');
  store.postMessage(room, '', '진행합니다', { sessionId: s.id });
  assert.equal(store.listSessions(room)[0].status, 'waiting');
  store.postMessage(room, '', '재확인 대기: 단어 중간이면 아님', { sessionId: s.id });
  assert.equal(store.listSessions(room)[0].status, 'waiting');
  store.postMessage(room, '사용자', '확인 대기: 사용자 글은 세션 상태와 무관');
  assert.equal(store.listSessions(room)[0].status, 'waiting');

  // 선언한 작업 중은 일반 글로 풀리지 않고, --idle(null)로만 풀린다
  store.setSessionActivity(room, s.id, { activity: 'working', note: '긴 작업' });
  store.postMessage(room, '', '중간 보고', { sessionId: s.id });
  assert.equal(store.listSessions(room)[0].note, '긴 작업');
  v = store.setSessionActivity(room, s.id, { activity: null, note: '무시됨' });
  assert.equal(v.status, 'waiting');
  assert.equal(v.note, null);
  assert.throws(() => store.setSessionActivity(room, s.id, { activity: 'sleeping' }), /activity/);
  assert.throws(() => store.setSessionActivity(room, s.id, { activity: 'working', note: 3 }), /note/);
  assert.throws(() => store.heartbeatSession(room, s.id, { waiting: 'yes' }), /waiting/);

  // 시간 경과: wait 없이 2분까지 작업 중 · 10분까지 응답 없음, 선언도 10분 넘게 신호가 없으면 나감
  const sql = new DatabaseSync(dbPath);
  const agoMs = (ms) => sql.prepare('UPDATE session_rooms SET last_seen_at = ? WHERE session_id = ?')
    .run(new Date(Date.now() - ms).toISOString(), s.id);
  // wait 가 신호 없이 죽으면(waiting 1 · 60초 넘음) 마지막 신호부터 2분은 작업 중, 10분까지 응답 없음
  agoMs(90_000);
  assert.equal(store.listSessions(room)[0].status, 'working');
  agoMs(3 * 60_000);
  v = store.listSessions(room)[0];
  assert.equal(v.status, 'unresponsive');
  assert.equal(v.online, true);
  assert.ok(v.activityAt);
  // wait 가 끝났다고 알린 뒤(waiting 0) 다시 걸지 않아도 같다
  store.heartbeatSession(room, s.id, { waiting: false });
  agoMs(60_000);
  assert.equal(store.listSessions(room)[0].status, 'working');
  agoMs(5 * 60_000);
  assert.equal(store.listSessions(room)[0].status, 'unresponsive');
  agoMs(11 * 60_000);
  assert.equal(store.listSessions(room)[0].status, 'offline');
  store.setSessionActivity(room, s.id, { activity: 'working', note: '긴 작업' });
  agoMs(11 * 60_000);
  v = store.listSessions(room)[0];
  assert.equal(v.status, 'offline');
  assert.equal(v.online, false);
  assert.equal(v.activityAt, null);
  sql.close();
  assert.equal(store.heartbeatSession(room, s.id, { waiting: true }).note, '긴 작업'); // 살아나면 선언 복귀

  // 옛 CLI heartbeat(waiting 없음)는 예전처럼 60초 안이면 대기 중
  store.setSessionActivity(room, s.id, { activity: null });
  assert.equal(store.heartbeatSession(room, s.id).status, 'waiting');

  // leave 하면 선언도 해제
  store.setSessionActivity(room, s.id, { activity: 'blocked', note: '커밋' });
  assert.equal(store.leaveSession(room, s.id).status, 'offline');
  assert.equal(store.joinSession(room, { sessionId: s.id }).note, null);
  assert.throws(() => store.setSessionActivity(room, crypto.randomUUID(), { activity: null }), /활성 세션/);
  store.close();
});

test('구형 session_rooms 에 상태 열을 추가하고 옛 행은 60초 기준 대기 중으로 본다', async (t) => {
  const { root, dbPath } = await fixture(t);
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const old = new DatabaseSync(dbPath);
  old.exec(`CREATE TABLE rooms(name TEXT PRIMARY KEY);
    CREATE TABLE sessions(id TEXT PRIMARY KEY, model TEXT NOT NULL, session_name TEXT NOT NULL,
      from_name TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE session_rooms(session_id TEXT NOT NULL, room TEXT NOT NULL, joined_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL, left_at TEXT, PRIMARY KEY(session_id, room));`);
  old.prepare("INSERT INTO rooms VALUES ('semi-dispatch-120')").run();
  old.prepare("INSERT INTO sessions VALUES (?, 'Old', 'one', 'Old-one', ?)").run(id, now);
  old.prepare("INSERT INTO session_rooms VALUES (?, 'semi-dispatch-120', ?, ?, NULL)").run(id, now, now);
  old.close();
  const store = await openStore({ root, dbPath });
  const [session] = store.listSessions('semi-dispatch-120');
  assert.equal(session.status, 'waiting');
  assert.equal(session.online, true);
  assert.equal(store.setSessionActivity('semi-dispatch-120', id, { activity: 'working', note: '이관 뒤 선언' }).note, '이관 뒤 선언');
  store.close();
});

test('구형 DB에 세션 열을 추가하면서 기존 메시지를 보존한다', async (t) => {
  const { root, dbPath, id } = await fixture(t);
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const old = new DatabaseSync(dbPath);
  old.exec(`CREATE TABLE rooms(name TEXT PRIMARY KEY);
    CREATE TABLE messages(id TEXT PRIMARY KEY, room TEXT NOT NULL, from_name TEXT NOT NULL,
      at TEXT NOT NULL, text TEXT NOT NULL, reply_to TEXT);`);
  old.close();
  const store = await openStore({ root, dbPath });
  assert.equal(store.getMessage('semi-dispatch-120', id).text, 'legacy message');
  assert.equal(store.getMessage('semi-dispatch-120', id).sessionId, null);
  store.close();
});

test('방을 지우면 메시지·첨부·접속 기록을 지우고 방 폴더는 _삭제됨-… 으로 보관한다', async (t) => {
  const { root, dbPath, id } = await fixture(t);
  let store = await openStore({ root, dbPath });
  await store.createRoom('other-room');
  await fs.writeFile(path.join(root, 'semi-dispatch-120', '계획서.md'), 'plan');
  const session = store.joinSession('semi-dispatch-120', { model: 'Opus55', sessionName: 'test' });
  store.joinSession('other-room', { sessionId: session.id });
  const attachment = store.addAttachment('semi-dispatch-120', 'note.txt', 'text/plain', Buffer.from('hello'));
  store.postMessage('semi-dispatch-120', 'x', 'reply', { replyTo: id, attachmentIds: [attachment.id], sessionId: session.id });
  const kept = store.postMessage('other-room', 'x', 'keep', { sessionId: session.id });

  const result = await store.deleteRoom('semi-dispatch-120');
  assert.equal(result.name, 'semi-dispatch-120');
  assert.equal(result.deletedMessages, 2);
  assert.match(result.archivedAs, /^_삭제됨-semi-dispatch-120-\d{8}T\d{9}Z$/);
  await assert.rejects(fs.stat(path.join(root, 'semi-dispatch-120')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(root, result.archivedAs, '계획서.md'), 'utf8'), 'plan');
  assert.equal((await fs.readdir(path.join(root, result.archivedAs, 'chat'))).length, 1); // 옛 md 도 보관된다

  assert.deepEqual(store.listRooms().map((r) => r.name), ['other-room']);
  assert.throws(() => store.readMessages('semi-dispatch-120'), /방이 없습니다/);
  assert.throws(() => store.readAttachment(attachment.id), /첨부가 없습니다/);
  await assert.rejects(store.deleteRoom('semi-dispatch-120'), /방이 없습니다/);
  // 다른 방과 같은 세션의 다른 방 접속은 그대로다
  assert.equal(store.readMessages('other-room')[0].id, kept.id);
  assert.equal(store.listSessions('other-room')[0].online, true);
  store.close();

  // 다시 켜도 _ 폴더는 이관하지 않으므로 방이 되살아나지 않는다
  store = await openStore({ root, dbPath });
  assert.deepEqual(store.listRooms().map((r) => r.name), ['other-room']);
  store.close();
});

test('방 폴더가 없는 방도 지우고, 같은 이름으로 다시 만들 수 있다', async (t) => {
  const { root, dbPath } = await fixture(t);
  const store = await openStore({ root, dbPath });
  await store.createRoom('temp-room');
  await fs.rm(path.join(root, 'temp-room'), { recursive: true });
  assert.deepEqual(await store.deleteRoom('temp-room'), { name: 'temp-room', deletedMessages: 0, archivedAs: null });
  await store.createRoom('temp-room');
  assert.equal(store.readMessages('temp-room').length, 0);
  await assert.rejects(store.deleteRoom('_hidden'), /방 이름이 올바르지 않습니다/);
  store.close();
});

test('목록에서 지우기: 나감만 · 같은 이름 묶음 · 글 · 임무 · 다른 방은 그대로 · 다시 신호가 오면 다시 보인다', async (t) => {
  const { root, dbPath } = await fixture(t);
  const store = await openStore({ root, dbPath });
  const room = 'semi-dispatch-120';
  await store.createRoom('other-room');
  const old1 = store.joinSession(room, { model: 'Opus55', sessionName: 'old' });
  const old2 = store.joinSession(room, { model: 'Opus55', sessionName: 'old' }); // 같은 이름으로 다시 참여
  const silent = store.joinSession(room, { model: 'Opus55', sessionName: 'silent' });
  const live = store.joinSession(room, { model: 'Opus55', sessionName: 'live' });
  const gone = store.joinSession(room, { model: 'GPT6', sessionName: 'gone' });
  store.joinSession('other-room', { sessionId: old1.id });
  const msg = store.postMessage(room, '', '남길 글', { sessionId: old1.id });
  store.addTask(room, { sessionId: old1.id, title: '남길 임무', owner: old1.from });
  store.heartbeatSession(room, live.id, { waiting: true });
  store.leaveSession(room, gone.id); // 스스로 나감

  const sql = new DatabaseSync(dbPath);
  const agoMs = (id, ms, r = room) => sql.prepare('UPDATE session_rooms SET last_seen_at = ? WHERE session_id = ? AND room = ?')
    .run(new Date(Date.now() - ms).toISOString(), id, r);
  agoMs(old1.id, 30 * 60_000);
  agoMs(old2.id, 20 * 60_000);
  agoMs(old1.id, 30 * 60_000, 'other-room');
  agoMs(silent.id, 5 * 60_000); // 응답 없음(2~10분)
  agoMs(gone.id, 60_000); // 1분 전에 나감
  const status = (id) => store.listSessions(room, { all: true }).find((s) => s.id === id);
  assert.equal(status(old1.id).status, 'offline');
  assert.equal(status(silent.id).status, 'unresponsive');

  // 나감이 아니면 거절(응답 없음 · 대기 중), 없는 세션은 404
  assert.throws(() => store.removeSessions(room, silent.id), (e) => e.status === 409);
  assert.throws(() => store.removeSessions(room, live.id), (e) => e.status === 409);
  assert.throws(() => store.removeSessions(room, crypto.randomUUID()), (e) => e.status === 404);
  assert.throws(() => store.removeSessions(room, 'bad'), (e) => e.status === 400);

  // 한 줄을 지우면 같은 이름의 나감 세션이 함께 빠진다
  assert.deepEqual(store.removeSessions(room, old2.id).removed.sort(), [old1.id, old2.id].sort());
  const ids = () => store.listSessions(room).map((s) => s.id).sort();
  assert.deepEqual(ids(), [silent.id, live.id, gone.id].sort());
  const all = store.listSessions(room, { all: true });
  assert.equal(all.length, 5);
  assert.ok(all.find((s) => s.id === old1.id).removedAt);
  assert.equal(all.find((s) => s.id === live.id).removedAt, null);
  // 이미 지운 세션은 다시 지울 수 없다(목록에 없음)
  assert.throws(() => store.removeSessions(room, old1.id), (e) => e.status === 404);
  // 글 · 임무 · 다른 방 목록은 그대로
  assert.equal(store.getMessage(room, msg.id).text, '남길 글');
  assert.equal(store.listTasks(room)[0].title, '남길 임무');
  assert.deepEqual(store.listSessions('other-room').map((s) => s.id), [old1.id]);

  // 방 전체: 나감(스스로 나감 포함)만 지운다
  assert.deepEqual(store.removeSessions(room).removed, [gone.id]);
  assert.deepEqual(ids(), [silent.id, live.id].sort());
  assert.deepEqual(store.removeSessions(room).removed, []);

  // 다시 신호가 오면(살아난 wait · 다시 참여) 다시 보인다
  store.heartbeatSession(room, old1.id, { waiting: true });
  store.joinSession(room, { sessionId: gone.id });
  assert.deepEqual(ids(), [old1.id, silent.id, live.id, gone.id].sort());
  assert.equal(status(old1.id).status, 'waiting');
  assert.equal(status(old1.id).removedAt, null);
  sql.close();
  store.close();
});
