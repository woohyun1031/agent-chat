/* 서버에서 가져오기 — React 밖에서 돌고 결과는 store 에만 쓴다(옛 app.js 의 주기 · 늦은 응답 버리기 그대로)
 *   메시지 · 세션 2초(창이 가려지면 10초) · 방 목록 5초 · 관리 에이전트 30초
 *   고정 · 임무 · 요약은 패널이 열려 있으면 매번, 아니면 5회에 1번. 한 번에 하나만(inflight)
 * 스크롤 · 알림 · 초점 같은 화면 일은 store 를 구독한 컴포넌트가 한다 */
import { api, ApiError } from '../api/client.ts';
import { ep } from '../api/endpoints.ts';
import type {
  ManagedAgent, Message, MessagesResponse, Participant, Pin, Retraction, Room, ServerInfo, Session, SessionsResponse,
  Summary, Task,
} from '../api/types.ts';
import { askOf } from '../lib/ask.ts';
import { isHit } from '../lib/mention.ts';
import { isOnline } from '../lib/status.ts';
import { LS_SEEN, LS_SEEN_COUNT } from '../lib/storage.ts';
import { notify, notifyAsk } from './notify.ts';
import { type AppState, me, store } from './state.ts';

const LAST = 300;
const visible = () => typeof document === 'undefined' || !document.hidden;

let roomAbort: AbortController | null = null;
let sysKey = 0;

/* ---------- 읽음 ---------- */
// 읽음은 화면이 보일 때만 남긴다. 가려진 동안 받은 것은 돌아왔을 때 읽음이 된다
export function markSeen(room: string | null, id: string | null | undefined): void {
  if (!room || !id || !visible()) return;
  const s = store.get();
  const patch: Partial<AppState> = {};
  if ((s.seen[room] || '') < id) {
    patch.seen = { ...s.seen, [room]: id };
    localStorage.setItem(LS_SEEN, JSON.stringify(patch.seen));
  }
  const count = s.rooms.find((r) => r.name === room)?.count;
  if (count != null && (s.seenCount[room] ?? -1) < count) {
    patch.seenCount = { ...s.seenCount, [room]: count };
    localStorage.setItem(LS_SEEN_COUNT, JSON.stringify(patch.seenCount));
  }
  store.set(patch);
}

/* ---------- 서버 정보 · 방 목록 ---------- */
export async function loadInfo(): Promise<void> {
  try {
    store.set({ info: await api<ServerInfo>(ep.info()) });
  } catch {
    /* 없어도 동작한다 */
  }
}

export async function loadRooms(): Promise<void> {
  try {
    const { rooms } = await api<{ rooms: Room[] }>(ep.rooms());
    store.set({ rooms });
    const s = store.get();
    if (s.room && visible()) markSeen(s.room, s.seen[s.room]);
  } catch (e) {
    if (!store.get().serverOff) setStatus(`방 목록을 못 읽었습니다: ${(e as Error).message}`, true);
  }
}

export function setStatus(text: string, error = false): void {
  store.set({ status: { text, error } });
}

/* ---------- 메시지 ---------- */
function indexOf(messages: Message[]): Map<string, Message> {
  return new Map(messages.map((m) => [m.id, m]));
}

// 새로 받은 글을 끝에 붙인다(이미 있는 것은 뺀다)
export function addFresh(msgs: Message[]): void {
  const s = store.get();
  const fresh = msgs.filter((m) => !s.byId.has(m.id));
  if (!fresh.length) return;
  const messages = [...s.messages, ...fresh];
  let participants = s.participants;
  for (const m of fresh) participants = [m.from, ...participants.filter((p) => p !== m.from)];
  const others = fresh.filter((m) => m.from !== s.me).length;
  store.set({
    messages,
    byId: indexOf(messages),
    total: s.total + fresh.length,
    participants,
    unread: visible() ? s.unread : s.unread + others,
  });
  markSeen(s.room, fresh[fresh.length - 1].id);
  // 막 도착한 남의 글만 알린다(방을 열 때 불러온 지난 글로는 알리지 않는다)
  const who = me();
  for (const m of fresh) {
    if (m.from === who || !s.room) continue;
    if (askOf(m)) notifyAsk(m, s.room);
    if (isHit(m, who)) notify(m, s.room);
  }
}

