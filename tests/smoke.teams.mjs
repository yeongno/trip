// 스모크 테스트: 정산 팀 · 비용마다 나누는 방식 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=teams
// 에뮬레이터 세 계정: 티아(Tia, 주인) · 울라(Ula) · 발(Val)
//   팀 만들기(창) → 다른 화면에 바로 · 새 소식 점 → 비용 넷(기본 · 사람끼리 · 팀끼리 · 직접 고르기[폼]) → 세 화면이 같은 송금(발 → Tia·Ula)
//   → 돈을 내지 않은 팀원(울라)이 ‘받았어요’ → 팀 안에서도 나누기 → 팀 이름 바꾸기 → 되돌리기 → 최근 변경 → 팀원 내보내기(팀은 그대로)
// 데모(?demo, 테스트 예시): 예전 정산 단위(세부) → ‘팀으로 바꾸기’(700,517원 그대로) → 2팀 + 1명 · 비용 폼의 직접 고르기 — 화면 캡처
export async function teamsFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, helpText, text, signedIn, hasToast, goTab, closeSheets, onHub, openCard,
    shots, shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep, denied } = h;
  const until = async (fn, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  const doc = async path => { const r = await restGet(path); return r.status === 200 ? fields(r.doc) : null; };
  const raw = async path => { const r = await restGet(path); return r.status === 200 ? r.doc.fields || {} : null; };
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites) && !(FB.meta.trips && FB.meta.trips.hasPendingWrites));
  const flows = p => p.evaluate(() => settlement(curTrip()).flatMap(g => g.transfers.map(t => `${t.from.name}>${t.to.name}:${t.amount}`)).join());
  const ns = s => String(s).replace(/\s+/g, ''); // 글자 비교는 빈칸 없이 (칩·줄이 붙어 있어서)
  /** 화면에 그 송금 카드(보낸 쪽 → 받는 쪽)와 금액이 있는지 */
  const hasFlow = (p, from, to, amt) => p.waitForFunction((f, t, a) => { const el = document.querySelector(`#view [data-key="st-${xferId('원', f, t)}"]`); return !!el && el.querySelector('.big').textContent.includes(a); }, {}, from, to, amt);

  /* ══════════ 준비: 티아가 간단 모임을 만들고 울라 · 발이 초대 링크로 ══════════ */
  const [ctxT, ctxU, ctxV, ctxD] = await Promise.all([1, 2, 3, 4].map(() => browser.createBrowserContext()));
  const T = await open(ctxT, `${BASE}?emu&as=tia`, 'T');
  await signedIn(T);
  await onHub(T);
  const gid = await mkGroup(T, { 이름: '팀 더치페이', kind: 'meetup', 시작일: ymdOff(12), modules: ['notice', 'poll', 'rsvp', 'plan', 'feed', 'money', 'share'] });
  await T.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  const invite = await T.evaluate(id => inviteURL(groupById(id)), gid);
  const U = await open(ctxU, `${invite}&emu&as=ula`, 'U');
  await signedIn(U);
  await U.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  const V = await open(ctxV, `${invite}&emu&as=val`, 'V');
  await signedIn(V);
  await V.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await T.waitForFunction(id => (groupById(id).memberUids || []).length === 3, {}, gid);
  const [tUid, uUid, vUid] = await Promise.all([T, U, V].map(p => p.evaluate(() => myUid())));
  await openCard(T, gid);
  const names = await T.evaluate(() => memberList(curTrip()).map(m => m.name).join());
  check(names === 'Tia,Ula,Val', '준비: 티아(주인) · 울라 · 발이 같은 간단 모임 (멤버 키 = uid, 이름 = 닉네임)', names);

  /* ══════════ 정산 팀 만들기 (창) ══════════ */
  await goTab(T, 'money');
  await T.waitForSelector('#view [data-key="tbar"] [data-action="teams"]');
  check((await text(T, '#view [data-key="tbar"]')).includes('정산 팀 만들기'), '세 명 이상이면 더치페이 화면에 ‘정산 팀 만들기’ 줄');
  await tap(T, '#view [data-key="tbar"] [data-action="teams"]');
  await sheetReady(T, '.ov.open [data-teams] [data-tadd]');
  await tap(T, '.ov.open [data-tadd]');
  await T.waitForSelector(`.ov.open [data-tchip][data-k="${tUid}"]`);
  await tap(T, `.ov.open [data-tchip][data-k="${tUid}"]`);
  await T.waitForSelector(`.ov.open [data-tchip][data-k="${tUid}"][aria-pressed="true"]`);
  await tap(T, `.ov.open [data-tchip][data-k="${uUid}"]`);
  await T.waitForSelector(`.ov.open [data-tchip][data-k="${uUid}"][aria-pressed="true"]`);
  const sheet1 = await T.evaluate(() => ({ name: document.querySelector('.ov.open .tm-name').value, solo: document.querySelector('.ov.open .tm-solo').textContent, prev: (document.querySelector('.ov.open .tm-prev') || {}).textContent || '', modes: [...document.querySelectorAll('.ov.open .tm-mode')].map(b => `${b.dataset.mode}:${b.getAttribute('aria-pressed')}`).join() }));
  check(sheet1.name === 'Tia·Ula' && sheet1.solo.includes('Val') && sheet1.modes === '팀:true,사람:false' && sheet1.prev.includes('주고받을 돈이 없어요'),
    '팀 창: 멤버 칩을 눌러 팀에 넣으면 이름이 저절로(Tia·Ula) · 팀에 없는 사람은 ‘혼자 한 몫’ · 기본은 팀마다 한 몫 · 지금 비용으로 미리 계산', sheet1);
  await noSideScroll(T, '정산 팀 창');
  await tap(T, '.ov.open [data-ok]');
  await T.waitForSelector('#toasts .toast:last-child button');
  check((await text(T, '#toasts')).includes('정산 팀을 저장했어요') && (await text(T, '#toasts .toast button')) === '되돌리기', '저장하면 알림에 ‘되돌리기’');
  const g1 = await until(async () => { const d = await doc(`groups/${gid}`); return d && d.teams && Object.keys(d.teams).length ? d : null; }, '모임 문서 teams');
  const teamId = Object.keys(g1.teams)[0];
  const g1raw = await raw(`groups/${gid}`);
  check(g1.teams[teamId].name === 'Tia·Ula' && JSON.stringify(g1.teams[teamId].members) === JSON.stringify([tUid, uUid]) && g1.teams[teamId].o === 0 && g1.정산방식 === '팀' && g1.teamsBy === tUid && !!g1raw.teamsAt.timestampValue && !!(g1raw.activity && g1raw.activity.mapValue.fields.money),
    'Firestore: 모임 문서 teams.<id> = { name, members:[uid…], o } · 정산방식 · 고친 사람 · 서버 시각 · 새 소식(activity.money)이 한 번의 쓰기로', { teams: g1.teams, 정산방식: g1.정산방식, by: g1.teamsBy });
  await goTab(U, 'money');
  await U.waitForFunction(() => ((document.querySelector('#view [data-key="tbar"]') || {}).textContent || '').includes('Tia·Ula / Val(혼자)'), { timeout: 45000 });
  ok('울라 화면: 새로고침 없이 정산 팀 줄이 ‘Tia·Ula / Val(혼자)’ · 팀마다 한 몫');
  await V.waitForSelector('#tabbar [data-tab="money"] .ndot');
  await goTab(V, 'money');
  await V.waitForFunction(() => !document.querySelector('#tabbar [data-tab="money"] .ndot'));
  ok('새 소식: 발의 탭바 더치페이에 점 → 열면 사라짐');

  /* ══════════ 비용 넷: 기본(팀마다) · 사람끼리 · 팀끼리 · 직접 고르기(폼) ══════════ */
  await T.evaluate(() => {
    createRow('비용', { 항목: 'C1 저녁', 금액: 30000, 통화: '원', 결제자: 'Tia', 지불: '완료', 분류: '식비', 날짜: '', 메모: '', 나누기: '', 대상: '' });
    createRow('비용', { 항목: 'C2 커피', 금액: 9000, 통화: '원', 결제자: 'Val', 지불: '완료', 분류: '카페', 날짜: '', 메모: '', 나누기: '사람', 대상: '' });
    createRow('비용', { 항목: 'C3 택시', 금액: 10000, 통화: '원', 결제자: 'Ula', 지불: '완료', 분류: '교통', 날짜: '', 메모: '', 나누기: '팀', 대상: '' });
  });
  await settled(T);
  // 발: 폼으로 ‘직접 고르기’ (Tia 와 Val 둘만)
  await V.waitForFunction(() => rowsOf('비용').length === 3);
  await tap(V, '#fab');
  await sheetReady(V, '.ov.open form[data-form="edit"] input[name="항목"]');
  await V.$eval('.ov.open input[name="항목"]', el => { el.value = 'C4 간식'; });
  await V.$eval('.ov.open input[name="금액"]', el => { el.value = '4,001'; });
  await tap(V, '.ov.open [data-choice="결제자"] .opt[data-v="Val"]');
  check(await V.$eval('.ov.open .when[data-when="나누기"][data-when-v="직접"]', el => el.hidden), '비용 폼: 나누는 방식이 기본이면 ‘나눌 사람’ 칸은 숨김');
  await tap(V, '.ov.open [data-choice="나누기"] .opt[data-v="직접"]');
  await V.waitForSelector('.ov.open .when[data-when="나누기"][data-when-v="직접"]:not([hidden])');
  check(await V.$eval('.ov.open .when[data-when="나누기"][data-when-v=""]', el => el.hidden), '직접 고르기를 누르면 ‘나눌 사람’이 열리고, 기본일 때만 쓰는 ‘참석한 사람끼리’ 칸은 숨김');
  await tap(V, '.ov.open [data-save]'); // 아무도 안 고르고 저장 → 막힘
  await V.waitForSelector('.ov.open .field.pk.invalid .f-err');
  ok('직접 고르기인데 아무도 안 고르면 저장 대신 ‘나눌 팀이나 사람을 하나 이상 골라 주세요’');
  await tap(V, `.ov.open .pick[data-ref="t:${teamId}"]`);
  await V.waitForFunction(u => document.querySelector(`.ov.open .pick[data-ref="${u}"]`).classList.contains('via'), {}, tUid);
  await tap(V, `.ov.open .pick[data-ref="${tUid}"]`); // 팀으로 고른 걸 풀고 Tia 를 빼면 → Ula 만 남음
  const pk1 = await V.evaluate(() => ({ v: document.querySelector('.ov.open input[name="대상"]').value, sum: document.querySelector('.ov.open [data-pk-sum]').textContent }));
  check(pk1.v === uUid && pk1.sum.includes('1몫') && pk1.sum.includes('Ula'), '팀을 고르면 팀원은 ‘팀으로’ 눌린 모양 · 그중 한 사람을 누르면 팀을 풀고 나머지 사람만', pk1);
  await tap(V, `.ov.open .pick[data-ref="${uUid}"]`);
  await tap(V, `.ov.open .pick[data-ref="${tUid}"]`);
  await tap(V, `.ov.open .pick[data-ref="${vUid}"]`);
  const pk2 = await V.evaluate(() => document.querySelector('.ov.open [data-pk-sum]').textContent);
  check(pk2.includes('2몫') && pk2.includes('Tia') && pk2.includes('Val'), '직접 고르기: Tia · Val 두 사람 (2몫)', pk2);
  await noSideScroll(V, '비용 폼(직접 고르기)');
  await tap(V, '.ov.open [data-save]');
  const c4 = await until(async () => (await V.evaluate(() => S.data.비용.find(r => r.항목 === 'C4 간식') || null)), 'C4 저장');
  check(c4.나누기 === '직접' && JSON.stringify(c4.대상.slice().sort()) === JSON.stringify([tUid, vUid].sort()) && c4.금액 === 4001, '비용 행: 나누기 = 직접 · 대상 = 멤버 키(uid)', c4);
  await settled(V);
  // 계산: Tia·Ula 낸 돈 40,000 · 몫 15,000 + 6,000 + 5,000 + 2,000 = 28,000 → +12,000 / Val 낸 돈 13,001 · 몫 15,000 + 3,000 + 5,000 + 2,001 → −12,000
  const want = 'Val>Tia·Ula:12000';
  for (const [p, n] of [[T, '티아'], [U, '울라'], [V, '발']]) {
    await p.waitForFunction(w => settlement(curTrip()).flatMap(g => g.transfers.map(t => `${t.from.name}>${t.to.name}:${t.amount}`)).join() === w && rowsOf('비용').length === 4, {}, want);
    await goTab(p, 'money');
    await hasFlow(p, 'Val', 'Tia·Ula', '12,000');
    ok(`${n} 화면: Val → Tia·Ula 12,000원 (세 화면이 같은 송금)`);
  }
  const tags = await T.$$eval('#view [data-key^="ct-"] .split-tag', els => els.map(e => e.textContent.trim()));
  check(['모두 2몫', '사람끼리 3명', '팀끼리 2몫', '고른 2몫: Tia, Val'].every(s => tags.includes(s)), '낸 돈 목록의 꼬리표: 기본(모두 2몫) · 사람끼리 3명 · 팀끼리 2몫 · 고른 2몫(Tia, Val)', tags);
  const sub = await text(T, '#view .settle .sub');
  check(sub.includes('2몫(팀 1, 혼자 1명)으로 똑같이 나눴어요') && sub.includes('1건은 팀끼리') && sub.includes('1건은 사람끼리') && sub.includes('1건은 고른 사람끼리'), '결과 문구: 팀마다 한 몫 + 비용마다 다르게 나눈 건수', sub);

  /* ══════════ 송금 표시: 돈을 내지 않은 팀원(울라)도 팀으로 ‘받았어요’ ══════════ */
  const uBtns = await U.$$eval('#view .settle .xf-b', els => els.map(e => `${e.dataset.to}:${e.dataset.st}:${e.dataset.tteam}`));
  const vBtns = await V.$$eval('#view .settle .xf-b', els => els.map(e => `${e.dataset.from}:${e.dataset.st}`));
  check(uBtns.join() === `Tia·Ula:받음:${teamId}` && vBtns.join() === 'Val:보냄', '울라(팀원) 화면엔 ‘받았어요’, 발 화면엔 ‘보냈어요’', { uBtns, vBtns });
  await tap(U, '#view .settle .xf-b[data-st="받음"]');
  const xid = await U.evaluate(() => xferId('원', 'Val', 'Tia·Ula'));
  const xr = await until(() => doc(`groups/${gid}/rows/${xid}`), '송금 표시 행');
  check(xr.보낸쪽 === 'Val' && xr.받는쪽 === 'Tia·Ula' && xr.받는팀 === teamId && !('보낸팀' in xr) && xr.표시 === '받음' && xr.금액 === 12000 && xr.수정자 === uUid,
    'Firestore: 팀 송금 표시 행에 받는 팀 id (규칙이 울라가 그 팀원인지 확인)', xr);
  await T.waitForSelector('#view [data-key="st-done"]');
  ok('티아 화면: 울라가 팀으로 받았다고 표시 → ‘정산 완료’');
  // 팀이 아닌 쪽 이름으로 몰래 쓰기는 규칙이 거절 (발이 남의 팀 id 로 Tia·Ula 의 ‘보냄’을 쓰려 함)
  const vDenied = await denied(V, async (t) => { try { await FB.F.setDoc(rowRef(S.trip, 'xfer-fake'), { tab: '송금', 보낸쪽: 'Tia·Ula', 받는쪽: 'Nobody', 보낸팀: t, 금액: 1, 통화: '원', 표시: '보냄', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }); return 'ok'; } catch (e) { return e.code; } }, teamId);
  check(vDenied === 'permission-denied', '팀원이 아닌 발이 그 팀 id 로 표시하려 하면 규칙이 거절', vDenied);

  /* ══════════ 팀 안에서도 나누기 (보기만) ══════════ */
  await tap(T, '#view [data-action="team-inside"]');
  await T.waitForSelector(`#view .tin[data-key="tin-t:${teamId}"]`);
  const tin = await text(T, `#view .tin[data-key="tin-t:${teamId}"]`);
  // Tia: 몫 7,500+3,000+2,500+2,000 = 15,000 · 낸 돈 30,000 / Ula: 몫 7,500+3,000+2,500 = 13,000 · 낸 돈 10,000
  check(ns(tin).includes(ns('Tia 몫 15,000원 낸 돈 30,000원')) && ns(tin).includes(ns('Ula 몫 13,000원 낸 돈 10,000원')) && ns(tin).includes(ns('Tia가 팀이 받을 12,000원을 받아요')) && ns(tin).includes(ns('Ula Tia 3,000원')),
    '팀 안에서도 나누기: 팀원마다 몫 · 낸 돈 · 팀 안에서 맞출 돈(Ula → Tia 3,000) · 팀이 받을 돈은 누가', tin);
  check((await text(T, '#view .tin-bar')).includes('보기만 해요') && !(await T.$$eval('#view .tin .xf-b', e => e.length)), '팀 안의 돈에는 ‘보냈어요’ 버튼이 없음 (보기만이라는 안내)');
  await noSideScroll(T, '정산(팀 · 팀 안에서도 나누기)');

  /* ══════════ 팀 이름 바꾸기 → 송금 표시가 풀림 → 되돌리기 → 다시 보임 ══════════ */
  await tap(T, '#view [data-key="tbar"] [data-action="teams"]');
  await sheetReady(T, '.ov.open .tm-name');
  await T.$eval('.ov.open .tm-name', el => { el.value = '우리 둘'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(300);
  await tap(T, '.ov.open [data-ok]');
  await hasFlow(T, 'Val', '우리 둘', '12,000');
  await T.waitForFunction(() => !document.querySelector('#view [data-key="st-done"]'));
  ok('팀 이름을 바꾸면 송금의 받는 쪽이 바뀌어서 완료 표시가 풀림 (보낸 쪽·받는 쪽이 달라지면 새로 표시)');
  await until(async () => { const d = await doc(`groups/${gid}`); return d.teams[teamId].name === '우리 둘'; }, '팀 이름 바꾸기가 서버에');
  await tap(T, '#toasts .toast:last-child button');
  await until(async () => { const d = await doc(`groups/${gid}`); return d.teams[teamId].name === 'Tia·Ula'; }, '되돌리기 → 팀 이름');
  await T.waitForSelector('#view [data-key="st-done"]');
  await U.waitForFunction(() => (document.querySelector('#view [data-key="tbar"]') || {}).textContent.includes('Tia·Ula'));
  ok('되돌리기: 팀 이름이 예전대로(같은 저장 길) → 같은 송금이라 완료 표시가 다시 보이고 울라 화면도 그대로');

  /* ══════════ 최근 변경: 정산 팀을 고친 사람 ══════════ */
  await closeSheets(U);
  await tap(U, '[data-action="settings"]');
  await sheetReady(U, '.ov.open [data-act="teams"]');
  check((await text(U, '.ov.open [data-act="teams"]')).includes('Tia·Ula, Val (팀마다 한 몫)'), '모임 설정에 ‘정산 팀’ 줄 (팀 요약)');
  await tap(U, '.ov.open [data-act="history"]');
  await sheetReady(U, '.ov.open [data-hist]');
  await U.waitForFunction(() => document.querySelector('.ov.open [data-hist]').textContent.includes('정산 팀 고침'));
  check((await text(U, '.ov.open .hist-row[data-sheet="정산팀"]')).includes('Tia 정산 팀 고침'), '최근 변경: ‘Tia · 정산 팀 고침’ (모임 문서의 고친 사람 · 시각)');
  await closeSheets(U);

  /* ══════════ 비용의 나누는 방식 고치기 → 되돌리기 ══════════ */
  const c1id = await T.evaluate(() => S.data.비용.find(r => r.항목 === 'C1 저녁').id);
  await tap(T, `#view [data-key="ct-${c1id}"]`);
  await sheetReady(T, '.ov.open [data-choice="나누기"]');
  await tap(T, '.ov.open [data-choice="나누기"] .opt[data-v="사람"]');
  await tap(T, '.ov.open [data-save]');
  await T.waitForSelector('#toasts .toast:last-child button');
  await U.waitForFunction(() => settlement(curTrip())[0].transfers.map(t => `${t.from.name}>${t.to.name}:${t.amount}`).join() === 'Val>Tia·Ula:7000');
  await tap(T, '#toasts .toast:last-child button');
  await U.waitForFunction(() => settlement(curTrip())[0].transfers.map(t => `${t.from.name}>${t.to.name}:${t.amount}`).join() === 'Val>Tia·Ula:12000');
  ok('비용의 나누는 방식 고치기(기본 → 사람끼리: 7,000원) → 되돌리기 → 울라 화면도 다시 12,000원');

  /* ══════════ 팀원을 내보내도 팀은 그대로(남은 사람만) ══════════ */
  await T.evaluate((id, who) => removeMember(id, who), gid, uUid);
  await T.waitForFunction(() => { const tm = teamUnits(curTrip()); return tm && tm.units[0].name === 'Tia·Ula' && tm.units[0].members.length === 1; });
  const afterKick = await flows(T);
  check(afterKick === 'Val>Tia·Ula:8500', '울라를 내보내면: 팀은 남고(Tia 혼자) 울라가 낸 돈은 빠짐 → Val → Tia·Ula 8,500원', afterKick);
  await hasFlow(T, 'Val', 'Tia·Ula', '8,500');
  ok('화면도 오류 없이 다시 계산');

  for (const p of [T, U, V]) await p.close();
  for (const c of [ctxT, ctxU, ctxV]) await c.close();

  /* ══════════ 데모(테스트 예시): 예전 정산 단위 → 팀으로 바꾸기 · 2팀 + 1명 · 비용 폼 (화면 캡처) ══════════ */
  const D = await open(ctxD, `${BASE}?demo&today=2027-01-10`, 'D');
  await D.waitForFunction(() => S.landed && MODE === 'demo');
  await D.evaluate(() => { saveLS('me', '민아'); });
  await openCard(D, '세부');
  await goTab(D, 'money');
  await D.waitForSelector('#view [data-action="teams-convert"]');
  const offer = await text(D, '#view [data-key="tbar"]');
  check(offer.includes('정산 단위를 팀으로 바꿀 수 있어요') && offer.includes('민아 측 2명 / 세윤 측 2명') && (await flows(D)) === '세윤>민아:700517',
    '예전 정산 단위(민아:2, 세윤:2)만 있는 여행: 계산은 그대로(세윤 측 → 민아 측 700,517원) · ‘팀으로 바꾸기’ 제안', offer);
  await noSideScroll(D, '정산(팀으로 바꾸기 제안)');
  await D.evaluate(() => document.querySelector('#view [data-key="tbar"]').scrollIntoView({ block: 'center' }));
  await shots(D, 'teams-offer');
  await tap(D, '#view [data-action="teams-convert"]');
  await sheetReady(D, '.ov.open [data-teams] .tm-card');
  const why = await text(D, '.ov.open [data-key="tm-why"]');
  check(why.includes('민아 측 2명 중 멤버 이름과 맞는 사람이 1명이에요') && await D.evaluate(() => [...document.querySelectorAll('.ov.open .tm-name')].map(i => i.value).join()) === '민아 측,세윤 측',
    '이름·인원이 멤버와 안 맞으면 팀 창을 채워서 엶 (민아 측 · 세윤 측, 이유 안내) — 예전 글자는 지우지 않음', why);
  for (const n of ['호균', '영노']) {
    await D.$eval('.ov.open [data-maddf] input', (el, v) => { el.value = v; }, n);
    await tap(D, '.ov.open [data-maddf] button[type="submit"]');
    await D.waitForFunction(v => [...document.querySelectorAll('.ov.open .tm-card')][0].textContent.includes(v), {}, n);
  }
  const cards = await D.$$eval('.ov.open .tm-card', els => els.map(e => e.dataset.key.slice(3)));
  await tap(D, `.ov.open [data-tchip="${cards[0]}"][data-k="호균"]`);
  await tap(D, `.ov.open [data-tchip="${cards[1]}"][data-k="영노"]`);
  await D.$$eval('.ov.open .tm-name', els => els.forEach(el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }));
  await sleep(350);
  const names2 = await D.$$eval('.ov.open .tm-name', els => els.map(e => e.value || e.placeholder).join());
  check(names2 === '민아·호균,세윤·영노', '멤버 이름을 더하고 팀에 넣음 · 이름을 비우면 ‘민아·호균’처럼 저절로', names2);
  await tap(D, '.ov.open [data-ok]');
  await D.waitForFunction(() => !!teamUnits(curTrip()));
  const conv = await flows(D);
  const convRow = await D.evaluate(() => ({ 정산단위: curTrip().정산단위, 멤버: curTrip().멤버, mode: curTrip().정산방식 }));
  check(conv === '세윤·영노>민아·호균:700517' && convRow.정산단위 === '민아:2, 세윤:2' && convRow.멤버 === '민아, 세윤, 호균, 영노',
    '팀으로 바꾼 뒤에도 세윤·영노 → 민아·호균 700,517원 그대로 · 예전 정산 단위 글자는 남아 있음 · 멤버 칸에 새 이름', { conv, convRow });
  // 2팀 + 1명: 지호를 더하면 혼자 한 몫
  await tap(D, '#view [data-key="tbar"] [data-action="teams"]');
  await sheetReady(D, '.ov.open [data-maddf] input');
  await D.$eval('.ov.open [data-maddf] input', el => { el.value = '지호'; });
  await tap(D, '.ov.open [data-maddf] button[type="submit"]');
  await D.waitForFunction(() => document.querySelector('.ov.open .tm-solo').textContent.includes('지호'));
  const s3 = await D.evaluate(() => document.querySelector('.ov.open [data-teams]').textContent);
  check(ns(s3).includes(ns('혼자 한 몫 지호')) && ns(s3).includes(ns('팀 2개 + 혼자 1명 → 3분의 1씩')) && ns(s3).includes(ns('지금 비용으로 계산하면')), '정산 팀 창: 2팀 + 1명 (3분의 1씩) · 미리 계산', s3.slice(0, 400));
  await noSideScroll(D, '정산 팀 창(2팀 + 1명)');
  await shots(D, 'teams-sheet');
  await shotsAt(D, 'teams-sheet', 360, 640);
  await tap(D, '.ov.open [data-ok]');
  await D.waitForFunction(() => teamUnits(curTrip()).units.length === 3);
  await closeSheets(D);
  const three = await flows(D);
  check(three.split(',').length === 2 && three.split(',').every(x => x.startsWith('지호>')) && three.includes('>민아·호균:') && three.includes('>세윤·영노:'), '3몫으로 다시 계산: 지호 → 민아·호균 · 지호 → 세윤·영노 (두 팀 모두 낸 돈이 몫보다 많음)', three);
  await D.evaluate(() => window.scrollTo(0, 0));
  await shots(D, 'teams-settle');
  await tap(D, '#view [data-action="team-inside"]');
  await D.waitForSelector('#view .tin');
  await D.evaluate(() => { const el = document.querySelector('#view .tin-bar'); window.scrollBy(0, el.getBoundingClientRect().top - document.querySelector('#top').offsetHeight - 12); });
  await sleep(200);
  await shots(D, 'teams-inside');
  await noSideScroll(D, '정산(팀 · 데모)');
  // 비용 폼: 직접 고르기 (팀 하나 + 사람 하나)
  await tap(D, '#fab');
  await sheetReady(D, '.ov.open [data-choice="나누기"]');
  await tap(D, '.ov.open [data-choice="나누기"] .opt[data-v="직접"]');
  const firstTeam = await D.evaluate(() => teamUnits(curTrip()).units[0].team);
  await tap(D, `.ov.open .pick[data-ref="t:${firstTeam}"]`);
  await tap(D, '.ov.open .pick[data-ref="지호"]');
  await D.evaluate(() => document.querySelector('.ov.open [data-choice="나누기"]').closest('.field').scrollIntoView({ block: 'start' }));
  await sleep(250);
  const formTxt = await D.evaluate(() => document.querySelector('.ov.open [data-pk-sum]').textContent);
  check(formTxt.includes('2몫으로 나눠요: 민아·호균, 지호'), '비용 폼(데모 여행): 팀 칩 + 사람 칩, 고른 몫 요약', formTxt);
  await noSideScroll(D, '비용 폼(직접 고르기 · 여행)');
  await shots(D, 'teams-form');
  await phoneShotForm(D);
  await closeSheets(D);
  // 팀을 모두 지우면 예전 정산 단위로 (700,517원)
  await tap(D, '#view [data-key="tbar"] [data-action="teams"]');
  await sheetReady(D, '.ov.open .tm-del');
  while (await D.$('.ov.open .tm-del')) { await tap(D, '.ov.open .tm-del'); await sleep(120); }
  await tap(D, '.ov.open [data-ok]');
  await D.waitForFunction(() => !teamUnits(curTrip()));
  await D.evaluate(() => { const c = curTrip(); return updateRow('여행', c.id, { 멤버: '민아, 세윤' }); });
  await D.waitForFunction(() => settlement(curTrip())[0].transfers.map(t => `${t.from.name}>${t.to.name}:${t.amount}`).join() === '세윤>민아:700517');
  ok('팀을 모두 지우고 멤버를 되돌리면 예전 정산 단위 그대로: 세윤 측 → 민아 측 700,517원');
  await D.close();
  await ctxD.close();

  /** 360×640 에서 비용 폼의 나누는 방식이 보이게 찍기 */
  async function phoneShotForm(p) {
    await p.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await sleep(200);
    await p.evaluate(() => document.querySelector('.ov.open [data-choice="나누기"]').closest('.field').scrollIntoView({ block: 'start' }));
    await sleep(200);
    await shotsAt(p, 'teams-form', 360, 640);
  }
}
