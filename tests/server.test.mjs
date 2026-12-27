// AI 서버(functions/) 테스트. 실행은 npm --prefix tests run server (server.run.mjs 가 에뮬레이터와 환경 변수를 준비)
// 요청은 모두 Functions 에뮬레이터의 진짜 함수 주소로. 클라이언트 끊김만은 에뮬레이터의 중계가 끊김을 함수에 전하지 않아서 같은 처리 함수를 이 안의 서버에 붙여 본다.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { USAGE, OK_STREAM, startUpstream } from './server-mock.mjs';

const KEY = process.env.SERVER_TEST_KEY, LOG = process.env.SERVER_TEST_LOG;
if (!KEY || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('npm --prefix tests run server 로 실행해 주세요');
const URL_ = 'http://127.0.0.1:5001/demo-uritrip/asia-northeast3/ai';
const ORIGIN = 'https://uri-trip-yeongno.web.app';

const need = createRequire(new URL('../functions/index.js', import.meta.url));
const express = need('express');
const { FieldValue, getFirestore, Timestamp } = need('firebase-admin/firestore');
// 끊김 테스트는 처리 함수를 이 프로세스에서 돌린다: 에뮬레이터 표시가 없으면 진짜 제공사로 가므로, 가짜 주소가 아니면 아무것도 하지 않고 멈춘다
process.env.FUNCTIONS_EMULATOR = 'true';
const C = await import('../functions/config.js');
if (C.upstreamBase() !== 'http://127.0.0.1:8791') throw new Error('제공사 주소가 가짜 서버가 아니라서 멈춥니다');
if ((await fetch(`${URL_}/status?group=_hub`)).status === 404) throw new Error('함수가 에뮬레이터에 올라오지 않았어요. 위의 functions 로그(Failed to load function definition)를 봐 주세요');
// 한도 숫자는 설정에서 읽는다 (숫자를 바꿔도 테스트는 그대로)
const FREE = C.FREE_PER_GROUP, HUB = C.FREE_HUB_PER_MONTH, GROUPS = C.FREE_GROUPS_PER_MONTH, DAILY = C.DAILY_TURNS_PER_USER;
const { codeId, costMicro, guessOutput, kstDay, kstMonth, mostMicro, readChat } = await import('../functions/core.js');

let up, db, seq = 0;
const everyone = []; // 만든 계정의 uid
const seen = []; // 받은 모든 응답 글 (키가 섞이지 않았는지 마지막에 확인)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const newTurn = () => `turn-${Date.now().toString(36)}-${++seq}`;
const month = () => kstMonth(Date.now());

/* 테스트 계정 · 모임 */
async function user() {
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"returnSecureToken":true}' });
  const j = await r.json();
  everyone.push(j.localId);
  return { uid: j.localId, token: j.idToken };
}
async function group(owner, members = [], extra = {}) {
  const id = `g${++seq}-${Date.now().toString(36)}`;
  await db.doc(`groups/${id}`).set({ 이름: '세부', owner: owner.uid, memberUids: [owner.uid, ...members.map(m => m.uid)], ...extra });
  return id;
}

const AI_COLS = ['aiUsage', 'aiTurns', 'aiGroups', 'aiUsers', 'aiMonths', 'aiWallets', 'aiLedger', 'aiCodes'];

/* 부르기 */
const ask = (t = 'PRIVATE_QUESTION 뭐 하지') => ({ system: 'PRIVATE_SYSTEM 도우미입니다', messages: [{ role: 'user', content: t }] });
async function call(path, { token, method = 'GET', body, headers = {}, base = URL_ } = {}) {
  const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text();
  seen.push(text, JSON.stringify([...r.headers]));
  let json = null; try { json = JSON.parse(text); } catch { /* SSE */ }
  return { status: r.status, headers: r.headers, text, json, code: json && json.error && json.error.code };
}
const chat = (u, gid, o = {}) => call('/chat', { token: u.token, method: 'POST', body: { group: gid, turn: o.turn || newTurn(), kind: o.kind || 'chat', ...(o.tier ? { tier: o.tier } : {}), request: o.request || ask() } });
const status = (u, gid) => call(`/status?group=${encodeURIComponent(gid)}`, { token: u.token });
const events = text => text.split('\n\n').filter(Boolean).map(f => ({ event: /^event: (.*)$/m.exec(f)?.[1], data: JSON.parse(/^data: (.*)$/m.exec(f)[1]) }));
const quotaOf = r => events(r.text)[0].data;
const freeOf = r => { const { left, limit, tier } = quotaOf(r); return { left, limit, tier }; };
const endOf = r => events(r.text).filter(e => e.event === 'quota')[1].data; // 끝에 오는 quota
const NOWALLET = { left: 0, top: 0, about: { basic: 0, smart: 0 } };
// ‘보통 N번쯤’의 N: 보통 한 번(config.js 의 TYPICAL)을 그 등급의 가격으로 (숫자를 바꿔도 테스트는 그대로)
const about = left => Object.fromEntries(Object.entries(C.TIERS).map(([tier, model]) => [tier, Math.floor(left / costMicro(model, { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, ...C.TYPICAL }))]));
const get = async path => (await db.doc(path).get()).data();
const usageOf = async turn => (await db.collection('aiUsage').where('turn', '==', turn).get()).docs.map(d => d.data()).sort((a, b) => a.seq - b.seq);
function isError(r, st, code) {
  assert.equal(r.status, st, r.text); assert.equal(r.code, code);
  assert.deepEqual(Object.keys(r.json.error).sort(), ['code', 'message']); assert.match(r.json.error.message, /^[\x20-\x7e]{3,80}$/);
}

before(async () => {
  await import('../functions/index.js'); // initializeApp
  db = getFirestore();
  up = await startUpstream(8791);
});
after(async () => { await up.close(); });
beforeEach(async () => { await db.doc(`aiMonths/${month()}`).delete(); });

