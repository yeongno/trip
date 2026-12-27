// 서버만 읽고 쓰는 Firestore 문서 (firestore.rules 가 클라이언트를 모두 막는다)
//   aiGroups/{모임}   무료 분량 { owner(마지막으로 쓴 때의 주인), limit, used, month, at, expireAt }
//   aiUsers/{uid}     { day, dayTurns, hub: { month, used }, grants: { 'YYYY-MM': [무료 분량을 받은 모임] }, expireAt }
//   aiTurns/{질문}    질문 하나 { uid, group, kind, tier, day, month, requests, startedAt, 토큰 합계, costMicro, expireAt }
//   aiUsage/{자동}    요청 하나의 사용량 { uid, group, …, at, expireAt }
//   aiMonths/{YYYY-MM} 그달 합계 { requests, 토큰 합계, costMicro, openMicro }. 사람도 모임도 없어서 지우지 않는다
// uid 가 들어가는 문서를 만들거나 고칠 때는 expireAt 을 같이 쓴다(TTL 정책이 그 뒤에 지움). 컬렉션을 늘리면 firestore.indexes.json 에도.
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { DAILY_TURNS_PER_USER, FREE_GROUPS_PER_MONTH, FREE_HUB_PER_MONTH, FREE_PER_GROUP, HUB, KEEP_MS, KEEP_TURN_MS, MONTHLY_BUDGET_MICRO_USD, TURN_MS, TURN_REQUESTS } from './config.js';
import { Fail, kstDay, kstMonth } from './core.js';

const db = () => getFirestore();
const col = (name, id) => db().collection(name).doc(id);
const inc = FieldValue.increment;
const until = (now, ms) => ({ expireAt: Timestamp.fromMillis(now + ms) });

/** 모임의 멤버인지 확인하고 주인 uid 를 돌려준다. 모임이 없어도 같은 오류 */
export async function ownerFor(uid, gid) {
  if (gid === HUB) return '';
  const [snap] = await db().getAll(col('groups', gid), { fieldMask: ['memberUids', 'owner'] });
  const g = snap.data();
  if (!g || !Array.isArray(g.memberUids) || !g.memberUids.includes(uid)) throw new Fail(403, 'not_member', 'not a member of this group');
  return typeof g.owner === 'string' ? g.owner : '';
}

/** 그달 예산을 다 썼는지. openMicro 는 끝까지 못 받아 출력량을 모르는 요청이 더 썼을 수 있는 최대치 */
export async function overBudget(now) {
  const m = (await col('aiMonths', kstMonth(now)).get()).data();
  return !!m && (m.costMicro || 0) + (m.openMicro || 0) >= MONTHLY_BUDGET_MICRO_USD;
}

const hubUsed = (user, month) => (user.hub && user.hub.month === month ? user.hub.used : 0);
const grantsOf = (user, month) => (user.grants && user.grants[month]) || [];
const quota = (limit, used) => ({ limit, left: Math.max(0, limit - used) });

/** 지금 남은 수. 아직 AI 를 안 쓴 모임은 지금 쓰면 받을 분량 */
export async function readQuota({ uid, gid, owner, now }) {
  const month = kstMonth(now);
  if (gid === HUB) return quota(FREE_HUB_PER_MONTH, hubUsed((await col('aiUsers', uid).get()).data() || {}, month));
  const g = (await col('aiGroups', gid).get()).data();
  if (g) return quota(g.limit, g.used);
  const o = owner ? (await col('aiUsers', owner).get()).data() || {} : {};
  return quota(owner && grantsOf(o, month).length < FREE_GROUPS_PER_MONTH ? FREE_PER_GROUP : 0, 0);
}