// 이미 받은 글이 나중에 거둬지면 그 글만 바꾼다(폴링 응답의 retractions)
export function applyRetractions(list: Retraction[] | undefined): void {
  const s = store.get();
  const changed = (list || []).filter(({ id }) => {
    const m = s.byId.get(id);
    return m && !m.retractedAt;
  });
  if (!changed.length) return;
  const at = new Map(changed.map((r) => [r.id, r.retractedAt]));
  const messages = s.messages.map((m) => (at.has(m.id) ? { ...m, retractedAt: at.get(m.id) } : m));
  store.set({ messages, byId: indexOf(messages) });
}

export async function loadRoom(): Promise<void> {
  const { gen, room } = store.get();
  if (!room) return;
  const signal = roomAbort?.signal;
  const [{ messages }, parts] = await Promise.all([
    api<MessagesResponse>(ep.messages(room, { last: LAST }), { signal }),
    api<{ participants: Participant[] }>(ep.participants(room), { signal }).catch(() => ({ participants: [] })),
  ]);
  if (gen !== store.get().gen) return;
  const entry = store.get().rooms.find((r) => r.name === room);
  store.set({
    loading: false,
    messages,
    byId: indexOf(messages),
    participants: parts.participants.map((p) => p.from),
    total: Math.max(entry?.count ?? 0, messages.length),
  });
  markSeen(room, messages[messages.length - 1]?.id);
  void loadRoomExtras();
}

/* ---------- 세션 · 멈춤 ---------- */
const sessionCache = new Map<string, { at: number; list: Session[] }>(); // 방 → 마지막 세션 목록([창으로] 대상 찾기)
export const cachedSessions = (room: string) => sessionCache.get(room)?.list || [];

function applySessions(list: Session[], rest: Omit<SessionsResponse, 'sessions'>): void {
  const s = store.get();
  const prev = s.sessionOnline;
  const notes = [...s.sysNotes];
  if (prev) {
    const lastId = s.messages[s.messages.length - 1]?.id ?? null;
    for (const x of list) {
      // 들어옴 · 나감은 '나감(offline)' 전이로만 판단한다 — 대기 중 ↔ 작업 중 사이는 안내하지 않는다
      const was = prev.get(x.id) ?? false;
      const now = isOnline(x);
      if (now && !was) notes.push({ key: ++sysKey, afterId: lastId, text: `${x.from} 들어왔습니다`, on: true, at: new Date().toISOString() });
      if (!now && was) notes.push({ key: ++sysKey, afterId: lastId, text: `${x.from} 나갔습니다`, on: false, at: new Date().toISOString() });
    }
  }
  if (s.room) sessionCache.set(s.room, { at: Date.now(), list });
  const paused = rest.paused || null;
  store.set({
    sessionOnline: new Map(list.map((x) => [x.id, isOnline(x)])),
    sessions: list,
    sessionsError: '',
    sysNotes: notes,
    leader: rest.leader ?? null,
    summaryDue: rest.summaryDue ?? null,
    paused: JSON.stringify(paused) === JSON.stringify(s.paused) ? s.paused : paused,
  });
}

// 목록에서 지운 세션을 바로 뺀다(다음 조회를 기다리지 않게). 서버도 이제 빼고 준다
export function dropSessions(ids: readonly string[]): void {
  const s = store.get();
  if (!s.sessions || !s.room) return;
  const gone = new Set(ids);
  const list = s.sessions.filter((x) => !gone.has(x.id));
  sessionCache.set(s.room, { at: Date.now(), list });
  store.set({ sessions: list });
}

export async function loadSessions(): Promise<void> {
  const { gen, room } = store.get();
  if (!room) return;
  try {
    const { sessions, ...rest } = await api<SessionsResponse>(ep.sessions(room), { signal: roomAbort?.signal });
    if (gen !== store.get().gen) return;
    applySessions(sessions, rest);
  } catch (e) {
    if (gen !== store.get().gen) return;
    const err = e as ApiError;
    store.set({
      sessions: null,
      sessionsError: err.status === 501 ? '서버의 DB(db.mjs)가 세션 기능을 갖추면 표시됩니다' : `접속 상태를 못 읽었습니다: ${err.message}`,
    });
  }
}

