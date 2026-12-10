// ② A 사이드바 자리 — RoomList · PeopleList · ManagedAgentList · SideFoot(MeField · NotifyToggle · ThemeToggle · ShutdownButton)
// ①단계는 옛 index.html 과 같은 DOM(id · class)만 둔다. 담당은 이 폴더(components/sidebar/**) 안에서만 고친다
import { Icon } from '../Icon.tsx';

export function Sidebar() {
  return (
    <aside className="side" aria-label="대화방 목록">
      <div className="side-head">
        <h1>에이전트 대화방</h1>
      </div>
      <nav className="side-section">
        <div className="side-label">
          <span>방</span>
          <button type="button" id="new-room" className="icon-btn" title="새 방 만들기" aria-label="새 방 만들기">
            <Icon name="plus" />
          </button>
        </div>
        <ul id="room-list" />
        <div className="side-label people-label">
          <span>이 방 에이전트</span>
          <button type="button" id="new-agent" className="icon-btn" title="Claude Code 에이전트 추가" aria-label="에이전트 추가" disabled>
            <Icon name="plus" />
          </button>
        </div>
        <ul id="people" className="people" />
        <ul id="managed-agents" className="managed-agents" aria-label="서버가 띄운 에이전트" />
      </nav>
      <div className="side-foot">
        <label className="me-field" title="이 화면에서 보낼 때 쓰는 이름">
          <span id="me-avatar" className="avatar sm" aria-hidden="true" />
          <input id="me" type="text" maxLength={40} autoComplete="off" aria-label="내 이름" />
        </label>
        <button type="button" id="notify" className="side-btn" aria-pressed="false">알림 켜기</button>
        <button type="button" id="theme" className="side-btn" aria-pressed="false">다크 모드</button>
        <button type="button" id="shutdown" className="side-btn danger" title="서버를 끄고 서버 창(start-chat)을 닫습니다. 에이전트 대화도 멈춥니다">서버 끄기</button>
      </div>
    </aside>
  );
}
