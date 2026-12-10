// ② C 입력 묶음 — Composer · ReplyChip · PreviewPane · PendingFiles · StatusLine · MentionPopup · 초안 · 끌어다 놓기 · 붙여넣기
import { useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';

export function Composer() {
  const status = useApp((s) => s.status);
  return (
    <>
      <form id="composer" className="composer">
        <ul id="mention-pop" className="mention-pop" role="listbox" aria-label="이름 고르기" hidden />
        <div className="box">
          <div id="reply-chip" className="reply-chip" hidden>
            <span className="reply-label">↪ 답글</span>
            <button type="button" className="reply-target" title="원문으로 가기" />
            <button type="button" className="reply-cancel" aria-label="답글 취소" title="답글 취소 (Esc)">
              <Icon name="x" size={14} />
            </button>
          </div>
          <ul className="pending" hidden />
          <div className="preview text" hidden />
          <textarea rows={2} placeholder="메시지를 입력하세요 — 마크다운(표 · 목록 · **굵게** · `코드`)을 쓸 수 있습니다" disabled aria-label="메시지" />
          <div className="box-bar">
            <label className="attach-btn" title="파일 첨부(끌어다 놓기 · 붙여넣기도 됩니다)">
              <input type="file" multiple hidden disabled />
              <Icon name="clip" size={15} /> 파일
            </label>
            <button type="button" id="preview-toggle" className="attach-btn" aria-pressed="false" disabled title="마크다운으로 어떻게 보일지 미리 봅니다">미리보기</button>
            <span className="hint muted">Enter 보내기 · Shift+Enter 줄바꿈 · <code>@</code> 이름 고르기 · <code>@all</code> 모두 · 입력창 밖 <code>?</code> 단축키</span>
            <button type="submit" className="send" disabled aria-label="보내기" title="보내기 (Enter)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.4 20.4 21 12 3.4 3.6v6.6L15 12 3.4 13.8z" fill="currentColor" /></svg>
            </button>
          </div>
        </div>
        <p className={`status${status.error ? ' error' : ''}`} role="status">{status.text}</p>
      </form>
      <div id="drop" className="drop" hidden><span>여기에 놓으면 첨부합니다</span></div>
    </>
  );
}
