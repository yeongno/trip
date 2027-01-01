// 우리 모임 — AI 도우미 스모크 테스트 (puppeteer-core + 가짜 제공사 서버, 실제 키·실제 호출 없음)
//
//   node tests/ai.smoke.mjs
//
// 환경 변수(모두 선택):
//   AI_SITE_DIR         index.html · ai.js 가 있는 폴더 (기본: 저장소 루트 = 실제 앱). 페이지는 늘 127.0.0.1 의 ?demo(개발용 데모)로 연다
//                       (index.html 에 실제 Firebase 설정이 있어도 서버에 붙지 않음). ?noconfig 로 열면 설정을 비운 index.html 을 줌.
//                       예시 데이터(세부 여행 + 간단 모임)는 앱에 없어서 tests/fixtures/seed.mjs 를 페이지마다 넣어 줌.
//   AI_ONLY=place       장소 · 여행지 추천과 후기 요약(ai.place.mjs)만 (개발 중 빨리 볼 때, 완료 기준은 전체)
//   AI_ONLY=daily       레시피 · 영화 · 운동 카드와 레시피 · 영화 찾기, 지금 이야기하는 곳(ai.daily.mjs)만
//   AI_ONLY=chats       대화 여러 개 · 이 기기에 저장(ai.chats.mjs · ai.chats2.mjs)만 (chats2 = 뒤의 것만: 저장 고장 · 다시 받기 · 두 창 · 키)
//   AI_SHOTS_DIR        스크린샷 저장 폴더 (기본: tests/shots, 파일 이름은 ai- 로 시작)
//   CHROME_PATH         Chrome 실행 파일
//   PUPPETEER_CORE_DIR  tests/node_modules 에 puppeteer-core 가 없을 때, node_modules 를 가진 폴더
//
// 브라우저는 모든 호스트 이름을 127.0.0.1 로 돌려서 띄운다(--host-resolver-rules) → 테스트 중 바깥 인터넷으로 나가는 요청이 없다.
// 진짜 Firebase · Google 서버 주소는 아예 찾지 못하게 하고, 그쪽으로 간 요청이 하나라도 있으면 실패 (tests/guard.mjs).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startMock, TEXT, MODELS } from './ai-mock.mjs';
import { seedPage } from './fixtures/seed.mjs';
import { BLOCK_REAL_HOSTS, guardBrowser, guardPage, guardSummary, realHits } from './guard.mjs';
import { ai4b } from './ai.4b.mjs';
import { aiPlace } from './ai.place.mjs';
import { aiDaily } from './ai.daily.mjs';
import { aiChats, chatDump, DB_BANNED } from './ai.chats.mjs';
import { aiChats2 } from './ai.chats2.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(process.env.AI_SITE_DIR || path.join(HERE, '..'));
const SHOTS = path.resolve(process.env.AI_SHOTS_DIR || path.join(HERE, 'shots'));
const CHROME = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(p => fs.existsSync(p));
const T = 10000;

function loadPuppeteer() {
  const bases = [HERE, process.env.PUPPETEER_CORE_DIR && path.resolve(process.env.PUPPETEER_CORE_DIR)].filter(Boolean);
  for (const b of bases) {
    try { return createRequire(pathToFileURL(path.join(b, 'x.js')))('puppeteer-core'); } catch (e) { /* 다음 후보 */ }
  }
  throw new Error('puppeteer-core 를 찾지 못했어요. tests 폴더에서 npm install 하거나 PUPPETEER_CORE_DIR 을 지정해 주세요.');
}

/* ── 작은 정적 서버 ── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const CONFIG_RE = /const FIREBASE_CONFIG = \{[^}]*\};/;
function startSite() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let p = decodeURIComponent(u.pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(SITE, p);
    if (!file.startsWith(SITE) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    // ?noconfig: FIREBASE_CONFIG 를 비운 index.html (설정 없음 → 데모 모드 확인용)
    if (u.searchParams.has('noconfig') && path.basename(file) === 'index.html') { res.end(fs.readFileSync(file, 'utf8').replace(CONFIG_RE, "const FIREBASE_CONFIG = { apiKey: '', authDomain: '', projectId: '', appId: '' };")); return; }
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ port: server.address().port, close: () => new Promise(c => { server.closeAllConnections && server.closeAllConnections(); server.close(() => c()); }) })));
}

/* ── 결과 기록 ── */
let pass = 0, fail = 0, n = 0;
const fails = [];
function check(name, cond, detail) {
  n++;
  if (cond) { pass++; console.log(`ok ${n} - ${name}`); }
  else { fail++; fails.push(name); console.log(`not ok ${n} - ${name}${detail !== undefined ? `\n    ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)}` : ''}`); }
}
const section = s => console.log(`\n# ${s}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = T, what = 'condition') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`); await sleep(40); }
}

// 가짜 키(진짜처럼 생겼지만 아무 데도 쓸 수 없음)
const KEYS = {
  anthropic: 'sk-ant-mock03-AbCdEf0123456789-SMOKETEST-anthropic-W7xQ',
  openai: 'sk-proj-mockOpenAI0123456789SMOKETESTopenaiZ9kL',
  gemini: 'AIzaMockGemini0123456789SMOKETESTgeminiQ4tR',
};
const BAD = { anthropic: 'sk-ant-BADKEY-0123456789-wrongwrong-N8bD', gemini: 'AIzaBADKEY0123456789wrongwrongM2cV' };
const ALLKEYS = [...Object.values(KEYS), ...Object.values(BAD)];
const hasKey = s => ALLKEYS.find(k => String(s).includes(k));
// 화면에 한 번이라도 나타난 글자·속성(토스트처럼 금방 사라진 것 포함)에 키가 있었는지
const seenKey = page => page.evaluate(ks => (window.__seen || []).filter(s => ks.some(k => s.includes(k))).length, ALLKEYS);
const seenSize = page => page.evaluate(() => (window.__seen || []).length);
const VIEW = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

const mock = await startMock();
const site = await startSite();
const puppeteer = loadPuppeteer();
fs.mkdirSync(SHOTS, { recursive: true });
if (!CHROME) throw new Error('Chrome 을 찾지 못했어요. CHROME_PATH 를 지정해 주세요.');
if (!fs.existsSync(path.join(SITE, 'ai.js')) || !fs.existsSync(path.join(SITE, 'index.html'))) throw new Error(`index.html · ai.js 가 없어요: ${SITE}`);

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-first-run', '--no-default-browser-check', `--host-resolver-rules=${BLOCK_REAL_HOSTS}, MAP * 127.0.0.1`, '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable', '--force-prefers-color-scheme=light'],
});
guardBrowser(browser);

const consoleLines = [];   // 모든 페이지의 콘솔 출력
const pageErrors = [];
const sent = [];           // 모든 요청 { url, method, keyed }
function watch(page) {
  guardPage(page, 'ai.smoke');
  page.on('console', m => consoleLines.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', e => { pageErrors.push(String(e && e.message || e)); consoleLines.push(`[pageerror] ${e && e.stack || e}`); });
  page.on('request', r => { const hs = r.headers(); sent.push({ url: r.url(), method: r.method(), keyed: Object.values(hs).some(v => hasKey(v)) }); });
}
// DOM 에 한 번이라도 나타난 글자·속성을 모아 둔다(토스트처럼 금방 사라지는 것도 잡으려고)
const SEEN = () => {
  window.__seen = [];
  const push = s => { if (s && window.__seen.length < 60000) window.__seen.push(String(s).slice(0, 4000)); };
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'characterData') push(m.target.data);
      else if (m.type === 'attributes') push(m.target.getAttribute(m.attributeName));
      else m.addedNodes.forEach(nd => push(nd.nodeType === 1 ? nd.outerHTML : nd.textContent));
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
};

async function newPage(ctx, view = VIEW) {
  const page = await ctx.newPage();
  await page.setViewport(view);
  await page.evaluateOnNewDocument(SEEN);
  await seedPage(page); // 테스트 예시 데이터 (앱은 localhost · 127.0.0.1 에서만 읽음)
  watch(page);
  return page;
}
const shotNames = [];
async function shot(page, name0, { dark = true } = {}) {
  const name = name0.startsWith('ai-') ? name0 : `ai-${name0}`; // tests/shots 에서 화면 테스트 캡처와 섞이지 않게
  const file = t => path.join(SHOTS, `${name}-${t}.png`);
  await page.screenshot({ path: file('light') }); shotNames.push(`${name}-light.png`);
  if (!dark) return;
  const prev = await page.evaluate(() => { const r = document.documentElement, p = r.getAttribute('data-theme'); r.dataset.theme = 'dark'; return p; });
  await sleep(120);
  await page.screenshot({ path: file('dark') }); shotNames.push(`${name}-dark.png`);
  await page.evaluate(p => { const r = document.documentElement; if (p == null) r.removeAttribute('data-theme'); else r.dataset.theme = p; }, prev);
  await sleep(60);
}

/* ── 화면 조작 도우미 ── */
const CHAT = '.ov.ai-chat.open', SET = '.ov.ai-set.open', TA = `${CHAT} textarea`;
function ui(page) {
  const click = async sel => { await page.waitForSelector(sel, { visible: true, timeout: T }); await page.click(sel); };
  const count = sel => page.$$eval(sel, a => a.length);
  const text = sel => page.$eval(sel, el => el.innerText).catch(() => '');
  const gone = sel => page.waitForFunction(s => !document.querySelector(s), { timeout: T }, sel);
  const idle = () => page.waitForFunction(() => { const l = document.querySelector('.ov.ai-chat [data-ai-list]'); return l && l.getAttribute('aria-busy') === 'false' && !document.querySelector('.ov.ai-chat .ai-msg.live'); }, { timeout: 20000 });
  const lastBot = () => page.evaluate(() => {
    const rows = document.querySelectorAll('.ov.ai-chat .ai-msg.bot'), r = rows[rows.length - 1];
    if (!r) return null;
    const q = s => r.querySelector(s);
    return { text: q('.ai-md') ? q('.ai-md').innerText : '', html: q('.ai-md') ? q('.ai-md').innerHTML : '', err: q('.ai-err .m') ? q('.ai-err .m').innerText.trim() : '', note: q('.ai-note') ? q('.ai-note').innerText.trim() : '', retry: !!q('[data-ai="retry"]'), set: !!q('.ai-err [data-ai="settings"]'), fresh: !!q('.ai-err [data-ai="new"]'), copy: !!q('[data-ai="copy"]') };
  });
  const type = async (sel, v) => { await page.waitForSelector(sel, { visible: true, timeout: T }); await page.$eval(sel, el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }); await page.type(sel, v); };
  // 질문을 입력해 보내고 답(또는 오류)이 끝날 때까지 기다림
  const ask = async q => {
    const before = await count('.ov.ai-chat .ai-msg.bot');
    await type(TA, q);
    await click(`${CHAT} .ai-send`);
    await page.waitForFunction(b => document.querySelectorAll('.ov.ai-chat .ai-msg.bot').length > b, { timeout: T }, before);
    await idle();
    return lastBot();
  };
  const openChat = async () => { await click('[data-action="ai-open"]'); await page.waitForSelector(CHAT, { timeout: T }); await page.waitForFunction(() => document.querySelector('.ov.ai-chat [data-ai-list]').childElementCount, { timeout: T }); await sleep(380); };
  const openSetFromChat = async () => { await click(`${CHAT} [data-ai="settings"]`); await page.waitForSelector(SET, { timeout: T }); await sleep(380); };
  const closeSet = async () => { await click(`${SET} [data-ai="done"]`); await gone('.ov.ai-set'); await sleep(120); };
  const newChat = async () => { // 하던 대화는 그대로 두고 새 대화로 (저장된 대화가 없으면 이미 빈 대화)
    await page.waitForFunction(() => { const l = document.querySelector('.ov.ai-chat [data-ai-list]'); return l && l.childElementCount; }, { timeout: T });
    if (!(await page.$(`${CHAT} [data-ai-tabs]:not([hidden])`))) return;
    await click(`${CHAT} [data-ai="new"]`);
    await page.waitForFunction(() => !document.querySelector('.ov.ai-chat .ai-msg'), { timeout: T });
    if (await page.$('.ov.open [data-ok]')) throw new Error('새 대화에 확인 창이 나옴');
    await sleep(120);
  };
  const connect = async (pid, key) => {
    await click(`${SET} [data-ai-prov="${pid}"]`);
    await type(`${SET} [data-ai-key]`, key);
    await click(`${SET} [data-ai="connect"]`);
  };
  const noHScroll = () => page.evaluate(() => {
    const l = document.querySelector('.ov.ai-chat [data-ai-list]');
    return { doc: document.documentElement.scrollWidth - window.innerWidth, list: l ? l.scrollWidth - l.clientWidth : 0, w: window.innerWidth };
  });
  // ? 도움말: scope 창의 ? 를 키보드(Enter)로 열어 글자를 읽고 Esc 로 닫음 (초점이 ? 로 돌아옴)
  const help = async scope => {
    await page.waitForSelector(`${scope} [data-help]`, { visible: true, timeout: T });
    await page.focus(`${scope} [data-help]`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(s => { const h = document.querySelector('.ov.open #help-sheet'), b = document.querySelector(`${s} [data-help]`); return h && b.getAttribute('aria-expanded') === 'true' && b.getAttribute('aria-controls') === 'help-sheet'; }, { timeout: T }, scope);
    await sleep(380);
    const t = await page.$eval('#help-sheet [data-help-body]', el => el.innerText);
    await page.keyboard.press('Escape');
    await page.waitForFunction(s => !document.querySelector('.ov.open #help-sheet') && document.activeElement === document.querySelector(`${s} [data-help]`), { timeout: T }, scope);
    await sleep(120);
    return t;
  };
  return { click, count, text, gone, idle, lastBot, type, ask, openChat, openSetFromChat, closeSet, newChat, connect, noHScroll, help };
}
const lastReq = (pid, re) => [...mock.requests].reverse().find(r => r.provider === pid && r.method === 'POST' && (!re || re.test(r.path)));
/** ‘내 모임’에서 세부 여행 카드를 눌러 엶 (이미 열려 있으면 그대로) */
async function openCebu(page) {
  if (await page.evaluate(() => !S.hub && S.trip === '세부')) return;
  await page.evaluate(() => { const b = document.querySelector('#view .hub-tabs [data-hub="trip"]'); if (b) b.click(); }); // 내 모임의 여행 탭
  await page.waitForSelector('[data-action="open-group"][data-trip="세부"]', { timeout: T });
  await page.$eval('[data-action="open-group"][data-trip="세부"]', el => el.click());
  await page.waitForFunction(() => !S.hub && S.trip === '세부' && !document.querySelector('[data-action="ai-open"]').hidden, { timeout: T });
}
const NO_SAMPLING = o => !['temperature', 'top_p', 'top_k', 'thinking', 'reasoning', 'topP', 'topK'].some(k => o && k in o);

