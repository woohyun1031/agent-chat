/* 본문 그리기 · 메시지 링크 · 마크다운 — 옛 public/app.js 렌더러를 그대로 옮김(결정 D4, 골든 비교로 바이트 동일)
 * 원칙: 글 전체를 먼저 이스케이프하고, 그 글자 위에서 우리가 아는 태그만 덧붙인다 → 원시 HTML · 스크립트가 들어갈 길이 없다.
 * 지원: ```코드 블록``` · 표(정렬) · 목록(2단 · 체크박스 읽기 전용) · 제목(#~###) · 인용(>) · 구분선 · 링크(http · https · #) ·
 *       **굵게** · *기울임* · ~~취소선~~ · `코드` · @지목 · 메시지 ID · 대화방 링크. 그림 문법 · 원시 HTML 은 글자로 둔다.
 * 한 줄 바꿈은 줄바꿈 그대로(채팅 감각). 결과는 dangerouslySetInnerHTML 로 넣고, 링크 · 지목 클릭은 위임으로 처리한다.
 * 옛 코드의 state.room · state.byId 는 RenderCtx 로 받는다 */
import type { Message } from '../api/types.ts';
import { decisionSummary } from './ask.ts';
import { enc, fmtTime, safeDecode } from './format.ts';
import { iconHtml } from './icons.ts';
import { MENTION_RE } from './mention.ts';

export interface RenderCtx {
  room: string | null;
  byId: ReadonlyMap<string, Message>;
}

