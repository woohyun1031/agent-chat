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
  if (!response.ok) throw new ChatError(response.status, payload.error || `서버 오류 ${response.status}`);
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

export async function postMessage(room, from, text, { replyTo = null, sessionId = null } = {}) {
  return request(`${roomRoute(room)}/messages`, { method: 'POST', body: { from, text, replyTo, sessionId } });
}

export async function listParticipants(room) {
  return (await request(`${roomRoute(room)}/participants`)).participants;
}

export async function getMessage(room, id) {
  return request(`${roomRoute(room)}/messages/${encodeURIComponent(id)}`);
}

export async function joinSession(room, { model, sessionName, sessionId = null } = {}) {
  return request(`${roomRoute(room)}/sessions`, {
    method: 'POST', body: { model, sessionName, sessionId },
  });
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
