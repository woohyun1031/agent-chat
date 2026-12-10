// 에이전트 대화방 화면 — 왼쪽 방 목록 · 이 방 에이전트, 가운데 메시지, 오른쪽 파일.
// 대화와 첨부는 서버(로컬 DB)에 있다. 2초마다 새 메시지 · 접속 상태를 가져온다(창이 가려지면 10초).
const $ = (sel, root = document) => root.querySelector(sel);
const els = {
  chat: $('#chat'),
  roomList: $('#room-list'),
  newRoom: $('#new-room'),
  newAgent: $('#new-agent'),
  clearOffline: $('#clear-offline'),
  people: $('#people'),
  managedAgents: $('#managed-agents'),
  me: $('#me'),
  meAvatar: $('#me-avatar'),
  notify: $('#notify'),
  shutdown: $('#shutdown'),
  theme: $('#theme'),
  conn: $('#conn'),
  previewToggle: $('#preview-toggle'),
  preview: $('#composer .preview'),
  sideToggle: $('#side-toggle'),
  scrim: $('#scrim'),
  title: $('#room-title'),
  meta: $('#room-meta'),
  toggleFiles: $('#toggle-files'),
  copyInvite: $('#copy-invite'),
  foldAgents: $('#fold-agents'),
  messages: $('#messages'),
  jump: $('#jump'),
  drop: $('#drop'),
  panel: $('#panel'),
  panelClose: $('#panel-close'),
  docList: $('#doc-list'),
  attList: $('#att-list'),
  pinList: $('#pin-list'),
  taskList: $('#task-list'),
  form: $('#composer'),
  textarea: $('#composer textarea'),
  fileInput: $('#composer input[type=file]'),
  send: $('#composer button.send'),
  pending: $('#composer .pending'),
  status: $('#composer .status'),
  replyChip: $('#reply-chip'),
  replyTarget: $('#reply-chip .reply-target'),
  replyCancel: $('#reply-chip .reply-cancel'),
  pop: $('#mention-pop'),
  agentDialog: $('#agent-dialog'),
  agentForm: $('#agent-form'),
  agentModel: $('#agent-model'),
  agentFirstTask: $('#agent-first-task'),
  agentCompact: $('#agent-compact'),
  agentKeepPressure: $('#agent-keep-pressure'),
  agentAuthStatus: $('#agent-auth-status'),
  agentLogin: $('#agent-login'),
  agentAuthRefresh: $('#agent-auth-refresh'),
  agentError: $('#agent-error'),
  agentTrust: $('#agent-trust'),
  agentCancel: $('#agent-cancel'),
  agentSubmit: $('#agent-submit'),
  roomDialog: $('#room-dialog'),
  roomForm: $('#room-form'),
  roomName: $('#room-name'),
  roomError: $('#room-error'),
  roomCancel: $('#room-cancel'),
  roomSubmit: $('#room-submit'),
  pauseBand: $('#pause-band'),
  pauseText: $('#pause-band .pause-text'),
  pauseLink: $('#pause-band .pause-link'),
  pauseResume: $('#pause-band .pause-resume'),
};

const LS_ME = 'agent-chat:me';
const LS_SEEN = 'agent-chat:seen';
const LS_SEEN_COUNT = 'agent-chat:seen-count';
const LS_DRAFT = 'agent-chat:draft';
const LS_NOTIFY = 'agent-chat:notify';
const LS_THEME = 'agent-chat:theme';
const LS_FOLD = 'agent-chat:fold-agents';
// 화면에 그림으로 보여 줄 첨부(서버도 이 형식만 inline 으로 준다)
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const readLs = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}');
  } catch {
    return {};
  }
};

const state = {
  info: null,
  rooms: [],
  room: null,
  gen: 0, // 방을 바꿀 때마다 올린다 — 늦게 온 이전 방 응답을 버린다
  messages: [], // 지금 방에서 불러온 메시지(ID 순)
  byId: new Map(),
  lastMain: null, // 마지막으로 그린 메시지(묶어 보이기 · 날짜 구분선)
  breakGroup: false, // 들어옴 · 나감 안내 줄 뒤에는 묶지 않는다
  participants: [], // 글을 쓴 적 있는 이름(최근 순)
  sessions: null, // 에이전트 세션(서버가 세션 기능을 갖추기 전에는 null)
  sessionsError: '',
  managedAgents: [],
  managedAgentsError: '',
  sessionOnline: null, // 세션 ID → 접속 여부. 바뀌면 들어옴 · 나감 안내를 띄운다(처음 불러올 때는 띄우지 않음)
  fetched: new Map(), // 불러온 범위 밖 메시지 ID → Promise<메시지|null>
  total: 0,
  unread: 0, // 창이 가려진 동안 받은 남의 메시지 수(제목 표시)
  replyTo: null, // 답글을 달 메시지 ID
  kbSel: null, // 키보드(J/K)로 고른 메시지 ID
  paused: null, // 방 멈춤 { at, messageId } — 사용자가 '그만' 을 쓰면 서버가 에이전트 글을 받지 않는다
  pins: undefined, // 고정 목록. undefined = 아직 못 받음, null = 서버가 고정 기능을 갖추기 전(404)
  tasks: undefined, // 임무 보드(위와 같음)
  extrasFailed: new Set(), // 마지막 조회가 실패한(500 · 연결) 항목 — 'pins' · 'tasks'
  summaries: [], // 기록 압축 요약 { no, uptoId, file }
  panelOpen: false,
  expanded: new Set(), // [더 보기] 로 펼친 긴 글 ID
  openFolds: new Set(), // 펼친 '에이전트 대화' 묶음(첫 글 ID)
  seen: readLs(LS_SEEN),
  seenCount: readLs(LS_SEEN_COUNT),
  drafts: readLs(LS_DRAFT),
};

/* ---------- 테마(라이트 · 다크) ---------- */
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const currentTheme = () => document.documentElement.dataset.theme || (darkQuery.matches ? 'dark' : 'light');
// 아이콘 한 벌(design-system.md): 16px 선 아이콘, 선 굵기 1.75. 글자 기호 · 이모지로 아이콘을 만들지 않는다
const ICONS = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
  reply: '<path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-1"/>',
  window: '<path d="M14 3h7v7M21 3l-9 9M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  arrow: '<path d="M7 17 17 7M8 7h9v9"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};
const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ic' })) svg.setAttribute(k, v);
  svg.innerHTML = ICONS[name];
  return svg;
}
const iconHtml = (name, size = 14) => `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

/* ---------- 확인 창(모달): 브라우저 confirm 대신. 제목 + 설명 + [취소] + 주 행동 1개(design-system.md) ---------- */
const modal = { dlg: $('#confirm'), title: $('#confirm-title'), text: $('#confirm-text'), ok: $('#confirm-ok'), cancel: $('#confirm-cancel') };
function askConfirm({ title, text, ok = '확인', danger = false }) {
  return new Promise((resolve) => {
    modal.title.textContent = title;
    modal.text.textContent = text;
    modal.ok.textContent = ok;
    modal.ok.className = danger ? 'btn-danger' : 'btn-primary';
    const finish = (v) => {
      modal.ok.removeEventListener('click', onOk);
      modal.cancel.removeEventListener('click', onCancel);
      modal.dlg.removeEventListener('close', onClose);
      if (modal.dlg.open) modal.dlg.close();
      resolve(v);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onClose = () => finish(false); // Esc · 바깥 닫기
    modal.ok.addEventListener('click', onOk);
    modal.cancel.addEventListener('click', onCancel);
    modal.dlg.addEventListener('close', onClose);
    modal.dlg.showModal();
    (danger ? modal.cancel : modal.ok).focus(); // 되돌릴 수 없는 창은 취소에 초점
  });
}

// 방을 여는 동안의 자리 표시
function loadingEl() {
  const box = el('div', 'loading');
  box.setAttribute('aria-busy', 'true');
  const dots = el('span', 'dots');
  dots.append(el('i'), el('i'), el('i'));
  box.append(dots, document.createTextNode('불러오는 중…'));
  return box;
}

function renderThemeBtn() {
  const dark = currentTheme() === 'dark';
  els.theme.replaceChildren(icon(dark ? 'sun' : 'moon', 15), document.createTextNode(dark ? ' 라이트 모드' : ' 다크 모드'));
  els.theme.setAttribute('aria-pressed', String(dark));
  els.theme.title = `지금 ${dark ? '다크' : '라이트'} — 누르면 바꾸고 이 브라우저에 기억합니다`;
}
function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  renderThemeBtn();
}
try {
  applyTheme(localStorage.getItem(LS_THEME));
} catch {
  applyTheme(null);
}
els.theme.addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(LS_THEME, next);
  } catch {
    /* 기억 못 해도 지금 화면은 바뀐다 */
  }
  applyTheme(next);
});
darkQuery.addEventListener('change', renderThemeBtn);

/* ---------- 좁은 화면: 사이드바 접기 ---------- */
function setSide(open) {
  document.body.classList.toggle('side-open', open);
  els.sideToggle.setAttribute('aria-expanded', String(open));
  els.scrim.hidden = !open;
}
els.sideToggle.addEventListener('click', () => setSide(!document.body.classList.contains('side-open')));
els.scrim.addEventListener('click', () => setSide(false));

/* ---------- 공통 ---------- */
const enc = encodeURIComponent;
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (d) => (Number.isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`);
const fmtDay = (d) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
const fmtWhen = (d) =>
  Number.isNaN(d.getTime()) ? '' : d.toDateString() === new Date().toDateString() ? fmtTime(d) : `${d.getMonth() + 1}/${d.getDate()}`;
const fmtSize = (n) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const sameDay = (a, b) => new Date(a.at).toDateString() === new Date(b.at).toDateString();
const maxAttachment = () => state.info?.maxAttachment ?? 20 * 1024 * 1024;
const maxAttachments = () => state.info?.maxAttachmentsPerMessage ?? 10;
const attachmentUrl = (id) => `/api/attachments/${enc(id)}`;
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

function idToDate(id) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z/.exec(id || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7])) : new Date(NaN);
}

function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return new Date(iso).toLocaleDateString('ko-KR');
}

// 세션 상태(에이전트 '작업 중' 표시). 서버가 status 를 주면 그대로 쓰고, 옛 서버(online 만)는 online → 대기 중으로 본다
//   waiting 대기 중(wait 가 도는 중) · working 작업 중(wait 가 끝난 뒤 · status --working 선언) · blocked 확인 대기 · offline 나감
//   unresponsive 응답 없음(선언 없이 wait 도 안 걸고 2분 넘게 신호 없음 — 깨워야 하는 세션)
const STATUS_LABEL = { waiting: '대기 중', working: '작업 중', blocked: '확인 대기', unresponsive: '응답 없음', offline: '나감' };
const STATUS_ORDER = { blocked: 0, unresponsive: 1, working: 2, waiting: 3, offline: 4 }; // 목록 순서: 손이 가야 하는 쪽부터
function statusOf(s) {
  return s.status && STATUS_LABEL[s.status] ? s.status : s.online ? 'waiting' : 'offline';
}
const isOnline = (s) => statusOf(s) !== 'offline';

// '12분' · '1시간 5분' 같은 경과 시간(작업 중 · 확인 대기 부제)
function dur(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분`;
  return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`;
}

// 목록 부제: '대기 중' · '작업 중 · app.js 수정 · 12분' · '확인 대기 · 커밋 · 3분' · '5분 전 확인'
function statusText(s) {
  const st = statusOf(s);
  if (st === 'offline') return `${ago(s.lastSeenAt)} 확인`;
  if (st === 'unresponsive') return `응답 없음 · ${dur(s.activityAt || s.lastSeenAt)}`;
  const parts = [STATUS_LABEL[st]];
  if (st !== 'waiting') {
    if (s.note) parts.push(s.note);
    if (s.activityAt) parts.push(dur(s.activityAt));
  }
  return parts.join(' · ');
}

