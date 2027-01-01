// 스모크 테스트 2단계: 모임 기능 (공지 · 투표 · 참석 · 공유함 · 회비) · 행사 템플릿 · 내 모임 카드의 다음 일정
// tests/smoke.mjs 가 부름 (같은 브라우저 · 같은 도우미). 두 계정(우마 = 주인, 빅 = 멤버)이 동시에 누르는 것까지 본다.
export async function groupModules(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, helpText, text, signedIn, synced, hasToast, viewHas, goTab, closeSheets, onHub, toHub, openCard,
    shots, shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, denied, SHOTS, join, showCard } = h;
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites));
  const both = (fn) => Promise.all([fn(U), fn(V)]);
  /** 홈 맨 위에서 전체 길이로 한 장 (라이트/다크) */
  async function fullShots(page, name) {
    // 전체 길이 캡처에서는 화면에 붙은 탭바·추가 버튼이 가운데에 찍혀서 잠깐 숨김
    await page.evaluate(() => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); window.scrollTo(0, 0); const st = document.createElement('style'); st.id = 'shot-full'; st.textContent = '#tabbar,#fab{visibility:hidden}'; document.head.appendChild(st); });
    for (const scheme of ['light', 'dark']) {
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await sleep(400);
      await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`), fullPage: true });
    }
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.evaluate(() => { const st = document.getElementById('shot-full'); if (st) st.remove(); });
  }

  const ctxU = await browser.createBrowserContext(), ctxV = await browser.createBrowserContext();
  const U = await open(ctxU, `${BASE}?emu&as=uma`, 'U');
  await signedIn(U);
  await onHub(U);

  /* ── 템플릿 고르기: 카드 넷 → 행사 ── */
  await tap(U, '#view [data-action="new-group"]');
  await sheetReady(U, '.ov.open .tpl[data-kind="event"]');
  const cards = await U.$$eval('.ov.open .tpl', els => els.map(e => ({ k: e.dataset.kind, art: (e.querySelector('.art img.cover') || { getAttribute: () => '' }).getAttribute('src') })));
  check(cards.map(c => c.k).join() === 'trip,meetup,event,daily' && cards.map(c => c.art).join() === 'img/cover-trip.webp,img/cover-meetup.webp,img/cover-event.webp,img/cover-daily.webp', '새 모임: 템플릿 카드 넷(여행 · 간단 모임 · 행사 · 일상), 카드마다 그 종류의 커버 그림', cards);
  await noSideScroll(U, '템플릿 고르기(카드 넷)');
  await shots(U, 'picker3');
  await shotsAt(U, 'picker3', 360, 640);
  await tap(U, '.ov.open .tpl[data-kind="event"]');
  await sheetReady(U, '.ov.open form[data-form="edit"] input[name="이름"]');
  const evForm = await U.evaluate(() => ({ title: document.querySelector('.ov.open .sheet-h h3').textContent, names: [...document.querySelectorAll('.ov.open form [name]')].map(e => e.name) }));
  check(evForm.title === '새 행사' && evForm.names.join() === '이름,시작일,종료일,메모', '행사 폼: 제목 ‘새 행사’ · 이름 · 날짜 · 끝나는 날(선택) · 메모', evForm);
  await U.type('.ov.open input[name="이름"]', '스모크 생일 파티');
  await U.evaluate(d => { const el = document.querySelector('.ov.open input[name="시작일"]'); el.value = d; el.dispatchEvent(new Event('input', { bubbles: true })); }, ymdOff(20));
  await tap(U, '.ov.open [data-save]');
  await U.waitForFunction(() => curTrip() && curTrip().이름 === '스모크 생일 파티' && !FB.fresh.size && FB.loaded.has(S.trip));
  const gEvent = await U.evaluate(() => S.trip);
  const evDoc = fields((await restGet(`groups/${gEvent}`)).doc);
  check(evDoc.kind === 'event' && evDoc.modules.join() === 'notice,rsvp,plan,feed,money,prep' && evDoc.종료일 === evDoc.시작일, 'Firestore: 행사는 kind=event · 기능(공지·참석·일정·피드·더치페이·역할 분담) · 끝나는 날이 없으면 하루', evDoc);
  await U.evaluate(() => {
    createRow('준비', { 할일: '케이크 주문', 담당: getMe(), 상태: '미완', 기한: '', 메모: '', 그룹: '' });
    createRow('준비', { 할일: '풍선 사기', 담당: getMe(), 상태: '미완', 기한: '', 메모: '', 그룹: '' });
    createRow('준비', { 할일: '장소 정리', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '' });
  });
  await settled(U);
  const evTabs = await U.$$eval('#tabbar .tab', els => els.map(e => e.textContent.trim()).join('|'));
  const evHome = await text(U, '#view');
  check(evTabs.startsWith('홈|일정|역할 분담') && evTabs.includes('더보기') && ['행사까지', 'D-20', '다음 일정', '참석', '미정', '불참', '역할 분담', 'Uma', '2개 남음', '담당 미정', '1개 남음', '더치페이'].every(s => evHome.includes(s)),
    '행사 홈: D-day · 다음 일정(행사 날)과 참석 버튼 · 담당별 남은 일(역할 분담) · 더치페이', { evTabs, evHome: evHome.slice(0, 300) });
  await noSideScroll(U, '행사 홈', false);
  await shots(U, 'event-home');

  /* ── 간단 모임 만들기 → 빅 초대 ── */
  await toHub(U);
  await tap(U, '#view [data-action="new-group"]');
  await sheetReady(U, '.ov.open .tpl[data-kind="meetup"]');
  await tap(U, '.ov.open .tpl[data-kind="meetup"]');
  await sheetReady(U, '.ov.open form[data-form="edit"] input[name="이름"]');
  await U.type('.ov.open input[name="이름"]', '스모크 정기 모임');
  await tap(U, '.ov.open [data-save]');
  await U.waitForFunction(() => curTrip() && curTrip().이름 === '스모크 정기 모임' && !FB.fresh.size && FB.loaded.has(S.trip));
  const gM = await U.evaluate(() => S.trip);
  const invite = await U.evaluate(() => inviteURL(curTrip()));
  check(/&k=m$/.test(invite), '간단 모임 초대 링크', invite);
  const V = await open(ctxV, `${invite}&emu&as=vic`, 'V');
  await signedIn(V);
  await V.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gM);
  await U.waitForFunction(() => (curTrip().memberUids || []).length === 2 && members(curTrip()).includes('Vic'));
  const uUid = await U.evaluate(() => myUid()), vUid = await V.evaluate(() => myUid());
  ok('빅이 초대 링크로 들어옴 (우마 = 주인, 빅 = 멤버)');

  /* ══════════ 공지 ══════════ */
  await goTab(U, 'notice');
  check(await U.evaluate(() => !document.querySelector('#fab').hidden && document.querySelector('#fab-label').textContent === '공지 쓰기'), '주인: 공지 탭에 ‘공지 쓰기’ 버튼');
  await tap(U, '#fab');
  await sheetReady(U, '.ov.open form[data-form="edit"] input[name="제목"]');
  await U.type('.ov.open input[name="제목"]', '이번 달 모임 안내');
  await U.type('.ov.open textarea[name="본문"]', '역 앞에서 만나요.\n늦으면 참석에 한마디 남겨 주세요.');
  await U.$eval('.ov.open [data-choice="고정"] [data-v="예"]', b => b.click());
  await noSideScroll(U, '공지 쓰기');
  await tap(U, '.ov.open [data-save]');
  await U.waitForFunction(() => S.data.공지.some(n => n.제목 === '이번 달 모임 안내'));
  await settled(U);
  const noteId = await U.evaluate(() => S.data.공지.find(n => n.제목 === '이번 달 모임 안내').id);
  // 빅: 홈에 고정 공지(안 읽음 점), 공지 탭에는 쓰기 버튼 없음
  await V.waitForFunction(id => S.data.공지.some(n => n.id === id), {}, noteId);
  await V.waitForSelector(`#view [data-key="hn-${noteId}"].new`);
  check((await text(V, '#view [data-key="h-notice"]')).includes('읽음 1/2'), '빅의 홈: 고정 공지가 맨 위에 · 안 읽음 표시 · 읽음 1/2 (쓴 사람은 읽은 것으로)');
  await goTab(V, 'notice');
  check(await V.evaluate(() => document.querySelector('#fab').hidden) && (await helpText(V, '#view [data-help="notice"]')).includes('공지는 주인과 관리자만'), '멤버: 공지 쓰기 버튼 없음 · ‘주인·관리자만’ 안내(공지 도움말)');
  // 공지 탭을 보면 읽음 → 우마 화면에 2/2, Firestore 의 읽음 맵에 빅의 키(서버 시각)
  await U.waitForFunction(id => { const n = S.data.공지.find(x => x.id === id); return n && Object.keys(n.읽음 || {}).length === 1; }, { timeout: 15000 }, noteId);
  const readDoc = fields((await restGet(`groups/${gM}/rows/${noteId}`)).doc);
  check(Object.keys(readDoc.읽음 || {}).join() === vUid && /\d{4}-\d{2}-\d{2}T/.test(String(readDoc.읽음[vUid])), 'Firestore: 공지의 읽음 = { 빅 uid: 서버 시각 } (자기 키만)', readDoc.읽음);
  await goTab(U, 'home');
  await U.waitForFunction(() => document.querySelector('#view [data-key="h-notice"]').textContent.includes('읽음 2/2'));
  ok('우마의 홈: 공지 읽음 2/2 (새로고침 없이)');
  // 읽은 사람 목록 (공지 열기)
  await tap(U, `#view [data-action="notice"][data-id="${noteId}"]`);
  await sheetReady(U, '.ov.open .who-list');
  const nSheet = await text(U, '.ov.open .sheet');
  check(nSheet.includes('읽음 2/2') && nSheet.includes('Vic') && nSheet.includes('Uma') && nSheet.includes('쓴 사람') && nSheet.includes('고정 풀기'), '공지 열기: 읽은 사람 목록(빅 · 쓴 사람 우마) · 주인은 고정 풀기·고치기·삭제', nSheet.slice(0, 200));
  await noSideScroll(U, '공지 읽음 목록');
  await shots(U, 'notice-reads');
  // 고치기 → 빅 화면에 바로
  await tap(U, '.ov.open [data-n="edit"]');
  await sheetReady(U, '.ov.open form[data-form="edit"] input[name="제목"]');
  await U.$eval('.ov.open input[name="제목"]', el => { el.value = '이번 달 모임 안내 (수정)'; });
  await tap(U, '.ov.open [data-save]');
  await V.waitForFunction(() => S.data.공지.some(n => n.제목 === '이번 달 모임 안내 (수정)' && n.수정시각));
  ok('공지 고치기 → 빅 화면에도 바로 (수정됨)');
  // 멤버가 직접 쓰기·고치기 → 거절 (규칙)
  const vDenied = await denied(V, async (id) => {
    const out = [];
    for (const job of [
      () => FB.F.setDoc(rowRef(S.trip, 'note-hack'), { tab: '공지', uid: myUid(), 제목: '멤버 공지', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }),
      () => FB.F.updateDoc(rowRef(S.trip, id), { 제목: '멤버가 고침', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }),
      () => FB.F.updateDoc(rowRef(S.trip, id), new FB.F.FieldPath('읽음', curTrip().owner), FB.F.serverTimestamp()),
      () => FB.F.deleteDoc(rowRef(S.trip, id)),
    ]) { try { await job(); out.push('ok'); } catch (e) { out.push(e.code); } }
    return out;
  }, noteId);
  check(vDenied.every(c => c === 'permission-denied'), '멤버: 공지 만들기 · 고치기 · 남의 읽음 표시 · 지우기 → 모두 permission-denied', vDenied);
  // 동시에 읽기: 새 공지에 두 사람이 같은 순간 자기 키를 씀 → 둘 다 남음
  await U.evaluate(() => createRow('공지', { 제목: '동시 읽기 확인', 본문: '', 고정: '', 작성자: getMe(), 작성시각: isoLocal(), uid: myUid() }));
  await settled(U);
  const n2 = await U.evaluate(() => S.data.공지.find(n => n.제목 === '동시 읽기 확인').id);
  await V.waitForFunction(id => S.data.공지.some(n => n.id === id), {}, n2);
  await both(p => p.evaluate(id => setMyKeys('공지', [id], '읽음', true, '읽음'), n2));
  await both(settled);
  await sleep(600);
  const n2Doc = fields((await restGet(`groups/${gM}/rows/${n2}`)).doc);
  check([uUid, vUid].every(k => k in (n2Doc.읽음 || {})), '두 사람이 동시에 읽음 표시 → 둘 다 남음 (서로 안 지움)', n2Doc.읽음);
  await closeSheets(U);
  await U.evaluate(id => deleteRow('공지', id), n2);

  /* ══════════ 투표: 날짜 투표 · 동시에 투표 · 가장 많이 되는 날 ══════════ */
  await goTab(U, 'home'); await goTab(V, 'home');
  await tap(U, '#view [data-key="h-polls"] [data-action="new-poll"][data-kind="날짜"]');
  await sheetReady(U, '.ov.open form[data-form="poll"] input[name="q"]');
  const D1 = ymdOff(5), D2 = ymdOff(12), D3 = ymdOff(19);
  await U.type('.ov.open input[name="q"]', '다음 모임 언제 할까요?');
  await U.evaluate((a, b) => { const ds = document.querySelectorAll('.ov.open input[name="od"]'); ds[0].value = a; ds[1].value = b; }, D1, D2);
  await tap(U, '.ov.open [data-opt-add]');
  await U.evaluate(c => { const ds = document.querySelectorAll('.ov.open input[name="od"]'), ts = document.querySelectorAll('.ov.open input[name="ot"]'); ds[2].value = c; ts[2].value = '19:00'; }, D3);
  await noSideScroll(U, '투표 만들기');
  await shots(U, 'poll-form');
  await tap(U, '.ov.open [data-ok]');
  await U.waitForFunction(() => S.data.투표.some(p => p.질문 === '다음 모임 언제 할까요?'));
  await settled(U);
  const pollD = await U.evaluate(() => S.data.투표.find(p => p.질문 === '다음 모임 언제 할까요?').id);
  const pd0 = fields((await restGet(`groups/${gM}/rows/${pollD}`)).doc);
  check(pd0.종류 === '날짜' && pd0.선택지.join() === [D1, D2, `${D3} 19:00`].join() && pd0.uid === uUid && pd0.진행 === '열림' && !Object.keys(pd0.표 || {}).length, 'Firestore: 날짜 투표 = 후보 3개(시간은 선택) · 만든 사람 · 열림 · 표 없음', pd0);
  await V.waitForSelector(`#view [data-key="hp-${pollD}"]`);
  check((await text(V, `#view [data-key="hp-${pollD}"]`)).includes('되는 날 고르기'), '빅의 홈: 진행 중인 투표 · 한 번에 ‘되는 날 고르기’');
  await tap(V, `#view [data-key="hp-${pollD}"] .hp-go`);
  await sheetReady(V, '.ov.open .poll-opts');
  await tap(U, `#view [data-key="hp-${pollD}"] .hp-go`);
  await sheetReady(U, '.ov.open .poll-opts');
  // 같은 순간에 같은 후보를 누름 (화면의 버튼을 둘 다 동시에)
  await Promise.all([tap(U, `.ov.open .po[data-v="${D1}"]`), tap(V, `.ov.open .po[data-v="${D1}"]`)]);
  await Promise.all([tap(U, `.ov.open .po[data-v="${D3} 19:00"]`), tap(V, `.ov.open .po[data-v="${D2}"]`)]);
  await both(settled);
  await sleep(800);
  const pv = fields((await restGet(`groups/${gM}/rows/${pollD}`)).doc).표 || {};
  check((pv[uUid] || []).join() === [D1, `${D3} 19:00`].join() && (pv[vUid] || []).join() === [D1, D2].join(), '두 사람이 동시에 투표 → 각자의 표가 모두 남음 (map.<uid> 만 고침)', pv);
  await U.waitForFunction(d => { const b = document.querySelector('.ov.open .po.best'); return b && b.dataset.v === d && document.querySelectorAll('.ov.open .po.best').length === 1; }, {}, D1);
  const pText = await text(U, '.ov.open .poll');
  check(pText.includes('가장 많이 되는 날') && /Uma, Vic|Vic, Uma/.test(pText) && pText.includes('2명 참여'), '가장 많이 되는 날을 강조하고 올 수 있는 사람(우마, 빅)을 보여 줌', pText.slice(0, 200));
  await closeSheets(U); await closeSheets(V);
  await goTab(U, 'poll');
  await U.evaluate(() => window.scrollTo(0, 0));
  await noSideScroll(U, '투표 화면');
  await shots(U, 'poll-date');
  await shotsAt(U, 'poll-date', 360, 640);
  // 만든 사람이 아닌 멤버에게는 투표 메뉴가 없음
  await goTab(V, 'poll');
  check(!(await V.$(`#poll-${pollD} [data-action="poll-menu"]`)) && !(await V.$(`#poll-${pollD} [data-action="poll-decide"]`)), '멤버(만든 사람 아님): 남의 투표에는 마감·정하기·삭제 메뉴가 없음');

  /* ── 선택 투표 (익명 · 하나만) · 마감 ── */
  await tap(V, '#fab');
  await sheetReady(V, '.ov.open .seg [data-kind="선택"]');
  await tap(V, '.ov.open .seg [data-kind="선택"]');
  await V.waitForSelector('.ov.open input[name="oc"]');
  await V.type('.ov.open input[name="q"]', '뭐 먹을까요?');
  await V.evaluate(() => { const os = document.querySelectorAll('.ov.open input[name="oc"]'); os[0].value = '고기'; os[1].value = '회'; });
  await tap(V, '.ov.open [data-opt-add]');
  await V.evaluate(() => { const os = document.querySelectorAll('.ov.open input[name="oc"]'); os[2].value = '파스타'; });
  await V.$eval('.ov.open [data-choice="익명"] [data-v="예"]', b => b.click());
  check((await helpText(V)).includes('기록에는 계정이 남아요'), '익명 투표 안내: 화면에선 숨기지만 기록에는 남는다고 솔직하게(투표 창 ? 도움말)');
  await tap(V, '.ov.open [data-ok]');
  await V.waitForFunction(() => S.data.투표.some(p => p.질문 === '뭐 먹을까요?'));
  await settled(V);
  const pollC = await V.evaluate(() => S.data.투표.find(p => p.질문 === '뭐 먹을까요?').id);
  await U.waitForSelector(`#poll-${pollC} .po[data-v="회"]`);
  await Promise.all([tap(U, `#poll-${pollC} .po[data-v="회"]`), tap(V, `#poll-${pollC} .po[data-v="회"]`)]);
  await both(settled);
  await tap(V, `#poll-${pollC} .po[data-v="고기"]`); // 하나만 고르는 투표: 바꾸면 앞의 표는 빠짐
  await both(settled);
  await sleep(500);
  const cv = fields((await restGet(`groups/${gM}/rows/${pollC}`)).doc).표 || {};
  check((cv[uUid] || []).join() === '회' && (cv[vUid] || []).join() === '고기', '하나만 고르는 투표: 동시에 눌러도 각자 하나씩, 바꾸면 내 표만 바뀜', cv);
  await U.waitForFunction(id => document.querySelector(`#poll-${id}`).textContent.includes('2명 참여'), {}, pollC);
  const anonUI = await U.evaluate(id => ({ who: document.querySelectorAll(`#poll-${id} .po-who`).length, opts: document.querySelector(`#poll-${id} .poll-opts`).textContent, txt: document.querySelector(`#poll-${id}`).textContent }), pollC);
  check(anonUI.who === 0 && !/Vic|Uma/.test(anonUI.opts) && anonUI.txt.includes('익명') && (await helpText(U, `#poll-${pollC} [data-help]`)).includes('익명 투표'), '익명 투표: 화면에는 수만 (이름 없음) · 익명 표시 · 안내 문구(투표 카드 ? 도움말)', anonUI.txt.slice(0, 200));
  await U.evaluate(id => document.getElementById(`poll-${id}`).scrollIntoView({ block: 'start' }), pollC);
  await sleep(200);
  await shots(U, 'poll-choice-anon');
  await shotsAt(U, 'poll-choice-anon', 360, 640);
  // 만든 사람(빅)이 마감 → 우마 화면에서도 마감, 표를 못 넣음 (화면 · 규칙)
  await tap(V, `#poll-${pollC} [data-action="poll-menu"]`);
  await sheetReady(V, '.ov.open [data-p="close"]');
  await tap(V, '.ov.open [data-p="close"]');
  await U.waitForFunction(id => { const b = document.querySelector(`#poll-${id} .po[data-v="파스타"]`); return b && b.disabled; }, {}, pollC);
  const shutDenied = await denied(U, async id => { try { await FB.F.updateDoc(rowRef(S.trip, id), new FB.F.FieldPath('표', myUid()), ['파스타']); return 'ok'; } catch (e) { return e.code; } }, pollC);
  check(shutDenied === 'permission-denied', '마감된 투표: 화면의 버튼이 잠기고, 직접 써도 permission-denied', shutDenied);
  await tap(V, `#poll-${pollC} [data-action="poll-menu"]`);
  await sheetReady(V, '.ov.open [data-p="open"]');
  await tap(V, '.ov.open [data-p="open"]');
  await U.waitForFunction(id => { const b = document.querySelector(`#poll-${id} .po[data-v="파스타"]`); return b && !b.disabled; }, {}, pollC);
  ok('만든 사람이 다시 열면 다시 투표할 수 있음');
  // 마감 시간이 지난 투표 (마감 = 1분 전)
  await U.evaluate(() => createRow('투표', { 질문: '지난 마감 투표', 종류: '선택', 선택지: ['가', '나'], 복수: '', 익명: '', 마감: Date.now() - 60000, 메모: '', 진행: '열림', 결정: '', 작성자: getMe(), 작성시각: isoLocal(), uid: myUid() }));
  await settled(U);
  const pollPast = await U.evaluate(() => S.data.투표.find(p => p.질문 === '지난 마감 투표').id);
  await V.waitForSelector(`#poll-${pollPast} .po[data-v="가"][disabled]`);
  const pastTxt = await text(V, `#poll-${pollPast}`);
  const pastDenied = await denied(V, async id => { try { await FB.F.updateDoc(rowRef(S.trip, id), new FB.F.FieldPath('표', myUid()), ['가']); return 'ok'; } catch (e) { return e.code; } }, pollPast);
  check(pastTxt.includes('마감 시간이 지났어요') && pastDenied === 'permission-denied', '마감 시간이 지난 투표: 화면에서 막히고(마감 시간이 지났어요), 규칙도 거절(request.time)', { pastDenied });
  await U.evaluate(id => deleteRow('투표', id), pollPast);
  await settled(U);

  /* ── 이 날로 정하기 → 일정 + 투표 마감 + 내 모임 카드의 다음 일정(next) ── */
  check(!(fields((await restGet(`groups/${gM}`)).doc).next), '정하기 전: 모임 문서에 다음 일정 요약 없음');
  await tap(U, `#poll-${pollD} [data-action="poll-decide"]`);
  await sheetReady(U, '.ov.open form[data-form="decide"]');
  check(await U.evaluate(d => document.querySelector('.ov.open [data-o][aria-pressed="true"]').dataset.o === d, D1), '정하기 창: 가장 많이 되는 날이 골라져 있음');
  await U.$eval('.ov.open input[name="t"]', el => { el.value = '12월 정기 모임'; });
  await U.$eval('.ov.open input[name="tm"]', el => { el.value = '18:30'; });
  await U.type('.ov.open input[name="pl"]', '역 앞 식당');
  await noSideScroll(U, '이 날로 정하기');
  await tap(U, '.ov.open [data-ok]');
  await U.waitForFunction(() => S.data.일정.some(r => r.제목 === '12월 정기 모임'));
  await settled(U);
  const evId = await U.evaluate(() => S.data.일정.find(r => r.제목 === '12월 정기 모임').id);
  const decided = fields((await restGet(`groups/${gM}/rows/${pollD}`)).doc), gDoc = fields((await restGet(`groups/${gM}`)).doc);
  check(decided.진행 === '닫힘' && decided.결정 === D1 && gDoc.next && gDoc.next.date === D1 && gDoc.next.time === '18:30' && gDoc.next.title === '12월 정기 모임',
    '이 날로 정하기: 일정이 생기고 투표는 마감(결정 = 그 날) · 모임 문서 next = { date, time, title } (같은 batch)', { 진행: decided.진행, 결정: decided.결정, next: gDoc.next });
  await V.waitForFunction(id => S.data.일정.some(r => r.id === id), {}, evId);
  ok('빅 화면에도 정한 일정이 바로 보임');
  // 같은 값이면 다시 쓰지 않음: 일정의 메모만 고치면 next 는 그대로
  await U.evaluate(id => updateRow('일정', id, { 메모: '투표로 정함 · 메모만 고침' }), evId);
  await settled(U);
  check(JSON.stringify(fields((await restGet(`groups/${gM}`)).doc).next) === JSON.stringify(gDoc.next), '다음 일정이 그대로면 next 를 다시 쓰지 않음 (값이 바뀔 때만)');
  // 홈 맨 위 (날짜 없는 모임 → 다음 일정으로 D-day)
  await goTab(U, 'home');
  const dd = Math.round((Date.parse(`${D1}T00:00:00Z`) - Date.parse(`${ymdOff(0)}T00:00:00Z`)) / 864e5);
  const hero = await text(U, '#view .hero');
  check(hero.includes('다음 일정까지') && hero.includes(dd === 0 ? 'D-DAY' : `D-${dd}`) && hero.includes('18:30') && hero.includes('역 앞 식당'), '날짜 없는 모임의 맨 위: 정한 일정으로 D-day · 시간 · 장소', hero);

  /* ══════════ 참석: 동시에 응답 · 한마디 ══════════ */
  await goTab(V, 'home');
  await V.waitForSelector(`#view [data-key="rs-${evId}"]`);
  await Promise.all([tap(U, `#view [data-action="rsvp"][data-ev="${evId}"][data-a="참석"]`), tap(V, `#view [data-action="rsvp"][data-ev="${evId}"][data-a="참석"]`)]);
  await both(settled);
  await sleep(500);
  const rs = (await restList(`groups/${gM}/rows`)).map(d => ({ id: d.name.split('/').pop(), ...fields(d) })).filter(r => r.tab === '참석');
  check(rs.length === 2 && rs.some(r => r.id === `rsvp-${evId}-${uUid}` && r.답 === '참석' && r.uid === uUid) && rs.some(r => r.id === `rsvp-${evId}-${vUid}` && r.답 === '참석'), '두 사람이 동시에 참석 → 사람마다 행 하나(rsvp-<일정>-<uid>)로 둘 다 남음', rs);
  await U.waitForFunction(ev => { const r = document.querySelector(`#view [data-key="rs-${ev}"]`); return r && r.querySelector('[data-a="참석"] small').textContent === '2' && r.querySelectorAll('.rs-who .pav').length === 2; }, {}, evId);
  ok('홈의 참석: 참석 버튼에 2 · 얼굴 둘');
  await goTab(V, 'rsvp');
  await V.waitForSelector(`#view form[data-form="rsvp-memo"][data-ev="${evId}"]`);
  await tap(V, `#view [data-action="rsvp"][data-ev="${evId}"][data-a="미정"]`);
  await V.type(`#view form[data-form="rsvp-memo"][data-ev="${evId}"] input`, '조금 늦어요');
  await V.keyboard.press('Enter');
  await hasToast(V, '한마디를 남겼어요');
  await U.waitForFunction(ev => { const r = document.querySelector(`#view [data-key="rs-${ev}"]`); const n = a => r && r.querySelector(`[data-a="${a}"] small`).textContent; return n('참석') === '1' && n('미정') === '1'; }, {}, evId);
  await goTab(U, 'rsvp');
  await U.waitForFunction(() => document.querySelector('#view').textContent.includes('조금 늦어요'));
  ok('빅이 미정 + 한마디(조금 늦어요) → 우마 화면에 바로');
  const rsDenied = await denied(V, async (ev, other) => { try { await FB.F.setDoc(rowRef(S.trip, `rsvp-${ev}-${other}`), { tab: '참석', uid: other, 일정id: ev, 답: '불참', 메모: '', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }); return 'ok'; } catch (e) { return e.code; } }, evId, uUid);
  check(rsDenied === 'permission-denied', '남의 참석 응답을 쓰면 permission-denied');
  await noSideScroll(U, '참석 화면');
  await shots(U, 'rsvp');

  /* ══════════ 참석 → 더치페이 ══════════ */
  await tap(V, `#view [data-action="rsvp"][data-ev="${evId}"][data-a="참석"]`);
  await settled(V);
  await U.waitForFunction(ev => rsvpStat(curTrip(), ev).참석.length === 2, {}, evId);
  await U.evaluate(d => createRow('비용', { 항목: '저녁 식사', 금액: 30000, 결제자: getMe(), 지불: '완료', 분류: '식비', 날짜: d, 메모: '', 일정id: '' }), D1);
  await settled(U);
  await goTab(U, 'money');
  await U.waitForFunction(() => document.querySelector('#view .settle .big') && document.querySelector('#view .settle').textContent.includes('15,000'));
  check((await text(U, '#view .settle')).includes('Vic') && (await text(U, '#view')).includes('참석 2명:'), '그날 일정의 참석자 2명이 나눔 → 빅 → 우마 15,000원');
  await tap(V, `#view [data-action="rsvp"][data-ev="${evId}"][data-a="불참"]`).catch(async () => { await goTab(V, 'rsvp'); await tap(V, `#view [data-action="rsvp"][data-ev="${evId}"][data-a="불참"]`); });
  await settled(V);
  await U.waitForFunction(() => document.querySelector('#view .settle').textContent.includes('정산 끝'));
  check((await text(U, '#view')).includes('참석 1명: Uma'), '빅이 불참으로 바꾸면 그 비용은 참석한 우마 혼자 → 주고받을 돈 없음');
  await U.evaluate(() => createRow('비용', { 항목: '단체 선물', 금액: 10000, 결제자: getMe(), 지불: '완료', 분류: '선물', 날짜: '', 메모: '', 일정id: '' }));
  await settled(U);
  await U.waitForFunction(() => document.querySelector('#view .settle .big') && document.querySelector('#view .settle').textContent.includes('5,000'));
  check((await text(U, '#view')).includes('모두 2명이 나눔'), '관련 일정이 없는 비용은 모두 나눔 → 빅 → 우마 5,000원 (참석으로 나눈 비용과 함께 계산)');
  await noSideScroll(U, '더치페이(참석)', false);
  await shots(U, 'dutch-rsvp');
  await tap(V, `#view [data-action="rsvp"][data-ev="${evId}"][data-a="참석"]`).catch(() => V.evaluate(ev => setRsvp(ev, '참석'), evId));
  await settled(V);

  /* ══════════ 공유함 ══════════ */
  await goTab(V, 'share');
  const addShare = async (kind, f) => {
    await tap(V, '#fab');
    await sheetReady(V, '.ov.open form[data-form="edit"] input[name="제목"]');
    await V.$eval(`.ov.open [data-choice="종류"] [data-v="${kind}"]`, b => b.click());
    for (const [k, v] of Object.entries(f)) await V.$eval(`.ov.open [name="${k}"]`, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    await tap(V, '.ov.open [data-save]');
  };
  await addShare('링크', { 제목: '예약 페이지', 링크: 'javascript:alert(1)' });
  await V.waitForSelector('.ov.open .field.invalid input[name="링크"]');
  check((await text(V, '.ov.open .f-err')).includes('https://'), '공유함 링크: http(s) 가 아닌 주소는 저장 전에 막음');
  await V.$eval('.ov.open input[name="링크"]', el => { el.value = 'https://example.com/booking'; });
  check((await helpText(V)).includes('알아보기 쉬운 제목을 위에 적어 주세요'), '링크: 제목은 직접 적는다고 안내(폼 창 ? 도움말, 보이는 칸의 설명)');
  await tap(V, '.ov.open [data-save]');
  await V.waitForFunction(() => S.data.공유.some(r => r.제목 === '예약 페이지'));
  await addShare('장소', { 제목: '모임 장소', 주소: '역 앞 1번 출구' });
  await V.waitForFunction(() => S.data.공유.some(r => r.제목 === '모임 장소'));
  await addShare('메모', { 제목: '준비물', 메모: '돗자리 · 물' });
  await V.waitForFunction(() => S.data.공유.some(r => r.제목 === '준비물'));
  await addShare('계좌', { 제목: '회비 계좌', 은행: '예시은행', 계좌번호: '000-0000-0000', 예금주: 'Vic' });
  await V.waitForFunction(() => S.data.공유.some(r => r.제목 === '회비 계좌'));
  await settled(V);
  await U.waitForFunction(() => S.data.공유.length === 4);
  await goTab(U, 'share');
  const sh = await U.evaluate(() => {
    const card = t => [...document.querySelectorAll('#view .sh')].find(c => c.textContent.includes(t));
    const link = card('예약 페이지').querySelector('a.sh-link'), maps = [...card('모임 장소').querySelectorAll('.sh-maps a')];
    return { href: link.href, target: link.target, rel: link.rel, maps: maps.map(a => [a.href, a.target, a.rel]), acct: card('회비 계좌').textContent, menus: document.querySelectorAll('#view .sh [data-action="share-menu"]').length };
  });
  const q = encodeURIComponent('역 앞 1번 출구');
  check(sh.href === 'https://example.com/booking' && sh.target === '_blank' && sh.rel === 'noopener noreferrer'
    && sh.maps.length === 2 && sh.maps[0][0] === `https://map.kakao.com/link/search/${q}` && sh.maps[1][0] === `https://www.google.com/maps/search/?api=1&query=${q}` && sh.maps.every(m => m[1] === '_blank' && m[2] === 'noopener noreferrer')
    && sh.acct.includes('000-0000-0000') && (await helpText(U, '#view .sh.k-계좌 [data-help]')).includes('이 모임 사람 모두가 볼 수 있어요'), '공유함: 링크(새 창 · noopener noreferrer) · 장소(카카오맵 · 구글 지도 검색 주소) · 계좌(복사 · 모두가 본다는 안내는 계좌 옆 ?)', sh);
  check(sh.menus === 4, '주인(우마)은 남이 올린 항목도 고치기·지우기 메뉴가 있음');
  await U.evaluate(() => window.scrollTo(0, 0));
  await noSideScroll(U, '공유함', false);
  await shots(U, 'share');
  await shotsAt(U, 'share', 360, 640);
  await tap(U, '#view .sh-acct [data-action="copy-acct"]');
  await U.waitForFunction(() => /계좌번호를 복사했어요|복사하지 못했어요/.test(document.querySelector('#toasts').textContent));
  ok('계좌 복사 버튼');
  // 우마의 메모 → 빅(멤버)에게는 메뉴 없음 · 직접 고치면 거절, 빅은 자기 것을 고치고 지움
  await U.evaluate(() => createRow('공유', { 종류: '메모', 제목: '우마 메모', 링크: '', 주소: '', 은행: '', 계좌번호: '', 예금주: '', 메모: 'x', 작성자: getMe(), 작성시각: isoLocal(), uid: myUid() }));
  await settled(U);
  const uShare = await U.evaluate(() => S.data.공유.find(r => r.제목 === '우마 메모').id);
  await V.waitForSelector(`#view [data-key="sh-${uShare}"]`);
  check(!(await V.$(`#view [data-key="sh-${uShare}"] [data-action="share-menu"]`)), '멤버: 남이 올린 항목에는 메뉴가 없음');
  const shDenied = await denied(V, async id => { try { await FB.F.updateDoc(rowRef(S.trip, id), { 제목: '남이 고침', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }); return 'ok'; } catch (e) { return e.code; } }, uShare);
  check(shDenied === 'permission-denied', '멤버가 남의 공유 항목을 고치면 permission-denied');
  const memoId = await V.evaluate(() => S.data.공유.find(r => r.제목 === '준비물').id);
  await tap(V, `#view [data-key="sh-${memoId}"] [data-action="share-menu"]`);
  await sheetReady(V, '.ov.open [data-s="edit"]');
  await tap(V, '.ov.open [data-s="edit"]');
  await sheetReady(V, '.ov.open form[data-form="edit"] textarea[name="메모"]');
  await V.$eval('.ov.open textarea[name="메모"]', el => { el.value = '돗자리 · 물 · 컵'; });
  await tap(V, '.ov.open [data-save]');
  await U.waitForFunction(id => (S.data.공유.find(r => r.id === id) || {}).메모 === '돗자리 · 물 · 컵', {}, memoId);
  await tap(V, `#view [data-key="sh-${memoId}"] [data-action="share-menu"]`);
  await sheetReady(V, '.ov.open [data-s="del"]');
  await tap(V, '.ov.open [data-s="del"]');
  await sheetReady(V, '.ov.open .confirm-msg');
  await tap(V, '.ov.open [data-ok]');
  await U.waitForFunction(id => !S.data.공유.some(r => r.id === id), {}, memoId);
  ok('쓴 사람(빅)이 자기 공유 항목을 고치고 지움 → 우마 화면에 바로');

  /* ══════════ 회비 장부 (기본은 꺼짐 → 켜기) ══════════ */
  await tap(U, '[data-action="settings"]');
  await tap(U, '.ov.open [data-act="modules"]');
  await sheetReady(U, '.ov.open [data-mod="dues"]');
  check(await U.evaluate(() => document.querySelector('.ov.open [data-mod="dues"]').getAttribute('aria-checked') === 'false' && document.querySelector('.ov.open [data-mod="prep"]').getAttribute('aria-checked') === 'false'), '간단 모임: 할 일 · 회비는 처음에 꺼져 있음');
  await tap(U, '.ov.open [data-mod="dues"]');
  await U.waitForFunction(() => modulesOf(curTrip()).includes('dues'));
  await closeSheets(U);
  await goTab(U, 'dues');
  for (const r of [{ 구분: '입금', 이름: 'Uma', 금액: 20000 }, { 구분: '입금', 이름: 'Vic', 금액: 20000 }, { 구분: '지출', 항목: '케이크', 금액: 15000, 메모: '영수증은 단톡방' }]) {
    await tap(U, '#fab');
    await sheetReady(U, '.ov.open form[data-form="edit"]');
    await U.$eval(`.ov.open [data-choice="구분"] [data-v="${r.구분}"]`, b => b.click());
    if (r.이름) await U.evaluate(n => [...document.querySelectorAll('.ov.open [data-choice="이름"] .opt')].find(b => b.textContent.trim() === n).click(), r.이름); // 값은 멤버 키(uid), 보이는 건 이름
    if (r.항목) await U.$eval('.ov.open input[name="항목"]', (el, v) => { el.value = v; }, r.항목);
    if (r.메모) await U.$eval('.ov.open textarea[name="메모"]', (el, v) => { el.value = v; }, r.메모);
    await U.$eval('.ov.open input[name="금액"]', (el, v) => { el.value = v; }, String(r.금액));
    await tap(U, '.ov.open [data-save]');
    await U.waitForFunction(() => !overlays.length);
  }
  await settled(U);
  await U.waitForFunction(() => document.querySelector('#view .settle.dues').textContent.includes('25,000'));
  const dues = await text(U, '#view');
  check(['회비 잔액', '25,000', '입금 40,000원', '지출 15,000원', 'Uma', 'Vic', '케이크', '영수증은 단톡방', '잔액 25,000원'].every(s => dues.includes(s)) && (await helpText(U, '#view [data-help="dues"]')).includes('더치페이와 따로'), '회비 장부: 잔액 · 입금/지출 합계 · 사람별 입금 · 장부(누적 잔액 · 영수증 메모) · 더치페이와 따로', dues.slice(0, 300));
  await goTab(V, 'dues');
  await V.waitForFunction(() => document.querySelector('#view .settle.dues') && document.querySelector('#view .settle.dues').textContent.includes('25,000'));
  check(await V.evaluate(() => document.querySelector('#fab').hidden && !document.querySelector('#view [data-sheet="회비"]')) && (await helpText(V, '#view [data-help="dues"]')).includes('주인과 관리자만'), '멤버: 회비는 읽기만 (기록 버튼 없음 · 줄을 눌러 고칠 수 없음 · 회비 도움말에 주인과 관리자만)');
  const duDenied = await denied(V, async () => { try { await FB.F.setDoc(rowRef(S.trip, 'dues-hack'), { tab: '회비', 구분: '입금', 이름: 'Vic', 금액: 999999, 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }); return 'ok'; } catch (e) { return e.code; } });
  check(duDenied === 'permission-denied', '멤버가 회비를 직접 쓰면 permission-denied');
  await noSideScroll(U, '회비 장부', false);
  await shots(U, 'dues');

  /* ══════════ 홈 전체 · 내 모임 카드의 다음 일정 ══════════ */
  await goTab(U, 'home');
  await U.evaluate(() => createRow('피드', { 작성자: getMe(), 본문: '다들 이번 달에 봐요!', 좋아요: '', 작성시각: isoLocal(), 수정시각: '', 토픽: '', 사진정보: '', uid: myUid(), 좋아요uids: [] }));
  await settled(U);
  const order = await U.$$eval('#view > .view > *', els => els.map(e => e.getAttribute('data-key') || e.className));
  check(['hero', 'h-next', 'h-notice', 'h-polls', 'h-post', 'h-dutch'].every((k, i, a) => i === 0 || order.findIndex(x => String(x).includes(a[i - 1])) < order.findIndex(x => String(x).includes(k))),
    '간단 모임 홈 순서: 맨 위 티켓 바로 아래 다음 일정 + 내 참석 → 고정 공지 → 진행 중인 투표 → 최근 글 → 더치페이', order);
  await noSideScroll(U, '간단 모임 홈(모든 칸)', false);
  await fullShots(U, 'meetup-home-full');
  await shotsAt(U, 'meetup-home', 360, 640);
  await toHub(U);
  await showCard(U, gM);
  const card = await text(U, `#view .gcard[data-key="g-${gM}"]`);
  check(card.includes('12월 정기 모임') && card.includes('18:30') && card.includes(dd === 0 ? '오늘' : `D-${dd}`), '내 모임 카드: 날짜 없는 모임도 다음 일정(날짜 · 시간 · 제목)이 보임', card);
  const vCard = await (async () => { await toHub(V); await showCard(V, gM); return text(V, `#view .gcard[data-key="g-${gM}"]`); })();
  check(vCard.includes('12월 정기 모임') && await V.evaluate(() => !FB.rowsOff && !FB.rowsTrip), '빅의 내 모임 카드도 모임 문서의 next 로 (내 모임 화면은 rows 를 듣지 않음)', vCard);
  await showCard(U, gEvent);
  const evCard = await text(U, `#view .gcard[data-key="g-${gEvent}"]`);
  check(evCard.includes('D-20') && await U.$eval('#view .hub-tabs [data-hub="event"]', b => b.getAttribute('aria-selected') === 'true'), '행사 카드: D-day, 행사 탭에 보임', evCard);
  await noSideScroll(U, '내 모임(다음 일정)', false);
  await shots(U, 'hub-next');

  /* ══════════ 예전 간단 모임: 기능 그대로 → 설정에서 새 기능 켜기 ══════════ */
  const gOld = await mkGroup(U, { 이름: '예전 모임', kind: 'meetup', 시작일: ymdOff(40), modules: ['plan', 'feed', 'money', 'prep'] });
  await U.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gOld);
  await openCard(U, gOld);
  const oldTabs = await U.$$eval('#tabbar .tab', els => els.map(e => e.textContent.trim()).join('|'));
  check(oldTabs === '홈|일정|피드|더치페이|할 일', '예전 간단 모임은 원래 기능 그대로 (공지·투표 등은 자동으로 켜지지 않음)', oldTabs);
  await tap(U, '[data-action="settings"]');
  await tap(U, '.ov.open [data-act="modules"]');
  await sheetReady(U, '.ov.open [data-mod="poll"]');
  for (const k of ['notice', 'poll', 'rsvp']) { await tap(U, `.ov.open [data-mod="${k}"]`); await U.waitForFunction(k => modulesOf(curTrip()).includes(k), {}, k); }
  await settled(U);
  const oldDoc = fields((await restGet(`groups/${gOld}`)).doc);
  check(['plan', 'feed', 'money', 'prep', 'notice', 'poll', 'rsvp'].every(k => oldDoc.modules.includes(k)) && oldDoc.modules.length === 7, '설정 → 기능 켜고 끄기로 공지 · 투표 · 참석을 켬 (Firestore modules 에 더해짐)', oldDoc.modules);
  await closeSheets(U);
  check(await U.evaluate(() => !!document.querySelector('#tabbar [data-tab="more"]') && !!document.querySelector('#view [data-key="h-polls"]') && !!document.querySelector('#view .rsvp')), '켠 기능이 탭(더보기) · 홈(투표 · 참석)에 바로 나타남');

  for (const p of [U, V]) await p.close();
  for (const c of [ctxU, ctxV]) await c.close();

  /* ══════════ 데모(?demo, 테스트 예시): 3월 정기 모임 ══════════ */
  const ctxX = await browser.createBrowserContext();
  const X = await open(ctxX, `${BASE}?demo`, 'demo2');
  await onHub(X);
  await openCard(X, '3월 정기 모임');
  const xHome = await text(X, '#view');
  check(['3월 모임 안내', '저녁 모임', '참석2', '4월 모임 언제 할까요?', '11,000원'].every(s => xHome.includes(s)), '데모 예시: 고정 공지 · 다음 일정 참석 · 날짜 투표 · 더치페이(11,000원 그대로)', xHome.slice(0, 300));
  await fullShots(X, 'demo-meetup-home');
  await goTab(X, 'share');
  const xs = await text(X, '#view');
  check(xs.includes('식당 예약 페이지 (예시)') && xs.includes('역 앞 식당') && xs.includes('카카오맵'), '데모 공유함: 링크 · 장소 예시');
  await goTab(X, 'poll');
  check((await text(X, '#view')).includes('가장 많이 되는 날'), '데모 투표: 가장 많이 되는 날');
  await X.close(); await ctxX.close();
}
