// 확인 창 — store/confirm.ts askConfirm() 이 연다. 되돌릴 수 없는 창(danger)은 [취소]에 초점
import { useEffect, useRef } from 'react';
import { answerConfirm, confirmStore } from '../../store/confirm.ts';
import { useStore } from '../../store/store.ts';
import { useDialog } from '../useDialog.ts';

const onClose = () => answerConfirm(false); // Esc · 바깥 닫기

export function ConfirmDialog() {
  const req = useStore(confirmStore, (s) => s.req);
  const ref = useDialog(!!req, onClose);
  const ok = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (req) (req.danger ? cancel : ok).current?.focus();
  }, [req]);
  return (
    <dialog ref={ref} id="confirm" className="modal" aria-labelledby="confirm-title">
      <h3 id="confirm-title">{req?.title}</h3>
      <p id="confirm-text">{req?.text}</p>
      <div className="modal-actions">
        <button ref={cancel} type="button" id="confirm-cancel" className="ghost" onClick={() => answerConfirm(false)}>취소</button>
        <button ref={ok} type="button" id="confirm-ok" className={req?.danger ? 'btn-danger' : 'btn-primary'} onClick={() => answerConfirm(true)}>
          {req?.ok ?? '확인'}
        </button>
      </div>
    </dialog>
  );
}
