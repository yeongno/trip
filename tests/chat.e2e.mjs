// 대화의 처음부터 끝까지: 진짜 화면(chat.js)과 진짜 트리거(functions/chat.js)를 함께 돌린다.
//   tests/smoke.chat.mjs 는 방 색인을 관리자 길로 써서 서버를 흉내 내고, tests/chat.server.test.mjs 는 화면 없이 트리거만 본다. 둘이 맞물리는지는 여기서만 본다.
// 실행: firebase emulators:exec --only auth,firestore,functions,hosting --project demo-uritrip "node tests/chat.e2e.mjs"
//   CLI 에 로그인해 둔 PC 에서는 XDG_CONFIG_HOME 을 빈 폴더로 (tests/chat.server.test.mjs 와 같은 까닭). 기기 설정을 넣지 않아서 푸시 시도는 없다.
//   부분만: E2E_ONLY=group,circle,dm,room,share,pics,burst,race,wipe,leave (준비는 늘 돎)
// 필요: smoke.mjs 와 같음(Chrome · 인터넷 · Java 21+) + npm --prefix functions install.
// 방 색인 · 푸시 · 정리를 이 파일이 대신 쓰는 곳은 없다. 관리자 길로 쓰는 것은 준비(멤버 · 그룹 · 친구 · 규칙 동의)뿐이고, 나머지는 읽기만 한다.
// 확인이 떨어져도 그 단계만 멈추고 다음 단계로 간다: 끝에 떨어진 것을 모아 보이고 실패로 끝낸다.
import puppeteer from 'puppeteer-core';
import { randomFillSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { BLOCK_REAL_HOSTS, guardBrowser, guardPage, guardSummary, realHits } from './guard.mjs';

const BASE = process.env.SMOKE_URL || 'http://127.0.0.1:5000/', FN = 'http://127.0.0.1:5001/demo-uritrip/asia-northeast3/ai';
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), 'shots');
const CHROME = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
if (!CHROME) { console.error('Chrome 을 찾지 못했어요. CHROME_PATH 로 위치를 알려 주세요.'); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const ONLY = (process.env.E2E_ONLY || '').split(',').filter(Boolean), T0 = Date.now();
let n = 0;
const fails = [], problems = [], pages = [], took = {};
function check(cond, msg, detail) {
  n++;
  if (cond) { console.log(`ok ${n} - ${msg}`); return; }
  fails.push(msg); console.log(`not ok ${n} - ${msg}${detail !== undefined ? `\n    ${JSON.stringify(detail).slice(0, 900)}` : ''}`);
}
/** 화면이나 서버 코드의 결함이라 지금은 떨어지는 확인. 고치면 그대로 통과함 */
async function stage(name, title, fn) {
  if (ONLY.length && !ONLY.includes(name)) return;
  console.log(`\n# ${title}`);
  const t = Date.now();
  try { await fn(); } catch (e) {
    check(false, `${title}: 끝까지 가지 못함`, String((e && e.stack) || e).split('\n').slice(0, 6).join(' | '));
    for (const [who, page] of pages) await page.screenshot({ path: join(SHOTS, `e2e-fail-${name}-${who}.png`) }).catch(() => { });
  }
  took[name] = Math.round((Date.now() - t) / 1000);
}

/* ── 에뮬레이터를 규칙 없이 보기 (owner 토큰) ── */
const ROOT = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents', owner = { Authorization: 'Bearer owner', 'content-type': 'application/json' };
const val = v => (Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : typeof v === 'boolean' ? { booleanValue: v } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'number' ? { integerValue: String(v) }
  : v && typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } } : { stringValue: String(v) });
const rest = async (path, body) => { const r = await fetch(`${ROOT}${path}`, { headers: owner, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const doc = async path => { const r = await rest(`/${path}`); return r.status === 200 ? r.json.fields || {} : null; };
const list = async path => ((await rest(`/${path}?pageSize=300`)).json.documents || []).map(d => ({ id: d.name.split('/').pop(), f: d.fields || {} }));
async function patch(path, o) {
  const mask = Object.keys(o).map(k => `updateMask.fieldPaths=${k}`).join('&');
  const r = await fetch(`${ROOT}/${path}?${mask}`, { method: 'PATCH', headers: owner, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)])) }) });
  if (!r.ok) throw new Error(`REST ${r.status}: ${await r.text()}`);
}
/** 어느 방에든 그 사람이 쓴 글이나 사진의 수 (컬렉션 그룹) */
const writtenBy = async (name, uid) => ((await rest(':runQuery', { structuredQuery: { from: [{ collectionId: name, allDescendants: true }], where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: uid } } }, select: { fields: [{ fieldPath: 'uid' }] } } })).json || []).filter(x => x.document).length;
/** 문서 아래에 남은 컬렉션 이름들 */
const under = async path => (await rest(`/${path}:listCollectionIds`, {})).json.collectionIds || [];
/** Timestamp 를 마이크로초까지 견줄 수 있는 수로 */
const micro = v => { if (!v || !v.timestampValue) return 0n; const [, s, f = ''] = /^([^.Z]+)(?:\.(\d+))?Z$/.exec(v.timestampValue); return BigInt(Date.parse(`${s}Z`)) * 1000n + BigInt(f.padEnd(6, '0').slice(0, 6)); };
async function until(what, fn, ms = 30000) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`); await sleep(100); } }
const chats = async room => (await list(`${room}/chat`)).sort((a, b) => (micro(a.f.at) < micro(b.f.at) ? -1 : 1));
const texts = async room => (await chats(room)).map(d => d.f.text.stringValue);
const index = (uid, key) => doc(`users/${uid}/rooms/${key}`);
/** 서버가 그 글로 색인을 썼는지: 그 글의 서버 시각과 쓴 사람 */
const points = (i, m) => !!(i && i.at && i.by && micro(i.at) === micro(m.f.at) && i.by.stringValue === m.f.uid.stringValue);
/** 방의 마지막 글을 모두의 색인이 가리킬 때까지. 돌려주는 값: 마지막 글과 걸린 시간. 에뮬레이터의 서버 시각은 1ms 단위라 두 사람의 마지막 글이 같은 때일 수 있고, 그때는 어느 쪽이든 맞음 */
async function fanned(room, keys, ms = 30000) {
  const t = Date.now(), list = await chats(room), m = list[list.length - 1], ends = list.filter(x => micro(x.f.at) === micro(m.f.at));
  if (ends.length > 1) console.log(`# 같은 서버 시각의 마지막 글 ${ends.length}개`);
  await Promise.all(Object.entries(keys).map(([u, k]) => until(`색인 ${k}`, async () => { const i = await index(u, k); return ends.some(x => points(i, x)); }, ms).catch(async e => { throw new Error(`${e.message}: ${JSON.stringify([await index(u, k), list.slice(-3).map(x => [x.id, x.f.at, x.f.text.stringValue])])}`); })));
  return { m, ms: Date.now() - t };
}
const authUser = async uid => { const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-uritrip/accounts:lookup', { method: 'POST', headers: owner, body: JSON.stringify({ localId: [uid] }) }); return ((await r.json().catch(() => ({}))).users || [])[0] || null; };

/* ── 화면 (smoke.mjs 의 도우미 가운데 쓰는 것만) ── */
let expectDenied = 0;
const quietDenied = async fn => { expectDenied++; try { return await fn(); } finally { await sleep(400); expectDenied--; } };
async function open(ctx, url, name) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(25000);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', e => problems.push(`[${name}] pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text(), at = /Failed to load resource/.test(t) ? String((m.location() || {}).url || '').split('?')[0] : '';
    if (expectDenied && /permission|PERMISSION_DENIED|403/i.test(t)) return;
    if (/status of (400|409)\b/.test(t) && /\/documents:commit$/.test(at)) return; // 트랜잭션의 겹침: SDK 가 다시 돌림
    problems.push(`[${name}] console.error: ${t}${at ? ` (${at})` : ''}`);
  });
  guardPage(page, name);
  page.fn = []; page.on('request', r => { if (r.url().startsWith(FN)) page.fn.push(r); });
  pages.push([name, page]);
  // 뜬 알림을 모두 모아 둠 (사라진 뒤에도 셀 수 있게)
  await page.evaluateOnNewDocument(() => { window.__got = []; document.addEventListener('DOMContentLoaded', () => { const box = document.querySelector('#toasts'); if (box) new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(x => x.nodeType === 1 && window.__got.push(x.textContent)))).observe(box, { childList: true }); }); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}
