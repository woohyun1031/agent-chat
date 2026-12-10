// 브라우저 알림: 나를 부른 메시지가 오면, 이 창을 보고 있지 않을 때만
import type { Message } from '../api/types.ts';
import { snippet } from '../lib/markdown.ts';
import { LS_NOTIFY, lsGet, lsSet } from '../lib/storage.ts';
import { emit } from './bus.ts';

export const canNotify = () => typeof window !== 'undefined' && 'Notification' in window;
export const notifyOn = () => canNotify() && Notification.permission === 'granted' && lsGet(LS_NOTIFY) === 'on';

export async function toggleNotify(): Promise<void> {
  if (notifyOn()) {
    lsSet(LS_NOTIFY, 'off');
    return;
  }
  const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  lsSet(LS_NOTIFY, p === 'granted' ? 'on' : 'off');
}

// 이 창을 보고 있을 때는 알리지 않는다(화면의 강조로 충분하다)
export function notify(m: Message, room: string): void {
  if (!notifyOn() || (!document.hidden && document.hasFocus())) return;
  const n = new Notification(`${m.from} → ${room}`, { body: snippet(m).slice(0, 140), tag: m.id });
  n.onclick = () => {
    window.focus();
    emit('goToMessage', m.id);
    n.close();
  };
}
