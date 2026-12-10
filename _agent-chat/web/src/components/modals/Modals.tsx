// ② C 창 묶음 — ConfirmDialog · KeysDialog. (새 방 · 에이전트 추가 창은 사이드바 묶음 SidebarDialogs)
// <dialog> 는 showModal() 로 열면 맨 위 층에 그려져 .app 배치와 상관없다
import { ConfirmDialog } from './ConfirmDialog.tsx';

export function Modals() {
  return (
    <>
      <ConfirmDialog />
      <dialog id="keys-dialog" className="modal" aria-labelledby="keys-title">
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
          <button type="button" id="keys-close" className="btn-primary">닫기</button>
        </div>
      </dialog>
    </>
  );
}