const tap = async (p, sel) => { await p.waitForSelector(sel); await p.$eval(sel, el => el.click()); };
const sheetReady = async (p, sel) => { await p.waitForSelector(sel); await sleep(200); };
const signedIn = p => p.waitForFunction(() => !document.querySelector('#app').hidden && FB.user && FB.tripsLoaded);
const onHub = p => p.waitForFunction(() => S.hub && !S.circle && !document.querySelector('#app').hidden && !!document.querySelector('#view .hub-top'));
const closeSheets = async p => { await p.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(380); };
const toHub = async p => { await closeSheets(p); await p.evaluate(() => { if (!S.hub || S.circle) goHub(); }); await onHub(p); };
const topText = p => p.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o ? o.querySelector('.sheet').textContent.replace(/\s+/g, ' ').trim() : ''; });
const topHas = (p, t) => p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.includes(t); }, {}, t);
const okBtn = async p => { await p.waitForFunction(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.querySelector('[data-ok]'); }); await sleep(150); await p.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); };
const got = p => p.evaluate(() => window.__got.filter(t => t.includes('새 메시지')));
const forget = p => p.evaluate(() => { window.__got = []; document.querySelectorAll('#toasts > *').forEach(t => t.remove()); });
const hasToast = (p, part) => p.waitForFunction(x => window.__got.some(t => t.includes(x)), {}, part);
const badge = p => p.$eval('#chat-badge', b => (b.hidden ? '' : b.textContent));
const badgeIs = (p, v) => p.waitForFunction(v => { const b = document.querySelector('#chat-badge'); return (b.hidden ? '' : b.textContent) === v; }, {}, v);
const top = '.ov.chat-ov.open', listOv = '.ov.chat-list-ov.open';
const inRoom = async p => { await p.waitForSelector(`${top} .ch-log`); await p.waitForFunction(() => { const t = document.querySelector('.ov.chat-ov .ch-top'); return t && !t.querySelector('.spin'); }); await sleep(120); };
/** 내 모임의 대화 버튼 → 목록 */
const openList = async p => { await toHub(p); await tap(p, '#chat-btn'); await sheetReady(p, `${listOv} [data-chat-list]`); };
const rows = p => p.$$eval(`${listOv} .ch-room`, els => els.map(e => [e.dataset.room, e.querySelector('.nm').textContent, e.querySelector('.ch-un').textContent]));
const rowSays = (p, key, t) => p.waitForFunction((k, t) => { const e = document.querySelector(`.ov.chat-list-ov.open .ch-room[data-room="${k}"]`); return e && e.querySelector('.ch-un').textContent === t; }, {}, key, t);
const fromList = async (p, key) => { await openList(p); await tap(p, `${listOv} [data-room="${key}"]`); await inRoom(p); };
/** 화면의 방 열기 길(openKey)로 바로 */
const enter = async (p, key) => { await p.waitForFunction(k => TripChat.openKey(k), {}, key); await inRoom(p); };
/** 그 방을 다 읽고 내 모임으로: 읽은 때가 서버의 마지막 글보다 뒤일 때까지 */
const readAll = async (p, uid, key) => { await enter(p, key); await until(`${key} 를 읽음`, async () => { const i = await index(uid, key); return !i || !i.at || i.by.stringValue === uid || (i.read && micro(i.read) > micro(i.at)); }); await badgeIs(p, ''); await toHub(p); };
const viewing = (p, key) => p.waitForFunction(k => TripChat.viewing() === k, {}, key);
const log = p => p.$$eval(`${top} .ch-m`, els => els.map(e => `${e.classList.contains('mine') ? '나:' : ''}${(e.querySelector('.ch-x') || { textContent: '[사진]' }).textContent}`));
const sees = (p, t) => p.waitForFunction(t => [...document.querySelectorAll('.ov.chat-ov.open .ch-x')].some(e => e.textContent === t), {}, t);
const send = (p, t) => p.evaluate(t => { const o = document.querySelector('.ov.chat-ov.open'), a = o.querySelector('textarea'); a.value = t; a.dispatchEvent(new Event('input', { bubbles: true })); o.querySelector('.cm-send').click(); }, t);
const sent = p => p.waitForFunction(() => !document.querySelector('.ov.chat-ov.open .ch-m.wait'));
const say = async (p, t) => { await send(p, t); await sees(p, t); await sent(p); };
/** 글(글자로 찾음, 없으면 사진 글)의 메뉴에서 고름 */
const menu = async (p, t, pick) => {
  await p.evaluate(t => { const r = [...document.querySelectorAll('.ov.chat-ov.open .ch-m')].filter(e => (t ? (e.querySelector('.ch-x') || {}).textContent === t : e.querySelector('.ch-pic'))).pop(); r.querySelector('.ch-more').click(); }, t);
  await sheetReady(p, '.ov.open:not(.chat-ov) [data-m]');
  await p.evaluate(x => [...document.querySelectorAll('.ov.open:not(.chat-ov) [data-m]')].find(e => e.textContent.trim() === x).click(), pick);
  await sleep(380);
};
const picCount = (p, k) => p.waitForFunction(k => document.querySelectorAll('.ov.chat-ov.open .ch-pic img').length === k, {}, k);
async function sendPic(p, file, t = '') {
  await (await p.$(`${top} .ch-add input`)).uploadFile(file);
  await p.waitForFunction(() => document.querySelector('.ov.chat-ov.open .ch-pics img') && !document.querySelector('.ov.chat-ov.open .ch-pics .spin'));
  if (t) await p.evaluate(t => { const a = document.querySelector('.ov.chat-ov.open textarea'); a.value = t; a.dispatchEvent(new Event('input', { bubbles: true })); }, t);
  await tap(p, `${top} .cm-send`); await sleep(100); await sent(p);
}
/** 누르면 크게: 원본을 읽은 뒤의 그림 주소 */
const viewPic = async p => {
  await p.evaluate(() => [...document.querySelectorAll('.ov.chat-ov.open .ch-pic')].pop().click());
  await p.waitForFunction(() => { const i = document.querySelector('.ov.full.open .lb-slide img'); return i && i.classList.contains('ok') && i.naturalWidth; });
  const v = await p.$eval('.ov.full.open .lb-slide img', i => ({ src: i.src, w: i.naturalWidth, h: i.naturalHeight }));
  await sleep(250); await p.evaluate(() => closeOverlay()); await sleep(380);
  return v;
};
/** 눌려 줄지 않는 그림(잡음): 줄인 원본이 규칙의 한도(70만 자) 가까이 가게 */
function noisePng(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h); randomFillSync(raw);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
const dir = join(tmpdir(), 'uritrip-chat-e2e'); mkdirSync(dir, { recursive: true });
const photo = join(dir, 'noise.png'); writeFileSync(photo, noisePng(1700, 1200));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', '--no-default-browser-check', `--host-resolver-rules=${BLOCK_REAL_HOSTS}`] });
guardBrowser(browser);

/* ══════════ 준비: 세 사람 · 모임 · 그룹 · 친구 ══════════ */
const [cA, cB, cC] = await Promise.all([1, 2, 3].map(() => browser.createBrowserContext()));
const A = await open(cA, `${BASE}?emu&as=endana`, 'A'), B = await open(cB, `${BASE}?emu&as=endbin`, 'B'), C = await open(cC, `${BASE}?emu&as=endcho`, 'C');
for (const p of [A, B, C]) { await signedIn(p); await onHub(p); }
const me = await Promise.all([A, B, C].map((p, i) => p.evaluate(async i => {
  setProfile({ name: ['정은', '서윤', '민준'][i], pic: `av:${[2, 3, 1][i]}`, quiet: true });
  await FB.F.waitForPendingWrites(FB.db);
  return { uid: myUid(), name: getMe(), photo: myPhoto() };
}, i)));
const [a, b, c] = me.map(x => x.uid), [an, bn] = me.map(x => x.name), people = us => Object.fromEntries(me.filter(x => us.includes(x.uid)).map(x => [x.uid, { name: x.name, photo: x.photo }]));
for (const u of [a, b, c]) { await until('계정 문서', () => doc(`users/${u}`)); await patch(`users/${u}`, { chatOk: 1 }); } // 대화 규칙 창은 smoke.chat 이 봄
const befriend = (x, y) => Promise.all([[x, y], [y, x]].map(([u, v]) => patch(`users/${u}/friends/${v}`, { ...people([v])[v], at: new Date() })));
await befriend(a, b); await befriend(b, c);
for (const p of [A, B, C]) await p.evaluate(() => loadFriends({ force: true }));
/** A 가 주인인 모임 */
async function mkGroup(name, kind = 'meetup') {
  const id = await A.evaluate((name, kind) => { const id = uid('여행'); createRow('여행', { 이름: name, kind, 시작일: '', 종료일: '', 인원: '', 멤버: '', 정산단위: '', 환율: '', 메모: '', 토픽: '', modules: KINDS[kind].modules.slice(), ...ownerFields(), id, 여행: id }); return id; }, name, kind);
  await until('모임', () => doc(`groups/${id}`));
  await patch(`groups/${id}`, { memberUids: [a, b, c], people: people([a, b, c]) });
  for (const p of [A, B, C]) await p.waitForFunction(id => { const g = groupById(id); return g && g.memberUids.length === 3; }, {}, id);
  return id;
}
/** A 가 그룹장인 그룹 (A · B) */
async function mkCircle(id, name) {
  await patch(`circles/${id}`, { name, memo: '', owner: a, admins: [], memberUids: [a, b], banned: [], at: Date.now() });
  for (const p of [A, B]) await p.waitForFunction(id => !!circleById(id), {}, id);
  return id;
}
const gid = await mkGroup('산책 모임'), cid = await mkCircle('e2ecircle0123456789abcde', '걷는 사람들');
const G = `groups/${gid}`, gk = `g_${gid}`, K = `circles/${cid}`, ck = `c_${cid}`, pair = [a, b].sort().join('~'), D = `dms/${pair}`;
const all = { [a]: gk, [b]: gk, [c]: gk };
const lag = []; // 글이 써진 뒤 받는 사람의 화면에 배지가 뜨기까지

/* ══════════ 1 · 5. 모임 방 ══════════ */
await stage('group', '모임 방: 보내기 → 트리거 → 색인 → 받는 화면', async () => {
  for (const p of [A, B, C]) { await toHub(p); await forget(p); }
  check(!(await list(`users/${b}/rooms`)).length && await badge(B) === '', '글이 없을 때는 색인도 배지도 없음');
  await enter(A, gk);
  const t = Date.now(); await send(A, '첫 글'); await badgeIs(B, '1'); lag.push(Date.now() - t); await badgeIs(C, '1');
  const { m } = await fanned(G, all), [ia, ib, ic] = await Promise.all([a, b, c].map(u => index(u, gk)));
  check([ia, ib, ic].every(i => points(i, m)) && m.f.uid.stringValue === a && Object.keys(ib).sort().join() === 'at,by', '멤버 모두의 색인에 그 글의 서버 시각과 쓴 사람', [ia, ib, ic, m.f.at]);
  await hasToast(B, '산책 모임에 새 메시지'); await hasToast(C, '산책 모임에 새 메시지');
  check((await got(B)).length === 1 && (await got(C)).length === 1, '방을 보고 있지 않은 사람에게 알림 한 줄 (색인은 서버에서 온 것)', [await got(B), await got(C)]);
  await sleep(800);
  check(await badge(A) === '' && !(await got(A)).length, '보낸 사람에게는 배지도 알림도 없음', [await badge(A), await got(A)]);
  await fromList(B, gk);
  await badgeIs(B, ''); await viewing(B, gk); await sees(B, '첫 글');
  await until('읽은 때', async () => { const i = await index(b, gk); return i.read && micro(i.read) > micro(i.at); });
  const ir = await index(b, gk);
  check(points(ir, m) && Object.keys(ir).sort().join() === 'at,by,read', '방을 열어 맨 아래를 보면 배지가 사라지고, 서버가 쓴 칸 옆에 읽은 때만 더해짐', ir);
  await forget(B);
  await say(A, '둘째 글'); await say(A, '셋째 글'); await sees(B, '셋째 글');
  await fanned(G, all); await sleep(3800); // 읽은 때는 3초에 한 번으로 묶임
  const m3 = (await chats(G)).pop(), i3 = await index(b, gk);
  check(points(i3, m3) && micro(i3.read) > micro(i3.at) && await badge(B) === '' && !(await got(B)).length, '보고 있는 동안 온 글: 색인이 늦게 와도 배지와 알림이 뜨지 않고 읽은 때가 따라감', [i3, await badge(B), await got(B)]);
  await say(B, 'B 의 답'); await sees(A, 'B 의 답'); await fanned(G, all); await sleep(3800);
  check(await badge(A) === '' && await badge(B) === '' && !(await got(A)).length, '둘 다 방을 보고 있으면 주고받아도 배지가 없음', [await badge(A), await badge(B)]);
  await openList(C); await rowSays(C, gk, '4개 안 읽음');
  check(JSON.stringify(await rows(C)) === JSON.stringify([[gk, '산책 모임', '4개 안 읽음']]), '한 번도 안 연 사람의 목록에는 모두가 안 읽은 수', await rows(C));
  await tap(C, `${listOv} [data-room="${gk}"]`); await inRoom(C); await badgeIs(C, '');
  await tap(C, `${top} [data-c="list"]`); await rowSays(C, gk, '');
  check(true, '방을 보고 목록으로 돌아오면 안 읽은 수가 없음');
  await openList(A); await openList(B);
  check((await rows(A))[0][2] === '' && (await rows(B))[0][2] === '', '보낸 사람과 읽은 사람의 목록에도 안 읽은 수가 없음', [await rows(A), await rows(B)]);
});

