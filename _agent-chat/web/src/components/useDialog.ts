import { useEffect, useRef } from 'react';

// <dialog> 를 open 값에 맞춰 showModal() · close(). Esc · 바깥 닫기는 onClose 로 알린다.
// busy 면 Esc 로 닫히지 않는다(만드는 중 · 시작 중)
export function useDialog(open: boolean, onClose: () => void, busy = false) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    const onCancel = (e: Event) => {
      if (busy) e.preventDefault();
    };
    const onCloseEv = () => onClose();
    dlg.addEventListener('cancel', onCancel);
    dlg.addEventListener('close', onCloseEv);
    return () => {
      dlg.removeEventListener('cancel', onCancel);
      dlg.removeEventListener('close', onCloseEv);
    };
  }, [busy, onClose]);
  return ref;
}
