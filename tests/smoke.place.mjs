// 스모크 테스트: 장소 창(사진과 후기) · 일정에 넣기 · 위키미디어 사진 · iframe history 함정 (tests/smoke.mjs 가 부름). 개발 중: SMOKE_ONLY=place
// 바깥 서버에는 나가지 않는다: 카카오 찾기는 가짜 SDK(smoke.map.mjs), 카카오맵 장소 화면(place.map.kakao.com)과 위키미디어는 여기의 가짜 응답.
//   가짜 장소 화면은 진짜처럼 안에서 화면을 옮긴다(pushState 두 번 + 주소 이동) → history 에 항목이 쌓인 채로 닫기 · 바깥 누르기 · Esc · ‘뒤로’ 뒤에 다음 창의 history 가 맞는지
//   → 카카오 찾기(꼭 맞음 · 고르기 · 없음 · 연결 안 됨) → 해외 사진 · 라이선스 · 소개 · 구글 지도 링크 → 요청에 이름과 지역만 → 일정에 넣기 · 보류 · 되돌리기 · 폼
//   → ‘후기 요약’ 칸(가짜 AI.mountReview) → 여행지 창 → 보기 전용 · ?photos 가 없으면 위키미디어 0건 → 360px
import { mapServed } from './guard.mjs';
import { fakeMapServers, findMapSite } from './smoke.map.mjs';

const WIKI = /^https:\/\/([a-z]+\.wikipedia|commons\.wikimedia|www\.wikidata|upload\.wikimedia|thumb\.wikimedia)\.org\//;
/** 가짜 카카오맵 장소 화면: 열리면 스스로 세 번 옮겨 다님 (칸 누르기 = pushState, 사진 더 보기 = 주소 이동) */
const PLACE_PAGE = (id, step) => `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>카카오맵 ${id}</title><body style="margin:0;font:16px sans-serif;background:#fff;color:#222"><p style="padding:16px">가짜 장소 화면 ${id}</p>
<script>window.addEventListener('load', () => setTimeout(() => { if (performance.getEntriesByType('navigation')[0].type === 'back_forward') return; ${step ? '' : "history.pushState({ a: 1 }, '', '#photoview'); history.pushState({ a: 2 }, '', '#review'); setTimeout(() => { location.href = location.pathname + '?p2'; }, 60);"} }, 30));</script></body></html>`;
const meta = (by, lic, url) => ({ Artist: { value: by }, LicenseShortName: { value: lic }, ...(url ? { LicenseUrl: { value: url } } : {}) });
const CC = 'http://creativecommons.org/licenses/by-sa/4.0';
/** 커먼즈 파일 하나 */
const file = (name, ll, m, index = 1, width = 3000) => ({ pageid: index, ns: 6, index, title: `File:${name}`, ...(ll ? { coordinates: [{ lat: ll[0], lon: ll[1], primary: true }] } : {}),
  imageinfo: [{ width, height: Math.round(width * 0.7), thumburl: `https://upload.wikimedia.org/test/${encodeURIComponent(name)}`, thumbwidth: 500, thumbheight: 350, url: `https://upload.wikimedia.org/full/${encodeURIComponent(name)}`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}`, extmetadata: m }] });
const TOWER = [48.8583, 2.2945];
const KO = {
  '에펠탑': { extract: '에펠탑은 테스트로 적은 소개 글이다. 두 번째 문장이다.', coordinates: [{ lat: TOWER[0], lon: TOWER[1] }], fullurl: 'javascript:alert(1)', pageimage: 'Tower_main.jpg', langlinks: [{ lang: 'en', title: 'Eiffel Tower' }] },
  '다낭': { extract: '다낭은 베트남의 도시로 쓰는 시험용 글이다.', coordinates: [{ lat: 16.05, lon: 108.2 }], pageimage: 'Danang_map.png', langlinks: [{ lang: 'en', title: 'Da Nang' }] },
  '별빛다방': { extract: '별빛다방은 미국의 커피 회사이다.', pageimage: 'HQ.jpg' }, // 좌표가 없고 지역이 다름 → 쓰지 않음
  // 지역 문서 (장소 문서와 사진이 그 지역에 있는지 볼 때)
  '파리': { extract: '파리는 프랑스의 수도이다.', coordinates: [{ lat: 48.8567, lon: 2.3508 }], langlinks: [{ lang: 'en', title: 'Paris' }] },
  '도쿄': { extract: '도쿄는 일본의 수도이다.', coordinates: [{ lat: 35.68, lon: 139.69, type: 'city', dim: '10000', country: 'JP' }], langlinks: [{ lang: 'en', title: 'Tokyo' }] },
  '모래섬': { extract: '모래섬은 베트남에 있는 섬이다.', coordinates: [{ lat: 10.2, lon: 103.96 }], langlinks: [{ lang: 'en', title: 'Sandy Isle (island)' }] },
  '북도': { extract: '북도는 다른 나라의 말이다.', pageprops: { disambiguation: '' } },
  '큰북도': { extract: '큰북도는 일본에 있는 도이다.', coordinates: [{ lat: 43.06, lon: 141.35, type: 'adm1st', dim: '100000', country: 'JP' }], langlinks: [{ lang: 'en', title: 'Great North' }] },
  '눈마을': { extract: '눈마을은 일본에 있는 도시이다.', coordinates: [{ lat: 43.06, lon: 141.35, type: 'city', dim: '10000', country: 'JP' }], langlinks: [{ lang: 'en', title: 'Snow Town' }] },
  '갈림시': { extract: '갈림시는 미국의 도시이다.', coordinates: [{ lat: 40, lon: -100, country: 'US' }], langlinks: [{ lang: 'en', title: 'Gallim' }] }, // 이름이 같은 다른 나라의 도시
  // 장소 문서: 이름은 같고 자리는 다름
  '긴모래 해변': { extract: '긴모래 해변은 미국 캘리포니아주의 해변이다.', coordinates: [{ lat: 33.77, lon: -118.19 }], pageimage: 'Far_beach.jpg', langlinks: [{ lang: 'en', title: 'Long Sand Beach' }] },
  '끝자락 공원': { extract: '끝자락 공원은 국립공원이다.', coordinates: [{ lat: 44.1, lon: 145.1 }], pageimage: 'Cape_park.jpg', langlinks: [{ lang: 'en', title: 'Cape Park' }] }, // 큰북도 한가운데에서 약 320km
  '밤시장': { extract: '밤시장은 밤에 여는 시장이다.', pageimage: 'Seoul_night.jpg' }, // 일반 문서
  '서울': { extract: '서울은 대한민국의 수도이다.', coordinates: [{ lat: 37.56, lon: 126.99 }], langlinks: [{ lang: 'en', title: 'Seoul' }] },
  '은빛문': { extract: '은빛문은 한양의 문이다.', coordinates: [{ lat: 37.57, lon: 127.01 }], pageimage: 'Gate_map.png', langlinks: [{ lang: 'en', title: 'Silver Gate' }] }, // 소개 글에 서울이 없고 대표 그림은 지도
  '두루국': { extract: '두루국은 조지아의 도시로 쓰는 시험용 글이다.', coordinates: [{ lat: 41.7, lon: 44.8, country: 'GE' }], langlinks: [{ lang: 'en', title: 'Duru (country)' }] },
};
const EN = {
  'Eiffel Tower': { extract: 'The Eiffel Tower is a tower in Paris, France.', coordinates: [{ lat: TOWER[0], lon: TOWER[1] }], pageimage: 'Tower_main.jpg' },
  'Long Sand Beach': { extract: 'Long Sand Beach is in California.', coordinates: [{ lat: 33.77, lon: -118.19 }], pageimage: 'Far_beach.jpg' },
  'Silver Gate': { extract: 'Silver Gate is a gate.', coordinates: [{ lat: 37.57, lon: 127.01 }], pageimage: 'Silver_gate.jpg' },
  'Night Bazaar': { extract: 'A night bazaar is a market that opens at night.', pageimage: 'Seoul_night.jpg' }, // 좌표도 지역도 없는 일반 문서
};
const FILES = { 'Tower_main.jpg': file('Tower main.jpg', TOWER, meta('<a href="//commons.wikimedia.org/wiki/User:A">사진가 가</a>', 'CC BY-SA 4.0', CC)) };
const SEARCH = [
  file('Tower at night.jpg', [48.8585, 2.295], meta('사진가 나', 'CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0'), 1),
  file('Tower copy in Las Vegas.jpg', [36.11, -115.17], meta('사진가 다', 'CC0'), 2), // 다른 곳
  file('Tower by nobody.jpg', TOWER, meta('', 'CC BY 4.0', CC), 3), // 저작자 표시가 필요한데 저작자가 비어 있음
  file('Tower old.jpg', [48.858, 2.294], meta('', 'Public domain'), 4),
  file('Tower map.jpg', TOWER, meta('사진가 라', 'CC0'), 5), // 지도 그림
  file('Tower tiny.jpg', TOWER, meta('사진가 마', 'CC0'), 6, 400),
  file('Tower park.jpg', [48.856, 2.298], meta('사진가 바', 'CC0', 'https://phish.example/login'), 7),
];
/** 커먼즈 찾기의 답: 찾은 말 → 파일들 (이름과 지역 이름을 같이 물었을 때만 있는 것도) */
const CC0 = meta('사진가 차', 'CC0'), many = (n, ll) => Array.from({ length: 9 }, (_, i) => file(`${n} ${i + 1}.jpg`, ll, CC0, i + 1));
const FOUND = q => (/Eiffel|에펠탑/.test(q) ? SEARCH
  : q.includes('"Long Sand Beach" "Sandy Isle"') ? [file('Hotel view.jpg', [10.21, 103.96], CC0, 1), file('Long Sand Beach in 1910.jpg', [10.2, 103.96], CC0, 2), file('Long Sand Beach helicopter landing.jpg', [10.2, 103.96], CC0, 3), file('Long Sand Beach at Sandy Isle.jpg', [10.2, 103.97], CC0, 4), file('Long Sand Beach California.jpg', [33.77, -118.19], CC0, 5), file('Sunset without place.jpg', null, CC0, 6)]
  : q.includes('"Long Sand Beach"') ? many('Long Sand Beach pier', [33.77, -118.19])
  : q.includes('"Night Bazaar"') ? many('Night Bazaar', [37.56, 126.98])
  : q.includes('"Cape Park"') ? [file('Cape Park trail.jpg', [44.1, 145.12], CC0, 1)]
  : q.includes('"Blue Pool"') ? many('Blue Pool', [63.88, -22.45]) : []);

/** 이 페이지의 위키미디어 · 카카오 장소 화면 요청을 가짜로 끝냄 (smoke.map.mjs 의 mode.extra). 받은 것은 log 에 */
export function fakePlaceServers(mode, png) {
  const wiki = mode.wiki = { log: [], img: [], fail: [], frames: [] };
  const wikiJSON = u => {
    const p = u.searchParams, titles = (p.get('titles') || '').split('|').filter(Boolean);
    if (u.hostname === 'www.wikidata.org') return { query: { pages: titles.map(t => ({ title: t })) } };
    if (u.hostname === 'commons.wikimedia.org') {
      if (p.get('generator') === 'search') { const l = MORE(p.get('gsrsearch')) || FOUND(p.get('gsrsearch')); return l.length ? { query: { pages: l } } : {}; }
      return { query: { normalized: titles.map(t => ({ from: t, to: t.replace(/_/g, ' ') })), pages: titles.map(t => FILES[t.replace(/^File:/, '').replace(/ /g, '_')] || (/Far_beach|Seoul_night|Cape_park|Silver_gate/.test(t) ? file(t.replace(/^File:/, '').replace(/_/g, ' '), null, CC0) : { title: t.replace(/_/g, ' '), missing: true })) } };
    }
    if (p.get('generator') === 'images') return { query: { pages: /Da Nang/.test(titles[0]) ? [file('Danang bridge.jpg', null, meta('사진가 사', 'CC BY-SA 4.0', CC), 1), file('Danang beach.jpg', null, meta('사진가 아', 'CC0'), 2)] : [] } };
    const src = u.hostname === 'ko.wikipedia.org' ? KO : EN;
    return { query: { pages: titles.map((t, i) => (src[t] ? { pageid: i + 1, ns: 0, title: t, fullurl: `https://ko.wikipedia.org/wiki/${encodeURIComponent(t)}`, pageprops: { wikibase_item: `Q${i + 1}` }, ...src[t] } : { title: t, missing: true })) } };
  };
  mode.extra = r => {
    const u = new URL(r.url());
    if (u.hostname === 'place.map.kakao.com') {
      mapServed.add(r); wiki.frames.push(r.url());
      if (u.pathname === '/favicon.ico') { r.respond({ status: 204 }); return true; }
      r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: PLACE_PAGE(u.pathname.slice(1), u.search === '?p2') });
      return true;
    }
    if (!WIKI.test(r.url())) return false;
    mapServed.add(r);
    if (mode.block) { r.abort('internetdisconnected'); return true; }
    if (/^(upload|thumb)\./.test(u.hostname)) { wiki.img.push({ url: r.url(), referer: r.headers().referer || '' }); r.respond({ status: 200, contentType: 'image/png', body: png(50, 35) }); return true; }
    const q = Object.fromEntries(u.searchParams), f = wiki.fail.shift();
    wiki.log.push({ host: u.hostname, q, referer: r.headers().referer || '', cookie: r.headers().cookie || '', method: r.method(), body: r.postData() || '', f });
    const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after' };
    if (f === 429 || f === 503) r.respond({ status: f, contentType: 'text/plain', headers: { ...headers, 'retry-after': '1' }, body: 'slow down' });
    else if (f === 500) r.respond({ status: 500, contentType: 'text/plain', headers, body: 'oops' });
    else r.respond({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(f === 'busy' ? { error: { code: 'maxlag', info: 'Waiting' } } : wikiJSON(u)) });
    return true;
  };
  return wiki;
}

