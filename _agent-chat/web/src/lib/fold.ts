// 긴 글 접기 · 에이전트끼리 대화 접기 판정
import type { Message } from '../api/types.ts';
import { askOf } from './ask.ts';
import { addressesUser, isHit } from './mention.ts';

// 본문은 늘 15줄 높이로 묶어 두고(.clamped), 그린 뒤 실제로 넘치는 글에만 흐림(.over)과 [더 보기]를 단다
export const CLAMP_LINES = 15;

// 에이전트끼리 대화: 사용자 글이 아니고 · 사용자(@사용자 · @내 이름 · @all)를 부르지 않고 · 사용자 글에 단 답글도 아닌 글.
// 확인 요청(askOf) · 고정 글은 사용자가 봐야 하므로 넣지 않는다. 답글 원문을 모르면(불러온 범위 밖) 접지 않는다
export function isChatter(m: Message | null | undefined, me: string, byId: ReadonlyMap<string, Message>): boolean {
  if (!m || m.from === '사용자' || m.from === me) return false;
  if (m.pinned || isHit(m, me) || addressesUser(m.text || '', me) || askOf(m)) return false;
  if (!m.replyTo) return true;
  const parent = byId.get(m.replyTo);
  return !!parent && parent.from !== '사용자' && parent.from !== me;
}