// 마크다운 기호를 걷어낸 한 줄 글(답글 인용 · 알림 · 방 목록 미리보기). 표는 칸을 · 로 잇는다
// 결정 글("✅ 적용: <요청 ID>")은 ID 대신 '✅ 적용 — <요청한 이름> 요청' 으로 줄인다(방 목록 미리보기 · 인용 · 알림)
function decisionSummary(text) {
  const hit = DECISION_RE.exec(String(text || ''));
  if (!hit) return null;
  const who = /^\d{8}T\d{9}Z-(.+)-[0-9a-f]{4}$/u.exec(hit[1] || hit[2])?.[1];
  return `${hit[1] ? '✅ 적용' : '❌ 취소'}${who ? ` — ${who} 요청` : ''}`;
}
function plainText(text) {
  const decided = decisionSummary(text);
  if (decided) return decided;
  return String(text || '')
    .replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, ' [코드] ')
    .replace(/(?:\|\s*:?-{3,}:?\s*)+\|?/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d{1,4}[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/(^|\s)[-*+]\s+\[[ xX]\]\s+/g, '$1') // 줄바꿈이 지워진 글(서버 방 목록 미리보기)의 체크박스
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\*\*|~~|`/g, '')
    .replace(/\\\|/g, '') // \| 는 칸 안의 글자 |
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*·){2,}\s*/g, ' · ') // 줄 끝 | 와 다음 줄 처음 | 가 겹친 것
    .replace(/^(?:\s*·\s*)+|(?:\s*·\s*)+$/g, '')
    .replace(//g, '|')
    .trim();
}

// 인용 · 답글 칩에 쓰는 한 줄 요약
function snippet(m) {
  const text = plainText(m.text);
  if (text) return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  if (m.attachments?.length) return `첨부: ${m.attachments.map((a) => a.name).join(', ')}`;
  return '';
}

async function api(path, { method = 'GET', json, timeoutMs = 15_000 } = {}) {
  const res = await fetch(path, {
    method,
    headers: json !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: json !== undefined ? JSON.stringify(json) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `요청 실패 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// 첨부 올리기: 본문은 파일 바이트 그대로, Content-Type 은 서버가 요구하는 application/octet-stream
async function uploadFile(room, file) {
  const q = new URLSearchParams({ name: file.name || 'image.png', type: file.type || '' });
  const res = await fetch(`/api/rooms/${enc(room)}/attachments?${q}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `올리기 실패 (${res.status})`);
  return data;
}

function setStatus(msg, isError = false) {
  els.status.textContent = msg;
  els.status.classList.toggle('error', isError);
}

// 불러온 범위 밖의 메시지 하나(답글 인용 · 링크). 없거나 서버가 아직 못 주면 null
function fetchMessage(id, room = state.room) {
  const key = `${room}\n${id}`;
  if (!state.fetched.has(key)) {
    state.fetched.set(
      key,
      api(`/api/rooms/${enc(room)}/messages/${enc(id)}`).catch(() => null),
    );
  }
  return state.fetched.get(key);
}

/* ---------- 내 이름 · 아바타 ---------- */
els.me.value = localStorage.getItem(LS_ME) || '사용자';
const me = () => els.me.value.trim() || '사용자';

function colorFor(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `hsl(${h} 50% 42%)`;
}

function avatar(name, size = '') {
  const a = el('span', `avatar${size ? ` ${size}` : ''}`, ([...name.trim()][0] || '?').toUpperCase());
  a.style.setProperty('--c', colorFor(name));
  a.setAttribute('aria-hidden', 'true');
  return a;
}

function renderMe() {
  els.meAvatar.textContent = ([...me()][0] || '?').toUpperCase();
  els.meAvatar.style.setProperty('--c', colorFor(me()));
}

els.me.addEventListener('change', () => {
  els.me.value = me();
  localStorage.setItem(LS_ME, me());
  renderMe();
  rebuild(); // 강조(나를 부른 메시지)가 이름에 따라 바뀐다
});

/* ---------- 본문 그리기 · 지목 · 메시지 링크 ---------- */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// 지목 이름: 글자 · 숫자 · _ 로 시작하고, 안쪽의 - · . 는 뒤에 글자가 이어질 때만 이름에 든다.
// 그래서 「@사용자.」 「@all,」 의 끝 문장부호는 이름이 아니고, 「@Claude-120」 은 「Claude」 와 다른 이름이다.
// 앞은 줄 처음 · 공백 · ( 일 때만 지목이다 — 「`@repo/x`」 처럼 백틱 · 글자 뒤의 @ 는 지목이 아니다.
// 이름 바로 뒤가 / 이면 패키지 경로(@repo/auth-client)라 지목이 아니다(CLI wait --mentions 와 같은 규칙)
const MENTION_NAME = String.raw`[\p{L}\p{N}_]+(?:[-.][\p{L}\p{N}_]+)*`;
const MENTION_END = String.raw`(?![\p{L}\p{N}_/]|[-.][\p{L}\p{N}_])`;
const MENTION_RE = new RegExp(`(^|[\\s(])@(${MENTION_NAME})${MENTION_END}`, 'gu');
// 메시지 ID(lib.mjs 와 같은 형식). 본문의 ID · 대화방 링크는 그 메시지로 가는 링크가 된다
const ID_PAT = String.raw`\d{8}T\d{9}Z-[\p{L}\p{N}_-]{1,24}-[0-9a-f]{4,8}`;
const URL_LINK_RE = new RegExp(String.raw`https?://(?:127\.0\.0\.1|localhost):\d+/#([^\s/#<>"']+)/(${ID_PAT})`, 'gu');
const BARE_ID_RE = new RegExp(String.raw`(^|[\s(\[])(${ID_PAT})(?![\p{L}\p{N}_-])`, 'gu');

function msgLink(room, id) {
  const m = room === state.room ? state.byId.get(id) : null;
  const label = m ? `${m.from} ${fmtTime(new Date(m.at))}` : room === state.room ? '메시지 링크' : `#${room} 메시지`;
  return `<a class="msg-link" href="#${escapeHtml(enc(room))}/${escapeHtml(id)}" data-room="${escapeHtml(room)}" data-id="${escapeHtml(id)}" title="${escapeHtml(id)}">${iconHtml('arrow', 12)}${escapeHtml(label)}</a>`;
}

/* ---------- 마크다운 ----------
 * 원칙: 글 전체를 먼저 이스케이프하고, 그 글자 위에서 우리가 아는 태그만 덧붙인다 → 원시 HTML · 스크립트가 들어갈 길이 없다.
 * 지원: ```코드 블록``` · 표(정렬) · 목록(2단 · 체크박스 읽기 전용) · 제목(#~###) · 인용(>) · 구분선 · 링크(http · https · #) ·
 *       **굵게** · *기울임* · ~~취소선~~ · `코드` · @지목 · 메시지 ID · 대화방 링크. 그림 문법 · 원시 HTML 은 글자로 둔다.
 * 한 줄 바꿈은 줄바꿈 그대로(채팅 감각). 에이전트 공유 작업소/마크다운-채팅-제안.md 5절 */
const HOLD_RE = /\uE000(\d+)\uE001/g;
const MD_LINK_RE = /\[([^\]\n]+)\]\(((?:https?:\/\/|#)[^\s()]+)\)/g;
// 이스케이프된 글이라 < > " ' 는 &lt; 등으로 바뀌어 있다 — 그 앞에서 주소를 끊는다
const BARE_URL_RE = /https?:\/\/(?:(?!&(?:lt|gt|quot|#39);)[^\s<>])+/g;
const INNER_LINK_RE = new RegExp(String.raw`^(?:https?://(?:127\.0\.0\.1|localhost):\d+/)?#([^\s/#]+)/(${ID_PAT})$`, 'u');

function extLink(url, label) {
  return `<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}
// [글](주소): 대화방 메시지 주소면 메시지 링크, #… 는 같은 화면 이동, 그 밖은 새 탭
function mdLink(label, url) {
  const inner = INNER_LINK_RE.exec(url.replace(/&amp;/g, '&'));
  if (inner) {
    const room = safeDecode(inner[1]);
    return `<a class="msg-link" href="#${escapeHtml(enc(room))}/${escapeHtml(inner[2])}" data-room="${escapeHtml(room)}" data-id="${escapeHtml(inner[2])}" title="${escapeHtml(inner[2])}">${label}</a>`;
  }
  if (url.startsWith('#')) return `<a class="md-link" href="${url}">${label}</a>`;
  return extLink(url, label);
}
// 맨 주소 끝의 문장부호는 주소가 아니다
function trimUrl(url) {
  const m = /[.,;:!?)\]}]+$/.exec(url);
  return m ? [url.slice(0, m.index), m[0]] : [url, ''];
}

// 코드 밖 글자에만: 링크, **굵게**, *기울임*, ~~취소선~~, 대화방 링크, 메시지 ID, @이름
function renderInline(esc) {
  return esc
    .split(/(`[^`\n]+`)/)
    .map((seg, i) => {
      if (i % 2 === 1) return `<code>${seg.slice(1, -1)}</code>`;
      const held = [];
      const hold = (html) => `\uE000${held.push(html) - 1}\uE001`;
      return seg
        .replace(MD_LINK_RE, (_, label, url) => hold(mdLink(label, url)))
        .replace(URL_LINK_RE, (_, r, id) => hold(msgLink(safeDecode(r.replace(/&amp;/g, '&')), id)))
        .replace(BARE_URL_RE, (raw) => {
          const [url, tail] = trimUrl(raw);
          return hold(extLink(url, url)) + tail;
        })
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
        .replace(/(^|[^*\p{L}\p{N}])\*(?![\s*])([^*\n]*?[^\s*])\*(?![*\p{L}\p{N}])/gu, '$1<em>$2</em>')
        .replace(BARE_ID_RE, (_, pre, id) => pre + msgLink(state.room, id))
        .replace(MENTION_RE, '$1<span class="mention">@$2</span>')
        .replace(HOLD_RE, (_, n) => held[n]);
    })
    .join('');
}

const TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const LIST_RE = /^(\s*)([-*+]|\d{1,4}[.)])\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const QUOTE_RE = /^&gt;\s?(.*)$/;
const HR_RE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const BASIS_RE = /^\s*근거\s*[:：]/;

const isTableSep = (line) => line.includes('|') && line.includes('-') && TABLE_SEP_RE.test(line);
function splitRow(line) {
  let s = line.trim().replace(/\\\|/g, '\uE002'); // \| 는 칸 안의 글자 |
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim().replace(/\uE002/g, '|'));
}
function renderTable(header, sep, rows) {
  const heads = splitRow(header);
  const align = splitRow(sep).map((c) => (c.startsWith(':') && c.endsWith(':') ? ' class="al-c"' : c.endsWith(':') ? ' class="al-r"' : ''));
  const cells = (line, tag) =>
    heads.map((_, i) => `<${tag}${align[i] || ''}>${renderInline(splitRow(line)[i] ?? '')}</${tag}>`).join('');
  const body = rows.map((r) => `<tr>${cells(r, 'td')}</tr>`).join('');
  return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${cells(header, 'th')}</tr></thead>${body ? `<tbody>${body}</tbody>` : ''}</table></div>`;
}
// 목록: 들여쓰기 2칸 이상 깊어지면 안쪽 목록(2단까지), 번호 목록은 첫 번호부터
function renderList(items) {
  let html = '';
  const stack = [];
  for (const [, ind, marker, body] of items) {
    const indent = ind.replace(/\t/g, '  ').length;
    const ordered = /\d/.test(marker);
    const tag = ordered ? 'ol' : 'ul';
    while (stack.length > 1 && indent < stack.at(-1).indent) html += `</li></${stack.pop().tag}>`;
    const top = stack.at(-1);
    const n = parseInt(marker, 10);
    const open = `<${tag} class="md-list"${ordered && n !== 1 ? ` start="${n}"` : ''}>`;
    if (!top || (indent >= top.indent + 2 && stack.length < 2)) {
      html += open;
      stack.push({ indent, tag });
    } else {
      html += '</li>';
      if (top.tag !== tag) {
        html += `</${top.tag}>${open}`; // 글머리 ↔ 번호 목록이 바뀌면 새 목록(번호는 쓴 번호부터)
        top.tag = tag;
      }
    }
    const task = TASK_RE.exec(body);
    html += task
      ? `<li class="task"><input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'} aria-label="${task[1] === ' ' ? '할 일' : '한 일'}"> ${renderInline(task[2])}`
      : `<li>${renderInline(body)}`;
  }
  while (stack.length) html += `</li></${stack.pop().tag}>`;
  return html;
}

// 이스케이프된 글을 줄 단위로 읽어 블록을 만든다. 블록이 아닌 줄은 문단(줄바꿈 유지)
function renderBlocks(esc) {
  const lines = esc.replace(/[\uE000-\uE002]/g, '').split('\n');
  const out = [];
  let para = [];
  const flush = () => {
    while (para.length && !para[0].trim()) para.shift();
    while (para.length && !para.at(-1).trim()) para.pop();
    if (para.length) out.push(`<p class="md-p">${renderInline(para.join('\n'))}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flush();
      let j = i + 2;
      const rows = [];
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) rows.push(lines[j++]);
      out.push(renderTable(line, lines[i + 1], rows));
      i = j - 1;
    } else if ((m = HEADING_RE.exec(line))) {
      flush();
      out.push(`<div class="md-h md-h${Math.min(m[1].length, 3)}" role="heading" aria-level="${m[1].length}">${renderInline(m[2])}</div>`);
    } else if (HR_RE.test(line)) {
      flush();
      out.push('<hr class="md-hr">');
    } else if (QUOTE_RE.test(line)) {
      flush();
      const inner = [];
      let j = i;
      while (j < lines.length && (m = QUOTE_RE.exec(lines[j]))) {
        inner.push(m[1]);
        j++;
      }
      out.push(`<blockquote class="md-quote">${renderBlocks(inner.join('\n'))}</blockquote>`);
      i = j - 1;
    } else if (LIST_RE.test(line)) {
      flush();
      const items = [];
      let j = i;
      while (j < lines.length && (m = LIST_RE.exec(lines[j]))) {
        items.push(m);
        j++;
      }
      out.push(renderList(items));
      i = j - 1;
    } else if (BASIS_RE.test(line)) {
      // 글 끝의 '근거:' 줄(AGENTS.md 4절 쓰는 규칙) — 작고 흐리게
      flush();
      out.push(`<p class="md-p md-basis">${renderInline(line)}</p>`);
    } else para.push(line);
  }
  flush();
  return out.join('');
}

// ```블록``` 은 그대로(복사 버튼), 그 밖은 마크다운 블록
function renderText(text) {
  return text
    .split(/```[^\n]*\n?/)
    .map((part, i) => {
      const esc = escapeHtml(part);
      if (i % 2 === 1) {
        return `<div class="code"><button type="button" class="code-copy" title="코드 복사">복사</button><pre><code>${esc.replace(/\n$/, '')}</code></pre></div>`;
      }
      return renderBlocks(esc);
    })
    .join('');
}

function mentionsMe(text) {
  const name = me().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[\\s(])@(${name}|all|모두)${MENTION_END}`, 'u').test(text);
}
const isHit = (m) => m.from !== me() && mentionsMe(m.text);

/* ---------- 메시지 한 줄 ---------- */
function renderAttachments(atts) {
  const box = el('div', 'atts');
  for (const a of atts) {
    if (INLINE_TYPES.has(a.type)) {
      const link = el('a', 'att-img');
      link.href = attachmentUrl(a.id);
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = `${a.name} · ${fmtSize(a.size)}`;
      const img = el('img');
      img.src = attachmentUrl(a.id);
      img.alt = a.name;
      img.loading = 'lazy';
      link.append(img);
      box.append(link);
    } else {
      const link = el('a', 'att-file');
      link.href = attachmentUrl(a.id);
      link.download = a.name;
      const ext = /\.([A-Za-z0-9]{1,4})$/.exec(a.name)?.[1]?.toUpperCase() || 'FILE';
      link.append(el('span', 'att-icon', ext), el('span', 'att-name', a.name), el('span', 'att-size', fmtSize(a.size)));
      box.append(link);
    }
  }
  return box;
}

// 답글이 가리키는 원문 한 줄. 누르면 원문으로 간다
function quoteEl(m) {
  const q = el('button', 'quote');
  q.type = 'button';
  q.title = '원문으로 가기';
  const fill = (p) => {
    const mark = el('span', 'quote-mark');
    mark.append(icon('reply', 14));
    q.replaceChildren(mark);
    if (p) {
      const body = el('span', 'quote-body');
      body.append(el('span', 'quote-from', p.from), el('span', 'quote-text', snippet(p) || '(빈 글)'));
      q.append(avatar(p.from, 'xs'), body);
    } else q.append(el('span', 'quote-text muted', '원문을 찾을 수 없습니다'));
  };
  const parent = state.byId.get(m.replyTo);
  if (parent) fill(parent);
  else {
    const mark = el('span', 'quote-mark');
    mark.append(icon('reply', 14));
    q.append(mark, el('span', 'quote-text muted', '원문 불러오는 중…'));
    fetchMessage(m.replyTo).then(fill);
  }
  q.addEventListener('click', () => goToMessage(m.replyTo));
  return q;
}

// 긴 글 접기: 본문은 늘 15줄 높이로 묶어 두고(.clamped), 그린 뒤 실제로 넘치는 글에만 흐림(.over)과 [더 보기]를 단다(checkClamps)
const CLAMP_LINES = 15;

// 에이전트끼리 대화: 사용자 글이 아니고 · 사용자(@사용자 · @내 이름 · @all)를 부르지 않고 · 사용자 글에 단 답글도 아닌 글.
// 확인 요청(askOf) · 고정 글은 사용자가 봐야 하므로 넣지 않는다. 답글 원문을 모르면(불러온 범위 밖) 접지 않는다
function addressesUser(text) {
  const name = me().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[\\s(])@(사용자|${name})${MENTION_END}`, 'u').test(text);
}
function isChatter(m) {
  if (!m || m.from === '사용자' || m.from === me()) return false;
  if (m.pinned || isHit(m) || addressesUser(m.text || '') || askOf(m)) return false;
  if (!m.replyTo) return true;
  const parent = state.byId.get(m.replyTo);
  return !!parent && parent.from !== '사용자' && parent.from !== me();
}

/** 메시지 한 줄. 같은 사람이 5분 안에 이어 쓴 것은 이름 · 아바타 없이 붙인다(cont). 답글은 늘 머리를 단다.
 *  에이전트끼리 대화와 그 밖의 글 사이는 묶지 않는다(접었을 때 이름 없는 글이 남지 않게) */
function buildRow(m, prev) {
  const d = new Date(m.at);
  const cont = !m.replyTo && !m.pinned && prev && prev.from === m.from && sameDay(prev, m) && d - new Date(prev.at) < 5 * 60_000
    && isChatter(prev) === isChatter(m);
  const row = el('article', 'row');
  row.dataset.id = m.id;
  if (cont) row.classList.add('cont');
  if (isHit(m)) row.classList.add('hit');
  if (m.from === '사용자') row.classList.add('user');
  if (m.id === state.kbSel) row.classList.add('kb-sel');
  if (m.retractedAt) row.classList.add('retracted');

  const gutter = el('div', 'gutter');
  if (cont) {
    const t = el('time', 'gutter-time', fmtTime(d));
    t.dateTime = m.at;
    t.title = d.toLocaleString('ko-KR');
    gutter.append(t);
  } else gutter.append(avatar(m.from));

  const body = el('div', 'body');
  if (m.replyTo) body.append(quoteEl(m));
  if (!cont) {
    const head = el('div', 'head');
    const t = el('time', null, fmtTime(d));
    t.dateTime = m.at;
    t.title = d.toLocaleString('ko-KR');
    head.append(el('span', 'name', m.from), t);
    if (m.pinned) head.append(el('span', 'pin-badge', m.pinned));
    body.append(head);
  }
  // 보낸 에이전트가 거둔 글: 지우지 않고 흐리게 · 줄 긋기(맥락-고도화-제안.md 5절 I) + '거둠' 표시
  if (m.retractedAt) body.append(el('div', 'retracted-note', `거둔 글 · ${fmtTime(new Date(m.retractedAt))}`));
  if (m.text) {
    const text = el('div', 'text');
    text.innerHTML = renderText(m.text);
    body.append(text);
    if (!state.expanded.has(m.id)) row.classList.add('clamped');
  }
  if (m.attachments?.length) body.append(renderAttachments(m.attachments));
  if (askOf(m)) body.append(askBar(m)); // 확인 요청이면 [취소] [적용] [창으로]
  row.append(gutter, body);

  const actions = el('div', 'row-actions');
  const reply = el('button', null, '답글');
  reply.type = 'button';
  reply.addEventListener('click', () => setReply(m.id));
  const copy = el('button', null, '링크 복사');
  copy.type = 'button';
  copy.addEventListener('click', () => copyLink(m.id));
  actions.append(reply, copy);
  if (state.pins && !m.retractedAt) {
    const pin = el('button', null, m.pinned ? '고정 해제' : '고정');
    pin.type = 'button';
    pin.addEventListener('click', () => togglePin(m));
    actions.append(pin);
  }
  if (m.text) {
    const raw = el('button', null, '원문');
    raw.type = 'button';
    raw.title = '마크다운 원문을 봅니다';
    raw.addEventListener('click', () => toggleRaw(row, m, raw));
    actions.append(raw);
  }
  row.append(actions);
  return row;
}

// [더 보기] ↔ [접기]. 펼친 글은 다시 그려도(거둠 · 고정 · 방 다시 열기) 펼친 채로 둔다
function toggleClamp(row, id, btn) {
  const open = row.classList.contains('clamped');
  row.classList.toggle('clamped', !open);
  row.classList.toggle('over', !open);
  if (open) state.expanded.add(id);
  else state.expanded.delete(id);
  btn.textContent = open ? '접기' : '더 보기';
  btn.setAttribute('aria-expanded', String(open));
  if (!open && row.getBoundingClientRect().top < els.messages.getBoundingClientRect().top) row.scrollIntoView({ block: 'start' });
}

// 보이는 글마다 실제 높이를 잰다 — 넘치면 흐림 + [더 보기], 펼친 글이 15줄을 넘으면 [접기], 아니면 버튼 없음.
// 그릴 때 · 묶음을 펼 때 · 원문 보기 · 창 폭이 바뀔 때 부른다. 숨은 글(에이전트 대화 접힘)은 보일 때 잰다.
// 먼저 모두 읽고 나서 고친다(읽기 · 쓰기를 섞으면 글마다 레이아웃을 다시 계산한다)
let clampFrame = 0;
function checkClamps() {
  if (clampFrame) return;
  clampFrame = requestAnimationFrame(() => {
    clampFrame = 0;
    const seen = [];
    for (const row of els.messages.querySelectorAll('.row')) {
      if (row.hidden) continue;
      const box = row.querySelector('.raw-text') || row.querySelector('.text');
      if (!box) continue;
      const clamped = row.classList.contains('clamped');
      const over = clamped
        ? box.scrollHeight > box.clientHeight + 2
        : box.scrollHeight > parseFloat(getComputedStyle(box).lineHeight) * CLAMP_LINES + 2;
      seen.push([row, clamped, over]);
    }
    for (const [row, clamped, over] of seen) {
      row.classList.toggle('over', clamped && over);
      let btn = row.querySelector('.more');
      if (!over) {
        btn?.remove();
        continue;
      }
      if (!btn) {
        btn = el('button', 'more');
        btn.type = 'button';
        btn.addEventListener('click', () => toggleClamp(row, row.dataset.id, btn));
        (row.querySelector('.raw-text') || row.querySelector('.text')).after(btn);
      }
      btn.textContent = clamped ? '더 보기' : '접기';
      btn.setAttribute('aria-expanded', String(!clamped));
    }
  });
}
addEventListener('resize', checkClamps);

// 서식(렌더링) ↔ 원문(쓴 그대로) 바꿔 보기
function toggleRaw(row, m, btn) {
  const text = row.querySelector('.text');
  const shown = row.querySelector('.raw-text');
  if (shown) {
    shown.remove();
    if (text) text.hidden = false;
    btn.textContent = '원문';
    checkClamps();
    return;
  }
  const pre = el('pre', 'raw-text', m.text);
  if (text) {
    text.after(pre);
    text.hidden = true;
  }
  btn.textContent = '서식';
  checkClamps();
}

/* ---------- 메시지 목록 ---------- */
function nearBottom(box) {
  return box.scrollHeight - box.scrollTop - box.clientHeight < 80;
}
function scrollBottom() {
  els.messages.scrollTop = els.messages.scrollHeight;
  els.jump.hidden = true;
}

function showEmpty() {
  const box = el('div', 'empty');
  if (!state.room) {
    box.append(
      el('div', 'empty-icon', '#'),
      el('h3', null, '방을 고르거나 만드세요'),
      el('p', null, '왼쪽 방 목록의 + 로 새 방을 만듭니다. 방 이름은 보통 작업할 소스 폴더 이름과 같게 합니다.'),
    );
  } else {
    const steps = el('ol');
    for (const s of [
      '위의 [초대 문구 복사] 를 누릅니다',
      'Codex · Claude Code 세션에 붙여 넣습니다',
      '들어온 에이전트는 왼쪽 「이 방 에이전트」 에 보입니다',
    ]) steps.append(el('li', null, s));
    box.append(el('div', 'empty-icon', '💬'), el('h3', null, '아직 메시지가 없습니다'), steps);
  }
  els.messages.append(box);
}

function appendRow(m) {
  $('.empty', els.messages)?.remove();
  const prev = state.lastMain;
  if (!prev || !sameDay(prev, m)) {
    const day = el('div', 'day');
    day.append(el('span', null, fmtDay(new Date(m.at))));
    els.messages.append(day);
  }
  const groupWith = !state.breakGroup && prev && sameDay(prev, m) ? prev : null;
  els.messages.append(buildRow(m, groupWith));
  state.lastMain = m;
  state.breakGroup = false;
}

// 들어옴 · 나감 안내 줄(화면에만, 저장하지 않는다)
function addSys(text, on) {
  const stick = nearBottom(els.messages);
  const line = el('div', `sys ${on ? 'on' : 'off'}`);
  line.append(el('span', 'sys-dot'), el('span', null, text), el('time', null, fmtTime(new Date())));
  els.messages.append(line);
  state.breakGroup = true;
  if (stick) scrollBottom();
}

/**
 * 메시지 하나를 넣는다. fresh 는 폴링으로 막 도착한 것 — 이때만 제목의 안 읽은 수와 알림을 다룬다
 * (방을 열 때 · 다시 그릴 때 불러온 지난 메시지로는 알리지 않는다).
 */
function place(m, { fresh = false } = {}) {
  state.byId.set(m.id, m);
  appendRow(m);
  const decision = decisionOf(m);
  if (decision) {
    const target = state.byId.get(m.replyTo || decision.target);
    if (target) renderAskBar(target);
  }
  if (fresh && m.from !== me() && askOf(m)) notifyAsk(m);
  if (fresh && m.from !== me()) {
    if (document.hidden) state.unread++;
    if (isHit(m)) notify(m);
  }
}

/* ---------- 에이전트끼리 대화 접기 ----------
 * 이어진 에이전트끼리 대화(isChatter)를 「에이전트 대화 n건 · 펼치기」 한 줄로 묶는다. 날짜선 · 안내 줄 · 요약 줄에서 끊긴다.
 * 기본은 접힘, 머리의 [에이전트 대화 접기] 로 켜고 끄며 브라우저에 기억한다(LS_FOLD). 묶음은 첫 글 ID 로 펼침을 기억한다 */
const foldOn = () => localStorage.getItem(LS_FOLD) !== 'off';
function renderFoldToggle() {
  els.foldAgents.setAttribute('aria-pressed', String(foldOn()));
}
function applyFolds() {
  const on = foldOn();
  const old = new Map([...els.messages.querySelectorAll('.fold')].map((f) => [f.dataset.key, f]));
  const used = new Set();
  let run = [];
  const close = () => {
    if (!run.length) return;
    const key = run[0].dataset.id;
    const open = state.openFolds.has(key);
    const fold = old.get(key) || foldEl(key);
    used.add(key);
    if (fold.nextElementSibling !== run[0]) run[0].before(fold);
    const names = [...new Set(run.map((r) => state.byId.get(r.dataset.id)?.from))].filter(Boolean);
    fold.classList.toggle('open', open);
    fold.setAttribute('aria-expanded', String(open));
    fold.querySelector('.fold-label').textContent = `에이전트 대화 ${run.length}건 · ${open ? '접기' : '펼치기'}`;
    fold.querySelector('.fold-names').textContent = names.join(', ');
    for (const r of run) r.hidden = !open;
    run = [];
  };
  for (const node of [...els.messages.children]) {
    if (node.classList.contains('fold')) continue;
    if (on && node.classList.contains('row') && isChatter(state.byId.get(node.dataset.id))) {
      run.push(node);
      continue;
    }
    close();
    if (node.classList.contains('row')) node.hidden = false;
  }
  close();
  for (const [key, f] of old) if (!used.has(key)) f.remove();
  if (state.kbSel && els.messages.querySelector(`.row[data-id="${CSS.escape(state.kbSel)}"]`)?.hidden) selectRow(null);
  checkClamps();
}
function foldEl(key) {
  const fold = el('button', 'fold');
  fold.type = 'button';
  fold.dataset.key = key;
  fold.append(icon('chevron', 14), el('span', 'fold-label'), el('span', 'fold-names'));
  fold.addEventListener('click', () => {
    if (state.openFolds.has(key)) state.openFolds.delete(key);
    else state.openFolds.add(key);
    applyFolds();
  });
  return fold;
}
// 접힌 묶음 안의 글을 가리키면(링크 · 알림 · 멈춤 띠) 그 묶음을 편다
function revealRow(row) {
  if (!row.hidden) return;
  let p = row.previousElementSibling;
  while (p && !p.classList.contains('fold')) p = p.previousElementSibling;
  if (p) state.openFolds.add(p.dataset.key);
  applyFolds();
}
els.foldAgents.addEventListener('click', () => {
  localStorage.setItem(LS_FOLD, foldOn() ? 'off' : 'on');
  renderFoldToggle();
  applyFolds();
});

// 지금 방의 메시지를 처음부터 다시 그린다(방 열기 · 이름 바꾸기). keepScroll 이면 읽던 자리를 지킨다
function rebuild({ keepScroll = true } = {}) {
  const atBottom = nearBottom(els.messages);
  const top = els.messages.scrollTop;
  els.messages.replaceChildren();
  Object.assign(state, { byId: new Map(), lastMain: null, breakGroup: false });
  if (!state.room) {
    showEmpty();
    return;
  }
  for (const m of state.messages) state.byId.set(m.id, m); // 앞 메시지를 가리키는 링크 · 인용이 이름을 찾도록 먼저 채운다
  for (const m of state.messages) place(m);
  if (!state.lastMain) showEmpty();
  renderSummaryLines();
  if (keepScroll && !atBottom) els.messages.scrollTop = top;
  else scrollBottom();
  renderMeta();
  if (state.panelOpen) renderAttachmentList();
}

function addFresh(msgs) {
  if (!msgs.length) return;
  const stick = nearBottom(els.messages);
  let hasFiles = false;
  for (const m of msgs) {
    state.messages.push(m);
    state.total++;
    place(m, { fresh: true });
    if (m.attachments?.length) hasFiles = true;
    state.participants = [m.from, ...state.participants.filter((p) => p !== m.from)];
  }
  if (hasFiles && state.panelOpen) renderAttachmentList();
  applyFolds();
  renderMeta();
  renderTitle();
  markSeen(state.room, msgs[msgs.length - 1].id);
  if (stick) scrollBottom();
  else els.jump.hidden = false;
}

function renderMeta() {
  if (!state.room) {
    els.meta.textContent = '';
    return;
  }
  const parts = [];
  if (state.total) parts.push(`메시지 ${state.total}`);
  if (state.sessions) {
    const sts = peopleList().map(statusOf);
    parts.push(`접속 ${sts.filter((x) => x !== 'offline').length}`);
    const working = sts.filter((x) => x === 'working').length;
    const blocked = sts.filter((x) => x === 'blocked').length;
    const silent = sts.filter((x) => x === 'unresponsive').length;
    if (working) parts.push(`작업 중 ${working}`);
    if (blocked) parts.push(`확인 대기 ${blocked}`);
    if (silent) parts.push(`응답 없음 ${silent}`);
  }
  els.meta.textContent = parts.join(' · ');
}

els.messages.addEventListener('scroll', () => {
  if (nearBottom(els.messages)) els.jump.hidden = true;
});
els.jump.addEventListener('click', scrollBottom);

// 클립보드 API 가 막히면(창 포커스 없음 · 권한) 숨긴 입력칸을 골라 복사 명령으로 한 번 더 시도한다
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = el('textarea');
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

// 코드 블록 [복사]
els.messages.addEventListener('click', async (e) => {
  const btn = e.target.closest('button.code-copy');
  if (!btn) return;
  const code = btn.parentElement.querySelector('pre')?.textContent ?? '';
  const ok = await copyText(code);
  btn.textContent = ok ? '복사됨' : '복사 실패';
  btn.classList.toggle('done', ok);
  setTimeout(() => {
    btn.textContent = '복사';
    btn.classList.remove('done');
  }, 1500);
});

// 본문 속 메시지 링크
els.messages.addEventListener('click', (e) => {
  const a = e.target.closest('a.msg-link');
  if (!a) return;
  e.preventDefault();
  openLink(a.dataset.room, a.dataset.id);
});

/* ---------- 이 방 에이전트(접속 상태) ---------- */
async function loadSessions() {
  if (!state.room) return;
  const gen = state.gen;
  const room = state.room;
  try {
    const { sessions, paused } = await api(`/api/rooms/${enc(room)}/sessions`);
    if (gen !== state.gen) return;
    applySessions(sessions);
    applyPaused(paused);
  } catch (e) {
    if (gen !== state.gen) return;
    state.sessions = null;
    state.sessionsError = e.status === 501 ? '서버의 DB(db.mjs)가 세션 기능을 갖추면 표시됩니다' : `접속 상태를 못 읽었습니다: ${e.message}`;
    renderPeople();
  }
}

function applySessions(list) {
  const prev = state.sessionOnline;
  if (prev) {
    for (const s of list) {
      // 들어옴 · 나감은 '나감(offline)' 전이로만 판단한다 — 대기 중 ↔ 작업 중 사이는 안내하지 않는다
      const was = prev.get(s.id) ?? false;
      const now = isOnline(s);
      if (now && !was) addSys(`${s.from} 들어왔습니다`, true);
      if (!now && was) addSys(`${s.from} 나갔습니다`, false);
    }
  }
  state.sessionOnline = new Map(list.map((s) => [s.id, isOnline(s)]));
  state.sessions = list;
  state.sessionsError = '';
  sessionCache.set(state.room, { at: Date.now(), list });
  renderPeople();
  renderMeta();
  refreshAskBars(); // 창 정보가 생기면 버튼 줄에 [창으로] 가 붙는다
}

/* ---------- 거두기 · 멈춤(맥락-고도화-제안.md 5절 I · J) ---------- */
// 이미 그린 글이 나중에 거둬지면 그 줄만 다시 그린다(폴링 응답의 retractions)
function applyRetractions(list) {
  for (const { id, retractedAt } of list || []) {
    const m = state.byId.get(id);
    if (!m || m.retractedAt) continue;
    m.retractedAt = retractedAt;
    rerenderRow(m);
  }
}
// 이미 그린 한 줄만 다시 그린다. 바로 앞이 글 줄일 때만 그 글과 묶는다(날짜선 · 안내 줄 뒤는 끊김)
function rerenderRow(m) {
  const old = els.messages.querySelector(`.row[data-id="${CSS.escape(m.id)}"]`);
  if (!old) return;
  const p = old.previousElementSibling;
  const prev = p?.classList.contains('row') ? state.byId.get(p.dataset.id) : null;
  old.replaceWith(buildRow(m, prev));
  applyFolds(); // 고정되면 에이전트 대화 묶음에서 빠지고, 새 줄은 숨김 상태를 다시 받는다
}

function applyPaused(paused) {
  const next = paused || null;
  if (JSON.stringify(next) === JSON.stringify(state.paused)) return;
  state.paused = next;
  renderPause();
}
function renderPause() {
  const p = state.paused;
  els.pauseBand.hidden = !p;
  if (!p) return;
  els.pauseText.textContent = `멈춤 중 — 에이전트 글을 받지 않습니다 (사용자 '그만' ${fmtTime(new Date(p.at))})`;
}
els.pauseLink.addEventListener('click', () => state.paused && goToMessage(state.paused.messageId));
els.pauseResume.addEventListener('click', async () => {
  if (!state.room) return;
  els.pauseResume.disabled = true;
  try {
    await api(`/api/rooms/${enc(state.room)}/messages`, { method: 'POST', json: { from: '사용자', text: '재개' } });
    await poll();
  } catch (e) {
    setStatus(`재개하지 못했습니다: ${e.message}`, true);
  } finally {
    els.pauseResume.disabled = false;
  }
});

/* ---------- 고정 · 임무 보드 · 요약(맥락-3단계-계약.md) ---------- */
async function togglePin(m) {
  try {
    const { pin } = await api(`/api/rooms/${enc(state.room)}/messages/${enc(m.id)}/pin`, { method: 'POST', json: { pinned: !m.pinned } });
    setPinned(m, pin?.kind ?? null);
    loadRoomExtras();
  } catch (e) {
    setStatus(`고정을 바꾸지 못했습니다: ${e.message}`, true);
  }
}
function setPinned(m, kind) {
  if ((m.pinned || null) === (kind || null)) return;
  m.pinned = kind || null;
  rerenderRow(m);
}
// 고정 · 임무 · 요약을 한 번에 가져온다. 서버가 아직 모르는 기능(404)이면 null(미지원)로 두고 안내만 하며,
// 페이지를 다시 열 때까지 그 경로는 부르지 않는다(콘솔에 404 가 쌓이지 않게).
// 그 밖의 오류(500 · 연결)는 KEEP — 지난 값을 그대로 둔다(일시 장애를 미지원으로 보이지 않게)
const extrasOff = new Set();
const KEEP = Symbol('keep');
function getExtra(base, name) {
  if (extrasOff.has(name)) return Promise.resolve(null);
  return api(`${base}/${name}`).catch((e) => {
    if (e.status !== 404) return KEEP;
    extrasOff.add(name);
    return null;
  });
}
// 겹쳐 부르면 마지막 요청의 응답만 반영한다(고정을 바꾼 직후 늦게 끝난 이전 응답이 덮지 않게)
let extrasSeq = 0;
async function loadRoomExtras() {
  if (!state.room) return;
  const gen = state.gen;
  const seq = ++extrasSeq;
  const base = `/api/rooms/${enc(state.room)}`;
  const [pins, tasks, sums] = await Promise.all(['pins', 'tasks', 'summaries'].map((n) => getExtra(base, n)));
  if (gen !== state.gen || seq !== extrasSeq) return;
  const hadPins = !!state.pins;
  for (const [name, got] of [['pins', pins], ['tasks', tasks]]) {
    if (got === KEEP) state.extrasFailed.add(name);
    else {
      state.extrasFailed.delete(name);
      state[name] = got?.[name] ?? null;
    }
  }
  if (sums !== KEEP) state.summaries = sums?.summaries ?? [];
  if (state.pins) {
    const kinds = new Map(state.pins.map((p) => [p.messageId, p.kind]));
    for (const m of state.messages) setPinned(m, kinds.get(m.id) ?? null);
    if (!hadPins) rebuild(); // [고정] 버튼을 처음 붙인다
  }
  renderPins();
  renderTasks();
  renderSummaryLines();
}
// 목록이 없을 때의 안내: 조회 실패 · 아직 못 받음 · 서버 미지원을 구분한다
function extrasNote(name, label) {
  if (state.extrasFailed.has(name)) return `${label} 불러오지 못했습니다 — 잠시 뒤 다시 시도합니다`;
  if (state[name] === undefined) return '불러오는 중…';
  return `서버가 ${label} 갖추면 표시됩니다`;
}
function renderPins() {
  if (!state.pins) {
    els.pinList.replaceChildren(el('li', 'muted', extrasNote('pins', '고정 기능을')));
    return;
  }
  const items = state.pins.map((p) => {
    const li = el('li');
    const a = el('a');
    a.href = `#${enc(state.room)}/${p.messageId}`;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      goToMessage(p.messageId);
    });
    a.append(el('span', 'pin-badge', p.kind), ` ${p.message ? snippet(p.message) : p.messageId}`);
    a.append(el('span', 'sub', `${p.message?.from ?? ''} · ${new Date(p.pinnedAt).toLocaleString('ko-KR')}`));
    li.append(a);
    return li;
  });
  if (!items.length) items.push(el('li', 'muted', '고정한 글이 없습니다 — 첫 줄을 "결정:" · "계약:" 으로 쓰거나 글의 [고정]'));
  els.pinList.replaceChildren(...items);
}
const TASK_LABEL = { todo: '할 일', doing: '진행', blocked: '막힘', done: '끝' };
function renderTasks() {
  if (!state.tasks) {
    els.taskList.replaceChildren(el('li', 'muted', extrasNote('tasks', '임무 보드를')));
    return;
  }
  const items = state.tasks.map((t) => {
    const li = el('li', `task ${t.status}`);
    const top = el('div', 'task-top');
    top.append(el('span', `task-status ${t.status}`, TASK_LABEL[t.status] || t.status), el('span', 'task-title', `#${t.id} ${t.title}`));
    const sub = [t.owner || '담당 없음'];
    if (t.files?.length) sub.push(t.files.join(', '));
    if (t.commit) sub.push(t.commit.slice(0, 7));
    li.append(top, el('span', 'sub', sub.join(' · ')));
    return li;
  });
  if (!items.length) items.push(el('li', 'muted', '열린 임무가 없습니다'));
  els.taskList.replaceChildren(...items);
}
// 요약 지점(uptoId 글 바로 뒤)에 "이전 대화 요약 보기" 줄. 지점이 불러온 범위보다 앞이면 맨 위에 최신 것 하나
function renderSummaryLines() {
  for (const n of els.messages.querySelectorAll('.summary-line')) n.remove();
  const first = state.messages[0]?.id;
  let topDone = false;
  for (const s of [...state.summaries].sort((a, b) => b.no - a.no)) {
    const row = els.messages.querySelector(`.row[data-id="${CSS.escape(s.uptoId)}"]`);
    if (!row && (topDone || !first || s.uptoId >= first)) continue;
    const line = el('div', 'summary-line');
    const a = el('a', null, `이전 대화 요약 보기 — ${s.file || `요약/${s.no}.md`}`);
    a.href = `/api/rooms/${enc(state.room)}/summaries/${s.no}`;
    a.target = '_blank';
    a.rel = 'noopener';
    line.append(a);
    if (row) {
      row.after(line);
      // 줄 뒤에 이어 붙던 글은 이름 머리를 다시 단다
      const next = line.nextElementSibling;
      if (next?.classList.contains('cont')) rerenderRow(state.byId.get(next.dataset.id));
    } else {
      els.messages.prepend(line);
      topDone = true;
    }
  }
  applyFolds(); // 요약 줄은 에이전트 대화 묶음을 끊는다
}
/* ---------- [창으로]: 에이전트의 터미널 창을 앞으로(에이전트 공유 작업소/창-포커스-제안.md 5절) ----------
 * 세션에 창 정보(hostPid)가 있을 때만 버튼을 보인다. 서버가 501(Windows 아님 등)이면 모든 버튼을 숨긴다.
 * 키 입력은 보내지 않는다 — 창을 앞으로 가져올 뿐, '진행' 은 사람이 친다 */
const sessionCache = new Map(); // 방 → { at, list }
let focusOff = false;

// 그 방 · 그 이름의 세션 중 창 정보가 있는 것(접속 중 · 최근 것 우선). 모르면 null
function focusTarget(room, from) {
  if (focusOff) return null;
  const list = sessionCache.get(room)?.list || [];
  return list
    .filter((s) => s.from === from && s.hostPid)
    .sort((a, b) => Number(isOnline(b)) - Number(isOnline(a)) || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0] ?? null;
}


async function focusAgent(room, s, btn) {
  btn.disabled = true;
  try {
    const r = await api(`/api/rooms/${enc(room)}/sessions/${enc(s.id)}/focus`, { method: 'POST', json: {} });
    const title = r.title || s.from;
    if (r.focused) setStatus(`'${title}' 창을 앞으로 가져왔습니다. 그 창에서 확인해 주세요`);
    else if (r.flashed) setStatus(`창을 바로 앞으로 가져오지 못했습니다 — 작업표시줄에서 깜빡이는 창('${title}')을 누르세요`, true);
    else setStatus(`${s.from} 의 창을 찾지 못했습니다 — 그 세션 창을 직접 열어 주세요`, true);
  } catch (e) {
    if (e.status === 501) {
      focusOff = true; // 이 서버에서는 못 한다 — 버튼을 모두 숨긴다
      renderPeople();
      refreshAskBars();
    }
    setStatus(`창으로 가지 못했습니다 — ${e.message}`, true);
  } finally {
    btn.disabled = false;
  }
}

function focusButton(room, s, className, label) {
  const b = el('button', className, label || null);
  if (!label) b.append(icon('window', 15));
  b.type = 'button';
  b.title = `${s.from} 의 터미널 창을 앞으로 가져옵니다${s.hostName ? ` (${s.hostName})` : ''}`;
  b.setAttribute('aria-label', `${s.from} 창으로`);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    focusAgent(room, s, b);
  });
  return b;
}

// 같은 이름으로 다시 참여하면 세션이 여럿 생긴다 — 이름마다 하나(접속 중 · 최근 것)만.
// 순서: 확인 대기 → 작업 중 → 대기 중 → 나감, 같은 상태끼리는 최근 확인 순
function peopleList() {
  const byName = new Map();
  const rank = (s) => [Number(isOnline(s)), Date.parse(s.lastSeenAt)];
  for (const s of state.sessions || []) {
    const cur = byName.get(s.from);
    const [a1, a2] = rank(s);
    const [b1, b2] = cur ? rank(cur) : [-1, -1];
    if (!cur || a1 > b1 || (a1 === b1 && a2 > b2)) byName.set(s.from, s);
  }
  return [...byName.values()].sort(
    (a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt),
  );
}

// 목록에서 지우기(응답 없는 에이전트 지우기 — 기준·범위 안.md): 나감인 에이전트만. 글 · 임무는 그대로이고
// 다시 들어오면 다시 보이므로 확인 창은 띄우지 않는다. s 가 없으면 이 방의 나감 모두
async function removeOffline(room, s, btn) {
  btn.disabled = true;
  try {
    const path = s ? `/api/rooms/${enc(room)}/sessions/${enc(s.id)}/remove` : `/api/rooms/${enc(room)}/sessions/remove-offline`;
    const { removed } = await api(path, { method: 'POST', json: {} });
    if (room !== state.room) return;
    const gone = new Set(removed);
    applySessions((state.sessions || []).filter((x) => !gone.has(x.id)));
    setStatus(s ? `${s.from} 를 목록에서 지웠습니다 — 다시 들어오면 다시 보입니다` : `나간 에이전트 ${removed.length}건을 목록에서 지웠습니다`);
  } catch (e) {
    setStatus(`목록에서 지우지 못했습니다 — ${e.message}`, true);
    loadSessions();
  } finally {
    btn.disabled = false;
  }
}

function removeButton(room, s) {
  const b = el('button', 'person-del');
  b.append(icon('x', 15));
  b.type = 'button';
  b.title = `${s.from} 를 목록에서 지웁니다(글 · 임무는 그대로, 다시 들어오면 다시 보임)`;
  b.setAttribute('aria-label', `${s.from} 목록에서 지우기`);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    removeOffline(room, s, b);
  });
  return b;
}

