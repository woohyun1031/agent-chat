// 외부 저장소 + useSyncExternalStore(결정 D5 — 상태 관리 라이브러리 없음).
// 상태는 바꾸지 않고 새 객체로 갈아 끼운다(Map · Set · 배열도 새로 만들어 넣는다) — 그래야 구독한 화면이 바뀜을 안다
import { useSyncExternalStore } from 'react';

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((s: T) => Partial<T>)): void;
  subscribe(fn: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      if (Object.keys(next).every((k) => Object.is(state[k as keyof T], next[k as keyof T]))) return;
      state = { ...state, ...next };
      for (const fn of subs) fn();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

// 고르는 함수는 상태 안의 값을 그대로 돌려줘야 한다(새 객체 · 배열을 만들면 매번 다시 그려진다)
export function useStore<T, U>(store: Store<T>, select: (s: T) => U): U {
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(store.get()));
}
