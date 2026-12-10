// 세션 상태(에이전트 '작업 중' 표시). 서버가 status 를 주면 그대로 쓰고, 옛 서버(online 만)는 online → 대기 중으로 본다
//   waiting 대기 중(wait 가 도는 중) · working 작업 중(wait 가 끝난 뒤 · status --working 선언) · blocked 확인 대기 · offline 나감
//   unresponsive 응답 없음(선언 없이 wait 도 안 걸고 2분 넘게 신호 없음 — 깨워야 하는 세션)
import type { Session, SessionStatus } from '../api/types.ts';
import { ago, dur } from './format.ts';

export const STATUS_LABEL: Record<SessionStatus, string> = {
  waiting: '대기 중', working: '작업 중', blocked: '확인 대기', unresponsive: '응답 없음', offline: '나감',
};
// 목록 순서: 손이 가야 하는 쪽부터
export const STATUS_ORDER: Record<SessionStatus, number> = { blocked: 0, unresponsive: 1, working: 2, waiting: 3, offline: 4 };

type SessionLike = Pick<Session, 'online' | 'lastSeenAt'> & Partial<Pick<Session, 'status' | 'note' | 'activityAt'>>;

export function statusOf(s: SessionLike): SessionStatus {
  return s.status && STATUS_LABEL[s.status] ? s.status : s.online ? 'waiting' : 'offline';
}
export const isOnline = (s: SessionLike) => statusOf(s) !== 'offline';

// 목록 부제: '대기 중' · '작업 중 · app.js 수정 · 12분' · '확인 대기 · 커밋 · 3분' · '5분 전 확인'
export function statusText(s: SessionLike): string {
  const st = statusOf(s);
  if (st === 'offline') return `${ago(s.lastSeenAt)} 확인`;
  if (st === 'unresponsive') return `응답 없음 · ${dur(s.activityAt || s.lastSeenAt)}`;
  const parts = [STATUS_LABEL[st]];
  if (st !== 'waiting') {
    if (s.note) parts.push(s.note);
    if (s.activityAt) parts.push(dur(s.activityAt));
  }
  return parts.join(' · ');
}