const PX = () => ({ browser, newPage, ui, site, mock, KEYS, check, section, shot, sleep, until, T, CHAT, SET, openCebu, VIEW });
// 피드가 켜진 여행에서 나가는 도구 (로그인하지 않아서 레시피 찾기는 없음)
const TOOL_NAMES = 'read_feed,list_groups,propose_changes,suggest_recipes,suggest_movies,suggest_workouts,find_movie_page,suggest_places';
let fatal = null;
try {
  if (process.env.AI_ONLY === 'place') await aiPlace(PX());
  else if (process.env.AI_ONLY === 'daily') await aiDaily(PX());
  else if (process.env.AI_ONLY === 'chats') { await aiChats(PX()); await aiChats2(PX()); }
  else if (process.env.AI_ONLY === 'chats2') await aiChats2(PX());
  else {
  const ctx = browser.defaultBrowserContext();
  const page = await newPage(ctx);
  const u = ui(page);
  // ?demo: 127.0.0.1 의 개발용 데모(테스트 예시 데이터). index.html 에 실제 Firebase 설정이 있어도 서버에 붙지 않음
  const URL0 = `http://127.0.0.1:${site.port}/?demo&aimock=${mock.port}&today=2027-01-05`;

  /* ═════════ 1. 열기 · 키 없는 상태 ═════════ */
  section('키 없는 상태');
  await page.goto(URL0, { waitUntil: 'load' });
  await page.waitForFunction(() => window.AI && typeof AI.open === 'function', { timeout: T });
  check('window.AI 가 open · openSettings · settingsRowHTML · isReady · draft · receipt · proposeTabs · suggestPlaces · suggestTrip · canReview · mountReview 와 대화 정리 넷 · closeWallet · hasPot · canGift · gift · gotGift 를 내놓음 (바꿀 수 없음)', await page.evaluate(() => ['open', 'openSettings', 'settingsRowHTML', 'isReady', 'draft', 'receipt', 'proposeTabs', 'suggestPlaces', 'suggestTrip', 'canReview', 'mountReview', 'signedIn', 'wipeChats', 'dropGroup', 'keepGroups', 'closeWallet', 'hasPot', 'canGift', 'gift', 'gotGift'].every(k => typeof AI[k] === 'function') && Object.keys(AI).length === 20 && Object.isFrozen(AI)));
  check('데모(권한 없음): AI 가 제안할 수 있는 표에 일정 · 준비 · 모임 정보(여행)', await page.evaluate(() => { const t = AI.proposeTabs(); return t.includes('일정') && t.includes('준비') && t.includes('여행'); }));
  // 테스트 예시는 모임이 둘(세부 여행 + 간단 모임)이라 ‘내 모임’에서 시작: AI 버튼은 모임 안에서만
  check('내 모임 화면에서는 AI 버튼이 숨겨짐', await page.evaluate(() => S.hub && document.querySelector('[data-action="ai-open"]').hidden));
  await openCebu(page);
  check('?demo(127.0.0.1 개발용) → 데모 모드로 열림 (Firebase 에 붙지 않음)', await page.evaluate(() => MODE === 'demo' && DEV_DEMO && !FB.auth));
  check('키가 없으면 isReady() 는 false', await page.evaluate(() => AI.isReady() === false));
  // 보내면 안 되는 것들을 심어 둔다: 피드 글 · 댓글 · 다른 여행. 보내야 하는 것도 몇 줄.
  const seeded = await page.evaluate(() => {
    const t = S.trip, D = S.data;
    D.피드.push({ id: 'post-smoke', 여행: t, 본문: 'FEEDMARK 피드에 쓴 비밀 글', 작성자: '민아', 작성시각: '2027-01-01T10:00:00' });
    D.댓글.push({ id: 'cmt-smoke', 여행: t, 글id: 'post-smoke', 작성자: '세윤', 내용: 'COMMENTMARK 댓글 비밀' });
    D.여행.push({ id: 'trip-other', 여행: '도쿄', 이름: 'OTHERTRIPMARK', 시작일: '2027-03-01', 종료일: '2027-03-03', 인원: 2, 멤버: '철수', 정산단위: '', 환율: '', 메모: 'OTHERMEMOMARK', 토픽: '' });
    D.일정.push({ id: 'plan-other', 여행: '도쿄', 날짜: '2027-03-01', 시간: '10:00', 분류: '', 제목: 'OTHERPLANMARK', 장소: '', 메모: '', 순서: 1 });
    D.숙소.push({ id: 'stay-smoke', 여행: t, 숙소명: 'STAYMARK 리조트', 유형: '리조트', 체크인: '2027-01-15', 체크아웃: '2027-01-17', 주소: '막탄', 예약담당: '세윤', 상태: '예약완료', 메모: '조식 포함' });
    D.항공.push({ id: 'air-smoke', 여행: t, 구간: '가는 편', 날짜: '2027-01-13', 편명: 'FLIGHTMARK123', 출발지: '인천', 도착지: '세부', 출발시각: '22:10', 도착시각: '01:50', 예약담당: '민아', 상태: '발권완료', 메모: '', 예약번호: 'PNRMARK77' });
    return { trip: t, plans: rowsOf('일정').length, feed: rowsOf('피드').length };
  });
  check('테스트 데이터 준비 (지금 여행: 세부, 일정 8건, 피드 1건)', seeded.trip === '세부' && seeded.plans === 8 && seeded.feed === 1, seeded);

  await u.openChat();
  check('헤더의 AI 버튼으로 대화 화면이 열림', !!(await page.$(CHAT)));
  check('키가 없으면 연결 안내가 나옴', (await u.text(`${CHAT} .ai-empty`)).includes('AI를 연결해 주세요'));
  check('키가 없으면 입력칸이 숨겨짐', await page.$eval('.ov.ai-chat [data-ai-form]', el => el.hidden && getComputedStyle(el).display === 'none'));
  await shot(page, '01-chat-no-key');

  /* ═════════ 2. AI 설정 ═════════ */
  section('AI 설정 · 키 연결');
  await u.openSetFromChat();
  const kin = await page.$eval(`${SET} [data-ai-key]`, el => ({ type: el.type, ac: el.getAttribute('autocomplete'), fs: parseFloat(getComputedStyle(el).fontSize), h: el.getBoundingClientRect().height, value: el.value }));
  check('키 입력칸: type=password · autocomplete=off · 글자 16px 이상 · 비어 있음', kin.type === 'password' && kin.ac === 'off' && kin.fs >= 16 && kin.value === '', kin);
  const setScreen = await u.text(`${SET} .sheet-b`);
  const setText = await u.help(SET); // 설명은 화면이 아니라 AI 설정 창의 ? 도움말에
  check('안내는 ? 도움말로 (설정 화면에는 설명 문단 없음)', !setScreen.includes('요금은 각자의') && !setScreen.includes('전송돼요'), setScreen);
  check('안내: 요금은 각자의 AI 계정에 청구', setText.includes('요금은 각자의 AI 계정에 청구돼요'));
  check('안내: 무엇이 전송되는지', setText.includes('질문과 지금 보는 모임의 켜 둔 기능 내용이 고른 AI 회사로 전송돼요.'));
  const setMore = setText;
  check('안내: 피드·모임 목록은 AI가 요청할 때만 · 영수증 사진은 내가 보낼 때만 · 그 밖의 사진·이메일·계정은 안 보냄', setMore.includes('피드 글과 댓글, 내 모임 목록은 AI가 요청할 때만 글자로 보내요.') && setMore.includes('영수증 사진은 내가 고르고 보내기를 누를 때만 그 한 장을 보내요.') && setMore.includes('그 밖의 사진, 이메일, 계정 정보는 보내지 않아요.'), setMore);
  check('안내: 여행지 추천은 적은 질문만 보내고 모임 이름·날짜·인원은 AI가 요청할 때만', setText.includes('적은 질문만 보내고, 모임 이름과 날짜, 인원은 AI가 요청할 때만 보내요.'));
  check('안내: AI는 제안만, 적용은 내가', setText.includes('AI는 제안만 하고, 데이터는 내가 적용을 눌러야 바뀌어요.'));
  check('안내: 키는 이 기기에만 저장', setText.includes('키는 이 기기(브라우저)에만 저장돼요'));
  check('Account 가 없으면 계정 저장 토글이 보이지 않음', !(await page.$(`${SET} .ai-sync`)));
  check('키 발급 링크는 새 창 + noopener', await page.$eval(`${SET} .ai-link`, a => a.href === 'https://platform.claude.com/keys/api-keys' && a.target === '_blank' && /noopener/.test(a.rel) && /noreferrer/.test(a.rel)));
  await shot(page, '02-settings-empty');

  await u.connect('anthropic', BAD.anthropic);
  await page.waitForFunction(() => { const e = document.querySelector('.ov.ai-set [data-ai-err]'); return e && !e.hidden && e.textContent; }, { timeout: T });
  check('틀린 키 → “키가 올바르지 않아요” 안내', (await u.text(`${SET} [data-ai-err]`)).includes('키가 올바르지 않아요'));
  check('틀린 키는 저장하지 않음', await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('uritrip:v1:ai') || 'null'); return !c || !c.key.anthropic; }));

  await u.connect('anthropic', KEYS.anthropic);
  await page.waitForSelector(`${SET} [data-ai-model]`, { timeout: T });
  const sel = await page.$eval(`${SET} [data-ai-model]`, s => ({ value: s.value, opts: [...s.options].map(o => o.value), fs: parseFloat(getComputedStyle(s).fontSize), h: s.getBoundingClientRect().height }));
  check('연결 확인 → 모델 목록이 채워짐 (두 쪽으로 나뉜 목록 4개 + 직접 입력)', MODELS.anthropic.every(m => sel.opts.includes(m.id)) && sel.opts.includes('__custom__') && sel.opts.length === 5, sel);
  check('기본 모델 = 목록에 있는 첫 선호 모델 (claude-opus-5-5)', sel.value === 'claude-opus-5-5', sel.value);
  check('모델 고르기: 글자 16px 이상 · 높이 44px 이상', sel.fs >= 16 && sel.h >= 44, sel);
  const card = await u.text(`${SET} .ai-card`);
  check('키는 •••• + 끝 4자리로만 보임', card.includes('••••W7xQ') && !hasKey(card), card);
  check('연결 성공 토스트', (await u.text('#toasts')).includes('Claude 연결됐어요'));
  const stored = await page.evaluate(() => ({ ai: JSON.parse(localStorage.getItem('uritrip:v1:ai')), models: localStorage.getItem('uritrip:v1:ai-models') || '' }));
  check('설정은 localStorage(ai) 에 { provider, model, key, sync:false } 로 저장', stored.ai.provider === 'anthropic' && stored.ai.key.anthropic === KEYS.anthropic && stored.ai.model.anthropic === 'claude-opus-5-5' && stored.ai.sync === false && ['anthropic', 'openai', 'gemini'].every(p => p in stored.ai.key && p in stored.ai.model), { ...stored.ai, key: '(생략)' });
  check('모델 목록 캐시에는 키가 없음', stored.models.includes('claude-opus-5-5') && !hasKey(stored.models));
  const mreq = mock.requests.filter(r => r.provider === 'anthropic' && r.path === '/v1/models' && !String(r.headers['x-api-key']).includes('BADKEY'));
  check('모델 목록 요청: GET /v1/models 두 번(after_id 로 다음 쪽) + 필수 헤더', mreq.length === 2 && mreq[0].query.limit === '1000' && mreq[1].query.after_id === 'claude-sonnet-5-5' && mreq.every(r => r.method === 'GET' && r.headers['x-api-key'] === KEYS.anthropic && r.headers['anthropic-version'] === '2026-10-21' && r.headers['anthropic-dangerous-direct-browser-access'] === 'true'), mreq.map(r => r.query));
  check('설정 화면 HTML 어디에도 키 전체가 없음', !hasKey(await page.evaluate(() => document.documentElement.outerHTML)));
  await sleep(300);
  await shot(page, '03-settings-connected');
  const setBox = await page.evaluate(() => { const b = document.querySelector('.ov.ai-set .sheet-b'); return { over: b.scrollWidth - b.clientWidth, small: [...document.querySelectorAll('.ov.ai-set button, .ov.ai-set a.ai-link, .ov.ai-set select')].filter(e => e.getBoundingClientRect().height < 43.5).map(e => `${e.textContent.trim().slice(0, 12)}:${Math.round(e.getBoundingClientRect().height)}`) }; });
  check('설정 화면: 가로 넘침 없음 · 누르는 곳은 모두 44px 이상', setBox.over <= 0 && setBox.small.length === 0, setBox);
  await u.closeSet();

  /* ═════════ 3. 대화 — Anthropic ═════════ */
  section('대화 · 스트리밍 (Claude)');
  check('연결 뒤: isReady() true · 빠른 질문 8개 · 모델 칩', await page.evaluate(() => AI.isReady()) && (await u.count(`${CHAT} .ai-chip`)) === 8 && (await u.text(`${CHAT} .ai-model`)).trim() === 'Claude Opus 5.5', await u.text(`${CHAT} .ai-model`));
  const chips = await page.$$eval(`${CHAT} .ai-chip`, a => a.map(b => b.textContent.trim()));
  check('빠른 질문 글자 (장소 추천 3개가 앞, 제안용 1개 포함)', ['가볼 만한 곳', '맛집', '비 올 때 갈 곳', '일정 빈틈 찾아줘', '준비물 빠진 것 점검', '정산 결과 쉽게 설명', '남은 할 일 정리', '준비물 체크리스트 만들어줘'].every((c, i) => chips[i] === c), chips);
  const comp = await page.$eval(TA, el => ({ fs: parseFloat(getComputedStyle(el).fontSize), h: el.getBoundingClientRect().height, send: el.closest('form').querySelector('.ai-send').getBoundingClientRect().height }));
  check('입력칸: 글자 16px 이상 · 입력칸과 보내기 버튼 44px 이상', comp.fs >= 16 && comp.h >= 44 && comp.send >= 44, comp);
  await shot(page, '04-chat-empty');

  // 글자가 조금씩 늘어나는지: 쓰는 중인 말풍선의 길이를 계속 기록
  await page.evaluate(() => { window.__lens = []; window.__samp = setInterval(() => { const b = document.querySelector('.ov.ai-chat .ai-msg.live .ai-md'); if (b && !b.querySelector('.ai-dots')) window.__lens.push(b.textContent.length); }, 15); });
  await u.click(`${CHAT} .ai-chip:nth-child(4)`);
  await page.waitForSelector('.ov.ai-chat .ai-msg.bot', { timeout: T });
  check('보내는 동안 보내기 버튼이 “중단”으로 바뀜', await page.$eval('.ov.ai-chat .ai-send', b => b.classList.contains('stop') && b.textContent.includes('중단')).catch(() => false));
  await u.idle();
  const lens = await page.evaluate(() => { clearInterval(window.__samp); return [...new Set(window.__lens)]; });
  check(`답이 조금씩 늘어나며 나타남 (서로 다른 길이 ${lens.length}번 관찰)`, lens.length >= 4 && lens.every((v, i) => i === 0 || v > lens[i - 1]), lens);
  let bot = await u.lastBot();
  check('답 전체가 화면에 나옴', bot.text.includes('세부 여행 일정을 살펴봤어요') && bot.text.includes('끝.'), bot.text);
  check('생각(thinking) 조각은 화면에 나오지 않음', !bot.text.includes('MOCK-THINKING'));
  const mdOk = await page.evaluate(() => { const b = [...document.querySelectorAll('.ov.ai-chat .ai-msg.bot .ai-md')].pop(); const a = b.querySelector('a'); return { strong: !!b.querySelector('strong') && b.querySelector('strong').textContent === '빈틈', ul: b.querySelectorAll('ul > li').length, ol: b.querySelectorAll('ol > li').length, code: b.querySelector('code') && b.querySelector('code').textContent, href: a && a.getAttribute('href'), rel: a && a.rel, target: a && a.target }; });
  check('마크다운: 굵게 · 목록 · 번호 목록 · 코드 · https 링크(새 창, noopener noreferrer)', mdOk.strong && mdOk.ul === 2 && mdOk.ol === 2 && mdOk.code === '이심' && mdOk.href === 'https://example.com/cebu-guide' && mdOk.rel === 'noopener noreferrer' && mdOk.target === '_blank', mdOk);
  check('끝난 답에는 복사 버튼, 내 말은 오른쪽 말풍선', bot.copy && (await u.text('.ov.ai-chat .ai-msg.me .ai-bub')).includes('일정에서 비어 있는'));

  let r = lastReq('anthropic', /^\/v1\/messages$/);
  const H = r.headers, B = r.body;
  check('Anthropic 요청: POST /v1/messages + x-api-key · anthropic-version · 브라우저 직접 호출 헤더 · JSON', H['x-api-key'] === KEYS.anthropic && H['anthropic-version'] === '2026-10-21' && H['anthropic-dangerous-direct-browser-access'] === 'true' && /application\/json/.test(H['content-type']) && !H.authorization && !H.cookie, { v: H['anthropic-version'], ct: H['content-type'] });
  check('Anthropic 본문: model · max_tokens · stream:true · system(글자) · messages[user]', B.model === 'claude-opus-5-5' && B.max_tokens === 8192 && B.stream === true && typeof B.system === 'string' && Array.isArray(B.messages) && B.messages.length === 1 && B.messages[0].role === 'user' && typeof B.messages[0].content === 'string' && B.messages[0].content.includes('비어 있는'), { ...B, system: '(생략)', tools: '(생략)' });
  check('샘플링 값·생각 설정을 보내지 않음', NO_SAMPLING(B) && Object.keys(B).sort().join() === 'max_tokens,messages,model,stream,system,tools', Object.keys(B));
  check('Anthropic 도구: read_feed · list_groups · propose_changes · suggest_places (input_schema · eager_input_streaming)', B.tools.map(t => t.name).join() === TOOL_NAMES && B.tools.every(t => t.input_schema && t.input_schema.type === 'object' && t.eager_input_streaming === true && t.description) && B.tools[2].description.includes('준비: 할일*(글자)') && !JSON.stringify(B.tools).includes('멤버(글자)'), B.tools.map(t => Object.keys(t)));
  const sys = B.system;
  const must = ['세부', '2027-01-13 (수) ~ 2027-01-17 (일)', '4박 5일', '민아, 세윤', '출국 (밤 비행)', '오슬롭', '모알보알', '골드호핑', '리조트 체크인', '공항 도착', '13:00', '오슬롭 + 모알보알', '항공권', '3,053,297원', '24,000페소', '이심 (eSIM)', '수화물 구매', '출국 전 구매', 'STAYMARK 리조트', 'FLIGHTMARK123', '세윤네 → 민아네 700,517원', '오늘 날짜: 2027-01-05 (화)', '출발 8일 전', '환율: 입력 안 됨', '한국어'];
  check('지역 칸이 없는 예전 여행의 요약에는 지역 줄이 없음', !sys.includes('지역:'));
  check('여행 요약에 지금 여행의 일정·예약·비용·정산·준비가 들어 있음', must.every(s => sys.includes(s)), must.filter(s => !sys.includes(s)));
  const mustNot = ['PNRMARK', '예약번호', 'FEEDMARK', 'COMMENTMARK', 'OTHERTRIPMARK', 'OTHERPLANMARK', 'OTHERMEMOMARK', '도쿄', 'trip-cebu', 'plan-01', 'post-smoke', 'stay-smoke'];
  check('피드 글 · 댓글 · 다른 여행 · 내부 id 는 보내지 않음', mustNot.every(s => !JSON.stringify(B).includes(s)), mustNot.filter(s => JSON.stringify(B).includes(s)));
  check(`여행 요약 크기가 상한 안 (${sys.length}자)`, sys.length < 26000);

  // 터치 기기: Enter 는 줄바꿈
  const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  await u.type(TA, '첫 줄');
  await page.keyboard.press('Enter');
  await page.keyboard.type('둘째 줄');
  const before2 = mock.requests.length;
  await sleep(150);
  const taVal = await page.$eval(TA, el => el.value);
  if (coarse) check('터치 기기에서 Enter 는 줄바꿈 (보내지 않음)', taVal === '첫 줄\n둘째 줄' && mock.requests.length === before2, taVal);
  else console.log('# skip - 이 브라우저는 (pointer: coarse) 를 흉내 내지 않아 터치 Enter 확인을 건너뜀');
  const grown = await page.$eval(TA, el => el.getBoundingClientRect().height);
  check('입력칸이 줄 수에 맞춰 커짐', grown > comp.h, { before: comp.h, after: grown });

  bot = await u.ask('두 번째 질문이에요');
  r = lastReq('anthropic', /messages/);
  check('두 번째 질문: 앞 대화가 함께 감 (user → assistant → user)', r.body.messages.map(m => m.role).join() === 'user,assistant,user' && r.body.messages[1].content === TEXT.ok && r.body.messages[2].content === '두 번째 질문이에요', r.body.messages.map(m => m.role));

  // 모델 바꾸기: 목록에서 고르기 · 직접 입력
  await u.openSetFromChat();
  await page.select(`${SET} [data-ai-model]`, 'claude-mock-tiny');
  await u.closeSet();
  await u.ask('작은 모델');
  r = lastReq('anthropic', /messages/);
  check('모델을 바꾸면 그 모델로 보냄 · max_tokens 는 모델 한도에 맞춤', r.body.model === 'claude-mock-tiny' && r.body.max_tokens === 4096, { model: r.body.model, max: r.body.max_tokens });
  await u.openSetFromChat();
  await page.select(`${SET} [data-ai-model]`, '__custom__');
  await u.type(`${SET} [data-ai-custom]`, 'claude-custom-x1');
  await u.click(`${SET} [data-ai="apply"]`);
  await page.waitForFunction(() => document.querySelector('.ov.ai-set [data-ai-model]').value === 'claude-custom-x1', { timeout: T });
  await u.click(`${SET} [data-ai="reload"]`);
  await until(() => page.evaluate(() => [...document.querySelectorAll('#toasts .toast')].some(t => t.textContent.includes('모델 4개를 받아왔어요'))), T, '목록 새로고침');
  check('직접 입력한 모델 id 는 목록을 새로 받아도 유지', await page.$eval(`${SET} [data-ai-model]`, s => s.value === 'claude-custom-x1' && s.selectedOptions[0].textContent.includes('직접 입력')));
  await u.closeSet();
  await u.ask('직접 입력 모델');
  r = lastReq('anthropic', /messages/);
  check('직접 입력한 모델 id 로 보냄', r.body.model === 'claude-custom-x1' && r.body.max_tokens === 8192 && (await u.text(`${CHAT} .ai-model`)).includes('claude-custom-x1'), r.body.model);
  await u.openSetFromChat();
  await page.select(`${SET} [data-ai-model]`, 'claude-opus-5-5');
  await u.closeSet();

  /* ═════════ 4. 중단 ═════════ */
  section('스트리밍 중단 · 스크롤');
  mock.setMode('slow');
  await u.type(TA, '천천히 길게 답해줘');
  await u.click(`${CHAT} .ai-send`);
  await page.waitForFunction(() => { const b = document.querySelector('.ov.ai-chat .ai-msg.live .ai-md'); return b && b.textContent.length > 60; }, { timeout: T });
  const atBottom = () => page.$eval('.ov.ai-chat [data-ai-list]', l => l.scrollHeight - l.scrollTop - l.clientHeight);
  check('맨 아래에 있으면 답을 따라 자동으로 내려감', (await atBottom()) < 60, await atBottom());
  await shot(page, '05-chat-streaming');
  await page.$eval('.ov.ai-chat [data-ai-list]', l => { l.scrollTop = 0; });
  await sleep(500);
  const upState = await page.evaluate(() => ({ top: document.querySelector('.ov.ai-chat [data-ai-list]').scrollTop, jump: !document.querySelector('.ov.ai-chat [data-ai="jump"]').hidden }));
  check('위로 올려 읽는 중에는 끌려 내려가지 않음 · “맨 아래로” 버튼이 나옴', upState.top < 5 && upState.jump, upState);
  await u.click(`${CHAT} [data-ai="jump"]`);
  await sleep(150);
  check('“맨 아래로”를 누르면 다시 따라감', (await atBottom()) < 60);
  const stopBtn = await page.$eval('.ov.ai-chat .ai-send.stop', b => ({ h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width, label: b.getAttribute('aria-label') }));
  check('중단 버튼이 보이고 44px 이상', stopBtn.h >= 44 && stopBtn.w >= 44 && stopBtn.label === '답 중단', stopBtn);
  await u.click(`${CHAT} .ai-send.stop`);
  await u.idle();
  bot = await u.lastBot();
  const kept = bot.text.length;
  await sleep(500);
  const after = (await u.lastBot()).text.length;
  check(`중단하면 받은 데까지 남고 더 늘지 않음 (${kept}자 / 전체 ${TEXT.slow.length}자)`, kept > 30 && kept < TEXT.slow.length && after === kept && bot.text.startsWith('느린 답 1번째'), { kept, after });
  check('중단 표시 “여기서 멈췄어요.” · 오류로 취급하지 않음', bot.note.includes('여기서 멈췄어요') && !bot.err, bot);
  await until(() => mock.aborted >= 1, 3000, '서버 쪽 연결 끊김').catch(() => {});
  check('중단하면 서버와의 연결도 끊음', mock.aborted >= 1, mock.aborted);
  check('중단 뒤 보내기 버튼으로 돌아옴', await page.$eval('.ov.ai-chat .ai-send', b => !b.classList.contains('stop') && b.type === 'submit'));
  mock.setMode('ok');
  bot = await u.ask('이어서');
  r = lastReq('anthropic', /messages/);
  const roles = r.body.messages.map(m => m.role);
  check('중단된 답도 다음 요청의 대화에 포함 · 역할이 번갈아 나옴', roles.every((x, i) => x === (i % 2 ? 'assistant' : 'user')) && r.body.messages[r.body.messages.length - 2].content.startsWith('느린 답 1번째'), roles);

  /* ═════════ 5. 오류 안내 ═════════ */
  section('오류 안내 (Claude)');
  await u.newChat();
  check('새 대화: 확인 창 없이 빈 대화와 빠른 질문 · 앞 대화는 탭에 남음', (await u.count(`${CHAT} .ai-tab`)) === 2 && (await u.count(`${CHAT} .ai-msg`)) === 0 && (await u.count(`${CHAT} .ai-chip`)) === 8);
  const errCases = [
    ['401', 'err', '키가 올바르지 않아요', { set: true }],
    ['403', 'err', '권한이 없어요', { set: true }],
    ['404', 'err', '모델을 찾을 수 없어요', { set: true }],
    ['402', 'err', '결제 설정에 문제가 있어요', { retry: true }],
    ['413', 'err', '너무 길어요', { fresh: true }],
    ['quota', 'err', '크레딧(잔액)이나 사용 한도를 다 썼어요', { retry: true }],
    ['500', 'err', '서버가 잠시 바쁘거나', { retry: true }],
    ['529', 'err', '서버가 잠시 바쁘거나', { retry: true }],
    ['midstream', 'err', '서버가 잠시 바쁘거나', { retry: true, partial: true }],
    ['cut', 'err', '연결이 끊겼어요', { retry: true, partial: true }],
    ['drop', 'err', '광고 차단', { retry: true }],
    ['max', 'note', '답이 길어서 여기서 끊겼어요', {}],
    ['refusal', 'note', '답하지 않았어요', {}],
    ['429', 'err', '1분쯤 뒤에 다시 시도해 주세요', { retry: true }],
  ];
  for (const [mode, where, want, o] of errCases) {
    mock.setMode(mode);
    bot = await u.ask(`오류 확인 ${mode}`);
    const got = where === 'err' ? bot.err : bot.note;
    const ok = got.includes(want) && (where === 'err' ? !!bot.err : !bot.err) && (!o.retry || bot.retry) && (!o.set || bot.set) && bot.fresh === !!o.fresh && (!o.partial || bot.text.includes('여기까지는 받았고'));
    check(`${mode} → “${want}”${o.partial ? ' (받은 데까지는 남김)' : ''}${o.retry ? ' + 다시 시도' : ''}${o.set ? ' + AI 설정' : ''}${o.fresh ? ' + 새 대화' : ''}`, ok, bot);
  }
  check('404 안내에 모델 이름이 들어감', await page.evaluate(() => [...document.querySelectorAll('.ov.ai-chat .ai-err')].some(e => e.textContent.includes('claude-opus-5-5 모델을 찾을 수 없어요'))));
  await shot(page, '06-chat-error');
  // 다시 시도
  mock.setMode('ok');
  const nBefore = mock.requests.length;
  await u.click(`${CHAT} .ai-msg.bot:last-child [data-ai="retry"]`);
  await until(() => mock.requests.length > nBefore, T, '다시 시도 요청');
  await u.idle();
  bot = await u.lastBot();
  r = lastReq('anthropic', /messages/);
  check('다시 시도 → 오류가 답으로 바뀜 · 같은 질문을 한 번만 보냄', !bot.err && bot.text.includes('세부 여행 일정을 살펴봤어요') && r.body.messages[r.body.messages.length - 1].role === 'user' && r.body.messages[r.body.messages.length - 1].content.endsWith('오류 확인 429') && r.body.messages.map(m => m.role).every((x, i) => x === (i % 2 ? 'assistant' : 'user')), r.body.messages.map(m => `${m.role}:${m.content.length}`));
  // 오프라인
  await page.setOfflineMode(true);
  const offN = mock.requests.length;
  bot = await u.ask('오프라인 확인');
  check('오프라인 → “인터넷에 연결되어 있지 않아요” · 요청을 보내지 않음', bot.err.includes('인터넷에 연결되어 있지 않아요') && bot.retry && mock.requests.length === offN, bot);
  await page.setOfflineMode(false);
  check('오류 뒤에도 화면·저장소 어디에도 키 전체가 없음 (가짜 서버가 오류 메시지에 키를 되돌려 줌)', !hasKey(await page.evaluate(() => document.documentElement.outerHTML)));

  /* ═════════ 6. 믿지 않는 출력 ═════════ */
  section('모델 출력은 믿지 않음 (마크다운 · XSS)');
  await u.newChat();
  mock.setMode('xss');
  bot = await u.ask('점검');
  const x = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.ov.ai-chat .ai-msg.bot .ai-md')].pop();
    const tags = [...new Set([...b.querySelectorAll('*')].map(e => e.tagName.toLowerCase()))].sort();
    const as = [...b.querySelectorAll('a')].map(a => ({ href: a.getAttribute('href'), rel: a.rel, target: a.target }));
    const on = [...b.querySelectorAll('*')].filter(e => [...e.attributes].some(at => /^on/i.test(at.name) || at.name === 'style' || at.name === 'src')).length;
    const pre = b.querySelector('pre');
    return { xss: window.__xss, tags, as, on, text: b.innerText, pre: pre ? { sw: pre.scrollWidth, cw: pre.clientWidth, text: pre.textContent } : null };
  });
  check('스크립트가 실행되지 않음 (window.__xss 없음)', x.xss === undefined, x.xss);
  check('허용한 태그만 생김 (img · script · b · i · u 없음)', x.tags.every(t => ['a', 'br', 'code', 'li', 'p', 'pre', 'strong', 'ul', 'ol', 'em', 'hr'].includes(t)) && x.on === 0, x.tags);
  check('링크는 https 만: javascript: · data: · http: 는 글자로 남음', x.as.length === 2 && x.as.every(a => /^https:\/\/example\.com\//.test(a.href) && a.rel === 'noopener noreferrer' && a.target === '_blank') && x.as[0].href === 'https://example.com/a?b=1&c=2', x.as);
  check('HTML 은 글자 그대로 보임', x.text.includes('<img src=x onerror="window.__xss=1">') && x.text.includes('<script>window.__xss=3</script>') && x.text.includes('[나쁜링크](javascript:window.__xss=2)') && x.text.includes('<a href="javascript:window.__xss=5" onclick="window.__xss=6">클릭</a>'), x.text.slice(0, 300));
  check('코드 블록은 그 안에서만 가로로 밀림', x.pre && x.pre.sw > x.pre.cw && x.pre.text.includes('<img src=x onerror="window.__xss=7">'), x.pre && { sw: x.pre.sw, cw: x.pre.cw });
  for (const w of [390, 360, 430]) {
    await page.setViewport({ ...VIEW, width: w, height: w === 360 ? 740 : 844 });
    await sleep(200);
    const hs = await u.noHScroll();
    check(`${w}px: 긴 주소·긴 낱말·코드가 있어도 가로 스크롤 없음`, hs.doc <= 0 && hs.list <= 0, hs);
    if (w === 360) await shot(page, '07-chat-360-long-content');
  }
  await page.setViewport(VIEW);
  await sleep(200);
  mock.setMode('ok');

  /* ═════════ 7. 화면 키보드 ═════════ */
  section('화면 키보드 (visualViewport)');
  await page.evaluate(() => { const vv = window.visualViewport; Object.defineProperty(vv, 'height', { configurable: true, get: () => 470 }); vv.dispatchEvent(new Event('resize')); });
  await sleep(150);
  const kb = await page.evaluate(() => { const ov = document.querySelector('.ov.ai-chat'), ta = ov.querySelector('textarea'), sb = ov.querySelector('.ai-send'); return { h: Math.round(ov.getBoundingClientRect().height), kb: ov.classList.contains('ai-kb'), taBottom: Math.round(ta.getBoundingClientRect().bottom), sendBottom: Math.round(sb.getBoundingClientRect().bottom), headTop: Math.round(ov.querySelector('.sheet-h').getBoundingClientRect().top) }; });
  check('키보드가 올라오면(보이는 높이 470px) 화면이 그 높이에 맞춰지고 입력칸이 보임', kb.h === 470 && kb.kb && kb.taBottom <= 470 && kb.sendBottom <= 470 && kb.headTop >= 0, kb);
  await shot(page, '08-chat-keyboard-open', { dark: false });
  await page.evaluate(() => { const vv = window.visualViewport; delete vv.height; vv.dispatchEvent(new Event('resize')); });
  await sleep(150);
  check('키보드가 내려가면 원래 높이로', await page.evaluate(() => { const ov = document.querySelector('.ov.ai-chat'); return Math.round(ov.getBoundingClientRect().height) === window.innerHeight && !ov.classList.contains('ai-kb'); }));

  /* ═════════ 8. OpenAI · Gemini ═════════ */
  for (const pid of ['openai', 'gemini']) {
    const label = pid === 'openai' ? 'OpenAI' : 'Gemini';
    section(`${label}: 연결 · 대화 · 오류`);
    mock.setMode('ok');
    await u.openSetFromChat();
    if (pid === 'gemini') {
      await u.connect('gemini', BAD.gemini);
      await page.waitForFunction(() => { const e = document.querySelector('.ov.ai-set [data-ai-err]'); return e && !e.hidden && e.textContent; }, { timeout: T });
      check('Gemini: 틀린 키(400 “API key not valid”) → 키 안내', (await u.text(`${SET} [data-ai-err]`)).includes('키가 올바르지 않아요'));
      check('Gemini: 무료 등급 안내가 보임', (await u.text(`${SET} .ai-info`)).includes('Gemini 무료 등급에서는 보낸 내용이 Google 제품 개선에 쓰일 수 있어요'));
      check('Gemini: 키 발급 링크', await page.$eval(`${SET} .ai-link`, a => a.href === 'https://aistudio.google.com/apikey'));
    } else {
      check('OpenAI: 키 발급 링크', (await page.evaluate(() => { document.querySelector('.ov.ai-set [data-ai-prov="openai"]').click(); return document.querySelector('.ov.ai-set .ai-link').href; })) === 'https://platform.openai.com/settings/organization/api-keys');
    }
    await u.connect(pid, KEYS[pid]);
    await page.waitForSelector(`${SET} [data-ai-model]`, { timeout: T });
    const s2 = await page.$eval(`${SET} [data-ai-model]`, s => ({ value: s.value, opts: [...s.options].map(o => o.value) }));
    if (pid === 'openai') {
      check('OpenAI: 대화용 모델만 목록에 (임베딩·음성·이미지 제외) · 기본 gpt-6.2-sol', s2.value === 'gpt-6.2-sol' && s2.opts.join() === 'gpt-6.2-sol,gpt-6.2-astra,gpt-6-luna,__custom__', s2);
      const lr = mock.requests.filter(q => q.provider === 'openai' && q.path === '/v1/models').pop();
      check('OpenAI 모델 목록 요청: GET /v1/models + Authorization: Bearer', lr.method === 'GET' && lr.headers.authorization === `Bearer ${KEYS.openai}` && !lr.headers['x-api-key'], lr.query);
    } else {
      check('Gemini: generateContent 되는 모델만 · models/ 접두어 제거 · 기본 gemini-4-hydrogen', s2.value === 'gemini-4-hydrogen' && s2.opts.join() === 'gemini-4-hydrogen,gemini-3.8-flash,gemini-4-neon,__custom__', s2);
      const lr = mock.requests.filter(q => q.provider === 'gemini' && q.path === '/v1beta/models' && !String(q.headers['x-goog-api-key']).includes('BADKEY')).pop();
      check('Gemini 모델 목록 요청: GET /v1beta/models + x-goog-api-key 헤더 (주소에 key 없음)', lr.method === 'GET' && lr.headers['x-goog-api-key'] === KEYS.gemini && !('key' in lr.query) && lr.query.pageSize === '1000', lr.query);
    }
    await u.closeSet();
    check(`${label}: 모델 칩이 바뀜`, (await u.text(`${CHAT} .ai-model`)).startsWith(label) && !(await u.text(`${CHAT} .ai-model`)).includes('Claude'), await u.text(`${CHAT} .ai-model`));
    await u.newChat();
    await page.evaluate(() => { window.__lens = []; window.__samp = setInterval(() => { const b = document.querySelector('.ov.ai-chat .ai-msg.live .ai-md'); if (b && !b.querySelector('.ai-dots')) window.__lens.push(b.textContent.length); }, 15); });
    await u.click(`${CHAT} .ai-chip:nth-child(3)`);
    await page.waitForSelector('.ov.ai-chat .ai-msg.bot', { timeout: T });
    await u.idle();
    const l2 = await page.evaluate(() => { clearInterval(window.__samp); return [...new Set(window.__lens)]; });
    bot = await u.lastBot();
    check(`${label}: 답이 조금씩 나타나고 끝까지 옴 (길이 ${l2.length}번 관찰)`, l2.length >= 4 && bot.text.includes('세부 여행 일정을 살펴봤어요') && bot.text.includes('끝.') && !bot.text.includes('MOCK-THINKING') && !bot.err && !bot.note, { l2, bot });
    await u.ask('한 번 더');
    if (pid === 'openai') {
      r = lastReq('openai', /^\/v1\/responses$/);
      const b = r.body;
      check('OpenAI 요청: POST /v1/responses + Authorization: Bearer · JSON', r.headers.authorization === `Bearer ${KEYS.openai}` && /application\/json/.test(r.headers['content-type']) && !r.headers['x-api-key'] && !r.headers.cookie);
      check('OpenAI 본문: model · instructions · input[{role,content}] · stream:true · store:false · max_output_tokens', b.model === 'gpt-6.2-sol' && typeof b.instructions === 'string' && Array.isArray(b.input) && b.input.map(m => m.role).join() === 'user,assistant,user' && b.input[1].content === TEXT.ok && b.stream === true && b.store === false && b.max_output_tokens === 8192 && NO_SAMPLING(b) && Object.keys(b).sort().join() === 'input,instructions,max_output_tokens,model,store,stream,tools', Object.keys(b));
      check('OpenAI 도구: function · name · parameters · strict:false', b.tools.every(t => t.type === 'function' && t.parameters && t.parameters.type === 'object' && t.strict === false) && b.tools.map(t => t.name).join() === TOOL_NAMES, b.tools.map(t => Object.keys(t)));
      check('OpenAI: 여행 요약은 instructions 로 · 피드/다른 여행 없음', must.every(s => b.instructions.includes(s)) && mustNot.every(s => !JSON.stringify(b).includes(s)), must.filter(s => !b.instructions.includes(s)));
    } else {
      r = lastReq('gemini', /streamGenerateContent$/);
      const b = r.body;
      check('Gemini 요청: POST /v1beta/models/{model}:streamGenerateContent?alt=sse + x-goog-api-key (주소에 key 없음)', r.path === '/v1beta/models/gemini-4-hydrogen:streamGenerateContent' && r.query.alt === 'sse' && Object.keys(r.query).join() === 'alt' && r.headers['x-goog-api-key'] === KEYS.gemini && !r.headers.authorization, { path: r.path, query: r.query });
      check('Gemini 본문: system_instruction.parts · contents[user/model] · generationConfig.maxOutputTokens', b.system_instruction && typeof b.system_instruction.parts[0].text === 'string' && b.contents.map(c => c.role).join() === 'user,model,user' && b.contents[1].parts[0].text === TEXT.ok && b.generationConfig.maxOutputTokens === 8192 && NO_SAMPLING(b.generationConfig) && Object.keys(b.generationConfig).join() === 'maxOutputTokens' && Object.keys(b).sort().join() === 'contents,generationConfig,system_instruction,tools', Object.keys(b));
      check('Gemini 도구: tools[0].functionDeclarations · parametersJsonSchema', b.tools.length === 1 && b.tools[0].functionDeclarations.map(f => f.name).join() === TOOL_NAMES && b.tools[0].functionDeclarations.every(f => f.parametersJsonSchema && f.parametersJsonSchema.type === 'object' && !f.parameters), b.tools);
      check('Gemini: 여행 요약은 system_instruction 으로 · 피드/다른 여행 없음', must.every(s => b.system_instruction.parts[0].text.includes(s)) && mustNot.every(s => !JSON.stringify(b).includes(s)));
    }
    const cases2 = [
      ['401', 'err', '키가 올바르지 않아요'],
      ['429', 'err', pid === 'gemini' ? '무료 등급은 하루 한도가 있어서' : '1분쯤 뒤에 다시 시도해 주세요'],
      ['quota', 'err', '크레딧(잔액)이나 사용 한도를 다 썼어요'],
      ['404', 'err', '모델을 찾을 수 없어요'],
      ['500', 'err', '서버가 잠시 바쁘거나'],
      ['midstream', 'err', '서버가 잠시 바쁘거나', true],
      ['cut', 'err', '연결이 끊겼어요', true],
      ['drop', 'err', '광고 차단'],
      ['max', 'note', '답이 길어서 여기서 끊겼어요'],
      ['blocked', 'note', '안전 필터가 이 답을 막았어요'],
      ['refusal', 'note', pid === 'openai' ? '답하지 않았어요' : '안전 필터가 이 답을 막았어요'],
    ];
    for (const [mode, where, want, partial] of cases2) {
      mock.setMode(mode);
      bot = await u.ask(`오류 확인 ${mode}`);
      const got = where === 'err' ? bot.err : bot.note;
      check(`${label} ${mode} → “${want}”${partial ? ' (받은 데까지는 남김)' : ''}`, got.includes(want) && (where === 'err') === !!bot.err && (!partial || bot.text.includes('여기까지는 받았고')), bot);
    }
    // 중단
    mock.setMode('slow');
    await u.type(TA, '천천히');
    await u.click(`${CHAT} .ai-send`);
    await page.waitForFunction(() => { const b = document.querySelector('.ov.ai-chat .ai-msg.live .ai-md'); return b && b.textContent.length > 40; }, { timeout: T });
    await u.click(`${CHAT} .ai-send.stop`);
    await u.idle();
    bot = await u.lastBot();
    check(`${label}: 중단하면 받은 데까지 남음`, bot.text.length > 20 && bot.text.length < TEXT.slow.length && bot.note.includes('여기서 멈췄어요') && !bot.err, { len: bot.text.length, note: bot.note });
    mock.setMode('ok');
  }

  /* ═════════ 8-2. 도구: 읽기 · 제안 카드 · 적용/취소 (세 제공사) ═════════ */
  const chatPosts = since => mock.requests.slice(since).filter(q => q.method === 'POST' && /\/messages$|\/responses$|streamGenerateContent$/.test(q.path));
  function lastResults(pid, q) {
    if (pid === 'anthropic') { const last = q.body.messages[q.body.messages.length - 1]; return (Array.isArray(last.content) ? last.content : []).filter(b => b.type === 'tool_result').map(b => ({ text: String(b.content), err: !!b.is_error })); }
    if (pid === 'openai') { const inp = q.body.input; let i = inp.length; while (i > 0 && inp[i - 1].type === 'function_call_output') i--; return inp.slice(i).map(o => ({ text: String(o.output), err: /^오류: /.test(String(o.output)) })); }
    const last = q.body.contents[q.body.contents.length - 1];
    return last.parts.filter(p => p.functionResponse).map(p => ({ text: String(p.functionResponse.response.result ?? p.functionResponse.response.error), err: 'error' in p.functionResponse.response }));
  }
  function lastUserText(pid, q) {
    if (pid === 'anthropic') { const c = q.body.messages[q.body.messages.length - 1].content; return typeof c === 'string' ? c : c.filter(b => b.type === 'text').map(b => b.text).join('\n'); }
    if (pid === 'openai') { const m = [...q.body.input].reverse().find(x => x.role === 'user'); return m ? String(m.content) : ''; }
    return q.body.contents[q.body.contents.length - 1].parts.filter(p => typeof p.text === 'string').map(p => p.text).join('\n');
  }
  const cardInfo = () => page.evaluate(() => {
    const cs = document.querySelectorAll('.ov.ai-chat .ai-prop'), c = cs[cs.length - 1];
    if (!c) return { n: 0 };
    return { n: cs.length, rows: [...c.querySelectorAll('li')].map(li => ({ cls: li.className, text: li.innerText })), foot: c.querySelector('.cp-f').innerText.trim(), text: c.innerText, over: c.scrollWidth - c.clientWidth, small: [...c.querySelectorAll('button')].filter(b => b.getBoundingClientRect().height < 43.5).map(b => b.textContent.trim()) };
  });
  const cardClick = async (what, i = 'all') => {
    await page.evaluate((what, i) => { const cs = document.querySelectorAll('.ov.ai-chat .ai-prop'); cs[cs.length - 1].querySelector(`[data-ai="card-${what}"][data-i="${i}"]`).click(); }, what, String(i));
    await page.waitForFunction(() => { const cs = document.querySelectorAll('.ov.ai-chat .ai-prop'), c = cs[cs.length - 1]; return c && c.querySelector('.cp-f .cp-done'); }, { timeout: T });
    await sleep(150);
  };
  const D = (expr, ...args) => page.evaluate(expr, ...args);
  const findRow = (tab, id) => D((tab, id) => S.data[tab].find(r => r.id === id) || null, tab, id);
  const PLAN = {
    anthropic: { tag: 'anthropic', day: '2027-01-15', time: '18:30', upd: { tab: '준비', needle: '수화물 구매', fields: { 상태: '완료' }, before: '미완', after: '완료' }, del: { tab: '준비', needle: '이심 (eSIM)', title: '이심 (eSIM)' } },
    openai: { tag: 'openai', day: '2027-01-16', time: '19:00', upd: { tab: '비용', needle: '골드호핑 현장 지불', fields: { 지불: '완료', 결제자: '민아' }, before: '예정', after: '완료' }, del: { tab: '비용', needle: '모알보알 현장 지불', title: '오슬롭 + 모알보알 현장 지불' } },
    gemini: { tag: 'gemini', day: '2027-01-14', time: '20:00', upd: { tab: '숙소', needle: 'STAYMARK 리조트', fields: { 상태: '진행중' }, before: '예약완료', after: '진행중' }, del: { tab: '일정', needle: '리조트 체크인', title: '리조트 체크인' } },
  };
  for (const pid of ['anthropic', 'openai', 'gemini']) {
    const label = { anthropic: 'Claude', openai: 'OpenAI', gemini: 'Gemini' }[pid], P = PLAN[pid];
    section(`${label}: 도구 — 읽기 · 제안 카드 · 적용 · 취소 · 잘못된 제안 · 바뀐 행`);
    mock.setMode('ok'); mock.clearScript();
    await u.openSetFromChat();
    await u.click(`${SET} [data-ai-prov="${pid}"]`);
    await u.closeSet();
    await u.newChat();
    await D(() => { S.tab = 'prep'; render(); });

    // 1) 읽기 도구 두 개를 한 번에(병렬) → 결과가 다음 요청에 실림
    let n0 = mock.requests.length;
    mock.script([{ calls: [{ name: 'read_feed', args: {} }, { name: pid === 'openai' ? 'list_groups' : 'list_trips', args: {} }] }, { text: 'READDONE 피드와 모임 목록을 봤어요.' }]); // list_trips(예전 이름)도 같은 도구
    bot = await u.ask('피드랑 내 여행 목록 보여줘');
    let posts = chatPosts(n0);
    let res = posts[1] ? lastResults(pid, posts[1]) : [];
    const acts = await page.evaluate(() => { const r = [...document.querySelectorAll('.ov.ai-chat .ai-msg.bot')].pop(); return r.querySelector('.ai-acts') ? r.querySelector('.ai-acts').innerText : ''; });
    check(`${label}: 읽기 도구 왕복 (피드 + 내 여행 목록) → 결과가 다음 요청에 실리고 답이 이어짐`, posts.length === 2 && res.length === 2 && !res.some(x => x.err) && res[0].text.includes('FEEDMARK') && res[0].text.includes('COMMENTMARK') && res[0].text.includes('민아') && res[1].text.includes('OTHERTRIPMARK') && res[1].text.includes('세부') && bot.text.includes('READDONE') && !bot.err && posts.every(q => !q.echoError), { n: posts.length, res, err: bot.err, echo: posts.map(q => q.echoError) });
    check(`${label}: 피드 결과에도 문서 id · uid · 이메일 · 사진 내용은 없음 / 화면에 무엇을 읽었는지 표시`, !['post-smoke', 'cmt-smoke', 'trip-other', 'trip-cebu', 'uid', '@'].some(s => res.map(x => x.text).join('\n').includes(s)) && acts.includes('피드 글 1개, 댓글 1개를 읽었어요') && acts.includes('내 모임 목록을 봤어요'), acts);
    check(`${label}: 첫 요청의 system 에는 피드가 없음 (도구로 요청할 때만)`, !!posts[0] && !JSON.stringify(posts[0].body).includes('FEEDMARK'));
    if (pid === 'anthropic') {
      const prev = posts[1].body.messages[posts[1].body.messages.length - 2];
      check('Claude: 도구 결과를 보낼 때 직전 차례(생각 블록 + 서명 → tool_use)를 그대로 되돌려 보냄', prev.role === 'assistant' && prev.content[0].type === 'thinking' && /^sig-mock-/.test(prev.content[0].signature) && prev.content.filter(b => b.type === 'tool_use').length === 2, prev.content.map(b => b.type));
    } else if (pid === 'openai') {
      const inp = posts[1].body.input;
      check('OpenAI: 도구 결과를 보낼 때 추론 항목(encrypted_content) · function_call 을 그대로 되돌려 보냄 (store:false)', inp.some(x => x.type === 'reasoning' && /^enc-mock-/.test(x.encrypted_content)) && inp.filter(x => x.type === 'function_call').length === 2 && inp.filter(x => x.type === 'function_call_output').length === 2 && posts[1].body.store === false, inp.map(x => x.type || x.role));
    } else {
      const cs = posts[1].body.contents, prev = cs[cs.length - 2];
      check('Gemini: 도구 결과를 보낼 때 첫 functionCall part 의 thoughtSignature 를 그대로, 결과는 user 차례의 functionResponse(id 맞춤)', prev.role === 'model' && /^gsig-mock-/.test(prev.parts.find(p => p.functionCall).thoughtSignature) && cs[cs.length - 1].role === 'user' && cs[cs.length - 1].parts.every(p => p.functionResponse && /^fc-g-/.test(p.functionResponse.id)), prev.parts);
    }

    // 2) 제안 카드: 추가 2 · 수정 1 · 삭제 1
    n0 = mock.requests.length;
    const before = await D(() => JSON.stringify(S.data));
    mock.script([
      { text: '정리해서 제안할게요.', calls: [{ name: 'propose_changes', args: { summary: `준비물 추가와 일정 정리 (${P.tag})`, changes: [
        { op: 'create', tab: '준비', fields: { 할일: `SUNMARK-${P.tag} 선크림`, 상태: '미완', 그룹: '출국 전 구매' } },
        { op: 'create', tab: '일정', fields: { 날짜: P.day, 시간: P.time, 제목: `DINNER-${P.tag}`, 분류: '식사' } },
        { op: 'update', tab: P.upd.tab, ref: `{{ref:${P.upd.needle}}}`, fields: P.upd.fields },
        { op: 'delete', tab: P.del.tab, ref: `{{ref:${P.del.needle}}}` },
      ] } }] },
      { text: '아래 카드에서 적용을 눌러 주세요.' },
    ]);
    bot = await u.ask('준비물이랑 저녁 일정 정리해줘');
    posts = chatPosts(n0);
    res = posts[1] ? lastResults(pid, posts[1]) : [];
    let card = await cardInfo();
    check(`${label}: 제안이 카드로 보임 — 추가 2 · 수정(전 → 후) 1 · 삭제(빨간 줄) 1`, card.n >= 1 && card.rows.length === 4 && card.rows.filter(r => r.cls.includes('op-create')).length === 2 && card.rows.some(r => r.cls.includes('op-update') && r.text.includes(P.upd.before) && r.text.includes(P.upd.after)) && card.rows.some(r => r.cls.includes('op-delete') && r.text.includes(P.del.title)) && card.foot.includes('모두 적용 (4건)') && card.text.includes(`SUNMARK-${P.tag}`), card);
    check(`${label}: 제안만으로는 데이터가 바뀌지 않음 · 모델에게 “아직 안 바뀜”이라고 알림`, (await D(() => JSON.stringify(S.data))) === before && res.length === 1 && !res[0].err && res[0].text.includes('아직 아무것도 바뀌지 않았어요') && bot.text.includes('아래 카드에서'), res);
    check(`${label}: 카드 — 가로 넘침 없음 · 버튼 44px 이상`, card.over <= 0 && card.small.length === 0 && (await u.noHScroll()).list <= 0, { over: card.over, small: card.small });
    {
      // 조금 위로 올려 읽는 중(‘맨 아래로’가 보이는 상태)에서 카드 버튼이 가려지지 않는지
      await page.evaluate(() => { const l = document.querySelector('.ov.ai-chat [data-ai-list]'); l.scrollTop = l.scrollHeight - l.clientHeight - 90; l.dispatchEvent(new Event('scroll')); });
      await sleep(200);
      const jb = await page.evaluate(() => {
        const j = document.querySelector('.ov.ai-chat [data-ai="jump"]'), l = document.querySelector('.ov.ai-chat [data-ai-list]');
        const R = e => e.getBoundingClientRect(), hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const jr = R(j), lr = R(l);
        const btns = [...document.querySelectorAll('.ov.ai-chat .ai-prop button')].map(R).filter(r => r.width && hit(r, lr));
        return { visible: !j.hidden && jr.width > 0, h: Math.round(jr.height), w: Math.round(jr.width), overList: hit(jr, lr), cardBtns: btns.length, covered: btns.filter(r => hit(r, jr)).length };
      });
      check(`${label}: ‘맨 아래로’는 목록 밖(입력칸 위)에 있어 보이는 카드 버튼과 겹치지 않음 · 44px 이상`, jb.visible && jb.h >= 44 && jb.w >= 44 && !jb.overList && jb.cardBtns > 0 && jb.covered === 0, jb);
      if (pid === 'anthropic') await shot(page, '13-chat-change-card');
      await u.click(`${CHAT} [data-ai="jump"]`);
      await sleep(150);
    }
    // 3) 모두 적용 → S.data 와 뒤의 화면이 바뀜 (페이지의 저장 경로로)
    await cardClick('apply');
    card = await cardInfo();
    const st = await D((tag, upd, del) => {
      const mine = tab => S.data[tab].filter(r => r.여행 === S.trip);
      const sun = mine('준비').find(r => r.할일 === `SUNMARK-${tag} 선크림`);
      const din = mine('일정').find(r => r.제목 === `DINNER-${tag}`);
      const updRow = mine(upd.tab).find(r => JSON.stringify(r).includes(upd.needle));
      const delRow = mine(del.tab).find(r => JSON.stringify(r).includes(del.needle));
      return { sun: sun && { 상태: sun.상태, 그룹: sun.그룹, id: sun.id }, din: din && { 날짜: din.날짜, 시간: din.시간, 순서: din.순서, 분류: din.분류 }, upd: updRow && Object.fromEntries(Object.keys(upd.fields).map(k => [k, updRow[k]])), del: !!delRow, view: document.querySelector('#view').innerText.includes(`SUNMARK-${tag}`) };
    }, P.tag, P.upd, P.del);
    check(`${label}: 모두 적용 → 추가·수정·삭제가 S.data 에 반영 (일정 순서는 앱 규칙대로)`, !!st.sun && st.sun.상태 === '미완' && st.sun.그룹 === '출국 전 구매' && !!st.din && st.din.날짜 === P.day && st.din.시간 === P.time && typeof st.din.순서 === 'number' && st.din.순서 > 0 && st.din.분류 === '식사' && JSON.stringify(st.upd) === JSON.stringify(P.upd.fields) && st.del === false, st);
    check(`${label}: 채팅 뒤의 화면(준비 탭)도 바로 바뀜 · 카드에 “4건 적용됨”`, st.view && card.foot.includes('4건 적용됨') && card.rows.every(r => r.text.includes('적용됨')), { view: st.view, foot: card.foot });
    if (pid === 'anthropic') await shot(page, '14-chat-card-applied', { dark: false });
    await sleep(300);
    // 4) 결과가 다음 요청에 알려짐
    n0 = mock.requests.length;
    bot = await u.ask('고마워');
    let q = chatPosts(n0)[0];
    let ut = q ? lastUserText(pid, q) : '';
    check(`${label}: 적용 결과가 다음 요청에 <앱_알림>으로 실림`, ut.startsWith('<앱_알림>') && ut.includes('사용자가 적용을 눌렀어요') && ut.includes('4건 적용') && ut.includes(`SUNMARK-${P.tag}`) && ut.endsWith('고마워'), ut.slice(0, 300));
    if (pid === 'anthropic') {
      const ms = q.body.messages;
      check('Claude: 다음 질문부터는 지난 차례의 생각 블록을 빼고(글 · tool_use · tool_result 만) 보냄', ms.every(m => !Array.isArray(m.content) || m.content.every(b => b.type !== 'thinking')) && ms.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_use')) && ms.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result')) && ms.every((m, i) => i === 0 || m.role !== ms[i - 1].role), ms.map(m => `${m.role}:${Array.isArray(m.content) ? m.content.map(b => b.type).join('+') : 'text'}`));
    }

    // 5) 취소 → 아무것도 안 바뀜 · 다음 요청에 “취소” 알림
    const memo0 = (await findRow('준비', 'todo-01')).메모;
    mock.script([{ calls: [{ name: 'propose_changes', args: { summary: '항공권 메모 고치기', changes: [{ op: 'update', tab: '준비', ref: '{{ref:항공권 · 담당}}', fields: { 메모: 'CANCELMARK' } }] } }] }, { text: '카드를 확인해 주세요.' }]);
    await u.ask('항공권 메모 고쳐줘');
    card = await cardInfo();
    check(`${label}: 한 건짜리 카드는 “적용 · 취소” 버튼`, card.rows.length === 1 && card.foot.includes('적용') && card.foot.includes('취소') && !card.foot.includes('모두'), card.foot);
    await cardClick('cancel');
    card = await cardInfo();
    check(`${label}: 취소 → 데이터는 그대로 · 카드에 “취소함”`, (await findRow('준비', 'todo-01')).메모 === memo0 && card.foot.includes('취소함'), card.foot);
    n0 = mock.requests.length;
    await u.ask('응');
    q = chatPosts(n0)[0]; ut = q ? lastUserText(pid, q) : '';
    check(`${label}: 취소 결과도 다음 요청에 알려짐`, ut.includes('<앱_알림>') && ut.includes('취소했어요') && ut.includes('적용 안 함'), ut.slice(0, 200));

    // 6) 잘못된 제안(없는 칸 · 틀린 날짜 · 없는 이름표) → 카드 없이 도구 오류로 되돌아가 모델이 고침
    n0 = mock.requests.length;
    const cards0 = (await cardInfo()).n;
    mock.script([
      { calls: [{ name: 'propose_changes', args: { summary: 'x', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'BADFIELD', 가격: 1000 } }] } }] },
      { calls: [{ name: 'propose_changes', args: { summary: 'x', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'BADDATE', 기한: '2027-13-40' } }] } }] },
      { calls: [{ name: 'propose_changes', args: { summary: 'x', changes: [{ op: 'update', tab: '준비', ref: '준비99', fields: { 상태: '완료' } }] } }] },
      { text: 'INVALIDDONE 제안을 만들지 못했어요.' },
    ]);
    bot = await u.ask('이상한 제안 해봐');
    posts = chatPosts(n0);
    const errs = posts.slice(1).map(x => lastResults(pid, x)[0] || { text: '', err: false });
    const dataNow = await D(() => JSON.stringify(S.data));
    check(`${label}: 잘못된 제안 3번 → 카드가 생기지 않고 각각 도구 오류로 돌아감 (없는 칸 · 날짜 모양 · 없는 이름표)`, posts.length === 4 && (await cardInfo()).n === cards0 && errs.length === 3 && errs.every(e => e.err) && errs[0].text.includes('“가격” 칸이 없어요') && errs[1].text.includes('YYYY-MM-DD') && errs[2].text.includes('준비99') && bot.text.includes('INVALIDDONE') && !dataNow.includes('BADFIELD') && !dataNow.includes('BADDATE'), errs);

    // 7) 피드 쓰기 → 거절
    n0 = mock.requests.length;
    mock.script([{ calls: [{ name: 'propose_changes', args: { summary: '피드에 글쓰기', changes: [{ op: 'create', tab: '피드', fields: { 본문: 'FEEDWRITE' } }] } }] }, { text: 'FEEDREFUSED 피드는 직접 써 주세요.' }]);
    bot = await u.ask('피드에 글 써줘');
    posts = chatPosts(n0);
    res = posts[1] ? lastResults(pid, posts[1]) : [];
    check(`${label}: 피드 쓰기 제안 → 거절(도구 오류) · 카드 없음 · 피드 그대로`, res.length === 1 && res[0].err && res[0].text.includes('피드 글·댓글은 AI가 쓰거나 고치거나 지울 수 없어요') && (await cardInfo()).n === cards0 && !(await D(() => JSON.stringify(S.data.피드))).includes('FEEDWRITE') && bot.text.includes('FEEDREFUSED'), res);

    // 8) 카드가 뜬 뒤 다른 사람이 고치거나 지움 → 그 변경은 적용하지 않음
    mock.script([{ calls: [{ name: 'propose_changes', args: { summary: '정리', changes: [
      { op: 'update', tab: '준비', ref: '{{ref:항공권 · 담당}}', fields: { 상태: '완료' } },
      { op: 'delete', tab: '준비', ref: `{{ref:SUNMARK-${P.tag}}}` },
    ] } }] }, { text: '카드에서 적용해 주세요.' }]);
    await u.ask('항공권 끝내고 선크림은 빼줘');
    card = await cardInfo();
    const st0 = (await findRow('준비', 'todo-01')).상태;
    await D((sunId) => { updateRow('준비', 'todo-01', { 메모: `STALE ${Date.now()}` }); deleteRow('준비', sunId); }, st.sun.id);
    await sleep(400);
    await cardClick('apply');
    card = await cardInfo();
    const after2 = await findRow('준비', 'todo-01');
    check(`${label}: 그사이 고쳐진 행 · 지워진 행은 적용하지 않고 이유를 보여 줌`, card.rows.length === 2 && after2.상태 === st0 && card.rows[0].text.includes('그사이 다른 사람이 고쳐서') && card.rows[1].text.includes('그사이 지워진 항목') && card.foot.includes('적용 안 됨'), card);
    if (pid === 'anthropic') await shot(page, '15-chat-card-stale', { dark: false });
    check(`${label}: 모든 대화 요청이 되돌려 보내기 확인을 통과 (생각 블록·서명·추론 항목·thoughtSignature)`, !mock.requests.some(x => x.echoError), mock.requests.filter(x => x.echoError).map(x => x.echoError));
  }

  // 도구 차례가 너무 많으면 멈춤 · 도구 차례 중간에 중단 (Claude)
  section('도구 차례 한도 · 도구 차례 중 중단 (Claude)');
  await u.openSetFromChat();
  await u.click(`${SET} [data-ai-prov="anthropic"]`);
  await u.closeSet();
  await u.newChat();
  let nCap = mock.requests.length;
  mock.script(Array.from({ length: 6 }, () => ({ calls: [{ name: 'list_trips', args: {} }] })));
  bot = await u.ask('여행 목록 계속 봐');
  check('질문 하나에 제공사를 5번까지만 부름 (도구 차례 4번) → “도구를 너무 여러 번” 안내', chatPosts(nCap).length === 5 && bot.note.includes('도구를 너무 여러 번') && !bot.err, { n: chatPosts(nCap).length, note: bot.note });
  mock.clearScript();
  nCap = mock.requests.length;
  const ab0 = mock.aborted;
  mock.script([{ calls: [{ name: 'list_trips', args: {} }] }, { text: TEXT.slow, slow: true }]);
  await u.type(TA, '천천히 길게');
  await u.click(`${CHAT} .ai-send`);
  await page.waitForFunction(() => { const b = document.querySelector('.ov.ai-chat .ai-msg.live .ai-md'); return b && b.textContent.length > 40; }, { timeout: T });
  await u.click(`${CHAT} .ai-send.stop`);
  await u.idle();
  bot = await u.lastBot();
  await sleep(400);
  const actsTxt = await page.evaluate(() => { const r = [...document.querySelectorAll('.ov.ai-chat .ai-msg.bot')].pop(); return r.querySelector('.ai-acts') ? r.querySelector('.ai-acts').innerText : ''; });
  check('도구 차례 다음 답을 받는 중에도 중단이 됨 (받은 데까지 남김 · 더 부르지 않음)', bot.note.includes('여기서 멈췄어요') && !bot.err && actsTxt.includes('내 모임 목록') && chatPosts(nCap).length === 2 && mock.aborted > ab0 && bot.text.length < TEXT.slow.length, { note: bot.note, n: chatPosts(nCap).length, len: bot.text.length });
  mock.clearScript();
  await D(() => { S.tab = 'home'; render(); });

  // 여행 정보 수정은 되고, 여행 지우기 · 멤버 칸은 안 됨
  nCap = mock.requests.length;
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '여행 지우기', changes: [{ op: 'delete', tab: '여행' }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '멤버 바꾸기', changes: [{ op: 'update', tab: '여행', fields: { 멤버: '철수' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '여행 메모·환율', changes: [{ op: 'update', tab: '여행', fields: { 메모: 'TRIPMEMO 환율은 민아가 확인함', 환율: 24.5 } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  bot = await u.ask('환율은 24.5원이고 메모도 바꿔줘. 그리고 여행 지워줘');
  const tripErrs = chatPosts(nCap).slice(1, 3).map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('여행 지우기 · 멤버 칸 바꾸기 제안은 도구 오류로 거절', tripErrs.length === 2 && tripErrs[0].err && tripErrs[0].text.includes('여행을 만들거나 지울 수는 없어요') && tripErrs[1].err && tripErrs[1].text.includes('“멤버” 칸이 없어요'), tripErrs);
  await cardClick('apply');
  const tripNow = await D(() => { const t = curTrip(); return { 메모: t.메모, 환율: t.환율, 멤버: t.멤버, n: S.data.여행.length }; });
  check('여행 정보 수정 제안 → 적용하면 여행 메모·환율이 바뀜 (멤버·모임 수는 그대로: 세부 · 간단 모임 예시 · 테스트로 넣은 도쿄)', tripNow.메모 === 'TRIPMEMO 환율은 민아가 확인함' && tripNow.환율 === 24.5 && tripNow.멤버 === '민아, 세윤' && tripNow.n === 3, tripNow);
  mock.clearScript();

  /* ═════════ 8a. 국내 여행: 원만 · 지역과 환율은 제안 못 함 ═════════ */
  section('국내 · 해외 (요약의 지역 줄 · 국내면 현지 통화와 환율 없음 · 제안 막기)');
  await D(() => updateRow('여행', curTrip().id, { 지역: '국내' }));
  nCap = mock.requests.length;
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '해외로', changes: [{ op: 'update', tab: '여행', fields: { 지역: '해외' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '환율', changes: [{ op: 'update', tab: '여행', fields: { 환율: 1300 } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '달러 비용', changes: [{ op: 'create', tab: '비용', fields: { 항목: '점심', 금액: 10, 통화: 'USD' } }] } }] },
    { text: '국내 여행이라 원만 써요.' },
  ]);
  bot = await u.ask('해외로 바꾸고 환율이랑 달러 비용 넣어줘');
  const kq = chatPosts(nCap), ksys = kq[0].body.system, ktools = JSON.stringify(kq[0].body.tools);
  check('국내 여행 요약: 지역 한 줄, 현지 통화 · 환율 줄은 없음', ksys.includes('지역: 국내, 통화는 원만') && !ksys.includes('현지 통화:') && !ksys.includes('환율: '), (ksys.match(/.*(지역|현지 통화|환율).*/g) || []).slice(0, 6));
  check('국내 여행 도구: 환율 칸과 외화 선택지가 없고 예시는 신분증', !ktools.includes('환율(') && !ktools.includes('통화(원|') && ktools.includes('신분증처럼') && !ktools.includes('여권처럼'), ktools.slice(0, 200));
  const kerrs = kq.slice(1, 4).map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('지역 · 환율 바꾸기와 외화 비용 제안은 도구 오류로 거절', kerrs.length === 3 && kerrs.every(x => x.err) && kerrs[0].text.includes('“지역” 칸이 없어요') && kerrs[1].text.includes('“환율” 칸이 없어요') && await D(() => curTrip().지역 === '국내' && curTrip().환율 === 24.5), kerrs);
  await D(() => updateRow('여행', curTrip().id, { 지역: '해외' }));
  nCap = mock.requests.length;
  mock.script([{ text: '해외 여행이에요.' }]);
  await u.ask('다시 해외로 바꿨어');
  const oq = chatPosts(nCap)[0].body;
  check('해외로 정한 여행 요약: 지역: 해외 + 현지 통화 · 환율, 도구에 환율 칸이 다시 있음', oq.system.includes('지역: 해외') && oq.system.includes('현지 통화: 페소(PHP)') && oq.system.includes('환율: 1페소 = 24.5원') && JSON.stringify(oq.tools).includes('환율('), (oq.system.match(/.*(지역|현지 통화|환율).*/g) || []).slice(0, 6));
  await D(() => updateRow('여행', curTrip().id, { 지역: '' }));
  // 국내 여행의 초안: 여권 · 환전을 넣지 말라는 지시, 예시도 국내 것이 먼저
  await u.click(`${CHAT} .sheet-h [data-close]`);
  await u.gone('.ov.ai-chat');
  await D(() => { const id = uid('여행'); createRow('여행', { 이름: '강릉', kind: 'trip', 지역: '국내', 외화: '', 환율: '', 환율시각: '', 환율자동: false, 시작일: '2027-02-06', 종료일: '2027-02-07', 인원: '', 멤버: '민아, 세윤', 정산단위: '', 메모: '', 토픽: '', modules: KINDS.trip.modules.slice(), id, 여행: '강릉' }); openGroup('강릉'); });
  await page.waitForFunction(() => S.trip === '강릉' && !S.hub, { timeout: T });
  await D(() => { AI.draft(); });
  await page.waitForSelector(`${CHAT} .ai-draft`, { visible: true, timeout: T });
  await sleep(380); // 시트가 올라오는 동안에는 보내기 버튼이 화면 밖
  const dex = await page.$eval(`${CHAT} .ai-chip.ex`, b => b.textContent.trim());
  nCap = mock.requests.length;
  mock.script([{ text: '초안이에요.' }]);
  await u.ask('1박2일 강릉 친구 여행');
  const dmsg = JSON.stringify(chatPosts(nCap)[0].body.messages);
  check('국내 여행 초안: 여권과 환전은 넣지 말라는 지시 · 예시는 강릉 먼저', dex.includes('강릉') && dmsg.includes('국내 여행이라 여권과 환전은 넣지 않아요') && dmsg.includes('신분증처럼') && !dmsg.includes('여권처럼'), { dex, dmsg: dmsg.slice(0, 900) });
  await D(() => { const id = curTrip().id; openGroup('세부'); deleteRow('여행', id); });
  await page.waitForFunction(() => S.trip === '세부' && !S.data.여행.some(t => t.여행 === '강릉'), { timeout: T });
  mock.clearScript();

  /* ═════════ 8b. 간단 모임: 말투 · 꺼진 기능 · 원만 ═════════ */
  section('간단 모임 (종류에 맞는 요약 · 꺼진 기능은 보내지도 제안받지도 않음)');
  await u.click(`${CHAT} .sheet-h [data-close]`);
  await u.gone('.ov.ai-chat');
  await page.$eval('[data-action="hub"]', b => b.click());
  await page.waitForFunction(() => S.hub, { timeout: T });
  await page.$eval('#view .hub-tabs [data-hub="meetup"]', b => b.click()); // 내 모임의 간단 모임 탭
  await page.waitForSelector('[data-action="open-group"][data-trip="3월 정기 모임"]', { timeout: T });
  await page.$eval('[data-action="open-group"][data-trip="3월 정기 모임"]', b => b.click());
  await page.waitForFunction(() => !S.hub && S.trip === '3월 정기 모임', { timeout: T });
  await D(() => updateRow('여행', curTrip().id, { modules: ['plan', 'feed', 'money'] })); // 할 일 끄기
  await sleep(300);
  await u.openChat();
  check('간단 모임 대화 화면: 모임 이름 · 종류에 맞는 빠른 질문 (꺼진 할 일 질문은 숨김)', (await u.text(`${CHAT} .ai-empty h4`)).includes('3월 정기 모임') && (await page.$$eval(`${CHAT} .ai-chip`, a => a.map(b => b.textContent.trim()).join('|'))) === '다음 일정 알려줘|모일 장소 추천|더치페이 쉽게 설명');
  nCap = mock.requests.length;
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '숙소', changes: [{ op: 'create', tab: '숙소', fields: { 숙소명: 'X' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '할 일', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'OFFMARK' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '통화', changes: [{ op: 'create', tab: '비용', fields: { 항목: '커피', 금액: 9000, 통화: '원' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '더치페이 1건', changes: [{ op: 'create', tab: '비용', fields: { 항목: 'MEETMARK 커피', 금액: 9000, 결제자: '지호' } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  bot = await u.ask('커피값 9000원 지호가 냈어');
  const mq = chatPosts(nCap);
  const msys = mq[0].body.system, mtools = mq[0].body.tools;
  check('간단 모임 요약: 종류 · 날짜 · 더치페이 결과 · 꺼진 기능 표시, 환율·꺼진 할 일 내용·다른 모임은 없음',
    ['종류: 간단 모임', '날짜: 2027-03-13 (토)', '더치페이: 멤버 3명이 똑같이 나눔', '더치페이 결과', '보낼 돈: 지호 → 민아 11,000원', '꺼진 기능: 영화, 레시피, 운동, 공지, 투표, 참석, 할 일, 공유함, 회비', '저녁 모임', '역 앞 식당', '모임 도우미'].every(s => msys.includes(s))
      && !['환율', '참석 인원 확인', '케이크 주문', '세부', 'FLIGHTMARK', '3월 모임 안내', '4월 모임 언제', '식당 예약 페이지'].some(s => msys.includes(s)), msys.slice(0, 1200));
  check('간단 모임 도구: 제안 tab 은 켜진 기능 + 여행 정보만 (숙소·준비 없음)', JSON.stringify(mtools[2].input_schema.properties.changes.items.properties.tab.enum) === JSON.stringify(['일정', '비용', '여행']), mtools[2].input_schema.properties.changes.items.properties.tab.enum);
  const merrs = mq.slice(1, 4).map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('없는 기능(숙소) · 꺼진 기능(할 일) · 간단 모임에 없는 칸(통화) 제안은 도구 오류로 거절',
    merrs.length === 3 && merrs.every(e => e.err) && merrs[0].text.includes('‘숙소’이(가) 없어요') && merrs[1].text.includes('기능이 꺼져 있어서') && merrs[2].text.includes('“통화” 칸이 없어요'), merrs);
  await cardClick('apply');
  const mcost = await D(() => S.data.비용.find(r => r.항목 === 'MEETMARK 커피') || null);
  check('간단 모임에 맞는 제안(더치페이 1건)은 적용되고 원으로 저장', !!mcost && mcost.여행 === '3월 정기 모임' && mcost.통화 === '원' && mcost.금액 === 9000 && mcost.결제자 === '지호', mcost);
  await shot(page, '15-meetup-chat', { dark: false });
  mock.clearScript();

  /* ═════════ 8c. 모임 기능: 요약 · 공지·투표·공유함 제안 · 대신 할 수 없는 것 ═════════ */
  section('모임 기능 (공지 · 투표 · 참석 · 공유함 · 회비 요약 · 제안)');
  await D(() => updateRow('여행', curTrip().id, { modules: ['notice', 'poll', 'rsvp', 'plan', 'feed', 'money', 'prep', 'share', 'dues'] }));
  await D(() => createRow('회비', { 구분: '입금', 이름: '민아', 금액: 20000, 날짜: '2027-03-01', 메모: '' }));
  await D(() => createRow('공유', { 종류: '계좌', 제목: 'ACCTMARK 회비 통장', 링크: '', 주소: '', 은행: '예시은행', 계좌번호: '000-1111-SECRETNUM', 예금주: '민아', 메모: '', 작성자: '민아', 작성시각: isoLocal() }));
  await sleep(300);
  await u.newChat();
  const chips2 = await page.$$eval(`${CHAT} .ai-chip`, a => a.map(b => b.textContent.trim()));
  check('간단 모임 빠른 질문: 날짜 투표 만들기 · 다음 모임 공지 초안 (켜진 기능에 맞춰)', chips2.includes('날짜 투표 만들어줘') && chips2.includes('다음 모임 공지 초안'), chips2);
  nCap = mock.requests.length;
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '모임 기능', changes: [
      { op: 'create', tab: '공지', fields: { 제목: 'AINOTE 4월 안내', 본문: '날짜 투표 해 주세요', 고정: '예' } },
      { op: 'create', tab: '투표', fields: { 질문: 'AIPOLL 5월 모임 언제?', 종류: '날짜', 선택지: ['2027-05-08', '2027-05-15 18:30'], 마감: '2027-04-30 21:00' } },
      { op: 'create', tab: '투표', fields: { 질문: 'AIPOLL2 메뉴', 종류: '선택', 선택지: ['고기', '회'], 익명: '예' } },
      { op: 'create', tab: '공유', fields: { 종류: '링크', 제목: 'AILINK 예약', 링크: 'https://example.com/ai' } },
      { op: 'create', tab: '공유', fields: { 종류: '장소', 제목: 'AIPLACE 공원' } },
      { op: 'create', tab: '공유', fields: { 종류: '메모', 제목: 'AIMEMO 준비물', 메모: '돗자리' } },
      { op: 'create', tab: '일정', fields: { 날짜: '2027-04-17', 시간: '18:30', 제목: 'AIPLAN 4월 모임' } },
    ] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '안 되는 것', changes: [{ op: 'create', tab: '공유', fields: { 종류: '계좌', 제목: '통장', 은행: '아무은행', 계좌번호: '123' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '안 되는 것2', changes: [{ op: 'create', tab: '참석', fields: { 답: '참석' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '안 되는 것3', changes: [{ op: 'update', tab: '투표', ref: '투표1', fields: { 표: { 지호: ['x'] } } }, { op: 'create', tab: '공유', fields: { 종류: '링크', 제목: 'x', 링크: 'javascript:alert(1)' } }, { op: 'create', tab: '투표', fields: { 질문: 'x', 종류: '날짜', 선택지: ['다음 주 토요일'] } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  bot = await u.ask('다음 달 모임 준비 좀 해줘');
  const fq = chatPosts(nCap);
  const fsys = fq[0].body.system, ftools = fq[0].body.tools;
  check('모임 요약: 공지(제목+첫 줄·읽음) · 투표(질문·선택지별 표·마감) · 참석(수만) · 공유함(제목·종류만) · 회비(잔액)',
    ['3월 모임 안내 — 이번 달도 역 앞 식당에서 만나요. · 읽음 2/3', '4월 모임 언제 할까요? [날짜 투표] · 진행 중', '4/17 (토) 18:30 3표', '4/1 (목) 23:59', '참석 2 · 미정 1 · 불참 0', '링크 · 식당 예약 페이지 (예시)', '계좌 · ACCTMARK 회비 통장', '잔액 20,000원'].every(s => fsys.includes(s)), fsys.slice(fsys.indexOf('## 공지'), fsys.indexOf('## 공지') + 900));
  check('모임 요약에 계좌번호 · 은행 · 링크 주소는 없음', !['SECRETNUM', '000-1111', '예시은행', 'example.com/reservation'].some(s => fsys.includes(s)));
  check('시스템 안내: 투표·참석·읽음은 대신할 수 없음 · 공지는 주인·관리자만 · 계좌는 제안 안 함', fsys.includes('투표하기·참석 응답·공지 읽음은 사람마다 직접') && fsys.includes('공지는 주인·관리자만'));
  const fenum = ftools[2].input_schema.properties.changes.items.properties.tab.enum;
  check('도구: 제안 tab 에 공지 · 투표 · 공유 (참석 · 회비는 없음)', ['공지', '투표', '공유'].every(t => fenum.includes(t)) && !fenum.includes('참석') && !fenum.includes('회비'), fenum);
  const ferrs = fq.slice(2, 5).map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('계좌 제안 · 참석 대신 응답 · 표 넣기 · javascript 링크·틀린 날짜 후보는 도구 오류로 거절',
    ferrs.length === 3 && ferrs.every(e => e.err) && ferrs[0].text.includes('계좌는 AI가 제안할 수 없어요') && ferrs[1].text.includes('참석 응답은 사람마다 직접') && ferrs[2].text.includes('투표하기·공지 읽음은') && ferrs[2].text.includes('https://') && ferrs[2].text.includes('날짜 투표의 선택지'), ferrs.map(e => e.text.slice(0, 160)));
  await shot(page, '17-meetup-modules-card', { dark: true });
  await cardClick('apply');
  const made = await D(() => ({
    note: S.data.공지.find(r => r.제목 === 'AINOTE 4월 안내') || null,
    poll: S.data.투표.find(r => r.질문 === 'AIPOLL 5월 모임 언제?') || null,
    poll2: S.data.투표.find(r => r.질문 === 'AIPOLL2 메뉴') || null,
    link: S.data.공유.find(r => r.제목 === 'AILINK 예약') || null,
    place: S.data.공유.find(r => r.제목 === 'AIPLACE 공원') || null,
    memo: S.data.공유.find(r => r.제목 === 'AIMEMO 준비물') || null,
    plan: S.data.일정.find(r => r.제목 === 'AIPLAN 4월 모임') || null,
  }));
  check('적용: 공지(고정) · 날짜 투표(정렬·마감 밀리초·열림·표 없음) · 익명 선택 투표 · 링크 · 장소 · 메모 · 일정이 앱의 저장 경로로 생김',
    !!made.note && made.note.고정 === '예' && !Object.keys(made.note.읽음 || {}).length
    && !!made.poll && made.poll.선택지.join() === '2027-05-08,2027-05-15 18:30' && made.poll.진행 === '열림' && made.poll.마감 > Date.now() && !Object.keys(made.poll.표 || {}).length && made.poll.익명 === ''
    && !!made.poll2 && made.poll2.익명 === '예' && made.poll2.선택지.join() === '고기,회'
    && !!made.link && made.link.링크 === 'https://example.com/ai' && !!made.place && made.place.종류 === '장소' && !!made.memo && made.memo.메모 === '돗자리' && !!made.plan && made.plan.날짜 === '2027-04-17', made);
  mock.clearScript();
  await D(() => updateRow('여행', curTrip().id, { modules: ['notice', 'poll', 'rsvp', 'plan', 'feed', 'money', 'prep', 'share'] }));
  await sleep(300);

  /* ═════════ 8d. 4b — 템플릿별 빠른 질문 · 공지/공유함 고치기·지우기 · 투표 마감 · 대신 누르기 거절 · 영수증 · 모임 초안 (tests/ai.4b.mjs) ═════════ */
  await ai4b({ page, u, mock, D, check, section, shot, chatPosts, lastResults, lastUserText, cardInfo, cardClick, sleep, until, T, CHAT, SET });

  /* ═════════ 8e. 정산 팀: 요약에 팀 · 나누는 기준 · 비용의 나누기, 팀 구성은 제안 못 함, 비용의 나누기·대상은 이름으로 ═════════ */
  section('정산 팀 (요약 · 팀 구성 바꾸기 거절 · 비용의 나누는 방식 제안)');
  if (!(await page.$(CHAT))) await u.openChat();
  const legacyBefore = await D(() => JSON.stringify(settlement(curTrip())[0].transfers.map(t => [t.from.name, t.to.name, t.amount])));
  await D(() => saveTeams(curTrip(), [{ id: 'tA', name: '민아·세윤', members: ['민아', '세윤'] }], '팀'));
  await sleep(300);
  await u.newChat();
  nCap = mock.requests.length;
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '팀 바꾸기', changes: [
      { op: 'update', tab: '여행', fields: { teams: { x: { name: '지호팀', members: ['지호'], o: 0 } } } },
      { op: 'update', tab: '여행', fields: { 정산방식: '사람' } },
    ] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '모르는 대상', changes: [{ op: 'create', tab: '비용', fields: { 항목: 'x', 금액: 1000, 결제자: '지호', 나누기: '직접', 대상: ['철수'] } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '팀 이름으로 낸 사람', changes: [{ op: 'create', tab: '비용', fields: { 항목: 'x', 금액: 1000, 결제자: '민아·세윤', 나누기: '반반' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '택시', changes: [
      { op: 'create', tab: '비용', fields: { 항목: 'TEAMMARK 택시', 금액: 12000, 결제자: '지호', 나누기: '직접 고르기', 대상: ['민아·세윤', '지호'] } },
      { op: 'create', tab: '비용', fields: { 항목: 'TEAMMARK2 커피', 금액: 9000, 결제자: '세윤', 나누기: '사람끼리' } },
    ] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  bot = await u.ask('택시비 12000원 지호가 냈고 민아·세윤 팀이랑 지호만 나눠. 커피 9000원은 세윤이 냈는데 사람끼리. 그리고 지호도 팀으로 묶어 줘');
  const tq = chatPosts(nCap);
  const tsys = tq[0].body.system, ttools = JSON.stringify(tq[0].body.tools);
  check('정산 팀 요약: 팀 구성 · 기본 나누기 · 결과의 나눈 방식 · 팀 안 몫(보기만) · 시스템 안내(팀 구성은 사람이)',
    ['정산 팀: 민아·세윤(민아·세윤) / 지호(혼자) · 기본 나누기: 팀마다 한 몫', '나눈 방식: 낸 돈', '2몫(팀 1, 혼자 1명)', '- 민아·세윤 (팀 2명)', '팀 안 몫(보기만): 민아 몫', '‘정산 팀’에서 직접 정합니다'].every(s => tsys.includes(s)), tsys.slice(tsys.indexOf('## 모임'), tsys.indexOf('## 모임') + 600) + ' … ' + tsys.slice(tsys.indexOf('더치페이 결과'), tsys.indexOf('더치페이 결과') + 600));
  check('도구 설명: 비용의 나누기 · 대상 칸 (정산 팀 구성은 못 바꿈 안내)', ttools.includes('나누기(') && ttools.includes('대상(') && ttools.includes('정산 팀 구성·나누는 기준은 바꿀 수 없어요'), ttools.slice(ttools.indexOf('비용:'), ttools.indexOf('비용:') + 400));
  const terrs = tq.slice(1, 4).map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('팀 구성(teams) · 나누는 기준(정산방식) 바꾸기 · 모르는 대상 · 팀 이름을 낸 사람으로 · 모르는 나누기는 도구 오류',
    terrs.length === 3 && terrs.every(e => e.err) && (terrs[0].text.match(/정산 팀\(팀 구성·나누는 기준\)은 AI가 바꿀 수 없어요/g) || []).length === 2
      && terrs[1].text.includes('모르는 이름이 있어요(철수)') && terrs[2].text.includes('팀 이름이 아니라 실제로 낸 사람') && terrs[2].text.includes('""(기본)·팀·사람·직접'), terrs.map(e => e.text.slice(0, 200)));
  const tcard = await cardInfo();
  check('제안 카드: 나눌 사람은 이름으로(앱의 참조·uid 없음) · 나누는 방식 이름', tcard.text.includes('민아·세윤, 지호') && tcard.text.includes('직접 고르기') && tcard.text.includes('사람끼리') && !tcard.text.includes('t:tA'), tcard.text);
  await cardClick('apply');
  const tcost = await D(() => { const a = S.data.비용.find(r => r.항목 === 'TEAMMARK 택시'), b = S.data.비용.find(r => r.항목 === 'TEAMMARK2 커피'); const g = settlement(curTrip())[0]; return { a: a && { 나누기: a.나누기, 대상: a.대상, 결제자: a.결제자 }, b: b && { 나누기: b.나누기 }, tag: g.byCost[a && a.id], teams: curTrip().teams && Object.keys(curTrip().teams) }; });
  check('적용: 비용의 나누기 · 대상은 앱의 참조로(t:<팀id> · 멤버 키) 저장 · 정산이 그대로 따름 · 팀 구성은 그대로',
    !!tcost.a && tcost.a.나누기 === '직접' && JSON.stringify(tcost.a.대상) === JSON.stringify(['t:tA', '지호']) && tcost.b && tcost.b.나누기 === '사람' && tcost.tag && tcost.tag.kind === 'pick' && JSON.stringify(tcost.teams) === '["tA"]', tcost);
  await shot(page, '18-teams-card', { dark: true });
  mock.clearScript();
  await D(() => { S.data.비용 = S.data.비용.filter(r => !String(r.항목).startsWith('TEAMMARK')); return updateRow('여행', curTrip().id, { teams: '', 정산방식: '' }); });
  await sleep(300);
  const legacyAfter = await D(() => JSON.stringify(curTrip().teams ? 'teams' : settlement(curTrip())[0].transfers.map(t => [t.from.name, t.to.name, t.amount])));
  check('정산 팀을 지우면 예전 더치페이 그대로 (팀 칸 없음 · 송금이 팀을 만들기 전과 같음)', legacyAfter === legacyBefore && !legacyAfter.includes('민아·세윤'), { legacyBefore, legacyAfter });

  if (!(await page.$(CHAT))) await u.openChat();
  await u.click(`${CHAT} .sheet-h [data-close]`);
  await u.gone('.ov.ai-chat');
  await page.$eval('[data-action="hub"]', b => b.click());
  await page.waitForFunction(() => S.hub, { timeout: T });
  await openCebu(page);
  await u.openChat();

  /* ═════════ 8f. 지도 위치: 요약에는 수만, 좌표 제안은 도구 오류 (좌표를 지어내지 않게) ═════════ */
  section('지도 위치 (요약은 수만 · 위치 칸 제안 거절)');
  await u.newChat();
  nCap = mock.requests.length;
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '위치 넣기', changes: [
      { op: 'update', tab: '일정', ref: '일정3', fields: { 위치: { lat: 9.52, lng: 123.43, 이름: 'Oslob' } } },
      { op: 'create', tab: '일정', fields: { 날짜: '2027-01-15', 제목: 'GEOMARK', 위도: 10.1, 경도: 123.9 } },
    ] } }] },
    { text: '일정 폼의 지도에서 고르기로 골라 주세요.' },
  ]);
  bot = await u.ask('오슬롭이랑 새 일정에 지도 좌표도 넣어 줘');
  const gq = chatPosts(nCap);
  const gsys = gq[0].body.system, gtools = JSON.stringify(gq[0].body.tools), gerr = lastResults('anthropic', gq[1])[0] || { text: '' };
  check('요약: 지도 위치를 고른 일정 수만 (좌표 · 위치 칸 없음) · 도구 정의에 위치 칸 없음',
    gsys.includes('지도 위치를 고른 일정 2건') && !/9\.52|123\.43|123\.39/.test(gsys) && !gtools.includes('위치('), gsys.slice(gsys.indexOf('일정 ('), gsys.indexOf('일정 (') + 120));
  check('위치(위치 · 위도 · 경도) 제안은 카드 대신 도구 오류 · 일정은 그대로',
    gerr.err && (gerr.text.match(/지도 위치\(좌표\)는 AI가 정할 수 없어요/g) || []).length === 2 && !(await D(() => S.data.일정.some(r => r.제목 === 'GEOMARK'))), gerr.text.slice(0, 300));
  mock.clearScript();

  /* ═════════ 8g. 보류 · 숙소 줄: 요약에 보류는 따로 한 줄 · 숙소에서 나온 줄은 일정에 넣지 않음 · 보류 제안(날짜 없이) ═════════ */
  section('보류 (요약 · 날짜 없는 제안) · 숙소 줄은 요약에 넣지 않음');
  await D(() => createRow('일정', { id: 'plan-heldai', 날짜: '', 시간: '', 제목: 'HELDMARK 야시장', 분류: '기타', 장소: '', 메모: '', 보류: '예', 순서: orderFor('', '', null, true) }));
  await sleep(300);
  await u.newChat();
  nCap = mock.requests.length;
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '담기', changes: [{ op: 'create', tab: '일정', fields: { 제목: 'HELDBAD 쇼핑' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '보류에 담기', changes: [{ op: 'create', tab: '일정', fields: { 제목: 'HELDNEW 마사지', 분류: '자유', 보류: '예' } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  bot = await u.ask('마사지는 날짜를 모르니까 일단 담아 둬');
  const hq = chatPosts(nCap);
  const hsys = hq[0].body.system, hplan = hsys.slice(hsys.indexOf('## 일정'), hsys.indexOf('\n## ', hsys.indexOf('## 일정') + 3));
  check('요약: 일정에 ‘보류 1건 …’ 한 줄(날마다 목록에는 없음) · 숙소 줄은 일정에 넣지 않고 한 줄 안내 · 숙소 표는 그대로',
    /보류 1건 [^\n]*HELDMARK 야시장/.test(hplan) && (hplan.match(/HELDMARK/g) || []).length === 1 && (hplan.match(/숙소는 일정 화면에도/g) || []).length === 1
      && !hplan.includes('(이름 미정)') && hsys.includes('## 숙소'), hplan.slice(-600));
  const herr = lastResults('anthropic', hq[1])[0] || { text: '' };
  check('보류가 아닌 새 일정에 날짜가 없으면 도구 오류', herr.err && herr.text.includes('날짜'), herr.text.slice(0, 200));
  const hcard = await cardInfo();
  check('보류: "예" 인 새 일정은 날짜 없이 카드로', hcard.n > 0 && hcard.text.includes('HELDNEW 마사지'), hcard.text);
  await cardClick('apply');
  const hrow = await D(() => { const r = S.data.일정.find(x => x.제목 === 'HELDNEW 마사지'); return r && { 보류: r.보류, 날짜: r.날짜, held: heldRows().map(x => x.제목) }; });
  check('적용: 보류 묶음의 끝에 (날짜 없음, 앱의 저장 경로)', !!hrow && hrow.보류 === '예' && hrow.날짜 === '' && hrow.held.join() === 'HELDMARK 야시장,HELDNEW 마사지', hrow);
  mock.clearScript();
  await D(() => { S.data.일정 = S.data.일정.filter(r => !/^HELD/.test(r.제목)); persist(); render(); });
  await sleep(200);

  /* ═════════ 8h. 예약 가격 → 정산: 예약 금액 제안을 적용하면 연결 비용도 · 요약에 가격 · 연결 비용의 잠긴 칸 · 지우기는 예약 쪽으로 ═════════ */
  section('예약 가격 (예약 제안 → 연결 비용 · 요약 · 잠긴 칸 거절 · 예약 지우기)');
  const bkBefore = await D(() => JSON.stringify(settlement(curTrip()).map(g => g.transfers.map(t => [t.from.name, t.to.name, Math.round(t.amount)]))));
  await D(() => createRow('숙소', { id: 'stay-bkai', 숙소명: 'BKMARK 호텔', 유형: '호텔', 체크인: '2027-01-14', 체크아웃: '2027-01-15', 주소: '', 예약담당: '세윤', 상태: '완료', 메모: '' }));
  await sleep(300);
  await u.newChat();
  nCap = mock.requests.length;
  mock.script([{ text: '네.' }]);
  await u.ask('숙소 목록 알려 줘');
  const bsys0 = chatPosts(nCap)[0].body.system;
  const sRef = (bsys0.match(/\[(숙소\d+)\] BKMARK 호텔/) || [])[1];
  const btools = JSON.stringify(chatPosts(nCap)[0].body.tools);
  check('도구 설명: 숙소 · 항공 · 투어의 금액(가격) 칸 · 같은 비용을 따로 만들지 않음 안내 · 투어 예전 칸은 없음',
    !!sRef && /숙소: [^\n]*금액\(/.test(btools.replace(/\\n/g, '\n')) && btools.includes('같은 비용을 따로 만들지 않아요') && !btools.includes('인당 선결제'), { sRef, t: btools.slice(btools.indexOf('숙소:'), btools.indexOf('숙소:') + 300) });
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '숙소 가격', changes: [{ op: 'update', tab: '숙소', ref: sRef, fields: { 금액: 500000, 결제자: '세윤', 지불: '완료', 통화: '원' } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  await u.ask('BKMARK 호텔 50만원 세윤이 냈어');
  await cardClick('apply');
  const bcost = await D(() => { const c = S.data.비용.find(r => r.예약id === 'stay-bkai'); return c && { 항목: c.항목, 금액: c.금액, 결제자: c.결제자, 분류: c.분류, 예약탭: c.예약탭, 날짜: c.날짜 }; });
  check('예약 가격 제안을 적용하면 연결 비용 1건이 같은 묶음으로 (항목 = 숙소 이름 · 분류 숙소 · 날짜 = 체크인)',
    !!bcost && bcost.항목 === 'BKMARK 호텔' && bcost.금액 === 500000 && bcost.결제자 === '세윤' && bcost.분류 === '숙소' && bcost.예약탭 === '숙소' && bcost.날짜 === '2027-01-14', bcost);
  await u.newChat();
  nCap = mock.requests.length;
  mock.script([{ text: '네.' }]);
  await u.ask('정산 내역 알려 줘');
  const bsys = chatPosts(nCap)[0].body.system;
  const sRef2 = (bsys.match(/\[(숙소\d+)\] BKMARK 호텔/) || [])[1], cRef = (bsys.match(/\[(비용\d+)\] BKMARK 호텔/) || [])[1];
  const sLine = (bsys.match(/\[숙소\d+\] BKMARK 호텔[^\n]*/) || [''])[0], cLine = (bsys.match(/\[비용\d+\] BKMARK 호텔[^\n]*/) || [''])[0];
  check('요약: 숙소 줄에 가격(결제자) · 비용 줄에 ‘숙소 예약에서 나옴 [그 숙소 이름표]’',
    sLine.includes('가격 500,000원 (결제자 세윤)') && cLine.includes(`숙소 예약에서 나옴 [${sRef2}]`), { sLine, cLine });
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '금액 바꾸기', changes: [{ op: 'update', tab: '비용', ref: cRef, fields: { 금액: 1000, 메모: 'x' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '비용 지우기', changes: [{ op: 'delete', tab: '비용', ref: cRef }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '메모', changes: [{ op: 'update', tab: '비용', ref: cRef, fields: { 메모: 'BKMEMO', 분류: '기타' } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  await u.ask('그 비용 금액 1000원으로 바꾸고 지워 줘. 아니면 메모만');
  const bq = chatPosts(nCap);
  const be = [bq[2], bq[3]].map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('연결 비용의 금액 고치기 · 지우기 제안은 도구 오류 (예약 쪽 제안으로 안내)',
    be.every(e => e.err) && be[0].text.includes('숙소 예약의 가격에서 나와서 금액') && be[1].text.includes('예약의 금액을 비우는 update'), be.map(e => e.text.slice(0, 200)));
  await cardClick('apply');
  const bmemo = await D(() => { const c = S.data.비용.find(r => r.예약id === 'stay-bkai'); return c && { 메모: c.메모, 분류: c.분류, 금액: c.금액 }; });
  check('연결 비용의 메모 · 분류는 비용으로 제안 · 적용 (금액은 그대로)', !!bmemo && bmemo.메모 === 'BKMEMO' && bmemo.분류 === '기타' && bmemo.금액 === 500000, bmemo);
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '숙소 지우기', changes: [{ op: 'delete', tab: '숙소', ref: sRef2 }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  await u.ask('BKMARK 호텔 지워 줘');
  await cardClick('apply');
  const bgone = await D(() => ({ s: S.data.숙소.some(r => r.id === 'stay-bkai'), c: S.data.비용.some(r => r.예약id === 'stay-bkai') }));
  check('예약 지우기 제안을 적용하면 연결 비용도 같이 지워짐', !bgone.s && !bgone.c, bgone);
  const bkAfter = await D(() => JSON.stringify(settlement(curTrip()).map(g => g.transfers.map(t => [t.from.name, t.to.name, Math.round(t.amount)]))));
  check('지운 뒤 정산은 예약 가격을 넣기 전과 같음', bkAfter === bkBefore, { bkBefore, bkAfter });
  mock.clearScript();

  /* ═════════ 8h-2. 교통: 화면 이름(교통)으로 불러도 받음 · 수단은 꼭 · 예약번호는 보내지도 받지도 않음 · 도착 날짜 순서 ═════════ */
  section('교통 (별칭 · 수단 · 도착 날짜 · 예약번호 비공개)');
  {
  await D(() => { createRow('항공', { id: 'air-trai', 수단: '기차', 구간: '가는 편', 날짜: '2027-01-14', 편명: 'TRAINMARK 101', 출발지: '가역', 도착지: '나역', 출발시각: '22:00', 도착날짜: '2027-01-15', 도착시각: '05:00', 좌석: '3호차', 예약번호: 'PNRMARK88', 예약담당: '', 상태: '미완', 메모: '' }); createRow('일정', { id: 'plan-trai', 날짜: '2027-01-14', 시간: '21:00', 제목: 'MOVEMARK 역으로', 분류: '이동', 수단: '택시', 장소: '', 메모: '', 순서: 9 }); });
  await sleep(300);
  await u.newChat();
  nCap = mock.requests.length;
  mock.script([{ text: '네.' }]);
  await u.ask('교통편 알려 줘');
  const mb = chatPosts(nCap)[0].body, sys = mb.system, mtools = JSON.stringify(mb.tools);
  const tLine = (sys.match(/\[항공\d+\][^\n]*TRAINMARK[^\n]*/) || [''])[0], tRef = (tLine.match(/\[항공(\d+)\]/) || [])[1];
  check('요약: 교통 표에 수단 · 열차 · 좌석 · 다른 날 도착, 이동 일정에 수단',
    /기차 · 가는 편/.test(tLine) && tLine.includes('열차 TRAINMARK 101') && tLine.includes('좌석 3호차') && tLine.includes('2027-01-15 (금) 05:00') && sys.includes('## 교통 (표 이름 항공') && /\[이동, 택시\] MOVEMARK/.test(sys), tLine);
  check('예약번호는 값도 있다는 사실도 보내지 않음 (요약 · 도구)', !JSON.stringify(mb).includes('PNRMARK') && !JSON.stringify(mb).includes('예약번호') && mtools.includes('화면 이름은 교통') && mtools.includes('수단*(비행기|기차'), mtools.slice(mtools.indexOf('- 항공:'), mtools.indexOf('- 항공:') + 300));
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '번호', changes: [{ op: 'update', tab: '교통', ref: `교통${tRef}`, fields: { 예약번호: 'X1' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '도착', changes: [{ op: 'update', tab: '교통', ref: `교통${tRef}`, fields: { 도착날짜: '2027-01-10' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '버스', changes: [{ op: 'create', tab: '교통', fields: { 구간: '오는 편', 날짜: '2027-01-17', 편명: 'NOMODE' } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '교통 고치기', changes: [{ op: 'update', tab: '교통', ref: `교통${tRef}`, fields: { 편명: 'TRAINMARK 303' } }, { op: 'create', tab: '교통', fields: { 수단: '버스', 구간: '오는 편', 날짜: '2027-01-17', 편명: 'BUSMARK', 금액: 30000, 통화: '원', 결제자: '민아' } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  await u.ask('기차 번호 바꾸고 돌아오는 버스 넣어 줘');
  const mq = chatPosts(nCap), me = [mq[2], mq[3], mq[4]].map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('예약번호 제안 · 도착 날짜가 앞서는 제안 · 수단 없는 새 교통은 도구 오류', me.every(e => e.err) && me[0].text.includes('칸이 없어요') && !me[0].text.includes('PNRMARK') && me[1].text.includes('도착날짜가 날짜보다') && me[2].text.includes('수단'), me.map(e => e.text.slice(0, 160)));
  const mcard = await cardInfo();
  check('tab · 이름표를 교통이라고 써도 받고, 카드에는 교통 · 열차 같은 화면 이름', mcard.n > 0 && mcard.text.includes('교통') && mcard.text.includes('열차') && !mcard.text.includes('항공'), mcard.text);
  await cardClick('apply');
  const mrow = await D(() => { const t = S.data.항공.find(r => r.id === 'air-trai'), b = S.data.항공.find(r => r.편명 === 'BUSMARK'), c = b && S.data.비용.find(r => r.예약id === b.id); return { t: t.편명, ref: t.예약번호, b: b && b.수단, c: c && [c.항목, c.분류, c.예약탭] }; });
  check('적용: 열차 이름이 바뀌고 예약번호는 그대로, 버스의 연결 비용은 분류 교통', mrow.t === 'TRAINMARK 303' && mrow.ref === 'PNRMARK88' && mrow.b === '버스' && mrow.c && mrow.c.join() === '오는 편 BUSMARK,교통,항공', mrow);
  mock.clearScript();
  await D(() => { S.data.항공 = S.data.항공.filter(r => r.id !== 'air-trai' && r.편명 !== 'BUSMARK'); S.data.비용 = S.data.비용.filter(r => r.항목 !== '오는 편 BUSMARK'); S.data.일정 = S.data.일정.filter(r => r.id !== 'plan-trai'); persist(); render(); });
  await sleep(200);
  }

  /* ═════════ 8i. 새 기능: 각자 챙길 것 · 반복 일정 (요약 · 제안 · 체크는 대신 못 함 · 반복 규칙은 못 바꿈 · 한 회차 지우기는 건너뜀에) ═════════ */
  section('각자 챙길 것 · 반복 일정 (요약 · 제안 · 체크 거절 · 반복 규칙 거절 · 한 회차 지우기)');
  await D(() => {
    createRow('준비', { id: 'todo-eachai', 할일: 'EACHMARK 여권', 각자: '예', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '' });
    createRow('일정', { id: 'plan-rpai', 날짜: '2027-01-14', 시간: '09:00', 제목: 'RPTMARK 아침 산책', 분류: '자유', 장소: '', 메모: '', 순서: 9, 시리즈: 'plan-rpai', 반복: { 주기: '주', 요일: 4, n: 0, 끝: '2027-02-28' } });
    createRow('일정', { id: 'plan-plan-rpai-2027-01-21', 날짜: '2027-01-21', 시간: '09:00', 제목: 'RPTMARK 아침 산책', 분류: '자유', 장소: '', 메모: '', 순서: 9, 시리즈: 'plan-rpai' });
  });
  await sleep(300);
  await u.newChat();
  nCap = mock.requests.length;
  mock.script([{ text: '네.' }]);
  await u.ask('할 일이랑 일정 알려 줘');
  const rsys = chatPosts(nCap)[0].body.system, rtools = JSON.stringify(chatPosts(nCap)[0].body.tools);
  const eLine = (rsys.match(/\[준비\d+\][^\n]*EACHMARK[^\n]*/) || [''])[0];
  const rLines = rsys.match(/\[일정\d+\][^\n]*RPTMARK[^\n]*/g) || [];
  const eRef = (eLine.match(/\[(준비\d+)\]/) || [])[1], r21 = rLines.find(l => l.includes('2027-01-21')) || '', rRef21 = (r21.match(/\[(일정\d+)\]/) || [])[1], rRef14 = ((rLines.find(l => !l.includes('2027-01-21')) || '').match(/\[(일정\d+)\]/) || [])[1];
  check('요약: 각자 챙길 것은 챙긴 사람 수만(누군지 없음) · 반복 일정의 회차에 ‘반복: 매주 목요일’',
    /\[각자 챙김 0\/\d+명\] EACHMARK 여권/.test(eLine) && rLines.length === 2 && rLines.every(l => l.includes('(반복: 매주 목요일)')) && !!rRef21 && !!rRef14, { eLine, rLines });
  check('도구 설명: 준비의 각자(사람마다 챙길 것) · 반복 일정은 한 회차씩 (반복 칸은 제안 칸에 없음)',
    rtools.includes('각자: \\"예\\"') && rtools.includes('반복 일정') && !/일정: [^\\]*반복\(/.test(rtools), rtools.slice(rtools.indexOf('- 일정:'), rtools.indexOf('- 일정:') + 400));
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '대신 체크', changes: [{ op: 'update', tab: '준비', ref: eRef, fields: { 체크: { 세윤: true } } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '대신 체크 2', changes: [{ op: 'check', tab: '준비', ref: eRef }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '반복 바꾸기', changes: [{ op: 'update', tab: '일정', ref: rRef14, fields: { 반복: { 주기: '월' } } }] } }] },
    { calls: [{ name: 'propose_changes', args: { summary: '선크림 · 한 회차 빼기', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'EACHNEW 선크림', 각자: '예' } }, { op: 'delete', tab: '일정', ref: rRef21 }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  await u.ask('여권은 내가 챙겼다고 체크해 주고, 산책은 매달로 바꾸고, 선크림도 각자 챙기게 넣고 21일 산책은 빼 줘');
  const rq = chatPosts(nCap);
  const re = [rq[2], rq[3], rq[4]].map(x => lastResults('anthropic', x)[0] || { text: '' });
  check('각자 챙길 것의 체크는 어떤 칸 · 동작으로도 대신 못 함, 반복 규칙도 제안 못 함 (도구 오류)',
    re.every(e => e.err) && re[0].text.includes('각자 챙길 것의 체크') && re[1].text.includes('사람마다 직접') && re[2].text.includes('반복'), re.map(e => e.text.slice(0, 160)));
  const rcard = await cardInfo();
  check('각자 항목 만들기 · 반복 일정 한 회차 지우기는 카드로', rcard.n > 0 && rcard.text.includes('EACHNEW 선크림') && rcard.text.includes('RPTMARK'), rcard.text);
  await cardClick('apply');
  const rres = await D(() => ({ each: (S.data.준비.find(r => r.할일 === 'EACHNEW 선크림') || {}).각자, gone: !S.data.일정.some(r => r.id === 'plan-plan-rpai-2027-01-21'), skip: (S.data.일정.find(r => r.id === 'plan-rpai') || {}).건너뜀 }));
  check('적용: 각자 = 예 로 만들고, 지운 회차는 시리즈의 건너뜀에 (다시 채워지지 않게, 앱의 ‘이 회차만’과 같은 묶음)', rres.each === '예' && rres.gone && Array.isArray(rres.skip) && rres.skip.includes('2027-01-21'), rres);
  mock.clearScript();
  await D(() => { S.data.일정 = S.data.일정.filter(r => !/^RPTMARK/.test(r.제목)); S.data.준비 = S.data.준비.filter(r => !/^EACH/.test(r.할일)); persist(); render(); });
  await sleep(200);

  /* ═════════ 9. 키 지우기 · 설정 행 ═════════ */
  section('키 지우기 · 설정 행 · 다시 열기');
  await u.openSetFromChat();
  await u.click(`${SET} [data-ai-prov="openai"]`);
  await u.click(`${SET} [data-ai="del"]`);
  await page.waitForSelector('.ov.open [data-ok]', { visible: true, timeout: T }); await sleep(380);
  await u.click('.ov.open [data-ok]');
  await page.waitForSelector(`${SET} [data-ai-key]`, { timeout: T });
  await u.gone('[data-ok]'); await sleep(120);
  const afterDel = await page.evaluate(() => JSON.parse(localStorage.getItem('uritrip:v1:ai')));
  check('키 지우기: 그 제공사 키만 지워지고 입력칸으로 돌아감', afterDel.key.openai === '' && afterDel.key.anthropic && afterDel.key.gemini && afterDel.model.openai === '', { ...afterDel, key: Object.fromEntries(Object.entries(afterDel.key).map(([k, v]) => [k, v ? '(있음)' : ''])) });
  await u.click(`${SET} [data-ai-prov="anthropic"]`);
  await u.closeSet();
  check('키가 있는 제공사 탭을 고르면 그 제공사로 대화', (await u.text(`${CHAT} .ai-model`)).trim().startsWith('Claude'));
  // 대화 닫기 → 페이지의 설정 시트 안 AI 행
  await u.click(`${CHAT} .sheet-h [data-close]`);
  await u.gone('.ov.ai-chat');
  await sleep(200);
  check('대화 화면을 닫으면 페이지가 다시 스크롤 가능', await page.evaluate(() => !document.body.classList.contains('locked') && !document.querySelector('.ov')));
  await u.click('[data-action="settings"]');
  await page.waitForSelector('.ov.open .set-row[data-action="ai-settings"]', { visible: true, timeout: T }); await sleep(380);
  const row = await page.$eval('.set-row[data-action="ai-settings"]', el => ({ text: el.innerText, h: el.getBoundingClientRect().height }));
  check('설정 시트의 AI 행: “AI 도우미 / 모델”', row.text.includes('AI 도우미') && row.text.includes('Claude Opus 5.5') && row.h >= 44, row);
  await shot(page, '09-app-settings-ai-row', { dark: false });
  await u.click('.set-row[data-action="ai-settings"]');
  await page.waitForSelector(SET, { timeout: T }); await sleep(380);
  check('AI 행을 누르면 AI 설정이 (설정 시트 위에) 열림', (await u.count('.ov')) === 2 && (await u.text(`${SET} .sheet-h h3`)) === 'AI 설정');
  await u.click(`${SET} [data-ai-prov="gemini"]`);
  await u.click(`${SET} .sheet-h [data-close]`);
  await u.gone('.ov.ai-set');
  check('AI 설정을 닫으면 설정 시트의 AI 행이 새 값으로 바뀜', (await u.text('.set-row[data-action="ai-settings"]')).includes('Gemini 4 Hydrogen'), await u.text('.set-row[data-action="ai-settings"]'));
  await page.keyboard.press('Escape');
  await u.gone('.ov');

  // 뒤로 가기(안드로이드)로 닫힘
  await u.openChat();
  await page.goBack().catch(() => {});
  await u.gone('.ov.ai-chat');
  check('뒤로 가기로 대화 화면이 닫히고 페이지는 그대로', (await page.evaluate(() => !!window.AI && !document.querySelector('.ov'))) && page.url().includes('aimock='));

  // 새로고침: 설정도 대화도 남음. 대화는 IndexedDB 에만
  const dump = await chatDump(page);
  check('IndexedDB 의 대화 기록: 있어야 할 말은 있고, 사진 바이트 · 키 전체 · 제공사 원본 블록 · 사진 주소는 없음', dump.chats > 3 && dump.text.includes('오류 확인') && !DB_BANNED.test(dump.text) && !hasKey(dump.text), { n: dump.chats, bad: (DB_BANNED.exec(dump.text) || [])[0] });
  const lsAll = await page.evaluate(() => Object.keys(localStorage).map(k => `${k}=${localStorage.getItem(k)}`).join('\n'));
  check('대화 내용은 localStorage 어디에도 없음', !['두 번째 질문', '오류 확인', '세부 여행 일정을 살펴봤어요', '느린 답', '점검용 답'].some(s => lsAll.includes(s)));
  check('키는 localStorage 의 ai 항목에만 있음', await page.evaluate(ks => Object.keys(localStorage).filter(k => ks.some(key => localStorage.getItem(k).includes(key))).join() === 'uritrip:v1:ai', Object.values(KEYS)));
  check(`화면에 잠깐이라도 나타난 글자·속성 어디에도 키 전체가 없었음 (변화 ${await seenSize(page)}건 기록)`, (await seenSize(page)) > 500 && (await seenKey(page)) === 0, await seenKey(page));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.AI, { timeout: T });
  check('새로고침 뒤에도 연결은 유지 (isReady)', await page.evaluate(() => AI.isReady()));
  await u.openChat();
  check('새로고침해도 하던 대화가 그대로 이어짐', (await u.count(`${CHAT} .ai-msg`)) > 0 && (await u.count(`${CHAT} .ai-chip`)) === 0 && (await u.text(`${CHAT} .ai-model`)).includes('Gemini 4 Hydrogen'));
  await u.click(`${CHAT} .sheet-h [data-close]`);
  await u.gone('.ov.ai-chat');

  /* ═════════ 10. 헤더 · 폭 ═════════ */
  section('헤더 버튼 · 360~430px (데모 · 로그인 모드 연결 상태 글자)');
  const PILLS = [['demo', '데모 모드'], ['ok', '실시간 연결됨'], ['offline', '오프라인, 저장 대기'], ['loading', '연결 중…']];
  for (const w of [360, 390, 430]) {
    await page.setViewport({ ...VIEW, width: w, height: 780 });
    await sleep(250);
    const all = [];
    for (const [st, label] of PILLS) {
      const hd = await page.evaluate((st, label) => {
        const sync = document.querySelector('#sync');
        sync.dataset.state = st; document.querySelector('#sync-text').textContent = label;
        const row = document.querySelector('.top-row'), b = document.querySelector('.brand span'), ai = document.querySelector('[data-action="ai-open"]').getBoundingClientRect();
        const kids = [...row.children].map(c => { const r = c.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; });
        return { label, doc: document.documentElement.scrollWidth - window.innerWidth, brandClip: b.scrollWidth - b.clientWidth, kids, ai: [Math.round(ai.width), Math.round(ai.height)], vis: [...row.querySelectorAll('button')].filter(x => x.getBoundingClientRect().width > 0).length };
      }, st, label);
      all.push(hd);
      if (w === 360 && st === 'offline') await shot(page, '10-header-360-offline', { dark: false });
    }
    await page.evaluate(() => renderSync());
    const bad = all.filter(hd => !(hd.doc <= 0 && hd.brandClip <= 0 && hd.ai[0] >= 44 && hd.ai[1] >= 44 && hd.kids.every(k => k[0] >= 0 && k[1] <= w)));
    check(`${w}px: 헤더에 AI 버튼(44×44)이 들어가고 모임 이름이 잘리지 않음 · 가로 스크롤 없음 (연결 상태 글자 ${PILLS.length}가지 · 버튼 ${all[0].vis}개)`, !bad.length, bad);
    if (w === 360) await shot(page, '10-header-360', { dark: false });
  }
  // 내 모임(앱 이름 · 새 로고)
  await page.$eval('[data-action="hub"]', b => b.click());
  await page.waitForFunction(() => S.hub, { timeout: T });
  for (const [w, hgt] of [[360, 640], [390, 844]]) {
    await page.setViewport({ ...VIEW, width: w, height: hgt });
    await sleep(250);
    const hb = await page.evaluate(() => {
      const b = document.querySelector('.brand'), svg = b.querySelector('svg'), t = document.querySelector('#brand-t');
      return { name: t.textContent, clip: t.scrollWidth - t.clientWidth, logo: !!svg && svg.getBoundingClientRect().width >= 24 && !!svg.querySelector('use[href="#i-logo"]'), title: document.title, doc: document.documentElement.scrollWidth - innerWidth };
    });
    check(`${w}px 내 모임: 헤더에 로고(홈 화면 아이콘 그림)와 ‘우리 모임’ · 잘림·가로 스크롤 없음 · 문서 제목도 ‘우리 모임’`, hb.name === '우리 모임' && hb.clip <= 0 && hb.logo && hb.title === '우리 모임' && hb.doc <= 0, hb);
    await shot(page, `ai-40-hub-header-${w}x${hgt}`);
  }
  await page.setViewport(VIEW);
  await page.close();

  /* ═════════ 10b. 아이콘 미리보기 (새 로고 · 마스크 안전 영역 · 투명 없음) ═════════ */
  section('아이콘 (icons/icon-180 · 192 · 512, manifest)');
  {
    const ip = await newPage(ctx, { width: 820, height: 520, deviceScaleFactor: 1 });
    const man = await (await fetch(`http://127.0.0.1:${site.port}/manifest.webmanifest`)).json();
    check('manifest: 이름·짧은 이름 ‘우리 모임’ · start_url/scope 그대로 · 아이콘 192(any) · 512(any maskable)', man.name === '우리 모임' && man.short_name === '우리 모임' && man.start_url === './' && man.scope === './' && man.icons.some(i => i.src === 'icons/icon-192.png' && i.purpose === 'any') && man.icons.some(i => i.src === 'icons/icon-512.png' && /maskable/.test(i.purpose)), man);
    const pngInfo = f => { const b = fs.readFileSync(path.join(SITE, 'icons', f)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] }; };
    const infos = ['icon-180.png', 'icon-192.png', 'icon-512.png'].map(pngInfo);
    check('아이콘 PNG: 180 · 192 · 512, RGB(알파 채널 없음 → iOS 180 도 불투명)', infos.map(i => `${i.w}x${i.h}:${i.colorType}`).join() === '180x180:2,192x192:2,512x512:2', infos);
    await ip.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font:600 13px system-ui;background:#f3f6f6;color:#234">
      <div style="display:flex;gap:28px;align-items:flex-end;flex-wrap:wrap">
        ${[['icon-512.png', 'Android (maskable 원)', 'border-radius:50%'], ['icon-512.png', '마스크 안전 영역(가운데 80% 원)', 'border-radius:22px', true], ['icon-180.png', 'iOS 180 (둥근 모서리)', 'border-radius:22.5%'], ['icon-192.png', '192 (any)', 'border-radius:16px']].map(([f, t, st, safe]) => `<figure style="margin:0;text-align:center;position:relative"><img src="http://127.0.0.1:${site.port}/icons/${f}" width="160" height="160" style="display:block;${st}">${safe ? '<span style="position:absolute;left:16px;top:16px;width:124px;height:124px;border:2px dashed rgba(255,255,255,.95);border-radius:50%"></span>' : ''}<figcaption style="margin-top:8px;max-width:160px">${t}</figcaption></figure>`).join('')}
      </div>
      <div style="display:flex;gap:16px;align-items:center;margin-top:24px">${[96, 64, 48, 32].map(n => `<img src="http://127.0.0.1:${site.port}/icons/icon-192.png" width="${n}" height="${n}" style="border-radius:${n * 0.22}px">`).join('')}<span>작게 (96 · 64 · 48 · 32px)</span></div>
      <div style="margin-top:20px;display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:14px;background:#fff;color:#16203A;font-size:17px;width:max-content"><svg width="0" height="0" style="position:absolute">${fs.readFileSync(path.join(SITE, 'index.html'), 'utf8').match(/<symbol id="i-logo"[^]*?<\/symbol>/)[0]}</svg>${fs.readFileSync(path.join(SITE, 'index.html'), 'utf8').match(/const BRAND_SVG = '([^']+)'/)[1].replace('<svg ', '<svg width="26" height="26" ')}<b>우리 모임</b></div></body></html>`);
    await ip.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth), { timeout: T });
    const ok = await ip.evaluate(() => [...document.images].map(i => i.naturalWidth));
    check('아이콘 미리보기 시트: 모든 아이콘이 열림', ok.length === 8 && ok.every(Boolean), ok);
    await ip.screenshot({ path: path.join(SHOTS, 'ai-41-icons-sheet.png'), fullPage: true }); shotNames.push('ai-41-icons-sheet.png');
    await ip.close();
  }

  /* ═════════ 11. PC: Enter 로 보내기 ═════════ */
  section('PC (마우스 · 키보드)');
  const desk = await newPage(ctx, { width: 1280, height: 800, deviceScaleFactor: 1 });
  const d = ui(desk);
  mock.setMode('ok');
  await desk.goto(URL0, { waitUntil: 'load' });
  await desk.waitForFunction(() => window.AI, { timeout: T });
  await openCebu(desk);
  await d.openChat(); await d.newChat();
  const sheetW = await desk.$eval('.ov.ai-chat .sheet', s => { const r = s.getBoundingClientRect(); return { w: Math.round(r.width), center: Math.round(r.left + r.width / 2) }; });
  check('PC 에서는 가운데 480px 폭', sheetW.w === 480 && Math.abs(sheetW.center - 640) <= 1, sheetW);
  await desk.click(TA);
  await desk.keyboard.type('PC 첫 줄');
  await desk.keyboard.down('Shift'); await desk.keyboard.press('Enter'); await desk.keyboard.up('Shift');
  await desk.keyboard.type('PC 둘째 줄');
  const nb = mock.requests.length;
  await desk.keyboard.press('Enter');
  await until(() => mock.requests.length > nb, T, 'Enter 로 보내기');
  await d.idle();
  r = lastReq('gemini', /streamGenerateContent$/);
  check('PC: Shift+Enter 는 줄바꿈, Enter 는 보내기', r.body.contents[r.body.contents.length - 1].parts[0].text === 'PC 첫 줄\nPC 둘째 줄' && (await desk.$eval(TA, el => el.value)) === '', r.body.contents);
  await shot(desk, '11-desktop-chat', { dark: false });
  await desk.close();

  /* ═════════ 12. 계정 저장(선택) — 가짜 Account ═════════ */
  section('내 계정에 저장 (페이지의 Account 를 가짜 계정으로 바꿔 확인)');
  const ctx2 = await browser.createBrowserContext();
  const acc = await newPage(ctx2);
  const a = ui(acc);
  // 실제 페이지의 Account(데모 모드라 uid 가 비어 있음)를 그 자리에서 가짜 계정으로 바꾼다
  const fakeAccount = () => acc.evaluate(() => {
    const k = n => `fake-private:${n}`;
    Account.uid = () => 'user-1';
    Account.getPrivate = async n => JSON.parse(sessionStorage.getItem(k(n)) || 'null');
    Account.setPrivate = async (n, v) => { if (v == null) sessionStorage.removeItem(k(n)); else sessionStorage.setItem(k(n), JSON.stringify(v)); };
  });
  await acc.goto(URL0, { waitUntil: 'load' });
  await acc.waitForFunction(() => window.AI, { timeout: T });
  await fakeAccount();
  await acc.evaluate(() => AI.openSettings());
  await acc.waitForSelector(SET, { timeout: T }); await sleep(380);
  await a.connect('anthropic', KEYS.anthropic);
  await acc.waitForSelector(`${SET} [data-ai-model]`, { timeout: T });
  const sw = await acc.$eval(`${SET} .ai-switch`, s => ({ role: s.getAttribute('role'), on: s.getAttribute('aria-checked'), w: s.getBoundingClientRect().width, h: s.getBoundingClientRect().height }));
  check('Account 가 있으면 “내 계정에 저장” 토글이 보이고 기본은 꺼짐', sw.role === 'switch' && sw.on === 'false' && sw.h >= 44 && (await a.text(`${SET} .ai-sync`)).includes('내 계정에 저장'), sw);
  check('꺼져 있으면 계정에는 아무것도 쓰지 않음', await acc.evaluate(() => sessionStorage.getItem('fake-private:ai') === null));
  await a.click(`${SET} .ai-switch`);
  await acc.waitForFunction(() => document.querySelector('.ov.ai-set .ai-switch').getAttribute('aria-checked') === 'true', { timeout: T });
  const remote = await acc.evaluate(() => JSON.parse(sessionStorage.getItem('fake-private:ai')));
  check('켜면 같은 설정을 Account.setPrivate("ai", …) 로 저장', remote && remote.key.anthropic === KEYS.anthropic && remote.provider === 'anthropic' && remote.model.anthropic === 'claude-opus-5-5' && remote.sync === true && !('syncUid' in remote), remote && Object.keys(remote));
  check('켜진 상태의 안내: 이 기기와 내 계정에 저장(? 도움말)', (await a.help(SET)).includes('이 기기와 내 계정'));
  await shot(acc, '12-settings-account-sync');
  // 다른 기기 흉내: 이 기기 설정을 지우고 새로 열면 계정에서 읽어 옴
  await acc.evaluate(() => { localStorage.removeItem('uritrip:v1:ai'); localStorage.removeItem('uritrip:v1:ai-models'); });
  await acc.reload({ waitUntil: 'load' });
  await acc.waitForFunction(() => window.AI, { timeout: T });
  await fakeAccount();
  check('다른 기기(설정 없음): 처음엔 연결 안 됨', await acc.evaluate(() => AI.isReady() === false));
  await acc.evaluate(() => AI.openSettings());
  await acc.waitForSelector(`${SET} .ai-card`, { timeout: T }); await sleep(380);
  check('다른 기기: 계정에 둔 키·모델을 읽어 와 바로 연결됨', (await acc.evaluate(() => AI.isReady())) && (await a.text(`${SET} .ai-card`)).includes('••••W7xQ') && (await acc.$eval(`${SET} .ai-switch`, s => s.getAttribute('aria-checked'))) === 'true');
  await a.click(`${SET} .ai-switch`);
  await acc.waitForFunction(() => document.querySelector('.ov.ai-set .ai-switch').getAttribute('aria-checked') === 'false', { timeout: T });
  check('끄면 계정의 사본을 지우고 이 기기에는 남김', await acc.evaluate(k => sessionStorage.getItem('fake-private:ai') === null && JSON.parse(localStorage.getItem('uritrip:v1:ai')).key.anthropic === k && JSON.parse(localStorage.getItem('uritrip:v1:ai')).sync === false, KEYS.anthropic));
  check('계정 저장 화면에도 키 전체가 없음', !hasKey(await acc.evaluate(() => document.documentElement.outerHTML)));
  check('계정 저장 화면: 잠깐 나타난 글자·속성에도 키 전체가 없었음', (await seenSize(acc)) > 20 && (await seenKey(acc)) === 0, await seenKey(acc));
  await acc.close();
  await ctx2.close();
  const ctx2b = await browser.createBrowserContext();

  /* ═════════ 12b. 설정 없음 → 데모 모드 ═════════ */
  section('FIREBASE_CONFIG 가 빈 페이지 → 데모 모드');
  const nc = await newPage(ctx2b);
  await nc.goto(`http://127.0.0.1:${site.port}/?noconfig&aimock=${mock.port}&today=2027-01-05`, { waitUntil: 'load' });
  await nc.waitForFunction(() => window.AI, { timeout: T });
  check('설정이 비면 ?demo 없이도 데모 모드 · AI 도우미가 뜸', await nc.evaluate(() => !FIREBASE_CONFIG.projectId && MODE === 'demo' && !DEV_DEMO && !FB.auth && typeof AI.open === 'function'));
  await nc.close();
  await ctx2b.close();

  await aiPlace(PX());
  await aiDaily(PX());
  await aiChats(PX());
  await aiChats2(PX());

  /* ═════════ 13. 가짜 서버로 돌리는 문은 localhost 에서만 ═════════ */
  section('?aimock 은 localhost/127.0.0.1 + 숫자 포트일 때만');
  const gateCases = [
    // 다른 호스트에서는 ?demo 도 무시되므로 설정을 비운 페이지(?noconfig)로: 서버에 붙지 않는 데모에서 ?aimock 만 확인
    [`http://trip.example:${site.port}/?noconfig&aimock=${mock.port}`, '다른 호스트 이름(trip.example)에서 ?aimock=<포트>'],
    [`http://127.0.0.1:${site.port}/?demo&aimock=${mock.port}x`, '127.0.0.1 에서 숫자가 아닌 값'],
    [`http://127.0.0.1:${site.port}/?demo&aimock=127.0.0.1:${mock.port}`, '127.0.0.1 에서 호스트를 넣은 값'],
    [`http://127.0.0.1:${site.port}/?demo&aimock=99999`, '127.0.0.1 에서 범위를 벗어난 포트'],
  ];
  for (const [url, what] of gateCases) {
    const ctx3 = await browser.createBrowserContext();
    const g = await newPage(ctx3);
    const out = [];
    await g.setRequestInterception(true);
    g.on('request', req => {
      const h = new URL(req.url()).hostname;
      if (h === '127.0.0.1' || h === 'trip.example' || h === 'localhost') { req.continue(); return; }
      if (!hasKey(JSON.stringify(req.headers())) && !/anthropic|openai|googleapis/.test(h)) { req.abort(); return; } // 페이지 글꼴 등: 키가 없는 요청
      out.push({ url: req.url(), method: req.method(), key: req.headers()['x-api-key'] || '' });
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
      if (req.method() === 'OPTIONS') req.respond({ status: 204, headers: cors });
      else req.respond({ status: 401, headers: cors, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
    });
    const nMock = mock.requests.length;
    await g.goto(url, { waitUntil: 'load' });
    await g.waitForFunction(() => window.AI, { timeout: T });
    await g.evaluate(() => AI.openSettings());
    await g.waitForSelector(SET, { timeout: T }); await sleep(380);
    await ui(g).connect('anthropic', KEYS.anthropic);
    await g.waitForFunction(() => { const e = document.querySelector('.ov.ai-set [data-ai-err]'); return (e && !e.hidden && e.textContent) || document.querySelector('.ov.ai-set .ai-card'); }, { timeout: T });
    const real = out.filter(o => o.method !== 'OPTIONS');
    check(`${what} → 가짜 서버로 가지 않고 진짜 제공사 주소로만 (요청은 테스트가 가로챔)`, mock.requests.length === nMock && real.length >= 1 && real.every(o => o.url.startsWith('https://api.anthropic.com/v1/models?')) && real[0].key === KEYS.anthropic && out.every(o => new URL(o.url).origin === 'https://api.anthropic.com'), { mock: mock.requests.length - nMock, out: out.map(o => `${o.method} ${o.url}`) });
    await g.close();
    await ctx3.close();
  }

  /* ═════════ 14. 키가 새지 않았는지 전체 점검 ═════════ */
  section('키 유출 점검 (전체)');
  const keyedElsewhere = sent.filter(s => s.keyed && !(s.url.startsWith(`${mock.url}/`) || s.url.startsWith('https://api.anthropic.com/')));
  check('키가 실린 요청은 그 제공사(가짜 서버) 주소로만 감', keyedElsewhere.length === 0 && sent.some(s => s.keyed), keyedElsewhere.map(s => s.url));
  check('어떤 요청 주소(URL)에도 키가 없음', !sent.some(s => hasKey(s.url)));
  const byProv = pid => mock.requests.filter(q => q.provider === pid);
  const crossed = ['anthropic', 'openai', 'gemini'].flatMap(pid => byProv(pid).filter(q => Object.values(KEYS).some(k => k !== KEYS[pid] && JSON.stringify(q.headers).includes(k))));
  check('한 제공사의 키가 다른 제공사 요청에 실리지 않음', crossed.length === 0, crossed.map(q => q.path));
  check('요청 본문(여행 요약·대화)에 키가 없음 (질문에 붙여 넣은 것도)', !mock.requests.some(q => hasKey(JSON.stringify(q.body || ''))));
  check('콘솔 출력 어디에도 키 전체가 없음', !consoleLines.some(l => hasKey(l)), consoleLines.filter(l => hasKey(l)).length);
  check('페이지 오류(pageerror) 없음', pageErrors.length === 0, pageErrors);
  check(guardSummary(), !realHits.length, realHits);
  console.log(`# 콘솔 ${consoleLines.length}줄 (요청 실패 알림 포함), 가짜 서버가 받은 요청 ${mock.requests.length}건, 사전 요청(preflight) ${mock.preflights.length}건`);
  } // AI_ONLY
} catch (e) {
  fatal = e;
  console.log(`\nnot ok - 테스트가 중간에 멈춤: ${e && e.stack || e}`);
  try { const pages = await browser.pages(); const p = pages[pages.length - 1]; if (p) { await p.screenshot({ path: path.join(SHOTS, 'zz-fatal.png') }); console.log(`# 멈춘 화면: ${path.join(SHOTS, 'zz-fatal.png')}`); } } catch (e2) { /* 화면 없음 */ }
}

await browser.close();
await mock.close();
await site.close();

console.log(`\n# 스크린샷 ${shotNames.length}장: ${SHOTS}`);
console.log(`# ${guardSummary()}${realHits.length ? `\n  ${realHits.join('\n  ')}` : ''}`);
console.log(`# pass ${pass} · fail ${fail}${fatal ? ' · 중단됨' : ''}`);
if (fails.length) console.log(`# 실패: ${fails.join(' | ')}`);
process.exit(fail || fatal || realHits.length ? 1 : 0);
