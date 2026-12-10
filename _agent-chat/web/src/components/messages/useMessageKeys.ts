// 키보드(design-system.md R4): J/K 메시지 고르기 · R 답글 · Esc 해제 · ? 도움말.
// 한글 입력 상태에서도 같은 키로 되도록 e.code(자판 위치)로 본다. 입력 중에는 글자로 둔다
import { useEffect, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { setSide } from '../../store/actions.ts';
import { emit } from '../../store/bus.ts';
import { setReply } from '../../store/messages.ts';
import { store } from '../../store/state.ts';

const typingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function useMessageKeys(box: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const selectRow = (row: HTMLElement | null) => {
      flushSync(() => store.set({ kbSel: row?.dataset.id || null }));
      if (!row) return;
      row.focus({ preventScroll: true }); // 초점을 받아 [답글] · [링크 복사] 가 보이고 Tab 으로 들어간다
      row.scrollIntoView({ block: 'nearest' });
    };
    const moveSel = (step: number) => {
      const rows = [...(box.current?.querySelectorAll<HTMLElement>('.row:not([hidden])') ?? [])];
      if (!rows.length) return;
      const i = rows.findIndex((r) => r.dataset.id === store.get().kbSel);
      selectRow(rows[i < 0 ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, i + step))]);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (document.querySelector('dialog[open]')) return; // 모달은 브라우저가 Esc 로 닫는다
      const s = store.get();
      if (e.key === 'Escape') {
        if (s.kbSel && !typingTarget(e.target)) {
          selectRow(null);
          (document.activeElement as HTMLElement | null)?.blur();
        } else if (s.panelOpen) store.set({ panelOpen: false });
        else if (document.body.classList.contains('side-open')) setSide(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || typingTarget(e.target)) return;
      if (e.code === 'Slash' && e.shiftKey) emit('openKeys');
      else if (e.shiftKey) return;
      else if (e.code === 'KeyJ') moveSel(1);
      else if (e.code === 'KeyK') moveSel(-1);
      else if (e.code === 'KeyR' && s.kbSel) setReply(s.kbSel);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [box]);
}
