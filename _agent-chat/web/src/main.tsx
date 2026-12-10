import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { parseHash } from './lib/hash.ts';
import { LS_THEME, lsGet } from './lib/storage.ts';
import { emit } from './store/bus.ts';
import { openLink } from './store/messages.ts';
import { startPolling } from './store/poller.ts';
import './style.css';

// 테마는 그리기 전에 붙인다(깜빡임 없이). 없으면 시스템 설정을 따른다
const theme = lsGet(LS_THEME);
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;

// index.html 의 <div class="app" id="app"> 안에 그린다 — .app 격자 배치를 style.css 그대로 쓴다
createRoot(document.getElementById('app') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// 주소: #방  또는  #방/메시지ID — 처음 열 때와 주소가 바뀔 때 그 방 · 그 글로
const start = parseHash(location.hash);
void startPolling(start.room || null).then((first) => {
  if (first) emit('focusComposer');
  if (start.id && first === start.room) setTimeout(() => emit('goToMessage', start.id as string));
});
addEventListener('hashchange', () => {
  const { room, id } = parseHash(location.hash);
  if (room) void openLink(room, id);
});