describe('1. 로그인과 멤버', () => {
  test('토큰 없음 · 틀린 토큰 · 다른 프로젝트 토큰은 401', async () => {
    const u = await user(), gid = await group(u), body = { group: gid, turn: newTurn(), kind: 'chat', request: ask() }, n = up.requests.length;
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url'), t = Math.floor(Date.now() / 1000);
    const foreign = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: 'https://securetoken.google.com/other', aud: 'other', sub: u.uid, user_id: u.uid, iat: t, exp: t + 3600, auth_time: t })}.`;
    for (const token of [undefined, 'garbage', foreign]) {
      isError(await call('/chat', { token, method: 'POST', body }), 401, 'unauthenticated');
      isError(await call(`/status?group=${gid}`, { token }), 401, 'unauthenticated');
    }
    assert.equal(up.requests.length, n);
  });
  test('멤버가 아니거나 없는 모임은 403, 보기 전용은 됨', async () => {
    const [a, b, v] = [await user(), await user(), await user()], gid = await group(a, [v], { viewers: [v.uid] });
    isError(await chat(b, gid), 403, 'not_member');
    isError(await status(b, gid), 403, 'not_member');
    isError(await chat(b, 'no-such-group'), 403, 'not_member');
    assert.equal((await chat(v, gid)).status, 200);
  });
});

describe('2. 정상 요청', () => {
  test('SSE 는 제공사 글자 그대로, 앞과 끝에 quota, 사용량은 제공사 값, 글 내용은 없음', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    const request = { ...ask(), tools: [{ name: 'read_feed', description: 'PRIVATE_TOOL', input_schema: { type: 'object', properties: {} } }] };
    request.messages[0].content = [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'UFJJVkFURV9JTUFHRQ==' } }, { type: 'text', text: 'PRIVATE_QUESTION' }];
    const r = await chat(u, gid, { turn, kind: 'receipt', request });
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /^text\/event-stream/);
    const q = left => `event: quota\ndata: ${JSON.stringify({ left, limit: FREE, tier: 'basic', pay: 'free', wallet: NOWALLET })}\n\n`;
    assert.equal(r.text, q(FREE - 1) + OK_STREAM.replace('claude-haiku-5-5', 'basic') + q(FREE - 1)); // 모델 이름만 등급 이름으로

    const rows = await usageOf(turn);
    assert.equal(rows.length, 1);
    const { at, expireAt, ms, ...row } = rows[0];
    assert.ok(at instanceof Timestamp && expireAt instanceof Timestamp && ms >= 0);
    // 321×0.10 + 157×0.50 + 2048×0.125 + 1024×0.01 = 376.84 → 377
    assert.deepEqual(row, {
      uid: u.uid, group: gid, turn, seq: 1, kind: 'receipt', tier: 'basic', pay: 'free', model: 'claude-haiku-5-5',
      input: USAGE.start.input_tokens, output: USAGE.delta.output_tokens, cacheWrite: USAGE.start.cache_creation_input_tokens, cacheRead: USAGE.start.cache_read_input_tokens,
      images: 1, tools: 1, messages: 1, end: 'end_turn', costMicro: 377, walletMicro: 0, short: 0,
    });
    const t = (await db.doc(`aiTurns/${turn}`).get()).data(), m = (await db.doc(`aiMonths/${month()}`).get()).data();
    for (const s of [t, m]) assert.deepEqual([s.input, s.output, s.cacheWrite, s.cacheRead, s.costMicro, s.requests], [321, 157, 2048, 1024, 377, 1]);
    assert.equal(m.openMicro, 0);
    for (const c of AI_COLS) {
      const dump = JSON.stringify((await db.collection(c).get()).docs.map(d => d.data()));
      assert.ok(!/PRIVATE|UFJJ/.test(dump), `${c} 에 글 내용`);
    }
  });
  test('모르는 kind 는 chat, 10만 토큰 넘는 프롬프트는 비싼 단가', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    up.next('long');
    assert.equal((await chat(u, gid, { turn, kind: 'PRIVATE_KIND' })).status, 200);
    const [row] = await usageOf(turn);
    assert.equal(row.kind, 'chat');
    assert.equal(row.costMicro, Math.round(90_000 * 0.5 + 10_001 * 0.05 + 157 * 2.5));
    assert.equal(costMicro('claude-haiku-5-5', { input: 100_000, output: 0, cacheWrite: 0, cacheRead: 0 }), 10_000); // 딱 10만까지는 기본 단가
  });
});

describe('3. 제공사로 간 요청', () => {
  test('모델 · 출력 상한 · 캐시 자리 · 헤더는 서버가 정하고 그 밖의 칸은 버림', async () => {
    const u = await user(), gid = await group(u);
    const tool = n => ({ name: n, description: 'd', input_schema: { type: 'object' }, eager_input_streaming: true });
    await chat(u, gid, { request: {
      ...ask('안녕'), model: 'claude-opus-5-6', max_tokens: 100_000, stream: false, temperature: 1, metadata: { user_id: 'x' }, thinking: { type: 'disabled' }, speed: 'fast', mcp_servers: [],
      tools: [{ ...tool('a'), cache_control: { type: 'ephemeral', ttl: '1h' } }, { ...tool('b'), defer_loading: true }], tool_choice: { type: 'auto', extra: 1 },
      messages: [
        { role: 'user', content: '안녕' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'sig==' }, { type: 'tool_use', id: 't1', name: 'a', input: { x: 1 } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok', cache_control: { type: 'ephemeral', ttl: '1h' } }], extra: 1 },
      ],
    } });
    const { method, path, headers, body } = up.last;
    assert.equal(method, 'POST'); assert.equal(path, '/v1/messages');
    assert.equal(headers['x-api-key'], KEY); assert.equal(headers['anthropic-version'], '2026-10-21');
    assert.ok(!headers.authorization && !JSON.stringify(headers).includes(u.token));
    assert.deepEqual(body, {
      model: 'claude-haiku-5-5', max_tokens: 8192, stream: true,
      tools: [tool('a'), { ...tool('b'), cache_control: { type: 'ephemeral' } }], tool_choice: { type: 'auto' },
      system: [{ type: 'text', text: 'PRIVATE_SYSTEM 도우미입니다', cache_control: { type: 'ephemeral' } }],
      messages: [
        { role: 'user', content: '안녕' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'sig==' }, { type: 'tool_use', id: 't1', name: 'a', input: { x: 1 } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      ],
    });
    await chat(u, await group(u), { request: { ...ask(), max_tokens: 500 } });
    assert.equal(up.last.body.max_tokens, 500);
    await chat(await user(), '_hub');
    assert.equal(up.last.body.max_tokens, 8192);
  });
});

describe('4. 질문(turn) 단위', () => {
  test('이어지는 요청은 빼지 않고, 상한(8번)을 넘으면 거절, 사용량은 순번대로', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    for (let i = 1; i <= C.TURN_REQUESTS; i++) {
      const r = await chat(u, gid, { turn });
      assert.equal(r.status, 200); assert.deepEqual(freeOf(r), { left: FREE - 1, limit: FREE, tier: 'basic' });
    }
    const n = up.requests.length;
    isError(await chat(u, gid, { turn }), 409, 'turn_conflict');
    assert.equal(up.requests.length, n);
    assert.equal((await status(u, gid)).json.left, FREE - 1);
    assert.deepEqual((await usageOf(turn)).map(r => r.seq), Array.from({ length: C.TURN_REQUESTS }, (_, i) => i + 1));
    assert.equal((await db.doc(`aiTurns/${turn}`).get()).data().output, 157 * C.TURN_REQUESTS);
    assert.equal((await db.doc(`aiUsers/${u.uid}`).get()).data().dayTurns, 1);
  });
  test('남의 turn · 다른 모임의 turn · 10분 지난 turn 은 409', async () => {
    const [a, b] = [await user(), await user()], g1 = await group(a, [b]), g2 = await group(a), turn = newTurn();
    assert.equal((await chat(a, g1, { turn })).status, 200);
    isError(await chat(b, g1, { turn }), 409, 'turn_conflict');
    isError(await chat(a, g2, { turn }), 409, 'turn_conflict');
    isError(await chat(a, '_hub', { turn }), 409, 'turn_conflict');
    await db.doc(`aiTurns/${turn}`).update({ startedAt: Timestamp.fromMillis(Date.now() - C.TURN_MS - 1000) });
    isError(await chat(a, g1, { turn }), 409, 'turn_conflict');
    assert.equal((await status(a, g1)).json.left, FREE - 1);
  });
  test('같은 turn 이 동시에 와도 한 번만 뺌', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    const rs = await Promise.all([1, 2, 3].map(() => chat(u, gid, { turn })));
    assert.deepEqual(rs.map(r => r.status), [200, 200, 200]);
    assert.equal((await status(u, gid)).json.left, FREE - 1);
  });
});

describe('5. 무료 한도', () => {
  test('무료 분량을 다 쓴 뒤 402 (멤버가 함께 씀), 이어지는 요청은 그 뒤에도 됨', async () => {
    const [a, b] = [await user(), await user()], gid = await group(a, [b]);
    const turn = newTurn();
    for (let i = 1; i <= FREE; i++) assert.equal(quotaOf(await (i === FREE ? chat(b, gid, { turn }) : chat(i % 2 ? a : b, gid))).left, FREE - i);
    isError(await chat(a, gid), 402, 'free_exhausted'); isError(await chat(b, gid), 402, 'free_exhausted');
    assert.equal((await chat(b, gid, { turn })).status, 200);
    assert.deepEqual((await status(b, gid)).json, { left: 0, limit: FREE, tier: 'basic', paused: false, wallet: NOWALLET });
  });
  test('주인이 한 달에 받을 수 있는 모임 수를 넘은 모임은 0, 다른 주인의 모임은 그대로', async () => {
    const [a, b] = [await user(), await user()], gs = [], extra = await group(a, [b]), other = await group(b, [a]);
    for (let i = 0; i < GROUPS; i++) { gs.push(await group(a, [b])); assert.equal((await chat(i % 2 ? a : b, gs[i])).status, 200); } // 누가 묻든 주인 몫
    assert.deepEqual((await status(b, extra)).json, { left: 0, limit: 0, tier: 'basic', paused: false, wallet: NOWALLET });
    isError(await chat(b, extra), 402, 'free_exhausted'); isError(await chat(a, extra), 402, 'free_exhausted');
    assert.equal((await chat(a, other)).status, 200);
    assert.deepEqual((await db.doc(`aiUsers/${a.uid}`).get()).data().grants[month()], gs);
  });
  test('_hub 는 사람마다 한 달 한도까지, 달이 바뀌면 다시', async () => {
    const [a, b] = [await user(), await user()];
    for (let i = 1; i <= HUB; i++) assert.deepEqual(freeOf(await chat(a, '_hub', { kind: 'trip' })), { left: HUB - i, limit: HUB, tier: 'basic' });
    isError(await chat(a, '_hub'), 402, 'free_exhausted');
    assert.equal((await chat(b, '_hub')).status, 200);
    await db.doc(`aiUsers/${a.uid}`).set({ hub: { month: '2000-01', used: HUB } }, { merge: true });
    assert.equal((await status(a, '_hub')).json.left, HUB);
    assert.equal((await chat(a, '_hub')).status, 200);
  });
  test('하루 한도 (여러 모임을 합쳐서)', async () => {
    const u = await user(), gs = [];
    for (let i = 0; i <= Math.ceil(DAILY / FREE); i++) gs.push(await group(await user(), [u]));
    const fresh = gs[gs.length - 1];
    for (let i = 0; i < DAILY; i++) assert.equal((await chat(u, gs[Math.floor(i / FREE)])).status, 200, `${i + 1}번째`);
    isError(await chat(u, fresh), 429, 'daily_cap'); isError(await chat(u, '_hub'), 429, 'daily_cap');
    assert.equal((await db.doc(`aiGroups/${fresh}`).get()).exists, false); // 거절된 요청은 모임 몫을 쓰지 않음
    await db.doc(`aiUsers/${u.uid}`).set({ day: '2000-01-01' }, { merge: true });
    assert.equal((await chat(u, fresh)).status, 200);
  });
  test('달과 날의 경계는 한국 시간', () => {
    assert.equal(kstMonth(Date.parse('2026-12-31T14:59:59Z')), '2026-12'); assert.equal(kstMonth(Date.parse('2026-12-31T15:00:00Z')), '2027-01');
    assert.equal(kstDay(Date.parse('2026-12-25T15:00:00Z')), '2026-12-26');
  });
});

describe('6. 제공사 실패', () => {
  for (const [mode, st, code] of [['fail500', 502, 'upstream_error'], ['fail400', 502, 'upstream_error'], ['first-error', 502, 'upstream_error'], ['silent', 504, 'upstream_timeout']]) {
    test(`답 시작 전 실패(${mode}) → ${st}, 뺀 것이 돌아오고 같은 turn 으로 다시 됨`, async () => {
      const u = await user(), gid = await group(u), turn = newTurn();
      up.next(mode);
      isError(await chat(u, gid, { turn }), st, code);
      assert.equal((await status(u, gid)).json.left, FREE);
      assert.equal((await db.doc(`aiUsers/${u.uid}`).get()).data().dayTurns, 0);
      const [row] = await usageOf(turn);
      assert.equal(row.end, code); assert.equal(row.output + row.input + row.costMicro, 0);
      assert.equal((await chat(u, gid, { turn })).status, 200);
      assert.equal((await status(u, gid)).json.left, FREE - 1);
    });
  }
  test('_hub 도 돌려주고, 이어지는 요청의 실패는 돌려주지 않음', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    up.next('fail500'); assert.equal((await chat(u, '_hub')).status, 502);
    assert.equal((await status(u, '_hub')).json.left, HUB);
    await chat(u, gid, { turn }); up.next('fail500'); assert.equal((await chat(u, gid, { turn })).status, 502);
    assert.equal((await status(u, gid)).json.left, FREE - 1);
  });
  for (const mode of ['cut', 'mid-error']) {
    test(`스트림 도중 실패(${mode}) → event: error, 기록은 upstream_error, 돌려주지 않음`, async () => {
      const u = await user(), gid = await group(u), turn = newTurn();
      up.next(mode);
      const r = await chat(u, gid, { turn }), ev = events(r.text);
      assert.equal(r.status, 200); assert.equal(ev[0].event, 'quota');
      assert.ok(r.text.includes('여기까지'));
      assert.deepEqual(ev[ev.length - 1], { event: 'error', data: { type: 'error', error: { type: 'upstream_error' } } });
      assert.equal(ev.filter(e => e.event === 'error').length, 1); assert.ok(!r.text.includes('Overloaded'));
      const [row] = await usageOf(turn);
      assert.deepEqual([row.end, row.input, row.output], ['upstream_error', 321, 3]);
      assert.equal((await status(u, gid)).json.left, FREE - 1);
      // 출력량을 끝까지 못 받은 요청: 예산에는 최대치(8192)까지 잡아 둠
      assert.equal((await db.doc(`aiMonths/${month()}`).get()).data().openMicro, Math.round(321 * 0.1 + 8192 * 0.5 + 2048 * 0.125 + 10.24) - row.costMicro);
    });
  }
  test('클라이언트가 끊으면 제공사 요청도 끊고 aborted 로 기록 (처리 함수를 직접 붙여서)', async () => {
    const { ai } = await import('../functions/index.js');
    process.env.ANTHROPIC_API_KEY = KEY;
    const app = express();
    app.use(express.json({ limit: '32mb', verify: (req, res, buf) => { req.rawBody = buf; } })); app.use(ai);
    const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const u = await user(), gid = await group(u), turn = newTurn(), ctl = new AbortController(), was = up.closed;
      up.next('slow');
      const r = await fetch(`http://127.0.0.1:${server.address().port}/chat`, { method: 'POST', signal: ctl.signal, headers: { authorization: `Bearer ${u.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ group: gid, turn, kind: 'chat', request: ask() }) });
      const reader = r.body.getReader();
      const first = new TextDecoder().decode((await reader.read()).value);
      assert.ok(first.startsWith('event: quota')); assert.ok(!first.includes('message_stop')); // 다 모아 보내지 않고 흘려 줌
      ctl.abort(); await reader.cancel().catch(() => {});
      let rows = [];
      for (let i = 0; i < 40 && !rows.length; i++) { await sleep(50); rows = await usageOf(turn); }
      assert.equal(rows[0].end, 'aborted'); assert.equal(rows[0].input, 321);
      assert.equal(up.closed, was + 1);
      assert.equal((await status(u, gid)).json.left, FREE - 1);
    } finally { server.closeAllConnections(); server.close(); }
  });
});

