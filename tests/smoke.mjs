// 스모크 테스트 — 에뮬레이터(auth · firestore · hosting)에 헤드리스 Chrome 으로 붙어서 두 계정의 흐름을 본다.
// 실행: firebase emulators:exec --only auth,firestore,hosting --project demo-uritrip "node tests/smoke.mjs"
// 필요: Node 22+, Chrome(다른 위치면 CHROME_PATH), 인터넷(Firebase SDK 를 CDN 에서 받음), Java 21+(에뮬레이터)
// index.html 에는 실제 프로젝트 설정이 들어 있음 → 페이지는 늘 ?emu(에뮬레이터)나 ?demo(개발용 데모, localhost 에서만)로 열고,
// 예시 데이터는 앱에 없어서 tests/fixtures/seed.mjs 를 페이지마다 넣어 줌(open(..., { seed: false }) 면 넣지 않음),
// ‘설정 없음 → 데모 모드’는 설정을 비운 index.html 을 넣어 주는 페이지(open(..., { noConfig: true }))로 확인한다.
// 진짜 Firebase · Google 서버로 가는 요청은 막고, 하나라도 있으면 실패 (tests/guard.mjs)
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import http from 'node:http';
import { BLOCK_REAL_HOSTS, guardBrowser, guardPage, guardSummary, realHits, mapServed } from './guard.mjs';
import { seedPage } from './fixtures/seed.mjs';
import { groupModules } from './smoke.groups.mjs';
import { friendsFlow } from './smoke.friends.mjs';
import { circlesFlow } from './smoke.circles.mjs';
import { polishFlow } from './smoke.polish.mjs';
import { teamsFlow } from './smoke.teams.mjs';
import { mapFlow } from './smoke.map.mjs';
import { orderFlow } from './smoke.order.mjs';
import { plan2Flow } from './smoke.plan2.mjs';
import { bookCostFlow } from './smoke.bookcost.mjs';
import { currencyFlow } from './smoke.currency.mjs';
import { permsFlow } from './smoke.perms.mjs';
import { modules2Flow } from './smoke.modules2.mjs';
import { hubFlow } from './smoke.hub.mjs';
import { attachFlow } from './smoke.attach.mjs';
import { profileFlow } from './smoke.profile.mjs';
import { regionFlow } from './smoke.region.mjs';
import { transportFlow } from './smoke.transport.mjs';
import { placeFlow } from './smoke.place.mjs';
import { adsFlow } from './smoke.ads.mjs';
import { heicFlow } from './smoke.heic.mjs';
import { chatFlow } from './smoke.chat.mjs';
import { dailyFlow } from './smoke.daily.mjs';

