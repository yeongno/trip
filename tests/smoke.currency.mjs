// 스모크 테스트: 여행의 현지 통화 · 환율 자동으로 받기 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=currency
// 에뮬레이터 계정 펀(Fern, 주인) 한 명 + 초대로 들어온 거스(Gus). 환율 서버(open.er-api.com)는 이 파일의 가짜 응답만 (tests/guard.mjs 가 진짜 요청을 막음).
// 앱은 자동화 브라우저에서 ?fx 가 있을 때만 환율을 받음 → 이 테스트만 ?fx 로 엶
//   새 여행 폼: 현지 통화 기본 달러 · 자동 켜짐 → 저장하면 환율을 한 번 받아 모임 문서에(환율 · 환율시각 · 환율자동)
//   → 비용 폼: 통화 = 원 · 달러, 달러는 센트까지 → 정산이 원으로 바꿔 합침 · 기준 날짜와 출처 → 두 번째 계정도 같은 값(다시 쓰지 않음)
//   → 달러로 적은 비용이 있으면 통화를 못 바꿈(이유 한 줄) → 환율을 직접 넣으면 자동 꺼짐 → 다시 켜면 받은 값
//   → 받기 실패: 예전 값 그대로 + 한 줄 → 달러 비용을 지우면 엔으로 바꿀 수 있고 엔 환율을 새로 받음
//   → 외화 칸이 없는 예전 여행(직접 넣은 환율 · ‘페소’ 비용)은 페소 그대로, 환율을 받지 않고 저장 값도 그대로
//   → 가로 스크롤 · 라이트/다크 캡처(여행 정보의 통화 · 환율, 비용 폼, 정산 화면)
const FX_TIME = 1796860952; // 가짜 응답의 갱신 시각 (초)
const RATES = { USD: 1322.24, JPY: 9.05, EUR: 1500.5, PHP: 23.4 };

