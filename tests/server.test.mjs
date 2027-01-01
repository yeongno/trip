// AI 서버(functions/) 테스트. 실행은 npm --prefix tests run server (server.run.mjs 가 에뮬레이터와 환경 변수를 준비)
// 요청은 모두 Functions 에뮬레이터의 진짜 함수 주소로. 클라이언트 끊김만은 에뮬레이터의 중계가 끊김을 함수에 전하지 않아서 같은 처리 함수를 이 안의 서버에 붙여 본다.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { USAGE, OK_STREAM, mockRecipe, startRecipeSite, startUpstream } from './server-mock.mjs';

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

let up, cook, db, seq = 0;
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

const AI_COLS = ['aiUsage', 'aiTurns', 'aiGroups', 'aiUsers', 'aiMonths', 'aiWallets', 'aiGroupWallets', 'aiLedger', 'aiCodes'];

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
const NOGROUP = { groupWallet: NOWALLET, give: { min: C.GIVE_MIN_MICRO, max: 0, left: C.GIVES_PER_DAY } }; // 모임에서만 오는 /status 의 칸 (아무도 보태지 않았고 나도 보탤 것이 없음)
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
  cook = await startRecipeSite(8792);
});
after(async () => { await up.close(); await cook.close(); });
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
    const q = (left, give) => `event: quota\ndata: ${JSON.stringify({ left, limit: FREE, tier: 'basic', pay: 'free', wallet: NOWALLET, groupWallet: NOWALLET, give })}\n\n`; // give 는 끝의 quota 에만
    assert.equal(r.text, q(FREE - 1) + OK_STREAM.replace('claude-haiku-5-5', 'basic') + q(FREE - 1, NOGROUP.give)); // 모델 이름만 등급 이름으로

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
    assert.deepEqual((await status(b, gid)).json, { left: 0, limit: FREE, tier: 'basic', paused: false, wallet: NOWALLET, ...NOGROUP });
  });
  test('주인이 한 달에 받을 수 있는 모임 수를 넘은 모임은 0, 다른 주인의 모임은 그대로', async () => {
    const [a, b] = [await user(), await user()], gs = [], extra = await group(a, [b]), other = await group(b, [a]);
    for (let i = 0; i < GROUPS; i++) { gs.push(await group(a, [b])); assert.equal((await chat(i % 2 ? a : b, gs[i])).status, 200); } // 누가 묻든 주인 몫
    assert.deepEqual((await status(b, extra)).json, { left: 0, limit: 0, tier: 'basic', paused: false, wallet: NOWALLET, ...NOGROUP });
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
    assert.deepEqual((await status(u, gid)).json, { left: FREE - 1, limit: FREE, tier: 'basic', paused: true, wallet: NOWALLET, ...NOGROUP });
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
    assert.deepEqual((await status(u, gid)).json, { left: FREE, limit: FREE, tier: 'basic', paused: false, wallet: NOWALLET, ...NOGROUP });
    assert.equal((await db.doc(`aiGroups/${gid}`).get()).exists, false);
    await chat(u, gid);
    assert.deepEqual((await status(u, gid)).json, { left: FREE - 1, limit: FREE, tier: 'basic', paused: false, wallet: NOWALLET, ...NOGROUP });
    assert.deepEqual((await status(u, '_hub')).json, { left: HUB, limit: HUB, tier: 'basic', paused: false, wallet: NOWALLET, give: NOGROUP.give });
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
  test('떠안는 돈의 달 상한이 차면 지갑은 잔액으로 다 덮이는 요청만: 모자라면 402 wallet_low · 429 wallet_busy, 무료 길은 budget_paused', async () => {
    const [u, poor] = [await user(), await user()], ref = db.doc(`aiMonths/${month()}`), full = { costMicro: C.MONTHLY_BUDGET_MICRO_USD }, { need: most } = worst(ask());
    const little = mostMicro('basic', readChat({ group: 'g', turn: 'turn-12345', request: ask() })), other = { x: { micro: 100, at: Date.now() } }; // 기본 등급의 최대량
    await fill(u, most - 1); assert.equal((await smart(u, '_hub')).status, 200); // 상한이 차기 전에는 모자라도 됨
    await ref.set(full); const n = up.requests.length;
    await fill(u, most - 1); isError(await smart(u, '_hub'), 402, 'wallet_low');
    await fill(u, most + 10, { short: 11 }); isError(await smart(u, '_hub'), 402, 'wallet_low'); // 이미 떠안은 양도 덮어야
    await fill(u, most + 99, { holds: other }); isError(await smart(u, '_hub'), 429, 'wallet_busy');
    await fill(u, little - 1); isError(await chat(u, '_hub'), 402, 'wallet_low'); isError(await chat(poor, '_hub'), 503, 'budget_paused');
    assert.equal(up.requests.length, n); assert.deepEqual(await purse(u).then(w => [w.micro, w.short, w.holds]), [little - 1, 0, {}]);
    await fill(u, little); assert.equal(quotaOf(await chat(u, '_hub')).pay, 'wallet');
    await fill(u, most + 10, { short: 10 }); assert.equal((await smart(u, '_hub')).status, 200);
    await fill(u, most + 100, { holds: other }); assert.equal((await smart(u, '_hub')).status, 200);
    assert.equal((await ref.get()).get('short'), 0); // 새로 떠안은 것이 없음
  });
  test('달 상한이 찬 동안: 모임 지갑도 같은 여유로 보고 모자라면 내 지갑으로, 상한 전에 시작한 질문의 이어지는 요청도 같음', async () => {
    const [u, poor] = [await user(), await user()], gid = await group(u, [poor]), ref = db.doc(`aiMonths/${month()}`), full = { costMicro: C.MONTHLY_BUDGET_MICRO_USD }, { need: most } = worst(ask()), turn = newTurn(), mine = newTurn();
    await fillGroup(gid, SMART_OK + 1_000); assert.equal(quotaOf(await smart(poor, gid, { turn })).pay, 'group');
    await fill(u, SMART_OK + 1_000); assert.equal(quotaOf(await smart(u, '_hub', { turn: mine })).pay, 'wallet');
    await ref.set(full);
    isError(await smart(poor, gid, { turn }), 402, 'wallet_stopped'); isError(await smart(u, '_hub', { turn: mine }), 402, 'wallet_stopped');
    isError(await smart(poor, gid), 402, 'wallet_low'); isError(await smart(u, gid), 402, 'wallet_low'); // 두 지갑 모두 모자람
    await fill(u, most); assert.equal(quotaOf(await smart(u, gid)).pay, 'wallet'); assert.deepEqual(await pool(gid).then(w => [w.micro, w.holds]), [1_000, {}]);
    await fillGroup(gid, most); assert.equal(quotaOf(await smart(poor, gid)).pay, 'group'); assert.equal((await ref.get()).get('short'), 0);
    await ref.set({ costMicro: full.costMicro - 1 }); await fillGroup(gid, 1); assert.equal(quotaOf(await smart(poor, gid)).pay, 'group'); // 1 이라도 남았으면 평소대로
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
    assert.deepEqual((await status(u, gid)).json, { left: FREE, limit: FREE, tier: 'basic', paused: false, wallet: { left: 90_000, top: 100_000, about: about(90_000) }, ...NOGROUP, give: { ...NOGROUP.give, max: 90_000 } });
    assert.ok((await db.doc(`aiWallets/${u.uid}`).get()).updateTime.isEqual(was.updateTime)); assert.equal(await get(`aiUsers/${u.uid}`), undefined);
  });
  test('어느 문서에도 글 내용이 없음', async () => {
    for (const c of AI_COLS) assert.ok(!/PRIVATE|UFJJ/.test(JSON.stringify((await db.collection(c).get()).docs.map(d => [d.id, d.data()]))), c);
  });
});

/* ── 모임 지갑 ── */
const fillGroup = (gid, micro, extra = {}) => db.doc(`aiGroupWallets/${gid}`).set({ micro, top: micro, short: 0, holds: {}, pot: `pot-${gid}`, given: micro, ...extra });
const pool = gid => get(`aiGroupWallets/${gid}`);
const give = (u, gid, micro, key = newTurn()) => call('/group/give', { token: u.token, method: 'POST', body: { group: gid, micro, key } });
const view = (left, top = left) => ({ left, top, about: about(left) });
const MIN = C.GIVE_MIN_MICRO;