els.clearOffline.addEventListener('click', () => {
  if (state.room) removeOffline(state.room, null, els.clearOffline);
});

// 제목 줄 [×]: 나감이 둘 이상일 때만 — 하나면 그 줄의 [×] 로 충분하다
function renderClearOffline(offline) {
  els.clearOffline.hidden = offline < 2;
  const label = `나간 에이전트 ${offline}명 목록에서 지우기`;
  els.clearOffline.title = label;
  els.clearOffline.setAttribute('aria-label', label);
}

function renderPeople() {
  if (!state.room) {
    renderClearOffline(0);
    els.people.replaceChildren();
    return;
  }
  if (!state.sessions) {
    renderClearOffline(0);
    els.people.replaceChildren(el('li', 'side-empty', state.sessionsError || '불러오는 중…'));
    return;
  }
  const list = peopleList();
  renderClearOffline(list.filter((s) => statusOf(s) === 'offline').length);
  if (!list.length) {
    els.people.replaceChildren(el('li', 'side-empty', '아직 참여한 에이전트가 없습니다'));
    return;
  }
  els.people.replaceChildren(
    ...list.map((s) => {
      const st = statusOf(s);
      const li = el('li', `${st === 'offline' ? 'off' : 'on'} ${st}`);
      const b = el('button');
      b.type = 'button';
      b.title = `${s.from}\n${st === 'offline' ? '나감' : statusText(s)} · 마지막 확인 ${new Date(s.lastSeenAt).toLocaleString('ko-KR')}\n누르면 입력창에 @${s.from} 를 넣습니다`;
      const face = el('span', 'face');
      face.append(avatar(s.from, 'sm'), el('span', 'presence-dot'));
      const text = el('span', 'person');
      text.append(el('span', 'person-name', s.from), el('span', 'person-sub', statusText(s)));
      b.append(face, text);
      b.classList.add('person-btn');
      b.addEventListener('click', () => insertMention(s.from));
      li.append(b);
      if (s.hostPid && !focusOff) li.append(focusButton(state.room, s, 'person-win', ''));
      if (st === 'offline') li.append(removeButton(state.room, s));
      return li;
    }),
  );
}

