// 서버만 읽고 쓰는 Firestore 문서 (firestore.rules 가 클라이언트를 모두 막는다)
//   aiGroups/{모임}   무료 분량 { owner(마지막으로 쓴 때의 주인), limit, used, month, at, expireAt }
//   aiUsers/{uid}     { day, dayTurns(무료), dayWallet(지갑), hub: { month, used }, grants: { 'YYYY-MM': [무료 분량을 받은 모임] }, codeTries: { n, at }, expireAt }
//   aiTurns/{질문}    질문 하나 { uid, group, kind, tier, pay(free · wallet), day, month, requests, startedAt, 토큰 합계, costMicro, walletMicro, short, expireAt }
//   aiUsage/{자동}    요청 하나의 사용량 { uid, group, …, costMicro, walletMicro(지갑에서 뺀 양), short(떠안은 양), at, expireAt }
//   aiMonths/{YYYY-MM} 그달 합계 { requests, 토큰 합계, costMicro, walletMicro, short, openMicro }. 사람도 모임도 없어서 지우지 않는다
//   aiWallets/{uid}   지갑 { micro(잔액), top(마지막으로 채운 직후의 잔액), short(채운 뒤 떠안았거나 떠안았을 수 있는 양), holds: { 요청: { micro, at } }, at }
//   aiLedger/{열쇠}   지갑에 넣은 기록 { uid, micro, kind, ref, after, at }. 문서 id 가 멱등 열쇠. 지갑을 닫으면 expireAt
//   aiCodes/{코드}    관리자가 콘솔에서 만드는 코드 { micro, max, used, until? }. uid 를 적지 않는다
// uid 가 들어가는 문서를 만들거나 고칠 때는 expireAt 을 같이 쓴다(TTL 정책이 그 뒤에 지움). 컬렉션을 늘리면 firestore.indexes.json 에도.
// 예외는 살아 있는 계정의 aiWallets · aiLedger: 산 잔액은 저절로 사라지지 않고, 탈퇴 때 closeWallet 이 정리한다.
import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import {
  CODE_LOCK_MS, CODE_MAX_MICRO, CODE_TRIES, DAILY_TURNS_PER_USER, DAILY_WALLET_TURNS_PER_USER, DEFAULT_TIER, FREE_GROUPS_PER_MONTH, FREE_HUB_PER_MONTH, FREE_PER_GROUP,
  HOLD_MS, HUB, KEEP_MS, KEEP_TURN_MS, MONTHLY_BUDGET_MICRO_USD, MONTHLY_WALLET_MICRO_USD, TURN_MS, TURN_REQUESTS, WALLET_SHORT_MAX,
} from './config.js';
import { Fail, codeId, kstDay, kstMonth, walletView } from './core.js';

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

/** 그달 상한을 다 썼는지 { free, wallet }. free = 지갑에서 받지 못한 원가(무료 길 + 떠안은 양) + 끝까지 못 받아 모르는 양의 최대치 */
export async function overBudget(now) {
  const m = (await col('aiMonths', kstMonth(now)).get()).data() || {}, paid = m.walletMicro || 0;
  return { free: (m.costMicro || 0) - paid + (m.openMicro || 0) >= MONTHLY_BUDGET_MICRO_USD, wallet: paid >= MONTHLY_WALLET_MICRO_USD };
}

const hubUsed = (user, month) => (user.hub && user.hub.month === month ? user.hub.used : 0);
const grantsOf = (user, month) => (user.grants && user.grants[month]) || [];
const quota = ({ limit, used }) => ({ limit, left: Math.max(0, limit - used) });

/** 지금 남은 무료 수. 아직 AI 를 안 쓴 모임은 지금 쓰면 받을 분량 */
export async function readQuota({ uid, gid, owner, now }) {
  const month = kstMonth(now);
  if (gid === HUB) return quota({ limit: FREE_HUB_PER_MONTH, used: hubUsed((await col('aiUsers', uid).get()).data() || {}, month) });
  const g = (await col('aiGroups', gid).get()).data();
  if (g) return quota(g);
  const o = owner ? (await col('aiUsers', owner).get()).data() || {} : {};
  return quota({ limit: owner && grantsOf(o, month).length < FREE_GROUPS_PER_MONTH ? FREE_PER_GROUP : 0, used: 0 });
}
export const readWallet = async uid => walletView((await col('aiWallets', uid).get()).data());

