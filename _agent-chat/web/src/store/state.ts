// 화면 상태 하나 — 옛 app.js state 필드를 그대로 옮김
import type {
  Leader, ManagedAgent, Message, Paused, Pin, Room, ServerInfo, Session, Summary, SummaryDue, Task,
} from '../api/types.ts';
import { LS_DRAFT, LS_FOLD, LS_ME, LS_SEEN, LS_SEEN_COUNT, lsGet, readLs } from '../lib/storage.ts';
import { createStore, useStore } from './store.ts';

// 들어옴 · 나감 안내 줄(메시지 사이에 끼운다). afterId = 그때 마지막으로 받은 글
export interface SysNote {
  key: number;
  afterId: string | null;
  text: string;
  on: boolean;
  at: string; // 안내한 시각(ISO)
}

export interface AppState {
  info: ServerInfo | null;
  me: string;
  rooms: Room[];
  room: string | null;
  gen: number; // 방을 바꿀 때마다 올린다 — 늦게 온 이전 방 응답을 버린다
  loading: boolean; // 방을 여는 중
  messages: Message[]; // 지금 방에서 불러온 메시지(ID 순)
  byId: ReadonlyMap<string, Message>;
  sysNotes: SysNote[];
  participants: string[]; // 글을 쓴 적 있는 이름(최근 순)
  sessions: Session[] | null; // 에이전트 세션(서버가 세션 기능을 갖추기 전에는 null)
  sessionsError: string;
  leader: Leader | null;
  summaryDue: SummaryDue | null;
  managedAgents: ManagedAgent[];
  managedAgentsError: string;
  sessionOnline: ReadonlyMap<string, boolean> | null; // 세션 ID → 접속 여부. 바뀌면 들어옴 · 나감 안내(처음 불러올 때는 없음)
  total: number;
  unread: number; // 창이 가려진 동안 받은 남의 메시지 수(제목 표시)
  replyTo: string | null; // 답글을 달 메시지 ID
  kbSel: string | null; // 키보드(J/K)로 고른 메시지 ID
  paused: Paused | null; // 방 멈춤 — 사용자가 '그만' 을 쓰면 서버가 에이전트 글을 받지 않는다
  pins: Pin[] | null | undefined; // undefined = 아직 못 받음, null = 서버가 고정 기능을 갖추기 전(404)
  tasks: Task[] | null | undefined; // 임무 보드(위와 같음)
  extrasFailed: ReadonlySet<'pins' | 'tasks'>; // 마지막 조회가 실패한(500 · 연결) 항목
  summaries: Summary[]; // 기록 압축 요약
  panelOpen: boolean;
  expanded: ReadonlySet<string>; // [더 보기] 로 펼친 긴 글 ID
  openFolds: ReadonlySet<string>; // 펼친 '에이전트 대화' 묶음(첫 글 ID)
  seen: Record<string, string>;
  seenCount: Record<string, number>;
  drafts: Record<string, string>;
  conn: string | null; // 연결 끊김 띠 문구
  status: { text: string; error: boolean }; // 입력창 아래 한 줄
  serverOff: boolean; // [서버 끄기] 뒤 — 연결 오류를 띄우지 않는다
  sideOpen: boolean; // 좁은 화면에서 사이드바를 연 상태
  focusOff: boolean; // 이 서버는 [창으로] 를 못 한다(501) — 버튼을 모두 숨긴다
  foldOn: boolean; // [에이전트 대화 접기] 켜짐(브라우저에 기억)
}

export function initialState(): AppState {
  return {
    info: null,
    me: lsGet(LS_ME) || '사용자',
    rooms: [],
    room: null,
    gen: 0,
    loading: false,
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
    unread: 0,
    replyTo: null,
    kbSel: null,
    paused: null,
    pins: undefined,
    tasks: undefined,
    extrasFailed: new Set(),
    summaries: [],
    panelOpen: false,
    expanded: new Set(),
    openFolds: new Set(),
    seen: readLs<Record<string, string>>(LS_SEEN),
    seenCount: readLs<Record<string, number>>(LS_SEEN_COUNT),
    drafts: readLs<Record<string, string>>(LS_DRAFT),
    conn: null,
    status: { text: '', error: false },
    serverOff: false,
    sideOpen: false,
    focusOff: false,
    foldOn: lsGet(LS_FOLD) !== 'off',
  };
}

export const store = createStore<AppState>(initialState());
export const useApp = <U,>(select: (s: AppState) => U) => useStore(store, select);
export const me = () => store.get().me.trim() || '사용자';