describe('7. 잘못된 요청', () => {
  test('서버 도구 · 모르는 모양은 400, 6MB 넘으면 413, 제공사로 가지 않고 빼지도 않음', async () => {
    const u = await user(), gid = await group(u), n = up.requests.length, fn = { name: 'a', input_schema: { type: 'object' } };
    const req = o => ({ ...ask(), ...o }), msg = c => req({ messages: [{ role: 'user', content: c }] });
    const cases = {
      '웹 검색': req({ tools: [fn, { type: 'web_search_20260318', name: 'web_search' }] }),
      '웹 검색 + input_schema': req({ tools: [{ ...fn, type: 'web_search_20260318' }] }),
      '코드 실행': req({ tools: [{ type: 'code_execution_20260521', name: 'code_execution' }] }),
      '이름 없는 도구': req({ tools: [{ input_schema: {} }] }),
      '메시지 없음': req({ messages: [] }), '메시지 61개': req({ messages: Array.from({ length: 61 }, () => ({ role: 'user', content: 'a' })) }),
      'assistant 로 끝남': req({ messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }),
      'system 역할': req({ messages: [{ role: 'user', content: 'a' }, { role: 'system', content: 'b' }, { role: 'user', content: 'c' }] }),
      '주소 사진': msg([{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }]),
      '파일 사진': msg([{ type: 'image', source: { type: 'file', file_id: 'file_1' } }]),
      '문서': msg([{ type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'x' } }]),
      '음수 max_tokens': req({ max_tokens: -1 }), '틀린 tool_choice': req({ tools: [fn], tool_choice: { type: 'x' } }), '틀린 system': req({ system: 5 }),
    };
    for (const [name, request] of Object.entries(cases)) { const r = await chat(u, gid, { request }); assert.equal(r.status, 400, name); isError(r, 400, 'invalid_request'); }
    for (const turn of ['short', 'a'.repeat(41), 'has space 1', 'slash/slash']) isError(await chat(u, gid, { turn }), 400, 'invalid_request');
    for (const g of ['a/b', '', '..', '__x__', 5]) isError(await chat(u, g), 400, 'invalid_request');
    isError(await call('/status', { token: u.token }), 400, 'invalid_request');
    isError(await call('/chat', { token: u.token, method: 'POST', body: 'x', headers: { 'content-type': 'text/plain' } }), 400, 'invalid_request');
    isError(await chat(u, gid, { request: ask('a'.repeat(6 * 1024 * 1024)) }), 413, 'too_large');
    isError(await call('/nope', { token: u.token }), 404, 'not_found'); isError(await call('/chat', { token: u.token }), 405, 'method_not_allowed');
    assert.equal(up.requests.length, n);
    assert.equal((await status(u, gid)).json.left, FREE);
  });
  test('영수증 사진 크기(base64 4백만 자)는 됨', async () => {
    const u = await user(), gid = await group(u), data = 'A'.repeat(4_000_000);
    const r = await chat(u, gid, { kind: 'receipt', request: { ...ask(), messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }, { type: 'text', text: '영수증' }] }] } });
    assert.equal(r.status, 200); assert.equal(up.last.body.messages[0].content[0].source.data.length, 4_000_000);
  });
  test('클라이언트 cache_control 은 tool_result 안쪽까지 빠지고 사진 수에 셈', () => {
    const cc = { type: 'ephemeral', ttl: '1h' };
    const q = readChat({ group: 'g', turn: 'turn-12345', request: { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'a', cache_control: cc }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }] }] }] } });
    assert.ok(!JSON.stringify(q.body).includes('cache_control')); assert.equal(q.counts.images, 1); assert.ok(!('system' in q.body) && !('tools' in q.body));
  });
});

