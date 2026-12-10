// 메시지 묶음(B) 동작 — 원문 가져오기 · 메시지 링크 열기 · 답글 · 링크 복사 · 고정 · 확인 요청 결정 · 재개 · 접기
import { api } from '../api/client.ts';
import { ep } from '../api/endpoints.ts';
import type { Message, Pin } from '../api/types.ts';
import { enc } from '../lib/format.ts';
import { LS_FOLD, lsSet } from '../lib/storage.ts';
import { emit } from './bus.ts';
import { loadRoomExtras, poll, selectRoom, setStatus } from './poller.ts';
import { store } from './state.ts';

// 불러온 범위 밖의 글(답글 원문 · 링크) — 방 · ID 마다 한 번만 묻는다. 못 찾으면 null
const fetched = new Map<string, Promise<Message | null>>();
export function fetchMessage(id: string, room = store.get().room): Promise<Message | null> {
  if (!room) return Promise.resolve(null);
  const key = `${room}\n${id}`;
  let p = fetched.get(key);
  if (!p) {
    p = api<Message>(ep.message(room, id)).catch(() => null);
    fetched.set(key, p);
  }
  return p;
}

// 본문 속 메시지 링크 · 주소의 #방/ID — 다른 방이면 열고, 그 글로 간다
export async function openLink(room: string | null, id: string | null): Promise<void> {
  const s = store.get();
  if (room && room !== s.room) {
    if (!s.rooms.some((r) => r.name === room)) {
      setStatus(`없는 방입니다: ${room}`, true);
      return;
    }
    await selectRoom(room);
  }
  if (id) setTimeout(() => emit('goToMessage', id)); // 새 방의 줄이 그려진 뒤
  const cur = store.get().room;
  if (cur) history.replaceState(null, '', `#${enc(cur)}`);
}

export function setReply(id: string): void {
  if (!store.get().byId.has(id)) return;
  store.set({ replyTo: id });
  emit('focusComposer');
}

// 클립보드 API 가 막히면(창 포커스 없음 · 권한) 숨긴 입력칸을 골라 복사 명령으로 한 번 더 시도한다
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      /* 아래에서 실패로 알린다 */
    }
    ta.remove();
    return ok;
  }
}

// 붙여 넣으면 그 메시지로 가는 링크가 된다(에이전트는 주소 끝의 메시지 ID 로 원문을 찾는다)
export async function copyLink(id: string): Promise<void> {
  const url = `${location.origin}/#${enc(store.get().room || '')}/${id}`;
  try {
    await navigator.clipboard.writeText(url);
    setStatus('메시지 링크를 복사했습니다. 입력창에 붙여 넣으면 링크가 됩니다.');
  } catch {
    prompt('아래 링크를 복사하세요', url);
  }
}

export async function copyInvite(): Promise<void> {
  const { info, room } = store.get();
  const root = info?.root || '에이전트 공유 작업 폴더';
  const text = `공유 작업 폴더 "${root}" 의 AGENTS.md 를 읽고 "${room}" 대화방에 참여해 줘.`;
  try {
    await navigator.clipboard.writeText(text);
    setStatus('초대 문구를 복사했습니다. 에이전트 세션에 붙여 넣으세요.');
  } catch {
    prompt('아래 문구를 복사하세요', text);
  }
}

/* ---------- 고정 ---------- */
function setPinned(id: string, kind: string | null): void {
  const s = store.get();
  const m = s.byId.get(id);
  if (!m || (m.pinned || null) === (kind || null)) return;
  const messages = s.messages.map((x) => (x.id === id ? { ...x, pinned: kind } : x));
  store.set({ messages, byId: new Map(messages.map((x) => [x.id, x])) });
}
export async function togglePin(m: Message): Promise<void> {
  const room = store.get().room;
  if (!room) return;
  try {
    const { pin } = await api<{ pin: Pin | null }>(ep.pin(room, m.id), { method: 'POST', json: { pinned: !m.pinned } });
    if (room !== store.get().room) return;
    setPinned(m.id, pin?.kind ?? null);
    void loadRoomExtras();
  } catch (e) {
    setStatus(`고정을 바꾸지 못했습니다: ${(e as Error).message}`, true);
  }
}

/* ---------- 확인 요청 [적용] · [취소] ---------- */
// 그 글에 사용자 답글 "✅ 적용: <요청 ID>" · "❌ 취소: <요청 ID>" 를 올린다(보낸이는 늘 '사용자' — 서버가 화면 요청에서만 받는다)
export async function decide(m: Message, kind: 'apply' | 'cancel'): Promise<void> {
  const room = store.get().room;
  if (!room) return;
  try {
    const text = `${kind === 'apply' ? '✅ 적용' : '❌ 취소'}: ${m.id}`;
    await api(ep.messages(room), { method: 'POST', json: { from: '사용자', text, replyTo: m.id } });
    await poll();
  } catch (e) {
    setStatus(`결정을 보내지 못했습니다: ${(e as Error).message}`, true);
  }
}

// 멈춘 방 [재개]
export async function resume(): Promise<void> {
  const room = store.get().room;
  if (!room) return;
  try {
    await api(ep.messages(room), { method: 'POST', json: { from: '사용자', text: '재개' } });
    await poll();
  } catch (e) {
    setStatus(`재개하지 못했습니다: ${(e as Error).message}`, true);
  }
}

/* ---------- 접기 ---------- */
export function toggleFoldAgents(): void {
  const on = !store.get().foldOn;
  lsSet(LS_FOLD, on ? 'on' : 'off');
  store.set({ foldOn: on });
}
const toggled = (set: ReadonlySet<string>, key: string, open?: boolean) => {
  const next = new Set(set);
  if (open ?? !next.has(key)) next.add(key);
  else next.delete(key);
  return next;
};
export const toggleFold = (key: string, open?: boolean) => store.set({ openFolds: toggled(store.get().openFolds, key, open) });
export const toggleExpanded = (id: string, open: boolean) => store.set({ expanded: toggled(store.get().expanded, id, open) });
export const togglePanel = () => store.set({ panelOpen: !store.get().panelOpen });