/* ══════════ 2. 그룹 방 ══════════ */
await stage('circle', '그룹 방', async () => {
  for (const p of [A, B, C]) { await toHub(p); await forget(p); }
  const c0 = await badge(B);
  await enter(A, ck); const t = Date.now(); await send(A, '그룹의 첫 글');
  await hasToast(B, '걷는 사람들에 새 메시지'); lag.push(Date.now() - t);
  const { m } = await fanned(K, { [a]: ck, [b]: ck });
  check(points(await index(a, ck), m) && points(await index(b, ck), m) && await index(c, ck) === null, '그룹 멤버의 색인만 (모임에만 같이 있는 사람에게는 없음)');
  await sleep(500);
  check(c0 === '' && await badge(B) === '1' && await badge(A) === '' && !(await got(C)).length && !(await got(A)).length, '받는 사람에게만 배지와 알림', [await badge(A), await badge(B), await got(C)]);
  await openList(B); await rowSays(B, ck, '1개 안 읽음');
  check((await rows(B))[0][0] === ck, '새 글이 온 방이 목록의 맨 위', await rows(B));
  await tap(B, `${listOv} [data-room="${ck}"]`); await inRoom(B); await sees(B, '그룹의 첫 글'); await badgeIs(B, '');
  await until('읽은 때', async () => { const i = await index(b, ck); return i.read && micro(i.read) > micro(i.at); });
  await say(B, '그룹의 답'); await sees(A, '그룹의 답'); await fanned(K, { [a]: ck, [b]: ck });
  check((await log(A)).join('|') === '나:그룹의 첫 글|그룹의 답' , '그룹 방에서도 주고받음', await log(A));
  await until('A 의 읽은 때', async () => { const i = await index(a, ck); return i.read && micro(i.read) > micro(i.at); }); await badgeIs(A, '');
});

/* ══════════ 3. 친구 1:1 ══════════ */
await stage('dm', '친구 1:1', async () => {
  for (const p of [A, B]) { await toHub(p); await forget(p); }
  await tap(A, '#fr-btn'); await sheetReady(A, `.ov.open [data-fr-chat="${b}"]`); await tap(A, `.ov.open [data-fr-chat="${b}"]`); await inRoom(A);
  const t = Date.now(); await send(A, '둘만의 글'); await hasToast(B, `${an}님의 새 메시지`); lag.push(Date.now() - t);
  const keys = { [a]: `d_${b}`, [b]: `d_${a}` }, { m } = await fanned(D, keys);
  check(points(await index(a, `d_${b}`), m) && points(await index(b, `d_${a}`), m) && await index(a, `d_${a}`) === null && await index(b, `d_${b}`) === null, '두 사람의 색인 열쇠는 서로 상대의 uid');
  await badgeIs(B, '1');
  await B.evaluate(() => [...document.querySelectorAll('#toasts button')].find(x => x.textContent === '보기').click()); await inRoom(B); await sees(B, '둘만의 글');
  check(await B.$eval(`${top} h3`, e => e.textContent) === an && await A.$eval(`${top} h3`, e => e.textContent) === bn, '알림의 ‘보기’로 같은 방. 양쪽 창의 이름은 서로 상대');
  await badgeIs(B, ''); await say(B, '둘만의 답'); await sees(A, '둘만의 답'); await fanned(D, keys); await sleep(3800);
  check(await badge(A) === '' && await badge(B) === '', '주고받은 뒤 양쪽 모두 배지 없음', [await badge(A), await badge(B)]);
  await openList(A); await openList(B);
  check((await rows(A)).some(x => x[0] === `d_${b}` && x[1] === bn && !x[2]) && (await rows(B)).some(x => x[0] === `d_${a}` && x[1] === an && !x[2]), '양쪽 목록에 서로의 이름으로', [await rows(A), await rows(B)]);
  // 끊기: 화면에서
  await enter(B, `d_${a}`);
  await toHub(A); await tap(A, '#fr-btn'); await sheetReady(A, `.ov.open [data-fr-menu="${b}"]`); await tap(A, `.ov.open [data-fr-menu="${b}"]`); await sheetReady(A, '.ov.open [data-m="out"]'); await tap(A, '.ov.open [data-m="out"]');
  await topHas(A, '친구를 끊을까요?'); await okBtn(A); await hasToast(A, '친구를 끊었어요');
  const was = await index(a, `d_${b}`), n0 = (await chats(D)).length;
  await quietDenied(async () => { await send(B, '끊긴 뒤의 글'); await B.waitForSelector(`${top} .ch-m.fail`); await B.waitForFunction(() => document.querySelector('.ov.chat-ov .ch-form').hidden); });
  await sleep(1000);
  check((await chats(D)).length === n0 && JSON.stringify(await index(a, `d_${b}`)) === JSON.stringify(was) && (await topText(B)).includes('친구가 아니라서 보낼 수 없어요') && (await log(B)).includes('둘만의 글'), '끊긴 사람(창을 열어 둔 채): 보내기가 막히고 입력 줄이 바뀜. 지난 글과 색인은 그대로', await log(B));
  await enter(A, `d_${b}`);
  check(await A.$eval(`${top} .ch-form`, e => e.hidden) && (await log(A)).join('|') === '나:둘만의 글|둘만의 답', '끊은 사람: 지난 글만 보이고 쓸 수 없음', await log(A));
  await quietDenied(async () => {
    const r = await A.evaluate(async (path, mid) => { const { F, db } = FB; try { await F.setDoc(F.doc(db, ...path.split('/'), 'chat', mid), { uid: myUid(), at: F.serverTimestamp(), expireAt: F.Timestamp.fromMillis(Date.now() + 180 * 864e5), text: '화면을 거치지 않은 글' }); return 'ok'; } catch (e) { return e.code; } }, D, `${Math.floor(Date.now() / 1000)}_${a}`);
    check(r === 'permission-denied', '화면을 거치지 않아도 규칙이 거절', r);
  });
  await befriend(a, b); for (const p of [A, B]) await p.evaluate(() => loadFriends({ force: true }).then(frChanged));
  await A.waitForFunction(() => !document.querySelector('.ov.chat-ov .ch-form').hidden);
  if (await B.$(`${top} .ch-m.fail [data-c="toss"]`)) await tap(B, `${top} .ch-m.fail [data-c="toss"]`);
  await toHub(B); await say(A, '다시 친구'); await fanned(D, keys); await badgeIs(B, '1');
  check((await texts(D)).join('|') === '둘만의 글|둘만의 답|다시 친구', '다시 친구가 되면 같은 방에서 이어짐', await texts(D));
  await fromList(B, `d_${a}`); await badgeIs(B, '');
});

