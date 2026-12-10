// 이 방 에이전트: 상태 점 5종(대기 중 · 작업 중 · 확인 대기 · 응답 없음 · 나감) · 부제 · [창으로]. 누르면 입력창에 @이름
import type { Session } from '../../api/types.ts';
import { isOnline, STATUS_ORDER, statusOf, statusText } from '../../lib/status.ts';
import { emit } from '../../store/bus.ts';
import { useApp } from '../../store/state.ts';
import { Avatar } from '../Avatar.tsx';
import { FocusButton } from '../FocusButton.tsx';

// 같은 이름으로 다시 참여하면 세션이 여럿 생긴다 — 이름마다 하나(접속 중 · 최근 것)만.
// 순서: 확인 대기 → 응답 없음 → 작업 중 → 대기 중 → 나감, 같은 상태끼리는 최근 확인 순
export function peopleList(sessions: readonly Session[]): Session[] {
  const byName = new Map<string, Session>();
  const rank = (s: Session) => [Number(isOnline(s)), Date.parse(s.lastSeenAt)];
  for (const s of sessions) {
    const cur = byName.get(s.from);
    const [a1, a2] = rank(s);
    const [b1, b2] = cur ? rank(cur) : [-1, -1];
    if (!cur || a1 > b1 || (a1 === b1 && a2 > b2)) byName.set(s.from, s);
  }
  return [...byName.values()].sort(
    (a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt),
  );
}

export function PeopleList() {
  const room = useApp((s) => s.room);
  const sessions = useApp((s) => s.sessions);
  const error = useApp((s) => s.sessionsError);
  const focusOff = useApp((s) => s.focusOff);
  let body;
  if (!room) body = null;
  else if (!sessions) body = <li className="side-empty">{error || '불러오는 중…'}</li>;
  else {
    const list = peopleList(sessions);
    body = list.length
      ? list.map((s) => {
        const st = statusOf(s);
        return (
          <li key={s.id} className={`${st === 'offline' ? 'off' : 'on'} ${st}`}>
            <button
              type="button" className="person-btn" onClick={() => emit('insertMention', s.from)}
              title={`${s.from}\n${st === 'offline' ? '나감' : statusText(s)} · 마지막 확인 ${new Date(s.lastSeenAt).toLocaleString('ko-KR')}\n누르면 입력창에 @${s.from} 를 넣습니다`}
            >
              <span className="face">
                <Avatar name={s.from} size="sm" />
                <span className="presence-dot" />
              </span>
              <span className="person">
                <span className="person-name">{s.from}</span>
                <span className="person-sub">{statusText(s)}</span>
              </span>
            </button>
            {s.hostPid && !focusOff && <FocusButton room={room} session={s} className="person-win" />}
          </li>
        );
      })
      : <li className="side-empty">아직 참여한 에이전트가 없습니다</li>;
  }
  return <ul id="people" className="people">{body}</ul>;
}
