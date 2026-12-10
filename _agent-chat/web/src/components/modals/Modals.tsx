// ② C 창 묶음 — ConfirmDialog(askConfirm 을 Promise 훅으로) · KeysDialog · RoomDialog · AgentDialog
// <dialog> 는 showModal() 로 열면 맨 위 층에 그려져 .app 배치와 상관없다
export function Modals() {
  return (
    <>
      <dialog id="confirm" className="modal" aria-labelledby="confirm-title">
        <h3 id="confirm-title" />
        <p id="confirm-text" />
        <div className="modal-actions">
          <button type="button" id="confirm-cancel" className="ghost">취소</button>
          <button type="button" id="confirm-ok" className="btn-primary">확인</button>
        </div>
      </dialog>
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
      <dialog id="room-dialog" className="modal agent-dialog" aria-labelledby="room-dialog-title">
        <form id="room-form" noValidate>
          <h3 id="room-dialog-title">새 방 만들기</h3>
          <p>보통 작업할 소스 폴더 이름과 같게 짓습니다. 방 문서 폴더도 함께 생깁니다.</p>
          <label className="agent-field">방 이름
            <input id="room-name" type="text" maxLength={80} autoComplete="off" spellCheck={false} />
          </label>
          <p id="room-error" className="agent-error" role="alert" hidden />
          <div className="modal-actions">
            <button type="button" id="room-cancel" className="ghost">취소</button>
            <button type="submit" id="room-submit" className="btn-primary" disabled>만들기</button>
          </div>
        </form>
      </dialog>
      <dialog id="agent-dialog" className="modal agent-dialog" aria-labelledby="agent-dialog-title">
        <form id="agent-form">
          <h3 id="agent-dialog-title">에이전트 추가</h3>
          <p>이 방에 Claude Code 에이전트를 백그라운드로 시작합니다.</p>
          <div className="agent-auth">
            <span id="agent-auth-status" role="status">인증 상태 확인 중…</span>
            <button type="button" id="agent-login" className="ghost" hidden>로그인 창 열기</button>
            <button type="button" id="agent-auth-refresh" className="ghost">다시 확인</button>
          </div>
          <label className="agent-field">모델
            <select id="agent-model" required defaultValue="sonnet">
              <option value="sonnet">Sonnet</option>
              <option value="opus">Opus</option>
              <option value="fable">Fable</option>
            </select>
          </label>
          <label className="agent-field">첫 일 <span className="muted">(선택)</span>
            <textarea id="agent-first-task" rows={3} maxLength={2000} placeholder="비워 두면 리더의 지시를 기다립니다" />
          </label>
          <label className="agent-field">자동 압축 기준 <span className="muted">(토큰)</span>
            <input id="agent-compact" type="number" min={100000} max={1000000} step={10000} defaultValue={200000} required />
          </label>
          <label className="agent-check"><input id="agent-keep-pressure" type="checkbox" /> 메모리 부족 시에도 대기 유지 <span className="muted">(PC가 느려질 수 있음)</span></label>
          <p className="agent-note">권한 방식: 기본값(default). 권한 확인이 필요하면 [열기]로 터미널에 접속합니다. 가용 메모리 1.5GB 이상, 이 PC 전체에서 백그라운드 에이전트 최대 4개까지 시작할 수 있습니다.</p>
          <p id="agent-error" className="agent-error" role="alert" hidden />
          <button type="button" id="agent-trust" className="ghost" hidden>신뢰 확인 창 열기</button>
          <div className="modal-actions">
            <button type="button" id="agent-cancel" className="ghost">취소</button>
            <button type="submit" id="agent-submit" className="btn-primary" disabled>시작</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
