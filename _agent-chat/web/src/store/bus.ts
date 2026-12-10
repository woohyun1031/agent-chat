// 묶음 사이 신호(한 번 일어나고 끝나는 일) — 상태로 두기 어색한 것만. 예: 사이드바 이름 누름 → 입력창에 @이름
export interface BusEvents {
  insertMention: string; // 입력창에 @이름 넣기(C 입력)
  focusComposer: void; // 입력창에 초점(C 입력)
  goToMessage: string; // 그 메시지로 가서 깜빡이기(B 메시지)
  addFiles: File[]; // 끌어다 놓은 파일을 첨부 대기에(C 입력)
  scrollBottom: void; // 내가 보낸 뒤 맨 아래로(B 메시지)
  openRoomDialog: void; // 새 방 만들기 창(A)
  openAgentDialog: void; // 에이전트 추가 창(A)
  openKeys: void; // 단축키 도움말(B)
}

type Handler<T> = (payload: T) => void;
const handlers = new Map<keyof BusEvents, Set<Handler<never>>>();

export function on<K extends keyof BusEvents>(name: K, fn: Handler<BusEvents[K]>): () => void {
  if (!handlers.has(name)) handlers.set(name, new Set());
  const set = handlers.get(name) as Set<Handler<BusEvents[K]>>;
  set.add(fn);
  return () => set.delete(fn);
}

export function emit<K extends keyof BusEvents>(name: K, ...payload: BusEvents[K] extends void ? [] : [BusEvents[K]]): void {
  for (const fn of (handlers.get(name) ?? []) as Set<Handler<BusEvents[K]>>) fn(payload[0] as BusEvents[K]);
}