/* ── 지갑 ──
   늘 지키는 것: short + 진행 중인 요청의 최대량(holds) - 잔액 <= WALLET_SHORT_MAX.
   요청을 받을 때 확인하고, 끝날 때 최대량을 실제 원가(최대량 이하)로 바꾸므로 그 뒤에도 깨지지 않는다.
   떠안는 일은 잔액이 0 이 될 때만 생기니, 한 번 채운 뒤 떠안는 양은 몇 개를 동시에 시작해도 WALLET_SHORT_MAX 를 넘지 않는다. */
function holdOn(w, id, micro, now) {
  if (!w) return { why: 'low' };
  let stale = 0, busy = 0;
  const holds = {};
  for (const [k, h] of Object.entries(w.holds || {})) {
    if (now - h.at > HOLD_MS) stale += h.micro; // 끝을 못 적은 요청: 얼마였는지 몰라 돈은 빼지 않고 떠안았을 수 있는 양으로 옮긴다
    else { holds[k] = h; busy += h.micro; }
  }
  const short = (w.short || 0) + stale, room = WALLET_SHORT_MAX + w.micro - short;
  if (micro > room - busy) return { why: micro <= room ? 'busy' : 'low' };
  return { stale, data: { short, holds: { ...holds, [id]: { micro, at: now } } } };
}
/** 지갑에 넣기: 넣은 기록과 잔액을 함께. 부르는 쪽이 같은 트랜잭션에서 지갑(w)과 기록이 아직 없는지를 먼저 읽는다. 결제가 붙어도 이 길로 */
function addToWallet(tx, { uid, w, key, kind, ref, micro }) {
  const after = (w?.micro || 0) + micro, at = FieldValue.serverTimestamp();
  const next = { micro: after, top: after, short: Math.max(0, (w?.short || 0) - micro), holds: w?.holds || {}, at };
  tx.create(col('aiLedger', key), { uid, micro, kind, ref, after, at });
  tx.set(col('aiWallets', uid), next);
  return next;
}

const PAUSED = [503, 'budget_paused', 'monthly budget is used up'], DAILY = [429, 'daily_cap', 'daily question limit reached'];
const EXHAUSTED = [402, 'free_exhausted', 'free questions are used up'], EMPTY = [402, 'wallet_empty', 'wallet has no balance'];
const LOW = [402, 'wallet_low', 'request is too large for the balance left'], STOPPED = [402, 'wallet_stopped', 'balance ran out during this question'];
const BUSY = [429, 'wallet_busy', 'other requests are still running on this wallet'];

/** 요청 하나를 받아들인다. 질문의 첫 요청이면 등급과 내는 길(무료 · 지갑)을 정하고, 이어지는 요청은 그 길을 따른다.
    most(등급) = 이 요청이 쓸 수 있는 최대량 → { first, seq, tier, pay, hold, most, left, limit, wallet } */