describe('8. 한 달 예산', () => {
  test('합이 예산에 닿으면 첫 요청도 이어지는 요청도 503, /status 는 paused', async () => {
    const u = await user(), gid = await group(u), turn = newTurn(), ref = db.doc(`aiMonths/${month()}`);
    await ref.set({ costMicro: C.MONTHLY_BUDGET_MICRO_USD - 1 });
    assert.equal((await chat(u, gid, { turn })).status, 200);
    const n = up.requests.length;
    isError(await chat(u, gid), 503, 'budget_paused'); isError(await chat(u, gid, { turn }), 503, 'budget_paused'); isError(await chat(u, '_hub'), 503, 'budget_paused');
    assert.equal(up.requests.length, n);
    assert.deepEqual((await status(u, gid)).json, { left: FREE - 1, limit: FREE, tier: 'basic', paused: true, wallet: NOWALLET });
    await ref.set({ costMicro: 1, openMicro: C.MONTHLY_BUDGET_MICRO_USD });
    isError(await chat(u, gid), 503, 'budget_paused');
  });
});

describe('9. 허용 출처', () => {
  const cors = r => [...r.headers.keys()].filter(k => k.startsWith('access-control-'));
  test('허용 출처의 preflight 와 응답', async () => {
    const u = await user(), gid = await group(u);
    for (const origin of [ORIGIN, 'https://uri-trip-yeongno.firebaseapp.com', 'http://localhost:5000', 'http://127.0.0.1:8123']) {
      const p = await call('/chat', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
      assert.equal(p.status, 204); assert.equal(p.headers.get('access-control-allow-origin'), origin); assert.match(p.headers.get('vary'), /Origin/);
      assert.match(p.headers.get('access-control-allow-methods'), /POST/); assert.match(p.headers.get('access-control-allow-headers'), /authorization.*content-type/);
      assert.equal((await call(`/status?group=${gid}`, { token: u.token, headers: { origin } })).headers.get('access-control-allow-origin'), origin);
      assert.equal((await call('/chat', { method: 'POST', body: {}, headers: { origin } })).headers.get('access-control-allow-origin'), origin); // 오류도 앱이 읽을 수 있게
    }
    const s = await call('/chat', { token: u.token, method: 'POST', headers: { origin: ORIGIN }, body: { group: gid, turn: newTurn(), kind: 'chat', request: ask() } });
    assert.equal(s.status, 200); assert.equal(s.headers.get('access-control-allow-origin'), ORIGIN);
  });
  test('다른 출처에는 CORS 헤더 없음', async () => {
    const u = await user(), gid = await group(u);
    for (const origin of ['https://evil.example', 'https://uri-trip-yeongno.web.app.evil.example', 'http://uri-trip-yeongno.web.app', 'http://localhost.evil.example', 'null']) {
      assert.deepEqual(cors(await call('/chat', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } })), [], origin);
      assert.deepEqual(cors(await call(`/status?group=${gid}`, { token: u.token, headers: { origin } })), [], origin);
    }
  });
  test('에뮬레이터가 아니면 localhost 출처와 가짜 제공사 주소를 무시', () => {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import * as C from ${JSON.stringify(new URL('../functions/config.js', import.meta.url).href)}; console.log(JSON.stringify([C.upstreamBase(), C.firstEventMs(), C.allowedOrigin('http://localhost:5000'), C.allowedOrigin('${ORIGIN}')]))`],
      { env: { ...process.env, FUNCTIONS_EMULATOR: '', AI_UPSTREAM_URL: 'http://127.0.0.1:1', AI_FIRST_EVENT_MS: '5' }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(out), ['https://api.anthropic.com', 60_000, false, true]);
  });
});

describe('11. /status', () => {
  test('쓰기 전에는 받을 분량, 쓴 뒤에는 남은 수, 보는 것만으로는 아무것도 쓰지 않음', async () => {
    const u = await user(), gid = await group(u);
    assert.deepEqual((await status(u, gid)).json, { left: FREE, limit: FREE, tier: 'basic', paused: false, wallet: NOWALLET });
    assert.equal((await db.doc(`aiGroups/${gid}`).get()).exists, false);
    await chat(u, gid);
    assert.deepEqual((await status(u, gid)).json, { left: FREE - 1, limit: FREE, tier: 'basic', paused: false, wallet: NOWALLET });
    assert.deepEqual((await status(u, '_hub')).json, { left: HUB, limit: HUB, tier: 'basic', paused: false, wallet: NOWALLET });
  });
});

/* ── 지갑 ── */
const MAXS = C.WALLET_SHORT_MAX, HAIKU = 'claude-haiku-5-5', SONNET = 'claude-sonnet-5-6';
const SMART_OK = 7434, BASIC_OK = 377; // ok 모드의 원가: 321×2 + 157×10 + 2048×2.5 + 1024×0.1 = 7434.4
const fill = (u, micro, extra = {}) => db.doc(`aiWallets/${u.uid}`).set({ micro, top: micro, short: 0, holds: {}, ...extra });
const purse = u => get(`aiWallets/${u.uid}`);
const smart = (u, gid, o = {}) => chat(u, gid, { tier: 'smart', ...o });
const usedUp = u => db.doc(`aiUsers/${u.uid}`).set({ hub: { month: month(), used: HUB }, expireAt: Timestamp.fromMillis(Date.now() + 86_400_000) }, { merge: true }); // _hub 무료 분량을 다 쓴 사람
/** 이 요청이 잡는 최대량과, 정말 그만큼 쓰는 사용량 */
const worst = request => { const q = readChat({ group: 'g', turn: 'turn-12345', request }); return { need: mostMicro('smart', q), usage: { input_tokens: 0, cache_creation_input_tokens: q.maxInput, cache_read_input_tokens: 0, output_tokens: 1 }, output: q.body.max_tokens }; };
/** 처리 함수를 이 프로세스의 서버에 붙이기 (에뮬레이터의 중계는 끊김을 전하지 않음) */
async function direct(run) {
  const { ai } = await import('../functions/index.js');
  process.env.ANTHROPIC_API_KEY = KEY;
  const app = express();
  app.use(express.json({ limit: '32mb', verify: (req, res, buf) => { req.rawBody = buf; } })); app.use(ai);
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try { await run((u, body, signal) => fetch(`http://127.0.0.1:${server.address().port}/chat`, { method: 'POST', signal, headers: { authorization: `Bearer ${u.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })); }
  finally { server.closeAllConnections(); server.close(); }
}

describe('13. 등급과 내는 길', () => {
  test('tier 가 없거나 모르는 값이면 기본, smart 는 다른 모델이고 요청 모양은 같음', async () => {
    const u = await user(), gid = await group(u), request = { ...ask(), max_tokens: 900, tools: [{ name: 'a', input_schema: { type: 'object' } }] };
    await fill(u, 1_000_000);
    const bodies = [];
    for (const tier of ['', 'PRIVATE_TIER', '__proto__', 'basic', 'smart']) {
      const r = await chat(u, tier === 'smart' ? gid : await group(await user(), [u]), { tier, request });
      assert.equal(r.status, 200); assert.equal(quotaOf(r).tier, tier === 'smart' ? 'smart' : 'basic'); assert.equal(quotaOf(r).pay, tier === 'smart' ? 'wallet' : 'free');
      bodies.push(up.last.body);
    }
    assert.deepEqual(bodies.map(b => b.model), [HAIKU, HAIKU, HAIKU, HAIKU, SONNET]);
    const { model, ...rest } = bodies[4], { model: _, ...basic } = bodies[3];
    assert.deepEqual(rest, basic);
  });
  test('기본은 무료 먼저, 다 쓰면 지갑. smart 는 무료 분량과 그 기록을 건드리지 않음', async () => {
    const u = await user(), gid = await group(u);
    await fill(u, 100_000);
    const s = await smart(u, gid);
    assert.deepEqual([quotaOf(s).left, quotaOf(s).limit, quotaOf(s).pay], [FREE, FREE, 'wallet']);
    assert.equal(await get(`aiGroups/${gid}`), undefined); assert.equal((await get(`aiUsers/${u.uid}`)).grants, undefined);
    for (let i = 1; i <= FREE; i++) { const q = quotaOf(await chat(u, gid)); assert.deepEqual([q.left, q.pay, q.wallet.left], [FREE - i, 'free', 100_000 - SMART_OK]); }
    const turn = newTurn(), r = await chat(u, gid, { turn });
    assert.deepEqual([quotaOf(r).left, quotaOf(r).pay, quotaOf(r).wallet.left], [0, 'wallet', 100_000 - SMART_OK]);
    assert.equal(endOf(r).wallet.left, 100_000 - SMART_OK - BASIC_OK); assert.equal(endOf(r).pay, 'wallet');
    assert.equal((await get(`aiTurns/${turn}`)).pay, 'wallet');
    assert.deepEqual(await get(`aiUsers/${u.uid}`).then(d => [d.dayTurns, d.dayWallet]), [FREE, 2]);
  });
  test('잔액 없음: smart 는 402 wallet_empty, 무료를 다 쓴 기본은 402 free_exhausted, 제공사로 가지 않음', async () => {
    const u = await user(), gid = await group(u), n = up.requests.length;
    isError(await smart(u, gid), 402, 'wallet_empty'); await fill(u, 0); isError(await smart(u, gid), 402, 'wallet_empty');
    await usedUp(u); isError(await chat(u, '_hub'), 402, 'free_exhausted');
    assert.equal(up.requests.length, n); assert.deepEqual((await purse(u)).holds, {});
  });
  test('질문 도중에 등급을 바꿔 보내도 처음 정한 등급과 길', async () => {
    const u = await user(), gid = await group(u), a = newTurn(), b = newTurn();
    await fill(u, 100_000);
    await chat(u, gid, { turn: a });
    const r = await smart(u, gid, { turn: a });
    assert.deepEqual([quotaOf(r).tier, quotaOf(r).pay, up.last.body.model], ['basic', 'free', HAIKU]); assert.equal((await purse(u)).micro, 100_000);
    await smart(u, gid, { turn: b });
    const s = await chat(u, gid, { turn: b });
    assert.deepEqual([quotaOf(s).tier, quotaOf(s).pay, up.last.body.model], ['smart', 'wallet', SONNET]); assert.equal((await purse(u)).micro, 100_000 - 2 * SMART_OK);
  });
  test('영수증도 같은 규칙: 무료 한 번, 없으면 잔액에서 쓴 만큼', async () => {
    const u = await user(), gid = await group(u), data = 'A'.repeat(2_000_000);
    const request = { ...ask(), messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }, { type: 'text', text: 'PRIVATE_RECEIPT' }] }] };
    await fill(u, 1_000);
    assert.equal(quotaOf(await chat(u, gid, { kind: 'receipt', request })).pay, 'free');
    await db.doc(`aiGroups/${gid}`).update({ used: FREE });
    const r = await chat(u, gid, { kind: 'receipt', request }); // 사진 글자 수는 토큰으로 세지 않아서 적은 잔액으로도 됨
    assert.equal(r.status, 200); assert.equal(endOf(r).wallet.left, 1_000 - BASIC_OK);
  });
  test('예전에 시작한 질문(pay 칸 없음)은 무료 길로 이어짐', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    await chat(u, gid, { turn }); await db.doc(`aiTurns/${turn}`).update({ pay: FieldValue.delete() }); await fill(u, 1_000);
    assert.equal(quotaOf(await chat(u, gid, { turn })).pay, 'free'); assert.equal((await purse(u)).micro, 1_000);
  });
});