/* ---------- 서버가 시작한 Claude Code 에이전트 ---------- */
const managedPath = (room) => `/api/rooms/${enc(room)}/managed-agents`;
let managedRequestSeq = 0;
function managedStatusText(value) {
  return ({ running: '실행 중', active: '실행 중', starting: '시작 중', idle: '대기 중', waiting: '대기 중', blocked: '확인 대기', stopped: '중지됨', offline: '오프라인', unverified: '확인 불가', completed: '완료', failed: '실패' })[value] || value || '상태 확인 중';
}

function renderManagedAgents() {
  if (!state.room) return els.managedAgents.replaceChildren();
  if (state.managedAgentsError) {
    return els.managedAgents.replaceChildren(el('li', 'side-empty', state.managedAgentsError));
  }
  els.managedAgents.replaceChildren(...state.managedAgents.map((agent) => {
    const li = el('li', 'managed-agent');
    const info = el('span', 'managed-agent-info');
    const name = el('strong', 'managed-agent-name', agent.name);
    const status = el('span', 'managed-agent-status', agent.stoppedAt ? '중지됨' : managedStatusText(agent.status));
    info.append(name, status);
    li.append(info);
    if (!agent.stoppedAt) {
      const open = el('button', 'managed-agent-action', '열기');
      open.type = 'button';
      open.title = `${agent.name} 터미널 열기`;
      open.addEventListener('click', () => controlManagedAgent(agent, 'attach', open));
      const stop = el('button', 'managed-agent-action danger', '중지');
      stop.type = 'button';
      stop.title = `${agent.name} 중지`;
      stop.addEventListener('click', () => controlManagedAgent(agent, 'stop', stop));
      li.append(open, stop);
    }
    return li;
  }));
}

