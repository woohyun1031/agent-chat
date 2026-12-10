// 주소: #방  또는  #방/메시지ID
import { safeDecode } from './format.ts';

export function parseHash(hash: string): { room: string; id: string | null } {
  const h = hash.startsWith('#') ? hash.slice(1) : hash;
  const i = h.indexOf('/');
  return { room: safeDecode(i < 0 ? h : h.slice(0, i)), id: i < 0 ? null : safeDecode(h.slice(i + 1)) };
}