describe('14. 실제 원가만큼 빼기', () => {
  test('원가 = 제공사 사용량 × 단가, 요청 · 질문 · 그달에 같은 수', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    await fill(u, 500_000);
    const long = { usage: { input_tokens: 150_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 50_000, output_tokens: 1 }, output: 700 }; // smart 는 길어도 같은 단가
    await smart(u, gid, { turn }); up.next(long); await smart(u, gid, { turn, request: ask('가'.repeat(70_000)) });
    const cost = [SMART_OK, 150_000 * 2 + 50_000 * 0.1 + 700 * 10], sum = cost[0] + cost[1], rows = await usageOf(turn);
    assert.deepEqual(rows.map(r => [r.costMicro, r.walletMicro, r.short, r.pay, r.tier, r.model]), cost.map(c => [c, c, 0, 'wallet', 'smart', SONNET]));
    assert.equal((await purse(u)).micro, 500_000 - sum); assert.deepEqual((await purse(u)).holds, {});
    for (const d of [await get(`aiTurns/${turn}`), await get(`aiMonths/${month()}`)]) assert.deepEqual([d.costMicro, d.walletMicro, d.short], [sum, sum, 0]);
    assert.equal((await get(`aiUsers/${u.uid}`)).dayWallet, 1);
  });
  test('모자라면 0 에서 멈추고 모자란 양이 남음. 시작한 질문은 끝까지, 새 질문은 402', async () => {
    const u = await user(), gid = await group(u), turn = newTurn();
    await fill(u, 10_000);
    for (let i = 0; i < 4; i++) assert.equal((await smart(u, gid, { turn })).status, 200, `${i + 1}번째 요청`);
    assert.deepEqual((await usageOf(turn)).map(r => [r.walletMicro, r.short]), [[SMART_OK, 0], [10_000 - SMART_OK, 2 * SMART_OK - 10_000], [0, SMART_OK], [0, SMART_OK]]);
    const short = 4 * SMART_OK - 10_000;
    for (const d of [await get(`aiTurns/${turn}`), await get(`aiMonths/${month()}`)]) assert.deepEqual([d.costMicro, d.walletMicro, d.short], [4 * SMART_OK, 10_000, short]);
    assert.deepEqual(await purse(u).then(w => [w.micro, w.top, w.short, w.holds]), [0, 10_000, short, {}]);
    isError(await smart(u, gid), 402, 'wallet_empty');
    assert.equal((await smart(u, gid, { turn })).status, 200);
  });
  for (const [mode, st, code] of [['fail500', 502, 'upstream_error'], ['first-error', 502, 'upstream_error'], ['silent', 504, 'upstream_timeout']]) {
    test(`답 시작 전 실패(${mode}): 지갑은 그대로, 진행 중 표시와 질문이 사라지고 같은 turn 으로 다시 됨`, async () => {
      const u = await user(), turn = newTurn();
      await fill(u, 50_000); up.next(mode);
      isError(await smart(u, '_hub', { turn }), st, code);
      assert.deepEqual(await purse(u).then(w => [w.micro, w.short, w.holds]), [50_000, 0, {}]);
      assert.equal(await get(`aiTurns/${turn}`), undefined); assert.equal((await get(`aiUsers/${u.uid}`)).dayWallet, 0);
      assert.equal((await smart(u, '_hub', { turn })).status, 200); assert.equal((await purse(u)).micro, 50_000 - SMART_OK);
      assert.equal((await status(u, '_hub')).json.left, HUB);
    });
  }
  test('스트림 도중 실패: 토큰 칸은 제공사 값, 받은 글만큼 어림해서 뺌', async () => {
    const u = await user(), turn = newTurn();
    await fill(u, 50_000); up.next('cut');
    await smart(u, '_hub', { turn });
    const [row] = await usageOf(turn), cost = Math.round(642 + 4 * 10 + 5120 + 102.4); // ‘여기까지’ 12바이트 → 4토큰
    assert.deepEqual([row.output, row.costMicro, row.walletMicro], [3, cost, cost]); assert.equal((await purse(u)).micro, 50_000 - cost);
    const open = (await get(`aiMonths/${month()}`)).openMicro;
    assert.ok(open > 0 && open < 5 * C.OUTPUT_TOKENS_PER_S * 10, String(open)); assert.equal((await purse(u)).short, open);
  });
  test('사용자가 끊음: 답이 시작된 뒤에는 바로, 시작 전에는 읽힌 입력을 안 다음 끊고 그만큼 뺌', () => direct(async post => {
    for (const [mode, wait] of [['slow', 400], [{ before: 500, wait: 3000 }, 150]]) {
      const u = await user(), turn = newTurn(), ctl = new AbortController(), was = up.closed, n = up.requests.length;
      await fill(u, 50_000); up.next(mode);
      const p = post(u, { group: '_hub', turn, tier: 'smart', kind: 'chat', request: ask() }, ctl.signal).then(async r => { for await (const c of r.body) void c; }).catch(() => {});
      for (let i = 0; i < 80 && up.requests.length === n; i++) await sleep(25);
      await sleep(wait); ctl.abort(); await p;
      let rows = [];
      for (let i = 0; i < 60 && !rows.length; i++) { await sleep(50); rows = await usageOf(turn); }
      const w = await purse(u);
      assert.equal(rows[0].end, 'aborted'); assert.equal(rows[0].input, 321); assert.equal(up.closed, was + 1);
      assert.ok(rows[0].walletMicro >= 5894 && rows[0].walletMicro < SMART_OK, String(rows[0].walletMicro));
      assert.equal(w.micro, 50_000 - rows[0].walletMicro); assert.deepEqual(w.holds, {});
    }
  }));
  test('어림 계산은 출력 상한을 넘지 않음', () => {
    assert.deepEqual(guessOutput({ reported: 3, bytes: 3000, ms: 10_000, max: 8192 }), { output: 1000, most: 10 * C.OUTPUT_TOKENS_PER_S });
    assert.deepEqual(guessOutput({ reported: 3, bytes: 90_000, ms: 1, max: 500 }), { output: 500, most: 500 });
  });
});

