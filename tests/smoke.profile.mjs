// 스모크 테스트: 프로필(닉네임 · 사진) · 빈 화면 그림 · 스크롤바가 머리와 탭바를 가리지 않음 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=profile
// 에뮬레이터 세 계정: 유리(Yuri, 주인) · 지오(Jio) · 지나(Gina, 구글 사진이 있는 계정)
//   구글 사진 없는 계정의 기본값 = 기본 그림 av:0 → 내 모임 머리의 얼굴 → 프로필 창(? · 44px · 가로 스크롤 없음)
//   → 기본 그림 고르기 → 지오 화면(홈 얼굴 · 피드 글 머리)이 바뀜 · 계정 문서 · 공개 프로필 → 설정의 계정 줄 → 사진 올리기(작은 PNG → 96px data URL, 6,000자 안)
//   → 규칙이 큰 사진 · 다른 모양을 거부 → 닉네임 바꾸기 → 지나: 구글 사진이 기본값 → 기본 그림 → 구글 사진으로 돌아가기
//   → 빈 화면 그림 넷(내 모임 · 일정 · 정산 · 피드)이 시스템 · 앱 테마에 맞는 한 장 → 스크롤바(1280 · 470 데스크톱 폭): 길이 머리 아래 ~ 탭바 위
//   → 탭바: 안전 영역까지 한 면 · 대비(안 A · B) · 안드로이드 앱의 시스템 막대 밝기(가짜 다리)
// 화면 캡처: tests/shots/profile-*.png (360×640 라이트/다크), PROFILE_SHOTS 가 있으면 그 폴더에도
import puppeteer from 'puppeteer-core';
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { BLOCK_REAL_HOSTS, guardBrowser, guardPage } from './guard.mjs';

