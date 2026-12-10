// 방 목록: 이름 · 마지막 시각 · 미리보기 · 안 읽은 수 · 휴지통(마우스를 올리거나 초점일 때만 — style.css .room-del)
import type { Room } from '../../api/types.ts';
import { fmtWhen, idToDate } from '../../lib/format.ts';
import { plainText } from '../../lib/markdown.ts';
import { deleteRoom, openRoom } from '../../store/actions.ts';
import { useApp } from '../../store/state.ts';
import { Icon } from '../Icon.tsx';

function RoomItem({ r, current, seen, seenCount }: { r: Room; current: boolean; seen: string | undefined; seenCount: number | undefined }) {
  const unread = !current && !!r.lastId && (seen || '') < r.lastId;
  const n = unread && seenCount != null ? r.count - seenCount : 0;
  return (
    <li className={`room-item${unread ? ' unread' : ''}`}>
      <button
        type="button" className="room-btn" aria-current={current ? 'true' : 'false'}
        title={r.lastId ? `메시지 ${r.count} · 마지막 ${idToDate(r.lastId).toLocaleString('ko-KR')}` : '메시지 없음'}
        onClick={() => void openRoom(r.name)}
      >
        <span className="hash">#</span>
        <span className="room-main">
          <span className="room-top">
            <span className="room-name">{r.name}</span>
            {r.lastId && <span className="room-time">{fmtWhen(idToDate(r.lastId))}</span>}
          </span>
          {/* 미리보기는 서버가 lastFrom 을 줄 때만(옛 서버면 이름 · 시간만) */}
          {r.lastFrom && <span className="room-preview">{`${r.lastFrom}: ${plainText(r.lastText) || '(첨부)'}`}</span>}
        </span>
        {n > 0 && <span className="badge">{n > 99 ? '99+' : String(n)}</span>}
      </button>
      <button type="button" className="room-del" title={`'${r.name}' 방 삭제`} aria-label={`${r.name} 방 삭제`} onClick={() => void deleteRoom(r.name)}>
        <Icon name="trash" size={15} />
      </button>
    </li>
  );
}

export function RoomList() {
  const rooms = useApp((s) => s.rooms);
  const room = useApp((s) => s.room);
  const seen = useApp((s) => s.seen);
  const seenCount = useApp((s) => s.seenCount);
  return (
    <ul id="room-list">
      {rooms.length
        ? rooms.map((r) => <RoomItem key={r.name} r={r} current={r.name === room} seen={seen[r.name]} seenCount={seenCount[r.name]} />)
        : <li className="side-empty">방이 없습니다. + 로 만드세요.</li>}
    </ul>
  );
}
