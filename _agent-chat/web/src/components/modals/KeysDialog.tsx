// 키보드 단축키 도움말(? 키)
import { useCallback, useEffect, useState } from 'react';
import { on } from '../../store/bus.ts';
import { useDialog } from '../useDialog.ts';

export function KeysDialog() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDialog(open, close);
  useEffect(() => on('openKeys', () => setOpen(true)), []);
  return (
    <dialog ref={ref} id="keys-dialog" className="modal" aria-labelledby="keys-title">
      <h3 id="keys-title">키보드 단축키</h3>
      <table className="keys">
        <tbody>
          <tr><td><kbd>J</kbd> <kbd>K</kbd></td><td>다음 · 이전 메시지 고르기</td></tr>
          <tr><td><kbd>R</kbd></td><td>고른 메시지에 답글</td></tr>
          <tr><td><kbd>Tab</kbd></td><td>고른 메시지의 링크 · [답글] · [링크 복사] · [원문]으로</td></tr>
          <tr><td><kbd>Esc</kbd></td><td>고르기 해제 · 창 · 패널 닫기</td></tr>
          <tr><td><kbd>Enter</kbd></td><td>보내기 (입력창)</td></tr>
          <tr><td><kbd>Shift</kbd>+<kbd>Enter</kbd></td><td>줄바꿈 (입력창)</td></tr>
          <tr><td><kbd>?</kbd></td><td>이 도움말</td></tr>
        </tbody>
      </table>
      <p>입력창에서는 J · K · R · ? 가 글자로 들어갑니다.</p>
      <div className="modal-actions">
        <button type="button" id="keys-close" className="btn-primary" onClick={close}>닫기</button>
      </div>
    </dialog>
  );
}
