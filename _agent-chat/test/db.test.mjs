import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
  assert.deepEqual(store.listRooms(), [{ name: 'semi-dispatch-120', count: 1, lastId: id }]);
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

  const sql = new DatabaseSync(dbPath);
  sql.prepare('UPDATE session_rooms SET last_seen_at = ? WHERE session_id = ? AND room = ?')
    .run(new Date(Date.now() - 120_000).toISOString(), first.id, 'semi-dispatch-120');
  sql.close();
  assert.equal(store.listSessions('semi-dispatch-120').find((s) => s.id === first.id).online, false);
  assert.equal(store.heartbeatSession('semi-dispatch-120', first.id).online, true);
  assert.equal(store.leaveSession('semi-dispatch-120', first.id).online, false);
  assert.throws(() => store.heartbeatSession('semi-dispatch-120', first.id), /활성 세션/);
  assert.equal(store.listSessions('other-room')[0].online, true);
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
