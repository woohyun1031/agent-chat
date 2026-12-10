import { describe, expect, it, vi } from 'vitest';
import { createStore } from './store.ts';

describe('createStore', () => {
  it('바뀐 값이 있을 때만 새 상태로 갈아 끼우고 구독자를 부른다', () => {
    const s = createStore({ a: 1, list: [1] });
    const fn = vi.fn();
    const off = s.subscribe(fn);
    const before = s.get();
    s.set({ a: 1 });
    expect(fn).not.toHaveBeenCalled();
    expect(s.get()).toBe(before);
    s.set((x) => ({ a: x.a + 1 }));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(s.get()).toEqual({ a: 2, list: [1] });
    expect(s.get()).not.toBe(before);
    expect(s.get().list).toBe(before.list); // 안 바꾼 필드는 그대로
    off();
    s.set({ a: 3 });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
