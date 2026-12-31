// 이벤트와 기기 설정만 비교한다. 행, 연락처, 사진, 모임 이름은 메시지에 싣지 않는다.
export const notices = {
  invite: '새 초대가 있어요', friend: '친구 소식이 있어요', request: '확인할 참여 신청이 있어요',
  notice: '새 공지가 있어요', poll: '투표 소식이 있어요', rsvp: '참석 응답이 바뀌었어요',
  plan: '일정이 바뀌었어요', book: '예약이 바뀌었어요', prep: '할 일이 바뀌었어요',
  money: '정산 소식이 있어요', dues: '회비 소식이 있어요', feed: '피드에 새 소식이 있어요',
  share: '공유함에 새 소식이 있어요', gift: '선물이 도착했어요'
};
const ms = t => typeof t?.toMillis === 'function' ? t.toMillis() : Number(t) || 0;
export const changed = (before, after) => Object.keys(notices).filter(k =>
  ms(after?.activity?.[k]) > ms(before?.activity?.[k]));
export const inboxKind = type => type === 'friendAccepted' ? 'friend' : type === 'aiGift' ? 'gift'
  : (!type || ['circleInvite', 'invite'].includes(type)) ? 'invite' : null;
export function quietNow(p, now) {
  if (!p.quiet) return false;
  let time;
  try {
    time = new Intl.DateTimeFormat('en-GB', {timeZone:p.zone, hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).format(now);
  } catch { return true; }
  return p.from < p.to ? time >= p.from && time < p.to : time >= p.from || time < p.to;
}
// 기기마다 한 변경 묶음에 한 번. 나간 멤버, 자기가 쓴 변경, 먼저 읽은 소식은 제외한다.
export function deliveries({devices, kinds, group, activity, seen, now, at}) {
  const result = [], tokens = new Set();
  for (const [id,p] of Object.entries(devices || {}).sort(([,a],[,b])=>ms(b?.updated)-ms(a?.updated)).slice(0,10)) {
    if (!/^[a-f0-9]{32}$/.test(id) || !p || typeof p.token !== 'string' || p.token.length < 20 ||
        p.token.length > 4096 || tokens.has(p.token) || ms(p.updated) < now - 90*86400000 ||
        at < ms(p.since) || now < ms(p.pause) || quietNow(p, now)) continue;
    const allow = (group && Object.hasOwn(p.groups || {}, group)) ? p.groups[group] : p.allow;
    if (!Array.isArray(allow)) continue;
    const kind = kinds.find(k => Object.hasOwn(notices,k) && allow.includes(k) &&
      (!activity || ms(activity[k]) > ms(seen?.[group]?.[k])));
    if (!kind) continue;
    tokens.add(p.token);
    result.push({id, token:p.token, kind, title:p.preview === true ? notices[kind] : '새 알림이 있어요'});
  }
  return result;
}