export function escapeHtml(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

// 메시지 ID(lib.mjs 와 같은 형식). 본문의 ID · 대화방 링크는 그 메시지로 가는 링크가 된다
export const ID_PAT = String.raw`\d{8}T\d{9}Z-[\p{L}\p{N}_-]{1,24}-[0-9a-f]{4,8}`;
const URL_LINK_RE = new RegExp(String.raw`https?://(?:127\.0\.0\.1|localhost):\d+/#([^\s/#<>"']+)/(${ID_PAT})`, 'gu');
const BARE_ID_RE = new RegExp(String.raw`(^|[\s(\[])(${ID_PAT})(?![\p{L}\p{N}_-])`, 'gu');

export function msgLink(ctx: RenderCtx, room: string | null, id: string): string {
  const m = room === ctx.room ? ctx.byId.get(id) : null;
  const label = m ? `${m.from} ${fmtTime(new Date(m.at))}` : room === ctx.room ? '메시지 링크' : `#${room} 메시지`;
  return `<a class="msg-link" href="#${escapeHtml(enc(room as string))}/${escapeHtml(id)}" data-room="${escapeHtml(room)}" data-id="${escapeHtml(id)}" title="${escapeHtml(id)}">${iconHtml('arrow', 12)}${escapeHtml(label)}</a>`;
}

const HOLD_RE = /(\d+)/g;
const MD_LINK_RE = /\[([^\]\n]+)\]\(((?:https?:\/\/|#)[^\s()]+)\)/g;
// 이스케이프된 글이라 < > " ' 는 &lt; 등으로 바뀌어 있다 — 그 앞에서 주소를 끊는다
const BARE_URL_RE = /https?:\/\/(?:(?!&(?:lt|gt|quot|#39);)[^\s<>])+/g;
const INNER_LINK_RE = new RegExp(String.raw`^(?:https?://(?:127\.0\.0\.1|localhost):\d+/)?#([^\s/#]+)/(${ID_PAT})$`, 'u');

function extLink(url: string, label: string): string {
  return `<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}
// [글](주소): 대화방 메시지 주소면 메시지 링크, #… 는 같은 화면 이동, 그 밖은 새 탭
function mdLink(label: string, url: string): string {
  const inner = INNER_LINK_RE.exec(url.replace(/&amp;/g, '&'));
  if (inner) {
    const room = safeDecode(inner[1]);
    return `<a class="msg-link" href="#${escapeHtml(enc(room))}/${escapeHtml(inner[2])}" data-room="${escapeHtml(room)}" data-id="${escapeHtml(inner[2])}" title="${escapeHtml(inner[2])}">${label}</a>`;
  }
  if (url.startsWith('#')) return `<a class="md-link" href="${url}">${label}</a>`;
  return extLink(url, label);
}
// 맨 주소 끝의 문장부호는 주소가 아니다
function trimUrl(url: string): [string, string] {
  const m = /[.,;:!?)\]}]+$/.exec(url);
  return m ? [url.slice(0, m.index), m[0]] : [url, ''];
}

// 코드 밖 글자에만: 링크, **굵게**, *기울임*, ~~취소선~~, 대화방 링크, 메시지 ID, @이름
function renderInline(ctx: RenderCtx, esc: string): string {
  return esc
    .split(/(`[^`\n]+`)/)
    .map((seg, i) => {
      if (i % 2 === 1) return `<code>${seg.slice(1, -1)}</code>`;
      const held: string[] = [];
      const hold = (html: string) => `${held.push(html) - 1}`;
      return seg
        .replace(MD_LINK_RE, (_, label: string, url: string) => hold(mdLink(label, url)))
        .replace(URL_LINK_RE, (_, r: string, id: string) => hold(msgLink(ctx, safeDecode(r.replace(/&amp;/g, '&')), id)))
        .replace(BARE_URL_RE, (raw) => {
          const [url, tail] = trimUrl(raw);
          return hold(extLink(url, url)) + tail;
        })
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
        .replace(/(^|[^*\p{L}\p{N}])\*(?![\s*])([^*\n]*?[^\s*])\*(?![*\p{L}\p{N}])/gu, '$1<em>$2</em>')
        .replace(BARE_ID_RE, (_, pre: string, id: string) => pre + msgLink(ctx, ctx.room, id))
        .replace(MENTION_RE, '$1<span class="mention">@$2</span>')
        .replace(HOLD_RE, (_, n: string) => held[Number(n)]);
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

const isTableSep = (line: string) => line.includes('|') && line.includes('-') && TABLE_SEP_RE.test(line);
function splitRow(line: string): string[] {
  let s = line.trim().replace(/\\\|/g, ''); // \| 는 칸 안의 글자 |
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim().replace(//g, '|'));
}
function renderTable(ctx: RenderCtx, header: string, sep: string, rows: string[]): string {
  const heads = splitRow(header);
  const align = splitRow(sep).map((c) => (c.startsWith(':') && c.endsWith(':') ? ' class="al-c"' : c.endsWith(':') ? ' class="al-r"' : ''));
  const cells = (line: string, tag: string) =>
    heads.map((_, i) => `<${tag}${align[i] || ''}>${renderInline(ctx, splitRow(line)[i] ?? '')}</${tag}>`).join('');
  const body = rows.map((r) => `<tr>${cells(r, 'td')}</tr>`).join('');
  return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${cells(header, 'th')}</tr></thead>${body ? `<tbody>${body}</tbody>` : ''}</table></div>`;
}
// 목록: 들여쓰기 2칸 이상 깊어지면 안쪽 목록(2단까지), 번호 목록은 첫 번호부터
function renderList(ctx: RenderCtx, items: RegExpExecArray[]): string {
  let html = '';
  const stack: { indent: number; tag: string }[] = [];
  for (const [, ind, marker, body] of items) {
    const indent = ind.replace(/\t/g, '  ').length;
    const ordered = /\d/.test(marker);
    const tag = ordered ? 'ol' : 'ul';
    while (stack.length > 1 && indent < (stack.at(-1) as { indent: number }).indent) html += `</li></${(stack.pop() as { tag: string }).tag}>`;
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
      ? `<li class="task"><input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'} aria-label="${task[1] === ' ' ? '할 일' : '한 일'}"> ${renderInline(ctx, task[2])}`
      : `<li>${renderInline(ctx, body)}`;
  }
  while (stack.length) html += `</li></${(stack.pop() as { tag: string }).tag}>`;
  return html;
}

// 이스케이프된 글을 줄 단위로 읽어 블록을 만든다. 블록이 아닌 줄은 문단(줄바꿈 유지)
function renderBlocks(ctx: RenderCtx, esc: string): string {
  const lines = esc.replace(/[-]/g, '').split('\n');
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    while (para.length && !para[0].trim()) para.shift();
    while (para.length && !(para.at(-1) as string).trim()) para.pop();
    if (para.length) out.push(`<p class="md-p">${renderInline(ctx, para.join('\n'))}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m: RegExpExecArray | null;
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flush();
      let j = i + 2;
      const rows: string[] = [];
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) rows.push(lines[j++]);
      out.push(renderTable(ctx, line, lines[i + 1], rows));
      i = j - 1;
    } else if ((m = HEADING_RE.exec(line))) {
      flush();
      out.push(`<div class="md-h md-h${Math.min(m[1].length, 3)}" role="heading" aria-level="${m[1].length}">${renderInline(ctx, m[2])}</div>`);
    } else if (HR_RE.test(line)) {
      flush();
      out.push('<hr class="md-hr">');
    } else if (QUOTE_RE.test(line)) {
      flush();
      const inner: string[] = [];
      let j = i;
      while (j < lines.length && (m = QUOTE_RE.exec(lines[j]))) {
        inner.push(m[1]);
        j++;
      }
      out.push(`<blockquote class="md-quote">${renderBlocks(ctx, inner.join('\n'))}</blockquote>`);
      i = j - 1;
    } else if (LIST_RE.test(line)) {
      flush();
      const items: RegExpExecArray[] = [];
      let j = i;
      while (j < lines.length && (m = LIST_RE.exec(lines[j]))) {
        items.push(m);
        j++;
      }
      out.push(renderList(ctx, items));
      i = j - 1;
    } else if (BASIS_RE.test(line)) {
      // 글 끝의 '근거:' 줄(AGENTS.md 4절 쓰는 규칙) — 작고 흐리게
      flush();
      out.push(`<p class="md-p md-basis">${renderInline(ctx, line)}</p>`);
    } else para.push(line);
  }
  flush();
  return out.join('');
}

// ```블록``` 은 그대로(복사 버튼), 그 밖은 마크다운 블록
export function renderText(text: string, ctx: RenderCtx): string {
  return text
    .split(/```[^\n]*\n?/)
    .map((part, i) => {
      const esc = escapeHtml(part);
      if (i % 2 === 1) {
        return `<div class="code"><button type="button" class="code-copy" title="코드 복사">복사</button><pre><code>${esc.replace(/\n$/, '')}</code></pre></div>`;
      }
      return renderBlocks(ctx, esc);
    })
    .join('');
}

// 마크다운 기호를 걷어낸 한 줄 글(답글 인용 · 알림 · 방 목록 미리보기). 표는 칸을 · 로 잇는다
export function plainText(text: string | null | undefined): string {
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
export function snippet(m: Pick<Message, 'text'> & Partial<Pick<Message, 'attachments'>>): string {
  const text = plainText(m.text);
  if (text) return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  if (m.attachments?.length) return `첨부: ${m.attachments.map((a) => a.name).join(', ')}`;
  return '';
}
