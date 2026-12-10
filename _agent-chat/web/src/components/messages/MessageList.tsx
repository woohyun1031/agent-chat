// ② B 메시지 묶음 — 날짜 구분 · 묶어 보이기 · 들어옴/나감 안내 줄 · 요약 줄 · 에이전트 대화 접기 · [새 메시지 ↓] · 메시지로 가기 · 키보드
// 옛 app.js 는 DOM 을 조금씩 고쳐 갔지만 여기서는 메시지 · 안내 · 요약 · 접힘 상태에서 줄 목록을 통째로 계산한다.
// 이어 쓰기(cont)는 바로 앞 줄이 메시지일 때만 — 날짜선 · 안내 줄 · 요약 줄 · 묶음 머리 뒤에는 이름 머리를 다시 단다
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Message, Summary } from '../../api/types.ts';
import { isChatter } from '../../lib/fold.ts';
import { enc, fmtDay, fmtTime, sameDay } from '../../lib/format.ts';
import { snippet } from '../../lib/markdown.ts';
import { isHit } from '../../lib/mention.ts';
import { on } from '../../store/bus.ts';
import { copyText, fetchMessage, openLink, toggleFold } from '../../store/messages.ts';
import { setStatus } from '../../store/poller.ts';
import { type SysNote, store, useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';
import { MessageRow } from './MessageRow.tsx';
import { useMessageKeys } from './useMessageKeys.ts';

type Item =
  | { k: 'day'; key: string; at: string }
  | { k: 'row'; m: Message; cont: boolean; hidden: boolean }
  | { k: 'sys'; n: SysNote }
  | { k: 'sum'; s: Summary }
  | { k: 'fold'; key: string; count: number; names: string[]; open: boolean };

const nearBottom = (box: HTMLElement) => box.scrollHeight - box.scrollTop - box.clientHeight < 80;

function buildItems(
  messages: readonly Message[], byId: ReadonlyMap<string, Message>, notes: readonly SysNote[], summaries: readonly Summary[],
  me: string, foldOn: boolean, openFolds: ReadonlySet<string>,
): Item[] {
  // 요약 줄: 그 요약이 덮는 마지막 글 뒤. 그 글이 불러온 범위보다 앞이면 맨 위에 하나만(가장 최근 요약)
  const after = new Map<string, Summary[]>();
  let top: Summary | null = null;
  const first = messages[0]?.id;
  for (const s of [...summaries].sort((a, b) => b.no - a.no)) {
    if (byId.has(s.uptoId)) after.set(s.uptoId, [s, ...(after.get(s.uptoId) || [])]);
    else if (!top && first && s.uptoId < first) top = s;
  }
  const notesAfter = new Map<string | null, SysNote[]>();
  for (const n of notes) notesAfter.set(n.afterId, [...(notesAfter.get(n.afterId) || []), n]);

  const out: Item[] = [];
  if (top) out.push({ k: 'sum', s: top });
  for (const n of notesAfter.get(null) || []) out.push({ k: 'sys', n });
  let prevMsg: Message | null = null; // 날짜선
  let prevRow: Message | null = null; // 바로 앞 줄이 메시지일 때만
  for (const m of messages) {
    if (!prevMsg || !sameDay(prevMsg, m)) {
      out.push({ k: 'day', key: `day-${m.id}`, at: m.at });
      prevRow = null;
    }
    const prev = prevRow;
    const cont = !m.replyTo && !m.pinned && !!prev && prev.from === m.from && sameDay(prev, m)
      && Date.parse(m.at) - Date.parse(prev.at) < 5 * 60_000 && isChatter(prev, me, byId) === isChatter(m, me, byId);
    out.push({ k: 'row', m, cont, hidden: false });
    prevMsg = prevRow = m;
    for (const s of after.get(m.id) || []) {
      out.push({ k: 'sum', s });
      prevRow = null;
    }
    for (const n of notesAfter.get(m.id) || []) {
      out.push({ k: 'sys', n });
      prevRow = null;
    }
  }
  if (!foldOn) return out;

  // 이어진 에이전트끼리 대화를 「에이전트 대화 n건 · 펼치기」 한 줄로 묶는다. 묶음은 첫 글 ID 로 펼침을 기억한다
  const folded: Item[] = [];
  let run: Extract<Item, { k: 'row' }>[] = [];
  const close = () => {
    if (!run.length) return;
    const key = run[0].m.id;
    const open = openFolds.has(key);
    folded.push({ k: 'fold', key, count: run.length, names: [...new Set(run.map((r) => r.m.from))], open });
    for (const r of run) folded.push({ ...r, hidden: !open });
    run = [];
  };
  for (const it of out) {
    if (it.k === 'row' && isChatter(it.m, me, byId)) {
      run.push(it);
      continue;
    }
    close();
    folded.push(it);
  }
  close();
  return folded;
}

function Empty({ room }: { room: string | null }) {
  if (!room) {
    return (
      <div className="empty">
        <div className="empty-icon">#</div>
        <h3>방을 고르거나 만드세요</h3>
        <p>왼쪽 방 목록의 + 로 새 방을 만듭니다. 방 이름은 보통 작업할 소스 폴더 이름과 같게 합니다.</p>
      </div>
    );
  }
  return (
    <div className="empty">
      <div className="empty-icon">💬</div>
      <h3>아직 메시지가 없습니다</h3>
      <ol>
        <li>위의 [초대 문구 복사] 를 누릅니다</li>
        <li>Codex · Claude Code 세션에 붙여 넣습니다</li>
        <li>들어온 에이전트는 왼쪽 「이 방 에이전트」 에 보입니다</li>
      </ol>
    </div>
  );
}

export function MessageList() {
  const room = useApp((s) => s.room);
  const gen = useApp((s) => s.gen);
  const loading = useApp((s) => s.loading);
  const messages = useApp((s) => s.messages);
  const byId = useApp((s) => s.byId);
  const notes = useApp((s) => s.sysNotes);
  const summaries = useApp((s) => s.summaries);
  const me = useApp((s) => s.me.trim() || '사용자');
  const foldOn = useApp((s) => s.foldOn);
  const openFolds = useApp((s) => s.openFolds);
  const expanded = useApp((s) => s.expanded);
  const kbSel = useApp((s) => s.kbSel);
  const pinsOn = useApp((s) => !!s.pins);
  const box = useRef<HTMLElement>(null);
  const stick = useRef(true);
  const [jump, setJump] = useState(false);

  const items = useMemo(
    () => buildItems(messages, byId, notes, summaries, me, foldOn, openFolds),
    [messages, byId, notes, summaries, me, foldOn, openFolds],
  );

  const scrollBottom = useCallback(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
    stick.current = true;
    setJump(false);
  }, []);

  // 방을 열면 맨 아래로. 새 글 · 안내 줄이 오면 아래에 있던 사람만 따라 내리고, 아니면 [새 메시지 ↓]
  const seen = useRef({ gen: -1, loading: true, lastId: '', notes: 0 });
  useLayoutEffect(() => {
    const was = seen.current;
    const lastId = messages[messages.length - 1]?.id || '';
    seen.current = { gen, loading, lastId, notes: notes.length };
    if (gen !== was.gen || loading !== was.loading) {
      scrollBottom();
      return;
    }
    if (lastId !== was.lastId) {
      if (stick.current) scrollBottom();
      else setJump(true);
    } else if (notes.length > was.notes && stick.current) scrollBottom();
  }, [gen, loading, messages, notes, scrollBottom]);
  // 내가 보내면 위로 올려 보던 중이어도 맨 아래로(곧 올 내 글도 따라 내린다)
  useEffect(() => on('scrollBottom', scrollBottom), [scrollBottom]);
  // 이름을 바꾸면(강조 · 접힘이 달라진다) 아래에 있던 사람은 아래에 둔다
  useLayoutEffect(() => {
    if (stick.current) scrollBottom();
  }, [me, scrollBottom]);

  // 고른 글이 묶음에 숨으면 고르기를 푼다
  useEffect(() => {
    if (kbSel && items.some((it) => it.k === 'row' && it.hidden && it.m.id === kbSel)) store.set({ kbSel: null });
  }, [items, kbSel]);

  // 메시지로 가서 깜빡인다. 묶음에 숨었으면 펴고, 불러온 범위 밖이면 무엇인지 알려 준다
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => on('goToMessage', (id) => {
    const find = () => box.current?.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(id)}"]`) ?? null;
    let row = find();
    if (!row) {
      void fetchMessage(id).then((m) => setStatus(
        m ? `불러온 범위(최근 300개)보다 앞선 메시지입니다 — ${m.from} · ${new Date(m.at).toLocaleString('ko-KR')}: ${snippet(m)}` : '메시지를 찾을 수 없습니다',
        !m,
      ));
      return;
    }
    if (row.hidden) {
      let key: string | null = null;
      for (const it of itemsRef.current) {
        if (it.k === 'fold') key = it.key;
        else if (it.k !== 'row') key = null;
        else if (it.m.id === id) break;
      }
      if (key) flushSync(() => toggleFold(key, true));
      row = find();
      if (!row) return;
    }
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    for (const x of document.querySelectorAll('.row.flash')) x.classList.remove('flash');
    void row.offsetWidth; // 같은 메시지를 다시 눌러도 깜빡이게 애니메이션을 다시 건다
    row.classList.add('flash');
  }), []);

  useMessageKeys(box);

  // 본문 속: 코드 블록 [복사] · 메시지 링크
  const onClick = async (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLAnchorElement>('a.msg-link');
    if (a) {
      e.preventDefault();
      void openLink(a.dataset.room || null, a.dataset.id || null);
      return;
    }
    const btn = t.closest<HTMLButtonElement>('button.code-copy');
    if (!btn) return;
    const ok = await copyText(btn.parentElement?.querySelector('pre')?.textContent ?? '');
    btn.textContent = ok ? '복사됨' : '복사 실패';
    btn.classList.toggle('done', ok);
    setTimeout(() => {
      btn.textContent = '복사';
      btn.classList.remove('done');
    }, 1500);
  };

  let body;
  if (!room) body = <Empty room={null} />;
  else if (loading) {
    body = (
      <div className="loading" aria-busy="true">
        <span className="dots"><i /><i /><i /></span>불러오는 중…
      </div>
    );
  } else {
    body = (
      <>
        {!messages.length && <Empty room={room} />}
        {items.map((it) => {
          switch (it.k) {
            case 'day':
              return <div key={it.key} className="day"><span>{fmtDay(new Date(it.at))}</span></div>;
            case 'sys':
              return (
                <div key={`sys-${it.n.key}`} className={`sys ${it.n.on ? 'on' : 'off'}`}>
                  <span className="sys-dot" /><span>{it.n.text}</span><time>{fmtTime(new Date(it.n.at))}</time>
                </div>
              );
            case 'sum':
              return (
                <div key={`sum-${it.s.no}`} className="summary-line">
                  <a href={`/api/rooms/${enc(room)}/summaries/${it.s.no}`} target="_blank" rel="noopener">
                    {`이전 대화 요약 보기 — ${it.s.file || `요약/${it.s.no}.md`}`}
                  </a>
                </div>
              );
            case 'fold':
              return (
                <button
                  key={`fold-${it.key}`} type="button" className={`fold${it.open ? ' open' : ''}`} data-key={it.key} aria-expanded={it.open}
                  onClick={() => toggleFold(it.key)}
                >
                  <Icon name="chevron" size={14} />
                  <span className="fold-label">{`에이전트 대화 ${it.count}건 · ${it.open ? '접기' : '펼치기'}`}</span>
                  <span className="fold-names">{it.names.join(', ')}</span>
                </button>
              );
            default:
              return (
                <Fragment key={it.m.id}>
                  <MessageRow
                    m={it.m} cont={it.cont} hit={isHit(it.m, me)} room={room} byId={byId} selected={it.m.id === kbSel}
                    hidden={it.hidden} expanded={expanded.has(it.m.id)} pinsOn={pinsOn}
                  />
                </Fragment>
              );
          }
        })}
      </>
    );
  }

  return (
    <div className="chat-body">
      <section
        ref={box} id="messages" className="messages" aria-live="polite" onClick={(e) => void onClick(e)}
        onScroll={() => {
          const el = box.current;
          if (!el) return;
          stick.current = nearBottom(el);
          if (stick.current) setJump(false);
        }}
      >
        {body}
      </section>
      <button type="button" id="jump" className="jump" hidden={!jump} onClick={scrollBottom}>새 메시지 ↓</button>
    </div>
  );
}