const BASE = process.env.SMOKE_URL || 'http://127.0.0.1:5000/';
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), 'shots');
const CHROME = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(p => p && existsSync(p));
if (!CHROME) { console.error('Chrome 을 찾지 못했어요. CHROME_PATH 로 위치를 알려 주세요.'); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let step = 0;
const ok = msg => console.log(`ok ${++step} - ${msg}`);
const SOFT = !!process.env.SMOKE_SOFT; // 개발 중에만: 확인이 떨어져도 멈추지 않고 끝까지 가서 떨어진 것을 한 번에 봄 (완료 기준은 늘 이 값 없이 전체 실행)
const softFails = [];
function check(cond, msg, detail) {
  if (cond) return ok(msg);
  const text = `확인 실패: ${msg}${detail !== undefined ? `\n  ${JSON.stringify(detail).slice(0, 900)}` : ''}`;
  if (!SOFT) throw new Error(text);
  softFails.push(msg); console.log(`not ok ${++step} - ${text}`);
}

/* 콘솔 오류 모으기. 일부러 거절당해 보는 구간(expectDenied)에서 SDK 가 찍는 권한 오류만 예외.
 * 트랜잭션의 겹침은 오류로 세지 않고 따로 셈(txRetries): 웹 SDK 의 트랜잭션은 읽은 문서가 그새 바뀌면 커밋(documents:commit)이 400 · 409 로 거절되고 SDK 가 스스로 다시 돌림
 * (https://firebase.google.com/docs/firestore/transaction-data-contention). 여러 계정이 함께 누르는 흐름에서는 생기는 일이고, 끝내 못 하면 앱이 실패를 알려 그 흐름의 확인이 떨어짐.
 * 보통 쓰기는 이 주소를 쓰지 않음(쓰기 줄기로 감). 끝없이 되풀이되는 것만 막음(TX_RETRY_MAX) */
const problems = [];
const txRetries = [];
const TX_RETRY_MAX = 40;
const pages = [];
let expectDenied = 0;
function watch(page, name) {
  page.on('pageerror', e => problems.push(`[${name}] pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (aiServer.down && /status of 500/.test(t)) return; // 일부러 안 되게 한 AI 서버
    if (expectDenied && /permission|PERMISSION_DENIED|403/i.test(t)) return;
    if (page.offline && /net::ERR_|Failed to load resource|Could not reach Cloud Firestore backend/.test(t)) return; // 일부러 끊은 동안의 연결 실패
    if (page.skewed && /update time that is in the future/.test(t)) return; // 일부러 기기 시계를 어긋나게 한 페이지
    const at = /Failed to load resource/.test(t) ? String((m.location() || {}).url || '').split('?')[0] : ''; // 어느 요청인지 (없으면 빈 글자)
    if (/status of (400|409)\b/.test(t) && /\/documents:commit$/.test(at)) { txRetries.push(`[${name}] ${t.replace(/^.*status of /, '')}`); return; }
    problems.push(`[${name}] console.error: ${t}${at ? ` (${at})` : ''}`);
  });
  page.requests = [];
  page.on('request', r => page.requests.push(r.url()));
  guardPage(page, name);
}
/* 설정을 비운 index.html (데모 모드 확인용): 이 페이지에서만 문서 요청을 가로채 FIREBASE_CONFIG 를 빈 값으로 바꿔 줌 */
const CONFIG_RE = /const FIREBASE_CONFIG = \{[^}]*\};/;
const NO_CONFIG = "const FIREBASE_CONFIG = { apiKey: '', authDomain: '', projectId: '', appId: '' };";
async function serveNoConfig(page, name) {
  await page.setRequestInterception(true);
  page.on('request', async r => {
    const u = new URL(r.url());
    if (r.resourceType() !== 'document' || !['/', '/index.html'].includes(u.pathname)) { r.continue(); return; }
    try {
      const html = await (await fetch(new URL(u.pathname, BASE))).text();
      if (!CONFIG_RE.test(html)) problems.push(`[${name}] index.html 에서 FIREBASE_CONFIG 줄을 찾지 못함`);
      await r.respond({ status: 200, contentType: 'text/html; charset=utf-8', headers: { 'cache-control': 'no-store' }, body: html.replace(CONFIG_RE, NO_CONFIG) });
    } catch (e) { problems.push(`[${name}] 설정 비운 페이지 만들기 실패: ${e.message}`); r.abort(); }
  });
}
/** 로그인 화면 · 새 계정의 내 모임에 보이면 안 되는 예시 데이터 글자 (테스트 예시 tests/fixtures/seed.mjs 의 이름 · 장소 · 금액) */
const SAMPLE_WORDS = ['세부', '민아', '세윤', '호균', '영노', '지호', '오슬롭', '모알보알', '골드호핑', '리조트 체크인', '3월 정기 모임', '4월 모임', '역 앞 식당', '700,517', 'example.com', '예시', '둘러보기'];
const samplesIn = t => SAMPLE_WORDS.filter(w => t.includes(w));
async function open(ctx, url, name, ua = '', { noConfig = false, seed = true, blockSdk = false } = {}) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(25000);
  if (ua) {
    await page.setUserAgent(ua);
    // 폰 브라우저 UA 면 Firebase Auth 가 시작하자마자 Google 로그인 창용 스크립트(apis.google.com/js/api.js)를 미리 받으려 함 (에뮬레이터여도).
    // 테스트에서는 바깥으로 나가지 않게 ‘못 받음’으로 바로 끝내 줌 → SDK 는 조용히 넘어감 (로그인 버튼 흐름은 stubLogin 이 따로 확인)
    await page.evaluateOnNewDocument(() => { window.gapi = { load: (m, o) => setTimeout(() => o && o.ontimeout && o.ontimeout(), 0) }; });
  }
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(page, name);
  if (noConfig) await serveNoConfig(page, name);
  if (seed) await seedPage(page); // 테스트 예시 데이터 (앱은 localhost · 127.0.0.1 에서만 읽음)
  if (blockSdk) {
    // Firebase SDK 를 받지 못하게 (실제 설정으로 열리는 다른 호스트 확인용: 진짜 서버에 붙기 전에 멈춤). 받지 못한 요청의 콘솔 오류는 예상한 것
    page.offline = true;
    await page.setRequestInterception(true);
    page.on('request', r => (/\/firebasejs\//.test(r.url()) ? r.abort() : r.continue()));
  }
  pages.push([name, page]);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}
/** ?emu 로 연 페이지는 index.html 의 실제 설정이 아니라 에뮬레이터 프로젝트(demo-uritrip)에 붙어 있어야 함 */
const onEmulator = page => page.waitForFunction(() => FB.auth && FB.db).then(() => page.evaluate(() => EMU && FB.auth.app.options.projectId === 'demo-uritrip' && FB.db.app.options.projectId === 'demo-uritrip' && FB.auth.app.options.apiKey === 'demo'));
/** 시작 화면을 확인하는 폰 크기 (작은 안드로이드 · 보통 아이폰 · 큰 아이폰) */
const SIZES = [[360, 640], [390, 844], [430, 932]];
const phone = (page, w = 390, h = 844) => page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
/** 시작 화면 캡처: 세 크기 × 라이트/다크 */
async function shots3(page, name) {
  await page.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  for (const [w, h] of SIZES) {
    await phone(page, w, h);
    for (const scheme of ['light', 'dark']) {
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: scheme }]);
      await sleep(300);
      await page.screenshot({ path: join(SHOTS, `${name}-${w}x${h}-${scheme}.png`) });
    }
  }
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await phone(page);
  await sleep(150);
}
/** 시작 화면이 세로 스크롤 없이 한 화면에 들어가고, 주 버튼이 화면 안에 있는지 */
async function fits(page, where) {
  const bad = [];
  for (const [w, h] of SIZES) {
    await phone(page, w, h);
    await sleep(150);
    const r = await page.evaluate(() => {
      const g = document.querySelector('#gate');
      const main = g.querySelector('[data-action="login"], [data-action="copy-entry"], form[data-welcome] [type="submit"]');
      return { over: g.scrollHeight - g.clientHeight, doc: document.documentElement.scrollHeight - innerHeight, bottom: Math.round(main.getBoundingClientRect().bottom), vh: innerHeight };
    });
    if (r.over > 1 || r.doc > 1 || r.bottom > r.vh) bad.push(`${w}×${h} ${JSON.stringify(r)}`);
  }
  await phone(page);
  await sleep(150);
  check(!bad.length, `${where}: 360×640 · 390×844 · 430×932 에서 세로 스크롤 없이 한 화면, 주 버튼이 화면 안${bad.length ? ` (${bad.join(', ')})` : ''}`);
}
/** 테스트용 Google 창: 실제 팝업 대신 정해 둔 결과를 냄 (실패 코드 또는 에뮬레이터 계정으로 로그인). 넘겨받은 설정(login_hint 등)을 기록 */
async function stubLogin(page, how) {
  await page.evaluate(how => {
    window.realAuth = window.realAuth || FB.A;
    const real = window.realAuth;
    window.loginCalls = [];
    const fail = code => Object.assign(new Error(code), { code });
    const params = p => (p && typeof p.getCustomParameters === 'function' ? { ...p.getCustomParameters() } : {});
    FB.A = {
      ...real,
      signInWithPopup: async (auth, p) => {
        loginCalls.push({ kind: 'popup', params: params(p) });
        await new Promise(r => setTimeout(r, how.delay ?? 400));
        if (how.fail) throw fail(how.fail);
        return real.signInWithCredential(auth, real.GoogleAuthProvider.credential(JSON.stringify({ sub: how.as, email: `${how.as}@example.com`, email_verified: true, name: how.name })));
      },
      signInWithRedirect: async (auth, p) => { loginCalls.push({ kind: 'redirect', params: params(p) }); throw fail(how.redirectFail || 'auth/network-request-failed'); },
    };
  }, how);
}
const gateText = page => text(page, '#gate');
/** 설정 → 로그아웃 → 새로 열린 로그인 화면까지 */
async function logoutVia(page) {
  await tap(page, '[data-action="settings"]');
  await tap(page, '.ov.open [data-act="logout"]');
  await sheetReady(page, '.ov.open .confirm-msg');
  await page.evaluate(() => { window.beforeLogout = true; });
  await tap(page, '.ov.open [data-ok]');
  await page.waitForFunction(() => !window.beforeLogout && document.querySelector('#gate:not([hidden]) [data-action="login"]'));
}
const fbRequests = page => page.requests.filter(u => /firebasejs|:9099|:8080/.test(u));
/** 화면 전환 애니메이션 중에도 확실히 눌리게 DOM click 으로 누름 */
async function tap(page, sel) {
  await page.waitForSelector(sel);
  await page.$eval(sel, el => el.click());
}
/** 바닥 창이 열리고, 창이 닫기 버튼으로 포커스를 옮기는 것(60ms 뒤)까지 끝나기를 기다림 */
async function sheetReady(page, sel) { await page.waitForSelector(sel); await sleep(200); }
const text = (page, sel) => page.$eval(sel, el => el.textContent.replace(/\s+/g, ' ').trim());
/** 맨 위(마지막으로 열린) 바닥 창의 글자 */
const topText = page => page.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o ? o.querySelector('.sheet').textContent.replace(/\s+/g, ' ').trim() : ''; });
/** ? 도움말: 버튼(sel, 없으면 맨 위 창의 첫 ?)을 눌러 도움말 창의 글자를 읽고 ‘뒤로’로 닫음.
 * 열리고(aria-expanded=true · 도움말 창 id 가 aria-controls 와 같음) 닫히는 것(창 수가 그대로 · 초점이 ? 로)까지 확인 */
async function helpText(page, sel = '') {
  const before = await page.evaluate(s => {
    const top = [...document.querySelectorAll('.ov.open')].pop();
    const b = s ? document.querySelector(s) : top && top.querySelector('[data-help]');
    if (!b) return -1;
    b.setAttribute('data-help-now', '');
    b.click();
    return overlays.length - 1;
  }, sel);
  if (before < 0) throw new Error(`확인 실패: ? 버튼이 없음 (${sel || '맨 위 창'})`);
  await page.waitForFunction(() => { const h = document.querySelector('.ov.open #help-sheet'), b = document.querySelector('[data-help-now]');
    return h && b && b.getAttribute('aria-expanded') === 'true' && b.getAttribute('aria-controls') === h.id && h.querySelector('[data-help-body]').textContent.trim()
      && overlays[overlays.length - 1].pushed; }); // ‘뒤로’를 누르기 전에 도움말 창의 history 항목이 쌓였는지
  await sleep(120);
  const t = await page.$eval('.ov.open #help-sheet [data-help-body]', el => el.textContent.replace(/\s+/g, ' ').trim());
  await page.goBack();
  await page.waitForFunction(n => overlays.length === n && !document.querySelector('.ov.open #help-sheet'), {}, before);
  await page.evaluate(() => { const b = document.querySelector('[data-help-now]'); if (b) { b.removeAttribute('data-help-now'); if (b.getAttribute('aria-expanded') !== 'false') throw new Error('닫은 뒤에도 aria-expanded=true'); } });
  return t;
}
/** ? 도움말 훑기: scope 안의 ? 마다 — 버튼 모양(44px · aria-haspopup/expanded/controls · 이름) → 눌러서 내용이 있는 도움말 창 → ‘뒤로’로 닫힘,
 * 그리고 키보드: 초점 → Enter 로 열림 → Esc 로 닫히고 초점이 ? 로 돌아옴. 확인한 ? 수를 돌려줌 */
async function helpSweep(page, label, scope) {
  const keys = [...new Set(await page.$$eval(`${scope} [data-help]`, els => els.map(e => e.dataset.help)))];
  for (const k of keys) {
    const sel = `${scope} [data-help="${k}"]`;
    const a = await page.$eval(sel, b => { const r = b.getBoundingClientRect(); return { tag: b.tagName, type: b.type, pop: b.getAttribute('aria-haspopup'), ex: b.getAttribute('aria-expanded'), ctl: b.getAttribute('aria-controls'), name: (b.getAttribute('aria-label') || b.textContent).trim(), w: r.width, h: r.height }; });
    if (!(a.tag === 'BUTTON' && a.type === 'button' && a.pop === 'dialog' && a.ex === 'false' && a.ctl === 'help-sheet' && a.name.length > 1 && a.w >= 44 && a.h >= 44)) throw new Error(`확인 실패: ${label} ? (${k}) 버튼 모양 ${JSON.stringify(a)}`);
    const t = await helpText(page, sel);
    if (t.length < 8) throw new Error(`확인 실패: ${label} ? (${k}) 도움말이 비어 있음`);
    if (/[·•—–]|^- | - |→|※|!/.test(t)) throw new Error(`확인 실패: ${label} ? (${k}) 도움말에 쓰지 않는 문구(· 대시 글머리 느낌표): ${t.slice(0, 120)}`);
    const n0 = await page.evaluate(() => overlays.length);
    await page.focus(sel);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ov.open #help-sheet') && document.activeElement && document.activeElement.closest('#help-sheet'));
    await sleep(120);
    await page.keyboard.press('Escape');
    await page.waitForFunction((n, s) => overlays.length === n && !document.querySelector('.ov.open #help-sheet') && document.activeElement === document.querySelector(s), {}, n0, sel);
    await sleep(80);
  }
  return keys.length;
}
const signedIn = page => page.waitForFunction(() => !document.querySelector('#app').hidden && FB.user && FB.tripsLoaded);
const synced = page => page.waitForFunction(() => document.querySelector('#sync').dataset.state === 'ok');
const hasToast = (page, part) => page.waitForFunction(p => document.querySelector('#toasts').textContent.includes(p), {}, part);
const viewHas = (page, part) => page.waitForFunction(p => document.querySelector('#view').textContent.includes(p), {}, part);
/** 탭 이동: 탭바에 없으면(기능이 많아 ‘더보기’에 들어간 탭) 더보기 창에서 */
async function goTab(page, tab) {
  if (await page.$(`#tabbar [data-tab="${tab}"]`)) { await tap(page, `#tabbar [data-tab="${tab}"]`); return; }
  await tap(page, '#tabbar [data-tab="more"]');
  await sheetReady(page, `.ov.open [data-k="${tab}"]`);
  await tap(page, `.ov.open [data-k="${tab}"]`);
  await page.waitForFunction(t => S.tab === t && !overlays.length, {}, tab);
  await sleep(150);
}
const closeSheets = async page => { await page.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(380); };
/** 모임 기능 화면의 자잘한 약속 (데모의 간단 모임 예시에서, 끝나면 데이터는 처음대로) */
async function modulesDetail(D, img) {
  await D.evaluate(() => { window.__keep = [S.data, loadLS('me', '')]; saveLS('me', '민아'); });
  const top = '.ov.open textarea[name="text"]', topVal = () => D.$eval(top, e => e.value);
  // 쓰던 새 글: 뒤로 · Esc · 가림막 · 끌어내리기로 닫히면 남고(메모리에만), 취소와 X 는 버림
  const write = async () => { await D.evaluate(() => { openCompose(); }); await sheetReady(D, top); };
  const photosReady = () => D.waitForFunction(() => document.querySelectorAll('.ov.open .cmp-ph img').length === 1 && !document.querySelector('.ov.open .cmp-ph .spin') && !document.querySelector('.ov.open [data-ok]').disabled);
  await write(); await D.type(top, '쓰다 만 글');
  await (await D.$('.ov.open input[type=file]')).uploadFile(img); await photosReady();
  const drag = async () => { const [x, y] = await D.$eval('.ov.open .sheet-grab', e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await D.mouse.move(x, y); await D.mouse.down(); await D.mouse.move(x, y + 80); await D.mouse.move(x, y + 160); await D.mouse.up(); };
  const left = [];
  const slips = [() => D.keyboard.press('Escape'), () => D.goBack(), () => D.$eval('.ov.open .scrim', e => e.click()), drag];
  for (const out of slips) {
    await out(); await D.waitForFunction(() => !overlays.length); await sleep(380);
    await write(); await photosReady(); left.push(await topVal());
  }
  check(left.every(v => v === '쓰다 만 글') && !(await D.evaluate(() => JSON.stringify({ ...localStorage }).includes('쓰다 만 글'))), '새 글: Esc · 뒤로 · 가림막 · 끌어내리기로 닫혀도 다시 열면 글과 사진이 그대로, 저장소에는 없음', left);
  const thrown = [];
  for (const sel of ['.ov.open .sheet-f [data-close]', '.ov.open .sheet-h .x']) { await tap(D, sel); await write(); thrown.push(await topVal(), await D.$$eval('.ov.open .cmp-ph', e => e.length)); await D.type(top, '또 쓰다 만 글'); }
  check(thrown.join() === ',0,,0', '새 글: 취소와 X 는 버림', thrown);
  await D.keyboard.press('Escape'); await sleep(380);
  check(await D.evaluate(() => { const had = DRAFTS.size; dropAiChats(S.trip); return had === 1 && DRAFTS.size === 0; }), '나가거나 지운 모임의 쓰던 글은 비움');
  // 적던 폼: 같은 네 길로 닫으면 ‘다시 열기’로 그대로 살아남. 안 바꾼 폼 · X · 저장 · 앱이 닫은 때는 알림 없음
  const clearT = () => D.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove())), fTitle = '.ov.open input[name="제목"]';
  const says = () => D.evaluate(() => [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent)), openPlan = async () => { await D.evaluate(() => openForm('일정')); await sheetReady(D, fTitle); };
  const gone = async () => { await D.waitForFunction(() => !overlays.length); await sleep(380); }, reopen = async () => { await tap(D, '#toasts .toast:last-child button'); await sheetReady(D, fTitle); };
  await clearT(); await openPlan(); await D.keyboard.press('Escape'); await gone();
  check(!(await says()).length, '바꾼 것이 없는 폼: 닫아도 알림 없음', await says());
  await openPlan(); await D.type(fTitle, '적던 일정'); await tap(D, '.ov.open [data-sw="반복"]');
  const kept = [];
  for (const out of slips) {
    await out(); await gone(); kept.push((await says()).join());
    await reopen(); kept.push(await D.evaluate(() => { const f = document.querySelector('.ov.open form'); return [f.제목.value, f.반복.value, f.querySelector('[data-sw="반복"]').getAttribute('aria-checked'), !f.querySelector('.when[data-when="반복"]').hidden, overlays.length].join(); }));
  }
  check(kept.every((v, i) => v === (i % 2 ? '적던 일정,예,true,true,1' : '저장하지 않고 닫았어요.다시 열기')), '적던 폼: Esc · 뒤로 · 가림막 · 끌어내리기로 닫으면 알리고, ‘다시 열기’로 적던 값 그대로', kept);
  await D.keyboard.press('Escape'); await gone(); await D.evaluate(() => setTab('plan')); await sleep(200); await openPlan(); await D.type(fTitle, '다른 일정'); await D.keyboard.press('Escape'); await gone();
  check((await says()).length === 1, '‘다시 열기’는 하나만 (되돌리기 알림을 밀어내지 않게)', await says());
  const at0 = await D.evaluate(() => [S.trip, S.tab]); await D.evaluate(() => goHub()); await D.waitForFunction(() => S.hub); await reopen();
  const at1 = await D.evaluate(() => [S.hub, S.trip, S.tab, overlays.length, document.querySelector('.ov.open form').제목.value]);
  check(at0[1] === 'plan' && at1.join('|') === [false, ...at0, 1, '다른 일정'].join('|'), '내 모임으로 나간 뒤에도 ‘다시 열기’는 그 모임의 보던 탭으로 돌아가 적던 값 그대로', [at0, at1]);
  await D.keyboard.press('Escape'); await gone();
  // 알림이 떠 있는 동안 다른 창을 열면 ‘다시 열기’를 거두고 들고 있던 폼(첨부)도 정리
  await D.evaluate(() => { window.__att = 0; window.__attClosed = attClosed; window.attClosed = st => { window.__att++; window.__attClosed(st); }; });
  const off0 = [await says(), await D.evaluate(() => window.__att)]; await D.evaluate(() => { openForm('비용'); }); await sheetReady(D, '.ov.open form');
  const off1 = await D.evaluate(() => [!!REOPEN, window.__att, overlays.length]); check(off0[0].join() === '저장하지 않고 닫았어요.다시 열기' && off0[1] === 0 && !(await says()).length && off1.join() === 'false,1,1', '알림이 떠 있는 동안 다른 창을 열면 ‘다시 열기’가 사라지고 들고 있던 폼의 첨부도 정리', [off0, off1]);
  await closeSheets(D); await D.evaluate(() => { window.attClosed = window.__attClosed; });
  // 다시 연 폼을 저장: 행은 하나, 값 그대로
  await openPlan(); await D.type(fTitle, '다시 연 일정'); await D.type('.ov.open input[name="장소"]', '연남동'); await D.keyboard.press('Escape'); await gone(); await reopen(); await tap(D, '.ov.open [data-save]');
  await D.waitForFunction(() => S.pending === 0 && !overlays.length && rowsOf('일정').some(r => r.제목 === '다시 연 일정')); await sleep(400);
  const back1 = await D.evaluate(() => rowsOf('일정').filter(r => r.제목 === '다시 연 일정').map(r => r.장소)); check(back1.join() === '연남동' && !(await says()).some(t => t.includes('다시 열기')), '다시 연 폼을 저장하면 행이 하나만 생기고 값이 맞음, ‘다시 열기’는 다시 뜨지 않음', [back1, await says()]);
  // 올린 새 글은 초안으로 남지 않음
  await clearT(); await write(); await D.type(top, '올릴 글'); await D.keyboard.press('Escape'); await gone(); await write(); const dr1 = await topVal(); await tap(D, '.ov.open [data-ok]'); await gone();
  await D.waitForFunction(() => rowsOf('피드').some(r => r.본문 === '올릴 글')); await write(); const dr2 = [await topVal(), await D.evaluate(() => DRAFTS.size)]; await D.keyboard.press('Escape'); await gone();
  check(dr1 === '올릴 글' && dr2.join() === ',0', '남은 초안을 다시 열어 올리면 다음 새 글 창은 비어 있음', [dr1, dr2]);
  // 날짜 칸: 누르면 그날로 내려가고 날짜 줄도 그 칸으로 · 월이 붙은 칸도 양옆이 6px 이상
  await clearT(); await D.evaluate(() => { const r0 = rowsOf('일정')[0]; window.__plans = S.data.일정; S.data = { ...S.data, 일정: S.data.일정.concat(['2027-10-16', '2027-10-23', '2027-11-20', '2027-11-21', '2027-11-22', '2027-12-18', '2027-12-19', '2027-12-25'].map((x, i) => ({ ...r0, id: `jd-${i}`, 날짜: x, 시리즈: '', 반복: '' }))) }; setTab('home'); setTab('plan'); }); await sleep(300);
  const pads = await D.evaluate(() => [...document.querySelectorAll('#view .daybtn')].map(b => { const n = b.querySelector('.n'), g = document.createRange(); g.selectNodeContents(n); const x = g.getBoundingClientRect(), r = b.getBoundingClientRect(); return [n.textContent, Math.round(Math.min(x.left - r.left, r.right - x.right) * 10) / 10]; }));
  check(pads.some(x => x[0] === '11/20') && pads.every(x => x[1] >= 6), '날짜 줄: 월이 붙은 칸도 글자 양옆이 6px 이상', pads);
  await D.evaluate(() => { window.scrollTo(0, 0); document.querySelector('#view .days').scrollLeft = 0; }); await sleep(200);
  const jd0 = await D.evaluate(() => [scrollY, document.querySelector('#view .days').scrollLeft]); await D.$eval('#view .daybtn[data-date="2027-11-21"]', b => b.click());
  await D.waitForFunction(() => { const s = document.getElementById('day-2027-11-21').getBoundingClientRect(), b = document.querySelector('#view .days').getBoundingClientRect(); return scrollY > 0 && s.top >= b.bottom - 2 && s.top < innerHeight / 2; });
  const jd1 = await D.evaluate(() => { const b = document.querySelector('#view .daybtn[data-date="2027-11-21"]').getBoundingClientRect(); return [scrollY, document.querySelector('#view .days').scrollLeft, b.left >= 0 && b.right <= innerWidth]; });
  check(jd0.join() === '0,0' && jd1[0] > 0 && jd1[1] > 0 && jd1[2], '날짜 칸을 누르면 본문이 그날로 스크롤되고 날짜 줄도 그 칸을 보여 줌', [jd0, jd1]);
  await D.evaluate(() => { S.data = { ...S.data, 일정: window.__plans }; render(); window.scrollTo(0, 0); }); await openPlan(); await D.type(fTitle, '또 다른 일정'); await D.keyboard.press('Escape'); await gone();
  const lift = () => D.evaluate(() => { const f = document.querySelector('#fab'), r = f.getBoundingClientRect(), t = document.querySelector('#toasts').getBoundingClientRect(); return { w: Math.round(r.width), name: f.textContent.trim(), said: (c => c.display !== 'none' && c.visibility !== 'hidden')(getComputedStyle(f.querySelector('#fab-label'))) && !f.closest('[aria-hidden="true"]') && !f.getAttribute('aria-label'), up: f.style.getPropertyValue('--fab-up'), over: t.height > 0 && r.bottom > t.top, seen: f.hidden || document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('#fab') === f }; });
  await D.evaluate(() => setTab('plan')); await sleep(200); const up1 = await lift(); await reopen(); const up2 = await lift();
  await tap(D, '.ov.open .sheet-h .x'); await gone(); const up3 = await lift();
  check(!up1.over && up1.seen && up1.up !== '0px' && up2.up === '0px' && up3.up === '0px' && up3.seen, '알림이 있는 동안 추가 버튼은 그 위에, 창이 열리거나 알림이 없으면 제자리', [up1, up2, up3]);
  check(up1.w === 52 && up3.w > 52 && up1.name === up3.name && up1.name.length > 1 && up1.said, '올라가 있는 동안 추가 버튼은 아이콘만(52), 이름은 읽어 주는 글로 남고 알림이 사라지면 다시 보임', [up1, up3]);
  check(!(await says()).length, 'X 로 닫으면 알림 없음', await says());
  await openPlan(); await D.type(fTitle, 'ㅁ'); await closeSheets(D); check(!(await says()).length, '앱이 닫은 폼은 알림 없음', await says());
  // 아래 동작 줄이 없는 창: 알림이 마지막 줄을 가리지 않음
  await D.evaluate(() => { openGroupCardMenu(S.trip); toast('알림', { ms: 8000 }); }); await sheetReady(D, '.ov.open .set-row');
  const room = () => D.evaluate(() => { const b = document.querySelector('.ov.open .sheet-b'); return [b.style.marginBottom, [...b.querySelectorAll('.set-row')].pop().getBoundingClientRect().bottom <= document.querySelector('#toasts').getBoundingClientRect().top]; });
  const rm1 = await room(); await clearT(); await sleep(60); const rm2 = await room();
  check(rm1[0] && rm1[1] && rm2[0] === '', '메뉴 창의 알림은 마지막 줄 아래에, 사라지면 빈칸도 없음', [rm1, rm2]); await closeSheets(D);
  await D.evaluate(() => { const ov = openOverlay(sheetShell('숨은 줄', '<p>글</p>', '<button class="btn">x</button>')); ov.querySelector('.sheet-f').hidden = true; ov.querySelector('.sheet-f').style.display = 'none'; toast('알림', { ms: 8000 }); }); await sleep(300);
  check(await D.evaluate(() => { const r = document.querySelector('#toasts').getBoundingClientRect(); return r.top > innerHeight / 2 && r.bottom <= innerHeight; }), '아래 동작 줄이 숨은 창의 알림도 화면 안 아래에');
  await D.evaluate(() => { const f = document.querySelector('.ov.open .sheet-f'); f.hidden = false; f.style.display = ''; }); await sleep(200);
  check(await D.evaluate(() => document.querySelector('#toasts').getBoundingClientRect().bottom <= document.querySelector('.ov.open .sheet-f').getBoundingClientRect().top), '숨었던 아래 동작 줄이 나타나면 알림은 그 위로'); await clearT(); await closeSheets(D);
  check(await D.evaluate(() => { const g = curTrip(), keep = S.data; S.data = { ...keep, 비용: [], 여행: keep.여행.map(t => (t.여행 === g.여행 ? { ...t, teams: { t1: { name: '모두', members: memberList(g).map(m => m.key), o: 0 } } } : t)) }; const h = homeDutch(curTrip()); S.data = keep; return h.includes('아직 낸 돈이 없어요') && !h.includes('친구가 들어오면'); }), '여럿이 한 팀이어도 홈 정산 칸이 혼자인 모임처럼 말하지 않음');
  await D.evaluate(() => { openOverlay('<div class="lb"><div class="lb-track"></div><div class="lb-who">민아, 방금</div></div>', { label: '사진 크게 보기', cls: 'full' }); toast('사진을 저장했어요.', { ms: 8000 }); }); await sleep(300);
  check(await D.evaluate(() => document.querySelector('#toasts').getBoundingClientRect().bottom <= document.querySelector('.lb-who').getBoundingClientRect().top), '사진 크게 보기의 알림은 쓴 사람 글을 가리지 않음'); await clearT(); await closeSheets(D);
  // 더치페이: 참석한 사람이 많아도 화면이 옆으로 밀리지 않음 · 받았어요를 두 번 두드려도 한 사람만 · 이름과 되돌리기 · 초점
  await D.evaluate(() => {
    const who = '민아, 세윤, 지호, 영노, 호균, 서준, 하윤, 도윤, 지우, 수아', k = S.trip;
    S.data = { ...S.data, 송금: [], 비용: [normRow('비용', { id: 'q-c', 여행: k, 항목: '고깃집', 분류: '식비', 금액: 186000, 통화: '원', 결제자: '민아', 지불: '완료', 날짜: '', 메모: '', 일정id: 'mplan-01' })],
      여행: S.data.여행.map(t => (t.여행 === k ? { ...t, 멤버: who } : t)), 참석: who.split(', ').map(n => normRow('참석', { id: `rsvp-mplan-01-${n}`, 여행: k, 일정id: 'mplan-01', 이름: n, 답: '참석', 메모: '' })) };
    setTab('money'); window.scrollTo(0, 0);
  });
  await D.waitForSelector('#view .settle.xt .xf-b');
  const wide = await D.evaluate(() => [innerWidth, document.documentElement.scrollWidth, screen.width, document.querySelector('#view .split-tag').textContent]);
  check(wide[0] === wide[2] && wide[1] <= wide[0] && wide[3].includes('참석 10명') && wide[3].includes('수아'), '비용 줄의 이름 열 개가 접혀서 화면이 옆으로 밀리지 않음', wide);
  const first = await D.$eval('#view .settle.xt .xf-b', b => { b.click(); return b.dataset.from; });
  await D.$eval('#view .settle.xt .xf-b[aria-pressed="false"]', b => b.click()); await sleep(600);
  const xf = await D.evaluate(() => [rowsOf('송금').map(r => r.보낸쪽).join(), document.activeElement.dataset.from, [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent).join()]);
  check(xf[0] === first && xf[1] === first && xf[2] === `${first}에게 받았다고 표시했어요.되돌리기`, '받았어요: 바로 이어 눌린 다음 사람 것은 무시, 누구 것인지와 되돌리기를 알리고 초점은 그 버튼에', [first, xf]);
  await tap(D, '#toasts button'); await D.waitForFunction(() => !rowsOf('송금').length); ok('송금 표시도 되돌리기로 지움');
  await sleep(600); await clearT(); await D.$eval('#view .settle.xt .xf-b', b => b.click()); await sleep(600); await D.$eval('#view .xf-b[aria-pressed="true"]', b => b.click()); await sleep(300);
  const offed = await says(), cnt = await D.evaluate(() => rowsOf('송금').length); await tap(D, '#toasts button'); await D.waitForFunction(() => rowsOf('송금').length === 1);
  check(offed.join() === '표시를 지웠어요.되돌리기' && cnt === 0, '표시를 지우면 앞의 ‘표시했어요’ 알림은 사라지고, 되돌리기는 표시를 되살림', [offed, cnt]);
  // 통화 이름이 긴 외화: 숫자는 한 줄, 이름은 다음 줄로 (티켓의 절취선을 넘지 않음)
  await D.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200);
  const tk = await D.evaluate(() => { const d = document.createElement('div'); document.querySelector('#view').prepend(d); const t = settlement(curTrip()).flatMap(x => x.transfers)[0];
    const out = [[12345.67, 'NZD'], [8999999.55, 'USD'], [9999999, '원']].map(([amount, cur]) => { d.innerHTML = xferCardHTML(curTrip(), cur, { ...t, amount }); const r = s => d.querySelector(s).getBoundingClientRect(), pad = parseFloat(getComputedStyle(d.querySelector('.tk-main')).paddingRight) || 0; return Math.round(r('.tk-main').right - pad - Math.max(r('.big .n').right, r('.big small').right)); }); d.remove(); return out; });
  check(tk.every(x => x >= 0), '360 폭: 긴 금액과 긴 통화 이름도 송금 티켓 본문 안에', tk);
  // 360×640에서는 알림이 떠도 비용 추가는 정산 바로가기 옆에 그대로 둔다.
  await clearT(); await sleep(700);
  await D.$eval('#view .xf-b[aria-pressed="false"]', b => b.click()); await sleep(700);
  const sticky = () => D.evaluate(() => {
    const fab = document.querySelector('#fab'), nav = document.querySelector('.money-nav');
    const b = fab.getBoundingClientRect(), r = nav.getBoundingClientRect(), t = document.querySelector('#toasts').getBoundingClientRect();
    return b.width >= 44 && b.left >= r.right && b.top >= r.top - 1 && b.bottom <= r.bottom + 1 && (!t.height || b.bottom <= t.top)
      && document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('#fab') === fab;
  });
  check(await sticky() && await D.evaluate(() => document.activeElement.classList.contains('xf-b') && document.querySelector('#fab').classList.contains('raised')), '360×640 송금 확인 후에도 초점이 버튼에 남고 알림과 비용 추가가 겹치지 않음');
  await tap(D, '#view [data-part="costs"]');
  await D.waitForSelector('.money-nav [data-part="costs"][aria-current]');
  await sleep(350);
  check(await sticky() && await D.evaluate(() => {
    const r = document.querySelector('#view [data-key="won-list"] button.row .amt').getBoundingClientRect();
    return r.top >= document.querySelector('.toolstrip').getBoundingClientRect().bottom && r.bottom <= document.querySelector('#tabbar').getBoundingClientRect().top;
  }), '비용 내역으로 이동하면 첫 금액이 바로가기 아래에 보이고 비용 추가가 금액을 덮지 않음');
  await clearT();
  await tap(D, '#view [data-part="result"]');
  await D.waitForFunction(() => scrollY < 2 && !!document.querySelector('.money-nav [data-part="result"][aria-current]'));
  check(await sticky(), '알림이 사라지고 정산 결과로 돌아가도 비용 추가 버튼이 그대로 보임');
  const dueT = await D.evaluate(() => { const keep = S.data, d = document.createElement('div'); S.data = { ...keep, 비용: keep.비용.map(c => ({ ...c, 지불: '예정' })) }; try { d.innerHTML = viewMoney(curTrip()); } finally { S.data = keep; } return d.querySelector('[data-key="won-list"] .card-h').textContent; });
  check(dueT === '낼 돈186,000원', '더치페이의 내역도 낼 예정뿐이면 제목이 ‘낼 돈’과 그 합계', dueT);
  await D.evaluate(() => window.scrollTo(0, 0));
  await D.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(200);
  // 날짜 투표로 정하기: 시간 없는 후보를 고르면 시간 칸도 비움, 직접 적은 시간은 그대로
  const tm = await D.evaluate(async () => {
    S.data = { ...S.data, 투표: S.data.투표.concat(normRow('투표', { id: 'q-day', 여행: S.trip, 질문: '언제', 종류: '날짜', 선택지: ['2027-04-10 18:30', '2027-04-24'], 진행: '열림', 표: { 민아: ['2027-04-10 18:30'] }, 작성자: '민아', 작성시각: isoLocal() })) };
    openDecide('q-day'); await sleep(200);
    const f = document.querySelector('.ov form[data-form="decide"]'), pick = i => { f.querySelectorAll('[data-o]')[i].click(); return f.tm.value; };
    const out = [f.tm.value, pick(1), pick(0)]; f.tm.value = '19:10'; f.tm.dispatchEvent(new Event('input', { bubbles: true })); return out.concat(pick(1));
  });
  check(tm.join() === '18:30,,18:30,19:10', '이 날로 정하기: 후보를 바꾸면 시간도 그 후보의 것(없으면 빈 칸), 직접 적었으면 그대로', tm);
  await closeSheets(D);
  // 지운 투표 되살리기: 표는 못 살린다고 말함
  await D.evaluate(() => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); deleteRow('투표', 'q-day', { undo: { msg: '투표를 지웠어요.' } }); });
  await tap(D, '#toasts button'); await hasToast(D, '되돌렸어요. 표는 되돌릴 수 없어요.');
  ok('투표를 지우고 되돌리면: 표는 되돌릴 수 없다고 알림');
  // 더보기: 탭의 수 = 창 안의 수를 더한 것, 숨은 기능을 보는 중이면 그 기능의 수만
  await tap(D, '#tabbar [data-tab="more"]'); await sheetReady(D, '.ov.open [data-k="prep"]');
  const more = await D.evaluate(() => ({ tab: document.querySelector('#tabbar [data-tab="more"] .badge').textContent, rows: [...document.querySelectorAll('.ov.open [data-k] .count-dot')].map(e => +e.textContent), aria: document.querySelector('#tabbar [data-tab="more"]').getAttribute('aria-label') }));
  check(more.rows.length > 0 && more.rows.reduce((a, b) => a + b, 0) === +more.tab && more.rows.every(n => new RegExp(` ${n}(,|$)`).test(more.aria)), '더보기: 탭의 수가 창 안에서 어느 기능의 것인지 보임 (화면 읽기 이름에도)', more);
  await closeSheets(D);
  await D.evaluate(() => setTab('share'));
  await D.waitForFunction(() => { const t = document.querySelector('#tabbar [data-tab="more"]'); return t.textContent.includes('공유함') && !t.querySelector('.badge') && !!t.querySelector('.ndot'); });
  ok('공유함을 보는 중에는 다른 기능의 수가 공유함 옆에 붙지 않고 점만');
  // 자기 수도 있고 다른 기능의 수도 있으면 배지와 점을 함께 (겹치지 않게)
  for (const w of [360, 390]) {
    await D.setViewport({ width: w, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const two = await D.evaluate(async () => {
      S.data = { ...S.data, 공지: S.data.공지.map(r => (r.여행 === S.trip ? { ...r, 작성자: '세윤', 읽음: {} } : r)) }; setTab('home'); setTab('prep'); await new Promise(r => setTimeout(r, 200));
      const t = document.querySelector('#tabbar [data-tab="more"]'), q = s => { const e = t.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, c: getComputedStyle(e).backgroundColor }; }, b = t.getBoundingClientRect();
      return { n: tabBadges(curTrip()), text: t.textContent, badge: q('.badge'), dot: q('.ndot'), ic: q('.ic svg'), l: b.left, r: b.right, bar: getComputedStyle(document.querySelector('#tabbar')).backgroundColor };
    });
    check(two.n.prep > 0 && two.n.notice > 0 && two.badge && two.dot && two.text.trim().endsWith(String(two.n.prep)) && two.badge.w >= 16 && two.dot.w === 8 && two.dot.r + 2 <= two.badge.l && two.dot.l >= two.l && two.badge.r <= two.r && two.dot.c !== two.bar, `${w} 폭: 더보기 안의 기능에 자기 수가 있고 다른 기능에도 수가 있으면 배지와 점이 둘 다 보임`, two);
  }
  // 참석 창에 눌러도 아무 일 없는 줄이 없음 · 글과 댓글과 공유함 메모의 주소는 링크 · 글만 있는 글의 삭제 문장
  await D.evaluate(() => openRsvpList('mplan-01')); await sheetReady(D, '.ov.open .who-row');
  check(await D.evaluate(() => !document.querySelector('.ov.open .rs-who') && document.querySelectorAll('.ov.open .rs-b').length === 3), '참석 명단 창: 응답 버튼과 명단만');
  await closeSheets(D);
  const links = await D.evaluate(() => { const t = '여기 https://example.com/a', n = h => { const d = document.createElement('div'); d.innerHTML = h; return d.querySelectorAll('a.lnk[target="_blank"][rel="noopener noreferrer"]').length; }; return [n(postHTML(normRow('피드', { id: 'q-p', 여행: S.trip, 작성자: '민아', 본문: t }))), n(shareCardHTML(curTrip(), { id: 'q-s', 종류: '메모', 제목: 'a', 메모: t }))]; });
  check(links.join() === '1,1', '피드 글과 공유함 메모의 인터넷 주소는 링크', links);
  const folded = await D.evaluate(() => { const r = normRow('피드', { id: 'q-long', 여행: S.trip, 작성자: '민아', 본문: `${'긴 글이에요\n'.repeat(6)}https://example.com/hidden` }), n = () => { const d = document.createElement('div'); d.innerHTML = postHTML(r); return [d.querySelectorAll('.post-text.clamp').length, [...d.querySelectorAll('a.lnk')].map(a => a.getAttribute('tabindex')).join()].join(':'); }; const a = n(); EXPANDED.add('q-long'); const b = n(); EXPANDED.delete('q-long'); return [a, b]; });
  check(folded.join() === '1:-1,0:', '접힌 글의 링크는 Tab 순서에 없고, 펴면 보통 링크', folded);
  await D.evaluate(() => { S.data = { ...S.data, 피드: S.data.피드.concat(normRow('피드', { id: 'q-p', 여행: S.trip, 작성자: getMe(), 본문: '글 https://example.com/a', 작성시각: isoLocal() })) }; openComments('q-p'); });
  await sheetReady(D, '.ov.open .cm-list a.lnk'); await closeSheets(D);
  await D.evaluate(() => { deletePost('q-p'); }); await sheetReady(D, '.ov.open .confirm-msg');
  check((await text(D, '.ov.open .confirm-msg')) === '글이 지워지고 되돌릴 수 없어요.', '사진도 댓글도 없는 글의 삭제 확인 문장');
  await closeSheets(D);
  await D.evaluate(() => { S.data = window.__keep[0]; saveLS('me', window.__keep[1]); persist(); setTab('home'); render(); document.querySelectorAll('#toasts > *').forEach(t => t.remove()); });
  await sleep(300);
}
/* ── 내 모임 (첫 화면) ── */
const onHub = page => page.waitForFunction(() => S.hub && !S.circle && !document.querySelector('#app').hidden && !!document.querySelector('#view .hub-top'));
async function toHub(page) {
  if (await page.evaluate(() => S.hub && !S.circle)) return;
  await closeSheets(page);
  await tap(page, '#back');
  await onHub(page);
}
/** 내 모임에서 그 모임의 카드가 보이게: 지금 탭에 없으면 그 종류 탭을 누름 (key = 카드의 data-trip 값 또는 문서 id) */
async function showCard(page, key) {
  await page.waitForFunction(k => {
    const g = S.data.여행.find(t => t.여행 === k || t.id === k);
    if (!g || !S.hub) return false;
    if (document.querySelector(`#view .gcard[data-key="g-${CSS.escape(g.id)}"]`)) return true;
    const b = document.querySelector(`#view .hub-tabs [data-hub="${kindOf(g)}"][aria-selected="false"]`);
    if (b) b.click();
    return false;
  }, { polling: 100 }, key);
}
/** 친구의 모임 카드가 보이게: 받아 둔 카드의 종류 탭을 누름 */
async function showFcard(page, gid) {
  await page.waitForFunction(id => {
    const c = (FR.cards || []).find(x => x.gid === id);
    if (!c || !S.hub || FR.cardsJob) return false;
    if (document.querySelector(`#view .fcard[data-gid="${CSS.escape(id)}"]`)) return true;
    const b = document.querySelector(`#view .hub-tabs [data-hub="${c.kind}"][aria-selected="false"]`);
    if (b) b.click();
    return false;
  }, { polling: 100 }, gid);
}
async function openCard(page, key) {
  await toHub(page);
  await showCard(page, key);
  await tap(page, `#view [data-action="open-group"][data-trip="${key}"]`);
  await page.waitForFunction(k => !S.hub && S.trip === k && !!document.querySelector('#view .hero, #view .jr-hero'), {}, key);
}
const hubOrder = page => page.evaluate(() => ({
  list: [...document.querySelectorAll('#view .gcard:not(.arch) .gc-t b')].map(b => b.textContent),
  arch: [...document.querySelectorAll('#view .gcard.arch .gc-t b')].map(b => b.textContent),
}));
/** 시작 화면 말고도: 한 크기에서 라이트/다크 */
async function shotsAt(page, name, w, h) {
  await phone(page, w, h);
  await sleep(200);
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    await sleep(350);
    await page.screenshot({ path: join(SHOTS, `${name}-${w}x${h}-${scheme}.png`) });
  }
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await phone(page);
  await sleep(150);
}
/* ── 에뮬레이터를 규칙 없이 직접 보기 (owner 토큰) ── */
const REST = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents';
const restGet = async path => { const r = await fetch(`${REST}/${path}`, { headers: { Authorization: 'Bearer owner' } }); return { status: r.status, doc: r.status === 200 ? await r.json() : null }; };
const restList = async path => { const r = await fetch(`${REST}/${path}?pageSize=300`, { headers: { Authorization: 'Bearer owner' } }); return ((await r.json()).documents || []); };
const fval = v => (v == null ? undefined : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'arrayValue' in v ? (v.arrayValue.values || []).map(fval) : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fval(x)])) : Object.values(v)[0]);
const fields = d => Object.fromEntries(Object.entries((d && d.fields) || {}).map(([k, v]) => [k, fval(v)]));
async function authUser(uid) {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-uritrip/accounts:lookup', { method: 'POST', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ localId: [uid] }) });
  const j = await r.json().catch(() => ({}));
  return (j.users || [])[0] || null;
}
const ymdOff = days => { const d = new Date(Date.now() + days * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** 테스트 준비용 모임 만들기 (앱의 저장 경로 그대로) */
const mkGroup = (page, g) => page.evaluate(g => {
  const id = uid('여행');
  createRow('여행', { 인원: '', 멤버: '', 정산단위: '', 환율: '', 메모: '', 토픽: '', 종료일: g.시작일 || '', ...g, modules: g.modules || KINDS[g.kind].modules.slice(), ...ownerFields(), id, 여행: id });
  return id;
}, g);
async function shots(page, name) {
  await page.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove())); // 알림이 화면을 가리지 않게
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    await sleep(450);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await sleep(150);
}
/** 가로 스크롤이 생기지 않는지 */
async function noSideScroll(page, where, targets = true) {
  const bad = [];
  for (const width of [360, 430, 390]) { // 마지막은 원래 크기
    await page.setViewport({ width, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await sleep(120);
    const over = await page.evaluate(() => {
      const boxes = [document.documentElement, ...document.querySelectorAll('.ov.open .sheet, .gate-panel')];
      return Math.max(document.documentElement.scrollWidth - window.innerWidth, ...boxes.map(b => b.scrollWidth - b.clientWidth));
    });
    if (over > 0) bad.push(`${width}px에서 ${over}px 넘침`);
  }
  check(!bad.length, `${where}: 360 · 390 · 430px 너비에서 가로 스크롤 없음${bad.length ? ` (${bad.join(', ')})` : ''}`);
  if (!targets) return; // 원래 있던 화면(홈)은 작은 칩에 ::after 로 누르는 영역을 넓혀 둬서 크기만으로는 못 잼
  // 새로 만든 화면: 누르는 곳은 44px 이상, 입력칸 글자는 16px 이상 (iOS 확대 방지)
  const small = await page.evaluate(() => {
    const root = document.querySelector('.ov.open:last-of-type .sheet') || document.querySelector('#gate:not([hidden]) .gate-panel') || document.querySelector('#view');
    const out = [];
    for (const el of root.querySelectorAll('button, a[href], input:not([type=hidden]), textarea, select')) {
      // 체크박스는 감싼 label 전체가 누르는 곳
      const r = (/^(checkbox|radio)$/.test(el.type) && el.closest('label') ? el.closest('label') : el).getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[hidden]')) continue;
      const label = `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).trim().split(/\s+/).join('.')}` : ''}`;
      if (Math.min(r.width, r.height) < 43.5) out.push(`${label} ${Math.round(r.width)}×${Math.round(r.height)}`);
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && parseFloat(getComputedStyle(el).fontSize) < 16) out.push(`${label} 글자 ${getComputedStyle(el).fontSize}`);
    }
    return out;
  });
  check(!small.length, `${where}: 누르는 곳 44px 이상 · 입력칸 글자 16px 이상${small.length ? ` (${small.join(', ')})` : ''}`);
}
/** 테스트 예시(세부)의 정산: 홈 카드와 정산 탭 */
async function checkSettlement(page, who) {
  await goTab(page, 'home');
  await page.waitForSelector('#view .stat.lagoon');
  const home = await text(page, '#view .stat.lagoon'), arrow = await page.$$eval('#view .stat.lagoon .s svg use', els => els.map(e => e.getAttribute('href')).join()); // 화살표는 글자가 아니라 선 아이콘, 읽어 주는 글은 따로
  check(home.includes('700,517') && home.includes('세윤네가 민아네에게 보낼 돈') && arrow === '#i-arrow' && !home.includes('→'), `${who}: 홈 정산 카드 = 세윤네 → 민아네 700,517원`);
  await goTab(page, 'money');
  await page.waitForSelector('#view .settle .flow');
  const flow = await page.$$eval('#view .settle .flow .who', els => els.map(e => e.textContent.trim()));
  const big = await text(page, '#view .settle .big .num');
  check(flow.join('→') === '세윤네→민아네' && big === '700,517원', `${who}: 정산 탭 = 세윤네 → 민아네 700,517원 (예전 ‘측’ 대신 쉬운 말)`);
  await goTab(page, 'home');
}
function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) { raw[o + 1 + x * 3] = (x * 255 / w) | 0; raw[o + 2 + x * 3] = (y * 255 / h) | 0; raw[o + 3 + x * 3] = 170; }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* 회원 탈퇴는 AI 서버의 POST /wallet/close 를 먼저 부름. 이 테스트는 함수 에뮬레이터 없이 도니 그 자리(5001)에 이 길만 있는 가짜를 둠 (진짜 함수와는 tests/ai.server.mjs) */
const aiServer = { calls: [], down: false, onClose: null, seen: null };
const aiStub = http.createServer(async (req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
  let uid = '';
  try { uid = JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1], 'base64url')).user_id; } catch (e) { /* 토큰이 없음 */ }
  const ok = req.method === 'POST' && req.url === '/demo-uritrip/asia-northeast3/ai/wallet/close' && !!uid;
  if (ok) { aiServer.calls.push({ uid }); if (!aiServer.down && aiServer.onClose) await aiServer.onClose(); }
  res.writeHead(!ok ? 404 : aiServer.down ? 500 : 200, { ...cors, 'content-type': 'application/json' });
  res.end(JSON.stringify(ok && !aiServer.down ? { wallet: { left: 0, top: 0, about: { basic: 0, smart: 0 } } } : { error: { code: ok ? 'internal' : 'not_found', message: 'stub' } }));
});
await new Promise((yes, no) => { aiStub.once('error', no); aiStub.listen(5001, '127.0.0.1', yes); });

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-first-run', `--host-resolver-rules=${BLOCK_REAL_HOSTS}, MAP uritrip.test 127.0.0.1`],
});
guardBrowser(browser);
let failed = null;
try {
  const [ctxL, ctxA, ctxB, ctxD, ctxC, ctxE, ctxK] = await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => browser.createBrowserContext()));
  // SMOKE_ONLY=daily | groups | friends | circles | polish | teams | map | order | plan2 | bookcost | currency | perms | modules2 | hub | attach | profile | region | transport | place | ads | heic | chat: 2단계 모임 기능 · 3단계 친구 · 4단계 다듬기 · 정산 팀 부분만 (개발 중 빨리 돌려 볼 때). 완료 기준은 늘 전체 실행
  const ONLY = (process.env.SMOKE_ONLY || '').split(',').filter(Boolean), only = k => !ONLY.length || ONLY.includes(k); // 쉼표로 여러 개, main = 이 파일의 앞부분만
  if (only('alerts')) {
    const ctx = await browser.createBrowserContext(), P = await open(ctx, `${BASE}?demo`, 'alerts');
    await P.bringToFront();await onHub(P);
    await P.evaluate(() => {
      saveLS('me','민아');
      const date=ymd(new Date(Date.now()+3*86400000));
      S.data.일정.push({여행:'세부',id:'al-new',제목:'해변에서 만나요',날짜:date,시간:'15:00'},
        {여행:'세부',id:'al-held',제목:'보류 표시 금지',날짜:date,시간:'16:00',보류:'예'});
      S.data.준비.push({여행:'세부',id:'al-prep',할일:'입국 서류',담당:'민아',기한:date},
        {여행:'세부',id:'al-finish',할일:'완료 표시 금지',담당:'민아',기한:date,상태:'완료'},
        {여행:'세부',id:'al-else',할일:'남의 담당 표시 금지',담당:'세윤',기한:date});
      persist();render();
    });
    const panel='.al-center.open', settings='.al-settings.open';
    const choose=async k=>{await tap(P,`[data-set-alert="${k}"]`);await sleep(150);};
    const back=async()=>{await P.keyboard.press('Escape');await sleep(400);};
    await P.waitForSelector('#alert-btn:not([hidden])');await tap(P,'#alert-btn'); await sheetReady(P,'.al-center.open [data-al=future]');await tap(P,'[data-al=future]');
    const list=()=>text(P,panel+' .sheet-b');
    check(await P.evaluate(()=>{
      const row=[...document.querySelectorAll('.al-line')].find(el=>el.textContent.includes('해변에서 만나요'));
      const g=S.data.여행.find(g=>g.여행==='세부');
      return row?.querySelector('.al-profile .cover')?.getAttribute('src')===new DOMParser().parseFromString(groupArt(g,true),'text/html').querySelector('img')?.getAttribute('src')
        && row.querySelector('.al-profile .al-sticker')?.getAttribute('src')==='icons/alerts/events.png';
    }),'예정 일정은 모임 프로필 사진과 시간 배지를 조합');
    check((await list()).includes('14:30') && (await list()).includes('해변에서 만나요') && (await list()).includes('입국 서류') && !(await list()).includes('표시 금지'), '예정 알림은 담당·완료·보류를 구분하고 기본 30분 전 시각을 표시');
    await tap(P,'.al-center .sheet-h [data-al=settings]');
    await sheetReady(P,'[data-set-alert=quiet]');
    const setting=key=>P.$eval('[data-set-alert="'+key+'"]',el=>el.getAttribute('aria-checked')==='true');
    check(await setting('preview') && !await setting('device'),'내용 표시는 처음부터 켜지고 기기 알림은 허용 전까지 꺼짐');
    await choose('preview');
    check(!await setting('preview') && !await setting('device'),'권한 요청 전에 알림 사진과 내용을 숨길 수 있음');
    await choose('mode-main');
    check(await P.evaluate(()=>!TripAlerts.enabled('feed') && TripAlerts.enabled('notice') && TripAlerts.enabled('tasks')), '중요만 선택하면 공지와 내 마감 알림을 유지');
    await choose('quiet');
    check(!!await P.$('input[data-field=from][value="22:00"]') && !!await P.$('input[data-field=to][value="08:00"]'), '자정을 넘는 방해 금지 시각 표시');
    await choose('pause');
    check((await text(P,settings)).includes('일시정지 해제'), '한 시간 쉬기와 해제');
    await choose('pause');await choose('kinds');
    await sheetReady(P,'[data-set-alert=type-feed]');
    check((await P.$$('[data-set-alert^="type-"]')).length===20,'세부 알림 종류 20개');
    await P.waitForFunction(()=>[...document.querySelectorAll('[data-set-alert^="type-"] .al-sticker')].filter(img=>img.naturalWidth>0).length===20);
    check(await P.evaluate(()=>new Set([...document.querySelectorAll('[data-set-alert^="type-"] .al-sticker')].map(img=>img.src)).size===20),'종류별 아이콘 20개가 모두 다르고 로드됨');
    await choose('type-feed');
    check(await P.evaluate(()=>TripAlerts.enabled('feed')), '알림 종류 하나만 다시 켜기');
    await back();await choose('groups');await sheetReady(P,'[data-gid="trip-cebu"][data-level="off"]');
    await tap(P,'[data-gid="trip-cebu"][data-level="off"]');
    check(await P.evaluate(()=>!TripAlerts.enabled('feed','trip-cebu') && TripAlerts.enabled('feed','other')), '모임별 끄기가 다른 모임에 영향 없음');
    await tap(P,'[data-gid="trip-cebu"][data-level="base"]');await back();await choose('times');
    await sheetReady(P,'[data-field=lead]');await P.select('select[data-field=lead]','10');
    await back();await back();
    check((await list()).includes('14:50'), '10분 전으로 바꾼 시간을 즉시 반영');
    await closeSheets(P);
    await P.reload();await onHub(P);await P.waitForSelector('#alert-btn:not([hidden])');await tap(P,'#alert-btn');await sheetReady(P,'.al-center.open [data-al=future]');await tap(P,'[data-al=future]');
    check((await list()).includes('14:50'), '새로고침 뒤에 알림 설정 유지');
    await P.evaluate(()=>[...document.querySelectorAll('.al-line')].find(e=>e.textContent.includes('해변에서 만나요')).click());
    await P.waitForFunction(()=>S.tab==='plan' && S.trip==='세부' && !overlays.length);
    ok('예정 알림에서 원래 모임 일정으로 이동');
    await toHub(P);
    const checkPreview=async saved=>{
      if(saved)await P.evaluate(p=>saveLS('alerts-v1:demo',p),saved);
      await P.reload();await onHub(P);
      await P.evaluate(()=>TripAlerts.settings());await sheetReady(P,'[data-set-alert=preview]');
      return setting('preview');
    };
    check(!await checkPreview(),'직접 끈 내용 표시는 새로고침 뒤에도 유지');
    check(await checkPreview({preview:false,device:'',mode:'main'}),'이전 버전에서 알림 사용 전 자동 저장한 값은 새 기본값을 적용');
    check(!await checkPreview({preview:false,device:'',since:1234}),'이전 버전에서 연결한 적이 있는 기기의 숨김 설정 유지');
    await choose('preview');
    check(await checkPreview(),'내용 표시를 다시 켠 선택도 유지');
    await ctx.close();
  }
  if (only('tabs')) {
    const ctx = await browser.createBrowserContext(), P = await open(ctx, `${BASE}?demo`, 'tabs');
    await onHub(P);
    await P.evaluate(() => {
      saveLS('me', '민아');
      S.data.준비.push(
        { id: 'head-test', 여행: '세부', 그룹: '출국 전 구매', 할일: '', 담당: '민아' },
        { id: 'check-test', 여행: '세부', 그룹: '', 할일: '여권', 각자: '예', 체크: { 세윤: true } });
      Object.assign(S.data.준비.find(r => r.id === 'todo-03'), { 담당: '세윤' });
      S.data.여행.push({ ...S.data.여행[0], id: 'tabs-2', 여행: '강릉', 이름: '강릉', 시작일: '2036-09-30', 종료일: '2036-10-01', coverPhoto: 'rail', feedPhoto: 'coast' });
      render();
    });
    check(!!await P.$('.gc-main[data-trip="강릉"] .rail') && !!await P.$('.jump[data-trip="강릉"] .coast'), '두 번째 모임의 커버와 피드 사진을 각각 표시');
    await openCard(P, '세부');
    check((await text(P, '.hero-progress [data-tab="book"]')).includes('4/6'), '모임 홈에 전체 예약 진행률');
    await tap(P, '.hero-progress [data-tab="book"]');
    await tap(P, '.bk-pending [data-bkt="항공"]');
    check(await P.evaluate(() => S.seg === '항공' && document.activeElement === document.querySelector('.bk.air') && document.querySelector('#fab-label').textContent === '교통 추가'), '미완료 예약으로 이동하면 해당 탭의 첫 예약에 초점이 가고 추가 버튼도 바뀜');
    await tap(P, '[data-seg="숙소"]');
    check((await text(P, '.bk-dates')).includes('2박') && !!await P.$('.bk-title .s-완료'), '체크인과 체크아웃 사이 숙박 일수, 제목 옆 완료 표시');
    await goTab(P, 'home');
    await P.evaluate(() => setClosedGroups(['출국 전 구매']));
    await tap(P, '[data-key="h-todo"] [data-group="출국 전 구매"]');
    check(!!await P.$('.grp-tog[aria-expanded=true]'), '홈에서 누른 준비 그룹이 접혀 있으면 펼침');
    check(await P.$eval('.grp-tog', b => b.querySelector('.grp-meta .pav')?.textContent === '민' &&
      b.getAttribute('aria-label').includes('담당 민아') && b.querySelector('.grp-meta').getBoundingClientRect().top >= b.querySelector('b').getBoundingClientRect().bottom),
    '그룹 제목 아래 담당자 표시, 사진이 없으면 이름 첫 글자');
    await tap(P, '[data-filter="mine"]');
    const visible = () => P.$$eval('#view .row[data-key^="todo-"]', es => es.map(e => e.dataset.key.slice(5)).sort().join());
    check((await visible()) === 'check-test,todo-01,todo-02', '내 할 일에 각자 준비물과 그룹 담당, 내 담당을 포함하고 다른 사람 지정 항목은 제외');
    await tap(P, '[data-action="toggle"][data-id="todo-02"]');
    await P.waitForFunction(() => itemDone(rowsOf('준비').find(r => r.id === 'todo-02')));
    check((await visible()) === 'check-test,todo-01' && !await P.$('.grp-tog'), '끝낸 항목이 필터에서 바로 사라지고 빈 그룹도 사라짐');
    await tap(P, '[data-filter="left"]');
    check((await visible()) === 'check-test,todo-01,todo-03' && (await text(P, '.grp-tog')).includes('1/2'), '남은 일에서도 그룹 전체 진행률 유지');
    await tap(P, '[data-filter="all"]');
    check((await visible()).split(',').length === 4, '전체에서 완료한 항목도 다시 표시');
    await P.waitForFunction(() => !S.pending);
    for (const tab of ['prep', 'plan']) {
      await goTab(P, tab);
      check(!!await P.$(`#view .help-t[data-help="${tab}"] use[href="#i-guide"]`) && await helpSweep(P, tab, '#view') > 0,
        `${tab} 탭의 책 아이콘 도움말, 클릭과 키보드로 열고 닫으면 초점 복귀`);
    }
    await P.keyboard.press('Enter'); await sheetReady(P, '.ov.open #help-sheet');
    check(await P.evaluate(() => { render(); return document.querySelector('#view [data-help=plan]').getAttribute('aria-expanded') === 'true'; }),
      '화면이 다시 그려져도 도움말의 열림 상태를 유지');
    await P.keyboard.press('Escape'); await P.waitForFunction(() => !overlays.length && document.activeElement.matches('[data-help=plan][aria-expanded=false]'));
    for (const tab of ['prep', 'money', 'book']) {
      await goTab(P, tab);
      for (const width of [320, 360, 390, 430]) {
        await P.setViewport({ width, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        await sleep(100);
        check(await P.evaluate(() => {
          const r = document.querySelector('.toolstrip .seg').getBoundingClientRect(), b = document.querySelector('#fab').getBoundingClientRect();
          return document.documentElement.scrollWidth <= innerWidth && b.left >= r.right && b.width >= 44 && b.right <= innerWidth &&
            [...document.querySelectorAll('.toolstrip button')].every(x => x.offsetHeight >= 44 && x.offsetWidth >= 44);
        }), `${width}px ${tab} 바로가기와 추가 버튼 영역 분리, 터치 크기`);
      }
    }
    await goTab(P, 'money'); await tap(P, '[data-part="costs"]');
    await P.waitForSelector('[data-part="costs"][aria-current]');
    await tap(P, '[data-part="result"]');
    await P.waitForFunction(() => scrollY < 2 && document.querySelector('[data-part="result"][aria-current]'));
    ok('정산 결과와 비용 내역 왕복');
    await goTab(P, 'feed');
    const first = '#fab.first-post', body = '.ov.open textarea[name=text]';
    check((await text(P, first)) === '첫 글 쓰기' && !await P.$('#view [data-action="compose"]'), '빈 피드에 글쓰기 한 곳');
    await tap(P, first); await sheetReady(P, body); await P.type(body, '함께 출발'); await P.keyboard.press('Escape'); await sleep(420);
    check((await text(P, first)) === '쓰던 글 이어 쓰기', '창을 뒤로 닫으면 피드의 글쓰기 버튼이 이어 쓰기로 바뀜');
    await tap(P, first); await sheetReady(P, body);
    check(await P.$eval(body, e => e.value === '함께 출발'), '초안 복원');
    await tap(P, '.ov.open [data-ok]'); await viewHas(P, '함께 출발');
    await P.waitForSelector('.post.words');
    check((await text(P, '.composer')).includes('사진이나 이야기 남기기') && !await P.$(first), '첫 글을 올린 뒤 글쓰기 칸과 게시물 표시');
    for (const width of [320, 360, 390, 430]) {
      await P.setViewport({ width, height: 620, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await sleep(100);
      check(await P.evaluate(() => {
        const fab = document.querySelector('#fab').getBoundingClientRect();
        const bar = document.querySelector('.feed-head').getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth && fab.top >= bar.top - 1 && fab.bottom <= bar.bottom + 1 &&
          [...document.querySelectorAll('.feed-head button')].every(b => b.getBoundingClientRect().right <= fab.left && b.offsetWidth >= 44);
      }), `${width}px 글·앨범·토픽 옆에 글쓰기 버튼을 배치해 본문을 가리지 않음`);
    }
    await tap(P, '[data-m="album"]');
    check(!!await P.$('#fab.at-tools') && !await P.$('.feed-manage') && !!await P.$('[data-m="album"][aria-selected="true"]'), '앨범에도 상단 글쓰기 버튼 유지');
    await ctx.close();
  }
  if (only('main')) {

  /* ── 로그인 화면 ── */
  const L = await open(ctxL, `${BASE}?emu`, 'login');
  await L.waitForSelector('#gate:not([hidden]) [data-action="login"]');
  check(await L.$eval('#app', el => el.hidden), '로그인 전에는 앱 화면이 가려지고 Google 로그인 버튼이 보임');
  check(await L.evaluate(() => !!FIREBASE_CONFIG.projectId && FIREBASE_CONFIG.projectId !== 'demo-uritrip') && await onEmulator(L),
    '?emu 가 index.html 의 실제 설정보다 먼저: 앱은 에뮬레이터 프로젝트(demo-uritrip)에 붙음');

  // 브랜드 티켓: 로고 · 앱 이름 · 한 줄 소개 + 절취선 아래 할 수 있는 일 세 줄 (예시 데이터 없음)
  const gb = await L.evaluate(() => ({
    feats: [...document.querySelectorAll('#gate .gate-tk .gate-feats .gf')].map(li => ({ t: li.querySelector('b').textContent, d: li.querySelector('.body span').textContent, ic: !!li.querySelector('svg.i use') })),
    brand: document.querySelector('#gate .gate-brand h1').textContent, logo: !!document.querySelector('#gate .gate-brand svg.logo use[href="#i-logo"]') && !!document.getElementById('i-logo'), tag: document.querySelector('#gate .gate-top p').textContent,
    gone: ['#pv-track', '.pv', '.pv-dot', '.pv-play', '[data-action="explore"]', '#xbar'].filter(q => document.querySelector(q)),
    leftovers: ['PV', 'PV_SLIDES', 'SEED', 'SEED_MEET', 'EXPLORE', 'demoSeed', 'upgradeDemo', 'previewArt'].filter(k => (0, eval)(`typeof ${k}`) !== 'undefined'),
    seedHere: !!window.__uritripSeed, seedApp: !!testSeed(),
    gateText: document.querySelector('#gate').textContent,
  }));
  check(gb.feats.map(f => f.t).join('|') === '일정과 지도|정산|함께 쓰기' && gb.feats.every(f => f.d && f.ic),
    '로그인 화면: 브랜드 티켓 꼬리에 할 수 있는 일 세 줄(일정과 지도 · 정산 · 함께 쓰기), 줄마다 선 아이콘과 한 줄 설명', gb.feats);
  check(gb.brand === '우리 모임' && gb.logo === true && gb.tag === '여행도, 정기 모임도 일행과 같이 정리해요', '로그인 화면: 앱 이름 ‘우리 모임’ · 로고(홈 화면 아이콘 그림) · 한 줄 소개', { brand: gb.brand, logo: gb.logo, tag: gb.tag });
  check(!gb.gone.length && !gb.leftovers.length, '로그인 화면: 예시 미리보기(넘기기 점 · 멈춤) · 둘러보기 버튼 · 둘러보기 띠가 없고, 앱에 예시 데이터 상수도 없음', gb);
  check(gb.seedHere && gb.seedApp && !samplesIn(gb.gateText).length,
    '로그인 화면: 테스트 예시 데이터를 넣어 둔 페이지여도 예시 이름 · 장소 · 금액(세부, 민아, 700,517 …)이 보이지 않음', samplesIn(gb.gateText));
  const lt = await text(L, '#gate .gate-panel');
  check(lt.includes('처음이면 자동으로 가입돼요. 비밀번호는 필요 없어요.') && lt.includes('Google 계정의 이름, 이메일, 프로필 사진만 받아요') && !lt.includes('둘러보기'),
    '로그인 화면: 가입 안내 · 받는 정보 안내 (로그인 없이 둘러보기는 없음)');
  await noSideScroll(L, '로그인 화면');
  await fits(L, '로그인 화면');
  // 눕힌 폰: 로고 · 이름 · 소개가 겹치지 않고 로그인 버튼이 스크롤 없이 다 보임
  for (const [w, h] of [[640, 360], [844, 390], [932, 430]]) {
    await phone(L, w, h); await sleep(150);
    const g = await L.evaluate(() => { const r = s => { const x = document.querySelector(`#gate ${s}`).getBoundingClientRect(); return [x.top, x.bottom, x.left, x.right]; }; return { h: innerHeight, y: document.querySelector('#gate').scrollTop + scrollY, seq: ['.gate-brand svg', '.gate-brand h1', '.gate-top p', '[data-action="login"]'].map(r) }; });
    const [lg, nm, tg, bt] = g.seq; // 로고와 이름은 한 줄에 나란히, 소개와 로그인 버튼은 그 아래로
    check(g.y === 0 && lg[0] >= 0 && nm[0] >= 0 && (nm[2] >= lg[3] || nm[0] >= lg[1]) && tg[0] >= Math.max(lg[1], nm[1]) - 1 && bt[0] >= tg[1] && bt[1] <= g.h, `눕힌 폰 ${w}×${h}: 로고 · 이름 · 소개가 겹치지 않고 로그인 버튼이 첫 화면에 다 보임`, g);
  }
  await phone(L); await sleep(150);
  await shots3(L, 'gate-login');

  // 개인정보·데이터 안내: 로그인 화면의 안내 줄에서 열리고, ‘뒤로’로 닫힘
  check(await L.$eval('#gate button.gate-note[data-action="privacy"]', el => el.getBoundingClientRect().height >= 44 && el.textContent.includes('안내')), '로그인 화면: 받는 정보 줄을 누르면 개인정보·데이터 안내 (44px 이상)');
  await tap(L, '#gate [data-action="privacy"]');
  await sheetReady(L, '.ov.open .doc');
  // 섹션마다 제목 + 한 줄 요약 + ?(자세한 내용) → 화면 글과 다섯 섹션의 도움말을 모두 읽어서 같은 내용을 확인
  const pvKeys = await L.$$eval('.ov.open .doc .pv-sec [data-help]', els => els.map(e => e.dataset.help));
  let pv1 = await text(L, '.ov.open .sheet');
  for (const k of pvKeys) pv1 += ` ${await helpText(L, `.ov.open [data-help="${k}"]`)}`;
  check(pvKeys.length === 5 && ['무엇을 어디에 저장하나요', 'Google Cloud Firestore(서울 리전)', '누가 볼 수 있나요', '그 모임의 멤버만', 'AI 키는 기본으로 이 기기에만', '내가 고른 AI 회사', '내 데이터 내보내기', '회원 탈퇴', '방문 분석 도구를 쓰지 않아요', '광고는 안드로이드 앱에만 있어요', '광고 ID와 기기 정보', '웹에는 광고가 없어요'].every(s => pv1.includes(s)),
    '개인정보·데이터 안내: 섹션 5개마다 ? · 저장 위치(서울) · 누가 보는지 · AI 키와 전송 내용 · 내보내기·탈퇴 방법 · 분석 없음 · 광고는 앱에만', pvKeys);
  await noSideScroll(L, '개인정보 안내');
  await shots(L, 'privacy');
  await shotsAt(L, 'privacy', 360, 640);
  await L.goBack();
  await L.waitForFunction(() => !overlays.length && !document.querySelector('.ov.open') && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'));
  ok('개인정보 안내는 ‘뒤로’로 닫히고 로그인 화면은 그대로');

  // 로그인 버튼: 누르는 동안 · 창을 닫음 · 주소가 허용 안 됨 · 팝업 막힘 → 화면 넘기기도 실패 · 오프라인
  await stubLogin(L, { fail: 'auth/popup-closed-by-user', delay: 900 });
  await tap(L, '#gate [data-action="login"]');
  check(await L.evaluate(() => { const b = document.querySelector('#gate [data-action="login"]'); return b.disabled && b.getAttribute('aria-busy') === 'true' && !!b.querySelector('.spin') && b.textContent.includes('Google 창을 여는 중…'); }),
    '로그인 버튼: 누르면 빙글이와 ‘Google 창을 여는 중…’, 끝날 때까지 다시 못 누름');
  await L.waitForSelector('#gate .gate-err.info');
  check(await L.evaluate(() => { const e = document.querySelector('#gate .gate-err'); const b = document.querySelector('#gate [data-action="login"]'); return e.getAttribute('role') === 'alert' && e.textContent.includes('로그인 창이 닫혔어요') && !!e.querySelector('[data-action="login-retry"]') && !b.disabled && b.textContent.includes('Google로 계속하기'); }),
    '창을 닫으면: 버튼 아래에 ‘로그인 창이 닫혔어요’ + 다시 시도, 버튼은 원래대로');
  await stubLogin(L, { fail: 'auth/unauthorized-domain', delay: 30 });
  await tap(L, '#gate [data-action="login-retry"]');
  await L.waitForFunction(() => { const e = document.querySelector('#gate .gate-err:not(.info)'); return e && e.textContent.includes('이 주소에서는 아직 로그인할 수 없어요') && e.textContent.includes('127.0.0.1'); });
  ok('다시 시도 → 허용되지 않은 주소: ‘이 주소에서는 아직 로그인할 수 없어요’와 주소를 알려 줌');
  await stubLogin(L, { fail: 'auth/popup-blocked', redirectFail: 'auth/internal-error', delay: 30 });
  await tap(L, '#gate [data-action="login-retry"]');
  await L.waitForFunction(() => loginCalls.some(c => c.kind === 'redirect') && !document.querySelector('#gate [data-action="login"]').disabled && document.querySelector('#gate .gate-err'));
  check(await L.evaluate(() => document.querySelector('#gate .gate-err').textContent.includes('로그인하지 못했어요') && !sessionStorage.getItem('uritrip:v1:redirect')),
    '팝업이 막히면 화면을 넘기는 방식으로 다시 하고, 그것도 실패하면 이유 · 다시 시도를 보여 주고 버튼을 되살림');
  L.offline = true;
  await L.setOfflineMode(true);
  await stubLogin(L, { fail: 'auth/internal-error' });
  await tap(L, '#gate [data-action="login-retry"]');
  await L.waitForFunction(() => document.querySelector('#gate .gate-err').textContent.includes('인터넷에 연결되어 있지 않아요'));
  check(await L.evaluate(() => !loginCalls.length), '오프라인이면 Google 창을 열지 않고 ‘인터넷에 연결되어 있지 않아요’');
  await L.setOfflineMode(false);
  await sleep(300);
  L.offline = false;
  await stubLogin(L, { fail: 'auth/unauthorized-domain', delay: 30 });
  await tap(L, '#gate [data-action="login-retry"]');
  await L.waitForSelector('#gate .gate-err:not(.info)');
  await noSideScroll(L, '로그인 화면(오류 안내)');
  await fits(L, '로그인 화면(오류 안내)');
  await shots3(L, 'gate-error');


  /* ── A: 로그인 → 빈 화면 → 테스트 예시(세부) ── */
  const A = await open(ctxA, `${BASE}?emu&as=alice`, 'A');
  await signedIn(A);
  await A.waitForSelector('#view .hub-empty [data-action="new-group"]');
  check(await A.evaluate(() => getMe() === 'Alice' && Account.uid() === FB.user.uid) && await onEmulator(A), 'A: 에뮬레이터 계정으로 로그인(demo-uritrip), 닉네임은 Google 이름');
  const emptyT = await text(A, '#view');
  check(await A.evaluate(() => S.hub && !document.querySelector('[data-action="seed-trip"]') && document.querySelectorAll('#view .hub-empty .btn:not([data-action="ai-trip"])').length === 1) && emptyT.includes('아직 모임이 없어요') && emptyT.includes('새 모임 만들기') && !samplesIn(emptyT).length,
    'A: 모임이 없으면 ‘내 모임’ 빈 화면에 새 모임 만들기 하나 (예시로 시작하는 버튼 · 예시 이름 없음)', samplesIn(emptyT));
  await noSideScroll(A, '빈 화면');
  await shots(A, 'empty');
  await shotsAt(A, 'empty', 360, 640);
  // 예시 모임은 테스트 전용 길로만 만듦 (화면에는 없음): 넣어 둔 테스트 예시의 세부 여행
  await A.evaluate(() => seedTrip());
  await A.waitForSelector('#view .stat.lagoon');
  await synced(A);
  check(await A.evaluate(() => S.data.여행.length === 1 && isOwner(curTrip()) && kindOf(curTrip()) === 'trip' && modulesOf(curTrip()).join() === 'plan,book,feed,money,prep' && S.data.일정.length > 0 && S.data.비용.length > 0), 'A: 테스트 예시의 세부 여행이 만들어지고(종류 여행 · 기능 5개) 서버에 올라감');
  const seedDoc = fields((await restGet(`groups/${await A.evaluate(() => S.trip)}`)).doc);
  check(seedDoc.kind === 'trip' && seedDoc.modules.join() === 'plan,book,feed,money,prep' && Array.isArray(seedDoc.admins) && !seedDoc.admins.length && seedDoc.owner === await A.evaluate(() => myUid()),
    'Firestore: groups/{id} 에 kind · modules · admins(빈 목록) · owner 가 저장됨 (예전 trips 컬렉션은 안 씀)');
  check(!(await restList('trips')).length, 'Firestore: trips 컬렉션에는 아무것도 쓰지 않음');
  await checkSettlement(A, 'A');
  await noSideScroll(A, '홈', false);
  await shots(A, 'home');
  const seedId = await A.evaluate(() => S.trip);

  /* ── A: 새 모임 만들기 → 템플릿 고르기 → 여행 폼 ── */
  await toHub(A);
  check(await A.evaluate(() => groupPushed === false && S.hub), 'A: 맨 위 ‘내 모임’ 버튼으로 첫 화면에 돌아감');
  await tap(A, '#view .hub-top [data-action="new-group"]');
  await sheetReady(A, '.ov.open .tpls');
  const tpl = await A.evaluate(() => [...document.querySelectorAll('.ov.open .tpl')].map(b => ({ k: b.dataset.kind, t: b.querySelector('b').textContent, d: b.querySelector('.d').textContent, mods: b.querySelector('.mods').textContent, art: (b.querySelector('.art img.cover') || { getAttribute: () => '' }).getAttribute('src') === `img/cover-${b.dataset.kind}.webp` })));
  check(tpl.length === 4 && tpl[0].k === 'trip' && tpl[0].t === '여행' && tpl[1].k === 'meetup' && tpl[1].t === '간단 모임' && tpl[2].k === 'event' && tpl[2].t === '행사' && tpl[3].k === 'daily' && tpl[3].t === '일상' && tpl.every(x => x.d && x.art)
    && ['공지', '투표', '참석', '일정', '피드', '더치페이', '공유함'].every(m => tpl[1].mods.includes(m)) && !tpl[1].mods.includes('예약') && !tpl[1].mods.includes('회비') && ['역할 분담', '참석', '더치페이'].every(m => tpl[2].mods.includes(m)),
    '템플릿 고르기: 여행 / 간단 모임 / 행사 / 일상 카드 — 한 줄 설명 · 그 종류의 커버 그림 · 켜질 기능', tpl);
  await noSideScroll(A, '템플릿 고르기');
  await shots(A, 'picker');
  await shotsAt(A, 'picker', 360, 640);
  await tap(A, '.ov.open .tpl[data-kind="trip"]');
  await sheetReady(A, '.ov.open form[data-form="edit"] input[name="이름"]');
  check(await A.evaluate(() => document.querySelector('.ov.open .sheet-h h3').textContent === '새 여행' && !!document.querySelector('.ov.open input[name="환율"]')), '여행 폼: 제목 ‘새 여행’, 여행 칸(환율 등) 그대로');
  const newTripForm = await A.evaluate(() => { const f = document.querySelector('.ov.open form[data-form="edit"]'); return { names: [...f.querySelectorAll('[name]')].map(e => e.name).filter(n => n !== '환율자동').join(), s: f.querySelector('input[name="시작일"]').value, e: f.querySelector('input[name="종료일"]').value }; });
  check(newTripForm.names === '이름,시작일,종료일,지역,외화,환율' && !newTripForm.s && !newTripForm.e, '새 여행 폼: 이름 · 날짜(비어 있음, 당일 여행이 저절로 생기지 않음) · 국내/해외 · 현지 통화만 (인원 · 멤버 · 정산 단위 · 메모 없음)', newTripForm);
  await A.type('.ov.open input[name="이름"]', '스모크 여행');
  await A.evaluate(() => {
    const f = document.querySelector('.ov.open form[data-form="edit"]');
    for (const [k, v] of [['시작일', '2027-03-01'], ['종료일', '2027-03-04']]) {
      const el = f.querySelector(`input[name="${k}"]`);
      if (!el.value) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
    }
  });
  await tap(A, '.ov.open [data-choice="지역"] .opt[data-v="해외"]'); // 국내인지 해외인지는 꼭 고름 (자세한 흐름은 tests/smoke.region.mjs)
  await tap(A, '.ov.open [data-save]');
  await A.waitForFunction(() => S.data.여행.some(t => t.이름 === '스모크 여행') && curTrip().이름 === '스모크 여행');
  await synced(A);
  const tripId2 = await A.evaluate(() => S.trip);
  check(await A.evaluate(() => isOwner(curTrip()) && curTrip().inviteCode.length >= 20 && !FB.fresh.size && !S.hub), 'A: 폼으로 새 여행을 만들고 서버에 올라감, 만든 여행이 바로 열림');
  /* 새 여행 홈: 처음 할 일 · 비용 폼의 낸 사람 기본값 · 새 일정의 날짜 기본값 */
  await A.waitForSelector('#view [data-key="h-start"]');
  const start0 = await A.evaluate(() => ({ ks: [...document.querySelectorAll('#view [data-start]')].map(b => b.dataset.start).join(), done: document.querySelector('#view').textContent.includes('할 일을 모두 끝냈어요'), stats: !!document.querySelector('#view .stats') }));
  check(start0.ks === 'invite,plan,cost' && !start0.done && !start0.stats, '새 여행 홈: 처음 할 일 세 줄(일행 초대 · 첫 일정 · 첫 비용) · 할 일이 0개면 ‘모두 끝냈어요’가 아님 · 빈 요약 칸(현장 지불 · 정산 없음)은 숨김', start0);
  await A.waitForFunction(() => members(curTrip()).includes(myNameIn(curTrip())), { timeout: 20000 }); // 내 이름이 여행 멤버에 들어간 뒤(fixMe)
  await tap(A, '#view [data-start="plan"]');
  await sheetReady(A, '.ov.open input[name="제목"]');
  const planF = await A.evaluate(() => { const f = document.querySelector('.ov.open form[data-form="edit"]'); const ks = [...f.querySelectorAll('input[name], textarea[name]')].map(e => e.name); return { date: f.querySelector('input[name="날짜"]').value, first: ks[0], last: ks[ks.length - 1], start: curTrip().시작일 }; });
  check(planF.date === planF.start && planF.date !== '2026-12-11' && planF.first === '제목' && planF.last === '보류', '새 일정 폼: 날짜 기본값 = 여행 첫날(오늘이 여행 밖이면) · 제목이 맨 위 · 보류 스위치는 맨 아래', planF);
  await closeSheets(A);
  await tap(A, '#view [data-start="cost"]');
  await sheetReady(A, '.ov.open [data-choice="결제자"]');
  const payer = await A.evaluate(() => ({ v: document.querySelector('.ov.open input[name="결제자"]').value, me: myNameIn(curTrip()), lab: document.querySelector('.ov.open [data-choice="결제자"]').closest('.field').querySelector('.f-label').textContent }));
  check(payer.v && payer.v === payer.me && payer.lab === '낸 사람', '비용 폼: 낸 사람 기본값 = 나(미정이면 정산에서 조용히 빠져서) · 칸 이름 ‘낸 사람’', payer);
  await A.type('.ov.open input[name="항목"]', '첫 비용');
  await A.type('.ov.open input[name="금액"]', '1000');
  await tap(A, '.ov.open [data-save]');
  await A.waitForFunction(() => !document.querySelector('#view [data-start="cost"]') && !!document.querySelector('#view [data-start="plan"]'));
  ok('처음 할 일: 비용을 적으면 ‘첫 비용 적기’ 줄이 사라짐 (데이터로 판단, 따로 저장 없음)');
  await openCard(A, seedId);

  /* ── A: 내 계정에만 보이는 문서 (Account) ── */
  const priv = await A.evaluate(async () => {
    const a = await Account.getPrivate('ai');
    await Account.setPrivate('ai', { k: 'v' });
    const b = await Account.getPrivate('ai');
    await Account.setPrivate('ai', null);
    const c = await Account.getPrivate('ai');
    return [a, b && b.k, c];
  });
  check(priv[0] === null && priv[1] === 'v' && priv[2] === null, 'A: Account.getPrivate/setPrivate (없으면 null · 저장 · null 로 삭제)');

  /* ── A: 설정 · 친구 초대 ── */
  await tap(A, '[data-action="settings"]');
  await sheetReady(A, '.ov.open .acct');
  const setText = await text(A, '.ov.open .sheet');
  check(setText.includes('alice@example.com') && setText.includes('로그아웃') && setText.includes('친구 초대'), 'A: 설정에 내 계정 · 로그아웃 · 친구 초대가 있음');
  await noSideScroll(A, '설정');
  await shots(A, 'settings');
  await tap(A, '.ov.open [data-act="invite"]');
  await sheetReady(A, '.ov.open .inv-link');
  const invite = await text(A, '.ov.open .inv-link');
  check(new RegExp(`^${BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?join=${seedId}\\.[\\w-]{20,}&t=세부&by=Alice$`).test(decodeURIComponent(invite)), 'A: 초대 링크가 <주소>?join=<여행id>.<초대코드>&t=<여행 이름>&by=<보낸 사람> 모양');
  await noSideScroll(A, '친구 초대');
  await shots(A, 'invite');
  // 도움말: 줄 맨 앞의 굵은 말만 제목 한 줄, 문장 가운데의 모임 이름은 문장 안에 (‘세부 여행을’)
  await tap(A, '.ov.open [data-help="invite"]');
  await sheetReady(A, '#help-sheet .help-row');
  const invHelp = await A.$$eval('#help-sheet .help-row b', l => l.map(b => ({ t: b.textContent, d: getComputedStyle(b).display })));
  check(invHelp[0].d === 'block' && invHelp[1].t === '세부' && invHelp[1].d === 'inline' && (await text(A, '#help-sheet')).includes('로그인하면 세부 여행을 함께 보고'), '초대 도움말: 문장 가운데의 모임 이름에서 줄이 끊기지 않음', invHelp);
  await closeSheets(A);

  /* ── 초대 링크로 연 로그인 화면 ── */
  await L.goto(`${invite}&emu`, { waitUntil: 'domcontentloaded' });
  await L.waitForSelector('#gate:not([hidden]) [data-action="login"]');
  check(await L.evaluate(() => MODE === 'live' && !FB.user) && await onEmulator(L),
    '로그인 안 한 탭에서 초대 링크(?join=)를 열면 로그인 화면으로');
  check((await text(L, '#gate .inv-t')) === 'Alice님이 세부 여행에 초대했어요' && (await L.$eval('#gate .inv-t b', el => el.textContent)) === '세부'
    && !(await L.evaluate(() => /join=|[?&]t=|by=/.test(location.search))), '초대 링크로 열면 ‘Alice님이 세부 여행에 초대했어요’(여행 이름은 굵게, 따옴표 없이), 주소에서 초대 정보는 지워짐');
  await noSideScroll(L, '로그인 화면(초대)');
  await fits(L, '로그인 화면(초대)');
  await shots3(L, 'gate-invite');
  // 초대 + 기억한 계정 + 로그인 창 닫힘: 낮은 화면에서도 소개 글과 할 수 있는 일이 겹치지 않고, 눕힌 폰은 넘치는 만큼 스크롤
  await L.evaluate(() => { saveLS('last', { name: '민아', email: 'mina@example.com', photo: 'av:2' }); FB.loginErr = authErr({ code: 'auth/popup-closed-by-user' }); renderGate(); });
  await fits(L, '로그인 화면(초대, 계정 기억, 오류)');
  const gateLow = [];
  for (const err of [true, false]) {
    if (!err) await L.evaluate(() => { FB.loginErr = null; renderGate(); });
    for (const [w, h] of [[360, 640], [360, 560], [740, 360]]) {
      await phone(L, w, h);
      await sleep(150);
      gateLow.push(await L.evaluate(() => {
        const g = document.querySelector('#gate'), box = s => g.querySelector(s).getBoundingClientRect(), f = box('.gate-feats');
        return { at: `${innerWidth}×${innerHeight}`, logo: Math.round(box('.gate-brand svg').top + g.scrollTop), gap: f.height ? Math.round(f.top - box('.gate-top p').bottom) : 0, panel: Math.round(box('.gate-panel').top - box('.gate-tk').bottom), scroll: g.scrollHeight + 1 >= Math.round(box('.gate-panel').bottom + g.scrollTop) };
      }));
    }
  }
  check(gateLow.every(r => r.logo >= 0 && r.gap >= 0 && r.panel >= 0 && r.scroll), '초대 로그인 화면은 낮거나 눕힌 폰에서도 로고가 잘리거나 글이 겹치지 않음', gateLow);
  await phone(L);
  await L.evaluate(() => { delLS('last'); FB.loginErr = null; renderGate(); });
  // 초대 링크의 t · by 는 꾸밈일 뿐: 태그·스크립트는 글자로만, 길이는 잘림, 둘 다 없으면 기본 문구
  const rlo = String.fromCharCode(0x202e);
  await L.goto(`${BASE}?emu&join=${seedId}.${'x'.repeat(22)}&t=${encodeURIComponent(`<img src=x onerror="window.hacked=1">${'가'.repeat(80)}`)}&by=${encodeURIComponent(`<b>말로리</b>${rlo}`)}`, { waitUntil: 'domcontentloaded' });
  await L.waitForSelector('#gate .inv-t');
  await sleep(400);
  const probe = await L.evaluate(() => ({ hacked: window.hacked, tags: document.querySelectorAll('#gate .gate-inv img, #gate .gate-inv b b, #gate img[src="x"]').length, t: document.querySelector('#gate .inv-t').textContent, name: document.querySelector('#gate .inv-t b').textContent }));
  check(!probe.hacked && !probe.tags && probe.t.startsWith('<b>말로리</b>님이 <img src=x onerror=') && !probe.t.includes(rlo) && [...probe.name].length === 40,
    '초대 링크의 t · by 는 글자로만 보이고(태그 · 스크립트 안 됨, 보이지 않는 방향 글자 제거) 여행 이름은 40자에서 잘림');
  await L.goto(`${BASE}?emu&join=${seedId}.${'y'.repeat(22)}`, { waitUntil: 'domcontentloaded' });
  await L.waitForSelector('#gate .inv-t');
  check((await text(L, '#gate .inv-t')) === '여행에 초대받았어요', '예전 모양의 초대 링크(t · by 없음)는 기본 초대 문구');

  /* ── B: 초대 링크로 참여 ── */
  const B = await open(ctxB, `${invite}&emu&as=bob`, 'B');
  await signedIn(B);
  await B.waitForFunction(id => S.trip === id && S.data.여행.some(t => t.id === id) && FB.loaded.has(id), {}, seedId);
  check(await B.evaluate(() => S.data.여행.length === 1 && !isOwner(curTrip())), 'B: 초대 링크로 A의 여행에 참여 (B의 여행은 그것 하나)');
  await B.waitForSelector('#view .stat.lagoon');
  await checkSettlement(B, 'B');
  await A.waitForFunction(() => curTrip().memberUids.length === 2 && Object.values(curTrip().people).some(p => p.name === 'Bob'));
  ok('A: 멤버에 B가 바로 보임');

  // 화면을 열지 않은 쪽에만 표시하고 활동 요약을 읽어도 실제 항목은 변경하지 않는다.
  await A.evaluate(()=>fbSend(activityWrites(S.trip,['book'],{force:true})));
  await B.waitForFunction(()=>newsOf(curTrip()).includes('book'));
  await B.bringToFront();await tap(B,'#alert-btn');await sheetReady(B,'.al-center.open .al-line.fresh');
  check((await text(B,'.al-center')).includes('예약에 새 소식'), '다른 멤버가 바꾼 예약 알림이 도착');
  check(await A.evaluate(()=>!newsOf(curTrip()).includes('book')), '내가 바꾼 예약의 중복 알림 없음');
  await tap(B,'.al-center [data-al=read]');
  await B.waitForFunction(()=>!newsOf(curTrip()).includes('book') && !document.querySelector('.al-line.fresh'));
  check(!!await B.$('.al-line') && await B.evaluate(()=>document.querySelector('#alert-count').hidden), '모두 읽음은 알림함에 남겨두고 배지만 지움');
  await closeSheets(B);

  /* ── 실시간: A가 추가한 행이 B에 새로고침 없이 보이고, B가 쓰던 입력은 그대로 ── */
  await goTab(A, 'prep'); await goTab(B, 'prep');
  await B.waitForSelector('#quick-input'); await A.waitForSelector('#quick-input');
  await B.focus('#quick-input');
  await B.keyboard.type('B가 쓰는 중');
  await A.focus('#quick-input');
  await A.keyboard.type('A가 방금 추가한 할 일');
  await A.keyboard.press('Enter');
  await viewHas(B, 'A가 방금 추가한 할 일');
  check(await B.evaluate(() => document.activeElement.id === 'quick-input' && document.activeElement.value === 'B가 쓰는 중'), 'B: A가 추가한 할 일이 새로고침 없이 보이고, 쓰던 입력칸의 글자와 포커스는 그대로');
  await B.keyboard.type(' 계속');
  check(await B.$eval('#quick-input', el => el.value === 'B가 쓰는 중 계속'), 'B: 이어서 입력할 수 있음');
  await B.$eval('#quick-input', el => { el.value = ''; });

  // 입력 폼(바닥 창)을 열어 둔 동안에도
  await goTab(B, 'plan');
  await tap(B, '#fab');
  await sheetReady(B, '.ov.open form[data-form="edit"] input[name="제목"]');
  await B.focus('.ov.open input[name="제목"]');
  await B.keyboard.type('B가 일정 쓰는 중');
  await A.focus('#quick-input');
  await A.keyboard.type('A가 또 추가');
  await A.keyboard.press('Enter');
  await B.waitForFunction(() => S.data.준비.some(r => r.할일 === 'A가 또 추가'));
  check(await B.evaluate(() => overlays.length === 1 && document.activeElement.name === '제목' && document.activeElement.value === 'B가 일정 쓰는 중'), 'B: 폼을 쓰는 중에 A가 고쳐도 폼과 입력은 그대로');
  await closeSheets(B);

  /* ── 오프라인: 연결 없이 고친 건 화면에 바로 보이고, 연결되면 올라감 ── */
  A.offline = true;
  await A.setOfflineMode(true);
  await A.waitForFunction(() => document.querySelector('#sync').dataset.state === 'offline');
  await A.focus('#quick-input');
  await A.keyboard.type('A가 오프라인에서 추가');
  await A.keyboard.press('Enter');
  await viewHas(A, 'A가 오프라인에서 추가');
  await A.waitForFunction(() => document.querySelector('#sync-text').textContent === '오프라인, 저장 대기');
  const wait1 = await A.evaluate(() => [innerWidth, document.querySelector('#sync-text').innerText.trim(), document.querySelector('#sync').getAttribute('aria-label')]);
  check(wait1.join('|') === '390|저장 대기|연결 상태: 오프라인, 저장 대기', '좁은 화면(390)의 머리에는 ‘저장 대기’만 (이름이 줄지 않고, 올라가지 않은 변경이 있다는 것은 보임), 읽어 주는 글은 그대로', wait1);
  await sleep(1200);
  check(await B.evaluate(() => !S.data.준비.some(r => r.할일 === 'A가 오프라인에서 추가')), 'A: 오프라인에서 추가한 할 일이 화면에 바로 보이고 ‘오프라인, 저장 대기’로 표시됨 (B에는 아직 없음)');
  await A.setOfflineMode(false);
  await B.waitForFunction(() => S.data.준비.some(r => r.할일 === 'A가 오프라인에서 추가'), { timeout: 60000 });
  await A.waitForFunction(() => document.querySelector('#sync').dataset.state === 'ok', { timeout: 60000 });
  await sleep(300);
  A.offline = false;
  ok('A: 다시 연결되면 오프라인에서 고친 내용이 올라가 B에 보임');

  /* ── 새로고침: 로그인과 보던 여행이 그대로 ── */
  await A.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(A);
  await A.waitForFunction(id => S.trip === id && S.data.준비.some(r => r.할일 === 'A가 오프라인에서 추가'), {}, seedId);
  await synced(A);
  check(await A.evaluate(() => S.data.여행.length === 2 && getMe() === 'Alice'), 'A: 새로고침해도 로그인 · 여행 목록 · 보던 여행이 그대로');

  /* ── 피드: 글 · 좋아요 · 댓글 ── */
  await goTab(A, 'feed'); await goTab(B, 'feed');
  await tap(A, '#fab');
  await sheetReady(A, '.ov.open textarea[name="text"]');
  await A.type('.ov.open textarea[name="text"]', 'A의 첫 글');
  await tap(A, '.ov.open [data-ok]');
  await viewHas(A, 'A의 첫 글');
  await viewHas(B, 'A의 첫 글');
  const postId = await A.evaluate(() => S.data.피드.find(r => r.본문 === 'A의 첫 글').id);
  check(await B.evaluate(id => !document.querySelector(`#post-${id} [data-action="post-menu"]`) && document.querySelector(`#post-${id} .who b`).textContent === 'Alice', postId)
    && await A.evaluate(id => !!document.querySelector(`#post-${id} [data-action="post-menu"]`), postId), 'A의 글이 B에 바로 보이고, 글 메뉴는 A에게만 있음');

  await tap(B, `#post-${postId} .ab.like`);
  await A.waitForFunction(id => { const p = S.data.피드.find(r => r.id === id); return p && p.좋아요uids.length === 1 && p.좋아요 === 'Bob'; }, {}, postId);
  check(await B.$eval(`#post-${postId} .ab.like`, el => el.getAttribute('aria-pressed') === 'true'), 'B가 A의 글에 좋아요 → A에 Bob 의 좋아요로 보임');

  await tap(B, `#post-${postId} [data-action="comments"]`);
  await sheetReady(B, '.ov.open .cm-form textarea');
  await B.focus('.ov.open .cm-form textarea');
  await B.keyboard.type('B가 댓글 쓰는 중');
  await tap(A, `#post-${postId} [data-action="comments"]`);
  await sheetReady(A, '.ov.open .cm-form textarea');
  await A.focus('.ov.open .cm-form textarea');
  await A.keyboard.type('A의 댓글');
  await A.keyboard.press('Enter');
  await B.waitForFunction(() => document.querySelector('.ov.open .cm-list').textContent.includes('A의 댓글'));
  check(await B.evaluate(() => document.activeElement.tagName === 'TEXTAREA' && document.activeElement.value === 'B가 댓글 쓰는 중'), 'B: 댓글을 쓰는 중에 A의 댓글이 들어와도 쓰던 글자와 포커스는 그대로');
  await B.keyboard.press('Enter');
  await A.waitForFunction(() => document.querySelector('.ov.open .cm-list').textContent.includes('B가 댓글 쓰는 중'));
  check(await B.$$eval('.ov.open .cm-list [data-del]', els => els.length) === 1 && await A.$$eval('.ov.open .cm-list [data-del]', els => els.length) === 2,
    '댓글 삭제 버튼: B는 자기 댓글만, 여행을 만든 A는 둘 다');
  check((await text(A, '.ov.open .sheet-h h3')) === '댓글 2' && (await text(B, '.ov.open .sheet-h h3')) === '댓글 2', '댓글 창 제목의 수: 내가 단 것도 남이 단 것도 바로 맞음');
  await closeSheets(A); await closeSheets(B);

  /* ── B는 A의 글을 지우거나 고칠 수 없음 (규칙이 막음) ── */
  expectDenied++;
  const denied = await B.evaluate(async id => {
    const out = [];
    for (const job of [() => FB.F.deleteDoc(rowRef(S.trip, id)), () => FB.F.updateDoc(rowRef(S.trip, id), { 본문: '남이 고침', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() })]) {
      try { await job(); out.push('ok'); } catch (e) { out.push(e.code); }
    }
    return out;
  }, postId);
  await sleep(400);
  expectDenied--;
  check(denied.join() === 'permission-denied,permission-denied', 'B가 A의 글을 지우기·고치기 → 둘 다 permission-denied');
  await B.waitForFunction(id => S.data.피드.some(r => r.id === id && r.본문 === 'A의 첫 글'), {}, postId);
  check(await A.evaluate(id => S.data.피드.some(r => r.id === id && r.본문 === 'A의 첫 글'), postId), 'A의 글은 그대로 남아 있음');

  /* ── 사진: 문서로 올리고, 다른 기기는 필요할 때 하나씩 받음 ── */
  const img = join(tmpdir(), `uritrip-smoke-${Date.now()}.png`);
  writeFileSync(img, png(900, 600));
  await tap(A, '#fab');
  await sheetReady(A, '.ov.open input[type=file]');
  await (await A.$('.ov.open input[type=file]')).uploadFile(img);
  await sheetReady(A, '.ov.open .cmp-ph img');
  await A.waitForFunction(() => !document.querySelector('.ov.open [data-ok]').disabled);
  await A.type('.ov.open textarea[name="text"]', 'A의 사진 글');
  await tap(A, '.ov.open [data-ok]');
  // 한 번에 읽음: 모임 목록의 스냅샷이 rows 보다 먼저 오면 방금 올린 글이 한 순간 목록에서 빠짐
  const [photoPost, photoId] = await (await A.waitForFunction(() => { const p = !UP.size && S.data.피드.find(r => r.본문 === 'A의 사진 글'); return p && photosOf(p)[0] ? [p.id, photosOf(p)[0].id] : null; })).jsonValue();
  await B.waitForSelector(`#post-${photoPost} img.ok[src^="blob:"]`);
  check(await B.evaluate(id => PHOTO_URL.has(id), photoId), 'A가 올린 사진이 B에 보임 (사진 문서를 하나만 읽어 옴)');
  const store = await B.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) n += localStorage.getItem(localStorage.key(i)).length; return n; });
  check(store < 150000 && await B.evaluate(id => !FB.rowDocs.get(S.trip).some(d => d.id === id || 'data' in d.data), photoId), `사진은 목록 스냅샷에도 localStorage(${store}자)에도 없음`);
  await shots(B, 'feed');

  // A가 사진 글을 지우면 사진 문서와 댓글까지 지워짐
  await tap(A, `#post-${photoPost} [data-action="post-menu"]`);
  await tap(A, '.ov.open [data-act="del"]');
  await sheetReady(A, '.ov.open .confirm-msg');
  await tap(A, '.ov.open [data-ok]');
  await B.waitForFunction(id => !S.data.피드.some(r => r.id === id), {}, photoPost);
  await synced(A);
  const gone = await B.evaluate(async id => !(await FB.F.getDocFromServer(photoRef(S.trip, id))).exists(), photoId);
  check(gone, 'A가 사진 글을 지우면 B에서도 사라지고 사진 문서도 지워짐');

  /* ── 멤버 관리: A가 B를 내보냄 ── */
  await tap(A, '[data-action="settings"]');
  await tap(A, '.ov.open [data-act="members"]');
  await sheetReady(A, '.ov.open .mem-row [data-mm]');
  const memA = await text(A, '.ov.open .sheet-b');
  check(await A.$$eval('.ov.open .mem-row', els => els.length) === 2 && memA.includes('주인') && (await helpText(A)).includes('먼저 새 주인을 골라') && !!(await A.$('.ov.open [data-leave]')),
    'A(주인): 함께하는 사람 2명 · 주인 표시 · B 옆에 관리(⋯) · 나가기는 새 주인을 고른 뒤 (? 도움말)');
  await noSideScroll(A, '함께하는 사람');
  await shots(A, 'members');
  await tap(A, '.ov.open .mem-row [data-mm]');
  await sheetReady(A, '.ov.open [data-m="out"]');
  check((await topText(A)).includes('관리자로 정하기') && (await topText(A)).includes('주인 넘기기') && (await topText(A)).includes('보기만 하기'), 'A: 멤버 관리 — 보기만 하기 · 관리자로 정하기 · 주인 넘기기 · 내보내기');
  await tap(A, '.ov.open [data-m="out"]');
  await sheetReady(A, '.ov.open .confirm-msg');
  await tap(A, '.ov.open [data-ok]');
  await hasToast(A, '내보냈어요');
  await B.waitForFunction(() => S.data.여행.length === 0 && document.querySelector('#view').textContent.includes('아직 모임이 없어요'));
  check(await B.evaluate(() => !S.data.피드.length && !S.data.일정.length), 'A가 B를 내보내면 B의 화면에서 여행과 내용이 사라짐');
  await closeSheets(A);

  // 예전 초대 링크는 더 쓸 수 없음
  await B.goto(`${invite}&emu&as=bob`, { waitUntil: 'domcontentloaded' });
  await signedIn(B);
  expectDenied++;
  await hasToast(B, '초대 링크가 만료됐거나');
  await sleep(300);
  expectDenied--;
  check(await B.evaluate(() => S.data.여행.length === 0), 'B: 내보내진 뒤 예전 초대 링크로는 다시 들어오지 못함');

  // 새 초대 링크로 다시 들어온 뒤 스스로 나가기
  await tap(A, '[data-action="settings"]');
  await tap(A, '.ov.open [data-act="invite"]');
  await sheetReady(A, '.ov.open .inv-link');
  const invite2 = await text(A, '.ov.open .inv-link');
  check(invite2 !== invite, 'A: 내보낸 뒤에는 초대 링크가 새것으로 바뀌어 있음');
  await closeSheets(A);
  await B.goto(`${invite2}&emu&as=bob`, { waitUntil: 'domcontentloaded' });
  await signedIn(B);
  await B.waitForFunction(id => S.trip === id && S.data.여행.some(t => t.id === id) && !S.hub && !!curTrip() && FB.loaded.has(id), {}, seedId); // 모임이 지금 화면이 된 뒤에 설정을 엶
  await tap(B, '[data-action="settings"]');
  await sheetReady(B, '.ov.open .acct');
  await shots(B, 'settings-member');
  await tap(B, '.ov.open [data-act="members"]');
  await sheetReady(B, '.ov.open [data-leave]');
  check(await B.$$eval('.ov.open [data-out]', els => els.length) === 0, 'B: 새 링크로 다시 참여, 멤버 창에는 내보내기 대신 나가기 버튼');
  await shots(B, 'members-member');
  await tap(B, '.ov.open [data-leave]');
  await sheetReady(B, '.ov.open .confirm-msg');
  await tap(B, '.ov.open [data-ok]');
  await B.waitForFunction(() => S.data.여행.length === 0 && !overlays.length);
  await A.waitForFunction(() => curTrip().memberUids.length === 1);
  ok('B가 여행에서 나가면 B의 목록에서 사라지고 A의 멤버에서도 빠짐');

  /* ── 로그아웃 (테스트용 자동 로그인 없이 연 화면에서) ── */
  await B.goto(`${BASE}?emu`, { waitUntil: 'domcontentloaded' });
  await signedIn(B);
  check(await B.evaluate(() => getMe() === 'Bob' && !EMU_AS), 'B: 다시 열어도 로그인이 유지됨 (?as 없이)');
  // 로그아웃은 기기 사본을 지운 뒤 화면을 새로 연다 → 새로 열린 화면의 로그인 창을 기다림
  await logoutVia(B);
  check(await B.evaluate(() => !FB.user && document.querySelector('#app').hidden && !Object.keys(localStorage).some(k => /cache|nick/.test(k))), 'B: 로그아웃하면 로그인 화면으로 돌아가고 기기에 남긴 사본이 지워짐');
  // 로그아웃한 기기: 마지막 계정을 기억해서 ‘Bob 계정으로 계속’
  const back = await text(B, '#gate .acct-go');
  check(back.includes('Bob 계정으로 계속') && back.includes('bob@example.com') && !!(await B.$('#gate [data-action="login-other"]')) && !!(await B.$('#gate .acct-x[data-action="forget-last"]'))
    && !(await gateText(B)).includes('처음이면 자동으로 가입돼요'), 'B: 로그아웃한 기기에는 ‘Bob 계정으로 계속’(이메일 표시) · 다른 계정으로 로그인 · × 잊기');
  await noSideScroll(B, '로그인 화면(계정 기억)');
  await fits(B, '로그인 화면(계정 기억)');
  await shots3(B, 'gate-returning', 1);
  await tap(B, '#gate [data-action="forget-last"]');
  await B.waitForSelector('#gate .gbtn[data-action="login"]');
  check(await B.evaluate(() => !localStorage.getItem('uritrip:v1:last') && document.activeElement === document.querySelector('#gate [data-action="login"]')), 'B: × 를 누르면 기억한 계정을 지우고 기본 Google 버튼으로 (포커스도 그 버튼에)');

  /* ── 여행 지우기 (만든 사람) ── */
  await openCard(A, tripId2);
  await tap(A, '[data-action="settings"]');
  await tap(A, '.ov.open [data-act="trip"]');
  await sheetReady(A, '.ov.open form[data-form="edit"]');
  await tap(A, '.ov.open [data-del]');
  await sheetReady(A, '.ov.open .confirm-msg');
  await tap(A, '.ov.open [data-ok]');
  await hasToast(A, '여행을 지웠어요');
  check(await A.evaluate(id => S.data.여행.length === 1 && S.trip === id && !S.hub, seedId), 'A: 여행을 지우면 목록에서 사라지고, 남은 모임이 하나라 그 여행으로 돌아감');
  check((await restGet(`groups/${tripId2}`)).status === 404 && !(await restList(`groups/${tripId2}/rows`)).length, 'Firestore: 지운 여행의 문서와 내용이 없어짐');
  await synced(A);

  /* ── 처음 가입 (초대 링크로): 로그인 버튼 → 이름 정하기 → 그 이름으로 여행에 ── */
  const inviteC = await A.evaluate(() => inviteURL(curTrip()));
  const C = await open(ctxC, `${inviteC}&emu`, 'C');
  await C.waitForSelector('#gate:not([hidden]) [data-action="login"]');
  await stubLogin(C, { as: 'carol', name: 'Carol', delay: 300 });
  await tap(C, '#gate [data-action="login"]');
  await C.waitForSelector('#gate form[data-welcome] input[name="nick"]');
  const hello = await C.evaluate(() => ({ v: document.querySelector('#gate input[name="nick"]').value, t: document.querySelector('#gate').textContent.replace(/\s+/g, ' '), app: document.querySelector('#app').hidden }));
  check(hello.v === 'Carol' && hello.app && hello.t.includes('일행에게 보일 이름') && hello.t.includes('세부 여행에 함께하게 돼요') && hello.t.includes('carol@example.com'),
    'C(새 계정 · 초대 링크): 로그인하면 ‘일행에게 보일 이름’ 단계 — Google 이름이 채워져 있고 들어갈 여행 이름이 보임');
  await C.waitForFunction(id => S.data.여행.some(t => t.id === id), {}, seedId);
  check(await C.evaluate(() => !!FB.welcome && !document.querySelector('#toasts').textContent.includes('참여했어요')), 'C: 이름을 정하는 동안 초대받은 여행 참여는 뒤에서 끝남');
  await noSideScroll(C, '이름 정하기');
  await fits(C, '이름 정하기');
  await shots3(C, 'gate-welcome');
  await C.$eval('#gate input[name="nick"]', el => { el.value = ''; });
  await C.type('#gate input[name="nick"]', '캐롤');
  await tap(C, '#gate form[data-welcome] button[type="submit"]');
  await signedIn(C);
  await C.waitForFunction(id => S.trip === id, {}, seedId);
  await A.waitForFunction(() => Object.values(curTrip().people || {}).some(p => p.name === '캐롤') && members(curTrip()).includes('캐롤'));
  const carolName = await C.evaluate(async () => (await FB.F.getDocFromServer(FB.F.doc(FB.db, 'users', FB.user.uid))).data().name);
  check(carolName === '캐롤' && await C.evaluate(() => getMe() === '캐롤' && !members(curTrip()).includes('Carol')) && await A.evaluate(() => !members(curTrip()).includes('Carol')),
    'C: 시작하기 → users/{uid}.name = 캐롤, A 화면의 함께하는 사람 · 멤버 이름에도 캐롤 (Google 이름은 들어가지 않음)');

  // 다시 로그인: 기억한 계정은 login_hint, ‘다른 계정으로’는 계정 고르기. 이름 정하기는 다시 나오지 않음
  await logoutVia(C);
  check((await text(C, '#gate .acct-go')).includes('캐롤 계정으로 계속'), 'C: 로그아웃하면 ‘캐롤 계정으로 계속’');
  await stubLogin(C, { fail: 'auth/popup-closed-by-user', delay: 20 });
  await tap(C, '#gate [data-action="login-other"]');
  await C.waitForSelector('#gate .gate-err.info');
  const other = await C.evaluate(() => loginCalls[0].params);
  await stubLogin(C, { as: 'carol', name: 'Carol', delay: 150 });
  await tap(C, '#gate .acct-go');
  await signedIn(C);
  const hinted = await C.evaluate(() => loginCalls[0].params);
  check(hinted.login_hint === 'carol@example.com' && !hinted.prompt && other.prompt === 'select_account' && !other.login_hint,
    '‘○○ 계정으로 계속’은 login_hint 로 바로, ‘다른 계정으로 로그인’은 계정 고르기(prompt=select_account)');
  await sleep(600);
  check(await C.evaluate(() => !FB.welcome && !FB.checking && document.querySelector('#gate').hidden && getMe() === '캐롤'), 'C: 이미 있는 계정으로 다시 로그인하면 이름 정하기 없이 바로 앱');

  // 이미 함께하는 모임의 초대 링크를 다시 열어도 로그인 모드로 그 여행에
  await C.goto(`${inviteC}&emu`, { waitUntil: 'domcontentloaded' });
  await signedIn(C);
  check(await C.evaluate(id => MODE === 'live' && S.trip === id, seedId), 'C: 이미 함께하는 여행의 초대 링크를 다시 열면 로그인 모드로 그 여행에');

  /* ── 처음 가입 (초대 없이): 건너뛰기 → Google 이름 그대로 ── */
  const E = await open(ctxE, `${BASE}?emu`, 'E');
  await E.waitForSelector('#gate:not([hidden]) [data-action="login"]');
  await stubLogin(E, { as: 'dave', name: 'Dave', delay: 100 });
  await tap(E, '#gate [data-action="login"]');
  await E.waitForSelector('#gate form[data-welcome]');
  check(!(await gateText(E)).includes('함께하게 돼요') && (await E.$eval('#gate input[name="nick"]', el => el.value)) === 'Dave', 'E(새 계정 · 초대 없이): 이름 정하기 단계 (들어갈 여행 줄은 없음)');
  await tap(E, '#gate [data-action="welcome-skip"]');
  await signedIn(E);
  await E.waitForSelector('#view .hub-empty [data-action="new-group"]');
  const daveName = await E.evaluate(async () => (await FB.F.getDocFromServer(FB.F.doc(FB.db, 'users', FB.user.uid))).data().name);
  check(daveName === 'Dave' && await E.evaluate(() => getMe() === 'Dave'), 'E: 건너뛰기 → Google 이름(Dave)이 그대로 저장되고 빈 화면으로');
  const eHub = await text(E, '#view');
  check(!samplesIn(eHub).length && await E.evaluate(() => !S.data.여행.length && !document.querySelector('[data-action="seed-trip"]')), 'E: 새 계정의 ‘내 모임’에 예시 모임 · 예시 이름이 없음', samplesIn(eHub));

  /* ── 앱 안 브라우저 (카카오톡): Google 로그인 대신 다른 브라우저로 여는 안내 ── */
  const K = await open(ctxK, `${inviteC}&emu`, 'kakao', 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 KAKAOTALK 10.8.0');
  await K.waitForSelector('#gate:not([hidden]) [data-action="copy-entry"]');
  const kk = await K.evaluate(() => ({ t: document.querySelector('#gate').textContent, ext: (document.querySelector('#gate a.btn') || {}).href || '', login: !!document.querySelector('#gate [data-action="login"]'), explore: !!document.querySelector('#gate [data-action="explore"]') }));
  check(kk.t.includes('카카오톡 안에서는 Google 로그인이 막혀 있어요') && kk.t.includes('Alice님이') && kk.ext.startsWith('kakaotalk://web/openExternal?url=') && decodeURIComponent(decodeURIComponent(kk.ext)).includes('&t=세부&by=Alice') && !kk.login && !kk.explore && !kk.t.includes('둘러보기'),
    '카카오톡 안: 로그인 버튼 대신 이유 · 기본 브라우저로 열기(초대 정보 포함) · 주소 복사 (둘러보기 없음)');
  await noSideScroll(K, '앱 안 브라우저 화면');
  await fits(K, '앱 안 브라우저 화면');
  await shots3(K, 'gate-inapp');

  /* ── 개발용 데모 (localhost 의 ?demo: 실제 설정이 있어도 서버에 붙지 않음) + 테스트 예시 데이터 ── */
  const D = await open(ctxD, `${BASE}?demo`, 'devdemo');
  await onHub(D);
  const dh = await hubOrder(D);
  const dHubTabs = await D.$$eval('#view .hub-tabs [role="tab"]', els => els.map(e => `${e.dataset.hub}:${e.getAttribute('aria-selected')}`));
  check(dh.list.join('|') === '세부' && dHubTabs.join() === 'fav:false,trip:true,meetup:false,event:false,daily:false' && !(await D.$('#view .gcard .kb.k-trip')) && await D.evaluate(() => document.querySelector('#back').hidden && document.querySelector('#ai-btn').hidden && document.querySelector('#tabbar').hidden),
    '데모(테스트 예시): 모임이 둘(세부 여행 + 간단 모임)이라 ‘내 모임’에서 시작, 맨 앞 모임의 종류(여행) 탭, 종류 탭 카드에는 종류 태그 없음 (AI · 탭바는 모임 안에서만)', { dh, dHubTabs });
  check(await D.evaluate(() => MODE === 'demo' && DEV_DEMO && !EMU && !!FIREBASE_CONFIG.projectId && document.querySelector('#gate').hidden && !document.querySelector('#app').hidden && !document.querySelector('#xbar')) && (await text(D, '#sync-text')) === '데모 모드',
    '?demo(localhost 개발용): 실제 설정이 있어도 로그인 없이 넣어 둔 테스트 예시가 바로 보임 (둘러보기 띠 없음, 연결 상태는 ‘데모 모드’)');
  await openCard(D, '세부');
  check(await D.evaluate(() => !document.querySelector('#back').hidden && document.querySelector('#brand-t').textContent === '세부'), '모임 안: 맨 위에 ‘내 모임’ 버튼과 모임 이름');
  await checkSettlement(D, '데모(?demo)');
  check(!D.requests.some(u => /firebasejs|:9099|:8080/.test(u)), '데모(?demo): Firebase SDK 를 받지도, 서버에 연결하지도 않음');
  await goTab(D, 'prep');
  await D.waitForSelector('#quick-input');
  await D.type('#quick-input', '데모에서 넣은 할 일');
  await D.keyboard.press('Enter');
  await viewHas(D, '데모에서 넣은 할 일');
  await sleep(400);
  await goTab(D, 'home');
  D.requests.length = 0;
  await D.reload({ waitUntil: 'domcontentloaded' });
  await D.waitForSelector('#view .stat.lagoon');
  await sleep(500);
  check(await D.evaluate(() => MODE === 'demo' && S.data.준비.some(r => r.할일 === '데모에서 넣은 할 일') && location.search.includes('demo')
    && (localStorage.getItem('uritrip:v1:demo') || '').includes('데모에서 넣은 할 일') && !localStorage.getItem('uritrip:v1:cache'))
    && !fbRequests(D).length, '데모: 새로고침해도 이어지고, 고친 내용은 이 기기의 데모 칸에만(로그인 사본과 따로), Firebase 를 받지도 연결하지도 않음');
  await noSideScroll(D, '데모 홈', false);
  await D.goBack();
  await onHub(D);
  ok('모임 안에서 새로고침한 뒤에도 ‘뒤로’는 ‘내 모임’으로 (안드로이드 뒤로 가기)');
  await openCard(D, '세부');
  await tap(D, '[data-action="settings"]');
  await sheetReady(D, '.ov.open [data-act="reset"]');
  const devSet = await text(D, '.ov.open .sheet');
  check(devSet.includes('데모 모드') && devSet.includes('이 기기 데이터 지우기') && !devSet.includes('로그인하기') && !devSet.includes('둘러보') && !devSet.includes('로그아웃') && !devSet.includes('친구 초대'), '데모: 설정에 계정 · 초대 · 로그인하기 없이 데모 안내와 이 기기 데이터 지우기');
  await closeSheets(D);
  await openCard(D, '3월 정기 모임');
  const dTabs = await D.$$eval('#tabbar .tab', els => els.map(e => e.textContent.trim()).join('|'));
  const dHome = await text(D, '#view');
  check(dTabs === '홈|일정|투표|피드|더치페이|더보기2' && ['모임까지', '3월 모임 안내', '다음 일정', '저녁 모임', '18:30', '역 앞 식당', '참석2', '미정1', '4월 모임 언제 할까요?', '할 일', '케이크 주문', '최근 글', '더치페이', '지호', '11,000원'].every(s => dHome.includes(s)) && !dHome.includes('환율'),
    '데모의 간단 모임 예시: 탭(홈·일정·투표·피드·더치페이·더보기) · 홈에 고정 공지 · 다음 일정(날짜·시간·장소)과 참석 · 진행 중인 투표 · 할 일 · 최근 글 · 더치페이 요약', { dTabs, dHome: dHome.slice(0, 400) });
  await modulesDetail(D, img);

  /* ── 도움말(?): 설명 글은 섹션마다 ? 하나에. 데모의 두 모임에서 화면 · 창마다 모든 ? 를 마우스와 키보드로 열고 닫아 봄 ── */
  {
    let n = 0;
    const inSheet = async (label, fn) => { await D.evaluate(fn); await sheetReady(D, '.ov.open .sheet-h'); await sleep(200); n += await helpSweep(D, label, '.ov.open'); await closeSheets(D); };
    const inTab = async (label, tab) => { await D.evaluate(t => { setTab(t); scrollTo(0, 0); }, tab); await sleep(300); n += await helpSweep(D, label, '#view'); };
    // 간단 모임(3월 정기 모임): 탭 화면 + 투표 창 + 설정 · 기능 · 새 모임 · 개인정보 · AI 설정
    for (const t of ['notice', 'poll', 'rsvp', 'share', 'dues']) if (await D.evaluate(x => hasMod(curTrip(), x), t)) await inTab(`간단 모임 ${t} 탭`, t);
    await inSheet('투표 창', () => openPoll('mpoll-01'));
    await inSheet('설정', () => openSettings());
    await inSheet('기능 켜고 끄기', () => openModules());
    await inSheet('새 모임 만들기', () => openPicker());
    await inSheet('개인정보와 데이터 안내', () => openPrivacy());
    await inSheet('AI 설정', () => AI.openSettings());
    await inSheet('투표 만들기', () => openPollForm({ kind: '날짜' }));
    // 여행(세부): 일정 · 준비 탭, 정산 팀, 일정 폼(칸 설명), 공유함 폼은 없음
    await D.evaluate(() => setTab('home'));
    await openCard(D, '세부');
    await inTab('여행 일정 탭', 'plan');
    await inTab('여행 준비 탭', 'prep');
    await inSheet('정산 팀', () => openTeams());
    await inSheet('비용 추가 폼', () => openForm('비용'));
    await inSheet('일정 추가 폼', () => openForm('일정'));
    await inSheet('새 그룹', () => openGroupForm());
    await D.evaluate(() => setTab('home'));
    check(n >= 20, `도움말(?): 데모의 화면과 창의 ? ${n}개 — 모두 44px 버튼(aria-haspopup=dialog · aria-expanded · aria-controls=help-sheet), 누르면 내용 있는 도움말 창, ‘뒤로’로 닫힘, 키보드 Enter 로 열고 Esc 로 닫으면 초점이 ? 로`);
  }

  /* ── 데모 모드 (FIREBASE_CONFIG 가 빈 index.html) ── */
  // 예시 데이터를 넣지 않은 새 기기: 빈 ‘내 모임’ (앱에는 예시 모임이 없음)
  const ctxF = await browser.createBrowserContext();
  const N0 = await open(ctxF, BASE, 'demo-empty', '', { noConfig: true, seed: false });
  await onHub(N0);
  const n0 = await text(N0, '#view');
  check(await N0.evaluate(() => !FIREBASE_CONFIG.projectId && MODE === 'demo' && !S.data.여행.length && !testSeed() && document.querySelectorAll('#view .hub-empty .btn:not([data-action="ai-trip"])').length === 1) && n0.includes('아직 모임이 없어요') && !samplesIn(n0).length,
    '데모(설정 없음, 예시 데이터 없음): 빈 ‘내 모임’에 새 모임 만들기 하나, 예시 이름 없음', samplesIn(n0));
  await shots(N0, 'demo-empty');
  await N0.close(); await ctxF.close();
  const N = await open(ctxD, BASE, 'demo', '', { noConfig: true });
  await onHub(N);
  await openCard(N, '세부');
  check(await N.evaluate(() => !FIREBASE_CONFIG.projectId && MODE === 'demo' && !DEV_DEMO && !EMU && document.querySelector('#gate').hidden && !document.querySelector('#app').hidden) && (await text(N, '#sync-text')) === '데모 모드',
    '데모(설정 없음 + 테스트 예시): 로그인 없이 넣어 둔 예시 데이터가 바로 보임');
  await checkSettlement(N, '데모(설정 없음)');
  // 정산: 내가 보낼 · 받을 송금만 티켓으로 맨 위, 남의 송금은 조용한 줄
  const meWas = await N.evaluate(() => getMe());
  await N.evaluate(() => { saveLS('me', '테스터'); render(); });
  await goTab(N, 'money');
  const xf0 = await N.evaluate(() => ({ tk: document.querySelectorAll('#view .settle .tk').length, quiet: document.querySelectorAll('#view .settle.quiet').length }));
  await N.evaluate(() => { saveLS('me', '세윤'); render(); });
  await N.waitForSelector('#view .settle .tk');
  const xf1 = await N.evaluate(() => ({ tk: document.querySelectorAll('#view .settle .tk').length, flow: [...document.querySelectorAll('#view .settle .tk .flow .who')].map(e => e.textContent.trim()).join('→'), first: document.querySelector('#view .settle').matches('.xt:not(.quiet)') }));
  check(xf0.tk === 0 && xf0.quiet === 1 && xf1.tk === 1 && xf1.first && xf1.flow === '세윤네→민아네', '정산: 내 송금(세윤네 → 민아네)만 맨 위 티켓, 내가 낀 송금이 없으면 조용한 줄', { xf0, xf1 });
  await N.evaluate(w => { saveLS('me', w); render(); }, meWas);
  await goTab(N, 'home');
  const demoAcct = await N.evaluate(async () => [Account.uid(), await Account.getPrivate('ai'), await Account.setPrivate('ai', { k: 1 }).then(() => 'saved', e => (e instanceof Error ? 'rejected' : 'odd'))]);
  check(demoAcct[0] === '' && demoAcct[1] === null && demoAcct[2] === 'rejected', "데모: Account.uid() = '', getPrivate = null, setPrivate 는 Error 로 거절");
  check(!N.requests.some(u => /firebasejs|:9099|:8080/.test(u)), '데모: Firebase SDK 를 받지도, 서버에 연결하지도 않음');
  await tap(N, '[data-action="settings"]');
  await sheetReady(N, '.ov.open [data-act="reset"]');
  const demoSet = await text(N, '.ov.open .sheet');
  check(demoSet.includes('데모 모드') && demoSet.includes('이 기기 데이터 지우기') && !demoSet.includes('로그아웃') && !demoSet.includes('친구 초대'), '데모: 설정에 계정·초대 없이 데모 안내와 이 기기 데이터 지우기만 있음');
  await shots(N, 'demo-settings');
  await closeSheets(N);

  /* ── 테스트용 로그인(?emu&as=)은 localhost + emu 밖에서는 동작하지 않음 ──
     실제 설정이면 emu 가 꺼진 페이지는 진짜 서버에 붙으므로: 127.0.0.1 은 설정을 비운 페이지로, 다른 호스트는 Firebase SDK 를 받지 못하게 막고 확인
     (다른 호스트에서는 가로채서 넣어 준 문서가 loopback 의 ai.js 를 못 받아서(Private Network Access) 설정 비우기를 못 씀) */
  const X = await open(ctxD, `${BASE}?as=alice`, 'no-emu', '', { noConfig: true });
  await X.waitForSelector('#view .hub-top, #view .stat.lagoon');
  check(await X.evaluate(() => MODE === 'demo' && !EMU && EMU_AS === '' && !FB.user), '?as= 만으로는(emu 없음) 로그인되지 않고 데모로 열림');
  const Y = await open(ctxD, `http://uritrip.test:${new URL(BASE).port}/?emu&as=alice&demo`, 'other-host', '', { blockSdk: true });
  await Y.waitForSelector('#gate:not([hidden]) [data-action="gate-retry"]');
  check(await Y.evaluate(() => location.hostname === 'uritrip.test' && MODE === 'live' && !EMU && !DEV_DEMO && !LOCAL && EMU_AS === '' && !FB.user && !testSeed() && !!window.__uritripSeed)
    && !Y.requests.some(u => /:9099|:8080/.test(u)), 'localhost 가 아닌 주소에서는 ?emu&as= · ?demo · 테스트 예시 데이터가 모두 무시됨 (실제 설정으로 로그인 화면을 엶)');
  await Y.close();

  /* ══════════════════ 내 모임: 첫 화면 규칙 · 순서 · 보관함 ══════════════════ */
  // C 는 모임이 하나(세부) → 새 탭으로 열면 그 모임이 바로 열림
  const C2 = await open(ctxC, `${BASE}?emu`, 'C2');
  await signedIn(C2);
  await C2.waitForFunction(id => S.landed && !S.hub && S.trip === id, {}, seedId);
  ok('모임이 딱 하나면(C) 새로 열 때 ‘내 모임’을 건너뛰고 그 모임이 바로 열림');
  await C2.close();
  // A: 지난 여행 · 늦은 모임 · 날짜 없는 모임 · 보관할 여행을 더 만듦 (A 는 세부 하나였음)
  const gPast = await mkGroup(A, { 이름: '지난 여행', kind: 'trip', 시작일: ymdOff(-40), 종료일: ymdOff(-36), 인원: 2 });
  const gLate = await mkGroup(A, { 이름: '늦은 모임', kind: 'meetup', 시작일: ymdOff(400) });
  const gNone = await mkGroup(A, { 이름: '날짜 없는 모임', kind: 'meetup', 시작일: '' });
  const gArch = await mkGroup(A, { 이름: '보관할 여행', kind: 'trip', 시작일: ymdOff(60), 종료일: ymdOff(62), 인원: 2 });
  await A.waitForFunction(() => S.data.여행.length === 5 && !FB.fresh.size && S.pending === 0);
  await toHub(A);
  const seedPast = '2027-01-17' < ymdOff(0);
  await tap(A, '#view .hub-tabs [data-hub="meetup"]');
  await A.waitForSelector('#view .hub-tabs [data-hub="meetup"][aria-selected="true"]');
  let ho = await hubOrder(A);
  check(ho.list.join('|') === '늦은 모임|날짜 없는 모임' && !(await A.$('#view .arch-tog')), '간단 모임 탭: 다가오는 모임(날짜순) → 날짜 없는 모임, 여행은 안 보임', ho);
  await tap(A, '#view .hub-tabs [data-hub="trip"]');
  await A.waitForSelector('#view .hub-tabs [data-hub="trip"][aria-selected="true"]');
  ho = await hubOrder(A);
  check(ho.list.join('|') === [...(seedPast ? [] : ['세부']), '보관할 여행'].join('|') && await A.$eval('#view .arch-tog', el => el.textContent.includes('보관함') && el.getAttribute('aria-expanded') === 'false'),
    '여행 탭 순서: 진행 중·다가오는 여행(날짜순) → (접힌) 보관함', ho);
  await tap(A, `#view .gcard[data-key="g-${gArch}"] [data-action="group-menu"]`);
  await sheetReady(A, '.ov.open [data-g="arch"]');
  await tap(A, '.ov.open [data-g="arch"]');
  await hasToast(A, '보관함으로 옮겼어요');
  await tap(A, '#view [data-action="arch-toggle"]');
  await A.waitForSelector('#view .gcard.arch');
  ho = await hubOrder(A);
  check(ho.list.join('|') === [...(seedPast ? [] : ['세부'])].join('|') && ho.arch.join('|') === ['보관할 여행', ...(seedPast ? ['세부'] : []), '지난 여행'].join('|'),
    '보관함(여행 탭): 내가 넣은 여행 + 날짜가 지난 여행 (최근 것부터), 펼치면 보임', ho);
  await A.waitForFunction(() => S.pending === 0);
  const archDoc = fields((await restGet(`users/${await A.evaluate(() => myUid())}`)).doc);
  check(Array.isArray(archDoc.archived) && archDoc.archived.includes(gArch) && archDoc.name === 'Alice', '보관함은 나에게만: users/{uid}.archived 에 저장 (프로필 이름은 그대로)', archDoc);
  check((await C.evaluate(() => S.data.여행.length)) === 1, '다른 멤버의 목록에는 영향 없음');
  await noSideScroll(A, '내 모임');
  await shots(A, 'hub');
  await shotsAt(A, 'hub', 360, 640);
  await A.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(A);
  await onHub(A);
  check(await A.evaluate(id => S.hub && FB.archived.includes(id) && document.querySelectorAll('#view .gcard.arch').length >= 2, gArch), '새로고침해도 ‘내 모임’ · 보관함 그대로 (모임이 둘 이상이면 첫 화면은 내 모임)');
  check(await A.evaluate(() => !FB.rowsOff && !FB.rowsTrip), '내 모임 화면에서는 어느 모임의 내용(rows)도 듣지 않음 (모임 문서 목록만)');
  await tap(A, `#view .gcard[data-key="g-${gArch}"] [data-action="group-menu"]`);
  await sheetReady(A, '.ov.open [data-g="unarch"]');
  await tap(A, '.ov.open [data-g="unarch"]');
  await A.waitForFunction(() => [...document.querySelectorAll('#view .gcard:not(.arch) .gc-t b')].some(b => b.textContent === '보관할 여행'));
  ok('보관함에서 꺼내면 다가오는 목록으로 돌아감');
  await openCard(A, seedId);

  /* ══════════════════ 간단 모임: 만들기 · 탭 · 홈 · 기능 켜고 끄기 ══════════════════ */
  const ctxO = await browser.createBrowserContext();
  const O = await open(ctxO, `${BASE}?emu&as=olive`, 'O');
  await signedIn(O);
  await onHub(O);
  await tap(O, '#view [data-action="new-group"]');
  await sheetReady(O, '.ov.open .tpl[data-kind="meetup"]');
  await tap(O, '.ov.open .tpl[data-kind="meetup"]');
  await sheetReady(O, '.ov.open form[data-form="edit"] input[name="이름"]');
  const mForm = await O.evaluate(() => ({ title: document.querySelector('.ov.open .sheet-h h3').textContent, names: [...document.querySelectorAll('.ov.open form [name]')].map(e => e.name), date: document.querySelector('.ov.open input[name="시작일"]').value }));
  check(mForm.title === '새 모임' && mForm.names.join() === '이름,시작일,메모' && mForm.date === '', '간단 모임 폼: 이름 · 날짜(선택, 비어 있음) · 메모만 (여행 칸은 숨김)', mForm);
  await O.type('.ov.open input[name="이름"]', '스모크 모임');
  await O.type('.ov.open textarea[name="메모"]', '첫 모임');
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction(() => curTrip() && curTrip().이름 === '스모크 모임' && !FB.fresh.size && FB.loaded.has(S.trip));
  const gMeet = await O.evaluate(() => S.trip);
  const meetDoc = fields((await restGet(`groups/${gMeet}`)).doc);
  check(meetDoc.kind === 'meetup' && meetDoc.modules.join() === 'notice,poll,rsvp,plan,feed,money,share' && meetDoc.시작일 === '' && !meetDoc.환율, 'Firestore: 간단 모임은 kind=meetup · 기능 7개(공지·투표·참석·일정·피드·더치페이·공유함, 할 일·회비는 꺼짐) · 날짜 없음', meetDoc);
  const mTabs = await O.$$eval('#tabbar .tab', els => els.map(e => e.textContent.trim()));
  await O.waitForFunction(() => members(curTrip()).includes('Olive'));
  const mHome = await text(O, '#view');
  check(mTabs.join('|') === '홈|일정|투표|피드|더치페이|더보기' && ['날짜를 정해 주세요', '미정', '다음 일정', '다가오는 일정이 없어요', '진행 중인 투표가 없어요', '최근 글', '아직 글이 없어요', '더치페이', '아직 낸 돈이 없어요'].every(s => mHome.includes(s)) && !mHome.includes('D-?') && !mHome.includes('현장 지불') && !mHome.includes('숙소') && !mHome.includes('환율') && !mHome.includes('할 일'),
    '간단 모임: 탭은 홈·일정·투표·피드·더치페이·더보기(공지·참석·공유함), 홈은 다음 일정·투표·최근 글·더치페이 (비어 있으면 추가 안내)', { mTabs });
  // 홈의 ‘일정 추가’ → 분류 칸 없는 일정 폼
  await tap(O, '#view [data-action="add"][data-sheet="일정"]');
  await sheetReady(O, '.ov.open form[data-form="edit"] input[name="제목"]');
  check(await O.evaluate(() => !document.querySelector('.ov.open [data-choice="분류"]') && !!document.querySelector('.ov.open input[name="장소"]')), '간단 모임 일정 폼: 날짜·시간·제목·장소·메모 (여행의 분류 칸 없음)');
  await O.evaluate(d => { const f = document.querySelector('.ov.open form'); f.날짜.value = d; f.시간.value = '19:00'; }, ymdOff(10));
  await O.type('.ov.open input[name="제목"]', '첫 저녁');
  await O.type('.ov.open input[name="장소"]', '모임 장소');
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction(() => document.querySelector('#view .next') && document.querySelector('#view .next').textContent.includes('첫 저녁'));
  const nx = await O.waitForFunction(() => { const e = document.querySelector('#view .next'); return e && e.textContent.includes('첫 저녁') ? e.textContent : ''; }).then(h => h.jsonValue());
  const heroFix = await text(O, '#view .hero');
  // 맨 위 티켓과 같은 일정이면 날짜·D-day·시간·장소는 티켓에만 (아래 ‘다음 일정’은 제목 + 참석, 같은 말을 두 번 쓰지 않음)
  check(nx.includes('첫 저녁') && !nx.includes('D-10') && heroFix.includes('D-10') && heroFix.includes('19:00') && heroFix.includes('모임 장소'), '홈의 다음 일정: 일정 제목, 날짜·D-day·시간·장소는 맨 위 티켓에 한 번', { nx, heroFix });
  check(heroFix.includes('다음 일정까지') && heroFix.includes('D-10') && heroFix.includes('19:00') && heroFix.includes('모임 장소') && !heroFix.includes('날짜를 정해 주세요') && !heroFix.includes('D-?'),
    '(1단계 리뷰 수정) 날짜를 안 정한 간단 모임의 맨 위: 다음 일정의 날짜·시간·장소로 D-10 (‘날짜를 정해 주세요 D-?’가 아님)', heroFix);
  // 더치페이: 원만, 통화·환율 칸 없음
  await goTab(O, 'money');
  await tap(O, '#fab');
  await sheetReady(O, '.ov.open form[data-form="edit"] input[name="항목"]');
  const costF = await O.evaluate(() => ({ names: [...new Set([...document.querySelectorAll('.ov.open form [name]')].map(e => e.name))], suf: document.querySelector('.ov.open [data-suf="금액"]').textContent }));
  check(!costF.names.includes('통화') && costF.suf === '원' && costF.names.includes('결제자'), '더치페이 폼: 통화 칸 없이 원만', costF);
  await O.type('.ov.open input[name="항목"]', '첫 저녁 식사');
  await O.type('.ov.open input[name="금액"]', '30000');
  await O.$eval('.ov.open [data-choice="결제자"] [data-v="Olive"]', b => b.click());
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction(() => document.querySelector('#view').textContent.includes('첫 저녁 식사'));
  await O.waitForFunction(() => S.pending === 0);
  check((await text(O, '#view')).includes('30,000원') && !(await text(O, '#view')).includes('페소'), '더치페이 화면: 원으로만 보임');
  await noSideScroll(O, '더치페이', false);
  await shots(O, 'meetup-tabbar');
  await goTab(O, 'home');
  await O.evaluate(() => window.scrollTo(0, 0));
  await shots(O, 'meetup-home');
  await noSideScroll(O, '간단 모임 홈', false);
  // 기능 켜고 끄기: 끄면 탭·홈에서 숨김, 내용은 그대로, 하나는 남아야 함
  await tap(O, '[data-action="settings"]');
  await sheetReady(O, '.ov.open [data-act="modules"]');
  await tap(O, '.ov.open [data-act="modules"]');
  await sheetReady(O, '.ov.open [data-mod="feed"]');
  await tap(O, '.ov.open [data-mod="feed"]');
  await O.waitForFunction(() => !modulesOf(curTrip()).includes('feed') && !document.querySelector('#tabbar [data-tab="feed"]') && !document.querySelector('#view [data-key="h-post"]'));
  await O.waitForFunction(() => S.pending === 0);
  check(fields((await restGet(`groups/${gMeet}`)).doc).modules.join() === 'notice,poll,rsvp,plan,money,share', '피드를 끄면 탭과 홈에서 사라지고 Firestore 의 modules 에서 빠짐');
  for (const k of ['notice', 'poll', 'rsvp', 'plan', 'money']) { await tap(O, `.ov.open [data-mod="${k}"]`); await O.waitForFunction(k => !modulesOf(curTrip()).includes(k), {}, k); }
  check(await O.waitForFunction(() => modulesOf(curTrip()).join() === 'share' && document.querySelector('.ov.open [data-mod="share"]').disabled && document.querySelector('#tabbar').querySelectorAll('.tab').length === 2 && S.data.일정.some(r => r.제목 === '첫 저녁') && S.data.비용.some(r => r.항목 === '첫 저녁 식사'), { timeout: 8000 }).then(() => true, () => false),
    '기능은 하나 이상 남아야 함(마지막 스위치는 잠김) · 끈 기능의 일정·더치페이 내용은 그대로');
  for (const k of ['notice', 'poll', 'rsvp', 'plan', 'feed', 'money']) { await tap(O, `.ov.open [data-mod="${k}"]`); await O.waitForFunction(k => modulesOf(curTrip()).includes(k), {}, k); }
  await O.waitForFunction(() => modulesOf(curTrip()).join() === 'notice,poll,rsvp,plan,feed,money,share' && document.querySelectorAll('#tabbar .tab').length === 6 && !!document.querySelector('#view .next'), { timeout: 8000 })
    .catch(async () => { throw new Error(`확인 실패: 다시 켜면 탭·홈·내용이 그대로 돌아옴 ${JSON.stringify(await O.evaluate(() => ({ m: modulesOf(curTrip()), tabs: document.querySelectorAll('#tabbar .tab').length, tab: S.tab, next: !!document.querySelector('#view .next'), view: document.querySelector('#view').textContent.slice(0, 200) })))}`); });
  ok('다시 켜면 탭·홈·내용이 그대로 돌아옴');
  await noSideScroll(O, '기능 켜고 끄기');
  await shots(O, 'group-modules');
  await closeSheets(O);

  /* ══════════════════ 공동 관리자 · 주인 넘기기 ══════════════════ */
  const inviteO = await O.evaluate(() => inviteURL(curTrip()));
  check(/&k=m$/.test(inviteO) && new URL(inviteO).searchParams.get('t') === '스모크 모임', '간단 모임의 초대 링크에는 종류(k=m)가 붙음', inviteO);
  await L.goto(`${inviteO}&emu`, { waitUntil: 'domcontentloaded' });
  await L.waitForSelector('#gate .inv-t');
  check((await text(L, '#gate .inv-t')) === 'Olive님이 스모크 모임에 초대했어요', '간단 모임 초대 링크로 연 로그인 화면: ‘스모크 모임에 초대했어요’(이름이 ‘모임’으로 끝나면 한 번 더 붙이지 않음)');
  const ctxP = await browser.createBrowserContext(), ctxQ = await browser.createBrowserContext();
  const P = await open(ctxP, `${inviteO}&emu&as=pete`, 'P');
  await signedIn(P);
  await P.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gMeet);
  const Q = await open(ctxQ, `${inviteO}&emu&as=quinn`, 'Q');
  await signedIn(Q);
  await Q.waitForFunction(id => S.trip === id && !S.hub, {}, gMeet);
  check(await P.evaluate(() => (curTrip().admins || []).length === 0 && !canManage(curTrip())), 'P: 초대로 들어온 멤버 (관리자 아님)');
  // 멤버는 기능을 못 바꿈 (스위치 잠김)
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="modules"]');
  await sheetReady(P, '.ov.open [data-mod="feed"]');
  check(await P.evaluate(() => [...document.querySelectorAll('.ov.open [data-mod]')].every(b => b.disabled) && document.querySelector('.ov.open .sheet-b').textContent.includes('주인과 관리자만')), '일반 멤버: 기능 스위치가 잠겨 있고 ‘주인과 관리자만’ 안내');
  await closeSheets(P);
  // O(주인)가 P를 관리자로
  const peteUid = await P.evaluate(() => myUid()), quinnUid = await Q.evaluate(() => myUid()), oliveUid = await O.evaluate(() => myUid());
  await tap(O, '[data-action="settings"]');
  await tap(O, '.ov.open [data-act="members"]');
  await sheetReady(O, `.ov.open [data-mm="${peteUid}"]`);
  await tap(O, `.ov.open [data-mm="${peteUid}"]`);
  await sheetReady(O, '.ov.open [data-m="admin"]');
  await tap(O, '.ov.open [data-m="admin"]');
  await hasToast(O, '관리자로 정했어요');
  await O.waitForFunction(u => (curTrip().admins || []).includes(u) && document.querySelector('.ov.open .sheet-b').textContent.includes('관리자'), {}, peteUid);
  await P.waitForFunction(() => isAdmin(curTrip()) && canManage(curTrip()));
  check(fields((await restGet(`groups/${gMeet}`)).doc).admins.join() === peteUid, 'O(주인)가 P를 관리자로 정함 → Firestore admins = [P]');
  await noSideScroll(O, '함께하는 사람(관리자)');
  await shots(O, 'group-members');
  await closeSheets(O);
  // P(관리자): 기능 · 초대 링크 · 멤버 내보내기 · 글 정리
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="modules"]');
  await sheetReady(P, '.ov.open [data-mod="feed"]:not([disabled])');
  await tap(P, '.ov.open [data-mod="feed"]');
  await P.waitForFunction(() => !modulesOf(curTrip()).includes('feed'));
  await O.waitForFunction(() => !modulesOf(curTrip()).includes('feed'));
  await tap(P, '.ov.open [data-mod="feed"]');
  await O.waitForFunction(() => modulesOf(curTrip()).includes('feed'));
  ok('P(관리자): 기능을 끄고 켬 → O 화면에도 바로 반영');
  await closeSheets(P);
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="invite"]');
  await sheetReady(P, '.ov.open [data-inv="renew"]');
  await tap(P, '.ov.open [data-inv="renew"]');
  await sheetReady(P, '.ov.open .confirm-msg');
  await tap(P, '.ov.open [data-ok]');
  await hasToast(P, '새 초대 링크를 만들었어요');
  check((await P.evaluate(() => inviteURL(curTrip()))) !== inviteO, 'P(관리자): 초대 링크를 새로 만듦');
  await closeSheets(P);
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="members"]');
  await sheetReady(P, `.ov.open [data-mm="${quinnUid}"]`);
  check(await P.evaluate((o, p) => !document.querySelector(`.ov.open [data-mm="${o}"]`) && !!document.querySelector(`.ov.open [data-mm="${p}"]`) && !!document.querySelector('.ov.open [data-leave]'), oliveUid, peteUid),
    'P(관리자): 일반 멤버 옆에만 관리(⋯) (주인은 없음) · 내 줄에는 관리자 그만두기 메뉴 · 나가기 가능');
  await tap(P, `.ov.open [data-mm="${quinnUid}"]`);
  await sheetReady(P, '.ov.open [data-m="out"]');
  check(!(await topText(P)).includes('관리자로 정하기') && !(await topText(P)).includes('주인 넘기기') && (await topText(P)).includes('보기만 하기'), 'P(관리자)의 사람 메뉴: 보기만 하기 · 내보내기 (관리자 지정 · 주인 넘기기 없음)');
  await tap(P, '.ov.open [data-m="out"]');
  await sheetReady(P, '.ov.open [data-ok]');
  await tap(P, '.ov.open [data-ok]');
  await hasToast(P, '내보냈어요');
  await Q.waitForFunction(() => S.data.여행.length === 0 && S.hub);
  ok('P(관리자)가 Q를 내보냄 → Q의 목록에서 모임이 사라짐');
  await closeSheets(P);
  expectDenied++;
  const pDenied = await P.evaluate(async (o, q) => {
    const out = [];
    for (const job of [
      () => FB.F.deleteDoc(tripRef(S.trip)),
      () => FB.F.updateDoc(tripRef(S.trip), { admins: FB.F.arrayUnion(q) }),
      () => FB.F.updateDoc(tripRef(S.trip), { owner: myUid(), admins: [] }),
      () => FB.F.updateDoc(tripRef(S.trip), { memberUids: FB.F.arrayRemove(o) }),
      () => FB.F.updateDoc(tripRef(S.trip), { kind: 'trip' }),
    ]) { try { await job(); out.push('ok'); } catch (e) { out.push(e.code); } }
    return out;
  }, oliveUid, quinnUid);
  const qDenied = await Q.evaluate(async id => { try { await FB.F.getDoc(tripRef(id)); return 'ok'; } catch (e) { return e.code; } }, gMeet);
  await sleep(400);
  expectDenied--;
  check(pDenied.every(c => c === 'permission-denied') && qDenied === 'permission-denied', 'P(관리자)도 모임 지우기 · 관리자 바꾸기 · 주인 되기 · 주인 내보내기 · 종류 바꾸기는 거부, 내보내진 Q는 읽기도 거부', { pDenied, qDenied });
  // (거절된 지우기를 SDK가 잠깐 먼저 반영해서 P 화면이 ‘내 모임’으로 갔을 수 있음 — 앱에서는 주인만 지우기 버튼이 보임) 다시 열어 둠
  await P.waitForFunction(id => S.data.여행.some(t => t.id === id) && S.pending === 0, {}, gMeet);
  if (await P.evaluate(() => S.hub)) await openCard(P, gMeet);
  // 주인 넘기기: O → P, O는 관리자가 됨
  await tap(O, '[data-action="settings"]');
  await tap(O, '.ov.open [data-act="members"]');
  await sheetReady(O, `.ov.open [data-mm="${peteUid}"]`);
  check(!!(await O.$('.ov.open [data-leave]')) && (await helpText(O)).includes('먼저 새 주인을 골라'), 'O(주인): 나가기는 새 주인을 고른 뒤 (? 도움말)');
  await tap(O, `.ov.open [data-mm="${peteUid}"]`);
  await sheetReady(O, '.ov.open [data-m="owner"]');
  await tap(O, '.ov.open [data-m="owner"]');
  await sheetReady(O, '.ov.open [data-ok]');
  await tap(O, '.ov.open [data-ok]');
  await hasToast(O, '주인을 넘겼어요');
  await O.waitForFunction(() => !isOwner(curTrip()) && isAdmin(curTrip()) && !!document.querySelector('.ov.open [data-leave]'));
  await P.waitForFunction(() => isOwner(curTrip()) && !isAdmin(curTrip()));
  const tDoc = fields((await restGet(`groups/${gMeet}`)).doc);
  check(tDoc.owner === peteUid && tDoc.admins.join() === oliveUid, '주인 넘기기: owner = P, 예전 주인 O는 관리자 (Firestore)', tDoc);
  check(await O.evaluate((p, o) => !document.querySelector(`.ov.open [data-mm="${p}"]`) && !!document.querySelector(`.ov.open [data-mm="${o}"]`) && document.querySelector('.ov.open .sheet-b').textContent.includes('관리자'), peteUid, oliveUid), 'O(이제 관리자): 주인(P)의 관리 메뉴는 없고 내 줄에 관리자 그만두기 메뉴 · 나가기 버튼');
  await shots(O, 'group-members-after');
  await closeSheets(O);
  await tap(O, '[data-action="settings"]');
  await tap(O, '.ov.open [data-act="trip"]');
  await sheetReady(O, '.ov.open form[data-form="edit"]');
  check(!(await O.$('.ov.open [data-del]')), 'O(관리자): 모임 정보 폼에 지우기 버튼이 없음 (지우기는 주인만)');
  await closeSheets(O);

  /* ══════════════════ 내 데이터 내보내기 ══════════════════ */
  await goTab(O, 'feed');
  await tap(O, '#fab');
  await sheetReady(O, '.ov.open input[type=file]');
  await (await O.$('.ov.open input[type=file]')).uploadFile(img);
  await sheetReady(O, '.ov.open .cmp-ph img');
  await O.waitForFunction(() => !document.querySelector('.ov.open [data-ok]').disabled);
  await O.type('.ov.open textarea[name="text"]', 'O의 사진 글');
  await tap(O, '.ov.open [data-ok]');
  await O.waitForFunction(() => S.data.피드.some(r => r.본문 === 'O의 사진 글') && !UP.size && S.pending === 0);
  const oPhoto = await O.evaluate(() => photosOf(S.data.피드.find(r => r.본문 === 'O의 사진 글'))[0].id);
  await O.evaluate(() => {
    window.__dl = [];
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = b => { window.__dl.push(b); return make(b); };
    window.__realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { window.__dlName = this.download; }; // 테스트에서는 실제로 받지 않음
  });
  await tap(O, '[data-action="settings"]');
  await sheetReady(O, '.ov.open [data-act="export"]');
  await tap(O, '.ov.open [data-act="export"]');
  await O.waitForFunction(() => window.__dl.some(b => /json/.test(b.type)), { timeout: 30000 });
  const exp = await O.evaluate(async () => { const b = window.__dl.find(x => /json/.test(x.type)); return { name: window.__dlName, type: b.type, text: await b.text() }; });
  await O.evaluate(() => { HTMLAnchorElement.prototype.click = window.__realClick; });
  const ej = JSON.parse(exp.text);
  const eg = (ej.모임 || []).find(g => g.id === gMeet) || {};
  const eRows = (eg.행 || []).map(r => JSON.stringify(r)).join('\n');
  check(/^우리모임-내데이터-\d{4}-\d{2}-\d{2}\.json$/.test(exp.name) && /application\/json/.test(exp.type), '내보내기: 우리모임-내데이터-날짜.json 파일 (JSON, 앱 이름이 바뀜)', { name: exp.name, type: exp.type });
  check(ej.계정.이메일 === 'olive@example.com' && ej.프로필 && ej.프로필.name === 'Olive' && ej.모임.length === 1 && eg.내역할 === '관리자' && eg.정보.kind === 'meetup' && eg.정보.이름 === '스모크 모임',
    '내보내기: 내 계정 · 프로필 · 내가 속한 모든 모임(역할 · 모임 정보)', { 계정: ej.계정, 모임: ej.모임.map(g => [g.id, g.내역할]) });
  check(['첫 저녁', '첫 저녁 식사', 'O의 사진 글'].every(s => eRows.includes(s)) && eg.사진id.includes(oPhoto) && !exp.text.includes('inviteCode') && !exp.text.includes('data:image') && !/"t":/.test(exp.text) && exp.text.length < 60000,
    '내보내기: 일정·비용·글 글자와 사진 id는 있고, 사진 바이트·미리보기 그림·초대 코드는 없음', { len: exp.text.length });
  await closeSheets(O);

  /* ══════════════════ 회원 탈퇴 ══════════════════ */
  // 주인인 모임에 다른 멤버가 있으면 막힘 (P는 스모크 모임의 주인, O가 멤버)
  await tap(P, '[data-action="settings"]');
  await sheetReady(P, '.ov.open [data-act="delete-account"]');
  await tap(P, '.ov.open [data-act="delete-account"]');
  await sheetReady(P, '.ov.open .danger-note');
  const blk = await text(P, '.ov.open .sheet-b');
  check(blk.includes('아직 탈퇴할 수 없어요') && blk.includes('스모크 모임') && blk.includes('주인을 넘기거나') && !!(await P.$('.ov.open [data-go]')), '탈퇴 막힘: 주인인 모임에 다른 멤버가 있으면 이유와 할 일(주인 넘기기·모임 지우기) 안내');
  await noSideScroll(P, '탈퇴 막힘');
  await shots(P, 'delete-blocked');
  await closeSheets(P);
  // R: 혼자인 모임 하나 + 스모크 모임 멤버. 글·댓글을 쓰고, 그 글에 P가 댓글
  const ctxR = await browser.createBrowserContext();
  const inviteO2 = await P.evaluate(() => inviteURL(curTrip()));
  const R = await open(ctxR, `${inviteO2}&emu&as=rita`, 'R');
  await signedIn(R);
  await R.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, gMeet);
  const ritaUid = await R.evaluate(() => myUid());
  await R.evaluate(() => createRow('피드', { 작성자: getMe(), 본문: 'RITA-POST', 좋아요: '', 작성시각: isoLocal(), 수정시각: '', 토픽: '', 사진정보: '', uid: myUid(), 좋아요uids: [] }));
  await R.waitForFunction(() => S.pending === 0 && S.data.피드.some(r => r.본문 === 'RITA-POST'));
  const ritaPost = await R.evaluate(() => S.data.피드.find(r => r.본문 === 'RITA-POST').id);
  const oPost = await R.evaluate(() => S.data.피드.find(r => r.본문 === 'O의 사진 글').id);
  await R.evaluate(p => createRow('댓글', { 글id: p, 작성자: getMe(), 내용: 'RITA-CMT', 작성시각: isoLocal(), uid: myUid() }), oPost);
  await P.waitForFunction(p => S.data.피드.some(r => r.id === p), {}, ritaPost);
  await P.evaluate(p => createRow('댓글', { 글id: p, 작성자: getMe(), 내용: 'PETE-ON-RITA', 작성시각: isoLocal(), uid: myUid() }), ritaPost);
  await P.waitForFunction(() => S.pending === 0);
  const gSolo = await mkGroup(R, { 이름: '리타 혼자', kind: 'meetup', 시작일: '' });
  await R.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gSolo);
  await R.evaluate(id => createRow('준비', { 여행: id, 할일: 'SOLO-TODO', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '' }), gSolo);
  await R.waitForFunction(() => S.pending === 0);
  await R.evaluate(u => { localStorage.setItem(`uritrip:v1:ai:${u}`, '{"provider":"anthropic"}'); }, ritaUid);
  check((await restList(`groups/${gSolo}/rows`)).length === 1 && (await restList(`groups/${gMeet}/rows`)).some(d => fields(d).내용 === 'PETE-ON-RITA'), 'R: 혼자인 모임(할 일 1개) + 스모크 모임에 글·댓글, 그 글에 P의 댓글 (탈퇴 준비)');
  await tap(R, '[data-action="settings"]');
  await sheetReady(R, '.ov.open [data-act="delete-account"]');
  await tap(R, '.ov.open [data-act="delete-account"]');
  await sheetReady(R, '.ov.open input[name="mine"]');
  const st1 = await text(R, '.ov.open .sheet-b');
  check(st1.includes('리타 혼자') && st1.includes('내용과 사진까지 지워요') && st1.includes('스모크 모임') && st1.includes('이 모임에서 나가요') && st1.includes('내 계정 문서') && st1.includes('로그인 계정') && st1.includes('남은 잔액이 있으면 사라지고 되살릴 수 없어요') && st1.includes('모임에 보태거나 친구에게 선물한 잔액은 돌려받지 못해요') && st1.includes('잔액을 채우거나 모임에 보태거나 친구와 선물을 주고받은 기록은 탈퇴한 때부터 6개월 뒤에') && st1.includes('친구의 선물 기록에서 내 표시는 바로 지워져요') && st1.includes('내가 쓴 글과 댓글, 사진도 지우기') && await R.$eval('.ov.open input[name="mine"]', el => !el.checked),
    '탈퇴 1단계: 지울 모임(혼자)·나갈 모임·AI 잔액·계정·이 기기 정리를 보여 주고, ‘내가 쓴 글도 지우기’는 기본으로 꺼짐');
  await noSideScroll(R, '탈퇴 1단계');
  await shots(R, 'delete-step1');
  await R.$eval('.ov.open input[name="mine"]', el => el.click());
  await tap(R, '.ov.open [data-next]');
  await sheetReady(R, '.ov.open input[name="v"]');
  check(await R.$eval('.ov.open [data-go]', b => b.disabled), '탈퇴 2단계: ‘탈퇴’라고 적기 전에는 버튼이 잠김');
  await R.type('.ov.open input[name="v"]', '탈퇴');
  check(await R.$eval('.ov.open [data-go]', b => !b.disabled), '탈퇴 2단계: ‘탈퇴’라고 적으면 버튼이 풀림');
  await noSideScroll(R, '탈퇴 2단계');
  await shots(R, 'delete-step2');
  await R.evaluate(() => { window.beforeWipe = true; });
  // AI 잔액을 못 지우면(서버가 안 됨) 아무것도 지우지 않고 멈춤 → 다시 시도하면 이어짐
  aiServer.down = true;
  const wrote = async () => ({ solo: (await restGet(`groups/${gSolo}`)).status, rows: (await restList(`groups/${gSolo}/rows`)).length, meet: fields((await restGet(`groups/${gMeet}`)).doc).memberUids.includes(ritaUid), user: (await restGet(`users/${ritaUid}`)).status });
  await tap(R, '.ov.open [data-go]');
  await sheetReady(R, '.ov.open [data-retry]');
  const halt = await text(R, '.ov.open .sheet-b');
  check(halt.includes('AI 잔액을 지우지 못해서 탈퇴를 시작하지 않았어요. 지운 것은 없어요.') && !halt.includes('여기까지 한 일은') && !halt.includes('다음 로그인 때'), '탈퇴: AI 잔액을 지우지 못하면 시작하지 않았다고 사실대로', halt);
  check(JSON.stringify(await wrote()) === '{"solo":200,"rows":1,"meet":true,"user":200}' && await R.evaluate(() => !localStorage.getItem('uritrip:v1:wipe') && !FB.wiping && !!FB.user), '탈퇴: 그때는 아무것도 지우지 않고, 이어서 할 일 표시도 남기지 않음', await wrote());
  await noSideScroll(R, '탈퇴를 시작하지 못함');
  await shots(R, 'delete-wallet-fail');
  aiServer.down = false; aiServer.onClose = async () => { aiServer.seen = await wrote(); };
  await tap(R, '.ov.open [data-retry]');
  await R.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  aiServer.onClose = null;
  check(JSON.stringify(aiServer.seen) === '{"solo":200,"rows":1,"meet":true,"user":200}' && aiServer.calls.filter(c => c.uid === ritaUid).length === 2, '탈퇴: 무엇이든 지우기 전에 서버의 AI 잔액부터 닫음 (로그인 토큰으로)', [aiServer.seen, aiServer.calls]);
  const bye = await gateText(R);
  check(bye.includes('회원 탈퇴가 끝났어요') && await R.evaluate(() => location.search === '?emu' && !FB.user), '탈퇴가 끝나면 깨끗한 주소의 로그인 화면으로 돌아가고 ‘회원 탈퇴가 끝났어요’ 안내');
  const ritaLS = await R.evaluate(u => Object.keys(localStorage).filter(k => k.includes(u) || /:(cache|nick|wipe|last)$/.test(k)), ritaUid);
  check(!ritaLS.length, '이 기기에서 그 계정의 사본 · AI 키(ai:<uid>) · 계정 기억 · 탈퇴 표시를 지움', ritaLS);
  await shots(R, 'delete-done');
  const meetRows = (await restList(`groups/${gMeet}/rows`)).map(fields);
  const meetAfter = fields((await restGet(`groups/${gMeet}`)).doc);
  check((await restGet(`groups/${gSolo}`)).status === 404 && !(await restList(`groups/${gSolo}/rows`)).length, '탈퇴: 혼자인 모임은 내용까지 지워짐');
  check(!meetAfter.memberUids.includes(ritaUid) && !(ritaUid in (meetAfter.people || {})), '탈퇴: 다른 모임에서는 나감 (멤버 · people 칸에서 빠짐)');
  check(!meetRows.some(r => ['RITA-POST', 'RITA-CMT', 'PETE-ON-RITA'].includes(r.본문 || r.내용)) && meetRows.some(r => r.본문 === 'O의 사진 글'), '탈퇴(내 글도 지우기): 내 글 · 내 댓글 · 내 글에 달린 남의 댓글이 지워지고, 남의 글은 그대로');
  check((await restGet(`users/${ritaUid}`)).status === 404 && !(await restList(`users/${ritaUid}/private`)).length, '탈퇴: users/{uid} · private 문서가 지워짐');
  check(!(await authUser(ritaUid)), '탈퇴: 로그인 계정(Auth)이 지워짐');
  // S: 중간에 끊긴 탈퇴를 다시 로그인해서 이어서 함 + 최근 로그인 확인(재인증) + 내 글은 남김
  const ctxS = await browser.createBrowserContext();
  const S2 = await open(ctxS, `${inviteO2}&emu&as=sam`, 'S');
  await signedIn(S2);
  await S2.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, gMeet);
  const samUid = await S2.evaluate(() => myUid());
  await S2.evaluate(() => createRow('피드', { 작성자: getMe(), 본문: 'SAM-POST', 좋아요: '', 작성시각: isoLocal(), 수정시각: '', 토픽: '', 사진정보: '', uid: myUid(), 좋아요uids: [] }));
  await S2.waitForFunction(() => S.pending === 0 && S.data.피드.some(r => r.본문 === 'SAM-POST'));
  await tap(S2, '[data-action="settings"]');
  await tap(S2, '.ov.open [data-act="delete-account"]');
  await sheetReady(S2, '.ov.open [data-next]');
  await tap(S2, '.ov.open [data-next]');
  await sheetReady(S2, '.ov.open input[name="v"]');
  await S2.type('.ov.open input[name="v"]', '탈퇴');
  await S2.evaluate(() => { const real = FB.A; FB.A = { ...real, deleteUser: async () => { throw Object.assign(new Error('끊김'), { code: 'auth/network-request-failed' }); } }; });
  await tap(S2, '.ov.open [data-go]');
  await S2.waitForSelector('.ov.open [data-retry]', { timeout: 30000 });
  const wipeMark = await S2.evaluate(() => JSON.parse(localStorage.getItem('uritrip:v1:wipe') || 'null'));
  check(!!wipeMark && wipeMark.uid === samUid && wipeMark.mine === false && (await text(S2, '.ov.open .sheet-b')).includes('다시 시도하면 남은 일만 해요'), '탈퇴가 중간에 끊기면: 진행 화면에 이유 · 다시 시도, 이 기기에 ‘이어서 할 일’ 표시가 남음');
  await shots(S2, 'delete-progress');
  const samMeet = fields((await restGet(`groups/${gMeet}`)).doc);
  check(!samMeet.memberUids.includes(samUid) && samMeet.people[samUid] && samMeet.people[samUid].name === 'Sam' && !samMeet.people[samUid].photo && (await restGet(`users/${samUid}`)).status === 404 && !!(await authUser(samUid)),
    '끊기기 전까지: 모임에서 나가고(마지막 이름 Sam 은 남김, 사진 주소는 지움) 계정 문서는 지워짐, 로그인 계정은 아직 있음', samMeet.people[samUid]);
  // 다시 열면(다시 로그인) 이어서 할지 물어봄 → 이어서 → 최근 로그인 확인이 필요하면 Google 로 다시 확인
  await S2.reload({ waitUntil: 'domcontentloaded' });
  await S2.waitForFunction(() => FB.user && FB.wiping && !!document.querySelector('.ov.open [data-ok]'), { timeout: 30000 });
  const resumeT = await text(S2, '.ov.open .sheet');
  check(resumeT.includes('회원 탈퇴를 마저 할까요?') && resumeT.includes('이어서 탈퇴') && await S2.evaluate(() => !FB.welcome), '다시 로그인하면 ‘회원 탈퇴를 마저 할까요?’ (프로필을 다시 만들지 않음)');
  check((await restGet(`users/${samUid}`)).status === 404, '이어서 할지 묻는 동안 users/{uid} 를 다시 만들지 않음');
  await S2.evaluate(() => {
    const real = FB.A;
    let first = true;
    window.reauthCalls = 0;
    FB.A = {
      ...real,
      deleteUser: async u => { if (first) { first = false; throw Object.assign(new Error('recent'), { code: 'auth/requires-recent-login' }); } return real.deleteUser(u); },
      reauthenticateWithPopup: async u => { window.reauthCalls++; return real.reauthenticateWithCredential(u, real.GoogleAuthProvider.credential(JSON.stringify({ sub: 'sam', email: 'sam@example.com', email_verified: true, name: 'Sam' }))); },
    };
  });
  await tap(S2, '.ov.open [data-ok]');
  await S2.waitForSelector('.ov.open [data-reauth]', { timeout: 30000 });
  check((await text(S2, '.ov.open .sheet-b')).includes('Google로 한 번 더 확인'), '계정을 지울 때 최근 로그인이 필요하면: ‘Google로 한 번 더 확인’ 버튼');
  await shots(S2, 'delete-reauth');
  await S2.evaluate(() => { window.beforeWipe = true; });
  await tap(S2, '.ov.open [data-reauth]');
  await S2.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  check(!(await authUser(samUid)) && (await restGet(`users/${samUid}`)).status === 404, 'Google로 다시 확인 → 이어서 계정까지 지우고 로그인 화면으로');
  await O.waitForFunction(() => S.data.피드.some(r => r.본문 === 'SAM-POST' && r.작성자 === 'Sam') && !(curTrip().memberUids || []).some(u => (curTrip().people[u] || {}).name === 'Sam'));
  ok('‘내 글 지우기’를 끄고 탈퇴하면: 글은 남고 마지막 닉네임(Sam)으로 보이며, 함께하는 사람에서는 빠짐');
  for (const p of [P, Q, R, S2, O]) await p.close();
  for (const c of [ctxO, ctxP, ctxQ, ctxR, ctxS]) await c.close();

  } // SMOKE_ONLY

  /* ══════════════════ 2단계: 모임 기능 · 행사 · 다음 일정 (tests/smoke.groups.mjs) ══════════════════ */
  // 일부러 거절당해 보는 쓰기: 그동안 SDK 가 찍는 권한 오류는 콘솔 오류로 세지 않음
  const deniedAs = async (page, fn, ...args) => { expectDenied++; try { const r = await page.evaluate(fn, ...args); await sleep(300); return r; } finally { expectDenied--; } };
  // 화면에서 일부러 거절당하는 흐름(틀린 비밀번호 등): 그동안 SDK 가 찍는 권한 오류는 세지 않음
  const quietDenied = async fn => { expectDenied++; try { return await fn(); } finally { await sleep(400); expectDenied--; } };
  const helpers = { browser, BASE, open, check, ok, tap, sheetReady, text, topText, helpText, signedIn, synced, hasToast, viewHas, goTab, closeSheets, onHub, toHub, openCard, showCard, showFcard,
    shots, shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, denied: deniedAs, quietDenied, authUser, SHOTS, join, png, mapServed, stubLogin, fits };
  if (only('daily')) await dailyFlow(helpers);
  if (only('groups')) await groupModules(helpers);
  /* ══════════════════ 3단계: 친구 (tests/smoke.friends.mjs) ══════════════════ */
  if (only('friends')) await friendsFlow(helpers);
  /* ══════════════════ 그룹(circles): 그룹 줄 · 만들기 · 그룹 화면 (tests/smoke.circles.mjs) ══════════════════ */
  if (only('circles')) await circlesFlow(helpers);
  /* ══════════════════ 4단계: 다듬기 (tests/smoke.polish.mjs) ══════════════════ */
  if (only('polish')) await polishFlow(helpers);
  /* ══════════════════ 정산 팀 · 비용마다 나누는 방식 (tests/smoke.teams.mjs) ══════════════════ */
  if (only('teams')) await teamsFlow(helpers);
  /* ══════════════════ 일정 지도: 장소 고르기 · 하루 경로 · 길찾기 (tests/smoke.map.mjs) ══════════════════ */
  if (only('map')) await mapFlow(helpers);
  /* ══════════════════ 일정 순서 바꾸기: 끌기 · 메뉴 · 키보드 · 두 계정 (tests/smoke.order.mjs) ══════════════════ */
  if (only('order')) await orderFlow(helpers);
  /* ══════════════════ 숙소 지도 위치 · 숙소가 일정에 · 보류 (tests/smoke.plan2.mjs) ══════════════════ */
  if (only('plan2')) await plan2Flow(helpers);
  /* ══════════════════ 예약 가격 → 정산 · 항공 · 투어가 일정에 (tests/smoke.bookcost.mjs) ══════════════════ */
  if (only('bookcost')) await bookCostFlow(helpers);
  /* ══════════════════ 현지 통화 · 환율 자동으로 받기 (tests/smoke.currency.mjs) ══════════════════ */
  if (only('currency')) await currencyFlow(helpers);
  /* ══════════════════ 권한 · 참여 · 보안: 보기 전용 · 기능마다 관리자만 · 내보내며 막기 · 초대 기한 (tests/smoke.perms.mjs) ══════════════════ */
  if (only('perms')) await permsFlow(helpers);
  /* ══════════════════ 3단계 새 기능: 여행의 투표 · 공지 · 공유함 · 각자 챙길 것 · 반복 일정 · 내 차례 · 담당은 멤버 키 (tests/smoke.modules2.mjs) ══════════════════ */
  if (only('modules2')) await modules2Flow(helpers);
  /* ══════════════════ 내 모임: 종류 탭 · 즐겨찾기 (tests/smoke.hub.mjs) ══════════════════ */
  if (only('hub')) await hubFlow(helpers);
  /* ══════════════════ 예약 비용 구역 · 일정 · 예약 첨부(사진 · PDF) · 메모와 주소 링크 (tests/smoke.attach.mjs) ══════════════════ */
  if (only('attach')) await attachFlow(helpers);
  /* ══════════════════ 프로필(닉네임 · 사진) · 빈 화면 그림 · 스크롤바 (tests/smoke.profile.mjs) ══════════════════ */
  if (only('profile')) await profileFlow(helpers);
  /* ══════════════════ 국내 · 해외 여행 (tests/smoke.region.mjs) ══════════════════ */
  if (only('region')) await regionFlow(helpers);
  /* ══════════════════ 예약의 교통: 수단 아홉 · 도착 날짜 · 렌터카 · 이동 수단 (tests/smoke.transport.mjs) ══════════════════ */
  if (only('transport')) await transportFlow(helpers);
  /* ══════════════════ 장소 창: 사진과 후기 · 일정에 넣기 · iframe history (tests/smoke.place.mjs) ══════════════════ */
  if (only('place')) await placeFlow(helpers);
  /* ══════════════════ 안드로이드 앱의 광고 배너: 보이는 곳 · 숨기는 곳 · 동의 (tests/smoke.ads.mjs) ══════════════════ */
  if (only('ads')) await adsFlow(helpers);
  /* ══════════════════ 고효율(HEIC) 사진: 피드 · 첨부 · 프로필 (tests/smoke.heic.mjs) ══════════════════ */
  if (only('heic')) await heicFlow(helpers);
  /* ══════════════════ 대화: 모임 · 그룹 · 친구 1:1 방 (tests/smoke.chat.mjs) ══════════════════ */
  if (only('chat')) await chatFlow(helpers);

  check(problems.length === 0, `콘솔 오류 없음${problems.length ? `\n  ${problems.join('\n  ')}` : ''}`);
  check(txRetries.length <= TX_RETRY_MAX, `겹쳐서 다시 돌린 트랜잭션이 지나치게 많지 않음 (${txRetries.length}번)`, txRetries.slice(0, 20));
  check(!realHits.length, `${guardSummary()}${realHits.length ? `\n  ${realHits.join('\n  ')}` : ''}`);
} catch (e) {
  failed = e;
  // 실패한 순간의 화면을 남김 (tests/shots/fail-<이름>.png)
  for (const [name, page] of pages) await page.screenshot({ path: join(SHOTS, `fail-${name}.png`) }).catch(() => { });
} finally {
  await browser.close();
  aiStub.closeAllConnections(); aiStub.close();
}
if (failed) {
  console.error(`not ok ${step + 1} - ${failed.stack || failed.message}`);
  if (problems.length) console.error(`콘솔 오류:\n  ${problems.join('\n  ')}`);
  console.error(`# ${guardSummary()}${realHits.length ? `\n  ${realHits.join('\n  ')}` : ''}`);
  process.exit(1);
}
if (softFails.length) { console.error(`# 계속 가기 모드: 떨어진 확인 ${softFails.length}개`); process.exit(1); }
console.log(`# ${guardSummary()}`);
if (txRetries.length) console.log(`# 겹쳐서 다시 돌린 트랜잭션 ${txRetries.length}번: ${txRetries.join(' · ')}`);
console.log(`\n# 스모크 테스트 통과 (${step}개 확인) · 화면 캡처: tests/shots/`);
