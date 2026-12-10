// 여러 묶음이 같이 쓰는 화면 동작 — 방 열기 · 만들기 · 삭제, 서버 끄기, [창으로], 사이드바 접기
import { api, type ApiError } from '../api/client.ts';
import { ep } from '../api/endpoints.ts';
import type { Session } from '../api/types.ts';
import { enc } from '../lib/format.ts';
import { parseHash } from '../lib/hash.ts';
import { isOnline } from '../lib/status.ts';
import { LS_DRAFT, LS_SEEN, LS_SEEN_COUNT, lsSet } from '../lib/storage.ts';
import { emit } from './bus.ts';
import { askConfirm } from './confirm.ts';
import { cachedSessions, clearRoom, dropSessions, loadRooms, loadSessions, selectRoom, setStatus, stopPolling } from './poller.ts';
import { store } from './state.ts';

/* ---------- 좁은 화면: 사이드바 접기 ---------- */
export function setSide(open: boolean): void {
  document.body.classList.toggle('side-open', open);
  store.set({ sideOpen: open });
}

/* ---------- 방 ---------- */
export async function openRoom(name: string): Promise<void> {
  if (!name) return;
  setSide(false);
  if (parseHash(location.hash).room !== name) history.replaceState(null, '', `#${enc(name)}`);
  await selectRoom(name);
  emit('focusComposer');
}

export async function createRoom(name: string): Promise<void> {
  await api(ep.rooms(), { method: 'POST', json: { name } });
  await loadRooms();
  void openRoom(name);
}

// 지운 방을 화면 · 저장(읽음 · 초안)에서 빼고, 보던 방이면 다른 방으로 옮긴다(방이 없으면 빈 화면)
async function dropRoom(name: string): Promise<void> {
  const s = store.get();
  const without = <T,>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== name));
  const seen = without(s.seen);
  const seenCount = without(s.seenCount);
  const drafts = without(s.drafts);
  lsSet(LS_SEEN, JSON.stringify(seen));
  lsSet(LS_SEEN_COUNT, JSON.stringify(seenCount));
  lsSet(LS_DRAFT, JSON.stringify(drafts));
  const rooms = s.rooms.filter((r) => r.name !== name);
  store.set({ seen, seenCount, drafts, rooms });
  if (s.room !== name) return;
  const next = rooms[0]?.name;
  if (next) await openRoom(next);
  else {
    clearRoom();
    history.replaceState(null, '', location.pathname);
  }
}

// 방 삭제: 확인 창 → DELETE. 메시지 · 첨부 · 접속 기록은 서버가 지우고, 방 문서 폴더는 _삭제됨-… 으로 이름만 바뀐다
let deleting = false;
export async function deleteRoom(name: string): Promise<void> {
  if (deleting) return;
  const ok = await askConfirm({ title: `'${name}' 방을 삭제할까요?`, text: '메시지와 첨부는 지워지고, 방 문서 폴더는 _삭제됨-… 로 이름만 바뀝니다.', ok: '삭제', danger: true });
  if (!ok) return;
  deleting = true;
  try {
    const { archivedAs } = await api<{ archivedAs: string | null }>(ep.room(name), { method: 'DELETE' });
    await dropRoom(name);
    setStatus(archivedAs ? `'${name}' 삭제됨 · 문서 폴더: ${archivedAs}` : `'${name}' 삭제됨 · 문서 폴더 없음`);
  } catch (e) {
    const err = e as ApiError;
    if (err.status === 404) {
      await dropRoom(name); // 다른 탭 · 다른 곳에서 이미 지웠다
      setStatus(`이미 없는 방입니다: ${name}`, true);
    } else {
      // 409: 방 폴더를 다른 프로그램이 열고 있음(서버 문구에 안내 포함) · 400 · 403 등
      setStatus(`'${name}' 삭제 실패 — ${err.message}`, true);
    }
  } finally {
    deleting = false;
  }
  void loadRooms(); // 서버 목록으로 맞춘다
}

/* ---------- 서버 끄기 ---------- */
// 확인 창 → POST /api/shutdown. 서버는 응답을 보낸 뒤 DB 를 닫고 끝나며, start-chat 창도 닫힌다
export async function shutdownServer(): Promise<boolean> {
  if (store.get().serverOff) return false;
  const ok = await askConfirm({ title: '서버를 끌까요?', text: '서버 창이 닫히고, 기다리던 에이전트의 대화도 멈춥니다. 다시 켜려면 start-chat.cmd 를 실행하세요.', ok: '서버 끄기', danger: true });
  if (!ok) return false;
  try {
    await api(ep.shutdown(), { method: 'POST', json: {} });
  } catch (e) {
    setStatus(`서버를 끄지 못했습니다 — ${(e as Error).message}`, true);
    return false;
  }
  stopPolling();
  store.set({ serverOff: true });
  setStatus('서버를 껐습니다. 다시 켜려면 start-chat.cmd 를 실행한 뒤 이 화면을 새로 고치세요.', true);
  return true;
}

/* ---------- 나간 에이전트를 '이 방 에이전트' 목록에서 지우기 ----------
 * 나감인 것만(서버도 다시 검사해 아니면 409). 글 · 임무는 그대로이고 다시 들어오면 다시 보이므로 확인 창은 띄우지 않는다.
 * s 가 없으면 이 방의 나감 모두. 기준 · 범위: 에이전트 대화방 고도화/응답 없는 에이전트 지우기 — 기준·범위 안.md */
export async function removeOffline(room: string, s: Session | null): Promise<void> {
  try {
    const path = s ? ep.sessionRemove(room, s.id) : ep.sessionsRemoveOffline(room);
    const { removed } = await api<{ removed: string[] }>(path, { method: 'POST', json: {} });
    if (room !== store.get().room) return;
    dropSessions(removed);
    setStatus(s ? `${s.from} 를 목록에서 지웠습니다 — 다시 들어오면 다시 보입니다` : `나간 에이전트 ${removed.length}건을 목록에서 지웠습니다`);
  } catch (e) {
    setStatus(`목록에서 지우지 못했습니다 — ${(e as Error).message}`, true);
    void loadSessions();
  }
}

/* ---------- [창으로]: 그 세션의 터미널 창을 앞으로 ---------- */
// 그 방 · 그 이름의 세션 중 창 정보가 있는 것(접속 중 · 최근 것 우선). 모르면 null
export function focusTarget(room: string, from: string): Session | null {
  if (store.get().focusOff) return null;
  return cachedSessions(room)
    .filter((s) => s.from === from && s.hostPid)
    .sort((a, b) => Number(isOnline(b)) - Number(isOnline(a)) || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0] ?? null;
}

export async function focusAgent(room: string, s: Session): Promise<void> {
  try {
    const r = await api<{ focused?: boolean; flashed?: boolean; title?: string }>(ep.focus(room, s.id), { method: 'POST', json: {} });
    const title = r.title || s.from;
    if (r.focused) setStatus(`'${title}' 창을 앞으로 가져왔습니다. 그 창에서 확인해 주세요`);
    else if (r.flashed) setStatus(`창을 바로 앞으로 가져오지 못했습니다 — 작업표시줄에서 깜빡이는 창('${title}')을 누르세요`, true);
    else setStatus(`${s.from} 의 창을 찾지 못했습니다 — 그 세션 창을 직접 열어 주세요`, true);
  } catch (e) {
    const err = e as ApiError;
    if (err.status === 501) store.set({ focusOff: true }); // 이 서버에서는 못 한다 — 버튼을 모두 숨긴다
    setStatus(`창으로 가지 못했습니다 — ${err.message}`, true);
  }
}
