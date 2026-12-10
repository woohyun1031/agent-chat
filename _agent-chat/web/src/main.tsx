import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { parseHash } from './lib/hash.ts';
import { LS_THEME, lsGet } from './lib/storage.ts';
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

void startPolling(parseHash(location.hash).room || null);
