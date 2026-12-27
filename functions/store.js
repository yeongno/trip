// 서버만 읽고 쓰는 Firestore 문서 (firestore.rules 가 클라이언트를 모두 막는다)
//   aiGroups/{모임}   무료 분량 { owner(마지막으로 쓴 때의 주인), limit, used, month, at, expireAt }
//   aiUsers/{uid}     { day, dayTurns(무료), dayWallet(지갑), hub: { month, used }, grants: { 'YYYY-MM': [무료 분량을 받은 모임] }, codeTries: { n, at }, gives: { day, n(그날 보태기 + 선물) }, closedAt(지갑을 닫은 때), expireAt }
//   aiTurns/{질문}    질문 하나 { uid, group, kind, tier, pay(free · wallet = 개인 지갑 · group = 모임 지갑), day, month, requests, startedAt, 토큰 합계, costMicro, walletMicro, short, expireAt }
//   aiUsage/{자동}    요청 하나의 사용량 { uid, group, …, costMicro, walletMicro(지갑에서 뺀 양), short(떠안은 양), at, expireAt }
//   aiMonths/{YYYY-MM} 그달 합계 { requests, 토큰 합계, costMicro, walletMicro, short, openMicro }. 사람도 모임도 없어서 지우지 않는다
//   aiWallets/{uid}   지갑 { micro(잔액), top(마지막으로 채운 직후의 잔액), short(채운 뒤 떠안았거나 떠안았을 수 있는 양), holds: { 요청: { micro, at } }, at }
//   aiGroupWallets/{모임} 모임 지갑: aiWallets 와 같은 칸 + { pot(이 지갑의 이름. 모임이 지워졌다 같은 id 로 다시 생겨도 다름), given(지금까지 보탠 합), cleared(보태기로 short 에서 지운 양의 합. short + cleared = 이 지갑이 생긴 뒤 떠안은 양 모두) }. uid 를 적지 않는다
//   aiLedger/{열쇠}   지갑에 넣은 기록 { uid, micro, kind, ref, after(넣은 뒤 그 지갑의 잔액), at }. 문서 id 가 멱등 열쇠. 지갑을 닫으면 expireAt
//                     kind: code(코드 → 개인) · give(개인 → 모임. 누가 얼마를 보탰는지는 여기에만, pot 칸으로 찾음) · back(지워진 모임 → 개인)
//                       · gift(친구 → 개인. ref 대신 보낸 사람 from) · sent(gift 의 보낸 쪽 기록. 뺀 것을 적는 하나뿐인 종류, 받은 사람 to). 한쪽이 탈퇴하면 상대 행의 from · to 는 지운다
//   aiCodes/{코드}    관리자가 콘솔에서 만드는 코드 { micro, max, used, until? }. uid 를 적지 않는다
//   users/{받는 사람}/inbox/gift-<보낸 uid> { type: 'aiGift', fromUid, at }  선물 알림. 서버가 자기 컬렉션 밖에 쓰는 하나뿐인 문서이고 양은 적지 않는다. 받는 사람의 앱이 보고 지운다
// uid 가 들어가는 문서를 만들거나 고칠 때는 expireAt 을 같이 쓴다(TTL 정책이 그 뒤에 지움). 컬렉션을 늘리면 firestore.indexes.json 에도.
// 예외는 살아 있는 계정의 aiWallets · aiLedger: 산 잔액은 저절로 사라지지 않고, 탈퇴 때 closeWallet 이 정리한다. aiGroupWallets 는 모임이 지워질 때 returnGroupWallet 이 지운다.
import { createHash, randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import {
  CLOSED_MS, CODE_LOCK_MS, CODE_MAX_MICRO, CODE_TRIES, DAILY_TURNS_PER_USER, DAILY_WALLET_TURNS_PER_USER, DEFAULT_TIER, FREE_GROUPS_PER_MONTH, FREE_HUB_PER_MONTH, FREE_PER_GROUP,
  GIVES_PER_DAY, GIVE_MIN_MICRO, HOLD_MS, HUB, KEEP_MS, KEEP_TURN_MS, MONTHLY_BUDGET_MICRO_USD, MONTHLY_WALLET_MICRO_USD, TURN_MS, TURN_REQUESTS, WALLET_SHORT_MAX,
} from './config.js';
import { Fail, codeId, kstDay, kstMonth, walletView } from './core.js';

const db = () => getFirestore();
const col = (name, id) => db().collection(name).doc(id);
const inc = FieldValue.increment;
const until = (now, ms) => ({ expireAt: Timestamp.fromMillis(now + ms) });
const walletRef = uid => col('aiWallets', uid), groupWalletRef = gid => col('aiGroupWallets', gid);
/** 내는 길의 지갑 */
const payRef = (pay, uid, gid) => (pay === 'group' ? groupWalletRef(gid) : walletRef(uid));
const NOT_MEMBER = [403, 'not_member', 'not a member of this group'];

/** 모임의 멤버인지 확인하고 주인 uid 를 돌려준다. 모임이 없어도 같은 오류 */
export async function ownerFor(uid, gid, from = db()) {
  if (gid === HUB) return '';
  const [snap] = await from.getAll(col('groups', gid), { fieldMask: ['memberUids', 'owner'] });
  const g = snap.data();
  if (!g || !Array.isArray(g.memberUids) || !g.memberUids.includes(uid)) throw new Fail(...NOT_MEMBER);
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
const givesOn = (user, day) => (user?.gives?.day === day ? user.gives.n : 0);
const giveView = (w, gives, now) => ({ min: GIVE_MIN_MICRO, max: movable(w, now).now, left: Math.max(0, GIVES_PER_DAY - gives) });
/** 화면에 줄 지갑들. 모임이 아닌 곳(_hub)에는 모임 지갑 칸이 없다 */
export async function readWallets({ uid, gid, now }) {
  const hub = gid === HUB;
  const [w, u, gw] = (await db().getAll(walletRef(uid), col('aiUsers', uid), ...(hub ? [] : [groupWalletRef(gid)]))).map(s => s.data());
  return { wallet: walletView(w), ...(hub ? {} : { groupWallet: walletView(gw) }), give: giveView(w, givesOn(u, kstDay(now)), now) };
}

/* ── 지갑 (개인 지갑과 모임 지갑이 같은 칸 · 같은 함수를 쓴다) ──
   늘 지키는 것: short + 진행 중인 요청의 최대량(holds) - 잔액 <= WALLET_SHORT_MAX.
   요청을 받을 때 확인하고, 끝날 때 최대량을 실제 원가(최대량 이하)로 바꾸므로 그 뒤에도 깨지지 않는다.
   떠안는 일은 잔액이 0 이 될 때만 생기니, 한 번 채운 뒤 떠안는 양은 몇 개를 동시에 시작해도 WALLET_SHORT_MAX 를 넘지 않는다.
   잔액을 옮겨 낼 때(movable)도, 지워진 모임의 잔액을 돌려줄 때도 옮긴 뒤에 위의 식이 지켜지는 만큼만 옮긴다.
   모임 지갑에서는 이때 short 에 보태기로 지운 양(cleared)을 도로 더한다: 보탠 돈은 모임을 지우면 돌아오는 돈이라, 지우기 직전에 보태서 떠안은 양을 털어 내지 못하게. 요청을 받을 때는 더하지 않는다(보태면 여유가 되살아남).
   지갑마다의 상한이라 지갑이 늘면 합도 는다. 그래서 떠안는 돈의 달 상한(over.free)이 찬 동안에는 식의 WALLET_SHORT_MAX 를 0 으로 보고 요청을 받는다. */
/** 진행 중 표시 가르기: 살아 있는 것(holds, 합 busy)과 끝을 못 적은 것(합 stale). 뒤의 것은 얼마였는지 몰라 돈은 빼지 않고 떠안았을 수 있는 양(short)으로 옮긴다 */
function holding(w, now) {
  let stale = 0, busy = 0;
  const holds = {};
  for (const [k, h] of Object.entries(w.holds || {})) {
    if (now - h.at > HOLD_MS) stale += h.micro;
    else { holds[k] = h; busy += h.micro; }
  }
  return { stale, busy, holds, short: (w.short || 0) + stale };
}
/** 요청 하나의 최대량(micro)을 잡기. spare = 잔액이 모자라도 떠안아 줄 수 있는 양 */
function holdOn(w, id, micro, now, spare) {
  if (!w) return { why: 'low' };
  const { stale, busy, holds, short } = holding(w, now), room = spare + w.micro - short;
  if (micro > room - busy) return { why: micro <= room ? 'busy' : 'low' };
  return { stale, data: { short, holds: { ...holds, [id]: { micro, at: now } } } };
}
/** 다른 지갑으로 옮길 수 있는 양: now = 지금(진행 중인 요청이 잡은 양을 뺌), all = 진행 중인 요청이 없다면 */
function movable(w, now) {
  if (!w) return { now: 0, all: 0 };
  const { busy, short } = holding(w, now), all = Math.max(0, Math.min(w.micro, WALLET_SHORT_MAX + w.micro - short - (w.cleared || 0)));
  return { now: Math.max(0, all - busy), all };
}
/** 지갑(to)에 넣기: 넣은 기록과 잔액을 함께. 부르는 쪽이 같은 트랜잭션에서 지갑(w)과 기록이 아직 없는지를 먼저 읽는다. 결제가 붙어도 이 길로.
    more = 기록에 더 적을 칸(ref · from · pot). pot 이 있으면 모임 지갑이다.
    개인 지갑으로 되돌아온 돈(back)과 받은 돈(gift)으로는 떠안은 양을 지우지 않는다: 보태고 돌려받기나 둘이 주고받기를 되풀이해 상한을 되살리지 못하게 */
function addToWallet(tx, { to, uid, w, key, kind, micro, more }) {
  const after = (w?.micro || 0) + micro, at = FieldValue.serverTimestamp(), short = w?.short || 0;
  const next = { micro: after, top: after, short: kind === 'back' || kind === 'gift' ? short : Math.max(0, short - micro), holds: w?.holds || {}, at };
  if (more.pot) Object.assign(next, { pot: more.pot, given: (w?.given || 0) + micro, cleared: (w?.cleared || 0) + short - next.short });
  tx.create(col('aiLedger', key), { uid, micro, kind, after, at, ...more });
  tx.set(to, next);
  return next;
}

const PAUSED = [503, 'budget_paused', 'monthly budget is used up'], DAILY = [429, 'daily_cap', 'daily question limit reached'];
const EXHAUSTED = [402, 'free_exhausted', 'free questions are used up'], EMPTY = [402, 'wallet_empty', 'wallet has no balance'];
const LOW = [402, 'wallet_low', 'request is too large for the balance left'], STOPPED = [402, 'wallet_stopped', 'balance ran out during this question'];
const BUSY = [429, 'wallet_busy', 'other requests are still running on this wallet'];

/** 요청 하나를 받아들인다. 질문의 첫 요청이면 등급과 내는 길(무료 → 모임 지갑 → 개인 지갑)을 정하고, 이어지는 요청은 그 길을 따른다.
    most(등급) = 이 요청이 쓸 수 있는 최대량 → { first, seq, tier, pay, hold, most, left, limit, wallet, groupWallet } */
export async function takeTurn({ uid, gid, owner, turn, kind, tier, most, over, now }) {
  const day = kstDay(now), month = kstMonth(now), hub = gid === HUB, hold = randomUUID();
  const turnRef = col('aiTurns', turn), userRef = col('aiUsers', uid), groupRef = col('aiGroups', gid);
  const out = await db().runTransaction(async tx => {
    const [t, u, g, w, gw] = (await tx.getAll(turnRef, userRef, groupRef, walletRef(uid), ...(hub ? [] : [groupWalletRef(gid)]))).map(s => s.data());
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
      if (!g && !hub && (!why || why === EXHAUSTED)) {
        tx.set(groupRef, { owner, limit: free.limit, used: why ? 0 : 1, month, at: FieldValue.serverTimestamp(), ...until(now, KEEP_MS) });
        if (give) tx.set(col('aiUsers', owner), { grants: { [month]: FieldValue.arrayUnion(gid) }, ...until(now, KEEP_MS) }, { merge: true });
      }
      pay = !why ? 'free' : gw?.micro > 0 ? 'group' : 'wallet';
      if (pay === 'wallet' && !(w?.micro > 0)) return { fail: why };
    }
    const paid = pay !== 'free';
    if (paid ? over.wallet : over.free) return { fail: PAUSED };
    if (!t && paid && dayWallet >= DAILY_WALLET_TURNS_PER_USER) return { fail: DAILY };

    const need = most(tier), spare = over.free ? 0 : WALLET_SHORT_MAX; // 떠안는 돈의 달 상한이 찼으면 어느 지갑이든 잔액으로 다 덮이는 요청만
    if (paid) {
      let h = holdOn(pay === 'group' ? gw : w, hold, need, now, spare);
      if (!t && pay === 'group' && h.why === 'low' && w?.micro > 0) { pay = 'wallet'; h = holdOn(w, hold, need, now, spare); } // 모임에 남은 잔액으로는 받을 수 없는 큰 질문
      if (h.why) return { fail: h.why === 'busy' ? BUSY : t ? STOPPED : LOW };
      tx.update(payRef(pay, uid, gid), h.data);
      if (h.stale) tx.set(col('aiMonths', month), { openMicro: inc(h.stale) }, { merge: true });
    }
    const got = { tier, pay, hold: paid ? hold : '', most: need, wallet: walletView(w), ...(hub ? {} : { groupWallet: walletView(gw) }) };
    if (t) {
      tx.update(turnRef, { requests: t.requests + 1 });
      return { first: false, seq: t.requests + 1, ...got, ...quota(free) };
    }
    if (!paid) {
      free.used++;
      // 주인이 바뀐 모임에 예전 주인의 uid 가 남지 않게 owner 도 지금 값으로
      if (g && !hub) tx.update(groupRef, { owner, used: free.used, ...until(now, KEEP_MS) });
    }
    tx.set(userRef, {
      day, dayTurns: dayTurns + (paid ? 0 : 1), dayWallet: dayWallet + (paid ? 1 : 0),
      ...(hub && !paid ? { hub: { month, used: free.used } } : {}), ...until(now, KEEP_MS),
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
    const back = {}, paid = t.pay === 'wallet' || t.pay === 'group', count = paid ? 'dayWallet' : 'dayTurns';
    if (u && u.day === t.day) back[count] = Math.max(0, (u[count] || 0) - 1);
    if (!paid) {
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
      const ref = payRef(row.pay, row.uid, row.group), w = (await tx.get(ref)).data();
      if (w?.holds?.[hold]) { // 표시가 없으면 그사이 지갑을 닫았거나 모임이 지워진 것: 뺄 곳이 없어 모두 떠안는다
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
    const [u, w, l, c] = (await tx.getAll(userRef, walletRef(uid), ...(id ? [col('aiLedger', key), col('aiCodes', id)] : []))).map(s => s.data());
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
    return { wallet: walletView(addToWallet(tx, { to: walletRef(uid), uid, w, key, kind: 'code', micro: c.micro, more: { ref: id } })) };
  });
  if (out.fail) throw new Fail(...out.fail);
  return out.wallet;
}

const CONFLICT = [409, 'give_conflict', 'key was already used for another gift'], SMALL = [400, 'give_too_small', 'amount is below the minimum'];
const GIVE_CAP = [429, 'give_daily_cap', 'daily gift limit reached'], SHORT = [402, 'give_short', 'balance is less than the amount'];
/** 내 지갑(w)에서 옮겨 내기(보태기 · 선물): 막는 까닭이 있으면 { fail }, 없으면 내 지갑과 하루 횟수를 고치고 { w, gives }. 받는 쪽은 부르는 쪽이 같은 트랜잭션에서 */
function takeOut(tx, { uid, w, gives, micro, now }) {
  if (micro < GIVE_MIN_MICRO) return { fail: SMALL };
  const can = movable(w, now);
  if (micro > can.all) return { fail: SHORT };
  if (gives >= GIVES_PER_DAY) return { fail: GIVE_CAP };
  if (micro > can.now) return { fail: BUSY };
  const next = { ...w, micro: w.micro - micro };
  tx.update(walletRef(uid), { micro: next.micro });
  tx.set(col('aiUsers', uid), { gives: { day: kstDay(now), n: gives + 1 }, ...until(now, KEEP_MS) }, { merge: true });
  return { w: next, gives: gives + 1 };
}
/** 내 지갑에서 모임 지갑으로 보태기 → 보탠 뒤의 두 지갑. 같은 key 를 다시 보내면 옮기지 않고 지금 모습만 준다(그사이 모임에서 나갔으면 모임 지갑은 빼고) */
export async function giveToGroup({ uid, gid, micro, key, now }) {
  const id = `give_${uid}_${key}`;
  const out = await db().runTransaction(async tx => {
    // 모임도 같은 트랜잭션에서 읽어야 그사이 지워진 모임에 돈이 들어가 남지 않는다
    const member = await ownerFor(uid, gid, tx).then(() => true, e => { if (e instanceof Fail) return false; throw e; });
    const [w, gw, u, l] = (await tx.getAll(walletRef(uid), groupWalletRef(gid), col('aiUsers', uid), col('aiLedger', id))).map(s => s.data()), gives = givesOn(u, kstDay(now));
    const view = (w, gw, gives) => ({ wallet: walletView(w), ...(member ? { groupWallet: walletView(gw) } : {}), give: giveView(w, gives, now) });
    if (l) return l.ref === gid && l.micro === micro ? view(w, gw, gives) : { fail: CONFLICT };
    if (!member) return { fail: NOT_MEMBER };
    const mine = takeOut(tx, { uid, w, gives, micro, now });
    if (mine.fail) return mine;
    return view(mine.w, addToWallet(tx, { to: groupWalletRef(gid), uid, w: gw, key: id, kind: 'give', micro, more: { ref: gid, pot: gw?.pot || randomUUID() } }), mine.gives);
  });
  if (out.fail) throw new Fail(...out.fail);
  return out;
}

const NOT_FRIEND = [403, 'not_friend', 'recipient is not a friend'];
const friendRef = (uid, other) => col('users', uid).collection('friends').doc(other), giftNote = (to, from) => col('users', to).collection('inbox').doc(`gift-${from}`);
/** 친구에게 선물: 내 지갑 → 친구의 지갑(없으면 만듦) → 보낸 뒤의 내 지갑. 같은 key 를 다시 보내면 옮기지 않고 지금 모습만 준다. 받는 쪽의 모습은 돌려주지 않는다 */
export async function giftToFriend({ uid, to, micro, key, now }) {
  const sentRef = col('aiLedger', `sent_${uid}_${key}`);
  const out = await db().runTransaction(async tx => {
    const snaps = await tx.getAll(walletRef(uid), col('aiUsers', uid), sentRef, walletRef(to), col('aiUsers', to), friendRef(uid, to), friendRef(to, uid));
    const [w, u, l, theirs, them] = snaps.map(s => s.data()), friends = snaps[5].exists && snaps[6].exists, gives = givesOn(u, kstDay(now));
    const view = (w, gives) => ({ wallet: walletView(w), give: giveView(w, gives, now) });
    if (l) return (l.to ?? to) === to && l.micro === micro ? view(w, gives) : { fail: CONFLICT }; // 받은 사람이 탈퇴했으면 to 가 없다
    // 남이 누구인지 드러나지 않게 까닭을 나누지 않는다: 나 자신 · 없는 계정 · 한쪽만 친구 · 막 지갑을 닫은(탈퇴하는 중인) 사람
    if (to === uid || !friends || now - (them?.closedAt || 0) < CLOSED_MS) return { fail: NOT_FRIEND };
    const mine = takeOut(tx, { uid, w, gives, micro, now });
    if (mine.fail) return mine;
    const at = FieldValue.serverTimestamp();
    // 받는 쪽 기록의 id 에 보낸 사람의 uid 를 넣지 않는다: 보낸 사람이 탈퇴한 뒤에도 남는 문서라서
    addToWallet(tx, { to: walletRef(to), uid: to, w: theirs, key: `gift_${createHash('sha256').update(`${uid}/${key}`).digest('hex')}`, kind: 'gift', micro, more: { from: uid } });
    tx.create(sentRef, { uid, micro, kind: 'sent', to, after: mine.w.micro, at });
    tx.set(giftNote(to, uid), { type: 'aiGift', fromUid: uid, at });
    return view(mine.w, mine.gives);
  });
  if (out.fail) throw new Fail(...out.fail);
  return out;
}

/** 지워진 모임의 지갑: 옮겨 낼 수 있는 잔액(movable: 진행 중인 요청이 잡은 양과, 지갑이 생긴 뒤 상한을 넘게 떠안은 양은 빼고)을 보탠 양의 비율대로 개인 지갑에 돌려주고 지갑을 지운다 → 로그에 남길 숫자, 할 일이 없으면 null.
    같은 id 로 모임이 다시 있어도, 지갑이 그 모임보다 먼저 생겼으면 지워진 모임의 것이라 돌려준다. 지갑은 모임 문서를 읽은 트랜잭션(giveToGroup)에서만 생기므로 살아 있는 모임의 지갑은 늘 그 모임보다 뒤에 생긴다.
    먼저 생긴 때로 가르므로, 부른 일이 늦게 오거나 여러 번 와도 다시 생긴 모임에 새로 보탠 지갑은 건드리지 않는다.
    한 트랜잭션이라 두 번 불려도 두 번째에는 지갑이 없다. 몫은 지금까지 보탠 합(given)으로 나누고 내림해서, 돌려준 합은 남은 잔액을 넘지 않는다.
    지갑을 닫은 사람(기록에 expireAt 이 있거나 지갑이 없음)의 몫은 아무에게도 가지 않는다: 닫힌 지갑을 되살리지 않는다 */
export async function returnGroupWallet({ gid, now }) {
  return db().runTransaction(async tx => {
    const [group, pot] = await tx.getAll(col('groups', gid), groupWalletRef(gid)), gw = pot.data();
    if (!gw || (group.exists && pot.createTime >= group.createTime)) return null; // 살아 있는 모임의 지갑
    const h = holding(gw, now), left = movable(gw, now).now, gave = new Map();
    for (const d of (await tx.get(db().collection('aiLedger').where('pot', '==', gw.pot || ''))).docs) if (!d.get('expireAt')) gave.set(d.get('uid'), (gave.get(d.get('uid')) || 0) + d.get('micro'));
    const people = [...gave.keys()], wallets = people.length ? await tx.getAll(...people.map(walletRef)) : [];
    let back = 0, count = 0;
    people.forEach((uid, i) => {
      const micro = Number(BigInt(left) * BigInt(gave.get(uid)) / BigInt(gw.given));
      if (!micro || !wallets[i].exists) return;
      addToWallet(tx, { to: walletRef(uid), uid, w: wallets[i].data(), key: `back_${gw.pot}_${uid}`, kind: 'back', micro, more: { ref: gid } });
      back += micro; count++;
    });
    tx.delete(groupWalletRef(gid));
    if (h.stale) tx.set(col('aiMonths', kstMonth(now)), { openMicro: inc(h.stale) }, { merge: true });
    return { left: gw.micro, held: h.busy, back, people: count };
  });
}

/** 지갑 닫기(회원 탈퇴): 내 기록에 지울 때를 적고, 남의 기록에서 나를 지우고, 지갑을 지운다. 여러 번 불러도 같다. 모임에 보탠 것은 모임에, 선물한 것은 받은 사람에게 남는다 */
export async function closeWallet({ uid, now }) {
  const userRef = col('aiUsers', uid), ledger = field => db().collection('aiLedger').where(field, '==', uid).get().then(s => s.docs);
  // 먼저 선물을 막는다. 선물은 이 문서를 트랜잭션에서 읽으므로, 여기가 끝난 뒤에는 이미 들어온 선물(아래에서 함께 지움)이 있을 뿐 새로 들어오지 않는다
  await db().runTransaction(async tx => {
    const was = (await tx.get(userRef)).get('expireAt')?.toMillis() || 0; // 닫는 것은 AI 를 쓴 것이 아니라서 보관 기간을 180일로 늘리지 않는다
    tx.set(userRef, { closedAt: now, expireAt: Timestamp.fromMillis(Math.max(was, now + KEEP_TURN_MS)) }, { merge: true });
  });
  const people = (docs, field) => [...new Set(docs.map(d => d.get(field)).filter(Boolean))];
  const tidy = async () => {
    const [mine, from, to] = await Promise.all(['uid', 'from', 'to'].map(ledger));
    const jobs = [
      ...mine.filter(d => !d.get('expireAt')).map(d => b => b.update(d.ref, until(now, KEEP_MS))),
      ...from.map(d => b => b.update(d.ref, { from: FieldValue.delete() })), ...to.map(d => b => b.update(d.ref, { to: FieldValue.delete() })),
      ...people(mine, 'to').map(other => b => b.delete(giftNote(other, uid))), ...people(mine, 'from').map(other => b => b.delete(giftNote(uid, other))), // 아직 보지 않은 선물 알림(보낸 것 · 받은 것)
    ];
    for (let i = 0; i < jobs.length; i += 400) {
      const b = db().batch();
      for (const job of jobs.slice(i, i + 400)) job(b);
      await b.commit();
    }
  };
  await tidy();
  await walletRef(uid).delete();
  await tidy(); // 지갑을 지우기 직전에 끝난 보태기 · 선물 · 돌려받기의 기록까지. 지갑이 없으면 새로 생기지 않는다
}
