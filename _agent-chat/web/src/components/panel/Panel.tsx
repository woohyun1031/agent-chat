// ② C 패널 묶음 — Panel: PinList · TaskBoard · DocList · AttachmentList
import { useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';

export function Panel() {
  const open = useApp((s) => s.panelOpen);
  return (
    <aside id="panel" className="panel" hidden={!open} aria-labelledby="panel-title">
      <header className="panel-head">
        <h3 id="panel-title">방 정보</h3>
        <button type="button" id="panel-close" className="icon-btn" aria-label="닫기" title="닫기 (Esc)">
          <Icon name="x" />
        </button>
      </header>
      <div id="files" className="files">
        <h4>고정 <span className="muted">— 결정 · 계약 · 손 고정</span></h4>
        <ul id="pin-list" className="file-list" />
        <h4>임무 <span className="muted">— 열린 것 · 최근 끝난 것</span></h4>
        <ul id="task-list" className="file-list task-list" />
        <h4>방 문서 <span className="muted">— 방 폴더</span></h4>
        <ul id="doc-list" className="file-list" />
        <h4>첨부 <span className="muted">— 대화에 올린 파일</span></h4>
        <ul id="att-list" className="file-list" />
      </div>
    </aside>
  );
}
