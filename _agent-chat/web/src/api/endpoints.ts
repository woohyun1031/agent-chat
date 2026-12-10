// API 경로를 한곳에 모은다 — 컴포넌트에서 경로 문자열을 직접 쓰지 않는다
import { enc } from '../lib/format.ts';

const room = (name: string) => `/api/rooms/${enc(name)}`;

export const ep = {
  info: () => '/api/info',
  shutdown: () => '/api/shutdown',
  agentsAuth: () => '/api/agents/auth',
  agentsLogin: () => '/api/agents/auth/login',
  rooms: () => '/api/rooms',
  room,
  attachment: (id: string) => `/api/attachments/${enc(id)}`,
  messages: (name: string, q: { since?: string; last?: number } = {}) =>
    `${room(name)}/messages${q.since ? `?since=${enc(q.since)}` : q.last != null ? `?last=${q.last}` : ''}`,
  message: (name: string, id: string) => `${room(name)}/messages/${enc(id)}`,
  pin: (name: string, id: string) => `${room(name)}/messages/${enc(id)}/pin`,
  participants: (name: string) => `${room(name)}/participants`,
  sessions: (name: string) => `${room(name)}/sessions`,
  focus: (name: string, sessionId: string) => `${room(name)}/sessions/${enc(sessionId)}/focus`,
  sessionRemove: (name: string, sessionId: string) => `${room(name)}/sessions/${enc(sessionId)}/remove`,
  sessionsRemoveOffline: (name: string) => `${room(name)}/sessions/remove-offline`,
  files: (name: string) => `${room(name)}/files`,
  pins: (name: string) => `${room(name)}/pins`,
  tasks: (name: string) => `${room(name)}/tasks`,
  summaries: (name: string) => `${room(name)}/summaries`,
  summary: (name: string, no: number) => `${room(name)}/summaries/${no}`,
  managedAgents: (name: string) => `${room(name)}/managed-agents`,
  managedTrust: (name: string) => `${room(name)}/managed-agents/trust`,
  managedAction: (name: string, id: string, action: 'attach' | 'stop') => `${room(name)}/managed-agents/${enc(id)}/${action}`,
  attachments: (name: string) => `${room(name)}/attachments`,
};