async function loadManagedAgents() {
  if (!state.room) return;
  const room = state.room;
  const gen = state.gen;
  const seq = ++managedRequestSeq;
  try {
    const { agents } = await api(managedPath(room), { timeoutMs: 60_000 });
    if (gen !== state.gen || seq !== managedRequestSeq) return;
    state.managedAgents = Array.isArray(agents) ? agents : [];
    state.managedAgentsError = '';
  } catch (e) {
    if (gen !== state.gen || seq !== managedRequestSeq) return;
    state.managedAgentsError = `관리 목록을 못 읽었습니다: ${e.message}`;
  } finally {
    if (gen === state.gen && seq === managedRequestSeq) renderManagedAgents();
  }
}

async function controlManagedAgent(agent, action, button) {
  const room = state.room;
  if (!room) return;
  if (action === 'stop') {
    const ok = await askConfirm({ title: `${agent.name}을 중지할까요?`, text: '이 에이전트의 백그라운드 실행을 중지합니다. 대화 기록은 남습니다.', ok: '중지', danger: true });
    if (!ok || room !== state.room) return;
  }
  button.disabled = true;
  try {
    await api(`${managedPath(room)}/${enc(agent.sessionId)}/${action}`, { method: 'POST', json: {} });
    setStatus(action === 'attach' ? `${agent.name} 터미널 창을 열었습니다` : `${agent.name}을 중지했습니다`);
    await Promise.all([loadManagedAgents(), loadSessions()]);
  } catch (e) {
    setStatus(`${agent.name} ${action === 'attach' ? '열기' : '중지'} 실패: ${e.message}`, true);
  } finally {
    button.disabled = false;
  }
}

let agentAuthReady = false;
let agentBusy = false;
function setAgentError(message = '', { trust = false } = {}) {
  els.agentError.textContent = message;
  els.agentError.hidden = !message;
  els.agentTrust.hidden = !trust;
}
function updateAgentSubmit() {
  els.agentSubmit.disabled = !agentAuthReady || agentBusy;
  els.agentCancel.disabled = agentBusy;
  els.agentLogin.disabled = agentBusy;
  els.agentTrust.disabled = agentBusy;
  els.agentAuthRefresh.disabled = agentBusy;
}
async function checkAgentAuth() {
  agentAuthReady = false;
  els.agentAuthStatus.textContent = '인증 상태 확인 중…';
  els.agentLogin.hidden = true;
  updateAgentSubmit();
  try {
    const { loggedIn } = await api('/api/agents/auth', { timeoutMs: 60_000 });
    if (!els.agentDialog.open) return;
    agentAuthReady = loggedIn === true;
    els.agentAuthStatus.textContent = agentAuthReady ? 'Claude Code 로그인됨' : 'Claude Code 로그인이 필요합니다';
    els.agentLogin.hidden = agentAuthReady;
  } catch (e) {
    if (els.agentDialog.open) els.agentAuthStatus.textContent = `인증 상태를 확인하지 못했습니다: ${e.message}`;
  } finally {
    updateAgentSubmit();
  }
}

