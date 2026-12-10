/* 확인 요청 · 결정 판정 — 옛 public/app.js 와 같은 정규식(서버 lib.mjs 의 판정과도 같아야 한다)
 * 에이전트가 「확인 대기: <할 일>」 를 쓰면 그 글 아래에 [취소] [적용] 버튼 줄이 붙는다.
 * [적용] · [취소] 는 그 글에 사용자 답글 "✅ 적용: <요청 ID>" · "❌ 취소: <요청 ID>" 를 올린다 */
import type { Message } from '../api/types.ts';

export const ASK_RE = /(^|[\s(\[·—.-])확인\s*대기\s*[:：]\s*(.+)/mu;
export const DECISION_RE = /^\s*(?:✅\s*)?적용\s*[:：]\s*(\S+)|^\s*(?:❌\s*)?취소\s*[:：]\s*(\S+)/mu;

export interface Decision {
  kind: 'apply' | 'cancel';
  target: string;
  at: string;
}

type MsgLike = Pick<Message, 'from' | 'text'> & Partial<Pick<Message, 'retractedAt' | 'at'>>;

// 이 글이 확인 요청이면 요청 내용(한 줄), 아니면 null
export function askOf(m: MsgLike): string | null {
  if (!m.text || m.from === '사용자' || m.retractedAt) return null; // 거둔 확인 요청은 풀린다
  const hit = ASK_RE.exec(m.text);
  return hit ? hit[2].trim() : null;
}

// 사용자 글이 결정이면 { kind, target: 요청 ID, at }
export function decisionOf(m: MsgLike): Decision | null {
  if (m.from !== '사용자' || !m.text) return null;
  const hit = DECISION_RE.exec(m.text);
  if (!hit) return null;
  return { kind: hit[1] ? 'apply' : 'cancel', target: hit[1] || hit[2], at: m.at as string };
}

// 요청 ID 에 대한 마지막 결정(답글 또는 본문의 ID 로 찾는다)
export function decisionFor(messages: readonly Message[], id: string): Decision | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const d = decisionOf(m);
    if (d && (d.target === id || m.replyTo === id)) return d;
  }
  return null;
}

// 결정 글("✅ 적용: <요청 ID>")은 ID 대신 '✅ 적용 — <요청한 이름> 요청' 으로 줄인다(방 목록 미리보기 · 인용 · 알림)
export function decisionSummary(text: string | null | undefined): string | null {
  const hit = DECISION_RE.exec(String(text || ''));
  if (!hit) return null;
  const who = /^\d{8}T\d{9}Z-(.+)-[0-9a-f]{4}$/u.exec(hit[1] || hit[2])?.[1];
  return `${hit[1] ? '✅ 적용' : '❌ 취소'}${who ? ` — ${who} 요청` : ''}`;
}
