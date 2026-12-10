// 새 방 만들기(모달). 이름이 비면 [만들기] 잠금, 만드는 중에는 Esc · 취소 잠금
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoom } from '../../store/actions.ts';
import { on } from '../../store/bus.ts';
import { useDialog } from '../useDialog.ts';

export function RoomDialog() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDialog(open, close, busy);

  useEffect(() => on('openRoomDialog', () => {
    setName('');
    setError('');
    setOpen(true);
  }), []);
  useEffect(() => {
    if (open && !busy) input.current?.focus();
  }, [open, busy]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    setError('');
    try {
      await createRoom(n);
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} id="room-dialog" className="modal agent-dialog" aria-labelledby="room-dialog-title">
      <form id="room-form" noValidate onSubmit={submit}>
        <h3 id="room-dialog-title">새 방 만들기</h3>
        <p>보통 작업할 소스 폴더 이름과 같게 짓습니다. 방 문서 폴더도 함께 생깁니다.</p>
        <label className="agent-field">방 이름
          <input
            ref={input} id="room-name" type="text" maxLength={80} autoComplete="off" spellCheck={false} disabled={busy}
            value={name} onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
          />
        </label>
        <p id="room-error" className="agent-error" role="alert" hidden={!error}>{error}</p>
        <div className="modal-actions">
          <button type="button" id="room-cancel" className="ghost" disabled={busy} onClick={close}>취소</button>
          <button type="submit" id="room-submit" className="btn-primary" disabled={busy || !name.trim()}>{busy ? '만드는 중…' : '만들기'}</button>
        </div>
      </form>
    </dialog>
  );
}
