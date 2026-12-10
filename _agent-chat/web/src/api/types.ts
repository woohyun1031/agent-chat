// 서버 응답 모양(server.mjs 라우트 주석 · db.mjs messageFromRow · sessionView · board.mjs taskView 기준)

export interface Attachment {
  id: string;
  name: string;
  size: number;
  type: string;
}

export type PinKind = 'decision' | 'contract' | 'manual';

export interface Message {
  id: string;
  from: string;
  at: string;
  text: string;
  replyTo?: string | null;
  sessionId?: string | null;
  retractedAt?: string | null;
  attachments?: Attachment[];
  pinned?: PinKind | string | null;
}

export interface Retraction {
  id: string;
  retractedAt: string;
}

export interface Paused {
  at: string;
  messageId: string;
}

export interface Room {
  name: string;
  count: number;
  lastId: string | null;
  lastFrom: string | null;
  lastText: string | null;
  paused: Paused | null;
}

export type SessionStatus = 'waiting' | 'working' | 'blocked' | 'unresponsive' | 'offline';

export interface Session {
  id: string;
  from: string;
  model?: string;
  sessionName?: string;
  joinedAt?: string;
  lastSeenAt: string;
  online: boolean;
  status?: SessionStatus;
  note?: string | null;
  activityAt?: string | null;
  readCursor?: string | null;
  agentPid?: number | null;
  hostPid?: number | null;
  hostName?: string | null;
}

export interface Leader {
  sessionId: string;
  from: string;
  status: SessionStatus;
  declaredIn: string;
}

export interface SummaryDue {
  from: string;
  to: string;
  count: number;
}

export interface SessionsResponse {
  sessions: Session[];
  leader: Leader | null;
  paused: Paused | null;
  summaryDue: SummaryDue | null;
}

export interface MessagesResponse {
  messages: Message[];
  retractions: Retraction[];
}

export interface Participant {
  from: string;
  at: string;
  id: string;
}

export interface Pin {
  messageId: string;
  kind: PinKind;
  pinnedAt: string;
  pinnedBy: string;
  message: Message | null;
}

export type TaskStatus = 'todo' | 'doing' | 'blocked' | 'done';

export interface Task {
  id: number;
  title: string;
  owner: string | null;
  status: TaskStatus;
  files: string[];
  commit: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
}

export interface Summary {
  no: number;
  uptoId: string;
  file: string;
  createdBy: string;
  createdAt: string;
}

export interface ServerInfo {
  root: string;
  chatCli: string;
  port: number;
  dbPath: string | null;
  maxAttachment: number;
  maxAttachmentsPerMessage: number;
}

export interface RoomFile {
  name: string;
  size?: number;
  mtime?: string;
  [key: string]: unknown;
}

// 서버가 띄운 에이전트(managed-agents.mjs list). 화면은 아래 필드만 쓴다
export interface ManagedAgent {
  sessionId: string;
  name: string;
  model?: string;
  status?: string;
  stoppedAt?: string | null;
  bgId?: string | null;
  bgSessionId?: string | null;
  [key: string]: unknown;
}
