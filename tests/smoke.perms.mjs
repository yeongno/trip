// 스모크 테스트: 권한 · 참여 · 보안 1단계 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=perms
// 에뮬레이터 계정: 피아(Pia, 주인) · 렉스(Rex, 멤버) · 빅(Vic, 보기 전용) · 제드(Zed, 보기만으로 들어옴) · 보(Bo, 내보내고 막음) · 앤(Ann, 기한 지난 링크)
//   권한 창(기능마다 관리자만) → 렉스의 추가 버튼 · 손잡이가 숨고 일정은 읽기만으로 열림 · 화면을 속여 저장해도 규칙이 거절 → 되돌림
//   → 빅을 보기 전용으로 → 맨 위 상태 줄 · 추가 버튼 없음 · 투표하기 · 참석은 됨 · AI 도구에 쓰기 없음
//   → 새로 들어오는 사람 보기만 → 제드가 링크로 들어오면 보기 전용 → 보를 내보내며 막기 → 다시 못 들어옴 → 풀기
//   → 초대 링크 기한(7일 → 지난 기한) → 앤은 못 들어옴 → 관리자 그만두기 → 주인이 새 주인을 고르고 나가기
// 화면 캡처: tests/shots/perm-*.png (360×640 라이트/다크)
export async function permsFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, text, topText, helpText, signedIn, hasToast, goTab, closeSheets, onHub, openCard,
    shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, denied, quietDenied } = h;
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
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites) && !(FB.meta.trips && FB.meta.trips.hasPendingWrites));
  const fabShown = p => p.evaluate(() => !document.querySelector('#fab').hidden);
  const shown = (p, sel) => p.evaluate(s => { const el = document.querySelector(s); return !!el && el.getClientRects().length > 0; }, sel);

  /* ══════════ 준비: 피아의 간단 모임에 렉스 · 빅이 초대 링크로 ══════════ */
  const ctx = await Promise.all([1, 2, 3, 4, 5, 6].map(() => browser.createBrowserContext()));
  const P = await open(ctx[0], `${BASE}?emu&as=pia`, 'Pia');
  await signedIn(P);
  const gid = await mkGroup(P, { 이름: '권한 모임', kind: 'meetup', 시작일: ymdOff(10), modules: ['notice', 'poll', 'rsvp', 'plan', 'feed', 'money', 'prep', 'share'] });
  await P.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  const invite = await P.evaluate(id => inviteURL(groupById(id)), gid);
  const R = await open(ctx[1], `${invite}&emu&as=rex`, 'Rex');
  await signedIn(R);
  await R.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  const V = await open(ctx[2], `${invite}&emu&as=vic`, 'Vic');
  await signedIn(V);
  await V.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await P.waitForFunction(id => (groupById(id).memberUids || []).length === 3, {}, gid);
  const [pUid, rUid, vUid] = await Promise.all([P, R, V].map(p => p.evaluate(() => myUid())));
  await openCard(P, gid);
  await P.evaluate(() => { createRow('일정', { 날짜: curTrip().시작일, 시간: '18:00', 제목: '저녁 모임', 분류: '식사', 장소: '', 메모: '', 순서: 1 }); createRow('일정', { 날짜: curTrip().시작일, 시간: '', 제목: '2차', 분류: '기타', 장소: '', 메모: '', 순서: 2 }); });
  await settled(P);
  const g0 = await until(async () => { const d = await doc(`groups/${gid}`); return d && d.pn && d.pn[rUid] && d.pn[vUid] ? d : null; }, '이름 찾기표 pn');
  check(g0.pn[pUid] === 'Pia' && g0.pn[rUid] === 'Rex' && g0.pn[vUid] === 'Vic', '들어온 사람마다 앱이 이름 찾기표(pn)의 자기 칸을 채움 (송금 표시가 이 이름으로 당사자를 봄)', g0.pn);

  /* ══════════ 권한 창: 일정 관리자만 (주인) · 멤버는 요약만 ══════════ */
  await tap(P, '[data-action="settings"]');
  await P.waitForSelector('.ov.open [data-act="perms"]');
  check((await text(P, '.ov.open [data-act="perms"]')).includes('모두 함께 고쳐요'), '설정에 ‘권한’ 줄 (처음에는 ‘모두 함께 고쳐요’)');
  await tap(P, '.ov.open [data-act="perms"]');
  await sheetReady(P, '.ov.open [data-pm="plan"][data-v="admin"]');
  const pt = await topText(P);
  check(pt.includes('새로 들어오는 사람') && pt.includes('함께 고치기') && pt.includes('보기만') && pt.includes('일정') && pt.includes('관리자만') && pt.includes('링크 보기') && pt.includes('기한'),
    '권한 창: 처음 역할(함께 고치기 · 보기만) · 기능마다 모두 · 관리자만 · 초대 링크 보기 · 기한', pt.slice(0, 200));
  const ph = await helpText(P);
  check(ph.includes('투표하기, 참석, 좋아요, 내 송금 표시는 권한과 상관없이'), '권한 ? 도움말: 사람마다 누르는 것은 늘 됨');
  await tap(P, '.ov.open [data-pm="plan"][data-v="admin"]');
  await hasToast(P, '이제 주인과 관리자만 고쳐요');
  await until(async () => ((await doc(`groups/${gid}`)).perms || {}).plan === 'admin', 'perms.plan');
  ok('일정 → 관리자만: 모임 문서 perms.plan = admin');
  await noSideScroll(P, '권한 창');
  await shotsAt(P, 'perm-sheet', 360, 640);
  await closeSheets(P);
  // 렉스(멤버): 권한 창은 요약만
  await tap(R, '[data-action="settings"]');
  await R.waitForFunction(() => { const r = document.querySelector('.ov.open [data-act="perms"]'); return r && r.textContent.includes('관리자만 고치는 것 1개'); });
  await tap(R, '.ov.open [data-act="perms"]');
  await sheetReady(R, '.ov.open [data-pm="plan"]');
  check(await R.evaluate(() => [...document.querySelectorAll('.ov.open [data-pm],.ov.open [data-jr],.ov.open [data-exp]')].every(b => b.disabled) && document.querySelector('.ov.open [data-pmb]').firstElementChild.textContent.includes('주인과 관리자만 바꿀 수 있어요')),
    '렉스(멤버): 권한 창의 고르기는 잠겨 있고 맨 위에 ‘주인과 관리자만 바꿀 수 있어요’');
  await shotsAt(R, 'perm-sheet-member', 360, 640);
  await closeSheets(R);

  /* ══════════ 일정 관리자만: 렉스는 추가 버튼 · 손잡이 · 이 날에 추가가 없고, 일정은 읽기만 ══════════ */
  await goTab(R, 'plan');
  await R.waitForFunction(() => (document.body.dataset.ro || '').split(' ').includes('plan') && document.querySelector('#fab').hidden);
  check(!(await R.$('#view .tl-grip')) && !(await shown(R, '#view [data-action="add"][data-sheet="일정"]')), '렉스: 일정 탭에 추가 버튼 · 손잡이 · ‘이 날에 추가’가 없음');
  await tap(R, '#view .tl[data-action="edit"]');
  await sheetReady(R, '.ov.open form[data-form="edit"]');
  check(await R.evaluate(() => !document.querySelector('.ov.open [data-save]') && !document.querySelector('.ov.open [data-del]') && document.querySelector('.ov.open fieldset.ro-f').disabled && document.querySelector('.ov.open .sheet').textContent.includes('주인과 관리자만 고칠 수 있어요')),
    '렉스: 일정을 누르면 읽기만으로 열림 (칸 잠김 · 저장 · 삭제 없음 · 이유 한 줄)');
  check(await R.$$eval('.ov.open .ro-f :is(.opt,.sw)', els => els.length > 0 && els.every(e => getComputedStyle(e).opacity === '1')), '읽기만 폼: 고르기 칸의 고른 값이 흐리지 않음');
  await shotsAt(R, 'perm-form-readonly', 360, 640);
  await closeSheets(R);
  const before = await R.evaluate(() => rowsOf('일정').length);
  await R.evaluate(() => createRow('일정', { 날짜: curTrip().시작일, 시간: '', 제목: '몰래 추가', 분류: '기타', 장소: '', 메모: '' }));
  await hasToast(R, '주인과 관리자만 고칠 수 있어요');
  check(await R.evaluate(n => rowsOf('일정').length === n, before), '렉스: 다른 길로 저장해도(createRow) 저장 길이 막고 알림만');
  // 화면이 권한을 모른 척해도(canEdit 를 속임) 규칙이 거절 → 되돌리고 알림
  await quietDenied(async () => {
    await R.evaluate(() => { window.__realCanEdit = canEdit; window.canEdit = () => true; createRow('일정', { 날짜: curTrip().시작일, 시간: '', 제목: '규칙 시험', 분류: '기타', 장소: '', 메모: '' }); });
    await hasToast(R, '저장하지 못해서 되돌렸어요');
    await R.waitForFunction(() => !rowsOf('일정').some(r => r.제목 === '규칙 시험') && S.pending === 0);
    await R.evaluate(() => { window.canEdit = window.__realCanEdit; });
  });
  check(!JSON.stringify(await restList(`groups/${gid}/rows`)).includes('규칙 시험'), '화면을 속여 보내도 규칙이 거절 → 화면에서 되돌리고 ‘저장하지 못해서 되돌렸어요’ (서버에는 없음)');
  // 렉스의 AI 도구: 일정은 제안할 수 없음
  const rTabs = await R.evaluate(() => AI.proposeTabs());
  check(!rTabs.includes('일정') && rTabs.includes('준비') && rTabs.includes('비용'), 'AI: 렉스에게는 일정을 바꾸자는 도구가 없음 (준비 · 비용은 있음)', rTabs);
  // 피아(주인)는 그대로
  await goTab(P, 'plan');
  await P.waitForFunction(() => !document.querySelector('#fab').hidden && !!document.querySelector('#view .tl-grip'));
  ok('피아(주인): 일정 추가 버튼 · 손잡이 그대로');

  /* ══════════ 보기 전용: 피아가 함께하는 사람의 사람 메뉴에서 빅을 ‘보기만 하기’ ══════════ */
  await P.evaluate(() => createRow('투표', { 질문: '어디로 갈까요', 종류: '선택', 선택지: ['A', 'B'], 복수: '', 익명: '', 마감: '', 진행: '열림', 메모: '', 표: {}, uid: myUid(), 작성자: getMe(), 작성시각: isoLocal() }));
  await settled(P);
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="members"]');
  await sheetReady(P, `.ov.open [data-mm="${vUid}"]`);
  await tap(P, `.ov.open [data-mm="${vUid}"]`);
  await sheetReady(P, '.ov.open [data-m="viewer"]');
  check((await topText(P)).includes('보기만 하기') && (await topText(P)).includes('관리자로 정하기') && (await topText(P)).includes('내보내기'), '주인의 사람 메뉴: 보기만 하기 · 관리자로 정하기 · 주인 넘기기 · 내보내기');
  await noSideScroll(P, '사람 메뉴');
  await shotsAt(P, 'perm-people-menu', 360, 640);
  await tap(P, '.ov.open [data-m="viewer"]');
  await hasToast(P, 'Vic님은 이제 보기만 해요');
  await P.waitForFunction(v => !!document.querySelector(`.ov.open [data-key="mem-${v}"] .mt.vw`), {}, vUid);
  check(((await doc(`groups/${gid}`)).viewers || []).join() === vUid, '모임 문서 viewers = [빅] · 함께하는 사람에 ‘보기만’ 표시');
  await shotsAt(P, 'perm-members', 360, 640);
  await closeSheets(P);
  // 빅의 화면: 맨 위 상태 줄 · 추가 버튼 없음
  await V.waitForFunction(() => isViewer(curTrip()) && !!document.querySelector('#view .ro-bar'));
  for (const tab of ['plan', 'feed', 'money', 'prep']) {
    await goTab(V, tab);
    await V.waitForFunction(() => !!document.querySelector('#view .ro-bar') && document.querySelector('#fab').hidden);
  }
  check((await text(V, '#view .ro-bar')) === '보기만 할 수 있어요' && !(await shown(V, '#view [data-action="add"]')), '빅(보기 전용): 맨 위 ‘보기만 할 수 있어요’ · 일정 · 피드 · 더치페이 · 할 일 어디에도 추가 버튼이 없음');
  // 정산 팀: 고칠 수 없으면 만들기를 권하지 않고, 있는 팀은 누를 수 없는 줄로 (주인에게는 버튼)
  const bars = p => p.evaluate(() => { const t = { ...curTrip(), teams: {}, 정산단위: '' }, ks = memberList(t).map(m => m.key), n = h => { const d = document.createElement('div'); d.innerHTML = h; return `${d.querySelectorAll('.tbar-b').length}${d.querySelectorAll('button').length}`; }; return [ks.length >= 3, n(teamBarHTML(t)), n(teamBarHTML({ ...t, teams: { a: { name: '한 팀', members: ks.slice(0, 2), o: 1 } } }))].join(); });
  check(await bars(V) === 'true,00,10' && await bars(P) === 'true,11,11', '빅(보기 전용): ‘정산 팀 만들기’가 없고 있는 팀은 보기만', [await bars(V), await bars(P)]);
  // 비어 있을 때: 빈 띠도, 할 수 없는 일을 권하는 글도 없음 (주인에게는 그대로)
  const bare = p => p.evaluate(() => {
    const keep = S.data, t = curTrip();
    try { S.data = { ...keep, 일정: [], 준비: [], 투표: [], 피드: [], 비용: [], 숙소: [], 항공: [], 투어: [] }; return [viewPrep(t), viewPlan({ ...t, 시작일: '', 종료일: '' }), homeNext({ ...t, 시작일: '', 종료일: '' }), homePolls(t), homePost(t), homeRoles(t), viewPolls(t), viewRsvp({ ...t, 시작일: '', 종료일: '' })].join(' '); } finally { S.data = keep; }
  });
  const invites = ['data-key="prep-sum"', '아래 버튼으로 추가해 보세요', '적어 두면 모두에게 보여요', '같이 정해 보세요', '남겨 보세요', '담당을 정해 보세요', '어디서 먹을지 투표로 정해요', '일정을 추가하면 참석 여부를 받아요'];
  const vBare = await bare(V), pBare = await bare(P);
  check(vBare.includes('할 일이 없어요') && !invites.some(s => vBare.includes(s)) && invites.every(s => pBare.includes(s)), '빅(보기 전용)의 빈 화면: 빈 흰 띠와 ‘추가해 보세요’가 없음, 피아(주인)에게는 그대로', { 빅: invites.filter(s => vBare.includes(s)), 피아: invites.filter(s => !pBare.includes(s)) });
  check(await V.evaluate(() => { const b = document.createElement('button'); b.dataset.action = 'grp-menu'; b.textContent = 'x'; document.querySelector('#view').append(b); const w = b.offsetWidth, n = overlays.length; b.click(); b.remove(); return w === 0 && overlays.length === n; }), '빅(보기 전용): 할 일 그룹의 ⋯ 메뉴가 보이지 않고 열리지 않음');
  await goTab(V, 'home');
  await V.waitForSelector('#view .ro-bar');
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="group-art"]');
  await sheetReady(P, '.ov.open.art-editor [data-pick="camp"]');
  await tap(P, '.ov.open.art-editor [data-pick="camp"]');
  await tap(P, '.ov.open.art-editor [data-save]');
  await V.waitForSelector('.hero-scene .cover.camp');
  check(!await V.$('.hero-camera') && await V.evaluate(() => {
    openGroupArt(curTrip().id); return !document.querySelector('.art-editor');
  }), '다른 멤버가 바꾼 커버가 바로 보이고, 보기 전용이면 사진 편집창을 열 수 없음');
  await shotsAt(V, 'perm-viewer-home', 360, 640);
  // 사람마다 누르는 것은 됨: 투표하기 · 참석
  await goTab(V, 'poll');
  await V.waitForSelector('#view [data-action="vote"]');
  await tap(V, '#view [data-action="vote"]');
  await V.waitForFunction(v => rowsOf('투표').some(r => (r.표 || {})[v]), {}, vUid);
  await settled(V);
  const vDenied = await denied(V, async () => { try { await FB.F.setDoc(rowRef(S.trip, 'v-hack'), { tab: '준비', 할일: 'x', 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }); return 'ok'; } catch (e) { return e.code; } });
  check(vDenied === 'permission-denied', '빅: 투표는 됨 · 할 일을 직접 써 보면 규칙이 거절', vDenied);
  const vTools = await V.evaluate(() => AI.proposeTabs());
  check(!vTools.length, 'AI: 보기 전용에게는 바꾸자는 제안 도구가 없음', vTools);

  /* ══════════ 정산 관리자만 · 새로 들어오는 사람 보기만 ══════════ */
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="perms"]');
  await sheetReady(P, '.ov.open [data-pm="money"][data-v="admin"]');
  await tap(P, '.ov.open [data-pm="money"][data-v="admin"]');
  await sleep(300);
  await tap(P, '.ov.open [data-jr="join"][data-v="viewer"]');
  await hasToast(P, '새로 들어오는 사람은 보기만 해요');
  await until(async () => { const d = await doc(`groups/${gid}`); return d.joinRole === 'viewer' && (d.perms || {}).money === 'admin'; }, 'joinRole · perms.money');
  await closeSheets(P);
  await goTab(R, 'money');
  await R.waitForFunction(() => document.querySelector('#fab').hidden && (document.body.dataset.ro || '').split(' ').includes('money'));
  ok('렉스: 정산이 관리자만이 되면 더치페이 탭에 추가 버튼이 없음 (새로고침 없이)');
  // 들어오기 전에는 처음 역할을 못 읽음 → 함께 고치기로 해 보고 거절되면 보기만으로 (첫 시도의 거절은 예상한 것)
  const Z = await quietDenied(async () => {
    const z = await open(ctx[3], `${invite}&emu&as=zed`, 'Zed');
    await signedIn(z);
    await z.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id) && isViewer(curTrip()), {}, gid);
    return z;
  });
  const zUid = await Z.evaluate(() => myUid());
  check(((await doc(`groups/${gid}`)).viewers || []).includes(zUid) && !!(await Z.$('#view .ro-bar')), '처음 역할이 보기만이면: 초대 링크로 들어온 제드는 보기 전용 (viewers 에 제드 · 맨 위 상태 줄)');

  /* ══════════ 내보내며 막기 → 다시 못 들어옴 → 풀기 ══════════ */
  const B = await open(ctx[4], `${invite}&emu&as=bo`, 'Bo');
  await signedIn(B);
  await B.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  const bUid = await B.evaluate(() => myUid());
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="members"]');
  await sheetReady(P, `.ov.open [data-mm="${bUid}"]`);
  await tap(P, `.ov.open [data-mm="${bUid}"]`);
  await sheetReady(P, '.ov.open [data-m="out"]');
  await tap(P, '.ov.open [data-m="out"]');
  await sheetReady(P, '.ov.open input[name="ban"]');
  check((await topText(P)).includes('다시 못 들어오게'), '내보내기 확인 창에 ‘다시 못 들어오게’ 고르기');
  await noSideScroll(P, '내보내기 확인');
  await shotsAt(P, 'perm-kick', 360, 640);
  await P.$eval('.ov.open input[name="ban"]', el => el.click());
  await tap(P, '.ov.open [data-ok]');
  await hasToast(P, '다시 들어오지 못해요');
  await B.waitForFunction(() => S.data.여행.length === 0);
  const gB = await doc(`groups/${gid}`);
  check(!gB.memberUids.includes(bUid) && (gB.banned || []).includes(bUid) && !(gB.viewers || []).includes(bUid) && !(gB.pn || {})[bUid], '내보내며 막기: 멤버에서 빠지고 banned 에 들어감 (보기 전용 · 이름 찾기표에서도 빠짐)', gB.banned);
  await closeSheets(P);
  const invite2 = await P.evaluate(id => inviteURL(groupById(id)), gid);
  await quietDenied(async () => {
    await B.goto(`${invite2}&emu&as=bo`, { waitUntil: 'domcontentloaded' });
    await signedIn(B);
    await hasToast(B, '초대 링크가 만료됐거나');
  });
  check(await B.evaluate(() => S.data.여행.length === 0), '막힌 보는 새 초대 링크로도 다시 못 들어옴');
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="perms"]');
  await sheetReady(P, `.ov.open [data-unban="${bUid}"]`);
  await P.$eval(`.ov.open [data-unban="${bUid}"]`, el => el.scrollIntoView({ block: 'center' }));
  await shotsAt(P, 'perm-sheet-banned', 360, 640);
  await tap(P, `.ov.open [data-unban="${bUid}"]`);
  await hasToast(P, '다시 들어올 수 있어요');
  await until(async () => !((await doc(`groups/${gid}`)).banned || []).includes(bUid), 'banned 풀기');
  ok('권한 창의 ‘내보낸 사람’에서 풀면 banned 에서 빠짐');

  /* ══════════ 초대 링크 기한 ══════════ */
  await tap(P, '.ov.open [data-exp="7"]');
  await hasToast(P, '7일 동안 쓸 수 있어요');
  const exp = await until(async () => (await doc(`groups/${gid}`)).inviteExp, 'inviteExp');
  check(Math.abs(exp - (Date.now() + 7 * 864e5)) < 120000, '기한 7일: inviteExp ≈ 지금 + 7일 (밀리초)', exp);
  await P.waitForFunction(() => document.querySelector('.ov.open [data-key="pm-exp"]').textContent.includes('7일 남았어요'));
  await closeSheets(P);
  await P.evaluate(id => FB.F.updateDoc(tripRef(id), { inviteExp: Date.now() - 60000 }), gid); // 기한이 지난 것처럼
  await P.waitForFunction(() => num(curTrip().inviteExp) < Date.now());
  const A = await quietDenied(async () => {
    const a = await open(ctx[5], `${invite2}&emu&as=ann`, 'Ann');
    await signedIn(a);
    await hasToast(a, '초대 링크가 만료됐거나');
    return a;
  });
  check(await A.evaluate(() => S.data.여행.length === 0), '기한이 지난 초대 링크로는 못 들어옴');
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="invite"]');
  await sheetReady(P, '.ov.open [data-key="inv-dead"]');
  check((await topText(P)).includes('초대 링크 기한이 지났어요') && !!(await P.$('.ov.open [data-key="inv-exp"] [data-exp="0"]')), '초대 창: ‘기한이 지났어요’ 한 줄 · 주인은 기한을 다시 고름(계속 · 7일)');
  await shotsAt(P, 'perm-invite-expired', 360, 640);
  check(await P.$$eval('.ov.open [data-exp]', l => l.length === 2 && l.every(b => b.getAttribute('aria-pressed') === 'false')), '기한이 지나면 ‘계속’ · ‘7일’ 둘 다 고르지 않은 모양');
  await tap(P, '.ov.open [data-exp="7"]');
  await until(async () => (await doc(`groups/${gid}`)).inviteExp > Date.now(), '지난 기한을 7일로 다시');
  await P.waitForFunction(() => !document.querySelector('.ov.open [data-key="inv-dead"]') && document.querySelector('.ov.open [data-exp="7"]').getAttribute('aria-pressed') === 'true');
  ok('기한이 지난 뒤 ‘7일’을 바로 누르면 다시 7일');
  await tap(P, '.ov.open [data-exp="0"]');
  await until(async () => !(await doc(`groups/${gid}`)).inviteExp, '기한 없음');
  await closeSheets(P);
  // 초대 링크 보기 관리자만 → 렉스에게는 친구 초대 줄이 없음
  await P.evaluate(id => setGroupField(id, ['perms', 'invite'], 'admin'), gid);
  await R.waitForFunction(() => permOf(curTrip(), 'invite') === 'admin');
  await tap(R, '[data-action="settings"]');
  await R.waitForSelector('.ov.open [data-act="members"]');
  check(!(await R.$('.ov.open [data-act="invite"]')), '초대 링크 보기가 관리자만이면 렉스의 설정에 ‘친구 초대’ 줄이 없음');
  await closeSheets(R);

  /* ══════════ 관리자 그만두기 · 주인이 새 주인을 고르고 나가기 ══════════ */
  await P.evaluate((id, r) => setAdmin(id, r, true), gid, rUid);
  await R.waitForFunction(() => isAdmin(curTrip()));
  await tap(R, '[data-action="settings"]');
  await tap(R, '.ov.open [data-act="members"]');
  await sheetReady(R, `.ov.open [data-mm="${rUid}"]`);
  await tap(R, `.ov.open [data-mm="${rUid}"]`);
  await sheetReady(R, '.ov.open [data-m="resign"]');
  await tap(R, '.ov.open [data-m="resign"]');
  await sheetReady(R, '.ov.open [data-ok]');
  await tap(R, '.ov.open [data-ok]');
  await hasToast(R, '관리자를 그만뒀어요');
  await until(async () => !((await doc(`groups/${gid}`)).admins || []).includes(rUid), 'admins 에서 렉스 빠짐');
  ok('렉스(관리자): 내 줄의 메뉴에서 관리자 그만두기 → admins 에서 빠짐');
  await closeSheets(R);
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="members"]');
  await sheetReady(P, '.ov.open [data-leave]');
  await tap(P, '.ov.open [data-leave]');
  await sheetReady(P, `.ov.open [data-m="${rUid}"]`);
  check((await topText(P)).includes('새 주인 고르기'), '주인이 나가기를 누르면 새 주인 고르기');
  await tap(P, `.ov.open [data-m="${rUid}"]`);
  await sheetReady(P, '.ov.open [data-ok]');
  await tap(P, '.ov.open [data-ok]');
  await hasToast(P, '주인을 넘기고 나갔어요');
  const gEnd = await until(async () => { const d = await doc(`groups/${gid}`); return d.owner === rUid && !d.memberUids.includes(pUid) ? d : null; }, '넘기고 나가기');
  check(!(gEnd.admins || []).includes(pUid), '넘기기(쓰기 1) → 나가기(쓰기 2): 렉스가 주인, 피아는 멤버 · 관리자에서 빠짐');
  await R.waitForFunction(() => isOwner(curTrip()));
  ok('렉스 화면: 새로고침 없이 주인이 됨');

  for (const p of [P, R, V, Z, B, A]) await p.close();
  for (const c of ctx) await c.close();
}