els.newAgent.addEventListener('click', () => {
  if (!state.room || els.agentDialog.open) return;
  els.agentForm.reset();
  els.agentCompact.value = '200000';
  setAgentError();
  agentAuthReady = false;
  updateAgentSubmit();
  els.agentDialog.showModal();
  checkAgentAuth();
});
els.agentCancel.addEventListener('click', () => els.agentDialog.close());
els.agentDialog.addEventListener('cancel', (e) => { if (agentBusy) e.preventDefault(); });
els.agentAuthRefresh.addEventListener('click', checkAgentAuth);
els.agentLogin.addEventListener('click', async () => {
  els.agentLogin.disabled = true;
  setAgentError();
  try {
    await api('/api/agents/auth/login', { method: 'POST', json: {} });
    els.agentAuthStatus.textContent = '로그인 창을 열었습니다. 로그인 후 [다시 확인]을 누르세요';
  } catch (e) {
    setAgentError(`로그인 창을 열지 못했습니다: ${e.message}`);
  } finally {
    updateAgentSubmit();
  }
});
els.agentTrust.addEventListener('click', async () => {
  const room = state.room;
  if (!room || !els.agentDialog.open) return;
  els.agentTrust.disabled = true;
  try {
    await api(`${managedPath(room)}/trust`, { method: 'POST', json: {} });
    if (room === state.room && els.agentDialog.open) {
      setAgentError('신뢰 확인 창을 열었습니다. 그 창에서 작업 폴더를 확인하고 직접 승인한 뒤 [시작]을 다시 누르세요', { trust: true });
    }
  } catch (err) {
    if (room === state.room && els.agentDialog.open) setAgentError(`신뢰 확인 창을 열지 못했습니다: ${err.message}`, { trust: true });
  } finally {
    els.agentTrust.disabled = false;
  }
});
els.agentForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.room || !agentAuthReady || agentBusy || !els.agentForm.reportValidity()) return;
  const room = state.room;
  agentBusy = true;
  setAgentError();
  els.agentSubmit.textContent = '시작 중…';
  updateAgentSubmit();
  try {
    const agent = await api(managedPath(room), {
      method: 'POST',
      json: {
        model: els.agentModel.value,
        firstTask: els.agentFirstTask.value.trim(),
        autoCompact: Number(els.agentCompact.value),
        keepUnderPressure: els.agentKeepPressure.checked,
      },
      timeoutMs: 90_000,
    });
    els.agentDialog.close();
    setStatus(`${agent.name || 'Claude Code 에이전트'} 시작을 요청했습니다`);
    if (room === state.room) await Promise.all([loadManagedAgents(), loadSessions()]);
  } catch (err) {
    const trust = err.status === 409 && err.message.startsWith('작업 폴더 신뢰 필요');
    setAgentError(`에이전트를 시작하지 못했습니다: ${err.message}`, { trust });
  } finally {
    agentBusy = false;
    els.agentSubmit.textContent = '시작';
    updateAgentSubmit();
  }
});

/* ---------- 방 열기 · 새 메시지 가져오기 ---------- */
async function loadRoom() {
  const gen = state.gen;
  const room = state.room;
  const [{ messages }, parts] = await Promise.all([
    api(`/api/rooms/${enc(room)}/messages?last=300`),
    api(`/api/rooms/${enc(room)}/participants`).catch(() => ({ participants: [] })),
  ]);
  if (gen !== state.gen) return;
  state.messages = messages;
  state.participants = parts.participants.map((p) => p.from);
  const entry = state.rooms.find((r) => r.name === room);
  state.total = Math.max(entry?.count ?? 0, messages.length);
  rebuild({ keepScroll: false });
  markSeen(room, messages[messages.length - 1]?.id);
  loadRoomExtras();
}

let extrasTick = 0;
async function pollOnce() {
  if (!state.room) return;
  const gen = state.gen;
  const room = state.room;
  const lastId = state.messages[state.messages.length - 1]?.id;
  try {
    const q = lastId ? `since=${enc(lastId)}` : 'last=300';
    const [{ messages, retractions }] = await Promise.all([api(`/api/rooms/${enc(room)}/messages?${q}`), loadSessions()]);
    if (gen !== state.gen) return;
    addFresh(messages.filter((m) => !state.byId.has(m.id)));
    applyRetractions(retractions);
    if (state.panelOpen || ++extrasTick % 5 === 0) loadRoomExtras(); // 패널이 열려 있으면 매번, 아니면 10초마다
    els.conn.hidden = true;
  } catch (e) {
    if (gen === state.gen && !serverOff) {
      els.conn.textContent = `연결이 끊겼습니다 — 서버 창(start-chat)이 떠 있는지 확인하세요 (${e.message})`;
      els.conn.hidden = false;
    }
  }
}

// 한 번에 하나만 가져온다. 보낸 직후의 poll() 은 진행 중인 것이 끝난 뒤 한 번 더 가져온다
let inflight = null;
async function poll() {
  while (inflight) await inflight;
  inflight = pollOnce().finally(() => {
    inflight = null;
  });
  return inflight;
}

// 폴링 타이머. 창이 보이면 2초, 가려지면 10초 간격
let pollTimer = 0;
function tick() {
  clearTimeout(pollTimer);
  if (!inflight) poll();
  pollTimer = setTimeout(tick, document.hidden ? 10_000 : 2_000);
}

async function selectRoom(name) {
  if (!name) return;
  saveDraft();
  state.gen++;
  Object.assign(state, {
    room: name,
    unread: 0,
    messages: [],
    participants: [],
    sessions: null,
    sessionsError: '',
    managedAgents: [],
    managedAgentsError: '',
    sessionOnline: null,
    fetched: new Map(),
    total: 0,
    kbSel: null,
    paused: null,
    pins: undefined,
    tasks: undefined,
    extrasFailed: new Set(),
    summaries: [],
  });
  renderPause();
  if (parseHash().room !== name) history.replaceState(null, '', `#${enc(name)}`);
  renderTitle();
  els.title.textContent = `# ${name}`;
  resetComposer();
  setEnabled(true);
  els.newAgent.disabled = false;
  els.copyInvite.disabled = false;
  els.toggleFiles.disabled = false;
  els.textarea.value = state.drafts[name] || '';
  els.messages.replaceChildren(loadingEl());
  renderRooms();
  renderPeople();
  renderManagedAgents();
  renderMeta();
  try {
    await Promise.all([loadRoom(), loadSessions(), loadManagedAgents()]);
  } catch (e) {
    setStatus(e.message, true);
  }
  if (state.panelOpen) loadDocs();
  els.textarea.focus();
}

// 주소: #방  또는  #방/메시지ID
function parseHash() {
  const h = location.hash.slice(1);
  const i = h.indexOf('/');
  return { room: safeDecode(i < 0 ? h : h.slice(0, i)), id: i < 0 ? null : safeDecode(h.slice(i + 1)) };
}

window.addEventListener('hashchange', () => {
  const { room, id } = parseHash();
  if (room) openLink(room, id);
});

async function openLink(room, id) {
  if (room && room !== state.room) {
    if (!state.rooms.some((r) => r.name === room)) {
      setStatus(`없는 방입니다: ${room}`, true);
      return;
    }
    await selectRoom(room);
  }
  if (id) goToMessage(id);
  history.replaceState(null, '', `#${enc(state.room)}`);
}

/* ---------- 방 목록 ---------- */
// 읽음은 화면이 보일 때만 남긴다. 가려진 동안 받은 것은 돌아왔을 때 읽음이 된다
function markSeen(room, id) {
  if (!room || !id || document.hidden) return;
  if ((state.seen[room] || '') < id) {
    state.seen[room] = id;
    localStorage.setItem(LS_SEEN, JSON.stringify(state.seen));
  }
  const count = state.rooms.find((r) => r.name === room)?.count;
  if (count != null && (state.seenCount[room] ?? -1) < count) {
    state.seenCount[room] = count;
    localStorage.setItem(LS_SEEN_COUNT, JSON.stringify(state.seenCount));
  }
}

function renderRooms() {
  const items = state.rooms.map((r) => {
    const li = el('li', 'room-item');
    const b = el('button', 'room-btn');
    b.type = 'button';
    b.setAttribute('aria-current', String(r.name === state.room));
    b.title = r.lastId ? `메시지 ${r.count} · 마지막 ${idToDate(r.lastId).toLocaleString('ko-KR')}` : '메시지 없음';
    const main = el('span', 'room-main');
    const top = el('span', 'room-top');
    top.append(el('span', 'room-name', r.name));
    if (r.lastId) top.append(el('span', 'room-time', fmtWhen(idToDate(r.lastId))));
    main.append(top);
    // 미리보기는 서버가 lastFrom 을 줄 때만(옛 서버면 이름 · 시간만)
    if (r.lastFrom) main.append(el('span', 'room-preview', `${r.lastFrom}: ${plainText(r.lastText) || '(첨부)'}`));
    b.append(el('span', 'hash', '#'), main);
    const unread = r.name !== state.room && r.lastId && (state.seen[r.name] || '') < r.lastId;
    if (unread) {
      li.classList.add('unread');
      const n = state.seenCount[r.name] != null ? r.count - state.seenCount[r.name] : 0;
      if (n > 0) b.append(el('span', 'badge', n > 99 ? '99+' : String(n)));
    }
    b.addEventListener('click', () => {
      setSide(false);
      selectRoom(r.name);
    });
    // 휴지통: 항목에 마우스를 올리거나 포커스가 있을 때만 보인다(style.css .room-del)
    const del = el('button', 'room-del');
    del.append(icon('trash', 15));
    del.type = 'button';
    del.title = `'${r.name}' 방 삭제`;
    del.setAttribute('aria-label', `${r.name} 방 삭제`);
    del.addEventListener('click', () => deleteRoom(r.name));
    li.append(b, del);
    return li;
  });
  if (!items.length) items.push(el('li', 'side-empty', '방이 없습니다. + 로 만드세요.'));
  els.roomList.replaceChildren(...items);
}

async function loadRooms() {
  try {
    state.rooms = (await api('/api/rooms')).rooms;
    if (state.room && !document.hidden) markSeen(state.room, state.seen[state.room]);
    renderRooms();
  } catch (e) {
    if (!serverOff) setStatus(`방 목록을 못 읽었습니다: ${e.message}`, true);
  }
}

// 방 삭제: confirm → DELETE /api/rooms/:room. 메시지 · 첨부 · 접속 기록은 서버가 지우고, 방 문서 폴더는 _삭제됨-… 으로 이름만 바뀐다
let deleting = false;
async function deleteRoom(name) {
  if (deleting) return;
  const ok = await askConfirm({ title: `'${name}' 방을 삭제할까요?`, text: '메시지와 첨부는 지워지고, 방 문서 폴더는 _삭제됨-… 로 이름만 바뀝니다.', ok: '삭제', danger: true });
  if (!ok) return;
  deleting = true;
  try {
    const { archivedAs } = await api(`/api/rooms/${enc(name)}`, { method: 'DELETE' });
    await dropRoom(name);
    setStatus(archivedAs ? `'${name}' 삭제됨 · 문서 폴더: ${archivedAs}` : `'${name}' 삭제됨 · 문서 폴더 없음`);
  } catch (e) {
    if (e.status === 404) {
      await dropRoom(name); // 다른 탭 · 다른 곳에서 이미 지웠다
      setStatus(`이미 없는 방입니다: ${name}`, true);
    } else {
      // 409: 방 폴더를 다른 프로그램이 열고 있음(서버 문구에 안내 포함) · 400 · 403 등
      setStatus(`'${name}' 삭제 실패 — ${e.message}`, true);
    }
  } finally {
    deleting = false;
  }
  loadRooms(); // 서버 목록으로 맞춘다
}

// 지운 방을 화면 · 저장(읽음 · 초안)에서 빼고, 보던 방이면 다른 방으로 옮긴다(방이 없으면 빈 화면)
async function dropRoom(name) {
  delete state.seen[name];
  delete state.seenCount[name];
  delete state.drafts[name];
  localStorage.setItem(LS_SEEN, JSON.stringify(state.seen));
  localStorage.setItem(LS_SEEN_COUNT, JSON.stringify(state.seenCount));
  localStorage.setItem(LS_DRAFT, JSON.stringify(state.drafts));
  state.rooms = state.rooms.filter((r) => r.name !== name);
  if (state.room !== name) {
    renderRooms();
    return;
  }
  clearTimeout(draftTimer);
  resetComposer(); // 지운 방의 쓰다 만 글 · 첨부는 버린다(selectRoom 의 saveDraft 가 되살리지 않게 먼저)
  const next = state.rooms[0]?.name;
  if (next) await selectRoom(next);
  else clearRoom();
}

// 고른 방 없음 — 처음 켰을 때 방이 없는 상태와 같다. 마지막 방을 지웠을 때 쓴다
function clearRoom() {
  state.gen++;
  Object.assign(state, {
    room: null,
    unread: 0,
    messages: [],
    participants: [],
    sessions: null,
    sessionsError: '',
    managedAgents: [],
    managedAgentsError: '',
    sessionOnline: null,
    fetched: new Map(),
    total: 0,
  });
  history.replaceState(null, '', location.pathname);
  resetComposer();
  setEnabled(false);
  els.newAgent.disabled = true;
  els.copyInvite.disabled = true;
  els.toggleFiles.disabled = true;
  closePanel();
  els.title.textContent = '방을 고르세요';
  els.jump.hidden = true;
  rebuild({ keepScroll: false }); // room 이 없으니 화면을 비우고 끝난다
  renderMeta();
  renderTitle();
  renderRooms();
  renderPeople();
  renderManagedAgents();
}

/* ---------- 새 방 만들기(모달) ---------- */
let roomBusy = false;
function setRoomError(text = '') {
  els.roomError.textContent = text;
  els.roomError.hidden = !text;
}
function updateRoomSubmit() {
  els.roomSubmit.disabled = roomBusy || !els.roomName.value.trim();
  els.roomName.disabled = roomBusy;
  els.roomCancel.disabled = roomBusy;
}
els.newRoom.addEventListener('click', () => {
  els.roomForm.reset();
  setRoomError();
  updateRoomSubmit();
  els.roomDialog.showModal();
  els.roomName.focus();
});
els.roomName.addEventListener('input', () => {
  setRoomError();
  updateRoomSubmit();
});
els.roomCancel.addEventListener('click', () => els.roomDialog.close());
els.roomDialog.addEventListener('cancel', (e) => { if (roomBusy) e.preventDefault(); });
els.roomForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = els.roomName.value.trim();
  if (!name || roomBusy) return;
  roomBusy = true;
  setRoomError();
  els.roomSubmit.textContent = '만드는 중…';
  updateRoomSubmit();
  try {
    await api('/api/rooms', { method: 'POST', json: { name } });
    els.roomDialog.close();
    await loadRooms();
    selectRoom(name);
  } catch (err) {
    setRoomError(err.message);
  } finally {
    roomBusy = false;
    els.roomSubmit.textContent = '만들기';
    updateRoomSubmit();
    if (els.roomDialog.open) els.roomName.focus();
  }
});

