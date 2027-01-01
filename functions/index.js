// 우리 모임 — AI 서버. 서버가 쥔 키로 제공사를 부르고 사용량을 남긴다. 클라이언트와의 약속은 README.md.
// 로그에는 숫자와 정해 둔 분류만 남긴다: 글 · 사진 · 시스템 프롬프트 · 제공사 오류 원문 · 키는 찍지 않는다.
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { onDocumentDeleted } from 'firebase-functions/firestore';
import { onRequest } from 'firebase-functions/https';
import { defineSecret } from 'firebase-functions/params';
import * as logger from 'firebase-functions/logger';
import { ANTHROPIC_VERSION, DEFAULT_TIER, HUB, IDLE_MS, MAX_BODY, RECIPES_ON, REGION, TIERS, TIMEOUT_S, TOTAL_MS, allowedOrigin, firstEventMs, upstreamBase } from './config.js';
import { Fail, costMicro, docId, groupId, guessOutput, mergeUsage, mostMicro, noUsage, readChat, sseFrames, walletView } from './core.js';
import { findRecipes } from './recipes.js';
import { closeWallet, giftToFriend, giveToGroup, overBudget, ownerFor, readQuota, readWallets, recordUsage, redeemCode, refundTurn, returnGroupWallet, takeTurn } from './store.js';

initializeApp();
export { notifyActivity, notifyInbox, notifyFriend, notifyJoin, notifyCircle, notifyCircleAsk } from './notifications.js';
export { chatFanGroup, chatFanCircle, chatFanDm, chatFanRoom, chatWipeGroup, chatWipeCircle, chatWipeRoom, chatWipeUser, chatReport } from './chat.js';
export { chatRoom } from './chat-rooms.js';
const API_KEY = defineSecret('ANTHROPIC_API_KEY');

async function signedIn(req) {
  const m = /^Bearer ([^\s]+)$/.exec(req.get('authorization') || '');
  if (m) try { return (await getAuth().verifyIdToken(m[1])).uid; } catch { /* 아래에서 같은 오류로 */ }
  throw new Fail(401, 'unauthenticated', 'missing or invalid ID token');
}

async function status(req, res) {
  const uid = await signedIn(req), gid = groupId(req.query.group), now = Date.now();
  const owner = await ownerFor(uid, gid);
  const [q, over, wallets] = await Promise.all([readQuota({ uid, gid, owner, now }), overBudget(now), readWallets({ uid, gid, now })]);
  res.json({ left: q.left, limit: q.limit, tier: DEFAULT_TIER, paused: over.free, ...wallets });
}

async function redeem(req, res) {
  const uid = await signedIn(req);
  if (typeof req.body?.code !== 'string') throw new Fail(400, 'invalid_request', 'code is required');
  res.json({ wallet: await redeemCode({ uid, code: req.body.code, now: Date.now() }) });
}

/** 내 지갑에서 옮겨 내는 두 길의 양과 멱등 열쇠 */
function moving({ micro, key }) {
  if (!Number.isSafeInteger(micro) || micro <= 0 || typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(key)) throw new Fail(400, 'invalid_request', 'micro and key are required');
  return { micro, key, now: Date.now() };
}
async function give(req, res) {
  const uid = await signedIn(req), body = req.body ?? {}, gid = groupId(body.group);
  if (gid === HUB) throw new Fail(400, 'invalid_request', 'group is invalid');
  res.json(await giveToGroup({ uid, gid, ...moving(body) }));
}
async function gift(req, res) {
  const uid = await signedIn(req), body = req.body ?? {};
  res.json(await giftToFriend({ uid, to: docId(body.to, 'to'), ...moving(body) }));
}

async function close(req, res) {
  await closeWallet({ uid: await signedIn(req), now: Date.now() });
  res.json({ wallet: walletView() });
}

// 로그인만 본다: 모임의 것을 읽지도 쓰지도 않고 질문 수로 세지도 않는다
async function recipes(req, res) {
  if (!RECIPES_ON) throw new Fail(404, 'not_found', 'no such path');
  const uid = await signedIn(req);
  res.json(await findRecipes({ uid, body: req.body }));
}

