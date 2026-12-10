import { useState, type MouseEvent } from 'react';
import type { Session } from '../api/types.ts';
import { focusAgent } from '../store/actions.ts';
import { Icon } from './Icon.tsx';

// [창으로] — 그 세션의 터미널 창을 앞으로(사이드바 에이전트 목록 · 확인 요청 버튼 줄)
export function FocusButton({ room, session, className, label }: { room: string; session: Session; className: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const onClick = async (e: MouseEvent) => {
    e.stopPropagation();
    setBusy(true);
    try {
      await focusAgent(room, session);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button" className={className} disabled={busy} onClick={onClick}
      title={`${session.from} 의 터미널 창을 앞으로 가져옵니다${session.hostName ? ` (${session.hostName})` : ''}`}
      aria-label={`${session.from} 창으로`}
    >
      {label || <Icon name="window" size={15} />}
    </button>
  );
}