/* ---------- 오른쪽 패널: 파일 ---------- */
function openPanel() {
  state.panelOpen = true;
  els.panel.hidden = false;
  els.toggleFiles.setAttribute('aria-pressed', 'true');
  loadDocs();
  renderAttachmentList();
}
function closePanel() {
  state.panelOpen = false;
  els.panel.hidden = true;
  els.toggleFiles.setAttribute('aria-pressed', 'false');
}
els.toggleFiles.addEventListener('click', () => (state.panelOpen ? closePanel() : openPanel()));
els.panelClose.addEventListener('click', closePanel);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing) return;
  if (document.querySelector('dialog[open]')) return; // 모달은 브라우저가 Esc 로 닫는다
  if (state.kbSel && !typingTarget(e.target)) {
    selectRow(null);
    document.activeElement?.blur();
  } else if (state.panelOpen) closePanel();
  else if (document.body.classList.contains('side-open')) setSide(false);
});

/* ---------- 키보드 이동(design-system.md R4): J/K 메시지 고르기 · R 답글 · Esc 해제 · ? 도움말 ---------- */
// 한글 입력 상태에서도 같은 키로 되도록 e.code(자판 위치)로 본다. 입력 중에는 글자로 둔다
function typingTarget(t) {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}
function selectRow(row) {
  els.messages.querySelector('.row.kb-sel')?.classList.remove('kb-sel');
  state.kbSel = row?.dataset.id || null;
  if (!row) return;
  row.classList.add('kb-sel');
  row.tabIndex = -1; // 초점을 받아 [답글] · [링크 복사] 가 보이고 Tab 으로 들어간다
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'nearest' });
}
function moveSel(step) {
  const rows = [...els.messages.querySelectorAll('.row:not([hidden])')];
  if (!rows.length) return;
  const i = rows.findIndex((r) => r.dataset.id === state.kbSel);
  selectRow(rows[i < 0 ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, i + step))]);
}
const keysDialog = $('#keys-dialog');
$('#keys-close').addEventListener('click', () => keysDialog.close());
document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || typingTarget(e.target)) return;
  if (document.querySelector('dialog[open]')) return;
  if (e.code === 'Slash' && e.shiftKey) keysDialog.showModal();
  else if (e.shiftKey) return;
  else if (e.code === 'KeyJ') moveSel(1);
  else if (e.code === 'KeyK') moveSel(-1);
  else if (e.code === 'KeyR' && state.kbSel) setReply(state.kbSel);
  else return;
  e.preventDefault();
});

async function loadDocs() {
  if (!state.room) return;
  const gen = state.gen;
  try {
    const { files } = await api(`/api/rooms/${enc(state.room)}/files`);
    if (gen !== state.gen) return;
    const items = files.map((f) => {
      const li = el('li');
      const a = el('a', null, f.name);
      a.href = `/api/rooms/${enc(state.room)}/files/${enc(f.name)}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.append(el('span', 'sub', `${fmtSize(f.size)} · ${new Date(f.mtime).toLocaleString('ko-KR')}`));
      li.append(a);
      return li;
    });
    if (!items.length) items.push(el('li', 'muted', '방 폴더에 문서가 없습니다'));
    els.docList.replaceChildren(...items);
  } catch (e) {
    els.docList.replaceChildren(el('li', 'muted', `문서를 못 읽었습니다: ${e.message}`));
  }
}

function renderAttachmentList() {
  const items = [];
  for (const m of [...state.messages].reverse()) {
    for (const a of m.attachments || []) {
      const li = el('li');
      const link = el('a', null, a.name);
      link.href = attachmentUrl(a.id);
      if (INLINE_TYPES.has(a.type)) {
        link.target = '_blank';
        link.rel = 'noopener';
      } else link.download = a.name;
      link.append(el('span', 'sub', `${m.from} · ${new Date(m.at).toLocaleString('ko-KR')} · ${fmtSize(a.size)}`));
      li.append(link);
      items.push(li);
    }
  }
  if (!items.length) items.push(el('li', 'muted', '불러온 메시지에 첨부가 없습니다'));
  els.attList.replaceChildren(...items);
}

/* ---------- 제목 · 알림 · 나를 부른 메시지 ---------- */
function renderTitle() {
  const base = state.room ? `${state.room} · 에이전트 대화방` : '에이전트 대화방';
  document.title = state.unread ? `(${state.unread}) ${base}` : base;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  state.unread = 0;
  renderTitle();
  markSeen(state.room, state.messages[state.messages.length - 1]?.id);
  tick(); // 가려진 동안은 10초 간격이었다 — 돌아오면 바로 가져오고 2초 간격으로 다시 건다
});

const canNotify = 'Notification' in window;
const notifyOn = () => canNotify && Notification.permission === 'granted' && localStorage.getItem(LS_NOTIFY) === 'on';

function renderNotify() {
  if (!canNotify) {
    els.notify.hidden = true;
    return;
  }
  const denied = Notification.permission === 'denied';
  els.notify.disabled = denied;
  els.notify.setAttribute('aria-pressed', String(notifyOn()));
  els.notify.textContent = denied ? '알림 차단됨' : notifyOn() ? '알림 켜짐' : '알림 켜기';
  els.notify.title = denied
    ? '브라우저 사이트 설정에서 알림을 허용하면 켤 수 있습니다'
    : '나를 부른 메시지(@이름 · @all)가 오면, 이 창을 보고 있지 않을 때 브라우저 알림을 띄웁니다';
}

els.notify.addEventListener('click', async () => {
  if (notifyOn()) {
    localStorage.setItem(LS_NOTIFY, 'off');
  } else {
    const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    localStorage.setItem(LS_NOTIFY, p === 'granted' ? 'on' : 'off');
  }
  renderNotify();
});

// 이 창을 보고 있을 때는 알리지 않는다(화면의 강조로 충분하다)
function notify(m) {
  if (!notifyOn() || (!document.hidden && document.hasFocus())) return;
  const n = new Notification(`${m.from} → ${state.room}`, { body: snippet(m).slice(0, 140), tag: m.id });
  n.onclick = () => {
    window.focus();
    goToMessage(m.id);
    n.close();
  };
}

// 메시지로 가서 깜빡인다. 불러온 범위 밖이면 무엇인지 알려 준다
function goToMessage(id) {
  const box = els.messages.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
  if (!box) {
    fetchMessage(id).then((m) =>
      setStatus(
        m
          ? `불러온 범위(최근 300개)보다 앞선 메시지입니다 — ${m.from} · ${new Date(m.at).toLocaleString('ko-KR')}: ${snippet(m)}`
          : '메시지를 찾을 수 없습니다',
        !m,
      ),
    );
    return;
  }
  revealRow(box);
  box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  for (const x of document.querySelectorAll('.row.flash')) x.classList.remove('flash');
  void box.offsetWidth; // 같은 메시지를 다시 눌러도 깜빡이게 애니메이션을 다시 건다
  box.classList.add('flash');
}


/* ---------- 확인 요청: 글 아래 [취소] [적용] [창으로] ----------
 * 에이전트가 「확인 대기: <할 일>」 를 쓰면(AGENTS.md 4절) 그 글 아래에 버튼 줄이 붙는다.
 * [적용] · [취소] 는 그 글에 사용자 답글 "✅ 적용: <요청 ID>" · "❌ 취소: <요청 ID>" 를 올린다(보낸이는 늘 '사용자' —
 * 서버가 화면 요청에서만 받는다). 서버는 그 세션의 확인 대기를 풀고, 에이전트는 이 답글을 세션 창 '진행' 과 같게 본다.
 * 답글이 보이면 버튼 줄은 '적용됨 13:45' 로 잠긴다. [창으로] 는 그 세션의 터미널 창을 앞으로(창 정보가 있을 때만) */
const ASK_RE = /(^|[\s(\[·—.-])확인\s*대기\s*[:：]\s*(.+)/mu;
const DECISION_RE = /^\s*(?:✅\s*)?적용\s*[:：]\s*(\S+)|^\s*(?:❌\s*)?취소\s*[:：]\s*(\S+)/mu;

// 이 글이 확인 요청이면 요청 내용(한 줄), 아니면 null
function askOf(m) {
  if (!m.text || m.from === '사용자' || m.retractedAt) return null; // 거둔 확인 요청은 풀린다
  const hit = ASK_RE.exec(m.text);
  return hit ? hit[2].trim() : null;
}
// 사용자 글이 결정이면 { kind: 'apply' | 'cancel', target: 요청 ID, at }
function decisionOf(m) {
  if (m.from !== '사용자' || !m.text) return null;
  const hit = DECISION_RE.exec(m.text);
  if (!hit) return null;
  return { kind: hit[1] ? 'apply' : 'cancel', target: hit[1] || hit[2], at: m.at };
}
// 요청 ID 에 대한 마지막 결정(답글 또는 본문의 ID 로 찾는다)
function decisionFor(id) {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const m = state.messages[i];
    const d = decisionOf(m);
    if (d && (d.target === id || m.replyTo === id)) return d;
  }
  return null;
}

const sendingDecision = new Set();
async function decide(m, kind) {
  if (sendingDecision.has(m.id) || !state.room) return;
  sendingDecision.add(m.id);
  renderAskBar(m);
  try {
    const text = `${kind === 'apply' ? '✅ 적용' : '❌ 취소'}: ${m.id}`;
    await api(`/api/rooms/${enc(state.room)}/messages`, { method: 'POST', json: { from: '사용자', text, replyTo: m.id } });
    await poll();
  } catch (e) {
    setStatus(`결정을 보내지 못했습니다: ${e.message}`, true);
  } finally {
    sendingDecision.delete(m.id);
    renderAskBar(m);
  }
}

function askBar(m) {
  const bar = el('div', 'ask-bar');
  bar.dataset.ask = m.id;
  renderAskBarInto(bar, m);
  return bar;
}
function renderAskBar(m) {
  const bar = els.messages.querySelector(`.ask-bar[data-ask="${CSS.escape(m.id)}"]`);
  if (bar) renderAskBarInto(bar, m);
}
// 세션 정보(창)가 바뀌거나 501 이면 모든 버튼 줄을 다시 그린다
function refreshAskBars() {
  for (const bar of els.messages.querySelectorAll('.ask-bar')) {
    const m = state.byId.get(bar.dataset.ask);
    if (m) renderAskBarInto(bar, m);
  }
}
function renderAskBarInto(bar, m) {
  bar.replaceChildren();
  bar.classList.remove('done', 'apply', 'cancel');
  const d = decisionFor(m.id);
  if (d) {
    bar.classList.add('done', d.kind);
    bar.append(el('span', 'ask-done', `${d.kind === 'apply' ? '✅ 적용됨' : '❌ 취소됨'} ${fmtTime(new Date(d.at))}`));
  } else {
    const busy = sendingDecision.has(m.id);
    const no = el('button', 'ghost', '취소');
    no.type = 'button';
    no.disabled = busy;
    no.title = '이 요청을 취소합니다 — "❌ 취소: <요청 ID>" 답글이 올라갑니다';
    no.addEventListener('click', () => decide(m, 'cancel'));
    const yes = el('button', 'btn-primary', busy ? '보내는 중…' : '적용');
    yes.type = 'button';
    yes.disabled = busy;
    yes.title = '이 요청을 승인합니다 — "✅ 적용: <요청 ID>" 답글이 올라가며 세션 창의 \'진행\' 과 같습니다(push · 외부 게시 · 삭제는 제외)';
    yes.addEventListener('click', () => decide(m, 'apply'));
    bar.append(el('span', 'ask-label', '확인 요청'), no, yes);
  }
  const target = focusTarget(state.room, m.from);
  if (target) bar.append(focusButton(state.room, target, 'ghost ask-win', '창으로'));
}

// 새 확인 요청이 왔는데 이 창을 보고 있지 않으면 브라우저 알림(알림을 켠 경우)
function notifyAsk(m) {
  if (!notifyOn() || (!document.hidden && document.hasFocus())) return;
  const n = new Notification(`확인 요청 · ${m.from}`, { body: (askOf(m) || '').slice(0, 140), tag: m.id });
  n.onclick = () => {
    window.focus();
    goToMessage(m.id);
    n.close();
  };
}

/* ---------- 답글 · 링크 복사 ---------- */
function setReply(id) {
  const m = state.byId.get(id);
  if (!m) return;
  state.replyTo = id;
  els.replyTarget.replaceChildren(el('span', 'quote-from', m.from), el('span', 'quote-text', snippet(m)));
  els.replyChip.hidden = false;
  els.textarea.focus();
}
function clearReply() {
  state.replyTo = null;
  els.replyChip.hidden = true;
  els.replyTarget.replaceChildren();
}
els.replyCancel.addEventListener('click', () => {
  clearReply();
  els.textarea.focus();
});
els.replyTarget.addEventListener('click', () => state.replyTo && goToMessage(state.replyTo));

// 붙여 넣으면 그 메시지로 가는 링크가 된다(에이전트는 주소 끝의 메시지 ID 로 원문을 찾는다)
async function copyLink(id) {
  const url = `${location.origin}/#${enc(state.room)}/${id}`;
  try {
    await navigator.clipboard.writeText(url);
    setStatus('메시지 링크를 복사했습니다. 입력창에 붙여 넣으면 링크가 됩니다.');
  } catch {
    prompt('아래 링크를 복사하세요', url);
  }
}

/* ---------- @ 이름 고르기 ---------- */
const pop = { open: false, items: [], index: 0, start: 0, query: '' };

// 고를 이름: 접속 중 세션 → 그 밖 세션 · 글쓴이 → all. 내 이름은 뺀다
function mentionCandidates() {
  const names = new Map(); // 이름 → 상태(접속 중인 세션이 있으면 그 상태, 글만 쓴 이름은 offline)
  for (const s of state.sessions || []) {
    const st = statusOf(s);
    const cur = names.get(s.from);
    if (!cur || STATUS_ORDER[st] < STATUS_ORDER[cur]) names.set(s.from, st);
  }
  for (const p of state.participants) if (!names.has(p)) names.set(p, 'offline');
  names.delete(me());
  const list = [...names].sort((a, b) => Number(a[1] === 'offline') - Number(b[1] === 'offline'));
  // 세션명 별칭(@cc28301d): 모델이 바뀌어 이름이 달라져도 같은 세션을 지목한다. [세션명, 상태, 지금 이름]
  list.push(['all', null]);
  const seen = new Set(names.keys());
  for (const s of peopleList()) {
    if (!s.sessionName || seen.has(s.sessionName) || s.from === me()) continue;
    seen.add(s.sessionName);
    list.push([s.sessionName, statusOf(s), s.from]);
  }
  return list;
}

function updatePop() {
  const ta = els.textarea;
  const pos = ta.selectionStart;
  if (pos !== ta.selectionEnd) return closePop();
  const m = /(^|[\s(])@([\p{L}\p{N}_.-]{0,40})$/u.exec(ta.value.slice(0, pos));
  if (!m) return closePop();
  const q = m[2].toLowerCase();
  const items = mentionCandidates()
    .filter(([n, , alias]) => (!alias || q) && n.toLowerCase().includes(q)) // 세션명 별칭은 글자를 쳤을 때만
    .sort((a, b) => Number(b[0].toLowerCase().startsWith(q)) - Number(a[0].toLowerCase().startsWith(q)))
    .slice(0, 8);
  if (!items.length) return closePop();
  if (q !== pop.query || !pop.open) pop.index = 0;
  Object.assign(pop, { open: true, items, start: pos - m[2].length - 1, query: q });
  pop.index = Math.min(pop.index, items.length - 1);
  renderPop();
}

function renderPop() {
  els.pop.hidden = false;
  els.pop.replaceChildren(
    ...pop.items.map(([name, st, alias], i) => {
      const li = el('li');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === pop.index));
      if (alias) li.classList.add('pop-alias');
      li.append(avatar(alias || name, 'xs'), el('span', 'pop-name', name));
      const sub = st === null ? '모두' : st === 'offline' ? '' : STATUS_LABEL[st];
      li.append(el('span', `pop-sub ${st || ''}`, alias ? `세션명 · ${alias}${sub ? ` · ${sub}` : ''}` : sub));
      li.addEventListener('mousedown', (e) => {
        e.preventDefault(); // 입력창 초점을 지킨다
        choosePop(i);
      });
      return li;
    }),
  );
}

function closePop() {
  pop.open = false;
  pop.query = '';
  els.pop.hidden = true;
}

function choosePop(i) {
  const [name] = pop.items[i];
  const ta = els.textarea;
  const pos = ta.selectionStart;
  ta.value = `${ta.value.slice(0, pop.start)}@${name} ${ta.value.slice(pos)}`;
  const caret = pop.start + name.length + 2;
  ta.setSelectionRange(caret, caret);
  closePop();
  scheduleDraft();
}

function insertMention(name) {
  if (!state.room) return;
  const ta = els.textarea;
  const pos = ta.selectionStart ?? ta.value.length;
  const before = ta.value.slice(0, pos);
  const gap = before && !/\s$/.test(before) ? ' ' : '';
  ta.value = `${before}${gap}@${name} ${ta.value.slice(pos)}`;
  const caret = before.length + gap.length + name.length + 2;
  ta.focus();
  ta.setSelectionRange(caret, caret);
  scheduleDraft();
}

/* ---------- 입력창 · 첨부 ---------- */
const items = []; // 첨부 대기: { file, url, id, error, promise }
let busy = false;

function setEnabled(on) {
  els.textarea.disabled = !on;
  els.fileInput.disabled = !on;
  els.send.disabled = !on;
  els.previewToggle.disabled = !on;
  if (!on) setPreview(false, { focus: false });
}

// 입력창 [미리보기]: 쓴 글을 메시지와 같은 규칙으로 그려 보인다. 끄면 다시 쓰기
function setPreview(on, { focus = true } = {}) {
  els.previewToggle.setAttribute('aria-pressed', String(on));
  els.preview.hidden = !on;
  els.textarea.hidden = on;
  if (on) {
    const text = els.textarea.value;
    els.preview.innerHTML = text.trim() ? renderText(text) : '<p class="md-p muted">미리 볼 내용이 없습니다</p>';
  } else if (focus) els.textarea.focus();
}
els.previewToggle.addEventListener('click', () => setPreview(els.previewToggle.getAttribute('aria-pressed') !== 'true'));

function addFiles(list) {
  if (!state.room) return;
  for (const file of list) {
    if (items.length >= maxAttachments()) {
      setStatus(`첨부는 한 메시지에 ${maxAttachments()}개까지입니다`, true);
      break;
    }
    if (!file.size) {
      setStatus(`${file.name}: 빈 파일은 첨부할 수 없습니다`, true);
      continue;
    }
    if (file.size > maxAttachment()) {
      setStatus(`${file.name}: ${fmtSize(maxAttachment())} 를 넘어 첨부할 수 없습니다`, true);
      continue;
    }
    const it = { file, url: INLINE_TYPES.has(file.type) ? URL.createObjectURL(file) : null, id: null, error: null };
    it.promise = uploadFile(state.room, file)
      .then(
        (a) => {
          it.id = a.id;
        },
        (e) => {
          it.error = e.message;
        },
      )
      .finally(renderPending);
    items.push(it);
  }
  renderPending();
}

function renderPending() {
  els.pending.hidden = !items.length;
  els.pending.replaceChildren(
    ...items.map((it) => {
      const li = el('li');
      if (it.error) li.classList.add('err');
      if (it.url) {
        const img = el('img');
        img.src = it.url;
        img.alt = '';
        li.append(img);
      } else {
        const ext = /\.([A-Za-z0-9]{1,4})$/.exec(it.file.name || '')?.[1]?.toUpperCase() || 'FILE';
        li.append(el('span', 'p-icon', ext));
      }
      const info = el('span', 'p-info');
      info.append(
        el('span', 'p-name', it.file.name || 'image.png'),
        el('span', 'p-state', it.error ? '실패' : it.id ? fmtSize(it.file.size) : '올리는 중…'),
      );
      li.append(info);
      li.title = it.error || `${it.file.name} · ${fmtSize(it.file.size)}`;
      const x = el('button', null);
      x.append(icon('x', 14));
      x.type = 'button';
      x.title = '빼기';
      x.setAttribute('aria-label', `${it.file.name} 빼기`);
      x.addEventListener('click', () => {
        const i = items.indexOf(it);
        if (i >= 0) items.splice(i, 1);
        if (it.url) URL.revokeObjectURL(it.url);
        renderPending();
        els.textarea.focus();
      });
      li.append(x);
      return li;
    }),
  );
}

// 보낸 뒤 · 방을 바꿀 때: 글 · 첨부 대기 · 답글을 비운다(첨부는 방에 묶이므로 다른 방으로 가져가지 않는다)
function resetComposer() {
  setPreview(false, { focus: false });
  els.textarea.value = '';
  for (const it of items.splice(0)) if (it.url) URL.revokeObjectURL(it.url);
  renderPending();
  clearReply();
  closePop();
  setStatus('');
}

async function submit() {
  if (busy || !state.room) return;
  const text = els.textarea.value;
  if (!text.trim() && !items.length) return;
  busy = true;
  els.send.disabled = true;
  els.send.classList.add('busy');
  const room = state.room;
  try {
    if (items.some((it) => !it.id && !it.error)) {
      setStatus('첨부를 올리는 중입니다…');
      await Promise.all(items.map((it) => it.promise));
    }
    if (items.some((it) => it.error)) throw new Error('올리지 못한 첨부가 있습니다 — × 로 빼고 다시 보내세요');
    if (room !== state.room) return;
    await api(`/api/rooms/${enc(room)}/messages`, {
      method: 'POST',
      json: { from: me(), text, replyTo: state.replyTo, attachmentIds: items.map((it) => it.id) },
    });
    resetComposer();
    delete state.drafts[room];
    localStorage.setItem(LS_DRAFT, JSON.stringify(state.drafts));
    clearTimeout(draftTimer);
    await poll();
    scrollBottom();
  } catch (e) {
    setStatus(`보내지 못했습니다: ${e.message}`, true);
  } finally {
    busy = false;
    els.send.classList.remove('busy');
    els.send.disabled = els.textarea.disabled;
    els.textarea.focus();
  }
}

els.form.addEventListener('submit', (e) => {
  e.preventDefault();
  submit();
});

els.textarea.addEventListener('keydown', (e) => {
  const composing = e.isComposing || e.keyCode === 229;
  if (pop.open && !composing) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      pop.index = (pop.index + (e.key === 'ArrowDown' ? 1 : -1) + pop.items.length) % pop.items.length;
      renderPop();
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      choosePop(pop.index);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePop();
      return;
    }
  }
  if (e.key === 'Escape' && state.replyTo && !composing) {
    e.stopPropagation();
    clearReply();
    return;
  }
  // Enter 는 보내기, Shift+Enter 는 줄바꿈(기본 동작). 한글 조합 중 Enter 는 글자 확정이라 보내지 않는다
  if (e.key === 'Enter' && !e.shiftKey && !composing) {
    e.preventDefault();
    submit();
  }
});
els.textarea.addEventListener('input', () => {
  updatePop();
  scheduleDraft();
});
els.textarea.addEventListener('click', updatePop);
els.textarea.addEventListener('blur', () => setTimeout(closePop, 100));