describe('15. 떠안는 양의 상한', () => {
  test('잔액 1 로 질문을 한꺼번에 시작해 모두 최대로 쓰고 끝까지 이어 가도 WALLET_SHORT_MAX 를 넘지 않음', async () => {
    const u = await user(), w = worst(ask()), room = Math.floor((MAXS + 1) / w.need), turns = Array.from({ length: room + 8 }, newTurn);
    assert.ok(room >= 2);
    await fill(u, 1); await usedUp(u);
    let open, no = 0; // 거절될 것이 다 거절될 때까지 받은 요청들은 끝나지 않고 떠 있음
    const gate = new Promise(r => { open = r; }), late = setTimeout(open, 30_000);
    up.next(...turns.map(() => ({ ...w, gate })));
    const rs = await Promise.all(turns.map(turn => smart(u, '_hub', { turn }).then(r => { if (r.status !== 200 && ++no === turns.length - room) open(); return r; })));
    clearTimeout(late); up.drop();
    const ok = turns.filter((_, i) => rs[i].status === 200);
    for (const r of rs.filter(r => r.status !== 200)) isError(r, 429, 'wallet_busy');
    assert.equal(ok.length, room);
    isError(await smart(u, '_hub'), 402, 'wallet_empty');
    // 시작한 질문들을 멈출 때까지 이어 감 (이번에는 한꺼번에)
    let stopped = 0;
    for (let i = 0; i < 6 && stopped < ok.length; i++) {
      up.drop(); up.next(...ok.map(() => w));
      const more = await Promise.all(ok.map(turn => smart(u, '_hub', { turn })));
      stopped = more.filter(r => r.code === 'wallet_stopped').length;
      for (const r of more) assert.ok(r.status === 200 || ['wallet_busy', 'wallet_stopped'].includes(r.code), r.text);
    }
    isError(await smart(u, '_hub', { turn: ok[0] }), 402, 'wallet_stopped');
    const rows = (await Promise.all(turns.map(usageOf))).flat(), short = rows.reduce((s, r) => s + r.short, 0);
    assert.ok(rows.every(r => r.costMicro === w.need)); // 정말로 최대량을 썼음
    assert.ok(short <= MAXS && short > MAXS - w.need, `${short} / ${MAXS}`);
    assert.equal(short, rows.length * w.need - 1); assert.equal((await get(`aiMonths/${month()}`)).short, short);
    assert.deepEqual(await purse(u).then(p => [p.micro, p.short, p.holds]), [0, short, {}]);
    up.drop();
  });
  test('남은 잔액으로 감당 못 할 큰 요청은 402 wallet_low, 잔액이 넉넉하면 됨', async () => {
    const u = await user(), n = up.requests.length, request = ask('a'.repeat(400_000));
    await fill(u, 1_000);
    isError(await smart(u, '_hub', { request }), 402, 'wallet_low'); assert.equal(up.requests.length, n); assert.deepEqual(await purse(u).then(w => [w.micro, w.holds]), [1_000, {}]);
    await fill(u, 1_000_000); assert.equal((await smart(u, '_hub', { request })).status, 200);
  });
  test('다른 요청이 진행 중이라 안 되는 것은 429 wallet_busy, 잔액이 넉넉하면 동시에도 됨', async () => {
    const u = await user(), holds = { other: { micro: MAXS, at: Date.now() } };
    await fill(u, 1_000, { holds }); isError(await smart(u, '_hub'), 429, 'wallet_busy');
    await fill(u, 5_000_000, { holds });
    assert.deepEqual((await Promise.all([1, 2, 3, 4].map(() => smart(u, '_hub')))).map(r => r.status), [200, 200, 200, 200]);
    assert.deepEqual(await purse(u).then(w => [w.micro, Object.keys(w.holds)]), [5_000_000 - 4 * SMART_OK, ['other']]);
  });
  test('끝을 못 적은 오래된 표시는 사라지고, 돈은 그대로, 떠안았을 수 있는 양으로 셈', async () => {
    const u = await user();
    await fill(u, 100_000, { holds: { dead: { micro: 90_000, at: Date.now() - C.HOLD_MS - 1000 } } });
    assert.equal((await smart(u, '_hub')).status, 200);
    assert.deepEqual(await purse(u).then(w => [w.micro, w.short, w.holds]), [100_000 - SMART_OK, 90_000, {}]);
    assert.equal((await get(`aiMonths/${month()}`)).openMicro, 90_000);
    assert.ok(C.HOLD_MS > C.TIMEOUT_S * 1000 && C.TIMEOUT_S * 1000 > C.TOTAL_MS);
  });
});

describe('16. 하루 수와 예산 둘', () => {
  test('무료 길과 지갑 길의 하루 수는 따로', async () => {
    const u = await user(), gid = await group(u), ref = db.doc(`aiUsers/${u.uid}`), day = kstDay(Date.now());
    await fill(u, 100_000); await ref.set({ day, dayTurns: DAILY, dayWallet: 0 });
    assert.equal(quotaOf(await chat(u, gid)).pay, 'wallet'); // 무료 하루 수를 넘으면 잔액으로
    await ref.set({ day, dayTurns: 0, dayWallet: C.DAILY_WALLET_TURNS_PER_USER });
    isError(await smart(u, gid), 429, 'daily_cap'); assert.equal(quotaOf(await chat(u, gid)).pay, 'free');
    await ref.set({ day: '2000-01-01', dayTurns: DAILY, dayWallet: C.DAILY_WALLET_TURNS_PER_USER });
    assert.equal((await smart(u, gid)).status, 200); assert.deepEqual(await ref.get().then(d => [d.get('dayTurns'), d.get('dayWallet')]), [0, 1]);
  });
  test('무료 예산이 끝나도 지갑은 되고, 떠안은 양은 무료 예산에, 지갑의 상한은 따로', async () => {
    const [u, poor] = [await user(), await user()], gid = await group(u, [poor]), ref = db.doc(`aiMonths/${month()}`), B = C.MONTHLY_BUDGET_MICRO_USD, W = C.MONTHLY_WALLET_MICRO_USD;
    await fill(u, 100_000);
    await ref.set({ costMicro: B });
    assert.equal((await status(u, gid)).json.paused, true);
    isError(await chat(poor, gid), 503, 'budget_paused');
    assert.equal(quotaOf(await chat(u, gid)).pay, 'wallet'); assert.equal((await smart(u, gid)).status, 200);
    await ref.set({ costMicro: 3 * B, walletMicro: 2 * B + 1 }); // 지갑에서 받은 원가는 무료 예산에 세지 않음
    assert.equal((await status(u, gid)).json.paused, false); assert.equal(quotaOf(await chat(poor, gid)).pay, 'free');
    await ref.set({ costMicro: 3 * B, walletMicro: 2 * B, short: B }); isError(await chat(poor, gid), 503, 'budget_paused');
    await ref.set({ costMicro: W, walletMicro: W });
    const n = up.requests.length;
    isError(await smart(u, gid), 503, 'budget_paused'); assert.equal(up.requests.length, n); assert.equal(quotaOf(await chat(u, gid)).pay, 'free');
    assert.ok(W >= 5 * B);
  });
});

