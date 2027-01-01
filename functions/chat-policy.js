// 대화(모임 · 그룹 · 친구 1:1)에서 누구에게 색인을 쓰고 누구에게 알릴지, 방의 이름과 경로. 데이터베이스를 부르지 않는 순수 함수만 둔다.
export const idOk = id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id);
/** 글 id. 쓴 때와 쓴 사람이 들어 있어 uid 보다 길다 */
export const midOk = id => typeof id === 'string' && /^[\w-]{1,200}$/.test(id);

/** 1:1 방의 두 사람. 글자순으로 '~' 로 이은 모양이 아니면 null */
export function pairOf(pair) {
  const p = typeof pair === 'string' ? pair.split('~') : [];
  return p.length === 2 && p.every(idOk) && p[0] < p[1] ? p : null;
}
export const pairId = (a, b) => (a < b ? [a, b] : [b, a]).join('~');

/** 사람마다의 방 열쇠 users/{uid}/rooms/{key}. 1:1 은 상대의 uid 라 두 사람의 열쇠가 서로 다르다 */
export const roomKey = { group: gid => 'g_' + gid, circle: cid => 'c_' + cid, dm: other => 'd_' + other, room: id => 'r_' + id };

/** 신고의 room(1:1 은 'd_' + pair) → 그 방의 문서 경로 */
export function roomPath(room) {
  const [, kind, id] = /^([gcdr])_(.+)$/.exec(typeof room === 'string' ? room : '') || [];
  if (kind === 'd') return pairOf(id) ? 'dms/' + id : null;
  return idOk(id) ? (kind === 'g' ? 'groups/' : kind === 'r' ? 'chatRooms/' : 'circles/') + id : null;
}

/** 컬렉션 그룹 질의로 찾은 문서가 어느 방의 것인지. 방 밖(신고 아래의 사본 등)이면 null */
export function roomOf(path) {
  const p = String(path).split('/');
  if (p.length !== 4 || !['chat', 'chatPics'].includes(p[2])) return null;
  if (p[0] === 'dms') return pairOf(p[1]) ? { kind: 'dm', id: p[1] } : null;
  if (p[0] === 'chatRooms') return idOk(p[1]) ? { kind: 'room', id: p[1] } : null;
  return p[0] === 'groups' ? { kind: 'group', id: p[1] } : p[0] === 'circles' ? { kind: 'circle', id: p[1] } : null;
}

/** 모임이나 그룹의 지금 문서와 쓴 사람 → 색인을 쓸 사람(쓴 사람 포함)과 알릴 사람. 들을 사람이 없으면 null */
export function audience(room, by) {
  if (!room || room.gone || !idOk(by) || !Array.isArray(room.memberUids)) return null;
  const index = [...new Set(room.memberUids.filter(idOk))], push = index.filter(u => u !== by);
  return push.length ? { index, push } : null;
}

/** 색인을 새 글로 바꿀지. 같은 글이 다시 오거나 순서가 바뀌어 와도 가장 새 글이 남는다(Timestamp 는 크기를 견줄 수 있다) */
export const newer = (old, at) => !old?.at || old.at < at;

/** 지운 뒤 같은 id 로 다시 생긴 것과 가르는 때: 이보다 앞의 것만 지운다. 문서가 없으면 없다고 읽은 때, 다시 생겼으면 생긴 때 */
export const boundOf = snap => snap.exists ? snap.createTime : snap.readTime;
/** 방 색인은 읽은 때(read)만 있을 수도 있다 */
export const before = (d, bound) => { const t = d?.at ?? d?.read; return !t || t < bound; };

/** 그룹이 이번에 껍데기가 되었는지 */
export const closed = (was, now) => now?.gone === true && was?.gone !== true;

/** 신고를 볼 사람(ops/chat). 문서가 없거나 비면 아무도 없다 */
export const operators = d => (Array.isArray(d?.uids) ? d.uids : []).filter(idOk).slice(0, 20);
