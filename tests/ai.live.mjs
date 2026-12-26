// 우리 모임 — AI 도우미 로그인 모드 확인 (에뮬레이터 + 가짜 제공사 서버, 실제 키·실제 호출 없음)
//
//   firebase emulators:exec --only auth,firestore,hosting --project demo-uritrip "node tests/ai.live.mjs"
//
// 필요: 에뮬레이터(Java 21+), Chrome(다른 위치면 CHROME_PATH), 인터넷(Firebase SDK 를 CDN 에서 받음).
// 확인하는 것
//  - AI 설정이 계정마다 따로 저장됨(ai:<uid>): 같은 기기에서 다른 계정으로 로그인하면 앞사람의 키가 보이지도 쓰이지도 않고,
//    원래 계정으로 돌아오면 다시 넣지 않아도 연결돼 있음
//  - AI 제안을 적용하면 앱의 저장 경로로 Firestore 에 실제로 써지고(에뮬레이터 REST 로 확인), 다른 멤버 화면에도 보임
//  - (4b) 새 간단 모임에 AI 초안을 적용 → Firestore 에 일정·공지·투표·공유함 / 영수증 사진 → 비용 제안 적용 → 비용 행 (사진 바이트는 어디에도 없음)
//  - AI 대화(이 기기의 IndexedDB): 새로고침 뒤 이어짐 · 나가거나 지운 모임 것만 지워짐 · 오프라인 사본으로는 지우지 않음 · 다른 계정에는 안 보임 · 로그아웃하면 빔
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock } from './ai-mock.mjs';
import { png } from './ai.4b.mjs';
import { chatDump, DB_BANNED } from './ai.chats.mjs';
import { BLOCK_REAL_HOSTS, guardBrowser, guardPage, guardSummary, realHits } from './guard.mjs';
import { seedPage } from './fixtures/seed.mjs';

const BASE = process.env.SMOKE_URL || 'http://127.0.0.1:5000/';
const FS = process.env.FIRESTORE_EMULATOR_HOST ? `http://${process.env.FIRESTORE_EMULATOR_HOST}` : 'http://127.0.0.1:8080';
const SHOTS = process.env.AI_SHOTS_DIR || join(dirname(fileURLToPath(import.meta.url)), 'shots');
const RCPT = join(tmpdir(), 'uritrip-live-receipt.png');
writeFileSync(RCPT, png(1600, 2400)); // 세로 영수증 → 긴 변 1280 으로 (853×1280)
const CHROME = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p));
if (!CHROME) { console.error('Chrome 을 찾지 못했어요. CHROME_PATH 로 알려 주세요.'); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });

const KEY = 'sk-ant-mock03-LiveEmu0123456789-LIVETEST-anthropic-K3yZ';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0, fails = 0;
function check(cond, msg, detail) {
  n++;
  if (cond) console.log(`ok ${n} - ${msg}`);
  else { fails++; console.log(`not ok ${n} - ${msg}${detail !== undefined ? `\n    ${JSON.stringify(detail).slice(0, 600)}` : ''}`); }
}

