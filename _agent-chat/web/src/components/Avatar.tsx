import type { CSSProperties } from 'react';
import { colorFor, initial } from '../lib/format.ts';

// 이름 첫 글자 동그라미. 색은 이름으로 정한다(CSS 변수 --c — CSP 아래에서도 된다: 속성 문자열이 아니라 CSSOM)
export function Avatar({ name, size = '', id }: { name: string; size?: '' | 'sm' | 'xs'; id?: string }) {
  return (
    <span id={id} className={`avatar${size ? ` ${size}` : ''}`} style={{ '--c': colorFor(name) } as CSSProperties} aria-hidden="true">
      {initial(name)}
    </span>
  );
}
