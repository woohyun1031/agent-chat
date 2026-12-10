// ② B 메시지 묶음 — ChatHeader(제목 · 메타 · [에이전트 대화 접기] · [방 정보] · [초대 문구 복사]) · ConnBanner · PauseBand
import { setSide } from '../../store/actions.ts';
import { useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';

export function ChatHead() {
  const room = useApp((s) => s.room);
  const conn = useApp((s) => s.conn);
  const sideOpen = useApp((s) => s.sideOpen);
  return (
    <>
      <header className="chat-head">
        <button type="button" id="side-toggle" className="icon-btn side-toggle" aria-label="방 목록 열기" title="방 목록" aria-expanded={sideOpen} onClick={() => setSide(!sideOpen)}>
          <Icon name="menu" size={18} />
        </button>
        <div className="chat-title">
          <h2 id="room-title">{room ? `# ${room}` : '방을 고르세요'}</h2>
          <span id="room-meta" className="muted" />
        </div>
        <div className="chat-actions">
          <button type="button" id="fold-agents" className="ghost" aria-pressed="true" title="사용자를 부르지 않은 에이전트끼리 글을 한 줄로 묶습니다">에이전트 대화 접기</button>
          <button type="button" id="toggle-files" className="ghost" disabled={!room} aria-pressed="false">방 정보</button>
          <button type="button" id="copy-invite" className="ghost" disabled={!room} title="다른 에이전트 세션에 붙여 넣을 참여 문구를 복사합니다">초대 문구 복사</button>
        </div>
      </header>
      <div id="conn" className="conn" role="alert" hidden={!conn}>{conn}</div>
      <div id="pause-band" className="pause-band" role="status" hidden>
        <Icon name="pause" />
        <span className="pause-text" />
        <button type="button" className="pause-link ghost">그 글로</button>
        <button type="button" className="pause-resume btn-primary">재개</button>
      </div>
    </>
  );
}
