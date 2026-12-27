// 우리 모임 — 앱이 주는 AI(서버 경유) 확인 (에뮬레이터 · 실제 키와 실제 호출 없음)
//
//   npm --prefix tests run ai:server     (= node tests/server.run.mjs ai : 가짜 키를 넣고 auth · firestore · functions · hosting 에뮬레이터를 띄움)
//
//  A. functions/README.md 의 약속을 흉내 낸 가짜 서버(ai-mock 의 /app)로: 요청 모양 · 질문 번호 · 남은 수 · 오류마다의 화면 · 이름 숨기기 · 내 키와 오가기
//     처음 부르기 전의 안내 창(A0 은 모든 입구 · 취소 · 크기, A1 과 B 는 실제로 동의하고 지나감)
//     A9 는 등급(기본 · SMART)과 잔액: 고르기 · 게이지 · 코드 넣기 · 새 오류
//  B. 진짜 함수(에뮬레이터)와 가짜 제공사(server-mock)로: 대화 한 번을 끝까지, 다 쓸 때까지 · 코드 → 잔액 → SMART → 바닥 → 회원 탈퇴
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock } from './ai-mock.mjs';
import { startUpstream } from './server-mock.mjs';
import { png } from './ai.4b.mjs';
import { chatDump } from './ai.chats.mjs';
import { BLOCK_REAL_HOSTS, guardBrowser, guardPage, guardSummary, realHits } from './guard.mjs';
import { seedPage } from './fixtures/seed.mjs';
import { TIERS, TYPICAL } from '../functions/config.js';
import { costMicro } from '../functions/core.js';
// 진짜 서버가 100,000 을 채웠을 때 줄 ‘보통 N번쯤’ (보통 한 번은 config.js 의 TYPICAL)
const ABOUT = Object.fromEntries(Object.entries(TIERS).map(([t, m]) => [t, Math.floor(100000 / costMicro(m, { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, ...TYPICAL }))]));

const BASE = process.env.SMOKE_URL || 'http://127.0.0.1:5000/', FN = 'http://127.0.0.1:5001';
const SHOTS = process.env.AI_SHOTS_DIR || join(dirname(fileURLToPath(import.meta.url)), 'shots');
mkdirSync(SHOTS, { recursive: true });
const RCPT = join(tmpdir(), 'uritrip-appai-receipt.png');
writeFileSync(RCPT, png(1600, 2400));
const CHROME = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p));
if (!CHROME) { console.error('Chrome 을 찾지 못했어요. CHROME_PATH 로 알려 주세요.'); process.exit(2); }

const KEY = 'sk-ant-mock03-AppRoute0123456789-APPROUTE-anthropic-Zz9Q', T = 25000;
const NAMES = /claude|anthropic|openai|chatgpt|\bgpt|gemini|haiku|opus|sonnet|google ai|MOCK-ENGLISH|MOCK-THINKING/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0, fails = 0;
function check(cond, msg, detail) {
  n++;
  if (cond) console.log(`ok ${n} - ${msg}`);
  else { fails++; console.log(`not ok ${n} - ${msg}${detail !== undefined ? `\n    ${JSON.stringify(detail).slice(0, 700)}` : ''}`); }
}
const section = t => console.log(`\n# ${t}`);

const mock = await startMock(), app = mock.app;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', '--no-default-browser-check', `--host-resolver-rules=${BLOCK_REAL_HOSTS}`] });
guardBrowser(browser);
const problems = [], tokenTo = new Set(), named = [];
const CHAT = '.ov.ai-chat.open', SET = '.ov.ai-set.open', RC = '.ov.ai-rcov.open', NT = '.ov.ai-notice.open';
const at = (who, extra = `&aimock=${mock.port}`) => `${BASE}?emu&as=${who}&today=2027-01-05${extra}`;

