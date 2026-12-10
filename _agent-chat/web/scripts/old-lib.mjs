// 옛 화면(public/app.js)의 순수 함수 구역만 잘라 Node vm 에서 돌린다 — 새 lib/* 와 바이트 비교할 기준(골든)을 만드는 용도.
// 브라우저 DOM 이 필요한 줄은 자르는 구역에 들어가지 않게 표지(주석 · 선언 첫 줄)로 범위를 고른다.
// 표지가 바뀌어 못 찾으면 바로 실패한다(조용히 다른 범위를 자르지 않음).
import fs from 'node:fs';
import vm from 'node:vm';

const SECTIONS = [
  ['const ICONS = {', '/* ---------- 확인 창'], // iconHtml
  ['/* ---------- 공통 ---------- */', 'async function api('], // 날짜 · 크기 · 상태 · plainText · snippet
  ['/* ---------- 본문 그리기', '/* ---------- 메시지 한 줄'], // escapeHtml · 지목 · 링크 · 마크다운 · mentionsMe
  ['const CLAMP_LINES', '/** 메시지 한 줄.'], // addressesUser · isChatter
  ['const ASK_RE', '// 요청 ID 에 대한 마지막 결정'], // askOf · decisionOf
];
const EXPORTS = [
  'iconHtml', 'fmtTime', 'fmtDay', 'fmtWhen', 'fmtSize', 'idToDate', 'ago', 'dur', 'statusOf', 'statusText', 'isOnline',
  'decisionSummary', 'plainText', 'snippet', 'escapeHtml', 'renderText', 'mentionsMe', 'isHit', 'isChatter', 'askOf',
  'decisionOf', 'safeDecode', 'STATUS_LABEL', 'STATUS_ORDER',
];

export function sliceOldLib(appJsPath) {
  const src = fs.readFileSync(appJsPath, 'utf8');
  return SECTIONS.map(([from, to]) => {
    const a = src.indexOf(from);
    const b = a < 0 ? -1 : src.indexOf(to, a + from.length);
    if (a < 0 || b < 0) throw new Error(`옛 app.js 에서 구역을 찾지 못했습니다: ${from} … ${to}`);
    return src.slice(a, b);
  }).join('\n');
}

// ctx: { room, me, byId: Map, now: ISO 문자열 } — 옛 코드의 state.room · state.byId · me() · 지금 시각 자리
export function loadOldLib(appJsPath, ctx) {
  const now = Date.parse(ctx.now);
  const sandbox = { state: { room: ctx.room, byId: ctx.byId, info: null }, me: () => ctx.me, encodeURIComponent, decodeURIComponent };
  vm.createContext(sandbox);
  // 지금 시각을 고정한다(ago · dur · fmtWhen 의 '오늘')
  vm.runInContext(`{
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [${now}])); }
      static now() { return ${now}; }
    };
  }`, sandbox);
  return vm.runInContext(`${sliceOldLib(appJsPath)}\n;({ ${EXPORTS.join(', ')} })`, sandbox);
}
