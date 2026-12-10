// 확인 창(모달): 브라우저 confirm 대신. 제목 + 설명 + [취소] + 주 행동 1개(design-system.md).
// askConfirm 은 Promise 로 답을 돌려주고, 그리는 것은 components/modals/ConfirmDialog.tsx 가 한다
import { createStore } from './store.ts';

export interface ConfirmRequest {
  title: string;
  text: string;
  ok?: string;
  danger?: boolean;
}

interface Pending extends ConfirmRequest {
  resolve: (ok: boolean) => void;
}

export const confirmStore = createStore<{ req: Pending | null }>({ req: null });

export function askConfirm(req: ConfirmRequest): Promise<boolean> {
  confirmStore.get().req?.resolve(false); // 앞의 것이 열려 있으면 취소로 닫는다
  return new Promise((resolve) => confirmStore.set({ req: { ...req, resolve } }));
}

export function answerConfirm(ok: boolean): void {
  const req = confirmStore.get().req;
  if (!req) return;
  confirmStore.set({ req: null });
  req.resolve(ok);
}