/* 사람을 고른 방. 참여와 초대 함수도 화면에서 호출한다. */
await stage('room', '대화방 전환, 친구와 그룹 및 모임 멤버를 골라 초대', async () => {
  for (const p of [A, B, C]) { await toHub(p); await forget(p); }
  const maker = '.chat-maker-ov.open', sw = '.chat-switch-ov.open', invite = '.chat-invite-ov.open';
  const field = async (p, sel, v) => p.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const name = '토요일 숲길 산책', draft = '돌아와서 이어 쓰기';
  const viewport = async (p, width, height, theme) => {
    await p.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
    await sleep(380);
  };
  const shot = async (p, scene) => {
    await sleep(350);
    const issues = await p.evaluate(() => {
      const ov = overlays[overlays.length - 1].el, sheet = ov.querySelector('.sheet');
      return [sheet, ...ov.querySelectorAll('.sheet-b, .sheet-f, button, input, select')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width && (r.right > innerWidth + 1 || r.left < -1 || (el.matches('button,input,select') && r.height < 43.5)
          || (el.matches('.sheet,.sheet-b,.sheet-f') && el.scrollWidth > el.clientWidth + 1));
      }).map(el => el.className);
    });
    check(!issues.length, `${scene} 가로 넘침 없이 터치 영역 44px 이상`, issues);
    await p.screenshot({ path: join(SHOTS, `e2e-room-${scene}.png`) });
  };
  await A.evaluate(id => openGroup(id), gid); await A.waitForFunction(id => !S.hub && S.trip === id, {}, gid);
  await tap(A, '#chat-btn'); await inRoom(A); await viewing(A, gk);
  await tap(A, `${top} [data-c=create]`); await sheetReady(A, `${maker} [data-person="${c}"]`);
  check(await A.$eval(`${maker} [data-source=g]`, b => b.getAttribute('aria-pressed') === 'true'), '모임에서 새 방을 열면 그 모임 멤버부터 보임');
  await A.keyboard.press('Escape'); await viewing(A, gk); await toHub(A);
  await openList(A); await tap(A, `${listOv} [data-create]`); await sheetReady(A, maker);
  check(await A.$eval(`${maker} [data-submit]`, b => b.disabled), '전체 대화 목록에서도 새 방을 만들 수 있고 아무도 고르지 않으면 만들지 않음');
  await toHub(A);
  await A.evaluate(id => showCircle(id), cid); await A.waitForFunction(id => S.circle === id, {}, cid);
  await tap(A, '#chat-btn'); await inRoom(A); await viewing(A, ck);
  await field(A, `${top} textarea`, draft);
  await tap(A, `${top} [data-c=create]`); await sheetReady(A, `${maker} [data-person="${b}"]`);
  const active = p => p.$eval(`${maker} [data-source][aria-pressed=true]`, b => b.dataset.source);
  check(await active(A) === 'c', '그룹 대화에서 새 방을 열면 그 그룹 멤버부터 보임');
  await field(A, `${maker} [name=roomName]`, name);
  await tap(A, `${maker} [data-source=f]`); await tap(A, `${maker} [data-person="${b}"]`);
  await tap(A, `${maker} [data-source=c]`);
  check(await A.$eval(`${maker} [data-person="${b}"]`, e => e.getAttribute('aria-checked')) === 'true', '친구와 그룹에 함께 있는 사람은 같은 선택');
  await tap(A, `${maker} [data-source=g]`);
  await field(A, `${maker} input[type=search]`, me[2].name);
  check(await A.$$eval(`${maker} [data-person]`, els => els.length) === 1, '모임 멤버 이름 검색');
  await tap(A, `${maker} [data-person="${c}"]`); await field(A, `${maker} input[type=search]`, '');
  await tap(A, `${maker} [data-remove="${b}"]`); await tap(A, `${maker} [data-source=c]`);
  await tap(A, `${maker} [data-person="${b}"]`); await tap(A, `${maker} [data-source=g]`);
  check(await A.$$eval(`${maker} [data-remove]`, els => els.length) === 2, '모임과 그룹에서 고른 두 명만 남음');
  await viewport(A, 360, 640, 'light'); await shot(A, 'pick-360');
  const fits = await A.evaluate(() => {
    const ov = overlays[overlays.length - 1].el, vv = visualViewport;
    Object.defineProperty(vv, 'height', { configurable: true, value: 320 });
    vv.dispatchEvent(new Event('resize'));
    const b = ov.querySelector('[data-submit]').getBoundingClientRect(), body = ov.querySelector('.sheet-b');
    const ok = b.bottom <= 320 && b.top > 0 && body.clientHeight > 80;
    delete vv.height; vv.dispatchEvent(new Event('resize'));
    return ok;
  });
  check(fits, '화면 키보드가 절반을 가릴 때도 만드는 버튼이 보임');
  await viewport(A, 960, 800, 'dark'); await shot(A, 'pick-960-dark');
  await viewport(A, 430, 830, 'light'); await shot(A, 'pick-430');
  await tap(A, `${maker} [data-submit]`);
  await A.waitForFunction(() => TripChat.viewing().startsWith('r_'), { timeout: 40000 });
  const key = await A.evaluate(() => TripChat.viewing()), path = 'chatRooms/' + key.slice(2);
  await shot(A, 'waiting');
  check(await A.$eval(`${top} [data-c=members]`, e => e.querySelector('use')?.getAttribute('href') === '#i-chat-members'
    && e.getAttribute('aria-label').includes('참여자 1명')) && (await topText(A)).includes('수락 대기 2명'), '초대방 상단의 참여자 그림과 수락 대기 인원');
  await viewport(A, 360, 640, 'light'); await shot(A, 'waiting-360');
  check(await A.$eval(`${top} .ch-wait`, e => e.clientWidth >= e.scrollWidth && e.innerText.includes('2명')), '작은 화면에서도 대기 인원까지 보임');
  await viewport(A, 430, 830, 'light');
  await badgeIs(B, '1'); await badgeIs(C, '1');
  check((await index(b, key)).invite.stringValue === a && (await index(c, key)).invite.stringValue === a, '초대만 받은 사람은 색인에 초대가 있고 방의 멤버는 아님');
  await tap(A, `${top} [data-c=switch]`); await sheetReady(A, `${sw} [data-room="${ck}"]`);
  check((await topText(A)).includes('쓰던 글') && (await topText(A)).includes('현재 방'), '빈 방에서도 지금 방과 쓰던 글 구별');
  await shot(A, 'switch');
  await field(A, `${sw} input[type=search]`, '걷는');
  check(await A.$$eval(`${sw} [data-room]`, els => els.length) === 1, '대화방 검색');
  await tap(A, `${sw} [data-room="${ck}"]`); await viewing(A, ck);
  check(await A.$eval(`${top} textarea`, el => el.value) === draft, '대화방을 바꿔도 초안 유지');
  await field(A, `${top} textarea`, '');
  await tap(A, `${top} [data-c=switch]`); await tap(A, `${sw} [data-room="${key}"]`); await viewing(A, key);
  await say(A, '이번 주 토요일 아홉 시에 만날까요?');
  await openList(B); await tap(B, `${listOv} [data-invite="${key}"]`); await sheetReady(B, invite);
  await shot(B, 'invitation');
  check(!(await topText(B)).includes('토요일 아홉 시') && (await topText(B)).includes('이전 메시지'), '초대장에서 본문 대신 이전 메시지 공개 범위를 안내');
  await tap(B, `${invite} [data-answer=accept]`); await viewing(B, key); await sees(B, '이번 주 토요일 아홉 시에 만날까요?');
  await openList(C); await tap(C, `${listOv} [data-invite="${key}"]`); await tap(C, `${invite} [data-answer=decline]`);
  await badgeIs(C, ''); await until('거절', async () => !await index(c, key));
  await say(B, '좋아요. 정문에서 봐요.'); await sees(A, '좋아요. 정문에서 봐요.');
  await fanned(path, { [a]: key, [b]: key });
  check(!await index(c, key) && !await C.evaluate(k => TripChat.openKey(k), key), '거절한 사람은 색인과 대화에서 제외');
  await shot(A, 'chat');
  // 초대받을 기기에서 대화를 끈 뒤 재시작해 알림을 연다. 기기의 이전 색인에는 방이 없다.
  await closeSheets(C); await C.evaluate(() => TripChat.drop());
  await A.tap(`${top} [data-c=members] .ch-context`); await tap(A, '.chat-members-ov.open [data-more]');
  await tap(A, `${maker} [data-source=g]`); await tap(A, `${maker} [data-person="${c}"]`);
  await tap(A, `${maker} [data-submit]`); await until('다시 초대', async () => (await index(c, key))?.invite?.stringValue === a);
  await closeSheets(A); await enter(A, key);
  await C.reload({ waitUntil: 'domcontentloaded' }); await C.waitForFunction(() => window.TripChat && MODE === 'live');
  check(await C.evaluate(async k => (await TripChat.roomKeys()).includes(k) && TripChat.openKey(k), key), '재시작 뒤 초대 알림으로 열 때는 참여하기 전 초대장만 보임');
  await tap(C, `${invite} [data-answer=accept]`);
  await viewing(C, key); await sees(C, '좋아요. 정문에서 봐요.');
  await sendPic(C, photo, '지난 산책'); await picCount(A, 1); await picCount(B, 1);
  await fanned(path, { [a]: key, [b]: key, [c]: key });
  check(true, '추가 초대와 사진도 참여한 방에서만 주고받음');
  for (const [p, u] of [[A, a], [B, b], [C, c]]) {
    await tap(p, `${top} [data-c=menu]`); await tap(p, '.ov.open [data-m=leave]'); await okBtn(p);
    await until('나가기', async () => !await index(u, key)); await p.waitForFunction(() => !document.querySelector('.ov.chat-ov.open'));
    await toHub(p); await forget(p);
  }
  await until('마지막 사람 뒤 정리', async () => !(await chats(path)).length && !(await list(path + '/chatPics')).length);
  await viewport(A, 390, 844, 'light');
  check(true, '방장이 먼저 나가도 마지막 사람까지 나갈 수 있고 글과 사진도 지워짐');
});

