// 메시지 한 줄 — 옛 app.js buildRow 와 같은 구조 · class.
// 같은 사람이 5분 안에 이어 쓴 것은 이름 · 아바타 없이 붙인다(cont — MessageList 가 정한다)
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Attachment, Message } from '../../api/types.ts';
import { askOf, decisionFor } from '../../lib/ask.ts';
import { CLAMP_LINES } from '../../lib/fold.ts';
import { attachmentUrl, fmtSize, fmtTime } from '../../lib/format.ts';
import { renderText, snippet } from '../../lib/markdown.ts';
import { focusTarget } from '../../store/actions.ts';
import { emit } from '../../store/bus.ts';
import { copyLink, decide, fetchMessage, setReply, toggleExpanded, togglePin } from '../../store/messages.ts';
import { useApp } from '../../store/state.ts';
import { Avatar } from '../Avatar.tsx';
import { FocusButton } from '../FocusButton.tsx';
import { Icon } from '../Icon.tsx';

const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

// 창 폭이 바뀌면 긴 글 접기를 다시 잰다
let resizeN = 0;
const resizeSubs = new Set<() => void>();
if (typeof window !== 'undefined') {
  addEventListener('resize', () => {
    resizeN++;
    for (const fn of resizeSubs) fn();
  });
}
const subscribeResize = (fn: () => void) => {
  resizeSubs.add(fn);
  return () => resizeSubs.delete(fn);
};
const getResize = () => resizeN;

function Time({ at, className }: { at: string; className?: string }) {
  const d = new Date(at);
  return <time className={className} dateTime={at} title={d.toLocaleString('ko-KR')}>{fmtTime(d)}</time>;
}

// 답글이 가리키는 원문 한 줄. 누르면 원문으로 간다
function Quote({ replyTo, parent }: { replyTo: string; parent: Message | undefined }) {
  const [got, setGot] = useState<Message | null | undefined>(undefined);
  useEffect(() => {
    if (parent) return;
    let live = true;
    void fetchMessage(replyTo).then((m) => live && setGot(m));
    return () => {
      live = false;
    };
  }, [replyTo, parent]);
  const p = parent || got;
  return (
    <button type="button" className="quote" title="원문으로 가기" onClick={() => emit('goToMessage', replyTo)}>
      <span className="quote-mark"><Icon name="reply" size={14} /></span>
      {p ? (
        <>
          <Avatar name={p.from} size="xs" />
          <span className="quote-body">
            <span className="quote-from">{p.from}</span>
            <span className="quote-text">{snippet(p) || '(빈 글)'}</span>
          </span>
        </>
      ) : (
        <span className="quote-text muted">{got === null ? '원문을 찾을 수 없습니다' : '원문 불러오는 중…'}</span>
      )}
    </button>
  );
}

function Attachments({ atts }: { atts: Attachment[] }) {
  return (
    <div className="atts">
      {atts.map((a) => INLINE_TYPES.has(a.type)
        ? (
          <a key={a.id} className="att-img" href={attachmentUrl(a.id)} target="_blank" rel="noopener" title={`${a.name} · ${fmtSize(a.size)}`}>
            <img src={attachmentUrl(a.id)} alt={a.name} loading="lazy" />
          </a>
        )
        : (
          <a key={a.id} className="att-file" href={attachmentUrl(a.id)} download={a.name}>
            <span className="att-icon">{/\.([A-Za-z0-9]{1,4})$/.exec(a.name)?.[1]?.toUpperCase() || 'FILE'}</span>
            <span className="att-name">{a.name}</span>
            <span className="att-size">{fmtSize(a.size)}</span>
          </a>
        ))}
    </div>
  );
}

/* 확인 요청: 글 아래 [취소] [적용] [창으로]. 답글(결정)이 보이면 '적용됨 13:45' 로 잠긴다 */
function AskBar({ m, room }: { m: Message; room: string }) {
  const messages = useApp((s) => s.messages);
  useApp((s) => s.sessions); // 세션(창 정보)이 바뀌면 [창으로] 를 다시 정한다
  useApp((s) => s.focusOff);
  const [busy, setBusy] = useState(false);
  const d = decisionFor(messages, m.id);
  const run = async (kind: 'apply' | 'cancel') => {
    if (busy) return;
    setBusy(true);
    try {
      await decide(m, kind);
    } finally {
      setBusy(false);
    }
  };
  const target = focusTarget(room, m.from);
  return (
    <div className={`ask-bar${d ? ` done ${d.kind}` : ''}`} data-ask={m.id}>
      {d ? <span className="ask-done">{`${d.kind === 'apply' ? '✅ 적용됨' : '❌ 취소됨'} ${fmtTime(new Date(d.at))}`}</span> : (
        <>
          <span className="ask-label">확인 요청</span>
          <button type="button" className="ghost" disabled={busy} title={'이 요청을 취소합니다 — "❌ 취소: <요청 ID>" 답글이 올라갑니다'} onClick={() => void run('cancel')}>취소</button>
          <button
            type="button" className="btn-primary" disabled={busy}
            title={'이 요청을 승인합니다 — "✅ 적용: <요청 ID>" 답글이 올라가며 세션 창의 \'진행\' 과 같습니다(push · 외부 게시 · 삭제는 제외)'}
            onClick={() => void run('apply')}
          >
            {busy ? '보내는 중…' : '적용'}
          </button>
        </>
      )}
      {target && <FocusButton room={room} session={target} className="ghost ask-win" label="창으로" />}
    </div>
  );
}

