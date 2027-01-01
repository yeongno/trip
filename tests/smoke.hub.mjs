// 스모크 테스트: 내 모임의 탭 · 즐겨찾기 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=hub
// 에뮬레이터 한 계정(하나 Hana): 여행 셋 · 간단 모임 둘 · 행사 하나
//   처음 탭(맨 앞 모임의 종류) → 탭 바꾸기 → 빈 ★ → 별 켜기(종류 탭 맨 위 · 지난 것도) → ★ 탭(종류 섞임 · 종류 태그) → 새로고침 뒤 유지
//   → 별 끄기 + 되돌리기 → 마지막 탭 기억 → 100개 제한(앱 · 규칙 거절 → 되돌림) → 내보내기에 fav
// 데모(?demo): 기억 · 빈 종류 탭의 ‘새 행사’ · 없는 모임 id 무시
// 화면 캡처: tests/shots/hub-*.png (360×640 · 430×932 라이트/다크), HUB_SHOTS 가 있으면 그 폴더에도
import { mkdirSync, copyFileSync } from 'node:fs';

export async function hubFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, text, signedIn, hasToast, closeSheets, onHub, toHub,
    shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep, SHOTS, join, quietDenied, openCard } = h;
  const until = async (fn, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && !(FB.meta.trips && FB.meta.trips.hasPendingWrites));
  const OUT = process.env.HUB_SHOTS || '';
  if (OUT) mkdirSync(OUT, { recursive: true });
  const shot = async (page, name) => {
    await page.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
    await page.evaluate(() => window.scrollTo(0, 0));
    for (const [w, hh] of [[360, 640], [430, 932]]) {
      await shotsAt(page, `hub-${name}`, w, hh);
      if (OUT) for (const s of ['light', 'dark']) copyFileSync(join(SHOTS, `hub-${name}-${w}x${hh}-${s}.png`), join(OUT, `${name}-${w}x${hh}-${s}.png`));
    }
  };
  const tabsOf = p => p.$$eval('#view .hub-tabs [role="tab"]', els => els.map(e => {
    const r = e.getBoundingClientRect();
    return { k: e.dataset.hub, sel: e.getAttribute('aria-selected') === 'true', label: (e.childNodes[0] && e.childNodes[0].nodeType === 3 ? e.childNodes[0].textContent : '').trim(),
      n: (e.querySelector('small') || {}).textContent || '', aria: e.getAttribute('aria-label') || '', star: !!e.querySelector('use[href="#i-star"]'), w: r.width, h: r.height, top: Math.round(r.top), fits: e.scrollWidth <= e.clientWidth };
  }));
  const cardsOf = p => p.$$eval('#view .gcard', els => els.map(e => ({ n: e.querySelector('.gc-t b').textContent, tag: e.querySelector('.gc-d .kb') ? e.querySelector('.gc-d .kb').textContent : '',
    fav: e.querySelector('.gc-fav').getAttribute('aria-pressed') === 'true', arch: e.classList.contains('arch') })));
  const names = cs => cs.map(c => c.n).join('|');
  const pickTab = async (p, k) => { await tap(p, `#view .hub-tabs [data-hub="${k}"]`); await p.waitForSelector(`#view .hub-tabs [data-hub="${k}"][aria-selected="true"]`); };
  const star = async (p, gid, on) => {
    await tap(p, `#view .gcard[data-key="g-${gid}"] .gc-fav`);
    await p.waitForFunction((id, v) => S.hub && favIds().includes(id) === v, {}, gid, on);
  };
  const favDoc = async uid => fields((await restGet(`users/${uid}`)).doc).fav || [];

  /* ══════════ 준비: 하나의 모임 여섯 (여행 셋 · 간단 모임 둘 · 행사 하나) ══════════ */
  const ctxH = await browser.createBrowserContext();
  const H = await open(ctxH, `${BASE}?emu&as=hana`, 'Hana');
  await signedIn(H);
  const gParty = await mkGroup(H, { 이름: '생일 파티', kind: 'event', 시작일: ymdOff(5) });
  const gBook = await mkGroup(H, { 이름: '독서 모임', kind: 'meetup', 시작일: ymdOff(10) });
  const gHike = await mkGroup(H, { 이름: '등산 모임', kind: 'meetup', 시작일: '' });
  const gJeju = await mkGroup(H, { 이름: '제주', kind: 'trip', 시작일: ymdOff(15), 종료일: ymdOff(17) });
  const gHawaii = await mkGroup(H, { 이름: '하와이', kind: 'trip', 시작일: ymdOff(30), 종료일: ymdOff(34) });
  const gPast = await mkGroup(H, { 이름: '지난 여행', kind: 'trip', 시작일: ymdOff(-40), 종료일: ymdOff(-36) });
  await H.waitForFunction(() => S.data.여행.length === 6);
  await settled(H);
  await toHub(H);
  const hUid = await H.evaluate(() => myUid());

  /* ══════════ 탭: 처음은 맨 앞 모임(생일 파티)의 종류 · 이름은 KINDS 에서 · 종류 탭 카드에는 태그 없음 ══════════ */
  let tabs = await tabsOf(H);
  check(tabs.map(t => t.k).join() === 'fav,trip,meetup,event,daily' && tabs.find(t => t.sel).k === 'event'
    && tabs[0].aria === '즐겨찾기' && tabs[0].star && !tabs[0].label && tabs.slice(1).map(t => `${t.label}${t.n}`).join() === '여행3,간단 모임2,행사1,일상0',
    '내 모임 탭: [별] [여행] [간단 모임] [행사] [일상] (별은 아이콘만 · aria-label 즐겨찾기, 종류 이름은 KINDS 에서 · 개수), 기억이 없고 즐겨찾기도 없으면 맨 앞 모임(생일 파티)의 종류', tabs);
  check(await H.evaluate(() => { const ts = document.querySelector('#view .hub-tabs'); return ts.getAttribute('role') === 'tablist' && ts.classList.contains('seg'); }), '탭은 나누기 선택(.seg) 부품 그대로, role=tablist · tab · aria-selected');
  let cards = await cardsOf(H);
  check(names(cards) === '생일 파티' && cards.every(c => !c.tag && !c.fav), '행사 탭: 행사만, 종류 탭 카드에는 종류 태그 없음 · 별은 꺼짐', cards);
  await H.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(150);
  tabs = await tabsOf(H);
  const favBtn = await H.$eval(`#view .gcard[data-key="g-${gParty}"] .gc-fav`, b => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height }; });
  check(tabs.every(t => t.h >= 44 && t.w >= 44 && t.fits && t.top === tabs[0].top) && favBtn.w >= 44 && favBtn.h >= 44,
    '360px: 탭 네 개가 한 줄 · 글자가 넘치지 않음 · 누르는 곳 44px 이상, 카드의 별도 44px 이상', { tabs, favBtn });
  await H.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await noSideScroll(H, '내 모임(행사 탭)');

  // 탭 바꾸기
  await pickTab(H, 'meetup');
  cards = await cardsOf(H);
  check(names(cards) === '독서 모임|등산 모임' && !(await H.$('#view .arch-tog')), '간단 모임 탭: 날짜순 → 날짜 없는 모임', cards);
  await pickTab(H, 'trip');
  cards = await cardsOf(H);
  check(names(cards) === '제주|하와이' && await H.$eval('#view .arch-tog', b => b.textContent.includes('보관함') && b.textContent.includes('1')), '여행 탭: 다가오는 여행 → 지난 여행은 접힌 보관함(1)', cards);

  // 빈 ★
  await pickTab(H, 'fav');
  const emptyFav = await text(H, '#view');
  check(emptyFav.includes('즐겨찾기한 모임이 없어요') && emptyFav.includes('별을 누르면 여기에 모여요') && !(await H.$('#view .gcard')) && !!(await H.$('#view .hub-empty .hub-how use[href="#i-star"]')),
    '빈 ★ 탭: 한 줄 + 별 누르는 법 (별 아이콘)', emptyFav.slice(0, 120));
  await noSideScroll(H, '내 모임(빈 ★ 탭)');
  await shot(H, 'fav-empty');

  /* ══════════ 별 켜기: 종류 탭 맨 위로 (지난 것도) ══════════ */
  await pickTab(H, 'meetup');
  await star(H, gHike, true);
  cards = await cardsOf(H);
  check(names(cards) === '등산 모임|독서 모임' && cards[0].fav && !cards[1].fav && await H.evaluate(() => S.hub),
    '간단 모임 탭: 별을 켠 등산 모임(날짜 없음)이 맨 위로, 별을 눌러도 모임은 열리지 않음', cards);
  await until(async () => (await favDoc(hUid)).includes(gHike), 'users/{uid}.fav 에 등산 모임');
  const hDoc = fields((await restGet(`users/${hUid}`)).doc);
  check(Array.isArray(hDoc.fav) && hDoc.fav.join() === gHike, 'Firestore: 즐겨찾기는 나에게만 users/{uid}.fav[] (모임 id)', hDoc.fav);

  await pickTab(H, 'trip');
  await star(H, gHawaii, true);
  await tap(H, '#view [data-action="arch-toggle"]');
  await H.waitForSelector(`#view .gcard.arch[data-key="g-${gPast}"]`);
  await tap(H, `#view .gcard[data-key="g-${gPast}"] [data-action="group-menu"]`);
  await sheetReady(H, '.ov.open [data-g="fav"]');
  check((await text(H, '.ov.open [data-g="fav"]')).includes('즐겨찾기에 넣기'), '카드 메뉴(⋯)에도 즐겨찾기에 넣기');
  await tap(H, '.ov.open [data-g="fav"]');
  await H.waitForFunction(id => favIds().includes(id) && !overlays.length, {}, gPast);
  await sleep(200);
  cards = await cardsOf(H);
  check(names(cards) === '하와이|지난 여행|제주' && cards[0].fav && cards[1].fav && cards[1].arch && !cards[2].fav && !(await H.$('#view .arch-tog')),
    '여행 탭: 즐겨찾기(하와이, 지난 여행)가 맨 위, 지난 여행은 보관함에서 올라옴(지난 모양 그대로), 나머지는 날짜순', cards);
  await noSideScroll(H, '내 모임(여행 탭, 즐겨찾기 맨 위)');
  await shot(H, 'trip-fav-top');

  /* ══════════ ★ 탭: 종류 섞어 지금 순서 + 종류 태그 ══════════ */
  await pickTab(H, 'fav');
  cards = await cardsOf(H);
  check(names(cards) === '하와이|등산 모임|지난 여행' && cards.map(c => c.tag).join() === '여행,간단 모임,여행' && cards.every(c => c.fav),
    '★ 탭: 즐겨찾기만 종류 섞어서 다가오는 → 날짜 없음 → 지난 것, 카드마다 종류 태그(여행 · 간단 모임)', cards);
  check(await H.$$eval('#view .gcard .gc-d .kb', els => els.every(e => e.querySelector('svg.i') && getComputedStyle(e).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(e).fontSize === '13px')), '종류 태그: 바탕 없는 글(13) + 선 아이콘');
  await noSideScroll(H, '내 모임(★ 탭)');
  await shot(H, 'fav');
  await settled(H);
  await until(async () => (await favDoc(hUid)).length === 3, 'fav 3개');

  // 새로고침 뒤: 고른 탭(★)과 즐겨찾기 그대로
  await H.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(H);
  await onHub(H);
  await H.waitForFunction(() => !!document.querySelector('#view .hub-tabs [data-hub="fav"][aria-selected="true"]') && document.querySelectorAll('#view .gcard').length === 3);
  cards = await cardsOf(H);
  check(names(cards) === '하와이|등산 모임|지난 여행' && await H.evaluate(() => loadLS('prefs', {}).hubTab === 'fav'), '새로고침해도 마지막 탭(★)과 즐겨찾기 그대로 (탭은 이 기기에 기억)', cards);

  /* ══════════ 별 끄기 (★ 탭에서 빠짐 → 되돌리기 → 다시 끄기) ══════════ */
  await star(H, gHike, false);
  await H.waitForFunction(id => !document.querySelector(`#view .gcard[data-key="g-${id}"]`), {}, gHike);
  await hasToast(H, '등산 모임을 즐겨찾기에서 뺐어요');
  await H.$eval('#toasts button', b => b.click());
  await H.waitForSelector(`#view .gcard[data-key="g-${gHike}"] .gc-fav[aria-pressed="true"]`);
  ok('★ 탭에서 별을 끄면 카드가 빠지고, 알림의 되돌리기로 다시 들어옴');
  await star(H, gHike, false);
  await H.waitForFunction(id => !document.querySelector(`#view .gcard[data-key="g-${id}"]`), {}, gHike);
  await until(async () => { const f = await favDoc(hUid); return f.length === 2 && !f.includes(gHike); }, 'fav 에서 등산 모임 빠짐');
  ok('별 끄기: users/{uid}.fav 에서 빠짐 (arrayRemove)');

  /* ══════════ 마지막 탭 기억 ══════════ */
  await pickTab(H, 'meetup');
  await H.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(H);
  await onHub(H);
  await H.waitForSelector('#view .hub-tabs [data-hub="meetup"][aria-selected="true"]');
  cards = await cardsOf(H);
  check(names(cards) === '독서 모임|등산 모임' && cards.every(c => !c.fav), '마지막으로 고른 탭(간단 모임)으로 다시 열림, 별을 끈 등산 모임은 날짜 순서 자리로', cards);

  /* ══════════ 100개 제한: 앱이 막고, 앱을 속여도 규칙이 거절 → 되돌림 ══════════ */
  // 새로고침 뒤 계정 문서를 다 읽은 다음에 (늦게 온 loadProfile 이 아래에서 손댄 FB.fav 를 서버 값으로 덮지 않게 — 전체 실행에서 에뮬레이터가 느릴 때)
  await H.waitForFunction(() => FR.profLoaded);
  const realFav = await H.evaluate(() => FB.fav.slice());
  // favAt: 새로고침 직후 늦게 도착한 프로필 읽기가 이 기기의 목록을 덮지 않게 (앱이 별을 누를 때 하는 것과 같게)
  await H.evaluate(() => { FB.fav = FB.fav.concat(Array.from({ length: FAV_MAX - FB.fav.length }, (_, i) => `gone-${i}`)); FB.favAt = Date.now(); render(); });
  await tap(H, `#view .gcard[data-key="g-${gBook}"] .gc-fav`);
  await hasToast(H, '즐겨찾기는 100개까지 넣을 수 있어요');
  check(await H.evaluate(id => !FB.fav.includes(id) && S.pending === 0, gBook) && (await cardsOf(H)).every(c => !c.fav), '즐겨찾기가 100개면 앱이 더 넣지 않음 (나간 모임의 id 도 개수에 셈, 화면에는 안 보임)');
  // 서버에는 100개, 이 기기는 예전 목록 → 별을 누르면 101개 쓰기 → 규칙 거절 → 이 모임만 되돌림
  await H.evaluate(async () => { const full = FB.fav.slice(); await FB.F.setDoc(FB.F.doc(FB.db, 'users', myUid()), { fav: full }, { merge: true }); });
  await H.evaluate(f => { FB.fav = f; FB.favAt = Date.now(); persist(); render(); }, realFav);
  await quietDenied(async () => {
    await tap(H, `#view .gcard[data-key="g-${gBook}"] .gc-fav`);
    await hasToast(H, '즐겨찾기를 저장하지 못해서 되돌렸어요');
  });
  await H.waitForFunction(id => !favIds().includes(id) && document.querySelector(`#view .gcard[data-key="g-${id}"] .gc-fav`).getAttribute('aria-pressed') === 'false', {}, gBook);
  check((await favDoc(hUid)).length === 100, '규칙: 101개째는 거절 → 화면은 별이 꺼진 상태로 되돌림 (서버는 100개 그대로)');
  await H.evaluate(async f => { await FB.F.setDoc(FB.F.doc(FB.db, 'users', myUid()), { fav: f }, { merge: true }); }, realFav);
  await until(async () => (await favDoc(hUid)).length === realFav.length, 'fav 정리');

  // 내보내기: 프로필의 fav 가 같이 들어감 (회원 탈퇴는 users 문서째 지움)
  const ex = await H.evaluate(async () => { const o = await buildExport(); return o.프로필 && o.프로필.fav; });
  check(Array.isArray(ex) && ex.includes(gHawaii) && ex.includes(gPast), '내 데이터 내보내기: 프로필에 즐겨찾기(fav) 목록이 들어감', ex);

  // 같은 종류 모임 두 개: 커버 따라가기 → 독립 선택 → 업로드 → 초기화.
  const art = '.ov.open.art-editor', artTap = sel => tap(H, `${art} ${sel}`);
  const editArt = async () => {
    await tap(H, '.hero-camera');
    await sheetReady(H, `${art} .art-grid`);
  };
  const saveArt = async () => {
    await artTap('[data-save]:not(:disabled)');
    await H.waitForSelector(art, { hidden: true });
    await settled(H);
  };
  const artDoc = async () => fields((await restGet(`groups/${gJeju}`)).doc);
  await openCard(H, gJeju);
  await editArt();
  await H.waitForFunction(() => [...document.querySelectorAll('.art-grid img')].every(i => i.naturalWidth));
  await noSideScroll(H, '모임 커버 선택');
  check(await H.$$eval('.art-grid img', items => items.length === 7 && items.some(i => i.getAttribute('src') === 'img/cover-daily.webp') && items.every(i => i.complete && i.naturalWidth)), '일상을 포함한 커버 기본 그림 일곱 장 로드');
  await artTap('[data-pick="camp"]');
  await artTap('[data-art="feedPhoto"]');
  await noSideScroll(H, '모임별 피드 사진 선택');
  check(!!await H.$('.art-view .jump-ring .camp'), '따로 고르기 전에는 피드 사진이 커버를 따라감');
  await artTap('[data-pick="rail"]');
  await artTap('[data-art="coverPhoto"]');
  await artTap('[data-pick="coast"]');
  await saveArt();
  let stored = await artDoc();
  check(stored.coverPhoto === 'coast' && stored.feedPhoto === 'rail' && !!await H.$('.hero-scene .coast'), '커버를 바꿔도 따로 고른 피드 사진은 유지');
  await toHub(H); await pickTab(H, 'trip');
  await H.reload({ waitUntil: 'domcontentloaded' }); await signedIn(H); await onHub(H);
  const ring = gid => `.jump[data-trip="${gid}"] .jump-ring`;
  check(!!await H.$(`${ring(gJeju)} .rail`) && !!await H.$(`${ring(gHawaii)} .trip`), '새로고침 뒤에도 같은 종류의 두 피드에 서로 다른 그림');
  await tap(H, `.gcard[data-key="g-${gJeju}"] .gc-more`);
  await tap(H, '.ov.open [data-g="group-art"]');
  await sheetReady(H, `${art} .art-grid`);
  await artTap('[data-pick="event"]');
  await artTap('.sheet-f [data-close]');
  await H.waitForSelector(art, { hidden: true });
  check((await artDoc()).coverPhoto === 'coast', '카드 메뉴에서 열고 취소하면 변경 없음');
  await openCard(H, gJeju);
  await editArt();
  const upload = async () => {
    const file = await H.$(`${art} input[type=file]`);
    await file.uploadFile(join(SHOTS, '../../img/welcome.webp'));
    await H.waitForSelector(`${art} [data-pick="up"][aria-pressed="true"]`);
    await H.$eval('.art-position input', el => {
      el.value = 75;
      for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
    });
  };
  await upload();
  await artTap('[data-art="feedPhoto"]');
  await upload();
  await saveArt();
  stored = await artDoc();
  const dims = await H.evaluate(async () => Promise.all([curTrip().coverPhoto, curTrip().feedPhoto].map(async url => {
    const i = new Image(); i.src = url; await i.decode(); return i.width / i.height;
  })));
  check(stored.coverPhoto.startsWith('data:image/') && stored.coverPhoto.length <= 96000 && stored.feedPhoto.startsWith('data:image/') && stored.feedPhoto.length <= 16000
    && Math.abs(dims[0] - 2.65) < 0.02 && dims[1] === 1, '올린 사진은 커버와 원형 피드에 맞춰 잘라서 저장', dims);
  await editArt();
  await artTap('[data-reset]');
  await artTap('[data-art="feedPhoto"]');
  await artTap('[data-reset]');
  await saveArt();
  stored = await artDoc();
  check(stored.coverPhoto === '' && stored.feedPhoto === '' && !!await H.$('.hero-scene .trip'), '기본 커버와 커버 따라가기로 되돌림');
  await tap(H, '#toasts [data-key="group-art"] button');
  await H.waitForSelector('.hero-scene .upload');
  await settled(H);
  stored = await artDoc();
  check(stored.coverPhoto.startsWith('data:image/') && stored.feedPhoto.startsWith('data:image/'), '사진 변경 되돌리기에서 커버와 피드 사진을 함께 복원');
  await H.close(); await ctxH.close();

  /* ══════════ 데모(?demo): 이 기기에 저장 · 빈 종류 탭 · 없는 모임 id 무시 ══════════ */
  const ctxD = await browser.createBrowserContext();
  const D = await open(ctxD, `${BASE}?demo`, 'hub-demo');
  await onHub(D);
  tabs = await tabsOf(D);
  check(tabs.find(t => t.sel).k === 'trip' && names(await cardsOf(D)) === '세부', '데모: 처음 탭은 맨 앞 모임(세부)의 종류 여행', tabs);
  const jump = await D.evaluate(() => {
    const target = S.data.여행.find(g => g.kind === 'meetup');
    const buttons = [...document.querySelectorAll('.feed-jumps .jump')];
    return { n: buttons.length, key: target.여행, index: buttons.findIndex(b => b.dataset.trip === target.여행) };
  });
  check(jump.n === 2 && jump.index >= 0, '데모: 여행 탭에서도 간단 모임 피드에 접근 가능', jump);
  await tap(D, `.feed-jumps .jump:nth-child(${jump.index + 1})`);
  await D.waitForFunction(k => !S.hub && S.trip === k && S.tab === 'feed' && document.querySelector('.post'), {}, jump.key);
  await toHub(D);
  check((await tabsOf(D)).find(t => t.sel).k === 'trip', '피드 바로가기에서 돌아오면 내 모임의 종류 탭 유지');
  await pickTab(D, 'event');
  const evEmpty = await text(D, '#view');
  check(evEmpty.includes('아직 행사가 없어요') && (await text(D, '#view .hub-empty [data-action="new-kind"]')) === '새 행사' && !(await D.$('#view .hub-empty .btn.primary')),
    '빈 행사 탭: 한 줄 + 그 종류 만들기 버튼(새 행사, 보조 버튼: 주 버튼은 맨 위 새 모임)', evEmpty.slice(0, 120));
  await noSideScroll(D, '내 모임(빈 종류 탭)');
  await shot(D, 'kind-empty');
  await tap(D, '#view [data-action="new-kind"]');
  await sheetReady(D, '.ov.open form[data-form="edit"] input[name="이름"]');
  check((await text(D, '.ov.open .sheet-h h3')) === '새 행사', '새 행사 버튼: 새 모임 만들기와 같은 폼(행사)');
  await closeSheets(D);
  await pickTab(D, 'meetup');
  const mid = await D.evaluate(() => S.data.여행.find(g => g.kind === 'meetup').id);
  await star(D, mid, true);
  await pickTab(D, 'fav');
  cards = await cardsOf(D);
  check(names(cards) === '3월 정기 모임' && cards[0].tag === '간단 모임' && await D.evaluate(id => loadLS('demoFav', []).includes(id) && loadLS('prefs', {}).demoHubTab === 'fav' && !('hubTab' in loadLS('prefs', {})), mid),
    '데모: 즐겨찾기 · 고른 탭은 이 기기에만 (로그인 모드의 기억과 따로)', cards);
  await D.evaluate(() => { saveLS('demoFav', loadLS('demoFav', []).concat('없는-모임')); render(); });
  await D.reload({ waitUntil: 'domcontentloaded' });
  await onHub(D);
  await D.waitForSelector('#view .hub-tabs [data-hub="fav"][aria-selected="true"]');
  check(names(await cardsOf(D)) === '3월 정기 모임', '데모: 새로고침 뒤에도 ★ 탭 · 즐겨찾기 그대로, 없는 모임의 id 는 무시');
  await D.close(); await ctxD.close();
}
