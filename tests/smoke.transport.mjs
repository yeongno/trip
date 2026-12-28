// 스모크 테스트: 예약의 ‘교통’(표 이름은 예전 그대로 항공) · 교통수단 아홉 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=transport
// 에뮬레이터 한 계정(티나, 주인). 바깥 서버에는 나가지 않음 (예매 링크는 주소만 확인)
//   수단 칸이 없는 예전 항공 행: 제목 · 카드 · 일정 줄 · 비용 항목과 분류 그대로, 폼에서 메모만 고쳐도 다른 칸이 남고 수단은 저장하지 않음
//   → 수단마다 칸 이름 · 숨는 칸, 수단을 바꿔도 적은 값 유지 → 기차 저장(비용 분류 교통) · 수단을 바꾸면 분류가 따라감 · 사람이 고친 분류는 그대로
//   → 밤 버스 도착 줄 · 렌터카 빌리기 · 반납 줄 · 도착 날짜가 앞서면 막힘 → 예약 마무리에서 지하철 · 택시 · 자동차 빠짐
//   → 예약번호 복사 · 국내 여행의 처음 수단과 순서 · 예매 링크 → 일정의 이동 수단 · 반복 일정 → .ics → 가로 스크롤 · 화면 캡처
const REST = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents';

export async function transportFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, signedIn, goTab, closeSheets, onHub, openCard, shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep, helpText } = h;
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
  /** 규칙 없이 문서 칸 쓰기 (예전 앱이 만든 행 · 아직 화면에 없는 모임 칸 흉내) */
  const rawPut = async (path, data) => {
    const val = v => (typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v });
    const mask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(`\`${k}\``)}`).join('&');
    const r = await fetch(`${REST}/${path}?${mask}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, val(v)])) }) });
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  };

  /* ══════════ 준비: 티나의 4일 여행 ══════════ */
  const ctx = await browser.createBrowserContext();
  const P = await open(ctx, `${BASE}?emu&as=tina`, 'P');
  await signedIn(P);
  await onHub(P);
  const d0 = ymdOff(60), d1 = ymdOff(61), d3 = ymdOff(63);
  const gid = await mkGroup(P, { 이름: '교통 여행', kind: 'trip', 시작일: d0, 종료일: d3, 멤버: 'Tina', 인원: 1 });
  await P.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(P, gid);
  const doc = async id => { const r = await restGet(`groups/${gid}/rows/${id}`); return r.status === 200 ? fields(r.doc) : null; };
  const saved = (id, test, what) => until(async () => { const f = await doc(id); return f && test(f) ? f : null; }, what);
  const save = async () => { await tap(P, '.ov.open [data-save]'); await P.waitForFunction(() => !document.querySelector('.ov.open')); await settled(P); };
  const pick = v => P.evaluate(v => document.querySelector(`.ov.open .mode-g [data-v="${v}"]`).click(), v);
  const val = k => P.$eval(`.ov.open [name="${k}"]`, el => el.value);
  /** 폼에 지금 보이는 칸 { 칸: 이름 } */
  const labels = () => P.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ov.open form [name]')].filter(el => !el.closest('[hidden]')).map(el => [el.name, el.closest('.field') && el.closest('.field').querySelector('.f-label').firstChild.nodeValue])));
  const lines = d => P.evaluate(d => { S.tab = 'plan'; return [...document.querySelectorAll(`#day-${d} .tl-s.bkl`)].map(el => ({ key: el.dataset.key, ic: el.querySelector('.bub use').getAttribute('href'), time: el.querySelector('.time').textContent, t: el.querySelector('.t').textContent.trim(), d: (el.querySelector('.d') || { textContent: '' }).textContent.trim() })); }, d);

  /* ══════════ 1. 수단이 없는 예전 항공 행 ══════════ */
  await rawPut(`groups/${gid}/rows/tr-old`, { tab: '항공', 구간: '가는 편', 날짜: d0, 편명: 'KE 777', 출발지: '인천', 도착지: '테스트 공항', 출발시각: '08:00', 도착시각: '11:00', 예약담당: '', 상태: '진행중', 메모: '', 금액: 100000, 통화: '원', 결제자: 'Tina', 지불: '완료' });
  await rawPut(`groups/${gid}/rows/tr-old2`, { tab: '항공', 구간: '기타', 날짜: d1, 편명: '', 출발지: '', 도착지: '', 출발시각: '', 도착시각: '', 예약담당: '', 상태: '완료', 메모: '' });
  await P.waitForFunction(() => rowsOf('항공').length === 2);
  await P.evaluate(() => { S.seg = '항공'; });
  await goTab(P, 'book');
  await P.waitForSelector('#view .bk.air');
  const old = await P.evaluate(() => {
    const r = rowsOf('항공').find(x => x.id === 'tr-old'), r2 = rowsOf('항공').find(x => x.id === 'tr-old2');
    const card = id => [...document.querySelectorAll(`#view .bk.air[data-id="${id}"] .tk-main > *`)].map(e => e.textContent.replace(/\s+/g, ' ').trim());
    const c = bkCostOps('항공', r)[0].record;
    return { seg: document.querySelector('#view [data-seg="항공"]').textContent, title: [bookTitle('항공', r), bookTitle('항공', r2)], cost: [c.항목, c.분류], card: card('tr-old'), card2: card('tr-old2'), ic: document.querySelector('#view .bk.air[data-id="tr-old"] .air-m use').getAttribute('href'), sum: document.querySelector('#view .bk-sum').textContent };
  });
  check(old.seg === '교통2' && old.title.join('|') === '가는 편 KE 777|기타' && old.cost.join() === '가는 편 KE 777,항공' && old.ic === '#i-plane' && old.sum.includes('교통 가격 합계')
    && old.card[0] === '가는 편' && old.card[1].startsWith('인천08:00') && old.card[2] === 'KE 777, 담당 미정' && old.card2[0] === '기타' && old.card2[2] === '편명 미정, 담당 미정',
    '예전 항공 행(수단 없음): 고르기 이름만 ‘교통’, 제목 · 카드 글 · 비용 항목과 분류는 그대로', old);
  await P.evaluate(() => openForm('항공', 'tr-old'));
  await sheetReady(P, '.ov.open .mode-g');
  const oldForm = await labels();
  check(await val('수단') === '비행기' && oldForm.편명 === '편명' && oldForm.날짜 === '날짜' && oldForm.출발지 === '출발' && oldForm.예약담당 === '예약 담당' && '상태' in oldForm, '예전 행의 폼: 비행기가 눌려 있고 칸 이름도 예전 그대로', oldForm);
  await P.type('.ov.open textarea[name="메모"]', '창가');
  await save();
  const o1 = await saved('tr-old', f => f.메모 === '창가', '예전 행 메모');
  check(o1.편명 === 'KE 777' && o1.출발지 === '인천' && o1.도착시각 === '11:00' && !('수단' in o1) && !('도착날짜' in o1), '메모만 고치면 다른 칸은 그대로이고 수단도 몰래 저장하지 않음', o1);
  await goTab(P, 'plan');
  const l0 = await lines(d0);
  check(l0.length === 1 && l0[0].key === 'tb-tr-old' && l0[0].ic === '#i-plane' && l0[0].time === '08:00' && /^가는 편\s*KE 777$/.test(l0[0].t) && l0[0].d.includes('11:00 도착'), '일정 화면의 줄도 예전 그대로', l0);

  /* ══════════ 2. 수단마다 칸 이름 · 값은 남음 ══════════ */
  await P.evaluate(() => { S.seg = '항공'; setTab('book'); });
  await tap(P, '#fab');
  await sheetReady(P, '.ov.open .mode-g');
  check(await P.$eval('.ov.open .sheet-h h3', el => el.textContent.trim()) === '교통 추가' && await val('수단') === '비행기', '추가 버튼은 ‘교통 추가’, 처음 수단은 마지막으로 적은 것(비행기)');
  // 구간의 처음 값: 가는 편이 이미 있으면 오는 편, 지하철 · 택시는 현지 이동. 직접 고르면 수단을 바꿔도 그대로
  const leg = async () => [await val('구간'), await P.$eval('.ov.open [data-choice="구간"] .opt[aria-pressed="true"]', b => b.dataset.v)].join();
  const lg = [await leg()];
  for (const m of ['택시', '기차', '지하철', '자동차']) { await pick(m); lg.push(await leg()); }
  await P.evaluate(() => document.querySelector('.ov.open [data-choice="구간"] .opt[data-v="가는 편"]').click());
  await pick('택시'); lg.push(await leg());
  check(lg.join('|') === '오는 편,오는 편|기타,기타|오는 편,오는 편|기타,기타|오는 편,오는 편|가는 편,가는 편', '새 교통의 구간: 가는 편이 있으면 오는 편, 택시 · 지하철은 현지 이동, 직접 고른 구간은 그대로', lg);
  await pick('비행기');
  const order = await P.$$eval('.ov.open form [name]', els => els.map(e => e.name));
  check(order.slice(0, 13).join() === '수단,구간,날짜,출발시각,도착날짜,도착시각,출발지,도착지,편명,좌석,예약번호,예약담당,상태' && await val('도착날짜') === '', '칸 순서: 수단 → 구간 → 출발 → 도착 → 곳 → 번호 → 좌석 → 예약번호 → 담당 → 상태, 도착 날짜는 비어 있음', order);
  await P.type('.ov.open input[name="편명"]', '번호1');
  await P.type('.ov.open input[name="출발지"]', '여기');
  await P.type('.ov.open input[name="좌석"]', '3A');
  const seen = {};
  for (const m of ['기차', '버스', '지하철', '배', '자동차', '렌터카', '택시', '기타']) { await pick(m); seen[m] = await labels(); }
  const no = Object.fromEntries(Object.entries(seen).map(([m, l]) => [m, l.편명]));
  check(no.기차 === '열차' && no.버스 === '버스' && no.지하철 === '노선' && no.배 === '배편' && no.자동차 === '차량' && no.렌터카 === '차종과 업체' && no.기타 === '이동 수단', '수단마다 번호 칸 이름이 바뀜', no);
  check(seen.렌터카.날짜 === '빌리는 날' && seen.렌터카.도착날짜 === '반납하는 날' && seen.렌터카.출발지 === '빌리는 곳' && seen.렌터카.도착지 === '반납하는 곳' && !('구간' in seen.렌터카) && seen.지하철.출발지 === '타는 역' && seen.택시.도착지 === '내리는 곳',
    '렌터카는 빌리는 날 · 곳, 반납하는 날 · 곳(구간 없음), 지하철 · 택시는 타는 곳 · 내리는 곳', { r: seen.렌터카, s: seen.지하철 });
  check(['지하철', '택시', '자동차'].every(m => !('상태' in seen[m]) && !('예약번호' in seen[m]) && seen[m].예약담당 === '담당') && '상태' in seen.렌터카 && '예약번호' in seen.렌터카, '지하철 · 택시 · 자동차에는 상태 · 예약번호가 없음');
  check('좌석' in seen.택시 && await val('편명') === '번호1' && await val('출발지') === '여기' && await val('좌석') === '3A', '수단을 바꿔도 적은 값이 남고, 값이 있는 칸은 숨기지 않음', seen.택시);
  await pick('기차');
  const help = await helpText(P);
  check(help.includes('예약번호') && help.includes('모임 사람 모두가 봐요'), '폼 도움말: 예약번호는 모임 사람 모두가 봄', help);
  await closeSheets(P);

  // 새 교통의 날짜: 오는 편이면 여행이 끝나는 날. 날짜를 직접 고르기 전까지 구간을 따라감 (저절로 바뀔 때도, 손으로 바꿀 때도)
  const legPick = v => P.evaluate(v => document.querySelector(`.ov.open [data-choice="구간"] .opt[data-v="${v}"]`).click(), v);
  const setDate = (k, v) => P.evaluate((k, v) => { const e = document.querySelector(`.ov.open [name="${k}"]`); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, k, v);
  const legDate = async () => `${await val('구간')} ${await val('날짜')}`;
  const newForm = async preset => { await P.evaluate(p => openForm('항공', null, p), preset || {}); await sheetReady(P, '.ov.open .mode-g'); };
  const base = await P.evaluate(() => planDayDefault(curTrip()));
  for (const region of ['', '국내', '해외']) {
    await P.evaluate(r => { curTrip().지역 = r; }, region); // 이 화면의 값만 잠깐
    await newForm();
    const got = { 처음: await legDate() };
    for (const m of ['기차', '택시', '버스', '지하철', '배', '렌터카', '자동차', '기타', '비행기']) { await pick(m); got[m] = await legDate(); }
    const back = `오는 편 ${d3}`, here = `기타 ${base}`;
    check(base === d0 && ['처음', '기차', '버스', '배', '자동차', '기타', '비행기'].every(m => got[m] === back) && got.택시 === here && got.지하철 === here && got.렌터카.endsWith(base) && await P.$eval('.ov.open [name="도착날짜"]', e => e.min) === d3,
      `새 교통의 날짜(${region || '지역 칸 없음'}): 오는 편은 여행 끝나는 날, 현지 이동과 렌터카는 첫날`, got);
    await closeSheets(P);
  }
  await P.evaluate(() => { delete curTrip().지역; });
  await newForm();
  const mv = [];
  for (const v of ['가는 편', '기타', '오는 편']) { await legPick(v); mv.push(await legDate()); }
  await setDate('도착날짜', d3); await legPick('가는 편'); mv.push(await legDate());
  await setDate('도착날짜', ''); await legPick('오는 편'); await legPick('가는 편'); mv.push(await legDate());
  await setDate('날짜', d1);
  for (const v of ['오는 편', '기타']) { await legPick(v); mv.push(await legDate()); }
  await pick('기차'); mv.push(await legDate());
  check(mv.join('|') === [`가는 편 ${d0}`, `기타 ${d0}`, `오는 편 ${d3}`, `가는 편 ${d3}`, `가는 편 ${d0}`, `오는 편 ${d1}`, `기타 ${d1}`, `기타 ${d1}`].join('|'), '구간을 손으로 바꿔도 날짜가 따라감 · 도착 날짜를 적었거나 날짜를 직접 고쳤으면 그대로', mv);
  await closeSheets(P);
  await newForm({ 날짜: d1, 수단: '버스' });
  await legPick('가는 편'); await legPick('오는 편');
  check(await val('날짜') === d1 && await P.evaluate(() => legDay({ 종료일: '' }, '기차', '오는 편', 'B') === 'B'), '날짜를 정해서 연 폼은 그 날짜 그대로 · 종료일이 없는 여행은 처음 날짜 그대로');
  await closeSheets(P);
  await P.evaluate(() => openForm('항공', 'tr-old2')); await sheetReady(P, '.ov.open .mode-g');
  await legPick('오는 편');
  check(await val('날짜') === d1, '있는 교통을 고칠 때는 구간을 바꿔도 날짜는 그대로');
  await closeSheets(P);

  /* ══════════ 3. 기차 저장 → 비용 분류, 수단을 바꾸면 분류도 ══════════ */
  await P.evaluate(d0 => openForm('항공', null, { 날짜: d0, 수단: '기차' }), d0);
  await sheetReady(P, '.ov.open .mode-g');
  await P.evaluate(() => { const s = (k, v) => { const e = document.querySelector(`.ov.open [name="${k}"]`); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; s('편명', '빠른 101'); s('출발지', '테스트역'); s('도착지', '바다역'); s('출발시각', '09:00'); s('도착시각', '11:30'); s('좌석', '7호차 12A'); s('예약번호', 'PNRSECRET9'); s('금액', '50000'); });
  await save();
  const tid = await P.evaluate(() => rowsOf('항공').find(r => r.편명 === '빠른 101').id);
  const t1 = await saved(tid, f => f.금액 === 50000, '기차 저장');
  const c1 = await saved(`cost-${tid}`, f => f.예약탭 === '항공', '기차 비용');
  check(t1.수단 === '기차' && t1.좌석 === '7호차 12A' && t1.예약번호 === 'PNRSECRET9' && t1.도착날짜 === '' && c1.분류 === '교통' && t1.구간 === '오는 편' && c1.항목 === '오는 편 빠른 101', '기차: 표는 항공 그대로 · 도착 날짜는 비운 채 · 구간은 아직 없는 오는 편 · 연결 비용의 분류는 교통, 항목은 오는 편 빠른 101', { t1, c1 });
  const mode = async (id, m) => { await P.evaluate(id => openForm('항공', id), id); await sheetReady(P, '.ov.open .mode-g'); await pick(m); await save(); };
  await mode(tid, '비행기');
  await saved(`cost-${tid}`, f => f.분류 === '항공', '분류 따라감');
  ok('수단을 비행기로 바꾸면 저절로 정해진 비용 분류도 항공으로');
  await P.evaluate(id => updateRow('비용', id, { 분류: '기타' }), `cost-${tid}`);
  await settled(P);
  await mode(tid, '기차');
  await saved(tid, f => f.수단 === '기차', '다시 기차');
  check((await doc(`cost-${tid}`)).분류 === '기타', '사람이 고친 비용 분류는 수단을 바꿔도 그대로');
  check(await P.evaluate(() => modeDefault(curTrip())) === '기차', '다음에 새로 적을 때 처음 수단은 마지막으로 적은 기차');

  /* ══════════ 4. 밤 버스 · 렌터카: 다른 날의 줄 ══════════ */
  await P.evaluate(d0 => openForm('항공', null, { 날짜: d0, 수단: '버스', 구간: '기타', 편명: '밤 버스', 출발지: '터미널', 도착지: '바다 터미널', 출발시각: '23:30', 도착시각: '04:10', 도착날짜: '2020-01-01' }), d0);
  await sheetReady(P, '.ov.open .mode-g');
  await tap(P, '.ov.open [data-save]');
  await P.waitForSelector('.ov.open .field.invalid .f-err');
  check(await P.$eval('.ov.open .field.invalid .f-err', el => el.textContent) === '도착 날짜가 출발 날짜보다 빨라요.', '도착 날짜가 출발보다 빠르면 저장을 막음');
  await P.evaluate(d1 => { const e = document.querySelector('.ov.open [name="도착날짜"]'); e.value = d1; e.dispatchEvent(new Event('input', { bubbles: true })); }, d1);
  await save();
  await P.evaluate(([d1, d3]) => {
    const mk = o => createRow('항공', { 여행: S.trip, 구간: '기타', 편명: '', 출발지: '', 도착지: '', 출발시각: '', 도착시각: '', 도착날짜: '', 예약담당: '', 상태: '미완', 메모: '', ...o });
    mk({ id: 'tr-rent', 수단: '렌터카', 날짜: d1, 편명: '소형차', 출발지: '공항 지점', 도착지: '시내 지점', 출발시각: '10:00', 도착날짜: d3, 도착시각: '18:00' });
    mk({ id: 'tr-sub', 수단: '지하철', 날짜: d1, 편명: '2호선' });
    mk({ id: 'tr-taxi', 수단: '택시', 날짜: d1 });
    mk({ id: 'tr-car', 수단: '자동차', 날짜: d1 });
    mk({ id: 'tr-ship', 수단: '배', 구간: '오는 편', 날짜: d3 });
  }, [d1, d3]);
  await settled(P);
  await goTab(P, 'plan');
  const bid = await P.evaluate(() => rowsOf('항공').find(r => r.편명 === '밤 버스').id);
  const n0 = await lines(d0), n1 = await lines(d1), n3 = await lines(d3);
  const go = n0.find(x => x.key === `tb-${bid}`), arr = n1[0], pickup = n1.find(x => x.key === 'tb-tr-rent'), back = n3.find(x => x.key === 'tb-tr-rent-arr');
  check(go && go.time === '23:30' && go.ic === '#i-bus' && /^현지 이동\s*밤 버스$/.test(go.t) && go.d.includes('04:10 도착') && arr.key === `tb-${bid}-arr` && arr.time === '04:10' && /^도착\s*밤 버스$/.test(arr.t) && arr.d === '바다 터미널',
    '밤 버스: 출발 날 줄 + 다음 날 맨 앞에 도착 줄 (다른 data-key)', { go, arr });
  check(pickup && /^빌리기\s*소형차$/.test(pickup.t) && back && back.time === '18:00' && /^반납\s*소형차$/.test(back.t) && !(await lines(ymdOff(62))).length, '렌터카: 빌리는 날과 반납하는 날에만 줄', { pickup, back });

  /* ══════════ 5. 예약 마무리 · 카드 · 예약번호 복사 ══════════ */
  const pend = await P.evaluate(() => pendingBookings().flatMap(x => x.rows.map(r => r.id)));
  check(!pend.some(id => ['tr-sub', 'tr-taxi', 'tr-car', 'tr-old2'].includes(id)) && ['tr-old', 'tr-rent', 'tr-ship', tid, bid].every(id => pend.includes(id)), '예약 마무리에서 지하철 · 택시 · 자동차는 빠짐', pend);
  await goTab(P, 'home');
  const home = await P.evaluate(() => { const b = document.querySelector('#view [data-action="goto"][data-seg="항공"]'); return b && { t: b.textContent.replace(/\s+/g, ' '), ic: b.querySelector('.ico use').getAttribute('href') }; });
  check(home && home.t.includes('교통 예약 5건 마무리') && home.ic === '#i-route', '홈: 교통 예약 5건 마무리 (수단이 섞이면 길 아이콘)', home);
  await goTab(P, 'book');
  const cards = await P.evaluate(tid => {
    const c = id => { const el = document.querySelector(`#view .bk.air[data-id="${id}"]`); return { t: el.textContent.replace(/\s+/g, ' '), ic: el.querySelector('.air-m use').getAttribute('href'), tag: (el.querySelector('.tk-stub .tag') || {}).textContent || '' }; };
    return { line: document.querySelector('#view .summary-line').textContent, train: c(tid), sub: c('tr-sub'), rent: c('tr-rent'), buy: document.querySelectorAll('#view [data-buy]').length, ref: document.querySelector('#view [data-action="copy-ref"]').textContent };
  }, tid);
  check(cards.line.includes('예약 6건 중 1건 완료') && cards.train.ic === '#i-train' && cards.train.t.includes('좌석 7호차 12A') && cards.sub.ic === '#i-subway' && cards.sub.tag === '' && cards.rent.tag === '미완' && cards.ref.includes('PNRSECRET9') && cards.buy === 0,
    '카드: 수단 아이콘 · 좌석, 지하철은 상태 없음, 완료 수에서도 빠짐, 지역이 없는 여행에는 예매 링크 없음', cards);
  await P.evaluate(() => { window.__clip = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__clip = t; } } }); });
  await tap(P, '#view [data-action="copy-ref"]');
  await P.waitForFunction(() => window.__clip === 'PNRSECRET9' && [...document.querySelectorAll('#toasts .toast')].some(t => t.textContent.includes('예약번호를 복사했어요')));
  ok('카드의 예약번호를 누르면 복사');
  await noSideScroll(P, '교통 카드', false);
  await shotsAt(P, 'transport-book', 360, 780);

  /* ══════════ 6. 국내 여행 (모임의 지역 칸을 읽기만) ══════════ */
  await rawPut(`groups/${gid}`, { 지역: '국내' });
  await P.waitForFunction(() => curTrip().지역 === '국내');
  await P.waitForSelector('#view [data-buy]');
  const buy = await P.$$eval('#view [data-buy]', els => els.map(a => ({ href: a.href, rel: a.rel, target: a.target })));
  check(buy.length === 1 && buy[0].href === 'https://island.theksa.co.kr/' && buy[0].rel === 'noopener noreferrer' && buy[0].target === '_blank', '국내 여행: 아직 예약 전인 배에만 예매하기 (예약번호가 있는 기차는 없음)', buy);
  check(await P.evaluate(() => { const k = S.data.항공; S.data.항공 = []; const v = defaults('항공').수단; S.data.항공 = k; return v; }) === '기차', '국내 여행의 첫 교통은 기차');
  await P.evaluate(() => openForm('항공', null, {}));
  await sheetReady(P, '.ov.open .mode-g');
  check((await P.$$eval('.ov.open .mode-g .opt', els => els.map(e => e.dataset.v))).join() === '기차,버스,자동차,렌터카,비행기,배,지하철,택시,기타', '국내 여행의 수단 순서');
  const rows = await P.evaluate(async () => { const t = [...document.querySelectorAll('.ov.open .mode-g .opt')].map(b => Math.round(b.getBoundingClientRect().top)); return new Set(t).size; });
  check(rows === 2, '수단은 한 줄 다섯 칸, 두 줄');
  await noSideScroll(P, '교통 폼');
  await shotsAt(P, 'transport-form', 360, 780);
  await closeSheets(P);

  /* ══════════ 7. 일정의 이동 수단 · 반복 ══════════ */
  await P.evaluate(d0 => openForm('일정', null, { 날짜: d0, 제목: '셔틀', 시간: '07:30' }), d0);
  await sheetReady(P, '.ov.open .mode-g', { visible: false }).catch(() => { });
  const hid = () => P.$eval('.ov.open input[name="수단"]', el => !!el.closest('.when[hidden]'));
  check(await hid(), '일정 폼: 분류가 이동이 아니면 교통수단 칸이 없음');
  await tap(P, '.ov.open [data-choice="분류"] .opt[data-v="이동"]');
  check(!(await hid()) && await val('수단') === '', '이동을 고르면 교통수단이 보이고 처음은 안 정함');
  await pick('버스');
  await tap(P, '.ov.open [data-sw="반복"]');
  await save();
  const ser = await P.evaluate(() => rowsOf('일정').filter(r => r.제목 === '셔틀').map(r => r.수단));
  check(ser.length >= 2 && ser.every(x => x === '버스'), '반복 일정의 회차에도 수단이 이어짐', ser);
  await goTab(P, 'plan');
  check(await P.evaluate(d0 => [...document.querySelectorAll(`#day-${d0} .tl .c-이동 use`)].map(u => u.getAttribute('href')).join(), d0) === '#i-bus', '일정 줄의 이동 아이콘이 고른 수단으로');
  await noSideScroll(P, '일정(교통 줄)', false);
  await shotsAt(P, 'transport-plan', 360, 780);

  /* ══════════ 7-2. 긴 터미널 이름 · 템플릿의 이동 수단 · 모임을 부르는 말 ══════════ */
  await P.evaluate(d3 => {
    const mk = o => createRow('항공', { 여행: S.trip, 구간: '기타', 출발시각: '09:00', 도착시각: '11:40', 도착날짜: '', 날짜: d3, 예약담당: '', 상태: '미완', 메모: '', ...o });
    mk({ id: 'tr-l1', 수단: '버스', 편명: '고속버스', 출발지: '동서울종합터미널', 도착지: '강릉시외고속버스터미널' });
    mk({ id: 'tr-l2', 수단: '배', 편명: '쾌속선', 출발지: '강릉항 여객선터미널', 도착지: '강릉역렌터카하우스' });
  }, d3);
  await settled(P);
  await P.evaluate(() => { S.seg = '항공'; setTab('book'); });
  await P.waitForSelector('#view .bk.air[data-id="tr-l2"]');
  /** 이름이 화면에서 몇 줄로, 어디서 끊기는지 (글자마다의 자리) */
  const broken = (ids = ['tr-l1', 'tr-l2']) => P.evaluate(ids => ids.flatMap(id => [...document.querySelectorAll(`#view .bk.air[data-id="${id}"] .ap b`)].map(b => {
    let out = '', top = null; const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) for (let i = 0; i < w.currentNode.length; i++) { const r = document.createRange(); r.setStart(w.currentNode, i); r.setEnd(w.currentNode, i + 1); const y = Math.round(r.getBoundingClientRect().top); if (top !== null && y > top + 4) out += '/'; top = y; out += w.currentNode.data[i]; }
    return out;
  })), ids);
  for (const w of [360, 390]) {
    await P.setViewport({ width: w, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const br = await broken();
    check(br.every(t => t.split('/').every(x => /(종합|시외|고속버스|여객선|터미널|렌터카|하우스|강릉항|강릉역)\s*$/.test(x))), `${w}px: 터미널과 역 이름이 낱말 사이에서만 끊김`, br);
  }
  // 비행기도 같음: 공항 이름을 길게 적으면 한 단계 작게, 낱말 사이에서만 끊김. 도시 이름만 적은 카드는 큰 글자
  await P.evaluate(d => {
    createRow('항공', { id: 'tr-ap', 구간: '가는 편', 수단: '비행기', 날짜: d, 편명: '', 출발지: '인천국제공항 제2터미널', 도착지: '테스트국제공항', 출발시각: '', 도착시각: '', 예약담당: '', 상태: '미완', 메모: '' });
    createRow('항공', { id: 'tr-ct', 구간: '오는 편', 수단: '비행기', 날짜: d, 편명: '', 출발지: '부산', 도착지: '인천', 출발시각: '', 도착시각: '', 예약담당: '', 상태: '미완', 메모: '' });
  }, d3);
  await settled(P);
  await P.waitForSelector('#view .bk.air[data-id="tr-ct"]');
  for (const w of [360, 390]) {
    await P.setViewport({ width: w, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const br = await broken(['tr-ap']);
    check(br.length === 2 && br.every(t => t.split('/').every(x => /(인천|테스트|공항|제2|터미널)\s*$/.test(x))), `${w}px: 공항 이름도 낱말 사이에서만 끊김`, br);
  }
  const size = await P.evaluate(() => Object.fromEntries(['tr-ap', 'tr-ct', 'tr-l1'].map(id => [id, getComputedStyle(document.querySelector(`#view .bk.air[data-id="${id}"] .ap b`)).fontSize])));
  check(size['tr-ap'] === size['tr-l1'] && parseFloat(size['tr-ct']) > parseFloat(size['tr-ap']), '긴 공항 이름은 다른 교통과 같은 크기, 도시 이름만 적은 카드는 큰 글자', size);
  await noSideScroll(P, '긴 터미널 이름 카드', false);
  await P.evaluate(() => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); document.querySelector('#view .bk.air[data-id="tr-l1"]').scrollIntoView({ block: 'center' }); });
  await shotsAt(P, 'transport-terminal', 360, 780);
  const tk = await P.evaluate(async () => {
    const t = tplFrom(JSON.parse(JSON.stringify(buildTemplate(curTrip(), '이동 틀', true))), 't1'), key = uid('여행'), old = tplFrom({ kind: 'trip', plans: [{ d: 0, title: '이상한 값', c: '이동', m: '__proto__' }, { d: 0, title: '식사', c: '식사', m: '버스' }] }, 't2');
    await createFromTemplate({ 이름: '틀로 만든 여행', kind: 'trip', modules: t.modules, 시작일: TODAY, 종료일: TODAY, 인원: '', 멤버: '', ...ownerFields(), id: key, 여행: key }, t);
    return { p: t.plans.filter(p => p.title === '셔틀'), rows: S.data.일정.filter(r => r.여행 === key && r.제목 === '셔틀').map(r => `${r.분류}:${r.수단}`), bad: old.plans.map(p => 'm' in p), call: [gCall({ 이름: '강릉 여행' }), gCall({ 이름: '강릉' }), gCall({ 이름: '동창 모임', kind: 'meetup' }), gCall({ 이름: '생일', kind: 'event' }), gCall({ 이름: '' })].join('|') };
  });
  check(tk.p.length && tk.p.every(p => p.c === '이동' && p.m === '버스') && tk.rows.length === tk.p.length && tk.rows.every(x => x === '이동:버스') && !tk.bad.some(Boolean), '템플릿: 이동 일정의 수단이 저장되고, 만든 모임에도 이어짐 (모르는 값과 이동이 아닌 일정은 버림)', tk);
  check(tk.call === '강릉 여행|강릉 여행|동창 모임|생일 모임|여행', '모임을 부르는 말: 이름이 이미 여행이나 모임으로 끝나면 두 번 붙이지 않음', tk.call);
  await settled(P);

  /* ══════════ 8. 캘린더 파일 ══════════ */
  const ics = await P.evaluate(() => groupEvents(curTrip()).filter(e => /^(tr-|air-)/.test(e.uid)).map(e => ({ uid: e.uid.split('.')[0], title: e.title, date: e.date, time: e.time, alarm: e.alarm || 0, desc: e.desc })));
  const ev = id => ics.find(e => e.uid === id) || {};
  check(ev('tr-old').title === '가는 편 KE 777' && ev('tr-old').alarm === 3 && ev(tid).alarm === 1 && ev('tr-sub').alarm === 0 && ev('tr-rent').title === '렌터카 소형차 빌리기' && ev('tr-rent-ret').title === '렌터카 소형차 반납' && ev('tr-rent-ret').date === d3 && ev('tr-rent-ret').time === '18:00',
    '캘린더: 비행기는 3시간 전, 기차는 1시간 전 알림, 렌터카 반납은 따로', ics);
  check(!JSON.stringify(ics).includes('PNRSECRET9'), '캘린더 파일에 예약번호는 넣지 않음');
  await P.close();
  await ctx.close();
}