async function chat(req, res) {
  const now = Date.now();
  if ((req.rawBody ? req.rawBody.length : 0) > MAX_BODY) throw new Fail(413, 'too_large', 'body is over 6 MB');
  const uid = await signedIn(req);
  const q = readChat(req.body), gid = q.group;
  const owner = await ownerFor(uid, gid);
  const over = await overBudget(now);

  // 끊는 까닭은 처음 것 하나만: aborted(클라이언트가 끊음) · upstream_timeout
  const ctl = new AbortController();
  let why = '', open = false;
  // 답이 시작되기 전에 클라이언트가 끊으면 바로 끊지 않고 message_start 까지만 받는다: 이미 읽힌 입력이 얼마인지 거기서만 알 수 있다
  const stop = w => { why ||= w; if (w !== 'aborted' || open) ctl.abort(); };
  res.on('close', () => { if (!res.writableFinished) stop('aborted'); });

  const took = await takeTurn({ uid, gid, owner, turn: q.turn, kind: q.kind, tier: q.tier, most: tier => mostMicro(tier, q), over, now });
  const { tier, pay } = took, model = TIERS[tier];
  const sendQuota = v => res.write(`event: quota\ndata: ${JSON.stringify({ left: v.left, limit: v.limit, tier, pay, wallet: v.wallet, groupWallet: v.groupWallet, give: v.give })}\n\n`);

  const usage = noUsage();
  let done = false, counted = false, stopReason = '', upstream = 0, errorType = '', openAt = 0, bytes = 0;
  let watch = setTimeout(stop, firstEventMs(), 'upstream_timeout');
  const total = setTimeout(stop, TOTAL_MS, 'upstream_timeout');
  try {
    if (why) throw new Error('client is gone'); // 자리를 잡는 사이에 끊김: 제공사로 보내지 않는다
    const r = await fetch(`${upstreamBase()}/v1/messages`, {
      method: 'POST', signal: ctl.signal, redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-api-key': API_KEY.value(), 'anthropic-version': ANTHROPIC_VERSION },
      body: JSON.stringify({ model, ...q.body }),
    });
    upstream = r.status;
    if (!r.ok) {
      errorType = (await r.json().catch(() => null))?.error?.type;
      throw new Error('upstream status');
    }
    for await (const { raw, data } of sseFrames(r.body)) {
      clearTimeout(watch); watch = setTimeout(stop, IDLE_MS, 'upstream_timeout');
      if (data.type === 'error') { errorType = data.error?.type; throw new Error('upstream error event'); } // 원문은 내보내지 않음
      if (!open) {
        if (data.type !== 'message_start') continue; // 답이 시작되기 전에는 아직 JSON 오류로 돌려줄 수 있게 기다림
        open = true; openAt = Date.now();
        mergeUsage(usage, data.message?.usage);
        if (why) { ctl.abort(); break; }
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
        sendQuota(took);
      }
      if (data.type === 'content_block_delta') bytes += Buffer.byteLength(data.delta?.text ?? data.delta?.partial_json ?? data.delta?.thinking ?? '');
      if (data.type === 'message_delta') {
        mergeUsage(usage, data.usage);
        if (data.delta?.stop_reason) { stopReason = String(data.delta.stop_reason); counted = true; }
      }
      const name = data.type === 'message_start' && data.message?.model; // 모델 이름은 내보내지 않고 등급 이름으로 바꾼다. 나머지는 받은 글자 그대로
      res.write(name ? raw.replace(JSON.stringify(name), JSON.stringify(tier)) : raw);
      if (data.type === 'message_stop') { done = true; break; }
    }
  } catch { /* 까닭은 why · upstream · errorType 으로만 가린다 (원문에 무엇이 들었을지 모름) */ }
  clearTimeout(watch); clearTimeout(total);

  const end = done ? stopReason || 'unknown' : why || 'upstream_error';
  try {
    // 클라이언트가 끊은 것은 제공사 실패가 아니라서 돌려주지 않는다
    const refunded = took.first && !open && end !== 'aborted' && await refundTurn({ uid, gid, turn: q.turn });
    // 출력량을 끝까지 못 받은 요청: 토큰 칸은 제공사가 보낸 값 그대로 두고, 더 썼을 수 있는 최대치를 따로 잡는다. 지갑 길은 받은 글만큼 어림해서 뺀다
    const cut = open && !counted, max = q.body.max_tokens;
    const g = cut && pay !== 'free' ? guessOutput({ reported: usage.output, bytes, ms: Date.now() - openAt, max }) : { output: usage.output, most: cut ? max : 0 };
    const cost = costMicro(model, { ...usage, output: g.output }), openMicro = Math.max(0, costMicro(model, { ...usage, output: g.most }) - cost);
    const row = { uid, group: gid, turn: q.turn, seq: took.seq, kind: q.kind, tier, pay, model, ...usage, ...q.counts, end, ms: Date.now() - now, costMicro: cost };
    await recordUsage({ row, openMicro: cut ? openMicro : 0, keepTurn: !refunded, hold: took.hold, now });
    if (cost > took.most) logger.error('request cost more than its hold', { cost, most: took.most, tier }); // 최대량을 잡는 가정(config.js)이 틀렸다는 뜻
  } catch (e) { logger.error('usage not saved', { code: String(e?.code ?? '') }); }
  if (!done) logger.warn('chat not finished', { end, upstream, type: /^[a-z_]{1,40}$/.test(errorType || '') ? errorType : '', started: open });

  if (why === 'aborted' || res.destroyed) return;
  if (!open) throw end === 'upstream_timeout' ? new Fail(504, 'upstream_timeout', 'provider did not answer in time') : new Fail(502, 'upstream_error', 'provider request failed');
  if (done) sendQuota(await Promise.all([readQuota({ uid, gid, owner, now }), readWallets({ uid, gid, now })]).then(([v, wallets]) => ({ ...v, ...wallets }), () => took));
  else res.write('event: error\ndata: {"type":"error","error":{"type":"upstream_error"}}\n\n');
  res.end();
}

