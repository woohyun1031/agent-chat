// ② C 패널 묶음 — 방 정보: 고정 · 임무 보드 · 방 문서 · 첨부
import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { ep } from '../../api/endpoints.ts';
import type { AppState } from '../../store/state.ts';
import { attachmentUrl, enc, fmtSize } from '../../lib/format.ts';
import { snippet } from '../../lib/markdown.ts';
import { emit } from '../../store/bus.ts';
import { store, useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';

const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const TASK_LABEL: Record<string, string> = { todo: '할 일', doing: '진행', blocked: '막힘', done: '끝' };

// 고정 · 임무를 아직 못 받았거나(불러오는 중) · 서버가 기능을 갖추기 전(404)이거나 · 조회가 실패했을 때의 안내
function extrasNote(s: AppState, name: 'pins' | 'tasks', label: string): string {
  if (s.extrasFailed.has(name)) return `${label} 불러오지 못했습니다 — 잠시 뒤 다시 시도합니다`;
  if (s[name] === undefined) return '불러오는 중…';
  return `서버가 ${label} 갖추면 표시됩니다`;
}

function PinList() {
  const room = useApp((s) => s.room);
  const pins = useApp((s) => s.pins);
  const note = useApp((s) => extrasNote(s, 'pins', '고정 기능을'));
  return (
    <ul id="pin-list" className="file-list">
      {!pins ? <li className="muted">{note}</li> : !pins.length
        ? <li className="muted">고정한 글이 없습니다 — 첫 줄을 "결정:" · "계약:" 으로 쓰거나 글의 [고정]</li>
        : pins.map((p) => (
          <li key={p.messageId}>
            <a
              href={`#${enc(room || '')}/${p.messageId}`}
              onClick={(e) => {
                e.preventDefault();
                emit('goToMessage', p.messageId);
              }}
            >
              <span className="pin-badge">{p.kind}</span>{` ${p.message ? snippet(p.message) : p.messageId}`}
              <span className="sub">{`${p.message?.from ?? ''} · ${new Date(p.pinnedAt).toLocaleString('ko-KR')}`}</span>
            </a>
          </li>
        ))}
    </ul>
  );
}

function TaskList() {
  const tasks = useApp((s) => s.tasks);
  const note = useApp((s) => extrasNote(s, 'tasks', '임무 보드를'));
  return (
    <ul id="task-list" className="file-list task-list">
      {!tasks ? <li className="muted">{note}</li> : !tasks.length ? <li className="muted">열린 임무가 없습니다</li> : tasks.map((t) => {
        const sub = [t.owner || '담당 없음'];
        if (t.files?.length) sub.push(t.files.join(', '));
        if (t.commit) sub.push(t.commit.slice(0, 7));
        return (
          <li key={t.id} className={`task ${t.status}`}>
            <div className="task-top">
              <span className={`task-status ${t.status}`}>{TASK_LABEL[t.status] || t.status}</span>
              <span className="task-title">{`#${t.id} ${t.title}`}</span>
            </div>
            <span className="sub">{sub.join(' · ')}</span>
          </li>
        );
      })}
    </ul>
  );
}

interface DocFile {
  name: string;
  size: number;
  mtime: string;
}
// 방 폴더 문서 — 패널을 열 때 · 열린 채 방을 바꿀 때 읽는다
function DocList({ room }: { room: string | null }) {
  const [docs, setDocs] = useState<{ files: DocFile[] } | { error: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    const gen = store.get().gen;
    api<{ files: DocFile[] }>(ep.files(room)).then(
      (r) => gen === store.get().gen && setDocs(r),
      (e: Error) => setDocs({ error: e.message }),
    );
  }, [room]);
  return (
    <ul id="doc-list" className="file-list">
      {!docs ? null : 'error' in docs ? <li className="muted">{`문서를 못 읽었습니다: ${docs.error}`}</li> : !docs.files.length
        ? <li className="muted">방 폴더에 문서가 없습니다</li>
        : docs.files.map((f) => (
          <li key={f.name}>
            <a href={`/api/rooms/${enc(room || '')}/files/${enc(f.name)}`} target="_blank" rel="noopener">
              {f.name}<span className="sub">{`${fmtSize(f.size)} · ${new Date(f.mtime).toLocaleString('ko-KR')}`}</span>
            </a>
          </li>
        ))}
    </ul>
  );
}

// 불러온 메시지의 첨부(최근 것 먼저)
function AttachmentList() {
  const messages = useApp((s) => s.messages);
  const items = [...messages].reverse().flatMap((m) => (m.attachments || []).map((a) => ({ m, a })));
  return (
    <ul id="att-list" className="file-list">
      {!items.length ? <li className="muted">불러온 메시지에 첨부가 없습니다</li> : items.map(({ m, a }) => (
        <li key={a.id}>
          <a href={attachmentUrl(a.id)} {...(INLINE_TYPES.has(a.type) ? { target: '_blank', rel: 'noopener' } : { download: a.name })}>
            {a.name}<span className="sub">{`${m.from} · ${new Date(m.at).toLocaleString('ko-KR')} · ${fmtSize(a.size)}`}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Panel() {
  const open = useApp((s) => s.panelOpen);
  const room = useApp((s) => s.room);
  return (
    <aside id="panel" className="panel" hidden={!open} aria-labelledby="panel-title">
      <header className="panel-head">
        <h3 id="panel-title">방 정보</h3>
        <button type="button" id="panel-close" className="icon-btn" aria-label="닫기" title="닫기 (Esc)" onClick={() => store.set({ panelOpen: false })}>
          <Icon name="x" />
        </button>
      </header>
      <div id="files" className="files">
        <h4>고정 <span className="muted">— 결정 · 계약 · 손 고정</span></h4>
        <PinList />
        <h4>임무 <span className="muted">— 열린 것 · 최근 끝난 것</span></h4>
        <TaskList />
        <h4>방 문서 <span className="muted">— 방 폴더</span></h4>
        {open ? <DocList key={room ?? ''} room={room} /> : <ul id="doc-list" className="file-list" />}
        <h4>첨부 <span className="muted">— 대화에 올린 파일</span></h4>
        {open ? <AttachmentList /> : <ul id="att-list" className="file-list" />}
      </div>
    </aside>
  );
}
