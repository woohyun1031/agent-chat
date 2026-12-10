// ② C 창 묶음 — ConfirmDialog · KeysDialog. (새 방 · 에이전트 추가 창은 사이드바 묶음 SidebarDialogs)
// <dialog> 는 showModal() 로 열면 맨 위 층에 그려져 .app 배치와 상관없다
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { KeysDialog } from './KeysDialog.tsx';

export function Modals() {
  return (
    <>
      <ConfirmDialog />
      <KeysDialog />
    </>
  );
}