describe('17. 코드 넣기', () => {
  const redeem = (u, code) => call('/redeem', { token: u.token, method: 'POST', body: { code } });
  const make = async (data, id = `TESTC0DE${++seq}`) => { await db.doc(`aiCodes/${id}`).set({ micro: 440_000, max: 2, ...data }); return id; };
  const ledger = u => db.collection('aiLedger').where('uid', '==', u.uid).get().then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  test('한 계정은 한 번만, 잔액 · 눈금 · N번쯤, 장부, 다른 계정은 또 됨', async () => {
    const [a, b, c] = [await user(), await user(), await user()], id = await make(), gid = await group(a);
    const wallet = { left: 440_000, top: 440_000, about: about(440_000) };
    assert.ok(wallet.about.smart >= 1 && wallet.about.basic > wallet.about.smart); // 보통 한 번이 0 이거나 등급이 뒤바뀌지 않았는지
    const r = await redeem(a, id);
    assert.equal(r.status, 200); assert.deepEqual(r.json, { wallet }); assert.deepEqual((await status(a, gid)).json.wallet, wallet);
    isError(await redeem(a, id), 409, 'code_used'); assert.equal((await purse(a)).micro, 440_000);
    const [row] = await ledger(a), { at, ...rest } = row;
    assert.ok(at instanceof Timestamp);
    assert.deepEqual(rest, { id: `code_${a.uid}_${id}`, uid: a.uid, micro: 440_000, kind: 'code', ref: id, after: 440_000 });
    assert.equal((await redeem(b, id)).status, 200); isError(await redeem(c, id), 404, 'code_invalid'); // max 2
    assert.deepEqual(await get(`aiCodes/${id}`), { micro: 440_000, max: 2, used: 2 }); // uid 를 적지 않음
  });
  test('같은 계정이 동시에 넣어도 한 번, 마지막 하나를 여럿이 넣어도 하나', async () => {
    const u = await user(), id = await make({ max: 5 });
    const rs = await Promise.all([1, 2, 3].map(() => redeem(u, id)));
    assert.deepEqual(rs.map(r => r.status).sort(), [200, 409, 409]); assert.equal((await purse(u)).micro, 440_000); assert.equal((await get(`aiCodes/${id}`)).used, 1);
    const last = await make({ max: 1 }), all = await Promise.all((await Promise.all([1, 2, 3].map(user))).map(x => redeem(x, last)));
    assert.deepEqual(all.map(r => r.status).sort(), [200, 404, 404]);
  });
  test('쓰던 지갑에 더하면 눈금이 새로 정해지고, 떠안은 양은 채운 만큼만 지워짐', async () => {
    const u = await user();
    await fill(u, 60_000, { top: 900_000, short: 450_000 });
    assert.deepEqual((await redeem(u, await make())).json.wallet, { left: 500_000, top: 500_000, about: about(500_000) });
    assert.equal((await purse(u)).short, 10_000);
  });
  test('끝난 코드 · 없는 코드 · 잘못 만든 코드는 같은 오류, 끝나지 않은 코드는 됨', async () => {
    const at = ms => ({ until: Timestamp.fromMillis(Date.now() + ms) }), texts = new Set();
    for (const id of [await make(at(-1000)), 'NOSUCHC0DE99', await make({ micro: '1000' }), await make({ micro: 1.5 }), await make({ micro: C.CODE_MAX_MICRO + 1 }), await make({ max: 0 }), await make({ until: '2099-01-01' }), 'short', '']) {
      const u = await user(), r = await redeem(u, id); isError(r, 404, 'code_invalid'); texts.add(r.text); assert.equal(await purse(u), undefined);
    }
    assert.equal(texts.size, 1);
    assert.equal((await redeem(await user(), await make(at(60_000)))).status, 200);
    const u = await user(); for (const code of [undefined, 5, {}]) isError(await redeem(u, code), 400, 'invalid_request');
    isError(await call('/redeem', { method: 'POST', body: { code: 'x' } }), 401, 'unauthenticated');
  });
  test('적는 모양은 정리해서 비교: 소문자 · 빈칸 · - · 헷갈리는 글자', async () => {
    const id = await make({}, `TESTC0DE1${++seq}`);
    assert.equal((await redeem(await user(), ` ${id.toLowerCase().replace('c0de1', 'c-oDe l')} `)).status, 200);
    assert.equal(codeId('ab-cd ef gh OIL'), 'ABCDEFGH011'); assert.equal(codeId('가나다라마바사아'), ''); assert.equal(codeId('A/B/C/D/E/F'), '');
  });
  test('틀린 시도를 세어 막음(한꺼번에 보내도), 시간이 지나면 풀림, 이미 넣은 코드는 세지 않음', async () => {
    const u = await user(), id = await make(), mine = await make();
    await redeem(u, mine); for (let i = 0; i < 3; i++) isError(await redeem(u, mine), 409, 'code_used');
    const rs = await Promise.all(Array.from({ length: C.CODE_TRIES + 3 }, (_, i) => redeem(u, `WR0NGC0DE${i}`)));
    assert.equal(rs.filter(r => r.code === 'code_invalid').length, C.CODE_TRIES); assert.equal(rs.filter(r => r.code === 'code_locked').length, 3);
    isError(await redeem(u, id), 429, 'code_locked'); assert.equal((await purse(u)).micro, 440_000);
    const doc = await get(`aiUsers/${u.uid}`); assert.ok(doc.expireAt instanceof Timestamp);
    await db.doc(`aiUsers/${u.uid}`).update({ 'codeTries.at': Date.now() - C.CODE_LOCK_MS - 1000 });
    assert.equal((await redeem(u, id)).status, 200);
  });
});

describe('18. 지갑 닫기', () => {
  const close = u => call('/wallet/close', { token: u.token, method: 'POST' });
  test('지갑이 사라지고 넣은 기록에 지울 때가 적힘, 남의 것은 그대로, 다시 불러도 같음', async () => {
    const [a, b] = [await user(), await user()], id = `TESTC0DE2${++seq}`;
    await db.doc(`aiCodes/${id}`).set({ micro: 1_000, max: 9 });
    for (const u of [a, b]) await call('/redeem', { token: u.token, method: 'POST', body: { code: id } });
    const t0 = Date.now(), r = await close(a);
    assert.equal(r.status, 200); assert.deepEqual(r.json, { wallet: NOWALLET }); assert.equal(await purse(a), undefined);
    const mine = await get(`aiLedger/code_${a.uid}_${id}`), gone = mine.expireAt.toMillis();
    assert.ok(gone >= t0 + C.KEEP_MS && gone <= Date.now() + C.KEEP_MS);
    assert.equal((await get(`aiLedger/code_${b.uid}_${id}`)).expireAt, undefined); assert.equal((await purse(b)).micro, 1_000);
    assert.equal((await close(a)).status, 200); assert.equal((await get(`aiLedger/code_${a.uid}_${id}`)).expireAt.toMillis(), gone);
    isError(await call('/redeem', { token: a.token, method: 'POST', body: { code: id } }), 409, 'code_used'); // 닫고 다시 넣기로 불릴 수 없음
    isError(await smart(a, '_hub'), 402, 'wallet_empty');
    isError(await call('/wallet/close', { method: 'POST' }), 401, 'unauthenticated'); isError(await call('/wallet/close', { token: a.token }), 405, 'method_not_allowed');
  });
  test('답을 받는 중에 닫으면 지갑이 되살아나지 않고 그 원가는 떠안은 것으로', async () => {
    const u = await user(), turn = newTurn(), n = up.requests.length;
    await fill(u, 50_000); up.next({ wait: 1500 });
    const p = smart(u, '_hub', { turn });
    for (let i = 0; i < 80 && up.requests.length === n; i++) await sleep(25);
    await close(u); assert.equal((await p).status, 200);
    assert.equal(await purse(u), undefined); assert.deepEqual((await usageOf(turn)).map(r => [r.walletMicro, r.short]), [[0, SMART_OK]]);
    isError(await smart(u, '_hub', { turn }), 402, 'wallet_stopped');
  });
});