/* 공유. 원본은 A와 B의 모임, 초대방은 C도 참여한다. */
await stage('share', '피드와 일정 공유, 새 방과 기존 방, 멤버 권한', async () => {
  for (const p of [A, B, C]) { await toHub(p); await forget(p); }
  const group = await mkGroup('한강 나들이'), source = 'groups/' + group, dest = 'g_' + group;
  await patch(source, { memberUids: [a, b], people: people([a, b]) });
  await C.waitForFunction(g => !groupById(g), {}, group);
  const post = 'post-outing', plan = 'plan-outing', day = await A.evaluate(() => {
    const d = pd(TODAY); d.setDate(d.getDate() + 8); return ymd(d);
  });
  const feedKey = `feed.${group}.${post}`, planKey = `plan.${group}.${plan}`;
  const seed = async (id, data, path = source) => {
    const res = await fetch(`${ROOT}/${path}/rows/${id}`, { method: 'PATCH', headers: owner, body: JSON.stringify(val(data).mapValue) });
    if (!res.ok) throw new Error(await res.text());
  };
  const photo = 'data:image/webp;base64,' + readFileSync(new URL('../img/cover-coast.webp', import.meta.url)).toString('base64');
  const pic = await fetch(`${ROOT}/${source}/photos/photo-spring`, { method: 'PATCH', headers: owner,
    body: JSON.stringify({ fields: { uid: val(a), post: val(post), mime: val('image/webp'), data: { bytesValue: photo.split(',')[1] }, w: val(960), h: val(480) } }) });
  if (!pic.ok) throw new Error(await pic.text());
  const story = '지난 여행 사진을 모아 봤어요. 다음에도 같이 가요!';
  const postData = { tab: '피드', uid: a, 작성자: an, 작성시각: new Date().toISOString(), 본문: story, 좋아요: [],
    사진정보: JSON.stringify([{ id: 'photo-spring', t: photo, w: 960, h: 480 }]) };
  const planData = { tab: '일정', 제목: '벚꽃길 산책', 장소: '여의도 한강공원', 시간: '15:30', 날짜: day, 메모: '정문에서 만나요' };
  await seed(post, postData); await seed(plan, planData);
  await seed('note-outing', { tab: '공지', uid: a, 제목: '모이는 시간', 본문: '시간을 확인해 주세요.', 작성시각: postData.작성시각 });
  await seed('poll-outing', { tab: '투표', uid: a, 질문: '언제 만날까요?', 선택지: ['낮', '저녁'], 진행: '열림', 작성시각: postData.작성시각 });
  await seed('share-wallet', { tab: '공유', uid: a, 종류: '계좌', 제목: '회비' });
  await seed('share-place', { tab: '공유', uid: a, 종류: '장소', 제목: '나무 그늘' });
  const sheet = '.pass-ov.open', maker = '.chat-maker-ov.open', invite = '.chat-invite-ov.open', detail = '.pass-view-ov.open';
  const from = key => `#view [data-pass="${key}"]`, target = key => `${sheet} [data-target="${key}"]`;
  const shared = key => `${top} .ch-shared[data-ref="${key}"]`;
  const openShare = async key => { await tap(A, from(key)); await sheetReady(A, sheet + ' [data-send]'); };
  const shot = async (p, name) => {
    await sleep(330);
    const bad = await p.evaluate(() => {
      const root = overlays.at(-1)?.el || document.querySelector('#view');
      return [...root.querySelectorAll('.sheet,.sheet-b,.sheet-f,.pass-btn,.pass-targets,.pass-person,.pass-note input,.pass-ov button,.ch-shared')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width && (r.left < -1 || r.right > innerWidth + 1 || (el.matches('button,input') && r.height < 43.5)
          || el.matches('.sheet,.sheet-b,.sheet-f,.pass-targets') && el.scrollWidth > el.clientWidth + 1);
      }).map(el => [el.className, el.offsetWidth, el.offsetHeight, el.scrollWidth]);
    });
    check(!bad.length, `${name} 공유창 크기와 터치 영역`, bad);
    await p.screenshot({ path: join(SHOTS, `e2e-share-${name}.png`) });
  };
  const viewport = async (width, height, theme) => {
    await A.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await A.evaluate(x => { document.documentElement.dataset.theme = x; }, theme); await sleep(250);
  };
  await A.evaluate(g => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async d => { window.__shared = d; } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = t; } } });
    openGroup(g, { tab: 'feed' });
  }, group);
  await A.waitForSelector(from(feedKey)); await A.waitForSelector('#post-' + post + ' img[data-pid].ok'); await shot(A, 'feed');
  await openShare(feedKey);
  check(await A.$eval(sheet + ' [data-send]', b => b.disabled) && (await topText(A)).includes(story), '보내기 전의 미리보기와 빈 선택');
  await tap(A, sheet + ' [data-copy]'); await tap(A, sheet + ' [data-external]');
  const url = await A.evaluate(() => window.__copied);
  check(url === `https://uri-trip-yeongno.web.app/?item=${feedKey}` && await A.evaluate(() => window.__shared.url === window.__copied && !window.__shared.text.includes('지난 여행')), '복사와 다른 앱에 보내기는 초대 코드와 원문 없는 같은 링크');
  const visitor = await browser.createBrowserContext();
  try {
    const tab = await visitor.newPage();
    guardPage(tab, 'in-app');
    // smoke.mjs와 같이 모바일 환경의 Google 로그인 스크립트 미리 받기를 막는다.
    await tab.evaluateOnNewDocument(() => { window.gapi = { load: (m, o) => setTimeout(() => o?.ontimeout?.(), 0) }; });
    await tab.setViewport({ width: 360, height: 690, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await tab.setUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36 KAKAOTALK 10.8.0');
    await tab.goto(BASE + '?emu&item=' + feedKey, { waitUntil: 'domcontentloaded' });
    await tab.waitForSelector('#gate:not([hidden]) [data-action="copy-entry"]');
    const state = await tab.evaluate(() => ({
      out: new URL(document.querySelector('#gate a.btn').href).searchParams.get('url'), copy: entryURL(),
      key: new URLSearchParams(location.search).get('item'), text: document.querySelector('#gate').textContent,
    }));
    check(state.out === url && state.copy === url && state.key === feedKey, '카카오톡 안에서 브라우저로 이동하거나 주소를 복사해도 원본 위치 유지');
    check(state.text.includes('공유받은 피드 글') && !state.text.includes(story), '로그인 전에는 원문이 보이지 않음');
    await tab.screenshot({ path: join(SHOTS, 'e2e-share-inapp.png') });
  } finally { await visitor.close(); }
  check(await A.evaluate(url => {
    const prefix = url.split('?')[0] + '?item=';
    return [url + '&join=abc', url + '/other', url.replace('.web.app', '.web.app.example.com'), prefix + 'day.g.2027-02-29',
      prefix + 'plans.g.other', prefix + 'account.g.x', prefix + 'constructor.g.x'].every(x => !TripShare.fromText(x));
  }, url), '다른 주소, 잘못된 날짜와 지원하지 않는 항목은 카드가 되지 않음');
  await forget(A);
  await tap(A, target(dest)); await tap(A, target('d_' + b));
  await A.type(sheet + ' [type=search]', bn);
  check(await A.$$eval(sheet + ' [data-target]', els => els.length) === 1 && (await topText(A)).includes('2곳에 보내기'), '검색 중에 다른 방의 선택도 유지');
  await A.$eval(sheet + ' [type=search]', el => { el.value = ''; el.dispatchEvent(new Event('input')); });
  await A.type(sheet + ' .pass-note input', '이 사진 같이 봐요');
  await viewport(360, 680, 'light'); await shot(A, 'picker');
  await viewport(320, 568, 'light'); await shot(A, 'compact');
  await viewport(960, 800, 'dark'); await shot(A, 'desktop');
  await viewport(390, 844, 'light');
  await tap(A, sheet + ' [data-send]');
  await until('두 곳에 공유', async () => (await texts(source)).some(t => t.endsWith(url)) && (await texts(D)).some(t => t.endsWith(url)));
  check((await texts(source)).at(-1) === '이 사진 같이 봐요\n' + url, '기존 모임과 친구에게 메시지와 링크만 보냄');
  await enter(B, dest); await B.waitForSelector(shared(feedKey) + ' img');
  await shot(B, 'card'); await tap(B, shared(feedKey)); await sheetReady(B, detail);
  check((await topText(B)).includes(story), '받은 피드 카드에서 본문 보기');
  await tap(B, detail + ' [data-photo]'); await B.waitForSelector('.ov.full.open .lb-slide img.ok');
  check(true, '공유한 사진 원본 확대'); await B.keyboard.press('Escape'); await sleep(400);
  await tap(B, detail + ' [data-jump]'); await B.waitForSelector('#post-' + post + '.pass-hit');
  check(true, '같은 모임의 해당 피드 글로 이동');
  await toHub(B); await enter(B, 'd_' + a); await B.waitForSelector(shared(feedKey)); await sleep(500); await toHub(B);
  await A.evaluate(() => setTab('plan')); await A.waitForSelector(from(planKey)); await shot(A, 'plan');
  await openShare('day.' + group + '.' + day); await topHas(A, '하루 일정'); await closeSheets(A);
  await openShare('plans.' + group + '.all'); await topHas(A, '전체 일정'); await closeSheets(A);
  check(true, '하루 일정과 전체 일정도 따로 공유');
  await openShare(planKey); await tap(A, sheet + ' [data-fill]');
  const note = await A.$eval(sheet + ' .pass-note input', el => el.value);
  check(note.includes(planData.제목) && note.includes('15:30') && !note.includes(planData.메모), '요약은 시간·장소만, 메모 제외');
  await A.$eval(sheet + ' .pass-note input', el => { el.value = '토요일에 함께 걸어요'; el.dispatchEvent(new Event('input')); });
  await tap(A, sheet + ' [data-make]'); await sheetReady(A, maker);
  check((await topText(A)).includes('토요일에 함께 걸어요'), '새 방에서 보낼 내용도 초대하기 전에 미리 보여 줌');
  await A.keyboard.press('Escape'); await sleep(360);
  check(await A.$eval(sheet + ' .pass-note input', e => e.value) === '토요일에 함께 걸어요', '새 방 만들기를 취소해도 문구 유지');
  await tap(A, sheet + ' [data-make]'); await sheetReady(A, maker);
  await tap(A, `${maker} [data-person="${b}"]`);
  await A.select(maker + ' select', gk);
  await tap(A, `${maker} [data-person="${c}"]`);
  await A.type(maker + ' [name=roomName]', '주말 산책'); await shot(A, 'new');
  await tap(A, maker + ' [data-submit]');
  await A.waitForFunction(() => TripChat.viewing().startsWith('r_'), { timeout: 40000 });
  const roomKey = await A.evaluate(() => TripChat.viewing()), path = 'chatRooms/' + roomKey.slice(2);
  await until('첫 메시지', async () => (await chats(path)).length);
  const first = await texts(path);
  check(first.length === 1 && first[0] === '토요일에 함께 걸어요\nhttps://uri-trip-yeongno.web.app/?item=' + planKey, '새로 만든 방의 첫 메시지로 일정 공유, 원본 제목·메모 복사 없음');
  for (const p of [B, C]) {
    await openList(p); await tap(p, `${listOv} [data-invite="${roomKey}"]`);
    check(!(await topText(p)).includes(planData.제목), '초대 수락 전에는 공유 카드도 없음');
    await tap(p, invite + ' [data-answer=accept]'); await viewing(p, roomKey);
  }
  await B.waitForFunction(t => document.querySelector('.ch-shared')?.textContent.includes(t), {}, planData.제목);
  await C.waitForFunction(() => document.querySelector('.ch-shared')?.textContent.includes('원본을 볼 수 없어요'));
  check(!(await topText(C)).includes(planData.장소) && (await topText(C)).includes('함께 걸어요'), '원본 모임 밖 친구는 직접 쓴 문구만 봄');
  await tap(C, shared(planKey)); await hasToast(C, '볼 권한'); check(!await C.$(detail), '카드를 눌러도 비공개 모임에 가입하거나 일정이 열리지 않음');
  await shot(B, 'received'); await tap(B, shared(planKey)); await sheetReady(B, detail);
  check((await topText(B)).includes(planData.메모), '모임 멤버는 실제 일정의 메모까지 확인');
  await tap(B, detail + ' [data-jump]'); await B.waitForSelector(`#view .tl-w.pass-hit[data-pid="${plan}"]`);
  await B.goto(BASE + '?emu&as=endbin&item=' + planKey, { waitUntil: 'domcontentloaded' }); await signedIn(B);
  await B.waitForSelector(`#view .tl-w.pass-hit[data-pid="${plan}"]`);
  check(!new URL(B.url()).searchParams.has('item'), '공유 링크로 재시작하면 원하는 일정으로 이동 후 주소 정리');
  await seed(plan, { ...planData, 제목: '변경된 산책 일정' });
  await tap(A, shared(planKey)); await sheetReady(A, detail);
  check((await topText(A)).includes('변경된 산책 일정'), '공유 뒤 수정된 원본을 다시 읽음');
  await closeSheets(A);
  await A.evaluate(() => setTab('plan'));
  await openShare(planKey);
  await tap(A, target(roomKey)); await tap(A, sheet + ' [data-send]');
  await until('기존 초대방에 보내기', async () => (await chats(path)).length === 2);
  check((await texts(path))[1] === first[0].split('\n')[1], '이미 있는 초대방에 문구 없이 공유');
  await A.evaluate(() => setTab('notice')); await tap(A, '#view [data-action=notice]');
  await tap(A, '.ov.open [data-pass^="notice."]'); await sheetReady(A, sheet); await closeSheets(A);
  await A.evaluate(() => setTab('poll')); await openShare('poll.' + group + '.poll-outing'); await closeSheets(A);
  await A.evaluate(() => setTab('share')); await openShare('share.' + group + '.share-place'); await closeSheets(A);
  check(!await A.$('[data-pass$=".share-wallet"]'), '공지·투표·공유함에 공유 버튼, 계좌는 제외');
  await A.evaluate(() => openInvite()); await tap(A, '.ov.open [data-inv=chat]'); await sheetReady(A, sheet);
  check((await topText(A)).includes('모임 초대 링크'), '초대 링크를 보낼 때 가입 권한을 별도로 안내');
  await tap(A, target(roomKey)); await tap(A, sheet + ' [data-send]');
  await until('초대 링크 보내기', async () => (await texts(path)).length === 3);
  check((await texts(path))[2].startsWith('https://uri-trip-yeongno.web.app/?join=' + group + '.'), '모임 초대만 가입용 링크로 전달');
  await closeSheets(A);
  await A.evaluate(id => openCircleInvite(id), cid); await tap(A, '.ov.open [data-ci=chat]'); await sheetReady(A, sheet);
  check((await topText(A)).includes('그룹 참가 신청'), '그룹의 신청 링크도 대화방으로 공유');
  await closeSheets(A);
  for (const [p, u] of [[A, a], [B, b], [C, c]]) {
    await toHub(p); await enter(p, roomKey);
    await tap(p, top + ' [data-c=menu]'); await tap(p, '.ov.open [data-m=leave]'); await okBtn(p);
    await until('나가기', async () => !await index(u, roomKey)); await toHub(p); await forget(p);
  }
  await A.evaluate(g => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    openGroup(g, { tab: 'feed' });
  }, group);
  await openShare(feedKey);
  check(await A.$eval(sheet + ' [data-external]', el => !el.offsetWidth), '기기 공유가 없을 때 중복된 복사 버튼은 숨김');
  await A.type(sheet + ' .pass-note input', '한강');
  await tap(A, sheet + ' [data-external]');
  check(await A.evaluate(() => window.__copied) === '한강\n' + url, '기기 공유가 없을 때 덧붙인 메시지와 주소를 함께 복사');
  await toHub(A);
  await A.evaluate(() => { delete navigator.share; delete navigator.clipboard; });
  await A.evaluate(([url, group, day]) => TripShare.view(TripShare.fromText(url.split('=')[0] + '=day.' + group + '.' + day)), [url, group, day]);
  await A.waitForSelector('#day-' + day + '.pass-hit');
  check(true, '하루 일정 링크를 누르면 해당 날짜로 이동');
  await toHub(A);
  // 모임 밖에 있는 그룹 멤버도 그룹 전체 글로 공개된 원본 사진만 볼 수 있다.
  await patch(K, { memberUids: [a, b, c] });
  try {
    await C.waitForFunction(cid => !!circleById(cid), {}, cid);
    await patch(source, { circle: cid, circleNo: 1, next: { date: day, title: planData.제목, time: '15:30' } });
    await seed(post, { ...postData, 폭: cid, 폭번: 1 });
    await A.waitForFunction((g, c) => groupById(g)?.circle === c, {}, group, cid);
    await A.evaluate(c => showCircle(c, { tab: 'plan' }), cid);
    await openShare(planKey);
    check((await topText(A)).includes('변경된 산책 일정'), '그룹 일정 모아 보기에서도 해당 모임의 일정 공유');
    await toHub(A);
    await C.evaluate(url => TripShare.view(TripShare.fromText(url)), url);
    await sheetReady(C, detail);
    check(!(await C.$(detail + ' [data-jump]')), '모임에 속하지 않은 그룹 멤버에게 모임 이동 버튼은 숨김');
    await tap(C, detail + ' [data-photo]'); await C.waitForSelector('.ov.full.open .lb-slide img.ok');
    check(true, '그룹 피드에 들르지 않아도 공유된 그룹 전체 사진을 열 수 있음');
    await toHub(C);
  } finally {
    await seed(post, postData);
    await patch(source, { circle: '' });
    await patch(K, { memberUids: [a, b] });
  }
  const trip = await mkGroup('자전거 여행', 'trip'), rows = [
    ['todo', '준비', { 할일: '자전거 준비', 기한: day }],
    ['stay', '숙소', { 숙소명: '초록빛 숙소', 체크인: day }],
    ['air', '항공', { 편명: '우리 항공편', 구간: '가는 편', 날짜: day, 출발시각: '09:00' }],
    ['tour', '투어', { 투어명: '한강 자전거', 날짜: day, 시간: '13:00' }],
  ];
  for (const [k, tab, data] of rows) await seed(k, { tab, ...data, 메모: '개인 메모' }, 'groups/' + trip);
  await A.evaluate(g => openGroup(g, { tab: 'prep' }), trip);
  await A.waitForFunction(() => rowsOf('투어').length === 1);
  for (const [k, tab, data] of rows) {
    const key = [k, trip, k].join('.'), sel = `.ov.open [data-pass="${key}"]`;
    await A.evaluate((t, id) => openForm(t, id), tab, k);
    await tap(A, sel); await sheetReady(A, sheet + ' [data-copy]');
    const preview = await topText(A);
    await closeSheets(A);
    await A.evaluate(key => TripShare.view(TripShare.fromText('https://uri-trip-yeongno.web.app/?item=' + key)), key);
    await tap(A, detail + ' [data-jump]'); await A.waitForSelector(sel);
    check(preview.includes(Object.values(data)[0]) && !preview.includes('개인 메모'), tab + ' 항목 공유, 메모 없는 미리보기와 원본 다시 열기');
    await closeSheets(A);
  }
  await toHub(A);
});

