// localStorage 키 — 옛 화면과 같은 이름(교체 뒤에도 이름 · 안 읽음 · 초안 · 테마가 이어진다)
export const LS_ME = 'agent-chat:me';
export const LS_SEEN = 'agent-chat:seen';
export const LS_SEEN_COUNT = 'agent-chat:seen-count';
export const LS_DRAFT = 'agent-chat:draft';
export const LS_NOTIFY = 'agent-chat:notify';
export const LS_THEME = 'agent-chat:theme';
export const LS_FOLD = 'agent-chat:fold-agents';

export function readLs<T extends Record<string, unknown> = Record<string, unknown>>(key: string): T {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') as T;
  } catch {
    return {} as T;
  }
}

// 기억 못 해도(사생활 모드 · 용량) 화면은 돌아가야 한다
export function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function lsSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 기억 못 해도 지금 화면은 바뀐다 */
  }
}