export async function takeTurn({ uid, gid, owner, turn, kind, tier, most, over, now }) {
  const day = kstDay(now), month = kstMonth(now), hub = gid === HUB, hold = randomUUID();
  const turnRef = col('aiTurns', turn), userRef = col('aiUsers', uid), groupRef = col('aiGroups', gid), walletRef = col('aiWallets', uid);
  const out = await db().runTransaction(async tx => {
    const [t, u, g, w] = (await tx.getAll(turnRef, userRef, groupRef, walletRef)).map(s => s.data());
    const user = u || {};

    if (t) {
      if (t.uid !== uid || t.group !== gid) return { fail: [409, 'turn_conflict', 'turn belongs to another question'] };
      if (t.requests >= TURN_REQUESTS || now - t.startedAt.toMillis() > TURN_MS) return { fail: [409, 'turn_conflict', 'turn is finished'] };
    }
    // 이 모임의 첫 AI: 주인의 이번 달 몫이 남았으면 무료 분량을 준다 (주는 것은 아래에서, 기본 등급의 첫 질문일 때만)
    let give = false, free;
    if (hub) free = { limit: FREE_HUB_PER_MONTH, used: hubUsed(user, month) };
    else if (g) free = { limit: g.limit, used: g.used };
    else {
      const grants = owner ? grantsOf(owner === uid ? user : (await tx.get(col('aiUsers', owner))).data() || {}, month) : null;
      give = !!grants && grants.length < FREE_GROUPS_PER_MONTH;
      free = { limit: give ? FREE_PER_GROUP : 0, used: 0 };
    }

    let pay, why = null;
    const dayTurns = user.day === day ? user.dayTurns || 0 : 0, dayWallet = user.day === day ? user.dayWallet || 0 : 0;
    if (t) { pay = t.pay || 'free'; tier = t.tier; } // 도중에 등급을 바꿔 보내도 처음 정한 대로
    else {
      if (tier !== DEFAULT_TIER) why = EMPTY; // 무료 분량은 기본 등급에만
      else if (over.free) why = PAUSED;
      else if (dayTurns >= DAILY_TURNS_PER_USER) why = DAILY;
      else if (free.used >= free.limit) why = EXHAUSTED;
      pay = why ? 'wallet' : 'free';
      if (!g && !hub && (!why || why === EXHAUSTED)) {
        tx.set(groupRef, { owner, limit: free.limit, used: why ? 0 : 1, month, at: FieldValue.serverTimestamp(), ...until(now, KEEP_MS) });
        if (give) tx.set(col('aiUsers', owner), { grants: { [month]: FieldValue.arrayUnion(gid) }, ...until(now, KEEP_MS) }, { merge: true });
      }
      if (why && !(w && w.micro > 0)) return { fail: why };
    }
    if (over[pay]) return { fail: PAUSED };
    if (!t && pay === 'wallet' && dayWallet >= DAILY_WALLET_TURNS_PER_USER) return { fail: DAILY };

    const need = most(tier);
    if (pay === 'wallet') {
      const h = holdOn(w, hold, need, now);
      if (h.why) return { fail: h.why === 'busy' ? BUSY : t ? STOPPED : LOW };
      tx.update(walletRef, h.data);
      if (h.stale) tx.set(col('aiMonths', month), { openMicro: inc(h.stale) }, { merge: true });
    }
    const got = { tier, pay, hold: pay === 'wallet' ? hold : '', most: need, wallet: walletView(w) };
    if (t) {
      tx.update(turnRef, { requests: t.requests + 1 });
      return { first: false, seq: t.requests + 1, ...got, ...quota(free) };
    }
    if (pay === 'free') {
      free.used++;
      // 주인이 바뀐 모임에 예전 주인의 uid 가 남지 않게 owner 도 지금 값으로
      if (g && !hub) tx.update(groupRef, { owner, used: free.used, ...until(now, KEEP_MS) });
    }
    tx.set(userRef, {
      day, dayTurns: dayTurns + (pay === 'free' ? 1 : 0), dayWallet: dayWallet + (pay === 'wallet' ? 1 : 0),
      ...(hub && pay === 'free' ? { hub: { month, used: free.used } } : {}), ...until(now, KEEP_MS),
    }, { merge: true });
    tx.set(turnRef, { uid, group: gid, kind, tier, pay, day, month, requests: 1, startedAt: Timestamp.fromMillis(now), ...until(now, KEEP_TURN_MS) });
    return { first: true, seq: 1, ...got, ...quota(free) };
  });
  if (out.fail) throw new Fail(...out.fail);
  return out;
}

/** 첫 요청이 답을 시작하기 전에 실패: 센 것을 돌려주고 질문을 없던 일로(지갑의 진행 중 표시는 recordUsage 가 지움). 그사이 같은 질문의 다른 요청이 있었으면 돌려주지 않는다 */
export async function refundTurn({ uid, gid, turn }) {
  const turnRef = col('aiTurns', turn), userRef = col('aiUsers', uid), groupRef = col('aiGroups', gid);
  return db().runTransaction(async tx => {
    const [t, u, g] = (await tx.getAll(turnRef, userRef, groupRef)).map(s => s.data());
    if (!t || t.uid !== uid || t.group !== gid || t.requests !== 1) return false;
    const back = {}, count = t.pay === 'wallet' ? 'dayWallet' : 'dayTurns';
    if (u && u.day === t.day) back[count] = Math.max(0, (u[count] || 0) - 1);
    if (t.pay !== 'wallet') {
      if (gid === HUB) { if (u && u.hub && u.hub.month === t.month) back.hub = { month: t.month, used: Math.max(0, u.hub.used - 1) }; }
      else if (g) tx.update(groupRef, { used: Math.max(0, g.used - 1) });
    }
    if (Object.keys(back).length) tx.set(userRef, back, { merge: true });
    tx.delete(turnRef);
    return true;
  });
}

