// 새 lib/* 로 픽스처를 그려 scripts/golden-old.mjs(옛 app.js)와 같은 모양의 결과를 만든다.
// Vitest(golden.test.ts)와 npm 없이 도는 scripts/golden-check.mjs 가 같이 쓴다. 시간대 UTC · 지금 시각 고정은 부르는 쪽이 맡는다
import type { Message, Session } from '../api/types.ts';
import { askOf, decisionOf, decisionSummary } from './ask.ts';
import { ago, dur, fmtDay, fmtSize, fmtTime, fmtWhen, idToDate, safeDecode } from './format.ts';
import { isChatter } from './fold.ts';
import { iconHtml, type IconName } from './icons.ts';
import { plainText, renderText, snippet } from './markdown.ts';
import { isHit, mentionsMe } from './mention.ts';
import { isOnline, STATUS_LABEL, STATUS_ORDER, statusOf, statusText } from './status.ts';

export interface Fixture {
  room: string;
  me: string;
  now: string;
  messages: Message[];
  sessions: Session[];
}

export function buildNew(fixture: Fixture) {
  const byId = new Map(fixture.messages.map((m) => [m.id, m]));
  const ctx = { room: fixture.room, byId };
  const me = fixture.me;
  const messages = fixture.messages.map((m) => ({
    id: m.id,
    renderText: renderText(m.text || '', ctx),
    plainText: plainText(m.text),
    snippet: snippet(m),
    askOf: askOf(m),
    decisionOf: decisionOf(m),
    decisionSummary: decisionSummary(m.text),
    mentionsMe: mentionsMe(m.text || '', me),
    isHit: isHit(m, me),
    isChatter: isChatter(m, me, byId),
    fmtTime: fmtTime(new Date(m.at)),
    fmtWhen: fmtWhen(new Date(m.at)),
    fmtDay: fmtDay(new Date(m.at)),
    idToDate: idToDate(m.id).toISOString(),
  }));
  const sessions = fixture.sessions.map((s) => ({
    id: s.id, statusOf: statusOf(s), statusText: statusText(s), isOnline: isOnline(s),
  }));
  const icons: IconName[] = ['sun', 'moon', 'trash', 'reply', 'window', 'x', 'arrow', 'chevron'];
  const misc = {
    fmtSize: [0, 1023, 1024, 1536, 1048576, 20 * 1024 * 1024].map(fmtSize),
    ago: ['2026-12-10T02:59:30.000Z', '2026-12-10T02:00:00.000Z', '2026-12-09T03:00:00.000Z', '2026-12-01T00:00:00.000Z'].map(ago),
    dur: ['2026-12-10T02:59:30.000Z', '2026-12-10T02:48:00.000Z', '2026-12-10T01:55:00.000Z', 'x'].map(dur),
    idToDateBad: String(idToDate('없는-ID').getTime()),
    iconHtml: icons.map((n) => iconHtml(n)),
    safeDecode: ['%EA%B0%80', '%E0%A4%A', 'plain'].map(safeDecode),
    STATUS_LABEL,
    STATUS_ORDER,
  };
  return { source: 'public/app.js', messages, sessions, misc };
}

// 두 결과의 다른 곳 목록(경로 · 옛 값 · 새 값). 같으면 빈 배열
export function diffGolden(oldOut: unknown, newOut: unknown, at = ''): { at: string; old: unknown; new: unknown }[] {
  if (typeof oldOut !== 'object' || oldOut === null || typeof newOut !== 'object' || newOut === null) {
    return JSON.stringify(oldOut) === JSON.stringify(newOut) ? [] : [{ at, old: oldOut, new: newOut }];
  }
  const keys = new Set([...Object.keys(oldOut), ...Object.keys(newOut)]);
  return [...keys].flatMap((k) =>
    diffGolden((oldOut as Record<string, unknown>)[k], (newOut as Record<string, unknown>)[k], `${at}.${k}`));
}
