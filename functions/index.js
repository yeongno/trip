// 우리 모임 — AI 서버. 서버가 쥔 키로 제공사를 부르고 사용량을 남긴다. 클라이언트와의 약속은 README.md.
// 로그에는 숫자와 정해 둔 분류만 남긴다: 글 · 사진 · 시스템 프롬프트 · 제공사 오류 원문 · 키는 찍지 않는다.
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { onRequest } from 'firebase-functions/https';
import { defineSecret } from 'firebase-functions/params';
import * as logger from 'firebase-functions/logger';
import { ANTHROPIC_VERSION, DEFAULT_TIER, IDLE_MS, MAX_BODY, REGION, TIMEOUT_S, TOTAL_MS, allowedOrigin, firstEventMs, upstreamBase } from './config.js';
import { Fail, costMicro, groupId, mergeUsage, noUsage, readChat, sseFrames } from './core.js';
import { overBudget, ownerFor, readQuota, recordUsage, refundTurn, takeTurn } from './store.js';

initializeApp();
const API_KEY = defineSecret('ANTHROPIC_API_KEY');

async function signedIn(req) {
  const m = /^Bearer ([^\s]+)$/.exec(req.get('authorization') || '');
  if (m) try { return (await getAuth().verifyIdToken(m[1])).uid; } catch { /* 아래에서 같은 오류로 */ }
  throw new Fail(401, 'unauthenticated', 'missing or invalid ID token');
}

async function status(req, res) {
  const uid = await signedIn(req), gid = groupId(req.query.group), now = Date.now();
  const owner = await ownerFor(uid, gid);
  const [q, paused] = await Promise.all([readQuota({ uid, gid, owner, now }), overBudget(now)]);
  res.json({ left: q.left, limit: q.limit, tier: DEFAULT_TIER, paused });
}

async function chat(req, res) {
  const now = Date.now();
  if ((req.rawBody ? req.rawBody.length : 0) > MAX_BODY) throw new Fail(413, 'too_large', 'body is over 6 MB');
  const uid = await signedIn(req);
  const q = readChat(req.body), gid = q.group;
  const owner = await ownerFor(uid, gid);
  if (await overBudget(now)) throw new Fail(503, 'budget_paused', 'monthly budget is used up');

  // 끊는 까닭은 처음 것 하나만: aborted(클라이언트가 끊음) · upstream_timeout
  const ctl = new AbortController();
  let why = '';
  const stop = w => { if (!why) { why = w; ctl.abort(); } };
  res.on('close', () => { if (!res.writableFinished) stop('aborted'); });

  const took = await takeTurn({ uid, gid, owner, turn: q.turn, kind: q.kind, tier: q.tier, now });
  const sendQuota = v => res.write(`event: quota\ndata: ${JSON.stringify({ left: v.left, limit: v.limit, tier: q.tier })}\n\n`);

  const usage = noUsage();
  let open = false, done = false, counted = false, stopReason = '', upstream = 0, errorType = '';
  let watch = setTimeout(stop, firstEventMs(), 'upstream_timeout');
  const total = setTimeout(stop, TOTAL_MS, 'upstream_timeout');
  try {
    const r = await fetch(`${upstreamBase()}/v1/messages`, {
      method: 'POST', signal: ctl.signal, redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-api-key': API_KEY.value(), 'anthropic-version': ANTHROPIC_VERSION },
      body: JSON.stringify(q.body),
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
        open = true;
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
        sendQuota(took);
      }
      if (data.type === 'message_start') mergeUsage(usage, data.message?.usage);
      if (data.type === 'message_delta') {
        mergeUsage(usage, data.usage);
        if (data.delta?.stop_reason) { stopReason = String(data.delta.stop_reason); counted = true; }
      }
      res.write(raw);
      if (data.type === 'message_stop') { done = true; break; }
    }
  } catch { /* 까닭은 why · upstream · errorType 으로만 가린다 (원문에 무엇이 들었을지 모름) */ }
  clearTimeout(watch); clearTimeout(total);

  const end = done ? stopReason || 'unknown' : why || 'upstream_error';
  try {
    // 클라이언트가 끊은 것은 제공사 실패가 아니라서 돌려주지 않는다
    const refunded = took.first && !open && end !== 'aborted' && await refundTurn({ uid, gid, turn: q.turn });
    const cost = costMicro(q.model, usage);
    const most = open && !counted ? costMicro(q.model, { ...usage, output: q.body.max_tokens }) - cost : 0;
    const row = { uid, group: gid, turn: q.turn, seq: took.seq, kind: q.kind, tier: q.tier, model: q.model, ...usage, ...q.counts, end, ms: Date.now() - now, costMicro: cost };
    await recordUsage({ row, openMicro: Math.max(0, most), keepTurn: !refunded, now });
  } catch (e) { logger.error('usage not saved', { code: String(e?.code ?? '') }); }
  if (!done) logger.warn('chat not finished', { end, upstream, type: /^[a-z_]{1,40}$/.test(errorType || '') ? errorType : '', started: open });

  if (why === 'aborted' || res.destroyed) return;
  if (!open) throw end === 'upstream_timeout' ? new Fail(504, 'upstream_timeout', 'provider did not answer in time') : new Fail(502, 'upstream_error', 'provider request failed');
  if (done) sendQuota(await readQuota({ uid, gid, owner, now }).catch(() => took));
  else res.write('event: error\ndata: {"type":"error","error":{"type":"upstream_error"}}\n\n');
  res.end();
}

const ROUTES = { '/chat': ['POST', chat], '/status': ['GET', status] };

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
