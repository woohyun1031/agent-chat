// @ 이름 고르기 목록. 고를 이름: 접속 중 세션 → 그 밖 세션 · 글쓴이 → all → 세션명 별칭. 내 이름은 뺀다
import type { SessionStatus } from '../../api/types.ts';
import { STATUS_LABEL, STATUS_ORDER, statusOf } from '../../lib/status.ts';
import { me, store } from '../../store/state.ts';
import { Avatar } from '../Avatar.tsx';
import { peopleList } from '../sidebar/PeopleList.tsx';

// [이름, 상태(null = all), 세션명 별칭이면 지금 이름]
export type Candidate = [string, SessionStatus | null, string?];
export interface PopState {
  items: Candidate[];
  index: number;
  start: number; // @ 자리
  query: string;
}

export function mentionCandidates(): Candidate[] {
  const s = store.get();
  const who = me();
  const names = new Map<string, SessionStatus>(); // 접속 중인 세션이 있으면 그 상태, 글만 쓴 이름은 offline
  for (const x of s.sessions || []) {
    const st = statusOf(x);
    const cur = names.get(x.from);
    if (!cur || STATUS_ORDER[st] < STATUS_ORDER[cur]) names.set(x.from, st);
  }
  for (const p of s.participants) if (!names.has(p)) names.set(p, 'offline');
  names.delete(who);
  const list: Candidate[] = [...names].sort((a, b) => Number(a[1] === 'offline') - Number(b[1] === 'offline'));
  list.push(['all', null]);
  // 세션명 별칭(@cc28301d): 모델이 바뀌어 이름이 달라져도 같은 세션을 지목한다
  const seen = new Set(names.keys());
  for (const x of peopleList(s.sessions || [])) {
    if (!x.sessionName || seen.has(x.sessionName) || x.from === who) continue;
    seen.add(x.sessionName);
    list.push([x.sessionName, statusOf(x), x.from]);
  }
  return list;
}

export function MentionPop({ pop, onChoose }: { pop: PopState | null; onChoose: (i: number) => void }) {
  return (
    <ul id="mention-pop" className="mention-pop" role="listbox" aria-label="이름 고르기" hidden={!pop}>
      {pop?.items.map(([name, st, alias], i) => {
        const sub = st === null ? '모두' : st === 'offline' ? '' : STATUS_LABEL[st];
        return (
          <li
            key={`${name}\n${alias || ''}`} role="option" aria-selected={i === pop.index} className={alias ? 'pop-alias' : undefined}
            onMouseDown={(e) => {
              e.preventDefault(); // 입력창 초점을 지킨다
              onChoose(i);
            }}
          >
            <Avatar name={alias || name} size="xs" />
            <span className="pop-name">{name}</span>
            <span className={`pop-sub ${st || ''}`}>{alias ? `세션명 · ${alias}${sub ? ` · ${sub}` : ''}` : sub}</span>
          </li>
        );
      })}
    </ul>
  );
}
