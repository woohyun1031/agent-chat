// 사이드바 아래: 내 이름 · 알림 · 테마 · 서버 끄기
import { useEffect, useState, useSyncExternalStore } from 'react';
import { LS_ME, LS_THEME, lsSet } from '../../lib/storage.ts';
import { shutdownServer } from '../../store/actions.ts';
import { canNotify, notifyOn, toggleNotify } from '../../store/notify.ts';
import { store, useApp } from '../../store/state.ts';
import { Avatar } from '../Avatar.tsx';
import { Icon } from '../Icon.tsx';

function MeField() {
  const me = useApp((s) => s.me);
  const [value, setValue] = useState(me);
  useEffect(() => setValue(me), [me]);
  // 옛 화면처럼 'change'(입력을 마칠 때)에만 반영한다 — 강조(나를 부른 메시지)가 이름에 따라 바뀐다
  const commit = () => {
    const next = value.trim() || '사용자';
    setValue(next);
    lsSet(LS_ME, next);
    store.set({ me: next });
  };
  return (
    <label className="me-field" title="이 화면에서 보낼 때 쓰는 이름">
      <Avatar id="me-avatar" name={me.trim() || '사용자'} size="sm" />
      <input
        id="me" type="text" maxLength={40} autoComplete="off" aria-label="내 이름" value={value}
        onChange={(e) => setValue(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}

function NotifyToggle() {
  const [, force] = useState(0);
  if (!canNotify()) return <button type="button" id="notify" className="side-btn" hidden>알림 켜기</button>;
  const denied = Notification.permission === 'denied';
  const onNow = notifyOn();
  return (
    <button
      type="button" id="notify" className="side-btn" aria-pressed={onNow} disabled={denied}
      title={denied ? '브라우저 사이트 설정에서 알림을 허용하면 켤 수 있습니다' : '나를 부른 메시지(@이름 · @all)가 오면, 이 창을 보고 있지 않을 때 브라우저 알림을 띄웁니다'}
      onClick={async () => {
        await toggleNotify();
        force((n) => n + 1);
      }}
    >
      {denied ? '알림 차단됨' : onNow ? '알림 켜짐' : '알림 켜기'}
    </button>
  );
}

/* ---------- 테마(라이트 · 다크): 고른 것은 <html data-theme> 와 이 브라우저에 기억, 없으면 시스템 설정 ---------- */
const darkQuery = () => matchMedia('(prefers-color-scheme: dark)');
const themeSubs = new Set<() => void>();
const subscribeTheme = (fn: () => void) => {
  const q = darkQuery();
  themeSubs.add(fn);
  q.addEventListener('change', fn);
  return () => {
    themeSubs.delete(fn);
    q.removeEventListener('change', fn);
  };
};
const currentTheme = () => document.documentElement.dataset.theme || (darkQuery().matches ? 'dark' : 'light');

export function applyTheme(theme: string | null): void {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  for (const fn of themeSubs) fn();
}

function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme);
  const dark = theme === 'dark';
  return (
    <button
      type="button" id="theme" className="side-btn" aria-pressed={dark}
      title={`지금 ${dark ? '다크' : '라이트'} — 누르면 바꾸고 이 브라우저에 기억합니다`}
      onClick={() => {
        const next = dark ? 'light' : 'dark';
        lsSet(LS_THEME, next);
        applyTheme(next);
      }}
    >
      <Icon name={dark ? 'sun' : 'moon'} size={15} />{dark ? ' 라이트 모드' : ' 다크 모드'}
    </button>
  );
}

function ShutdownButton() {
  const off = useApp((s) => s.serverOff);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button" id="shutdown" className="side-btn danger" disabled={off || busy}
      title="서버를 끄고 서버 창(start-chat)을 닫습니다. 에이전트 대화도 멈춥니다"
      onClick={async () => {
        setBusy(true);
        try {
          await shutdownServer();
        } finally {
          setBusy(false);
        }
      }}
    >
      {off ? '서버 꺼짐' : '서버 끄기'}
    </button>
  );
}

export function SideFoot() {
  return (
    <div className="side-foot">
      <MeField />
      <NotifyToggle />
      <ThemeToggle />
      <ShutdownButton />
    </div>
  );
}
