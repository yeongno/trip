// 스모크 테스트: 국내 · 해외 여행 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=region
// 에뮬레이터 계정 하나(Hana, 주인) + 초대로 들어온 이안(Ian). 환율 서버는 smoke.currency.mjs 의 가짜 응답, 지도 서버는 smoke.map.mjs 의 가짜 응답만.
//   새 여행 폼(고르지 않은 채 시작 · 안 고르면 못 저장 · 해외일 때만 통화와 환율) → 국내로 만들기(원만, 환율자동 꺼짐)
//   → 비용 · 숙소 폼에 통화 없음, 정산에 환율 카드 없음, ?fx 여도 환율 요청 0건 → 문구(출발까지 · 신분증) · 지도 앱 · 고르기 창의 처음 쪽
//   → 해외로 바꾸면 달러 · 자동 → 달러 비용이 있으면 국내로 못 바꿈(이유 한 줄) → 원으로 고치면 바뀌고 외화 · 환율은 남음 → 되돌리기 · 다시 해외
//   → 국내에 남은 외화는 따로 → 지역 칸이 없는 예전 여행은 그대로(열어 봐도 쓰지 않음) → 정산이 관리자만인 멤버는 못 바꿈
import { fakeFxServer } from './smoke.currency.mjs';
import { fakeMapServers, findMapSite } from './smoke.map.mjs';