/** 요청 하나의 끝: 지갑 길이면 실제 원가를 있는 만큼 빼고 진행 중 표시를 지운 뒤, 사용량을 남기고 질문과 그달 합계에 더한다 */
export async function recordUsage({ row, openMicro, keepTurn, hold, now }) {
  const { input, output, cacheWrite, cacheRead, costMicro } = row, usageRef = db().collection('aiUsage').doc();
  await db().runTransaction(async tx => {
    let walletMicro = 0, short = 0;
    if (hold) {
      const ref = col('aiWallets', row.uid), w = (await tx.get(ref)).data();
      if (w?.holds?.[hold]) { // 표시가 없으면 그사이 지갑을 닫은 것: 뺄 곳이 없어 모두 떠안는다
        const { [hold]: _, ...holds } = w.holds;
        walletMicro = Math.min(w.micro, costMicro);
        tx.update(ref, { micro: w.micro - walletMicro, short: (w.short || 0) + costMicro - walletMicro + openMicro, holds });
      }
      short = costMicro - walletMicro;
    }
    const sums = { input: inc(input), output: inc(output), cacheWrite: inc(cacheWrite), cacheRead: inc(cacheRead), costMicro: inc(costMicro), walletMicro: inc(walletMicro), short: inc(short) };
    tx.create(usageRef, { ...row, walletMicro, short, at: FieldValue.serverTimestamp(), ...until(now, KEEP_MS) });
    if (keepTurn) tx.set(col('aiTurns', row.turn), sums, { merge: true });
    tx.set(col('aiMonths', kstMonth(now)), { ...sums, requests: inc(1), openMicro: inc(openMicro) }, { merge: true });
  });
}

/** 코드로 지갑 채우기 → 새 지갑. 없는 코드 · 다 쓴 코드 · 끝난 코드는 밖에서 구분되지 않고, 셋 다 틀린 시도로 센다 */
export async function redeemCode({ uid, code, now }) {
  const id = codeId(code), userRef = col('aiUsers', uid), key = `code_${uid}_${id}`;
  const out = await db().runTransaction(async tx => {
    const [u, w, l, c] = (await tx.getAll(userRef, col('aiWallets', uid), ...(id ? [col('aiLedger', key), col('aiCodes', id)] : []))).map(s => s.data());
    const tries = u?.codeTries && now - u.codeTries.at < CODE_LOCK_MS ? u.codeTries.n : 0;
    if (tries >= CODE_TRIES) return { fail: [429, 'code_locked', 'too many wrong codes, try later'] };
    if (l) return { fail: [409, 'code_used', 'this account already used the code'] };
    const whole = n => Number.isSafeInteger(n) && n > 0;
    const made = c && whole(c.micro) && c.micro <= CODE_MAX_MICRO && whole(c.max) && (c.used === undefined || c.used === 0 || whole(c.used)) && (c.until == null || c.until instanceof Timestamp);
    if (c && !made) logger.error('code document is malformed'); // 콘솔에서 잘못 만든 문서. 코드 글자는 남기지 않는다
    if (!made || (c.used || 0) >= c.max || (c.until && c.until.toMillis() <= now)) {
      tx.set(userRef, { codeTries: { n: tries + 1, at: now }, ...until(now, KEEP_MS) }, { merge: true });
      return { fail: [404, 'code_invalid', 'code cannot be used'] };
    }
    tx.update(col('aiCodes', id), { used: (c.used || 0) + 1 });
    return { wallet: walletView(addToWallet(tx, { uid, w, key, kind: 'code', ref: id, micro: c.micro })) };
  });
  if (out.fail) throw new Fail(...out.fail);
  return out.wallet;
}

/** 지갑 닫기(회원 탈퇴): 넣은 기록에 지울 때를 적고 지갑을 지운다. 여러 번 불러도 같다 */
export async function closeWallet({ uid, now }) {
  const rows = (await db().collection('aiLedger').where('uid', '==', uid).get()).docs.filter(d => !d.get('expireAt'));
  for (let i = 0; i < rows.length; i += 400) {
    const b = db().batch();
    for (const d of rows.slice(i, i + 400)) b.update(d.ref, until(now, KEEP_MS));
    await b.commit();
  }
  await col('aiWallets', uid).delete();
}
