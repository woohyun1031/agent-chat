// 날짜 · 크기 · 이름 색 — 옛 public/app.js '공통' 구역과 같은 결과(골든 비교)

export const enc = encodeURIComponent;
export const pad = (n: number) => String(n).padStart(2, '0');
export const fmtTime = (d: Date) => (Number.isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`);
export const fmtDay = (d: Date) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
export const fmtWhen = (d: Date) =>
  Number.isNaN(d.getTime()) ? '' : d.toDateString() === new Date().toDateString() ? fmtTime(d) : `${d.getMonth() + 1}/${d.getDate()}`;
export const fmtSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
export const sameDay = (a: { at: string }, b: { at: string }) => new Date(a.at).toDateString() === new Date(b.at).toDateString();
export const attachmentUrl = (id: string) => `/api/attachments/${enc(id)}`;
export const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function idToDate(id: string | null | undefined): Date {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z/.exec(id || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7])) : new Date(NaN);
}

export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return new Date(iso).toLocaleDateString('ko-KR');
}

// '12분' · '1시간 5분' 같은 경과 시간(작업 중 · 확인 대기 부제)
export function dur(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분`;
  return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`;
}

export function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return `hsl(${h} 50% 42%)`;
}

export const initial = (name: string) => ([...name.trim()][0] || '?').toUpperCase();
