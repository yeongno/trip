// 우리 모임 — 앱이 주는 AI(서버 경유) 확인 (에뮬레이터 · 실제 키와 실제 호출 없음)
//
//   npm --prefix tests run ai:server     (= node tests/server.run.mjs ai : 가짜 키를 넣고 auth · firestore · functions · hosting 에뮬레이터를 띄움)
//
//  A. functions/README.md 의 약속을 흉내 낸 가짜 서버(ai-mock 의 /app)로: 요청 모양 · 질문 번호 · 남은 수 · 오류마다의 화면 · 이름 숨기기 · 내 키와 오가기
//     처음 부르기 전의 안내 창(A0 은 모든 입구 · 취소 · 크기, A1 과 B 는 실제로 동의하고 지나감)
//     A9 는 등급(기본 · SMART)과 잔액: 고르기 · 게이지 · 코드 넣기 · 새 오류
//     A10 은 모임 잔액과 보태기: 내는 순서 · 두 구역 · 몫 고르기와 확인 · 답을 못 받음 · 오류 · 예전 서버
//  B. 진짜 함수(에뮬레이터)와 가짜 제공사(server-mock)로: 대화 한 번을 끝까지, 다 쓸 때까지 · 코드 → 잔액 → SMART → 바닥 → 회원 탈퇴 · 보태기 → 다른 멤버가 씀 → 모임 지우기 → 돌아옴 · 친구에게 선물 → 받은 쪽 알림
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/** A11. 레시피 찾기 → 카드 → 서버의 행 (앱 AI, 가짜 서버). 혼자: AI_ONLY=recipes */
async function recipes() {
  section('A11. 레시피 찾기와 카드 (앱 AI)');
  const PIC = 'https://photos.example.net/', cover = readFileSync(new URL('../img/cover-daily.webp', import.meta.url)); // 레시피 사진은 가로채서 저장소의 그림으로
  const ctxW = await browser.createBrowserContext(), W = await open(ctxW, at('appweb'), 'web', async p => { await p.setRequestInterception(true); p.on('request', r => (r.url().startsWith(PIC) ? r.respond({ status: 200, contentType: 'image/webp', body: cover }) : r.continue())); }); await signedIn(W);
  const wg = await group(W, '우리 기록', 'daily'); app.quota(wg, 9, 9); await openChat(W);
  const url = 'https://www.10000recipe.com/recipe/9000001', ing = ['묵은지 1컵', '두부 반 모', '물 2컵'];
  const other = ['https://cook.example.org/r/12', 'https://kitchen.example.com/r/7'].map((u, i) => [u, `집에서 끓이는 묵은지 찌개 ${i + 1}`]); // 같은 요리의 다른 사이트 둘
  app.recipes = () => [{ url, site: '가짜레시피', title: '묵은지 찌개 끓이는 법', by: '가나', rating: 4.9, reviews: 969, views: '132.3만', servings: '2인분', minutes: 30, ingredients: ing, steps: ['중불에서 묵은지를 5분 볶는다.', '물을 붓고 20분 끓인 뒤 두부를 넣는다.'], photo: `${PIC}cover.webp`, stepPhotos: ['', `${PIC}2.webp`] }, ...other.map(([u, title]) => ({ url: u, title, ingredients: ing, steps: ['끓인다.'] }))];
  app.recipesLag = 700;
  let from = mock.requests.length;
  mock.script([{ calls: [{ name: 'find_recipe_pages', args: { query: '묵은지 찌개' } }] }, { calls: [{ name: 'suggest_recipes', args: { recipes: [{ 제목: '묵은지 찌개', 토픽: '저녁', 몇인분: 2, 조리분: 30, 재료: ing, 조리법: ['묵은지 볶기: 중불에서 5분 볶아요.', '끓이기: 물을 부어 20분 끓이고 두부를 넣어요.'], 원문순서: [1, 2], 링크: url }] } }] }, { text: '두부는 마지막에 넣어요.' }]);
  await type(W, '묵은지 찌개 인기 레시피 찾아줘'); await notice(W); await noticeTap(W, '[data-ai-agree]');
  await W.waitForSelector('.ov.ai-chat .ai-find', { visible: true }); check((await look(W, '찾는 중')).includes('레시피를 찾는 중'), '찾는 동안 한 줄');
  await W.waitForSelector('.ov.ai-chat .ai-kp'); await idle(W); await sleep(300); app.recipesLag = 0;
  let cs = chats(from); const names = q => (q.body.request.tools || []).map(t => t.name), fr = mock.requests.slice(from).filter(q => q.path === '/recipes');
  check(fr.length === 1 && JSON.stringify(fr[0].body) === JSON.stringify({ q: '묵은지 찌개', lang: await W.evaluate(() => navigator.language) }) && !!fr[0].uid && !fr[0].shapeError, '/recipes 에는 로그인 토큰과 요리 이름, 사용자의 말만 (사이트는 서버가 섞음)', fr.map(q => q.body));
  check(cs.length === 3 && cs.every(q => q.body.turn === cs[0].body.turn && !q.shapeError && !('web' in q.body)) && ['find_recipe_pages', 'find_movie_page', 'suggest_recipes'].every(x => names(cs[0]).includes(x)) && cs[0].body.request.system === cs[2].body.request.system, '도구 왕복이 같은 turn', cs.map(q => [q.status, q.shapeError, names(q)]));
  const card = await W.evaluate(() => { const o = document.querySelector('.ov.ai-chat'); return { a: [...o.querySelectorAll('.ai-kp-src')].map(x => [x.href, x.innerText.replace(/\s+/g, ' ').trim()]), area: o.querySelector('.ai-area').innerText }; });
  check(card.a[0][0] === url && card.a[0][1] === '가짜레시피 후기 969개 묵은지 찌개 끓이는 법' && card.area.includes('우리 기록'), '카드의 출처 줄과 이야기하는 곳', card);
  check(!JSON.stringify(cs).includes('photos.example') && await W.$$eval('.ov.ai-chat .ai-kp img', a => a.length) === 2, '카드에는 그 페이지의 사진이 보이고 모델에게는 사진 주소가 가지 않음');
  await look(W, '레시피 카드'); await shot360(W, 'recipe-find');
  await W.$eval('.ov.ai-chat [data-ai="kp-save"]', b => { b.focus(); b.click(); }); await W.waitForSelector('.jr-editor.open [name="xlink"]'); await sleep(420);
  check(await W.$eval('.jr-editor.open [name="xlink"]', i => i.value) === url, '작성 창에 사이트 주소');
  await W.$eval('.jr-editor.open [data-ok]', b => b.click()); await W.waitForSelector('.ov.ai-chat .ai-kp-ok'); await settled(W);
  const row = await W.evaluate(async id => { const r = S.data.피드.find(x => x.제목 === '묵은지 찌개'), d = (await FB.F.getDocFromServer(rowRef(id, r.id))).data(); return { 기록종류: d.기록종류, 보관: d.보관, 재료: d.재료, 조리법: d.조리법, 링크: d.링크, 사진: [d.사진주소, d.순서사진], 다른: d.다른링크, text: document.querySelector('.ov.ai-chat .ai-kp-ok').innerText.trim() }; }, wg);
  check(row.기록종류 === 'recipe' && row.보관 === '기록' && row.재료.split('\n').length === 3 && row.조리법.split('\n').length === 2 && row.링크 === url && row.사진.join() === `${PIC}cover.webp,-\n${PIC}2.webp` && row.다른 === other.map(x => x.join(' ')).join('\n') && row.text === '레시피에 저장했어요', '서버의 레시피 행에 재료와 순서, 주소와 사진 주소, 다른 사이트 주소까지 저장되고 카드에 표시', row);
  await closeAll(W); await W.evaluate(() => goHub()); await W.waitForFunction(() => S.hub); await sleep(400);
  await W.evaluate(() => AI.suggestTrip()); await W.waitForSelector(`${CHAT} textarea`); await sleep(420); from = mock.requests.length; mock.script([{ text: '바다요.' }]); await ask(W, '가까운 바다'); cs = chats(from);
  check(!names(cs[0]).some(x => /suggest_(recipes|movies|workouts)|find_/.test(x)) && (await W.$eval('.ov.ai-chat .ai-area', e => e.innerText)).includes('내 모임'), '여행지 추천에는 찾기도 기록 도구도 없음', names(cs[0]));
  await closeAll(W); await W.close(); await ctxW.close();
}