/* ══════════ 4. 사진 글 · 신고 ══════════ */
await stage('pics', '사진 글과 신고', async () => {
  await readAll(A, a, gk); for (const p of [A, B, C]) { await toHub(p); await forget(p); }
  await enter(B, gk); await sendPic(B, photo, '사진에 붙인 글');
  const { m } = await fanned(G, all), o = await doc(`${G}/chatPics/${m.id}`), data = o && o.data.stringValue;
  check(o && o.uid.stringValue === b && micro(o.at) === micro(m.f.at) && o.expireAt.timestampValue === m.f.expireAt.timestampValue && m.f.pic.mapValue.fields.thumb.stringValue.length <= 16000 && data.length <= 700000, '글과 원본이 같은 id · 같은 서버 시각으로 (한 묶음)', o && [Object.keys(o), data.length]);
  console.log(`# 원본 ${data.length}자 · 작은 그림 ${m.f.pic.mapValue.fields.thumb.stringValue.length}자`);
  check(data.length > 350000, '한도(70만 자)에 가까운 원본도 규칙을 지나감 (에뮬레이터)', data.length);
  await badgeIs(A, '1'); await fromList(A, gk); await picCount(A, 1);
  const v = await viewPic(A), pf = m.f.pic.mapValue.fields;
  check(v.src === data && v.w === +pf.w.integerValue && v.h === +pf.h.integerValue, '받는 사람이 누르면 서버의 원본 그대로 크게', [v.w, v.h]);
  // 신고 → 사본
  const report = async (p, t) => { await menu(p, t, '신고'); await sheetReady(p, '.ov.open textarea[name="why"]'); await okBtn(p); await hasToast(p, '신고했어요.'); };
  await report(A, '사진에 붙인 글');
  const rid = `${gk}_${m.id}_${a}`, copy = await until('신고의 사본', () => doc(`reports/${rid}/chatPics/${m.id}`)), rep = await doc(`reports/${rid}`);
  check(copy.data.stringValue === data && Object.keys(copy).sort().join() === 'at,data,expireAt,thumb' && copy.thumb.stringValue === m.f.pic.mapValue.fields.thumb.stringValue && copy.expireAt.timestampValue === rep.expireAt.timestampValue, '신고하면 트리거가 원본과 작은 그림을 신고 아래로 복사 (쓴 사람 칸 없이, 신고와 같은 보관 기한)', Object.keys(copy));
  await menu(B, '사진에 붙인 글', '지우기'); await okBtn(B); await picCount(A, 0);
  check(await doc(`${G}/chat/${m.id}`) === null && await doc(`${G}/chatPics/${m.id}`) === null && (await doc(`reports/${rid}/chatPics/${m.id}`)).data.stringValue === data, '쓴 사람이 지우면 글과 원본이 같이 사라지고 신고의 사본은 남음');
  // 1:1: 신고의 방 이름은 색인의 열쇠와 다름 (d_<두 uid>)
  await enter(A, `d_${b}`); await sendPic(A, photo); const dm = (await fanned(D, { [a]: `d_${b}`, [b]: `d_${a}` })).m;
  await enter(B, `d_${a}`); await picCount(B, 1); await report(B, '');
  const dc = await until('1:1 신고의 사본', () => doc(`reports/d_${pair}_${dm.id}_${b}/chatPics/${dm.id}`));
  check(dc.data.stringValue === (await doc(`${D}/chatPics/${dm.id}`)).data.stringValue, '1:1 의 사진 글도 신고하면 사본이 생김');
  await enter(B, gk); await say(B, '사진 뒤의 글');
  await fanned(G, all); await sleep(1000);
});