describe('20. 모임 지갑으로 내기', () => {
  test('무료 → 모임 지갑 → 내 지갑, SMART 는 모임 지갑 → 내 지갑, _hub 는 내 지갑만', async () => {
    const [a, b] = [await user(), await user()], gid = await group(a, [b], { viewers: [b.uid] });
    await fill(b, 100_000); await fillGroup(gid, SMART_OK + 1);
    for (let i = 0; i < FREE; i++) assert.equal(quotaOf(await chat(b, gid)).pay, 'free');
    const turn = newTurn(), r = await smart(b, gid, { turn }), q = quotaOf(r), e = endOf(r); // 보기 전용도 모임 지갑을 씀
    assert.deepEqual([q.pay, q.groupWallet, q.wallet.left], ['group', view(SMART_OK + 1), 100_000]);
    assert.deepEqual([e.pay, e.groupWallet, e.wallet.left], ['group', view(1, SMART_OK + 1), 100_000]);
    assert.deepEqual((await usageOf(turn)).map(x => [x.pay, x.costMicro, x.walletMicro, x.short]), [['group', SMART_OK, SMART_OK, 0]]); assert.equal((await get(`aiTurns/${turn}`)).pay, 'group');
    const last = newTurn();
    assert.equal(quotaOf(await chat(b, gid, { turn: last })).pay, 'group'); // 남은 1 로도 시작하고 0 에서 멈춤
    assert.deepEqual((await usageOf(last)).map(x => [x.walletMicro, x.short]), [[1, BASIC_OK - 1]]);
    assert.deepEqual(await pool(gid).then(w => [w.micro, w.short, w.holds]), [0, BASIC_OK - 1, {}]); assert.equal((await purse(b)).micro, 100_000);
    assert.equal(quotaOf(await chat(b, gid, { turn: last })).pay, 'group'); // 시작한 질문은 모임이 비어도 끝까지 같은 길
    assert.equal((await purse(b)).micro, 100_000);
    assert.equal(quotaOf(await chat(b, gid)).pay, 'wallet'); assert.equal(quotaOf(await smart(b, gid)).pay, 'wallet'); // 새 질문은 내 지갑
    assert.equal((await purse(b)).micro, 100_000 - BASIC_OK - SMART_OK);
    isError(await smart(a, gid), 402, 'wallet_empty'); isError(await chat(a, gid), 402, 'free_exhausted');
    assert.equal((await get(`aiUsers/${b.uid}`)).dayWallet, 4); // 어느 지갑이든 함께 셈

    await fillGroup(gid, 50_000);
    const hub = quotaOf(await smart(b, '_hub')); // 모임 밖에서는 모임 지갑을 쓰지도 보여 주지도 않음
    assert.equal(hub.pay, 'wallet'); assert.ok(!('groupWallet' in hub)); assert.equal((await pool(gid)).micro, 50_000);
    isError(await smart(a, '_hub'), 402, 'wallet_empty');
    isError(await smart(a, await group(a)), 402, 'wallet_empty'); // 다른 모임의 지갑도 아님
  });
  test('/status: 모임에서는 모임 지갑과 옮길 수 있는 양, _hub 에는 모임 지갑만 없음. 보기만 해서는 아무것도 바뀌지 않음', async () => {
    const [a, b, out] = [await user(), await user(), await user()], gid = await group(a, [b]);
    await fill(b, 80_000, { holds: { x: { micro: 30_000, at: Date.now() } } }); await fillGroup(gid, 200_000, { top: 440_000 });
    const was = await db.doc(`aiGroupWallets/${gid}`).get();
    assert.deepEqual((await status(b, gid)).json, { left: FREE, limit: FREE, tier: 'basic', paused: false, wallet: view(80_000), groupWallet: view(200_000, 440_000), give: { min: MIN, max: 50_000, left: C.GIVES_PER_DAY } });
    assert.deepEqual((await status(a, gid)).json.groupWallet, view(200_000, 440_000));
    const hub = (await status(b, '_hub')).json;
    assert.deepEqual(Object.keys(hub).sort(), ['give', 'left', 'limit', 'paused', 'tier', 'wallet']); assert.deepEqual(hub.give, { min: MIN, max: 50_000, left: C.GIVES_PER_DAY });
    isError(await status(out, gid), 403, 'not_member'); isError(await smart(out, gid), 403, 'not_member');
    assert.ok((await db.doc(`aiGroupWallets/${gid}`).get()).updateTime.isEqual(was.updateTime));
  });
  test('답 시작 전 실패 · 끊긴 답: 개인 지갑과 같은 차감, 진행 중 표시가 남지 않음', async () => {
    const u = await user(), gid = await group(u), a = newTurn(), b = newTurn();
    await fillGroup(gid, 50_000); up.next('fail500');
    isError(await smart(u, gid, { turn: a }), 502, 'upstream_error');
    assert.deepEqual(await pool(gid).then(w => [w.micro, w.short, w.holds]), [50_000, 0, {}]); assert.equal(await get(`aiTurns/${a}`), undefined); assert.equal((await get(`aiUsers/${u.uid}`)).dayWallet, 0);
    up.next('cut'); await smart(u, gid, { turn: b });
    const [row] = await usageOf(b), cost = Math.round(642 + 4 * 10 + 5120 + 102.4), w = await pool(gid);
    assert.deepEqual([row.pay, row.walletMicro, w.micro, w.holds], ['group', cost, 50_000 - cost, {}]); assert.ok(w.short > 0 && w.short === (await get(`aiMonths/${month()}`)).openMicro);
  });
  test('하루 수와 달 상한은 모임 지갑에도, 모임 지갑에서 받은 원가는 무료 예산에 세지 않음', async () => {
    const [u, v] = [await user(), await user()], gid = await group(u, [v]), other = await group(v), ref = db.doc(`aiUsers/${u.uid}`), day = kstDay(Date.now()), m = db.doc(`aiMonths/${month()}`), B = C.MONTHLY_BUDGET_MICRO_USD, W = C.MONTHLY_WALLET_MICRO_USD;
    await fillGroup(gid, 100_000); await ref.set({ day, dayTurns: DAILY, dayWallet: C.DAILY_WALLET_TURNS_PER_USER });
    isError(await smart(u, gid), 429, 'daily_cap'); isError(await chat(u, gid), 429, 'daily_cap'); assert.equal((await smart(v, gid)).status, 200); // 사람마다
    await ref.set({ day, dayTurns: DAILY, dayWallet: 0 }); assert.equal(quotaOf(await chat(u, gid)).pay, 'group'); // 무료 하루 수를 넘으면 모임 지갑으로
    const now = await get(`aiMonths/${month()}`); assert.deepEqual([now.costMicro, now.walletMicro, now.short], [SMART_OK + BASIC_OK, SMART_OK + BASIC_OK, 0]);
    await m.set({ costMicro: B - 1 + SMART_OK, walletMicro: SMART_OK }); await smart(v, gid);
    assert.equal((await status(v, gid)).json.paused, false); assert.equal(quotaOf(await chat(v, other)).pay, 'free');
    assert.equal((await status(v, gid)).json.paused, true); assert.equal(quotaOf(await chat(v, gid)).pay, 'group'); // 무료 예산이 끝나도 모임 지갑은 됨
    isError(await chat(v, other), 503, 'budget_paused');
    await m.set({ costMicro: W, walletMicro: W }); isError(await smart(v, gid), 503, 'budget_paused');
  });
  test('모임 지갑이 바쁘면 429, 모임에 남은 잔액보다 큰 질문은 내 지갑으로(내 잔액이 없으면 402 wallet_low)', async () => {
    const [u, poor] = [await user(), await user()], gid = await group(u, [poor]), request = ask('a'.repeat(400_000));
    await fill(u, 2_000_000); await fillGroup(gid, 1_000, { holds: { x: { micro: MAXS, at: Date.now() } } });
    isError(await smart(u, gid), 429, 'wallet_busy'); assert.equal((await purse(u)).micro, 2_000_000);
    await fillGroup(gid, 1_000);
    isError(await smart(poor, gid, { request }), 402, 'wallet_low');
    const r = await smart(u, gid, { request }); assert.equal(quotaOf(r).pay, 'wallet'); assert.deepEqual(await pool(gid).then(w => [w.micro, w.holds]), [1_000, {}]); assert.equal((await purse(u)).micro, 2_000_000 - SMART_OK);
  });
  test('여러 멤버가 모임 잔액 1 로 한꺼번에 시작해 모두 최대로 쓰고 끝까지 이어 가도 WALLET_SHORT_MAX 를 넘지 않음', async () => {
    const people = await Promise.all([1, 2, 3, 4].map(user)), gid = await group(people[0], people.slice(1)), w = worst(ask()), room = Math.floor((MAXS + 1) / w.need);
    const turns = Array.from({ length: room + 8 }, newTurn), who = i => people[i % people.length];
    await fillGroup(gid, 1);
    let open, no = 0;
    const gate = new Promise(r => { open = r; }), late = setTimeout(open, 30_000);
    up.next(...turns.map(() => ({ ...w, gate })));
    const rs = await Promise.all(turns.map((turn, i) => smart(who(i), gid, { turn }).then(r => { if (r.status !== 200 && ++no === turns.length - room) open(); return r; })));
    clearTimeout(late); up.drop();
    const ok = turns.map((turn, i) => ({ turn, u: who(i) })).filter((_, i) => rs[i].status === 200);
    for (const r of rs.filter(r => r.status !== 200)) isError(r, 429, 'wallet_busy');
    assert.equal(ok.length, room);
    let stopped = 0;
    for (let i = 0; i < 6 && stopped < ok.length; i++) {
      up.drop(); up.next(...ok.map(() => w));
      const more = await Promise.all(ok.map(({ turn, u }) => smart(u, gid, { turn })));
      stopped = more.filter(r => r.code === 'wallet_stopped').length;
      for (const r of more) assert.ok(r.status === 200 || ['wallet_busy', 'wallet_stopped'].includes(r.code), r.text);
    }
    const rows = (await Promise.all(turns.map(usageOf))).flat(), short = rows.reduce((s, r) => s + r.short, 0);
    assert.ok(rows.every(r => r.costMicro === w.need && r.pay === 'group'));
    assert.ok(short <= MAXS && short > MAXS - w.need, `${short} / ${MAXS}`);
    assert.equal(short, rows.length * w.need - 1); assert.equal((await get(`aiMonths/${month()}`)).short, short);
    assert.deepEqual(await pool(gid).then(p => [p.micro, p.short, p.holds]), [0, short, {}]);
    up.drop();
  });
});

describe('21. 모임 지갑에 보태기', () => {
  test('보기 전용 멤버도 보탬: 두 지갑 · 눈금 · 장부 · 하루 수, 모임 지갑 문서에는 uid 가 없음', async () => {
    const [a, v] = [await user(), await user()], gid = await group(a, [v], { viewers: [v.uid] }), key = newTurn(), t0 = Date.now();
    await fill(v, 440_000); await fill(a, 100_000);
    const r = await give(v, gid, 140_000, key);
    assert.equal(r.status, 200); assert.deepEqual(r.json, { wallet: view(300_000, 440_000), groupWallet: view(140_000), give: { min: MIN, max: 300_000, left: C.GIVES_PER_DAY - 1 } });
    assert.deepEqual((await give(a, gid, 100_000)).json.groupWallet, view(240_000)); assert.equal((await purse(a)).micro, 0);
    const { at, pot, ...rest } = await pool(gid);
    assert.ok(at instanceof Timestamp && pot.length > 20); assert.deepEqual(rest, { micro: 240_000, top: 240_000, short: 0, holds: {}, given: 240_000, cleared: 0 });
    const { at: _, ...row } = await get(`aiLedger/give_${v.uid}_${key}`);
    assert.deepEqual(row, { uid: v.uid, micro: 140_000, kind: 'give', ref: gid, after: 140_000, pot });
    const doc = await get(`aiUsers/${v.uid}`); assert.deepEqual(doc.gives, { day: kstDay(Date.now()), n: 1 }); assert.ok(doc.expireAt.toMillis() >= t0 + C.KEEP_MS);
    assert.equal(quotaOf(await smart(a, gid)).pay, 'group'); // 보탠 뒤 0 인 사람도 모임 지갑으로
    await db.doc(`groups/${gid}`).update({ memberUids: [a.uid], viewers: [] }); // 보탠 사람이 나가도 모임에 남음
    assert.equal((await status(a, gid)).json.groupWallet.left, 240_000 - SMART_OK); isError(await give(v, gid, MIN), 403, 'not_member');
  });
  test('같은 key 는 한꺼번에 와도 한 번만, 같은 key 에 다른 내용은 409', async () => {
    const u = await user(), gid = await group(u), g2 = await group(u), key = newTurn();
    await fill(u, 200_000);
    const rs = await Promise.all([1, 2, 3].map(() => give(u, gid, 50_000, key)));
    assert.deepEqual(rs.map(r => r.status), [200, 200, 200]);
    for (const r of [...rs, await give(u, gid, 50_000, key)]) assert.deepEqual([r.json.wallet.left, r.json.groupWallet.left, r.json.give.left], [150_000, 50_000, C.GIVES_PER_DAY - 1]);
    isError(await give(u, gid, 60_000, key), 409, 'give_conflict'); isError(await give(u, g2, 50_000, key), 409, 'give_conflict');
    assert.equal((await purse(u)).micro, 150_000); assert.equal((await pool(gid)).micro, 50_000); assert.equal(await pool(g2), undefined);
  });
  test('이미 된 보태기를 다시 보내면 그사이 나갔어도 200(모임 지갑은 빼고), 새 보태기와 다른 내용은 여전히 막힘', async () => {
    const [a, b] = [await user(), await user()], gid = await group(a, [b]), key = newTurn();
    await fill(b, 100_000); await give(b, gid, 40_000, key); await db.doc(`groups/${gid}`).update({ memberUids: [a.uid] });
    const r = await give(b, gid, 40_000, key);
    assert.equal(r.status, 200); assert.deepEqual(r.json, { wallet: view(60_000, 100_000), give: { min: MIN, max: 60_000, left: C.GIVES_PER_DAY - 1 } });
    isError(await give(b, gid, 50_000, key), 409, 'give_conflict'); isError(await give(b, gid, 40_000), 403, 'not_member');
    await db.doc(`groups/${gid}`).delete(); for (let i = 0; i < 200 && await pool(gid); i++) await sleep(50); // 지워져서 돌려받은 뒤에도 다시 옮기지 않음
    assert.deepEqual((await give(b, gid, 40_000, key)).json.wallet, view(100_000)); assert.equal((await purse(b)).micro, 100_000);
  });
  test('최소량 · 모자람 · 잡혀 있는 양 · 비멤버 · 틀린 모양', async () => {
    const [u, out] = [await user(), await user()], gid = await group(u);
    isError(await give(u, gid, MIN), 402, 'give_short'); // 지갑이 없는 사람
    await fill(u, 100_000); await fill(out, 100_000);
    isError(await give(u, gid, MIN - 1), 400, 'give_too_small'); isError(await give(u, gid, 100_001), 402, 'give_short');
    isError(await give(out, gid, MIN), 403, 'not_member'); isError(await give(u, 'no-such-group', MIN), 403, 'not_member');
    for (const micro of [0, -5, 1.5, '50000', null, 2 ** 60]) isError(await give(u, gid, micro), 400, 'invalid_request');
    for (const g of ['_hub', 'a/b', '', undefined]) isError(await give(u, g, MIN), 400, 'invalid_request');
    for (const key of ['short', 'has space 1', 5, null]) isError(await give(u, gid, MIN, key), 400, 'invalid_request');
    isError(await call('/group/give', { method: 'POST', body: { group: gid, micro: MIN, key: newTurn() } }), 401, 'unauthenticated'); isError(await call('/group/give', { token: u.token }), 405, 'method_not_allowed');
    await fill(u, 100_000, { holds: { live: { micro: 70_000, at: Date.now() } } });
    isError(await give(u, gid, 30_001), 429, 'wallet_busy'); assert.equal((await purse(u)).micro, 100_000); assert.equal(await pool(gid), undefined);
    assert.equal((await give(u, gid, 30_000)).status, 200); assert.deepEqual(await purse(u).then(w => [w.micro, Object.keys(w.holds)]), [70_000, ['live']]);
    assert.equal((await status(u, gid)).json.give.max, 0);
  });
  test('떠안은 양이 많은 지갑은 부등식이 지켜지는 만큼만 옮김', async () => {
    const u = await user(), gid = await group(u);
    await fill(u, 900_000, { short: MAXS + 600_000 }); assert.equal((await status(u, gid)).json.give.max, 300_000);
    isError(await give(u, gid, 300_001), 402, 'give_short'); assert.equal((await give(u, gid, 300_000)).json.give.max, 0);
    assert.deepEqual(await purse(u).then(w => [w.micro, w.short]), [600_000, MAXS + 600_000]);
  });
  test('하루 횟수, 날이 바뀌면 다시, 보태기만으로 질문 수가 바뀌지 않음', async () => {
    const u = await user(), gid = await group(u), ref = db.doc(`aiUsers/${u.uid}`), key = newTurn();
    await fill(u, 1_000_000); await chat(u, gid);
    const rs = await Promise.all(Array.from({ length: C.GIVES_PER_DAY + 2 }, (_, i) => give(u, gid, MIN, i ? undefined : key)));
    assert.equal(rs.filter(r => r.status === 200).length, C.GIVES_PER_DAY); for (const r of rs.filter(r => r.status !== 200)) isError(r, 429, 'give_daily_cap');
    assert.equal((await pool(gid)).micro, C.GIVES_PER_DAY * MIN); assert.equal((await purse(u)).micro, 1_000_000 - C.GIVES_PER_DAY * MIN);
    assert.equal((await status(u, gid)).json.give.left, 0); assert.equal((await ref.get()).get('dayTurns'), 1);
    await ref.update({ 'gives.day': '2000-01-01' }); assert.equal((await status(u, gid)).json.give.left, C.GIVES_PER_DAY); assert.equal((await give(u, gid, MIN)).status, 200);
  });
  test('보태면 모임이 떠안은 양은 보탠 만큼만 지워짐', async () => {
    const u = await user(), gid = await group(u);
    const seen = () => pool(gid).then(w => [w.micro, w.short, w.cleared, w.given, w.pot]);
    await fill(u, 100_000); await fillGroup(gid, 0, { short: 50_000, given: 300_000 }); await give(u, gid, 40_000);
    assert.deepEqual(await seen(), [40_000, 10_000, 40_000, 340_000, `pot-${gid}`]);
    const r = await give(u, gid, 30_000); // 지울 것이 보탠 양보다 적으면 있던 만큼만 쌓임
    assert.deepEqual(await seen(), [70_000, 0, 50_000, 370_000, `pot-${gid}`]);
    assert.deepEqual([r.json.groupWallet, (await status(u, gid)).json.groupWallet, endOf(await chat(u, gid)).groupWallet], Array(3).fill(view(70_000))); // 응답에는 내지 않음
    // 요청을 받을 때는 지운 양을 세지 않음: 떠안은 양이 상한까지 찬 모임도 보태면 다시 물을 수 있음
    await fill(u, 100_000); await fillGroup(gid, 0, { short: MAXS, cleared: MAXS });
    await give(u, gid, 100_000); assert.equal(quotaOf(await smart(u, gid)).pay, 'group'); assert.deepEqual(await pool(gid).then(w => [w.short, w.cleared]), [MAXS - 100_000, MAXS + 100_000]);
  });
});

