// ② C 입력 묶음 — 입력창 · 답글 칩 · 미리보기 · 첨부 대기 · 상태 줄 · @이름 고르기 · 초안 · 끌어다 놓기 · 붙여넣기.
// 입력칸은 방마다 새로 만든다(key=방) — 방을 바꾸면 글 · 첨부 대기 · 미리보기가 비고 그 방의 초안을 불러온다(옛 resetComposer)
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { api, uploadFile } from '../../api/client.ts';
import { ep } from '../../api/endpoints.ts';
import { fmtSize } from '../../lib/format.ts';
import { renderText, snippet } from '../../lib/markdown.ts';
import { LS_DRAFT, lsSet } from '../../lib/storage.ts';
import { emit, on } from '../../store/bus.ts';
import { poll, setStatus } from '../../store/poller.ts';
import { me, store, useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';
import { mentionCandidates, MentionPop, type PopState } from './MentionPop.tsx';

const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

interface Pending {
  key: number;
  file: File;
  url: string | null;
  id: string | null;
  error: string | null;
  promise: Promise<void>;
}
let pendingKey = 0;

/* ---------- 초안: 방마다 쓰다 만 글. 새로고침 · 방 바꾸기에도 남고, 보내면 지운다 ---------- */
function saveDraft(room: string, value: string): void {
  const s = store.get();
  if (!s.rooms.some((r) => r.name === room)) return; // 지운 방의 초안은 되살리지 않는다
  const drafts = { ...s.drafts };
  if (value.trim()) drafts[room] = value;
  else delete drafts[room];
  lsSet(LS_DRAFT, JSON.stringify(drafts));
  store.set({ drafts });
}
function dropDraft(room: string): void {
  const drafts = { ...store.get().drafts };
  delete drafts[room];
  lsSet(LS_DRAFT, JSON.stringify(drafts));
  store.set({ drafts });
}

function ReplyChip({ onFocus }: { onFocus: () => void }) {
  const replyTo = useApp((s) => s.replyTo);
  const m = useApp((s) => (s.replyTo ? s.byId.get(s.replyTo) : undefined));
  return (
    <div id="reply-chip" className="reply-chip" hidden={!replyTo || !m}>
      <span className="reply-label">↪ 답글</span>
      <button type="button" className="reply-target" title="원문으로 가기" onClick={() => replyTo && emit('goToMessage', replyTo)}>
        {m && <><span className="quote-from">{m.from}</span><span className="quote-text">{snippet(m)}</span></>}
      </button>
      <button
        type="button" className="reply-cancel" aria-label="답글 취소" title="답글 취소 (Esc)"
        onClick={() => {
          store.set({ replyTo: null });
          onFocus();
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

function ComposerBox({ room }: { room: string | null }) {
  const [text, setText] = useState(() => (room && store.get().drafts[room]) || '');
  const [items, setItems] = useState<Pending[]>([]);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pop, setPop] = useState<PopState | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const textRef = useRef(text);
  textRef.current = text;
  const draftTimer = useRef(0);
  const on_ = !!room;

  const focus = useCallback(() => ta.current?.focus(), []);
  const scheduleDraft = useCallback(() => {
    clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => room && saveDraft(room, textRef.current), 300);
  }, [room]);

  // 방을 떠날 때 · 창을 닫을 때 쓰다 만 글을 남긴다. 미리 본 그림 주소는 돌려준다
  useEffect(() => {
    const flush = () => {
      clearTimeout(draftTimer.current);
      if (room) saveDraft(room, textRef.current);
    };
    addEventListener('pagehide', flush);
    return () => {
      removeEventListener('pagehide', flush);
      flush();
      for (const it of itemsRef.current) if (it.url) URL.revokeObjectURL(it.url);
    };
  }, [room]);

  const setCaret = (value: string, caret: number) => {
    setText(value);
    requestAnimationFrame(() => ta.current?.setSelectionRange(caret, caret));
  };

  /* ---------- @ 이름 고르기 ---------- */
  const updatePop = (value = ta.current?.value ?? '') => {
    const el = ta.current;
    if (!el) return;
    const pos = el.selectionStart;
    if (pos !== el.selectionEnd) return setPop(null);
    const m = /(^|[\s(])@([\p{L}\p{N}_.-]{0,40})$/u.exec(value.slice(0, pos));
    if (!m) return setPop(null);
    const q = m[2].toLowerCase();
    const list = mentionCandidates()
      .filter(([n, , alias]) => (!alias || q) && n.toLowerCase().includes(q)) // 세션명 별칭은 글자를 쳤을 때만
      .sort((a, b) => Number(b[0].toLowerCase().startsWith(q)) - Number(a[0].toLowerCase().startsWith(q)))
      .slice(0, 8);
    if (!list.length) return setPop(null);
    setPop((p) => ({ items: list, start: pos - m[2].length - 1, query: q, index: p && p.query === q ? Math.min(p.index, list.length - 1) : 0 }));
  };
  const choosePop = (i: number) => {
    if (!pop || !ta.current) return;
    const [name] = pop.items[i];
    const pos = ta.current.selectionStart;
    const value = `${text.slice(0, pop.start)}@${name} ${text.slice(pos)}`;
    setCaret(value, pop.start + name.length + 2);
    setPop(null);
    scheduleDraft();
  };

  // 사이드바에서 이름을 누르면 커서 자리에 @이름
  useEffect(() => on('insertMention', (name) => {
    const el = ta.current;
    if (!room || !el) return;
    const value = el.value;
    const pos = el.selectionStart ?? value.length;
    const before = value.slice(0, pos);
    const gap = before && !/\s$/.test(before) ? ' ' : '';
    el.focus();
    setCaret(`${before}${gap}@${name} ${value.slice(pos)}`, before.length + gap.length + name.length + 2);
    scheduleDraft();
  }), [room, scheduleDraft]);
  useEffect(() => on('focusComposer', focus), [focus]);

  /* ---------- 첨부 ---------- */
  const addFiles = useCallback((list: File[]) => {
    if (!room) return;
    const info = store.get().info;
    const maxSize = info?.maxAttachment ?? 20 * 1024 * 1024;
    const maxCount = info?.maxAttachmentsPerMessage ?? 10;
    const added: Pending[] = [];
    for (const file of list) {
      if (itemsRef.current.length + added.length >= maxCount) {
        setStatus(`첨부는 한 메시지에 ${maxCount}개까지입니다`, true);
        break;
      }
      if (!file.size) {
        setStatus(`${file.name}: 빈 파일은 첨부할 수 없습니다`, true);
        continue;
      }
      if (file.size > maxSize) {
        setStatus(`${file.name}: ${fmtSize(maxSize)} 를 넘어 첨부할 수 없습니다`, true);
        continue;
      }
      const key = ++pendingKey;
      const patch = (p: Partial<Pending>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
      const promise = uploadFile(room, file).then((a) => patch({ id: a.id }), (e: Error) => patch({ error: e.message }));
      added.push({ key, file, url: INLINE_TYPES.has(file.type) ? URL.createObjectURL(file) : null, id: null, error: null, promise });
    }
    if (added.length) setItems((xs) => [...xs, ...added]);
  }, [room]);
  useEffect(() => on('addFiles', addFiles), [addFiles]);
  // 올리기가 끝난 상태는 setItems 로 들어오므로, 보낼 때는 약속(promise)을 기다린 뒤 최신 목록을 본다
  const removeItem = (it: Pending) => {
    if (it.url) URL.revokeObjectURL(it.url);
    setItems((xs) => xs.filter((x) => x.key !== it.key));
    focus();
  };

  /* ---------- 보내기 ---------- */
  const submit = async () => {
    if (busy || !room) return;
    if (!text.trim() && !items.length) return;
    setBusy(true);
    try {
      if (itemsRef.current.some((it) => !it.id && !it.error)) {
        setStatus('첨부를 올리는 중입니다…');
        await Promise.all(itemsRef.current.map((it) => it.promise));
        await new Promise((r) => setTimeout(r)); // 올리기 결과(setItems)가 itemsRef 에 들어오게
      }
      const now = itemsRef.current;
      if (now.some((it) => it.error)) throw new Error('올리지 못한 첨부가 있습니다 — × 로 빼고 다시 보내세요');
      if (room !== store.get().room) return;
      await api(ep.messages(room), {
        method: 'POST',
        json: { from: me(), text, replyTo: store.get().replyTo, attachmentIds: now.map((it) => it.id) },
      });
      // 보낸 뒤: 글 · 첨부 대기 · 답글 · 상태를 비우고 초안을 지운다
      setPreview(false);
      setText('');
      textRef.current = '';
      for (const it of now) if (it.url) URL.revokeObjectURL(it.url);
      setItems([]);
      setPop(null);
      store.set({ replyTo: null });
      setStatus('');
      clearTimeout(draftTimer.current);
      dropDraft(room);
      emit('scrollBottom');
      await poll();
    } catch (e) {
      setStatus(`보내지 못했습니다: ${(e as Error).message}`, true);
    } finally {
      setBusy(false);
      requestAnimationFrame(focus);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const composing = e.nativeEvent.isComposing || e.keyCode === 229;
    if (pop && !composing) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setPop({ ...pop, index: (pop.index + (e.key === 'ArrowDown' ? 1 : -1) + pop.items.length) % pop.items.length });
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
        setPop(null);
        return;
      }
    }
    if (e.key === 'Escape' && store.get().replyTo && !composing) {
      e.stopPropagation();
      store.set({ replyTo: null });
      return;
    }
    // Enter 는 보내기, Shift+Enter 는 줄바꿈(기본 동작). 한글 조합 중 Enter 는 글자 확정이라 보내지 않는다
    if (e.key === 'Enter' && !e.shiftKey && !composing) {
      e.preventDefault();
      void submit();
    }
  };

  // 붙여넣은 그림 · 파일은 첨부로. 글자도 함께 있으면 글자는 그대로 붙인다
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    if (!e.clipboardData.getData('text/plain')) e.preventDefault();
    addFiles(files);
  };

  const byId = useApp((s) => s.byId);
  const previewHtml = preview
    ? (text.trim() ? renderText(text, { room, byId }) : '<p class="md-p muted">미리 볼 내용이 없습니다</p>')
    : '';

  return (
    <>
      <MentionPop pop={pop} onChoose={choosePop} />
      <div className="box">
        <ReplyChip onFocus={focus} />
        <ul className="pending" hidden={!items.length}>
          {items.map((it) => (
            <li key={it.key} className={it.error ? 'err' : undefined} title={it.error || `${it.file.name} · ${fmtSize(it.file.size)}`}>
              {it.url
                ? <img src={it.url} alt="" />
                : <span className="p-icon">{/\.([A-Za-z0-9]{1,4})$/.exec(it.file.name || '')?.[1]?.toUpperCase() || 'FILE'}</span>}
              <span className="p-info">
                <span className="p-name">{it.file.name || 'image.png'}</span>
                <span className="p-state">{it.error ? '실패' : it.id ? fmtSize(it.file.size) : '올리는 중…'}</span>
              </span>
              <button type="button" title="빼기" aria-label={`${it.file.name} 빼기`} onClick={() => removeItem(it)}>
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
        <div className="preview text" hidden={!preview} dangerouslySetInnerHTML={{ __html: previewHtml }} />
        <textarea
          ref={ta} rows={2} placeholder="메시지를 입력하세요 — 마크다운(표 · 목록 · **굵게** · `코드`)을 쓸 수 있습니다"
          disabled={!on_} hidden={preview} aria-label="메시지" value={text}
          onChange={(e) => {
            setText(e.target.value);
            updatePop(e.target.value);
            scheduleDraft();
          }}
          onClick={() => updatePop()} onKeyDown={onKeyDown} onPaste={onPaste}
          onBlur={() => setTimeout(() => setPop(null), 100)}
        />
        <div className="box-bar">
          <label className="attach-btn" title="파일 첨부(끌어다 놓기 · 붙여넣기도 됩니다)">
            <input
              type="file" multiple hidden disabled={!on_}
              onChange={(e) => {
                addFiles([...(e.target.files || [])]);
                e.target.value = '';
              }}
            />
            <Icon name="clip" size={15} /> 파일
          </label>
          <button
            type="button" id="preview-toggle" className="attach-btn" aria-pressed={preview} disabled={!on_} title="마크다운으로 어떻게 보일지 미리 봅니다"
            onClick={() => {
              setPreview(!preview);
              if (preview) requestAnimationFrame(focus);
            }}
          >
            미리보기
          </button>
          <span className="hint muted">Enter 보내기 · Shift+Enter 줄바꿈 · <code>@</code> 이름 고르기 · <code>@all</code> 모두 · 입력창 밖 <code>?</code> 단축키</span>
          <button type="submit" className={`send${busy ? ' busy' : ''}`} disabled={!on_ || busy} aria-label="보내기" title="보내기 (Enter)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.4 20.4 21 12 3.4 3.6v6.6L15 12 3.4 13.8z" fill="currentColor" /></svg>
          </button>
        </div>
      </div>
      <SubmitBridge onSubmit={submit} />
    </>
  );
}

// <form> 의 submit(보내기 단추) → 지금 입력칸의 submit. 폼은 방마다 새로 만들지 않으므로 다리를 둔다
let submitRef: (() => Promise<void>) | null = null;
function SubmitBridge({ onSubmit }: { onSubmit: () => Promise<void> }) {
  submitRef = onSubmit;
  useEffect(() => () => {
    if (submitRef === onSubmit) submitRef = null;
  });
  return null;
}

/* ---------- 끌어다 놓기: 대화 영역(#chat)에 파일을 놓으면 첨부 ---------- */
function useDrop(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const chat = document.getElementById('chat');
    if (!chat) return;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types || [])].includes('Files');
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e) || !store.get().room) return;
      e.preventDefault();
      depth++;
      setShown(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e) || !store.get().room) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setShown(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setShown(false);
      emit('addFiles', [...(e.dataTransfer?.files || [])]);
      emit('focusComposer');
    };
    // 대화 영역 밖에 떨어뜨려도 브라우저가 파일을 열어 이 화면을 떠나지 않게 한다
    const guard = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    chat.addEventListener('dragenter', enter);
    chat.addEventListener('dragover', over);
    chat.addEventListener('dragleave', leave);
    chat.addEventListener('drop', drop);
    addEventListener('dragover', guard);
    addEventListener('drop', guard);
    return () => {
      chat.removeEventListener('dragenter', enter);
      chat.removeEventListener('dragover', over);
      chat.removeEventListener('dragleave', leave);
      chat.removeEventListener('drop', drop);
      removeEventListener('dragover', guard);
      removeEventListener('drop', guard);
    };
  }, []);
  return shown;
}

export function Composer() {
  const room = useApp((s) => s.room);
  const status = useApp((s) => s.status);
  const drop = useDrop();
  return (
    <>
      <form
        id="composer" className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void submitRef?.();
        }}
      >
        <ComposerBox key={room ?? ''} room={room} />
        <p className={`status${status.error ? ' error' : ''}`} role="status">{status.text}</p>
      </form>
      <div id="drop" className="drop" hidden={!drop}><span>여기에 놓으면 첨부합니다</span></div>
    </>
  );
}