export async function profileFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, helpText, text, signedIn, hasToast, goTab, closeSheets, onHub, toHub,
    shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep, denied, png, SHOTS, join } = h;
  const OUT = process.env.PROFILE_SHOTS || '';
  if (OUT) mkdirSync(OUT, { recursive: true });
  const shot = async (page, name) => {
    await page.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
    await shotsAt(page, `profile-${name}`, 360, 640);
    if (OUT) for (const s of ['light', 'dark']) copyFileSync(join(SHOTS, `profile-${name}-360x640-${s}.png`), join(OUT, `${name}-360x640-${s}.png`));
  };
  const doc = async path => { const r = await restGet(path); return r.status === 200 ? fields(r.doc) : null; };
  const until = async (fn, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  /** 화면(#view 또는 sel)의 얼굴 그림 주소들 */
  const faceSrcs = (p, sel = '#view') => p.$$eval(`${sel} .pav img`, els => els.map(e => e.getAttribute('src')));
  const openProfileVia = async (p, how) => {
    if (how === 'head') { await toHub(p); await tap(p, '#me-btn'); }
    else { await tap(p, '[data-action="settings"]'); await sheetReady(p, '.ov.open button.acct[data-act="profile"]'); await tap(p, '.ov.open button.acct[data-act="profile"]'); }
    await sheetReady(p, '.ov.open .av-grid');
  };
  const tiles = p => p.$$eval('.ov.open .av-o', els => els.map(e => ({ k: e.dataset.pick, on: e.getAttribute('aria-checked') === 'true', role: e.getAttribute('role'), label: e.getAttribute('aria-label'), tab: e.tabIndex })));

  /* ══════════ 준비: 유리가 간단 모임을 만들고 지오가 초대 링크로 ══════════ */
  const [ctxY, ctxJ, ctxG] = await Promise.all([1, 2, 3].map(() => browser.createBrowserContext()));
  const Y = await open(ctxY, `${BASE}?emu&as=yuri`, 'Y');
  await signedIn(Y);
  await onHub(Y);
  const gid = await mkGroup(Y, { 이름: '사진 모임', kind: 'meetup', 시작일: ymdOff(9), modules: ['plan', 'feed', 'money', 'rsvp'] });
  await Y.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  const invite = await Y.evaluate(id => inviteURL(groupById(id)), gid);
  const J = await open(ctxJ, `${invite}&emu&as=jio`, 'J');
  await signedIn(J);
  await J.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await Y.waitForFunction(id => (groupById(id).memberUids || []).length === 2, {}, gid);
  const [yUid, jUid] = await Promise.all([Y, J].map(p => p.evaluate(() => myUid())));
  // 유리의 피드 글 하나 (지오 화면의 글 머리 얼굴을 보려고)
  await Y.evaluate(id => openGroup(id), gid);
  await Y.waitForFunction(id => !S.hub && S.trip === id && FB.loaded.has(id), {}, gid);
  await Y.evaluate(() => createRow('피드', { 작성자: getMe(), 본문: 'YUNA-POST', 좋아요: '', 작성시각: isoLocal(), 수정시각: '', 토픽: '', 사진정보: '', uid: myUid(), 좋아요uids: [] }));

  /* ══════════ 1. 기본값: 구글 사진이 없는 계정 = 기본 그림 av:0 (모임 people · 공개 프로필 · 계정 문서) ══════════ */
  await until(async () => ((await doc(`groups/${gid}`)) || {}).people?.[yUid]?.photo === 'av:0' && ((await doc(`profiles/${yUid}`)) || {}).photo === 'av:0', '유리의 기본 그림');
  const yUser = await doc(`users/${yUid}`);
  check(await Y.evaluate(() => myPhoto() === 'av:0' && !FB.pic) && yUser.photo === 'av:0' && !yUser.photoOwn,
    '구글 사진이 없는 새 계정: 프로필 사진 기본값 = 기본 그림 av:0 (모임 people · 공개 프로필 · 계정 문서, 내가 고른 것 아님)', yUser);

  /* ══════════ 2. 내 모임 머리의 내 얼굴 → 프로필 창 ══════════ */
  await toHub(Y);
  await Y.waitForSelector('#me-btn:not([hidden]) .pav img');
  const head = await Y.$eval('#me-btn', b => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, src: b.querySelector('img').getAttribute('src'), label: b.getAttribute('aria-label'), alt: b.querySelector('img').getAttribute('alt') }; });
  check(head.w >= 44 && head.h >= 44 && head.src === 'img/avatars/a0.webp' && head.label === '프로필: Yuri' && head.alt === '',
    '내 모임 머리 오른쪽에 내 얼굴(기본 그림) 버튼: 44px 이상 · aria-label ‘프로필: 이름’ · 그림은 장식(alt 없음)', head);
  await openProfileVia(Y, 'head');
  let ts = await tiles(Y);
  check(ts.map(t => t.k).join() === 'av:0,av:1,av:2,av:3,av:4,av:5' && ts.filter(t => t.on).map(t => t.k).join() === 'av:0' && ts.every(t => t.role === 'radio')
    && ts.filter(t => t.tab === 0).length === 1 && await Y.$eval('.ov.open .av-grid', g => g.getAttribute('role') === 'radiogroup' && !!g.getAttribute('aria-labelledby'))
    && await Y.$eval('.ov.open input[name="nick"]', i => i.value === 'Yuri' && i.maxLength === 20) && !(await Y.$('.ov.open [data-pick="g"]')),
    '프로필 창: 닉네임 칸 + 사진 고르기(기본 그림 6개, 고르기 묶음 role=radiogroup · 탭 멈춤 하나) · 지금은 av:0 · 구글 사진이 없으면 구글 칸 없음', ts);
  check(ts.map(t => t.label).join('|') === '기본 그림, 사람|기본 그림, 여행 가방|기본 그림, 비행기|기본 그림, 야자수|기본 그림, 산|기본 그림, 카메라', '기본 그림마다 읽는 이름', ts.map(t => t.label));
  const help = await helpText(Y, '.ov.open .sheet-h [data-help]');
  check(help.includes('닉네임') && help.includes('원본은 남기지 않아요') && !/[·•—–]/.test(help), '프로필 창 ?: 닉네임 · 사진 안내(원본은 남기지 않음), 쓰지 않는 문구 없음', help);
  check(!/[·•—–]/.test(await text(Y, '.ov.open .sheet')), '프로필 창 글에 · 대시 없음');
  await noSideScroll(Y, '프로필 창');
  await shot(Y, 'sheet');
  // 키보드: 화살표로 옮기면 그 그림이 골라짐
  await Y.focus('.ov.open .av-o[aria-checked="true"]');
  await Y.keyboard.press('ArrowRight');
  check(await Y.evaluate(() => document.activeElement.dataset.pick === 'av:1' && document.activeElement.getAttribute('aria-checked') === 'true'), '키보드: 화살표로 옆 그림을 고름(초점도 따라감)');

  /* ══════════ 3. 기본 그림(비행기) 고르기 → 저장 → 지오 화면의 얼굴이 바뀜 ══════════ */
  await tap(Y, '.ov.open [data-pick="av:2"]');
  check(await Y.$eval('.ov.open [data-face] img', i => i.getAttribute('src')) === 'img/avatars/a2.webp', '고르면 위의 큰 얼굴이 바로 그 그림');
  await tap(Y, '.ov.open [data-save]');
  await hasToast(Y, '프로필 사진을 바꿨어요');
  await until(async () => ((await doc(`groups/${gid}`)) || {}).people?.[yUid]?.photo === 'av:2', '모임 people 에 av:2');
  const yU2 = await doc(`users/${yUid}`), yP2 = await doc(`profiles/${yUid}`);
  check(yU2.photo === 'av:2' && yU2.photoOwn === true && yP2.photo === 'av:2', '저장: 계정 문서(photoOwn) · 공개 프로필 · 모임 people 이 모두 av:2', { yU2, yP2 });
  await Y.waitForFunction(() => document.querySelector('#me-btn img').getAttribute('src') === 'img/avatars/a2.webp');
  await J.waitForFunction(() => [...document.querySelectorAll('#view .hero-people .pav img')].some(i => i.getAttribute('src') === 'img/avatars/a2.webp'));
  await goTab(J, 'feed');
  await J.waitForFunction(() => { const c = [...document.querySelectorAll('#view .post')].find(p => p.textContent.includes('YUNA-POST')); return c && c.querySelector('.post-h .pav img') && c.querySelector('.post-h .pav img').getAttribute('src') === 'img/avatars/a2.webp'; });
  ok('지오 화면: 홈의 함께하는 얼굴 · 피드 글 머리의 유리 얼굴이 비행기 그림으로 바뀜 (같은 얼굴 함수)');
  await goTab(J, 'home');

  /* ══════════ 4. 설정 → 계정 줄 → 사진 올리기 (작은 PNG → 96px WebP data URL, 6,000자 안) ══════════ */
  await openProfileVia(Y, 'settings');
  const img = join(tmpdir(), `uritrip-profile-${Date.now()}.png`);
  writeFileSync(img, png(640, 400));
  await (await Y.$('.ov.open .prof-up input[type=file]')).uploadFile(img);
  await Y.waitForSelector('.ov.open [data-pick="up"][aria-checked="true"]');
  const up = await Y.$eval('.ov.open [data-pick="up"] img', async i => { const src = i.getAttribute('src'); const im = new Image(); im.src = src; await im.decode(); return { src, w: im.naturalWidth, h: im.naturalHeight }; });
  check(/^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(up.src) && up.src.length <= 6000 && up.w === up.h && up.w <= 96 && up.w >= 64,
    `사진 올리기: 가운데를 정사각형으로 잘라 ${up.w}px ${up.src.slice(5, 15)} data URL (${up.src.length}자, 6,000자 안) · 올린 사진 칸이 생기고 골라짐`, { len: up.src.length, w: up.w, h: up.h });
  ts = await tiles(Y);
  check(ts.map(t => t.k).join() === 'up,av:0,av:1,av:2,av:3,av:4,av:5', '올린 사진 칸은 기본 그림 앞', ts.map(t => t.k));
  await noSideScroll(Y, '프로필 창(올린 사진)');
  await tap(Y, '.ov.open [data-save]');
  await until(async () => String(((await doc(`groups/${gid}`)) || {}).people?.[yUid]?.photo || '').startsWith('data:image/'), '모임 people 에 올린 사진');
  check((await doc(`groups/${gid}`)).people[yUid].photo === up.src && (await doc(`profiles/${yUid}`)).photo === up.src && (await doc(`users/${yUid}`)).photoOwn === true,
    '올린 사진은 그 작은 data URL 그대로 모임 people · 공개 프로필 · 계정 문서에 (원본은 어디에도 없음)');
  await J.waitForFunction(src => [...document.querySelectorAll('#view .hero-people .pav img')].some(i => i.getAttribute('src') === src), {}, up.src);
  ok('지오 화면의 유리 얼굴이 올린 사진으로 바뀜');
  await J.evaluate(() => openMembers());
  await sheetReady(J, '.ov.open .mem-row');
  check((await faceSrcs(J, '.ov.open')).includes(up.src), '지오의 함께하는 사람 창에도 유리의 올린 사진');
  await shot(J, 'faces-members');
  await closeSheets(J);
  await shot(J, 'faces-home');

  /* ══════════ 5. 규칙: 사진 칸은 세 모양만 (화면이 아니라 규칙이 막음) ══════════ */
  const bad = await denied(Y, async id => {
    const { F, db } = FB, me = myUid(), out = [];
    for (const photo of [`data:image/webp;base64,${'A'.repeat(7000)}`, 'data:image/png;base64,AAAA', 'av:9', 'http://x.example/a.png']) {
      try { await F.updateDoc(F.doc(db, 'groups', id), new F.FieldPath('people', me), { name: getMe(), photo }); out.push('ok'); } catch (e) { out.push(e.code); }
      try { await F.setDoc(F.doc(db, 'profiles', me), { name: getMe(), photo }); out.push('ok'); } catch (e) { out.push(e.code); }
    }
    return out;
  }, gid);
  check(bad.every(c => c === 'permission-denied'), '규칙: 6,000자 넘는 사진 · PNG data URL · 없는 기본 그림 · http 주소는 모임 people · 공개 프로필 모두 거부', bad);

  /* ══════════ 6. 닉네임 바꾸기 (프로필 창) → 지오 화면 ══════════ */
  await openProfileVia(Y, 'head');
  await Y.$eval('.ov.open input[name="nick"]', i => { i.value = ''; });
  await tap(Y, '.ov.open [data-save]');
  await Y.waitForSelector('.ov.open .field.invalid .f-err');
  check((await text(Y, '.ov.open .f-err')) === '닉네임을 입력해 주세요.', '빈 닉네임: 칸 아래 오류, 창은 그대로');
  await Y.type('.ov.open input[name="nick"]', '유리');
  await tap(Y, '.ov.open [data-save]');
  await hasToast(Y, '이제 유리로 남겨요');
  await J.waitForFunction(() => memberList(curTrip()).some(m => m.name === '유리'));
  check((await doc(`groups/${gid}`)).people[yUid].name === '유리' && (await doc(`profiles/${yUid}`)).name === '유리' && (await doc(`groups/${gid}`)).people[yUid].photo === up.src,
    '닉네임 바꾸기: 모임 people · 공개 프로필의 이름만 바뀌고 사진은 그대로, 지오 화면에도 ‘유리’');
  await Y.waitForFunction(() => document.querySelector('#me-btn').getAttribute('aria-label') === '프로필: 유리');

  /* ══════════ 7. 구글 사진이 있는 계정: 기본값 = 구글 사진 → 기본 그림 → 구글 사진으로 돌아가기 ══════════ */
  const GPIC = 'https://uritrip.test/g/gina.png';
  const G = await open(ctxG, `${BASE}?emu`, 'G', '', { seed: false });
  await G.setRequestInterception(true);
  const gpng = png(48, 48);
  G.on('request', r => (r.url() === GPIC ? r.respond({ status: 200, contentType: 'image/png', body: gpng }) : r.continue()));
  await G.waitForFunction(() => FB.A && FB.auth);
  await G.evaluate(pic => FB.A.signInWithCredential(FB.auth, FB.A.GoogleAuthProvider.credential(JSON.stringify({ sub: 'gina', email: 'gina@example.com', email_verified: true, name: 'Gina', picture: pic }))), GPIC);
  await signedIn(G);
  await onHub(G);
  const gUid = await G.evaluate(() => myUid());
  check(await G.evaluate(p => FB.user.photoURL === p && myPhoto() === p && !FB.pic, GPIC), '구글 사진이 있는 계정: 기본값은 구글 사진');
  await until(async () => ((await doc(`profiles/${gUid}`)) || {}).photo === GPIC, '지나의 공개 프로필 = 구글 사진');
  await G.waitForSelector(`#me-btn img[src="${GPIC}"]`);
  // 빈 내 모임 그림 (모임이 하나도 없는 계정)
  await G.waitForSelector('#view .hub-empty .e-art');
  await shot(G, 'empty-hub');
  await openProfileVia(G, 'head');
  ts = await tiles(G);
  check(ts[0].k === 'g' && ts[0].on && ts[0].label === 'Google 계정 사진' && ts.length === 7, '프로필 창: 맨 앞 칸이 구글 계정 사진(골라져 있음) + 기본 그림 6개', ts);
  await tap(G, '.ov.open [data-pick="av:4"]');
  await tap(G, '.ov.open [data-save]');
  await until(async () => { const u = await doc(`users/${gUid}`); return u && u.photo === 'av:4' && u.photoOwn === true; }, '지나가 고른 기본 그림');
  await G.waitForSelector('#me-btn img[src="img/avatars/a4.webp"]');
  // 새로고침해도 고른 그림 그대로 (계정 문서의 photoOwn)
  await G.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(G);
  await G.waitForSelector('#me-btn img[src="img/avatars/a4.webp"]');
  await G.evaluate(() => { localStorage.removeItem('uritrip:v1:pic'); }); // 다른 기기처럼: 이 기기에 기억이 없어도 계정 문서에서
  await G.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(G);
  await G.waitForFunction(() => myPhoto() === 'av:4' && document.querySelector('#me-btn img') && document.querySelector('#me-btn img').getAttribute('src') === 'img/avatars/a4.webp');
  ok('새로고침 · 기기에 기억이 없어도(다른 기기) 고른 그림이 계정 문서에서 그대로 (구글 사진으로 되돌아가지 않음)');
  await openProfileVia(G, 'head');
  await tap(G, '.ov.open [data-pick="g"]');
  await tap(G, '.ov.open [data-save]');
  await until(async () => { const u = await doc(`users/${gUid}`), p = await doc(`profiles/${gUid}`); return u && u.photo === GPIC && u.photoOwn === false && p && p.photo === GPIC; }, '구글 사진으로 돌아감');
  await G.waitForSelector(`#me-btn img[src="${GPIC}"]`);
  check(await G.evaluate(() => !FB.pic), '구글 사진으로 돌아가기: 계정 문서 photoOwn = 거짓 · 사진 = 구글 주소, 공개 프로필 · 머리 얼굴도 구글 사진');

  /* ══════════ 8. 빈 화면 그림: 일정 · 정산 · 피드 · 내 모임 (시스템 테마 + 앱의 수동 테마) ══════════ */
  // 유리의 새 간단 모임(내용 없음)
  const eid = await mkGroup(Y, { 이름: '빈 모임', kind: 'meetup', 시작일: '', modules: ['plan', 'feed', 'money'] }); // 날짜가 없는 새 모임: 일정 0개 빈 화면
  await Y.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, eid);
  await Y.evaluate(id => openGroup(id), eid);
  await Y.waitForFunction(id => !S.hub && S.trip === id && FB.loaded.has(id), {}, eid);
  const artState = p => p.$$eval('#view .e-art', els => els.map(a => {
    const l = a.querySelector('img.e-l'), d = a.querySelector('img.e-d');
    const vis = el => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
    return { l: vis(l), d: vis(d), ls: l.getAttribute('src'), ds: d.getAttribute('src'), alt: l.getAttribute('alt') === '' && d.getAttribute('alt') === '', lazy: l.loading === 'lazy' && d.loading === 'lazy', hidden: a.getAttribute('aria-hidden'), w: Math.round(a.getBoundingClientRect().width) };
  }));
  const scheme = v => Y.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: v }]);
  const theme = v => Y.evaluate(t => { S.theme = t; applyTheme(); }, v);
  for (const [tab, k] of [['plan', 'plan'], ['money', 'money'], ['feed', 'feed']]) {
    await goTab(Y, tab);
    await Y.waitForSelector('#view .empty .e-art');
    const res = {};
    for (const [sc, th, want] of [['light', 'auto', 'l'], ['dark', 'auto', 'd'], ['light', 'dark', 'd'], ['dark', 'light', 'l']]) {
      await scheme(sc); await theme(th); await sleep(80);
      const a = (await artState(Y))[0];
      res[`${sc}/${th}`] = a;
      if (!(a && a[want] && !a[want === 'l' ? 'd' : 'l'] && a.ls === `img/empty/${k}.webp` && a.ds === `img/empty/${k}-dark.webp` && a.alt && a.lazy && a.hidden === 'true' && a.w >= 160 && a.w <= 200)) {
        throw new Error(`확인 실패: ${tab} 빈 화면 그림 (${sc} 시스템 · ${th} 앱 테마) ${JSON.stringify(a)}`);
      }
    }
    await scheme('light'); await theme('auto');
    ok(`${tab} 빈 화면: 그림(폭 160~200, 장식 alt="" · lazy)이 문구 위에, 시스템 라이트/다크 · 앱 테마(다크/라이트)에 맞는 한 장만 보임`);
    await shot(Y, `empty-${tab}`);
  }
  await theme('auto');

  /* ══════════ 9. 스크롤바: 문서 스크롤바의 길이 머리 아래 ~ 탭바 위 (마우스 기기) ══════════ */
  // 변수: 머리 높이 --top-h · 탭바 높이 --bar-h 가 실제 높이와 같음 (내 모임은 탭바 없음 = 0)
  await Y.evaluate(id => openGroup(id), gid);
  await Y.waitForFunction(id => !S.hub && S.trip === id, {}, gid);
  const vars = await Y.evaluate(() => { const cs = getComputedStyle(document.documentElement); return { top: parseFloat(cs.getPropertyValue('--top-h')), bar: parseFloat(cs.getPropertyValue('--bar-h')), topH: document.querySelector('#top').offsetHeight, barH: document.querySelector('#tabbar').offsetHeight }; });
  check(vars.top === vars.topH && vars.bar === vars.barH && vars.bar > 50, '모임 안: --top-h = 머리 높이, --bar-h = 탭바 높이', vars);
  await toHub(Y);
  check(await Y.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) === 0), '내 모임(탭바 없음): --bar-h = 0');
  // 스크롤바가 보이는 브라우저(데스크톱)에서 실제 그림으로: 오른쪽 스크롤바 띠의 머리 · 탭바 높이에는 스크롤바가 없음
  const exe = browser.process() && browser.process().spawnfile;
  const B2 = await puppeteer.launch({ executablePath: exe, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--no-first-run', `--host-resolver-rules=${BLOCK_REAL_HOSTS}`] });
  guardBrowser(B2);
  try {
    const D = await B2.newPage();
    guardPage(D, 'desk');
    const errs = [];
    D.on('pageerror', e => errs.push(e.message));
    await D.setViewport({ width: 1280, height: 800 });
    await D.goto(`${BASE}?emu&as=yuri`, { waitUntil: 'domcontentloaded' });
    await D.waitForFunction(() => !document.querySelector('#app').hidden && FB.user && FB.tripsLoaded);
    await D.evaluate(id => openGroup(id), gid);
    await D.waitForFunction(id => !S.hub && S.trip === id && FB.loaded.has(id), {}, gid);
    // 길게: 일정 30개
    const days = [10, 11, 12, 13, 14, 15].map(ymdOff);
    await D.evaluate(days => { for (let i = 0; i < 30; i++) createRow('일정', { 날짜: days[i % 6], 시간: '', 분류: '기타', 제목: `긴 목록 ${i + 1}`, 장소: '', 메모: '', 순서: i + 1 }); }, days);
    await D.evaluate(() => { const b = document.querySelector('#tabbar [data-tab="plan"]'); b.click(); });
    await D.waitForFunction(() => document.documentElement.scrollHeight > innerHeight * 2);
    const strip = async (w, hgt, name, pos) => {
      await D.setViewport({ width: w, height: hgt });
      await sleep(250);
      await D.evaluate(f => window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * f), pos);
      await sleep(250);
      const m = await D.evaluate(() => ({ sb: innerWidth - document.documentElement.clientWidth, top: document.querySelector('#top').offsetHeight, bar: document.querySelector('#tabbar').offsetHeight, vh: innerHeight }));
      const b64 = await D.screenshot({ encoding: 'base64' });
      if (OUT) writeFileSync(join(OUT, `${name}.png`), Buffer.from(b64, 'base64'));
      writeFileSync(join(SHOTS, `profile-${name}.png`), Buffer.from(b64, 'base64'));
      // 스크롤바 띠(오른쪽 m.sb 픽셀)의 줄마다 ‘바탕과 다른 색이 있는지’
      const rows = await D.evaluate(async (b64, sb) => {
        const im = new Image(); im.src = `data:image/png;base64,${b64}`; await im.decode();
        const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
        const x = c.getContext('2d'); x.drawImage(im, 0, 0);
        const scale = im.width / innerWidth, d = x.getImageData(Math.round(im.width - sb * scale), 0, Math.round(sb * scale), im.height).data, W = Math.round(sb * scale);
        const out = [];
        for (let y = 0; y < im.height; y++) { let mn = 765, mx = 0; for (let i = 0; i < W; i++) { const k = (y * W + i) * 4, s = d[k] + d[k + 1] + d[k + 2]; mn = Math.min(mn, s); mx = Math.max(mx, s); } out.push(mx - mn > 30 || mn < 600 ? 1 : 0); }
        return { rows: out, scale };
      }, b64, m.sb);
      const ys = rows.rows.map((v, y) => (v ? y / rows.scale : -1)).filter(y => y >= 0);
      return { ...m, first: ys.length ? Math.round(Math.min(...ys)) : -1, last: ys.length ? Math.round(Math.max(...ys)) : -1, n: ys.length };
    };
    // 맨 위 · 가운데 · 맨 아래로 스크롤했을 때 손잡이가 그려진 곳: 맨 위에서는 머리 바로 아래에서 시작, 맨 아래에서는 탭바 바로 위에서 끝 (길의 여백이 먹음)
    for (const [w, hgt] of [[1280, 800], [470, 800]]) {
      const at = {};
      for (const [k, f] of [['top', 0], ['mid', 0.5], ['end', 1]]) at[k] = await strip(w, hgt, `scrollbar-${w}x${hgt}${k === 'mid' ? '' : `-${k}`}`, f);
      const s = at.mid;
      check(s.sb > 0 && Object.values(at).every(a => a.n > 20 && a.first >= a.top - 1 && a.last <= a.vh - a.bar + 1) && at.top.first <= s.top + 4 && at.end.last >= s.vh - s.bar - 4,
        `데스크톱 ${w}×${hgt}: 스크롤바(${s.sb}px)의 손잡이가 머리(${s.top}px) 아래 ~ 탭바(${s.bar}px) 위에서만 움직임 (맨 위 ${at.top.first}px부터 · 맨 아래 ${at.end.last}px까지)`, at);
    }
    check(!errs.length, '데스크톱 페이지 오류 없음', errs);
  } finally { await B2.close(); }

  /* ══════════ 10. 탭바: 본문과 다른 불투명한 한 면 (아래 안전 영역까지) · 두 안의 대비 · 안드로이드 앱의 시스템 막대 밝기 ══════════ */
  const media = (p, scheme) => p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: scheme }]);
  await Y.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await Y.evaluate(id => openGroup(id), gid);
  await Y.waitForFunction(id => !S.hub && S.trip === id && !document.querySelector('#tabbar').hidden, {}, gid);
  const cdp = await Y.createCDPSession();
  const inset = bottom => cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: bottom ? { bottom, bottomMax: bottom } : {} });
  const barAt = async bottom => {
    await inset(bottom); await sleep(200);
    return Y.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      const b = document.querySelector('#tabbar'), r = b.getBoundingClientRect(), t = b.querySelector('.tab').getBoundingClientRect(), under = document.elementFromPoint(195, innerHeight - 2);
      return { gap: innerHeight - r.bottom, left: r.left, right: innerWidth - r.right, h: b.offsetHeight, tabBottom: innerHeight - t.bottom, mine: b.contains(under), barH: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) };
    });
  };
  const b0 = await barAt(0), b48 = await barAt(48);
  check([b0, b48].every(b => b.gap === 0 && b.left === 0 && b.right === 0 && b.mine && b.barH === b.h) && b48.h === b0.h + 48 && b48.tabBottom >= 48, '탭바: 화면 맨 아래까지 한 면(안전 영역 48px 도 같은 바), 탭은 그 위, --bar-h 가 따라감', { b0, b48 });
  // 아래 동작 줄이 없는 창: 마지막 줄이 안전 영역 위에
  await Y.evaluate(() => openMoreTabs());
  await sheetReady(Y, '.ov.open [data-k="modules"]'); await sleep(350);
  const last = await Y.evaluate(() => { const o = document.querySelector('.ov.open'), sc = o.querySelector('.scrim').getBoundingClientRect(); return { room: innerHeight - o.querySelector('[data-k="modules"]').getBoundingClientRect().bottom, scrim: sc.bottom === innerHeight && sc.top === 0, z: +getComputedStyle(o).zIndex > +getComputedStyle(document.querySelector('#tabbar')).zIndex }; });
  check(last.room >= 48 && last.scrim && last.z, '더보기 창: 마지막 줄이 안전 영역 위, 가림막이 탭바와 안전 영역까지 덮음', last);
  await closeSheets(Y);
  // 탭바 없는 내 모임: 버튼 세 개짜리(48)는 바탕으로 덮고, 제스처 줄(24)은 그대로
  const strip2 = async b => { await inset(b); await sleep(150); return Y.evaluate(() => parseFloat(getComputedStyle(document.body, '::after').height)); };
  const st = [await strip2(0), await strip2(24), await strip2(34), await strip2(48)];
  check(st.join() === '0,0,0,48', '안전 영역이 버튼 세 개짜리 크기일 때만 맨 아래를 화면 바탕으로 덮음', st);
  await inset(0);
  // 대비: 두 안(A 테마를 따름 · B 늘 어두움) × 라이트/다크에서 글자 4.5:1 · 표시와 배지 3:1 이상
  const low = [];
  for (const v of ['', 'dark']) for (const scheme of ['light', 'dark']) {
    await media(Y, scheme);
    const c = await Y.evaluate(v => {
      const root = document.documentElement; if (v) root.dataset.bar = v; else delete root.dataset.bar;
      const cs = getComputedStyle(root), hex = n => cs.getPropertyValue(n).trim();
      const lum = h => { const a = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; };
      const r = (a, b) => { const [x, y] = [lum(hex(a)), lum(hex(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const bg = getComputedStyle(document.querySelector('#tabbar')).backgroundColor;
      const out = { ink: r('--bar-ink', '--bar'), muted: r('--bar-muted', '--bar'), mark: r('--bar-mark', '--bar'), badge: r('--bar-on-mark', '--bar-mark'), opaque: /^rgb\(/.test(bg), differs: hex('--bar') !== hex('--bg') && hex('--bar') !== hex('--surface') || r('--bar-line', '--bg') >= 3 };
      delete root.dataset.bar;
      return out;
    }, v);
    if (!(c.ink >= 4.5 && c.muted >= 4.5 && c.badge >= 4.5 && c.mark >= 3 && c.opaque && c.differs)) low.push([v || 'A', scheme, c]);
  }
  await media(Y, 'light');
  check(!low.length, '탭바 대비: 두 안 × 라이트/다크에서 고른 탭 · 안 고른 탭 · 배지 글자 4.5:1, 표시 막대 3:1 이상 · 불투명', low);
  // 안드로이드 앱 흉내(가짜 Capacitor 다리): 시스템 막대의 위 · 아래 아이콘 밝기가 화면을 따라감. 마지막으로 보낸 값만 봄
  const N = await browser.newPage(); // 데모 모드라 계정 없음
  guardPage(N, 'native');
  try {
    const nErr = []; N.on('pageerror', e => nErr.push(e.message));
    await N.evaluateOnNewDocument(() => {
      window.barCalls = [];
      const any = new Proxy({}, { get: () => () => Promise.resolve({}) });
      window.Capacitor = { isNativePlatform: () => true, Plugins: new Proxy({ SystemBars: { setStyle: o => { barCalls.push(o); return Promise.resolve(); } } }, { get: (t, k) => t[k] || any }) };
    });
    await N.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await media(N, 'light');
    await N.goto(`${BASE}?demo`, { waitUntil: 'load' });
    const bars = () => N.evaluate(() => ['StatusBar', 'NavigationBar'].map(b => (barCalls.filter(c => c.bar === b).pop() || {}).style).join('/'));
    const seen = {};
    seen.hub = await bars();
    await N.evaluate(() => { document.documentElement.dataset.bar = 'dark'; S.data = normalizeAll({ 여행: [{ id: 'nt', 여행: 'nt', kind: 'trip', 이름: '탭바', 시작일: '', 종료일: '' }] }); openGroup('nt'); });
    seen.groupB = await bars();
    await N.evaluate(() => openSettings()); await sleep(100);
    seen.sheetB = await bars();
    await N.evaluate(() => closeOverlay()); await sleep(400);
    seen.closedB = await bars();
    await N.evaluate(() => openOverlay('<div></div>', { label: '사진', cls: 'full' })); await sleep(100);
    seen.photo = await bars();
    await N.evaluate(() => { closeOverlay(); delete document.documentElement.dataset.bar; applyTheme(); }); await sleep(400);
    seen.groupA = await bars();
    const n0 = await N.evaluate(() => barCalls.length);
    await N.evaluate(() => { render(); render(); });
    seen.quiet = (await N.evaluate(() => barCalls.length)) === n0;
    seen.last = await N.evaluate(() => barCalls[barCalls.length - 1].bar);
    await media(N, 'dark'); await sleep(200);
    seen.dark = await bars();
    check(JSON.stringify(seen) === JSON.stringify({ hub: 'LIGHT/LIGHT', groupB: 'LIGHT/DARK', sheetB: 'LIGHT/LIGHT', closedB: 'LIGHT/DARK', photo: 'DARK/DARK', groupA: 'LIGHT/LIGHT', quiet: true, last: 'StatusBar', dark: 'DARK/DARK' }) && !nErr.length,
      '앱: 상태바 · 내비게이션 바의 아이콘 밝기가 탭바 · 창 · 사진 · 테마를 따라가고, 같으면 다시 보내지 않음', { seen, nErr });
  } finally { await N.close(); }
  await Promise.all([ctxY, ctxJ, ctxG].map(c => c.close().catch(() => { })));
}