describe('19. 지갑이 생긴 뒤의 /status 와 글 내용', () => {
  test('/status 는 지갑을 보여 주기만 하고 아무 문서도 바꾸지 않음', async () => {
    const u = await user(), gid = await group(u);
    await fill(u, 90_000, { top: 100_000, holds: { x: { micro: 5, at: 0 } } });
    const was = await db.doc(`aiWallets/${u.uid}`).get();
    assert.deepEqual((await status(u, gid)).json, { left: FREE, limit: FREE, tier: 'basic', paused: false, wallet: { left: 90_000, top: 100_000, about: about(90_000) } });
    assert.ok((await db.doc(`aiWallets/${u.uid}`).get()).updateTime.isEqual(was.updateTime)); assert.equal(await get(`aiUsers/${u.uid}`), undefined);
  });
  test('어느 문서에도 글 내용이 없음', async () => {
    for (const c of AI_COLS) assert.ok(!/PRIVATE|UFJJ/.test(JSON.stringify((await db.collection(c).get()).docs.map(d => [d.id, d.data()]))), c);
  });
});

// 에뮬레이터는 TTL 을 돌리지 않아서 지워지는 것은 볼 수 없다. 칸의 값과 정책 파일만 본다
describe('12. 보관 기간 (expireAt)', () => {
  const isIn = (doc, ms, from, to = Date.now()) => { // 요청을 받은 때 + ms
    assert.ok(doc.expireAt instanceof Timestamp);
    const t = doc.expireAt.toMillis() - ms;
    assert.ok(t >= from && t <= to, `${new Date(t).toISOString()} 이 요청 시각이 아님`);
  };
  test('6개월을 넘지 않는 기간, 질문은 이어지는 시간보다 길게', () => {
    assert.ok(C.KEEP_MS <= 180 * 86_400_000 && C.KEEP_MS >= 170 * 86_400_000);
    assert.ok(C.KEEP_TURN_MS > C.TURN_MS && C.KEEP_TURN_MS <= C.KEEP_MS);
  });
  test('처음 쓸 때 네 컬렉션 모두, 멤버가 써서 만들어진 주인의 문서까지', async () => {
    const [a, b] = [await user(), await user()], gid = await group(a, [b]), turn = newTurn(), t0 = Date.now();
    assert.equal((await chat(b, gid, { turn })).status, 200);
    const [row] = await usageOf(turn);
    for (const d of [row, await get(`aiGroups/${gid}`), await get(`aiUsers/${b.uid}`), await get(`aiUsers/${a.uid}`)]) isIn(d, C.KEEP_MS, t0);
    isIn(await get(`aiTurns/${turn}`), C.KEEP_TURN_MS, t0);
    const m = await get(`aiMonths/${month()}`);
    assert.deepEqual(Object.keys(m).sort(), ['cacheRead', 'cacheWrite', 'costMicro', 'input', 'openMicro', 'output', 'requests', 'short', 'walletMicro']); // 사람도 모임도 없음
  });
  test('다시 쓰면 그때부터 다시 세고, 칸이 없던 예전 문서도 채워짐', async () => {
    const u = await user(), gid = await group(u), turn = newTurn(), docs = [`aiGroups/${gid}`, `aiUsers/${u.uid}`];
    await chat(u, gid, { turn });
    const old = Timestamp.fromMillis(Date.now() + 86_400_000);
    await Promise.all([db.doc(docs[0]).update({ expireAt: old }), db.doc(docs[1]).update({ expireAt: FieldValue.delete() })]);
    const t0 = Date.now();
    await chat(u, gid);
    for (const p of docs) isIn(await get(p), C.KEEP_MS, t0);
    await db.doc(docs[1]).update({ expireAt: old });
    const t1 = Date.now();
    await chat(u, '_hub');
    isIn(await get(docs[1]), C.KEEP_MS, t1);
    await status(u, gid); // 보기만 한 것은 쓴 것이 아님
    assert.ok((await get(docs[0])).expireAt.toMillis() < t1 + C.KEEP_MS);
  });
  test('무료 분량을 못 받은 모임 · 돌려준 질문의 기록에도 있음', async () => {
    const u = await user(), turn = newTurn(), t0 = Date.now();
    for (let i = 0; i < GROUPS; i++) await chat(u, await group(u));
    const extra = await group(u);
    isError(await chat(u, extra), 402, 'free_exhausted');
    isIn(await get(`aiGroups/${extra}`), C.KEEP_MS, t0);
    up.next('fail500');
    assert.equal((await chat(u, '_hub', { turn })).status, 502);
    isIn((await usageOf(turn))[0], C.KEEP_MS, t0); isIn(await get(`aiUsers/${u.uid}`), C.KEEP_MS, t0);
    assert.equal(await get(`aiTurns/${turn}`), undefined);
  });
  test('주인이 바뀐 모임은 다음에 쓸 때 예전 주인의 uid 가 사라짐', async () => {
    const [a, b] = [await user(), await user()], gid = await group(a, [b]);
    await chat(a, gid);
    assert.equal((await get(`aiGroups/${gid}`)).owner, a.uid);
    await db.doc(`groups/${gid}`).update({ owner: b.uid, memberUids: [b.uid] });
    assert.equal(quotaOf(await chat(b, gid)).left, FREE - 2);
    assert.ok(!JSON.stringify(await get(`aiGroups/${gid}`)).includes(a.uid));
  });
  test('이 테스트가 만든 모든 문서: uid 가 있을 수 있는 컬렉션은 빠짐없이 expireAt, 정책 파일도 같은 컬렉션', async () => {
    const policy = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8')).fieldOverrides.filter(f => f.ttl);
    assert.deepEqual(policy.map(f => f.collectionGroup).sort(), ['aiGroups', 'aiLedger', 'aiTurns', 'aiUsage', 'aiUsers']);
    for (const f of policy) assert.deepEqual([f.fieldPath, f.indexes], ['expireAt', []]);
    await chat(await user(), '_hub'); // 테스트마다 지우는 aiMonths 도 있게
    const all = (await db.listCollections()).map(c => c.id).filter(n => n.startsWith('ai'));
    assert.deepEqual(all.sort(), [...AI_COLS].sort()); // 새 컬렉션이 생기면 여기서 걸림
    // 정책이 없는 셋: aiMonths · aiCodes 에는 uid 가 없고, aiWallets 는 산 잔액이라 탈퇴 때 지운다(18)
    assert.deepEqual(all.filter(n => !policy.some(f => f.collectionGroup === n)).sort(), ['aiCodes', 'aiMonths', 'aiWallets']);
    const people = JSON.stringify((await Promise.all(['aiMonths', 'aiCodes'].map(c => db.collection(c).get()))).flatMap(x => x.docs.map(d => [d.id, d.data()])));
    assert.ok(everyone.length > 30 && everyone.every(id => !people.includes(id)));
    for (const d of (await db.collection('aiWallets').get()).docs) assert.equal(d.get('expireAt'), undefined);
    for (const { collectionGroup } of policy.filter(f => f.collectionGroup !== 'aiLedger')) { // 살아 있는 계정의 넣은 기록에는 없음(18)
      const docs = (await db.collection(collectionGroup).get()).docs;
      assert.ok(docs.length > 10);
      for (const d of docs) { const e = d.get('expireAt'); assert.ok(e instanceof Timestamp && e.toMillis() <= Date.now() + C.KEEP_MS, d.ref.path); }
    }
  });
});

describe('10. 키와 글 내용이 새지 않음', () => {
  test('지금까지의 모든 응답과 에뮬레이터 로그', async () => {
    assert.ok(up.requests.filter(r => r.mode.startsWith('fail') || r.mode.endsWith('error')).length >= 5); // 키를 되돌려 준 오류가 실제로 있었음
    assert.ok(seen.length > 300);
    assert.equal(seen.filter(t => t.includes(KEY)).length, 0); assert.equal(seen.filter(t => t.includes('PRIVATE_')).length, 0);
    assert.equal(seen.filter(t => /claude|haiku|sonnet/i.test(t)).length, 0); // 모델 이름도
    await sleep(500);
    const log = readFileSync(LOG, 'utf8');
    assert.match(log, /chat not finished/); // 함수의 로그가 이 파일에 들어오고 있음
    assert.ok(!log.includes(KEY)); assert.ok(!log.includes('PRIVATE_')); assert.ok(!log.includes('TESTC0DE'));
  });
});
