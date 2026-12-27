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
const { costMicro, kstDay, kstMonth, readChat } = await import('../functions/core.js');

let up, db, seq = 0;
const seen = []; // 받은 모든 응답 글 (키가 섞이지 않았는지 마지막에 확인)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const newTurn = () => `turn-${Date.now().toString(36)}-${++seq}`;
const month = () => kstMonth(Date.now());

/* 테스트 계정 · 모임 */
async function user() {
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"returnSecureToken":true}' });
  const j = await r.json();
  return { uid: j.localId, token: j.idToken };
}
async function group(owner, members = [], extra = {}) {
  const id = `g${++seq}-${Date.now().toString(36)}`;
  await db.doc(`groups/${id}`).set({ 이름: '세부', owner: owner.uid, memberUids: [owner.uid, ...members.map(m => m.uid)], ...extra });
  return id;
}

/* 부르기 */
const ask = (t = 'PRIVATE_QUESTION 뭐 하지') => ({ system: 'PRIVATE_SYSTEM 도우미입니다', messages: [{ role: 'user', content: t }] });
async function call(path, { token, method = 'GET', body, headers = {}, base = URL_ } = {}) {
  const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text();
  seen.push(text, JSON.stringify([...r.headers]));
  let json = null; try { json = JSON.parse(text); } catch { /* SSE */ }
  return { status: r.status, headers: r.headers, text, json, code: json && json.error && json.error.code };
}
const chat = (u, gid, o = {}) => call('/chat', { token: u.token, method: 'POST', body: { group: gid, turn: o.turn || newTurn(), kind: o.kind || 'chat', request: o.request || ask() } });
const status = (u, gid) => call(`/status?group=${encodeURIComponent(gid)}`, { token: u.token });
const events = text => text.split('\n\n').filter(Boolean).map(f => ({ event: /^event: (.*)$/m.exec(f)?.[1], data: JSON.parse(/^data: (.*)$/m.exec(f)[1]) }));
const quotaOf = r => events(r.text)[0].data;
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
    const q = left => `event: quota\ndata: {"left":${left},"limit":${FREE},"tier":"basic"}\n\n`;
    assert.equal(r.text, q(FREE - 1) + OK_STREAM + q(FREE - 1));

    const rows = await usageOf(turn);
    assert.equal(rows.length, 1);
    const { at, expireAt, ms, ...row } = rows[0];
    assert.ok(at instanceof Timestamp && expireAt instanceof Timestamp && ms >= 0);
    // 321×0.10 + 157×0.50 + 2048×0.125 + 1024×0.01 = 376.84 → 377
    assert.deepEqual(row, {
      uid: u.uid, group: gid, turn, seq: 1, kind: 'receipt', tier: 'basic', model: 'claude-haiku-5-5',
      input: USAGE.start.input_tokens, output: USAGE.delta.output_tokens, cacheWrite: USAGE.start.cache_creation_input_tokens, cacheRead: USAGE.start.cache_read_input_tokens,
      images: 1, tools: 1, messages: 1, end: 'end_turn', costMicro: 377,
    });
    const t = (await db.doc(`aiTurns/${turn}`).get()).data(), m = (await db.doc(`aiMonths/${month()}`).get()).data();
    for (const s of [t, m]) assert.deepEqual([s.input, s.output, s.cacheWrite, s.cacheRead, s.costMicro, s.requests], [321, 157, 2048, 1024, 377, 1]);
    assert.equal(m.openMicro, 0);
    for (const c of ['aiUsage', 'aiTurns', 'aiGroups', 'aiUsers', 'aiMonths']) {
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
      assert.equal(r.status, 200); assert.deepEqual(quotaOf(r), { left: FREE - 1, limit: FREE, tier: 'basic' });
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
    assert.deepEqual((await status(b, gid)).json, { left: 0, limit: FREE, tier: 'basic', paused: false });
  });
  test('주인이 한 달에 받을 수 있는 모임 수를 넘은 모임은 0, 다른 주인의 모임은 그대로', async () => {
    const [a, b] = [await user(), await user()], gs = [], extra = await group(a, [b]), other = await group(b, [a]);
    for (let i = 0; i < GROUPS; i++) { gs.push(await group(a, [b])); assert.equal((await chat(i % 2 ? a : b, gs[i])).status, 200); } // 누가 묻든 주인 몫
    assert.deepEqual((await status(b, extra)).json, { left: 0, limit: 0, tier: 'basic', paused: false });
    isError(await chat(b, extra), 402, 'free_exhausted'); isError(await chat(a, extra), 402, 'free_exhausted');
    assert.equal((await chat(a, other)).status, 200);
    assert.deepEqual((await db.doc(`aiUsers/${a.uid}`).get()).data().grants[month()], gs);
  });
  test('_hub 는 사람마다 한 달 한도까지, 달이 바뀌면 다시', async () => {
    const [a, b] = [await user(), await user()];
    for (let i = 1; i <= HUB; i++) assert.deepEqual(quotaOf(await chat(a, '_hub', { kind: 'trip' })), { left: HUB - i, limit: HUB, tier: 'basic' });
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
    assert.deepEqual((await status(u, gid)).json, { left: FREE - 1, limit: FREE, tier: 'basic', paused: true });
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
    assert.deepEqual((await status(u, gid)).json, { left: FREE, limit: FREE, tier: 'basic', paused: false });
    assert.equal((await db.doc(`aiGroups/${gid}`).get()).exists, false);
    await chat(u, gid);
    assert.deepEqual((await status(u, gid)).json, { left: FREE - 1, limit: FREE, tier: 'basic', paused: false });
    assert.deepEqual((await status(u, '_hub')).json, { left: HUB, limit: HUB, tier: 'basic', paused: false });
  });
});

// 에뮬레이터는 TTL 을 돌리지 않아서 지워지는 것은 볼 수 없다. 칸의 값과 정책 파일만 본다
describe('12. 보관 기간 (expireAt)', () => {
  const get = async path => (await db.doc(path).get()).data();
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
    assert.deepEqual(Object.keys(m).sort(), ['cacheRead', 'cacheWrite', 'costMicro', 'input', 'openMicro', 'output', 'requests']); // 사람도 모임도 없음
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
    assert.deepEqual(policy.map(f => f.collectionGroup).sort(), ['aiGroups', 'aiTurns', 'aiUsage', 'aiUsers']);
    for (const f of policy) assert.deepEqual([f.fieldPath, f.indexes], ['expireAt', []]);
    const all = (await db.listCollections()).map(c => c.id).filter(n => n.startsWith('ai') && n !== 'aiMonths');
    assert.deepEqual(all.sort(), policy.map(f => f.collectionGroup).sort()); // 새 컬렉션이 생기면 여기서 걸림
    for (const { collectionGroup } of policy) {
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
    await sleep(500);
    const log = readFileSync(LOG, 'utf8');
    assert.match(log, /chat not finished/); // 함수의 로그가 이 파일에 들어오고 있음
    assert.ok(!log.includes(KEY)); assert.ok(!log.includes('PRIVATE_'));
  });
});