describe('22. 모임이 지워지면 돌려주기', () => {
  const gone = async gid => { for (let i = 0; i < 200 && await pool(gid); i++) await sleep(50); assert.equal(await pool(gid), undefined, '트리거가 모임 지갑을 지우지 않음'); };
  const drop = async gid => { await db.doc(`groups/${gid}`).delete(); await gone(gid); };
  const again = async gid => { const { groupWalletBack } = await import('../functions/index.js'); await groupWalletBack.run({ params: { id: gid } }); };
  const back = u => db.collection('aiLedger').where('uid', '==', u.uid).get().then(s => s.docs.map(d => ({ id: d.id, ...d.data() })).filter(d => d.kind === 'back'));
  test('트리거의 선언: 운영 Firestore 와 같은 리전, 실패하면 다시', async () => {
    const { groupWalletBack } = await import('../functions/index.js'), e = groupWalletBack.__endpoint;
    assert.deepEqual([e.region, e.eventTrigger.eventType, e.eventTrigger.retry, e.eventTrigger.eventFilterPathPatterns.document], [[C.REGION], 'google.cloud.firestore.document.v1.deleted', true, 'groups/{id}']);
  });
  test('보탠 비율대로, 합은 남은 잔액 이하, 두 번 와도 한 번, 지갑을 닫은 사람은 건너뜀(그 몫은 아무에게도)', async () => {
    const [a, b, c, no] = await Promise.all([1, 2, 3, 4].map(user)), gid = await group(a, [b, c, no]);
    await fill(a, 300_000); await fill(b, 100_000); await fill(c, 100_000); await fill(no, 5_000);
    await give(a, gid, 100_000); await give(a, gid, 100_000); await give(b, gid, 70_001); await give(c, gid, 100_000);
    await smart(no, gid);
    const given = 370_001, left = given - SMART_OK, share = n => Math.floor(left * n / given);
    assert.equal((await pool(gid)).micro, left);
    await call('/wallet/close', { token: c.token, method: 'POST' });
    await db.doc(`groups/${gid}`).update({ owner: b.uid, memberUids: [b.uid] }); // 나간 사람(a)에게도 돌아감
    await drop(gid);
    assert.equal((await purse(a)).micro, 100_000 + share(200_000)); assert.equal((await purse(b)).micro, 29_999 + share(70_001));
    assert.equal(await purse(c), undefined); assert.equal((await purse(no)).micro, 5_000); // 닫힌 지갑은 되살아나지 않음
    assert.ok(share(200_000) + share(70_001) + share(100_000) <= left);
    const [row] = await back(a), { at, id, ...rest } = row;
    assert.deepEqual(rest, { uid: a.uid, micro: share(200_000), kind: 'back', ref: gid, after: 100_000 + share(200_000) }); assert.match(id, new RegExp(`^back_.+_${a.uid}$`));
    const was = [await purse(a), await purse(b)];
    await again(gid); await Promise.all([again(gid), again(gid)]);
    assert.deepEqual([await purse(a), await purse(b)], was); assert.equal((await back(a)).length, 1); assert.deepEqual(await back(c), []);
  });
  test('트리거가 한꺼번에 여러 번 와도 한 번, 탈퇴한 사람의 기록이 만료되어 사라진 뒤에도 남은 사람은 자기 몫만', async () => {
    const [a, b] = [await user(), await user()], gid = `gone-${++seq}-${Date.now()}`, pot = `pot-${gid}`; // 이미 지워진 모임 (에뮬레이터의 트리거는 오지 않음)
    await fill(a, 0); await fillGroup(gid, 90_000, { given: 120_000 });
    await db.doc(`aiLedger/give_${a.uid}_x`).set({ uid: a.uid, micro: 40_000, kind: 'give', ref: gid, pot }); // b 의 80,000 은 기록이 없음
    await Promise.all([again(gid), again(gid), again(gid)]);
    assert.equal((await purse(a)).micro, 30_000); assert.equal(await purse(b), undefined); assert.equal(await pool(gid), undefined);
  });
  test('같은 id 로 다시 생긴 모임에 새로 보탠 지갑은 늦게 온 트리거가 건드리지 않고, 예전 지갑에 보탠 기록과 섞이지 않음', async () => {
    const u = await user(), gid = await group(u), group_ = await get(`groups/${gid}`), made = async path => (await db.doc(path).get()).createTime;
    await fill(u, 200_000); await give(u, gid, 100_000); await drop(gid); assert.equal((await purse(u)).micro, 200_000);
    await db.doc(`groups/${gid}`).set(group_); await give(u, gid, 50_000);
    const [g, w] = [await made(`groups/${gid}`), await made(`aiGroupWallets/${gid}`)]; assert.ok(g instanceof Timestamp && w instanceof Timestamp && w > g); // 지갑은 늘 그 모임보다 뒤에
    await again(gid); await Promise.all([again(gid), again(gid)]); assert.equal((await pool(gid)).micro, 50_000);
    await db.doc(`groups/${gid}`).set({ ...group_, 이름: '새 이름' }); await give(u, gid, 30_000); // 고치고 더 보태도 처음 생긴 때는 그대로
    assert.ok(g.isEqual(await made(`groups/${gid}`)) && w.isEqual(await made(`aiGroupWallets/${gid}`)));
    await again(gid); assert.equal((await pool(gid)).micro, 80_000); assert.equal((await purse(u)).micro, 120_000);
    await drop(gid); assert.equal((await purse(u)).micro, 200_000); assert.equal((await back(u)).length, 2);
  });
  test('모임이 지워진 직후 남이 같은 id 로 다시 만들어도 예전 지갑은 보탠 사람들에게 돌아가고, 새 주인은 쓰지 못함', async () => {
    const [a, b, eve] = [await user(), await user(), await user()], gid = await group(a, [b]), mineOf = u => ({ 이름: '가로챔', owner: u.uid, memberUids: [u.uid] });
    await fill(a, 100_000); await fill(b, 60_000); await give(a, gid, 100_000); await give(b, gid, 60_000);
    await db.doc(`groups/${gid}`).delete(); await db.doc(`groups/${gid}`).set(mineOf(eve)); await gone(gid);
    assert.deepEqual([(await purse(a)).micro, (await purse(b)).micro], [100_000, 60_000]); isError(await smart(eve, gid), 402, 'wallet_empty');
    // 트리거가 늦은 경우: 예전 지갑이 남은 채로 새 모임이 생겼고, 그사이 새 주인이 예전 지갑에 보탬 (지운 일이 오지 않게 처음부터 모임 없이 만든다)
    const late = `late-${++seq}-${Date.now()}`, pot = `pot-${late}`;
    await fill(a, 0); await fill(eve, 50_000); await fillGroup(late, 100_000); await db.doc(`aiLedger/give_${a.uid}_late`).set({ uid: a.uid, micro: 100_000, kind: 'give', ref: late, pot });
    await db.doc(`groups/${late}`).set(mineOf(eve)); assert.equal((await give(eve, late, 50_000)).status, 200); assert.equal((await pool(late)).pot, pot);
    await Promise.all([again(late), again(late)]);
    assert.equal(await pool(late), undefined); assert.deepEqual([(await purse(a)).micro, (await purse(eve)).micro], [100_000, 50_000]);
    await give(eve, late, 50_000); await again(late); assert.equal((await pool(late)).micro, 50_000); // 그 뒤에 새로 보탠 지갑은 새 모임의 것
  });
  test('상한을 넘게 떠안은 모임을 지우면 넘은 만큼 덜 돌아감 (모임을 지워 떠안은 양을 털어 내지 못함), 상한까지는 모두', async () => {
    for (const [short, live, want] of [[MAXS, 0, 900_000], [MAXS, 50_000, 850_000], [MAXS + 600_000, 0, 300_000], [MAXS + 600_000, 50_000, 250_000], [MAXS + 900_000, 0, 0]]) {
      const u = await user(), gid = await group(u);
      await fill(u, 900_000); await give(u, gid, 900_000);
      await db.doc(`aiGroupWallets/${gid}`).update({ short, holds: live ? { live: { micro: live, at: Date.now() } } : {} });
      await drop(gid); assert.deepEqual(await purse(u).then(w => [w.micro, w.short]), [want, 0], `${short} ${live}`);
    }
    // 끝을 못 적은 표시도 떠안은 양으로
    const u = await user(), gid = await group(u); await fill(u, 900_000); await give(u, gid, 900_000);
    await db.doc(`aiGroupWallets/${gid}`).update({ short: MAXS, holds: { dead: { micro: 200_000, at: Date.now() - C.HOLD_MS - 1000 } } });
    await drop(gid); assert.equal((await purse(u)).micro, 700_000);
  });
  /** 끊긴 질문이 떠안은 양을 늘린 셈으로. 부등식(short - 잔액 <= 상한)을 넘는 상태는 실제로 생기지 않으니 만들지 않는다 */
  const absorb = async (gid, n) => { const w = await pool(gid); assert.ok(w.short + n - w.micro <= MAXS); await db.doc(`aiGroupWallets/${gid}`).update({ short: w.short + n }); };
  test('지우기 직전에 더 보태도 떠안은 양은 털어 내지 못함: 보태기로 지운 양까지 세고, 돌려받은 돈으로 되풀이하면 상한을 넘은 만큼 돈이 줄어듦', async () => {
    const u = await user(), g1 = await group(u); let took = 0;
    await fill(u, 3_000_000); await give(u, g1, 1_000_000);
    await absorb(g1, 1_400_000); await give(u, g1, 1_000_000); assert.deepEqual(await pool(g1).then(w => [w.micro, w.short, w.cleared]), [2_000_000, 400_000, 1_000_000]);
    assert.equal(quotaOf(await smart(u, g1)).pay, 'group'); // 질문을 받고 빼는 것은 cleared 를 건드리지 않음
    await absorb(g1, 1_500_000); await give(u, g1, 1_000_000); assert.deepEqual(await pool(g1).then(w => [w.micro, w.short, w.cleared]), [3_000_000 - SMART_OK, 900_000, 2_000_000]);
    took += 1_400_000 + 1_500_000;
    await drop(g1); const one = 3_000_000 - SMART_OK + MAXS - took; assert.deepEqual(await purse(u).then(w => [w.micro, w.short]), [one, 0]);
    // 돌려받은 돈으로 새 모임에서 한 번 더: 새 지갑은 0 에서 다시 센다
    const g2 = await group(u), half = Math.floor(one / 2); await give(u, g2, half); assert.equal((await pool(g2)).cleared, 0);
    await absorb(g2, half + 400_000); await give(u, g2, one - half); took += half + 400_000;
    assert.equal((await purse(u)).micro, 0); await drop(g2);
    const two = one + MAXS - (half + 400_000), left = (await purse(u)).micro; assert.equal(left, two);
    assert.equal(took - (3_000_000 - SMART_OK - left), 2 * MAXS); // 떠안은 양에서 그 사람이 잃은 돈을 빼면 지갑마다 상한 하나씩뿐
  });
  test('보통의 모임은 여러 번 나눠 보태도 모두 돌아감: 지운 양까지 합쳐 상한까지는 전액, 그 위는 넘은 만큼만, 잡힌 양과 끝을 못 적은 표시도 함께', async () => {
    const dead = { micro: 60_000, at: Date.now() - C.HOLD_MS - 1000 };
    for (const [more, holds, want] of [[0, {}, 900_000], [MAXS - 300_000, {}, 900_000], [MAXS - 299_999, {}, 899_999], [MAXS - 300_000, { live: { micro: 50_000, at: Date.now() } }, 850_000], [MAXS - 300_000, { dead }, 840_000]]) {
      const u = await user(), gid = await group(u); await fill(u, 900_000);
      await give(u, gid, 500_000); await absorb(gid, 300_000); await give(u, gid, 400_000); await absorb(gid, more);
      if (Object.keys(holds).length) await db.doc(`aiGroupWallets/${gid}`).update({ holds });
      await drop(gid); assert.deepEqual(await purse(u).then(w => [w.micro, w.short]), [want, 0], `${more} ${Object.keys(holds)}`);
    }
  });
  test('같은 id 로 다시 생긴 모임에서 새 주인이 예전 지갑에 보태 떠안은 양을 지워도 함께 세고, 새로 생긴 지갑은 0 부터', async () => {
    const [a, eve] = [await user(), await user()], gid = `late-${++seq}-${Date.now()}`, pot = `pot-${gid}`;
    await fill(a, 0); await fill(eve, 100_000); await fillGroup(gid, 100_000, { short: MAXS + 60_000 }); await db.doc(`aiLedger/give_${a.uid}_late2`).set({ uid: a.uid, micro: 100_000, kind: 'give', ref: gid, pot });
    await db.doc(`groups/${gid}`).set({ 이름: '다시', owner: eve.uid, memberUids: [eve.uid] }); await give(eve, gid, 50_000);
    assert.deepEqual(await pool(gid).then(w => [w.micro, w.short, w.cleared]), [150_000, MAXS + 10_000, 50_000]);
    await Promise.all([again(gid), again(gid)]); // 150,000 에서 상한을 넘은 60,000 을 뺀 90,000 을 2 : 1 로
    assert.equal(await pool(gid), undefined); assert.deepEqual([(await purse(a)).micro, (await purse(eve)).micro], [60_000, 80_000]);
    await give(eve, gid, 50_000); assert.deepEqual(await pool(gid).then(w => [w.micro, w.short, w.cleared]), [50_000, 0, 0]);
  });
  test('돌려받은 돈으로는 떠안은 양이 지워지지 않고, 진행 중인 요청이 잡은 양은 돌아가지 않음', async () => {
    const u = await user(), gid = await group(u), dead = { micro: 9_000, at: Date.now() - C.HOLD_MS - 1000 };
    await fill(u, 100_000, { short: 300_000 }); await give(u, gid, 100_000);
    await db.doc(`aiGroupWallets/${gid}`).update({ holds: { live: { micro: 30_000, at: Date.now() }, dead } });
    await drop(gid);
    assert.deepEqual(await purse(u).then(w => [w.micro, w.top, w.short]), [70_000, 70_000, 300_000]);
    assert.equal((await get(`aiMonths/${month()}`)).openMicro, 9_000); // 끝을 못 적은 표시는 더 썼을 수 있는 양으로
  });
  test('답을 받는 중에 모임이 지워짐: 답은 끝까지, 잡은 양은 돌아가지 않고, 원가는 떠안은 것으로', async () => {
    const u = await user(), gid = await group(u), turn = newTurn(), n = up.requests.length, { need: most } = worst(ask());
    await fill(u, 440_000); await give(u, gid, 440_000); up.next({ wait: 6000 });
    const p = smart(u, gid, { turn });
    for (let i = 0; i < 80 && up.requests.length === n; i++) await sleep(25);
    await drop(gid); assert.equal((await purse(u)).micro, 440_000 - most);
    const r = await p; assert.equal(r.status, 200); assert.deepEqual([endOf(r).pay, endOf(r).groupWallet], ['group', NOWALLET]);
    assert.deepEqual((await usageOf(turn)).map(x => [x.end, x.walletMicro, x.short]), [['end_turn', 0, SMART_OK]]);
    assert.equal(await pool(gid), undefined); assert.equal((await purse(u)).micro, 440_000 - most); assert.equal((await get(`aiMonths/${month()}`)).short, SMART_OK);
    isError(await smart(u, gid, { turn }), 403, 'not_member');
  });
  test('보태기와 모임 지우기가 겹쳐도 돈이 사라지거나 늘지 않음', async () => {
    for (let i = 0; i < 6; i++) {
      const u = await user(), gid = await group(u);
      await fill(u, 100_000);
      const [r] = await Promise.all([give(u, gid, 60_000), sleep(i * 8).then(() => db.doc(`groups/${gid}`).delete())]);
      if (r.status !== 200) isError(r, 403, 'not_member');
      await gone(gid); assert.equal((await purse(u)).micro, 100_000, `${i}: ${r.status}`); assert.equal((await back(u)).length, r.status === 200 ? 1 : 0);
    }
  });
});