/* ---------- 고정 · 임무 · 요약 ---------- */
const extrasOff = new Set<string>(); // 서버가 404 를 준 항목(그 기능이 없는 옛 서버) — 다시 묻지 않는다
const KEEP = Symbol('keep');
function getExtra<T>(room: string, name: 'pins' | 'tasks' | 'summaries'): Promise<T | null | typeof KEEP> {
  if (extrasOff.has(name)) return Promise.resolve(null);
  return api<T>(ep[name](room)).catch((e: ApiError) => {
    if (e.status !== 404) return KEEP;
    extrasOff.add(name);
    return null;
  });
}

// 겹쳐 부르면 마지막 요청의 응답만 반영한다(고정을 바꾼 직후 늦게 끝난 이전 응답이 덮지 않게)
let extrasSeq = 0;
export async function loadRoomExtras(): Promise<void> {
  const { gen, room } = store.get();
  if (!room) return;
  const seq = ++extrasSeq;
  const [pins, tasks, sums] = await Promise.all([
    getExtra<{ pins: Pin[] }>(room, 'pins'),
    getExtra<{ tasks: Task[] }>(room, 'tasks'),
    getExtra<{ summaries: Summary[] }>(room, 'summaries'),
  ]);
  const s = store.get();
  if (gen !== s.gen || seq !== extrasSeq) return;
  const failed = new Set(s.extrasFailed);
  const patch: Partial<AppState> = {};
  if (pins === KEEP) failed.add('pins');
  else {
    failed.delete('pins');
    patch.pins = pins?.pins ?? null;
  }
  if (tasks === KEEP) failed.add('tasks');
  else {
    failed.delete('tasks');
    patch.tasks = tasks?.tasks ?? null;
  }
  if (sums !== KEEP) patch.summaries = sums?.summaries ?? [];
  patch.extrasFailed = failed;
  const nextPins = 'pins' in patch ? patch.pins : s.pins;
  if (nextPins) {
    // 메시지의 고정 표시를 목록에 맞춘다(바뀐 글만 새 객체로)
    const kinds = new Map(nextPins.map((p) => [p.messageId, p.kind]));
    let changed = false;
    const messages = s.messages.map((m) => {
      const kind = kinds.get(m.id) ?? null;
      if ((m.pinned ?? null) === kind) return m;
      changed = true;
      return { ...m, pinned: kind };
    });
    if (changed) Object.assign(patch, { messages, byId: indexOf(messages) });
  }
  store.set(patch);
}

/* ---------- 관리 에이전트(서버가 띄운 Claude Code) ---------- */
let managedSeq = 0;
export async function loadManagedAgents(): Promise<void> {
  const { gen, room } = store.get();
  if (!room) return;
  const seq = ++managedSeq;
  try {
    const { agents } = await api<{ agents: ManagedAgent[] }>(ep.managedAgents(room), { timeoutMs: 60_000 });
    if (gen !== store.get().gen || seq !== managedSeq) return;
    store.set({ managedAgents: Array.isArray(agents) ? agents : [], managedAgentsError: '' });
  } catch (e) {
    if (gen !== store.get().gen || seq !== managedSeq) return;
    store.set({ managedAgentsError: `관리 목록을 못 읽었습니다: ${(e as Error).message}` });
  }
}

/* ---------- 방 고르기 ---------- */
export async function selectRoom(name: string): Promise<void> {
  if (!name) return;
  roomAbort?.abort(); // 이전 방의 요청은 취소한다(늦게 와도 gen 비교로 한 번 더 버린다)
  roomAbort = new AbortController();
  const s = store.get();
  store.set({
    gen: s.gen + 1,
    room: name,
    loading: true,
    unread: 0,
    messages: [],
    byId: new Map(),
    sysNotes: [],
    participants: [],
    sessions: null,
    sessionsError: '',
    leader: null,
    summaryDue: null,
    managedAgents: [],
    managedAgentsError: '',
    sessionOnline: null,
    total: 0,
    replyTo: null,
    kbSel: null,
    paused: null,
    pins: undefined,
    tasks: undefined,
    extrasFailed: new Set(),
    summaries: [],
    expanded: new Set(),
    openFolds: new Set(),
    status: { text: '', error: false }, // 입력창을 비울 때 상태 줄도 비운다(옛 resetComposer)
  });
  try {
    await Promise.all([loadRoom(), loadSessions(), loadManagedAgents()]);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') setStatus((e as Error).message, true);
  }
}