/* ══════════ 8. 빠르게 이어 보내기 ══════════ */
await stage('burst', '빠르게 이어 보내기', async () => {
  for (const p of [A, B, C]) { await toHub(p); }
  await readAll(B, b, gk); await enter(B, gk); await sleep(500);
  await B.evaluate(k => FB.F.setDoc(FB.F.doc(FB.db, 'users', myUid(), 'rooms', k), { read: FB.F.serverTimestamp() }, { merge: true }), gk); await toHub(B); // 앞에서 쓴 내 글이 수에 섞이지 않게 (아래 race 에서 따로 봄)
  await enter(C, gk); await enter(A, gk); await sleep(3500);
  const n0 = (await chats(G)).length, want = ['하나', '둘', '셋', '넷', '다섯'].map(x => `이어서 ${x}`); await forget(B);
  const t = Date.now(); for (const x of want) await send(A, x);
  await A.waitForFunction(x => [...document.querySelectorAll('.ov.chat-ov.open .ch-x')].some(e => e.textContent === x), {}, want[4]); await sent(A);
  took.burstSend = `${Date.now() - t}ms`;
  const got5 = (await chats(G)).slice(n0), secs = got5.map(x => +x.id.slice(0, 10));
  check(got5.map(x => x.f.text.stringValue).join() === want.join() && secs.every((s, i) => !i || s > secs[i - 1]) && got5.every(x => Math.abs(+x.id.slice(0, 10) - Date.parse(x.f.at.timestampValue) / 1000) < 10), '다섯 개가 빠짐없이 보낸 차례대로, id 의 초도 차례대로', got5.map(x => [x.id.slice(0, 10), x.f.text.stringValue]));
  const f = await fanned(G, all); took.burstIndex = `${f.ms}ms`;
  await sleep(2000);
  const idx = await Promise.all([a, b, c].map(u => index(u, gk)));
  check(idx.every(i => points(i, got5[4])), '모두의 색인이 마지막 글을 가리킴 (조금 뒤에도 그대로)', idx.map(i => i.at));
  await sees(C, want[4]);
  check((await log(C)).slice(-5).join() === want.join() && (await log(A)).slice(-5).join() === want.map(x => `나:${x}`).join(), '보낸 화면과 받는 화면의 차례', [await log(C), await log(A)]);
  check(await badge(B) === '1', '안 읽은 방은 하나'); const toasts = await got(B); console.log(`# 다섯 글에 뜬 알림 ${toasts.length}번`);
  check(await B.evaluate(() => document.querySelectorAll('#toasts .toast').length) <= 1, '알림은 겹치지 않고 한 줄');
  await openList(B); await rowSays(B, gk, '5개 안 읽음'); check(true, '목록의 안 읽은 수는 5');
  // 두 사람이 동시에
  await enter(B, gk); const n1 = (await chats(G)).length;
  await Promise.all([A, B].map(async (p, i) => { for (let k = 0; k < 5; k++) await send(p, `${'AB'[i]}${k}`); await sees(p, `${'AB'[i]}4`); await sent(p); }));
  const ten = (await chats(G)).slice(n1), of = x => ten.map(d => d.f.text.stringValue).filter(t => t[0] === x).join('');
  check(ten.length === 10 && of('A') === 'A0A1A2A3A4' && of('B') === 'B0B1B2B3B4', '둘이 동시에 다섯 개씩: 열 개가 다 있고 사람마다 차례대로', ten.map(d => d.f.text.stringValue));
  await fanned(G, all); await sleep(4000);
  const orders = await Promise.all([A, B, C].map(async p => (await log(p)).slice(-10).map(x => x.replace('나:', '')).join()));
  check(orders.every(x => x === ten.map(d => d.f.text.stringValue).join()), '세 화면의 차례가 서버와 같음', orders);
  check((await Promise.all([A, B, C].map(badge))).join('') === '' && (await Promise.all([a, b, c].map(u => index(u, gk)))).every(i => micro(i.at) === micro(ten[9].f.at)), '모두 보고 있었으니 배지가 없고, 색인은 마지막 글', await Promise.all([A, B, C].map(badge)));
});

/* ══════════ 읽는 때와 서버의 색인이 엇갈릴 때 ══════════ */
await stage('race', '읽음과 색인이 엇갈릴 때', async () => {
  for (const p of [A, B]) { await toHub(p); await forget(p); }
  await enter(A, gk);
  // 보내자마자 열기: 색인이 오기 전에 방을 읽음
  await enter(B, gk); await sleep(3300); await toHub(B); await forget(B);
  await send(A, '엇갈린 글'); await enter(B, gk); await sees(B, '엇갈린 글'); await fanned(G, all); await sleep(4200);
  check(await badge(B) === '' && points(await index(b, gk), (await chats(G)).pop()), '글이 오자마자 연 사람: 색인이 나중에 와도 안 읽음으로 돌아가지 않음', [await badge(B), await got(B)]);
  // 둘 다 보고 있을 때 온 글: 색인이 읽음 표시보다 먼저 와서 보고 있는 방이 안 읽음으로 세어지는지
  await enter(A, gk); await enter(B, gk); await sleep(3500); const flick = B.evaluate(async () => { const t0 = performance.now(), on = []; while (performance.now() - t0 < 4500) { if (!document.querySelector('#chat-badge').hidden) on.push(Math.round(performance.now() - t0)); await new Promise(r => setTimeout(r, 50)); } return { seen: on.length, from: on[0], to: on[on.length - 1], viewing: TripChat.viewing() }; });
  await say(A, '보고 있을 때 온 글'); await sees(B, '보고 있을 때 온 글'); await say(A, '이어서 온 글'); const fl = await flick;
  check(!fl.seen, '보고 있는 방에 온 글로는 머리의 배지가 잠깐이라도 켜지지 않음', fl);
  // 본 글인데 방을 바로 닫음: 읽은 때는 0.4~3초 묶였다가 써짐
  await sleep(1000); await say(A, '보자마자 닫을 글'); await sees(B, '보자마자 닫을 글'); await fanned(G, all); await sleep(150);
  const seenBy = await B.evaluate(k => TripChat.viewing() === k, gk); await toHub(B); await sleep(4000);
  check(seenBy && await badge(B) === '', '맨 아래에서 본 글은 방을 바로 닫아도 읽은 것', { seenBy, badge: await badge(B), index: await index(b, gk) });
  await readAll(B, b, gk);
  // 내가 쓴 글은 안 읽은 수에 들지 않음
  await enter(B, gk); await say(B, '내 글 하나'); await say(B, '내 글 둘'); await fanned(G, all); await sleep(4000); await toHub(B);
  await say(A, '남의 글 하나'); await badgeIs(B, '1'); await openList(B); await B.waitForFunction(k => /개 안 읽음/.test(document.querySelector(`.ov.chat-list-ov.open .ch-room[data-room="${k}"] .ch-un`).textContent), {}, gk); await sleep(500);
  check((await rows(B)).find(x => x[0] === gk)[2] === '1개 안 읽음', '목록의 안 읽은 수에 내가 쓴 글이 섞이지 않음 (내 글 둘 다음에 남의 글 하나)', await rows(B));
  await readAll(B, b, gk);
  // 끈 방: 배지만
  await B.evaluate(k => TripAlerts.mute(k, true), gk); await toHub(B); await forget(B); await say(A, '끈 방의 글'); await badgeIs(B, '1'); await sleep(500);
  check(!(await got(B)).length, '알림을 끈 방: 진짜 색인이 와도 배지만', await got(B));
  await B.evaluate(k => TripAlerts.mute(k, false), gk); await fromList(B, gk); await badgeIs(B, '');
  // 지운 글: 색인은 그대로라 센 수로 가림
  await readAll(B, b, gk); await say(A, '곧 지울 글'); await badgeIs(B, '1'); await menu(A, '곧 지울 글', '지우기'); await okBtn(A);
  await until('지워짐', async () => !(await texts(G)).includes('곧 지울 글')); await sleep(500);
  console.log(`# 지워진 글의 배지: 목록을 열기 전 '${await badge(B)}'`);
  await openList(B); await rowSays(B, gk, ''); await badgeIs(B, '');
  check(true, '읽기 전에 지워진 글: 목록을 열어 세면 배지가 사라짐');
});

/* ══════════ 6. 모임 지우기 · 그룹 지우기 (화면에서) ══════════ */
await stage('wipe', '모임과 그룹 지우기', async () => {
  for (const p of [A, B, C]) await toHub(p);
  const g2 = await mkGroup('지울 모임'), G2 = `groups/${g2}`, k2 = `g_${g2}`, keep = (await chats(G)).length;
  await enter(A, k2); await say(A, '지워질 글'); await sendPic(A, photo); await enter(B, k2); await say(B, '지워질 답'); await fanned(G2, { [a]: k2, [b]: k2, [c]: k2 }); await badgeIs(C, '1');
  check((await list(`${G2}/chat`)).length === 3 && (await list(`${G2}/chatPics`)).length === 1, '지우기 전: 글 셋과 원본 하나');
  await closeSheets(A);
  await A.evaluate(g => { if (S.hub || S.trip !== g) openGroup(g); openSettings(); }, g2); await sheetReady(A, '.ov.open [data-act="trip"]'); await tap(A, '.ov.open [data-act="trip"]'); await sheetReady(A, '.ov.open [data-del]'); await tap(A, '.ov.open [data-del]');
  await topHas(A, '모임을 지울까요?');
  await quietDenied(async () => {
    await okBtn(A); await hasToast(A, '모임을 지웠어요.');
    await until('글과 원본', async () => !(await list(`${G2}/chat`)).length && !(await list(`${G2}/chatPics`)).length);
    await B.waitForFunction(() => !document.querySelector('.ov.chat-ov.open'));
  });
  check(await doc(G2) === null && (await chats(G)).length === keep, '모임을 지우면 트리거가 그 모임의 글과 사진만 지움');
  await badgeIs(C, ''); check(true, '방을 보던 사람의 창은 닫히고, 안 읽음이 남아 있던 사람의 배지는 사라짐');
  await until('색인 치우기', async () => (await Promise.all([b, c].map(u => index(u, k2)))).every(x => x === null), 25000); check(true, '다른 두 사람의 앱이 지운 모임의 색인을 치움');
  await sleep(1000); console.log(`# 지운 사람의 색인은 아직 ${await index(a, k2) ? '남아 있음 (다음에 화면이 다시 그려질 때 치움)' : '없음'}`);
  // 그룹
  for (const p of [A, B, C]) await toHub(p);
  const c2 = await mkCircle('e2ecirclegone0123456789a', '지울 그룹'), K2 = `circles/${c2}`, ck2 = `c_${c2}`, keepK = (await chats(K)).length;
  await enter(A, ck2); await say(A, '그룹에서 지워질 글'); await enter(B, ck2); await sendPic(B, photo); await fanned(K2, { [a]: ck2, [b]: ck2 });
  await closeSheets(A); await A.evaluate(id => showCircle(id), c2); await A.waitForFunction(id => S.circle === id, {}, c2); await tap(A, '#set-btn'); await sheetReady(A, '.ov.open [data-cs="del"]'); await tap(A, '.ov.open [data-cs="del"]'); await topHas(A, '지울까요?');
  await quietDenied(async () => {
    await okBtn(A); await hasToast(A, '지웠어요.');
    await until('그룹의 글과 원본', async () => !(await list(`${K2}/chat`)).length && !(await list(`${K2}/chatPics`)).length);
    await B.waitForFunction(() => !document.querySelector('.ov.chat-ov.open'));
  });
  const shell = await doc(K2);
  check(shell && shell.gone.booleanValue === true && (await chats(K)).length === keepK, '그룹이 껍데기가 되면 트리거가 그 그룹의 글과 사진만 지우고 보던 창은 닫힘', shell && Object.keys(shell));
  await until('그룹 색인 치우기', async () => (await index(a, ck2)) === null && (await index(b, ck2)) === null, 25000); check(true, '지운 그룹의 색인도 두 사람의 앱이 치움');
  await until('지운 사람의 모임 색인', async () => (await index(a, k2)) === null, 15000); check(true, '모임을 지운 사람의 색인도 화면이 바뀐 뒤에는 치워짐');
});