/** 환율 서버 가짜 응답 (mode.fail 이면 끊음). 받은 주소는 mode.log */
export async function fakeFxServer(page, mode, servedSet) {
  await page.setRequestInterception(true);
  page.on('request', r => {
    const u = r.url();
    if (!/^https:\/\/open\.er-api\.com\//.test(u)) { r.continue(); return; }
    servedSet.add(r);
    mode.log.push(u);
    if (mode.fail) { r.abort('internetdisconnected'); return; }
    const code = new URL(u).pathname.split('/').pop();
    const krw = RATES[code];
    const body = krw ? { result: 'success', provider: 'https://www.exchangerate-api.com', base_code: code, time_last_update_unix: FX_TIME + (mode.bump || 0), time_next_update_unix: Math.floor(Date.now() / 1000) + 86400, time_eol_unix: 0, rates: { [code]: 1, KRW: krw + (mode.bump ? 1 : 0) } }
      : { result: 'error', 'error-type': 'unsupported-code' };
    r.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
}

export async function currencyFlow(h) {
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
  const clearToasts = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const setVal = (p, sel, v) => p.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const viewText = p => p.$eval('#view', el => el.textContent.replace(/\s+/g, ' ').trim());
  const mode = { fail: false, log: [], bump: 0 };

  const ctx = await browser.createBrowserContext();
  const F = await open(ctx, `${BASE}?emu&fx&as=fern`, 'F');
  await fakeFxServer(F, mode, mapServed);
  await signedIn(F);
  await onHub(F);
  const d0 = ymdOff(30), d2 = ymdOff(33);

  /* ══════════ 1. 새 여행: 현지 통화 기본 달러 · 자동 켜짐 → 저장하면 환율을 한 번 받음 ══════════ */
  await F.evaluate(() => openForm('여행', null, { kind: 'trip' }));
  await sheetReady(F, '.ov.open [data-choice="지역"]');
  await tap(F, '.ov.open [data-choice="지역"] .opt[data-v="해외"]'); // 현지 통화 칸은 해외일 때만
  await sheetReady(F, '.ov.open select[name="외화"]');
  const f0 = await F.evaluate(() => ({ cur: document.querySelector('.ov.open select[name="외화"]').value, auto: document.querySelector('.ov.open [data-sw="환율자동"]').getAttribute('aria-checked'),
    unit: document.querySelector('.ov.open [data-fx-unit]').textContent, src: !!document.querySelector('.ov.open .fx-meta:not([hidden]) a.fx-src[href="https://www.exchangerate-api.com"][rel~="noopener"]'),
    opts: [...document.querySelectorAll('.ov.open select[name="외화"] option')].map(o => o.value) }));
  check(f0.cur === 'USD' && f0.auto === 'true' && f0.unit === '1달러' && f0.src && f0.opts.includes('JPY') && f0.opts.includes('PHP'), '새 여행 폼: 현지 통화 기본 달러 · 환율 자동 켜짐 · 출처 링크 · 통화 목록', f0);
  await F.type('.ov.open input[name="이름"]', '달러 여행');
  await setVal(F, '.ov.open input[name="시작일"]', d0);
  await setVal(F, '.ov.open input[name="종료일"]', d2);
  await tap(F, '.ov.open [data-save]');
  const gid = await F.waitForFunction(() => !S.hub && curTrip() && curTrip().이름 === '달러 여행' && curTrip().id).then(x => x.jsonValue());
  await settled(F);
  // 새 여행 폼에는 멤버 칸이 없음: 내 이름이 저절로 들어간 뒤(fixMe) 여행 정보에서 계정 없는 사람(Gus)을 더함
  await F.waitForFunction(() => members(curTrip()).includes('Fern'), { timeout: 20000 });
  await F.evaluate(() => updateRow('여행', curTrip().id, { 멤버: 'Fern, Gus' }));
  await settled(F);
  const g1 = await until(async () => { const r = await restGet(`groups/${gid}`); const f = r.status === 200 ? fields(r.doc) : null; return f && f.환율 ? f : null; }, '자동 환율 저장');
  check(g1.지역 === '해외' && g1.외화 === 'USD' && g1.환율자동 === true && g1.환율 === 1322.24 && g1.환율시각 === FX_TIME * 1000, 'Firestore: 새 여행은 외화 USD · 환율자동 true, 받은 환율 1322.24 · 제공처 갱신 시각', g1);
  const fx1 = mode.log.slice();
  check(fx1.length === 1 && fx1[0] === 'https://open.er-api.com/v6/latest/USD', '환율 요청은 한 번, 통화 코드만 (다른 정보 없음)', fx1);

  /* ══════════ 2. 비용 폼: 통화 = 원 · 달러, 달러는 센트까지 → 정산이 원으로 바꿔 합침 ══════════ */
  await F.evaluate(() => openForm('비용'));
  await sheetReady(F, '.ov.open input[name="금액"]');
  const opts = await F.$$eval('.ov.open [data-choice="통화"] .opt', bs => bs.map(b => `${b.dataset.v}:${b.textContent.trim()}`));
  check(opts.join('|') === '원:원|USD:달러', '비용 폼: 통화 선택지는 원 · 달러 (모임의 외화)', opts);
  await F.type('.ov.open input[name="항목"]', '저녁');
  await tap(F, '.ov.open [data-choice="통화"] .opt[data-v="USD"]');
  await F.type('.ov.open input[name="금액"]', '12.505');
  const m1 = await F.evaluate(() => ({ v: document.querySelector('.ov.open input[name="금액"]').value, suf: document.querySelector('.ov.open [data-suf="금액"]').textContent, im: document.querySelector('.ov.open input[name="금액"]').inputMode }));
  check(m1.v === '12.50' && m1.suf === '달러' && m1.im === 'decimal', '달러 금액은 소수 둘째 자리까지 (단위 글자 달러 · 소수 키패드)', m1);
  await tap(F, '.ov.open [data-choice="결제자"] .opt[data-v="Fern"]');
  await clearToasts(F);
  await shotsAt(F, 'currency-cost-form', 390, 844);
  await tap(F, '.ov.open [data-save]');
  await settled(F);
  const costs = await until(async () => { const l = (await restList(`groups/${gid}/rows`)).map(d => fields(d)).filter(f => f.tab === '비용'); return l.length ? l : null; }, '비용 저장');
  check(costs[0].통화 === 'USD' && costs[0].금액 === 12.5, 'Firestore: 비용 통화 USD · 금액 12.5', costs[0]);
  await goTab(F, 'money');
  await F.waitForSelector('#view .fx-card');
  const t1 = await viewText(F);
  // 12.5 × 1322.24 = 16,528원 → 둘이 8,264원씩 → Gus → Fern 8,264원
  check(t1.includes('달러는 원으로 바꿔서 계산했어요') && t1.includes('8,264') && t1.includes('1달러 1,322.24원') && t1.includes('기준') && t1.includes('12.50달러') && t1.includes('약 16,528원'),
    '정산: 달러를 원으로 바꿔 합침(8,264원씩) · 쓰인 환율 한 줄과 기준 날짜 · 달러 비용 옆 원화 환산', t1.slice(0, 600));
  check(await F.evaluate(() => !!document.querySelector('#view .fx-card a.fx-src[href="https://www.exchangerate-api.com"][target="_blank"][rel="noopener noreferrer"]')), '정산 화면의 환율 줄 아래 출처 링크(Rates By Exchange Rate API)');
  await clearToasts(F);
  await shotsAt(F, 'currency-settle', 390, 844);
  await noSideScroll(F, '정산 화면 (달러 여행)');

  /* ══════════ 3. 두 번째 계정: 같은 환율을 보고, 이미 같은 값이라 다시 쓰지 않음 ══════════ */
  const invite = await F.evaluate(id => inviteURL(groupById(id)), gid);
  const ctxG = await browser.createBrowserContext();
  const G = await open(ctxG, `${invite}&emu&fx&as=gus`, 'G');
  const gmode = { fail: false, log: [] };
  await fakeFxServer(G, gmode, mapServed);
  await signedIn(G);
  await G.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await goTab(G, 'money');
  await G.waitForSelector('#view .fx-card');
  const before = (await restGet(`groups/${gid}`)).doc.updateTime;
  await sleep(1500);
  const tg = await viewText(G);
  check(tg.includes('1달러 1,322.24원') && tg.includes('8,264') && (await restGet(`groups/${gid}`)).doc.updateTime === before, '두 번째 계정: 같은 환율 · 같은 송금, 모임 문서를 다시 쓰지 않음', { before, log: gmode.log });
  await G.close(); await ctxG.close();

  /* ══════════ 4. 달러로 적은 비용이 있으면 통화를 못 바꿈 ══════════ */
  await F.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(F, '.ov.open select[name="외화"]');
  await F.select('.ov.open select[name="외화"]', 'JPY');
  await sleep(200);
  const blk = await F.evaluate(() => ({ v: document.querySelector('.ov.open select[name="외화"]').value, err: (document.querySelector('.ov.open select[name="외화"]').closest('.field').querySelector('.f-err') || {}).textContent || '' }));
  check(blk.v === 'USD' && blk.err.includes('달러로 적은 금액이 1건') && blk.err.includes('바꿀 수 없어요'), '달러 비용이 있으면 엔으로 못 바꿈: 되돌리고 이유 한 줄', blk);
  await clearToasts(F);
  await shotsAt(F, 'currency-trip-form', 390, 844);
  await noSideScroll(F, '여행 정보 폼 (통화 · 환율)');

  /* ══════════ 5. 환율을 직접 넣으면 자동이 꺼짐 → 다시 켜면 받은 값 ══════════ */
  await F.$eval('.ov.open input[name="환율"]', el => { el.value = ''; });
  await F.type('.ov.open input[name="환율"]', '1300');
  const sw = await F.$eval('.ov.open [data-sw="환율자동"]', el => el.getAttribute('aria-checked'));
  check(sw === 'false', '환율 칸을 고치면 자동 받기 스위치가 꺼짐');
  await tap(F, '.ov.open [data-save]');
  await settled(F);
  const g2 = await until(async () => { const f = fields((await restGet(`groups/${gid}`)).doc); return f.환율 === 1300 ? f : null; }, '직접 넣은 환율');
  check(g2.환율자동 === false && g2.환율시각 === '' && g2.외화 === 'USD', 'Firestore: 직접 넣은 환율 1300 · 환율자동 false · 받은 시각 비움', g2);
  const t2 = await viewText(F);
  check(t2.includes('1달러 1,300원') && t2.includes('직접 넣은 환율') && t2.includes('8,125') && !(await F.$('#view .fx-card a.fx-src')), '정산: 직접 넣은 환율로 다시 계산(8,125원) · 출처 링크 없음', t2.slice(0, 400));
  const nReq = mode.log.length;
  await F.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(F, '.ov.open [data-sw="환율자동"]');
  await tap(F, '.ov.open [data-sw="환율자동"]');
  await tap(F, '.ov.open [data-save]');
  await settled(F);
  const g3 = await until(async () => { const f = fields((await restGet(`groups/${gid}`)).doc); return f.환율 === 1322.24 ? f : null; }, '자동으로 다시 받음');
  check(g3.환율자동 === true && g3.환율시각 === FX_TIME * 1000 && mode.log.length === nReq, '자동을 다시 켜면 이 기기가 기억한 값(제공처의 다음 갱신 전이라 다시 묻지 않음)', { g3, n: mode.log.length - nReq });

  /* ══════════ 6. 받기 실패: 예전 값 그대로 + 한 줄 (값을 지어내지 않음) ══════════ */
  mode.fail = true; F.offline = true; // 일부러 끊은 요청의 콘솔 오류는 세지 않음 (smoke.mjs 의 watch)
  await F.evaluate(() => { localStorage.removeItem('uritrip:v1:fx'); FX_NET.checked.clear(); });
  await F.evaluate(id => updateRow('여행', id, { 환율시각: Date.now() - 13 * 3600e3 }), gid); // 12시간 넘게 지난 값
  await settled(F);
  await until(() => F.evaluate(() => document.querySelector('#view .fx-card').textContent.includes('받지 못해서')), '실패 한 줄');
  const g4 = fields((await restGet(`groups/${gid}`)).doc);
  check(g4.환율 === 1322.24 && mode.log.length > nReq, '받기 실패: 환율은 예전 값 그대로, 정산 화면에 한 줄 (새 환율을 받지 못해서 … 그대로 써요)', g4);
  check((await viewText(F)).includes('8,264'), '받기 실패: 송금도 예전 환율로 그대로');
  mode.fail = false; F.offline = false;

  /* ══════════ 7. 달러 비용을 지우면 엔으로 바꿀 수 있고, 엔 환율을 새로 받음 ══════════ */
  await F.evaluate(() => { const c = rowsOf('비용')[0]; deleteRow('비용', c.id); });
  await settled(F);
  await F.evaluate(() => { localStorage.removeItem('uritrip:v1:fx'); FX_NET.checked.clear(); });
  await F.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(F, '.ov.open select[name="외화"]');
  await F.select('.ov.open select[name="외화"]', 'JPY');
  await sleep(200);
  const j0 = await F.evaluate(() => ({ unit: document.querySelector('.ov.open [data-fx-unit]').textContent, rate: document.querySelector('.ov.open input[name="환율"]').value, err: !!document.querySelector('.ov.open .f-err') }));
  check(j0.unit === '1엔' && j0.rate === '' && !j0.err, '외화 금액이 없으면 엔으로 바꿈: 환율 칸의 단위가 엔, 예전 환율은 비움', j0);
  await tap(F, '.ov.open [data-save]');
  await settled(F);
  const g5 = await until(async () => { const f = fields((await restGet(`groups/${gid}`)).doc); return f.외화 === 'JPY' && f.환율 === 9.05 ? f : null; }, '엔 환율');
  check(g5.환율자동 === true && mode.log[mode.log.length - 1] === 'https://open.er-api.com/v6/latest/JPY', 'Firestore: 외화 JPY · 엔 환율 9.05 를 새로 받음', g5);
  await F.evaluate(() => openForm('비용'));
  await sheetReady(F, '.ov.open input[name="금액"]');
  const jo = await F.$$eval('.ov.open [data-choice="통화"] .opt', bs => bs.map(b => b.textContent.trim()).join('|'));
  check(jo === '원|엔', '엔 여행의 비용 폼: 통화 선택지 원 · 엔', jo);
  await closeSheets(F);

  /* ══════════ 8. 외화 칸이 없는 예전 여행: 페소 그대로, 환율을 받지 않음 ══════════ */
  const oid = await mkGroup(F, { 이름: '예전 세부', kind: 'trip', 시작일: d0, 종료일: d2, 멤버: 'Fern, Gus', 인원: 2, 환율: 24.5 });
  await F.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, oid);
  await openCard(F, oid);
  // 예전 데이터 그대로: 통화 글자 ‘페소’ (앱의 저장 길은 새 행을 코드로 쓰므로 문서를 직접 씀)
  await F.evaluate(id => FB.F.setDoc(rowRef(id, 'cost-old-peso'), { tab: '비용', 항목: '현장 투어', 금액: 1000, 통화: '페소', 결제자: 'Gus', 지불: '완료', 분류: '투어', 날짜: '', 메모: '', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }), oid);
  await F.waitForFunction(() => rowsOf('비용').some(r => r.id === 'cost-old-peso'));
  await settled(F);
  const nOld = mode.log.length;
  await goTab(F, 'money');
  await F.waitForSelector('#view .fx-card');
  const t3 = await viewText(F);
  check(t3.includes('페소는 원으로 바꿔서 계산했어요') && t3.includes('1페소 24.5원') && t3.includes('1,000페소') && t3.includes('12,250'), '예전 여행: 페소 그대로(1,000페소 × 24.5 = 24,500원, 12,250원씩)', t3.slice(0, 500));
  check(t3.includes('2명이 똑같이 나눴어요') && !t3.includes('1명 비율로') && t3.includes('원으로 바꾸면') && !t3.includes('낼 예정 0'), '팀이 없으면 ‘2명이 똑같이’, 외화 묶음은 빈 ‘낼 예정 0페소’ 없이 원으로 바꾼 값만', t3.slice(0, 700));
  // 아직 내지 않은 외화는 ‘낸 돈’ 합계에 넣지 않음 (이 화면에서만)
  const fxl = await F.evaluate(() => { const keep = S.data, d = document.createElement('div'); S.data = { ...keep, 비용: keep.비용.map(r => (r.id === 'cost-old-peso' ? { ...r, 지불: '예정' } : r)) }; d.innerHTML = viewMoney(curTrip()); S.data = keep; const c = d.querySelector('[data-key="fx-list-PHP"]'); return [c.querySelector('.card-h').textContent, c.querySelector('.group-total').textContent.replace(/\s+/g, ' ').trim()]; });
  check(fxl[0] === '페소로 낼 돈1,000페소' && fxl[1] === '원으로 바꾸면약 24,500원', '낼 예정뿐이면 제목이 ‘페소로 낼 돈’과 그 합계, 아래에는 원으로 바꾼 값만', fxl);
  // 환율이 없으면 아래 줄도 없음 · 낸 돈이 섞이면 예전 그대로 · 예전 정산 단위에 묶음 이름이 적힌 여행은 ‘N명이 똑같이’가 아님 (모두 이 화면에서만)
  const alt = await F.evaluate(() => { const keep = S.data, k = S.trip, run = (trip, costs) => { const d = document.createElement('div'); S.data = { ...keep, 여행: keep.여행.map(t => (t.여행 === k ? { ...t, ...trip } : t)), 비용: costs }; try { d.innerHTML = viewMoney(curTrip()); } finally { S.data = keep; } return d; };
    const peso = keep.비용.find(r => r.id === 'cost-old-peso'), due = { ...peso, 지불: '예정' }, t = e => (e ? e.textContent.replace(/\s+/g, ' ').trim() : ''), fx = d => [t(d.querySelector('[data-key="fx-list-PHP"] .card-h')), t(d.querySelector('[data-key="fx-list-PHP"] .group-total'))];
    const wl = d => [t(d.querySelector('[data-key="won-list"] .card-h')), t(d.querySelector('[data-key="won-list"] .group-total'))];
    const won = { ...peso, id: 'q-won', 통화: '원', 금액: 40000 }, sub = (단위, 냄) => t(run({ 멤버: '민아, 세윤, 지호, 영노, 호균', 정산단위: 단위 }, [{ ...won, 결제자: 냄 }]).querySelector('.xf-sum'));
    return { none: fx(run({ 환율: '', 환율자동: false }, [due])), mix: fx(run({}, [peso, { ...due, id: 'q-due', 금액: 500 }])), unit: sub('민아네, 세윤네', '민아네'), person: sub('', '민아'),
      wonDue: wl(run({}, [{ ...won, 지불: '예정' }])), wonMix: wl(run({}, [won, { ...won, id: 'q-won2', 지불: '예정', 금액: 5000 }])), wonFx: wl(run({}, [peso, { ...won, 지불: '예정' }])) }; });
  check(alt.none.join('|') === '페소로 낼 돈1,000페소|' && alt.mix.join('|') === '페소로 낸 돈1,000페소|낼 예정 500페소, 낸 돈 1,000페소약 36,750원', '외화 묶음: 환율이 없으면 원으로 바꾼 줄이 없고, 낸 돈이 있으면 제목과 아래 줄이 그대로', alt);
  check(alt.unit.includes('민아네 1명, 세윤네 1명 비율로 나눴어요') && !alt.unit.includes('똑같이') && alt.person.includes('5명이 똑같이 나눴어요'), '예전 정산 단위에 묶음 이름이 적혀 있으면 ‘2명이 똑같이’라고 하지 않고, 사람마다 한 몫이면 ‘5명이 똑같이’', alt);
  check(alt.wonDue.join('|') === '원으로 낼 돈40,000원|' && alt.wonMix.join('|') === '원으로 낸 돈40,000원|낼 예정5,000원' && alt.wonFx.join('|') === '원으로 낼 돈40,000원|', '원 묶음도 낼 예정뿐이면 제목이 ‘낼 돈’과 그 합계(아래에 되풀이하지 않음), 낸 돈이 있으면 그대로', alt);
  await sleep(800);
  const old = fields((await restGet(`groups/${oid}`)).doc), oldCost = fields((await restGet(`groups/${oid}/rows/cost-old-peso`)).doc);
  check(mode.log.length === nOld && !('외화' in old) && !('환율자동' in old) && oldCost.통화 === '페소', '예전 여행: 직접 넣은 환율이라 받지 않음, 외화 · 자동 칸과 비용의 ‘페소’ 값을 몰래 바꾸지 않음', { old, oldCost });
  await F.evaluate(() => openForm('여행', curTrip().id));
  await sheetReady(F, '.ov.open select[name="외화"]');
  const of = await F.evaluate(() => ({ cur: document.querySelector('.ov.open select[name="외화"]').value, auto: document.querySelector('.ov.open [data-sw="환율자동"]').getAttribute('aria-checked') }));
  check(of.cur === 'PHP' && of.auto === 'false', '예전 여행의 정보 폼: 현지 통화 페소 · 자동 꺼짐 (직접 넣은 환율)', of);
  await closeSheets(F);
  await F.evaluate(() => openForm('비용', 'cost-old-peso'));
  await sheetReady(F, '.ov.open input[name="금액"]');
  const po = await F.evaluate(() => ({ opts: [...document.querySelectorAll('.ov.open [data-choice="통화"] .opt')].map(b => `${b.dataset.v}:${b.getAttribute('aria-pressed')}`).join('|'), suf: document.querySelector('.ov.open [data-suf="금액"]').textContent }));
  check(po.opts === '원:false|PHP:true' && po.suf === '페소', '예전 ‘페소’ 비용의 폼: 페소(PHP)가 골라져 있음', po);
  await closeSheets(F);
  await F.close(); await ctx.close();
  ok('통화 · 환율 흐름 끝');
}
