// 스모크 테스트: 3단계 새 기능 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=modules2
// 에뮬레이터 두 계정: 카이(Kai, 주인) · 루(Lou, 초대 링크로)
//   여행에서 투표 · 공지 · 공유함 켜기(탭바 4개 + 더보기 · 홈 칸) → 내 차례(안 한 투표 · 안 읽은 공지) → 각자 챙길 것(두 계정이 동시에 체크 · 서로 안 지워짐 · 명단 · 보기 전용도 자기 체크)
//   → 간단 모임: 반복 일정(매주 · 4회차 · 이 회차만 · 이후 모두 · 지운 회차는 다시 안 생김 · 두 사람이 동시에 열어도 회차가 하나씩 · 이후 모두 지우기)
//   → 내 차례(참석 응답 · 내 담당 할 일 · 보낼 돈, 할 일 칸에서는 빠짐) → 담당은 멤버 키로 저장(닉네임을 바꿔도 담당 유지 · 예전 이름 값도 그 사람)
// 화면 캡처: tests/shots/m2-*.png (360×640 라이트/다크), MOD2_SHOTS 가 있으면 그 폴더에도
import { mkdirSync, copyFileSync } from 'node:fs';

export async function modules2Flow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, text, topText, helpText, signedIn, hasToast, goTab, closeSheets, onHub, openCard,
    shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, SHOTS, join } = h;
  const until = async (fn, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites) && !(FB.meta.trips && FB.meta.trips.hasPendingWrites));
  const MOD2 = process.env.MOD2_SHOTS || '';
  if (MOD2) mkdirSync(MOD2, { recursive: true });
  const shot2 = async (page, name, sel = '') => {
    await page.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
    if (sel) { await page.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await page.evaluate(s => { const el = document.querySelector(s); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0) - 8 }); }, sel); await sleep(200); }
    await shotsAt(page, `m2-${name}`, 360, 640);
    if (MOD2) for (const s of ['light', 'dark']) copyFileSync(join(SHOTS, `m2-${name}-360x640-${s}.png`), join(MOD2, `${name}-${s}.png`));
  };
  const rowsWith = async (gid, test) => (await restList(`groups/${gid}/rows`)).map(d => ({ id: d.name.split('/').pop(), ...fields(d) })).filter(test);
  const viewText = p => p.evaluate(() => document.querySelector('#view').textContent.replace(/\s+/g, ' '));
  const mineText = p => p.evaluate(() => { const c = document.querySelector('#view [data-key="h-mine"]'); return c ? c.textContent.replace(/\s+/g, ' ') : ''; });

  /* ══════════ 준비: 카이의 여행, 루는 초대 링크로 ══════════ */
  const [ctxK, ctxL] = await Promise.all([1, 2].map(() => browser.createBrowserContext()));
  const K = await open(ctxK, `${BASE}?emu&as=kai2`, 'Kai2');
  await signedIn(K);
  await K.evaluate(() => setNick('Kai', { quiet: true }));
  const tid = await mkGroup(K, { 이름: '모듈 여행', kind: 'trip', 시작일: ymdOff(20), 종료일: ymdOff(23), modules: ['plan', 'book', 'feed', 'money', 'prep'] });
  await K.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, tid);
  const invite = await K.evaluate(id => inviteURL(groupById(id)), tid);
  const L = await open(ctxL, `${invite}&emu&as=lou2`, 'Lou2');
  await signedIn(L);
  await L.evaluate(() => setNick('Lou', { quiet: true }));
  await L.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, tid);
  await K.waitForFunction(id => (groupById(id).memberUids || []).length === 2, {}, tid);
  const [kUid, lUid] = await Promise.all([K, L].map(p => p.evaluate(() => myUid())));
  await openCard(K, tid);

  /* ══════════ 1. 여행에서 투표 · 공지 · 공유함 켜기 → 탭바 4개 + 더보기 · 홈 칸 ══════════ */
  await K.evaluate(() => openModules());
  await sheetReady(K, '.ov.open [data-mod="poll"]');
  check(await K.evaluate(() => ['notice', 'poll', 'share'].every(k => { const b = document.querySelector(`.ov.open [data-mod="${k}"]`); return b && b.getAttribute('aria-checked') === 'false'; }) && !document.querySelector('.ov.open [data-mod="rsvp"]')),
    '여행의 기능 켜고 끄기: 공지 · 투표 · 공유함이 꺼진 채로 있음 (참석 · 회비는 여행에 없음)');
  for (const k of ['poll', 'notice', 'share']) { await tap(K, `.ov.open [data-mod="${k}"]`); await K.waitForFunction(k => hasMod(curTrip(), k), {}, k); await sleep(200); }
  await until(async () => { const r = await restGet(`groups/${tid}`); const m = r.status === 200 ? fields(r.doc).modules || [] : []; return ['poll', 'notice', 'share'].every(k => m.includes(k)); }, '모임 문서 modules');
  ok('주인이 여행에서 투표 · 공지 · 공유함을 켬 (모임 문서 modules)');
  await closeSheets(K);
  const bar = await L.waitForFunction(() => { const t = [...document.querySelectorAll('#tabbar .tab')].map(b => b.dataset.tab); return t.includes('more') && t; }).then(x => x.jsonValue());
  check(bar.join() === 'home,plan,book,money,feed,more', '탭이 6칸을 넘으면 홈 + 일정 · 예약 · 정산 · 피드 + 더보기 (KINDS.trip.bar)', bar);
  await tap(L, '#tabbar [data-tab="more"]');
  await sheetReady(L, '.ov.open [data-k="poll"]');
  check(await L.evaluate(() => ['notice', 'poll', 'prep', 'share'].every(k => !!document.querySelector(`.ov.open [data-k="${k}"]`))), '더보기: 공지 · 투표 · 준비 · 공유함');
  await closeSheets(L);

  // 카이: 투표 · 고정 공지 · 공유 하나 → 루의 홈: 내 차례(안 한 투표 · 안 읽은 공지) + 투표 칸 · 공지 칸 · 공유함 칸
  await K.evaluate(() => {
    createRow('투표', { 질문: '첫날 저녁 어디서', 종류: '선택', 선택지: ['해산물', '고기'], 복수: '', 익명: '', 마감: '', 진행: '열림', 메모: '', 표: {}, uid: myUid(), 작성자: getMe(), 작성시각: isoLocal() });
    createRow('공지', { 제목: '출발 전 확인', 본문: '여권 유효기간을 봐 주세요', 고정: '예', 읽음: {}, uid: myUid(), 작성자: getMe(), 작성시각: isoLocal() });
    createRow('공유', { 종류: '링크', 제목: '숙소 예약 페이지', 링크: 'https://example.com/stay', 메모: '', uid: myUid(), 작성자: getMe(), 작성시각: isoLocal() });
  });
  await settled(K);
  await until(async () => (await rowsWith(tid, r => ['투표', '공지', '공유'].includes(r.tab))).length === 3, '투표 · 공지 · 공유 행 (서버)');
  await L.waitForFunction(() => rowsOf('투표').length && rowsOf('공지').length && rowsOf('공유').length);
  await tap(L, '#tabbar [data-tab="home"]');
  await L.waitForFunction(() => !!document.querySelector('#view [data-key="h-mine"]'));
  const lHome = await L.evaluate(() => [...document.querySelectorAll('#view section.card[data-key^="h-"], #view .stats[data-key]')].map(s => s.dataset.key));
  check(['h-mine', 'h-notice', 'h-polls', 'h-share'].every(k => lHome.includes(k)) && lHome.indexOf('h-mine') < lHome.indexOf('h-notice') && lHome.indexOf('h-notice') < lHome.indexOf('h-polls'),
    '여행 홈: 켠 기능의 칸이 생김 (내 차례 → 공지 → 투표 … 공유함)', lHome);
  let mt = await mineText(L);
  check(mt.includes('안 한 투표 1개') && mt.includes('첫날 저녁 어디서') && mt.includes('안 읽은 공지 1개') && mt.includes('출발 전 확인'), '루의 내 차례: 안 한 투표 · 안 읽은 공지', mt);
  await noSideScroll(L, '여행 홈 (내 차례 · 공지 · 투표 · 공유함)', false);
  await shot2(L, 'home-trip-mine', '#view [data-key="h-mine"]');
  // 홈의 투표 칸에서 바로 고르면 내 차례에서 빠짐 · 공지를 열면 빠짐
  await tap(L, '#view [data-key="h-polls"] .hp-o[data-v="해산물"]');
  await L.waitForFunction(() => !document.querySelector('#view [data-key="h-mine"]') || !document.querySelector('#view [data-key="h-mine"]').textContent.includes('안 한 투표'));
  await tap(L, '#view [data-key="hm-notice"]');
  await sheetReady(L, '.ov.open [data-notice]');
  await closeSheets(L);
  await L.waitForFunction(() => !document.querySelector('#view [data-key="h-mine"]'));
  ok('투표하고 공지를 읽으면 내 차례에서 빠지고, 할 것이 없으면 칸이 숨음');
  // 투표 카드: 응답 전 (투표 여부만)
  await goTab(K, 'poll');
  await K.waitForFunction(() => !!document.querySelector('#view .poll-wait'));
  check((await text(K, '#view .poll-wait')).includes('응답 전') && (await text(K, '#view .poll-wait')).includes('Kai') && !(await text(K, '#view .poll-wait')).includes('Lou'), '투표 카드: 아직 투표하지 않은 사람 (응답 전 Kai)');
  await shot2(K, 'poll-wait', '#view .poll');

  /* ══════════ 2. 각자 챙길 것: 폼에서 켜면 담당 · 상태가 숨고, 두 계정이 동시에 체크해도 서로 안 지워짐 ══════════ */
  await K.evaluate(() => openForm('준비', null));
  await sheetReady(K, '.ov.open [data-sw="각자"]');
  await K.type('.ov.open input[name="할일"]', '여권 챙기기');
  check(await K.evaluate(() => !document.querySelector('.ov.open .when[data-when="각자"]').hidden), '할 일 폼: 처음에는 담당 · 상태가 보임');
  await tap(K, '.ov.open [data-sw="각자"]');
  check(await K.evaluate(() => [...document.querySelectorAll('.ov.open .when[data-when="각자"]')].every(w => w.hidden) && document.querySelector('.ov.open input[name="각자"]').value === '예'),
    '각자 챙길 것을 켜면 담당 · 상태가 숨음');
  await shot2(K, 'each-form');
  await tap(K, '.ov.open [data-save]');
  await K.waitForFunction(() => S.pending === 0 && rowsOf('준비').some(r => r.할일 === '여권 챙기기'));
  const eid = await K.evaluate(() => rowsOf('준비').find(r => r.할일 === '여권 챙기기').id);
  const e0 = await until(async () => { const r = await restGet(`groups/${tid}/rows/${eid}`); return r.status === 200 ? fields(r.doc) : null; }, '각자 행');
  check(e0.각자 === '예' && !e0.담당 && e0.체크 === undefined, '준비 행: 각자 = 예 (담당 없음 · 체크는 아직 없음)', e0);
  await Promise.all([goTab(K, 'prep'), goTab(L, 'prep')]);
  await Promise.all([K, L].map(p => p.waitForSelector(`#view [data-key="todo-${eid}"] [data-action="each-check"]`)));
  check((await text(L, `#view [data-key="todo-${eid}"] .each-n`)) === '0/2', '줄 오른쪽에 챙긴 사람 수 0/2');
  await Promise.all([tap(K, `#view [data-key="todo-${eid}"] [data-action="each-check"]`), tap(L, `#view [data-key="todo-${eid}"] [data-action="each-check"]`)]);
  const e1 = await until(async () => { const f = fields((await restGet(`groups/${tid}/rows/${eid}`)).doc); return f.체크 && f.체크[kUid] === true && f.체크[lUid] === true ? f : null; }, '두 사람의 체크');
  check(Object.keys(e1.체크).length === 2 && !e1.수정자 || e1.수정자 === kUid, '두 계정이 동시에 눌러도 두 사람의 체크가 다 남음 (체크.<uid> 자기 칸만)', e1.체크);
  await L.waitForFunction(id => document.querySelector(`#view [data-key="todo-${id}"] .each-n`).textContent.trim() === '2/2', {}, eid);
  ok('양쪽 화면 모두 2/2');
  await tap(L, `#view [data-key="todo-${eid}"] .each-n`);
  await sheetReady(L, '.ov.open [data-each]');
  let et = await topText(L);
  check(et.includes('챙겼어요 2') && et.includes('Kai') && et.includes('Lou'), '숫자를 누르면 누가 챙겼는지 (챙겼어요 2: Kai, Lou)', et);
  await noSideScroll(L, '각자 챙길 것 명단');
  await tap(L, '.ov.open [data-each-me]');
  await L.waitForFunction(() => (document.querySelector('.ov.open [data-each]') || {}).textContent.includes('아직'));
  await shot2(L, 'each-sheet');
  await closeSheets(L);
  const e2 = await until(async () => { const f = fields((await restGet(`groups/${tid}/rows/${eid}`)).doc); return f.체크 && !(lUid in f.체크) && f.체크[kUid] === true ? f : null; }, '루만 체크 취소');
  ok('루가 자기 체크를 빼도 카이의 체크는 그대로');
  await shot2(L, 'each-row', `#view [data-key="todo-${eid}"]`);
  // 루의 홈: 내가 안 챙긴 것 → 내 차례
  await goTab(L, 'home');
  await L.waitForFunction(() => (document.querySelector('#view [data-key="h-mine"]') || {}).textContent.includes('여권 챙기기'));
  check(!(await K.evaluate(() => { const c = document.querySelector('#view [data-key="h-mine"]'); return c ? c.textContent.includes('여권 챙기기') : false; })), '루의 내 차례에 안 챙긴 각자 항목 (카이는 챙겨서 없음)');
  // 보기 전용도 자기 체크는 됨
  await K.evaluate((id, u) => setViewer(id, u, true), tid, lUid);
  await L.waitForFunction(() => isViewer(curTrip()));
  await tap(L, `#view [data-key="h-mine"] [data-action="each-check"]`);
  await until(async () => { const f = fields((await restGet(`groups/${tid}/rows/${eid}`)).doc); return f.체크 && f.체크[lUid] === true; }, '보기 전용의 체크');
  ok('보기 전용이 된 루도 자기 체크는 함 (규칙: 자기 칸만)');
  await K.evaluate((id, u) => setViewer(id, u, false), tid, lUid);
  await L.waitForFunction(() => !isViewer(curTrip()));

  /* ══════════ 3. 간단 모임: 반복 일정 ══════════ */
  const mid = await mkGroup(K, { 이름: '정기 모임', kind: 'meetup', 시작일: '', modules: ['notice', 'poll', 'rsvp', 'plan', 'feed', 'money', 'share', 'prep'] });
  await K.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, mid);
  const inv2 = await K.evaluate(id => inviteURL(groupById(id)), mid);
  await L.goto(`${inv2}&emu&as=lou2`, { waitUntil: 'domcontentloaded' });
  await signedIn(L);
  await L.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, mid);
  await K.waitForFunction(id => (groupById(id).memberUids || []).length === 2, {}, mid);
  await openCard(K, mid);
  // 다음 토요일 (3일 이상 뒤)
  const sat = (() => { for (let k = 3; k < 10; k++) { const d = new Date(Date.now() + k * 864e5); if (d.getDay() === 6) return ymdOff(k); } return ymdOff(7); })();
  const plus = (d, n) => { const [y, m, dd] = d.split('-').map(Number); const x = new Date(y, m - 1, dd + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const [d1, d2, d3, d4, d5, d6] = [0, 7, 14, 21, 28, 35].map(n => plus(sat, n));
  await K.evaluate(() => openForm('일정', null));
  await sheetReady(K, '.ov.open [data-sw="반복"]');
  await K.type('.ov.open input[name="제목"]', '풋살');
  await K.$eval('.ov.open input[name="날짜"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, d1);
  await K.$eval('.ov.open input[name="시간"]', el => { el.value = '19:00'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  check(await K.evaluate(() => document.querySelector('.ov.open .rp-when').hidden), '일정 폼: 반복은 꺼진 채로 시작 (주기 · 끝나는 날 숨김)');
  await tap(K, '.ov.open [data-sw="반복"]');
  check(await K.evaluate(() => !document.querySelector('.ov.open .rp-when').hidden && document.querySelector('.ov.open [data-rp-note]').textContent === '매주 토요일'), '반복을 켜면 주기 · 끝나는 날 + 한 줄 ‘매주 토요일’');
  await tap(K, '.ov.open [data-choice="반복주기"] [data-v="월"]');
  const monthly = await K.$eval('.ov.open [data-rp-note]', el => el.textContent);
  check(/^매월 (첫째|둘째|셋째|넷째|마지막) 토요일$/.test(monthly), `매월을 고르면 ‘${monthly}’`);
  await tap(K, '.ov.open [data-choice="반복주기"] [data-v="주"]');
  await noSideScroll(K, '반복 일정 폼');
  await K.evaluate(() => document.querySelector('.ov.open .rp-when').scrollIntoView({ block: 'center' }));
  await shot2(K, 'repeat-form');
  await tap(K, '.ov.open [data-save]');
  await hasToast(K, '매주 토요일 반복 일정을 만들었어요 (4개)');
  const head = await K.evaluate(() => rowsOf('일정').find(r => r.제목 === '풋살' && r.시리즈 === r.id).id);
  const ser = async () => (await rowsWith(mid, r => r.tab === '일정' && r.시리즈 === head)).sort((a, b) => a.날짜.localeCompare(b.날짜));
  let s1 = await until(async () => { const s = await ser(); return s.length === 4 ? s : null; }, '반복 4회차');
  check(s1.map(r => r.날짜).join() === [d1, d2, d3, d4].join() && s1[0].id === head && s1.slice(1).every(r => r.id === `plan-${head}-${r.날짜}`) && s1[0].반복 && s1[0].반복.주기 === '주' && s1[0].반복.요일 === 6 && s1.every(r => r.시간 === '19:00'),
    '반복 일정: 첫 회차(id = 시리즈 · 반복 규칙) + 앞으로 3회차(id = plan-<시리즈>-<날짜>), 4개', s1.map(r => [r.id, r.날짜]));
  await goTab(L, 'plan');
  await L.waitForFunction(n => document.querySelectorAll('#view .tl .rp-i').length === n, {}, 4);
  ok('루의 일정 화면에도 4회차 (줄마다 반복 표시)');
  await shot2(L, 'repeat-plan');
  // 이 회차만: 둘째 회차 제목
  const id2 = `plan-${head}-${d2}`, id3 = `plan-${head}-${d3}`, id4 = `plan-${head}-${d4}`;
  await L.evaluate(id => openForm('일정', id), id2);
  await sheetReady(L, '.ov.open input[name="제목"]');
  check(await L.evaluate(() => document.querySelector('.ov.open [data-sw="반복"]').getAttribute('aria-checked') === 'true'), '회차를 열어도 반복이 켜진 채로 (시리즈의 규칙)');
  await L.$eval('.ov.open input[name="제목"]', el => { el.value = '풋살 (원정)'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await tap(L, '.ov.open [data-save]');
  await sheetReady(L, '.ov.open [data-scope="one"]');
  check((await topText(L)).includes('이 회차만') && (await topText(L)).includes('이후 모두'), '반복 일정을 고치면: 이 회차만 · 이후 모두');
  await noSideScroll(L, '이 회차만 · 이후 모두');
  await shot2(L, 'repeat-scope');
  await tap(L, '.ov.open [data-scope="one"]');
  s1 = await until(async () => { const s = await ser(); return s.find(r => r.id === id2 && r.제목 === '풋살 (원정)') ? s : null; }, '이 회차만');
  check(s1.filter(r => r.제목 === '풋살 (원정)').length === 1, '이 회차만: 둘째 회차 제목만 바뀜');
  // 이후 모두: 둘째 회차부터 시간
  await K.waitForFunction(id => (S.data.일정.find(r => r.id === id) || {}).제목 === '풋살 (원정)', {}, id2);
  await K.evaluate(id => openForm('일정', id), id2);
  await sheetReady(K, '.ov.open input[name="시간"]');
  await K.$eval('.ov.open input[name="시간"]', el => { el.value = '20:00'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await tap(K, '.ov.open [data-save]');
  await sheetReady(K, '.ov.open [data-scope="all"]');
  await tap(K, '.ov.open [data-scope="all"]');
  s1 = await until(async () => { const s = await ser(); return s.length === 4 && s.slice(1).every(r => r.시간 === '20:00') ? s : null; }, '이후 모두');
  check(s1[0].시간 === '19:00' && s1[1].제목 === '풋살 (원정)' && s1[2].제목 === '풋살', '이후 모두: 둘째부터 넷째까지 시간만 20:00 (첫 회차 · 다른 칸은 그대로)', s1.map(r => [r.날짜, r.시간, r.제목]));
  await hasToast(K, '되돌리기');
  ok('반복 일정 고치기에도 되돌리기');
  // 이 회차만 지우기: 셋째 → 건너뜀에 남아서 다시 안 생김
  await L.waitForFunction(id => (S.data.일정.find(r => r.id === id) || {}).시간 === '20:00', {}, id3);
  await L.evaluate(id => openForm('일정', id), id3);
  await sheetReady(L, '.ov.open [data-del]');
  await tap(L, '.ov.open [data-del]');
  await sheetReady(L, '.ov.open [data-scope="one"]');
  await tap(L, '.ov.open [data-scope="one"]');
  s1 = await until(async () => { const s = await ser(); return s.length === 3 && !s.some(r => r.id === id3) ? s : null; }, '셋째 지우기');
  check((s1[0].건너뜀 || []).includes(d3), '이 회차만 지우면 그 날짜가 첫 회차의 건너뜀에', s1[0].건너뜀);
  // 날짜가 지나 다음 회차가 필요할 때: 두 사람이 동시에 열어도 회차는 하나씩 (같은 id)
  const [K2, L2] = await Promise.all([open(ctxK, `${BASE}?emu&today=${d2}`, 'Kai2b'), open(ctxL, `${BASE}?emu&today=${d2}`, 'Lou2b')]);
  await Promise.all([signedIn(K2), signedIn(L2)]);
  await Promise.all([K2, L2].map(p => p.evaluate(id => openGroup(id), mid)));
  s1 = await until(async () => { const s = await ser(); return s.some(r => r.날짜 === d5) ? s : null; }, '다섯째 회차 채우기', 30000);
  await sleep(2500);
  s1 = await ser();
  check(s1.map(r => r.날짜).join() === [d1, d2, d4, d5].join() && s1.filter(r => r.날짜 === d5).length === 1 && s1.find(r => r.날짜 === d5).id === `plan-${head}-${d5}` && s1.find(r => r.날짜 === d5).시간 === '20:00',
    '날짜가 지나면 연 사람이 빈 회차를 채움 (두 사람이 동시에 열어도 하나, 지운 셋째는 다시 안 생김, 내용은 앞 회차를 따름)', s1.map(r => [r.id, r.날짜, r.시간]));
  for (const p of [K2, L2]) await p.close();
  // 참석은 회차마다 그대로
  await L.evaluate(id => setRsvp(id, '참석'), id2);
  await until(async () => (await restGet(`groups/${mid}/rows/rsvp-${id2}-${lUid}`)).status === 200, '회차의 참석 응답');
  ok('참석 응답은 회차마다 (rsvp-<회차 id>-<uid>)');
  // 이후 모두 지우기: 넷째부터 → 반복이 그 앞에서 끝나고 다시 안 생김
  await K.waitForFunction(id => S.data.일정.some(r => r.id === id), {}, id4);
  await K.evaluate(id => openForm('일정', id), id4);
  await sheetReady(K, '.ov.open [data-del]');
  await tap(K, '.ov.open [data-del]');
  await sheetReady(K, '.ov.open [data-scope="all"]');
  await tap(K, '.ov.open [data-scope="all"]');
  s1 = await until(async () => { const s = await ser(); return s.length === 2 ? s : null; }, '이후 모두 지우기');
  check(s1[0].반복.끝 === plus(d4, -1) && s1.map(r => r.날짜).join() === [d1, d2].join(), '이후 모두 지우면 넷째부터 지워지고 반복은 그 전날에 끝남', s1.map(r => [r.날짜, r.반복 && r.반복.끝]));
  const K3 = await open(ctxK, `${BASE}?emu&today=${d3}`, 'Kai2c');
  await signedIn(K3);
  await K3.evaluate(id => openGroup(id), mid);
  await sleep(3500);
  check((await ser()).length === 2, '끝난 반복은 다시 채우지 않음');
  await K3.close();
  // 지난 회차가 쌓여도 일정 탭은 다음 모임부터 (지난 행은 이 화면에만 잠깐 넣음)
  const past = Array.from({ length: 12 }, (_, i) => plus(d1, -28 * (12 - i)));
  const seat = await K.evaluate(async (past, d1) => {
    const was = S.data.일정, tab0 = S.tab, r0 = rowsOf('일정')[0];
    S.data.일정 = was.concat(past.map((x, i) => ({ ...r0, id: 'old-' + i, 날짜: x, 시리즈: '', 반복: '' })));
    setTab('home'); setTab('plan'); await new Promise(r => setTimeout(r, 400));
    const bar = document.querySelector('#view .days'), b = bar.querySelector(`[data-date="${d1}"]`).getBoundingClientRect(), r = bar.getBoundingClientRect(), s = document.getElementById('day-' + d1).getBoundingClientRect();
    const out = { y: scrollY, seen: s.top >= r.bottom - 1 && s.top < innerHeight, chip: b.left >= 0 && b.right <= innerWidth, n: [...bar.querySelectorAll('.n')].map(x => x.textContent) };
    S.data.일정 = was; setTab('home'); setTab('plan'); await new Promise(r => setTimeout(r, 400));
    out.first = scrollY; if (tab0 !== 'plan') setTab(tab0);
    return out;
  }, past, d1);
  check(seat.y > 0 && seat.seen && seat.chip && seat.first === 0, '일정 탭: 지난 회차가 쌓여도 다음 모임과 그 날짜 칸이 보임, 다음 모임이 첫 칸이면 맨 위 그대로', seat);
  const chips = past.concat(d1, d2).map((x, i, a) => { const [, m, d] = x.split('-').map(Number); return i && a[i - 1].slice(0, 7) === x.slice(0, 7) ? `${d}` : `${m}/${d}`; });
  check(seat.n.join() === chips.join(), '여러 달에 걸친 날짜 줄: 첫 칸과 달이 바뀌는 칸에 월', seat.n);

  /* ══════════ 4. 내 차례 (간단 모임): 참석 응답 · 내 담당 할 일 · 보낼 돈 / 담당은 멤버 키 ══════════ */
  await K.evaluate(() => openForm('준비', null));
  await sheetReady(K, '.ov.open [data-choice="담당"]');
  await K.type('.ov.open input[name="할일"]', '구장 예약');
  const lOpt = await K.evaluate(u => { const b = document.querySelector(`.ov.open [data-choice="담당"] .opt[data-v="${u}"]`); return b ? b.textContent.trim() : ''; }, lUid);
  check(lOpt === 'Lou', '담당 고르기: 보이는 건 이름(Lou), 값은 멤버 키', lOpt);
  await tap(K, `.ov.open [data-choice="담당"] .opt[data-v="${lUid}"]`);
  await tap(K, '.ov.open [data-save]');
  await K.waitForFunction(() => S.pending === 0 && rowsOf('준비').some(r => r.할일 === '구장 예약'));
  const tidRow = await K.evaluate(() => rowsOf('준비').find(r => r.할일 === '구장 예약').id);
  const t0 = await until(async () => { const r = await restGet(`groups/${mid}/rows/${tidRow}`); return r.status === 200 ? fields(r.doc) : null; }, '담당 행');
  check(t0.담당 === lUid, '담당은 멤버 키(uid)로 저장', t0.담당);
  await K.evaluate(() => {
    createRow('준비', { 할일: '공 챙기기', 담당: 'Lou', 상태: '미완', 기한: '', 메모: '', 그룹: '' }); // 예전처럼 이름으로 적힌 값
    createRow('준비', { 할일: '음료 사기', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '' });
    createRow('비용', { 항목: '구장 대여', 금액: 20000, 결제자: myPayer(curTrip()), 지불: '완료', 분류: '장소', 날짜: '', 메모: '' });
    createRow('투표', { 질문: '뒤풀이 메뉴', 종류: '선택', 선택지: ['치킨', '피자'], 복수: '', 익명: '예', 마감: '', 진행: '열림', 메모: '', 표: {}, uid: myUid(), 작성자: getMe(), 작성시각: isoLocal() });
  });
  await settled(K);
  await goTab(L, 'home');
  await L.waitForFunction(() => { const t = (document.querySelector('#view [data-key="h-mine"]') || {}).textContent || ''; return t.includes('구장 예약') && t.includes('보낼 돈') && t.includes('안 한 투표'); });
  mt = await mineText(L);
  check(mt.includes('Kai에게 보낼 돈') && mt.includes('10,000원') && mt.includes('참석 응답') && mt.includes('안 한 투표 1개') && mt.includes('구장 예약') && mt.includes('공 챙기기') && !mt.includes('음료 사기'),
    '루의 내 차례: 보낼 돈 · 참석 응답 · 안 한 투표 · 내 담당 할 일(키로 저장한 것 · 예전 이름으로 적힌 것), 남의 할 일은 없음', mt);
  const todoCard = await L.evaluate(() => { const c = document.querySelector('#view [data-key="h-todo"]'); return c ? c.textContent.replace(/\s+/g, ' ') : ''; });
  check(todoCard.includes('음료 사기') && !todoCard.includes('구장 예약') && !todoCard.includes('공 챙기기'), '할 일 칸에는 내 차례에 들어간 내 것이 빠짐 (겹치지 않음)', todoCard);
  const homeKeys = await L.evaluate(() => [...document.querySelectorAll('#view section.card[data-key^="h-"]')].map(s => s.dataset.key));
  check(homeKeys.indexOf('h-next') === 0 && homeKeys.indexOf('h-mine') === 1 && !homeKeys.includes('h-start'), '간단 모임 홈: 다음 일정 → 내 차례 → … (처음 할 일 · 비슷한 칸 셋 없음)', homeKeys);
  await noSideScroll(L, '간단 모임 홈 (내 차례)', false);
  await shot2(L, 'home-meet-mine', '#view [data-key="h-mine"]');
  // 투표 응답 전: 익명이어도 투표 여부만
  await goTab(L, 'poll');
  await L.waitForFunction(() => !!document.querySelector('#view .poll-wait'));
  check((await text(L, '#view .poll-wait')).includes('Kai') && (await text(L, '#view .poll-wait')).includes('Lou'), '익명 투표도 응답 전인 사람은 보임 (무엇을 골랐는지는 안 보임)');
  await goTab(L, 'home');

  /* ══════════ 5. 닉네임을 바꿔도 담당 유지 ══════════ */
  await L.evaluate(() => setNick('Lulu', { quiet: true }));
  await K.waitForFunction(() => memberList(curTrip()).some(m => m.name === 'Lulu'));
  await goTab(K, 'prep');
  await K.waitForFunction(id => (document.querySelector(`#view [data-key="todo-${id}"]`) || {}).textContent.includes('Lulu'), {}, tidRow);
  ok('루가 닉네임을 Lulu 로 바꾸면 카이 화면의 담당도 Lulu (값은 같은 uid)');
  await L.waitForFunction(() => (document.querySelector('#view [data-key="h-mine"]') || {}).textContent.includes('구장 예약'));
  check(fields((await restGet(`groups/${mid}/rows/${tidRow}`)).doc).담당 === lUid, '닉네임을 바꿔도 저장된 담당은 그대로 (쓰기 없음), 루의 내 차례에도 그대로');

  for (const p of [K, L]) await p.close();
  for (const c of [ctxK, ctxL]) await c.close();
}
