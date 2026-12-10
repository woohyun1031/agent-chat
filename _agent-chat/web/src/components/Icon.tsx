import { ICONS, type IconName } from '../lib/icons.ts';

// 16px 선 아이콘(design-system.md). 모양은 lib/icons.ts 의 고정 문자열이라 innerHTML 로 넣어도 안전하다
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="ic" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}
