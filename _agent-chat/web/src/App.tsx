// 화면 배치 — 옛 index.html 의 .app 안쪽과 같은 순서 · id · class(style.css 와 Playwright 셀렉터가 그대로 통한다).
// 각 묶음은 ②단계 담당이 자기 폴더만 고친다: sidebar(A) · messages(B) · composer · panel · modals(C).
// 이 파일 · store/* · style.css 는 ① 담당 소유 — 고칠 일이 있으면 ① 담당에게 요청
import { Composer } from './components/composer/Composer.tsx';
import { ChatHead } from './components/messages/ChatHead.tsx';
import { MessageList } from './components/messages/MessageList.tsx';
import { Modals } from './components/modals/Modals.tsx';
import { Panel } from './components/panel/Panel.tsx';
import { Sidebar } from './components/sidebar/Sidebar.tsx';

export function App() {
  return (
    <>
      <Sidebar />
      <div id="scrim" className="scrim" hidden />
      <main className="chat" id="chat">
        <ChatHead />
        <MessageList />
        <Composer />
      </main>
      <Panel />
      <Modals />
    </>
  );
}