// 고른 방 없음 — 처음 켰을 때 방이 없는 상태와 같다. 마지막 방을 지웠을 때 쓴다
export function clearRoom(): void {
  roomAbort?.abort();
  roomAbort = null;
  const s = store.get();
  store.set({
    gen: s.gen + 1,
    room: null,
    loading: false,
    unread: 0,
    messages: [],
    byId: new Map(),
    sysNotes: [],
    participants: [],
    sessions: null,
    sessionsError: '',
    leader: null,
    managedAgents: [],
    managedAgentsError: '',
    sessionOnline: null,
    total: 0,
    replyTo: null,
    kbSel: null,
    paused: null,
    panelOpen: false,
    status: { text: '', error: false },
  });
}

/* ---------- 폴링 ---------- */
let extrasTick = 0;
async function pollOnce(): Promise<void> {
  const { gen, room, messages } = store.get();
  if (!room) return;
  const lastId = messages[messages.length - 1]?.id;
  try {
    const [{ messages: got, retractions }] = await Promise.all([
      api<MessagesResponse>(ep.messages(room, lastId ? { since: lastId } : { last: LAST })),
      loadSessions(),
    ]);
    if (gen !== store.get().gen) return;
    addFresh(got);
    applyRetractions(retractions);
    if (store.get().panelOpen || ++extrasTick % 5 === 0) void loadRoomExtras(); // 패널이 열려 있으면 매번, 아니면 10초마다
    if (store.get().conn) store.set({ conn: null });
  } catch (e) {
    if (gen === store.get().gen && !store.get().serverOff) {
      store.set({ conn: `연결이 끊겼습니다 — 서버 창(start-chat)이 떠 있는지 확인하세요 (${(e as Error).message})` });
    }
  }
}

// 한 번에 하나만 가져온다. 보낸 직후의 poll() 은 진행 중인 것이 끝난 뒤 한 번 더 가져온다
let inflight: Promise<void> | null = null;
export async function poll(): Promise<void> {
  while (inflight) await inflight;
  inflight = pollOnce().finally(() => {
    inflight = null;
  });
  return inflight;
}

let pollTimer: ReturnType<typeof setTimeout> | undefined;
let roomsTimer: ReturnType<typeof setInterval> | undefined;
let managedTimer: ReturnType<typeof setInterval> | undefined;

// 폴링 타이머. 창이 보이면 2초, 가려지면 10초 간격
function tick(): void {
  clearTimeout(pollTimer);
  if (!inflight) void poll();
  pollTimer = setTimeout(tick, visible() ? 2_000 : 10_000);
}

// 첫 방(주소의 #방 또는 목록 첫 방)을 열고 타이머를 건다. 돌려주는 값은 처음 연 방
export async function startPolling(fromHash: string | null): Promise<string | null> {
  await loadInfo();
  await loadRooms();
  const { rooms } = store.get();
  const first = rooms.find((r) => r.name === fromHash)?.name || rooms[0]?.name || null;
  if (first) await selectRoom(first);
  pollTimer = setTimeout(tick, 2_000);
  roomsTimer = setInterval(loadRooms, 5_000);
  managedTimer = setInterval(loadManagedAgents, 30_000);
  return first;
}

// 창이 다시 보이면: 안 읽음 0 · 읽음 남기기 · 바로 가져오고 2초 간격으로(가려진 동안은 10초였다)
export function onVisible(): void {
  if (!visible()) return;
  const s = store.get();
  store.set({ unread: 0 });
  markSeen(s.room, s.messages[s.messages.length - 1]?.id);
  if (!s.serverOff) tick();
}

export function stopPolling(): void {
  clearTimeout(pollTimer);
  clearInterval(roomsTimer);
  clearInterval(managedTimer);
  roomAbort?.abort();
}
