// 스모크 테스트: 예약 가격 → 정산 · 항공 · 투어가 일정 화면에 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=bookcost
// 에뮬레이터 두 계정: 로사(Rosa, 주인) · 샘(Sam, 초대 링크로). 지도 서버는 smoke.map.mjs 의 가짜 응답만
//   숙소 폼: 가격을 넣으면 통화 · 낸 사람(예약 담당) · 지불이 보임 → 저장하면 연결된 비용 1건(같은 묶음) → 비용 목록 · 정산에 반영
//   → 가격을 바꾸면 비용도 바뀜 → 비용 폼은 잠긴 칸 + ‘예약 열기’ → 예약을 지우면 비용도 → 되돌리기로 둘 다
//   → 정산 기능이 꺼진 여행: 가격만 저장 · 켠 뒤 ‘정산에 넣기’ → 예전 투어 칸(인당 선결제)은 값이 있는 행만 · 비용을 만들지 않음
//   → 항공 · 투어 줄: 그날 출발 시각 · 시작 시간 자리(시간 미정은 일정 맨 끝), 손잡이 없음 · 끌기 대상 아님 · 누르면 예약 폼
//   → 홈의 그날 줄 · 하루 경로의 투어 핀 → 두 번째 계정 화면 → 가로 스크롤 · 화면 캡처
import { fakeMapServers } from './smoke.map.mjs';