/* ── 친구 선물 ── */
const listed = (a, b) => db.doc(`users/${a.uid}/friends/${b.uid}`).set({ name: 'x', photo: '', at: Timestamp.now() }); // a 의 목록에 b
const friends = (a, b) => Promise.all([listed(a, b), listed(b, a)]);
const gift = (u, to, micro, key = newTurn()) => call('/gift', { token: u.token, method: 'POST', body: { to: to?.uid ?? to, micro, key } });
const note = (to, from) => get(`users/${to.uid}/inbox/gift-${from.uid}`);
const rowsOf = u => db.collection('aiLedger').where('uid', '==', u.uid).get().then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
const closing = u => call('/wallet/close', { token: u.token, method: 'POST' });

describe('23. 친구에게 선물', () => {
  test('내 지갑에서 빠지고 친구 지갑에 들어감: 두 쪽 기록, 알림 문서(양은 없음), 응답에 남의 잔액은 없음', async () => {
    const [a, b] = [await user(), await user()], key = newTurn(); await friends(a, b);
    await fill(a, 440_000); await fill(b, 5_000, { top: 90_000, holds: { x: { micro: 1, at: Date.now() } } });
    const r = await gift(a, b, 140_000, key);
    assert.equal(r.status, 200); assert.deepEqual(r.json, { wallet: view(300_000, 440_000), give: { min: MIN, max: 300_000, left: C.GIVES_PER_DAY - 1 } });
    assert.deepEqual(await purse(b).then(w => [w.micro, w.top, w.short, Object.keys(w.holds)]), [145_000, 145_000, 0, ['x']]);
    const [{ at: t1, ...sent }] = await rowsOf(a), [{ at: t2, id, ...got }] = await rowsOf(b);
    assert.ok(t1 instanceof Timestamp && t2 instanceof Timestamp);
    assert.deepEqual(sent, { id: `sent_${a.uid}_${key}`, uid: a.uid, micro: 140_000, kind: 'sent', to: b.uid, after: 300_000 });
    assert.deepEqual(got, { uid: b.uid, micro: 140_000, kind: 'gift', from: a.uid, after: 145_000 }); assert.ok(/^gift_[0-9a-f]{64}$/.test(id));
    const { at, ...n } = await note(b, a); assert.ok(at instanceof Timestamp); assert.deepEqual(n, { type: 'aiGift', fromUid: a.uid });
    await gift(a, b, MIN); assert.equal((await db.collection(`users/${b.uid}/inbox`).get()).size, 1); // 알림은 보낸 사람마다 하나
    assert.equal(quotaOf(await smart(b, '_hub')).pay, 'wallet');
  });
  test('받는 사람에게 지갑이 없으면 만들고, 받은 사람은 바로 쓰고 다시 보탤 수 있음', async () => {
    const [a, b] = [await user(), await user()], gid = await group(b); await friends(a, b); await fill(a, 100_000);
    assert.equal((await gift(a, b, 100_000)).status, 200); assert.equal((await purse(a)).micro, 0);
    const { at, ...w } = await purse(b); assert.deepEqual(w, { micro: 100_000, top: 100_000, short: 0, holds: {} });
    assert.deepEqual((await status(b, '_hub')).json.wallet, view(100_000)); assert.equal((await give(b, gid, 60_000)).status, 200);
  });
  test('같은 key 는 한꺼번에 와도 한 번, 친구를 끊거나 친구가 탈퇴한 뒤에도 이미 된 것이면 200, 다른 내용은 409', async () => {
    const [a, b, c] = [await user(), await user(), await user()], key = newTurn(); await friends(a, b); await friends(a, c); await fill(a, 200_000);
    const rs = await Promise.all([1, 2, 3].map(() => gift(a, b, 50_000, key)));
    assert.deepEqual(rs.map(r => [r.status, r.json.wallet?.left, r.json.give?.left]), Array(3).fill([200, 150_000, C.GIVES_PER_DAY - 1])); assert.equal((await purse(b)).micro, 50_000);
    isError(await gift(a, b, 60_000, key), 409, 'give_conflict'); isError(await gift(a, c, 50_000, key), 409, 'give_conflict');
    await db.doc(`users/${b.uid}/friends/${a.uid}`).delete();
    assert.equal((await gift(a, b, 50_000, key)).status, 200); isError(await gift(a, b, 50_000), 403, 'not_friend');
    await closing(b); assert.equal((await gift(a, b, 50_000, key)).status, 200);
    assert.equal(await purse(b), undefined); assert.equal((await purse(a)).micro, 150_000); assert.equal(await purse(c), undefined);
  });
  test('친구 아님 · 한쪽만 친구 · 없는 계정 · 나 자신은 모두 같은 403', async () => {
    const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(user)), texts = new Set(); await fill(a, 100_000);
    await listed(a, b); await listed(c, a); await listed(a, a); await db.doc(`users/${a.uid}/friends/no-such-user`).set({ name: 'x' });
    for (const to of [b, c, d, a, 'no-such-user', 'nobody', '_hub']) { const r = await gift(a, to, MIN); isError(r, 403, 'not_friend'); texts.add(r.text); }
    isError(await gift(a, d, 1), 403, 'not_friend'); isError(await gift(a, d, 10_000_000), 403, 'not_friend'); // 양이 틀려도 친구 확인이 먼저
    assert.equal(texts.size, 1); assert.equal((await purse(a)).micro, 100_000); assert.deepEqual(await rowsOf(a), []);
    for (const u of [b, c, d]) assert.deepEqual([await purse(u), await note(u, a)], [undefined, undefined]);
  });
  test('최소량 · 모자람 · 잡혀 있는 양 · 틀린 모양', async () => {
    const [a, b] = [await user(), await user()]; await friends(a, b);
    isError(await gift(a, b, MIN), 402, 'give_short'); await fill(a, 100_000);
    isError(await gift(a, b, MIN - 1), 400, 'give_too_small'); isError(await gift(a, b, 100_001), 402, 'give_short');
    for (const micro of [0, -5, 1.5, '50000', null]) isError(await gift(a, b, micro), 400, 'invalid_request');
    for (const to of ['', 'a/b', '..', 5, null, 'x'.repeat(201)]) isError(await gift(a, to, MIN), 400, 'invalid_request');
    for (const key of ['short', 5, null]) isError(await gift(a, b, MIN, key), 400, 'invalid_request');
    isError(await call('/gift', { method: 'POST', body: { to: b.uid, micro: MIN, key: newTurn() } }), 401, 'unauthenticated'); isError(await call('/gift', { token: a.token }), 405, 'method_not_allowed');
    await fill(a, 100_000, { holds: { live: { micro: 70_000, at: Date.now() } } });
    isError(await gift(a, b, 30_001), 429, 'wallet_busy'); assert.equal(await purse(b), undefined); assert.equal((await gift(a, b, 30_000)).json.give.max, 0);
    await fill(a, 900_000, { short: MAXS + 600_000 }); isError(await gift(a, b, 300_001), 402, 'give_short'); // 떠안는 양의 부등식
  });
  test('하루 횟수는 보태기와 합쳐서, 받는 것은 세지 않음', async () => {
    const [a, b] = [await user(), await user()], gid = await group(a); await friends(a, b); await fill(a, 1_000_000);
    // 에뮬레이터는 한 문서를 한꺼번에 고치는 트랜잭션을 단순한 잠금으로 다뤄서(공식 문서: 잠금이 풀리는 데 30초까지 걸림) 밀린 요청이 다시 시도를 다 쓰고 500 으로 끝나기도 한다.
    // 그런 요청은 앱이 하듯 같은 열쇠 · 같은 양으로 다시 보낸다: 이미 옮겨졌으면 그 모습을 받고, 아니면 그때 옮기거나 하루 횟수에 걸린다 → 아래의 수와 돈은 그대로 엄격하게 본다
    const keys = Array.from({ length: C.GIVES_PER_DAY + 2 }, newTurn), send = i => (i % 2 ? gift(a, b, MIN, keys[i]) : give(a, gid, MIN, keys[i]));
    const rs = await Promise.all(keys.map((_, i) => send(i)));
    for (let i = 0; i < rs.length; i++) for (let n = 0; rs[i].status === 500 && n < 3; n++) rs[i] = await send(i);
    assert.equal(rs.filter(r => r.status === 200).length, C.GIVES_PER_DAY); for (const r of rs.filter(r => r.status !== 200)) isError(r, 429, 'give_daily_cap');
    assert.equal((await purse(a)).micro, 1_000_000 - C.GIVES_PER_DAY * MIN); assert.equal((await purse(b)).micro + (await pool(gid)).micro, C.GIVES_PER_DAY * MIN);
    assert.equal((await status(a, '_hub')).json.give.left, 0); assert.equal((await status(b, '_hub')).json.give.left, C.GIVES_PER_DAY); assert.equal((await gift(b, a, MIN)).status, 200);
  });
  test('둘이 주고받기를 되풀이해도 떠안은 양은 줄지 않고, 돈이 늘거나 줄지 않음', async () => {
    const [a, b] = [await user(), await user()]; await friends(a, b);
    await fill(a, 100_000, { short: 400_000 }); await fill(b, 0, { short: 300_000 });
    for (let i = 0; i < 2; i++) { assert.equal((await gift(a, b, 100_000)).status, 200); assert.equal((await gift(b, a, 100_000)).status, 200); }
    assert.deepEqual([await purse(a), await purse(b)].map(w => [w.micro, w.short]), [[100_000, 400_000], [0, 300_000]]);
    await fill(a, 100_000); await fill(b, 100_000); // 서로 한꺼번에
    assert.deepEqual((await Promise.all([gift(a, b, 30_000), gift(b, a, 70_000)])).map(r => r.status), [200, 200]);
    assert.deepEqual([(await purse(a)).micro, (await purse(b)).micro], [140_000, 60_000]);
  });
  test('답 끝의 quota 에 지금 옮길 수 있는 양 (_hub 에서도)', async () => {
    const u = await user(); await fill(u, 100_000);
    const r = await smart(u, '_hub'); assert.ok(!('give' in quotaOf(r)));
    assert.deepEqual(endOf(r).give, { min: MIN, max: 100_000 - SMART_OK, left: C.GIVES_PER_DAY });
  });
});