export async function placeFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, signedIn, hasToast, goTab, onHub, openCard, helpText, shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep, png } = h;
  const mkMode = async () => ({ block: false, log: [], kkMain: [], kkFrame: [], sdk: [], kakaoFail: false, mapOrigin: await findMapSite(BASE), kakaoPlaces: [
    { id: '2001', name: '바람국수', road: '부산 가짜구 국수로 1' }, { id: '2002', name: '바람국수', road: '제주 가짜시 해안로 2' }, { id: '2003', name: '바람국수 카페', road: '서울 가짜구 3' },
    { id: '3001', name: '달빛 전망대', road: '강원 가짜시 산길 4' }, { id: '3002', name: '달빛 전망대 주차장', road: '강원 가짜시 산길 5' },
    { id: '4001', name: '하늘시장 본점', road: '대구 가짜구 6' }, { id: '4002', name: '하늘시장 별관', road: '대구 가짜구 7' },
  ].map(p => ({ ...p, x: '127.0', y: '37.5' })) });
  const mode = await mkMode(), wiki = fakePlaceServers(mode, png);
  const ctx = await browser.createBrowserContext();
  const N = await open(ctx, `${BASE}?emu&photos&as=nora`, 'N');
  await fakeMapServers(N, mode);
  await signedIn(N);
  await onHub(N);
  const d0 = ymdOff(50), d1 = ymdOff(51), d2 = ymdOff(52);
  const gid = await mkGroup(N, { 이름: '장소 여행', kind: 'trip', 시작일: d0, 종료일: d2, 멤버: 'Nora, Omar' });
  await N.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(N, gid);
  await N.evaluate((o, d0, d1) => {
    window.AI = { ...window.AI, mountReview: undefined }; // ‘후기 요약’ 칸은 아래에서 가짜로
    window.__KAKAO_TEST_KEY__ = '0123456789abcdef0123456789abcdef'; window.__KAKAO_TEST_ORIGIN__ = o;
    const mk = (id, 날짜, 시간, 제목, 장소, 위치) => createRow('일정', { id, 날짜, 시간, 제목, 분류: '기타', 장소, 메모: '', 위치: 위치 || '', 순서: orderFor(날짜, 시간) });
    mk('pl-kr', d0, '10:00', '전망대', '달빛 전망대', { src: 'kakao', kakaoId: '3001', q: '달빛 전망대' });
    mk('pl-out', d0, '14:00', '탑 구경', '에펠탑', { lat: 48.8583, lng: 2.2945, 이름: '에펠탑', 주소: '' });
    mk('pl-none', d0, '16:00', '쉬기', '', null);
    createRow('숙소', { id: 'pl-stay', 숙소명: '바람국수', 주소: '부산 가짜구 국수로 1', 체크인: d0, 체크아웃: d1, 상태: '예약 완료', 메모: '' });
    createRow('투어', { id: 'pl-tour', 투어명: '달빛 전망대', 날짜: d1, 상태: '예약 완료', 메모: 'https://example.com/ticket' });
  }, mode.mapOrigin, d0, d1);
  await N.waitForFunction(() => S.pending === 0);
  const row = async id => { for (let i = 0; i < 60; i++) { const r = await restGet(`groups/${gid}/rows/${id}`); if (r.status === 200) return fields(r.doc); await sleep(200); } return null; };
  const canon = o => JSON.stringify(Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => a.localeCompare(b))));
  const shown = () => N.evaluate(() => { const ov = overlays.length ? overlays[overlays.length - 1].el : null; const f = ov && ov.querySelector('.pl-frame iframe'); return { n: overlays.length, st: history.state && history.state.ov || 0, src: f ? f.getAttribute('src') : '', text: ov ? ov.querySelector('.sheet').innerText.replace(/\s+/g, ' ') : '' }; });
  const openP = (p, o) => N.evaluate((p, o) => { openPlace(p, o); }, p, o || {});
  const closeP = async () => { await tap(N, '.ov.open .sheet-h [data-close]'); await N.waitForFunction(() => !overlays.length && !document.querySelector('.ov') && !backDone && !(history.state && history.state.ov)); };
  const frameOn = () => N.waitForSelector('.ov.open .pl-frame iframe');
  /** 가짜 장소 화면이 세 번 옮겨 다닐 때까지 */
  const wandered = async n0 => { for (let i = 0; i < 60; i++) { if (await N.evaluate(() => history.length) >= n0 + 4) return; await sleep(100); } throw new Error(`가짜 장소 화면이 history 를 쌓지 않음 (${n0} → ${await N.evaluate(() => history.length)})`); };

  /* ══════════ 1. 여는 곳: 일정 줄 · 숙소 · 투어 카드 ══════════ */
  await goTab(N, 'plan');
  await N.waitForSelector('#view .tl-w[data-pid="pl-kr"] .tl-maps [data-action="place"]');
  const at = await N.evaluate(() => ({ kr: [...document.querySelectorAll('#view .tl-w[data-pid="pl-kr"] .tl-maps > *')].map(x => x.textContent.trim()), share: !!document.querySelector('#view .tl-w[data-pid="pl-kr"] .tl-maps > [data-action="share-item"]'), none: !!document.querySelector('#view .tl-w[data-pid="pl-none"] [data-action="place"]'), rec: document.querySelector('#view .tl-w[data-pid="pl-kr"] [data-action="place"]').getAttribute('aria-label') }));
  check(at.kr.length === 3 && at.kr[1] === '사진과 후기' && at.share && at.rec === '달빛 전망대 사진과 후기' && !at.none, '일정 줄: 지도 앱 버튼 옆 ‘사진과 후기’ · 그 옆 공유 · 장소가 없는 일정에는 없음', at);
  await N.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  check(await N.evaluate(() => [...document.querySelectorAll('#view .tl-maps')].every(m => new Set([...m.children].map(c => Math.round(c.getBoundingClientRect().top))).size === 1)) && await N.evaluate(() => { const g = document.querySelector('#view .tl-w[data-pid="pl-kr"] .tl-grip').getBoundingClientRect(); return !!document.elementFromPoint(g.left + 22, g.bottom - 4).closest('.tl-grip'); }), '360px: 지도 앱 버튼과 ‘사진과 후기’가 한 줄 · 순서 손잡이를 가리지 않음');
  await noSideScroll(N, '일정(사진과 후기 버튼)');
  await shotsAt(N, 'place-plan', 390, 844); await shotsAt(N, 'place-plan', 360, 640);

  /* ══════════ 2. 국내: 카카오맵 장소 화면이 남은 높이 전부 · 가리지 않음 ══════════ */
  let len = await N.evaluate(() => history.length);
  await tap(N, '#view .tl-w[data-pid="pl-kr"] [data-action="place"]');
  await frameOn();
  await wandered(len);
  await sleep(400);
  const box = await N.evaluate(() => {
    const ov = overlays[0].el, f = ov.querySelector('.pl-frame iframe'), r = f.getBoundingClientRect(), s = ov.querySelector('.sheet').getBoundingClientRect(), a = ov.querySelector('.pl-bar a:last-child'), ar = a.getBoundingClientRect();
    const pts = [[r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.left + r.width / 2, r.top + r.height / 2], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4]].map(([x, y]) => document.elementFromPoint(x, y) === f);
    return { src: f.getAttribute('src'), sandbox: f.hasAttribute('sandbox'), title: f.title, w: r.width, vw: innerWidth, h: r.height, gap: Math.abs(s.bottom - r.bottom), pts, link: [a.textContent.trim(), a.href, a.target, a.rel], above: ar.bottom <= r.top + 0.5, foot: !!ov.querySelector('.sheet-f'), tabs: !!ov.querySelector('[role="tablist"]'), sheet: s.height / innerHeight };
  });
  check(box.src === 'https://place.map.kakao.com/3001' && !box.sandbox && box.title.includes('달빛 전망대') && box.w === box.vw && box.gap < 1 && box.pts.every(Boolean) && box.h > box.vw, '국내: 카카오맵 장소 화면이 창의 폭과 남은 높이 전부 · sandbox 없음 · 위에 겹친 것 없음', box);
  check(box.link[0] === '새 창으로 열기' && box.link[1] === 'https://place.map.kakao.com/3001' && box.link[2] === '_blank' && box.link[3].includes('noopener') && box.above, '‘새 창으로 열기’는 iframe 바깥 바로 위', box.link);
  check(!box.foot && !box.tabs, '이미 있는 일정이면 넣기 버튼 없음 · AI.mountReview 가 없으면 ‘후기 요약’ 칸도 없음', box);
  check(!mode.sdk.length && !wiki.log.length, '장소 ID 를 알면 카카오 찾기도 위키미디어도 부르지 않음');

  /* ══════════ 3. iframe history 함정 ══════════ */
  // 함정 그대로: ‘뒤로’ 한 번은 창이 아니라 카카오 화면을 뒤로 보냄 (popstate 없음) → 거기서 더 뒤로 갈 곳이 없을 때 창이 닫힘
  const back = async () => { await N.evaluate(() => history.back()); await sleep(350); };
  await back();
  const first = await shown();
  check(first.n === 1 && first.st === 1, '재현: iframe 이 옮겨 다닌 뒤의 history.back() 한 번은 창을 못 벗어남 (이 창의 항목 그대로)', first);
  let backs = 1;
  while (backs < 6 && (await shown()).n) { await back(); backs++; }
  const gone = await N.evaluate(() => ({ n: overlays.length, st: history.state && history.state.ov || 0, hub: S.hub, trip: S.trip, skip: skipPops }));
  check(backs === 4 && gone.n === 0 && !gone.st && !gone.hub && gone.trip === gid && !gone.skip, '안드로이드 ‘뒤로’: 카카오 화면 안에서 뒤로 세 번, 그다음 창이 닫히고 모임 화면은 그대로', { backs, gone });
  const closers = {
    '닫기 버튼': () => tap(N, '.ov.open .sheet-h [data-close]'),
    '바깥 누르기': () => N.evaluate(() => document.querySelector('.ov.open .scrim').click()),
    'Esc': () => N.keyboard.press('Escape'),
  };
  const rounds = async label => {
    for (const [name, close] of Object.entries(closers)) {
      len = await N.evaluate(() => history.length);
      await N.evaluate(() => { document.querySelector('#view .tl-w[data-pid="pl-kr"] [data-action="place"]').click(); });
      await frameOn(); await N.waitForFunction(() => overlays[0].pushed);
      for (let i = 0; i < 40 && !(N.frames().some(f => f.url().endsWith('3001?p2'))); i++) await sleep(100);
      await sleep(200);
      await close();
      await N.waitForFunction(() => !overlays.length);
      // 닫자마자 다음 창 (창의 history 가 밀리거나 겹치지 않아야 함)
      await N.evaluate(() => openForm('일정', 'pl-none'));
      await N.waitForFunction(() => overlays.length === 1 && overlays[0].pushed && history.state && history.state.ov === 1 && !skipPops && !backDone, { timeout: 20000 });
      await sleep(500);
      const a = await shown();
      await back();
      const b = await N.evaluate(() => ({ n: overlays.length, st: history.state && history.state.ov || 0, hub: S.hub, frames: document.querySelectorAll('.pl-frame iframe').length }));
      check(a.n === 1 && a.st === 1 && b.n === 0 && !b.st && !b.hub && !b.frames, `${label} ${name}: 창이 닫히고, 바로 연 다음 창은 자기 history 하나 → ‘뒤로’ 한 번에 그 창만 닫힘`, { a, b });
      await sleep(350);
    }
  };
  check(await N.evaluate(() => typeof navigation !== 'undefined' && typeof navigation.back === 'function'), '이 Chrome 에는 Navigation API 가 있음');
  await rounds('Navigation API:');
  await N.evaluate(() => { window.__nav = Object.getOwnPropertyDescriptor(window, 'navigation'); Object.defineProperty(window, 'navigation', { value: undefined, configurable: true }); });
  await rounds('Navigation API 가 없는 브라우저:');
  check(await N.evaluate(() => { Object.defineProperty(window, 'navigation', window.__nav); return typeof navigation.back === 'function'; }), '여기부터 다시 Navigation API 로');

  /* ══════════ 4. 숙소 · 투어 카드에서 → 카카오 찾기 ══════════ */
  await goTab(N, 'book');
  await N.waitForSelector('#view [data-key="bk-pl-stay"] [data-action="place"]');
  await noSideScroll(N, '예약(사진과 후기 버튼)');
  await shotsAt(N, 'place-book', 390, 844); await shotsAt(N, 'place-book', 360, 640);
  await tap(N, '#view [data-key="bk-pl-stay"] [data-action="place"]');
  await frameOn();
  const st = await shown();
  const ks = async () => { const out = []; for (const f of N.frames()) if (f.url().startsWith(`${mode.mapOrigin}/kakao.html`)) out.push(...await f.evaluate(() => (window.__kk ? window.__kk.ks.map(k => k.q) : [])).catch(() => [])); return out; };
  check(st.src.endsWith('/2001') && st.text.includes('다른 곳 보기') && st.text.includes('부산'), '숙소 카드: 이름 + 주소의 지역으로 찾아, 이름이 같은 곳 중 그 지역인 곳을 바로 엶 · ‘다른 곳 보기’', st);
  check(!(await ks()).length && !(await N.$('iframe.kk-f')), '찾은 뒤 지도 사이트 iframe 은 치움');
  await tap(N, '.ov.open [data-pl-other]');
  await N.waitForSelector('.ov.open .pp-r');
  const cand = await N.$$eval('.ov.open .pp-r', b => b.map(x => x.innerText.replace(/\s+/g, ' ')));
  check(cand.length === 3 && cand[1].includes('제주 가짜시'), '‘다른 곳 보기’: 이름과 주소로 고름', cand);
  await sleep(300);
  await shotsAt(N, 'place-pick', 390, 844); await shotsAt(N, 'place-pick', 360, 640);
  await noSideScroll(N, '장소 고르기 목록');
  await tap(N, '.ov.open .pp-r[data-pl-i="1"]');
  await frameOn();
  check((await shown()).src.endsWith('/2002') && await N.evaluate(() => document.querySelectorAll('.pl-frame iframe').length) === 1, '고르면 그 장소 화면으로 바뀜 (iframe 은 하나)');
  check(await N.$eval('.ov.open .pl-bar a:last-child use', u => u.getAttribute('href')) === '#i-out', '‘새 창으로 열기’는 바깥 링크 그림 (공유 그림이 아님)');
  await closeP();
  await tap(N, '#view [data-key="bk-pl-stay"] [data-action="place"]');
  await frameOn();
  const again = await shown();
  check(again.src.endsWith('/2002') && again.text.includes('다른 곳 보기') && !(await N.$('iframe.kk-f')) && !(await N.evaluate(() => JSON.stringify(localStorage))).includes('가짜시 해안로'), '다시 열면 찾지도 묻지도 않고 고른 곳을 바로 엶 · 기기에 저장하지 않음', again);
  await closeP();
  await tap(N, '#view .seg [data-k="투어"], #view [data-book="투어"]').catch(() => { });
  await N.evaluate(() => { const b = [...document.querySelectorAll('#view .seg button')].find(x => x.textContent.includes('투어')); if (b) b.click(); });
  await N.waitForSelector('#view [data-key="bk-pl-tour"] [data-action="place"]');
  check(await N.$eval('#view [data-key="bk-pl-tour"] .bk-links', el => el.querySelector('[data-action="place"]') && !!el.querySelector('a.lnk-b')), '투어 카드: 메모 링크와 한 줄에 ‘사진과 후기’');

  /* ══════════ 5. 애매함 · 없음 · 연결 안 됨 ══════════ */
  await openP({ 이름: '바람국수', 국내: true });
  await N.waitForSelector('.ov.open .pp-r');
  check(!(await N.$('.ov.open .pl-frame')) && (await shown()).text.includes('어느 곳인가요?'), '같은 이름이 여럿이고 지역을 모르면 바로 열지 않고 고르게 함');
  await closeP();
  wiki.log.length = 0;
  await openP({ 이름: '없는식당', 지역: '부산', 국내: true });
  await N.waitForFunction(() => document.querySelector('.ov.open') && document.querySelector('.ov.open').textContent.includes('카카오맵에서 찾지 못했어요. 이름이 다르거나 없어진 곳일 수 있어요.'));
  const nl = await N.$$eval('.ov.open .pl-scroll a', as => as.map(a => decodeURIComponent(a.href)));
  check(nl.some(u => u.startsWith('https://map.kakao.com/') && u.includes('부산 없는식당')) && nl.includes('https://search.naver.com/search.naver?ssc=tab.blog.all&query=부산 없는식당 후기'), '없으면: 한 줄 + 카카오맵 검색 + 네이버 블로그 후기 링크', nl);
  await N.waitForFunction(() => { const o = document.querySelector('.ov.open'); return o.querySelector('[data-pl-ph]') && !o.querySelector('.pl-ph-wait'); });
  check(wiki.log.length > 0 && !(await N.$('.ov.open .car')) && (await N.$$('.ov.open .pl-none')).length === 1 && !(await shown()).text.includes('이곳의 사진과 소개를 찾지 못했어요'), '사진도 없으면 사진 칸을 두지 않고, 못 찾았다는 말은 한 번만');
  await shotsAt(N, 'place-none', 390, 844);
  await closeP();
  mode.kakaoFail = true; N.offline = true; // 일부러 낸 401 · 429 는 콘솔 오류로 세지 않음
  await openP({ 이름: '달빛 전망대', 지역: '강원', 국내: true });
  await N.waitForFunction(() => document.querySelector('.ov.open') && document.querySelector('.ov.open').textContent.includes('카카오맵에 연결하지 못했어요'), { timeout: 30000 });
  ok('카카오에 연결하지 못하면 한 줄과 바깥 링크');
  mode.kakaoFail = false; N.offline = false;
  await closeP();

  /* ══════════ 6. 해외: 위키미디어 사진 · 라이선스 · 소개 · 구글 지도 ══════════ */
  await sleep(300);
  wiki.log.length = 0; wiki.img.length = 0; wiki.fail.push('busy', 429); N.offline = true; // 첫 요청은 붐빔(HTTP 200 + error), 다음은 429
  await openP({ 이름: '에펠탑', 지역: '파리', 나라: '프랑스', 영어이름: 'Eiffel Tower', 분류: '자유', 국내: false, 왜: '비밀 메모', placeId: 'gp-tower' });
  await N.waitForFunction(() => { const c = document.querySelector('.ov.open [data-count]'); return c && c.textContent === '1 / 4'; }, { timeout: 30000 });
  N.offline = false;
  await sleep(400);
  const ph = await N.evaluate(() => { const o = overlays[0].el; return { cap: [...o.querySelectorAll('.slide')].map(s => [s.querySelector('figcaption').innerText.replace(/\s+/g, ' ').trim(), s.querySelector('figcaption a') && s.querySelector('figcaption a').href, s.querySelector(':scope > a').href, s.querySelector(':scope > a').target]), intro: o.querySelector('.pl-intro p').textContent, more: o.querySelector('.pl-intro a').href, g: o.querySelector('.btn.block').href, gt: o.querySelector('.btn.block').textContent.trim(), sub: [...o.querySelectorAll('.pl-t p span')].map(x => x.textContent), foot: [...o.querySelectorAll('.sheet-f button')].map(b => b.textContent), ok: [...o.querySelectorAll('.slide img')].slice(0, 2).every(i => i.naturalWidth > 0), blur: getComputedStyle(o.querySelector('.slide img')).filter }; });
  check(ph.cap.length === 4 && ph.cap[0][0] === '사진가 가 CC BY-SA 4.0' && ph.cap[0][1] === 'https://creativecommons.org/licenses/by-sa/4.0' && ph.cap[1][0].includes('사진가 나') && ph.cap.every(c => c[2].startsWith('https://commons.wikimedia.org/wiki/File:') && c[3] === '_blank'),
    '사진마다 만든 이와 라이선스 · 누르면 커먼즈 원본 · 대표 사진 먼저', ph.cap);
  check(!JSON.stringify(ph.cap).includes('phish') && ph.cap.some(c => c[0] === '사진가 바 CC0' && !c[1]) && !ph.more.startsWith('javascript'), '위키미디어 · 라이선스 사이트가 아닌 주소는 링크로 쓰지 않음', { cap: ph.cap, more: ph.more });
  check(!ph.cap.some(c => /Vegas|nobody|map|tiny/.test(c[2])), '다른 곳에서 찍은 사진, 저작자를 모르는 CC BY 사진, 지도 그림, 작은 그림은 뺌');
  check(ph.ok && ph.blur === 'none', '사진이 흐리지 않게 보임', ph.blur);
  check(ph.intro.startsWith('에펠탑은') && ph.more.startsWith('https://ko.wikipedia.org/wiki/') && ph.gt === '구글 지도에서 별점과 후기 보기' && ph.g === `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('파리 에펠탑')}&query_place_id=gp-tower`, '한국어 위키백과 소개와 더 보기 · 구글 지도에서 별점과 후기 보기', ph);
  check(ph.sub.join('|') === '파리|자유' && !ph.foot.length, '제목 아래 지역과 분류 두 칸 · 이미 일정에 있는 곳이면 넣기 버튼 없음', { sub: ph.sub, foot: ph.foot });
  check((await shown()).text.includes('일정에 있어요'), '대신 언제 일정에 있는지');
  const leak = wiki.log.filter(x => x.referer || x.cookie || x.method !== 'GET' || x.body || x.q.origin !== '*' || /비밀|Nora|Omar|장소 여행|nora|gp-tower/.test(JSON.stringify(x.q)));
  check(!leak.length && wiki.log[0].f === 'busy' && wiki.log[1].f === 429 && wiki.log.length <= 8 && !wiki.img.some(x => x.referer), `위키미디어에는 이름과 지역만 (referrer · 쿠키 없음, 붐빔과 429 는 다시, 요청 ${wiki.log.length}번)`, leak);
  await shotsAt(N, 'place-out', 390, 844); await shotsAt(N, 'place-out', 360, 640);
  await noSideScroll(N, '장소 창(해외)');
  await tap(N, '.ov.open [data-pl-step="1"]');
  await N.waitForFunction(() => document.querySelector('.ov.open [data-count]').textContent === '2 / 4');
  ok('사진 넘기기 버튼과 세는 글자');
  const n0 = wiki.log.length;
  await closeP();
  await openP({ 이름: '에펠탑', 지역: '파리', 나라: '프랑스', 영어이름: 'Eiffel Tower', 국내: false });
  await N.waitForSelector('.ov.open .pl-car');
  check(wiki.log.length === n0, '같은 곳을 다시 열면 요청 없이 (이 화면을 여는 동안만 기억)');
  await closeP();
  await openP({ 이름: '별빛다방', 지역: '도쿄', 나라: '일본', 국내: false });
  await N.waitForFunction(() => document.querySelector('.ov.open') && document.querySelector('.ov.open').textContent.includes('이곳의 사진과 소개를 찾지 못했어요'), { timeout: 20000 });
  check(!(await N.$('.ov.open .pl-intro')), '이름만 같은 회사 문서(지역이 안 나옴)는 쓰지 않음');
  await closeP();
  // 지역으로 거르기: 이름만 같은 다른 곳의 문서와 사진은 쓰지 않음
  const wmOf = p => N.evaluate(async p => { let intro; const l = await wmPlace(p, new AbortController().signal, x => { intro = x; }); return { t: l.map(x => x.title.replace(/^File:/, '')), intro: intro && intro.title }; }, { 국내: false, ...p });
  const asked = () => wiki.log.map(x => x.q.gsrsearch || '').filter(Boolean);
  wiki.log.length = 0;
  const far = await wmOf({ 이름: '긴모래 해변 스노클링 투어', 지역: '베트남 모래섬', 영어이름: 'Long Sand Beach' });
  check(!far.intro && far.t[0] === 'Long Sand Beach at Sandy Isle.jpg' && !far.t.some(t => /California|pier|Far beach|without/.test(t)), '먼 문서(소개 글과 대표 사진)와 먼 사진은 버리고, 이름과 지역으로 같이 찾은 사진만 · 이름에 장소 이름이 든 사진이 첫 장', far);
  check(far.t.at(-1) === 'Long Sand Beach in 1910.jpg' && !far.t.some(t => /helicopter/.test(t)), '옛날 사진은 맨 뒤로, 헬리콥터 · 군대 사진은 뺌', far.t);
  check(wiki.log[0].q.titles.split('|').includes('긴모래 해변') && wiki.log[0].q.titles.split('|').includes('모래섬') && asked().every(q => q.includes('"Sandy Isle"')), '이름 끝의 ‘투어’를 뺀 이름과 지역(‘베트남 모래섬’의 모래섬)을 한 요청에 · 커먼즈에는 지역 이름을 붙여 찾음', wiki.log.map(x => x.q.titles || x.q.gsrsearch));
  wiki.log.length = 0;
  const gen = await wmOf({ 이름: '밤시장', 지역: '모래섬', 나라: '베트남', 영어이름: 'Night Bazaar' });
  check(!gen.t.length && !gen.intro && asked().length && asked().every(q => q.includes('"Sandy Isle"')), '좌표도 지역도 없는 한국어 · 영어 문서(밤시장)는 받지 않음', gen);
  wiki.log.length = 0;
  const lost = await wmOf({ 이름: '푸른 웅덩이', 지역: '없는마을', 영어이름: 'Blue Pool' });
  const lost2 = await wmOf({ 이름: '푸른 웅덩이', 지역: '갈림', 나라: '프랑스', 영어이름: 'Blue Pool' });
  check(!lost.t.length && !lost2.t.length && !asked().some(q => !/" "/.test(q)), '지역 좌표를 모르면(또는 이름만 같은 다른 나라의 도시면) 사진이 몰린 곳을 그 장소로 보지 않음', { lost, lost2, q: asked() });
  const wide = await wmOf({ 이름: '끝자락 공원', 지역: '큰북도', 나라: '일본' }), city = await wmOf({ 이름: '끝자락 공원', 지역: '눈마을', 나라: '일본' });
  check(wide.intro === '끝자락 공원' && wide.t.join() === 'Cape park.jpg,Cape Park trail.jpg' && !city.intro && !city.t.length, '넓은 지역(도 · 주)은 320km 떨어진 곳도 받고, 도시는 받지 않음', { wide, city });
  const home = await wmOf({ 이름: '은빛문', 지역: '서울', 나라: '한국', 국내: true });
  check(home.intro === '은빛문' && home.t[0] === 'Silver gate.jpg', '국내 장소는 나라 칸이 한국이어도 거리로 확인해서 소개 글과 사진을 보임', home);
  const geo2 = await wmOf({ 이름: '두루국', 나라: '조지아', 영어이름: 'Duru', kind: 'dest' });
  check(geo2.intro === '두루국' && wiki.log.some(x => x.host === 'en.wikipedia.org' && x.q.titles === 'Duru (country)') && !wiki.log.some(x => x.q.titles === 'Duru'), '영어 제목은 확인한 한국어 문서가 가리키는 것 먼저', { geo2 });
  const re = await N.evaluate(() => ({ ship: [...['Governor X visit.jpg', 'Battle ship.jpg', 'Harbor 1885.jpg'], ...['Beach 1998.jpg', 'DSC 2019 4524.jpg', 'Friendship tower.jpg']].map(t => WM_LATE.test(t)).join(), map: ['City map.jpg', 'Flag of X.jpg', 'Chartres cathedral.jpg', 'Plantation.jpg'].map(t => wmPhotoName(t)).join(), land: [wmLand('베트남').code, wmLand('터키').code, wmLand('한국').code, wmLand('방콕')].join() }));
  check(re.ship === 'true,true,true,false,false,false' && re.map === 'false,false,true,true' && re.land === 'VN,TR,KR,', '파일 이름 거르기(1800~1960년대 · 총독 · 배는 뒤로, 1998 은 그대로) · 나라 이름', re);
  // 도중에 못 받아도 창은 멈추지 않고, 못 받은 결과는 기억하지 않음
  N.offline = true; wiki.fail.push(500);
  await openP({ 이름: '에펠탑', 지역: '도쿄', 영어이름: 'Eiffel Tower', 국내: false });
  await N.waitForFunction(() => { const o = document.querySelector('.ov.open'); return o && o.querySelector('[data-pl-ph]') && !o.querySelector('.pl-ph-wait'); }, { timeout: 20000 });
  check(!(await N.$('.ov.open .pl-car')) && await N.evaluate(() => ![...WM.one.keys()].some(k => k.includes('도쿄') && k.includes('에펠탑'))), '첫 요청이 실패해도 창이 멈추지 않고, 지역을 확인하지 못한 사진은 보이지 않음 (기억하지도 않음)');
  await closeP(); N.offline = false;
  // 추천 목록의 작은 사진
  wiki.log.length = 0;
  const th = await N.evaluate(async () => { const L = [{ 이름: '에펠탑', 지역: '파리', 국내: false }, { 이름: '없는곳', 지역: '파리', 국내: false }, { 이름: '다낭', 국내: false }]; const m = await placeThumbs(L), a = L.map(p => m.get(placeKey(p))); await placeThumbs(L); return { a, map: m instanceof Map }; });
  check(th.map && th.a[0] && Object.keys(th.a[0]).sort().join() === 'by,lic,licUrl,page,src' && th.a[1] === null && th.a[2] === null && wiki.log.length === 3, 'placeThumbs: 한 번에 물어 Map(placeKey → 사진 | null) · 지도 그림뿐이면 영어 문서도 한 번 보고 null · 두 번째는 요청 없음', { th, n: wiki.log.length });
  wiki.log.length = 0;
  const tf = await N.evaluate(async () => { const L = [['긴모래 해변', '모래섬', 'Long Sand Beach'], ['밤시장', '모래섬', 'Night Bazaar'], ['에펠탑', '모래섬', 'Eiffel Tower'], ['끝자락 공원', '큰북도', ''], ['은빛문', '서울', '', true]].map(([이름, 지역, 영어이름, 국내 = false]) => ({ 이름, 지역, 영어이름, 국내 })); const m = await placeThumbs(L); return L.map(p => { const v = m.get(placeKey(p)); return v ? decodeURIComponent(v.page.split('File:')[1]) : null; }); });
  check(tf.join() === ',,,Cape park.jpg,Silver gate.jpg' && wiki.log.length <= 5, `작은 사진도 지역으로 거름: 먼 문서 · 일반 문서는 null · 대표 그림이 지도면 그 문서의 영어 문서에서 (요청 ${wiki.log.length}번)`, tf);

  /* ══════════ 7. 일정에 넣기 ══════════ */
  // (1) 카카오에서 찾은 곳 + 날짜 있음 → 바로 저장, 위치는 { src, kakaoId, q } 만
  await N.evaluate(d1 => { window.__added = []; openPlace({ 이름: '하늘시장 본점', 지역: '대구', 분류: '식사', 왜: '국물이 좋다고 해요', 날짜: d1, 국내: true }, { onAdd: r => window.__added.push(r) }); }, d1);
  await frameOn();
  const f1 = await N.$$eval('.ov.open .sheet-f button', b => b.map(x => `${x.textContent}:${x.className}`));
  check(f1.join('|') === '보류에 담기:btn ghost|일정에 넣기:btn primary', '맨 아래: 보류에 담기(보조) · 일정에 넣기(주)', f1);
  await shotsAt(N, 'place-kr-add', 390, 844); await shotsAt(N, 'place-kr-add', 360, 640);
  await noSideScroll(N, '장소 창(국내)');
  await tap(N, '.ov.open [data-pl-add="plan"]');
  await hasToast(N, '일정에 넣었어요');
  await N.waitForFunction(() => S.pending === 0 && window.__added.length === 1);
  const a1 = await N.evaluate(() => window.__added[0]), r1 = await row(a1.id);
  check(!a1.held && a1.date === d1 && r1.제목 === '하늘시장 본점' && r1.장소 === '대구 하늘시장 본점' && r1.분류 === '식사' && r1.메모 === '국물이 좋다고 해요' && r1.날짜 === d1 && canon(r1.위치) === canon({ src: 'kakao', kakaoId: '4001', q: '대구 하늘시장 본점' }) && !JSON.stringify(r1).includes('가짜구'),
    '저장한 것: 제목 · 장소 · 분류 · 메모와 위치 {src, kakaoId, q} 뿐 (카카오가 준 주소와 좌표는 없음)', r1);
  const cl = await N.evaluate(() => ({ n: overlays.length, st: history.state, skip: skipPops, len: history.length, nav: navigation.entries().map(e => `${e.url.slice(-20)}`).length, idx: navigation.currentEntry.index }));
  check(!cl.n && !(cl.st && cl.st.ov) && !cl.skip, '넣은 뒤 창과 history 가 정리됨', cl);
  await N.evaluate(() => [...document.querySelectorAll('#toasts .toast button')].pop().click());
  await N.waitForFunction(id => S.pending === 0 && !S.data.일정.some(r => r.id === id), {}, a1.id);
  ok('‘되돌리기’ → 일정에서 빠짐');
  // (2) 보류에 담기 → 다시 열면 넣기 버튼 대신 상태
  await openP({ 이름: '하늘시장 본점', 지역: '대구', 분류: '없는 분류', 국내: true });
  await frameOn();
  await tap(N, '.ov.open [data-pl-add="hold"]');
  await hasToast(N, '보류에 담았어요');
  await N.waitForFunction(() => S.pending === 0 && S.data.일정.some(r => r.제목 === '하늘시장 본점' && isHeld(r)));
  const held = await row(await N.evaluate(() => S.data.일정.find(r => r.제목 === '하늘시장 본점').id));
  check(held.보류 === '예' && held.날짜 === '' && held.분류 === '기타', '보류에 담기: 날짜 없이 보류로 · 모르는 분류는 기타', held);
  await openP({ 이름: '하늘시장 본점', 지역: '대구', 국내: true });
  await frameOn();
  check((await shown()).text.includes('보류에 담겨 있어요') && !(await N.$('.ov.open [data-pl-add]')), '이미 담은 곳은 버튼 대신 ‘보류에 담겨 있어요’');
  await closeP();
  // (3) 날짜가 없거나 여행 밖 → 일정 폼이 채워져 열리고, 저장하면 결과 · 그냥 닫으면 null
  await N.evaluate(d => { window.__added = []; openPlace({ 이름: '달빛 전망대 주차장', 지역: '강원', 분류: '이동', 왜: '바로 옆', 날짜: d, 국내: true }, { onAdd: r => window.__added.push(r) }); }, ymdOff(200));
  await frameOn();
  await N.waitForFunction(() => overlays[0].pushed);
  await sleep(700);
  await tap(N, '.ov.open [data-pl-add="plan"]');
  await sheetReady(N, '.ov.open form input[name="제목"]');
  await N.waitForFunction(() => overlays.length === 1 && overlays[0].pushed && history.state.ov === 1);
  const fv = await N.evaluate(() => ({ t: document.querySelector('.ov.open input[name="제목"]').value, p: document.querySelector('.ov.open input[name="장소"]').value, geo: document.querySelector('.ov.open [data-geo]').textContent.trim() }));
  check(fv.t === '달빛 전망대 주차장' && fv.p === '강원 달빛 전망대 주차장' && fv.geo.includes('지도에서 바꾸기'), '날짜가 없으면(여행 밖이어도) 일정 폼이 채워져 열림', fv);
  await tap(N, `.ov.open .opt.dopt[data-v="${d2}"]`);
  await tap(N, '.ov.open [data-save]');
  await N.waitForFunction(() => S.pending === 0 && window.__added.length === 1);
  const a3 = await N.evaluate(() => window.__added[0]), r3 = await row(a3.id);
  check(a3.date === d2 && !a3.held && r3.날짜 === d2 && r3.메모 === '바로 옆' && r3.위치.kakaoId === '3002' && Object.keys(r3.위치).length === 3, '폼에서 저장하면 onAdd 로 결과', { a3, r3 });
  const nul = await N.evaluate(async () => { const p = addPlace({ 이름: '그냥 닫기' }); await new Promise(r => setTimeout(r, 500)); closeOverlay(); return p; });
  check(nul === null && !(await N.evaluate(() => S.data.일정.some(r => r.제목 === '그냥 닫기'))), '폼을 그냥 닫으면 null, 아무것도 안 만듦');
  // 적던 폼을 실수로 닫음: ‘다시 열기’로 들고 있는 동안은 결과를 미룸 → 다시 열어 저장하면 그 행, 버리면 null
  const slipped = async name => { await N.evaluate(n => { window.__r = 'wait'; addPlace({ 이름: n }).then(r => { window.__r = r; }); }, name); await sheetReady(N, '.ov.open form input[name="제목"]'); await N.type('.ov.open textarea[name="메모"]', '적던 메모'); await N.evaluate(() => closeOverlay(true)); await sleep(500); return N.evaluate(() => window.__r); };
  const h1 = await slipped('다시 열 곳'); await tap(N, '#toasts .toast:last-child button'); await sheetReady(N, '.ov.open form'); await tap(N, '.ov.open [data-save]'); await N.waitForFunction(() => window.__r !== 'wait');
  const h2 = await N.evaluate(() => { const rs = S.data.일정.filter(r => r.제목 === '다시 열 곳'); return [rs.length, !!window.__r && rs[0].id === window.__r.id, rs[0].메모]; });
  check(h1 === 'wait' && h2.join() === '1,true,적던 메모', '실수로 닫은 폼을 다시 열어 저장하면 addPlace 가 그 행을 돌려줌', [h1, h2]);
  const h3 = await slipped('버릴 곳'); await N.evaluate(() => { openForm('일정'); }); await N.waitForFunction(() => window.__r === null); await N.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(400);
  check(h3 === 'wait' && !(await N.evaluate(() => S.data.일정.some(r => r.제목 === '버릴 곳'))), '다른 창이 열려 들고 있던 폼을 버리면 addPlace 는 null', h3);
  await N.waitForFunction(() => !overlays.length && !document.querySelector('.ov'));

  /* ══════════ 8. ‘후기 요약’ 칸 (D 의 AI.mountReview 자리, 가짜) ══════════ */
  await N.evaluate(() => { window.__rv = { calls: [], off: 0 }; window.AI = { ...window.AI, canReview: () => 'ok', mountReview(el, o) { window.__rv.calls.push(o); el.innerHTML = '<p>가짜 요약 자리</p>'; return () => { window.__rv.off++; }; } }; });
  len = await N.evaluate(() => history.length);
  await N.evaluate(() => { S.tab = 'plan'; render(); });
  await openP({ 이름: '달빛 전망대', 지역: '강원', 나라: '대한민국', 국내: true, 왜: '비밀 메모' }, { foot: 'none' });
  await frameOn();
  for (let i = 0; i < 40 && !(N.frames().some(f => f.url().endsWith('3001?p2'))); i++) await sleep(100);
  check(await N.evaluate(() => window.__rv.calls.length) === 0, '‘후기 요약’은 그 칸을 누를 때 처음 그림');
  await tap(N, '.ov.open [data-pl-tab="sum"]');
  const rv = await N.evaluate(() => ({ c: window.__rv.calls, sel: [...document.querySelectorAll('.ov.open [data-pl-tab]')].map(b => `${b.textContent}:${b.getAttribute('aria-selected')}`), see: document.querySelector('.ov.open [data-pl-see]').getClientRects().length, sum: document.querySelector('.ov.open [data-pl-sum]').innerText }));
  check(rv.c.length === 1 && canon(rv.c[0]) === canon({ name: '달빛 전망대', area: '강원, 대한민국' }) && rv.sel.join('|') === '사진과 후기:false|후기 요약:true' && !rv.see && rv.sum.includes('가짜 요약'), 'mountReview 에는 우리가 가진 이름과 지역만 (카카오가 준 것 없음)', rv);
  await shotsAt(N, 'place-review', 390, 844);
  await tap(N, '.ov.open [data-pl-tab="see"]');
  check(await N.evaluate(() => window.__rv.calls.length === 1 && document.querySelectorAll('.pl-frame iframe').length === 1 && window.__rv.off === 0), '칸을 오가도 카카오 화면과 요약은 다시 불러오지 않음');
  await closeP();
  check(await N.evaluate(() => window.__rv.off) === 1, '창을 닫으면 mountReview 가 준 정리 함수를 한 번');
  await N.evaluate(() => { const r = placeOfRow('일정', { id: 'x', 제목: '하늘시장 별관', 장소: '대구 하늘시장 별관' }); openPlace(r); });
  await tap(N, '.ov.open [data-pl-tab="sum"]');
  check(await N.evaluate(() => JSON.stringify(window.__rv.calls.at(-1)) === JSON.stringify({ name: '하늘시장 별관', area: '대구' }) && document.querySelector('.ov.open .pl-t h3').textContent === '대구 하늘시장 별관'), '일정에서 열면 제목 줄은 적힌 장소 그대로, 후기 요약은 추천에서 열 때와 같은 이름과 지역');
  await frameOn();
  check((await shown()).src.endsWith('/4002'), '장소 칸이 ‘지역 이름’이면 나눠서 카카오에서 찾음');
  await closeP();

  /* ══════════ 8-2. 상세 주소는 위키미디어 · 후기 요약에 가지 않음 ══════════ */
  wiki.log.length = 0;
  await N.evaluate(() => openPlace(placeOfRow('숙소', { id: 'x', 숙소명: '지민이네 집', 주소: '서울 가짜구 비밀로 161, 101동 1203호' })));
  await N.waitForFunction(() => { const o = document.querySelector('.ov.open'); return o && o.querySelector('[data-pl-ph]') && !o.querySelector('.pl-ph-wait'); });
  await tap(N, '.ov.open [data-pl-tab="sum"]');
  const ad = { rv: await N.evaluate(() => window.__rv.calls.at(-1)), q: decodeURIComponent(JSON.stringify(wiki.log.map(x => x.q))) };
  check(ad.rv.name === '지민이네 집' && ad.rv.area === '서울' && ad.q.includes('지민이네 집') && !/비밀로|161|101동|1203/.test(ad.q), '숙소 주소: 위키미디어 요청과 후기 요약에는 시 · 구까지만 (없는 구 이름은 빼고)', ad);
  await closeP();
  const ar = await N.evaluate(() => ({
    area: ['서울 강남구 테헤란로 123, 101동 1202호 (역삼동)', '서울 비밀아파트 101동 1203호', '비밀아파트 101동 1203호', '강원특별자치도 강릉시 가짜길 5', '12-3 Example St, Honolulu', '12 Rue X, 75001 Paris, France', '12 Rue Example Paris', 'Unit 5, 12 Secret Rd, Honolulu, HI 96815', 'Lahug, Cebu City, Cebu, Philippines'].map(areaOfAddr).join('|'),
    addr: ['테헤란로 12길 5', '테헤란로12길 5-3', '비밀로 161', '서울 가짜구 비밀로 161, 101동 1203호', '가짜동 123-4', '가짜아파트 101동', '12-3 Example St, Honolulu'].map(isAddr),
    name: ['을지로 3가', '종로3가역', '강남역 2번 출구', '에펠탑', '5th Avenue', '63빌딩', '올레길 7코스'].map(isAddr),
    btn: [placeBtn('일정', { id: 'x', 제목: '집들이', 장소: '비밀로 161, 101동 1203호' }), placeBtn('일정', { id: 'x', 제목: '점심', 장소: '을지로 3가' }) ? 'y' : ''],
  }));
  check(ar.area === '서울 강남구|서울||강원특별자치도 강릉시|Honolulu|Paris||Honolulu|Cebu City, Cebu' && ar.addr.every(Boolean) && !ar.name.some(Boolean) && ar.btn.join() === ',y', '주소에서는 지역만 · 장소 칸이 주소면 ‘사진과 후기’ 버튼을 두지 않음 (역 · 거리 이름은 그대로)', ar);

  await placeWords({ ...h, N, mode, wiki, closeP, frameOn, shown });

  /* ══════════ 8-3. 추천 → 일정에 넣기 → 일정에서 다시 열기: 같은 사진 · 같은 요약 ══════════ */
  await N.evaluate(d1 => { window.__added = []; openPlace({ 이름: '무명탑', 지역: '파리', 영어이름: 'Eiffel Tower', 국내: false, 날짜: d1, kind: 'place' }, { onAdd: r => window.__added.push(r) }); }, d1);
  await N.waitForSelector('.ov.open .pl-car', { timeout: 20000 });
  await tap(N, '.ov.open [data-pl-tab="sum"]');
  await tap(N, '.ov.open [data-pl-tab="see"]');
  await tap(N, '.ov.open [data-pl-add="plan"]');
  await N.waitForFunction(() => S.pending === 0 && window.__added.length === 1);
  const eid = await N.evaluate(() => window.__added[0].id), er = await row(eid);
  check(er.영어이름 === 'Eiffel Tower' && er.장소 === '파리 무명탑' && er.날짜 === d1, '넣은 일정에 영어이름이 같이 남음', er);
  wiki.log.length = 0;
  const reopen = () => N.evaluate(id => openPlace({ ...placeOfRow('일정', S.data.일정.find(r => r.id === id)), 국내: false }), eid);
  await reopen();
  await N.waitForSelector('.ov.open .pl-car');
  await tap(N, '.ov.open [data-pl-tab="sum"]');
  const same = await N.evaluate(() => window.__rv.calls.slice(-2).map(c => JSON.stringify(c)));
  check(!wiki.log.length && same[0] === same[1] && same[0] === JSON.stringify({ name: '무명탑', area: '파리' }), '일정에서 다시 열어도 요청 없이 같은 사진, 후기 요약도 같은 이름과 지역(받은 요약을 이어 씀)', same);
  await closeP();
  await N.evaluate(() => WM.one.clear());
  await reopen();
  await N.waitForSelector('.ov.open .pl-car', { timeout: 20000 });
  check(wiki.log.some(x => JSON.stringify(x.q).includes('Eiffel Tower')), '앱을 새로 연 뒤에도 영어이름으로 같은 사진을 찾음');
  await closeP();
  await N.evaluate(id => openForm('일정', id), eid);
  await sheetReady(N, '.ov.open form input[name="제목"]');
  check(!(await N.$('.ov.open [name="영어이름"]')) && !(await N.$eval('.ov.open .sheet', e => e.textContent)).includes('Eiffel') && await N.evaluate(() => !fieldsFor('일정', curTrip()).some(f => f.k === '영어이름')), '영어이름은 일정 폼에 보이지 않음 (AI 가 쓰는 칸 목록에도 없음)');
  await N.$eval('.ov.open input[name="제목"]', e => { e.value = '다른 탑'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await tap(N, '.ov.open [data-save]');
  await N.waitForFunction(id => S.pending === 0 && !overlays.length && S.data.일정.find(r => r.id === id).제목 === '다른 탑', {}, eid);
  check((await row(eid)).영어이름 === '', '제목이나 장소를 고치면 영어이름은 비움');
  // 날짜가 없어서 폼으로 넣을 때도
  await N.evaluate(() => { window.__p = addPlace({ 이름: '무명탑 둘', 지역: '세부 시티', 영어이름: 'Eiffel Tower' }); });
  await sheetReady(N, '.ov.open form input[name="제목"]');
  await tap(N, '.ov.open [data-save]');
  const e2 = await row((await N.evaluate(() => window.__p)).id);
  check(e2.영어이름 === 'Eiffel Tower' && e2.제목 === '무명탑 둘', '폼을 거쳐 넣어도 영어이름이 남음', e2);
  await N.waitForFunction(() => !overlays.length && !document.querySelector('.ov') && S.pending === 0);
  // 창을 연 사이 다른 사람이 같은 곳을 넣음
  await N.evaluate(d1 => { window.__added = []; openPlace({ 이름: '겹치는 탑', 지역: '세부 시티', 국내: false, 날짜: d1 }, { onAdd: r => window.__added.push(r) }); }, d1);
  await N.waitForSelector('.ov.open [data-pl-add="plan"]');
  await N.evaluate(d1 => createRow('일정', { id: 'pl-dup', 날짜: d1, 시간: '', 제목: '겹치는 탑', 분류: '기타', 장소: '', 메모: '', 순서: 30 }), d1);
  await tap(N, '.ov.open [data-pl-add="plan"]');
  await hasToast(N, '이미 일정에 있어요.');
  await sleep(600);
  check(await N.evaluate(() => !overlays.length && !window.__added.length && S.data.일정.filter(r => r.제목 === '겹치는 탑').length === 1), '창을 연 사이 같은 곳이 생겼으면 두 줄로 넣지 않음');

  /* ══════════ 9. 여행지(dest) + foot 단추 ══════════ */
  await N.evaluate(() => { window.__run = 0; openPlace({ 이름: '다낭', 지역: '베트남', 나라: '베트남', 국내: false, kind: 'dest' }, { foot: { label: '이 여행 만들기', run: () => { window.__run = overlays.length + 1; } } }); });
  await N.waitForSelector('.ov.open .pl-car .slide:nth-child(2)', { timeout: 20000 });
  const de = await N.evaluate(() => ({ sub: document.querySelector('.ov.open .pl-t p').textContent, g: document.querySelector('.ov.open .btn.block').textContent.trim(), href: document.querySelector('.ov.open .btn.block').href, f: [...document.querySelectorAll('.ov.open .sheet-f button')].map(b => b.textContent) }));
  check(de.sub === '베트남' && de.g === '구글 지도에서 보기' && de.f.join() === '이 여행 만들기', '여행지: 문서에 실린 사진 · 나라(한 번만) · 받은 단추 하나', de);
  check(de.href.endsWith(encodeURIComponent('베트남 다낭')), '해외 여행지의 구글 지도 검색어에는 나라가 붙음', de.href);
  await tap(N, '.ov.open [data-pl-tab="sum"]');
  check(await N.evaluate(() => JSON.stringify(window.__rv.calls.at(-1))) === JSON.stringify({ name: '다낭', area: '베트남' }), '여행지의 후기 요약에도 나라는 한 번만');
  await tap(N, '.ov.open [data-pl-tab="see"]');
  await sleep(300);
  await N.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(N, 'place-dest', 390, 844);
  await tap(N, '.ov.open [data-pl-run]');
  await N.waitForFunction(() => window.__run === 1 && !overlays.length);
  ok('받은 단추는 창을 닫은 뒤에 실행');
  check(await N.evaluate(() => placeIsKR({ 이름: 'x', 국내: true }) && !placeIsKR({ 이름: 'x', 국내: false }) && placeIsKR({ 이름: 'x', 위치: { lat: 37.57, lng: 126.98 } }) && !placeIsKR({ 이름: 'x', 위치: { lat: 48.8, lng: 2.3 }, 지역: '파리' })), 'placeIsKR: 정해 준 값 → 위치');
  await sleep(500);
  await N.evaluate(() => openPrivacy());
  await sheetReady(N, '.ov.open [data-help="pv-4"]');
  const pv = await helpText(N, '.ov.open [data-help="pv-4"]');
  check(pv.includes('위키미디어(위키백과)로 가요') && pv.includes('카카오맵을 이 앱 안에 바로 여는') && !/[·•—–]/.test(pv), '개인정보 안내: 사진은 위키미디어로 이름과 지역, 국내 장소 화면은 카카오맵을 바로 엶', pv);
  await N.evaluate(() => closeOverlay());

  /* ══════════ 10. 보기 전용 · ?photos 가 없으면 위키미디어를 부르지 않음 ══════════ */
  const mode2 = await mkMode(), wiki2 = fakePlaceServers(mode2, png);
  const invite = await N.evaluate(id => inviteURL(groupById(id)), gid);
  const ctx2 = await browser.createBrowserContext();
  const V = await open(ctx2, `${invite}&emu&as=omar`, 'V');
  await fakeMapServers(V, mode2);
  await signedIn(V);
  await V.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await V.evaluate(() => openPlace({ 이름: '새로운 탑', 지역: '파리', 국내: false }));
  await V.waitForSelector('.ov.open [data-pl-add="plan"]');
  await sleep(500);
  check(!wiki2.log.length, '자동화 브라우저에서 ?photos 가 없으면 위키미디어 요청 0건');
  await V.evaluate(() => closeOverlay());
  const vUid = await V.evaluate(() => myUid());
  await N.evaluate((id, u) => setViewer(id, u, true), gid, vUid);
  await V.waitForFunction(() => !canEdit(curTrip(), 'plan'), { timeout: 20000 });
  await V.waitForFunction(() => !overlays.length && !document.querySelector('.ov'));
  await V.evaluate(() => openPlace({ 이름: '새로운 탑', 지역: '파리', 국내: false }));
  await V.waitForSelector('.ov.open .btn.block');
  check(!(await V.$('.ov.open .sheet-f')) && await V.evaluate(() => addPlace({ 이름: '몰래' }, { hold: true })) === null, '보기 전용: 장소 창은 보이고 넣기 버튼은 없음 · addPlace 도 null');
  check(!mode.kkMain.filter(u => !u.includes('place.map')).length, '카카오 스크립트는 앱 페이지에서 받지 않음', mode.kkMain);
  /* ══════════ 11. 사람이 고른 날: 간단 모임은 모임 날짜 밖 · 지난 날이어도 그날로 ══════════ */
  const mid = await mkGroup(N, { 이름: '날짜 모임', kind: 'meetup', 시작일: ymdOff(10) });
  await N.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, mid);
  await N.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  await N.evaluate(id => openGroup(id), mid);
  await N.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, mid);
  const picked = await N.evaluate(async (a, b) => { const out = []; for (const d of [a, b]) out.push(await addPlace({ 이름: `고른 날 ${d}`, 국내: true }, { date: d })); return { out, n: overlays.length, rows: rowsOf('일정').map(r => r.날짜).sort() }; }, ymdOff(40), ymdOff(-20));
  check(!picked.n && picked.out.map(x => x && x.date).join() === [ymdOff(40), ymdOff(-20)].join() && picked.rows.join() === [ymdOff(-20), ymdOff(40)].join(), '모임 날짜 밖이나 지난 날을 골라도 폼 없이 고른 날로 바로 저장', picked);
  await N.waitForFunction(() => S.pending === 0);
  // 간단 모임: 지난 날에 간 곳은 ‘이미 있음’으로 보지 않음 (다시 넣을 수 있음), 앞으로의 일정과 보류는 봄
  const meetSeen = await N.evaluate(async (past, next) => {
    const p = { 이름: '단골 식당', 지역: '서울', 국내: true }, seen = () => { const r = placeRow(p); return r ? r.날짜 || '보류' : ''; };
    const a = await addPlace(p, { date: past }), out = [seen()];
    const b = await addPlace(p, { date: next }); out.push(seen());
    deleteRow('일정', b.id); out.push(seen());
    const c = await addPlace(p, { hold: true }); out.push(seen());
    deleteRow('일정', c.id); deleteRow('일정', a.id); return out;
  }, ymdOff(-20), ymdOff(40));
  check(meetSeen.join('|') === `|${ymdOff(40)}||보류`, '정기 모임: 지난번에 간 곳은 다시 넣을 수 있고, 앞으로의 일정이나 보류에 있으면 있다고 함', meetSeen);
  await N.waitForFunction(() => S.pending === 0 && !S.data.일정.some(r => r.제목 === '단골 식당') && FB.meta.rows && !FB.meta.rows.hasPendingWrites); // 지운 것까지 서버와 맞춰진 다음에
  await N.evaluate(past => addPlace({ 이름: '단골 식당', 지역: '서울', 국내: false }, { date: past }), ymdOff(-20));
  await N.evaluate(() => openPlace({ 이름: '단골 식당', 지역: '서울', 국내: false }));
  await N.waitForSelector('.ov.open [data-pl-add="plan"]');
  check(!(await shown()).text.includes('일정에 있어요'), '장소 창에도 넣기 버튼이 있음');
  await closeP();

  /* ══════════ 12. 영어이름: 이름에 지역이 들어 있거나 지역이 없는 추천, 반복 일정의 회차 ══════════ */
  await N.waitForFunction(() => S.pending === 0);
  await N.evaluate(id => openGroup(id), gid);
  await N.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  for (const [이름, 지역] of [['오사카무명탑', '오사카'], ['이름뿐인 탑', '']]) {
    const id = await N.evaluate(async (p, d1) => (await addPlace(p, { date: d1 })).id, { 이름, 지역, 영어이름: 'Eiffel Tower', 국내: false }, d1);
    await N.waitForFunction(() => S.pending === 0);
    check((await row(id)).장소 === 이름, `${이름}: 장소 칸은 이름뿐`);
    await N.evaluate(id => { WM.one.clear(); openPlace({ ...placeOfRow('일정', S.data.일정.find(r => r.id === id)), 국내: false }); }, id);
    await N.waitForSelector('.ov.open .pl-car', { timeout: 20000 });
    ok(`${이름}: 일정에서 다시 열어도 영어이름으로 사진을 찾음`);
    await closeP();
  }
  const sr = await N.evaluate(async d0 => {
    const list = () => S.data.일정.filter(r => r.시리즈 === 'pl-rep').sort(byDate), en = () => list().map(r => r.영어이름 || '-').join();
    const settle = async () => { while (S.pending) await new Promise(r => setTimeout(r, 50)); };
    createSeries({ id: 'pl-rep', 날짜: d0, 시간: '', 제목: '무명탑', 분류: '자유', 장소: '세부 시티 무명탑', 메모: '', 위치: '', 영어이름: 'Eiffel Tower', 반복: ruleFrom(d0, '주', '') });
    await settle(); const out = [en()];
    runPlanOps([{ action: 'delete', sheet: '일정', id: 'pl-rep', record: null }, ...seriesSkipOps(list()[0])]); // 첫 회차만 지움 → 정의가 다음 회차로
    await settle(); out.push(en());
    const all = S.data.일정; S.data.일정 = all.filter(r => r.시리즈 !== 'pl-rep' || r === list()[0]); // 남은 회차가 하나뿐일 때의 다음 회차
    out.push((seriesSkipOps(S.data.일정.find(r => r.시리즈 === 'pl-rep'))[0].record || {}).영어이름); S.data.일정 = all;
    return out;
  }, d0);
  check(sr.join('|') === ['Eiffel Tower,Eiffel Tower,Eiffel Tower,Eiffel Tower', 'Eiffel Tower,Eiffel Tower,Eiffel Tower,Eiffel Tower', 'Eiffel Tower'].join('|'), '반복 일정: 모든 회차에 영어이름', sr);
  const srRow = await N.evaluate(() => S.data.일정.filter(r => r.시리즈 === 'pl-rep').sort(byDate).map(r => r.id));
  check((await row(srRow[2])).영어이름 === 'Eiffel Tower', '회차의 영어이름이 저장됨 (규칙이 막지 않음)');
  await N.evaluate(id => openForm('일정', id), srRow[1]);
  await sheetReady(N, '.ov.open form input[name="제목"]');
  await N.$eval('.ov.open input[name="제목"]', e => { e.value = '다른 탑'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await tap(N, '.ov.open [data-save]');
  await sheetReady(N, '.ov.open [data-scope="all"]');
  await tap(N, '.ov.open [data-scope="all"]');
  await N.waitForFunction(() => S.pending === 0 && !overlays.length && S.data.일정.filter(r => r.시리즈 === 'pl-rep' && r.제목 === '다른 탑').length === 3);
  const sr2 = await N.evaluate(() => S.data.일정.filter(r => r.시리즈 === 'pl-rep').sort(byDate).map(r => r.영어이름 || '-').join());
  check(sr2 === 'Eiffel Tower,-,-,-', '이후 모두 제목을 바꾸면 그 회차들의 영어이름도 비움 (앞 회차는 그대로)', sr2);
  await N.waitForFunction(() => !document.querySelector('.ov'));

  /* ══════════ 13. 저장된 장소 ID 로 바로 연 카카오 화면: 없어진 곳일 때 이름으로 찾는 링크 ══════════ */
  const bar = () => N.evaluate(() => { const b = document.querySelector('.ov.open .pl-bar'), r = [...b.children].map(x => x.getBoundingClientRect()); return { t: [...b.children].map(x => x.textContent.trim()), href: (b.querySelector('a') || {}).href, rows: new Set(r.map(x => Math.round(x.top))).size, over: b.scrollWidth - b.clientWidth, small: r.filter(x => x.height < 43.5).length, cut: [...b.querySelectorAll('.mapb')].filter(x => x.scrollWidth > x.clientWidth + 1).length }; });
  await N.evaluate(() => openPlace(placeOfRow('일정', S.data.일정.find(r => r.id === 'pl-kr')), { foot: 'none' }));
  await frameOn();
  await N.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(300);
  const b1 = await bar();
  check(b1.t.join('|') === '카카오맵에서 찾기|새 창으로 열기' && b1.href === `https://map.kakao.com/link/search/${encodeURIComponent('달빛 전망대')}` && b1.rows === 1 && b1.over <= 0 && !b1.small && !b1.cut, '저장된 ID 로 열면 ‘카카오맵에서 찾기’ 링크가 하나 더 (360px 한 줄, 44px)', b1);
  await noSideScroll(N, '장소 창(저장된 카카오 장소)');
  await shotsAt(N, 'place-kr-saved', 360, 640); await shotsAt(N, 'place-kr-saved', 390, 844);
  await closeP();
  await openP({ 이름: '하늘시장 별관', 지역: '대구', 국내: true }, { foot: 'none' });
  await frameOn();
  check((await bar()).t.join('|') === '새 창으로 열기', '방금 찾아서 연 곳에는 그 링크가 없음', await bar());
  await closeP();
  await N.evaluate(() => openPrivacy());
  await sheetReady(N, '.ov.open [data-help="pv-4"]');
  const pv4 = await helpText(N, '.ov.open [data-help="pv-4"]');
  check(pv4.includes('이름은 일정이나 예약에 적은 글 그대로예요') && pv4.includes('모두 알아보지는 못해요'), '개인정보 안내: 적은 글이 그대로 나가고 주소를 모두 가려내지는 못한다고 적음', pv4);
  await N.evaluate(() => closeOverlay());
  await wikiMore({ N, wiki, wmOf, closeP, openP, check, shown, shotsAt });

  /* ══════════ 14. 아이폰 사파리(26.2 전): Navigation API 가 없고, iframe 이 history 를 쌓으면 바깥 history.state 가 null ══════════ */
  await N.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await goTab(N, 'plan');
  await N.evaluate(() => {
    window.__alive = true;
    window.__nav = Object.getOwnPropertyDescriptor(window, 'navigation'); Object.defineProperty(window, 'navigation', { value: undefined, configurable: true });
    // 흉내: 이 페이지가 마지막으로 쌓거나 옮긴 뒤에 history 가 길어졌으면 iframe 이 쌓은 것 → state 는 null
    const real = Object.getOwnPropertyDescriptor(History.prototype, 'state'), push = history.pushState.bind(history), put = history.replaceState.bind(history);
    let len = history.length; const mark = () => { len = history.length; };
    Object.defineProperty(history, 'state', { configurable: true, get: () => (history.length > len ? null : real.get.call(history)) });
    history.pushState = (...a) => { push(...a); mark(); }; history.replaceState = (...a) => { put(...a); mark(); };
    window.addEventListener('popstate', mark, true);
    window.__wkOff = () => { window.removeEventListener('popstate', mark, true); delete history.state; delete history.pushState; delete history.replaceState; Object.defineProperty(window, 'navigation', window.__nav); };
  });
  const openKr = async () => { // 장소 창을 열고 가짜 화면이 세 번 옮겨 다닐 때까지
    len = await N.evaluate(() => history.length);
    await N.evaluate(() => { document.querySelector('#view .tl-w[data-pid="pl-kr"] [data-action="place"]').click(); });
    await frameOn(); await N.waitForFunction(() => overlays[overlays.length - 1].pushed);
    for (let i = 0; i < 40 && !(N.frames().some(f => f.url().endsWith('3001?p2'))); i++) await sleep(100);
    await sleep(200);
  };
  const here = () => N.evaluate(() => ({ n: overlays.length, st: JSON.stringify(history.state), hub: S.hub, trip: S.trip, tab: S.tab, y: Math.round(scrollY), alive: !!window.__alive, wait: skipPops || !!backDone }));
  const calm = (h, y) => h.n === 0 && h.st === '{"g":1}' && !h.hub && h.trip === gid && h.tab === 'plan' && h.y === y && h.alive && !h.wait;
  // 앞의 확인들이 모임을 바로 바꿔 열어 history 에 모임 항목이 겹쳐 있음 → 지금 자리를 내 모임으로 삼고 다시 열어 [내 모임, 모임] 으로
  await N.evaluate(id => { showHub(); history.replaceState(null, ''); openGroup(id, { tab: 'plan' }); }, gid);
  await N.waitForFunction(() => !S.hub && S.tab === 'plan' && history.state && history.state.g && document.querySelector('#view .tl-w[data-pid="pl-kr"]'));
  await N.evaluate(() => window.scrollTo(0, 120)); await sleep(200);
  const y0 = (await here()).y;
  await openKr();
  const inKr = await here();
  check(inKr.n === 1 && inKr.st === 'null', '흉내: 장소 화면 안에서 옮겨 다니면 바깥 history.state 가 null', inKr);
  await closeP();
  const sf1 = await here();
  check(calm(sf1, y0), '사파리: 닫으면 쌓인 항목을 한 번에 건너 모임 자리로 돌아옴 (화면 · 스크롤 그대로)', sf1);
  await rounds('사파리:');
  // 장소 창 위에 폼: ‘뒤로’는 폼만
  await openKr();
  await N.evaluate(() => openForm('일정', 'pl-none')); await N.waitForFunction(() => overlays.length === 2 && overlays[1].pushed); await sleep(400);
  await back();
  const sf2 = await here();
  check(sf2.n === 1 && !sf2.hub && sf2.alive, '사파리: 장소 창 위의 폼에서 ‘뒤로’는 폼만 닫음', sf2);
  await closeP();
  const sf3 = await here();
  check(calm(sf3, y0), '사파리: 이어서 장소 창을 닫아도 모임 화면 그대로', sf3);
  // 폼 위에 장소 창: 닫으면 폼은 그대로
  await N.evaluate(() => openForm('일정', 'pl-none')); await N.waitForFunction(() => overlays.length === 1 && overlays[0].pushed); await sleep(400);
  await openKr();
  await N.evaluate(() => closeOverlay()); await N.waitForFunction(() => !backDone); await sleep(400);
  const sf4 = await here();
  await back();
  const sf5 = await here();
  check(sf4.n === 1 && sf4.st === '{"ov":1}' && sf4.alive && calm(sf5, y0), '사파리: 폼 위의 장소 창을 닫으면 폼은 그대로, ‘뒤로’ 한 번에 폼만 닫힘', { sf4, sf5 });
  // 닫자마자 내 모임 → 다시 연 모임에서 ‘뒤로’ 한 번에 내 모임
  await openKr();
  await N.evaluate(() => { closeOverlay(); goHub(); }); await N.waitForFunction(() => S.hub && !backDone); await sleep(300);
  await N.evaluate(id => openGroup(id, { tab: 'plan' }), gid); await sleep(300);
  const sf6 = await here();
  await back();
  const sf7 = await here();
  check(!sf6.hub && sf6.st === '{"g":1}' && sf7.hub && sf7.alive, '사파리: 닫자마자 내 모임으로 가도 history 가 밀리지 않음 (다시 연 모임에서 ‘뒤로’ 한 번에 내 모임)', { sf6, sf7 });
  check(await N.evaluate(id => { window.__wkOff(); openGroup(id, { tab: 'plan' }); return typeof navigation.back === 'function'; }, gid), '흉내 끝');
  await N.close(); await V.close();
  await ctx.close(); await ctx2.close();
}

/* ══════════ 14. 위키미디어 사진: 나라 이름 · 근교 · 옛 그림 · 50개 한도 · 좌표 없는 문서 · 못 받았을 때 (가짜 문서와 파일은 여기서만 씀) ══════════ */
const pic = name => ({ [name]: file(name.replace(/_/g, ' '), null, CC0) });
Object.assign(FILES, pic('Rock_twelve.jpg'), pic('Water_fort.jpg'), pic('Sea_road.jpg'), pic('Sea_road_board.jpg'), pic('Elephant_Cape_01.jpg'), pic('Sand_Shrine_gate.jpg'), pic('HQ.jpg'), pic('Red_span.jpg'), pic('Twin_market.jpg'), pic('Far_dune.jpg'));
const at = (lat, lon, more = {}) => ({ coordinates: [{ lat, lon, ...more }] }), en = title => ({ langlinks: [{ lang: 'en', title }] });
Object.assign(KO, {
  '버들': { extract: '버들은 캐나다의 섬이다.', ...at(70.4, -107.8, { country: 'CA' }), ...en('Willow Island') },
  '버들주': { extract: '버들주는 오스트레일리아의 주이다.', ...at(-37, 144, { type: 'adm1st', dim: '100000', country: 'AU' }), ...en('Willow (state)') },
  '열두바위': { extract: '열두바위는 바닷가의 바위이다.', ...at(-38.66, 143.1), pageimage: 'Rock_twelve.jpg', ...en('Rock Twelve') },
  '물산성': { extract: '물산성은 프랑스의 섬이다.', ...at(48.636, -1.511), pageimage: 'Water_fort.jpg', ...en('Water Fort') }, // 파리에서 약 285km
  '물산성 (먼 곳)': { extract: '물산성은 프랑스의 섬이다.', ...at(43.3, 5.4), pageimage: 'Water_fort.jpg' },
  '돌담마을': { extract: '돌담마을은 벨기에의 마을이다.', ...at(50.4, 5.9), pageimage: 'Water_fort.jpg', ...en('Wall Village') }, // 약 310km, 다른 나라
  '중앙시장': { extract: '중앙시장은 프랑스의 시장이다.', ...at(50.63, 3.06), pageimage: 'Twin_market.jpg', ...en('Twin Market') }, // 약 205km, 어디에나 있는 이름
  '모래바다 사막': { extract: '모래바다 사막은 프랑스에 걸친 사막이다.', ...at(43.3, 5.4), pageimage: 'Far_dune.jpg', ...en('Sea Dune') }, // 약 660km
  '큰바닷길': { extract: '큰바닷길은 프랑스의 도로이다.', pageimage: 'Sea_road.jpg', ...en('Great Sea Road') }, // 좌표는 영어 문서에만
  '코끼리곶': { extract: '코끼리곶은 모래섬에 있는 경승지이다.', pageimage: 'Elephant_Cape_01.jpg', ...en('Elephant Cape') }, // 좌표가 어디에도 없음
  '모래다방': { extract: '모래다방은 모래섬에서 시작한 커피 회사이다.', pageimage: 'HQ.jpg', ...en('Sand Coffee') },
  '안개항': { extract: '안개항은 미국의 도시이다.', ...at(37.77, -122.42, { country: 'US' }), ...en('Fog Harbor') },
  '붉은다리': { extract: '붉은다리는 다리이다.', ...at(37.82, -122.48), pageimage: 'Red_span.jpg', ...en('Red Span') },
});
Object.assign(EN, {
  'Great Sea Road': { extract: 'The Great Sea Road is a road in France.', ...at(48.6, -1.4), pageimage: 'Sea_road_board.jpg' },
  'Elephant Cape': { extract: 'Elephant Cape is a rock on Sandy Isle.', pageimage: 'Elephant_Cape_01.jpg' },
  'Sand Shrine': { extract: 'Sand Shrine is a sacred space on Sandy Isle.', pageimage: 'Sand_Shrine_gate.jpg' },
  'Old Keep': { extract: 'Old Keep is a castle in Paris.', ...at(48.85, 2.36) },
});
/** 이 묶음에서만 쓰는 커먼즈 찾기의 답 */
function MORE(q) {
  const near = [48.851, 2.361];
  if (q.includes('"Old Keep"')) return [file('Siege of Old Keep, 1420.jpg', near, CC0, 1), file('Old Keep 1650.jpg', near, CC0, 2), ...(MORE.photo ? [file('Old Keep.jpg', near, CC0, 3)] : [])];
  if (q.includes('"Moon Quarter"')) return [...[1, 2, 3, 4].map(i => file(`Moon Quarter ${i}.jpg`, i < 3 ? near : null, CC0, i + 1)), file('Paris roofs.jpg', near, CC0, 6), file('Elsewhere old town 5.jpg', near, CC0, 1), file('Elsewhere old town 6.jpg', null, CC0, 7)];
  return null;
}

async function wikiMore({ N, wiki, wmOf, closeP, openP, check, shown, shotsAt }) {
  // 나라 이름
  const LAND = '호주:AU,오스트레일리아:AU,뉴질랜드:NZ,뉴질란드:NZ,UAE:AE,아랍에미리트:AE,아랍 에미리트:AE,아랍에미리트연합:AE,남아공:ZA,남아프리카 공화국:ZA,터키:TR,튀르키예:TR,타이완:TW,대만:TW,미국령 괌:GU,괌:GU,북마리아나:MP,북마리아나 제도:MP,영국:GB,잉글랜드:GB,스코틀랜드:GB,웨일스:GB,북아일랜드:GB,UK:GB,네델란드:NL,네덜란드:NL,포르투칼:PT,포르투갈:PT,이태리:IT,이탈리아:IT,체코:CZ,체코 공화국:CZ,싱가폴:SG,싱가포르:SG,말레이지아:MY,타일랜드:TH,태국:TH,몽고:MN,몽골:MN,버마:MM,미얀마:MM,우즈벡:UZ,사우디:SA,미합중국:US,USA:US,캐나다:CA,마카우:MO,홍콩:HK,바티칸 시국:VA,크로아티아:HR,러시아:RU,그루지야:GE,인도:IN,인도네시아:ID,한국:KR,대한민국:KR,일본:JP,중국:CN,베트남:VN,필리핀:PH,프랑스:FR,독일:DE,스페인:ES,스위스:CH,오스트리아:AT,그리스:GR,이집트:EG,모로코:MA,몰디브:MV'.split(',').map(x => x.split(':'));
  const land = await N.evaluate(L => ({ bad: L.map(([n, c]) => [n, c, (wmLand(n) || {}).code || null]).filter(x => x[1] !== x[2]), none: ['사이판', '하와이', '발리', '방콕'].map(n => wmLand(n)),
    text: [['북마리아나 제도의 섬이다', '미국'], ['Phuket is an island', '영국'], ['뉴사우스웨일스주의 도시', '영국'], ['타이베이의 산', '태국'], ['호주에서 가장 긴 길', '호주']].map(([t, n]) => wmInLand({ extract: t }, wmLand(n))),
    ask: ['미국 사이판', '미국 괌', '남아공 케이프타운', '파리 근교', '파리근교', '파리에서 당일치기', '파리'].map(a => { const x = wmAsk(a, ''); return `${x.land ? x.land.code : '-'} ${x.titles.map(t => t[0]).join('/')} ${x.far}`; }) }), LAND);
  check(!land.bad.length && land.none.every(x => x === null), `한국에서 쓰는 나라 이름 ${LAND.length}개를 알아봄 (호주 · UAE · 남아공 …), 사이판 · 하와이는 나라가 아님`, land);
  check(land.text.join() === 'true,,,,true', '글에서 나라 찾기: 북마리아나는 미국, ‘Phuket’의 uk · 뉴사우스웨일스 · 타이베이는 영국 · 태국이 아님', land.text);
  check(land.ask.join('|') === 'US 사이판/미국 사이판 false|US 괌/미국 괌 false|ZA 케이프타운/남아공 케이프타운 false|- 파리 true|- 파리 true|- 파리 true|- 파리 false', '지역 칸 읽기: 나라를 떼고, 근교 · 당일치기는 붙여 써도 앞의 도시로', land.ask);
  const au = await wmOf({ 이름: '열두바위', 지역: '호주 버들' });
  check(au.intro === '열두바위' && au.t[0] === 'Rock twelve.jpg', '‘호주 버들’은 캐나다의 버들이 아니라 버들주', au);
  // 거리
  const km = {}; for (const a of ['파리 근교', '파리에서 당일치기', '파리 인근', '파리']) km[a] = (await wmOf({ 이름: '물산성', 지역: a })).t[0];
  check(Object.values(km).every(t => t === 'Water fort.jpg'), '도시에서 285km 떨어진 곳: 근교 · 당일치기 · 인근이면 받고, 도시만 적어도 이름과 나라가 맞으면 받음', km);
  const no = {}; for (const [n, a] of [['돌담마을', '파리'], ['중앙시장', '파리'], ['중앙시장', '파리 근교'], ['물산성 (먼 곳)', '파리 근교']]) no[`${n}/${a}`] = await wmOf({ 이름: n, 지역: a });
  check(Object.values(no).every(x => !x.t.length && !x.intro), '다른 나라의 것, 어디에나 있는 이름(중앙시장), 400km 를 넘는 것은 근교여도 받지 않음', no);
  const sand = await wmOf({ 이름: '모래바다 사막', 지역: '파리' }), road = await wmOf({ 이름: '큰바닷길', 지역: '파리', 영어이름: 'Great Sea Road' });
  check(sand.t[0] === 'Far dune.jpg' && road.intro === '큰바닷길' && road.t[0] === 'Sea road.jpg', '사막은 한가운데가 멀어도 받음 · 좌표가 없는 문서는 그것이 가리키는 영어 문서의 좌표로 보고 한국어 문서의 사진을 씀', { sand, road });
  // 옛 그림
  const old1 = await wmOf({ 이름: '옛성채', 지역: '파리', 영어이름: 'Old Keep' }); MORE.photo = true;
  const old2 = await wmOf({ 이름: '옛성채', 지역: '파리', 영어이름: 'Old Keep' });
  const yr = await N.evaluate(() => ['Fleet, 1420.jpg', 'Milano 1650.jpg', 'IMG 1523.jpg', 'P 1420.JPG', 'Castle 1024x768.jpg', '1280px-Castle.jpg', 'Castle built 1420, 2015.jpg', 'Castle 1885.jpg', 'Castle_(41420).jpg'].map(wmOld).join());
  check(!old1.t.length && old2.t.length === 3 && old2.t[0] === 'Old Keep.jpg' && yr === 'true,true,false,false,false,false,false,false,false', '1000~1700년대 그림은 뒤로, 그것뿐이면 비움 · 카메라 번호와 그림 크기는 연도로 보지 않음', { old1, old2, yr });
  // 이름 없는 사진
  const moon = await wmOf({ 이름: '달동네길', 지역: '파리', 영어이름: 'Moon Quarter' });
  check(moon.t.length === 5 && moon.t.at(-1) === 'Paris roofs.jpg' && !moon.t.some(t => /Elsewhere/.test(t)), '파일 이름에 장소도 지역도 없는 사진(다른 도시)은 빼고, 지역 이름만 있는 것은 뒤로', moon.t);
  // 작은 사진: 창과 같은 판단
  const thumbs = l => N.evaluate(async l => { const L = l.map(([이름, 지역, 영어이름 = '']) => ({ 이름, 지역, 영어이름, 국내: false })), m = await placeThumbs(L); return L.map(p => { const v = m.get(placeKey(p)); return [v ? decodeURIComponent(v.page.split('File:')[1]) : null, WM.thumb.has(placeKey(p))]; }); }, l);
  const ts = await thumbs([['코끼리곶', '모래섬', 'Cape Elephant'], ['모래사당', '모래섬', 'Sand Shrine'], ['모래다방', '모래섬', ''], ['큰바닷길', '파리', 'Great Sea Road'], ['물산성', '파리 근교', ''], ['중앙시장', '파리 근교', '']]);
  check(ts.map(x => x[0]).join() === 'Elephant Cape 01.jpg,Sand Shrine gate.jpg,,Sea road.jpg,Water fort.jpg,', '작은 사진: 좌표가 없어도 글에 그 지역이 나오고 파일 이름이 그 장소면 씀 (회사 본사 사진은 아님) · 근교와 먼 문서도 창과 같게', ts);
  // 제목 50개 한도
  wiki.log.length = 0;
  const many = await thumbs([...Array.from({ length: 8 }, (_, i) => [`빈곳${i}`, `큰땅${i} 작은땅${i}`]), ['붉은다리', '서쪽땅 안개항']]);
  check(wiki.log[0].q.titles.split('|').length === 50 && many.at(-1)[0] === 'Red span.jpg' && many.at(-1)[1], '지역이 모두 다른 목록: 붙이지 않은 지역 이름이 먼저라 마지막 곳의 지역(안개항)도 한도 안', { many, t: wiki.log[0].q.titles });
  check(many.slice(0, 8).every(x => !x[0] && !x[1]), '한도에 걸려 확인하지 못한 곳은 ‘없음’으로 기억하지 않음', many);
  const again = await thumbs([['빈곳3', '큰땅3 작은땅3']]);
  check(!again[0][0] && again[0][1], '다시 물어서 다 확인하면 그때 기억함', again);
  // 못 받았을 때
  N.offline = true; wiki.log.length = 0; wiki.fail.push(503, 503, 503);
  await openP({ 이름: '옛성채', 지역: '파리', 영어이름: 'Old Keep', 국내: false });
  await N.waitForFunction(() => { const o = document.querySelector('.ov.open'); return o && o.querySelector('.pl-none'); }, { timeout: 20000 });
  const f1 = await shown(), n1 = wiki.log.length;
  check(f1.text.includes('지금은 사진을 불러오지 못했어요.') && !f1.text.includes('찾지 못했어요') && n1 === 3 && await N.evaluate(() => ![...WM.one.keys()].some(k => k.includes('옛성채'))), '503 이 이어지면 다음 요청은 보내지 않고 끝내고, 못 찾은 것이 아니라 못 불러왔다고 말함 (기억하지 않음)', { t: f1.text, n1 });
  await shotsAt(N, 'place-wiki-down', 390, 844);
  await closeP();
  const quick = await thumbs([['붉은다리', '안개항']]);
  check(!quick[0][0] && !quick[0][1] && wiki.log.length === n1, '잠깐은 작은 사진도 묻지 않음 (기억하지 않음)', quick);
  await N.evaluate(() => { WM.down = 0; WM.one.clear(); });
  await openP({ 이름: '옛성채', 지역: '파리', 영어이름: 'Old Keep', 국내: false });
  await N.waitForSelector('.ov.open .pl-car');
  check(!(await N.$('.ov.open .pl-none')), '조금 뒤에 다시 열면 다시 찾아서 보임');
  await closeP();
  const gone = async (p, n) => { // 앞의 n 개는 되고 그다음부터 503
    await N.evaluate(() => { WM.down = 0; WM.one.clear(); }); wiki.fail.length = 0; wiki.fail.push(...Array(n).fill(null), 503, 503, 503);
    await openP(p); await N.waitForFunction(() => { const o = document.querySelector('.ov.open'); return o && o.querySelector('[data-pl-ph]') && !o.querySelector('.pl-ph-wait'); }, { timeout: 20000 });
    const r = await N.evaluate(() => { const o = document.querySelector('.ov.open'); return { intro: !!o.querySelector('.pl-intro'), none: (o.querySelector('.pl-none') || {}).textContent || '' }; }); await closeP(); return r;
  };
  const half = await gone({ 이름: '물산성', 지역: '파리', 국내: false }, 1);
  check(half.intro && half.none === '지금은 사진을 불러오지 못했어요.', '소개 글만 받고 사진을 못 받았으면 소개 글과 그 한 줄', half);
  wiki.fail.length = 0; await N.evaluate(() => { WM.down = 0; }); N.offline = false;
}

/* ══════════ 주소일 수도 있는 글: 창은 열리고, 위키미디어에는 보내지 않음 (placeFlow 의 8-2 뒤, 후기 요약은 가짜) ══════════ */
async function placeWords({ N, mode, wiki, check, tap, shotsAt, noSideScroll, sleep, closeP, frameOn, shown }) {
  const btn = await N.evaluate(() => ['연남동 223', '베이커리 1983', '커피팩토리 671', '성수동 101 카페', '1-2-3 카페', '주공아파트 12동', '비밀로 161', '마포구 연남동 223', '한빛빌라 B01호', '100 Queen St W, Toronto'].map(x => (placeBtn('일정', { id: 'x', 제목: '들르기', 장소: x }) ? 'y' : 'n')).join(''));
  check(btn === 'yyyyyynnnn', '주소일 수도 있는 글에는 ‘사진과 후기’가 있고, 틀림없는 주소에는 없음', btn);
  const openRow = (tab, r, more = {}) => N.evaluate((tab, r, more) => { openPlace({ ...placeOfRow(tab, r), ...more }); }, tab, r, more);
  const view = () => N.evaluate(() => { const o = document.querySelector('.ov.open'); return { none: [...o.querySelectorAll('.pl-none')].map(x => x.innerText), wait: !!o.querySelector('.pl-ph-wait'), links: [...o.querySelectorAll('.pl-scroll a')].map(a => [a.innerText.trim(), decodeURIComponent(a.href)]), car: !!o.querySelector('.pl-car') }; });
  // 해외
  wiki.log.length = 0;
  await openRow('일정', { id: 'x', 제목: '아침', 장소: '베이커리 1983' }, { 국내: false });
  await N.waitForSelector('.ov.open .pl-none');
  await sleep(600);
  const a = await view();
  check(!wiki.log.length && !a.wait && !a.car && a.none.join() === '주소일 수 있어서 사진은 찾지 않았어요.' && a.links.length === 1 && a.links[0][0] === '구글 지도에서 별점과 후기 보기' && a.links[0][1].includes('베이커리 1983'), '해외의 애매한 글: 위키미디어 요청 0번, 구글 지도 링크와 한 줄', { a, log: wiki.log });
  await noSideScroll(N, '장소 창(애매한 글, 해외)');
  await shotsAt(N, 'place-words-out', 360, 640); await shotsAt(N, 'place-words-out', 390, 844);
  await tap(N, '.ov.open [data-pl-tab="sum"]');
  check(await N.evaluate(() => JSON.stringify(window.__rv.calls.at(-1))) === JSON.stringify({ name: '베이커리 1983', area: '' }) && !wiki.log.length, '후기 요약 칸은 그대로 있음 (누를 때만 나감)');
  await closeP();
  // 국내: 카카오에서 못 찾음 → 안내와 링크만, 찾으면 카카오 화면
  await openRow('일정', { id: 'x', 제목: '들르기', 장소: '연남동 223' }, { 국내: true });
  await N.waitForSelector('.ov.open .pl-none', { timeout: 20000 });
  await sleep(600);
  const b = await view();
  check(!wiki.log.length && b.none.length === 1 && b.none[0].startsWith('카카오맵에서 찾지 못했어요') && b.links.map(x => x[0]).join() === '카카오맵에서 찾기,네이버 블로그 후기', '국내의 애매한 글: 카카오에서 못 찾아도 위키미디어로 넘어가지 않음', { b, log: wiki.log });
  await noSideScroll(N, '장소 창(애매한 글, 국내)');
  await shotsAt(N, 'place-words-kr', 360, 640); await shotsAt(N, 'place-words-kr', 390, 844);
  await closeP();
  await openRow('투어', { id: 'x', 투어명: '커피팩토리 671', 날짜: '' }, { 국내: true, kakaoId: '6001' });
  await frameOn();
  check((await shown()).src.endsWith('/6001') && !wiki.log.length, '국내: 저장된 장소면 카카오맵 화면이 열림');
  await closeP();
  // 추천에서 넣은 일정: 이어 붙인 글(‘나폴리 50 칼로’)이 아니라 이름으로 판단 → 사진도 찾음
  await openRow('일정', { id: 'x', 제목: '50 칼로', 장소: '나폴리 50 칼로' }, { 국내: false });
  for (let i = 0; i < 40 && !wiki.log.length; i++) await sleep(100);
  check(JSON.stringify(wiki.log.map(x => x.q)).includes('50 칼로 (나폴리)'), '추천에서 넣은 ‘나폴리 50 칼로’는 이름이라 위키미디어에서 찾음', wiki.log.length);
  await N.waitForFunction(() => !document.querySelector('.ov.open .pl-ph-wait'), { timeout: 20000 });
  await closeP();
  wiki.log.length = 0;
}