export async function bookCostFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, signedIn, hasToast, goTab, closeSheets, onHub, openCard,
    shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep } = h;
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
  const mode = { block: false, log: [], kkMain: [], kkFrame: [], sdk: [], kakaoFail: false, mapOrigin: '' };
  const clearToasts = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const undoToast = p => p.evaluate(() => { const b = [...document.querySelectorAll('#toasts .toast button')].pop(); if (b) b.click(); return !!b; });

  /* ══════════ 준비: 로사가 3일 여행 · 첫날 일정 셋, 샘은 초대 링크로 ══════════ */
  const [ctxO, ctxY] = await Promise.all([1, 2].map(() => browser.createBrowserContext()));
  const O = await open(ctxO, `${BASE}?emu&as=rosa`, 'O');
  await fakeMapServers(O, mode);
  await signedIn(O);
  await onHub(O);
  const d0 = ymdOff(50), d1 = ymdOff(51), d2 = ymdOff(52);
  const gid = await mkGroup(O, { 이름: '가격 여행', kind: 'trip', 시작일: d0, 종료일: d2, 멤버: 'Rosa, Sam', 인원: 2 });
  await O.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(O, gid);
  await O.evaluate(d0 => {
    const mk = (id, 시간, 제목) => createRow('일정', { id, 날짜: d0, 시간, 제목, 분류: '기타', 장소: '', 메모: '', 위치: '', 순서: orderFor(d0, 시간) });
    mk('bc-a', '09:00', '아침'); mk('bc-b', '', '산책'); mk('bc-c', '15:00', '박물관');
  }, d0);
  await settled(O);
  const invite = await O.evaluate(id => inviteURL(groupById(id)), gid);
  const Y = await open(ctxY, `${invite}&emu&as=sam`, 'Y');
  await signedIn(Y);
  await Y.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  const doc = async id => { const r = await restGet(`groups/${gid}/rows/${id}`); return r.status === 200 ? fields(r.doc) : null; };
  const saved = (id, test, what) => until(async () => { const f = await doc(id); return f && test(f) ? f : null; }, what);
  const gone = (id, what) => until(async () => (await restGet(`groups/${gid}/rows/${id}`)).status === 404, what);

  /* ══════════ 1. 숙소 폼: 가격(선택)을 넣으면 통화 · 낸 사람 · 지불이 보임 ══════════ */
  await O.evaluate((d0, d2) => openForm('숙소', null, { 체크인: d0, 체크아웃: d2 }), d0, d2);
  await sheetReady(O, '.ov.open input[name="금액"]');
  const hid0 = await O.evaluate(() => ['통화', '결제자', '지불'].map(k => !!document.querySelector(`.ov.open input[name="${k}"]`).closest('.when[hidden]')));
  check(hid0.every(Boolean), '가격이 비어 있으면 통화 · 낸 사람 · 지불은 숨김 (가격은 선택)', hid0);
  await O.type('.ov.open input[name="숙소명"]', '테스트 호텔');
  await tap(O, '.ov.open [data-choice="예약담당"] .opt[data-v="Rosa"]');
  await O.type('.ov.open input[name="금액"]', '300000');
  const shown = await O.evaluate(() => Object.fromEntries(['통화', '결제자', '지불'].map(k => { const i = document.querySelector(`.ov.open input[name="${k}"]`); return [k, { v: i.value, hidden: !!i.closest('.when[hidden]') }]; })));
  check(Object.values(shown).every(x => !x.hidden) && shown.통화.v === '원' && shown.지불.v === '완료' && shown.결제자.v === 'Rosa',
    '가격을 넣으면 통화(원) · 낸 사람(예약 담당) · 지불(이미 냄)이 보이고 채워짐', shown);
  check(await O.$eval('.ov.open input[name="금액"]', el => el.value) === '300,000', '가격은 쉼표로 보임');
  await O.evaluate(() => document.querySelector('.ov.open input[name="금액"]').scrollIntoView({ block: 'center' }));
  await shotsAt(O, 'bookcost-stay-form', 390, 844);
  await tap(O, '.ov.open [data-save]');
  await hasToast(O, '정산에도 넣었어요');
  const sid = await O.evaluate(() => rowsOf('숙소').find(r => r.숙소명 === '테스트 호텔').id);
  const cid = await O.evaluate(id => (S.data.비용.find(c => c.예약id === id) || {}).id, sid);
  check(cid === `cost-${sid}`, '숙소를 저장하면 연결된 비용 1건이 같이 생김 (id = cost-<예약 id>: 두 사람이 동시에 넣어도 하나)', cid);
  const fS = await saved(sid, f => f.금액 === 300000, '숙소 가격 저장');
  const fC = await saved(cid, f => f.금액 === 300000, '연결 비용 저장');
  check(fS.통화 === '원' && fS.결제자 === 'Rosa' && fS.지불 === '완료' && fC.예약id === sid && fC.예약탭 === '숙소' && fC.항목 === '테스트 호텔' && fC.분류 === '숙소'
    && fC.결제자 === 'Rosa' && fC.지불 === '완료' && fC.통화 === '원' && fC.날짜 === d0 && !!fC.수정자 && fC.수정자 === fS.수정자,
    '에뮬레이터: 숙소 {금액, 통화, 결제자, 지불} + 비용 {예약id, 예약탭, 항목 = 숙소 이름, 분류 숙소, 날짜 = 체크인}', { fS, fC });
  const st1 = await O.evaluate(() => settlement(curTrip()).flatMap(g => g.transfers.map(t => `${t.from.name}>${t.to.name}:${Math.round(t.amount)}${g.cur}`)).join(' '));
  check(st1 === 'Sam>Rosa:150000원', '정산: 샘 → 로사 150,000원 (정산은 비용 행만 읽음)', st1);

  /* ── 정산 화면: 비용 목록에 예약 표시 · 송금 ── */
  await goTab(O, 'money');
  await O.waitForSelector(`#view [data-key="ct-${cid}"] .bk-tag`);
  check((await O.$eval(`#view [data-key="ct-${cid}"]`, el => el.textContent)).includes('숙소 예약'), '비용 목록: 예약에서 나온 비용에 ‘숙소 예약’ 표시');
  await clearToasts(O);
  await O.evaluate(id => document.querySelector(`#view [data-key="ct-${id}"]`).scrollIntoView({ block: 'center' }), cid);
  await shotsAt(O, 'bookcost-money', 390, 844);
  await Y.waitForFunction(id => !!document.querySelector('#view') && S.data.비용.some(c => c.id === id), { timeout: 20000 }, cid);
  ok('샘 화면에도 연결 비용이 바로 (같은 묶음)');

  /* ══════════ 2. 가격을 바꾸면 비용도 ══════════ */
  await goTab(O, 'book');
  await O.evaluate(() => { S.seg = '숙소'; render(); });
  await O.waitForSelector(`#view [data-key="bk-${sid}"] .bk-price`);
  check((await O.$eval(`#view [data-key="bk-${sid}"] .bk-price`, el => el.textContent.replace(/\s+/g, ' '))).includes('300,000원'), '예약 카드에 가격 한 줄 (300,000원 Rosa 냄)');
  await shotsAt(O, 'bookcost-book', 390, 844);
  await O.evaluate(id => openForm('숙소', id), sid);
  await sheetReady(O, '.ov.open input[name="금액"]');
  await O.$eval('.ov.open input[name="금액"]', el => { el.value = ''; });
  await O.type('.ov.open input[name="금액"]', '360000');
  await tap(O, '.ov.open [data-save]');
  await hasToast(O, '정산의 비용도 고쳤어요');
  await saved(cid, f => f.금액 === 360000 && f.항목 === '테스트 호텔', '비용 금액 따라 바뀜');
  ok('숙소 가격을 바꾸면 연결 비용도 같은 묶음으로 (에뮬레이터)');
  await Y.waitForFunction(id => (S.data.비용.find(c => c.id === id) || {}).금액 === 360000, { timeout: 20000 }, cid);
  // 되돌리기 → 둘 다 예전 값
  await undoToast(O);
  await saved(cid, f => f.금액 === 300000, '되돌리기: 비용');
  await saved(sid, f => f.금액 === 300000, '되돌리기: 숙소');
  ok('가격 바꾸기 되돌리기 → 숙소 · 비용 둘 다 300,000원');

  /* ══════════ 3. 비용 폼: 잠긴 칸 + 예약 열기, 나누는 방식은 그대로 고침 ══════════ */
  await O.evaluate(id => openForm('비용', id), cid);
  await sheetReady(O, '.ov.open .bk-lock');
  const lock = await O.evaluate(() => ({ amt: !!document.querySelector('.ov.open input[name="금액"]'), item: !!document.querySelector('.ov.open input[name="항목"]'), payer: !!document.querySelector('.ov.open input[name="결제자"]'),
    memo: !!document.querySelector('.ov.open [name="메모"]'), text: document.querySelector('.ov.open .bk-lock').textContent.replace(/\s+/g, ' ') }));
  check(!lock.amt && !lock.item && !lock.payer && lock.memo && lock.text.includes('300,000원') && lock.text.includes('숙소 예약에서 고쳐요'),
    '연결 비용 폼: 항목 · 금액 · 낸 사람 칸 없음(잠김 표시 + 숙소 예약에서 고쳐요), 메모는 고침', lock);
  await shotsAt(O, 'bookcost-cost-form', 390, 844);
  await tap(O, '.ov.open [data-open-bk]');
  await O.waitForFunction(id => overlays.length === 1 && !!document.querySelector('.ov.open input[name="숙소명"]') && document.querySelector('.ov.open input[name="숙소명"]').value === '테스트 호텔', {}, sid);
  ok('‘예약 열기’ → 그 숙소 폼');
  await closeSheets(O);

  /* ══════════ 4. 예약을 지우면 비용도 · 되돌리기로 둘 다 ══════════ */
  await O.evaluate(id => openForm('숙소', id), sid);
  await sheetReady(O, '.ov.open [data-del]');
  await tap(O, '.ov.open [data-del]');
  await sheetReady(O, '.ov.open [data-ok]');
  const cmsg = await O.$eval('.ov.open .confirm-msg', el => el.textContent);
  check(cmsg.includes('정산의 비용 300,000원도 함께 지워져요'), '삭제 확인: 정산의 비용도 함께 지워진다고 알림', cmsg);
  await tap(O, '.ov.open [data-ok]');
  await hasToast(O, '정산의 비용도 지웠어요');
  await gone(sid, '숙소 삭제'); await gone(cid, '비용 삭제');
  ok('숙소를 지우면 연결 비용도 같은 묶음으로 지워짐 (에뮬레이터)');
  await undoToast(O);
  await saved(sid, f => f.금액 === 300000, '되돌리기: 숙소 다시');
  await saved(cid, f => f.예약id === sid && f.금액 === 300000, '되돌리기: 비용 다시');
  ok('되돌리기 → 숙소 · 연결 비용 둘 다 다시 (같은 id)');
  check(await O.evaluate(() => settlement(curTrip()).flatMap(g => g.transfers.map(t => Math.round(t.amount))).join() === '150000'), '되돌린 뒤 정산도 그대로 150,000원');

  /* ── 연결 비용 지우기(비용 폼) → 예약의 가격도 비움 ── */
  await O.evaluate(id => openForm('비용', id), cid);
  await sheetReady(O, '.ov.open [data-del]');
  await tap(O, '.ov.open [data-del]');
  await sheetReady(O, '.ov.open [data-ok]');
  check((await O.$eval('.ov.open .confirm-msg', el => el.textContent)).includes('숙소 예약의 가격도 함께 지워져요'), '연결 비용 삭제 확인: 예약의 가격도 지워진다고 알림');
  await tap(O, '.ov.open [data-ok]');
  await gone(cid, '연결 비용 지우기');
  await saved(sid, f => f.금액 === '' && f.결제자 === '', '예약 가격 비움');
  ok('연결 비용을 지우면 예약의 가격도 같이 비움 (다시 생기지 않게)');
  await undoToast(O);
  await saved(cid, f => f.금액 === 300000, '되돌리기: 비용');
  await saved(sid, f => f.금액 === 300000, '되돌리기: 가격');
  ok('되돌리기 → 비용 · 예약 가격 다시');

  /* ══════════ 5. 정산 기능이 꺼져 있으면 가격만 · 켠 뒤 ‘정산에 넣기’ ══════════ */
  await O.evaluate(() => openModules());
  await sheetReady(O, '.ov.open [data-mod="money"]');
  await tap(O, '.ov.open [data-mod="money"]');
  await O.waitForFunction(() => !hasMod(curTrip(), 'money'));
  await closeSheets(O);
  await settled(O);
  await O.evaluate(d1 => openForm('항공', null, { 날짜: d1 }), d1);
  await sheetReady(O, '.ov.open input[name="금액"]');
  await O.type('.ov.open input[name="편명"]', 'KE 123');
  await O.type('.ov.open input[name="금액"]', '200000');
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction(() => S.pending === 0 && rowsOf('항공').some(r => r.편명 === 'KE 123'));
  const aid0 = await O.evaluate(() => rowsOf('항공').find(r => r.편명 === 'KE 123').id);
  await saved(aid0, f => f.금액 === 200000, '항공 가격');
  check(await O.evaluate(id => !S.data.비용.some(c => c.예약id === id), aid0), '정산 기능이 꺼져 있으면 가격만 저장하고 비용은 만들지 않음');
  await O.evaluate(() => openModules());
  await sheetReady(O, '.ov.open [data-mod="money"]');
  await tap(O, '.ov.open [data-mod="money"]');
  await O.waitForFunction(() => hasMod(curTrip(), 'money'));
  await closeSheets(O);
  await goTab(O, 'money');
  await O.waitForSelector('#view [data-key="bk-unl"] [data-action="link-bookings"]');
  check((await O.$eval('#view [data-key="bk-unl"]', el => el.textContent)).includes('예약 가격 1건이 정산에 없어요'), '정산을 켜면 조용한 제안 줄: 예약 가격 1건이 정산에 없어요');
  await clearToasts(O);
  await O.evaluate(() => document.querySelector('#view [data-key="bk-unl"]').scrollIntoView({ block: 'center' }));
  await shotsAt(O, 'bookcost-unlinked', 390, 844);
  await tap(O, '#view [data-action="link-bookings"]');
  await hasToast(O, '예약 가격 1건을 정산에 넣었어요');
  const acid = await O.evaluate(id => (S.data.비용.find(c => c.예약id === id) || {}).id, aid0);
  await saved(acid, f => f.예약탭 === '항공' && f.금액 === 200000 && f.분류 === '항공' && f.항목 === '가는 편 KE 123', '정산에 넣기');
  ok('‘정산에 넣기’ → 항공 가격이 연결 비용으로 (항목 = 가는 편 KE 123)');
  check(!(await O.$('#view [data-key="bk-unl"]')), '넣은 뒤 제안 줄은 사라짐');

  /* ══════════ 6. 예전 투어 칸: 값이 있는 행만 폼에 · 비용을 만들지 않음 ══════════ */
  await O.evaluate(d1 => createRow('투어', { id: 'bc-old', 투어명: '예전 투어', 날짜: d1, 인원: 2, '인당 선결제(원)': 30000, '인당 현장(페소)': 0, 예약담당: '', 상태: '완료', 메모: '' }), d1);
  await settled(O);
  check(await O.evaluate(() => !S.data.비용.some(c => c.예약id === 'bc-old') && bkUnlinked().length === 0), '예전 칸(인당 선결제)만 있는 투어는 비용을 만들지 않고 제안 줄에도 안 나옴 (중복 계산 방지)');
  await O.evaluate(() => openForm('투어', 'bc-old'));
  await sheetReady(O, '.ov.open input[name="투어명"]');
  check(await O.evaluate(() => !!document.querySelector('.ov.open input[name="인당 선결제(원)"]') && !document.querySelector('.ov.open input[name="인당 현장(페소)"]')), '예전 행의 폼: 값이 있는 예전 칸만 보임 (0 · 빈 칸은 숨김)');
  await closeSheets(O);
  await O.evaluate(() => openForm('투어', null, {}));
  await sheetReady(O, '.ov.open input[name="투어명"]');
  check(await O.evaluate(() => !document.querySelector('.ov.open input[name="인당 선결제(원)"]') && !!document.querySelector('.ov.open input[name="금액"]') && !!document.querySelector('.ov.open input[name="시간"]') && !!document.querySelector('.ov.open [data-geo-pick]')),
    '새 투어 폼: 예전 칸 없이 가격 · 시작 시간 · 지도 위치');
  check(await O.evaluate(() => { const f = document.querySelector('.ov.open form'), lab = () => (f.querySelector('[data-geo] > .f-label') || {}).textContent; const a = lab(); setFormGeo(f, { lat: 9.9, lng: 123.3, 이름: '테스트 바다', 주소: '' }); const b = lab(), v = f.querySelector('[data-geo] input').value; setFormGeo(f, null); return a === '장소' && b === '장소' && v.includes('123.3') && lab() === '장소'; }),
    '투어 폼: 지도에서 고르기에 이름표 ‘장소’, 고르거나 지워도 그대로');
  await closeSheets(O);

  /* ══════════ 7. 항공 · 투어가 일정 화면의 시간 자리에 ══════════ */
  await O.evaluate((d0, d1) => {
    createRow('항공', { id: 'bc-air', 구간: '가는 편', 날짜: d0, 편명: 'OZ 456', 출발지: '인천', 도착지: '테스트 공항', 출발시각: '12:00', 도착시각: '15:30', 예약담당: '', 상태: '완료', 메모: '' });
    createRow('투어', { id: 'bc-t8', 투어명: '아침 투어', 날짜: d0, 시간: '08:00', 업체: '', 인원: 2, 예약담당: '', 상태: '미완', 메모: '' });
    createRow('투어', { id: 'bc-tn', 투어명: '시간 미정 투어', 날짜: d0, 시간: '', 업체: '', 인원: 2, 예약담당: '', 상태: '미완', 메모: '' });
    createRow('투어', { id: 'bc-geo', 투어명: '바다 투어', 날짜: d1, 시간: '10:00', 업체: '', 인원: 2, 위치: { lat: 9.9, lng: 123.3, 이름: '테스트 바다', 주소: '' }, 예약담당: '', 상태: '미완', 메모: '' });
    createRow('일정', { id: 'bc-d1', 날짜: d1, 시간: '14:00', 제목: '점심', 분류: '식사', 장소: '', 메모: '', 위치: { lat: 9.95, lng: 123.35, 이름: '테스트 식당', 주소: '' }, 순서: orderFor(d1, '14:00') });
  }, d0, d1);
  await settled(O);
  await goTab(O, 'plan');
  const L0 = `#view .tl-list[data-day="${d0}"]`;
  const seq = p => p.evaluate(L => [...document.querySelectorAll(`${L} > *`)].map(el => el.dataset.pid || el.dataset.bk || el.dataset.stayK).join(' '), L0);
  await O.waitForFunction(L => !!document.querySelector(`${L} [data-bk="bc-air"]`), {}, L0);
  const s0 = await seq(O);
  check(s0 === 'bc-t8 bc-a bc-b bc-air bc-c bc-tn 체크인', '일정 화면: 투어 08:00 은 09:00 앞, 항공 12:00 은 15:00 앞, 시간 미정 투어는 일정 맨 끝(체크인 줄 앞)', s0);
  const bk = await O.evaluate(L => [...document.querySelectorAll(`${L} > .tl-s.bkl`)].map(w => ({ grip: !!w.querySelector('.tl-grip'), tlw: w.matches('.tl-w'), time: (w.querySelector('.time') || {}).textContent || '', t: w.textContent.replace(/\s+/g, ' ').trim() })), L0);
  check(bk.length === 3 && bk.every(x => !x.grip && !x.tlw) && bk.find(x => x.t.includes('OZ 456')).time === '12:00' && bk.find(x => x.t.includes('OZ 456')).t.includes('15:30 도착'),
    '항공 · 투어 줄: 손잡이 없음 · .tl-w 아님(끌기 대상 아님) · 항공은 출발 시각 칸 + 출발지 → 도착지, 도착 시각', bk);
  // 끌기: 줄 사이에 예약 줄이 있어도 일정만 옮겨지고(한 행 저장), 예약 줄은 시간 자리 그대로
  await O.focus(`${L0} .tl-w[data-pid="bc-b"] .tl-grip`);
  await O.keyboard.press('Space');
  await O.keyboard.press('ArrowUp');
  await O.keyboard.press('Space');
  await O.waitForFunction(L => [...document.querySelectorAll(`${L} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'bc-b bc-a bc-c', {}, L0);
  const s1 = await seq(O);
  check(s1 === 'bc-b bc-t8 bc-a bc-air bc-c bc-tn 체크인', '키보드로 산책을 맨 앞으로 → 일정만 옮겨지고 투어 · 항공 줄은 시간 자리', s1);
  check(await O.evaluate(() => !rowsOf('일정').some(r => String(r.id).startsWith('bc-air') || String(r.id).startsWith('bc-t'))), '예약 줄은 일정 행으로 저장되지 않음');
  await undoToast(O);
  await O.waitForFunction(L => [...document.querySelectorAll(`${L} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'bc-a bc-b bc-c', {}, L0);
  // 누르면 그 예약 폼
  await tap(O, `${L0} [data-bk="bc-air"] .tl`);
  await sheetReady(O, '.ov.open input[name="편명"]');
  check(await O.$eval('.ov.open input[name="편명"]', el => el.value) === 'OZ 456', '항공 줄을 누르면 항공 폼');
  await closeSheets(O);
  await tap(O, `${L0} [data-bk="bc-t8"] .tl`);
  await sheetReady(O, '.ov.open input[name="투어명"]');
  check(await O.$eval('.ov.open input[name="시간"]', el => el.value) === '08:00', '투어 줄을 누르면 투어 폼 (시작 시간 08:00)');
  await closeSheets(O);
  await clearToasts(O);
  await O.evaluate(d => { document.querySelector(`#day-${d}`).scrollIntoView({ block: 'start' }); window.scrollBy(0, -120); }, d0);
  await shotsAt(O, 'bookcost-plan', 390, 844);
  await shotsAt(O, 'bookcost-plan', 360, 640);
  await goTab(Y, 'plan');
  await Y.waitForFunction(L => [...document.querySelectorAll(`${L} > *`)].map(el => el.dataset.pid || el.dataset.bk || el.dataset.stayK).join(' ') === 'bc-t8 bc-a bc-b bc-air bc-c bc-tn 체크인', { timeout: 20000 }, L0);
  ok('샘 화면의 일정에도 항공 · 투어 줄이 같은 자리에');

  /* ── 하루 경로: 투어 핀 (시간 자리 · 항공은 핀 없음) ── */
  const L1 = `#view .tl-list[data-day="${d1}"]`;
  const s2 = await O.evaluate(L => [...document.querySelectorAll(`${L} > *`)].map(el => el.dataset.pid || el.dataset.bk || el.dataset.stayK).join(' '), L1);
  check(s2 === `bc-geo bc-d1 ${aid0} bc-old 숙소`, '둘째 날: 투어 10:00 → 일정 14:00 → 시간 미정 항공 · 투어 → 밤 숙소 줄 (항공이 투어보다 먼저)', s2);
  await tap(O, `#day-${d1} [data-action="route"]`);
  await sheetReady(O, '.ov.open [data-rt-list]');
  const rt = await O.evaluate(() => [...document.querySelectorAll('.ov.open .rt-row')].map(li => ({ id: li.dataset.rt, n: (li.querySelector('.rt-n') || {}).textContent || '', t: li.textContent.replace(/\s+/g, ' ').trim() })));
  check(rt.some(x => x.id === 'b:bc-geo' && x.n === '1' && x.t.includes('투어')) && rt.some(x => x.id === 'bc-d1' && x.n === '2') && !rt.some(x => x.id.includes('bc-air')),
    '하루 경로: 투어가 시간 자리의 1번 핀, 일정 14:00 이 2번 (항공은 넣지 않음)', rt);
  await closeSheets(O);

  /* ── 홈: 그날 줄에 항공 · 투어 ── */
  await goTab(O, 'home');
  await O.waitForSelector('#view [data-key="h-plan"]');
  const hp = await O.evaluate(() => [...document.querySelectorAll('#view [data-key="h-plan"] .tl-list > *')].map(el => el.dataset.bk || el.dataset.stayK || (el.matches('.tl') ? 'plan' : '?')).join(' '));
  check(hp.startsWith('bc-t8 plan plan bc-air plan'), '홈 다가오는 일정: 투어 · 항공 줄도 시간 자리에 (5줄까지)', hp);

  /* ══════════ 8. 가로 스크롤 ══════════ */
  await goTab(O, 'plan');
  await noSideScroll(O, '일정(항공 · 투어 줄)');
  await goTab(O, 'money');
  await noSideScroll(O, '정산(예약 비용)');
  await O.evaluate(id => openForm('비용', id), acid);
  await sheetReady(O, '.ov.open .bk-lock');
  await noSideScroll(O, '연결 비용 폼');
  await shotsAt(O, 'bookcost-cost-form', 360, 640);
  await closeSheets(O);
  await O.close(); await Y.close();
  await ctxO.close(); await ctxY.close();
}