let fatal = null;
try {
  if (process.env.AI_ONLY === 'recipes') await recipes(); else {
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
  check(['레시피를 찾으면 요리 이름이나 내가 적은 주소가 앱 서버를 거쳐 레시피를 찾아 주는 사이트로 가고, 영화를 찾으면 제목이 위키백과로 가요', '이 앱의 서버를 거쳐 AI 처리 업체 Anthropic(미국)으로', '모임 안에서 물으면 그 모임의 켜 둔 기능 내용도', '다른 멤버가 적은 내용도', '서버는 질문과 답을 저장하지 않아요', '누가 어느 모임에서 언제 얼마나 썼는지는 남기고, 마지막으로 쓴 때부터 6개월 뒤에 지워요', '남은 잔액과 채운 기록, 누가 어느 모임이나 누구에게 언제 얼마를 보냈는지도 서버에 남아요. 계정이 있는 동안 지우지 않고, 탈퇴하면 6개월 뒤에 지워요'].every(x => nt.includes(x)), '안내 창: 어디로 무엇이 가고 무엇이 남는지', nt);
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
  check(kept.notice === 4 && kept.mode === 'key' && !Object.values(kept.key).some(Boolean), '동의는 이 기기 · 이 계정의 설정 칸(notice)에 판 번호로', kept);
  mock.script([{ text: '두 번째 답' }]); await ask(N, '두 번째 질문');
  check(!(await N.$('.ov.ai-notice')), '한 번 동의하면 다시 뜨지 않음'); await closeAll(N);
  await N2.bringToFront(); await N2.evaluate(id => { if (S.trip !== id) openGroup(id); }, ng); await N2.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, ng);
  await openChat(N2); mock.script([{ text: '다른 창의 답' }]); await ask(N2, '다른 창 질문');
  check(!(await N2.$('.ov.ai-notice')), '같은 기기의 다른 창에서도 다시 뜨지 않음'); await N2.close(); await N.bringToFront();
  await N.evaluate(() => { const k = `uritrip:v1:ai:${myUid()}`, c = JSON.parse(localStorage.getItem(k)); c.notice = 3; localStorage.setItem(k, JSON.stringify(c)); });
  await N.reload({ waitUntil: 'domcontentloaded' }); await signedIn(N); await N.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, ng); await openChat(N); nf = mock.requests.length;
  await type(N, '판이 바뀐 뒤'); await notice(N);
  check(!chats(nf).length, '앞 판(3)에 동의한 사람에게도 고친 안내가 다시 한 번 뜸'); await noticeTap(N, '.btn[data-close]');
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
  check(cs[0].body.turn !== q.body.turn && new Set(cs.map(c => JSON.stringify([c.body.request.system, c.body.request.tools]))).size === 1, '새 질문은 새 turn, 한 질문 동안 system · tools 는 글자까지 같음', (() => { const a = cs.map(c => JSON.stringify([c.body.request.system, c.body.request.tools])), i = a.findIndex(x => x !== a[0]); if (i < 0) return { turn: cs[0].body.turn === q.body.turn }; let k = 0; while (a[0][k] === a[i][k]) k++; return { i, k, a: a[0].slice(Math.max(0, k - 60), k + 100), b: a[i].slice(Math.max(0, k - 60), k + 100) }; })());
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
    check(f.err === want && f.retry === again && f.fresh === Number(want.includes('새 대화')) && f.set === 0 && f.typing && cs.length === times && new Set(cs.map(c => c.body.turn)).size === 1, `${code}: ${want}${times > 1 ? ' (같은 turn 으로 저절로 한 번 더 한 뒤)' : ''}`, { f, n: cs.length });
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
  check(help.includes('서버를 거쳐 AI 처리 업체 Anthropic(미국)으로 전송돼요') && help.includes('내용을 저장하지 않고 사용량만 기록해요') && help.includes('마지막으로 쓴 때부터 6개월 뒤에 지워요') && help.includes('남은 잔액과 채운 기록, 모임에 보태거나 친구와 선물을 주고받은 기록은 계정이 있는 동안 서버에 남아요') && help.includes('기본은 무료 질문부터 쓰고, 없으면 모임 잔액, 그다음 내 잔액에서 써요'), '설정 도움말에는 어디로 가는지 사실대로', help.slice(0, 300));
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
  check(['이 앱의 서버를 거쳐 AI 처리 업체 Anthropic(미국)으로 전송돼요', '서버는 내용을 저장하지 않고', '누가 어느 모임에서 언제 얼마나 썼는지만 남겨요', '마지막으로 쓴 때부터 6개월(180일) 뒤에 저절로 지워지고, 회원 탈퇴를 해도 그때까지는 남아요', '남은 잔액과 언제 어떤 코드로 얼마를 채웠는지를 계정마다 서버에 남겨요', '누가 어느 모임에 언제 얼마를 보탰는지', '모임 잔액에는 남은 양만 있고 누가 보탰는지는 없어요', '누가 누구에게 언제 얼마를 선물했는지를 두 사람의 기록에 남겨요', '누가 보냈는지만 알리고, 그 알림은 보고 나면 지워요', '회원 탈퇴를 하면 내 잔액은 바로 지우고, 채우거나 보태거나 선물한 기록은 그때부터 6개월(180일) 뒤에 지워요', '친구의 기록에서는 내 표시를 바로 지워요', '코드를 틀린 횟수와 하루에 보태고 선물한 횟수도', '내가 고른 AI 회사(Anthropic, OpenAI, Google)로 바로 전송돼요'].every(s => pv.includes(s)), '개인정보 안내에 두 길이 모두 사실대로');
  await closeAll(P);
  await P.evaluate(() => openPrivacy()); await P.waitForSelector('.ov.open [data-help="pv-3"]'); await sleep(420);
  await P.$eval('.ov.open [data-help="pv-3"]', b => b.click()); await P.waitForSelector('.ov.open #help-sheet [data-help-body]'); await sleep(300);
  check((await P.$eval('.ov.open #help-sheet', o => o.innerText)).includes('남은 AI 잔액은 사라지고 되살릴 수 없어요. 모임에 보태거나 친구에게 선물한 잔액은 돌려받지 못해요'), '개인정보 안내의 회원 탈퇴에 잔액이 사라진다는 것');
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
  check(synced.mine.notice === 4 && synced.mine.tier === 'basic' && !('tier' in (synced.acct || {})) && synced.mine.sync === true && synced.acct && !('notice' in synced.acct) && !('mode' in synced.acct), '계정 저장을 켰어도 동의와 등급은 계정으로 올라가지 않음', { mine: synced.mine.notice, acct: Object.keys(synced.acct || {}) });
  await closeAll(O); await O.close();
  // 다른 기기(새 브라우저)에서 같은 계정: 저장한 키를 받기 전에 바로 물어도 서버가 아니라 내 키로
  const ctxO2 = await browser.createBrowserContext();
  O = await open(ctxO2, at('appold'), 'old-2'); await signedIn(O); await O.waitForFunction(() => S.data.여행.length);
  await O.evaluate(() => openGroup(S.data.여행[0].id)); await O.waitForFunction(() => FB.loaded.has(S.trip)); from = mock.requests.length;
  await O.evaluate(() => AI.open()); await O.waitForSelector(`${CHAT} textarea`); mock.script([{ text: '내 키로' }]); await ask(O, '바로 물음'); own = mock.requests.slice(from).filter(x => x.method === 'POST');
  check(JSON.stringify(own[0].body).includes('바로 물음'), '창이 열리자마자 친 글자가 하나도 빠지지 않음 (창의 첫 초점이 입력칸의 초점을 빼앗지 않음)');
  await closeAll(O); await O.evaluate(() => { const stuck = new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : stuck), apply: () => stuck, set: () => true }); window.realTx = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = () => stuck; });
  await O.evaluate(() => { const id = uid('여행'); createRow('여행', { ...S.data.여행[0], 이름: '느린 저장소', id, 여행: id, ...ownerFields() }); openGroup(id); AI.open(); });
  await O.waitForFunction(() => { const t = document.querySelector('.ov.ai-chat.open textarea'); return t && t.offsetParent; }); await O.type(`${CHAT} textarea`, '읽는 동안 적은 글'); await sleep(2200);
  check(await O.$eval(`${CHAT} textarea`, t => t.value) === '읽는 동안 적은 글', '저장된 대화를 읽는 동안 적은 글이 남음', await O.$eval(`${CHAT} textarea`, t => t.value));
  await O.evaluate(() => { IDBDatabase.prototype.transaction = window.realTx; });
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
  app.statusFail = 99; await openChat(W); await W.evaluate(() => document.querySelector('.ov.ai-chat [data-ai="wallet"]').click()); await W.waitForSelector(`${WL} [data-wal="again"]`); await sleep(420);
  check(await W.$$eval(`${WL} [data-wal]`, a => a.filter(b => b.getClientRects().length).map(b => b.dataset.wal).join()) === 'again', '잔액을 못 불러오면 보태기도 선물도 보이지 않고 다시 시도만'); app.statusFail = 0; await closeAll(W);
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
  check(['물어본 만큼 줄어요', '나중에 청구하지 않아요', '기본보다 많이 줄어요', '긴 대화와 영수증 사진은 더 많이 써요', '어림한 수', '회원 탈퇴를 하면 남은 내 잔액은 사라지고', '되돌려 받을 수 없어요', '모임을 나가도 보탠 것은 모임에 남아요', '남은 만큼 보탠 사람들에게 나눠', '탈퇴한 사람의 몫은 돌아가지 않아요'].every(x => wh.includes(x)) && !/[·—–•※]|결제|구매|충전/.test(wh), '잔액 도움말: 줄어드는 법 · 어림 · 청구 없음 · 탈퇴', wh);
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
    check((await look(W, '영수증 SMART', RC)).includes('SMART로 받고 내 잔액에서 써요.'), '영수증 확인 창: SMART로 받고 내 잔액에서 쓴다고'); await shot360(W, 'receipt-smart');
    await W.evaluate(() => closeOverlay()); await W.waitForFunction(() => !document.querySelector('.ov.ai-rcov')); await sleep(420); }
  // 다른 창(기기)이 같은 지갑을 쓰는 중
  app.next('429:wallet_busy'); from = mock.requests.length; await ask(W, '겹친 질문'); f = await foot(W);
  check(f.err === '다른 답을 받는 중이라 잔액을 쓸 수 없어요. 그 답이 끝난 뒤에 다시 시도해 주세요.' && f.retry === 1 && f.typing && chats(from).length === 1, 'wallet_busy: 끝난 뒤 다시', f);
  mock.script([{ calls: [{ name: 'list_groups', args: {} }] }, { text: '기다렸다 받은 답' }]); app.next('ok', '429:wallet_busy', 'ok'); from = mock.requests.length; await ask(W, '도중에 겹침'); cs = chats(from); f = await foot(W);
  check(cs.length === 3 && new Set(cs.map(c => c.body.turn)).size === 1 && !f.err && (await W.$eval(CHAT, o => o.innerText)).includes('기다렸다 받은 답'), 'wallet_busy 가 질문 도중에 오면 같은 turn 으로 저절로 기다렸다가 이어짐', [cs.length, f.err]);
  app.next('402:wallet_low'); await ask(W, '너무 긴 대화'); f = await foot(W);
  check(f.err === '대화가 길어서 남은 잔액으로는 받을 수 없어요. 새 대화에서 물어봐 주세요.' && f.fresh === 1 && f.code === 1 && !f.retry && f.typing, 'wallet_low: 새 대화와 코드 넣기', f); await look(W, 'wallet_low'); await shot360(W, 'low');
  // 달 상한이 찬 동안(paused): 잔액이 남아 있어도 다 덮이는 것만 받음 → 대화가 길거나 잔액을 다 쓴 것이 아님
  const LOWR = '서비스 전체의 이번 달 사용 한도에 닿아서 지금은 남은 잔액으로 이 질문을 받을 수 없어요. 잔액은 그대로 있어요. 잔액을 채우거나 다음 달에 다시 물어봐 주세요.', STOPR = '서비스 전체의 이번 달 사용 한도에 닿아서 지금은 남은 잔액으로 답을 더 받을 수 없어요. 남은 잔액은 그대로 있어요. 잔액을 채우거나 다음 달에 다시 물어봐 주세요.';
  const stats = k => mock.requests.slice(k).filter(x => x.path === '/status').length, stopAt = () => { mock.script([{ text: '앞까지 받은 글.', calls: [{ name: 'list_groups', args: {} }] }]); app.next('ok', '402:wallet_stopped'); };
  app.paused = true; app.next('402:wallet_low'); from = mock.requests.length; await ask(W, '짧은 질문'); f = await foot(W);
  const LOWRS = '서비스 전체의 이번 달 사용 한도에 닿아서 지금은 남은 잔액으로 이 질문을 SMART로 받을 수 없어요. 잔액은 그대로 있어요. 기본으로 바꿔 물어보거나 잔액을 채워 주세요.', tierW = async v => { await W.$eval(`${CHAT} [data-ai="tier"][data-v="${v}"]`, b => b.click()); await sleep(150); };
  check(f.err === LOWRS && !f.fresh && f.code === 1 && !f.retry && stats(from) === 1 && f.typing && !f.out && f.tiers === '기본 SMART*' && /^보통 \d+번쯤 남음$/.test(f.left), 'paused 인 채 SMART 로 물은 wallet_low: 잔액은 그대로라고, 기본으로 바꾸거나 채우기를 권함, 새 대화 단추 없이 코드 넣기만, 막지 않음', f); await look(W, 'wallet_low paused'); await shot360(W, 'low-paused');
  await tierW('basic'); app.next('402:wallet_low'); await ask(W, '기본으로 짧은 질문'); f = await foot(W); check(f.err === LOWR && !f.fresh && f.code === 1 && !f.retry && f.tiers === '기본* SMART', 'paused 인 채 기본으로 물은 wallet_low: 채우거나 다음 달에', f); await tierW('smart'); check((await foot(W)).tiers === '기본 SMART*', '다시 SMART 로');
  await W.$eval(`${CHAT} .ai-err [data-ai="wallet"]`, b => b.click()); await W.waitForSelector(WL); await sleep(420); check(/내 잔액\s+기본\s+보통/.test(await walText()), '그 자리에서 잔액 창이 열림'); await closeWal();
  mock.script([{ text: '이번에는 받은 답' }]); await ask(W, '다시 물음'); check(!(await foot(W)).err && (await W.$eval(CHAT, o => o.innerText)).includes('이번에는 받은 답'), '막지 않으므로 다시 물을 수 있음');
  stopAt(); from = mock.requests.length; await ask(W, '도중에 멈출 질문'); f = await foot(W);
  check(f.err === STOPR && !f.fresh && f.code === 1 && !f.retry && stats(from) === 1 && f.tiers === '기본 SMART*' && f.grade === 'SMART' && f.typing && (await W.$eval(CHAT, o => o.innerText)).includes('앞까지 받은 글'), 'paused 인 채 wallet_stopped: 다 썼다고 하지 않고, 받은 글과 고른 등급은 그대로', f); await look(W, 'wallet_stopped paused'); await shot360(W, 'stopped-paused');
  // 다시 읽지 못하면 지어내지 않고 예전 글
  app.statusFail = 1; app.next('402:wallet_low'); await ask(W, '못 읽고 낮음'); f = await foot(W); const fl2 = [f.err, f.fresh, app.statusFail];
  app.statusFail = 1; stopAt(); await ask(W, '못 읽고 멈춤'); f = await foot(W);
  check(fl2.join('|') === '대화가 길어서 남은 잔액으로는 받을 수 없어요. 새 대화에서 물어봐 주세요.|1|0' && f.err === '잔액을 다 써서 여기서 멈췄어요.' && f.retry === 1 && app.statusFail === 0, '/status 를 못 읽으면 예전 글 그대로', [fl2, f]);
  app.paused = false; stopAt(); await ask(W, '쉬지 않을 때 멈춤'); f = await foot(W); check(f.err === '잔액을 다 써서 여기서 멈췄어요.' && f.retry === 1 && f.code === 1, 'paused 가 아니면 wallet_stopped 도 예전 글', f);
  { const left = app.wallet(wuid).left; app.paused = true; app.purse(wuid, 30000, 443210); stopAt(); await ask(W, '정말 바닥남'); f = await foot(W); const t = (await cfgW()).tier; app.paused = false; app.purse(wuid, left, 443210);
    check(f.err === '잔액을 다 써서 여기서 멈췄어요.' && f.out === '지금은 무료 질문이 잠시 쉬고 있고 잔액도 다 썼어요.' && t === 'basic', 'paused 라도 잔액이 정말 바닥났으면 예전 글', f); await closeAll(W); await openChat(W); await W.waitForFunction(() => /무료 질문/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); await tapTier('smart'); }
  app.next('503:budget_paused'); await ask(W, '잔액 길이 쉼'); f = await foot(W);
  check(f.err === '서비스 전체의 이번 달 사용 한도에 닿아서 지금은 잔액으로 물을 수 없어요. 잔액은 그대로 있어요.' && f.set === 1 && f.typing && !f.out, 'budget_paused 가 잔액 길에서 오면: 잔액은 그대로라고, 막지는 않음', f);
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
  await W.$eval(`${CHAT} [data-ai-out] [data-ai="wallet"]`, b => b.click()); await W.waitForSelector(WL); await sleep(420); wt = await walText(); check(wt.includes('내 잔액을 다 썼어요.') && !wt.includes('SMART는 잔액이'), '다 쓴 잔액 창', wt);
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

  section('A10. 모임 잔액 · 보태기'); {
  const ctxP = await browser.createBrowserContext();
  let G = await open(ctxP, at('apppot'), 'pot'); await signedIn(G);
  const guid = await G.evaluate(() => myUid()), pg = await group(G, '보태는 모임', 'meetup'); app.quota(pg, 2, 6);
  const GV = '.ov.ai-giveov.open', from2 = () => G.evaluate(() => { const e = document.querySelector('.ov.ai-chat.open [data-ai-from]'); return e && e.getClientRects().length ? e.innerText : ''; });
  const toasts = () => G.evaluate(() => document.querySelector('#toasts').innerText), gives = k => mock.requests.slice(k).filter(x => x.path === '/group/give');
  const leftIs = re => G.waitForFunction(src => new RegExp(src).test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent), {}, re.source);
  const reopen = async re => { await closeAll(G); await openChat(G); if (re) await leftIs(re); };
  /** 잔액 창을 열고 /status 를 다시 받을 때까지 */
  const wal = async () => { const k = mock.requests.length; await G.evaluate(() => { if (document.querySelector('.ov.ai-chat.open')) document.querySelector('.ov.ai-chat [data-ai="wallet"]').click(); }); await G.waitForSelector(WL); for (let i = 0; i < 60 && !mock.requests.slice(k).some(x => x.path === '/status'); i++) await sleep(50); await sleep(420); return walP(); };
  const walP = () => G.evaluate(s => { const o = document.querySelector(s), v = e => !!e && e.getClientRects().length > 0, p = o.querySelector('[data-ai-pot]'), b = o.querySelector('[data-wal="give"]'), y = o.querySelector('#ai-give-why'); return { heads: [...o.querySelectorAll('h4')].filter(v).map(h => h.innerText).join(), pot: v(p) ? p.querySelector('.ai-wal').innerText.replace(/\s+/g, ' ').trim() : null, mine: o.querySelector('[data-ai-wal]').innerText.replace(/\s+/g, ' ').trim(), give: v(b) ? !b.disabled : null, gift: (x => ({ on: v(x), off: x.disabled, t: x.innerText, why: v(o.querySelector('#ai-gift-why')) ? o.querySelector('#ai-gift-why').innerText : '' }))(o.querySelector('[data-wal="gift"]')), why: v(y) ? y.innerText : '', bars: [...o.querySelectorAll('.bar')].filter(v).length }; }, WL);
  const back = async sel => { await G.evaluate(() => closeOverlay()); await G.waitForFunction(x => !document.querySelector(x), {}, sel); await sleep(420); };
  const openG = async () => { await G.$eval(`${WL} [data-wal="give"]`, b => b.click()); await G.waitForSelector(GV); await sleep(420); };
  const giveP = () => G.evaluate(s => { const o = document.querySelector(s); if (!o) return null; const y = o.querySelector('#ai-give-min'), e = o.querySelector('.f-err'); return { opts: [...o.querySelectorAll('.opt')].map(b => b.innerText + (b.disabled ? '-' : '') + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(' / '), sum: o.querySelector('[data-ai-sum]').innerText.replace(/\s+/g, ' ').trim(), btn: o.querySelector('[data-ai-give]').innerText, can: !o.querySelector('[data-ai-give]').disabled, hint: y.getClientRects().length ? y.innerText : '', err: e.hidden ? '' : e.innerText }; }, GV);
  const share = i => G.$eval(`${GV} [data-share="${i}"]`, b => b.click());
  const press = () => G.$eval(`${GV} [data-ai-give]`, b => b.click());
  const okBox = async () => { await G.waitForSelector('.ov.open:not(.under) [data-ok]', { visible: true }); await sleep(420); const t = await G.$eval('.ov.open:not(.under) .sheet', o => o.innerText); return t; };
  const okTap = async () => { await G.$eval('.ov.open:not(.under) [data-ok]', b => b.click()); };
  const settledG = () => G.waitForFunction(s => { const o = document.querySelector(s); return !o || !o.querySelector('[data-ai-give] .spin'); }, {}, GV).then(() => sleep(500));
  const rawP = async () => { const t = await G.evaluate(() => document.documentElement.outerHTML), w = app.wallet(guid), p = app.groupWallet(pg); return [w.left, w.top, p.left, p.top, Math.floor(w.left / 4), Math.floor(w.left / 2)].filter(x => x > 999).some(x => t.includes(String(x)) || t.includes(x.toLocaleString('ko-KR'))); };

  await openChat(G); await leftIs(/2번 남음/); f = await foot(G);
  check(f.left === '무료 질문 2번 남음' && !f.gauge && await from2() === '', '무료가 남았으면 왼쪽은 무료 수', f);
  let p = await wal();
  check(p.heads === '모임 잔액,내 잔액' && p.pot === '아직 보탠 사람이 없어요.' && p.mine === '아직 넣은 잔액이 없어요.' && p.give === false && p.why === '내 잔액이 없어요. 코드를 넣으면 보탤 수 있어요.' && !p.bars, '잔액 창: 두 구역, 내 잔액이 없으면 보탤 수 없는 까닭', p);
  await look(G, '빈 두 구역', WL); await shot360(G, 'pot-none');
  app.codes.set('G1VEAAA1', 440000); await G.type(`${WL} input`, 'GIVEAAA1'); await G.$eval(`${WL} form`, x => x.requestSubmit()); await G.waitForFunction(s => !document.querySelector(`${s} [data-wal="give"]`).disabled, {}, WL); await sleep(100); p = await walP();
  check(p.give && !p.why && p.mine === '기본 보통 200번쯤 남음 SMART 보통 10번쯤 남음', '코드를 넣으면 보태기가 바로 열림', p);
  await openG(); let gp = await giveP(); from = mock.requests.length;
  check(gp.opts === '4분의 1 / 절반 / 전부' && !gp.can && !gp.sum && !gp.hint, '보태기 창: 몫 셋, 미리 고른 것 없음', gp);
  await press(); check(!gives(from).length, '고르기 전에는 보내지 않음');
  await share(0); gp = await giveP(); check(gp.opts === '4분의 1* / 절반 / 전부' && gp.sum === '모임에 더해져요 기본 보통 50번쯤 내 잔액에 남아요 기본 보통 150번쯤' && gp.can, '4분의 1을 고르면 양쪽에 얼마나 되는지', gp);
  await share(2); gp = await giveP(); check(gp.sum === '모임에 더해져요 기본 보통 200번쯤 내 잔액에 남아요 없음', '전부를 고르면 내 잔액은 없음', gp);
  await share(1); gp = await giveP(); check(gp.sum === '모임에 더해져요 기본 보통 100번쯤 내 잔액에 남아요 기본 보통 100번쯤', '절반', gp);
  for (const w of [360, 390, 430]) {
    await G.setViewport({ width: w, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200);
    const x = await G.evaluate(s => { const o = document.querySelector(s), b = o.querySelector('.sheet-b'); return { doc: document.documentElement.scrollWidth - innerWidth, body: b.scrollWidth - b.clientWidth, b: [...o.querySelectorAll('button')].map(q => { const c = q.getBoundingClientRect(); return [q.innerText, Math.round(c.width), Math.round(c.height), q.scrollWidth - q.clientWidth <= 0, c.left >= 0 && c.right <= innerWidth]; }) }; }, GV);
    check(x.doc <= 0 && x.body <= 0 && x.b.every(q => q[1] >= 44 && q[2] >= 44 && q[3] && q[4]), `보태기 창 ${w}px: 넘치지 않고 단추 44px 이상`, x);
  }
  await G.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(3200);
  await look(G, '보태기 창', GV); check(!(await rawP()), '보태기 창에도 DOM 에도 원가 단위 숫자가 없음'); await shot360(G, 'give');
  await G.$eval(`${GV} [data-help]`, b => b.click()); await G.waitForSelector('.ov.open #help-sheet [data-help-body]'); await sleep(300); const gh = await look(G, '보태기 도움말', '.ov.open #help-sheet');
  check(gh.includes('되돌려 받을 수 없어요') && gh.includes('멤버 모두의 질문') && !/[·—–•※]|결제|구매|충전|기부/.test(gh), '보태기 도움말', gh); await back('.ov.open #help-sheet');
  await press(); let ot = await okBox();
  check(ot.includes('모임에 보탤까요?') && ot.includes('기본으로 보통 100번쯤 물을 만큼 보태요') && ot.includes('되돌려 받을 수 없고, 모임을 나가도 모임에 남아요') && ot.includes('모임이 지워지면 남은 만큼 보탠 사람들에게 나눠 돌아가요') && !gives(from).length, '보내기 전에 확인: 되돌릴 수 없음 · 나가도 남음 · 지워지면 나눠 돌아감', ot);
  await look(G, '보태기 확인'); await shot360(G, 'give-confirm');
  await back('.ov.open .confirm-msg'); gp = await giveP(); check(!gives(from).length && gp.opts.includes('절반*') && app.wallet(guid).left === 440000, '취소하면 아무것도 보내지 않고 고른 것은 그대로', gp);
  app.giveLag = 500; await press(); await okBox(); await okTap(); await sleep(350); await press(); await press(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); app.giveLag = 0; await sleep(420); p = await walP();
  let gr = gives(from);
  check(gr.length === 1 && gr[0].body.micro === 220000 && gr[0].body.group === pg && p.pot === '기본 보통 100번쯤 남음 SMART 보통 5번쯤 남음' && p.mine === '기본 보통 100번쯤 남음 SMART 보통 5번쯤 남음' && p.bars === 2 && (await toasts()).includes('모임에 보탰어요'), '보태기: 여러 번 눌러도 한 번, 두 게이지가 같이 바뀜', [gr.map(x => x.body), p]);
  check(!(await rawP()), '두 구역에도 원가 단위 숫자가 없음'); await look(G, '두 구역', WL); await sleep(3600); await shot360(G, 'pot');
  await G.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(250); await G.type(`${WL} input`, 'NOPE'); await G.$eval(`${WL} form`, x => x.requestSubmit()); await G.waitForFunction(s => !document.querySelector(`${s} form .f-err`).hidden, {}, WL); await sleep(150);
  const ce = await G.evaluate(s => { const e = document.querySelector(`${s} form .f-err`).getBoundingClientRect(), b = document.querySelector(`${s} .sheet-b`).getBoundingClientRect(); return [e.top, e.bottom, b.top, b.bottom].map(Math.round); }, WL);
  check(ce[0] >= ce[2] && ce[1] <= ce[3], '짧은 화면에서 두 잔액이 다 있어도 코드 오류가 창 안에 보임', ce); await G.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200); await back('.ov.ai-walov'); f = await foot(G);
  check(f.left === '무료 질문 2번 남음', '보태도 무료가 남아 있으면 왼쪽은 무료 수', f);

  // 내는 순서: 무료 → 모임 → 내 잔액
  app.quota(pg, 1, 6); await reopen(/질문 1번/); mock.script([{ text: '무료로 받은 답' }]); from = mock.requests.length; await ask(G, '무료 마지막', true); f = await foot(G);
  check(chats(from)[0].pay === 'free' && f.left === '보통 100번쯤 남음' && f.gauge && await from2() === '모임 잔액' && f.typing, '무료를 다 쓰면 다음은 모임 잔액이라고', [f, await from2()]);
  mock.script([{ text: '모임으로 받은 답' }]); from = mock.requests.length; await ask(G, '모임 잔액 질문'); f = await foot(G);
  check(chats(from)[0].pay === 'group' && f.left === '보통 99번쯤 남음' && app.wallet(guid).left === 220000, '기본이 모임 잔액에서 나가고 내 잔액은 그대로', f);
  for (const w of [360, 430]) { await G.setViewport({ width: w, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200);
    const x = await G.evaluate(() => { const o = document.querySelector('.ov.ai-chat .ai-pay'), b = [...o.querySelectorAll('button')].map(q => q.getBoundingClientRect()), t = o.querySelector('[data-ai-left]'); return { over: document.documentElement.scrollWidth - innerWidth, one: Math.max(...b.map(c => c.top)) - Math.min(...b.map(c => c.top)) < 4, h: Math.min(...b.map(c => c.height)), lap: b[0].right <= b[1].left + 1, cut: t.scrollWidth - t.clientWidth, tall: t.getBoundingClientRect().height }; });
    check(x.over <= 0 && x.one && x.h >= 44 && x.lap && x.cut <= 0 && x.tall < 30, `${w}px: 모임 잔액과 등급 단추가 한 줄에`, x); }
  await G.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(3000); await shot360(G, 'pot-line');
  const tierG = async v => { await G.$eval(`${CHAT} [data-ai="tier"][data-v="${v}"]`, b => b.click()); await sleep(120); };
  { const pickR = async () => { const [c] = await Promise.all([G.waitForFileChooser(), G.click(`${CHAT} [data-ai="receipt"]`)]); await c.accept([RCPT]); await G.waitForSelector(`${RC} [data-ai-ok]`, { visible: true }); await sleep(420); const t = await look(G, '영수증', RC); await back('.ov.ai-rcov'); return t; };
    const t1 = await pickR(); await tierG('smart'); const t2 = await pickR();
    check(/(^|\n)모임 잔액에서 써요\./.test(t1) && t2.includes('SMART로 받고 모임 잔액에서 써요.'), '영수증 확인 창: 모임 잔액에서 쓴다고', [t1, t2]); }
  app.pot(pg, 40000, 220000); await reopen(/조금 남음/); mock.script([{ text: '모임의 마지막' }]); from = mock.requests.length; await ask(G, '모임 잔액 바닥'); f = await foot(G);
  check(chats(from)[0].pay === 'group' && f.grade === 'SMART' && f.tiers === '기본 SMART*' && await from2() === '내 잔액' && f.left === '보통 5번쯤 남음' && !f.err && (await toasts()).includes('모임 잔액을 다 써서 다음 질문부터 내 잔액에서 써요'), '모임 잔액이 떨어지면 다음은 내 잔액이라고 알림, SMART 는 그대로', [f, await toasts()]);
  mock.script([{ text: '내 잔액으로' }]); from = mock.requests.length; await ask(G, '이제 내 잔액'); f = await foot(G); check(chats(from)[0].pay === 'wallet' && f.left === '보통 4번쯤 남음' && await from2() === '내 잔액', '내 잔액에서 나감', f); await sleep(3200); await shot360(G, 'mine-line');
  p = await wal(); check(p.pot === '모임 잔액을 다 썼어요.' && p.give, '바닥난 모임 잔액', p); await back('.ov.ai-walov');
  // 모임 길의 오류
  app.pot(pg, 90000, 220000); await reopen(/보통 2번쯤/); mock.script([{ text: '앞부분.', calls: [{ name: 'list_groups', args: {} }] }]); app.next('ok', '402:wallet_stopped'); app.pot(pg, 0, 220000); app.pot(pg, 90000, 220000); await ask(G, '모임에서 멈춤'); f = await foot(G);
  check(f.err === '모임 잔액을 다 써서 여기서 멈췄어요.' && f.code === 1 && f.retry === 1, '모임 잔액으로 받다가 멈춤', f);
  { const stopP = () => { mock.script([{ text: '앞부분.', calls: [{ name: 'list_groups', args: {} }] }]); app.next('ok', '402:wallet_stopped'); }; app.paused = true; app.pot(pg, 90000, 220000); stopP(); await ask(G, '모임에서 멈춤, 잔액은 남음'); f = await foot(G);
    app.pot(pg, 40000, 220000); stopP(); await ask(G, '모임 잔액이 바닥나 멈춤'); const f4 = await foot(G); app.paused = false; app.pot(pg, 90000, 220000);
    check(f.err.startsWith('서비스 전체의 이번 달 사용 한도에 닿아서 지금은 남은 잔액으로 답을 더 받을 수 없어요.') && !f.retry && f.code === 1 && f4.err === '모임 잔액을 다 써서 여기서 멈췄어요.' && f4.retry === 1, 'paused: 모임 잔액이 남아 있으면 새 글, 바닥났으면 내 잔액이 있어도 예전 글', [f, f4]); }
  await reopen(/보통/); app.next('429:wallet_busy'); await ask(G, '모임에서 겹침'); f = await foot(G);
  check(f.err === '이 모임의 다른 질문이 모임 잔액을 쓰는 중이에요. 그 답이 끝난 뒤에 다시 시도해 주세요.', '다른 멤버가 모임 잔액을 쓰는 중', f); await look(G, '모임 길 오류');

  // 답을 못 받음
  await tierG('basic'); app.purse(guid, 440000); app.pot(pg, 100000); await reopen(/45번쯤/); p = await wal(); await openG(); await share(0); from = mock.requests.length; app.dropGive = 1; await press(); await okBox(); await okTap(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); await sleep(420); gr = gives(from);
  check(gr.length >= 2 && new Set(gr.map(x => JSON.stringify(x.body))).size === 1 && app.wallet(guid).left === 330000 && app.groupWallet(pg).left === 210000, '답을 한 번 못 받으면 같은 열쇠 · 같은 양으로 저절로 다시, 한 번만 옮겨짐', gr.map(x => x.body));
  await openG(); await share(1); from = mock.requests.length; app.dropGive = 99; await press(); await okBox(); await okTap(); await sleep(1200); await settledG(); gp = await giveP();
  check(gp.err === '보탰는지 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 두 번 보태지는 않아요.' && gp.btn === '다시 시도' && gp.can && gp.opts === '4분의 1- / 절반* / 전부-', '계속 못 받으면: 모른다고 말하고 고른 몫을 잠금', gp); await look(G, '보태기 모름', GV); await shot360(G, 'give-unsure');
  await back('.ov.ai-giveov'); await openG(); gp = await giveP(); check(gp.btn === '다시 시도' && gp.err.startsWith('보탰는지') && gp.sum.includes('모임에 더해져요'), '창을 닫았다 열어도 그 보태기를 기억', gp);
  app.dropGive = 0; await press(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); await sleep(420); gr = gives(from); p = await walP();
  check(new Set(gr.map(x => x.body.key)).size === 1 && app.wallet(guid).left === 165000 && app.groupWallet(pg).left === 375000 && p.pot.includes('보통 170번쯤') && p.mine.includes('보통 75번쯤'), '다시 누르면 같은 열쇠로, 두 번 옮겨지지 않음', [gr.length, p]);
  // 오류마다
  const tryGive = async code => { app.giveFail = code === '500:internal' ? [code, code] : [code]; await openG(); await share(1); await press(); await okBox(); await okTap(); await sleep(code === '500:internal' ? 1300 : 200); await settledG(); const x = await giveP(); await look(G, code, GV); await back('.ov.ai-giveov'); return x && x.err; };
  const gErr = {}; from = mock.requests.length;
  for (const c of ['400:give_too_small', '402:give_short', '409:give_conflict', '429:give_daily_cap', '429:wallet_busy', '403:not_member', '400:invalid_request']) gErr[c] = await tryGive(c);
  check(gErr['400:give_too_small'] === '한 번에 보낼 수 있는 양보다 적어요. 더 큰 몫을 골라 주세요.' && gErr['402:give_short'] === '그사이 내 잔액이 줄어서 보내지 못했어요. 다시 골라 주세요.' && gErr['409:give_conflict'] === '보내지 못했어요. 다시 골라 주세요.' && gErr['429:give_daily_cap'] === '오늘은 더 보태거나 선물할 수 없어요. 내일 다시 해 주세요.'
    && gErr['429:wallet_busy'] === '받는 중인 답이 있어서 지금은 그만큼 보탤 수 없어요. 답이 끝난 뒤에 다시 해 주세요.' && gErr['403:not_member'] === '이 모임에 들어 있는 사람만 보탤 수 있어요.' && gErr['400:invalid_request'] === '보내지 못했어요. 다시 골라 주세요.', '보태기 오류마다의 글', gErr);
  check(new Set(gives(from).map(x => x.body.key)).size === 7 && app.wallet(guid).left === 165000, '거절된 뒤 다시 누르면 새 열쇠', gives(from).length);
  check((await tryGive('500:internal')).startsWith('보탰는지 확인하지 못했어요.') && gives(from).length === 9, '서버 오류(500)도 모른다고'); await back('.ov.ai-walov'); p = await wal(); await openG(); gp = await giveP(); check(gp.btn === '보태기' && !gp.err, '잔액을 다시 읽으면 새로 고를 수 있음', gp); await back('.ov.ai-giveov'); await back('.ov.ai-walov');
  // 보내는 중에 창을 닫음: 끝날 때까지 새로 보낼 수 없음 (받는 곳이 달라도)
  const giftG = k => mock.requests.slice(k).filter(x => x.path === '/gift').length, NOWAY = '보내는 중인 잔액이 있어요. 끝난 뒤에 다시 해 주세요.', askGive = () => G.evaluate(() => { AI.gift({ uid: 'fakefriend2', name: '다른친구', photo: 'av:3' }); });
  const seen = t => G.waitForFunction(x => document.querySelector('#toasts').innerText.includes(x), { timeout: 15000 }, t).then(() => true, () => false);
  app.giveLeft = 5; app.purse(guid, 440000); app.pot(pg, 100000); await wal(); await sleep(3000); await openG(); await share(1); from = mock.requests.length; app.giveLag = 7000; await press(); await okBox(); await okTap(); await sleep(400); await back('.ov.ai-giveov'); p = await walP();
  check(p.give === false && p.why === NOWAY && p.gift.off && p.gift.why === NOWAY, '보내는 중에 창을 닫으면 보태기도 선물도 잠기고 까닭 한 줄', p); await look(G, '보내는 중', WL); await shot360(G, 'give-moving');
  await G.$eval(`${WL} [data-wal="give"]`, b => b.click()); await askGive(); check(!(await G.$('.ov.ai-giveov')) && await seen(NOWAY), '다른 길(친구 메뉴)로도 새 창이 열리지 않고 한 줄로 알림', await toasts());
  await back('.ov.ai-walov'); p = await wal(); check(p.give === false && p.why === NOWAY && gives(from).length === 1 && app.wallet(guid).left === 440000, '잔액 창을 다시 열어 /status 를 읽어도 끝날 때까지 잠김', p);
  check(await seen('모임에 보탰어요.'), '창을 닫은 뒤 끝난 것은 알림으로'); app.giveLag = 0; await sleep(300); p = await walP(); await openG(); gp = await giveP();
  check(gives(from).length === 1 && giftG(from) === 0 && app.wallet(guid).left === 220000 && app.groupWallet(pg).left === 320000 && p.give && !p.why && gp.btn === '보태기' && !gp.err && !gp.can, '서버가 받은 옮기기는 하나, 끝난 뒤에는 다시 열 수 있음', [gives(from).length, p, gp]);
  // 답이 끝내 오지 않음: 30초(여기서는 짧게) 뒤에 옮겨졌을 수도 있다고
  await G.evaluate(() => { const st = window.realST = window.setTimeout; window.setTimeout = (f, ms, ...a) => st.call(window, f, ms === 30000 ? 500 : ms, ...a); });
  await share(1); from = mock.requests.length; app.giveLag = 4000; await press(); await okBox(); await okTap(); await sleep(2300); gp = await giveP(); await G.evaluate(() => { window.setTimeout = window.realST; });
  check(gp.err.startsWith('보탰는지 확인하지 못했어요.') && gp.btn === '다시 시도' && gives(from).length === 2, '요청이 매달리면 시간을 정해 두고 끊어, 옮겨졌을 수도 있다고', [gp, gives(from).length]);
  app.giveLag = 0; await sleep(4500); await press(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); await sleep(420); gr = gives(from);
  check(gr.length === 3 && new Set(gr.map(x => JSON.stringify(x.body))).size === 1 && app.wallet(guid).left === 110000, '다시 누르면 같은 열쇠 · 같은 양, 한 번만 옮겨짐', gr.map(x => x.body));
  // 창을 닫은 뒤에 답을 못 받음: 알림으로, 다시 열면 그 보태기를 이어서
  await sleep(3000); await openG(); await share(1); from = mock.requests.length; app.giveLag = 700; app.dropGive = 99; await press(); await okBox(); await okTap(); await sleep(150); await back('.ov.ai-giveov');
  check(await seen('보탰는지 확인하지 못했어요.'), '창을 닫은 뒤 답을 못 받으면 알림으로'); p = await walP(); await openG(); gp = await giveP(); check(p.give && gp.btn === '다시 시도' && gp.err.startsWith('보탰는지'), '다시 열면 그 보태기를 이어서', [p, gp]);
  app.giveLag = 0; app.dropGive = 0; await press(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); await sleep(420); check(new Set(gives(from).map(x => x.body.key)).size === 1 && app.wallet(guid).left === 55000, '그것도 한 번만 옮겨짐', gives(from).map(x => x.body)); await back('.ov.ai-walov');
  // 보탤 수 없는 까닭
  const why = async set => { set(); const x = await wal(); await back('.ov.ai-walov'); return x; };
  p = await why(() => { app.giveLeft = 0; }); check(!p.give && p.why === '오늘은 더 보태거나 선물할 수 없어요. 내일 다시 해 주세요.', '하루 횟수를 다 씀', p);
  p = await why(() => { app.giveLeft = 5; app.purse(guid, 9000, 440000); }); check(!p.give && p.why === '내 잔액이 조금만 남아서 보탤 수 없어요.', '최소량보다 적게 남음', p);
  app.purse(guid, 100000, 440000); app.busy = 90000; await wal(); await sleep(3000); p = await walP(); check(!p.give && p.why === '지금은 보탤 수 없어요. 받는 중인 답이 있으면 끝난 뒤에 다시 해 주세요.', '받는 중인 답이 잡고 있음', p); await shot360(G, 'give-cannot'); await back('.ov.ai-walov');
  app.busy = 40000; await wal(); await openG(); gp = await giveP(); check(gp.opts === '4분의 1 / 절반 / 옮길 수 있는 만큼', '다 못 옮길 때는 전부라고 하지 않음', gp); await G.setViewport({ width: 360, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200); check(await G.$$eval(`${GV} .opt`, l => l.every(b => b.scrollWidth <= b.clientWidth)), '360px: 긴 이름도 단추 안에'); await G.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200); app.busy = 0; await back('.ov.ai-giveov'); await back('.ov.ai-walov');
  app.purse(guid, 50000, 440000); await wal(); await openG(); gp = await giveP(); check(gp.opts === '4분의 1- / 절반 / 전부' && gp.hint === '너무 적은 몫은 고를 수 없어요.', '최소량보다 작은 몫은 고를 수 없음', gp); await back('.ov.ai-giveov'); await back('.ov.ai-walov');

  // 답을 못 받은 사이 모임에서 나감: 이미 된 보태기면 200 이고 모임 잔액 칸이 없음
  app.purse(guid, 440000); await wal(); await openG(); await share(0); app.left = true; await press(); await okBox(); await okTap(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); app.left = false; await sleep(420); p = await walP();
  check(p.heads === '내 잔액' && p.mine.includes('보통 150번쯤') && !p.gift.off && !(await toasts()).includes('다 써서'), '응답에 모임 잔액이 없어도 된 것으로 받음', [p, await toasts()]); await back('.ov.ai-walov');

  /* ── 친구에게 선물 ── */
  const FSA = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/', adm = { authorization: 'Bearer owner', 'content-type': 'application/json' }, str = v => ({ stringValue: v });
  const put = async (path, fields) => { const x = await fetch(FSA + path, { method: 'PATCH', headers: adm, body: JSON.stringify({ fields }) }); if (!x.ok) throw new Error(`${path} ${x.status}`); };
  const has = async path => (await fetch(FSA + path, { headers: adm })).ok, now = () => ({ timestampValue: new Date().toISOString() });
  const PK = '.ov.open [data-pkb]', giftTap = () => G.$eval(`${WL} [data-wal="gift"]`, b => b.click());
  app.purse(guid, 440000); app.giveLeft = 5; await wal(); p = await walP(); check(p.gift.on && !p.gift.off && p.gift.t === '친구에게 선물', '내 잔액 구역에 친구에게 선물', p);
  await giftTap(); await G.waitForSelector(`${PK} .fr-empty`); await sleep(420); let pk = await look(G, '친구 없음');
  check(pk.includes('아직 친구가 없어요') && pk.includes('서로 친구인 사람에게만 선물할 수 있어요.') && pk.includes('친구 추가하러 가기'), '친구가 없으면 까닭 한 줄과 친구 추가', pk); await sleep(3500); await shot360(G, 'gift-nofriend'); await back(PK);
  await put(`users/${guid}/friends/fakefriend1`, { name: str('선물받을친구'), photo: str('av:1'), at: now() }); await put(`users/${guid}/friends/fakefriend2`, { name: str('다른친구'), photo: str('av:3'), at: now() }); app.friends.add('fakefriend1');
  await G.evaluate(() => loadFriends({ force: true })); await giftTap(); await G.waitForSelector(`${PK} [data-pk-u]`); await sleep(420);
  const rows = await G.$$eval(`${PK} [data-pk-u]`, l => l.map(b => [b.querySelector('.t').innerText.trim(), Math.round(b.getBoundingClientRect().height), !!b.querySelector('.av,img,svg')])); check(rows.length === 2 && rows.map(x => x[0]).join() === '다른친구,선물받을친구' && rows.every(x => x[1] >= 44 && x[2]), '친구 고르기: 얼굴과 이름', rows); await look(G, '친구 고르기'); await shot360(G, 'gift-friends');
  const toF = async (id = 'fakefriend1', open = true) => { if (open) { await giftTap(); await G.waitForSelector(`${PK} [data-pk-u]`); await sleep(420); } await G.$eval(`${PK} [data-pk-u="${id}"]`, b => b.click()); await G.waitForSelector(GV); await sleep(420); };
  await toF('fakefriend1', false); check((await G.$eval(`${GV} .sheet`, o => o.innerText)).includes('선물받을친구') && !(await G.$(PK)), '친구를 누르면 그 친구의 몫 고르기'); await share(1); gp = await giveP();
  check(gp.opts === '4분의 1 / 절반* / 전부' && gp.sum === '친구가 받아요 기본 보통 100번쯤 내 잔액에 남아요 기본 보통 100번쯤' && gp.btn === '선물하기', '보태기와 같은 몫 고르기', gp); check(!(await rawP()), '선물 창에도 원가 단위 숫자가 없음'); await look(G, '선물 창', GV); await shot360(G, 'gift-pick');
  const gifts = k => mock.requests.slice(k).filter(x => x.path === '/gift'); from = mock.requests.length; await press(); ot = await okBox();
  check(ot.includes('선물받을친구님에게 선물할까요?') && ot.includes('선물받을친구님에게 기본으로 보통 100번쯤 물을 만큼 보내요. 바로 들어가고, 보낸 뒤에는 되돌려 받을 수 없어요.') && !gifts(from).length, '선물 전에 확인: 누구에게 · 얼마쯤 · 되돌릴 수 없음', ot); await look(G, '선물 확인'); await shot360(G, 'gift-confirm');
  app.giveLag = 400; await okTap(); await sleep(250); await press(); await press(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); app.giveLag = 0; await sleep(420); p = await walP(); gr = gifts(from);
  check(gr.length === 1 && gr[0].body.to === 'fakefriend1' && gr[0].body.micro === 220000 && app.wallet('fakefriend1').left === 220000 && p.mine.includes('보통 100번쯤') && (await toasts()).includes('선물받을친구님에게 선물했어요'), '선물: 한 번만 가고 내 게이지가 줄어듦', [gr.map(x => x.body), p.mine]);
  // 답을 못 받음 · 오류
  await toF(); await share(0); from = mock.requests.length; app.dropGive = 99; await press(); await okBox(); await okTap(); await sleep(1200); await settledG(); gp = await giveP();
  check(gp.err === '선물이 갔는지 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 두 번 보내지는 않아요.' && gp.btn === '다시 시도', '선물의 답을 못 받으면 모른다고', gp); await back(GV.replace('.open', '')); app.dropGive = 0;
  await toF('fakefriend2'); gp = await giveP(); check(gp.btn === '선물하기' && !gp.err, '다른 친구를 고르면 그 선물과 섞이지 않음', gp); await back(GV.replace('.open', ''));
  await toF(); gp = await giveP(); check(gp.btn === '다시 시도' && gp.err.startsWith('선물이 갔는지'), '같은 친구로 돌아오면 그 선물을 이어서', gp); await press(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); await sleep(420); gr = gifts(from);
  check(gr.length >= 3 && new Set(gr.map(x => JSON.stringify(x.body))).size === 1 && app.wallet('fakefriend1').left === 275000 && app.wallet(guid).left === 165000, '같은 열쇠로 다시, 한 번만 옮겨짐', gr.map(x => x.body));
  app.giveLeft = 5; await toF('fakefriend2'); await share(1); await press(); await okBox(); await okTap(); await sleep(300); await settledG(); gp = await giveP(); check(gp.err === '지금은 이 친구에게 선물할 수 없어요.' && app.wallet(guid).left === 165000, 'not_friend: 까닭을 나누지 않는 한 문장', gp); await look(G, 'not_friend', GV);
  const fErr = {}; for (const c of ['400:give_too_small', '402:give_short', '409:give_conflict', '429:give_daily_cap', '429:wallet_busy']) { app.giveFail = [c]; await share(1); await press(); await okBox(); await okTap(); await sleep(250); await settledG(); fErr[c.slice(4)] = (await giveP()).err; }
  check(fErr.give_too_small.startsWith('한 번에 보낼 수 있는') && fErr.give_short.startsWith('그사이 내 잔액이 줄어서') && fErr.give_conflict === '보내지 못했어요. 다시 골라 주세요.' && fErr.give_daily_cap === '오늘은 더 보태거나 선물할 수 없어요. 내일 다시 해 주세요.' && fErr.wallet_busy === '받는 중인 답이 있어서 지금은 그만큼 선물할 수 없어요. 답이 끝난 뒤에 다시 해 주세요.', '선물의 나머지 오류 글', fErr); await back(GV.replace('.open', '')); await back('.ov.ai-walov');
  app.giveLeft = 0; await wal(); p = await walP(); check(p.gift.off && p.gift.why === '오늘은 더 보태거나 선물할 수 없어요. 내일 다시 해 주세요.', '횟수를 다 쓰면 선물도 까닭과 함께 꺼짐', p); await back('.ov.ai-walov'); app.giveLeft = 5;
  app.purse(guid, 0, 440000); await wal(); p = await walP(); check(p.gift.off && p.gift.why === '내 잔액이 없어요. 코드를 넣으면 선물할 수 있어요.', '내 잔액이 없으면 선물도 까닭과 함께 꺼짐', p); await closeAll(G);
  // 친구 창의 친구 메뉴에서, 내 모임 화면에서
  await G.evaluate(() => goHub()); await G.waitForFunction(() => S.hub); await sleep(400); const fromMenu = async () => { await G.evaluate(() => openFriends()); await G.waitForSelector('.ov.open [data-fr-menu="fakefriend1"]'); await sleep(420); await G.$eval('.ov.open [data-fr-menu="fakefriend1"]', b => b.click()); await G.waitForSelector('.ov.open [data-m="gift"]'); await sleep(420); };
  await fromMenu(); check((await look(G, '친구 메뉴', '.ov.open:not(.under)')).includes('AI 잔액 선물하기'), '친구 메뉴에 선물 한 줄'); await shot360(G, 'gift-menu'); from = mock.requests.length; await G.$eval('.ov.open [data-m="gift"]', b => b.click()); await G.waitForSelector(GV); await G.waitForFunction(s => /내 잔액이 없어요/.test(document.querySelector(s).innerText), {}, GV); await sleep(420); gp = await giveP();
  check(gp.btn === '코드 넣기' && gp.can && gp.sum === '내 잔액이 없어요. 코드를 넣으면 선물할 수 있어요.', '친구 메뉴에서: 잔액이 없으면 코드 넣기로', gp); await shot360(G, 'gift-empty'); await press(); await G.waitForSelector(WL); await sleep(500); p = await walP(); check(p.heads === '내 잔액', '내 모임 화면의 잔액 창에는 내 잔액만', p);
  app.codes.set('G1FTCCC1', 220000); await G.type(`${WL} input`, 'G1FTCCC1'); await G.$eval(`${WL} form`, x => x.requestSubmit()); await G.waitForFunction(s => !document.querySelector(`${s} [data-wal="gift"]`).disabled, {}, WL); await sleep(150); await G.$eval(`${WL} [data-wal="gift"]`, b => b.click()); await G.waitForFunction(() => !document.querySelector('.ov.ai-walov')); await sleep(420); await share(2); gp = await giveP();
  check(gp.btn === '선물하기' && gp.can && gp.opts.includes('전부*'), '코드를 넣고 돌아오면 바로 고를 수 있음', gp); from = mock.requests.length; await press(); await okBox(); await okTap(); await G.waitForFunction(s => !document.querySelector(s), {}, GV); await sleep(300); check(gifts(from).length === 1 && app.wallet(guid).left === 0 && app.wallet('fakefriend1').left === 495000, '내 모임 화면(_hub)에서 전부 선물', gifts(from).map(x => x.body)); await closeAll(G);
  // 받은 쪽: 서버가 쓴 알림 문서 → 한 번 알리고 지우고 잔액을 다시 읽음
  await sleep(3500); const inbox = `users/${guid}/inbox/gift-`, tn = re => G.waitForFunction(x => new RegExp(x).test(document.querySelector('#toasts').innerText), { timeout: 8000 }, re.source).then(() => true, () => false), wait0 = async path => { for (let i = 0; i < 40 && await has(path); i++) await sleep(100); return !(await has(path)); };
  await G.evaluate(() => { window.seenToasts = []; new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => n.innerText !== undefined && seenToasts.push(n.innerText)))).observe(document.querySelector('#toasts'), { childList: true, subtree: true }); });
  await G.evaluate(id => openGroup(id), pg); await G.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, pg); await openChat(G); await G.waitForFunction(() => document.querySelector('.ov.ai-chat [data-ai="tier"]')); app.pot(pg, 0); app.quota(pg, 0, 6); await reopen(); await wal(); app.purse(guid, 110000);
  await put(`${inbox}fakefriend1`, { type: str('aiGift'), fromUid: str('fakefriend1'), at: now() }); check(await tn(/선물받을친구님이 AI 잔액을 선물했어요/), '받은 쪽: 누가 보냈는지 알림'); await sleep(500); p = await walP(); check(p.mine.includes('보통 50번쯤') && await wait0(`${inbox}fakefriend1`), '받은 쪽: 열린 잔액 창이 새 잔액으로 바뀌고 알림 문서가 지워짐', p); await shot360(G, 'gift-got');
  await sleep(1200); check((await G.evaluate(() => seenToasts.filter(t => t.includes('선물했어요')).length)) === 1, '한 번만 알림', await G.evaluate(() => seenToasts)); await sleep(6000);
  app.purse(guid, 220000); await put(`${inbox}fakefriend1`, { type: str('aiGift'), fromUid: str('fakefriend1'), at: now() }); check(await tn(/선물받을친구님이 AI 잔액을 선물했어요/) && await wait0(`${inbox}fakefriend1`), '같은 친구가 또 보내면 다시 알림'); await sleep(6500);
  await put(`${inbox}nobodyxyz`, { type: str('aiGift'), fromUid: str('nobodyxyz'), at: now() }); check(await tn(/AI 잔액을 선물받았어요/) && await wait0(`${inbox}nobodyxyz`), '친구 목록에 없는 사람이면 이름 없이', await toasts()); check(await G.evaluate(() => !document.querySelector('#fr-badge') || document.querySelector('#fr-badge').hidden), '선물 알림은 받은 초대로 세지 않음');
  // 화면이 가려져 있을 때 온 선물: 지우지 않고 들고 있다가 다시 보일 때
  const hide = v => G.evaluate(x => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => x }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (x ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, v), told = () => G.evaluate(() => seenToasts.filter(t => t.includes('선물했어요')).length), gnote = async () => put(`${inbox}fakefriend1`, { type: str('aiGift'), fromUid: str('fakefriend1'), at: now() });
  await sleep(6500); let t0 = await told(); await hide(true); await gnote(); await sleep(2500); check(await told() === t0 && await has(`${inbox}fakefriend1`), '가려진 동안: 알리지도 지우지도 않음', [t0, await told()]);
  await hide(false); check(await tn(/선물받을친구님이 AI 잔액을 선물했어요/) && await wait0(`${inbox}fakefriend1`), '다시 보이면 알리고 지움'); await hide(true); await hide(false); await sleep(800); check(await told() === t0 + 1, '다시 가렸다 보여도 한 번만', [t0, await told()]);
  await sleep(6000); t0 = await told(); await hide(true); await gnote(); await sleep(1200); await fetch(`${FSA}${inbox}fakefriend1`, { method: 'DELETE', headers: adm }); await sleep(1200); await hide(false); await sleep(1200); check(await told() === t0, '가려진 사이 다른 기기에서 알리고 지웠으면 다시 알리지 않음', [t0, await told()]);
  // 알린 것을 지우는 사이에 같은 친구가 또 보냄: 새 알림은 지우지 않음
  await G.evaluate(() => { const F = window.realF = FB.F; let n = 0; window.txDone = 0; FB.F = { ...F, runTransaction: async (...a) => { if (n++) return; await new Promise(r => { window.txGo = r; }); try { return await F.runTransaction(...a); } finally { window.txDone++; } } }; });
  await gnote(); await G.waitForFunction(() => !!window.txGo, { timeout: 8000 }); await sleep(50); await gnote(); await G.waitForFunction(k => seenToasts.filter(t => t.includes('선물했어요')).length === k, { timeout: 8000 }, t0 + 2); await G.evaluate(() => txGo()); await G.waitForFunction(() => window.txDone === 1); await sleep(500);
  check(await has(`${inbox}fakefriend1`), '앞의 알림을 지우는 사이에 또 온 선물의 알림은 남음'); await G.evaluate(() => { FB.F = window.realF; }); await fetch(`${FSA}${inbox}fakefriend1`, { method: 'DELETE', headers: adm }); await closeAll(G);
  app.quota(pg, 0, 6);

  // 모임 잔액만 있음 (내 잔액 없음)
  app.purses.delete(guid); app.pot(pg, 220000); await closeAll(G); await G.reload({ waitUntil: 'domcontentloaded' }); await signedIn(G); await G.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, pg); await openChat(G); await leftIs(/100번쯤/);
  mock.script([{ text: '기본으로' }]); from = mock.requests.length; await ask(G, '내 잔액 없이 기본'); await tierG('smart'); f = await foot(G); const noWin = !(await G.$('.ov.ai-walov')); mock.script([{ text: '스마트로' }]); await ask(G, '내 잔액 없이 스마트'); const f3 = await foot(G);
  check(chats(from).map(c => `${c.body.tier}:${c.pay}`).join() === 'basic:group,smart:group' && noWin && f.tiers === '기본 SMART*' && f3.grade === 'SMART' && await from2() === '모임 잔액', '내 잔액이 없어도 모임 잔액으로 기본과 SMART', [chats(from).map(c => [c.body.tier, c.pay]), f, f3]);
  check(await G.evaluate(k => AI.hasPot(k) && !AI.hasPot('없는모임') && !AI.hasPot('_hub'), pg), '모임 잔액이 남은 것을 아는 모임만 참');
  p = await wal(); await back('.ov.ai-walov'); await G.$eval(`${CHAT} [data-ai="settings"]`, b => b.click()); await G.waitForSelector(`${SET} [data-ai="wallet"]`); await sleep(420); const st = await look(G, '설정 두 잔액', SET); check(/모임 잔액 보통 \d+번쯤 남음\s+내 잔액 없음/.test(st), 'AI 설정: 두 잔액', st); await closeAll(G);
  // 기억한 모임 잔액이 낡음: 무료 길이 쉬는데 다른 멤버가 모임 잔액을 다 썼음
  app.quota(pg, 0, 6); await openChat(G); await leftIs(/번쯤/); await tierG('basic'); app.paused = true; app.pot(pg, 0, 220000); from = mock.requests.length; await ask(G, '낡은 모임 잔액'); f = await foot(G);
  check(chats(from)[0].status === 503 && mock.requests.slice(from).some(x => x.path === '/status') && f.err === '답을 받지 못했어요.' && f.out === '지금은 무료 질문이 잠시 쉬고 있고 잔액도 다 썼어요.' && !f.typing, 'budget_paused: 잔액을 다시 읽어, 남은 것이 없으면 잔액이 그대로라고 하지 않고 막음', f); await look(G, '낡은 모임 잔액');
  app.paused = false; app.pot(pg, 200000, 220000); await reopen(/번쯤/); await tierG('smart'); await closeAll(G); await G.reload({ waitUntil: 'domcontentloaded' }); await signedIn(G);
  // 내 모임의 설정과 잔액 창만 다녀옴 (대화 창 밖): 고른 SMART 는 그대로, 알림도 없음
  const tierCfg = () => G.evaluate(() => JSON.parse(localStorage.getItem(`uritrip:v1:ai:${myUid()}`)).tier), watch = () => G.evaluate(() => { window.seenToasts = []; new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => n.innerText !== undefined && seenToasts.push(n.innerText)))).observe(document.querySelector('#toasts'), { childList: true, subtree: true }); });
  const said = t => G.evaluate(x => seenToasts.filter(s => s.includes(x)).length, t), toPg = async () => { await G.evaluate(id => openGroup(id), pg); await G.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, pg); await openChat(G); }, NOCASH = '여기에서 쓸 수 있는 잔액이 없어서 기본으로 바꿨어요';
  await watch(); await G.evaluate(() => goHub()); await G.waitForFunction(() => S.hub); await sleep(400); from = mock.requests.length; await G.evaluate(() => AI.openSettings()); await G.waitForSelector(`${SET} [data-ai="wallet"]`); await sleep(500); await G.$eval(`${SET} [data-ai="wallet"]`, b => b.click()); await G.waitForSelector(WL); await sleep(600);
  { const a = [await tierCfg(), await said('기본으로'), mock.requests.slice(from).filter(x => x.path === '/status' && x.query.group === '_hub').length > 0]; await closeAll(G); check(a.join() === 'smart,0,true', '내 모임의 설정과 잔액 창만 다녀오면: 고른 SMART 가 그대로이고 알림도 없음', a); }
  await toPg(); await leftIs(/번쯤/); check((await foot(G)).tiers === '기본 SMART*', '모임으로 돌아오면 고른 SMART 가 그대로');
  // 뒤에서 끝난 답이 잔액을 다 씀: 그때 기본으로 되돌리고(채워도 말없이 SMART 로 돌아가지 않게), 알림은 대화 창을 다시 열 때
  app.quota(pg, 2, 6); app.pot(pg, 40000, 220000); mock.script([{ text: '뒤에서 끝날 답 '.repeat(8), slow: true }]); await type(G, '닫고 기다리기'); await G.waitForFunction(() => /뒤에서/.test((document.querySelector('.ov.ai-chat .ai-msg.live') || {}).innerText || '')); await closeAll(G); await G.waitForFunction(() => seenToasts.some(t => t.includes('답이 도착했어요')));
  { const a = [app.groupWallet(pg).left, await tierCfg(), await said('기본으로')]; await openChat(G); await leftIs(/^무료 질문 2번/); await sleep(200); const USED = '잔액을 다 써서 다음 질문부터 기본으로 받아요'; check(a.join() === '0,basic,0' && await tierCfg() === 'basic' && await said(USED) === 1 && await said(NOCASH) === 0, '대화 창을 닫은 사이 다 쓴 잔액: 그때 기본으로 되돌리고, 대화 창을 다시 열 때 한 번 알림', [a, await tierCfg(), await said(USED), await said(NOCASH)]); await closeAll(G); await openChat(G); await leftIs(/^무료 질문 2번/); await sleep(200); check(await said(USED) === 1, '또 열어도 다시 알리지 않음', await said(USED)); }
  await G.evaluate(() => { seenToasts.length = 0; }); app.quota(pg, 0, 6); app.pot(pg, 200000, 220000); await reopen(/번쯤/); await tierG('smart'); await closeAll(G);
  // 여행지 추천에는 모임 잔액이 없음
  await G.evaluate(() => goHub()); await G.waitForFunction(() => S.hub); await sleep(400); app.quota('_hub', 3, 3); await G.evaluate(() => AI.suggestTrip()); await G.waitForSelector(`${CHAT} textarea`); await leftIs(/이번 달 무료 질문 3번/); f = await foot(G);
  check(f.tiers === '기본* SMART' && await from2() === '', '여행지 추천: 모임 잔액이 없어서 기본 · 무료 수', f); check(await tierCfg() === 'basic' && await said(NOCASH) === 1, '대화 창을 연 자리에 잔액이 없으면 고른 것을 기본으로 저장하고 한 번 알림', [await tierCfg(), await said(NOCASH)]); await G.evaluate(() => document.querySelector('.ov.ai-chat [data-ai="wallet"]').click()); await G.waitForSelector(WL); await sleep(600); p = await walP(); check(p.heads === '내 잔액' && p.pot === null && p.give === null, '여행지 추천의 잔액 창에는 내 잔액만', p);
  // 그 뒤에 채워도 기본 그대로: 무료 질문이 먼저
  app.codes.set('ST111BAS', 440000); await G.type(`${WL} input`, 'STILLBAS'); await G.$eval(`${WL} form`, x => x.requestSubmit()); await G.waitForFunction(() => seenToasts.some(t => t.includes('잔액을 채웠어요'))); await sleep(200); await back('.ov.ai-walov'); f = await foot(G); mock.script([{ text: '채운 뒤의 답' }]); from = mock.requests.length; await ask(G, '채운 뒤');
  check(f.tiers === '기본* SMART' && f.left === '이번 달 무료 질문 3번 남음' && await tierCfg() === 'basic' && await said('SMART로 바꿨어요') === 0 && chats(from).map(c => `${c.body.tier}:${c.pay}`).join() === 'basic:free', '잔액 창에서 코드를 넣어도 기본 그대로이고 무료 질문에서 나감', [f, await tierCfg(), chats(from).map(c => c.pay)]);
  app.purses.delete(guid); await closeAll(G); await G.evaluate(() => AI.suggestTrip()); await G.waitForSelector(`${CHAT} textarea`); await leftIs(/이번 달 무료 질문 2번/); await sleep(300); check(await said(NOCASH) === 1, '대화 창을 다시 열어도 또 알리지 않음', await said(NOCASH)); await closeAll(G);
  // SMART 를 고른 채 모임 잔액이 없는 모임으로
  await G.evaluate(id => openGroup(id), pg); await G.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, pg); await openChat(G); await leftIs(/번쯤/); await tierG('smart'); check((await foot(G)).tiers === '기본 SMART*', '모임으로 돌아오면 다시 고를 수 있음'); await closeAll(G); await sleep(3600);
  const pg2 = await group(G, '잔액 없는 모임', 'meetup'); app.quota(pg2, 3, 3); await openChat(G); await leftIs(/3번 남음/); f = await foot(G);
  check(f.tiers === '기본* SMART' && f.left === '무료 질문 3번 남음' && (await toasts()).includes(NOCASH) && await tierCfg() === 'basic', 'SMART 를 고른 채 잔액이 없는 모임의 대화 창을 열면 기본으로, 까닭을 알림', [f, await toasts()]);
  // 앱을 켤 때마다 되풀이하지 않고, 선물이 들어와도 기본 그대로
  await closeAll(G); await G.reload({ waitUntil: 'domcontentloaded' }); await signedIn(G); await watch(); await G.evaluate(id => { if (S.hub || S.trip !== id) openGroup(id); }, pg2); await G.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, pg2); await openChat(G); await leftIs(/3번 남음/); await sleep(300); const again = await said('기본으로');
  app.purse(guid, 440000); from = mock.requests.length; await G.evaluate(() => AI.gotGift()); await G.waitForFunction(() => AI.hasPot && document.querySelector('.ov.ai-chat')); for (let i = 0; i < 40 && !mock.requests.slice(from).some(x => x.path === '/status'); i++) await sleep(50); await sleep(400); f = await foot(G);
  check(again === 0 && f.tiers === '기본* SMART' && f.left === '무료 질문 3번 남음' && await tierCfg() === 'basic', '앱을 다시 켜도 또 알리지 않고, 선물이 들어와도 기본 그대로', [again, f]); app.purses.delete(guid);
  await closeAll(G); await toPg(); await leftIs(/번쯤/); await tierG('smart'); const told0 = await said(NOCASH); await closeAll(G); // 새로고침으로 잊은 두 모임의 잔액을 다시 앎. 모임 잔액이 있는 모임에서 SMART 를 고른 채
  app.quota(pg2, 0, 3); app.pot(pg2, 0, 90000); await G.evaluate(id => openGroup(id), pg2); await G.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, pg2); await openChat(G); await G.waitForFunction(() => /다 썼어요/.test((document.querySelector('.ov.ai-chat [data-ai-out] p') || {}).textContent || '')); f = await foot(G); check(f.empty === '이 모임의 무료 질문과 잔액을 다 썼어요' && !f.typing && f.mykey === 1, '무료도 두 잔액도 없으면 막힘', f); check(await tierCfg() === 'smart' && await said(NOCASH) === told0, '막힌 대화 창을 열기만 해서는 고른 SMART 를 바꾸지 않고 알리지도 않음', [await tierCfg(), await said(NOCASH), told0]); await sleep(3000); await shot360(G, 'pot-blocked');
  // 모임을 지울 때: 남은 것을 아는 모임에만 한 줄
  const delText = async id => { await closeAll(G); await G.evaluate(k => { openGroup(k); }, id); await G.waitForFunction(k => S.trip === k && FB.loaded.has(k), {}, id); await G.evaluate(k => openForm('여행', k), id); await G.waitForSelector('.ov.open [data-del]'); await sleep(420); await G.$eval('.ov.open [data-del]', b => b.click()); await G.waitForSelector('.ov.open .confirm-msg'); await sleep(420); return G.$eval('.ov.open .confirm-msg', e => e.innerText); };
  const d1 = await delText(pg); await shot360(G, 'group-delete'); const d2 = await delText(pg2);
  check(d1.endsWith('사라져요. 남은 모임 잔액은 보탠 사람들에게 돌아가요.') && d2.endsWith('사라져요.') && !d2.includes('잔액'), '모임 지우기 확인 창: 모임 잔액이 남은 것을 알 때만 한 줄', [d1, d2]); await closeAll(G);
  // 예전 서버: groupWallet 이 없는 응답
  app.old = true; app.purse(guid, 220000); app.quota(pg, 0, 6); await G.reload({ waitUntil: 'domcontentloaded' }); await signedIn(G); await G.evaluate(id => { if (S.hub || S.trip !== id) openGroup(id); }, pg); await G.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, pg); await openChat(G); await tierG('basic'); await leftIs(/100번쯤/); mock.script([{ text: '예전 서버의 답' }]); from = mock.requests.length; await ask(G, '예전 서버'); f = await foot(G);
  check(chats(from)[0].pay === 'wallet' && !f.err && f.left === '보통 99번쯤 남음' && await from2() === '내 잔액', '예전 서버(모임 잔액을 모름)에서도 지금처럼 내 잔액으로', f); p = await wal(); check(p.heads === '내 잔액' && p.give === null, '예전 서버면 잔액 창에 모임 구역이 없음', p); app.old = false; await closeAll(G); await G.close(); await ctxP.close(); }

  await recipes();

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
  await B.close(); await ctxB.close();
  // 한 사람이 모임에 보탬 → 다른 멤버가 내 잔액 없이 물음 → 모임을 지우면 보탠 사람에게 돌아옴 (진짜 트리거)
  check((await mk('G1VEB0B1', 200000)).ok, '보탤 사람의 코드');
  const ctxC = await browser.createBrowserContext(), ctxE = await browser.createBrowserContext();
  const C = await open(ctxC, at('appcho', ''), 'cho'); await signedIn(C); const cg = await group(C, '같이 쓰는 모임', 'meetup'), cuid = await C.evaluate(() => myUid());
  const num = async (path, k = 'micro') => { const d = await doc(path); return d && d[k] ? Number(d[k].integerValue) : null; };
  await openChat(C); await C.waitForFunction(() => /3번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); await C.evaluate(() => document.querySelector('.ov.ai-chat [data-ai="wallet"]').click()); await C.waitForSelector('.ov.ai-walov.open input'); await sleep(420);
  await C.type('.ov.ai-walov input', 'G1VEB0B1'); await C.$eval('.ov.ai-walov form button', b => b.click()); await C.waitForFunction(() => !document.querySelector('.ov.ai-walov [data-wal="give"]').disabled);
  await C.$eval('.ov.ai-walov [data-wal="give"]', b => b.click()); await C.waitForSelector('.ov.ai-giveov.open'); await sleep(420); await C.$eval('.ov.ai-giveov [data-share="1"]', b => b.click()); await C.$eval('.ov.ai-giveov [data-ai-give]', b => b.click()); await C.waitForSelector('.ov.open .confirm-msg'); await sleep(420); await C.$eval('.ov.open:not(.under) [data-ok]', b => b.click()); await C.waitForFunction(() => !document.querySelector('.ov.ai-giveov')); await sleep(300);
  check(await num(`aiWallets/${cuid}`) === 100000 && await num(`aiGroupWallets/${cg}`) === 100000 && (await C.$eval('.ov.ai-walov [data-ai-pot]', o => o.innerText)).includes(`보통 ${ABOUT.basic}번쯤 남음`), '진짜 /group/give: 절반이 모임 잔액으로', [await num(`aiWallets/${cuid}`), await num(`aiGroupWallets/${cg}`)]);
  await look(C, '진짜 두 구역'); await closeAll(C);
  const inv = await C.evaluate(() => inviteURL(curTrip())), E = await open(ctxE, `${inv}&emu&as=appdol&today=2027-01-05`, 'dol');
  await E.waitForFunction(id => typeof S !== 'undefined' && S.trip === id && FB.loaded && FB.loaded.has(id), {}, cg); await settled(E); const euid = await E.evaluate(() => myUid()); await openChat(E); await E.waitForFunction(() => /3번 남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent));
  for (const i of [1, 2, 3]) await ask(E, `PRIVATE_무료 ${i}`, i === 1);
  f = await foot(E); check(f.left === `보통 ${ABOUT.basic}번쯤 남음` && (await E.$eval('.ov.ai-chat [data-ai-from]', e => e.innerText)) === '모임 잔액' && f.typing, '다른 멤버: 무료를 다 쓰면 모임 잔액으로 이어짐', f);
  up.next({ usage: { input_tokens: 10000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 }, output: 1000 }); await ask(E, 'PRIVATE_모임 잔액으로'); await sleep(400); f = await foot(E); const p1 = await num(`aiGroupWallets/${cg}`);
  check(p1 < 100000 && p1 > 0 && !f.err && f.gauge && await num(`aiWallets/${euid}`) === null && await num(`aiWallets/${cuid}`) === 100000, '내 잔액이 없는 멤버의 질문이 모임 잔액에서 나감', [p1, f]);
  await closeAll(E); await E.close();
  await C.evaluate(id => deleteTrip(id), cg); let back2 = 0; for (let i = 0; i < 60 && (back2 = await num(`aiWallets/${cuid}`)) === 100000; i++) await sleep(500);
  check(back2 === 100000 + p1 && await num(`aiGroupWallets/${cg}`) === null, '모임을 지우면 남은 만큼 보탠 사람의 잔액으로 돌아옴', [back2, p1]);
  await group(C, '새 모임', 'meetup'); await openChat(C); await C.waitForFunction(() => /남음/.test(document.querySelector('.ov.ai-chat [data-ai-left]').textContent)); await C.evaluate(() => document.querySelector('.ov.ai-chat [data-ai="wallet"]').click()); await C.waitForSelector('.ov.ai-walov.open dl'); await sleep(800);
  { const t = await C.$eval('.ov.ai-walov [data-ai-wal]', o => o.innerText), n1 = Number((/보통 (\d+)번쯤/.exec(t) || [])[1]); check(n1 > ABOUT.basic, '화면에도 돌아온 잔액이 보임', [t, ABOUT.basic]); }
  await closeAll(C);
  // 서로 친구인 두 사람: 선물 → 받는 쪽 화면에 알림과 잔액 → 알림 문서가 지워짐
  const E2 = await open(ctxE, at('appdol', ''), 'dol-2'); await signedIn(E2);
  const befriend = (a, b, name) => fetch(`${FS}users/${a}/friends/${b}`, { method: 'PATCH', headers: admin, body: JSON.stringify({ fields: { name: { stringValue: name }, photo: { stringValue: 'av:2' }, at: { timestampValue: new Date().toISOString() } } }) });
  check((await befriend(cuid, euid, '받는친구')).ok && (await befriend(euid, cuid, '보내는친구')).ok, '두 사람을 서로 친구로 (에뮬레이터)');
  await E2.evaluate(() => { window.got = []; new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => n.innerText !== undefined && got.push(n.innerText)))).observe(document.querySelector('#toasts'), { childList: true, subtree: true }); });
  await C.bringToFront(); await C.evaluate(() => loadFriends({ force: true })); await openChat(C); await C.evaluate(() => document.querySelector('.ov.ai-chat [data-ai="wallet"]').click()); await C.waitForSelector('.ov.ai-walov.open dl'); await sleep(800); const c0 = await num(`aiWallets/${cuid}`);
  await C.$eval('.ov.ai-walov [data-wal="gift"]', b => b.click()); await C.waitForSelector(`.ov.open [data-pk-u="${euid}"]`); await sleep(420); await C.$eval(`.ov.open [data-pk-u="${euid}"]`, b => b.click()); await C.waitForSelector('.ov.ai-giveov.open'); await sleep(420); await C.$eval('.ov.ai-giveov [data-share="1"]', b => b.click()); await C.$eval('.ov.ai-giveov [data-ai-give]', b => b.click()); await C.waitForSelector('.ov.open .confirm-msg'); await sleep(420); await C.$eval('.ov.open:not(.under) [data-ok]', b => b.click()); await C.waitForFunction(() => !document.querySelector('.ov.ai-giveov'));
  const c2 = await num(`aiWallets/${cuid}`), e2 = await num(`aiWallets/${euid}`); check(e2 === Math.floor(c0 / 2) && c2 === c0 - e2, '진짜 /gift: 절반이 친구의 잔액으로', [c0, c2, e2]);
  await E2.bringToFront(); const told = await E2.waitForFunction(() => got.some(t => t.includes('보내는친구님이 AI 잔액을 선물했어요')), { timeout: 15000 }).then(() => true, () => false); let left3 = true; for (let i = 0; i < 50 && (left3 = !!(await doc(`users/${euid}/inbox/gift-${cuid}`))); i++) await sleep(100);
  check(told && !left3, '받는 사람의 화면에 알림이 뜨고 알림 문서가 지워짐', [told, left3, await E2.evaluate(() => got)]);
  await E2.evaluate(() => { AI.openSettings(); }); await E2.waitForFunction(() => /보통 \d+번쯤/.test((document.querySelector('.ov.ai-set [data-ai="wallet"]') || {}).innerText || '')); check(true, '받는 사람에게 잔액이 생김');
  await closeAll(C); await C.close(); await E2.close(); await ctxC.close(); await ctxE.close(); await up.close();
  }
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