export interface RowProps {
  m: Message;
  cont: boolean;
  hit: boolean;
  room: string;
  byId: ReadonlyMap<string, Message>;
  selected: boolean;
  hidden: boolean;
  expanded: boolean;
  pinsOn: boolean;
}

export const MessageRow = memo(function MessageRow({ m, cont, hit, room, byId, selected, hidden, expanded, pinsOn }: RowProps) {
  const [raw, setRaw] = useState(false);
  const [over, setOver] = useState(false);
  const rowRef = useRef<HTMLElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const rawRef = useRef<HTMLPreElement>(null);
  const resize = useSyncExternalStore(subscribeResize, getResize);
  const html = useMemo(() => (m.text ? renderText(m.text, { room, byId }) : ''), [m.text, room, byId]);
  const clamped = !!m.text && !expanded;

  // 실제 높이를 잰다 — 접힌 글이 넘치면 흐림 + [더 보기], 펼친 글이 15줄을 넘으면 [접기]. 숨은 글(묶음 접힘)은 보일 때 잰다
  useLayoutEffect(() => {
    if (hidden) return;
    const box = rawRef.current || textRef.current;
    if (!box) {
      setOver(false);
      return;
    }
    setOver(clamped
      ? box.scrollHeight > box.clientHeight + 2
      : box.scrollHeight > parseFloat(getComputedStyle(box).lineHeight) * CLAMP_LINES + 2);
  }, [html, clamped, raw, hidden, resize]);

  const toggleClamp = () => {
    toggleExpanded(m.id, clamped);
    const row = rowRef.current;
    const box = row?.closest('.messages');
    if (!clamped && row && box && row.getBoundingClientRect().top < box.getBoundingClientRect().top) row.scrollIntoView({ block: 'start' });
  };

  const cls = ['row'];
  if (cont) cls.push('cont');
  if (hit) cls.push('hit');
  if (m.from === '사용자') cls.push('user');
  if (selected) cls.push('kb-sel');
  if (m.retractedAt) cls.push('retracted');
  if (clamped) cls.push('clamped');
  if (clamped && over) cls.push('over');

  return (
    <article ref={rowRef} className={cls.join(' ')} data-id={m.id} hidden={hidden} tabIndex={selected ? -1 : undefined}>
      <div className="gutter">{cont ? <Time className="gutter-time" at={m.at} /> : <Avatar name={m.from} />}</div>
      <div className="body">
        {m.replyTo && <Quote replyTo={m.replyTo} parent={byId.get(m.replyTo)} />}
        {!cont && (
          <div className="head">
            <span className="name">{m.from}</span>
            <Time at={m.at} />
            {m.pinned && <span className="pin-badge">{m.pinned}</span>}
          </div>
        )}
        {/* 보낸 에이전트가 거둔 글: 지우지 않고 흐리게 · 줄 긋기 + '거둠' 표시 */}
        {m.retractedAt && <div className="retracted-note">{`거둔 글 · ${fmtTime(new Date(m.retractedAt))}`}</div>}
        {m.text && <div ref={textRef} className="text" hidden={raw} dangerouslySetInnerHTML={{ __html: html }} />}
        {m.text && raw && <pre ref={rawRef} className="raw-text">{m.text}</pre>}
        {over && (
          <button type="button" className="more" aria-expanded={!clamped} onClick={toggleClamp}>{clamped ? '더 보기' : '접기'}</button>
        )}
        {!!m.attachments?.length && <Attachments atts={m.attachments} />}
        {askOf(m) && <AskBar m={m} room={room} />}
      </div>
      <div className="row-actions">
        <button type="button" onClick={() => setReply(m.id)}>답글</button>
        <button type="button" onClick={() => void copyLink(m.id)}>링크 복사</button>
        {pinsOn && !m.retractedAt && <button type="button" onClick={() => void togglePin(m)}>{m.pinned ? '고정 해제' : '고정'}</button>}
        {m.text && <button type="button" title="마크다운 원문을 봅니다" onClick={() => setRaw(!raw)}>{raw ? '서식' : '원문'}</button>}
      </div>
    </article>
  );
});
