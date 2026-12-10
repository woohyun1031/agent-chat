// ② B 메시지 묶음 — MessageList(날짜 구분 · 묶어 보이기 · 안내 줄 · [맨 아래로]) · MessageRow · AskBar · 키보드 · 해시 이동
// 본문 HTML 은 lib/markdown.ts renderText(text, { room, byId }) 를 dangerouslySetInnerHTML 로 넣는다(결정 D4)
export function MessageList() {
  return (
    <div className="chat-body">
      <section id="messages" className="messages" aria-live="polite" />
      <button type="button" id="jump" className="jump" hidden>새 메시지 ↓</button>
    </div>
  );
}
