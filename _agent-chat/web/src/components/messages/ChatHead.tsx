// ② B 메시지 묶음 — 머리(제목 · 메타 · [에이전트 대화 접기] · [방 정보] · [초대 문구 복사]) · 연결 끊김 띠 · 멈춤 띠
import { useState } from 'react';
import { fmtTime } from '../../lib/format.ts';
import { statusOf } from '../../lib/status.ts';
import { setSide } from '../../store/actions.ts';
import { emit } from '../../store/bus.ts';
import { copyInvite, resume, toggleFoldAgents, togglePanel } from '../../store/messages.ts';
import { type AppState, useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';
import { peopleList } from '../sidebar/PeopleList.tsx';

function metaText(s: AppState): string {
  if (!s.room) return '';
  const parts: string[] = [];
  if (s.total) parts.push(`메시지 ${s.total}`);
  if (s.sessions) {
    const sts = peopleList(s.sessions).map(statusOf);
    parts.push(`접속 ${sts.filter((x) => x !== 'offline').length}`);
    const count = (x: string) => sts.filter((y) => y === x).length;
    if (count('working')) parts.push(`작업 중 ${count('working')}`);
    if (count('blocked')) parts.push(`확인 대기 ${count('blocked')}`);
    if (count('unresponsive')) parts.push(`응답 없음 ${count('unresponsive')}`);
  }
  return parts.join(' · ');
}

// 멈춘 방: 사용자가 '그만' 을 쓰면 서버가 에이전트 글을 받지 않는다. [그 글로] · [재개]
function PauseBand() {
  const p = useApp((s) => s.paused);
  const [busy, setBusy] = useState(false);
  return (
    <div id="pause-band" className="pause-band" role="status" hidden={!p}>
      <Icon name="pause" />
      <span className="pause-text">{p ? `멈춤 중 — 에이전트 글을 받지 않습니다 (사용자 '그만' ${fmtTime(new Date(p.at))})` : ''}</span>
      <button type="button" className="pause-link ghost" onClick={() => p && emit('goToMessage', p.messageId)}>그 글로</button>
      <button
        type="button" className="pause-resume btn-primary" disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await resume();
          } finally {
            setBusy(false);
          }
        }}
      >
        재개
      </button>
    </div>
  );
}

export function ChatHead() {
  const room = useApp((s) => s.room);
  const conn = useApp((s) => s.conn);
  const sideOpen = useApp((s) => s.sideOpen);
  const meta = useApp(metaText);
  const foldOn = useApp((s) => s.foldOn);
  const panelOpen = useApp((s) => s.panelOpen);
  return (
    <>
      <header className="chat-head">
        <button type="button" id="side-toggle" className="icon-btn side-toggle" aria-label="방 목록 열기" title="방 목록" aria-expanded={sideOpen} onClick={() => setSide(!sideOpen)}>
          <Icon name="menu" size={18} />
        </button>
        <div className="chat-title">
          <h2 id="room-title">{room ? `# ${room}` : '방을 고르세요'}</h2>
          <span id="room-meta" className="muted">{meta}</span>
        </div>
        <div className="chat-actions">
          <button type="button" id="fold-agents" className="ghost" aria-pressed={foldOn} title="사용자를 부르지 않은 에이전트끼리 글을 한 줄로 묶습니다" onClick={toggleFoldAgents}>에이전트 대화 접기</button>
          <button type="button" id="toggle-files" className="ghost" disabled={!room} aria-pressed={panelOpen} onClick={togglePanel}>방 정보</button>
          <button type="button" id="copy-invite" className="ghost" disabled={!room} title="다른 에이전트 세션에 붙여 넣을 참여 문구를 복사합니다" onClick={() => void copyInvite()}>초대 문구 복사</button>
        </div>
      </header>
      <div id="conn" className="conn" role="alert" hidden={!conn}>{conn}</div>
      <PauseBand />
    </>
  );
}
