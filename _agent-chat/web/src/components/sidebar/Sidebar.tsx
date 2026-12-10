// ② A 사이드바 — RoomList · PeopleList · ManagedAgentList · SideFoot(MeField · NotifyToggle · ThemeToggle · ShutdownButton)
// 창: RoomDialog(새 방) · AgentDialog(에이전트 추가)
import { emit } from '../../store/bus.ts';
import { statusOf } from '../../lib/status.ts';
import { useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';
import { AgentDialog } from './AgentDialog.tsx';
import { ManagedAgentList } from './ManagedAgentList.tsx';
import { peopleList, PeopleList, RemoveOfflineButton } from './PeopleList.tsx';
import { RoomDialog } from './RoomDialog.tsx';
import { RoomList } from './RoomList.tsx';
import { SideFoot } from './SideFoot.tsx';

export function Sidebar() {
  const room = useApp((s) => s.room);
  const off = useApp((s) => s.serverOff);
  // 제목 줄 [×]: 나감이 둘 이상일 때만 — 하나면 그 줄의 [×] 로 충분하다
  const offline = useApp((s) => (s.room && s.sessions ? peopleList(s.sessions).filter((x) => statusOf(x) === 'offline').length : 0));
  return (
    <aside className="side" aria-label="대화방 목록">
      <div className="side-head">
        <h1>에이전트 대화방</h1>
      </div>
      <nav className="side-section">
        <div className="side-label">
          <span>방</span>
          <button type="button" id="new-room" className="icon-btn" title="새 방 만들기" aria-label="새 방 만들기" onClick={() => emit('openRoomDialog')}>
            <Icon name="plus" />
          </button>
        </div>
        <RoomList />
        <div className="side-label people-label">
          <span>이 방 에이전트</span>
          <span className="side-actions">
            <RemoveOfflineButton room={room} session={null} className="icon-btn" hidden={offline < 2} label={`나간 에이전트 ${offline}명 목록에서 지우기`} />
            <button
              type="button" id="new-agent" className="icon-btn" title="Claude Code 에이전트 추가" aria-label="에이전트 추가"
              disabled={!room || off} onClick={() => emit('openAgentDialog')}
            >
              <Icon name="plus" />
            </button>
          </span>
        </div>
        <PeopleList />
        <ManagedAgentList />
      </nav>
      <SideFoot />
    </aside>
  );
}

// 사이드바 묶음의 창들 — App 이 .app 끝에 놓는다
export function SidebarDialogs() {
  return (
    <>
      <RoomDialog />
      <AgentDialog />
    </>
  );
}
