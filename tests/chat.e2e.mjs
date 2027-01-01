// 대화의 처음부터 끝까지: 진짜 화면(chat.js)과 진짜 트리거(functions/chat.js)를 함께 돌린다.
//   tests/smoke.chat.mjs 는 방 색인을 관리자 길로 써서 서버를 흉내 내고, tests/chat.server.test.mjs 는 화면 없이 트리거만 본다. 둘이 맞물리는지는 여기서만 본다.
// 실행: firebase emulators:exec --only auth,firestore,functions,hosting --project demo-uritrip "node tests/chat.e2e.mjs"
//   CLI 에 로그인해 둔 PC 에서는 XDG_CONFIG_HOME 을 빈 폴더로 (tests/chat.server.test.mjs 와 같은 까닭). 기기 설정을 넣지 않아서 푸시 시도는 없다.
//   부분만: E2E_ONLY=group,circle,dm,pics,burst,race,wipe,leave (준비는 늘 돎)
// 필요: smoke.mjs 와 같음(Chrome · 인터넷 · Java 21+) + npm --prefix functions install.
// 방 색인 · 푸시 · 정리를 이 파일이 대신 쓰는 곳은 없다. 관리자 길로 쓰는 것은 준비(멤버 · 그룹 · 친구 · 규칙 동의)뿐이고, 나머지는 읽기만 한다.
// 확인이 떨어져도 그 단계만 멈추고 다음 단계로 간다: 끝에 떨어진 것을 모아 보이고 실패로 끝낸다.
import puppeteer from 'puppeteer-core';
import { randomFillSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
const me = await Promise.all([A, B, C].map(p => p.evaluate(() => ({ uid: myUid(), name: getMe() }))));
const [a, b, c] = me.map(x => x.uid), [an, bn] = me.map(x => x.name), people = us => Object.fromEntries(me.filter(x => us.includes(x.uid)).map(x => [x.uid, { name: x.name, photo: 'av:1' }]));
for (const u of [a, b, c]) { await until('계정 문서', () => doc(`users/${u}`)); await patch(`users/${u}`, { chatOk: 1 }); } // 대화 규칙 창은 smoke.chat 이 봄
const befriend = (x, y) => Promise.all([[x, y], [y, x]].map(([u, v]) => patch(`users/${u}/friends/${v}`, { name: me.find(m => m.uid === v).name, photo: '', at: new Date() })));
await befriend(a, b); await befriend(b, c);
for (const p of [A, B, C]) await p.evaluate(() => loadFriends({ force: true }));
/** A 가 주인인 모임 */
async function mkGroup(name) {
  const id = await A.evaluate(name => { const id = uid('여행'); createRow('여행', { 이름: name, kind: 'meetup', 시작일: '', 종료일: '', 인원: '', 멤버: '', 정산단위: '', 환율: '', 메모: '', 토픽: '', modules: KINDS.meetup.modules.slice(), ...ownerFields(), id, 여행: id }); return id; }, name);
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
