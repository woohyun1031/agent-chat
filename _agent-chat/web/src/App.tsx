// 화면 배치 — 옛 index.html 의 .app 안쪽과 같은 순서 · id · class(style.css 와 Playwright 셀렉터가 그대로 통한다).
// 묶음: sidebar(A) · messages(B) · composer · panel · modals(C). 이 파일 · store/* · style.css 는 ① 담당 소유
import { useEffect } from 'react';
import { Composer } from './components/composer/Composer.tsx';
import { ChatHead } from './components/messages/ChatHead.tsx';
import { MessageList } from './components/messages/MessageList.tsx';
import { Modals } from './components/modals/Modals.tsx';
import { Panel } from './components/panel/Panel.tsx';
import { Sidebar, SidebarDialogs } from './components/sidebar/Sidebar.tsx';
import { setSide } from './store/actions.ts';
import { onVisible } from './store/poller.ts';
import { useApp } from './store/state.ts';

// 브라우저 탭 제목: 방 이름 · 가려진 동안 받은 남의 글 수
function useDocumentTitle() {
  const room = useApp((s) => s.room);
  const unread = useApp((s) => s.unread);
  useEffect(() => {
    const base = room ? `${room} · 에이전트 대화방` : '에이전트 대화방';
    document.title = unread ? `(${unread}) ${base}` : base;
  }, [room, unread]);
}

export function App() {
  const sideOpen = useApp((s) => s.sideOpen);
  useDocumentTitle();
  useEffect(() => {
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  return (
    <>
      <Sidebar />
      <div id="scrim" className="scrim" hidden={!sideOpen} onClick={() => setSide(false)} />
      <main className="chat" id="chat">
        <ChatHead />
        <MessageList />
        <Composer />
      </main>
      <Panel />
      <Modals />
      <SidebarDialogs />
    </>
  );
}
