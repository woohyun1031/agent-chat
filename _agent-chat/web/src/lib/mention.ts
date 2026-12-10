// 지목 이름: 글자 · 숫자 · _ 로 시작하고, 안쪽의 - · . 는 뒤에 글자가 이어질 때만 이름에 든다.
// 그래서 「@사용자.」 「@all,」 의 끝 문장부호는 이름이 아니고, 「@Claude-120」 은 「Claude」 와 다른 이름이다.
// 앞은 줄 처음 · 공백 · ( 일 때만 지목이다 — 「`@repo/x`」 처럼 백틱 · 글자 뒤의 @ 는 지목이 아니다.
// 이름 바로 뒤가 / 이면 패키지 경로(@repo/auth-client)라 지목이 아니다(CLI wait --mentions 와 같은 규칙)
import type { Message } from '../api/types.ts';

export const MENTION_NAME = String.raw`[\p{L}\p{N}_]+(?:[-.][\p{L}\p{N}_]+)*`;
export const MENTION_END = String.raw`(?![\p{L}\p{N}_/]|[-.][\p{L}\p{N}_])`;
export const MENTION_RE = new RegExp(`(^|[\\s(])@(${MENTION_NAME})${MENTION_END}`, 'gu');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 나(@이름) · @all · @모두 를 부른 글
export function mentionsMe(text: string, me: string): boolean {
  return new RegExp(`(^|[\\s(])@(${escapeRe(me)}|all|모두)${MENTION_END}`, 'u').test(text);
}
export const isHit = (m: Pick<Message, 'from' | 'text'>, me: string) => m.from !== me && mentionsMe(m.text, me);

// 사용자(@사용자 · @내 이름)를 부른 글
export function addressesUser(text: string, me: string): boolean {
  return new RegExp(`(^|[\\s(])@(사용자|${escapeRe(me)})${MENTION_END}`, 'u').test(text);
}