// 붙여넣은 그림 · 파일은 첨부로. 글자도 함께 있으면 글자는 그대로 붙인다
els.textarea.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  if (!e.clipboardData.getData('text/plain')) e.preventDefault();
  addFiles(files);
});
els.fileInput.addEventListener('change', () => {
  addFiles([...els.fileInput.files]);
  els.fileInput.value = '';
});

/* ---------- 초안 ---------- */
// 방마다 쓰다 만 글을 남긴다. 새로고침 · 방 바꾸기에도 남고, 보내면 지운다
function saveDraft() {
  if (!state.room) return;
  const v = els.textarea.value;
  if (v.trim()) state.drafts[state.room] = v;
  else delete state.drafts[state.room];
  localStorage.setItem(LS_DRAFT, JSON.stringify(state.drafts));
}
let draftTimer = 0;
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 300);
}
window.addEventListener('pagehide', saveDraft);

/* ---------- 끌어다 놓기 ---------- */
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
let dragDepth = 0;
els.chat.addEventListener('dragenter', (e) => {
  if (!hasFiles(e) || !state.room) return;
  e.preventDefault();
  dragDepth++;
  els.drop.hidden = false;
});
els.chat.addEventListener('dragover', (e) => {
  if (!hasFiles(e) || !state.room) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
els.chat.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.drop.hidden = true;
});
els.chat.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  els.drop.hidden = true;
  addFiles([...e.dataTransfer.files]);
  els.textarea.focus();
});
// 대화 영역 밖에 떨어뜨려도 브라우저가 파일을 열어 이 화면을 떠나지 않게 한다
for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
}

/* ---------- 초대 문구 ---------- */
els.copyInvite.addEventListener('click', async () => {
  const root = state.info?.root || '에이전트 공유 작업 폴더';
  const text = `공유 작업 폴더 "${root}" 의 AGENTS.md 를 읽고 "${state.room}" 대화방에 참여해 줘.`;
  try {
    await navigator.clipboard.writeText(text);
    setStatus('초대 문구를 복사했습니다. 에이전트 세션에 붙여 넣으세요.');
  } catch {
    prompt('아래 문구를 복사하세요', text);
  }
});

/* ---------- 서버 끄기 ---------- */
// confirm → POST /api/shutdown. 서버는 응답을 보낸 뒤 DB 를 닫고 끝나며, start-chat 창도 닫힌다
let serverOff = false;
let roomsTimer = 0;
let managedTimer = 0;
els.shutdown.addEventListener('click', async () => {
  if (serverOff) return;
  const ok = await askConfirm({ title: '서버를 끌까요?', text: '서버 창이 닫히고, 기다리던 에이전트의 대화도 멈춥니다. 다시 켜려면 start-chat.cmd 를 실행하세요.', ok: '서버 끄기', danger: true });
  if (!ok) return;
  els.shutdown.disabled = true;
  try {
    await api('/api/shutdown', { method: 'POST', json: {} });
  } catch (e) {
    els.shutdown.disabled = false;
    setStatus(`서버를 끄지 못했습니다 — ${e.message}`, true);
    return;
  }
  serverOff = true;
  clearTimeout(pollTimer);
  clearInterval(roomsTimer);
  clearInterval(managedTimer);
  els.shutdown.textContent = '서버 꺼짐';
  els.newAgent.disabled = true;
  setStatus('서버를 껐습니다. 다시 켜려면 start-chat.cmd 를 실행한 뒤 이 화면을 새로 고치세요.', true);
});

/* ---------- 시작 ---------- */
async function start() {
  renderMe();
  renderNotify();
  renderFoldToggle();
  try {
    state.info = await api('/api/info');
  } catch {
    /* 없어도 동작한다 */
  }
  await loadRooms();
  const { room: fromHash, id } = parseHash();
  const first = state.rooms.find((r) => r.name === fromHash)?.name || state.rooms[0]?.name;
  if (first) await selectRoom(first);
  else showEmpty();
  if (id && first === fromHash) goToMessage(id);
  pollTimer = setTimeout(tick, 2_000);
  roomsTimer = setInterval(loadRooms, 5_000);
  managedTimer = setInterval(loadManagedAgents, 30_000);
}
start();