describe('24. 선물과 탈퇴', () => {
  /** 이 사람이 적힌 서버 문서: 지울 때가 없는 것과 남의 알림함에 남은 것 */
  const traces = async u => {
    const docs = (await Promise.all(AI_COLS.map(c => db.collection(c).get()))).flatMap(s => s.docs), inbox = (await db.collectionGroup('inbox').get()).docs.filter(d => d.ref.parent.parent.id !== u.uid);
    return [...docs.filter(d => !d.get('expireAt')), ...inbox].filter(d => JSON.stringify([d.id, d.data()]).includes(u.uid)).map(d => d.ref.path);
  };
  test('보낸 사람이 탈퇴: 받은 사람의 돈과 기록(양)은 그대로, 보낸 사람만 지워지고 보지 않은 알림도 사라짐', async () => {
    const [a, b, c] = await Promise.all([1, 2, 3].map(user)); await friends(a, b); await friends(a, c); await friends(c, b); await fill(a, 200_000); await fill(c, 50_000);
    await gift(a, b, 50_000); await gift(a, b, 30_000); await gift(a, c, 40_000); await gift(c, b, MIN); assert.ok((await traces(a)).length >= 5);
    assert.equal((await closing(a)).status, 200); assert.deepEqual(await traces(a), []);
    assert.deepEqual([await note(b, a), await note(c, a)], [undefined, undefined]); assert.ok(await note(b, c)); // 다른 사람의 알림은 그대로
    assert.equal((await purse(b)).micro, 100_000);
    const got = await rowsOf(b); assert.deepEqual(got.map(r => [r.micro, r.kind, r.from, r.expireAt]).sort((x, y) => x[0] - y[0]), [[MIN, 'gift', c.uid, undefined], [30_000, 'gift', undefined, undefined], [50_000, 'gift', undefined, undefined]]);
    for (const r of await rowsOf(a)) assert.ok(r.expireAt instanceof Timestamp);
    await closing(a); assert.deepEqual(await traces(a), []);
  });
  test('받은 사람이 탈퇴: 보낸 사람의 기록에서 받은 사람만 지워짐', async () => {
    const [a, b] = [await user(), await user()], key = newTurn(); await friends(a, b); await fill(a, 100_000); await gift(a, b, 40_000, key);
    await closing(b); assert.deepEqual(await traces(b), []); assert.equal(await purse(b), undefined);
    const { at, ...sent } = await get(`aiLedger/sent_${a.uid}_${key}`); assert.deepEqual(sent, { uid: a.uid, micro: 40_000, kind: 'sent', after: 60_000 });
    await closing(a); assert.deepEqual(await traces(a), []);
  });
  test('지갑을 닫은 뒤 친구 문서가 지워지기 전에 온 선물은 받지 않음, 탈퇴하지 않았으면 시간이 지나 다시 받음', async () => {
    const [a, b] = [await user(), await user()]; await friends(a, b); await fill(a, 100_000);
    const t0 = Date.now(); await closing(b); // AI 를 쓴 적도 지갑도 없던 사람
    isError(await gift(a, b, MIN), 403, 'not_friend'); assert.equal(await purse(b), undefined); assert.equal(await note(b, a), undefined); assert.equal((await purse(a)).micro, 100_000);
    const doc = await get(`aiUsers/${b.uid}`), gone = doc.expireAt.toMillis(); assert.deepEqual(Object.keys(doc).sort(), ['closedAt', 'expireAt']);
    assert.ok(gone >= t0 + C.CLOSED_MS && gone <= Date.now() + C.KEEP_TURN_MS);
    await db.doc(`aiUsers/${b.uid}`).update({ closedAt: Date.now() - C.CLOSED_MS - 1000 }); assert.equal((await gift(a, b, MIN)).status, 200); assert.equal((await purse(b)).micro, MIN);
    const later = Timestamp.fromMillis(Date.now() + C.KEEP_MS / 2); await db.doc(`aiUsers/${b.uid}`).update({ expireAt: later }); await closing(b); // 원래의 보관 기간을 당기거나 늘리지 않음
    assert.equal((await get(`aiUsers/${b.uid}`)).expireAt.toMillis(), later.toMillis());
  });
  test('선물과 받는 사람 · 보낸 사람의 탈퇴가 겹쳐도 닫힌 지갑이 되살아나지 않고 uid 가 남지 않음', async () => {
    const seenBoth = new Set();
    for (let i = 0; i < 12; i++) {
      const [a, b] = [await user(), await user()], who = i % 2 ? a : b; await friends(a, b); await fill(a, 100_000); await fill(b, 10_000);
      const [r, x] = await Promise.all([sleep(Math.floor(i / 2) * 12).then(() => gift(a, b, 60_000)), sleep(20).then(() => closing(who))]);
      assert.equal(x.status, 200); seenBoth.add(r.status);
      if (r.status !== 200) isError(r, ...(who === b ? [403, 'not_friend'] : [402, 'give_short']));
      assert.equal(await purse(who), undefined, `${i}`); assert.deepEqual(await traces(who), [], `${i}`);
      if (who === b) assert.equal((await purse(a)).micro, r.status === 200 ? 40_000 : 100_000); else assert.equal((await purse(b)).micro, r.status === 200 ? 70_000 : 10_000);
    }
    assert.ok(seenBoth.has(200));
  });
  test('장부에서 사람을 가리키는 칸은 탈퇴 때 정리하는 셋(uid · from · to)뿐, 문서 id 에는 그 행의 주인만', async () => {
    const docs = (await db.collection('aiLedger').get()).docs, known = new Set(everyone), kinds = new Set(docs.map(d => d.get('kind')));
    for (const k of ['code', 'give', 'back', 'gift', 'sent']) assert.ok(kinds.has(k), k);
    for (const d of docs) {
      for (const [k, v] of Object.entries(d.data())) if (known.has(v)) assert.ok(['uid', 'from', 'to'].includes(k), `${d.id}: ${k}`);
      assert.ok(everyone.every(id => id === d.get('uid') || !d.id.includes(id)), d.id);
    }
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
    const policy = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8')).fieldOverrides.filter(f => f.ttl && f.collectionGroup.startsWith('ai')); // 대화의 TTL(chat · chatPics · reports)은 tests/text.test.mjs 가 봄
    assert.deepEqual(policy.map(f => f.collectionGroup).sort(), ['aiGroups', 'aiLedger', 'aiTurns', 'aiUsage', 'aiUsers']);
    for (const f of policy) assert.deepEqual([f.fieldPath, f.indexes], ['expireAt', []]);
    await chat(await user(), '_hub'); // 테스트마다 지우는 aiMonths 도 있게
    const all = (await db.listCollections()).map(c => c.id).filter(n => n.startsWith('ai'));
    assert.deepEqual(all.sort(), [...AI_COLS].sort()); // 새 컬렉션이 생기면 여기서 걸림
    // 정책이 없는 넷: aiMonths · aiCodes · aiGroupWallets 에는 uid 가 없고, aiWallets 는 산 잔액이라 탈퇴 때 지운다(18)
    assert.deepEqual(all.filter(n => !policy.some(f => f.collectionGroup === n)).sort(), ['aiCodes', 'aiGroupWallets', 'aiMonths', 'aiWallets']);
    const people = JSON.stringify((await Promise.all(['aiMonths', 'aiCodes', 'aiGroupWallets'].map(c => db.collection(c).get()))).flatMap(x => x.docs.map(d => [d.id, d.data()])));
    assert.ok(everyone.length > 30 && everyone.every(id => !people.includes(id)));
    for (const d of (await db.collection('aiWallets').get()).docs) assert.equal(d.get('expireAt'), undefined);
    for (const { collectionGroup } of policy.filter(f => f.collectionGroup !== 'aiLedger')) { // 살아 있는 계정의 넣은 기록에는 없음(18)
      const docs = (await db.collection(collectionGroup).get()).docs;
      assert.ok(docs.length > 10);
      for (const d of docs) { const e = d.get('expireAt'); assert.ok(e instanceof Timestamp && e.toMillis() <= Date.now() + C.KEEP_MS, d.ref.path); }
    }
  });
});

