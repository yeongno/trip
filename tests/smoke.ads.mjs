// 스모크 테스트: 안드로이드 앱의 광고 배너 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=ads
// 진짜 광고 SDK · 광고 서버는 없음: 가짜 Capacitor 다리의 AdMob 이 부른 순서만 적고, 배너 크기 · 실패 이벤트를 테스트가 보냄
//   웹: 플러그인을 한 번도 안 부름 · 화면 그대로 / 앱: 빈 내 모임 · 로그인 · 이름 단계 · 모임 안 · 창 · 키보드에서 숨김, 내 모임에서만 보임,
//   아래 여백 = 배너 높이, 동의 순서(확인 → 창 → 시작 → 배너), 동의 못 얻음 → npa, 광고 금지 상태 → 없음, 실패 → 자리 비움 · 나중에 다시, 화면 돌림
import { guardPage } from './guard.mjs';

/** 페이지보다 먼저: 가짜 다리. native=false 면 웹에 플러그인만 있는 척(부르면 드러남) */
function fakeBridge({ native, info, form }) {
  window.adCalls = []; window.adOn = {};
  const any = new Proxy({}, { get: () => () => Promise.resolve({}) });
  const say = (name, ret) => o => { adCalls.push({ name, o }); const v = typeof ret === 'function' ? ret() : ret; return v instanceof Error ? Promise.reject(v) : Promise.resolve(v); };
  window.adInfo = info; window.adForm = form;
  const real = v => () => (window[v] === 'error' ? new Error('offline') : window[v]);
  const AdMob = {
    requestConsentInfo: say('requestConsentInfo', real('adInfo')), showConsentForm: say('showConsentForm', real('adForm')), showPrivacyOptionsForm: say('showPrivacyOptionsForm'),
    initialize: say('initialize'), showBanner: say('showBanner'), hideBanner: say('hideBanner'), resumeBanner: say('resumeBanner'), removeBanner: say('removeBanner'),
    addListener: (ev, fn) => { adOn[ev] = fn; return Promise.resolve({}); },
  };
  window.Capacitor = { isNativePlatform: () => native, Plugins: new Proxy({ AdMob }, { get: (t, k) => t[k] || any }) };
}
const FREE = { status: 'NOT_REQUIRED', canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED', isConsentFormAvailable: false };

export async function adsFlow(h) {
  const { browser, BASE, check, sleep, SHOTS, join } = h;
  const opened = [], errs = [];
  const openWith = async (url, name, opt = {}) => {
    const p = await browser.newPage(); opened.push(p);
    guardPage(p, name);
    p.on('pageerror', e => errs.push(`[${name}] ${e.message}`));
    await p.evaluateOnNewDocument(fakeBridge, { native: true, info: FREE, form: FREE, ...opt });
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await p.goto(`${BASE}${url}`, { waitUntil: 'load' });
    return p;
  };
  const groups = (p, n = 2) => p.evaluate(k => {
    S.data = normalizeAll({ 여행: Array.from({ length: k }, (_, i) => ({ id: `ad${i}`, 여행: `ad${i}`, kind: 'trip', 이름: `광고 확인 ${i + 1}`, 시작일: '', 종료일: '' })) });
    S.hub = true; S.landed = true; S.hubTab = 'trip'; render();
  }, n);
  const names = p => p.evaluate(() => adCalls.map(c => c.name).join(' '));
  const count = (p, n) => p.evaluate(x => adCalls.filter(c => c.name === x).length, n);
  const last = p => p.evaluate(() => (adCalls.filter(c => /Banner$/.test(c.name)).pop() || {}).name || '');
  const wait = (p, n, k) => p.waitForFunction((x, m) => adCalls.filter(c => c.name === x).length >= m, { timeout: 8000 }, n, k);
  const pad = p => p.evaluate(() => ({ v: document.documentElement.style.getPropertyValue('--ad-h'), pb: parseFloat(getComputedStyle(document.querySelector('#app')).paddingBottom), strip: parseFloat(getComputedStyle(document.body, '::after').height), cls: document.documentElement.classList.contains('ad') }));
  const size = (p, height) => p.evaluate(x => adOn.bannerAdSizeChanged({ width: 390, height: x }), height);

  try {
    /* ── 웹 ── */
    const W = await openWith('?demo', 'ads-web', { native: false });
    await groups(W);
    await W.evaluate(() => { openSettings(); }); await sleep(100);
    await W.evaluate(() => closeOverlay()); await sleep(900);
    await W.evaluate(() => { window.dispatchEvent(new Event('resize')); openGroup('ad0'); goHub(); }); await sleep(900);
    const web = { calls: await names(W), ...(await pad(W)) };
    check(web.calls === '' && web.v === '' && web.pb === 32 && web.strip === 0 && !web.cls, '웹: 광고 플러그인을 한 번도 부르지 않고 내 모임 아래 여백도 그대로', web);

    /* ── 앱: 보이는 곳 ── */
    const N = await openWith('?demo', 'ads-app');
    await sleep(900);
    check(await names(N) === '', '앱: 모임이 하나도 없으면 동의도 광고도 부르지 않음', await names(N));
    await groups(N);
    await wait(N, 'showBanner', 1);
    const first = await N.evaluate(() => ({ order: adCalls.map(c => c.name).join(' '), o: adCalls.find(c => c.name === 'showBanner').o }));
    check(first.order === 'requestConsentInfo initialize showBanner' && first.o.adId === 'ca-app-pub-3940256099942544/9214589741' && first.o.adSize === 'ADAPTIVE_BANNER' && first.o.position === 'BOTTOM_CENTER' && first.o.npa === false,
      '앱: 내 모임에서 동의 확인 → 광고 시작 → 아래 배너 (Google 의 테스트용 단위 ID)', first);
    const p0 = await pad(N);
    await size(N, 61);
    const p1 = await pad(N);
    check(p0.pb === 32 && !p0.cls && p1.v === '61px' && p1.pb === 93 && p1.strip === 61 && p1.cls, '앱: 광고가 온 뒤에만, 알려 준 배너 높이만큼 내 모임 아래를 비우고 배너 뒤를 한 면으로 덮음', { p0, p1 });
    await groups(N, 9);
    const end = await N.evaluate(() => { scrollTo(0, 1e6); const c = [...document.querySelectorAll('#view .gcard, #view .btn')].pop().getBoundingClientRect(); return { bottom: Math.round(c.bottom), top: innerHeight - 61 }; });
    check(end.bottom <= end.top, '앱: 끝까지 내리면 마지막 줄이 배너 위에 있음', end);
    await N.evaluate(() => toast('알림')); await sleep(300);
    const tb = await N.evaluate(() => innerHeight - document.querySelector('#toasts').getBoundingClientRect().bottom);
    check(tb >= 61 + 8, '앱: 알림이 배너 위에 뜸', tb);
    await N.screenshot({ path: join(SHOTS, 'ads-hub-pad.png') });
    await N.evaluate(() => { for (let i = 0; i < 5; i++) render(); }); await sleep(700);
    check(await count(N, 'showBanner') === 1 && await count(N, 'resumeBanner') === 0, '앱: 다시 그려도 배너를 또 부르지 않음', await names(N));

    /* ── 숨기는 곳 ── */
    await N.evaluate(() => openSettings());
    const inSheet = { last: await last(N), pad: (await pad(N)).v };
    await size(N, 0); inSheet.after0 = (await pad(N)).v;
    check(inSheet.last === 'hideBanner' && inSheet.pad === '61px' && inSheet.after0 === '61px', '앱: 창을 열면 바로 숨기고, 여백은 그대로 (스크롤이 튀지 않음)', inSheet);
    await N.evaluate(() => openOverlay('<div class="sheet-b"></div>', { label: '둘째' })); await sleep(100);
    await N.evaluate(() => closeOverlay()); await sleep(900);
    check(await last(N) === 'hideBanner' && await count(N, 'hideBanner') === 1, '앱: 창 하나가 아직 열려 있으면 숨긴 채', await names(N));
    await N.evaluate(() => closeOverlay());
    check(await last(N) === 'hideBanner', '앱: 창이 내려가는 동안에는 아직 안 보임');
    await wait(N, 'resumeBanner', 1);
    check(await count(N, 'showBanner') === 1, '앱: 창이 다 닫히면 같은 배너를 다시 보임 (새로 부르지 않음)', await names(N));
    await N.evaluate(() => openGroup('ad0'));
    const inG = { last: await last(N), ...(await pad(N)) };
    await sleep(900);
    check(inG.last === 'hideBanner' && inG.v === '0px' && !inG.cls && await last(N) === 'hideBanner', '앱: 모임 안에서는 숨기고 여백도 없음', inG);
    for (const t of ['plan', 'money', 'home']) { await N.evaluate(x => setTab(x), t); await sleep(500); }
    check(await last(N) === 'hideBanner', '앱: 모임 안의 다른 탭에서도 안 보임', await names(N));
    await N.evaluate(() => goHub());
    await wait(N, 'resumeBanner', 2);
    check((await pad(N)).v === '61px', '앱: 내 모임으로 돌아오면 다시 보이고 여백도 돌아옴');
    // 빨리 들어갔다 나오기: 보이기를 기다리는 사이에 다른 화면이면 부르지 않음
    await N.evaluate(() => { openSettings(); closeOverlay(); openGroup('ad1'); });
    const r0 = await count(N, 'resumeBanner'); await sleep(900);
    check(await count(N, 'resumeBanner') === r0 && await last(N) === 'hideBanner', '앱: 기다리는 사이에 모임을 열면 배너를 보이지 않음', await names(N));
    await N.evaluate(() => goHub()); await wait(N, 'resumeBanner', r0 + 1);
    // 키보드: 입력 칸 + 줄어든 화면
    await N.evaluate(() => { const i = document.createElement('input'); i.id = 'adkb'; document.querySelector('#view').appendChild(i); i.focus(); });
    await N.setViewport({ width: 390, height: 500, isMobile: true, hasTouch: true }); await sleep(200);
    const kb = await last(N);
    await N.evaluate(() => document.querySelector('#adkb').remove());
    await N.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await wait(N, 'resumeBanner', r0 + 2);
    check(kb === 'hideBanner', '앱: 키보드가 올라오면 숨기고 내려가면 다시 보임', kb);
    // 로그인 · 이름 단계
    for (const st of ['login', 'welcome']) {
      const n = await count(N, 'resumeBanner');
      const r = await N.evaluate(x => { window.realGate = window.realGate || gateState; gateState = () => x; adSync(); return document.documentElement.style.getPropertyValue('--ad-h'); }, st);
      const l = await last(N);
      await N.evaluate(() => { gateState = realGate; adSync(); });
      await wait(N, 'resumeBanner', n + 1);
      check(l === 'hideBanner' && r === '0px', `앱: ${st === 'login' ? '로그인 화면' : '새 계정의 이름 단계'}에서는 숨김`, { l, r });
    }
    // 화면 돌림
    await N.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
    await wait(N, 'showBanner', 2);
    check(/removeBanner showBanner$/.test(await names(N)), '앱: 화면 폭이 바뀌면 지우고 새 폭으로 다시 부름', (await names(N)).slice(-60));
    await N.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await wait(N, 'showBanner', 3);
    // 마지막 모임이 없어짐
    await groups(N, 0);
    check(await last(N) === 'hideBanner' && !(await pad(N)).cls, '앱: 모임이 다 없어지면 숨김');
    await groups(N); await sleep(700);
    // 실패
    await size(N, 61);
    const calls = await names(N);
    await N.evaluate(() => { const e = console.error; console.error = () => { }; adOn.bannerAdFailedToLoad({ code: 3, message: 'no fill' }); console.error = e; });
    const f = { ...(await pad(N)) }; await sleep(700);
    check(f.v === '0px' && await names(N) === calls, '앱: 광고를 못 받으면 자리를 비워 두지 않고, 바로 다시 부르지 않음', f);
    await N.evaluate(() => { adSync.wait = 0; clearTimeout(adSync.t); adSync.t = 0; adSync(); });
    await wait(N, 'showBanner', 4);
    check(true, '앱: 기다린 뒤에는 새 배너를 부름');

    /* ── 결제한 사람 자리 ── */
    await N.evaluate(() => { adsOn = () => false; adSync(); }); // eslint-disable-line
    const paid = { l: await last(N), ...(await pad(N)) }; await sleep(700);
    check(paid.l === 'hideBanner' && paid.v === '0px' && await last(N) === 'hideBanner', '앱: adsOn() 이 false 면 광고가 사라짐', paid);

    /* ── 로그인 전 (진짜 로그인 화면, 에뮬레이터) ── */
    const L = await openWith('?emu', 'ads-login');
    await L.waitForSelector('#gate:not([hidden]) [data-action="login"]', { timeout: 30000 }); await sleep(900);
    check(await names(L) === '', '앱: 로그인 전에는 동의도 광고도 부르지 않음', await names(L));

    /* ── 동의 ── */
    const need = { status: 'REQUIRED', canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED', isConsentFormAvailable: true };
    const C = await openWith('?demo', 'ads-consent', { info: need, form: { status: 'OBTAINED', canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' } });
    await groups(C); await wait(C, 'showBanner', 1);
    check(await names(C) === 'requestConsentInfo showConsentForm initialize showBanner', '동의가 필요하면: 동의 창 다음에 광고', await names(C));
    await C.evaluate(() => openSettings()); await sleep(500);
    await C.evaluate(() => document.querySelector('.ov.open [data-act="ad-privacy"]').click());
    check(await count(C, 'showPrivacyOptionsForm') === 1, '동의를 다시 고를 수 있어야 하는 곳: 설정의 ‘광고 동의 바꾸기’');
    await N.evaluate(() => openSettings()); await sleep(300);
    check(!(await N.$('.ov [data-act="ad-privacy"]')), '그 밖의 곳에서는 설정에 그 줄이 없음');

    const U = await openWith('?demo', 'ads-npa', { info: { ...need, status: 'UNKNOWN', canRequestAds: true } });
    await groups(U); await wait(U, 'showBanner', 1);
    check(await U.evaluate(() => adCalls.find(c => c.name === 'showBanner').o.npa) === true, '동의를 확인하지 못했지만 광고를 불러도 되면: 맞춤형이 아닌 광고(npa)');

    const X = await openWith('?demo', 'ads-no', { info: need, form: need });
    await groups(X); await wait(X, 'showConsentForm', 1); await sleep(900);
    await X.evaluate(() => { openGroup('ad0'); goHub(); }); await sleep(900);
    check(await names(X) === 'requestConsentInfo showConsentForm', 'Google 이 광고를 부르지 말라면(canRequestAds 거짓): 광고 없음 · 다시 묻지 않음', await names(X));

    const F = await openWith('?demo', 'ads-off', { info: 'error', form: 'error' });
    await groups(F); await wait(F, 'showConsentForm', 1); await sleep(900);
    check(await names(F) === 'requestConsentInfo showConsentForm', '동의를 확인하지 못하면(오프라인): 광고를 부르지 않고 나중에 다시', await names(F));
    await F.evaluate(() => { adInfo = { status: 'OBTAINED', canRequestAds: true }; adSync.wait = 0; clearTimeout(adSync.t); adSync.t = 0; adSync(); });
    await wait(F, 'showBanner', 1);
    check(true, '다시 연결되면 동의를 확인하고 광고를 보임');
    check(!errs.length, '광고 화면 테스트 동안 페이지 오류 없음', errs);
  } finally { for (const p of opened) await p.close().catch(() => { }); }
}