const ROUTES = { '/chat': ['POST', chat], '/status': ['GET', status], '/redeem': ['POST', redeem], '/group/give': ['POST', give], '/gift': ['POST', gift], '/wallet/close': ['POST', close], '/recipes': ['POST', recipes] };

// cors: false — 허용 출처는 아래에서 직접 다룬다. 이 값이 없으면 에뮬레이터가 모든 출처를 허용해 버린다
export const ai = onRequest({
  region: REGION, timeoutSeconds: TIMEOUT_S, maxInstances: 5, concurrency: 20, memory: '512MiB', invoker: 'public', cors: false, secrets: [API_KEY],
}, async (req, res) => {
  const origin = req.get('origin') || '';
  res.set('Vary', 'Origin');
  if (allowedOrigin(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    if (req.method === 'OPTIONS') res.set({ 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Max-Age': '3600' });
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  res.set('Cache-Control', 'no-store');
  try {
    const route = Object.hasOwn(ROUTES, req.path) ? ROUTES[req.path] : null;
    if (!route) throw new Fail(404, 'not_found', 'no such path');
    if (req.method !== route[0]) throw new Fail(405, 'method_not_allowed', 'wrong method');
    await route[1](req, res);
  } catch (e) {
    const known = e instanceof Fail ? e : new Fail(500, 'internal', 'internal error');
    if (known !== e) logger.error('unexpected error', { name: String(e?.name ?? ''), code: String(e?.code ?? '') });
    if (res.headersSent) { res.end(); return; }
    res.status(known.status).json({ error: { code: known.code, message: known.message } });
  }
});

// 모임이 지워지면(앱의 어느 판이 지우든) 모임 지갑의 남은 잔액을 보탠 사람들에게 돌려준다. 같은 일이 두 번 와도 한 번만 돌려주고, 실패하면 다시 온다(retry)
export const groupWalletBack = onDocumentDeleted({ document: 'groups/{id}', region: REGION, retry: true, maxInstances: 5 }, async event => {
  try {
    const r = await returnGroupWallet({ gid: event.params.id, now: Date.now() });
    if (r) logger.info('group wallet returned', r);
  } catch (e) { // 오류 원문에는 문서 이름(uid)이 들 수 있어 분류만 남긴다
    logger.error('group wallet not returned', { code: String(e?.code ?? '') });
    throw new Error('group wallet not returned');
  }
});