describe('25. 레시피 찾기 (/recipes)', () => {
  const find = (u, body) => call('/recipes', { token: u?.token, method: 'POST', body });
  const screens = (...list) => list.map(x => `https://${x.includes('/') ? x.replace('/', '/find/') : `s1.test/find/${x}`}?q=볶음밥`);
  const row = (n, o = {}) => ({ url: `https://s1.test/recipe/${n}`, site: 's1.test', title: `시험 볶음밥 ${n}`, by: `요리사${n}`, rating: 5, reviews: 11, views: '', servings: '2 servings', minutes: 15, ingredients: [`밥 ${n}공기`, '간장 1큰술'], steps: [`밥 ${n}공기를 센 불에 2분 볶는다`, '간장을 넣는다'], photo: '', stepPhotos: [], ...o });
  const only = (u, ...list) => find(u, { q: '볶음밥', pages: screens(...list), only: true }); // 표를 섞지 않고 이 화면만
  const ids = r => r.json.items.map(x => Number(x.url.split('/').at(-1))), hosts = items => items.map(x => new URL(x.url).hostname);
  const opened = n => cook.requests.slice(n).filter(x => !x.path.startsWith('/find/')).map(x => x.path);

  test('이름으로 찾기: 글자가 맞는 같은 사이트의 링크만, 많이 되풀이되는 모양부터, 주소와 내용은 같은 페이지의 것', async () => {
    const u = await user(), n = cook.requests.length, r = await find(u, { q: '  볶음밥 ', pages: screens('basic'), only: true });
    assert.equal(r.status, 200, r.text); assert.deepEqual(r.json, { items: [row(1), row(2), row(3)] });
    const sent = cook.requests.slice(n);
    assert.equal(sent[0].url, '/find/basic?q=%EB%B3%B6%EC%9D%8C%EB%B0%A5'); assert.deepEqual(opened(n).sort(), ['/recipe/1', '/recipe/2', '/recipe/3', '/recipe/4', '/shop/goods.php', '/shop/goods.php']);
    for (const x of sent) assert.deepEqual(Object.keys(x.headers).sort(), ['accept', 'accept-encoding', 'accept-language', 'connection', 'host', 'user-agent']); // 토큰도 누구인지도 넘기지 않음
    assert.equal(sent[0].headers['user-agent'], 'Mozilla/5.0 (compatible; RecipeReader/1.0)');
    assert.equal(await get(`aiUsers/${u.uid}`), undefined); // 질문으로 세지 않음
  });
  test('화면의 JSON-LD 목록이 먼저, 링크가 없는 화면은 빈 목록, 한 사이트에서 많아야 여섯 장', async () => {
    const u = await user(); let n = cook.requests.length;
    assert.deepEqual(ids(await only(u, 'list')), [12, 11, 1]); assert.deepEqual(opened(n).sort(), ['/recipe/1', '/recipe/11', '/recipe/12', '/recipe/2']);
    for (const p of ['empty', 'nothing', 'broken']) assert.deepEqual((await only(u, p)).json, { items: [] }, p);
    n = cook.requests.length; assert.deepEqual(ids(await only(u, 'many')), [1, 2, 3]); assert.equal(opened(n).length, C.RECIPE_SITE_PAGES);
  });
  test('화면이 여럿이면 사이트마다 하나씩 먼저, 막히거나 답하지 않는 곳은 빼고 나머지로', async () => {
    const u = await user(), n = cook.requests.length, r = await only(u, 'a.test/many', 'b.test/broken', 'c.test/many'), got = hosts(r.json.items);
    assert.deepEqual(got.slice(0, 2).sort(), ['a.test', 'c.test']); assert.equal(got[2], got[0]); assert.deepEqual(ids(r), [1, 1, 2]);
    assert.deepEqual(cook.requests.slice(n).filter(x => x.path.startsWith('/recipe')).map(x => x.host + x.path).sort(), ['a.test/recipe/1', 'a.test/recipe/2', 'a.test/recipe/3', 'c.test/recipe/1', 'c.test/recipe/2', 'c.test/recipe/3']);
  });
  test('레시피가 아닌 · 너무 큰 · 막힌 · 순서가 없는 · 다른 요리인 페이지는 빼고, 느린 것은 기다리다 넘김', async () => {
    const u = await user();
    assert.deepEqual(ids(await only(u, 'mixed')), [1]); assert.deepEqual(ids(await only(u, 'other')), [2]);
    const gone = (await only(u, 'moved')).json.items; assert.deepEqual(gone, [row(9)]); // 넘어간 곳의 주소와 내용
    const t = Date.now(); assert.deepEqual(ids(await only(u, 'slow')), [1, 2]); assert.ok(Date.now() - t < 9000);
  });
  test('사이트 안에서는 이름이 가까운 것, 비슷하면 평점과 후기가 많은 것을 앞으로', async () => {
    const u = await user(), r = await only(u, 'popular');
    assert.deepEqual(ids(r), [301, 1, 2]); assert.deepEqual([r.json.items[0].rating, r.json.items[0].reviews], [4.8, 20000]);
    assert.deepEqual(ids(await only(u, 'names')), [503, 502, 501]); // 별점이 없어도 이름이 같은 것이 먼저
    const { matcher } = await import('../functions/recipes.js');
    for (const [q, ...near] of [['김치찌개', '김치찌개 황금레시피', '참치김치찌개', '백종원 돼지고기 김치찌개 끓이는 법'], ['파스타', '원팬 요리, 파스타 만들기', '크림파스타', '알리오올리오 파스타', '허브오일 새우 올리브 파스타'], ['親子丼', '親子丼のレシピ｜めんつゆだけで簡単', '基本の親子丼', '韓国風の親子丼'],
      ['chicken soup', 'Chicken Soups', 'Thai Chicken Soup', 'Chicken and Lentil Soup', 'Chicken Soup with Spinach and Whole Wheat Acini di Pepe']]) assert.deepEqual(near.map(matcher(q).far), near.map((_, i) => i), q);
  });
  test('robots.txt 가 막은 화면과 링크는 읽지 않음(넘겨준 곳도), 사람이 붙여 넣은 주소는 보지 않음', async () => {
    const u = await user(); let n = cook.requests.length;
    for (const h of ['closed', 'named', 'down', 'hidden']) assert.deepEqual((await only(u, `${h}.test/basic`)).json, { items: [] }, h);
    assert.equal(cook.requests.length, n);
    assert.deepEqual((await only(u, 'closed.test/basic', 'part.test/secret')).json.items.map(x => x.url), ['https://part.test/recipe/7']);
    assert.equal((await only(u, 'welcome.test/many')).json.items.length, 3);
    assert.ok(!cook.requests.slice(n).some(x => x.host === 'closed.test' || x.path.startsWith('/secret'))); assert.ok(cook.requests.slice(n).some(x => x.path === '/to-closed'));
    assert.equal(cook.robots.filter(h => h === 'closed.test').length, 1); assert.equal(cook.robots.filter(h => h === 'part.test').length, 1); // 호스트마다 한 번
    n = cook.robots.length; assert.equal((await find(u, { url: 'https://closed.test/recipe/1' })).json.items[0].title, '시험 볶음밥 1'); assert.equal(cook.robots.length, n);
  });
  test('예전 앱의 요청(q 와 pages 만)과 pages 가 없는 요청: 표의 사이트를 섞어 서로 다른 셋, only 는 그 사이트만', async () => {
    const u = await user(), n = cook.requests.length, r = await find(u, { q: '볶음밥', pages: screens('s1.test/many') }), at = hosts(r.json.items);
    assert.equal(new Set(at).size, 3); assert.deepEqual(ids(r), [1, 1, 1]); assert.ok(at.every(h => /^(s1|ko[1-4])\.test$/.test(h)), at);
    assert.deepEqual(Object.keys(r.json), ['items']); assert.deepEqual(Object.keys(r.json.items[0]), Object.keys(row(1))); // 답의 모양은 그대로
    assert.deepEqual(new Set(cook.requests.slice(n).filter(x => x.path.startsWith('/find/')).map(x => x.host)), new Set(['s1.test', 'ko1.test', 'ko2.test', 'ko3.test', 'ko4.test'])); // 준 화면과 표의 화면을 모두 봄
    assert.ok(cook.requests.slice(n).filter(x => x.path.startsWith('/find/')).every(x => /\?q=%EB%B3%B6%EC%9D%8C%EB%B0%A5$/.test(x.url))); // 표의 {q} 자리에 요리 이름
    for (const b of [{}, { pages: [] }, { lang: 'en-US' }]) { const x = hosts((await find(u, { q: '볶음밥', ...b })).json.items); assert.equal(new Set(x).size, 3); assert.ok(x.every(h => /^ko[1-4]\.test$/.test(h)), x); } // 한글이면 lang 과 상관없이 ko
    assert.deepEqual(hosts((await only(u, 's1.test/many')).json.items), ['s1.test', 's1.test', 's1.test']);
    assert.deepEqual((await find(u, { q: 'плов' })).json, { items: [] }); // 표에 없는 말
  });
  test('어느 말의 표를 볼지: 글자가 먼저, 여러 말이 쓰는 글자는 lang 으로', async () => {
    const { tongueOf } = await import('../functions/recipes.js'), kept = process.env.RECIPE_SITES;
    process.env.RECIPE_SITES = JSON.stringify(Object.fromEntries(Object.keys(C.RECIPE_SITES).map(k => [k, []])));
    try {
      for (const [q, lang, want] of [['김치찌개', 'en-US', 'ko'], ['kimchi 찌개', '', 'ko'], ['肉じゃが', 'ko', 'ja'], ['カレー', '', 'ja'], ['親子丼', 'ja-JP', 'ja'], ['親子丼', '', 'zh'], ['三杯雞', 'zh-TW', 'zh'], ['Kartoffelsuppe', 'de', 'de'], ['quiche', 'fr_CA', 'fr'], ['phở bò', 'vi-VN', 'vi'],
        ['chicken soup', '', 'en'], ['chicken soup', 'EN-gb', 'en'], ['chicken soup', 'ko-KR', 'en'], ['tiramisu', 'it', 'en'], ['soup', 'constructor', 'en'], ['soup', 'english', 'en'], ['плов', 'ru', ''], ['ผัดไทย', 'ko', '']]) assert.equal(tongueOf(q, lang), want, `${q} ${lang}`);
    } finally { process.env.RECIPE_SITES = kept; }
    for (const t of Object.values(C.RECIPE_SITES).flat()) { assert.equal(t.split('{q}').length, 2); assert.equal(new URL(t).protocol, 'https:'); }
    assert.ok(Object.values(C.recipeSites()).flat().every(t => new URL(t).hostname.endsWith('.test'))); // 시험은 진짜 사이트를 모름
  });
  test('볼 화면 고르기: 받은 것은 늘 모두, 표에서 섞어 여섯까지, 사이트마다 하나', async () => {
    const { screensFor } = await import('../functions/recipes.js'), kept = process.env.RECIPE_SITES;
    process.env.RECIPE_SITES = JSON.stringify({ ko: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(x => `https://www.${x}.test/s/{q}?x=1`), ja: ['https://j.test/?q={q}'] });
    const go = (o = {}) => screensFor({ q: '볶음밥 & 국', tongue: 'ko', only: false, ...o, pages: (o.pages ?? []).map(u => new URL(u)) }).map(String), name = u => new URL(u).hostname;
    try {
      const mine = ['https://x.test/q', 'https://y.test/q', 'https://m.x.test/other'];
      for (let i = 0; i < 20; i++) { const all = go({ pages: mine }); assert.equal(all.length, C.RECIPE_SCREENS); assert.equal(new Set(all.map(name)).size, 6); assert.ok(all.includes('https://y.test/q') && all.includes('https://m.x.test/other')); }
      assert.equal(new Set(Array.from({ length: 40 }, () => go().map(name).sort().join())).size > 2, true); assert.equal(new Set(Array.from({ length: 40 }, () => name(go()[0]))).size > 2, true); // 고르는 것도 차례도 섞임
      const same = 'https://www.a.test/s/%EB%B3%B6%EC%9D%8C%EB%B0%A5%20%26%20%EA%B5%AD?x=1';
      assert.ok(go({ pages: ['https://a.test/wrong?query=1'] }).includes(same)); assert.ok(!go({ pages: ['https://a.test/wrong?query=1'] }).some(u => u.includes('wrong'))); // 표에 있는 사이트면 확인한 주소로
      assert.deepEqual(go({ pages: ['https://a.test/wrong', 'https://x.test/q'], only: true }).sort(), [same, 'https://x.test/q']);
      assert.deepEqual(go({ tongue: '' }), []); assert.deepEqual(go({ tongue: 'constructor' }), []); assert.deepEqual(go({ tongue: 'ja' }).map(name), ['j.test']);
    } finally { process.env.RECIPE_SITES = kept; }
  });
  test('답에 담기: 서로 다른 사이트 셋까지, 별점이 없는 사이트도 똑같이, 늘 같은 곳이 앞에 오지 않음', async () => {
    const { choose } = await import('../functions/recipes.js'), x = (id, far = 1, rating = 0, reviews = 0, at = 0) => ({ recipe: { id, rating, reviews }, far, at }), go = (...s) => choose(s).map(r => r.id);
    const firsts = new Set(), sets = new Set();
    for (let i = 0; i < 200; i++) { const got = go([x('a1', 1, 5, 90000), x('a2', 1, 5, 80000)], [x('b1')], [], [x('c1', 2)], [x('d1')]); assert.equal(new Set(got.map(s => s[0])).size, 3); assert.ok(!got.includes('a2')); firsts.add(got[0]); sets.add([...got].sort().join()); }
    assert.deepEqual([...firsts].sort(), ['a1', 'b1', 'c1', 'd1']); assert.equal(sets.size, 4);
    assert.deepEqual(go([x('a1', 1, 4, 10), x('a2', 1, 5, 10, 1), x('a3', 0, 0, 0, 2), x('a4', 2, 5, 9999, 3)]), ['a3', 'a2', 'a1']); assert.deepEqual(go([x('a2', 1, 0, 0, 1), x('a1')]), ['a1', 'a2']); // 한 곳뿐이면 그곳의 셋까지
    for (let i = 0; i < 20; i++) { const two = go([x('a1'), x('a2', 1, 0, 0, 1)], [x('b1')]); assert.deepEqual([...two].sort(), ['a1', 'a2', 'b1']); assert.equal(two[2], 'a2'); assert.equal(go([x('a1', 3)], [x('b1')], [x('c1', 2)])[2], 'a1'); } // 이름이 먼 것밖에 없는 사이트는 뒤로
    assert.deepEqual(go([], []), []);
  });
  test('레시피가 아닌 글이 먼저 나오는 사이트는 모양이 다른 다음 후보를, 모두 합쳐 열두 장까지', async () => {
    const u = await user(); let n = cook.requests.length;
    assert.deepEqual(ids(await only(u, 'blog')), [9]); assert.ok(opened(n).includes('/recipe/9')); assert.ok(opened(n).length <= 5);
    n = cook.requests.length; assert.deepEqual((await only(u, 'posts')).json, { items: [] }); assert.equal(opened(n).length, C.RECIPE_SITE_PAGES);
    n = cook.requests.length; assert.deepEqual(hosts((await find(u, { q: '볶음밥', pages: screens('p1.test/posts', 'p2.test/posts', 'p3.test/posts') })).json.items).filter(h => !/^ko/.test(h)), []);
    n = cook.requests.length; assert.deepEqual((await only(u, 'p4.test/posts', 'p5.test/posts', 'p6.test/posts')).json, { items: [] }); assert.equal(opened(n).length, C.RECIPE_PAGES);
    for (const h of ['p4', 'p5', 'p6']) assert.equal(cook.requests.slice(n).filter(x => x.host === `${h}.test` && x.path.startsWith('/post/')).length, 4); // 고르게
  });
  test('느린 사이트를 기다리지 않음: 셋이 모이면 바로, 줄 것이 셋이면 조금만', async () => {
    const { findRecipes } = await import('../functions/recipes.js'), kept = process.env.RECIPE_SITES;
    const go = async (...list) => { const t = Date.now(), { items } = await findRecipes({ uid: `slow-${list[0]}`, body: { q: '볶음밥', pages: screens(...list), only: true } }); return [hosts(items), Date.now() - t]; };
    const table = (...list) => { process.env.RECIPE_SITES = JSON.stringify({ ko: list.map(x => `https://${x.replace('/', '/find/')}?q={q}`) }); };
    try {
      table('t1.test/many', 't2.test/blog', 't3.test/many');
      const t = Date.now(), r = await findRecipes({ uid: 'slow-mix', body: { q: '볶음밥', pages: screens('h1.test/hang', 'h2.test/hang', 'h3.test/broken') } });
      assert.deepEqual(hosts(r.items).sort(), ['t1.test', 't2.test', 't3.test']); assert.ok(Date.now() - t < 1500, `${Date.now() - t}ms`);
      let [at, ms] = await go('k1.test/stuck', 'k2.test/stuck', 'k3.test/stuck'); // 셋 다 한 장은 왔고 한 장은 답이 없음
      assert.deepEqual(at.sort(), ['k1.test', 'k2.test', 'k3.test']); assert.ok(ms < C.RECIPE_LATE_MS + 1000, `${ms}ms`);
      [at, ms] = await go('q1.test/many', 'q2.test/hang'); assert.deepEqual(at, ['q1.test', 'q1.test', 'q1.test']); assert.ok(ms < 4 * C.RECIPE_LATE_MS + 1000, `${ms}ms`);
    } finally { process.env.RECIPE_SITES = kept; }
  });
  test('후보 고르기: 같은 사이트 · 다른 검색어 · 낱말 맞추기', async () => {
    const { candidates, matcher } = await import('../functions/recipes.js'), a = (...l) => l.map(([h, t]) => `<a href="${h}">${t}</a>`).join(''), at = (html, url, q) => candidates(html, url, matcher(q)).map(x => decodeURI(x));
    assert.deepEqual(at(a(['https://m.cook.co.kr/r/1', '국수'], ['https://shop.co.kr/r/2', '국수'], ['//www.cook.co.kr/r/3', '국수']), 'https://cook.co.kr/s?q=국수', '국수'), ['https://m.cook.co.kr/r/1', 'https://www.cook.co.kr/r/3']);
    assert.deepEqual(at(a(['/jp/search/親子丼%20簡単', '親子丼 簡単'], ['/jp/search/親子丼%20人気', '親子丼 人気'], ['/jp/recipes/12', 'ふわとろ親子丼']), 'https://cook.test/jp/search/親子丼', '親子丼'), ['https://cook.test/jp/recipes/12']); // 검색어를 길에 적는 화면
    assert.deepEqual(at(a(['/tag/rice', '볶음밥'], ['/recipe/show', '볶음밥'], ['/a/long-slug-of-a-recipe-1/x', '볶음밥'], ['/a/another-slug-of-a-recipe/x', '볶음밥']), 'https://cook.test/s', '볶음밥')[0], 'https://cook.test/a/long-slug-of-a-recipe-1/x');
    for (const [q, yes, no] of [['김치볶음밥', ['김치 볶음밥', '스팸김치볶음밥 만들기'], ['볶음밥', '김치전']], ['김치 볶음밥 레시피', ['매운 볶음밥(김치)'], ['김치찌개']], ['Crêpes', ['La meilleure pâte à CREPE', 'crêpes'], ['tarte']], ['chocolate chip cookies', ['Best Chocolate-Chip Cookie'], ['Chocolate Cookies']], ['親子丼', ['ふわとろ親子丼'], ['牛丼']], ['phở bò', ['Phở bò bắp hoa'], ['Phở gà']], ['recipe', ['a recipe'], ['bread']]]) {
      const ok = matcher(q); for (const x of yes) assert.ok(ok(x), `${q} / ${x}`); for (const x of no) assert.ok(!ok(x), `${q} / ${x}`);
    }
    assert.equal(matcher('!!! ···'), null);
  });
  test('robots.txt 읽기', async () => {
    const { robotsAllow, robotsRules } = await import('../functions/recipes.js'), ok = (text, path) => robotsAllow(robotsRules(text), path);
    for (const [text, yes, no] of [
      ['User-agent: *\nDisallow: /a\nAllow: /a/b', ['/', '/a/b/c', '/b'], ['/a', '/abc', '/a/c']],
      ['User-agent: *\nDisallow: /*.pdf$\nDisallow: /*?print=', ['/x.pdf?a=1', '/x'], ['/x.pdf', '/a/b.pdf', '/x?print=1']],
      ['User-agent: *\nDisallow: /a\nAllow: /a', ['/a'], []], ['User-agent: *\nDisallow: /$\n', ['/a'], ['/']],
      ['User-agent: *\nDisallow: /검색', ['/recipe'], ['/%EA%B2%80%EC%83%89/1']],
      ['\ufeffUser-Agent: RecipeReader/2.0\nDisallow: /x\nSitemap: https://a.test/s.xml\n\nUser-agent: *\nDisallow: /', ['/y'], ['/x']],
      ['User-agent: Other\nDisallow: /', ['/'], []], ['<!doctype html><p>없는 화면</p>', ['/'], []], ['', ['/'], []],
    ]) { for (const p of yes) assert.equal(ok(text, p), true, `${text} ${p}`); for (const p of no) assert.equal(ok(text, p), false, `${text} ${p}`); }
    const t = Date.now(); assert.equal(ok(`User-agent: *\nDisallow: /${'*a'.repeat(200_000)}b\nDisallow: /${'*'.repeat(50_000)}`, `/${'a'.repeat(1900)}`), false); assert.ok(Date.now() - t < 1000);
    const t2 = Date.now(); assert.equal(ok('user-agent:*\n'.repeat(19_000) + 'allow:/\n'.repeat(30_000), '/x'), false); assert.ok(Date.now() - t2 < 1000); // 일부러 길게 적은 것: 오래 붙들리지 않고, 읽지 않는 사이트로
  });
  test('주소 하나: 압축 · 넘겨주기(끝난 주소를 돌려줌) · 사이트 이름, 레시피가 없으면 빈 목록', async () => {
    const u = await user();
    assert.deepEqual((await find(u, { url: 'https://cook.test/zip#top' })).json, { items: [row(7, { url: 'https://cook.test/zip', site: 'cook.test' })] });
    assert.deepEqual((await find(u, { url: 'https://cook.test/moved' })).json, { items: [row(8, { url: 'https://cook.test/recipe/8', site: '맛 & 집 > 부엌' })] });
    for (const p of ['recipe/203', 'recipe/202', 'bomb', 'json', 'nothing']) assert.deepEqual((await find(u, { url: `https://cook.test/${p}` })).json, { items: [] }, p);
  });
  test('사진: 주소만 돌려주고 받지 않음, 상대 주소와 http 는 https 주소로', async () => {
    const n = cook.requests.length, r = await find(await user(), { url: 'https://cook.test/recipe/401' });
    assert.deepEqual(r.json, { items: [row(401, { url: 'https://cook.test/recipe/401', site: 'cook.test', steps: ['밥을 볶는다', '간장을 넣는다', '접시에 담는다'], photo: 'https://cook.test/img/main.jpg', stepPhotos: ['https://img.cook.test/1.jpg', '', ''] })] });
    assert.deepEqual(opened(n), ['/recipe/401']);
  });
  test('사진의 여러 모양: 쓸 수 있는 주소만, 단계에서 나온 첫 줄에, 길이는 순서와 같게', async () => {
    const { readRecipe } = await import('../functions/recipes.js'), I = x => `https://i.test/${x}.jpg`, S = (text, image, o) => ({ '@type': 'HowToStep', text, image, ...o });
    const read = o => readRecipe(`<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: '국', recipeIngredient: ['물 1L'], ...o })}</script>`, 'https://cook.test/a/b');
    const main = image => read({ image }).photo, each = (v, image) => { const r = read({ recipeInstructions: v, image }); if (r.stepPhotos.length) assert.equal(r.stepPhotos.length, r.steps.length); return r.stepPhotos; };
    for (const [v, want] of [[I(1), I(1)], [[I(1), I(2)], I(1)], [{ '@type': 'ImageObject', url: I(1) }, I(1)], [{ '@type': 'ImageObject', contentUrl: I(1), url: 'https://i.test/page' }, I(1)], [[{ '@type': 'ImageObject', url: [I(1)] }], I(1)], ['', ''], [null, ''], [3, ''], [{}, ''], [[], ''],
      ['c.jpg', 'https://cook.test/a/c.jpg'], ['//i.test/1.jpg', I(1)], ['HTTP://i.test/1.jpg#x', I(1)], [' https://i.test/a b.jpg?x=1&amp;y="2" ', 'https://i.test/a%20b.jpg?x=1&y=%222%22'],
      ['https://a:b@i.test/1.jpg', ''], ['https://i.test:8443/1.jpg', ''], ['http://i.test:8080/1.jpg', ''], ['https://10.0.0.1/1.jpg', ''], ['https://[::1]/1.jpg', ''], ['data:image/png;base64,AAAA', ''], ['javascript:alert(1)', ''], ['ftp://i.test/1.jpg', ''], [I('a'.repeat(500)), ''], [['data:,', I('a'.repeat(500)), I(2)], I(2)]]) assert.equal(main(v), want, JSON.stringify(v).slice(0, 80));
    assert.equal(main(I('a'.repeat(500 - I('').length))).length, 500);
    // 그림 주소를 @id 에만 적은 사이트, @id 로 같은 페이지의 그림을 가리키는 사이트. 그림이 아닌 @id 는 사진이 아님
    assert.equal(main({ '@id': I(7) }), I(7)); assert.equal(main({ '@id': 'https://cook.test/a/b' }), ''); assert.equal(main({ '@id': 'https://cook.test/a/b#primaryimage' }), '');
    const graph = { '@graph': [{ '@type': 'ImageObject', '@id': '#p', url: I(8) }, { '@type': 'Recipe', name: '국', recipeIngredient: ['물 1L'], image: { '@id': '#p' } }] };
    assert.equal(readRecipe(`<script type="application/ld+json">${JSON.stringify(graph)}</script>`, 'https://cook.test/a/b').photo, I(8));
    assert.deepEqual(each([S('가', [I(1)]), S('나'), '다', S('라', { url: I(4) })]), [I(1), '', '', I(4)]);
    assert.deepEqual(each([S('가'), S('나')]), []); assert.deepEqual(each('가\n나', I(1)), []);
    assert.deepEqual(each([S('긴 문장이에요. '.repeat(100), I(1)), S('나', I(2))]), [I(1), '', I(2)]); // 길어서 끊긴 단계는 첫 줄에
    assert.deepEqual(each([S('가\n나', I(1))]), [I(1), '']);
    // 사진이 단계 안에 있거나(HowToDirection) 단계에 글이 따로 없는 사이트, 묶음(HowToSection)의 사진은 쓰지 않음
    const D = (text, image) => ({ '@type': 'HowToDirection', text, image });
    assert.deepEqual(each([S('가', undefined, { itemListElement: [D('가'), D('가', I(1))] }), S(undefined, I(2), { itemListElement: [D('나'), D('다')] }), S(undefined, I(9), { itemListElement: [D('라'), D('마', I(3))] })]), [I(1), I(2), '', '', I(3)]);
    assert.deepEqual(each([{ '@type': 'HowToSection', image: I(9), itemListElement: [S('가'), S('나', I(1))] }, { '@type': 'HowToSection', itemListElement: [S('다', I(2))] }, { '@type': 'HowToStep', name: '라', image: I(3) }]), ['', I(1), I(2), I(3)]);
    // 대표 사진과 같은 것, 단계마다 똑같은 그림은 순서 사진이 아님(크기만 다른 주소도 같은 사진). 사진이 주소의 물음표 뒤로 갈리는 사이트는 다른 사진
    assert.deepEqual(each([S('가', I(1)), S('나', I('main-300x200')), S('다', `${I('main')}?w=300`)], I('main-1200x800')), [I(1), '', '']);
    assert.deepEqual(each([S('가', I('main')), S('나', I('main'))], I('main')), []); assert.deepEqual(each([S('가', I('logo')), S('나', I('logo')), S('다')], I(1)), []);
    assert.deepEqual(each([S('가', 'https://i.test/img?id=1'), S('나', 'https://i.test/img?id=2')]), ['https://i.test/img?id=1', 'https://i.test/img?id=2']);
    assert.equal(each(Array.from({ length: 90 }, (_, i) => S(`젓기 ${i}`, I(i)))).length, 40);
    const bad = Array(10).fill({ url: Array(10).fill('//1') }), h = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', recipeIngredient: ['물'], image: bad, recipeInstructions: Array(200).fill(S('젓기', bad)) })}</script>`, t = Date.now(); // 일부러 못 쓰는 주소만 잔뜩 적은 3MB
    assert.equal(readRecipe(h.repeat(3_000_000 / h.length), 'https://cook.test/'), null); assert.equal(readRecipe(h.replace('{', '{"name":"국",'), 'https://cook.test/').photo, ''); assert.ok(Date.now() - t < 1500, `${Date.now() - t}ms`);
  });
  test('열지 않는 주소는 400 (넘겨준 곳도 다시 확인), 답이 없으면 502', async () => {
    const urls = ['http://cook.test/recipe/1', 'https://cook.test:8443/', 'https://a:b@cook.test/', 'https://a@cook.test/', 'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://169.254.169.254/', 'https://8.8.8.8/', 'https://localhost/', 'file:///etc/passwd', 'ftp://cook.test/', '그냥 글', '',
      'https://cook.test/to-http', 'https://cook.test/to-local', 'https://cook.test/to-meta', 'https://cook.test/to-port', 'https://cook.test/loop'];
    let u;
    for (const [i, url] of urls.entries()) { if (i % 8 === 0) u = await user(); isError(await find(u, { url }), 400, 'bad_request'); }
    u = await user();
    isError(await find(u, { url: 'https://cook.test/forbidden' }), 502, 'recipes_unavailable');
    const t = Date.now(); isError(await find(u, { url: 'https://cook.test/slow' }), 502, 'recipes_unavailable'); assert.ok(Date.now() - t < 9000);
  });
  test('로그인 없음 · 틀린 모양', async () => {
    const u = await user(), n = cook.requests.length;
    isError(await find(null, { q: '볶음밥', pages: screens('basic') }), 401, 'unauthenticated');
    const pages = screens('basic');
    for (const b of [{}, { q: '', pages }, { q: '   ', pages }, { q: 'ㄱ'.repeat(41), pages }, { q: 3, pages }, { q: '!!', pages }, { q: '볶음밥', url: 'https://cook.test/zip' }, { q: '볶음밥', only: true }, { q: '볶음밥', pages: [], only: true }]) isError(await find(u, b), 400, 'bad_request');
    for (const b of [[...pages, ...screens('list', 'many', 'empty')], 'https://s1.test/find/basic', [3], ['http://s1.test/find/basic'], ['https://127.0.0.1/find'], [...pages, 'https://a@s1.test/']]) isError(await find(u, { q: '볶음밥', pages: b }), 400, 'bad_request');
    for (const b of [{ url: 3 }, { url: `https://cook.test/${'a'.repeat(2000)}` }, { pages }, []]) isError(await find(u, b), 400, 'bad_request');
    const u2 = await user();
    for (const b of [{ pages: null }, { lang: 3 }, { lang: 'k'.repeat(41) }, { pages, only: 1 }, { pages, only: 'true' }]) isError(await find(u2, { q: '볶음밥', ...b }), 400, 'bad_request');
    isError(await call('/recipes', { token: u.token }), 405, 'method_not_allowed');
    assert.equal(cook.requests.length, n);
  });
  test('수: 1분 · 하루 · 한꺼번에, 같은 찾기의 기억 (함수를 직접 불러서)', async () => {
    const { findRecipes } = await import('../functions/recipes.js'), now = Date.now(), busy = { status: 429, code: 'recipes_busy' };
    const go = (uid, page, at = now) => findRecipes({ uid, body: { q: '볶음밥', pages: [`https://memo.test/find/${page}`], only: true }, now: at }), looked = () => cook.requests.filter(x => x.path.startsWith('/find/')).length;
    const first = await go('m1', 'many'); let n = looked(); assert.equal(first.items.length, 3);
    for (let i = 1; i < C.RECIPE_PER_MINUTE; i++) assert.deepEqual(await go('m1', 'many'), first);
    await assert.rejects(go('m1', 'many'), busy);
    assert.deepEqual(await go('m1', 'many', now + 60_001), first); assert.equal(looked(), n); // 1분 뒤
    await go('m1', 'many?p=2', now + 60_002); assert.equal(looked(), n + 1); // 화면이 다르면 다른 답
    await go('m1', 'many', now + C.RECIPE_MEMO_MS + 1); assert.equal(looked(), n + 2); // 10분 뒤에는 다시 읽음
    for (let i = 0; i < 2; i++) await go('m2', 'empty'); assert.equal(looked(), n + 3); // 없다는 답도 기억
    for (let i = 0; i < 2; i++) await go('m2', 'broken'); assert.equal(looked(), n + 5); // 답이 없어서 빈 것은 기억하지 않음

    const noon = Date.parse(`${kstDay(now)}T03:00:00Z`); // 날이 바뀌지 않게 한국 시간 낮 12시부터
    for (let i = 0; i < C.RECIPE_PER_DAY; i++) await go('d1', `empty?d=${i}`, noon + i * 10_000);
    n = looked(); await assert.rejects(go('d1', 'empty?d=x', noon + 300_000), busy); assert.equal(looked(), n);
    await go('d1', 'empty?d=0', noon + 300_001); assert.equal(looked(), n); // 기억한 답은 하루 한도 뒤에도
    assert.equal((await findRecipes({ uid: 'd1', body: { url: 'https://cook.test/zip' }, now: noon + 300_002 })).items.length, 1); // 주소 읽기도
    await go('d2', 'empty?d=x', noon + 300_003); await go('d1', 'empty?d=y', noon + 86_400_000); assert.equal(looked(), n + 2);

    const many = Array.from({ length: C.RECIPE_AT_ONCE }, (_, i) => go(`p${i}`, `many?a=${i}`));
    await assert.rejects(go('p9', 'many?a=9'), busy);
    assert.ok((await Promise.all(many)).every(r => r.items.length === 3)); assert.equal((await go('p9', 'many?a=9')).items.length, 3); // 끝나면 자리가 빔
  });
  test('이름이 사설 주소로 풀리면 연결하지 않고, 확인한 주소를 그대로 연결에 넘김', async () => {
    const { isPublic, publicLookup } = await import('../functions/recipes.js');
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.0.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', 'x']) assert.equal(isPublic(ip), false, ip);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111', '2404:6800:4004::1']) assert.equal(isPublic(ip), true, ip);
    const look = (list, all) => new Promise(r => publicLookup((h, o, cb) => cb(null, list))('a.test', { all }, (e, ...v) => r(e ? e.code : v)));
    const good = { address: '8.8.8.8', family: 4 };
    assert.deepEqual(await look([good], true), [[good]]); assert.deepEqual(await look([good], false), ['8.8.8.8', 4]);
    for (const all of [true, false]) assert.equal(await look([good, { address: '10.0.0.1', family: 4 }], all), 'bad_request');
  });
  test('JSON-LD 의 여러 모양과 깨진 글', async () => {
    const { candidates, matcher, readRecipe, siteOf } = await import('../functions/recipes.js');
    const page = (...o) => o.map(x => `<script type='application/ld+json' class="a">${typeof x === 'string' ? x : JSON.stringify(x)}</script>`).join(''), one = (o, url = 'https://cook.test/a') => readRecipe(page(o), url);
    const base = { '@type': ['Thing', 'Recipe'], name: '국', recipeIngredient: ['물 1L'] }, steps = v => one({ ...base, recipeInstructions: v }).steps;
    assert.equal(one([{ '@type': 'WebPage' }, base]).title, '국');
    assert.equal(one({ '@graph': [{ '@type': 'WebSite', name: '집' }, base] }).title, '국');
    assert.equal(one({ '@type': 'WebPage', mainEntity: base }).title, '국');
    assert.deepEqual(steps('끓인다.<br>간한다.\n\n담는다.'), ['끓인다.', '간한다.', '담는다.']);
    assert.deepEqual(steps(['<p>하나</p><p>둘</p>', { '@type': 'HowToStep', name: '셋' }]), ['하나', '둘', '셋']);
    assert.deepEqual(steps([{ '@type': 'HowToSection', name: '국물', itemListElement: [{ '@type': 'HowToStep', text: '가' }, { '@type': 'HowToStep', itemListElement: [{ '@type': 'HowToDirection', text: '나' }] }] }, { '@type': 'HowToStep', name: '이름', text: '다' }]), ['가', '나', '다']);
    assert.deepEqual(steps({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: { text: '가' } }] }), ['가']);
    // 순서를 글 하나로 적은 사이트: 줄과 문장으로 나누고, 짧은 문장은 묶고, 줄인 말과 숫자에서는 끊지 않음
    const long = 'Die Kartoffeln waschen und in Salzwasser ca. 20 Min. kochen. Abgießen, pellen und noch warm in Scheiben schneiden. Die Zwiebel fein würfeln und mit der Brühe aufkochen. Essig, Öl, Salz und Pfeffer zugeben. Alles über die Kartoffeln gießen! Mindestens 1,5 Std. ziehen lassen.\n\nVor dem Servieren abschmecken.';
    for (const v of [long, [long], { '@type': 'HowToStep', text: long }, [{ '@type': 'HowToStep', text: long }]]) assert.deepEqual(steps(v), ['Die Kartoffeln waschen und in Salzwasser ca. 20 Min. kochen. Abgießen, pellen und noch warm in Scheiben schneiden. Die Zwiebel fein würfeln und mit der Brühe aufkochen.', 'Essig, Öl, Salz und Pfeffer zugeben. Alles über die Kartoffeln gießen! Mindestens 1,5 Std. ziehen lassen.', 'Vor dem Servieren abschmecken.']);
    assert.deepEqual(steps('玉ねぎを切る。' + '鍋で煮る。'.repeat(50)).map(x => x.length), [197, 60]); assert.deepEqual(steps([{ '@type': 'HowToStep', text: long }, { '@type': 'HowToStep', text: '끝' }]), [long.replace(/\s+/g, ' '), '끝']); // 나눠 둔 것은 그대로
    const x = one({ ...base, name: 'A &amp; B &lt;b&gt;굵게&lt;/b&gt; &#54872;\u202e', recipeIngredient: ['소금 &frac12;큰술', '<a href="x">후추</a> 5g', '', '가'.repeat(400), ...Array(100).fill('물')], recipeInstructions: ['P&acirc;te &agrave; cr&ecirc;pes', '젓'.repeat(700), ...Array(90).fill('젓는다')], recipeYield: ['4', '4 servings'], prepTime: 'PT10M', cookTime: 'PT1H5M', author: ['갑', { name: '을' }], aggregateRating: { ratingValue: 92, bestRating: 100, ratingCount: '1,234' } });
    assert.equal(x.title, 'A & B 굵게 환'); assert.deepEqual(x.ingredients.slice(0, 2), ['소금 ½큰술', '후추 5g']); assert.equal(x.ingredients.length, 60); assert.equal(x.ingredients[2].length, 300); assert.deepEqual([x.steps.length, x.steps[0], x.steps[1].length], [40, 'Pâte à crêpes', 600]);
    assert.deepEqual([x.servings, x.minutes, x.by, x.rating, x.reviews], ['4 servings', 75, '갑, 을', 0, 1234]); assert.equal(one({ ...base, totalTime: 'P0Y0M0DT0H35M0.000S' }).minutes, 35);
    assert.deepEqual(one(base), { title: '국', by: '', rating: 0, reviews: 0, views: '', servings: '', minutes: 0, ingredients: ['물 1L'], steps: [], photo: '', stepPhotos: [] }); // 없는 값은 비움
    assert.equal(readRecipe(page(mockRecipe(1), mockRecipe(2, { url: 'https://cook.test/b/' })), 'https://www.cook.test/b').title, '시험 볶음밥 2'); // 여럿이면 이 주소의 것
    assert.equal(readRecipe(page('{깨짐', '{"@type":"Recipe","name":"줄\n바꿈","recipeIngredient":["물"]}'), 'https://cook.test/').title, '줄 바꿈');
    for (const h of ['', '<script type="application/ld+json">{', page({ '@type': 'Recipe', name: '빈 것' }), page({ '@type': 'Article', name: '글' }), page('['.repeat(50_000)), page('null')]) assert.equal(readRecipe(h, 'https://cook.test/'), null);
    for (const [h, name] of [["<meta name=x><meta property='og:site_name' content='우리 부엌' />", '우리 부엌'], ['<meta content=Good property=og:site_name>', 'Good'], ['<meta property="og:site_name" content=""><p>og:site_name', 'cook.test'], ['', 'cook.test']]) assert.equal(siteOf(h, 'https://www.cook.test/a'), name);
    const t = Date.now(); // 일부러 길게 만든 페이지에도 오래 붙들리지 않음
    for (const s of ['<script ', '<script type="application/ld+json">', '<', '&', 'og:site_name', '<meta og:site_name ', '<a ', '<a href=/b>볶음밥', '<a><img ', '<a href="']) { candidates(s.repeat(3_000_000 / s.length), 'https://cook.test/', matcher('볶음밥')); readRecipe(s.repeat(3_000_000 / s.length), 'https://cook.test/'); siteOf(s.repeat(3_000_000 / s.length), 'https://cook.test/'); }
    one({ ...base, recipeIngredient: Array(200).fill('<a '.repeat(7000)), recipeInstructions: Array(200).fill('가. '.repeat(7000)) });
    assert.ok(Date.now() - t < 3000, `${Date.now() - t}ms`);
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
    assert.match(log, /\\?"by\\?":\\?"search/); assert.ok(!/(cook|closed|part|s1|ko\d)\.test|볶음밥/.test(log.split('\n').filter(l => !/^[✔✖▶\s]/.test(l)).join('\n'))); // 레시피는 숫자만
    const back = log.split('\n').filter(l => l.includes('group wallet')); // 모임 지갑을 돌려준 기록은 숫자만
    assert.ok(back.length && everyone.every(id => !back.some(l => l.includes(id))));
  });
});