const mock = await startMock();
const url = (who, extra = '') => `${BASE}?emu&as=${who}&aimock=${mock.port}&today=2027-01-05${extra}`;
// index.html 에는 실제 프로젝트 설정이 있음 → 늘 ?emu 로 열고, 진짜 Firebase · Google 서버로 가는 요청은 막고 실패로 처리 (tests/guard.mjs)
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', '--no-default-browser-check', `--host-resolver-rules=${BLOCK_REAL_HOSTS}`] });
guardBrowser(browser);
const problems = [];
let allowOffline = false; // 일부러 서버를 막아 보는 동안 SDK 가 찍는 ‘서버에 닿지 않음’은 문제로 세지 않음
let allowDenied = false; // 일부러 거절당해 보는 동안 SDK 가 찍는 권한 오류는 문제로 세지 않음
async function open(ctx, address, name) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(25000);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  guardPage(page, name);
  await seedPage(page); // 테스트 예시 데이터 (앱에는 없음, localhost 에서만 읽음)
  page.on('pageerror', e => problems.push(`[${name}] ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text()) && !(allowOffline && /Could not reach Cloud Firestore backend/.test(m.text())) && !(allowDenied && /permission|PERMISSION_DENIED|insufficient/i.test(m.text()))) problems.push(`[${name}] ${m.text()}`); if (m.text().includes(KEY)) problems.push(`[${name}] 콘솔에 키`); });
  await page.goto(address, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.AI && !document.querySelector('#app').hidden && FB.user && FB.tripsLoaded);
  // ?emu 가 index.html 의 실제 설정보다 먼저: 에뮬레이터 프로젝트에 붙어 있어야 함
  const pid = await page.evaluate(() => [FB.auth.app.options.projectId, FB.db.app.options.projectId]);
  if (pid.join() !== 'demo-uritrip,demo-uritrip') problems.push(`[${name}] 에뮬레이터가 아닌 프로젝트에 붙음: ${pid.join()}`);
  return page;
}
const settled = page => page.waitForFunction(() => S.pending === 0 && FB.meta.rows && !FB.meta.rows.hasPendingWrites && !FB.fresh.has(S.trip), { timeout: 25000 });
const SET = '.ov.ai-set.open', CHAT = '.ov.ai-chat.open';
// 에뮬레이터 REST 로 (규칙을 건너뛰는 owner 토큰) 문서 읽기
const fval = v => (v == null ? undefined : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(fval) : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fval(x)])) : 'nullValue' in v ? null : Object.values(v)[0]);
const restDocs = async path => ((await (await fetch(`${FS}/v1/projects/demo-uritrip/databases/(default)/documents/${path}?pageSize=300`, { headers: { Authorization: 'Bearer owner' } })).json()).documents || []).map(d => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fval(v)])) }));
const restDoc = async path => { const r = await fetch(`${FS}/v1/projects/demo-uritrip/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer owner' } }); const d = r.status === 200 ? await r.json() : null; return d ? Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fval(v)])) : null; };
/** 대화 창을 열고 한 번 묻고 답을 받음 */
async function say1(page, text) {
  await page.evaluate(() => AI.open()); await page.waitForSelector(`${CHAT} textarea`); await sleep(500);
  mock.script([{ text: `${text} 의 답` }]);
  await page.type(`${CHAT} textarea`, text);
  await page.$eval(`${CHAT} .ai-send`, b => b.click());
  await page.waitForFunction(t => [...document.querySelectorAll('.ov.ai-chat .ai-msg.bot')].some(m => m.innerText.includes(t + ' 의 답')) && !document.querySelector('.ov.ai-chat .ai-msg.live'), {}, text);
}
/** 저장된 대화가 fn 처럼 될 때까지 (안 되면 마지막 것) */
async function dumpWhen(page, fn, ms = 12000) { const t0 = Date.now(); for (;;) { const d = await chatDump(page); if (fn(d) || Date.now() - t0 > ms) return d; await sleep(150); } }
async function askAndApply(page, q) {
  await page.waitForSelector(`${CHAT} textarea`); await sleep(400);
  await page.type(`${CHAT} textarea`, q);
  await page.$eval(`${CHAT} .ai-send`, b => b.click());
  await page.waitForSelector(`${CHAT} .ai-prop [data-ai="card-apply"][data-i="all"]:not([disabled])`);
  await sleep(300);
  await page.$eval(`${CHAT} .ai-prop [data-ai="card-apply"][data-i="all"]`, b => b.click());
  await page.waitForSelector(`${CHAT} .ai-prop .cp-done`);
}

let fatal = null;
try {
  /* ── 1. alice: 예시 여행을 만들고 AI 연결 ── */
  console.log('\n# alice: 로그인 · 예시 여행 · AI 연결');
  const ctxA = await browser.createBrowserContext();
  let alice = await open(ctxA, url('alice'), 'alice');
  // 처음 로그인은 ‘내 모임’(빈 화면)에서 시작 → 테스트 전용 seedTrip 이 테스트 예시의 세부 여행을 만들고 엶 (화면에는 이 길이 없음)
  if (!(await alice.evaluate(() => !!curTrip()))) await alice.evaluate(() => seedTrip());
  await alice.waitForFunction(() => curTrip() && rowsOf('준비').length > 0);
  await settled(alice);
  const aliceUid = await alice.evaluate(() => myUid());
  const tripId = await alice.evaluate(() => S.trip);
  check(!!aliceUid && !!tripId, 'alice 로그인 · 여행 준비됨', { aliceUid, tripId });
  check(await alice.evaluate(() => EMU && !!FIREBASE_CONFIG.projectId && FB.auth.app.options.projectId === 'demo-uritrip' && FB.db.app.options.projectId === 'demo-uritrip'),
    '?emu 는 실제 설정이 있어도 에뮬레이터(demo-uritrip)에 붙음');

  await alice.evaluate(() => AI.openSettings({ key: true })); // ‘내 키’ 쪽으로 (키가 없는 사람의 기본은 앱이 주는 AI)
  await alice.waitForSelector(`${SET} [data-ai-key]`); await sleep(400);
  await alice.type(`${SET} [data-ai-key]`, KEY);
  await alice.$eval(`${SET} [data-ai="connect"]`, b => b.click());
  await alice.waitForSelector(`${SET} [data-ai-model]`);
  const ls = await alice.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('uritrip:v1:ai')).sort());
  check(ls.includes(`uritrip:v1:ai:${aliceUid}`) && !ls.includes('uritrip:v1:ai') && ls.includes(`uritrip:v1:ai-models:${aliceUid}`), '로그인 모드: AI 설정은 계정별 칸(ai:<uid>)에 저장', ls);
  check(await alice.evaluate(k => JSON.parse(localStorage.getItem(`uritrip:v1:ai:${myUid()}`)).key.anthropic === k, KEY), 'alice 의 키가 alice 칸에 있음');
  // 설정 안내는 AI 설정 창의 ? 도움말: 눌러 열고 읽은 뒤 Esc 로 닫음
  await alice.$eval(`${SET} [data-help]`, b => b.click());
  await alice.waitForSelector('.ov.open #help-sheet [data-help-body]');
  const setHelp = await alice.$eval('.ov.open #help-sheet [data-help-body]', el => el.innerText);
  await alice.keyboard.press('Escape');
  await alice.waitForFunction(() => !document.querySelector('.ov.open #help-sheet'));
  check(setHelp.includes('이 기기에서도 내 계정으로 로그인했을 때만 쓰여요'), '설정 안내(? 도움말): 이 기기에서도 내 계정으로 로그인했을 때만');
  check(!!(await alice.$(`${SET} .ai-sync`)), '로그인 모드에서는 “내 계정에 저장” 토글이 보임');
  await alice.$eval(`${SET} [data-ai="done"]`, b => b.click());
  await sleep(500);

  /* ── 2. 제안 → 적용 → Firestore ── */
  console.log('\n# alice: AI 제안 적용 → Firestore');
  await alice.evaluate(() => { if (!document.querySelector('.ov.ai-chat.open')) AI.open(); });
  await alice.waitForSelector(`${CHAT} textarea`); await sleep(400);
  mock.script([
    { text: '제안할게요.', calls: [{ name: 'propose_changes', args: { summary: '라이브 확인', changes: [
      { op: 'create', tab: '준비', fields: { 할일: 'LIVEMARK 선크림', 상태: '미완' } },
      { op: 'update', tab: '준비', ref: '{{ref:수화물 구매}}', fields: { 상태: '완료' } },
    ] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  await alice.type(`${CHAT} textarea`, '선크림 추가하고 수화물은 끝났어');
  await alice.$eval(`${CHAT} .ai-send`, b => b.click());
  await alice.waitForSelector(`${CHAT} .ai-prop [data-ai="card-apply"][data-i="all"]:not([disabled])`);
  await sleep(300);
  await alice.$eval(`${CHAT} .ai-prop [data-ai="card-apply"][data-i="all"]`, b => b.click());
  await alice.waitForSelector(`${CHAT} .ai-prop .cp-done`);
  await settled(alice);
  const foot = await alice.$eval(`${CHAT} .ai-prop .cp-done`, el => el.innerText);
  check(foot.includes('2건 적용됨'), '카드: 2건 적용됨', foot);
  await alice.screenshot({ path: join(SHOTS, 'ai-live-16-card-applied.png') });

  // 에뮬레이터에 실제로 써졌는지 (규칙을 건너뛰는 owner 토큰으로 읽기)
  const r = await fetch(`${FS}/v1/projects/demo-uritrip/databases/(default)/documents/groups/${tripId}/rows?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
  const docs = ((await r.json()).documents || []).map(d => Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, v.stringValue ?? v.integerValue ?? v.doubleValue ?? v.booleanValue ?? ''])));
  const live = docs.find(d => d.할일 === 'LIVEMARK 선크림');
  const bag = docs.find(d => d.할일 === '수화물 구매');
  check(!!live && live.tab === '준비' && live.상태 === '미완' && !('여행' in live) && !('id' in live), 'Firestore: 새 할 일 문서가 생김 (tab=준비, 앱이 쓰는 모양 그대로)', live);
  check(!!bag && bag.상태 === '완료', 'Firestore: 수화물 구매 상태가 완료로 바뀜', bag);

  /* ── 2b. 간단 모임: 공지 · 날짜 투표 · 공유함 링크 · 일정 제안 → Firestore (주인이 적용) ── */
  console.log('\n# alice: 간단 모임에서 모임 기능 제안 적용 → Firestore');
  await alice.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  const meetId = await alice.evaluate(() => {
    const id = uid('여행');
    createRow('여행', { 이름: 'AI 정기 모임', kind: 'meetup', 시작일: '', 종료일: '', 인원: '', 멤버: '', 정산단위: '', 환율: '', 메모: '', 토픽: '', modules: KINDS.meetup.modules.slice(), ...ownerFields(), id, 여행: id });
    openGroup(id);
    return id;
  });
  await alice.waitForFunction(id => S.trip === id && !FB.fresh.has(id) && FB.loaded.has(id), { timeout: 25000 }, meetId);
  await settled(alice);
  await alice.evaluate(() => AI.open());
  mock.script([
    { text: '제안할게요.', calls: [{ name: 'propose_changes', args: { summary: '다음 모임 준비', changes: [
      { op: 'create', tab: '공지', fields: { 제목: 'LIVENOTE 2월 모임 안내', 본문: '날짜 투표 해 주세요', 고정: '예' } },
      { op: 'create', tab: '투표', fields: { 질문: 'LIVEPOLL 2월 언제?', 종류: '날짜', 선택지: ['2027-02-13', '2027-02-20 18:30'], 마감: '2027-01-30 21:00' } },
      { op: 'create', tab: '공유', fields: { 종류: '링크', 제목: 'LIVELINK 예약', 링크: 'https://example.com/live' } },
      { op: 'create', tab: '일정', fields: { 날짜: '2027-02-13', 시간: '18:30', 제목: 'LIVEPLAN 2월 모임' } },
    ] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  await askAndApply(alice, '2월 모임 준비해 줘');
  await settled(alice);
  check((await alice.$eval(`${CHAT} .ai-prop .cp-done`, el => el.innerText)).includes('4건 적용됨'), '간단 모임 카드: 4건 적용됨');
  await alice.screenshot({ path: join(SHOTS, 'ai-live-16b-meetup-card.png') });
  const mrows = await restDocs(`groups/${meetId}/rows`);
  const ln = mrows.find(d => d.제목 === 'LIVENOTE 2월 모임 안내'), lp = mrows.find(d => d.질문 === 'LIVEPOLL 2월 언제?'), ll = mrows.find(d => d.제목 === 'LIVELINK 예약'), lpl = mrows.find(d => d.제목 === 'LIVEPLAN 2월 모임');
  check(!!ln && ln.tab === '공지' && ln.uid === aliceUid && ln.고정 === '예' && !Object.keys(ln.읽음 || {}).length, 'Firestore: AI 제안 공지 (tab=공지 · 쓴 사람 alice · 고정 · 읽음 비어 있음)', ln);
  check(!!lp && lp.tab === '투표' && lp.종류 === '날짜' && (lp.선택지 || []).join() === '2027-02-13,2027-02-20 18:30' && lp.진행 === '열림' && lp.마감 > Date.now() && !Object.keys(lp.표 || {}).length && lp.uid === aliceUid, 'Firestore: AI 제안 날짜 투표 (선택지 배열 · 마감 밀리초 · 열림 · 표 없음)', lp);
  check(!!ll && ll.tab === '공유' && ll.링크 === 'https://example.com/live' && ll.uid === aliceUid, 'Firestore: AI 제안 공유함 링크', ll);
  const mg = await restDoc(`groups/${meetId}`);
  check(!!lpl && mg && mg.next && mg.next.date === '2027-02-13' && mg.next.time === '18:30' && mg.next.title === 'LIVEPLAN 2월 모임', 'Firestore: AI 제안 일정 + 모임 문서의 다음 일정 요약(next)도 같이', { plan: !!lpl, next: mg && mg.next });
  const meetInvite = await alice.evaluate(() => inviteURL(curTrip()));
  await alice.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);

  /* ── 2c. (4b) 새 간단 모임 → AI 초안 → 적용 → Firestore · 영수증 사진 → 비용 제안 → 적용 → 비용 행 ── */
  console.log('\n# alice: 새 간단 모임에 AI 초안 · 영수증 → 비용');
  const draftId = await alice.evaluate(() => {
    const id = uid('여행');
    createRow('여행', { 이름: 'AI 초안 모임', kind: 'meetup', 시작일: '', 종료일: '', 인원: '', 멤버: '', 정산단위: '', 환율: '', 메모: '', 토픽: '', modules: KINDS.meetup.modules.slice(), ...ownerFields(), id, 여행: id });
    openGroup(id);
    return id;
  });
  await alice.waitForFunction(id => S.trip === id && !FB.fresh.has(id) && FB.loaded.has(id), { timeout: 25000 }, draftId);
  await settled(alice);
  await alice.evaluate(() => AI.draft());
  await alice.waitForSelector(`${CHAT} .ai-draft .ai-chip.ex`); await sleep(400);
  check((await alice.$eval(`${CHAT} textarea`, t => t.placeholder)).includes('매달 둘째 주 독서 모임'), '로그인 모드: AI.draft() → 대화가 초안 입력으로 열림 (간단 모임 예시)');
  mock.script([
    { text: '초안이에요.', calls: [{ name: 'propose_changes', args: { summary: '독서 모임 초안', changes: [
      { op: 'create', tab: '일정', fields: { 날짜: '2027-02-13', 시간: '', 제목: 'LIVEDRAFT 첫 모임' } },
      { op: 'create', tab: '공지', fields: { 제목: 'LIVEDRAFT 안내', 본문: '첫 책은 투표로 정해요', 고정: '예' } },
      { op: 'create', tab: '투표', fields: { 질문: 'LIVEDRAFT 첫 책', 종류: '선택', 선택지: ['소설', '에세이'] } },
      { op: 'create', tab: '공유', fields: { 종류: '메모', 제목: 'LIVEDRAFT 준비물', 메모: '읽은 책 한 권' } },
    ] } }] },
    { text: '카드에서 적용해 주세요. 어디서 만날까요?' },
  ]);
  await askAndApply(alice, '매달 둘째 주 독서 모임');
  await settled(alice);
  check((await alice.$eval(`${CHAT} .ai-prop .cp-done`, el => el.innerText)).includes('4건 적용됨'), '초안 카드: 4건 적용됨');
  const drows = await restDocs(`groups/${draftId}/rows`);
  const dPlan = drows.find(d => d.제목 === 'LIVEDRAFT 첫 모임'), dNote = drows.find(d => d.제목 === 'LIVEDRAFT 안내'), dPoll = drows.find(d => d.질문 === 'LIVEDRAFT 첫 책'), dMemo = drows.find(d => d.제목 === 'LIVEDRAFT 준비물');
  check(!!dPlan && dPlan.tab === '일정' && !!dNote && dNote.tab === '공지' && dNote.uid === aliceUid && !!dPoll && dPoll.tab === '투표' && dPoll.진행 === '열림' && !Object.keys(dPoll.표 || {}).length && !!dMemo && dMemo.tab === '공유' && dMemo.uid === aliceUid
    && [dPlan, dNote, dPoll, dMemo].every(d => d.수정자 === aliceUid && d.수정시각 != null),
    'Firestore: 새 간단 모임에 AI 초안(일정 · 공지 · 투표 · 공유함)이 앱의 저장 경로로 써짐 (쓴 사람 · 수정자 · 표 비어 있음)', { dPlan: !!dPlan, dNote: dNote && dNote.uid, dPoll: dPoll && dPoll.진행, dMemo: !!dMemo });
  const dg = await restDoc(`groups/${draftId}`);
  check(dg && dg.next && dg.next.title === 'LIVEDRAFT 첫 모임', 'Firestore: 초안 일정이 모임 문서의 다음 일정 요약(next)에도', dg && dg.next);
  await alice.screenshot({ path: join(SHOTS, 'ai-live-16d-draft-applied.png') });
  // 영수증: 고르기 → 보낼지 묻기 → 보내기 → 비용 카드 → 적용
  const nR = mock.requests.length;
  const [fc] = await Promise.all([alice.waitForFileChooser(), alice.click(`${CHAT} [data-ai="receipt"]`)]);
  await fc.accept([RCPT]);
  await alice.waitForSelector('.ov.ai-rcov.open [data-ai-ok]', { visible: true }); await sleep(400);
  check((await alice.$eval('.ov.ai-rcov.open', el => el.innerText)).includes('이 사진이 Anthropic(Claude)로 전송돼요') && mock.requests.length === nR, '영수증: 보내기 전에 ‘이 사진이 Anthropic(Claude)로 전송돼요’ · 아직 안 보냄');
  await alice.type('.ov.ai-rcov.open [data-ai-cap]', '내가 냈어');
  mock.script([
    { text: '영수증으로 정리했어요.', calls: [{ name: 'propose_changes', args: { summary: '영수증 비용 1건', changes: [{ op: 'create', tab: '비용', fields: { 항목: 'LIVERCPT 저녁', 금액: 52000, 날짜: '2027-02-13', 분류: '식비' } }] } }] },
    { text: '카드에서 적용해 주세요. 누가 냈는지 알려 주시면 결제자도 넣을게요.' },
  ]);
  await alice.$eval('.ov.ai-rcov.open [data-ai-ok]', b => b.click());
  await alice.waitForSelector(`${CHAT} .ai-prop:last-of-type [data-ai="card-apply"][data-i="all"]:not([disabled])`);
  await sleep(300);
  await alice.evaluate(() => [...document.querySelectorAll('.ov.ai-chat .ai-prop')].pop().querySelector('[data-ai="card-apply"][data-i="all"]').click());
  await alice.waitForFunction(() => { const c = [...document.querySelectorAll('.ov.ai-chat .ai-prop')].pop(); return c && c.querySelector('.cp-done'); });
  await settled(alice);
  const rq = mock.requests.slice(nR).filter(q => q.method === 'POST');
  const mid = rq[0] && rq[0].images && rq[0].images[0] ? rq[0].images[0].mid : 'NO-IMAGE';
  check(rq.length === 2 && rq[0].images.length === 1 && rq[0].images[0].w === 853 && rq[0].images[0].h === 1280 && !rq[0].imageError && !(rq[1].images || []).length && !JSON.stringify(rq[1].body).includes(mid),
    '영수증 요청: 첫 요청에만 사진 한 장(853×1280 JPEG, Anthropic image 블록), 다음 요청에는 없음', rq.map(q => ({ images: q.images, err: q.imageError })));
  const rrows = await restDocs(`groups/${draftId}/rows`);
  const rc = rrows.find(d => d.항목 === 'LIVERCPT 저녁');
  check(!!rc && rc.tab === '비용' && rc.금액 === 52000 && rc.날짜 === '2027-02-13' && rc.분류 === '식비' && (rc.결제자 || '') === '' && rc.수정자 === aliceUid, 'Firestore: 영수증 제안이 비용 행으로 써짐 (원 · 낸 사람은 비움)', rc);
  const leak = JSON.stringify(rrows).includes(mid) || (await alice.evaluate(m => Object.keys(localStorage).some(k => (localStorage.getItem(k) || '').includes(m)) || Object.keys(sessionStorage).some(k => (sessionStorage.getItem(k) || '').includes(m)) || document.documentElement.outerHTML.includes(m), mid));
  check(!leak, '사진 바이트는 Firestore · localStorage · sessionStorage · 화면 어디에도 없음');
  await alice.screenshot({ path: join(SHOTS, 'ai-live-16e-receipt-applied.png') });
  await alice.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  await alice.evaluate(id => openGroup(id, { push: false }), tripId); // 아래는 다시 세부 여행으로
  await alice.waitForFunction(id => S.trip === id && !S.hub, {}, tripId);

  /* ── 3. 다른 멤버(bob)의 화면에도 보임 ── */
  console.log('\n# bob: 초대 링크로 들어와서 보기');
  const invite = await alice.evaluate(() => inviteURL(curTrip()));
  const ctxB = await browser.createBrowserContext();
  const bob = await open(ctxB, `${invite}&emu&as=bob&aimock=${mock.port}&today=2027-01-05`, 'bob');
  await bob.waitForFunction(id => S.trip === id && rowsOf('준비').some(r => r.할일 === 'LIVEMARK 선크림'), { timeout: 25000 }, tripId);
  check(true, 'bob: 초대로 합류 → alice 가 AI 제안으로 추가한 할 일이 보임');
  check(await bob.evaluate(() => AI.isReady() && AI.canReview() === 'app' && !Object.keys(localStorage).some(k => k.startsWith('uritrip:v1:ai'))), 'bob(다른 기기)에는 alice 의 AI 설정이 없음 (앱이 주는 AI)');

  /* ── 3b. 멤버(bob)가 공지 제안을 적용 → 규칙이 거절 → 카드에 분명한 오류 ── */
  console.log('\n# bob: 간단 모임에서 공지 제안 → 거절');
  await bob.goto(`${meetInvite}&emu&as=bob&aimock=${mock.port}&today=2027-01-05`, { waitUntil: 'domcontentloaded' });
  await bob.waitForFunction(id => FB.user && S.trip === id && FB.loaded.has(id) && !S.hub, { timeout: 25000 }, meetId);
  check(await bob.evaluate(() => !canManage(curTrip())), 'bob: 간단 모임에 일반 멤버로 들어옴');
  await bob.evaluate(() => AI.openSettings({ key: true }));
  await bob.waitForSelector(`${SET} [data-ai-key]`); await sleep(400);
  await bob.type(`${SET} [data-ai-key]`, KEY);
  await bob.$eval(`${SET} [data-ai="connect"]`, b => b.click());
  await bob.waitForSelector(`${SET} [data-ai-model]`);
  await bob.$eval(`${SET} [data-ai="done"]`, b => b.click());
  await sleep(500);
  await bob.evaluate(() => AI.open());
  await bob.waitForSelector(`${CHAT} .ai-chip`);
  const bobChips = await bob.$$eval(`${CHAT} .ai-chip`, a => a.map(b => b.textContent.trim()));
  check(!bobChips.includes('다음 모임 공지 초안') && bobChips.includes('날짜 투표 만들어줘'), '멤버의 빠른 질문: 날짜 투표는 있고 다음 모임 공지 초안은 없음 (공지는 주인·관리자만)', bobChips);
  mock.script([
    { text: '제안할게요.', calls: [{ name: 'propose_changes', args: { summary: '공지', changes: [{ op: 'create', tab: '공지', fields: { 제목: 'BOBNOTE 멤버 공지' } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  // 1단계 권한 뒤: 멤버에게는 공지 제안 도구 자체가 없고(tab 목록에 없음), 그래도 제안하면 도구 오류 → 카드 없음 · 쓰기 없음 (규칙도 거절)
  const nB = mock.requests.length;
  await bob.waitForSelector(`${CHAT} textarea`); await sleep(400);
  await bob.type(`${CHAT} textarea`, '공지 하나 올려 줘');
  await bob.$eval(`${CHAT} .ai-send`, b => b.click());
  await bob.waitForFunction(() => document.querySelector('.ov.ai-chat.open').innerText.includes('카드에서 적용해 주세요'), { timeout: 25000 });
  await sleep(400);
  const bq = mock.requests.slice(nB).filter(q => q.method === 'POST').map(q => JSON.stringify(q.body || ''));
  check(bq.length >= 2 && !/"enum":\[[^\]]*"공지"/.test(bq[0]) && bq[1].includes('주인과 관리자만') && !(await bob.$(`${CHAT} .ai-prop`))
    && !(await restDocs(`groups/${meetId}/rows`)).some(d => d.제목 === 'BOBNOTE 멤버 공지') && await bob.evaluate(() => !S.data.공지.some(n => n.제목 === 'BOBNOTE 멤버 공지')),
    '멤버에게는 공지 제안 도구가 없고, 제안해도 도구 오류(주인과 관리자만) · 카드 없음 · 화면과 Firestore 에 남지 않음', bq.map(x => x.slice(0, 120)));
  await bob.screenshot({ path: join(SHOTS, 'ai-live-16c-notice-denied.png') });

  console.log('\n# bob: 모임을 나가면 그 모임의 AI 대화만 지워짐');
  await bob.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(400);
  await bob.evaluate(id => openGroup(id), tripId);
  await bob.waitForFunction(id => S.trip === id && FB.rowsTrip === id && FB.meta.rows && FB.loaded.has(id), {}, tripId);
  await say1(bob, 'BOBKEEP 여행 질문');
  let bd = await dumpWhen(bob, d => d.chats === 2 && d.text.includes('BOBKEEP'));
  check(bd.chats === 2 && new Set(bd.recs.map(x => x.group)).size === 2, 'bob: 두 모임의 대화가 따로 저장됨', bd.recs.map(x => x.group));
  await bob.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(400);
  check(await bob.evaluate(id => leaveTrip(id), meetId) !== false, 'bob: 간단 모임에서 나감');
  bd = await dumpWhen(bob, d => d.chats === 1);
  check(bd.chats === 1 && bd.recs[0].group === tripId, '나간 모임의 대화만 지워지고 다른 모임의 대화는 남음', bd.recs.map(x => x.group));
  // 다른 사람이 내보냄(다른 기기에서 나간 것과 같음) → 서버가 확인한 전체 목록에 없으니 정리
  const bobUid = await bob.evaluate(() => myUid());
  await bob.evaluate(id => { if (S.hub || S.trip !== id) openGroup(id); }, tripId); // 대화 창을 열고 새 대화에 적는 중에 내보내짐
  await bob.waitForFunction(id => S.trip === id && FB.rowsTrip === id && FB.meta.rows && FB.loaded.has(id), {}, tripId);
  await bob.evaluate(() => AI.open()); await bob.waitForSelector(`${CHAT} .ai-msg`); await sleep(400);
  await bob.$eval(`${CHAT} [data-ai="new"]`, b => b.click()); await sleep(200); await bob.type(`${CHAT} textarea`, 'KICKDRAFT 적던 글'); await sleep(1000);
  check(await alice.evaluate((id, u) => removeMember(id, u), tripId, bobUid) !== false, 'alice: bob 을 여행에서 내보냄');
  bd = await dumpWhen(bob, d => d.chats === 0);
  check(bd.chats === 0, '내보내진 모임의 대화도 서버 목록을 받은 뒤 지워짐', bd.recs.map(x => x.group));
  await bob.waitForFunction(() => !document.querySelector('.ov.ai-chat')); await sleep(1200); bd = await chatDump(bob);
  check(!bd.text.includes('KICKDRAFT') && bd.chats === 0, '보고 있던 대화 창은 닫히고 적던 글도 다시 저장되지 않음', bd.meta);
  await bob.close(); await ctxB.close();

  /* ── 3c. AI 대화: 새로고침 · 오프라인 사본 · 모임 지우기 ── */
  console.log('\n# alice: AI 대화가 이 기기에 이어짐');
  let ad = await chatDump(alice);
  check(ad.recs.length >= 3 && ad.recs.every(x => x.acct === aliceUid) && [tripId, meetId, draftId].every(g => ad.recs.some(x => x.group === g)), '세 모임의 대화가 alice 의 것으로 저장됨', ad.recs.map(x => [x.group, x.title]));
  check(!DB_BANNED.test(ad.text) && !ad.text.includes(KEY) && !ad.text.includes(mid), '대화 기록에 영수증 사진 바이트 · 키 · 제공사 원본 블록이 없음', (DB_BANNED.exec(ad.text) || [])[0]);
  await alice.reload({ waitUntil: 'domcontentloaded' });
  await alice.waitForFunction(id => window.AI && FB.user && S.trip === id && FB.loaded.has(id) && FB.meta.rows && !FB.meta.rows.fromCache, {}, tripId);
  await alice.evaluate(() => AI.open()); await alice.waitForSelector(`${CHAT} .ai-prop .cp-done`); await sleep(400);
  check(await alice.evaluate(() => document.querySelector('.ov.ai-chat').innerText.includes('선크림 추가하고 수화물은 끝났어') && document.querySelectorAll('.ov.ai-chat [role="tab"]').length === 1), '새로고침 뒤 하던 대화와 적용한 카드가 그대로');
  await alice.screenshot({ path: join(SHOTS, 'ai-live-17-chat-restored.png') });
  await alice.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(400);
  // 목록에 없는 모임의 대화를 하나 넣어 두고 서버에 닿지 않게 켬 → 캐시 목록으로는 지우지 않아야 함
  await alice.evaluate(u => new Promise(res => { const rq = indexedDB.open('uritrip-chats'); rq.onsuccess = () => { const d = rq.result, t = d.transaction('chats', 'readwrite'), s = t.objectStore('chats'), g = s.getAll(); g.onsuccess = () => s.put({ ...g.result[0], acct: u, group: 'ghost-group', id: 'ghost1', rev: 1 }); t.oncomplete = () => { d.close(); res(); }; }; }), aliceUid);
  allowOffline = true;
  await alice.setRequestInterception(true);
  const block = q => { if (q.url().startsWith(FS)) q.abort().catch(() => {}); else q.continue().catch(() => {}); };
  alice.on('request', block);
  await alice.reload({ waitUntil: 'domcontentloaded' });
  await alice.waitForFunction(() => window.AI && FB.user && FB.tripsLoaded && FB.meta.trips && FB.meta.trips.fromCache && S.data.여행.length > 0, { timeout: 40000 });
  await sleep(1500);
  ad = await chatDump(alice);
  check(ad.recs.some(x => x.group === 'ghost-group') && [tripId, meetId, draftId].every(g => ad.recs.some(x => x.group === g)), '서버에 닿지 않아 기기의 사본 목록으로 켰을 때는 어떤 대화도 지우지 않음', ad.recs.map(x => x.group));
  alice.off('request', block); await alice.setRequestInterception(false); allowOffline = false;
  await alice.reload({ waitUntil: 'domcontentloaded' });
  await alice.waitForFunction(() => window.AI && FB.user && FB.meta.trips && !FB.meta.trips.fromCache, { timeout: 40000 });
  ad = await dumpWhen(alice, d => !d.recs.some(x => x.group === 'ghost-group'));
  check(!ad.recs.some(x => x.group === 'ghost-group') && [tripId, meetId, draftId].every(g => ad.recs.some(x => x.group === g)), '서버 목록을 받으면 내 모임이 아닌 것만 정리', ad.recs.map(x => x.group));
  await alice.waitForFunction(id => S.data.여행.some(t => t.id === id), {}, draftId);
  await alice.evaluate(id => deleteTrip(id), draftId);
  ad = await dumpWhen(alice, d => !d.recs.some(x => x.group === draftId));
  check(!ad.recs.some(x => x.group === draftId) && [tripId, meetId].every(g => ad.recs.some(x => x.group === g)), '모임을 지우면 그 모임의 대화만 지워짐', ad.recs.map(x => x.group));

  /* ── 4. 같은 기기에서 다른 계정(carol) → 앞사람의 키는 안 보이고 안 쓰임 ── */
  console.log('\n# 같은 기기에서 계정 바꾸기');
  await alice.close();
  const carol = await open(ctxA, url('carol'), 'carol');
  const carolUid = await carol.evaluate(() => myUid());
  check(carolUid && carolUid !== aliceUid && (await carol.evaluate(() => AI.canReview())) === 'app', 'carol 로 로그인하면 앱이 주는 AI (alice 의 키를 쓰지 않음)', { carolUid });
  await carol.evaluate(() => AI.openSettings({ key: true }));
  await carol.waitForSelector(`${SET} [data-ai-key]`); await sleep(400);
  const carolSet = await carol.evaluate(() => ({ card: !!document.querySelector('.ov.ai-set .ai-card'), html: document.documentElement.outerHTML }));
  check(!carolSet.card && !carolSet.html.includes(KEY) && !carolSet.html.includes(KEY.slice(-4)), 'carol 의 AI 설정 화면: 키 입력칸만 · alice 키(끝 4자리 포함)가 보이지 않음');
  const cd = await dumpWhen(carol, d => d.chats === 0);
  check(cd.chats === 0 && !cd.text.includes(aliceUid) && !cd.text.includes('선크림'), '다른 계정으로 들어오면 앞 계정의 AI 대화는 이 기기에서 지워짐', cd.recs.map(x => x.title));
  const nPost = mock.requests.length;
  await carol.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  await carol.evaluate(() => AI.open());
  await sleep(600);
  check(await carol.evaluate(() => !!document.querySelector('.ov.ai-chat .ai-empty') && !/Claude|Anthropic/.test(document.querySelector('.ov.ai-chat').innerText)) && !mock.requests.slice(nPost).some(q => q.provider !== 'app'), 'carol 의 대화 화면: 앱이 주는 AI · alice 의 키로 간 요청 없음', mock.requests.slice(nPost).map(q => [q.provider, q.path]));
  check(await carol.evaluate(a => localStorage.getItem(`uritrip:v1:ai:${a}`) !== null && localStorage.getItem(`uritrip:v1:ai:${myUid()}`) === null, aliceUid), 'alice 의 칸은 이 기기에 그대로 남아 있음 (carol 은 아직 칸이 없음)');
  await carol.close();
  const alice2 = await open(ctxA, url('alice'), 'alice-again');
  check(await alice2.evaluate(() => AI.isReady()), 'alice 로 돌아오면 키를 다시 넣지 않아도 연결돼 있음');
  check(!mock.requests.some(q => q.echoError), '가짜 서버의 되돌려 보내기 확인 통과');
  check(!mock.requests.some(q => q.provider !== 'app' && [tripId, aliceUid, carolUid, 'alice@example.com'].some(s => JSON.stringify(q.body || '').includes(s))), '제공사로 간 요청에 모임 문서 id · uid · 이메일이 없음');
  // 로그아웃: 물어보는 글에 AI 대화 · 새로고침 전에 다 지움 · 받던 답이 되살리지 않음
  await alice2.evaluate(id => openGroup(id), tripId);
  await alice2.waitForFunction(id => S.trip === id && FB.rowsTrip === id && FB.meta.rows && FB.loaded.has(id) && !FB.meta.rows.fromCache, {}, tripId);
  await say1(alice2, 'LOGOUTCHAT 질문');
  check((await dumpWhen(alice2, d => d.chats === 1)).chats === 1, 'alice: 로그아웃하기 전 대화 하나');
  mock.script([{ text: `LATE ${'가'.repeat(200)}`, slow: true }]);
  await alice2.type(`${CHAT} textarea`, '늦게 끝날 질문'); await alice2.$eval(`${CHAT} .ai-send`, b => b.click());
  await alice2.waitForSelector(`${CHAT} .ai-msg.live`); await sleep(300);
  await alice2.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(450);
  await alice2.evaluate(() => history.replaceState(history.state, '', location.href.replace('&as=alice', ''))); // 새로고침 뒤 테스트 계정으로 저절로 다시 들어오지 않게
  await alice2.evaluate(() => { logout(); });
  await alice2.waitForSelector('.ov.open [data-ok]', { visible: true }); await sleep(400);
  check((await alice2.$eval('.ov.open', el => el.innerText)).includes('AI 대화'), '로그아웃 확인 글에 이 기기의 AI 대화도 지운다고 적음');
  await alice2.screenshot({ path: join(SHOTS, 'ai-live-18-logout.png') });
  await Promise.all([alice2.waitForNavigation({ waitUntil: 'domcontentloaded' }), alice2.$eval('.ov.open [data-ok]', b => b.click())]);
  await alice2.waitForFunction(() => window.AI && typeof FB !== 'undefined' && FB.auth); await sleep(2500);
  const od = await chatDump(alice2);
  check(od.chats === 0 && od.spill.length === 0 && od.claims.length === 0 && !od.text.includes('LOGOUTCHAT') && !od.text.includes('LATE'), '로그아웃하면 이 기기의 AI 대화가 모두 지워짐 (받던 답도 다시 저장되지 않음)', od.recs.map(x => x.title));
  await alice2.close();
  await ctxA.close();
} catch (e) {
  fatal = e;
  console.log(`\nnot ok - 멈춤: ${e && e.stack || e}`);
}
check(!problems.length, '페이지 오류 · 콘솔 오류 없음 · 콘솔에 키 없음', problems);
check(!realHits.length, guardSummary(), realHits);
await browser.close();
await mock.close();
console.log(`\n# ${fails || fatal ? 'FAIL' : 'PASS'} · ${n - fails}/${n}${fatal ? ' · 중단됨' : ''}`);
process.exit(fails || fatal || realHits.length ? 1 : 0);