export async function regionFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, signedIn, onHub, openCard, goTab, closeSheets, shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, mapServed } = h;
  const until = async (fn, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites));
  const setVal = (p, sel, v) => p.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const viewText = p => p.$eval('#view', el => el.textContent.replace(/\s+/g, ' ').trim());
  const clearToasts = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const doc = async id => fields((await restGet(`groups/${id}`)).doc);
  const rowsIn = async (id, tab) => (await restList(`groups/${id}/rows`)).map(d => fields(d)).filter(f => f.tab === tab);
  const OPT = v => `.ov.open [data-choice="지역"] .opt[data-v="${v}"]`;
  /** 폼의 지역 칸과 통화 칸의 지금 모습 */
  const regionUI = p => p.evaluate(() => {
    const box = document.querySelector('.ov.open [data-choice="지역"]'), shown = el => !!el && !el.closest('[hidden]') && el.getBoundingClientRect().height > 0;
    return { on: [...box.querySelectorAll('.opt')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(), v: document.querySelector('.ov.open input[name="지역"]').value,
      fx: shown(document.querySelector('.ov.open select[name="외화"]')), rate: shown(document.querySelector('.ov.open input[name="환율"]')), err: (box.closest('.field').querySelector('.f-err') || {}).textContent || '' };
  });
  const saveForm = async p => { await tap(p, '.ov.open [data-save]'); await p.waitForFunction(() => !overlays.length); await settled(p); };
  const mode = { fail: false, log: [], bump: 0 };
  const d0 = ymdOff(30), d1 = ymdOff(31), d2 = ymdOff(32);

  const ctx = await browser.createBrowserContext();
  const H = await open(ctx, `${BASE}?emu&fx&as=hana`, 'H');
  await fakeFxServer(H, mode, mapServed);
  await signedIn(H);
  await onHub(H);

  /* ══════════ 1. 새 여행 폼: 고르지 않은 채 시작 · 해외일 때만 통화와 환율 ══════════ */
  await H.evaluate(() => openForm('여행', null, { kind: 'trip' }));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  const f0 = await H.evaluate(() => {
    const f = document.querySelector('.ov.open form'), bs = [...f.querySelectorAll('[data-choice="지역"] .opt')], r = bs.map(b => b.getBoundingClientRect());
    return { labs: [...f.querySelectorAll('.f-label')].filter(e => !e.closest('[hidden]')).map(e => e.textContent.trim()).join('|'), opts: bs.map(b => `${b.textContent.trim()}:${!!b.querySelector('svg')}`).join('|'),
      half: Math.abs(r[0].width - r[1].width) < 1 && r[0].top === r[1].top && r[0].width > f.clientWidth * 0.4, h: Math.min(...r.map(x => x.height)) };
  });
  check(f0.labs === '여행 이름필수|출발일|돌아오는 날|어디로 가나요필수' && f0.opts === '국내:true|해외:true' && f0.half && f0.h >= 56, '새 여행 폼: 이름 · 출발일 · 돌아오는 날 · 어디로 가나요(국내 | 해외, 반반 폭)', f0);
  const u0 = await regionUI(H);
  check(!u0.on && !u0.v && !u0.fx && !u0.rate, '처음에는 고르지 않은 채, 현지 통화와 환율은 숨음', u0);
  await H.type('.ov.open input[name="이름"]', '강릉 여행');
  await setVal(H, '.ov.open input[name="시작일"]', d0);
  await setVal(H, '.ov.open input[name="종료일"]', d2);
  await tap(H, '.ov.open [data-save]');
  await sleep(300);
  const u1 = await regionUI(H);
  check(u1.err === '국내인지 해외인지 골라 주세요.' && await H.evaluate(() => overlays.length === 1), '안 고르고 저장하면 ‘국내인지 해외인지 골라 주세요’', u1);
  await shotsAt(H, 'region-form-empty', 390, 844);
  await shotsAt(H, 'region-form-empty', 360, 640);
  await tap(H, OPT('해외'));
  const u2 = await regionUI(H);
  check(u2.on === '해외' && u2.fx && u2.rate && !u2.err && await H.$eval('.ov.open select[name="외화"]', s => s.value) === 'USD', '해외를 고르면 현지 통화(달러)와 환율이 나옴 · 오류 글은 사라짐', u2);
  await shotsAt(H, 'region-form-overseas', 390, 844);
  await shotsAt(H, 'region-form-overseas', 360, 640);
  await noSideScroll(H, '새 여행 폼 (해외)');
  await tap(H, OPT('국내'));
  const u3 = await regionUI(H);
  check(u3.on === '국내' && !u3.fx && !u3.rate, '국내를 고르면 통화와 환율 칸이 사라짐', u3);
  await shotsAt(H, 'region-form-home', 390, 844);
  await shotsAt(H, 'region-form-home', 360, 640);
  await noSideScroll(H, '새 여행 폼 (국내)');
  await tap(H, '.ov.open [data-save]');
  await H.waitForFunction(() => [...document.querySelectorAll('#toasts .toast')].some(t => t.textContent.includes('강릉 여행을 만들었어요.')));
  ok('만들기 알림: ‘강릉 여행을 만들었어요’ (여행 여행이 아님)');
  const gid = await H.waitForFunction(() => !S.hub && curTrip() && curTrip().이름 === '강릉 여행' && curTrip().id).then(x => x.jsonValue());
  await settled(H);
  await H.waitForFunction(() => members(curTrip()).includes('Hana'), { timeout: 20000 });
  await H.evaluate(() => updateRow('여행', curTrip().id, { 멤버: 'Hana, Ian' }));
  await settled(H);
  const g1 = await until(async () => { const f = await doc(gid); return f.지역 ? f : null; }, '새 국내 여행');
  check(g1.지역 === '국내' && g1.외화 === '' && g1.환율 === '' && g1.환율시각 === '' && g1.환율자동 === false && g1.시작일 === d0 && g1.종료일 === d2, 'Firestore: 지역 국내 · 외화와 환율은 비움 · 환율자동 false', g1);

  /* ══════════ 2. 국내 여행: 통화 고르기 · 환율이 없음 ══════════ */
  await goTab(H, 'home');
  check((await viewText(H)).includes('출발까지') && !(await viewText(H)).includes('출국까지'), '홈: 출국까지 대신 ‘출발까지’');
  await H.evaluate(() => openForm('비용'));
  await sheetReady(H, '.ov.open input[name="금액"]');
  check(!await H.$('.ov.open [data-choice="통화"]') && await H.$eval('.ov.open [data-suf="금액"]', e => e.textContent) === '원', '비용 폼: 통화 고르기 없음 · 단위는 원');
  await H.type('.ov.open input[name="항목"]', '저녁');
  await H.type('.ov.open input[name="금액"]', '30000');
  await clearToasts(H);
  await shotsAt(H, 'region-cost-form', 360, 640);
  await saveForm(H);
  await H.evaluate(() => openForm('숙소'));
  await sheetReady(H, '.ov.open input[name="금액"]');
  await H.type('.ov.open input[name="숙소명"]', '바다 펜션');
  await H.type('.ov.open input[name="금액"]', '120000');
  await sleep(200);
  check(!await H.$('.ov.open [data-choice="통화"]') && await H.$eval('.ov.open [data-choice="지불"]', e => !e.closest('[hidden]')), '숙소 가격: 통화 고르기 없이 낸 사람과 지불만 나옴');
  await tap(H, '.ov.open [data-choice="결제자"] .opt[data-v="Ian"]');
  await saveForm(H);
  const cs = await until(async () => { const l = await rowsIn(gid, '비용'); return l.length === 2 ? l : null; }, '비용 둘');
  const st = (await rowsIn(gid, '숙소'))[0];
  check(cs.every(c => c.통화 === '원') && st.통화 === '원' && st.금액 === 120000, 'Firestore: 비용 · 숙소 가격 · 연결된 비용의 통화는 모두 원', { cs, st });
  await goTab(H, 'money');
  await H.waitForSelector('#view [data-key="won-list"]');
  const m1 = await viewText(H);
  check(!await H.$('#view .fx-card') && !m1.includes('환율') && m1.includes('낸 돈') && !m1.includes('원으로 낸 돈') && m1.includes('45,000'), '정산: 환율 카드 없음 · 제목 ‘낸 돈’ · 둘이 75,000원씩이라 45,000원 송금', m1.slice(0, 500));
  await clearToasts(H);
  await shotsAt(H, 'region-money', 390, 844);
  await shotsAt(H, 'region-money', 360, 640);
  await noSideScroll(H, '국내 여행의 정산 화면');
  await sleep(900);
  check(mode.log.length === 0 && await H.evaluate(() => fxNetOk() && !fxAuto(curTrip()) && !fxDue(curTrip())), '환율을 받을 수 있는 화면(?fx)이어도 환율 요청 0건', mode.log);

  /* ══════════ 3. 문구 · 설정 줄 · 지도 앱 ══════════ */
  await goTab(H, 'prep');
  const p1 = await viewText(H);
  check(p1.includes('신분증, 충전기, 상비약 같은 준비물') && !p1.includes('여권') && !p1.includes('환전'), '준비 화면: 여권 · 환전 대신 신분증 · 충전기 · 상비약', p1.slice(0, 200));
  await H.evaluate(() => openGroupForm());
  await sheetReady(H, '.ov.open textarea[name="items"]');
  check(await H.$eval('.ov.open textarea[name="items"]', t => t.placeholder) === '예: 충전기\n상비약', '새 그룹의 예시도 국내에 맞는 말');
  await closeSheets(H);
  await tap(H, '[data-action="settings"]');
  await sheetReady(H, '.ov.open [data-act="trip"]');
  check(await H.$eval('.ov.open [data-act="trip"] .d', e => e.textContent) === '국내', '설정의 여행 정보 줄: 국내');
  await H.$eval('.ov.open [data-act="trip"]', e => e.scrollIntoView({ block: 'center' }));
  await shotsAt(H, 'region-settings', 390, 844);
  await closeSheets(H);
  const maps = await H.evaluate(() => {
    window.__KAKAO_TEST_KEY__ = '0123456789abcdef0123456789abcdef';
    const links = () => { const d = document.createElement('div'); d.innerHTML = shareCardHTML(curTrip(), { id: 'x', 여행: S.trip, 종류: '장소', 제목: '항구', 주소: '강릉항' }); return [...d.querySelectorAll('.sh-maps a')].map(a => new URL(a.href).hostname).join(); };
    const g = curTrip(), at = v => { g.지역 = v; return { app: placeApp({ 장소: '역' }), day: dayEngine([]), links: links() }; };
    saveLS(`mapside:${S.trip}`, '해외');
    const out = { home: { ...at('국내'), side: pickSide(null) }, over: { ...at('해외'), side: pickSide(null) }, old: { ...at(''), side: pickSide(null) }, spot: placeApp({ 위치: { lat: 9.9, lng: 123.3 } }), kr: placeApp({ 위치: { lat: 37.5, lng: 127 } }) };
    localStorage.removeItem(`uritrip:v1:mapside:${S.trip}`);
    out.over2 = (g.지역 = '해외', pickSide(null)); out.old2 = (g.지역 = '', pickSide(null));
    g.지역 = '국내';
    out.cur = pickSide({ lat: 9.9, lng: 123.3 });
    window.__KAKAO_TEST_KEY__ = '';
    return out;
  });
  check(maps.home.app === 'kakao' && maps.home.day === 'kakao' && maps.home.side === '국내' && maps.home.links === 'map.kakao.com', '국내 여행: 장소 링크 · 위치 없는 날의 지도 · 공유함 링크 하나 모두 카카오맵, 기기에 해외로 기억돼 있어도 고르기 창은 국내', maps);
  check(maps.over.app === 'google' && maps.over.day !== 'kakao' && maps.over.links === 'www.google.com' && maps.over2 === '해외', '해외로 정한 여행: 구글 지도 하나, 고르기 창은 해외', maps);
  check(maps.old.app === 'google' && maps.old.links === 'map.kakao.com,www.google.com' && maps.old.side === '해외' && maps.spot === 'google' && maps.kr === 'kakao' && maps.cur === '해외', '지역이 없는 예전 여행은 전과 같음(링크 둘 · 기억한 쪽) · 행의 위치가 있으면 위치가 먼저', maps);

  /* ══════════ 4. 해외로 바꾸기: 새 여행처럼 달러 · 자동 → 환율을 받음 ══════════ */
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  const e0 = await regionUI(H);
  check(e0.on === '국내' && !e0.fx && !e0.rate, '국내 여행의 정보 폼: 국내가 눌린 채, 통화 칸 없음', e0);
  await tap(H, OPT('해외'));
  const e1 = await H.evaluate(() => ({ cur: document.querySelector('.ov.open select[name="외화"]').value, auto: document.querySelector('.ov.open [data-sw="환율자동"]').getAttribute('aria-checked') }));
  check((await regionUI(H)).fx && e1.cur === 'USD' && e1.auto === 'true', '해외로 바꾸면 달러 · 환율 자동 켜짐에서 시작', e1);
  await saveForm(H);
  const g2 = await until(async () => { const f = await doc(gid); return f.환율 === 1322.24 ? f : null; }, '해외로 바꾼 뒤 환율');
  check(g2.지역 === '해외' && g2.외화 === 'USD' && g2.환율자동 === true && mode.log.length === 1, 'Firestore: 지역 해외 · 외화 USD · 받은 환율 (요청 한 번)', { g2, log: mode.log });
  await H.waitForSelector('#view [data-key="prep-sum"]');
  await tap(H, '[data-action="settings"]');
  await sheetReady(H, '.ov.open [data-act="trip"]');
  check(await H.$eval('.ov.open [data-act="trip"] .d', e => e.textContent) === '해외, 미국 달러', '설정의 여행 정보 줄: 해외, 미국 달러');
  await closeSheets(H);

  /* ══════════ 5. 외화로 적은 금액이 있으면 국내로 못 바꿈 ══════════ */
  await H.evaluate(() => { createRow('비용', { id: 'rg-usd', 항목: '투어', 금액: 12.5, 통화: 'USD', 결제자: 'Hana', 지불: '완료', 분류: '투어', 날짜: '', 메모: '' }); createRow('숙소', { id: 'rg-stay', 숙소명: '호텔', 유형: '호텔', 체크인: '', 체크아웃: '', 주소: '', 상태: '미완', 금액: 80, 통화: 'PHP', 결제자: '', 지불: '예정', 메모: '' }); });
  await settled(H);
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  await tap(H, OPT('국내'));
  await sleep(200);
  const b1 = await regionUI(H);
  check(b1.on === '해외' && b1.v === '해외' && b1.fx && b1.err === '외화로 적은 금액이 2건 있어요. 원으로 고치거나 지운 뒤에 바꿀 수 있어요.', '외화 금액(달러 비용 · 정산에 없는 페소 가격)이 있으면 해외 그대로, 이유 한 줄', b1);
  await shotsAt(H, 'region-form-blocked', 390, 844);
  await shotsAt(H, 'region-form-blocked', 360, 640);
  await closeSheets(H);
  // 저장하는 사이에 외화가 들어온 경우: 저장할 때 한 번 더 봄
  await H.evaluate(() => { updateRow('비용', 'rg-usd', { 금액: 16000, 통화: '원' }); deleteRow('숙소', 'rg-stay'); });
  await settled(H);
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  await tap(H, OPT('국내'));
  check((await regionUI(H)).on === '국내', '외화 금액을 원으로 고치고 지우면 국내로 바꿀 수 있음');
  await H.evaluate(() => updateRow('비용', 'rg-usd', { 금액: 12.5, 통화: 'USD' }));
  await tap(H, '.ov.open [data-save]');
  await sleep(300);
  check((await regionUI(H)).err.includes('외화로 적은 금액이 1건') && await H.evaluate(() => overlays.length === 1), '폼을 연 사이 달러 비용이 생기면 저장할 때 막음');
  await H.evaluate(() => updateRow('비용', 'rg-usd', { 금액: 16000, 통화: '원' }));
  await settled(H);

  /* ══════════ 6. 국내로 바꾸면 지역만 쓰고, 외화 · 환율은 남음 → 되돌리기 · 다시 해외 ══════════ */
  await clearToasts(H);
  await saveForm(H);
  const g3 = await until(async () => { const f = await doc(gid); return f.지역 === '국내' ? f : null; }, '국내로 바꿈');
  check(g3.외화 === 'USD' && g3.환율 === 1322.24 && g3.환율자동 === true && g3.환율시각 === g2.환율시각, 'Firestore: 지역만 바뀌고 외화 · 환율 · 자동은 그대로 남음', g3);
  await goTab(H, 'money');
  await H.waitForSelector('#view [data-key="won-list"]');
  check(!await H.$('#view .fx-card') && await H.evaluate(() => fxOf(curTrip()) === '' && settlement(curTrip()).length === 1), '정산: 남은 환율은 쓰지 않음 (원 한 묶음 · 환율 카드 없음)');
  await H.evaluate(() => { const b = [...document.querySelectorAll('#toasts .toast button')].find(x => x.textContent.includes('되돌리기')); b.click(); });
  const g4 = await until(async () => { const f = await doc(gid); return f.지역 === '해외' ? f : null; }, '되돌리기');
  check(g4.외화 === 'USD' && g4.환율 === 1322.24, '되돌리기: 해외와 예전 통화 · 환율로');
  await H.waitForSelector('#view .fx-card');
  await settled(H);
  await H.evaluate(() => { localStorage.removeItem('uritrip:v1:fx'); FX_NET.checked.clear(); updateRow('여행', curTrip().id, { 지역: '국내', 환율시각: 1000 }); }); // 오래된 환율이 남은 국내 여행
  await settled(H);
  const nReq = mode.log.length;
  await H.evaluate(() => render());
  await sleep(900);
  check(mode.log.length === nReq, '자동 · 오래된 환율이 남아 있어도 국내면 환율을 받지 않음', mode.log);
  // 다시 해외로: 예전 통화 그대로 이어짐
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  await tap(H, OPT('해외'));
  const e2 = await H.evaluate(() => ({ cur: document.querySelector('.ov.open select[name="외화"]').value, rate: document.querySelector('.ov.open input[name="환율"]').value, auto: document.querySelector('.ov.open [data-sw="환율자동"]').getAttribute('aria-checked') }));
  check(e2.cur === 'USD' && e2.rate === '1322.24' && e2.auto === 'true', '다시 해외를 누르면 남겨 둔 달러 · 환율이 그대로 보임', e2);
  await closeSheets(H);

  /* ══════════ 7. 국내인데 외화가 들어온 경우(다른 기기 · 예전 앱): 따로 묶어 사실대로 ══════════ */
  await H.evaluate(id => FB.F.setDoc(rowRef(id, 'rg-left'), { tab: '비용', 항목: '기념품', 금액: 20, 통화: 'USD', 결제자: 'Hana', 지불: '완료', 분류: '기타', 날짜: '', 메모: '', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }), gid);
  await H.waitForFunction(() => rowsOf('비용').some(r => r.id === 'rg-left'));
  await settled(H);
  await H.waitForSelector('#view [data-key="fx-list-USD"]');
  const m2 = await viewText(H);
  check(!await H.$('#view .fx-card') && m2.includes('원으로 낸 돈') && m2.includes('달러로 낸 돈') && m2.includes('국내 여행이라서 원으로 바꾸지 않고 따로 정산해요') && await H.evaluate(() => settlement(curTrip()).map(g => `${g.cur}:${g.total}`).join() === '원:166000,USD:20'), '남은 달러는 원에 섞지 않고 따로 정산', m2.slice(0, 700));
  await clearToasts(H);
  await shotsAt(H, 'region-money-left', 390, 844);
  await H.evaluate(() => openForm('비용', 'rg-left'));
  await sheetReady(H, '.ov.open input[name="금액"]');
  const lo = await H.$$eval('.ov.open [data-choice="통화"] .opt', bs => bs.map(b => `${b.textContent.trim()}:${b.getAttribute('aria-pressed')}`).join('|'));
  check(lo === '원:false|달러:true', '외화가 남은 비용의 폼에는 그 외화가 남아 원으로 고칠 수 있음', lo);
  await closeSheets(H);

  /* ══════════ 8. 이름 · 지역 · 외화를 미리 채운 새 여행 (AI 추천이 여는 길) ══════════ */
  await H.evaluate(() => openForm('여행', null, { kind: 'trip', 이름: '부산 여행', 지역: '국내', 외화: undefined }));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  const pr1 = await H.evaluate(() => document.querySelector('.ov.open input[name="이름"]').value);
  check(pr1 === '부산 여행' && (await regionUI(H)).on === '국내', '미리 채우기: 이름 · 국내');
  await closeSheets(H);
  await H.evaluate(() => openForm('여행', null, { kind: 'trip', 이름: '오사카 여행', 지역: '해외', 외화: 'JPY' }));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  const pr2 = await H.evaluate(() => ({ cur: document.querySelector('.ov.open select[name="외화"]').value, unit: document.querySelector('.ov.open [data-fx-unit]').textContent }));
  check((await regionUI(H)).fx && pr2.cur === 'JPY' && pr2.unit === '1엔', '미리 채우기: 해외 · 엔', pr2);
  await closeSheets(H);

  /* ══════════ 9. 지역 칸이 없는 예전 여행: 그대로 ══════════ */
  const oid = await mkGroup(H, { 이름: '예전 여행', kind: 'trip', 시작일: d0, 종료일: d2, 멤버: 'Hana, Ian', 인원: 2, 환율: 24.5 });
  await H.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, oid);
  await openCard(H, oid);
  await settled(H);
  check((await viewText(H)).includes('출국까지') && await H.evaluate(() => regionOf(curTrip()) === '해외' && fxOf(curTrip()) === 'PHP' && regionLine(curTrip()) === ''), '예전 여행: 출국까지 · 페소 그대로, 설정 줄에 해외라고 적지 않음');
  const t0 = (await restGet(`groups/${oid}`)).doc.updateTime;
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  const o1 = await regionUI(H);
  check(o1.on === '해외' && o1.fx && await H.$eval('.ov.open select[name="외화"]', s => s.value) === 'PHP', '예전 여행의 정보 폼: 해외가 눌린 채 · 페소', o1);
  await saveForm(H);
  await sleep(500);
  const od = (await restGet(`groups/${oid}`)).doc;
  check(od.updateTime === t0 && !('지역' in fields(od)) && !('외화' in fields(od)), '아무것도 안 바꾸고 저장하면 쓰지 않음 (지역 · 외화 칸이 몰래 생기지 않음)');
  // 예전 국내 여행을 국내로 정했다가 다시 해외로: 페소와 환율로 이어짐
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  await tap(H, OPT('국내'));
  await saveForm(H);
  const o2 = await until(async () => { const f = await doc(oid); return f.지역 === '국내' ? f : null; }, '예전 여행을 국내로');
  check(!('외화' in o2) && o2.환율 === 24.5 && !('환율자동' in o2), '예전 여행을 국내로: 지역만 쓰고 환율은 남음', o2);
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  await tap(H, OPT('해외'));
  check(await H.$eval('.ov.open select[name="외화"]', s => s.value) === 'PHP' && await H.$eval('.ov.open input[name="환율"]', s => s.value) === '24.5', '다시 해외를 누르면 페소 · 24.5');
  await saveForm(H);
  const o3 = await until(async () => { const f = await doc(oid); return f.지역 === '해외' ? f : null; }, '예전 여행을 다시 해외로');
  check(!('외화' in o3) && o3.환율 === 24.5 && !('환율자동' in o3), '다시 해외로: 지역만 바뀜', o3);
  // 투어의 예전 칸(인당 현장 페소)만 있어도 외화로 적은 금액 → 국내로 못 바꿈
  await H.evaluate(() => createRow('투어', { id: 'rg-old', 투어명: '예전 투어', 날짜: '', 인원: 4, '인당 현장(페소)': 3000, 예약담당: '', 상태: '완료', 메모: '' }));
  await settled(H);
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  await tap(H, OPT('국내'));
  await sleep(200);
  const b2 = await regionUI(H);
  check(b2.on === '해외' && b2.err.includes('외화로 적은 금액이 1건'), '투어의 예전 페소 칸도 외화로 적은 금액으로 셈', b2);
  await closeSheets(H);
  // 가격까지 외화인 투어도 한 건으로 (정산에 아직 없을 때 · 연결 비용이 있을 때), 가격이 원이면 페소 칸으로 한 건
  const fxN = await H.evaluate(() => {
    const r = S.data.투어.find(x => x.id === 'rg-old'), n = () => fxForeign(curTrip()), out = [n()], was = S.data.비용;
    const cost = 통화 => ({ id: 'cost-rg-old', 여행: r.여행, 예약id: r.id, 예약탭: '투어', 항목: '예전 투어', 금액: 100, 통화 });
    Object.assign(r, { 금액: 100, 통화: 'JPY' }); out.push(n());
    S.data.비용 = was.concat(cost('JPY')); out.push(n());
    r.통화 = '원'; S.data.비용 = was.concat(cost('원')); out.push(n());
    S.data.비용 = was; out.push(n());
    delete r.금액; delete r.통화; return out;
  });
  check(fxN.join() === '1,1,1,1,1', '투어 하나에 외화 가격과 예전 페소 칸이 같이 있어도 한 건', fxN);
  await H.evaluate(() => deleteRow('투어', 'rg-old'));
  await settled(H);
  // 환율자동 칸이 없던 여행: 통화와 자동 받기를 바꾸고 되돌리기 → 규칙이 받는 값으로 돌아감 → 국내 → 해외여도 페소와 환율 그대로
  mode.fail = true; H.offline = true; // 일부러 끊은 환율 요청
  await H.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(H, '.ov.open [data-choice="지역"]');
  await H.select('.ov.open select[name="외화"]', 'JPY');
  await tap(H, '.ov.open [data-sw="환율자동"]');
  await clearToasts(H);
  await tap(H, '.ov.open [data-save]');
  await until(async () => { const f = await doc(oid); return f.외화 === 'JPY' && f.환율자동 === true; }, '엔 · 자동으로');
  await H.evaluate(() => { [...document.querySelectorAll('#toasts .toast button')].find(x => x.textContent.includes('되돌리기')).click(); });
  const u5 = await until(async () => { const f = await doc(oid); return f.외화 === '' ? f : null; }, '통화 되돌리기');
  await settled(H);
  check(u5.환율 === 24.5 && u5.환율자동 === false && await H.evaluate(() => fxOf(curTrip()) === 'PHP' && !fxAuto(curTrip()) && !document.querySelector('#toasts .toast.error')), '로그인 모드의 되돌리기: 통화 · 환율 · 자동이 같이 예전 뜻으로 (거절되지 않음)', u5);
  for (const v of ['국내', '해외']) {
    await H.evaluate(() => openForm('여행', curTrip().id));
    await sheetReady(H, '.ov.open [data-choice="지역"]');
    await tap(H, OPT(v));
    await saveForm(H);
    await until(async () => (await doc(oid)).지역 === v, `되돌린 여행을 ${v}로`);
  }
  const u6 = await doc(oid);
  check(u6.환율 === 24.5 && u6.환율자동 === false && u6.외화 !== 'USD' && await H.evaluate(() => fxOf(curTrip()) === 'PHP'), '되돌린 뒤 국내 → 해외: 달러에 페소 환율이 붙지 않고 페소 24.5 그대로', u6);
  await sleep(300);
  mode.fail = false; H.offline = false;
  const beforeKr = mode.log.length;

  /* ══════════ 10. 정산이 관리자만인 모임의 멤버는 지역을 못 바꿈 ══════════ */
  await H.evaluate(id => FB.F.updateDoc(tripRef(id), { 'perms.money': 'admin' }), oid);
  const invite = await H.evaluate(id => inviteURL(groupById(id)), oid);
  const ctxI = await browser.createBrowserContext();
  const I = await open(ctxI, `${invite}&emu&as=ian`, 'I');
  await signedIn(I);
  await I.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id) && permOf(curTrip(), 'money') === 'admin', {}, oid);
  await I.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(I, '.ov.open [data-choice="지역"]');
  await tap(I, OPT('국내'));
  await sleep(200);
  const i1 = await regionUI(I);
  check(i1.on === '해외' && i1.err === '정산은 주인과 관리자만 고칠 수 있어요.', '정산 권한이 없으면 지역을 못 바꾸고 이유 한 줄', i1);
  await I.close(); await ctxI.close();
  check(mode.log.length === beforeKr, '환율 요청이 더 나가지 않음', mode.log);
  await H.close();

  /* ══════════ 11. 고르기 창: 국내 여행은 처음부터 국내 (전환 버튼은 남김) ══════════ */
  const map = { block: false, log: [], kkMain: [], kkFrame: [], sdk: [], kakaoFail: false, mapOrigin: await findMapSite(BASE) };
  const M = await open(ctx, `${BASE}?emu&as=hana`, 'M');
  await fakeMapServers(M, map);
  await signedIn(M);
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await openCard(M, gid);
  await M.evaluate(o => { window.__KAKAO_TEST_KEY__ = '0123456789abcdef0123456789abcdef'; window.__KAKAO_TEST_ORIGIN__ = o; }, map.mapOrigin);
  await M.evaluate(d => { saveLS(`mapside:${S.trip}`, '해외'); openForm('일정', null, { 날짜: d }); }, d1);
  await sheetReady(M, '.ov.open form [data-geo-pick]');
  await tap(M, '.ov.open [data-geo-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  await M.waitForFunction(() => topMap() && topMap().kind === 'kakao', { timeout: 20000 });
  const side = await M.evaluate(() => [...document.querySelectorAll('.ov.open [data-pp-side]')].map(b => `${b.textContent}:${b.getAttribute('aria-selected')}`).join());
  check(side === '국내:true,해외:false' && !map.log.some(u => /photon|openfreemap/.test(u)), '국내 여행의 고르기 창: 국내 · 카카오맵으로 열리고 해외로 바꾸는 버튼은 남음', { side, log: map.log });
  await closeSheets(M);
  await M.close(); await ctx.close();
  ok('국내 · 해외 흐름 끝');
}
