// 서버 API 부르기 — 옛 app.js api() · uploadFile() 와 같은 동작(15초 시간 제한 · JSON · 서버 오류 문구)
import { enc } from '../lib/format.ts';

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  json?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function api<T = unknown>(path: string, { method = 'GET', json, timeoutMs = 15_000, signal }: ApiOptions = {}): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(path, {
    method,
    headers: json !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: json !== undefined ? JSON.stringify(json) : undefined,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(typeof data.error === 'string' ? data.error : `요청 실패 (${res.status})`, res.status, data);
  return data as T;
}

// 첨부 올리기: 본문은 파일 바이트 그대로, Content-Type 은 서버가 요구하는 application/octet-stream
export async function uploadFile(room: string, file: File): Promise<{ id: string; name: string; size: number; type: string }> {
  const q = new URLSearchParams({ name: file.name || 'image.png', type: file.type || '' });
  const res = await fetch(`/api/rooms/${enc(room)}/attachments?${q}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(typeof data.error === 'string' ? data.error : `올리기 실패 (${res.status})`, res.status, data);
  return data as { id: string; name: string; size: number; type: string };
}