/** 요청 하나를 받아들인다: 질문의 첫 요청이면 1 을 빼고, 이어지는 요청이면 세기만 한다 → { first, seq, left, limit } */
export async function takeTurn({ uid, gid, owner, turn, kind, tier, now }) {
  const day = kstDay(now), month = kstMonth(now), hub = gid === HUB;
  const turnRef = col('aiTurns', turn), userRef = col('aiUsers', uid), groupRef = col('aiGroups', gid);
  const out = await db().runTransaction(async tx => {
    const [t, u, g] = (await tx.getAll(turnRef, userRef, groupRef)).map(s => s.data());
    const user = u || {};

    if (t) {
      if (t.uid !== uid || t.group !== gid) return { fail: [409, 'turn_conflict', 'turn belongs to another question'] };
      if (t.requests >= TURN_REQUESTS || now - t.startedAt.toMillis() > TURN_MS) return { fail: [409, 'turn_conflict', 'turn is finished'] };
      tx.update(turnRef, { requests: t.requests + 1 });
      return { first: false, seq: t.requests + 1, ...(hub ? quota(FREE_HUB_PER_MONTH, hubUsed(user, month)) : quota(g ? g.limit : 0, g ? g.used : 0)) };
    }

    const dayTurns = user.day === day ? user.dayTurns : 0;
    if (dayTurns >= DAILY_TURNS_PER_USER) return { fail: [429, 'daily_cap', 'daily question limit reached'] };

    let limit, used;
    if (hub) { limit = FREE_HUB_PER_MONTH; used = hubUsed(user, month); }
    else if (g) { limit = g.limit; used = g.used; }
    else { // 이 모임의 첫 AI: 주인의 이번 달 몫이 남았으면 무료 분량을 준다
      const grants = owner ? grantsOf(owner === uid ? user : (await tx.get(col('aiUsers', owner))).data() || {}, month) : null;
      const give = !!grants && grants.length < FREE_GROUPS_PER_MONTH;
      limit = give ? FREE_PER_GROUP : 0; used = 0;
      tx.set(groupRef, { owner, limit, used: give ? 1 : 0, month, at: FieldValue.serverTimestamp(), ...until(now, KEEP_MS) });
      if (give) tx.set(col('aiUsers', owner), { grants: { [month]: FieldValue.arrayUnion(gid) }, ...until(now, KEEP_MS) }, { merge: true });
    }
    if (used >= limit) return { fail: [402, 'free_exhausted', 'free questions are used up'] };

    // 주인이 바뀐 모임에 예전 주인의 uid 가 남지 않게 owner 도 지금 값으로
    if (g && !hub) tx.update(groupRef, { owner, used: used + 1, ...until(now, KEEP_MS) });
    tx.set(userRef, { day, dayTurns: dayTurns + 1, ...(hub ? { hub: { month, used: used + 1 } } : {}), ...until(now, KEEP_MS) }, { merge: true });
    tx.set(turnRef, { uid, group: gid, kind, tier, day, month, requests: 1, startedAt: Timestamp.fromMillis(now), ...until(now, KEEP_TURN_MS) });
    return { first: true, seq: 1, ...quota(limit, used + 1) };
  });
  if (out.fail) throw new Fail(...out.fail);
  return out;
}

/** 첫 요청이 답을 시작하기 전에 실패: 뺀 것을 돌려주고 질문을 없던 일로. 그사이 같은 질문의 다른 요청이 있었으면 돌려주지 않는다 */
export async function refundTurn({ uid, gid, turn }) {
  const turnRef = col('aiTurns', turn), userRef = col('aiUsers', uid), groupRef = col('aiGroups', gid);
  return db().runTransaction(async tx => {
    const [t, u, g] = (await tx.getAll(turnRef, userRef, groupRef)).map(s => s.data());
    if (!t || t.uid !== uid || t.group !== gid || t.requests !== 1) return false;
    const back = {};
    if (u && u.day === t.day) back.dayTurns = Math.max(0, u.dayTurns - 1);
    if (gid === HUB) { if (u && u.hub && u.hub.month === t.month) back.hub = { month: t.month, used: Math.max(0, u.hub.used - 1) }; }
    else if (g) tx.update(groupRef, { used: Math.max(0, g.used - 1) });
    if (Object.keys(back).length) tx.set(userRef, back, { merge: true });
    tx.delete(turnRef);
    return true;
  });
}

/** 요청 하나의 사용량을 남기고 질문과 그달 합계에 더한다 */
export async function recordUsage({ row, openMicro, keepTurn, now }) {
  const { input, output, cacheWrite, cacheRead, costMicro } = row;
  const sums = { input: inc(input), output: inc(output), cacheWrite: inc(cacheWrite), cacheRead: inc(cacheRead), costMicro: inc(costMicro) };
  const b = db().batch();
  b.create(db().collection('aiUsage').doc(), { ...row, at: FieldValue.serverTimestamp(), ...until(now, KEEP_MS) });
  if (keepTurn) b.set(col('aiTurns', row.turn), sums, { merge: true });
  b.set(col('aiMonths', kstMonth(now)), { ...sums, requests: inc(1), openMicro: inc(openMicro) }, { merge: true });
  await b.commit();
}
