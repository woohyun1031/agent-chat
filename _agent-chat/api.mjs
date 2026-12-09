// CLI는 이 PC의 채팅 서버만 사용한다. 서버가 꺼져 있으면 대화도 멈춘다.
import { ChatError } from './lib.mjs';

const base = new URL(process.env.AGENT_CHAT_URL || 'http://127.0.0.1:4317/');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) || !['http:', 'https:'].includes(base.protocol)) {
  throw new ChatError(2, 'AGENT_CHAT_URL은 이 PC의 로컬 서버 주소여야 합니다');
}

async function request(route, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(new URL(route, base), {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ChatError(503, `채팅 서버에 연결할 수 없습니다 (${base.origin}). _agent-chat/start-chat.cmd 로 서버를 먼저 실행해 주세요`);
  }
  let payload;
  try { payload = await response.json(); }
  catch { throw new ChatError(502, '채팅 서버 응답을 읽을 수 없습니다'); }
  // 응답 본문 전체를 extra 로 실어 보낸다(예: 409 의 stale 목록)
  if (!response.ok) throw new ChatError(response.status, payload.error || `서버 오류 ${response.status}`, payload);
  return payload;
}

const roomRoute = (room) => `/api/rooms/${encodeURIComponent(room)}`;

export async function listRooms() {
  return (await request('/api/rooms')).rooms;
}

export async function createRoom(name) {
  return request('/api/rooms', { method: 'POST', body: { name } });
}

export async function readMessages(room, { since = null, last = null } = {}) {
  const query = since ? `?since=${encodeURIComponent(since)}` : `?last=${last ?? 0}`;
  return (await request(`${roomRoute(room)}/messages${query}`)).messages;
}

// basedOn: 이 글을 쓰며 본 마지막 메시지 ID(없으면 서버가 세션의 읽음 위치를 쓴다) · force: 직전 검사 건너뛰기
export async function postMessage(room, from, text, { replyTo = null, sessionId = null, basedOn = null, force = false } = {}) {
  const body = { from, text, replyTo, sessionId };
  if (basedOn) body.basedOn = basedOn;
  if (force) body.force = true;
  return request(`${roomRoute(room)}/messages`, { method: 'POST', body });
}

// 자기 세션 글을 거둔다(지우지 않고 retractedAt 만 적힘)
export async function retractMessage(room, id, sessionId) {
  return request(`${roomRoute(room)}/messages/${encodeURIComponent(id)}/retract`, { method: 'POST', body: { sessionId } });
}

export async function listParticipants(room) {
  return (await request(`${roomRoute(room)}/participants`)).participants;
}

export async function getMessage(room, id) {
  return request(`${roomRoute(room)}/messages/${encodeURIComponent(id)}`);
}

// agentPid · hostPid · hostName: 창 정보(Windows 에서 chat.mjs 가 찾음). 없으면 보내지 않는다
export async function joinSession(room, { model, sessionName, sessionId = null, agentPid = null, hostPid = null, hostName = null } = {}) {
  const body = { model, sessionName, sessionId };
  if (hostPid) Object.assign(body, { agentPid, hostPid, hostName });
  return request(`${roomRoute(room)}/sessions`, { method: 'POST', body });
}

// waiting: true(wait 가 도는 중) · false(wait 가 끝남) · 생략
export async function heartbeatSession(room, id, { waiting } = {}) {
  return request(`${roomRoute(room)}/sessions/${encodeURIComponent(id)}/heartbeat`, {
    method: 'POST', body: waiting === undefined ? {} : { waiting },
  });
}

// activity: 'working' | 'blocked' | null(해제)
export async function setSessionStatus(room, id, { activity = null, note = null } = {}) {
  return request(`${roomRoute(room)}/sessions/${encodeURIComponent(id)}/status`, {
    method: 'POST', body: { activity, note },
  });
}

export async function leaveSession(room, id) {
  return request(`${roomRoute(room)}/sessions/${encodeURIComponent(id)}/leave`, { method: 'POST', body: {} });
}

export async function listSessions(room) {
  return (await request(`${roomRoute(room)}/sessions`)).sessions;
}

// 세션 목록과 방의 리더({ sessionId, from, status } | null) · 멈춤({ at, messageId } | null) · 요약할 때({ from, to, count } | null).
// 옛 서버면 모두 null
export async function roomSessions(room) {
  const { sessions, leader = null, paused = null, summaryDue = null } = await request(`${roomRoute(room)}/sessions`);
  return { sessions, leader, paused, summaryDue };
}

// 고정 · 임무 보드 · 요약 · 브리핑(에이전트 공유 작업소/맥락-3단계-계약.md)
export async function setPin(room, id, { pinned, sessionId }) {
  return (await request(`${roomRoute(room)}/messages/${encodeURIComponent(id)}/pin`, { method: 'POST', body: { pinned, sessionId } })).pin;
}

export async function listPins(room) {
  return (await request(`${roomRoute(room)}/pins`)).pins;
}

export async function listTasks(room, { all = false } = {}) {
  return (await request(`${roomRoute(room)}/tasks${all ? '?all=1' : ''}`)).tasks;
}

export async function addTask(room, body) {
  return request(`${roomRoute(room)}/tasks`, { method: 'POST', body });
}

// → { task, conflicts }
export async function updateTask(room, id, body) {
  return request(`${roomRoute(room)}/tasks/${encodeURIComponent(id)}`, { method: 'POST', body });
}

// → { summaries, due }
export async function listSummaries(room) {
  return request(`${roomRoute(room)}/summaries`);
}

export async function addSummary(room, body) {
  return request(`${roomRoute(room)}/summaries`, { method: 'POST', body });
}

export async function getBrief(room, sessionId = null) {
  return request(`${roomRoute(room)}/brief${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''}`);
}

// 읽음 위치를 cursor 까지 올린다(서버가 앞으로만 옮긴다)
export async function markRead(room, id, cursor) {
  return request(`${roomRoute(room)}/sessions/${encodeURIComponent(id)}/read`, { method: 'POST', body: { cursor } });
}
