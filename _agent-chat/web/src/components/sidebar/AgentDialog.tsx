// 에이전트 추가(모달): 로그인 확인 → 모델 · 첫 일 · 자동 압축 기준 · 메모리 부족 시 대기 유지 → 시작.
// 작업 폴더 신뢰가 필요하면(409) [신뢰 확인 창 열기]
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type ApiError } from '../../api/client.ts';
import { ep } from '../../api/endpoints.ts';
import { on } from '../../store/bus.ts';
import { loadManagedAgents, loadSessions, setStatus } from '../../store/poller.ts';
import { store } from '../../store/state.ts';
import { useDialog } from '../useDialog.ts';

interface ErrorState {
  text: string;
  trust: boolean;
}

export function AgentDialog() {
  const [open, setOpen] = useState(false);
  const [authText, setAuthText] = useState('인증 상태 확인 중…');
  const [authReady, setAuthReady] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<ErrorState>({ text: '', trust: false });
  const [model, setModel] = useState('sonnet');
  const [firstTask, setFirstTask] = useState('');
  const [compact, setCompact] = useState('200000');
  const [keep, setKeep] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const openRef = useRef(false);
  openRef.current = open;
  const close = useCallback(() => setOpen(false), []);
  const ref = useDialog(open, close, busy);

  const checkAuth = useCallback(async () => {
    setAuthReady(false);
    setAuthText('인증 상태 확인 중…');
    setShowLogin(false);
    setChecking(true);
    try {
      const { loggedIn } = await api<{ loggedIn: boolean }>(ep.agentsAuth(), { timeoutMs: 60_000 });
      if (!openRef.current) return;
      setAuthReady(loggedIn === true);
      setAuthText(loggedIn === true ? 'Claude Code 로그인됨' : 'Claude Code 로그인이 필요합니다');
      setShowLogin(loggedIn !== true);
    } catch (e) {
      if (openRef.current) setAuthText(`인증 상태를 확인하지 못했습니다: ${(e as Error).message}`);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => on('openAgentDialog', () => {
    if (!store.get().room || openRef.current) return;
    setModel('sonnet');
    setFirstTask('');
    setCompact('200000');
    setKeep(false);
    setError({ text: '', trust: false });
    setOpen(true);
    openRef.current = true;
    void checkAuth();
  }), [checkAuth]);

  const login = async () => {
    setError({ text: '', trust: false });
    try {
      await api(ep.agentsLogin(), { method: 'POST', json: {} });
      setAuthText('로그인 창을 열었습니다. 로그인 후 [다시 확인]을 누르세요');
    } catch (e) {
      setError({ text: `로그인 창을 열지 못했습니다: ${(e as Error).message}`, trust: false });
    }
  };

  const trust = async () => {
    const room = store.get().room;
    if (!room || !openRef.current) return;
    try {
      await api(ep.managedTrust(room), { method: 'POST', json: {} });
      if (room === store.get().room && openRef.current) {
        setError({ text: '신뢰 확인 창을 열었습니다. 그 창에서 작업 폴더를 확인하고 직접 승인한 뒤 [시작]을 다시 누르세요', trust: true });
      }
    } catch (err) {
      if (room === store.get().room && openRef.current) setError({ text: `신뢰 확인 창을 열지 못했습니다: ${(err as Error).message}`, trust: true });
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const room = store.get().room;
    if (!room || !authReady || busy || !form.current?.reportValidity()) return;
    setBusy(true);
    setError({ text: '', trust: false });
    try {
      const agent = await api<{ name?: string }>(ep.managedAgents(room), {
        method: 'POST',
        json: { model, firstTask: firstTask.trim(), autoCompact: Number(compact), keepUnderPressure: keep },
        timeoutMs: 90_000,
      });
      setOpen(false);
      setStatus(`${agent.name || 'Claude Code 에이전트'} 시작을 요청했습니다`);
      if (room === store.get().room) await Promise.all([loadManagedAgents(), loadSessions()]);
    } catch (err) {
      const ae = err as ApiError;
      const needTrust = ae.status === 409 && ae.message.startsWith('작업 폴더 신뢰 필요');
      setError({ text: `에이전트를 시작하지 못했습니다: ${ae.message}`, trust: needTrust });
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} id="agent-dialog" className="modal agent-dialog" aria-labelledby="agent-dialog-title">
      <form ref={form} id="agent-form" onSubmit={submit}>
        <h3 id="agent-dialog-title">에이전트 추가</h3>
        <p>이 방에 Claude Code 에이전트를 백그라운드로 시작합니다.</p>
        <div className="agent-auth">
          <span id="agent-auth-status" role="status">{authText}</span>
          <button type="button" id="agent-login" className="ghost" hidden={!showLogin} disabled={busy} onClick={login}>로그인 창 열기</button>
          <button type="button" id="agent-auth-refresh" className="ghost" disabled={busy || checking} onClick={() => void checkAuth()}>다시 확인</button>
        </div>
        <label className="agent-field">모델
          <select id="agent-model" required value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="sonnet">Sonnet</option>
            <option value="opus">Opus</option>
            <option value="fable">Fable</option>
          </select>
        </label>
        <label className="agent-field">첫 일 <span className="muted">(선택)</span>
          <textarea id="agent-first-task" rows={3} maxLength={2000} placeholder="비워 두면 리더의 지시를 기다립니다" value={firstTask} onChange={(e) => setFirstTask(e.target.value)} />
        </label>
        <label className="agent-field">자동 압축 기준 <span className="muted">(토큰)</span>
          <input id="agent-compact" type="number" min={100000} max={1000000} step={10000} required value={compact} onChange={(e) => setCompact(e.target.value)} />
        </label>
        <label className="agent-check"><input id="agent-keep-pressure" type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> 메모리 부족 시에도 대기 유지 <span className="muted">(PC가 느려질 수 있음)</span></label>
        <p className="agent-note">권한 방식: 기본값(default). 권한 확인이 필요하면 [열기]로 터미널에 접속합니다. 가용 메모리 1.5GB 이상, 이 PC 전체에서 백그라운드 에이전트 최대 4개까지 시작할 수 있습니다.</p>
        <p id="agent-error" className="agent-error" role="alert" hidden={!error.text}>{error.text}</p>
        <button type="button" id="agent-trust" className="ghost" hidden={!error.trust} disabled={busy} onClick={trust}>신뢰 확인 창 열기</button>
        <div className="modal-actions">
          <button type="button" id="agent-cancel" className="ghost" disabled={busy} onClick={close}>취소</button>
          <button type="submit" id="agent-submit" className="btn-primary" disabled={!authReady || busy}>{busy ? '시작 중…' : '시작'}</button>
        </div>
      </form>
    </dialog>
  );
}
