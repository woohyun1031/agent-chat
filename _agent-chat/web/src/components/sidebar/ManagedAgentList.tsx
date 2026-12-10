// 서버가 시작한 Claude Code 에이전트: 이름 · 상태 · [열기](터미널 접속) · [중지]
import { useState } from 'react';
import { api } from '../../api/client.ts';
import { ep } from '../../api/endpoints.ts';
import type { ManagedAgent } from '../../api/types.ts';
import { askConfirm } from '../../store/confirm.ts';
import { loadManagedAgents, loadSessions, setStatus } from '../../store/poller.ts';
import { store, useApp } from '../../store/state.ts';

const STATUS: Record<string, string> = {
  running: '실행 중', active: '실행 중', starting: '시작 중', idle: '대기 중', waiting: '대기 중', blocked: '확인 대기',
  stopped: '중지됨', offline: '오프라인', unverified: '확인 불가', completed: '완료', failed: '실패',
};
export const managedStatusText = (value: string | undefined) => (value && STATUS[value]) || value || '상태 확인 중';

async function control(agent: ManagedAgent, action: 'attach' | 'stop'): Promise<void> {
  const room = store.get().room;
  if (!room) return;
  if (action === 'stop') {
    const ok = await askConfirm({ title: `${agent.name}을 중지할까요?`, text: '이 에이전트의 백그라운드 실행을 중지합니다. 대화 기록은 남습니다.', ok: '중지', danger: true });
    if (!ok || room !== store.get().room) return;
  }
  try {
    await api(ep.managedAction(room, agent.sessionId, action), { method: 'POST', json: {} });
    setStatus(action === 'attach' ? `${agent.name} 터미널 창을 열었습니다` : `${agent.name}을 중지했습니다`);
    await Promise.all([loadManagedAgents(), loadSessions()]);
  } catch (e) {
    setStatus(`${agent.name} ${action === 'attach' ? '열기' : '중지'} 실패: ${(e as Error).message}`, true);
  }
}

function AgentRow({ agent }: { agent: ManagedAgent }) {
  const [busy, setBusy] = useState<'attach' | 'stop' | null>(null);
  const run = async (action: 'attach' | 'stop') => {
    setBusy(action);
    try {
      await control(agent, action);
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className="managed-agent">
      <span className="managed-agent-info">
        <strong className="managed-agent-name">{agent.name}</strong>
        <span className="managed-agent-status">{agent.stoppedAt ? '중지됨' : managedStatusText(agent.status)}</span>
      </span>
      {!agent.stoppedAt && (
        <>
          <button type="button" className="managed-agent-action" title={`${agent.name} 터미널 열기`} disabled={busy === 'attach'} onClick={() => void run('attach')}>열기</button>
          <button type="button" className="managed-agent-action danger" title={`${agent.name} 중지`} disabled={busy === 'stop'} onClick={() => void run('stop')}>중지</button>
        </>
      )}
    </li>
  );
}

export function ManagedAgentList() {
  const room = useApp((s) => s.room);
  const agents = useApp((s) => s.managedAgents);
  const error = useApp((s) => s.managedAgentsError);
  return (
    <ul id="managed-agents" className="managed-agents" aria-label="서버가 띄운 에이전트">
      {!room ? null : error ? <li className="side-empty">{error}</li> : agents.map((a) => <AgentRow key={a.sessionId} agent={a} />)}
    </ul>
  );
}