async function open(ctx, address, name, before) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(T);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  guardPage(page, name);
  await seedPage(page);
  if (before) await before(page);
  page.on('pageerror', e => problems.push(`[${name}] ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) problems.push(`[${name}] ${m.text()}`); if (m.text().includes(KEY) || /Bearer /.test(m.text())) problems.push(`[${name}] 콘솔에 키나 토큰`); });
  page.on('request', r => { if (/^Bearer ey/i.test(r.headers().authorization || '')) tokenTo.add(new URL(r.url()).origin); });
  await page.goto(address, { waitUntil: 'domcontentloaded' });
  return page;
}
const signedIn = page => page.waitForFunction(() => window.AI && !document.querySelector('#app').hidden && FB.user && FB.tripsLoaded);
const settled = page => page.waitForFunction(() => S.pending === 0 && FB.meta.rows && !FB.meta.rows.hasPendingWrites && !FB.fresh.has(S.trip));
/** 새 모임을 만들어 연다 */
async function group(page, name, kind = 'trip') {
  const id = await page.evaluate((name, kind) => {
    const id = uid('여행');
    createRow('여행', { 이름: name, kind, 시작일: kind === 'trip' ? '2027-01-14' : '', 종료일: kind === 'trip' ? '2027-01-18' : '', 인원: '', 멤버: '', 정산단위: '', 환율: '', 메모: '', 토픽: '', modules: KINDS[kind].modules.slice(), ...ownerFields(), id, 여행: id });
    openGroup(id); return id;
  }, name, kind);
  await page.waitForFunction(id => S.trip === id && !FB.fresh.has(id) && FB.loaded.has(id), {}, id);
  await settled(page);
  return id;
}
const closeAll = async page => { await page.evaluate(() => { while (overlays.length) closeOverlay(); }); await page.waitForFunction(() => !document.querySelector('.ov')); await sleep(80); };
const openChat = async page => { await page.evaluate(() => AI.open()); await page.waitForSelector(CHAT); await sleep(420); };
/** 보이는 글과 읽어 주는 글에 모델 · 제공사 이름이나 서버의 영어 글이 없는지 모아 둠 */
async function look(page, where, sel = '.ov.open') {
  const t = await page.evaluate(s => [...document.querySelectorAll(s)].map(o => `${o.innerText}\n${[...o.querySelectorAll('[aria-label],[title],[placeholder],[alt]')].map(e => ['aria-label', 'title', 'placeholder', 'alt'].map(a => e.getAttribute(a) || '').join(' ')).join('\n')}`).join('\n'), sel);
  const m = NAMES.exec(t); if (m) named.push([where, m[0], t.slice(Math.max(0, m.index - 40), m.index + 60)]);
  return t;
}
async function type(page, text) { await page.waitForFunction(() => { const t = document.querySelector('.ov.ai-chat.open textarea'); return t && t.offsetParent && !t.disabled; }); await page.type(`${CHAT} textarea`, text); await page.$eval(`${CHAT} .ai-send`, b => b.click()); }
const idle = page => page.waitForFunction(() => { const c = document.querySelector('.ov.ai-chat.open'); return c && c.querySelector('.ai-msg.bot') && !c.querySelector('.ai-msg.live') && !c.querySelector('.ai-send.stop'); });
/** 처음 부르기 전의 안내 창이 다 열릴 때까지 · 창의 단추를 누르고 닫힐 때까지 */
const notice = async page => { await page.waitForSelector(`${NT} [data-ai-agree]`, { visible: true }); await sleep(420); };
const noticeTap = async (page, sel) => { await page.click(`${NT} ${sel}`); await page.waitForFunction(() => !document.querySelector('.ov.ai-notice')); await sleep(420); };
/** 묻고 답이 끝날 때까지. first: 이 기기 · 이 계정의 첫 질문이라 안내 창에서 동의하고 지나감 (아니면 창이 뜰 때 시간 초과로 실패) */
async function ask(page, text, first) { await type(page, text); if (first) { await notice(page); await noticeTap(page, '[data-ai-agree]'); } await page.waitForFunction(t => [...document.querySelectorAll('.ov.ai-chat.open .ai-msg')].some(m => m.innerText.includes(t)), {}, text); await sleep(120); await idle(page); await sleep(150); }
const foot = page => page.evaluate(() => {
  const vis = e => !!e && e.getClientRects().length > 0, o = document.querySelector('.ov.ai-chat.open'), g = s => o.querySelector(s);
  return { left: vis(g('[data-ai-left]')) ? g('[data-ai-left]').innerText : '', out: vis(g('[data-ai-out]')) ? g('[data-ai-out] p').innerText : '', typing: vis(g('textarea')), mykey: [...o.querySelectorAll('[data-ai="mykey"]')].filter(vis).length,
    empty: vis(g('.ai-empty')) ? g('.ai-empty h4').innerText : '', chips: [...o.querySelectorAll('.ai-chip')].filter(vis).length, retry: [...o.querySelectorAll('[data-ai="retry"],[data-ai="goon"]')].filter(vis).length,
    tiers: [...o.querySelectorAll('[data-ai="tier"]')].filter(vis).map(b => b.innerText + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(' '), gauge: vis(g('.ai-left .bar')), grade: [...o.querySelectorAll('.ai-msg.bot')].slice(-1).map(b => (b.querySelector('.ai-grade') ? 'SMART' : ''))[0] || '',
    code: [...o.querySelectorAll('.ai-err [data-ai="wallet"]')].filter(vis).length, fresh: [...o.querySelectorAll('.ai-err [data-ai="new"]')].filter(vis).length,
    err: (x => (vis(x) ? x.innerText : ''))([...o.querySelectorAll('.ai-msg.bot')].slice(-1).map(b => b.querySelector('.ai-err .m'))[0]), set: [...o.querySelectorAll('.ai-err [data-ai="settings"]')].length, model: vis(g('.ai-model')) ? g('.ai-model').innerText.trim() : '' };
});
const chats = from => mock.requests.slice(from).filter(q => q.provider === 'app' && q.path === '/chat');
const dark = (page, on) => page.evaluate(d => { if (d) document.documentElement.dataset.theme = 'dark'; else document.documentElement.removeAttribute('data-theme'); }, on);
/** 360px 화면의 그림 */
async function shot360(page, name) { await page.setViewport({ width: 360, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(250); await shot(page, `${name}-360`); await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200); }
async function shot(page, name) { for (const d of [false, true]) { await dark(page, d); await sleep(250); await page.screenshot({ path: join(SHOTS, `ai-app-${name}-${d ? 'dark' : 'light'}.png`) }); } await dark(page, false); }

let fatal = null;
try {
  /* ══════════ A. 약속을 흉내 낸 가짜 서버 ══════════ */
  section('A0. 처음 부르기 전의 안내 창');
  const ctxN = await browser.createBrowserContext();
  const N = await open(ctxN, at('appnia'), 'nia'); await signedIn(N);
  const ng = await group(N, '안내 모임', 'meetup'); app.quota(ng, 9, 9);
  const N2 = await open(ctxN, at('appnia'), 'nia-2'); await signedIn(N2); await N2.waitForFunction(() => S.data.여행.length); // 같은 기기의 다른 창: 동의하기 전에 열어 둠
  await N.bringToFront();
  const chatText = pg => pg.evaluate(() => { const o = document.querySelector('.ov.ai-chat.open'); return { v: o.querySelector('textarea').value, msgs: o.querySelectorAll('.ai-msg').length, busy: !!o.querySelector('.ai-send.stop'), can: !o.querySelector('.ai-send').disabled }; });
  const tops = pg => pg.evaluate(() => [...document.querySelectorAll('.ov.open:not(.under)')].map(o => o.className));
  let nf = mock.requests.length;
  await openChat(N); await N.waitForFunction(() => /9번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  check(!(await N.$('.ov.ai-notice')) && mock.requests.slice(nf).every(r => r.path === '/status'), '대화 창을 여는 것만으로는 뜨지 않고, 서버로는 남은 수만 물음');
  nf = mock.requests.length;
  await type(N, '처음 묻는 말'); await notice(N);
  const nt = await N.$eval(`${NT} .sheet`, o => o.innerText), ct0 = await chatText(N);
  check(mock.requests.length === nf && ct0.v === '처음 묻는 말' && !ct0.msgs, '첫 질문: 안내 창이 뜨고, 서버로 아무 요청도 가지 않고 대화에도 아직 없음', { n: mock.requests.length - nf, ct0 });
  check(['이 앱의 서버를 거쳐 AI 처리 업체 Anthropic(미국)으로', '모임 안에서 물으면 그 모임의 켜 둔 기능 내용도', '다른 멤버가 적은 내용도', '서버는 질문과 답을 저장하지 않아요', '누가 어느 모임에서 언제 얼마나 썼는지는 남기고, 마지막으로 쓴 때부터 6개월 뒤에 지워요', '남은 잔액과 채운 기록도 서버에 남아요. 이 기록은 계정이 있는 동안 지우지 않아요'].every(x => nt.includes(x)), '안내 창: 어디로 무엇이 가고 무엇이 남는지', nt);
  check(!/claude|haiku|opus|sonnet|[·—–•※]| - /i.test(nt), '안내 창에 모델 이름과 쓰지 않는 문구가 없음', nt);
  for (const w of [360, 390, 430]) {
    await N.setViewport({ width: w, height: w === 360 ? 640 : 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(250);
    const r = await N.evaluate(() => { const o = document.querySelector('.ov.ai-notice.open'), b = o.querySelector('.sheet-b'), f = o.querySelector('.sheet-f').getBoundingClientRect(); return { doc: document.documentElement.scrollWidth - innerWidth, body: b.scrollWidth - b.clientWidth, foot: Math.round(innerHeight - f.bottom), btn: [...o.querySelectorAll('button')].map(x => { const c = x.getBoundingClientRect(); return [x.textContent.trim() || x.getAttribute('aria-label'), Math.round(c.width), Math.round(c.height), c.left >= 0 && c.right <= innerWidth]; }) }; });
    check(r.doc <= 0 && r.body <= 0 && r.foot >= 0 && r.btn.length === 4 && r.btn.every(x => x[1] >= 44 && x[2] >= 44 && x[3]), `${w}px: 가로 스크롤 없음, 단추 44px 이상, 아래 단추가 화면 안`, r);
    if (w === 360) await shot(N, 'notice-360');
  }
  await N.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(250);
  await shot(N, 'notice');
  await N.click(`${NT} [data-ai-pv]`); await N.waitForSelector('.ov.privacy.open [data-help="pv-2"]'); await sleep(420);
  await N.evaluate(() => closeOverlay()); await N.waitForFunction(() => !document.querySelector('.ov.privacy')); await sleep(420);
  check((await tops(N)).join() === 'ov ai-notice open' && mock.requests.length === nf, '개인정보 안내를 보고 닫으면 안내 창으로 돌아옴', await tops(N));
  await noticeTap(N, '.btn[data-close]');
  let ct = await chatText(N);
  check(mock.requests.length === nf && ct.v === '처음 묻는 말' && !ct.msgs && !ct.busy && ct.can, '취소: 아무것도 보내지 않고 적은 글이 남아 다시 보낼 수 있음', ct);
  await N.$eval(`${CHAT} .ai-send`, b => b.click()); await notice(N); await N.goBack(); await N.waitForFunction(() => !document.querySelector('.ov.ai-notice')); await sleep(420);
  ct = await chatText(N);
  check(mock.requests.length === nf && ct.v === '처음 묻는 말' && !ct.msgs, '뒤로로 닫아도 취소와 같음', ct);
  await N.$eval(`${CHAT} textarea`, t => { t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); });
  await N.$eval(`${CHAT} [data-ai="quick"]`, b => b.click()); await notice(N); await noticeTap(N, '.btn[data-close]');
  check(mock.requests.length === nf && !(await chatText(N)).msgs, '빠른 질문도 같은 문'); await closeAll(N);
  await N.evaluate(() => AI.draft()); await N.waitForSelector(`${CHAT} textarea`); await sleep(420); nf = mock.requests.length;
  await type(N, '매달 하는 독서 모임'); await notice(N); await noticeTap(N, '.btn[data-close]');
  ct = await chatText(N);
  check(mock.requests.length === nf && ct.v === '매달 하는 독서 모임' && !ct.msgs && (await N.$eval(`${CHAT} textarea`, t => t.placeholder)).includes('독서 모임'), '모임 초안도 같은 문, 취소하면 초안 모드와 글이 그대로', ct); await closeAll(N);
  await N.evaluate(() => AI.suggestPlaces()); await N.waitForSelector(`${CHAT} textarea`); await sleep(420); nf = mock.requests.length;
  await N.$eval(`${CHAT} textarea`, t => { t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); });
  await type(N, '바람 쐴 곳'); await notice(N); await noticeTap(N, '.btn[data-close]');
  check(mock.requests.length === nf && (await chatText(N)).v === '바람 쐴 곳', '장소 추천도 같은 문'); await closeAll(N);
  await N.evaluate(() => goHub()); await N.waitForFunction(() => S.hub); await sleep(400);
  await N.evaluate(() => AI.suggestTrip()); await N.waitForSelector(`${CHAT} textarea`); await sleep(420); nf = mock.requests.length;
  await type(N, '가까운 바다'); await notice(N);
  check(mock.requests.length === nf && (await N.$eval(`${NT} .sheet`, o => o.innerText)) === nt, '여행지 추천도 같은 문, 같은 글'); await noticeTap(N, '.btn[data-close]');
  check(mock.requests.length === nf && (await chatText(N)).v === '가까운 바다', '여행지 추천: 취소하면 글이 남음'); await closeAll(N);
  check(await N.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('uritrip:v1:ai'))), '동의하기 전에는 기억하는 것이 없음');
  // 영수증: 안내 → (닫힌 뒤) 이 사진의 확인 창. 두 창이 겹치지 않음
  await N.evaluate(id => openGroup(id), ng); await N.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, ng); await openChat(N); nf = mock.requests.length;
  const pick = async () => { const [c] = await Promise.all([N.waitForFileChooser(), N.click(`${CHAT} [data-ai="receipt"]`)]); await c.accept([RCPT]); };
  await pick(); await notice(N);
  check(!(await N.$('.ov.ai-rcov')) && mock.requests.length === nf, '영수증: 안내 창이 먼저, 사진 확인 창은 아직 없음');
  await noticeTap(N, '.btn[data-close]'); await sleep(500);
  check(!(await N.$('.ov.ai-rcov')) && mock.requests.length === nf && !(await chatText(N)).msgs, '영수증: 안내에서 취소하면 사진 확인도 뜨지 않고 보내지 않음');
  await pick(); await notice(N); await noticeTap(N, '[data-ai-agree]');
  await N.waitForSelector(`${RC} [data-ai-ok]`, { visible: true }); await sleep(420);
  check(!(await N.$('.ov.ai-notice')) && (await tops(N)).join() === 'ov ai-rcov open' && mock.requests.length === nf, '영수증: 동의하면 안내가 닫힌 뒤 사진 확인 창 하나만, 아직 보내지 않음', await tops(N));
  mock.script([{ text: '영수증을 봤어요.' }]);
  await N.$eval(`${RC} [data-ai-ok]`, b => b.click()); await N.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('영수증을 봤어요')); await idle(N);
  const nr = chats(nf);
  check(nr.length === 1 && nr[0].body.kind === 'receipt' && nr[0].images.length === 1 && !(await N.$('.ov.ai-notice')), '영수증: 보내기를 누르면 안내를 다시 묻지 않고 그대로 이어짐', nr.map(c => [c.body.kind, c.images.length]));
  const kept = await N.evaluate(() => JSON.parse(localStorage.getItem(`uritrip:v1:ai:${myUid()}`)));
  check(kept.notice === 2 && kept.mode === 'key' && !Object.values(kept.key).some(Boolean), '동의는 이 기기 · 이 계정의 설정 칸(notice)에 판 번호로', kept);
  mock.script([{ text: '두 번째 답' }]); await ask(N, '두 번째 질문');
  check(!(await N.$('.ov.ai-notice')), '한 번 동의하면 다시 뜨지 않음'); await closeAll(N);
  await N2.bringToFront(); await N2.evaluate(id => { if (S.trip !== id) openGroup(id); }, ng); await N2.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, ng);
  await openChat(N2); mock.script([{ text: '다른 창의 답' }]); await ask(N2, '다른 창 질문');
  check(!(await N2.$('.ov.ai-notice')), '같은 기기의 다른 창에서도 다시 뜨지 않음'); await N2.close(); await N.bringToFront();
  await N.evaluate(() => { const k = `uritrip:v1:ai:${myUid()}`, c = JSON.parse(localStorage.getItem(k)); c.notice = 1; localStorage.setItem(k, JSON.stringify(c)); });
  await N.reload({ waitUntil: 'domcontentloaded' }); await signedIn(N); await N.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, ng); await openChat(N); nf = mock.requests.length;
  await type(N, '판이 바뀐 뒤'); await notice(N);
  check(!chats(nf).length, '앞 판(1)에 동의한 사람에게도 고친 안내가 다시 한 번 뜸'); await noticeTap(N, '.btn[data-close]');
  await closeAll(N); await N.close(); await ctxN.close();

  section('A1. 키 없이 바로 묻기 · 남은 수');
  const ctxA = await browser.createBrowserContext();
  const P = await open(ctxA, at('appamy'), 'amy'); await signedIn(P);
  await P.evaluate(() => seedTrip());
  await P.waitForFunction(() => curTrip() && rowsOf('준비').length > 0); await settled(P);
  const trip = await P.evaluate(() => S.trip);
  check(await P.evaluate(() => AI.isReady() && AI.canReview() === 'app' && !Object.keys(localStorage).some(k => k.startsWith('uritrip:v1:ai'))), '키도 설정도 없는 로그인 사용자: 바로 쓸 수 있음');
  check((await P.evaluate(() => { const d = document.createElement('div'); d.innerHTML = AI.settingsRowHTML(); return d.querySelector('.d').textContent; })) === '기본', '설정 줄에는 기본');
  let from = mock.requests.length;
  await openChat(P);
  await P.waitForFunction(() => /3번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  let f = await foot(P);
  check(f.left === '무료 질문 3번 남음' && f.model === '앱 AI' && f.tiers === '기본* SMART' && !f.gauge && f.typing && f.chips > 0 && !f.mykey, '대화 창: 무료 질문 3번 남음, 머리에는 앱 AI, 등급은 기본', f);
  let st = mock.requests.slice(from);
  check(st.length === 1 && st[0].path === '/status' && st[0].method === 'GET' && st[0].query.group === trip, '창을 열 때 /status 를 한 번만 물음', st.map(q => [q.path, q.query]));
  await look(P, '빈 대화');
  await P.type(`${CHAT} textarea`, '준비물 알려 줘');
  mock.script([{ text: '느리게 오는 답이에요. '.repeat(6), slow: true }]);
  from = mock.requests.length;
  await P.$eval(`${CHAT} .ai-send`, b => b.click());
  await notice(P); await noticeTap(P, '[data-ai-agree]');
  await P.waitForFunction(() => { const m = document.querySelector('.ov.ai-chat .ai-msg.live'); return m && m.innerText.includes('느리게 오는'); });
  const part = await P.$eval(`${CHAT} .ai-msg.live`, m => m.innerText.length), f1 = await foot(P);
  await idle(P); await sleep(150);
  const whole = await P.$eval(`${CHAT} .ai-msg.bot`, m => m.innerText.length);
  check(part < whole, '답이 오는 대로 보임', [part, whole]);
  check(f1.left === '무료 질문 2번 남음' && (await foot(P)).left === '무료 질문 2번 남음', '첫 quota 를 받는 순간 2번 남음으로', f1);
  check(chats(from).length === 1 && mock.requests.slice(from).every(q => q.path === '/chat'), '질문 뒤에 /status 를 다시 묻지 않음');
  check(chats(from).length === 1 && JSON.stringify(chats(from)[0].body.request.messages).includes('준비물 알려 줘') && (await P.$eval(`${CHAT} textarea`, t => t.value)) === '', '안내에 동의하면 하려던 질문이 그대로 이어지고 입력칸이 비워짐');
  await look(P, '답');
  await shot(P, 'left');

  section('A2. 요청 모양 · 질문 번호 · 토큰');
  const token = await P.evaluate(() => FB.user.getIdToken());
  let q = chats(from)[0];
  check(Object.keys(q.body).sort().join() === 'group,kind,request,tier,turn' && q.body.group === trip && q.body.kind === 'chat' && q.body.tier === 'basic' && /^[A-Za-z0-9_-]{8,40}$/.test(q.body.turn), '본문: group · turn · kind · tier · request', { k: Object.keys(q.body), g: q.body.group, kind: q.body.kind, t: q.body.turn });
  check(q.headers.authorization === `Bearer ${token}` && !('x-api-key' in q.headers) && !('anthropic-version' in q.headers) && !('referer' in q.headers) && !('cookie' in q.headers), 'Authorization 에 Firebase ID 토큰, 키 · 쿠키 · 리퍼러 없음');
  check(!('model' in q.body.request) && !('stream' in q.body.request) && q.body.request.max_tokens === 8192 && q.body.request.tools.length > 0 && !q.body.request.tools.some(t => 'type' in t), 'request 에 model · stream 없음, 도구에 서버 도구 없음', Object.keys(q.body.request));
  const uidA = await P.evaluate(() => myUid());
  check(![trip, uidA, 'appamy@'].some(x => JSON.stringify(q.body.request).includes(x)), '모델이 보는 내용에 모임 id · uid · 이메일 없음');
  app.quota(trip, 9, 9);
  mock.script([{ text: '찾아볼게요.', calls: [{ name: 'list_groups', args: {} }] }, { calls: [{ name: 'read_feed', args: {} }] }, { text: '다 봤어요.' }]);
  from = mock.requests.length;
  await ask(P, '내 모임이 몇 개야');
  let cs = chats(from);
  check(cs.length === 3 && new Set(cs.map(c => c.body.turn)).size === 1 && cs.map(c => c.charged).join() === 'true,false,false', '도구 왕복 3번이 모두 같은 turn, 한 번만 셈', cs.map(c => [c.body.turn, c.charged]));
  check(cs[0].body.turn !== q.body.turn && new Set(cs.map(c => JSON.stringify([c.body.request.system, c.body.request.tools]))).size === 1, '새 질문은 새 turn, 한 질문 동안 system · tools 는 글자까지 같음');
  check(cs.every(c => !c.shapeError) && cs[2].body.request.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'thinking')), '생각 블록을 받은 그대로 되돌려 보냄', cs.map(c => c.shapeError));
  check((await foot(P)).left === '무료 질문 8번 남음', '도구 왕복 뒤 1만 줄어듦', await foot(P));
  // 제안 카드 → 적용
  mock.script([{ text: '제안할게요.', calls: [{ name: 'propose_changes', args: { summary: '준비 하나', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'APPMARK 우산', 상태: '미완' } }] } }] }, { text: '카드에서 적용해 주세요.' }]);
  await ask(P, '우산도 챙기자');
  await P.$eval(`${CHAT} .ai-prop [data-ai="card-apply"][data-i="all"]`, b => b.click());
  await P.waitForSelector(`${CHAT} .ai-prop .cp-done`); await settled(P);
  check(await P.evaluate(() => rowsOf('준비').some(r => r.할일 === 'APPMARK 우산')), '제안 카드를 적용하면 저장됨');
  await look(P, '제안 카드');

  section('A3. 오류마다');
  const errs = [
    ['429:daily_cap', 1, '오늘 물어볼 수 있는 만큼 다 물어봤어요. 내일 다시 물어봐 주세요.', 0],
    ['403:not_member', 1, '이 모임에 들어 있는 사람만 쓸 수 있어요.', 0],
    ['409:turn_conflict', 1, '이 답은 이어서 받을 수 없어요. 다시 시도해 주세요.', 1],
    ['413:too_large', 1, '보내는 내용이 너무 길어요. 새 대화로 다시 시작해 보세요.', 0],
    ['400:invalid_request', 1, '이 질문은 보낼 수 없어요. 새 대화에서 다시 물어봐 주세요.', 0],
    ['500:internal', 1, '서버에 문제가 있어요. 조금 뒤에 다시 시도해 주세요.', 1],
    ['503:', 1, '서버에 문제가 있어요. 조금 뒤에 다시 시도해 주세요.', 1], // 함수까지 가지 못한 503 은 ‘쉼’이 아님
    ['502:upstream_error', 2, '답을 받지 못했어요. 다시 시도해 주세요.', 1],
    ['504:upstream_timeout', 2, '답이 너무 늦어서 멈췄어요. 다시 시도해 주세요.', 1],
    ['cut', 1, '답이 오다가 연결이 끊겼어요. 다시 시도해 주세요.', 1],
  ];
  for (const [code, times, want, again] of errs) {
    app.next(...Array(times).fill(code)); from = mock.requests.length;
    await ask(P, `오류 ${code}`);
    f = await foot(P); cs = chats(from);
    check(f.err === want && f.retry === again && f.set === 0 && f.typing && cs.length === times && new Set(cs.map(c => c.body.turn)).size === 1, `${code}: ${want}${times > 1 ? ' (같은 turn 으로 저절로 한 번 더 한 뒤)' : ''}`, { f, n: cs.length });
    await look(P, code);
  }
  // 끊긴 뒤 다시 시도 = 새 turn
  const cutTurn = cs[0].body.turn; from = mock.requests.length;
  mock.script([{ text: '이번에는 끝까지 왔어요.' }]);
  await P.$eval(`${CHAT} [data-ai="retry"]`, b => b.click());
  await P.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('이번에는 끝까지 왔어요')); await idle(P);
  cs = chats(from);
  check(cs.length === 1 && cs[0].body.turn !== cutTurn && cs[0].charged, '다시 시도는 새 turn');
  // 502 뒤 저절로 한 번 더 → 사용자는 모르고 답을 받음
  app.next('502:upstream_error'); mock.script([{ text: '두 번째에 받은 답' }]); from = mock.requests.length;
  await ask(P, '한 번만 막힘'); cs = chats(from);
  check((await foot(P)).err === '' && cs.length === 2 && cs[0].body.turn === cs[1].body.turn && (await P.$eval(CHAT, o => o.innerText)).includes('두 번째에 받은 답'), '첫 요청의 502 는 같은 turn 으로 저절로 다시', cs.map(c => c.body.turn));
  // 도구 결과를 들고 간 요청의 502 는 저절로 다시 하지 않음
  mock.script([{ calls: [{ name: 'list_groups', args: {} }] }]); app.next('ok', '502:upstream_error'); from = mock.requests.length;
  await ask(P, '중간에 막힘');
  check(chats(from).length === 2 && (await foot(P)).err === '답을 받지 못했어요. 다시 시도해 주세요.', '도구 왕복 중의 502 는 저절로 다시 하지 않음');
  // 401
  app.reject401 = 1; mock.script([{ text: '토큰을 새로 받은 답' }]); from = mock.requests.length;
  await ask(P, '토큰이 지남'); cs = chats(from);
  check(cs.length === 2 && cs[0].status === 401 && cs[0].body.turn === cs[1].body.turn && (await foot(P)).err === '', '401 이면 토큰을 새로 받아 한 번만 다시');
  app.reject401 = 9; from = mock.requests.length;
  await ask(P, '로그인이 풀림'); cs = chats(from); app.reject401 = 0;
  check(cs.length === 2 && (await foot(P)).err === '로그인이 풀렸어요. 다시 로그인한 뒤에 물어봐 주세요.', '계속 401 이면 두 번에서 멈추고 다시 로그인하라고', await foot(P));
  // 멈추기
  mock.script([{ text: '멈출 답 '.repeat(40), slow: true }]); const ab = mock.aborted;
  await type(P, '길게 말해 줘');
  await P.waitForFunction(() => { const m = document.querySelector('.ov.ai-chat .ai-msg.live'); return m && m.innerText.includes('멈출 답'); });
  await P.$eval(`${CHAT} .ai-send.stop`, b => b.click()); await idle(P); await sleep(300);
  check(mock.aborted === ab + 1 && (await P.$eval(CHAT, o => o.innerText)).includes('여기서 멈췄어요'), '멈추기를 누르면 서버로 가던 요청도 끊김');

  section('A4. 다 씀 · 없음 · 쉼');
  app.quota(trip, 1, 3);
  mock.script([{ text: '마지막 답' }]);
  await ask(P, '마지막 질문');
  f = await foot(P);
  check(f.out === '이 모임의 무료 질문을 다 썼어요.' && !f.typing && f.mykey === 1 && !f.retry && f.left === '', '마지막 질문 뒤: 입력칸 대신 한 줄과 내 키 연결', f);
  check((await P.$eval(CHAT, o => o.innerText)).includes('마지막 답'), '받은 답은 그대로 보임');
  await look(P, '다 씀');
  await shot(P, 'out');
  from = mock.requests.length;
  await P.evaluate(() => { const t = document.querySelector('.ov.ai-chat textarea'); t.value = '몰래'; t.form.requestSubmit(); }); await sleep(400);
  check(!chats(from).length, '막혔을 때는 어떤 길로도 보내지 않음');
  await P.evaluate(() => { document.querySelector('.ov.ai-chat textarea').value = ''; });
  await P.$eval(`${CHAT} [data-ai="mykey"]`, b => b.click());
  await P.waitForSelector(`${SET} [data-ai-key]`); await sleep(420);
  check(await P.$eval(`${SET} [data-ai-mode="key"]`, b => b.getAttribute('aria-pressed')) === 'true', '내 키 연결 → AI 설정의 내 키 쪽');
  await P.evaluate(() => closeOverlay()); await sleep(420);
  await closeAll(P);
  await P.evaluate(() => AI.receipt()); await sleep(300);
  check((await P.evaluate(() => document.body.innerText)).includes('이 모임의 무료 질문을 다 썼어요'), '영수증 단추도 사진을 고르기 전에 알려 줌');
  // 다른 사람이 마지막 것을 씀: 화면은 1번 남았는데 402
  app.quota(trip, 1, 3); await openChat(P); await P.waitForFunction(() => /1번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  app.quota(trip, 0, 3); await ask(P, '늦은 질문'); f = await foot(P);
  check(f.err === '답을 받지 못했어요.' && f.out === '이 모임의 무료 질문을 다 썼어요.' && !f.typing && !f.retry && f.mykey === 1, '402: 적은 질문은 남고 보내기가 막힘', f);
  await look(P, '402'); await closeAll(P);
  // 쉼
  app.quota(trip, 3, 3); await openChat(P); await P.waitForFunction(() => /3번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  app.paused = true; await ask(P, '쉬는 때'); f = await foot(P);
  check(f.out === '지금은 무료 질문이 잠시 쉬고 있어요.' && !f.typing && f.mykey === 1 && f.err === '답을 받지 못했어요.', '503 budget_paused: 잠시 쉰다고 하고 막음', f);
  await look(P, '쉼'); await closeAll(P);
  app.paused = false; await openChat(P); await P.waitForFunction(() => document.querySelector('.ov.ai-chat textarea').offsetParent);
  check((await foot(P)).left === '무료 질문 3번 남음', '풀린 뒤 창을 다시 열면 다시 쓸 수 있음'); await closeAll(P);
  // 처음부터 없는 모임
  const bare = await group(P, '무료 없는 모임', 'meetup'); app.quota(bare, 0, 0);
  await openChat(P); await P.waitForFunction(() => document.querySelector('.ov.ai-chat .ai-empty [data-ai="mykey"]')); f = await foot(P);
  check(f.empty === '이 모임에는 무료 질문이 없어요' && !f.typing && !f.chips && f.mykey === 1, '지급 0인 모임: 빈 대화 가운데에 한 줄과 내 키 연결', f);
  await look(P, '지급 0'); await shot(P, 'none'); await closeAll(P);
  // 답을 받는 동안 온 /status 가 새 수를 덮지 않음
  const race = await group(P, '늦은 상태', 'meetup'); app.lag = 1500;
  await P.evaluate(() => AI.open()); await P.waitForSelector(`${CHAT} textarea`); await sleep(420);
  mock.script([{ text: '빨리 온 답' }]); await ask(P, '먼저 물음'); await sleep(1600); app.lag = 0;
  check((await foot(P)).left === '무료 질문 2번 남음', '늦게 온 /status 가 답과 함께 온 수를 덮지 않음', [race, await foot(P)]); await closeAll(P);

  section('A5. 초안 · 영수증 · 장소 추천 · 여행지 추천');
  const meet = await group(P, '앱 AI 모임', 'meetup'); app.quota(meet, 9, 9);
  await P.evaluate(() => AI.draft()); await P.waitForSelector(`${CHAT} textarea`); await sleep(420);
  mock.script([{ text: '초안이에요.', calls: [{ name: 'propose_changes', args: { summary: '초안', changes: [{ op: 'create', tab: '일정', fields: { 날짜: '2027-02-13', 시간: '', 제목: 'APPDRAFT 첫 모임' } }] } }] }, { text: '카드에서 적용해 주세요.' }]);
  from = mock.requests.length; await ask(P, '매달 하는 독서 모임'); cs = chats(from);
  check(cs.length === 2 && cs.every(c => c.body.kind === 'draft') && cs[0].body.turn === cs[1].body.turn, '초안: kind draft', cs.map(c => c.body.kind));
  await P.$eval(`${CHAT} .ai-prop [data-ai="card-apply"][data-i="all"]`, b => b.click()); await P.waitForSelector(`${CHAT} .ai-prop .cp-done`); await settled(P);
  check(await P.evaluate(() => S.data.일정.some(r => r.제목 === 'APPDRAFT 첫 모임')), '초안 카드를 적용하면 저장됨');
  from = mock.requests.length;
  const [fc] = await Promise.all([P.waitForFileChooser(), P.click(`${CHAT} [data-ai="receipt"]`)]);
  await fc.accept([RCPT]);
  await P.waitForSelector(`${RC} [data-ai-ok]`, { visible: true }); await sleep(420);
  const rcText = await look(P, '영수증 확인', RC);
  check(rcText.includes('이 사진이 서버를 거쳐 AI로 전송돼요') && !mock.requests.slice(from).length, '영수증: 보내기 전에 매번 묻고, 아직 보내지 않음', rcText.slice(0, 200));
  await P.$eval(`${RC} [data-help]`, b => b.click()); await P.waitForSelector('.ov.open #help-sheet [data-help-body]'); await sleep(300);
  check((await look(P, '영수증 도움말', '.ov.open #help-sheet')).includes('서버와 이 기기에 저장하지 않아요'), '영수증 도움말: 서버와 이 기기에 저장하지 않음');
  await P.keyboard.press('Escape'); await P.waitForFunction(() => !document.querySelector('.ov.open #help-sheet')); await sleep(300);
  await shot(P, 'receipt');
  mock.script([{ text: '정리했어요.', calls: [{ name: 'propose_changes', args: { summary: '영수증', changes: [{ op: 'create', tab: '비용', fields: { 항목: 'APPRCPT 저녁', 금액: 52000, 날짜: '2027-02-13', 분류: '식비' } }] } }] }, { text: '누가 냈는지 알려 주세요.' }]);
  await P.$eval(`${RC} [data-ai-ok]`, b => b.click());
  await P.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('누가 냈는지 알려 주세요')); await idle(P);
  cs = chats(from); const mid = (cs[0].images[0] || {}).mid || 'NONE';
  check(cs.length === 2 && cs.every(c => c.body.kind === 'receipt' && !c.shapeError) && cs[0].images.length === 1 && cs[0].images[0].w === 853 && !cs[1].images.length && !JSON.stringify(cs[1].body).includes(mid), '영수증: kind receipt, 첫 요청에만 줄인 사진 한 장', cs.map(c => [c.body.kind, c.images, c.shapeError]));
  check(!JSON.stringify(await chatDump(P)).includes(mid) && !(await P.evaluate(m => document.documentElement.outerHTML.includes(m), mid)), '사진 바이트가 이 기기의 대화 기록과 화면에 남지 않음');
  await look(P, '영수증 답'); await closeAll(P);
  app.quota(trip, 9, 9);
  await P.evaluate(id => openGroup(id), trip); await P.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, trip);
  await P.evaluate(() => AI.suggestPlaces()); await P.waitForSelector(`${CHAT} textarea`); await sleep(420);
  mock.script([{ calls: [{ name: 'suggest_places', args: { places: [{ 이름: '시라오 전망대', 지역: '세부 시티', 국내: false, 분류: '투어', 왜: '바람 쐬기 좋아요.' }] } }] }, { text: '골라 봤어요.' }]);
  from = mock.requests.length; await ask(P, '바람 쐴 곳'); cs = chats(from);
  check(cs.length === 2 && cs.every(c => c.body.kind === 'places') && (await P.$eval(CHAT, o => o.innerText)).includes('시라오 전망대'), '장소 추천: kind places, 목록이 보임', cs.map(c => [c.body.kind, c.shapeError]));
  await look(P, '장소 추천'); await closeAll(P);
  app.quota('_hub', 2, 3);
  await P.evaluate(() => goHub()); await P.waitForFunction(() => S.hub); await sleep(400);
  await P.evaluate(() => AI.suggestTrip()); await P.waitForSelector(`${CHAT} textarea`); await sleep(420);
  await P.waitForFunction(() => /남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  check((await foot(P)).left === '이번 달 무료 질문 2번 남음', '여행지 추천: 이번 달 무료 질문', await foot(P));
  mock.script([{ calls: [{ name: 'suggest_trips', args: { trips: [{ 이름: '강릉', 나라: '한국', 국내: true, 통화: 'KRW', 왜: '바다가 가까워요.', 추천기간: '1박 2일', 여행이름: '강릉 여행' }] } }] }, { text: '골라 봤어요.' }]);
  from = mock.requests.length; await ask(P, '가까운 바다'); cs = chats(from);
  check(cs.length === 2 && cs.every(c => c.body.kind === 'trip' && c.body.group === '_hub' && !c.shapeError) && (await P.$eval(CHAT, o => o.innerText)).includes('강릉'), '여행지 추천: 모임 _hub, kind trip', cs.map(c => [c.body.group, c.body.kind, c.shapeError]));
  app.quota('_hub', 1, 3); mock.script([{ text: '끝' }]); await ask(P, '마지막'); f = await foot(P);
  check(f.out === '이번 달 무료 질문을 다 썼어요.' && f.mykey === 1, '여행지 추천을 다 씀', f);
  await look(P, '여행지 추천'); await closeAll(P);

  section('A6. 긴 대화 · 후기 요약');
  const long = await group(P, '긴 대화', 'meetup'); app.quota(long, 99, 99);
  await openChat(P); from = mock.requests.length;
  for (let i = 0; i < 12; i++) { mock.script([{ calls: [{ name: 'list_groups', args: {} }] }, { calls: [{ name: 'list_groups', args: {} }] }, { calls: [{ name: 'list_groups', args: {} }] }, { text: `답${i}` }]); await ask(P, `긴 질문 ${i}`); }
  cs = chats(from); const lens = cs.map(c => c.body.request.messages.length);
  check(cs.length === 48 && cs.every(c => !c.shapeError) && Math.max(...lens) <= 60 && Math.max(...lens) > 45 && !(await foot(P)).err, '도구를 많이 쓴 긴 대화도 메시지 60개를 넘기지 않음', { max: Math.max(...lens), err: cs.map(c => c.shapeError).filter(Boolean) });
  await closeAll(P);
  const place = async pg => { await pg.evaluate(() => { openPlace({ 이름: '시라오 전망대', 지역: '세부', 나라: '필리핀', 국내: false }, { foot: 'none' }); }); await pg.waitForSelector('.ov.open .pl-h'); await sleep(300); const r = await pg.evaluate(() => ({ tabs: document.querySelectorAll('.ov.open [data-pl-tab]').length, sum: document.querySelector('.ov.open').innerText.includes('후기 요약') })); await closeAll(pg); return r; };
  let pl = await place(P);
  check(!pl.tabs && !pl.sum, '앱이 주는 AI: 장소 창에 후기 요약이 없음', pl);

  section('A7. 설정 · 내 키와 오가기');
  await P.evaluate(() => AI.openSettings()); await P.waitForSelector(`${SET} [data-ai-mode]`); await sleep(420);
  const setText = await look(P, 'AI 설정', SET);
  check(setText.includes('키 없이 바로 쓸 수 있어요') && await P.evaluate(() => !document.querySelector('.ov.ai-set [data-ai-key]') && !document.querySelector('.ov.ai-set .ai-sync') && document.querySelector('.ov.ai-set [data-ai-mode="app"]').getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.ov.ai-set [data-ai-mode]').length === 2), 'AI 설정: 앱 AI와 내 키 둘 중 하나, 지금은 앱 AI', setText);
  await shot(P, 'settings');
  await P.$eval(`${SET} [data-help]`, b => b.click()); await P.waitForSelector('.ov.open #help-sheet [data-help-body]'); await sleep(300);
  const help = await P.$eval('.ov.open #help-sheet', e => e.innerText);
  check(help.includes('서버를 거쳐 AI 처리 업체 Anthropic(미국)으로 전송돼요') && help.includes('내용을 저장하지 않고 사용량만 기록해요') && help.includes('마지막으로 쓴 때부터 6개월 뒤에 지워요') && help.includes('남은 잔액과 채운 기록은 계정이 있는 동안 서버에 남아요') && help.includes('기본은 무료 질문부터 쓰고'), '설정 도움말에는 어디로 가는지 사실대로', help.slice(0, 300));
  await P.keyboard.press('Escape'); await P.waitForFunction(() => !document.querySelector('.ov.open #help-sheet')); await sleep(300);
  const myCfg = () => P.evaluate(() => localStorage.getItem(`uritrip:v1:ai:${myUid()}`)), cfg0 = await myCfg();
  await P.$eval(`${SET} [data-ai-mode="key"]`, b => b.click()); await P.waitForSelector(`${SET} [data-ai-key]`);
  check(await P.evaluate(() => AI.canReview() === 'app') && !!cfg0 && await myCfg() === cfg0, '내 키를 눌러도 키를 넣기 전에는 기본 그대로');
  await P.type(`${SET} [data-ai-key]`, KEY); await P.$eval(`${SET} [data-ai="connect"]`, b => b.click()); await P.waitForSelector(`${SET} [data-ai-model]`);
  await shot(P, 'settings-key');
  check(await P.evaluate(() => JSON.parse(localStorage.getItem(`uritrip:v1:ai:${myUid()}`)).mode) === 'key' && await P.evaluate(() => AI.canReview()) === 'ok', '키를 연결하면 내 키로 바뀜');
  await closeAll(P);
  pl = await place(P); check(pl.tabs === 2, '내 키면 후기 요약이 다시 보임', pl);
  await P.evaluate(id => { if (S.hub || S.trip !== id) openGroup(id); }, bare); await P.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, bare);
  await openChat(P); from = mock.requests.length; f = await foot(P);
  check(f.typing && f.left === '' && f.model.includes('Claude') && !f.mykey, '무료 질문이 없던 모임에서도 내 키로는 물을 수 있고, 남은 수가 없음', f);
  check(f.tiers === '' && !f.gauge && !(await P.$$eval(`${CHAT} [data-ai="wallet"]`, l => l.filter(b => b.getClientRects().length).length)), '내 키 길에는 등급 고르기도 잔액도 없음', f);
  mock.script([{ text: '내 키로 받은 답' }]); await ask(P, '내 키 질문');
  let own = mock.requests.slice(from);
  check(own.length === 1 && own[0].provider === 'anthropic' && own[0].headers['x-api-key'] === KEY && !own[0].headers.authorization && own[0].body.stream === true && !!own[0].body.model, '내 키: 서버를 거치지 않고 제공사로 바로, 로그인 토큰 없음', own.map(o => [o.provider, o.path]));
  await P.$eval(`${CHAT} [data-ai="settings"]`, b => b.click()); await P.waitForSelector(`${SET} [data-ai-mode="app"]`); await sleep(420);
  await P.$eval(`${SET} [data-ai-mode="app"]`, b => b.click()); await sleep(100); await P.$eval(`${SET} [data-ai="done"]`, b => b.click()); await P.waitForFunction(() => !document.querySelector('.ov.ai-set')); await sleep(300);
  app.quota(bare, 2, 3); await closeAll(P); await openChat(P); await P.waitForFunction(() => /2번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  from = mock.requests.length; mock.script([{ text: '다시 기본' }]); await ask(P, '기본 질문');
  own = mock.requests.slice(from);
  check(own.length === 1 && own[0].provider === 'app' && !JSON.stringify([own[0].headers, own[0].body]).includes(KEY) && own[0].body.request.messages.length > 1, '설정에서 기본으로 바꾸면 서버로, 앞의 대화는 이어지고 키는 싣지 않음', own.map(o => o.provider));
  await look(P, '키가 있어도 기본'); await closeAll(P);
  await P.reload({ waitUntil: 'domcontentloaded' }); await signedIn(P);
  check(await P.evaluate(() => AI.canReview() === 'app' && !!JSON.parse(localStorage.getItem(`uritrip:v1:ai:${myUid()}`)).key.anthropic), '고른 길은 새로고침 뒤에도 그대로, 키는 지워지지 않음');
  await P.evaluate(() => openPrivacy()); await P.waitForSelector('.ov.open [data-help="pv-2"]'); await sleep(420);
  await P.$eval('.ov.open [data-help="pv-2"]', b => b.click()); await P.waitForSelector('.ov.open #help-sheet [data-help-body]'); await sleep(300);
  const pv = await P.$eval('.ov.open #help-sheet', o => o.innerText); await P.screenshot({ path: join(SHOTS, 'ai-app-privacy-light.png') });
  check(['이 앱의 서버를 거쳐 AI 처리 업체 Anthropic(미국)으로 전송돼요', '서버는 내용을 저장하지 않고', '누가 어느 모임에서 언제 얼마나 썼는지만 남겨요', '마지막으로 쓴 때부터 6개월(180일) 뒤에 저절로 지워지고, 회원 탈퇴를 해도 그때까지는 남아요', '남은 잔액과 언제 어떤 코드로 얼마를 채웠는지를 계정마다 서버에 남겨요', '회원 탈퇴를 하면 잔액은 바로 지우고, 채운 기록은 그때부터 6개월(180일) 뒤에 지워요', '코드를 틀린 횟수도', '내가 고른 AI 회사(Anthropic, OpenAI, Google)로 바로 전송돼요'].every(s => pv.includes(s)), '개인정보 안내에 두 길이 모두 사실대로');
  await closeAll(P);
  await P.evaluate(() => openPrivacy()); await P.waitForSelector('.ov.open [data-help="pv-3"]'); await sleep(420);
  await P.$eval('.ov.open [data-help="pv-3"]', b => b.click()); await P.waitForSelector('.ov.open #help-sheet [data-help-body]'); await sleep(300);
  check((await P.$eval('.ov.open #help-sheet', o => o.innerText)).includes('남은 AI 잔액은 사라지고 되살릴 수 없어요'), '개인정보 안내의 회원 탈퇴에 잔액이 사라진다는 것');
  check((await P.$eval('.ov.open #help-sheet', o => o.innerText)).includes('AI 사용 기록(질문과 답의 내용은 없음)은 바로 지워지지 않고, 마지막으로 쓴 때부터 6개월 뒤에 지워져요'), '개인정보 안내의 회원 탈퇴에도 남는 기록을 적음');
  await closeAll(P); await P.close(); await ctxA.close();

  section('A8. 예전부터 키를 쓰던 사람 · 계정에 저장한 키 · 데모');
  const old = { provider: 'anthropic', model: { anthropic: 'claude-opus-5-5', openai: '', gemini: '' }, key: { anthropic: KEY, openai: '', gemini: '' }, sync: false, at: 5, syncUid: '' }; // mode 칸이 없던 때의 모양
  const ctxO = await browser.createBrowserContext();
  let O = await open(ctxO, at('appold'), 'old'); await signedIn(O);
  await O.evaluate(o => localStorage.setItem(`uritrip:v1:ai:${myUid()}`, JSON.stringify(o)), old);
  await O.reload({ waitUntil: 'domcontentloaded' }); await signedIn(O);
  await group(O, '키 쓰는 모임', 'meetup'); from = mock.requests.length;
  await openChat(O); mock.script([{ text: '예전처럼' }]); await ask(O, '그대로 되나'); check(!(await O.$('.ov.ai-notice')), '내 키 길에는 안내 창이 뜨지 않음'); own = mock.requests.slice(from); f = await foot(O);
  check(own.length === 1 && own[0].provider === 'anthropic' && own[0].headers['x-api-key'] === KEY && f.left === '' && /claude/i.test(f.model), '저장된 키가 있던 사람: 설정을 건드리지 않아도 예전처럼 제공사로 바로 (서버에는 /status 도 안 감)', own.map(o => [o.provider, o.path]));
  await closeAll(O);
  await O.evaluate(() => AI.openSettings()); await O.waitForSelector(`${SET} [data-ai="sync"]`); await sleep(420);
  check(await O.$eval(`${SET} [data-ai-mode="key"]`, b => b.getAttribute('aria-pressed')) === 'true', '설정에는 내 키가 골라져 있음');
  await O.$eval(`${SET} [data-ai="sync"]`, b => b.click()); await O.waitForSelector(`${SET} [data-ai="sync"][aria-checked="true"]`); await sleep(800);
  // 내 키로 물어 실패한 질문을 기본으로 바꿔 다시 시도: 앱이 주는 AI 의 첫 호출이라 여기서도 같은 문
  await closeAll(O); await openChat(O); mock.setMode('500'); await ask(O, '막힌 질문'); mock.setMode('ok');
  app.quota(await O.evaluate(() => S.trip), 9, 9);
  await O.$eval(`${CHAT} [data-ai="settings"]`, b => b.click()); await O.waitForSelector(`${SET} [data-ai-mode="app"]`); await sleep(420);
  await O.$eval(`${SET} [data-ai-mode="app"]`, b => b.click()); await sleep(100); await O.$eval(`${SET} [data-ai="done"]`, b => b.click()); await O.waitForFunction(() => !document.querySelector('.ov.ai-set')); await sleep(420);
  from = mock.requests.length; await O.$eval(`${CHAT} [data-ai="retry"]`, b => b.click()); await notice(O); await noticeTap(O, '.btn[data-close]');
  check(!chats(from).length && (await foot(O)).retry === 1, '다시 시도도 같은 문, 취소하면 다시 시도 단추가 그대로', await foot(O));
  mock.script([{ text: '서버로 받은 답' }]); await O.$eval(`${CHAT} [data-ai="retry"]`, b => b.click()); await notice(O); await noticeTap(O, '[data-ai-agree]');
  await O.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('서버로 받은 답')); await idle(O);
  check(chats(from).length === 1, '동의하면 다시 시도가 이어짐');
  const synced = await O.evaluate(async () => { await new Promise(r => setTimeout(r, 500)); return { mine: JSON.parse(localStorage.getItem(`uritrip:v1:ai:${myUid()}`)), acct: await Account.getPrivate('ai') }; });
  check(synced.mine.notice === 2 && synced.mine.tier === 'basic' && !('tier' in (synced.acct || {})) && synced.mine.sync === true && synced.acct && !('notice' in synced.acct) && !('mode' in synced.acct), '계정 저장을 켰어도 동의와 등급은 계정으로 올라가지 않음', { mine: synced.mine.notice, acct: Object.keys(synced.acct || {}) });
  await closeAll(O); await O.close();
  // 다른 기기(새 브라우저)에서 같은 계정: 저장한 키를 받기 전에 바로 물어도 서버가 아니라 내 키로
  const ctxO2 = await browser.createBrowserContext();
  O = await open(ctxO2, at('appold'), 'old-2'); await signedIn(O); await O.waitForFunction(() => S.data.여행.length);
  await O.evaluate(() => openGroup(S.data.여행[0].id)); await O.waitForFunction(() => FB.loaded.has(S.trip)); from = mock.requests.length;
  await O.evaluate(() => AI.open()); await O.waitForSelector(`${CHAT} textarea`); mock.script([{ text: '내 키로' }]); await ask(O, '바로 물음'); own = mock.requests.slice(from).filter(x => x.method === 'POST');
  check(own.length === 1 && own[0].provider === 'anthropic', '계정에 저장한 키가 있으면 다른 기기에서도 내 키로', mock.requests.slice(from).map(o => [o.provider, o.path]));
  await O.close(); await ctxO2.close(); await ctxO.close();

  const ctxD = await browser.createBrowserContext();
  const D = await open(ctxD, `${BASE}?demo&aimock=${mock.port}&today=2027-01-05`, 'demo'); await D.waitForFunction(() => window.AI && typeof MODE !== 'undefined' && MODE === 'demo' && !document.querySelector('#app').hidden);
  from = mock.requests.length;
  await D.evaluate(() => openGroup(S.data.여행[0].id)); await sleep(500); await openChat(D);
  check(await D.evaluate(() => !AI.isReady() && AI.canReview() === 'nokey' && document.querySelector('.ov.ai-chat').innerText.includes('AI를 연결해 주세요')), '데모: 예전처럼 AI를 연결해 주세요');
  await closeAll(D); await D.evaluate(() => AI.openSettings()); await D.waitForSelector(`${SET} [data-ai-key]`);
  check(!(await D.$(`${SET} [data-ai="wallet"]`)) && await D.evaluate(() => AI.closeWallet().then(() => true)), '데모에는 잔액이 없고, 지갑 닫기는 아무 데도 가지 않고 끝남');
  check(!(await D.$(`${SET} [data-ai-mode]`)) && mock.requests.length === from, '데모 설정에는 고르기가 없고 서버로 가는 요청도 없음'); await D.close(); await ctxD.close();

  section('A9. 등급 · 잔액 · 코드');
  const ctxW = await browser.createBrowserContext();
  let W = await open(ctxW, at('appwal'), 'wal'); await signedIn(W);
  const wuid = await W.evaluate(() => myUid()), wg = await group(W, '잔액 모임', 'meetup'); app.quota(wg, 6, 6);
  const WL = '.ov.ai-walov.open';
  const cfgW = () => W.evaluate(() => JSON.parse(localStorage.getItem(`uritrip:v1:ai:${myUid()}`) || '{}'));
  const tapTier = async v => { await W.$eval(`${CHAT} [data-ai="tier"][data-v="${v}"]`, b => b.click()); await sleep(80); };
  const walText = () => W.$eval(`${WL} .sheet-b`, o => o.innerText);
  const codeErr = () => W.$eval(`${WL} .f-err`, e => (e.hidden ? '' : e.innerText));
  const putCode = async (v, times = 1) => { await W.$eval(`${WL} input`, i => { i.value = ''; }); if (v) await W.type(`${WL} input`, v); await W.evaluate((s, k) => { for (let i = 0; i < k; i++) document.querySelector(`${s} form`).requestSubmit(); }, WL, times); await W.waitForFunction(s => { const b = document.querySelector(`${s} form button`); return !b || !b.disabled; }, {}, WL); await sleep(120); };
  const redeems = k => mock.requests.slice(k).filter(r => r.path === '/redeem');
  const closeWal = async () => { await W.evaluate(() => closeOverlay()); await W.waitForFunction(() => !document.querySelector('.ov.ai-walov')); await sleep(420); };
  /** 원가 단위의 숫자가 화면이나 DOM 에 없는지 */
  const rawIn = async () => { const w = app.wallet(wuid), t = await W.evaluate(() => document.documentElement.outerHTML); return [w.left, w.top].filter(x => x > 999).some(x => t.includes(String(x)) || t.includes(x.toLocaleString('ko-KR'))); };
  await openChat(W); await W.waitForFunction(() => /6번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  for (const w of [360, 430]) {
    await W.setViewport({ width: w, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200);
    const r = await W.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, b: [...document.querySelectorAll('.ov.ai-chat .ai-pay button')].map(b => { const c = b.getBoundingClientRect(); return [b.innerText, Math.round(c.width), Math.round(c.height), c.left >= 0 && c.right <= innerWidth]; }) }));
    check(r.over <= 0 && r.b.length === 3 && r.b.every(x => x[1] >= 44 && x[2] >= 44 && x[3]), `${w}px: 남은 양과 등급 단추 44px 이상, 넘치지 않음`, r);
  }
  await shot360(W, 'free');
  from = mock.requests.length; await tapTier('smart'); await W.waitForSelector(WL); await sleep(420);
  let wt = await walText();
  check(wt.includes('SMART는 잔액이 있어야 쓸 수 있어요.') && wt.includes('아직 넣은 잔액이 없어요.') && !(await W.$(`${WL} .bar`)) && (await foot(W)).tiers === '기본* SMART' && !chats(from).length && (await cfgW()).tier !== 'smart', '잔액 없이 SMART를 누르면: 바뀌지 않고, 잔액 창에서 까닭과 코드 칸 (빈 게이지 없음)', wt);
  await look(W, '빈 잔액 창', WL); await shot360(W, 'wallet-none');
  from = mock.requests.length; await putCode('');
  check(await codeErr() === '코드를 적어 주세요.' && !redeems(from).length, '빈 코드는 보내지 않음');
  app.redeemLag = 300; await putCode('NOPE-NOPE-1', 3); app.redeemLag = 0;
  check(redeems(from).length === 1 && await codeErr() === '쓸 수 없는 코드예요. 잘못 적었거나, 이미 다 쓰였거나, 기간이 끝난 코드일 수 있어요.', '없는 코드: 세 까닭을 함께 말하는 한 문장, 여러 번 눌러도 한 번만', [redeems(from).length, await codeErr()]);
  await look(W, '코드 오류', WL); await shot360(W, 'code-error');
  app.locked = true; await putCode('NOPE-NOPE-1'); app.locked = false;
  check(await codeErr() === '코드를 여러 번 틀려서 잠시 막혔어요. 시간이 지난 뒤에 다시 넣어 주세요.', '코드가 잠김');
  app.codes.set('G0ABCD21', 443210); app.dropRedeem = true; await putCode('go-ab cd-2l');
  check((await codeErr()).startsWith('코드가 들어갔는지 확인하지 못했어요.') && (await walText()).includes('아직 넣은 잔액이 없어요') && (await W.$eval(`${WL} input`, i => i.value)) === 'go-ab cd-2l', '답을 못 받음: 모른다고 말하고 적은 코드는 그대로', await codeErr());
  await putCode('go-ab cd-2l'); wt = await walText();
  check(await codeErr() === '' && (await W.$eval(`${WL} input`, i => i.value)) === '' && /기본\s+보통 201번쯤 남음/.test(wt) && /SMART\s+보통 10번쯤 남음/.test(wt) && !!(await W.$(`${WL} .bar`)), '같은 코드로 다시 누르면: 두 번 들어가지 않고, 들어간 잔액을 보여 줌', [await codeErr(), wt]);
  const c1 = await cfgW(); f = await foot(W);
  check(c1.tier === 'smart' && f.tiers === '기본 SMART*' && f.left === '보통 10번쯤 남음' && f.gauge && redeems(from).length === 4 && (await W.evaluate(() => document.querySelector('#toasts').innerText)).includes('잔액을 채우고 SMART로 바꿨어요'), 'SMART를 누르려다 채우면 SMART로 바뀌고 그렇다고 말함, 등급은 이 기기의 설정에', [c1, f]);
  await putCode('G0ABCD21'); check((await codeErr()).startsWith('이미 넣은 코드예요.') && app.wallet(wuid).left === 443210, '또 넣으면 이미 넣은 코드라고', await codeErr());
  await W.$eval(`${WL} input`, i => { i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); });
  check(!(await rawIn()), '원가 단위 숫자가 화면에도 DOM 에도 없음'); await look(W, '잔액 창', WL); await sleep(3600); await shot360(W, 'wallet');
  await W.$eval(`${WL} [data-help]`, b => b.click()); await W.waitForSelector('.ov.open #help-sheet [data-help-body]'); await sleep(300);
  const wh = await look(W, '잔액 도움말', '.ov.open #help-sheet');
  check(['물어본 만큼 줄어요', '나중에 청구하지 않아요', '기본보다 많이 줄어요', '긴 대화와 영수증 사진은 더 많이 써요', '어림한 수', '회원 탈퇴를 하면 남은 잔액은 사라지고'].every(x => wh.includes(x)) && !/[·—–•※]|결제|구매|충전/.test(wh), '잔액 도움말: 줄어드는 법 · 어림 · 청구 없음 · 탈퇴', wh);
  await W.keyboard.press('Escape'); await W.waitForFunction(() => !document.querySelector('.ov.open #help-sheet')); await sleep(300); await closeWal();
  // SMART 로 묻기
  mock.script([{ text: 'SMART 의 답' }]); from = mock.requests.length; await type(W, '스마트 질문'); await notice(W); await noticeTap(W, '[data-ai-agree]'); await W.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('SMART 의 답')); await idle(W); await sleep(150);
  cs = chats(from); f = await foot(W);
  check(cs.length === 1 && cs[0].body.tier === 'smart' && cs[0].pay === 'wallet' && f.left === '보통 9번쯤 남음' && f.grade === 'SMART' && app.of(wg).left === 6, 'SMART로 묻기: tier smart, 잔액이 줄고 무료 수는 그대로, 답에 SMART 표시', [cs.map(c => c.body.tier), f]);
  await look(W, 'SMART 답'); await shot360(W, 'smart');
  // 질문 도중에 등급을 바꿔도 그 질문은 끝까지
  mock.script([{ text: '찾아볼게요. '.repeat(20), slow: true, calls: [{ name: 'list_groups', args: {} }] }, { text: '도중에 바꾼 답' }]); from = mock.requests.length;
  await type(W, '도중에 바꾸기'); await W.waitForFunction(() => { const m = document.querySelector('.ov.ai-chat .ai-msg.live'); return m && m.innerText.includes('찾아볼게요'); });
  await tapTier('basic'); await W.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('도중에 바꾼 답')); await idle(W); await sleep(150);
  cs = chats(from); f = await foot(W);
  check(cs.length === 2 && cs.every(c => c.body.tier === 'smart') && f.grade === 'SMART' && f.tiers === '기본* SMART' && f.left === '무료 질문 6번 남음' && !f.gauge, '답을 받는 동안 기본으로 바꿔도 그 질문은 SMART 그대로, 다음 질문은 무료 질문', [cs.map(c => c.body.tier), f]);
  mock.script([{ text: '기본의 답' }]); from = mock.requests.length; await ask(W, '기본 질문'); f = await foot(W);
  check(chats(from)[0].body.tier === 'basic' && chats(from)[0].pay === 'free' && f.left === '무료 질문 5번 남음' && f.grade === '', '기본 답에는 표시가 없고 무료 질문에서 나감', f); await shot360(W, 'basic-free');
  // 이어서 받기 = 그 답의 등급, 다시 받기 = 지금 고른 등급
  await tapTier('smart');
  mock.script([{ text: '제안해요.', calls: [{ name: 'propose_changes', args: { summary: '하나', changes: [{ op: 'create', tab: '일정', fields: { 날짜: '2027-02-20', 시간: '', 제목: 'WALGO 모임' } }] } }] }]); app.next('ok', '502:upstream_error');
  await ask(W, '제안하다 끊김'); await tapTier('basic');
  await W.$eval(`${CHAT} .ai-prop [data-ai="card-apply"][data-i="all"]`, b => b.click()); await W.waitForSelector(`${CHAT} [data-ai="goon"]`); await settled(W);
  mock.script([{ text: '이어서 받은 답' }]); from = mock.requests.length; await W.$eval(`${CHAT} [data-ai="goon"]`, b => b.click()); await W.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('이어서 받은 답')); await idle(W);
  check(chats(from)[0].body.tier === 'smart' && (await foot(W)).tiers === '기본* SMART', '이어서 받기는 앞의 답과 같은 SMART로, 고른 것은 그대로 기본');
  await tapTier('smart'); app.next('cut'); await ask(W, '끊길 질문'); await tapTier('basic');
  mock.script([{ text: '기본으로 다시 받은 답' }]); from = mock.requests.length; await W.$eval(`${CHAT} [data-ai="retry"]`, b => b.click()); await W.waitForFunction(() => document.querySelector('.ov.ai-chat').innerText.includes('기본으로 다시 받은 답')); await idle(W); await sleep(150);
  check(chats(from)[0].body.tier === 'basic' && (await foot(W)).grade === '', '다시 시도는 지금 고른 등급으로');
  // 무료 수가 남아도 하루 수를 넘겨 잔액에서 나가면 잔액을 보임 → 무료로 돌아오면 무료 수
  app.freeOff = true; mock.script([{ text: '잔액으로 받은 기본' }]); await ask(W, '무료 길이 막힘'); f = await foot(W);
  check(/^보통 \d+번쯤 남음$/.test(f.left) && f.gauge && f.tiers === '기본* SMART' && !f.err, '무료 수가 남았어도 잔액에서 나갔으면 남은 양은 잔액으로', f); await shot360(W, 'basic-wallet');
  app.freeOff = false; mock.script([{ text: '다시 무료' }]); await ask(W, '무료 길이 풀림'); check(/^무료 질문/.test((await foot(W)).left), '무료로 나가면 다시 무료 질문 수');
  // 새로고침 뒤에도 고른 등급과 SMART 표시
  app.purse(wuid, 443210); await tapTier('smart'); mock.script([{ text: '남을 답' }]); await ask(W, '새로고침 전'); await sleep(700);
  await W.reload({ waitUntil: 'domcontentloaded' }); await signedIn(W); await W.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, wg); await openChat(W); await W.waitForFunction(() => /남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); f = await foot(W);
  check(f.tiers === '기본 SMART*' && f.left === '보통 9번쯤 남음' && f.grade === 'SMART', '새로고침 뒤에도 고른 등급과 답의 SMART 표시가 그대로', f);
  check((await W.evaluate(() => { const d = document.createElement('div'); d.innerHTML = AI.settingsRowHTML(); return d.querySelector('.d').textContent; })) === 'SMART', '설정 줄에는 고른 등급');
  // 영수증: 잔액에서 나간다고 보내기 전에
  { const [c] = await Promise.all([W.waitForFileChooser(), W.click(`${CHAT} [data-ai="receipt"]`)]); await c.accept([RCPT]); await W.waitForSelector(`${RC} [data-ai-ok]`, { visible: true }); await sleep(420);
    check((await look(W, '영수증 SMART', RC)).includes('SMART로 받고 잔액에서 써요.'), '영수증 확인 창: SMART로 받고 잔액에서 쓴다고'); await shot360(W, 'receipt-smart');
    await W.evaluate(() => closeOverlay()); await W.waitForFunction(() => !document.querySelector('.ov.ai-rcov')); await sleep(420); }
  // 다른 창(기기)이 같은 지갑을 쓰는 중
  app.next('429:wallet_busy'); from = mock.requests.length; await ask(W, '겹친 질문'); f = await foot(W);
  check(f.err === '다른 답을 받는 중이라 잔액을 쓸 수 없어요. 그 답이 끝난 뒤에 다시 시도해 주세요.' && f.retry === 1 && f.typing && chats(from).length === 1, 'wallet_busy: 끝난 뒤 다시', f);
  mock.script([{ calls: [{ name: 'list_groups', args: {} }] }, { text: '기다렸다 받은 답' }]); app.next('ok', '429:wallet_busy', 'ok'); from = mock.requests.length; await ask(W, '도중에 겹침'); cs = chats(from); f = await foot(W);
  check(cs.length === 3 && new Set(cs.map(c => c.body.turn)).size === 1 && !f.err && (await W.$eval(CHAT, o => o.innerText)).includes('기다렸다 받은 답'), 'wallet_busy 가 질문 도중에 오면 같은 turn 으로 저절로 기다렸다가 이어짐', [cs.length, f.err]);
  app.next('402:wallet_low'); await ask(W, '너무 긴 대화'); f = await foot(W);
  check(f.err === '대화가 길어서 남은 잔액으로는 받을 수 없어요. 새 대화에서 물어봐 주세요.' && f.fresh === 1 && f.code === 1 && !f.retry && f.typing, 'wallet_low: 새 대화와 코드 넣기', f); await look(W, 'wallet_low'); await shot360(W, 'low');
  app.next('503:budget_paused'); await ask(W, '잔액 길이 쉼'); f = await foot(W);
  check(f.err === '서비스 전체의 이번 달 사용 한도에 닿아서 지금은 잔액으로 물을 수 없어요. 내 잔액은 그대로 있어요.' && f.set === 1 && f.typing && !f.out, 'budget_paused 가 잔액 길에서 오면: 잔액은 그대로라고, 막지는 않음', f);
  app.next('429:daily_cap'); await ask(W, '하루 수'); check((await foot(W)).err === '오늘 물어볼 수 있는 만큼 다 물어봤어요. 내일 다시 물어봐 주세요.', 'daily_cap 은 잔액 길에서도 같은 글');
  await W.$eval(`${CHAT} [data-ai="new"]`, b => b.click()); await sleep(200);
  // 도중에 바닥남: 받은 데까지 남고, 다음부터 기본
  app.purse(wuid, 20000, 443210); mock.script([{ text: '앞부분은 받은 글.', calls: [{ name: 'list_groups', args: {} }] }]); app.next('ok', '402:wallet_stopped'); await ask(W, '바닥날 질문'); f = await foot(W);
  check(f.err === '잔액을 다 써서 여기서 멈췄어요.' && f.grade === 'SMART' && f.retry === 1 && f.code === 1 && f.tiers === '기본* SMART' && /^무료 질문/.test(f.left) && (await W.$eval(CHAT, o => o.innerText)).includes('앞부분은 받은 글') && (await cfgW()).tier === 'basic', 'wallet_stopped: 받은 글은 남고, 등급은 기본으로 돌아가고, 다시 시도와 코드 넣기', f);
  check((await W.evaluate(() => document.querySelector('#toasts').innerText)).includes('잔액을 다 써서 다음 질문부터 기본으로 받아요'), '기본으로 바뀐 것을 알림'); await look(W, 'wallet_stopped');
  // 화면은 잔액이 있는 줄 알았는데 서버에는 없음
  app.purse(wuid, 90000); await W.evaluate(() => document.querySelector('.ov.ai-chat [data-ai="wallet"]').click()); await W.waitForSelector(`${WL} .sheet-b`); await W.waitForFunction(s => /보통 40번쯤/.test(document.querySelector(`${s} .sheet-b`).innerText), {}, WL); await sleep(300); await closeWal();
  await tapTier('smart'); app.purse(wuid, 0, 90000); from = mock.requests.length; await ask(W, '늦은 스마트'); f = await foot(W);
  check(chats(from)[0].status === 402 && f.err === '잔액이 없어서 SMART로 받지 못했어요.' && f.retry === 1 && f.code === 1 && f.tiers === '기본* SMART' && f.typing, 'wallet_empty: 받지 못했다고 하고 기본으로', f);
  // 기본: 무료를 다 쓰면 잔액에서, 잔액도 다 쓰면 막힘
  app.purse(wuid, 4000, 90000); app.quota(wg, 1, 6); await closeAll(W); await openChat(W); await W.waitForFunction(() => /무료 질문 1번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  mock.script([{ text: '무료 마지막' }]); await ask(W, '무료 마지막 질문'); f = await foot(W);
  check(f.left === '보통 1번쯤 남음' && f.gauge && f.typing && !f.out, '무료를 다 쓰면 막히지 않고 잔액으로 이어짐', f);
  mock.script([{ text: '잔액으로 하나' }]); await ask(W, '잔액 질문 하나'); f = await foot(W); check(f.left === '조금 남음' && f.typing, '한 번도 안 되게 남으면 ‘조금 남음’, 그래도 물을 수 있음', f);
  mock.script([{ text: '잔액으로 둘' }]); await ask(W, '잔액 질문 둘'); f = await foot(W);
  check(f.out === '이 모임의 무료 질문과 잔액을 다 썼어요.' && !f.typing && !f.tiers && !f.left && !f.retry && f.mykey === 1, '무료도 잔액도 없음: 한 줄과 단추 둘, 등급 고르기는 숨김', f); await look(W, '둘 다 없음'); await shot360(W, 'blocked');
  await W.$eval(`${CHAT} [data-ai-out] [data-ai="wallet"]`, b => b.click()); await W.waitForSelector(WL); await sleep(420); wt = await walText(); check(wt.includes('잔액을 다 썼어요.') && !wt.includes('SMART는 잔액이'), '다 쓴 잔액 창', wt);
  app.codes.set('F111AGA1', 500000); await putCode('F1LLAGA1'); await closeWal(); f = await foot(W);
  check(f.typing && f.left === '보통 227번쯤 남음' && f.tiers === '기본* SMART' && !f.out, '막힌 데서 채우면 바로 풀리고, 등급은 기본 그대로', f);
  app.paused = true; await closeAll(W); await openChat(W); await W.waitForFunction(() => /227번쯤/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); mock.script([{ text: '쉬어도 잔액으로' }]); await ask(W, '무료가 쉴 때'); f = await foot(W); app.paused = false;
  check(!f.err && f.typing && chats(0).slice(-1)[0].pay === 'wallet', '무료 길이 쉬어도(paused) 잔액이 있으면 물을 수 있음', f); await closeAll(W);
  const bw = await group(W, '분량 없는 모임', 'meetup'); app.quota(bw, 0, 0); await openChat(W); await W.waitForFunction(() => /번쯤 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); f = await foot(W); check(f.typing && f.chips > 0, '잔액은 모임과 상관없이: 무료가 없는 모임에서도 물을 수 있음', f);
  // 설정의 잔액 줄
  await W.$eval(`${CHAT} [data-ai="settings"]`, b => b.click()); await W.waitForSelector(`${SET} [data-ai="wallet"]`); await sleep(420); wt = await look(W, '설정 잔액', SET); check(/잔액\s+보통 \d+번쯤 남음/.test(wt), 'AI 설정에 잔액 줄', wt); await shot360(W, 'settings-wallet');
  await W.$eval(`${SET} [data-ai="wallet"]`, b => b.click()); await W.waitForSelector(WL); await sleep(300); check(!(await rawIn()), '설정에서도 숫자 없음');
  await closeAll(W);
  // 초안 · 장소 추천 · 여행지 추천도 보이는 등급 그대로
  await openChat(W); await tapTier('smart'); await closeAll(W); from = mock.requests.length;
  await W.evaluate(() => AI.draft()); await W.waitForSelector(`${CHAT} textarea`); await sleep(420); f = await foot(W); mock.script([{ text: '초안 답' }]); await ask(W, '독서 모임'); await closeAll(W);
  await W.evaluate(() => goHub()); await W.waitForFunction(() => S.hub); await sleep(400); await W.evaluate(() => AI.suggestTrip()); await W.waitForSelector(`${CHAT} textarea`); await sleep(420); mock.script([{ text: '여행지 답' }]); const fh = await foot(W); await ask(W, '바다');
  check(f.tiers === '기본 SMART*' && fh.tiers === '기본 SMART*' && chats(from).map(c => `${c.body.kind}:${c.body.tier}`).join() === 'draft:smart,trip:smart', '초안과 여행지 추천: 창에 보이는 등급 그대로', chats(from).map(c => [c.body.kind, c.body.tier]));
  check(!mock.requests.some(r => r.provider === 'app' && r.body && r.body.request && r.body.request.tool_choice), '서버로 보내는 어떤 요청에도 tool_choice 가 없음'); await closeAll(W);
  // 다른 계정으로 바뀌면 앞사람의 잔액이 보이지 않음
  await W.close(); W = await open(ctxW, at('appwal2'), 'wal2'); await signedIn(W); await group(W, '남의 모임', 'meetup'); await openChat(W); await W.waitForFunction(() => /3번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); f = await foot(W);
  check(f.left === '무료 질문 3번 남음' && f.tiers === '기본* SMART', '같은 기기의 다른 계정: 잔액도 등급도 따로', f); await closeAll(W); await W.close(); await ctxW.close();

  check(!named.length, '앱이 주는 AI 의 화면 어디에도 모델 · 제공사 이름과 서버의 영어 글이 없음', named);
  check(!mock.requests.some(r => r.provider === 'app' && r.shapeError), '서버로 간 요청의 모양이 모두 약속대로', mock.requests.filter(r => r.shapeError).map(r => r.shapeError));

  /* ══════════ B. 진짜 함수 ══════════ */
  section('B. 진짜 함수(에뮬레이터)와 끝까지');
  if (!process.env.AI_UPSTREAM_URL) throw new Error('npm --prefix tests run ai:server 로 돌려 주세요 (AI_UPSTREAM_URL 이 없으면 함수가 진짜 제공사를 부름)');
  const up = await startUpstream(Number(new URL(process.env.AI_UPSTREAM_URL).port));
  const ctxB = await browser.createBrowserContext();
  const B = await open(ctxB, at('appbea', ''), 'bea'); await signedIn(B);
  const bg = await group(B, '진짜 함수', 'meetup'); await openChat(B);
  await B.waitForFunction(() => /남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent), { timeout: 60000 });
  check((await foot(B)).left === '무료 질문 3번 남음', '진짜 /status: 3번 남음', await foot(B));
  await ask(B, 'PRIVATE_첫 질문', true); f = await foot(B);
  check((await B.$eval(CHAT, o => o.innerText)).includes('안녕하세요. 답입니다. 끝 🙂') && f.left === '무료 질문 2번 남음' && !f.err, '진짜 함수로 답을 끝까지 받고 2번 남음', f);
  const u0 = up.last;
  check(u0.headers['x-api-key'] === process.env.SERVER_TEST_KEY && !u0.headers.authorization && u0.body.stream === true && !!u0.body.model && u0.body.tools.length > 0 && JSON.stringify(u0.body.messages).includes('PRIVATE_첫 질문'), '함수가 서버 키로 제공사(가짜)를 부름, 앱의 토큰은 넘어가지 않음', { path: u0.path, tools: (u0.body.tools || []).length });
  const n0 = up.requests.length; up.next('fail500'); await ask(B, 'PRIVATE_둘째 질문'); f = await foot(B);
  check(up.requests.length === n0 + 2 && !f.err && f.left === '무료 질문 1번 남음', '제공사가 한 번 실패하면(502) 저절로 다시, 1만 줄어듦', { n: up.requests.length - n0, f });
  up.next('mid-error'); await ask(B, 'PRIVATE_셋째 질문'); f = await foot(B);
  check(f.err === '답이 오다가 연결이 끊겼어요. 다시 시도해 주세요.' && f.out === '이 모임의 무료 질문을 다 썼어요.' && !f.typing && !f.retry && (await B.$eval(CHAT, o => o.innerText)).includes('여기까지'), '도중에 끊긴 질문도 한 번으로 세고, 다 써서 막힘', f);
  await closeAll(B); await openChat(B); await sleep(1500);
  check((await foot(B)).out === '이 모임의 무료 질문을 다 썼어요.', '다시 열어도 막혀 있음 (/status)');
  await closeAll(B);
  const n1 = up.requests.length;
  await group(B, '둘째 모임', 'meetup'); await openChat(B); await B.waitForFunction(() => /3번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); await ask(B, 'PRIVATE_둘째 모임');
  check((await foot(B)).left === '무료 질문 2번 남음', '새 모임에는 새 분량'); await closeAll(B);
  await group(B, '셋째 모임', 'meetup'); await openChat(B); await B.waitForFunction(() => document.querySelector('.ov.ai-chat .ai-empty [data-ai="mykey"]')); f = await foot(B);
  check(f.empty === '이 모임에는 무료 질문이 없어요' && up.requests.length === n1 + 1, '같은 주인의 셋째 모임: 무료 질문이 없다고 하고 부르지 않음', f); await closeAll(B);
  await B.evaluate(() => goHub()); await B.waitForFunction(() => S.hub); await sleep(400);
  await B.evaluate(() => AI.suggestTrip()); await B.waitForSelector(`${CHAT} textarea`); await B.waitForFunction(() => /이번 달 무료 질문 3번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  await sleep(420); await ask(B, 'PRIVATE_바다'); f = await foot(B);
  check(f.left === '이번 달 무료 질문 2번 남음' && !f.err, '여행지 추천도 진짜 함수로', f);
  check(!NAMES.test(await look(B, '진짜 함수')) && !up.requests.some(r => JSON.stringify(r.body).includes(bg)), '화면에 이름이 없고 제공사로 간 글에 모임 id 가 없음');
  await closeAll(B);
  // 코드 → 잔액 → SMART → 바닥 → 탈퇴
  const FS = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/', admin = { authorization: 'Bearer owner', 'content-type': 'application/json' };
  const doc = async p => { const r = await fetch(FS + p, { headers: admin }); return r.ok ? (await r.json()).fields : null; };
  const buid = await B.evaluate(() => myUid()), bal = async () => { const w = await doc(`aiWallets/${buid}`); return w ? Number(w.micro.integerValue) : null; };
  const mk = (id, micro) => fetch(`${FS}aiCodes/${id}`, { method: 'PATCH', headers: admin, body: JSON.stringify({ fields: { micro: { integerValue: String(micro) }, max: { integerValue: '1' } } }) });
  check((await mk('WA11ETB1', 100000)).ok && (await mk('WA11ETB2', 5000)).ok, '관리자가 코드 문서를 만듦 (에뮬레이터)');
  await B.evaluate(id => openGroup(id), bg); await B.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, bg); await openChat(B); await B.waitForFunction(() => /다 썼어요/.test(document.querySelector('.ov.ai-chat [data-ai-out] p').textContent));
  await B.$eval(`${CHAT} [data-ai-out] [data-ai="wallet"]`, b => b.click()); await B.waitForSelector('.ov.ai-walov.open input'); await sleep(420);
  const code = async v => { await B.type('.ov.ai-walov input', v); await B.$eval('.ov.ai-walov form button', b => b.click()); await B.waitForFunction(() => !document.querySelector('.ov.ai-walov form button').disabled); await sleep(150); return B.$eval('.ov.ai-walov .f-err', e => (e.hidden ? '' : e.innerText)); };
  check((await code('wallet-none')).startsWith('쓸 수 없는 코드예요.'), '진짜 /redeem: 없는 코드'); await B.$eval('.ov.ai-walov input', i => { i.value = ''; });
  check(await code('wall-et-b1') === '' && await bal() === 100000 && new RegExp(`기본\\s+보통 ${ABOUT.basic}번쯤 남음\\s+SMART\\s+보통 ${ABOUT.smart}번쯤 남음`).test(await B.$eval('.ov.ai-walov .sheet-b', o => o.innerText)), '진짜 /redeem: 헷갈리는 글자로 적어도 들어가고 게이지가 바로 바뀜', [await bal(), await B.$eval('.ov.ai-walov .sheet-b', o => o.innerText)]);
  check((await code('WALLETB1')).startsWith('이미 넣은 코드예요.'), '같은 코드는 한 번만');
  await B.evaluate(() => closeOverlay()); await sleep(450); f = await foot(B); check(f.typing && f.left === `보통 ${ABOUT.basic}번쯤 남음` && f.tiers === '기본* SMART', '막혔던 대화가 풀림', f);
  await B.$eval(`${CHAT} [data-ai="tier"][data-v="smart"]`, b => b.click()); up.next({ usage: { input_tokens: 10000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 }, output: 1000 });
  await ask(B, 'PRIVATE_스마트 질문'); await sleep(300); f = await foot(B); const b1 = await bal();
  check(up.last.body.model === TIERS.smart && b1 < 100000 && b1 > 0 && f.grade === 'SMART' && /^보통 \d번쯤 남음$/.test(f.left) && !f.err, 'SMART로 물으면 서버가 SMART 모델로 부르고 잔액이 줄어듦', [up.last.body.model === TIERS.smart, b1, f]);
  await B.$eval(`${CHAT} [data-ai="tier"][data-v="basic"]`, b => b.click()); await ask(B, 'PRIVATE_기본을 잔액으로'); await sleep(300); f = await foot(B); const b2 = await bal();
  check(up.last.body.model === TIERS.basic && b2 < b1 && !f.err && f.grade === '' && f.gauge, '무료를 다 쓴 모임에서 기본도 잔액에서 나감', [b1, b2, f]);
  await B.$eval(`${CHAT} [data-ai="tier"][data-v="smart"]`, b => b.click()); up.next({ usage: { input_tokens: 3000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 }, output: 8000 });
  await ask(B, 'PRIVATE_바닥내기'); await sleep(500); f = await foot(B);
  check(await bal() === 0 && !f.err && f.out === '이 모임의 무료 질문과 잔액을 다 썼어요.' && !f.typing && f.grade === 'SMART', '잔액보다 큰 질문: 답은 끝까지 받고 0 에서 막힘', [await bal(), f]);
  await closeAll(B); await openChat(B); await sleep(1200); check((await foot(B)).out === '이 모임의 무료 질문과 잔액을 다 썼어요.', '다시 열어도 막혀 있음');
  await B.$eval(`${CHAT} [data-ai-out] [data-ai="wallet"]`, b => b.click()); await B.waitForSelector('.ov.ai-walov.open input'); await sleep(420); check(await code('WA11ETB2') === '' && await bal() === 5000, '다시 채움'); await look(B, '진짜 잔액 창');
  await closeAll(B);
  // 회원 탈퇴: 지갑이 닫히고 넣은 기록에 지울 때가 적힘
  await B.evaluate(() => openDeleteAccount()); await B.waitForSelector('.ov.open [data-next]'); await sleep(420);
  check((await B.$eval('.ov.open .sheet-b', o => o.innerText)).includes('남은 잔액이 있으면 사라지고 되살릴 수 없어요'), '탈퇴 확인 창에 잔액이 사라진다는 한 줄');
  await B.$$eval('.ov.open .wl li', l => l.find(x => x.innerText.includes('AI 잔액')).scrollIntoView({ block: 'center' })); await sleep(3600); await shot360(B, 'delete'); // 앞의 알림이 사라진 뒤에
  await B.evaluate(() => { window.beforeWipe = true; }); await B.$eval('.ov.open [data-next]', b => b.click()); await B.waitForSelector('.ov.open input[name="v"]'); await sleep(420); await B.type('.ov.open input[name="v"]', '탈퇴'); await B.$eval('.ov.open [data-go]', b => b.click());
  await B.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  const led = await doc(`aiLedger/code_${buid}_WA11ETB1`);
  check(await bal() === null && !!led && !!led.expireAt && Date.parse(led.expireAt.timestampValue) > Date.now() + 170 * 864e5 && !(await doc(`users/${buid}`)), '탈퇴: 지갑이 지워지고, 채운 기록에는 6개월 뒤 지울 때가 적힘', [await bal(), led && led.expireAt]);
  await B.close(); await ctxB.close(); await up.close();
} catch (e) {
  fatal = e;
  console.log(`\nnot ok - 멈춤: ${(e && e.stack) || e}`);
  try { for (const c of browser.browserContexts()) for (const p of await c.pages()) { const f = join(tmpdir(), `appai-fail-${Date.now()}.png`); await p.screenshot({ path: f }); console.log('화면:', f); } } catch (e2) { /* 닫힌 창 */ }
}
const okTo = new Set([mock.url, FN, 'http://127.0.0.1:8080', 'http://127.0.0.1:9099']);
check([...tokenTo].every(o => okTo.has(o)) && tokenTo.has(mock.url), '로그인 토큰은 우리 서버와 Firebase(에뮬레이터)로만 감', [...tokenTo]);
check(!mock.requests.some(r => r.provider !== 'app' && /^Bearer ey/.test(r.headers.authorization || '')), 'AI 제공사로는 로그인 토큰이 가지 않음');
check(!problems.length, '페이지 오류 · 콘솔 오류 없음 · 콘솔에 키와 토큰 없음', problems);
check(!realHits.length, guardSummary(), realHits);
await browser.close();
await mock.close();
console.log(`\n# ${fails || fatal ? 'FAIL' : 'PASS'} · ${n - fails}/${n}${fatal ? ' · 중단됨' : ''}`);
process.exit(fails || fatal || realHits.length ? 1 : 0);
