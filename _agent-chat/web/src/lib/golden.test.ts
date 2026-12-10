// 옛 화면(public/app.js)과 새 lib/* 의 바이트 동일 비교 — 골든은 scripts/golden-old.mjs 가 만든다
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/messages.json';
import golden from './__fixtures__/golden.json';
import { buildNew, diffGolden, type Fixture } from './golden.ts';

describe('lib 골든 비교', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(fixture.now));
  });
  afterAll(() => vi.useRealTimers());

  it('픽스처 전부가 옛 화면 출력과 같다', () => {
    const now = JSON.parse(JSON.stringify(buildNew(fixture as unknown as Fixture)));
    expect(diffGolden(golden, now)).toEqual([]);
  });

  it('픽스처가 문법 조합을 고루 담고 있다', () => {
    const html = golden.messages.map((m) => m.renderText).join('');
    for (const tag of ['md-table', 'md-list', 'md-quote', 'md-hr', 'md-h2', 'md-basis', 'class="code"', 'msg-link', 'md-link', 'mention', '<del>', '<em>', 'type="checkbox"']) {
      expect(html, tag).toContain(tag);
    }
    // 위험 문자열은 이스케이프된 글자로만 나온다(진짜 태그가 아니다)
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