/* ══════════ 7. 회원 탈퇴 (화면에서, 진짜 /wallet/close) ══════════ */
await stage('leave', '회원 탈퇴', async () => {
  for (const p of [A, B, C]) await toHub(p);
  const bc = [b, c].sort().join('~');
  // B 는 이 방에 쓴 적이 없음: 서버는 B 의 색인으로만 찾음
  await enter(C, `d_${b}`); await say(C, '답이 없는 방'); await fanned(`dms/${bc}`, { [b]: `d_${c}`, [c]: `d_${b}` });
  if (!(await chats(D)).length) { await enter(A, `d_${b}`); await say(A, '둘만의 글'); }
  await enter(B, ck); await say(B, 'B 가 그룹에 남긴 글'); await sendPic(B, photo);
  await fromList(C, gk).catch(() => enter(C, gk)); await badgeIs(C, ''); await sleep(3300);
  await enter(A, gk); await say(A, 'A 의 남을 글'); await sleep(300);
  await toHub(C); await enter(B, gk); await say(B, 'B 의 사라질 글'); await sendPic(B, photo); await fanned(G, all);
  await sees(A, 'B 의 사라질 글'); await menu(A, 'B 의 사라질 글', '답장'); await A.waitForFunction(() => !document.querySelector('.ov.chat-ov.open .ch-reply').hidden); await say(A, 'B 에게 한 답장');
  await enter(B, gk); await say(B, 'B 의 마지막 글'); await fanned(G, all);
  const mineG = (await chats(G)).filter(x => x.f.uid.stringValue !== b).map(x => x.id), before = [await writtenBy('chat', b), await writtenBy('chatPics', b)];
  check(before[0] > 3 && before[1] >= 2 && (await list(`dms/${bc}/chat`)).length === 1, '탈퇴 전: B 의 글과 사진이 있고, C 만 쓴 1:1 방도 있음', before);
  await enter(A, `d_${b}`); await openList(C); await rowSays(C, gk, (await rows(C)).find(x => x[0] === gk)[2] || ''); await sleep(1000);
  const cBefore = [await badge(C), await rows(C)];
  // 화면의 탈퇴 흐름 그대로. Google 확인은 에뮬레이터 자격으로
  await B.evaluate(() => { const real = FB.A; FB.A = { ...real, reauthenticateWithPopup: u => real.reauthenticateWithCredential(u, real.GoogleAuthProvider.credential(JSON.stringify({ sub: 'endbin', email: 'endbin@example.com', email_verified: true, name: 'Endbin' }))) }; window.beforeWipe = true; });
  await toHub(B); await B.evaluate(() => openSettings()); await sheetReady(B, '.ov.open [data-act="delete-account"]'); await tap(B, '.ov.open [data-act="delete-account"]'); await sheetReady(B, '.ov.open [data-next]');
  check((await topText(B)).includes('대화에 쓴 글은 모두 지워져요'), '탈퇴 안내에 대화 줄');
  await tap(B, '.ov.open [data-next]'); await sheetReady(B, '.ov.open input[name="v"]'); await B.type('.ov.open input[name="v"]', '탈퇴'); // ‘내가 쓴 글도 지우기’는 끈 채
  const t = Date.now();
  await quietDenied(async () => {
    await tap(B, '.ov.open [data-go]');
    await B.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  });
  took.leaveScreen = `${Date.now() - t}ms`;
  const close = B.fn.filter(r => r.url() === `${FN}/wallet/close` && r.method() === 'POST');
  check(close.length === 1 && close[0].response() && close[0].response().status() === 200, '탈퇴 화면이 함수 에뮬레이터의 진짜 /wallet/close 를 부르고 200', close.map(r => r.response() && r.response().status()));
  check(await doc(`users/${b}`) === null && !(await authUser(b)), '계정 문서와 로그인 계정이 지워짐');
  await until('B 의 글과 색인', async () => !await writtenBy('chat', b) && !await writtenBy('chatPics', b) && !(await list(`users/${b}/rooms`)).length, 40000);
  took.leaveServer = `${Date.now() - t}ms`;
  check((await list(`${D}/chat`)).length === 0 && (await list(`${D}/chatPics`)).length === 0 && (await list(`dms/${bc}/chat`)).length === 0, '1:1 방은 상대의 글까지 모두 사라짐 (B 가 쓴 적 없는 방도)');
  await until('상대의 색인', async () => await index(a, `d_${b}`) === null && await index(c, `d_${b}`) === null); check(true, '상대 쪽 색인도 사라짐');
  await sleep(2500);
  check((await under(`users/${b}`)).join() === '', 'B 의 계정 아래에 아무것도 남지 않음 (늦게 쓴 색인도 없음)', await under(`users/${b}`));
  check((await chats(G)).map(x => x.id).join() === mineG.join(), '모임 방에는 다른 사람의 글만 그대로', (await texts(G)).slice(-4));
  check(!!(await index(a, gk)) && !!(await index(c, gk)) && await writtenBy('chat', a) > 0, '남은 사람의 모임 색인은 그대로');
  // 남은 사람의 화면
  await A.waitForFunction(() => !document.querySelector('.ov.chat-ov.open .ch-m')); await sleep(500);
  await A.screenshot({ path: join(SHOTS, 'e2e-leave-dm.png') });
  check(!!(await A.$(`${top} .ch-log`)) && (await topText(A)).includes('아직 메시지가 없어요'), '열어 둔 1:1 창은 깨지지 않고 비워짐', await topText(A));
  await quietDenied(async () => { if (await A.$eval(`${top} .ch-form`, e => !e.hidden)) { await send(A, '탈퇴한 사람에게'); await A.waitForSelector(`${top} .ch-m.fail`); await A.waitForFunction(() => document.querySelector('.ov.chat-ov .ch-form').hidden); } });
  const ghost = await index(a, `d_${b}`); console.log(`# 탈퇴한 사람과의 방에 보내 본 뒤 내 색인: ${ghost ? Object.keys(ghost) : '없음'}`);
  check((await topText(A)).includes('친구가 아니라서 보낼 수 없어요') && !(await list(`${D}/chat`)).length && (!ghost || !ghost.at), '탈퇴한 사람에게는 보내지지 않고 방도 다시 생기지 않음', await topText(A));
  await openList(A);
  check(!(await rows(A)).some(x => x[0] === `d_${b}`), '목록에서 그 사람과의 방이 없어짐', await rows(A));
  await tap(A, `${listOv} [data-room="${gk}"]`); await inRoom(A); await sees(A, 'B 에게 한 답장');
  const re = await A.evaluate(() => [...document.querySelectorAll('.ov.chat-ov .ch-m')].pop().querySelector('.ch-re')?.textContent);
  check(!(await log(A)).some(x => x.startsWith('B 의')) && re === '지워진 글', '모임 방: 남은 글만 보이고, 그 사람에게 한 답장은 ‘지워진 글’', [await log(A), re]);
  const ci = await index(c, gk), real = (await chats(G)).filter(x => micro(x.f.at) > micro(ci.read)).length;
  console.log(`# 목록을 열어 둔 C: 탈퇴 전 '${cBefore[1].find(x => x[0] === gk)[2]}' → 뒤 '${(await rows(C)).find(x => x[0] === gk)[2]}', 실제로 남은 안 읽은 글 ${real}개`);
  await closeSheets(C); await openList(C); await sleep(1500); console.log(`# 목록을 닫았다 다시 열면 '${(await rows(C)).find(x => x[0] === gk)[2]}'`);
  await say(A, '남은 사람의 새 글'); await fanned(G, { [a]: gk, [c]: gk }); check(await index(b, gk) === null, '새 글이 와도 탈퇴한 사람의 색인은 생기지 않음');
  await badgeIs(C, '1'); await closeSheets(C); await enter(C, gk); await sees(C, '남은 사람의 새 글'); await badgeIs(C, '');
  await say(C, '이어지는 대화'); await sees(A, '이어지는 대화'); check(true, '남은 사람들의 대화는 이어짐');
  await C.screenshot({ path: join(SHOTS, 'e2e-leave-group.png') });
});

/* ══════════ 끝 ══════════ */
check(!problems.length, `콘솔 오류 없음${problems.length ? `\n  ${problems.join('\n  ')}` : ''}`);
check(!realHits.length, guardSummary(), realHits);
await browser.close();
console.log(`\n# 보낸 뒤 받는 화면에 뜨기까지(ms) ${lag.join(', ')} · ${JSON.stringify(took)}`);
if (fails.length) console.log(`# 떨어진 것 ${fails.length}개:\n  ${fails.join('\n  ')}`);
console.log(`# ${fails.length ? 'FAIL' : 'PASS'} · ${n - fails.length}/${n} · ${Math.round((Date.now() - T0) / 1000)}초`);
process.exit(fails.length ? 1 : 0);
