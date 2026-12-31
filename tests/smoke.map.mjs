// 스모크 테스트: 일정 지도 — 장소 고르기(Photon) · 하루 경로(MapLibre + OpenFreeMap) · 구글 지도 길찾기 · 구글 지도(키가 있을 때, 가짜 google.maps) (tests/smoke.mjs 가 부름). 개발 중: SMOKE_ONLY=map
// 바깥 지도 서버에는 나가지 않는다: 이 페이지의 요청을 가로채서 작은 가짜 응답(빈 지도 스타일 · 가짜 장소 결과)을 주고,
// 가짜로 끝낸 요청은 guard.mjs 의 mapServed 에 표시 → 그 밖에 지도 서버로 간 요청이 하나라도 있으면 전체가 실패(realHits).
//   첫 화면은 MapLibre 를 받지 않음 → 일정 폼 ‘지도에서 고르기’(찾기 · 450ms 쉬고 한 번 · 2글자 이상) → 고르기 → 저장(Firestore 에 위치)
//   → 하루 경로(번호 핀 순서 = 목록 순서 · 선 좌표 순서) → 핀 ↔ 줄 강조 → 구글 길찾기 주소 → 위치 없는 일정에 고르기 + 되돌리기
//   → 지도 서버가 막힌 때(한 줄 안내 · 목록과 저장은 그대로) → 화면 캡처(390 · 360, 라이트/다크)
import { MAP_BACKEND, KAKAO_BACKEND, mapServed, mapSeen } from './guard.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 가짜 지도 스타일: 바탕 한 겹 + 빈 GeoJSON(출처 글만, 진짜 OpenFreeMap TileJSON 의 attribution 과 같은 글) — 타일 · 글꼴 · 스프라이트 요청 없음 */
const ATTR = '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';
const STYLE = dark => ({ version: 8, name: 'fixture', sources: { omt: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: ATTR } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': dark ? '#1b2533' : '#e4eaf0' } }, { id: 'omt', type: 'circle', source: 'omt' }] });
/** 가짜 장소 결과 (테스트용 이름 · 세부 근처 좌표) */
const FAKE = [
  { name: '테스트 해변', lng: 123.39, lat: 9.94, city: '테스트시', country: '테스트국' },
  { name: '테스트 시장', lng: 123.41, lat: 9.95, city: '테스트시', country: '테스트국' },
  { name: '테스트 전망대', lng: 123.43, lat: 9.97, city: '테스트시', country: '테스트국' },
];
const feature = (p, q = '') => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: { name: q ? `${q} ${p.name}` : p.name, city: p.city, country: p.country, osm_key: 'place', osm_value: 'village' } });

/** 이 페이지의 지도 요청을 가짜로 끝냄. mode.block = true 면 일부러 끊음(오프라인 · 막힘 흉내). 받은 주소는 mode.log 에 */
export async function fakeMapServers(page, mode) {
  await page.setRequestInterception(true);
  page.on('request', async r => {
    const u = r.url();
    // 카카오 지도 사이트(에뮬레이터의 두 번째 Hosting 포트): Hosting 에뮬레이터가 firebase.json 의 headers 를 붙이지 않아서, 그 CSP 를 테스트가 그대로 붙여 줌
    if (mode.mapOrigin && u.startsWith(`${mode.mapOrigin}/kakao.html`) && r.resourceType() === 'document') {
      try { const res = await fetch(u); r.respond({ status: res.status, contentType: 'text/html; charset=utf-8', headers: MAP_SITE_HEADERS, body: (await res.text()).replace('src="kakao.js"', mode.oldMapSite ? 'src="kakao.js?old"' : 'src="kakao.js"') }); /* ?old: 앞서 받은 kakao.js 가 메모리 캐시에서 나오지 않게 */ } catch (e) { r.abort(); }
      return;
    }
    if (mode.oldMapSite && u.startsWith(`${mode.mapOrigin}/kakao.js`)) { // 예전 지도 페이지 흉내: setLines 를 모르고, loaded 에 lines 가 없음
      try { const js = await (await fetch(u)).text(); if (!/setLines: m =>/.test(js) || !/send\('loaded', \{ lines: 1 \}\)/.test(js)) throw new Error('mapsite/kakao.js 모양이 바뀜'); r.respond({ status: 200, contentType: 'text/javascript; charset=utf-8', body: js.replace("send('loaded', { lines: 1 })", "send('loaded')").replace('setLines: m =>', 'noLines: m =>') }); } catch (e) { r.abort(); }
      return;
    }
    if (mode.extra && mode.extra(r)) return; // 장소 창 테스트(smoke.place.mjs)의 위키미디어 · 카카오맵 장소 화면
    if (!MAP_BACKEND.test(u)) { r.continue(); return; }
    mapServed.add(r);
    mode.log.push(u);
    if (mode.block) { r.abort('internetdisconnected'); return; }
    const url = new URL(u);
    if (KAKAO_BACKEND.test(u)) { // 카카오: 지도 페이지(iframe)만 불러야 함. 가짜 SDK 를 줌 (mode.kakaoFail 이면 401, 키 거절 흉내)
      if (r.frame() === page.mainFrame()) mode.kkMain.push(u); else mode.kkFrame.push(u);
      if (url.hostname === 'dapi.kakao.com' && url.pathname === '/v2/maps/sdk.js') {
        mode.sdk.push(Object.fromEntries(url.searchParams));
        if (mode.sdkDelay) await new Promise(res => setTimeout(res, mode.sdkDelay));
        if (mode.kakaoFail) return r.respond({ status: 401, contentType: 'application/json', body: '{"errorType":"AccessDeniedError"}' });
        return r.respond({ status: 200, contentType: 'text/javascript; charset=utf-8', headers: { 'cache-control': 'no-store' }, body: `window.__FK_DELAY__ = ${mode.kkDelay || 0};${mode.kakaoPlaces ? `window.__FK_PLACES__ = ${JSON.stringify(mode.kakaoPlaces)};` : ''}(${FAKE_KAKAO})();` });
      }
      return r.respond({ status: 404, contentType: 'text/plain', body: 'not in fixture' });
    }
    const json = body => r.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (url.hostname === 'tiles.openfreemap.org' && url.pathname.startsWith('/styles/')) return json(STYLE(url.pathname.endsWith('/dark')));
    if (url.hostname === 'photon.komoot.io' && url.pathname === '/api/') return json({ type: 'FeatureCollection', features: FAKE.map(p => feature(p, url.searchParams.get('q'))) });
    if (url.hostname === 'photon.komoot.io' && url.pathname === '/reverse') return json({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [+url.searchParams.get('lon'), +url.searchParams.get('lat')] }, properties: { name: '테스트 길 1', city: '테스트시', country: '테스트국' } }] });
    r.respond({ status: 404, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: 'not in fixture' });
  });
}

export async function mapFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, text, signedIn, hasToast, goTab, onHub, openCard, shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep } = h;
  const mode = { block: false, log: [], kkMain: [], kkFrame: [], sdk: [], kakaoFail: false, mapOrigin: await findMapSite(BASE) };
  const ctx = await browser.createBrowserContext();
  const M = await open(ctx, `${BASE}?emu&as=mira`, 'M');
  await fakeMapServers(M, mode);
  await signedIn(M);
  await onHub(M);
  const day = ymdOff(20), day2 = ymdOff(21);
  const gid = await mkGroup(M, { 이름: '지도 여행', kind: 'trip', 시작일: day, 종료일: ymdOff(22), 멤버: 'Mira', 인원: 1 });
  await M.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(M, gid);
  // 위치가 있는 일정 셋(09 · 11 · 13시) + 위치 없는 일정 하나(15시) + 다음 날 위치 하나
  const P = { a: { lat: 9.90, lng: 123.30, 이름: '가 해변', 주소: '' }, b: { lat: 9.95, lng: 123.35, 이름: '나 마을', 주소: '테스트시' }, c: { lat: 10.0, lng: 123.40, 이름: '다 폭포', 주소: '' }, e: { lat: 10.3, lng: 123.9, 이름: '라 공항', 주소: '' } };
  await M.evaluate((day, day2, P) => {
    const mk = (id, 날짜, 시간, 제목, 위치) => createRow('일정', { id, 날짜, 시간, 제목, 분류: '기타', 장소: 위치 ? 위치.이름 : '', 메모: '', 위치: 위치 || '', 순서: orderFor(날짜, 시간) });
    mk('plan-ma', day, '09:00', '아침 수영', P.a); mk('plan-mb', day, '11:00', '마을 구경', P.b); mk('plan-mc', day, '13:00', '폭포', P.c); mk('plan-md', day, '15:00', '쉬기', null);
    mk('plan-me', day2, '10:00', '공항', P.e);
  }, day, day2, P);
  await M.waitForFunction(() => S.pending === 0);

  /* ── 첫 화면 · 일정 화면은 MapLibre 를 받지 않음 ── */
  await goTab(M, 'plan');
  await M.waitForSelector(`#view [data-action="route"][data-date="${day}"]`);
  const libReq = () => M.requests.filter(u => u.includes('vendor/maplibre')).length;
  check(libReq() === 0 && await M.evaluate(() => !window.maplibregl && !document.querySelector('script[src*="maplibre"]')), '지도를 열기 전에는 MapLibre(vendor/maplibre)를 받지 않음 (첫 화면 · 일정 화면)');
  check(await M.evaluate(d => !document.querySelector(`#view [data-action="route"][data-date="${d}"]`), ymdOff(22)), '위치가 있는 일정이 있는 날에만 ‘지도로 보기’');

  /* ── 일정 폼: 지도에서 고르기 → 찾기 → 고르기 → 저장 ── */
  await M.evaluate(d => openForm('일정', null, { 날짜: d }), day);
  await sheetReady(M, '.ov.open form [data-geo-pick]');
  await M.type('.ov.open input[name="제목"]', '점심');
  await M.$eval('.ov.open input[name="시간"]', el => { el.value = '12:00'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await tap(M, '.ov.open [data-geo-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  await M.waitForFunction(() => !!window.maplibregl, { timeout: 15000 });
  check(libReq() >= 1, '‘지도에서 고르기’를 누를 때 MapLibre 를 처음 받음');
  // 처음 열면 일정 이름(장소가 비었으면 제목)으로 한 번 찾아 둠
  await M.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r');
  const first = mode.log.filter(u => u.includes('photon.komoot.io/api/'));
  check(first.length === 1 && new URL(first[0]).searchParams.get('q') === '점심' && await M.$eval('.ov.open input[name="pp-q"]', el => el.value) === '점심', '고르기 창을 열면 일정 제목(장소가 비어 있을 때)으로 찾아 둠', first);
  await M.$eval('.ov.open input[name="pp-q"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  mode.log.length = 0;
  const photonN = () => mode.log.filter(u => u.includes('photon.komoot.io/api/')).length;
  await M.type('.ov.open input[name="pp-q"]', '바');
  await sleep(700);
  check(photonN() === 0, '한 글자로는 장소를 찾지 않음 (2글자 이상)');
  await M.type('.ov.open input[name="pp-q"]', '다 해', { delay: 60 });
  await M.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r');
  await sleep(600);
  const sent = mode.log.filter(u => u.includes('photon.komoot.io/api/'));
  const q0 = new URL(sent[0]).searchParams;
  check(sent.length === 1 && q0.get('q') === '바다 해' && q0.get('lang') === 'default' && q0.get('limit') === '8',
    '입력이 멈춘 뒤(450ms) 한 번만 찾음 · q 는 다 친 글자 · lang=default(공개 서버는 ko 를 받지 않음)', sent);
  await M.waitForFunction(() => { const m = topMap(); return m && m.map && m.map.loaded(); }, { timeout: 15000 });
  check(true, '가짜 지도 스타일로 지도가 열림 (WebGL)');
  // 화면이 낮아도(작은 폰 · 키보드 · 눕힌 폰) 아래 동작 줄이 창 밖으로 밀리지 않음
  const low = [];
  for (const [w, h] of [[360, 640], [360, 360], [640, 360]]) {
    await M.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(300);
    low.push(await M.evaluate(() => { const q = s => document.querySelector('.ov.open ' + s).getBoundingClientRect(); return { h: innerHeight, ok: Math.round(q('[data-pp-ok]').bottom), res: Math.round(q('.pp-res').height) }; }));
  }
  await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(300);
  check(low.every(x => x.ok <= x.h && x.res >= 40), '결과가 보이는 동안 화면이 낮아도 ‘이 장소로’와 결과가 보임', low);
  await shotsAt(M, 'map-picker-results', 390, 844);
  await tap(M, '.ov.open .pp-r[data-i="1"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('바다 해 테스트 시장') && !document.querySelector('.ov.open [data-pp-ok]').disabled);
  const pin = await M.evaluate(() => { const m = topMap(); const ll = m.markers[0].getLngLat(); const c = m.map.getCenter(); return { lng: ll.lng, lat: ll.lat, cx: c.lng, cy: c.lat }; });
  check(Math.abs(pin.lng - 123.41) < 1e-6 && Math.abs(pin.lat - 9.95) < 1e-6 && Math.abs(pin.cx - 123.41) < 1e-4, '결과를 누르면 지도 가운데로 옮기고 핀을 둠', pin);
  await shotsAt(M, 'map-picker-picked', 390, 844);
  await shotsAt(M, 'map-picker-picked', 360, 640);
  // 지도를 눌러 고르기: 핀 + 역검색 이름
  await M.evaluate(() => { const m = topMap().map; m.fire('click', { lngLat: { lat: 9.96, lng: 123.42 }, point: { x: 10, y: 10 }, originalEvent: {} }); });
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('테스트 길 1'));
  check(mode.log.some(u => /photon\.komoot\.io\/reverse\?/.test(u) && u.includes('lat=9.96')), '지도를 누르면 그 자리에 핀 · 이름은 Photon 역검색으로');
  await tap(M, '.ov.open .pp-r[data-i="1"]').catch(async () => { await M.focus('.ov.open input[name="pp-q"]'); await tap(M, '.ov.open .pp-r[data-i="1"]'); });
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('바다 해 테스트 시장'));
  await tap(M, '.ov.open [data-pp-ok]');
  await M.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  const formGeo = await M.evaluate(() => ({ v: document.querySelector('.ov.open .geo-v').textContent, place: document.querySelector('.ov.open input[name="장소"]').value, btn: document.querySelector('.ov.open [data-geo-pick]').textContent.trim(), clear: !!document.querySelector('.ov.open [data-geo-clear]') }));
  check(formGeo.v.includes('바다 해 테스트 시장') && formGeo.place === '바다 해 테스트 시장' && formGeo.btn === '지도에서 바꾸기' && formGeo.clear, '폼: 고른 곳 이름(핀 아이콘) · 비어 있던 장소 칸을 채움 · 지도에서 바꾸기 · 지우기', formGeo);
  await tap(M, '.ov.open [data-save]');
  await M.waitForFunction(() => S.pending === 0 && rowsOf('일정').some(r => r.제목 === '점심'));
  const lunchId = await M.evaluate(() => rowsOf('일정').find(r => r.제목 === '점심').id);
  let saved = null;
  for (let i = 0; i < 40 && !(saved && saved.위치); i++) { const r = await restGet(`groups/${gid}/rows/${lunchId}`); saved = r.status === 200 ? fields(r.doc) : null; if (!(saved && saved.위치)) await sleep(250); }
  check(saved && saved.위치 && saved.위치.lat === 9.95 && saved.위치.lng === 123.41 && saved.위치.이름 === '바다 해 테스트 시장' && saved.위치.주소 === '테스트시, 테스트국' && saved.장소 === '바다 해 테스트 시장',
    '저장하면 일정 문서에 위치 {lat, lng, 이름, 주소} (에뮬레이터에서 직접 읽음)', saved);
  // 고치기: 위치 지우기 → 저장 → '' · 되돌리기 → 다시 위치
  await M.evaluate(id => openForm('일정', id), lunchId);
  await sheetReady(M, '.ov.open [data-geo-clear]');
  await tap(M, '.ov.open [data-geo-clear]');
  check(await M.evaluate(() => !document.querySelector('.ov.open .geo-v') && document.querySelector('.ov.open [data-geo-pick]').textContent.trim() === '지도에서 고르기'), '‘지우기’ → 고른 곳이 사라지고 다시 ‘지도에서 고르기’');
  await tap(M, '.ov.open [data-save]');
  await M.waitForFunction(id => S.pending === 0 && rowsOf('일정').find(r => r.id === id).위치 === '', {}, lunchId);
  await hasToast(M, '되돌리기');
  await M.evaluate(() => { const b = [...document.querySelectorAll('#toasts button')].pop(); b.click(); });
  await M.waitForFunction(id => S.pending === 0 && !!geoOf(rowsOf('일정').find(r => r.id === id)), {}, lunchId);
  for (let i = 0; i < 40; i++) { const r = await restGet(`groups/${gid}/rows/${lunchId}`); saved = fields(r.doc); if (saved.위치 && saved.위치.lat === 9.95) break; await sleep(250); }
  check(saved.위치 && saved.위치.lat === 9.95, '위치를 지운 저장도 ‘되돌리기’로 다시 위치 (같은 저장 길)', saved.위치);
  const hist = await M.evaluate(id => (rowsOf('일정').find(r => r.id === id) || {}).수정자 === myUid(), lunchId);
  check(hist, '위치를 고친 일정에 고친 사람(수정자)이 남음 (최근 변경)');

  /* ── 하루 경로: 번호 핀 · 선 · 목록 같은 순서 ── */
  await M.waitForSelector(`#view [data-action="route"][data-date="${day}"]`);
  await tap(M, `#view [data-action="route"][data-date="${day}"]`);
  await sheetReady(M, '.ov.open [data-rt-list] .rt-row');
  await M.waitForFunction(() => { const m = topMap(); return m && m.map && m.map.loaded() && document.querySelectorAll('.ov.open [data-rt-pin]').length === 4; }, { timeout: 15000 });
  const order = await M.evaluate(() => ({
    list: [...document.querySelectorAll('.ov.open [data-rt-go]')].map(b => b.dataset.rtGo),
    nums: [...document.querySelectorAll('.ov.open [data-rt-go] .rt-n')].map(n => n.textContent.trim()),
    pins: topMap().markers.map(mk => mk.getElement().dataset.rtPin),
    pinNums: topMap().markers.map(mk => mk.getElement().textContent.trim()),
    coords: topMap().coords.map(c => c.join(',')),
    exp: rowsOf('일정').filter(r => r.날짜 === S.data.일정.find(x => x.id === 'plan-ma').날짜 && geoOf(r)).sort(planSort).map(r => `${geoOf(r).lng},${geoOf(r).lat}`),
    line: !!topMap().map.getLayer('route'),
    none: [...document.querySelectorAll('.ov.open .rt-row.none')].map(li => li.textContent.replace(/\s+/g, ' ').trim()),
  }));
  check(order.list.join() === 'plan-ma,plan-mb,' + lunchId + ',plan-mc' && order.pins.join() === order.list.join() && order.nums.join() === '1,2,3,4' && order.pinNums.join() === '1,2,3,4',
    '경로: 핀 번호 · 순서가 목록(시간순)과 같음 (①아침 ②마을 ③점심 ④폭포)', order);
  check(order.line && order.coords.join('|') === order.exp.join('|'), '경로: 선이 같은 순서로 이어짐 (--accent 선 한 겹)', order);
  check(order.none.length === 1 && order.none[0].includes('쉬기') && order.none[0].includes('위치 없음') && order.none[0].includes('지도에서 고르기'), '위치 없는 일정은 목록에 ‘위치 없음’ + ‘지도에서 고르기’', order.none);
  const attrib = await M.evaluate(() => { const a = document.querySelector('.ov.open .maplibregl-ctrl-attrib'); return a ? { vis: a.getBoundingClientRect().height > 0, compact: a.classList.contains('maplibregl-compact'), text: a.textContent } : null; });
  check(attrib && attrib.vis && !attrib.compact && attrib.text.includes('OpenFreeMap') && attrib.text.includes('OpenStreetMap'), '지도 출처 표시(OpenFreeMap · OpenMapTiles · OpenStreetMap)가 접히지 않고 보임', attrib);
  // 핀 ↔ 줄
  await M.evaluate(() => document.querySelector('.ov.open [data-rt-pin="plan-mc"]').click());
  await M.waitForFunction(() => document.querySelector('.ov.open .rt-row[data-rt="plan-mc"]').classList.contains('on'));
  check(await M.evaluate(() => document.querySelectorAll('.ov.open .rt-row.on').length === 1 && document.querySelector('.ov.open [data-rt-pin="plan-mc"]').classList.contains('on')), '핀을 누르면 그 줄이 강조됨');
  const reach = await M.evaluate(() => [...document.querySelectorAll('.ov.open .mk')].map(e => parseFloat(getComputedStyle(e, '::before').width)));
  check(reach.length === 4 && reach.every(w => w >= 44), '핀의 누르는 곳은 44px', reach);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'map-route-pin', 390, 844);
  await tap(M, '.ov.open [data-rt-go="plan-mb"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-rt-pin="plan-mb"]').classList.contains('on') && !document.querySelector('.ov.open [data-rt-pin="plan-mc"]').classList.contains('on'));
  check(await M.evaluate(() => document.querySelector('.ov.open [data-rt-go="plan-mb"]').getAttribute('aria-pressed') === 'true'), '줄을 누르면 그 핀이 강조됨 (aria-pressed)');
  await shotsAt(M, 'map-route', 390, 844);
  await shotsAt(M, 'map-route', 360, 640);
  await noSideScroll(M, '하루 경로 창', false);
  const small = await M.evaluate(() => [...document.querySelectorAll('.ov.open .sheet button, .ov.open .sheet a[href]')].filter(el => !el.closest('.map-box') && el.getClientRects().length).map(el => { const r = el.getBoundingClientRect(); return Math.min(r.width, r.height) < 43.5 ? `${el.className} ${Math.round(r.width)}×${Math.round(r.height)}` : ''; }).filter(Boolean));
  check(!small.length, '경로 창의 누르는 곳(지도 밖) 44px 이상', small);
  // 구글 길찾기 주소
  const href = await M.$eval('.ov.open [data-gdir]', a => a.getAttribute('href'));
  const exp = `https://www.google.com/maps/dir/?api=1&origin=9.9%2C123.3&destination=10%2C123.4&waypoints=9.95%2C123.35%7C9.95%2C123.41`;
  check(href === exp && await M.$eval('.ov.open [data-gdir]', a => a.target === '_blank' && a.rel.includes('noopener') && a.rel.includes('noreferrer')),
    '구글 지도에서 길찾기: dir/?api=1 · 출발 = 첫 곳 · 도착 = 마지막 · 경유지는 순서대로 %7C 로 · 좌표 쉼표는 %2C', href);
  // 다음 날로 넘기기
  await tap(M, `.ov.open .rt-days [data-rt-day="${day2}"]`);
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 1 && document.querySelector('.ov.open [data-rt-go="plan-me"]'));
  const one = await M.$eval('.ov.open [data-gdir]', a => a.getAttribute('href'));
  check(one === 'https://www.google.com/maps/dir/?api=1&destination=10.3%2C123.9', '다음 날로 넘기기 · 한 곳뿐이면 도착지만(출발은 지금 위치)', one);
  await tap(M, `.ov.open .rt-days [data-rt-day="${day}"]`);
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 4);
  // 위치 없는 일정에 경로 창에서 바로 고르기 → 핀 5개 · 되돌리기
  await tap(M, '.ov.open [data-rt-pick="plan-md"]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  check(await M.$eval('.ov.open input[name="pp-q"]', el => el.value) === '쉬기', '경로 창의 ‘지도에서 고르기’: 일정 이름으로 찾기를 채워 둠');
  await M.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r');
  await tap(M, '.ov.open .pp-r[data-i="2"]');
  await tap(M, '.ov.open [data-pp-ok]');
  await M.waitForFunction(() => overlays.length === 1 && document.querySelectorAll('.ov.open [data-rt-pin]').length === 5 && topMap().map && topMap().coords.length === 5);
  check(await M.evaluate(() => !!topMap().map.getLayer('route')), '고른 뒤 아래 경로 창의 지도는 그대로 (고르기 창의 지도와 따로)');
  await hasToast(M, '위치를 넣었어요');
  await M.evaluate(() => { const b = [...document.querySelectorAll('#toasts button')].pop(); b.click(); });
  await M.waitForFunction(() => S.pending === 0 && document.querySelectorAll('.ov.open [data-rt-pin]').length === 4 && !geoOf(rowsOf('일정').find(r => r.id === 'plan-md')));
  ok('위치를 넣은 뒤 ‘되돌리기’ → 다시 위치 없음 (핀 4개)');
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);

  /* ── 지도 서버가 막혔을 때: 한 줄 안내 · 목록 · 길찾기 · 저장은 그대로 ── */
  mode.block = true;
  M.offline = true; // 일부러 끊은 동안 브라우저가 찍는 연결 실패는 콘솔 오류로 세지 않음 (smoke.mjs watch)
  await tap(M, `#view [data-action="route"][data-date="${day}"]`);
  await M.waitForSelector('.ov.open .map-box.failed .map-st:not([hidden])', { timeout: 20000 });
  const failT = await text(M, '.ov.open .map-st > span');
  check(failT === '지도를 불러오지 못했어요. 인터넷 연결을 확인해 주세요' && await M.evaluate(() => document.querySelectorAll('.ov.open [data-rt-go]').length === 4 && !!document.querySelector('.ov.open [data-gdir]')),
    '지도 그림을 못 받으면: 한 줄 안내 · 목록과 길찾기 버튼은 그대로', failT);
  const failH = await M.evaluate(() => { const b = document.querySelector('.ov.open .map-box'); return { days: !!document.querySelector('.ov.open .rt-days:not([hidden])'), box: b.offsetHeight, note: b.querySelector('.map-st').offsetHeight }; });
  check(failH.days && failH.box <= failH.note + 32, '날짜 줄이 있어도 지도 자리에는 안내 상자만 남음 (빈 칸 없음)', failH);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'map-fail', 390, 844);
  // ‘다시 시도’: 연결이 돌아온 뒤 누르면 같은 창에서 지도를 다시 불러옴
  check(!!(await M.$('.ov.open .map-st [data-map-retry]')), '지도를 못 불러오면 안내 옆에 ‘다시 시도’ 버튼');
  mode.block = false; M.offline = false;
  await tap(M, '.ov.open [data-map-retry]');
  await M.waitForSelector('.ov.open .map-box.ready:not(.failed)', { timeout: 20000 });
  ok('‘다시 시도’를 누르면 같은 창에서 지도를 다시 불러옴');
  mode.block = true; M.offline = true;
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  await M.evaluate(d => openForm('일정', null, { 날짜: d }), day2);
  await sheetReady(M, '.ov.open form [data-geo-pick]');
  await M.type('.ov.open input[name="제목"]', '저녁');
  await tap(M, '.ov.open [data-geo-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  await M.type('.ov.open input[name="pp-q"]', '식당');
  await M.waitForFunction(() => { const s = document.querySelector('.ov.open .pp-st'); return s && !s.hidden && s.textContent.includes('장소를 찾지 못했어요'); });
  check(await M.evaluate(() => document.querySelector('.ov.open [data-pp-ok]').disabled && !!document.querySelector('.ov.open .map-box.failed')), '장소 찾기가 막히면: ‘장소를 찾지 못했어요. 인터넷 연결을 확인해 주세요’ · 지도도 한 줄 안내');
  await shotsAt(M, 'map-picker-fail', 390, 844);
  await M.evaluate(() => closeOverlay());
  await sleep(400);
  await tap(M, '.ov.open [data-save]');
  await M.waitForFunction(() => S.pending === 0 && rowsOf('일정').some(r => r.제목 === '저녁' && r.위치 === ''));
  ok('지도가 막혀도 일정은 저장됨 (위치 없이)');
  mode.block = false;
  await sleep(300);
  M.offline = false;

  check(mode.log.length > 0 && mode.log.length <= mapSeen.n + 5, `지도 서버 요청 ${mode.log.length}건은 모두 가짜 응답 · 일부러 끊음으로 끝남 (진짜 서버로 나간 것은 guard 가 셈)`);
  await googleFlow(h, M, mode, { day, day2, gid, libReq });
  await kakaoFlow(h, M, mode, { day2 });
  await allRouteFlow(h, M, mode);

  await M.close();
  await ctx.close();
}

/* ── 구글 지도 (GOOGLE_MAPS_KEY 가 있을 때): 페이지 안의 작은 가짜 google.maps ──
 * 진짜 maps.googleapis.com · maps.gstatic.com 에는 나가지 않는다(guard.mjs 가 막고 셈). 앱은 google.maps.importLibrary 가 이미 있으면 로더를 넣지 않음.
 * 가짜가 흉내 내는 것: importLibrary · Map(addListener · setCenter · setZoom · fitBounds · panTo · getBounds) · AdvancedMarkerElement(gmp-click · zIndex)
 *   · Polyline · Geocoder · AutocompleteSessionToken · AutocompleteSuggestion · Place.fetchFields. 좌표 리터럴에 모르는 칸이 있으면 진짜처럼 오류. */
export function installFakeGoogle() {
  window.__GMAPS_TEST_KEY__ = 'test-key';
  const log = window.__gm = { libs: [], maps: [], tokens: 0, ac: [], fetch: [], geocode: [], stopped: 0 };
  class LatLng { constructor(a, b) { this.a = a; this.b = b; } lat() { return this.a; } lng() { return this.b; } toJSON() { return { lat: this.a, lng: this.b }; } }
  log.LL = (a, b) => new LatLng(a, b);
  const lit = (p, where) => {
    if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number' || Object.keys(p).some(k => k !== 'lat' && k !== 'lng')) throw new Error(`fake google.maps: ${where} 는 {lat, lng} 만 받음`);
    return { lat: p.lat, lng: p.lng };
  };
  class Map {
    constructor(el, opts) {
      this.el = el; this.opts = opts; this.c = lit(opts.center, 'Map center'); this.z = opts.zoom; this.ls = {}; this.mks = new Set(); this.lines = [];
      log.maps.push(this);
      const dark = opts.colorScheme === 'DARK';
      el.style.position = 'absolute'; el.style.inset = '0'; el.style.overflow = 'hidden';
      el.innerHTML = `<div style="position:absolute;inset:0;background:${dark ? '#1d2c3d' : '#e9eef2'};background-image:linear-gradient(${dark ? '#26384d' : '#dbe3ea'} 1px,transparent 1px),linear-gradient(90deg,${dark ? '#26384d' : '#dbe3ea'} 1px,transparent 1px);background-size:48px 48px"></div>`
        + `<svg class="fgm-l" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></svg><div class="fgm-mk" style="position:absolute;inset:0"></div>`
        + `<div style="position:absolute;left:6px;bottom:4px;font:600 13px sans-serif;color:${dark ? '#fff' : '#5f6368'}">Google</div><div style="position:absolute;right:0;bottom:0;padding:0 4px;font:10px sans-serif;background:${dark ? 'rgba(0,0,0,.5)' : 'rgba(255,255,255,.7)'};color:${dark ? '#ddd' : '#444'}">지도 데이터 ©2026 (가짜)</div>`;
      el.addEventListener('click', e => { if (e.target.closest('.fgm-m')) return; });
      setTimeout(() => this.fire('idle'), 30);
    }
    addListener(ev, fn) { (this.ls[ev] = this.ls[ev] || []).push(fn); return { remove: () => { this.ls[ev] = (this.ls[ev] || []).filter(f => f !== fn); } }; }
    fire(ev, arg) { [...(this.ls[ev] || [])].forEach(f => f(arg)); }
    idleSoon() { clearTimeout(this.it); this.it = setTimeout(() => this.fire('idle'), 0); }
    scale() { return this.fitScale || (2 ** this.z) * 256 / 360; }
    setCenter(p) { this.c = lit(p, 'setCenter'); this.fitScale = 0; this.layout(); this.idleSoon(); }
    getCenter() { return new LatLng(this.c.lat, this.c.lng); }
    setZoom(z) { this.z = z; this.fitScale = 0; this.layout(); }
    getZoom() { return this.z; }
    panTo(p) { this.panned = lit(p, 'panTo'); this.c = this.panned; this.layout(); this.idleSoon(); }
    fitBounds(b, pad) {
      this.fitted = { ...b, pad };
      const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300;
      this.c = { lat: (b.south + b.north) / 2, lng: (b.west + b.east) / 2 };
      this.fitScale = Math.min((w - 2 * pad) / Math.max(1e-6, b.east - b.west), (h - 2 * pad) / Math.max(1e-6, b.north - b.south));
      this.z = Math.log2(this.fitScale * 360 / 256);
      this.layout(); this.idleSoon();
    }
    getBounds() { const s = this.scale(), w = (this.el.clientWidth || 300) / 2 / s, h = (this.el.clientHeight || 300) / 2 / s; return { south: this.c.lat - h, west: this.c.lng - w, north: this.c.lat + h, east: this.c.lng + w, fake: true }; }
    xy(p) { const s = this.scale(); return [(this.el.clientWidth || 300) / 2 + (p.lng - this.c.lng) * s, (this.el.clientHeight || 300) / 2 - (p.lat - this.c.lat) * s]; }
    layout() {
      this.mks.forEach(m => { const [x, y] = this.xy(m._pos); m.wrap.style.left = `${x}px`; m.wrap.style.top = `${y}px`; });
      const svg = this.el.querySelector('.fgm-l'); if (!svg) return;
      svg.innerHTML = this.lines.filter(l => l.map === this).map(l => `<polyline fill="none" stroke="${l.opts.strokeColor}" stroke-width="${l.opts.strokeWeight}"${l.opts.icons ? ' stroke-dasharray="6 5"' : ''} points="${l.path.map(p => this.xy(p).join(',')).join(' ')}"/>`).join('');
    }
  }
  class Polyline {
    constructor(o) { this.opts = o; this.path = o.path.map(p => lit(p, 'Polyline path')); this.map = null; this.setMap(o.map); }
    setPath(p) { this.path = p.map(x => lit(x, 'Polyline path')); if (this.map) this.map.layout(); }
    setMap(m) { if (this.map) { this.map.lines = this.map.lines.filter(l => l !== this); this.map.layout(); } this.map = m || null; if (m) { m.lines.push(this); m.layout(); } }
  }
  class AdvancedMarkerElement extends EventTarget {
    constructor(o) {
      super();
      this.opts = o; this.content = o.content; this.gmpClickable = !!o.gmpClickable; this.title = o.title || ''; this._pos = lit(o.position, 'marker position');
      this.wrap = document.createElement('div');
      this.wrap.className = 'fgm-m';
      this.wrap.style.cssText = `position:absolute;transform:translate(${o.anchorLeft || '-50%'},${o.anchorTop || '-100%'})`;
      this.wrap.append(o.content);
      if (this.gmpClickable) this.wrap.addEventListener('click', e => { e.stopPropagation(); this.dispatchEvent(new Event('gmp-click')); });
      this._m = null; this.map = o.map;
    }
    set map(m) { if (this._m) this._m.mks.delete(this); this._m = m || null; if (m) { m.mks.add(this); m.el.querySelector('.fgm-mk').append(this.wrap); m.layout(); } else this.wrap.remove(); }
    get map() { return this._m; }
    set position(p) { this._pos = lit(p, 'marker position'); if (this._m) this._m.layout(); }
    get position() { return this._pos; }
    set zIndex(z) { this._z = z; this.wrap.style.zIndex = z == null ? '' : String(z); }
    get zIndex() { return this._z ?? null; }
  }
  const FAKES = [
    { name: '구글 해변', addr: '테스트국 테스트시 바닷길 1', lat: 9.93, lng: 123.36 },
    { name: '구글 시장', addr: '테스트국 테스트시 장터로 2', lat: 9.96, lng: 123.44 },
    { name: '구글 성당', addr: '테스트국 테스트시 언덕길 3', lat: 9.99, lng: 123.47 },
  ];
  const POI = { 'poi-1': { name: '구글 전망대', addr: '테스트국 테스트시 전망로 9', lat: 9.975, lng: 123.455 } };
  class Geocoder {
    async geocode(req) {
      log.geocode.push({ location: lit(req.location, 'geocode location'), language: req.language });
      return { results: [{ formatted_address: '테스트국 테스트시 가짜길 7', place_id: 'geo-1', address_components: [{ long_name: '7', types: ['street_number'] }, { long_name: '가짜길', types: ['route'] }, { long_name: '테스트시', types: ['locality', 'political'] }] }] };
    }
  }
  class AutocompleteSessionToken { constructor() { this.id = ++log.tokens; } }
  class Place {
    constructor(o) { this.id = o.id; this.lang = o.requestedLanguage || ''; this._f = POI[o.id] || FAKES[+String(o.id).replace('gp-', '')] || null; this._token = null; }
    async fetchFields({ fields }) {
      log.fetch.push({ id: this.id, fields: [...fields], token: this._token, lang: this.lang });
      const f = this._f;
      if (fields.includes('location')) this.location = new LatLng(f.lat, f.lng);
      if (fields.includes('formattedAddress')) this.formattedAddress = f.addr;
      if (fields.includes('displayName')) this.displayName = f.name;
      return { place: this };
    }
  }
  const AutocompleteSuggestion = {
    async fetchAutocompleteSuggestions(req) {
      log.ac.push({ input: req.input, token: req.sessionToken ? req.sessionToken.id : null, language: req.language, region: req.region, bias: req.locationBias || null });
      return { suggestions: FAKES.map((f, i) => ({ placePrediction: {
        placeId: `gp-${i}`, text: { text: `${req.input} ${f.name}, ${f.addr}` }, mainText: { text: `${req.input} ${f.name}` }, secondaryText: { text: f.addr },
        toPlace() { const p = new Place({ id: `gp-${i}` }); p._f = f; p._token = req.sessionToken ? req.sessionToken.id : null; return p; },
      } })) };
    },
  };
  const LIBS = { maps: { Map, Polyline }, marker: { AdvancedMarkerElement }, places: { Place, AutocompleteSessionToken, AutocompleteSuggestion }, geocoding: { Geocoder }, core: { LatLng } };
  window.google = { maps: { importLibrary: async name => { log.libs.push(name); if (!LIBS[name]) throw new Error(`fake google.maps: ${name} 없음`); return LIBS[name]; } } };
}
const GMAPS = /^https?:\/\/maps\.(googleapis|gstatic)\.com\//i;

async function googleFlow(h, M, mode, { day, day2, gid, libReq }) {
  const { check, ok, tap, sheetReady, shotsAt, noSideScroll, restGet, fields, hasToast, sleep } = h;
  check(!M.requests.some(u => GMAPS.test(u)) && await M.evaluate(() => typeof window.google === 'undefined' && typeof window.gm_authFailure === 'undefined'),
    '키(GOOGLE_MAPS_KEY)가 비어 있으면 구글 지도를 부르지 않음 (위의 지도는 모두 MapLibre · Photon)');
  await M.evaluate(installFakeGoogle);
  mode.log.length = 0;
  const mlN = libReq();

  /* 고르기 창: 구글 지도 · 자동완성(세션 토큰) · 고를 때만 상세 */
  await M.evaluate(d => openForm('일정', null, { 날짜: d }), day2);
  await sheetReady(M, '.ov.open form [data-geo-pick]');
  await M.type('.ov.open input[name="제목"]', '박물관');
  await tap(M, '.ov.open [data-geo-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  await M.waitForFunction(() => { const m = topMap(); return m && m.kind === 'google' && m.map && document.querySelector('.ov.open .map-box.gm.ready'); });
  const opts = await M.evaluate(() => { const o = __gm.maps.at(-1).opts; return { mapId: o.mapId, g: o.gestureHandling, ui: o.disableDefaultUI, poi: o.clickableIcons, cs: o.colorScheme, libs: __gm.libs.slice() }; });
  check(opts.mapId === 'DEMO_MAP_ID' && opts.g === 'greedy' && opts.ui === true && opts.poi === true && opts.cs === 'LIGHT' && opts.libs.includes('maps') && opts.libs.includes('marker'),
    '구글: 지도를 열 때 maps · marker 를 importLibrary 로 · 지도 ID(비면 DEMO_MAP_ID) · 한 손가락 이동(greedy) · 기본 버튼 없음 · 고르기 창은 장소 아이콘을 누를 수 있음 · 라이트', opts);
  await M.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r');
  let ac = await M.evaluate(() => __gm.ac.map(a => ({ ...a, bias: !!a.bias })));
  check(ac.length === 1 && ac[0].input === '박물관' && ac[0].language === 'ko' && ac[0].token === 1 && ac[0].bias, '처음 열면 일정 제목으로 자동완성 한 번 · 세션 토큰 · language=ko · 지도 쪽으로 치우침(locationBias)', ac);
  await M.$eval('.ov.open input[name="pp-q"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await M.type('.ov.open input[name="pp-q"]', '바');
  await sleep(500);
  check(await M.evaluate(() => __gm.ac.length) === 1, '구글: 한 글자로는 찾지 않음');
  await M.type('.ov.open input[name="pp-q"]', '다 해', { delay: 60 });
  await M.waitForFunction(() => __gm.ac.length === 2 && document.querySelector('.ov.open .pp-r'));
  await sleep(500);
  ac = await M.evaluate(() => __gm.ac.map(a => ({ ...a, bias: !!a.bias })));
  check(ac.length === 2 && ac[1].input === '바다 해' && ac[1].token === ac[0].token && await M.evaluate(() => __gm.fetch.length === 0),
    '입력이 멈춘 뒤(300ms) 한 번만 · 같은 세션 토큰 · 결과마다 상세를 받지 않음', ac);
  check(mode.log.length === 0 && libReq() === mlN, '구글일 때는 Photon · OpenFreeMap · MapLibre 를 부르지 않음', mode.log);
  await shotsAt(M, 'gmap-picker-results', 390, 844);
  await tap(M, '.ov.open .pp-r[data-i="1"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('바다 해 구글 시장') && !document.querySelector('.ov.open [data-pp-ok]').disabled);
  const f1 = await M.evaluate(() => __gm.fetch.slice());
  const pin1 = await M.evaluate(() => { const m = topMap(); return { pos: m.markers[0].position, c: m.map.getCenter().toJSON(), n: m.markers.length }; });
  check(f1.length === 1 && f1[0].fields.join() === 'formattedAddress,location' && f1[0].token === ac[0].token && f1[0].id === 'gp-1',
    '고르면 그 곳만 Place.fetchFields 한 번: formattedAddress · location 만(Place Details Essentials) · 같은 세션 토큰으로 세션 끝', f1);
  check(pin1.n === 1 && pin1.pos.lat === 9.96 && pin1.pos.lng === 123.44 && pin1.c.lat === 9.96, '고른 곳에 핀 · 지도 가운데로', pin1);
  await shotsAt(M, 'gmap-picker-picked', 390, 844);
  await shotsAt(M, 'gmap-picker-picked', 360, 640);
  await M.waitForFunction(() => topMap().kind === 'google' && topMap().map === __gm.maps.at(-1) && __gm.maps.at(-1).opts.colorScheme === 'LIGHT' && __gm.maps.some(m => m.opts.colorScheme === 'DARK') && topMap().markers.length === 1);
  ok('다크로 바뀌면 구글 지도를 colorScheme DARK 로 다시 만듦 (만들 때만 정할 수 있음) · 라이트로 돌아오면 다시 · 고른 핀은 그대로');
  // 다시 찾으면 새 세션
  await M.focus('.ov.open input[name="pp-q"]');
  await M.type('.ov.open input[name="pp-q"]', '관');
  await M.waitForFunction(() => __gm.ac.length === 3);
  ac = await M.evaluate(() => __gm.ac.map(a => a.token));
  check(ac[2] !== ac[0] && ac[2] === 2, '고른 뒤 다시 찾으면 새 세션 토큰', ac);
  // 지도의 구글 장소 아이콘을 누름: 기본 정보 창을 막고(stop) 그 placeId 로 이름 · 주소 · 좌표
  await M.evaluate(() => __gm.maps.at(-1).fire('click', { latLng: __gm.LL(9.9751, 123.4551), placeId: 'poi-1', stop() { __gm.stopped++; } }));
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('구글 전망대'));
  const f2 = await M.evaluate(() => ({ f: __gm.fetch.at(-1), stopped: __gm.stopped, pos: topMap().markers[0].position }));
  check(f2.stopped === 1 && f2.f.id === 'poi-1' && f2.f.fields.join() === 'displayName,formattedAddress,location' && f2.f.lang === 'ko' && f2.pos.lat === 9.975,
    '지도의 구글 장소를 누르면: 기본 정보 창 막음(stop) · 그 장소의 이름 · 주소 · 좌표(fetchFields, 핀도 그 장소로)', f2);
  // 빈 곳을 누름: Geocoder 역검색
  await M.evaluate(() => __gm.maps.at(-1).fire('click', { latLng: __gm.LL(9.98, 123.46), stop() { __gm.stopped++; } }));
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('가짜길 7'));
  const g1 = await M.evaluate(() => ({ g: __gm.geocode.slice(), stopped: __gm.stopped, sel: document.querySelector('.ov.open [data-pp-sel]').textContent }));
  check(g1.g.length === 1 && g1.g[0].location.lat === 9.98 && g1.g[0].language === 'ko' && g1.stopped === 1 && g1.sel.includes('테스트국 테스트시 가짜길 7'),
    '장소가 아닌 곳을 누르면 Geocoder 역검색(이름 = 길 이름 + 번지, 주소 = formatted_address) · 이 창에서 보여 주기만', g1);
  // 누른 점으로 고르기 → 폼에는 좌표만 (구글 콘텐츠 · placeId 없음 · 장소 칸은 그대로 비어 있음)
  await tap(M, '.ov.open [data-pp-ok]');
  await M.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  const tapGeo = await M.evaluate(() => ({ v: JSON.parse(document.querySelector('.ov.open [data-geo] input').value), place: document.querySelector('.ov.open input[name="장소"]').value, shown: document.querySelector('.ov.open .geo-v').textContent }));
  check(Object.keys(tapGeo.v).sort().join() === 'lat,lng' && tapGeo.v.lat === 9.98 && tapGeo.place === '' && tapGeo.shown.includes('지도에서 고른 곳') && !tapGeo.shown.includes('가짜길'),
    '구글 지도의 빈 곳을 골라 넣으면 좌표만 {lat, lng} (placeId · 역검색 주소를 저장하지 않음, 장소 칸도 채우지 않음)', tapGeo);
  // 다시 열어 찾기 결과로 바꿈 → 저장
  await tap(M, '.ov.open [data-geo-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  await M.waitForFunction(() => topMap() && topMap().kind === 'google' && topMap().markers.length === 1);
  await M.$eval('.ov.open input[name="pp-q"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await M.type('.ov.open input[name="pp-q"]', '성당');
  await M.waitForFunction(() => __gm.ac.length === 4);
  await M.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r[data-i="2"]');
  await tap(M, '.ov.open .pp-r[data-i="2"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('구글 성당'));
  await tap(M, '.ov.open [data-pp-ok]');
  await M.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  await tap(M, '.ov.open [data-save]');
  await M.waitForFunction(() => S.pending === 0 && rowsOf('일정').some(r => r.제목 === '박물관'));
  const mid = await M.evaluate(() => rowsOf('일정').find(r => r.제목 === '박물관').id);
  let saved = null;
  for (let i = 0; i < 40 && !(saved && saved.위치); i++) { const r = await restGet(`groups/${gid}/rows/${mid}`); saved = r.status === 200 ? fields(r.doc) : null; if (!(saved && saved.위치)) await sleep(250); }
  const nowMs = Date.now();
  check(saved && saved.위치 && Object.keys(saved.위치).sort().join() === 'at,lat,lng,placeId' && saved.위치.lat === 9.99 && saved.위치.lng === 123.47 && saved.위치.placeId === 'gp-2' && Math.abs(nowMs - saved.위치.at) < 120000 && saved.장소 === '성당 구글 성당',
    '구글에서 고른 곳을 저장하면 위치 = {lat, lng, placeId, at(받은 시각)} 만 · 이름 · 주소(formattedAddress)는 저장하지 않음 · 장소 칸은 자동완성 이름으로 채움 (에뮬레이터에서 직접 읽음)', saved && { 위치: saved.위치, 장소: saved.장소 });
  const f3 = await M.evaluate(() => __gm.fetch.at(-1));
  check(f3.fields.join() === 'formattedAddress,location' && f3.token === 3, '다음 세션도 고를 때 상세 한 번으로 끝남 (새 토큰)', f3);

  /* 하루 경로: 번호 핀 · 선 · 핀 ↔ 줄 · 날 바꾸기(지도 다시 씀) */
  await M.waitForSelector(`#view [data-action="route"][data-date="${day}"]`);
  await tap(M, `#view [data-action="route"][data-date="${day}"]`);
  await sheetReady(M, '.ov.open [data-rt-list] .rt-row');
  await M.waitForFunction(() => { const m = topMap(); return m && m.kind === 'google' && document.querySelectorAll('.ov.open [data-rt-pin]').length === 4 && m.lines.length === 1; });
  const r1 = await M.evaluate(() => {
    const m = topMap(), fm = __gm.maps.at(-1);
    return {
      list: [...document.querySelectorAll('.ov.open [data-rt-go]')].map(b => b.dataset.rtGo),
      pins: m.markers.map(mk => mk.content.dataset.rtPin), pinNums: m.markers.map(mk => mk.content.textContent.trim()),
      titles: m.markers.map(mk => mk.title), click: m.markers.every(mk => mk.gmpClickable && mk.opts.anchorLeft === '-50%' && mk.opts.anchorTop === '-50%'),
      span: m.markers.every(mk => mk.content.tagName === 'SPAN'),
      path: m.lines[0].path.map(p => `${p.lng},${p.lat}`), exp: m.coords.map(c => c.join(',')),
      color: m.lines[0].opts.strokeColor, dayColor: getComputedStyle(document.querySelector('.ov.open [data-rt-list]')).getPropertyValue('--pin').trim(), accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      poi: fm.opts.clickableIcons, fitted: !!fm.fitted, maps: __gm.maps.length,
    };
  });
  check(r1.pins.join() === r1.list.join() && r1.pinNums.join() === '1,2,3,4' && r1.titles[0].startsWith('1번') && r1.click && r1.span,
    '구글 경로: 번호 핀(AdvancedMarkerElement, 가운데 기준 · 누를 수 있음 · 안쪽은 글자만) 순서 = 목록 순서', r1);
  check(r1.path.join('|') === r1.exp.join('|') && r1.path.length === 4 && /^#[0-9A-F]{6}$/i.test(r1.color) && r1.color === r1.dayColor && r1.poi === false && r1.fitted,
    '구글 경로: Polyline 이 같은 순서 · 그날의 색(목록의 핀 색과 같음) · 모든 핀이 보이게 맞춤(fitBounds) · 경로 지도는 장소 아이콘 누르기 끔', r1);
  await M.evaluate(() => document.querySelector('.ov.open [data-rt-pin="plan-mc"]').click());
  await M.waitForFunction(() => document.querySelector('.ov.open .rt-row[data-rt="plan-mc"]').classList.contains('on'));
  check(await M.evaluate(() => topMap().markers.find(mk => mk.content.dataset.rtPin === 'plan-mc').zIndex === 1000 && document.querySelectorAll('.ov.open .rt-row.on').length === 1),
    '구글 핀을 누르면(gmp-click) 그 줄이 강조됨 · 핀이 위로(zIndex)');
  await tap(M, '.ov.open [data-rt-go="plan-mb"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-rt-pin="plan-mb"]').classList.contains('on'));
  const pan = await M.evaluate(() => ({ p: __gm.maps.at(-1).panned, z: topMap().markers.map(mk => mk.zIndex) }));
  check(pan.p && pan.p.lat === 9.95 && pan.z.filter(z => z === 1000).length === 1, '줄을 누르면 그 핀이 강조되고 지도가 그쪽으로(panTo)', pan);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'gmap-route', 390, 844);
  await shotsAt(M, 'gmap-route', 360, 640);
  await noSideScroll(M, '구글 경로 창', false);
  await M.waitForFunction(() => topMap().kind === 'google' && document.querySelectorAll('.ov.open [data-rt-pin]').length === 4);
  const nMaps = await M.evaluate(() => __gm.maps.length);
  await tap(M, `.ov.open .rt-days [data-rt-day="${day2}"]`);
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 2);
  check(await M.evaluate(n => __gm.maps.length === n && topMap().map === __gm.maps.at(-1) && topMap().lines[0].path.length === 2, nMaps), '다음 날로 넘겨도 같은 구글 지도를 다시 씀 (지도를 새로 불러오지 않음)');
  await tap(M, `.ov.open .rt-days [data-rt-day="${day}"]`);
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 4);

  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(300);

  /* 30일이 지난 구글 좌표: 구글 지도를 열면 placeId 로 location 만 다시 받아 그 일정에 저장 (한 곳에 한 번) */
  await M.evaluate(d => createRow('일정', { id: 'plan-mg', 날짜: d, 시간: '18:00', 제목: '오래된 곳', 분류: '기타', 장소: '', 메모: '', 위치: { lat: 9.0, lng: 123.0, placeId: 'gp-0', at: Date.now() - 31 * 864e5 }, 순서: orderFor(d, '18:00') }), day2);
  await M.waitForFunction(() => S.pending === 0);
  const fN = await M.evaluate(() => __gm.fetch.length);
  await tap(M, `#view [data-action="route"][data-date="${day2}"]`);
  await sheetReady(M, '.ov.open [data-rt-list] .rt-row');
  await M.waitForFunction(() => { const g = geoOf(rowsOf('일정').find(r => r.id === 'plan-mg')); return topMap() && topMap().kind === 'google' && g && g.lat === 9.93 && Date.now() - g.at < 60000 && S.pending === 0; });
  await sleep(400);
  let fr = await M.evaluate(n => __gm.fetch.slice(n), fN);
  check(fr.length === 1 && fr[0].id === 'gp-0' && fr[0].fields.join() === 'location' && await M.evaluate(() => !document.querySelector('#toasts').textContent.includes('되돌리기')),
    '30일이 지난 구글 좌표는 지도를 열 때 fetchFields([location]) 한 번(Essentials)으로 다시 받아 그 일정에 저장 · 되돌리기 알림 없음', fr);
  let stale = null;
  for (let i = 0; i < 40; i++) { const r = await restGet(`groups/${gid}/rows/plan-mg`); stale = fields(r.doc); if (stale.위치 && stale.위치.lat === 9.93) break; await sleep(250); }
  check(stale.위치.lat === 9.93 && stale.위치.lng === 123.36 && stale.위치.placeId === 'gp-0' && Date.now() - stale.위치.at < 120000 && stale.수정자 === await M.evaluate(() => myUid()),
    '다시 받은 좌표 · 시각이 보통 저장 길로 (고친 사람 남음, 에뮬레이터에서 직접 읽음)', stale.위치);
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(300);
  await tap(M, `#view [data-action="route"][data-date="${day2}"]`);
  await M.waitForFunction(() => topMap() && topMap().kind === 'google' && document.querySelectorAll('.ov.open [data-rt-pin]').length === 3);
  await sleep(500);
  fr = await M.evaluate(n => __gm.fetch.slice(n), fN);
  check(fr.length === 1, '다시 열어도 또 받지 않음 (한 곳에 한 번)', fr);

  /* 키가 거절되면(gm_authFailure): 구글이 아닌 지도로 바꾸지 않고 한 줄 안내 · 목록 · 길찾기 · 저장은 그대로 · 찾기는 Photon */
  await M.evaluate(() => window.gm_authFailure());
  await M.waitForSelector('.ov.open .map-box.failed .map-st:not([hidden])');
  const af = await M.evaluate(() => ({ kind: topMap().kind, st: document.querySelector('.ov.open .map-st > span').textContent, retry: !!document.querySelector('.ov.open .map-st [data-map-retry]'), ml: !!document.querySelector('.ov.open .maplibregl-canvas, .ov.open .maplibregl-map'), gm: !!document.querySelector('.ov.open .map-box.gm'), rows: document.querySelectorAll('.ov.open [data-rt-go]').length, gdir: !!document.querySelector('.ov.open [data-gdir]') }));
  check(af.kind === 'none' && af.st === '지도를 불러오지 못했어요. 인터넷 연결을 확인해 주세요' && !af.retry && !af.ml && !af.gm && af.rows === 3 && af.gdir,
    '키가 거절되면(gm_authFailure) 열린 경로 창은 한 줄 안내 · MapLibre 로 바꾸지 않음(구글 좌표를 다른 지도에 그리지 않음) · 목록 3줄 · 길찾기 그대로', af);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'gmap-authfail', 390, 844);
  const acN = await M.evaluate(() => __gm.ac.length);
  mode.log.length = 0;
  await tap(M, '.ov.open [data-rt-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  await M.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r');
  await M.waitForSelector('.ov.open .map-box.failed .map-st:not([hidden])');
  check(mode.log.some(u => u.includes('photon.komoot.io/api/')) && !mode.log.some(u => u.includes('openfreemap')) && await M.evaluate(n => __gm.ac.length === n && !document.querySelector('.ov.open .maplibregl-map'), acN),
    '그 뒤 고르기 창: 지도는 한 줄 안내 · 찾기는 Photon(구글 자동완성 · OpenFreeMap 안 부름)');
  await tap(M, '.ov.open .pp-r[data-i="0"]');
  await tap(M, '.ov.open [data-pp-ok]');
  await M.waitForFunction(() => S.pending === 0 && rowsOf('일정').some(r => r.제목 === '저녁' && geoOf(r)));
  const ev = await M.evaluate(() => geoOf(rowsOf('일정').find(r => r.제목 === '저녁')));
  check(ev && !ev.placeId && !ev.at && ev.이름 && ev.이름.includes('테스트 해변'), 'Photon 결과를 고르면 placeId 없이 {lat, lng, 이름, 주소}', ev);
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(300);

  /* 키가 비어 있는 MapLibre 길: 구글에서 고른 곳(placeId)은 그리지 않음 */
  await M.evaluate(() => { window.__GMAPS_TEST_KEY__ = ''; });
  await tap(M, `#view [data-action="route"][data-date="${day2}"]`);
  await M.waitForFunction(() => { const m = topMap(); return m && m.kind === 'maplibre' && m.map && m.map.loaded() && document.querySelectorAll('.ov.open [data-rt-pin]').length === 2; }, { timeout: 15000 });
  const mlr = await M.evaluate(() => ({
    pins: topMap().markers.map(mk => mk.getElement().dataset.rtPin), coords: topMap().coords.length,
    g: [...document.querySelectorAll('.ov.open .rt-row.none')].map(li => li.dataset.rt + ':' + li.textContent.replace(/\s+/g, ' ').trim() + ':' + !!li.querySelector('[data-rt-pick]')),
  }));
  const gIds = await M.evaluate(() => rowsOf('일정').filter(r => geoOf(r) && geoOf(r).placeId).map(r => r.id));
  check(mlr.coords === 2 && !mlr.pins.some(id => gIds.includes(id)) && mlr.g.length === 2 && mlr.g.every(t => t.includes('구글 지도에서 고른 곳') && t.endsWith(':false')),
    '키가 없으면(MapLibre) 구글에서 고른 곳은 핀 · 선 없이 목록에 ‘구글 지도에서 고른 곳’', mlr);
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(300);
  check(!M.requests.some(u => GMAPS.test(u)), '구글 지도 서버(maps.googleapis.com · maps.gstatic.com)로 간 요청 0건 (가짜 google.maps 만 씀)');
}

/* ══════════════ 카카오맵 (국내, KAKAO_JS_KEY 가 있을 때) ══════════════
 * 카카오 스크립트는 앱 페이지가 아니라 따로 된 Hosting 사이트(mapsite/ → 에뮬레이터의 두 번째 Hosting 포트)의 iframe 에서만.
 * 진짜 dapi.kakao.com 에는 나가지 않음: 그 주소의 sdk.js 요청을 가로채서 아래의 가짜 kakao.maps 를 줌(guard.mjs 가 그 밖의 카카오 요청을 셈). */
/** firebase.json 의 지도 사이트(target map) 헤더 (CSP · frame-ancestors 등) */
const MAP_SITE_HEADERS = (() => {
  const cfg = JSON.parse(readFileSync(fileURLToPath(new URL('../firebase.json', import.meta.url)), 'utf8'));
  const site = (Array.isArray(cfg.hosting) ? cfg.hosting : []).find(x => x.target === 'map');
  return Object.fromEntries(((site && site.headers) || []).flatMap(x => x.headers).map(x => [x.key, x.value]));
})();
/** 에뮬레이터가 지도 사이트를 띄운 포트 찾기 (앱 다음의 빈 포트, 보통 5005) */
export async function findMapSite(BASE) {
  if (process.env.SMOKE_MAP_URL) return process.env.SMOKE_MAP_URL.replace(/\/$/, '');
  const b = new URL(BASE);
  for (let p = +b.port + 1; p <= +b.port + 20; p++) {
    try { const r = await fetch(`http://${b.hostname}:${p}/kakao.html`); if (r.ok && (await r.text()).includes('kakao.js')) return `http://${b.hostname}:${p}`; } catch (e) { /* 이 포트는 아님 */ }
  }
  throw new Error('지도 사이트(mapsite/)를 띄운 Hosting 에뮬레이터 포트를 찾지 못했어요 (firebase.json 의 hosting target map)');
}
/** 가짜 카카오 지도 SDK (iframe 안에서 돎). 흉내: load · LatLng · Map(click · setBounds · panTo · setLevel) · CustomOverlay · Polyline · LatLngBounds · event
 *   · services.Places.keywordSearch(이름 · 주소 · 좌표 · id) · services.Geocoder.coord2Address(x = 경도, y = 위도) · Status. 부른 것은 window.__kk 에 */
function FAKE_KAKAO() {
  const log = window.__kk = { maps: [], ks: [], c2a: [], loads: 0, fits: 0 };
  class LatLng { constructor(a, b) { this.a = +a; this.b = +b; } getLat() { return this.a; } getLng() { return this.b; } }
  class LatLngBounds { constructor() { this.pts = []; } extend(p) { this.pts.push(p); } }
  class Map {
    constructor(el, o) {
      if (!(o.center instanceof LatLng)) throw new Error('fake kakao: center 는 LatLng');
      this.el = el; this.c = o.center; this.l = o.level; this.ls = {}; this.ovs = new Set(); this.lines = [];
      log.maps.push(this);
      el.innerHTML = '<div style="position:absolute;inset:0;background:#eef0e8;background-image:linear-gradient(#dfe3d6 1px,transparent 1px),linear-gradient(90deg,#dfe3d6 1px,transparent 1px);background-size:40px 40px"></div><svg class="fk-l" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></svg><div class="fk-o" style="position:absolute;inset:0"></div><div style="position:absolute;left:6px;bottom:4px;font:700 12px sans-serif;color:#333">kakao (가짜)</div>';
    }
    fire(t, a) { (this.ls[t] || []).forEach(f => f(a)); }
    s() { return 2 ** (20 - this.l) * 256 / 360 / 8; }
    xy(p) { const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300, s = this.s(); return [w / 2 + (p.getLng() - this.c.getLng()) * s, h / 2 - (p.getLat() - this.c.getLat()) * s]; }
    layout() {
      this.ovs.forEach(o => { const [x, y] = this.xy(o.pos); o.wrap.style.left = `${x}px`; o.wrap.style.top = `${y}px`; });
      this.el.querySelector('.fk-l').innerHTML = this.lines.map(l => `<polyline fill="none" stroke="${l.o.strokeColor}" stroke-width="${l.o.strokeWeight}"${l.o.strokeStyle === 'shortdash' ? ' stroke-dasharray="6 4"' : ''} points="${l.path.map(p => this.xy(p).join(',')).join(' ')}"/>`).join('');
    }
    getCenter() { return this.c; }
    setCenter(c) { this.c = c; this.layout(); }
    getLevel() { return this.l; }
    level(l) { if (l !== this.l) this.fire('zoom_start'); this.l = l; setTimeout(() => this.fire('idle'), 0); }
    setLevel(l) { this.level(l); this.layout(); }
    panTo(c) { this.panned = c; this.c = c; this.layout(); }
    setBounds(b, ...pad) {
      this.fitted = { n: b.pts.length, pad }; log.fits++;
      const la = b.pts.map(p => p.getLat()), ln = b.pts.map(p => p.getLng());
      this.c = new LatLng((Math.min(...la) + Math.max(...la)) / 2, (Math.min(...ln) + Math.max(...ln)) / 2);
      const span = Math.max(Math.max(...la) - Math.min(...la), Math.max(...ln) - Math.min(...ln), 1e-4);
      this.level(Math.max(1, Math.min(14, Math.round(20 - Math.log2(((this.el.clientWidth || 300) - 96) / span * 360 / 256 * 8)))));
      this.layout();
    }
    relayout() { this.layout(); }
  }
  class CustomOverlay {
    constructor(o) {
      if (!(o.position instanceof LatLng)) throw new Error('fake kakao: position 은 LatLng');
      this.o = o; this.pos = o.position; this.m = null;
      this.wrap = document.createElement('div'); this.wrap.className = 'fk-w';
      this.wrap.style.cssText = `position:absolute;z-index:${o.zIndex || 0}`;
      this.wrap.append(o.content);
    }
    setMap(m) { if (this.m) { this.m.ovs.delete(this); this.wrap.remove(); } this.m = m; if (m) { m.ovs.add(this); m.el.querySelector('.fk-o').append(this.wrap); this.wrap.style.transform = `translate(${-(this.o.xAnchor ?? 0.5) * this.wrap.offsetWidth}px,${-(this.o.yAnchor ?? 0.5) * this.wrap.offsetHeight}px)`; m.layout(); } } // 진짜처럼 붙이는 순간의 크기로 셈함: 뒤에 크기가 바뀌면 어긋남
    getMap() { return this.m; }
    setPosition(p) { this.pos = p; if (this.m) this.m.layout(); }
    setZIndex(z) { this.z = z; this.wrap.style.zIndex = String(z); }
  }
  class Polyline {
    constructor(o) { this.o = o; this.path = o.path; this.m = null; this.setMap(o.map); }
    setMap(m) { if (this.m) this.m.lines = this.m.lines.filter(l => l !== this); this.m = m; if (m) { m.lines.push(this); m.layout(); } }
    setPath(p) { this.path = p; if (this.m) this.m.layout(); }
    setOptions(o) { Object.assign(this.o, o); if (this.m) this.m.layout(); }
  }
  const event = { addListener(t, type, fn) { (t.ls[type] = t.ls[type] || []).push(fn); } };
  const Status = { OK: 'OK', ZERO_RESULT: 'ZERO_RESULT', ERROR: 'ERROR' };
  const PLACES = [
    { id: '1001', name: '테스트 궁', road: '서울 테스트구 궁길 1', x: '126.9770', y: '37.5796' },
    { id: '1002', name: '테스트 타워', road: '서울 테스트구 남산길 2', x: '126.9882', y: '37.5512' },
    { id: '1003', name: '테스트 시장', road: '', addr: '서울 테스트구 시장동 3', x: '127.0000', y: '37.5700' },
  ];
  class Places {
    keywordSearch(q, cb, opt = {}) {
      log.ks.push({ q, size: opt.size, loc: !!opt.location });
      setTimeout(() => {
        const own = window.__FK_PLACES__; // 이름이 정해진 장소들 (smoke.place.mjs): 찾은 말 가운데 이름에 쓰이는 낱말이 모두 있는 곳 (지역 말은 무시)
        if (own) { const ws = q.split(' ').filter(w => own.some(p => p.name.includes(w))), hit = ws.length ? own.filter(p => ws.every(w => p.name.includes(w))) : []; cb(hit.map(p => ({ id: p.id, place_name: p.name, road_address_name: p.road, address_name: p.road, x: p.x, y: p.y })), hit.length ? Status.OK : Status.ZERO_RESULT); return; }
        if (/없는/.test(q)) { cb([], Status.ZERO_RESULT); return; }
        cb(PLACES.map(p => ({ id: p.id, place_name: `${q} ${p.name}`, road_address_name: p.road, address_name: p.addr || p.road, x: p.x, y: p.y, place_url: `http://place.map.kakao.com/${p.id}` })), Status.OK);
      }, window.__FK_DELAY__ || 20);
    }
  }
  class Geocoder {
    coord2Address(x, y, cb) { log.c2a.push({ x, y }); setTimeout(() => cb([{ address: { address_name: '서울 테스트구 가짜동 7' }, road_address: { address_name: '서울 테스트구 테스트로 7', building_name: '테스트 빌딩' } }], Status.OK), 20); }
  }
  window.kakao = { maps: { load(cb) { log.loads++; setTimeout(cb, 0); }, LatLng, LatLngBounds, Map, CustomOverlay, Polyline, event, services: { Places, Geocoder, Status } } };
}

async function kakaoFlow(h, M, mode, { day2 }) {
  const { check, ok, tap, sheetReady, shotsAt, noSideScroll, restGet, fields, ymdOff, sleep, browser, BASE } = h;
  const ORIGIN = mode.mapOrigin;
  const CSP = MAP_SITE_HEADERS['Content-Security-Policy'] || '';
  ok(`지도 사이트(mapsite/)가 에뮬레이터의 다른 포트에서 열림: ${ORIGIN}`);
  check(/frame-ancestors [^;]*https:\/\/uri-trip-yeongno\.web\.app/.test(CSP) && /script-src [^;]*https:\/\/dapi\.kakao\.com/.test(CSP) && !/script-src [^;]*unsafe/.test(CSP),
    'firebase.json 지도 사이트: CSP(script-src = 자기 + dapi.kakao.com + *.kakaocdn.net, frame-ancestors = 앱 주소 + 개발 localhost)', MAP_SITE_HEADERS);
  check(await M.evaluate(() => typeof window.kakao === 'undefined' && !document.querySelector('iframe.kk-f')) && !mode.kkMain.length && !mode.kkFrame.length, '카카오 키가 비어 있으면 카카오를 부르지 않음 (iframe 도 없음)');
  const day3 = ymdOff(22); // 이 여행의 마지막 날 (위 테스트들은 이 날에 일정을 두지 않음)
  const P = { k1: { lat: 37.5704, lng: 126.9997, 이름: '가 시장', 주소: '' }, k2: { src: 'kakao', kakaoId: '1001', q: '테스트 궁' }, k3: { lat: 37.5512, lng: 126.9882, placeId: 'gp-x', at: Date.now() }, k4: { lat: 37.5636, lng: 126.9827, src: 'kakao' }, k5: { src: 'kakao', kakaoId: '1002', q: '테스트 타워' } };
  await M.evaluate((day3, day2, P, o) => {
    window.__KAKAO_TEST_KEY__ = '0123456789abcdef0123456789abcdef';
    window.__KAKAO_TEST_ORIGIN__ = o;
    const mk = (id, 날짜, 시간, 제목, 장소, 위치) => createRow('일정', { id, 날짜, 시간, 제목, 분류: '기타', 장소, 메모: '', 위치, 순서: orderFor(날짜, 시간) });
    mk('plan-k1', day3, '09:00', '시장 구경', '가 시장', P.k1); mk('plan-k2', day3, '11:00', '궁 산책', '', P.k2); mk('plan-k3', day3, '13:00', '타워', '', P.k3); mk('plan-k4', day3, '15:00', '카페', '골목 카페', P.k4);
    mk('plan-k5', day2, '20:00', '야경', '', P.k5); // 해외 날에 섞인 카카오 장소 → MapLibre 지도에는 그리지 않음
  }, day3, day2, P, ORIGIN);
  await M.waitForFunction(() => S.pending === 0);
  const kframe = () => M.frames().filter(f => f.url().startsWith(`${ORIGIN}/kakao.html`)).pop();
  const inK = async (fn, ...a) => { const f = kframe(); return f ? f.evaluate(fn, ...a) : null; };
  const waitK = async (fn, what, ms = 15000) => {
    const t = Date.now();
    for (;;) {
      try { if (await inK(fn)) return; } catch (e) { /* 아직 불러오는 중 */ }
      if (Date.now() - t > ms) throw new Error(`카카오 iframe 기다림 실패: ${what}`);
      await sleep(100);
    }
  };

  /* ── 국내 날의 경로: 카카오맵 iframe · 번호 핀 · 선 · 장소 ID 는 지금 좌표로 · 구글 것은 안 그림 ── */
  await tap(M, `#view [data-action="route"][data-date="${day3}"]`);
  await sheetReady(M, '.ov.open [data-rt-list] .rt-row');
  await M.waitForFunction(() => topMap() && topMap().kind === 'kakao' && document.querySelectorAll('.ov.open [data-rt-go]').length === 3, { timeout: 20000 });
  await waitK(() => document.querySelectorAll('[data-pin]').length === 3 && window.__kk.maps[0].lines[0] && window.__kk.maps[0].lines[0].path.length === 3, '핀 3개 · 선');
  const r1 = await M.evaluate(() => { const f = document.querySelector('.ov.open iframe.kk-f'); return { list: [...document.querySelectorAll('.ov.open [data-rt-go]')].map(b => b.dataset.rtGo), none: [...document.querySelectorAll('.ov.open .rt-row.none')].map(li => li.dataset.rt + ':' + li.textContent.replace(/\s+/g, ' ').trim()), f: f && { src: f.src, sb: f.getAttribute('sandbox') } }; });
  const k1 = await inK(() => ({ pins: [...document.querySelectorAll('[data-pin]')].sort((x, y) => +x.textContent - +y.textContent).map(e => e.dataset.pin), nums: [...document.querySelectorAll('[data-pin]')].map(e => +e.textContent.trim()).sort().join(), path: window.__kk.maps[0].lines[0].path.map(p => `${p.getLat()},${p.getLng()}`), color: window.__kk.maps[0].lines[0].o.strokeColor, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), ks: window.__kk.ks.slice() }));
  const appAccent = await M.evaluate(() => cssVar('--accent')), dayCol = await M.evaluate(d => cssVar(dayColor(d)), day3);
  check(r1.list.join() === 'plan-k1,plan-k2,plan-k4' && k1.pins.join() === r1.list.join() && k1.nums === '1,2,3', '국내 날 → 카카오맵: 핀 번호 · 순서 = 목록 순서 (카카오 장소 ID 만 있는 곳도 지금 좌표로 받아 2번)', { r1, k1 });
  check(k1.path.join('|') === '37.5704,126.9997|37.5796,126.977|37.5636,126.9827' && k1.color === dayCol && dayCol && k1.accent === appAccent, '카카오맵: 선이 같은 순서 · 그날의 색(--day-3, 앱이 setLines 로 보냄) · --accent 는 init 으로 보낸 토큰', k1);
  check(k1.ks.length === 1 && k1.ks[0].q === '테스트 궁' && k1.ks[0].size === 15, '장소 ID 만 저장된 곳은 사람이 적은 찾을 말로 다시 찾아(keywordSearch) 같은 ID 의 좌표를 받음 (저장하지 않음)', k1.ks);
  check(r1.none.length === 1 && r1.none[0].startsWith('plan-k3:') && r1.none[0].includes('구글 지도에서 고른 곳') && r1.f && r1.f.src === `${ORIGIN}/kakao.html` && r1.f.sb.includes('allow-scripts') && !r1.f.sb.includes('allow-top-navigation'),
    '구글에서 고른 곳은 카카오맵에 그리지 않고 목록에 ‘구글 지도에서 고른 곳’ · iframe 은 지도 사이트 주소 · sandbox', r1);
  const appK = await M.evaluate(() => ({ g: typeof window.kakao, s: [...document.scripts].filter(s => /kakao|daum/.test(s.src)).length }));
  check(appK.g === 'undefined' && appK.s === 0 && mode.kkMain.length === 0 && mode.kkFrame.some(u => u.startsWith('https://dapi.kakao.com/v2/maps/sdk.js')),
    '앱 페이지는 카카오 스크립트를 받지 않음 (kakao 전역 · script 없음) · sdk.js 는 iframe 만', { appK, main: mode.kkMain });
  const sdk = mode.sdk.at(-1);
  check(sdk.appkey === '0123456789abcdef0123456789abcdef' && sdk.autoload === 'false' && sdk.libraries === 'services', 'iframe 이 sdk.js 를 appkey · autoload=false · libraries=services 로 부름', sdk);
  const kdir = await M.$eval('.ov.open [data-kdir]', a => ({ href: a.getAttribute('href'), t: a.target, rel: a.rel, txt: a.textContent.trim() }));
  const note = await M.$eval('.ov.open [data-rt-note]', n => (n.hidden ? '' : n.textContent));
  const expK = `https://map.kakao.com/link/by/car/${encodeURIComponent('가 시장')},37.5704,126.9997/${encodeURIComponent('테스트 궁 테스트 궁')},37.5796,126.977/${encodeURIComponent('골목 카페')},37.5636,126.9827`;
  check(kdir.href === expK && kdir.t === '_blank' && kdir.rel.includes('noopener') && kdir.rel.includes('noreferrer') && kdir.txt === '카카오맵에서 길찾기' && !await M.$('.ov.open [data-gdir]'),
    '국내 날: ‘카카오맵에서 길찾기’ = /link/by/car/이름,위도,경도/… (출발 · 경유 · 도착 순서, 구글 것은 빼고)', kdir);
  check(note.includes('구글 지도에서 고른 곳은 카카오맵 길찾기에 넣지 않아요'), '구글에서 고른 곳을 뺐다는 한 줄', note);
  // 핀 → 줄
  await kframe().click('[data-pin="plan-k4"]');
  await M.waitForFunction(() => document.querySelector('.ov.open .rt-row[data-rt="plan-k4"]').classList.contains('on'));
  await waitK(() => document.querySelector('[data-pin="plan-k4"]').classList.contains('on'), '핀 강조');
  ok('카카오 핀을 누르면(iframe → pin 메시지) 그 줄이 강조되고 핀도 강조');
  // 줄 → 핀
  await tap(M, '.ov.open [data-rt-go="plan-k1"]');
  await waitK(() => document.querySelector('[data-pin="plan-k1"]').classList.contains('on') && !document.querySelector('[data-pin="plan-k4"]').classList.contains('on') && window.__kk.maps[0].panned && window.__kk.maps[0].panned.getLat() === 37.5704, '줄 → 핀');
  ok('줄을 누르면 iframe 의 그 핀이 강조되고 지도가 그쪽으로(panTo)');
  // 다른 출처 · 다른 창의 메시지는 무시: 앱 자신이 보낸 것, 다른 출처(localhost:지도 포트)의 iframe 이 보낸 것
  await M.evaluate(() => window.postMessage({ ns: 'uritrip-map', v: 1, t: 'pin', id: 'plan-k4' }, '*'));
  const other = ORIGIN.replace('127.0.0.1', 'localhost');
  await M.evaluate(u => new Promise(res => { const f = document.createElement('iframe'); f.id = 'evil'; f.src = `${u}/kakao.html`; f.style.cssText = 'width:1px;height:1px;position:fixed;left:-9px'; f.onload = res; document.body.appendChild(f); }), other);
  const evil = M.frames().find(f => f.url().startsWith(`${other}/kakao.html`));
  await evil.evaluate(() => { parent.postMessage({ ns: 'uritrip-map', v: 1, t: 'pin', id: 'plan-k4' }, '*'); parent.postMessage({ ns: 'uritrip-map', v: 1, t: 'tap', lat: 37.5, lng: 127 }, '*'); });
  await sleep(400);
  check(await M.evaluate(() => { const on = document.querySelector('.ov.open .rt-row.on'); document.getElementById('evil').remove(); return !!on && on.dataset.rt === 'plan-k1'; }),
    '앱은 그 iframe · 그 출처에서 온 메시지만 받음 (앱 자신 · 다른 출처 iframe 의 pin · tap 은 무시)');
  // 다크: 토큰 색을 다시 보냄 (카카오맵에는 어두운 지도 그림이 없어서 지도 그림은 그대로, 핀 · 선 색만)
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await M.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  // theme 메시지가 iframe 에 닿기까지 기다림 (한 번만 재면 느린 기계에서 가끔 늦음)
  let dk = {};
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    dk = { app: await M.evaluate(() => cssVar('--accent')), fr: await inK(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()) };
    if (dk.app === dk.fr) break;
  }
  await M.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  check(dk.app === dk.fr && dk.app.toLowerCase() === '#bea6ff', '다크로 바뀌면 iframe 의 핀 색(--accent)도 다크 토큰으로 (theme 메시지)', dk);
  await shotsAt(M, 'kmap-route', 390, 844);
  await shotsAt(M, 'kmap-route', 360, 640);
  await noSideScroll(M, '카카오 경로 창', false);
  // 해외 날로 넘기면 MapLibre(구글 키 없음) · 카카오 장소는 그리지 않음 · 구글 길찾기
  await tap(M, `.ov.open .rt-days [data-rt-day="${day2}"]`);
  await M.waitForFunction(() => { const m = topMap(); return m && m.kind === 'maplibre' && m.map && m.map.loaded() && !document.querySelector('.ov.open iframe.kk-f'); }, { timeout: 15000 });
  const ov2 = await M.evaluate(() => { const g = document.querySelector('.ov.open [data-gdir]'); return { none: [...document.querySelectorAll('.ov.open .rt-row.none')].map(li => li.dataset.rt + ':' + li.textContent.replace(/\s+/g, ' ').trim() + ':' + !!li.querySelector('[data-rt-pick]')), pins: topMap().markers.map(mk => mk.getElement().dataset.rtPin), g: g && g.getAttribute('href'), k: !!document.querySelector('.ov.open [data-kdir]') }; });
  const k5 = ov2.none.find(x => x.startsWith('plan-k5:'));
  check(k5 && k5.includes('카카오맵에서 고른 곳') && k5.endsWith(':false') && !ov2.pins.includes('plan-k5') && ov2.g && !ov2.k,
    '해외 날 → 카카오 iframe 을 걷고 MapLibre · 카카오에서 고른 곳은 핀 없이 ‘카카오맵에서 고른 곳’ · 구글 길찾기', ov2);
  await tap(M, `.ov.open .rt-days [data-rt-day="${day3}"]`);
  await M.waitForFunction(() => topMap() && topMap().kind === 'kakao' && document.querySelectorAll('.ov.open [data-rt-go]').length === 3, { timeout: 20000 });
  ok('다시 국내 날로 넘기면 카카오맵으로 다시 만듦');
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(300);
  check(!await M.$('iframe.kk-f'), '창을 닫으면 카카오 iframe 도 없어짐');

  /* ── 지도 사이트가 다른 출처의 부모를 무시하는지: 앱이 아닌 주소(uritrip.test)의 페이지에 넣고 init 을 보내 봄 ── */
  const ctx = await browser.createBrowserContext();
  const E = await ctx.newPage();
  const sdkN = mode.sdk.length;
  await E.setRequestInterception(true);
  E.on('request', r => { if (KAKAO_BACKEND.test(r.url())) { mapServed.add(r); mode.sdk.push({ from: 'evil' }); r.respond({ status: 200, contentType: 'text/javascript', body: `${mode.kakaoPlaces ? `window.__FK_PLACES__ = ${JSON.stringify(mode.kakaoPlaces)};` : ''}(${FAKE_KAKAO})();` }); } else r.continue(); });
  await E.goto(`http://uritrip.test:${new URL(BASE).port}/manifest.webmanifest`, { waitUntil: 'domcontentloaded' });
  await E.evaluate(u => new Promise(res => { const f = document.createElement('iframe'); f.src = `${u}/kakao.html`; f.onload = () => { f.contentWindow.postMessage({ ns: 'uritrip-map', v: 1, t: 'init', key: '0123456789abcdef0123456789abcdef', theme: {}, view: {} }, '*'); res(); }; document.body.appendChild(f); }), ORIGIN);
  await sleep(800);
  const ef = E.frames().find(f => f.url().startsWith(`${ORIGIN}/kakao.html`));
  check(!!ef && mode.sdk.length === sdkN && await ef.evaluate(() => typeof window.kakao === 'undefined' && !document.querySelector('#map').children.length), '지도 사이트는 앱이 아닌 출처(uritrip.test)에서 온 init 을 무시 (SDK 를 부르지 않음)');
  await E.close(); await ctx.close();

  /* ── 고르기 창: 국내 · 해외 · 카카오 찾기 · 지도 누르기(역검색) · 저장 모양(카카오 운영정책) ── */
  await M.evaluate(d => openForm('일정', null, { 날짜: d }), day3);
  await sheetReady(M, '.ov.open form [data-geo-pick]');
  await M.type('.ov.open input[name="제목"]', '궁 구경');
  mode.log.length = 0;
  await tap(M, '.ov.open [data-geo-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  const side0 = await M.evaluate(() => [...document.querySelectorAll('.ov.open [data-pp-side]')].map(b => b.textContent + ':' + b.getAttribute('aria-selected')).join());
  check(side0 === '국내:false,해외:true', '카카오 키가 있으면 맨 위 ‘국내 · 해외’, 처음엔 이 모임 위치들의 대부분 쪽(해외)', side0);
  // 지역을 정한 여행이면 위치들보다 지역이 먼저 (화면의 값만 잠깐 바꿔 봄 · 저장하지 않음)
  const sides = await M.evaluate(() => { const g = curTrip(), was = g.지역, at = v => { g.지역 = v; return pickSide(null); }, out = [at('국내'), at('해외'), at('')].join(); if (was === undefined) delete g.지역; else g.지역 = was; return out; });
  check(sides === '국내,해외,해외', '고르기 창의 처음 쪽: 국내 여행이면 국내, 해외 여행이면 해외, 지역이 없으면 전과 같음', sides);
  await M.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r');
  check(mode.log.some(u => u.includes('photon.komoot.io/api/')) && !await M.$('.ov.open iframe.kk-f'), '해외: Photon 찾기 · 카카오 iframe 없음');
  mode.log.length = 0;
  await tap(M, '.ov.open [data-pp-side="국내"]');
  await M.waitForFunction(() => topMap() && topMap().kind === 'kakao' && document.querySelector('.ov.open .pp-r') && document.querySelector('.ov.open .pp-r').textContent.includes('테스트 궁'), { timeout: 20000 });
  const ks = await inK(() => window.__kk.ks.slice());
  check(ks.length === 1 && ks[0].q === '궁 구경' && ks[0].size === 8 && !mode.log.some(u => u.includes('photon')) && await M.evaluate(() => loadLS(`mapside:${S.trip}`, '') === '국내'),
    '국내로 바꾸면 지도를 카카오맵으로 · 적어 둔 말로 카카오 keywordSearch 한 번 · Photon 안 부름 · 이 모임은 국내로 기억', { ks, log: mode.log });
  await shotsAt(M, 'kmap-picker-results', 390, 844);
  // 지도를 누름 → 카카오 역검색(coord2Address(경도, 위도)) → 주소는 보여 주기만 → 저장은 {lat, lng, src}
  await inK(() => window.__kk.maps.at(-1).fire('click', { latLng: new kakao.maps.LatLng(37.56, 126.97) }));
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('테스트로 7'));
  await waitK(() => document.querySelectorAll('[data-pin].pick').length === 1, '누른 자리에 핀');
  const c2a = await inK(() => window.__kk.c2a.slice());
  check(c2a.length === 1 && c2a[0].x === 126.97 && c2a[0].y === 37.56, '카카오맵을 누르면 그 자리에 핀 · coord2Address(x = 경도, y = 위도) 로 주소를 보여 줌', c2a);
  await tap(M, '.ov.open [data-pp-ok]');
  await M.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  const tapGeo = await M.evaluate(() => ({ v: JSON.parse(document.querySelector('.ov.open [data-geo] input').value), place: document.querySelector('.ov.open input[name="장소"]').value, shown: document.querySelector('.ov.open .geo-v').textContent }));
  check(JSON.stringify(tapGeo.v) === JSON.stringify({ lat: 37.56, lng: 126.97, src: 'kakao' }) && tapGeo.place === '' && tapGeo.shown.includes('카카오맵에서 고른 곳') && !tapGeo.shown.includes('테스트로'),
    '카카오맵을 눌러 고른 점 = {lat, lng, src: kakao} 만 (역검색 주소 · 이름은 저장 안 함, 장소 칸도 비워 둠)', tapGeo);
  // 다시 열면 국내(기억) → 찾기 결과로 바꿈 → 저장 = {src, kakaoId, q} 만
  await tap(M, '.ov.open [data-geo-pick]');
  await sheetReady(M, '.ov.open input[name="pp-q"]');
  check(await M.evaluate(() => document.querySelector('.ov.open [data-pp-side="국내"]').getAttribute('aria-selected') === 'true'), '열어 둔 위치가 카카오 것이면 국내');
  await M.waitForFunction(() => topMap() && topMap().kind === 'kakao' && topMap().kk);
  await M.$eval('.ov.open input[name="pp-q"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await M.type('.ov.open input[name="pp-q"]', '궁 나들이');
  await M.waitForFunction(() => { const r = document.querySelector('.ov.open .pp-r[data-i="0"]'); return r && r.textContent.includes('궁 나들이 테스트 궁'); }, { timeout: 15000 });
  await tap(M, '.ov.open .pp-r[data-i="0"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('궁 나들이 테스트 궁') && document.querySelector('.ov.open [data-pp-sel]').textContent.includes('궁길 1'));
  await waitK(() => { const p = document.querySelector('[data-pin].pick'); const m = window.__kk.maps.at(-1); return p && Math.abs(m.getCenter().getLat() - 37.5796) < 1e-6; }, '고른 결과에 핀 · 가운데');
  ok('카카오 찾기 결과를 고르면 이름 · 주소를 보여 주고 지도 가운데에 핀');
  await shotsAt(M, 'kmap-picker-picked', 390, 844);
  await shotsAt(M, 'kmap-picker-picked', 360, 640);
  await noSideScroll(M, '카카오 고르기 창', false);
  await tap(M, '.ov.open [data-pp-ok]');
  await M.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  const fg = await M.evaluate(() => ({ v: JSON.parse(document.querySelector('.ov.open [data-geo] input').value), place: document.querySelector('.ov.open input[name="장소"]').value, link: (document.querySelector('.ov.open [data-geo-kakao]') || {}).href || '' }));
  check(JSON.stringify(fg.v) === JSON.stringify({ src: 'kakao', kakaoId: '1001', q: '궁 나들이' }) && fg.place === '궁 나들이' && fg.link === 'https://map.kakao.com/link/map/1001',
    '카카오 찾기에서 고른 곳 = {src, kakaoId, q} 만 · 장소 칸은 결과 이름이 아니라 내가 적은 말로 · ‘카카오맵에서 보기’(/link/map/장소ID)', fg);
  await tap(M, '.ov.open [data-save]');
  await M.waitForFunction(() => S.pending === 0 && rowsOf('일정').some(r => r.제목 === '궁 구경'));
  const ids = await M.evaluate(() => ({ g: S.trip, r: rowsOf('일정').find(r => r.제목 === '궁 구경').id }));
  let saved = null;
  for (let i = 0; i < 40 && !(saved && saved.위치); i++) { const r = await restGet(`groups/${ids.g}/rows/${ids.r}`); saved = r.status === 200 ? fields(r.doc) : null; if (!(saved && saved.위치)) await sleep(250); }
  check(saved && JSON.stringify(saved.위치) === JSON.stringify({ src: 'kakao', kakaoId: '1001', q: '궁 나들이' }) && saved.장소 === '궁 나들이',
    '저장된 일정 문서의 위치 = {src: kakao, kakaoId, q} (카카오의 이름 · 주소 · 좌표 없음, 에뮬레이터에서 직접 읽음)', saved && { 위치: saved.위치, 장소: saved.장소 });

  /* ── 카카오를 못 불러올 때 (키 거절 흉내 = sdk.js 401): 국내 지도는 한 줄 안내 · 다른 지도로 바꾸지 않음 · 목록 · 길찾기는 그대로 ── */
  mode.kakaoFail = true; M.offline = true;
  await tap(M, `#view [data-action="route"][data-date="${day3}"]`);
  await M.waitForSelector('.ov.open .map-box.failed .map-st:not([hidden])', { timeout: 20000 });
  const kf = await M.evaluate(() => ({ kind: topMap().kind, st: document.querySelector('.ov.open .map-st > span').textContent, retry: !!document.querySelector('.ov.open .map-st [data-map-retry]'), ml: !!document.querySelector('.ov.open .maplibregl-map'), fr: !!document.querySelector('.ov.open iframe.kk-f'), rows: [...document.querySelectorAll('.ov.open .rt-row')].map(li => li.dataset.rt + (li.classList.contains('none') ? '-' : '+')).join(), kdir: !!document.querySelector('.ov.open [data-kdir]') }));
  check(kf.kind === 'none' && kf.st === '카카오맵을 불러오지 못했어요. 인터넷 연결을 확인해 주세요' && kf.retry && !kf.ml && !kf.fr && kf.kdir && kf.rows.includes('plan-k2-') && kf.rows.includes('plan-k1+'),
    '카카오를 못 불러오면 한 줄 안내 · MapLibre/구글로 바꾸지 않음 · 장소 ID 만 있는 곳은 핀 번호 없이 · 길찾기 그대로', kf);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'kmap-fail', 390, 844);
  await M.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(300);
  mode.kakaoFail = false; M.offline = false;

  check(!mode.kkMain.length && mode.kkFrame.length > 0, `카카오 요청 ${mode.kkFrame.length}건은 모두 지도 사이트 iframe 에서 (앱 페이지 0건) · 모두 가짜 응답`, mode.kkMain);
  await M.evaluate(() => { window.__KAKAO_TEST_KEY__ = ''; });
}

/* ══════════════ 전체 동선 (여행 전체를 한 지도에서) ══════════════
 * 세 엔진 모두: 번호는 처음부터 이어서 · 날마다 색 · 다음 날로 가는 점선 · 숙소 핀 하나 · 다른 회사 위치는 안 그리고 몇 곳인지 한 줄 · 하루로 옮겨도 지도를 다시 만들지 않음 */
async function allRouteFlow(h, M, mode) {
  const { check, ok, tap, sheetReady, shotsAt, noSideScroll, ymdOff, mkGroup, onHub, openCard, goTab, restGet, fields, sleep } = h;
  const D = Array.from({ length: 9 }, (_, i) => ymdOff(30 + i)), closeAll = async () => { await M.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(350); };
  const newTrip = async g => {
    await closeAll();
    if (!await M.evaluate(() => S.hub)) { await tap(M, '#back'); await onHub(M); }
    const id = await mkGroup(M, g);
    await M.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, id);
    await openCard(M, id);
    return id;
  };
  const addPlans = rows => M.evaluate(rows => rows.forEach(([id, 날짜, 시간, 제목, 위치, 보류]) => createRow('일정', { id, 날짜, 시간, 제목, 분류: '기타', 장소: '', 메모: '', 위치: 위치 || '', ...(보류 ? { 보류: '예' } : {}), 순서: orderFor(날짜, 시간) })), rows);
  /** 창의 지금 모습 (엔진과 상관없이): 줄 · 묶음 · 날짜 줄 · 한 줄 안내 */
  const view = () => M.evaluate(() => {
    const ov = [...document.querySelectorAll('.ov.open')].pop(), t = el => el.textContent.replace(/\s+/g, ' ').trim(), vis = el => !!el && !el.hidden && el.getClientRects().length > 0;
    return {
      title: t(ov.querySelector('[data-rt-title]')), rows: [...ov.querySelectorAll('.rt-row')].map(li => `${li.dataset.rt}${li.classList.contains('none') ? '-' : `:${t(li.querySelector('.rt-n'))}`}`).join(' '),
      groups: [...ov.querySelectorAll('.rt-day')].map(li => li.dataset.rtGroup), more: [...ov.querySelectorAll('.rt-more')].map(t),
      groupPins: [...ov.querySelectorAll('.rt-day')].map(li => getComputedStyle(li.querySelector('.rt-dot')).backgroundColor),
      tabs: [...ov.querySelectorAll('.rt-days [role="tab"]')].map(b => `${t(b)}${b.getAttribute('aria-selected') === 'true' ? '*' : ''}${b.querySelector('.rt-dot.none') ? '(빈)' : ''}`),
      miss: vis(ov.querySelector('[data-rt-miss]')) ? t(ov.querySelector('[data-rt-miss]')) : '', foot: vis(ov.querySelector('[data-rt-foot]')), map: vis(ov.querySelector('[data-map]')),
      steps: ov.querySelectorAll('[data-rt-step]').length, empty: vis(ov.querySelector('.rt-none')) ? t(ov.querySelector('.rt-none')) : '', picks: ov.querySelectorAll('[data-rt-pick],[data-rt-stay]').length,
    };
  });
  const toDay = d => tap(M, `.ov.open .rt-days [data-rt-day="${d}"]`);
  const G = (lat, lng, 이름) => ({ lat, lng, 이름, 주소: '' });

  /* ── 여행 만들기: 9일 ── */
  await M.evaluate(() => { window.__GMAPS_TEST_KEY__ = ''; window.__KAKAO_TEST_KEY__ = ''; });
  const gid = await newTrip({ 이름: '동선 여행', kind: 'trip', 시작일: D[0], 종료일: D[8], 멤버: 'Mira', 인원: 1 });
  await goTab(M, 'plan');
  await addPlans([['al-a1', D[0], '10:00', '도착', G(9.90, 123.30, '항구')]]);
  await M.waitForFunction(() => S.pending === 0 && document.querySelector('#view [data-pid="al-a1"]'));
  check(!await M.$('#view [data-date="all"]'), '일정이 있는 날이 하루뿐이면 ‘전체 동선’이 없음');
  await addPlans([
    ['al-a2', D[0], '15:00', '쉬기', null],
    ['al-b1', D[1], '09:00', '해변', G(9.95, 123.35, '해변')], ['al-b2', D[1], '14:00', '시장', G(9.97, 123.42, '시장')],
    ['al-c1', D[2], '09:00', '구글에서 고른 성당', { lat: 9.99, lng: 123.47, placeId: 'gp-2', at: Date.now() }], ['al-c2', D[2], '13:00', '폭포', G(10.02, 123.44, '폭포')],
    ['al-e1', D[3], '10:00', '전망대', G(10.10, 123.50, '전망대')], ['al-e2', D[3], '12:00', '점심', G(10.12, 123.55, '식당')],
    ['al-f1', D[4], '', '세탁', null], ['al-f2', D[4], '', '환전', null], ['al-f3', D[4], '', '기념품', null],
    ['al-h1', D[7], '11:00', '공항', G(10.30, 123.90, '공항')],
    ['al-x1', D[7], '09:00', '보류한 곳', G(11, 124, '보류'), true], ['al-x2', '', '', '날짜 미정', G(11.2, 124.2, '미정')],
  ]);
  await M.evaluate((d1, d2, d3) => {
    createRow('숙소', normRow('숙소', { id: 'al-s1', 여행: S.trip, 숙소명: '바다 호텔', 유형: '호텔', 체크인: d1, 체크아웃: d3, 주소: '', 예약담당: '', 상태: '완료', 메모: '', 위치: { lat: 9.92, lng: 123.38, 이름: '바다 호텔', 주소: '' } }));
    createRow('투어', normRow('투어', { id: 'al-t1', 여행: S.trip, 투어명: '섬 투어', 날짜: d2, 시간: '11:00', 업체: '', 예약담당: '', 상태: '완료', 메모: '', 위치: { lat: 9.96, lng: 123.40, 이름: '선착장', 주소: '' } }));
  }, D[0], D[1], D[2]);
  await M.waitForFunction(() => S.pending === 0 && document.querySelector('#view [data-date="all"]'));
  const btn = await M.evaluate(d => { const b = document.querySelector('#view [data-date="all"]'), r = b.getBoundingClientRect(), n = document.querySelector('#view .days').getBoundingClientRect(), f = document.querySelector(`#day-${d}`).getBoundingClientRect(); return { t: b.textContent.trim(), h: r.height, ok: r.top >= n.bottom - 1 && r.top < f.top }; }, D[0]);
  check(btn.t === '전체 동선' && btn.h >= 44 && btn.ok, '일정 화면: 날짜 띠 아래 · 첫날 위에 ‘전체 동선’ (44px)', btn);

  /* ── MapLibre ── */
  await tap(M, '#view [data-date="all"]');
  await sheetReady(M, '.ov.open .rt-day');
  await M.waitForFunction(() => { const m = topMap(); return m && m.map && m.map.loaded() && m.markers.length === 9 && m.map.getLayer('route-next'); }, { timeout: 15000 });
  const COLORS = await M.evaluate(ds => ds.map(d => cssVar(dayColor(d))), D);
  check(new Set(COLORS.slice(0, 7)).size === 7 && COLORS[7] === COLORS[0] && COLORS[8] === COLORS[1], '날마다 다른 색 7가지, 여드레째부터 다시', COLORS);
  const v1 = await view();
  const ORDER = 'al-a1:1 s:al-s1: al-b1:2 b:al-t1:3 al-b2:4 al-c1- al-c2:5 al-e1:6 al-e2:7 al-h1:8';
  check(v1.title === '전체 동선' && v1.rows === ORDER && !v1.foot && !v1.steps && v1.map, '전체 목록: 번호는 여행 처음부터 이어서, 숙소는 한 번, 보류와 날짜 미정은 없음, 바닥 단추 없음', v1);
  check(v1.groups.join() === [D[0], D[1], D[2], D[3], D[4], D[7]].join() && v1.more.join('|') === '위치 없는 일정 1개|위치 없는 일정 3개', '날마다 묶음, 위치 없는 일정은 묶음마다 한 줄 (할 것이 없는 날은 묶음 없음)', v1);
  check(v1.tabs.join(' ') === `전체* 1일차 2일차 3일차 4일차 5일차(빈) 6일차(빈) 7일차(빈) 8일차 9일차(빈)`, '날짜 줄: 전체 + 여행의 모든 날, 지도에 놓은 일정이 없는 날은 빈 점', v1.tabs);
  check(v1.miss === '구글 지도에서 고른 1곳은 이 지도에 나오지 않아요.', '다른 회사 지도에서 고른 곳이 몇 곳인지 한 줄', v1.miss);
  const m1 = await M.evaluate(() => {
    const m = topMap(), probe = document.createElement('i'); document.body.append(probe);
    const rgb = c => { probe.style.background = c; return getComputedStyle(probe).backgroundColor; };
    const out = {
      pins: m.markers.map(mk => { const el = mk.getElement(); return { id: el.dataset.rtPin, n: el.textContent.trim(), bg: getComputedStyle(el).backgroundColor, sm: el.classList.contains('sm'), w: el.offsetWidth, label: el.title, off: el.getAttribute('aria-hidden') === 'true' && el.tabIndex < 0, pile: el.classList.contains('pile') }; }),
      lines: m.lines.map(l => ({ c: rgb(l.color), dash: l.dash, path: l.coords.map(c => c.join(',')).join(' ') })), src: m.map.getSource('route').serialize().data.features.length,
      dash: m.map.getPaintProperty('route-next', 'line-dasharray'), w: [m.map.getPaintProperty('route', 'line-width'), m.map.getPaintProperty('route-next', 'line-width')], col: JSON.stringify(m.map.getPaintProperty('route', 'line-color')), muted: rgb('var(--muted)'),
      bounds: m.markers.every(mk => m.map.getBounds().contains(mk.getLngLat())),
    };
    probe.remove(); return out;
  });
  const rgbOf = await M.evaluate(cs => { const p = document.createElement('i'); document.body.append(p); const o = cs.map(c => { p.style.background = c; return getComputedStyle(p).backgroundColor; }); p.remove(); return o; }, COLORS);
  const pin = id => m1.pins.find(p => p.id === id) || {};
  check(m1.pins.map(p => `${p.id}:${p.n}`).join(' ') === `${ORDER.replace(' al-c1-', '').replace(' s:al-s1:', '')} s:al-s1:` && m1.pins.every(p => p.sm && p.w === 26), '핀 하나 = 줄 하나, 같은 번호 · 숙소는 침대 핀 하나 · 구글에서 고른 곳은 안 그림 · 하루 보기보다 작은 핀 · 숙소 핀을 맨 나중에 그려 번호 핀에 가려지지 않음', m1.pins);
  check(m1.pins.every(p => p.off), '전체 보기의 핀은 Tab · 화면 읽기에서 빠짐 (목록 줄이 그 길)', m1.pins);
  check(pin('al-a1').bg === rgbOf[0] && pin('al-b1').bg === rgbOf[1] && pin('b:al-t1').bg === rgbOf[1] && pin('al-c2').bg === rgbOf[2] && pin('al-e2').bg === rgbOf[3] && pin('al-h1').bg === rgbOf[7]
    && v1.groupPins.join('|') === [0, 1, 2, 3, 4, 7].map(i => (i === 4 ? 'rgba(0, 0, 0, 0)' : rgbOf[i])).join('|') && pin('al-c2').label === '5번 폭포, 3일차', '핀 색 = 그날의 색 = 묶음 제목의 점 (지도에 놓은 곳이 없는 5일차는 날짜 줄처럼 빈 점)', { pins: m1.pins, groups: v1.groupPins });
  const solid = m1.lines.filter(l => !l.dash), dash = m1.lines.filter(l => l.dash);
  check(solid.map(l => l.path).join('|') === ['123.3,9.9 123.38,9.92', '123.38,9.92 123.35,9.95 123.4,9.96 123.42,9.97 123.38,9.92', '123.38,9.92 123.44,10.02', '123.5,10.1 123.55,10.12'].join('|') && solid.map(l => l.c).join('|') === rgbOf.slice(0, 4).join('|'),
    '날 안은 그날 색의 실선 (숙소에서 나가 숙소로)', solid);
  check(dash.map(l => l.path).join('|') === '123.44,10.02 123.5,10.1|123.55,10.12 123.9,10.3' && dash.every(l => l.c === m1.muted) && m1.src === 6 && Array.isArray(m1.dash) && m1.w[1] < m1.w[0] && m1.col.includes('color'),
    '다음 날로 가는 이동은 얇은 중립색 점선, 같은 숙소에서 이어지면 없음 (line-dasharray · 색은 데이터에서)', { dash, m1 });
  check(m1.bounds, '처음에 모든 핀이 들어오게 맞춤');
  // 핀 ↔ 줄
  await M.evaluate(() => document.querySelector('.ov.open [data-rt-pin="al-h1"]').click());
  await M.waitForFunction(() => { const li = document.querySelector('.ov.open .rt-row[data-rt="al-h1"]'), b = document.querySelector('.ov.open .sheet-b').getBoundingClientRect(), r = li.getBoundingClientRect(); return li.classList.contains('on') && r.top >= b.top && r.bottom <= b.bottom + 1; });
  ok('핀을 누르면 목록이 그 줄로');
  await tap(M, '.ov.open [data-rt-go="al-e1"]');
  await M.waitForFunction(() => { const c = topMap().map.getCenter(); return document.querySelector('.ov.open [data-rt-pin="al-e1"]').classList.contains('on') && Math.abs(c.lng - 123.5) < 1e-4; });
  ok('줄을 누르면 지도가 그 핀으로');
  await tap(M, '.ov.open [data-rt-go="al-e1"]');
  await M.evaluate(() => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); mvFit(topMap(), topMap().coords.map(([lng, lat]) => ({ lat, lng }))); document.querySelector('.ov.open .sheet-b').scrollTop = 0; });
  await shotsAt(M, 'route-all', 390, 844);
  await shotsAt(M, 'route-all', 360, 640);
  await M.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(500);
  await M.screenshot({ path: h.join(h.SHOTS, 'route-all-1280x800-light.png') });
  await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(300);
  await noSideScroll(M, '전체 동선 창', false);
  await M.waitForFunction(() => { const m = topMap(); return m.map.loaded() && m.map.getLayer('route') && m.map.getLayer('route-next'); });
  ok('라이트/다크로 지도 그림이 바뀐 뒤에도 선(실선 · 점선)이 다시 그려짐');
  const small = await M.evaluate(() => [...document.querySelectorAll('.ov.open .sheet button')].filter(el => !el.closest('.map-box') && el.getClientRects().length).map(el => { const r = el.getBoundingClientRect(); return Math.min(r.width, r.height) < 43.5 ? `${el.className} ${Math.round(r.width)}×${Math.round(r.height)}` : ''; }).filter(Boolean));
  check(!small.length, '전체 동선 창의 누르는 곳(지도 밖) 44px 이상', small);

  /* 하루로 · 다시 전체로: 지도는 그대로 */
  await M.evaluate(() => { window.__mapWas = topMap().map; document.querySelector('.ov.open .sheet-b').scrollTop = 120; });
  await tap(M, `.ov.open .rt-day [data-rt-day="${D[1]}"]`);
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 4);
  const v2 = await view();
  check(v2.title.includes('2일차') && v2.rows === 's:al-s1: al-b1:1 b:al-t1:2 al-b2:3 s:al-s1:' && v2.foot && v2.tabs[2] === '2일차*' && !v2.miss && await M.evaluate(() => topMap().map === __mapWas && topMap().lines.length === 1 && document.activeElement === document.querySelector('.ov.open [data-rt-title]')),
    '묶음의 날 제목을 누르면 그날 보기: 번호는 1부터 · 길찾기 · 같은 지도를 다시 씀 · 초점은 새 제목', v2);
  check(await M.evaluate(() => topMap().markers.every(mk => mk.getElement().tagName === 'BUTTON' && !mk.getElement().hasAttribute('aria-hidden') && mk.getElement().getAttribute('aria-label'))), '하루 보기의 핀은 지금처럼 이름이 있는 버튼');
  await shotsAt(M, 'route-all-day', 390, 844);
  await shotsAt(M, 'route-all-day', 360, 640);
  await toDay('all');
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 9);
  check((await view()).rows === ORDER && await M.evaluate(() => topMap().map === __mapWas && Math.abs(document.querySelector('.ov.open .sheet-b').scrollTop - 120) < 2), '전체로 돌아오면 보던 자리 그대로 · 지도를 다시 만들지 않음');
  // 화살표 키
  await M.focus('.ov.open .rt-days [aria-selected="true"]');
  await M.keyboard.press('ArrowRight'); await M.keyboard.press('ArrowRight');
  let k = await M.evaluate(() => { const b = document.activeElement, r = b.getBoundingClientRect(); return { t: b.textContent, on: b.getAttribute('aria-selected'), tab: [...document.querySelectorAll('.ov.open .rt-days [tabindex="0"]')].length }; });
  check(k.t === '2일차' && k.on === 'true' && k.tab === 1, '날짜 줄: 화살표 키로 옮기고 초점이 따라감', k);
  await M.keyboard.press('End');
  await sleep(500);
  k = await M.evaluate(() => { const b = document.activeElement, r = b.getBoundingClientRect(); return { t: b.textContent, l: r.left, r: r.right, w: innerWidth }; });
  check(k.t === '9일차' && k.l >= 0 && k.r <= k.w, '고른 날은 날짜 줄에서 늘 보임', k);
  k = await M.evaluate(() => { const b = document.querySelector('.ov.open .rt-days [data-rt-day="all"]'), r = b.getBoundingClientRect(), bar = document.querySelector('.ov.open .rt-days'); return { l: r.left, r: r.right, top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b, sl: bar.scrollLeft }; });
  check(k.l >= 0 && k.r < 80 && k.top && k.sl > 100, '마지막 날을 보고 있어도 ‘전체’는 왼쪽에 붙어 있음', k);
  k = await M.evaluate(() => { const bar = document.querySelector('.ov.open .rt-days'); bar.scrollLeft = 0; bar.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); return bar.scrollLeft; });
  check(k === 120, '마우스의 세로 휠로 날짜 줄이 넘어감', k);
  await M.keyboard.press('Home');
  // 위치 없는 일정 → 그날 보기에서 고르기
  await tap(M, `.ov.open .rt-more[data-rt-day="${D[4]}"]`);
  const v3 = await view();
  check(v3.title.includes('5일차') && v3.picks === 3 && !v3.map && v3.rows === 'al-f1- al-f2- al-f3-', '위치 없는 일정 한 줄을 누르면 그날 보기: 줄마다 ‘지도에서 고르기’ (놓을 곳이 없는 날은 지도 칸 없음)', v3);
  await toDay('all');
  // 그사이 온 새 데이터
  await addPlans([['al-b0', D[1], '08:00', '아침', G(9.93, 123.36, '빵집')]]);
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 10 && S.pending === 0);
  check((await view()).rows === 'al-a1:1 s:al-s1: al-b0:2 al-b1:3 b:al-t1:4 al-b2:5 al-c1- al-c2:6 al-e1:7 al-e2:8 al-h1:9' && await M.evaluate(() => topMap().map === __mapWas), '열어 둔 사이 일정이 늘면 번호 · 핀이 바로 따라감');
  await M.evaluate(() => { const m = topMap(); m.__mk = m.markers[0]; render(); });
  check(await M.evaluate(() => topMap().markers[0] === topMap().__mk), '바뀐 것이 없으면 핀을 다시 만들지 않음');
  // 같은 자리의 핀 둘: 처음에는 보이는(위의) 것, 다시 누르면 그 밑의 것
  await addPlans([['al-h2', D[8], '09:00', '공항 다시', G(10.30, 123.90, '공항')]]);
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 11 && S.pending === 0);
  await sleep(300);
  const at = await M.evaluate(() => { const el = document.querySelector('.ov.open [data-rt-pin="al-h2"]'), r = el.getBoundingClientRect(); return { xy: [r.left + r.width / 2, r.top + r.height / 2], pile: el.classList.contains('pile'), under: document.querySelector('.ov.open [data-rt-pin="al-h1"]').classList.contains('pile'), alone: document.querySelector('.ov.open [data-rt-pin="al-e2"]').classList.contains('pile') }; });
  check(at.pile && !at.under && !at.alone, '밑에 다른 핀이 가려진 핀은 뒤에 한 장 더 비침', at);
  const taps = [];
  for (let i = 0; i < 3; i++) { await M.mouse.click(...at.xy); await sleep(120); taps.push(await M.evaluate(() => document.querySelector('.ov.open .rt-row.on').dataset.rt)); }
  check(taps.join() === 'al-h2,al-h1,al-h2', '겹친 핀: 보이는 핀이 먼저, 이미 고른 것을 다시 누르면 그 밑의 것', taps);
  // 넓은 지도에서 보이는 핀마다: 누른 자리에 그려진 핀이 골라짐
  const seen = await M.evaluate(() => {
    select0(); const box = document.querySelector('.ov.open .rt-map').getBoundingClientRect(), all = topMap().markers.map(mk => { const r = mk.getElement().getBoundingClientRect(); return { id: mk.getElement().dataset.rtPin, x: r.left + r.width / 2, y: r.top + r.height / 2 }; }), out = {};
    for (let y = box.top; y < box.bottom; y += 2) for (let x = box.left; x < box.right; x += 2) { const t = all.filter(a => Math.hypot(a.x - x, a.y - y) <= 12).pop(); if (t) (out[t.id] = out[t.id] || []).push([x, y]); }
    return Object.entries(out).filter(([, p]) => p.length > 25).map(([id, p]) => { const cx = p.reduce((s, q) => s + q[0], 0) / p.length, cy = p.reduce((s, q) => s + q[1], 0) / p.length; return { id, xy: p.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy))[0] }; });
    function select0() { const m = topMap().map; m.fire('click', { lngLat: { lng: 0, lat: 0 }, originalEvent: { target: document.body } }); }
  });
  const wrong = [];
  for (const s of seen) {
    await M.mouse.click(...s.xy); await sleep(60);
    const on = await M.evaluate(() => { const li = document.querySelector('.ov.open .rt-row.on'), id = li && li.dataset.rt; topMap().map.fire('click', { lngLat: { lng: 0, lat: 0 }, originalEvent: { target: document.body } }); return id; });
    if (on !== s.id) wrong.push(`${s.id}→${on}`);
  }
  check(seen.length >= 5 && !wrong.length, `보이는 핀 ${seen.length}개를 눌러 보면 모두 그 번호가 골라짐`, { wrong, seen });
  // 겹쳐 있는 곳의 줄: 그날 범위로 다가감 → 다시 누르면 전체
  const box = () => M.evaluate(() => { const m = topMap().map, b = m.getBounds(), ps = topMap().markers.map(mk => mk.getElement()).filter(el => ['al-b0', 'al-b1', 'al-b2', 'b:al-t1'].includes(el.dataset.rtPin)).map(el => el.getBoundingClientRect()); const gap = Math.min(...ps.flatMap((p, i) => ps.slice(i + 1).map(q => Math.hypot(p.left - q.left, p.top - q.top)))); return { z: m.getZoom(), gap, all: topMap().markers.every(mk => b.contains(mk.getLngLat())), day: topMap().markers.filter(mk => ['al-b0', 'al-b1', 'al-b2', 'b:al-t1', 's:al-s1'].includes(mk.getElement().dataset.rtPin)).every(mk => b.contains(mk.getLngLat())), on: (document.querySelector('.ov.open .rt-row.on') || { dataset: {} }).dataset.rt || '' }; });
  const b0 = await box();
  await tap(M, '.ov.open [data-rt-go="al-b1"]'); await sleep(400);
  const b1 = await box();
  await tap(M, '.ov.open [data-rt-go="al-b1"]'); await sleep(400);
  const b2 = await box();
  check(b0.all && b1.on === 'al-b1' && b1.day && !b1.all && b1.z > b0.z + 1 && b1.gap > b0.gap * 2 && !b2.on && b2.all && Math.abs(b2.z - b0.z) < .01, '겹친 곳의 줄을 누르면 그날 범위로 다가가고 다시 누르면 전체로', { b0, b1, b2 });
  await tap(M, '.ov.open [data-rt-go="al-b1"]'); await sleep(200);
  await toDay('all'); await sleep(300);
  check(await box().then(x => x.all && !x.on), '보고 있는 ‘전체’를 다시 눌러도 처음처럼 모두 보임');
  // 같은 밤 숙소 둘 (화면의 값만): 둘 다 핀과 줄, 선은 하나만 지남
  const two = await M.evaluate(() => { const was = S.data.숙소, n = topMap().lines.length, s = was.find(r => r.id === 'al-s1'); S.data.숙소 = was.concat({ ...s, id: 'al-s0', 숙소명: '산 호텔', 위치: { lat: 10.05, lng: 123.6, 이름: '산 호텔', 주소: '' } }); liveViews.forEach(f => f()); const out = { rows: [...document.querySelectorAll('.ov.open .rt-row')].map(li => li.dataset.rt).filter(x => x.startsWith('s:')), pins: topMap().markers.map(mk => mk.getElement().dataset.rtPin).filter(x => x.startsWith('s:')), lines: topMap().lines.length === n }; S.data.숙소 = was; liveViews.forEach(f => f()); return out; });
  check(two.rows.join() === 's:al-s1,s:al-s0' && two.pins.length === 2 && two.lines, '두 집이 따로 묵는 밤: 숙소 둘 다 침대 핀과 목록 줄', two);
  // 지도를 불러오는 중에 날을 옮김
  const inView = () => M.evaluate(() => { const m = topMap(), b = m.map.getBounds(); return `${m.markers.filter(mk => b.contains(mk.getLngLat())).length}/${m.markers.length}`; });
  await closeAll();
  await M.evaluate(d => { const real = window.loadMapLib; window.loadMapLib = async () => { await new Promise(r => setTimeout(r, 500)); window.loadMapLib = real; return real(); }; openRoute(d); }, D[0]);
  await sleep(200); await toDay(D[3]);
  await M.waitForFunction(() => { const m = topMap(); return m.map && m.map.loaded() && m.markers.length === 2; });
  await sleep(500);
  check(await inView() === '2/2', '지도를 불러오는 중에 다른 날로 옮겨도 그날 핀이 보이는 자리로 열림', await inView());
  // 눕힌 폰: 지도 왼쪽, 목록 오른쪽 · 작은 폰의 하루 보기에도 목록 두 줄
  await M.setViewport({ width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(500);
  const land = await M.evaluate(() => { const r = s => document.querySelector(`.ov.open ${s}`).getBoundingClientRect(), m = r('.rt-map'), b = r('.sheet-b'); return { map: [m.width, m.height], list: b.height, side: b.left >= m.right - 1 }; });
  await M.screenshot({ path: h.join(h.SHOTS, 'route-all-day-844x390-light.png') });
  const chips = [];
  for (const d of [D[1], D[0], D[3]]) { // 고른 칸이 붙박이 ‘전체’에 가려지지 않음 (날짜 줄이 창의 오른쪽 칸에 있음)
    await toDay(d); await sleep(600);
    chips.push(await M.evaluate(() => { const bar = document.querySelector('.ov.open .rt-days'), r = e => e.getBoundingClientRect(), a = r(bar.querySelector('[aria-selected="true"]')), w = r(bar.querySelector('.rt-whole')); return a.left >= w.right - 1 && a.right <= r(bar).right + 1; }));
  }
  check(chips.every(Boolean), '눕힌 폰: 고른 날의 칸이 날짜 줄에 다 보임', chips);
  await M.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(500);
  const low = await M.evaluate(() => document.querySelector('.ov.open .sheet-b').getBoundingClientRect().height);
  check(land.side && land.list >= 180 && land.map[1] >= 380 && low >= 180, '눕힌 폰은 지도와 목록을 나란히 · 360×640 하루 보기에도 목록이 두 줄 이상', { land, low });
  await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(300);

  /* 지도가 막혔을 때 · 아무 데도 위치가 없을 때 */
  await closeAll();
  mode.block = true; M.offline = true;
  await tap(M, '#view [data-date="all"]');
  await M.waitForSelector('.ov.open .map-box.failed .map-st:not([hidden])', { timeout: 20000 });
  check((await view()).groups.length === 7, '지도 그림을 못 받으면 한 줄 안내 · 전체 목록은 그대로');
  mode.block = false; await sleep(200); M.offline = false;
  await closeAll();

  /* ── 구글 ── */
  await M.evaluate(() => { GM.failed = false; window.__GMAPS_TEST_KEY__ = 'test-key'; __gm.fetch.length = 0; });
  const old = Date.now() - 40 * 864e5;
  await M.evaluate((D, old) => { // 30일이 지난 구글 좌표 셋(둘은 같은 곳)
    const put = (id, d, t, n, pid) => createRow('일정', { id, 날짜: d, 시간: t, 제목: n, 분류: '기타', 장소: '', 메모: '', 위치: { lat: 10.2, lng: 123.6, placeId: pid, at: old }, 순서: orderFor(d, t) });
    put('al-g1', D[5], '09:00', '오래된 해변', 'gp-0'); put('al-g2', D[5], '11:00', '오래된 시장', 'gp-1'); put('al-g3', D[6], '09:00', '해변 다시', 'gp-0');
    GM.fresh.clear();
    window.__fetchNow = 0; window.__fetchMax = 0;
    const real = window.gmRefresh; window.gmRefresh = async p => { __fetchMax = Math.max(__fetchMax, ++__fetchNow); try { return await real(p); } finally { __fetchNow--; } };
  }, D, old);
  await M.waitForFunction(() => S.pending === 0);
  const nMaps = await M.evaluate(() => __gm.maps.length);
  await tap(M, '#view [data-date="all"]');
  await M.waitForFunction(() => { const m = topMap(); return m && m.kind === 'google' && m.markers.length === 15 && ['al-g1', 'al-g2', 'al-g3'].every(id => { const g = geoOf(rowsOf('일정').find(r => r.id === id)); return Date.now() - g.at < 60000; }) && S.pending === 0; }, { timeout: 15000 });
  await sleep(300);
  const g1 = await M.evaluate(() => {
    const m = topMap();
    return { f: __gm.fetch.map(x => x.id), max: __fetchMax, maps: __gm.maps.length, same: geoOf(rowsOf('일정').find(r => r.id === 'al-g1')).lat === geoOf(rowsOf('일정').find(r => r.id === 'al-g3')).lat, pins: m.markers.map(mk => `${mk.content.dataset.rtPin}:${mk.content.textContent.trim()}`), z: m.markers.map(mk => mk.zIndex),
      solid: m.lines.filter(l => !l.opts.icons).map(l => `${l.opts.strokeColor}/${l.opts.strokeWeight}/${l.opts.strokeOpacity}`), dash: m.lines.filter(l => l.opts.icons).map(l => ({ o: l.opts.strokeOpacity, i: l.opts.icons[0], n: l.path.length })), muted: cssVar('--muted'), on: m.lines.every(l => l.map === m.map) && m.map.lines.length === m.lines.length };
  });
  check(g1.f.join() === 'gp-0,gp-1' && g1.max === 1 && g1.same, '30일이 지난 구글 좌표는 한 곳씩 차례로 한 번씩, 같은 곳을 쓰는 일정은 같이 고침', g1);
  check(g1.maps === nMaps + 1 && g1.pins.includes('al-c1:6') && g1.pins.filter(p => p.startsWith('s:')).length === 1 && !(await view()).miss, '구글 지도에는 구글에서 고른 곳도 번호 핀으로', g1.pins);
  check(g1.solid.length === 5 && g1.solid.join('|') === [0, 1, 2, 3, 5].map(i => `${COLORS[i]}/3/1`).join('|') && g1.dash.length === 4 && g1.dash.every(d => d.o === 0 && d.n === 2 && d.i.repeat === '11px' && d.i.icon.strokeColor === g1.muted && d.i.icon.strokeOpacity === 1) && g1.on,
    '구글: 날마다 색이 다른 Polyline · 다음 날로 가는 점선은 투명한 선 + 되풀이 기호(공식 방식)', { solid: g1.solid, dash: g1.dash });
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await M.waitForFunction(() => topMap().map._pts);
  await M.screenshot({ path: h.join(h.SHOTS, 'route-all-google-390x844-light.png') });
  for (const d of [D[1], D[3], 'all']) { await toDay(d); await sleep(150); }
  check(await M.evaluate(n => __gm.maps.length === n && topMap().map.lines.length === topMap().lines.length && topMap().map.mks.size === topMap().markers.length, nMaps + 1), '하루 ↔ 전체로 옮겨도 구글 지도를 새로 불러오지 않음 · 예전 핀과 선이 남지 않음');
  await M.evaluate(() => { document.querySelector('.ov.open [data-rt-pin="al-e1"]').click(); });
  check(await M.evaluate(() => { const z = topMap().markers.map(mk => [mk.content.dataset.rtPin, mk.zIndex]); const at = id => z.find(x => x[0] === id)[1]; return at('al-e1') === 1000 && at('s:al-s1') > at('al-h2') && at('al-h2') > at('al-a1') && new Set(z.map(x => x[1])).size === z.length; }), '구글: 고른 핀이 맨 앞, 숙소는 번호 핀 위 (zIndex 를 모두 정함)');
  await closeAll();
  const slowGoogle = () => M.evaluate(() => { const real = window.gmLib; window.gmLib = async n => { await new Promise(r => setTimeout(r, 600)); return real(n); }; setTimeout(() => { window.gmLib = real; }, 500); });
  await slowGoogle();
  await M.evaluate(() => openRoute('all')); await sleep(250); await toDay(D[3]);
  await M.waitForFunction(() => { const m = topMap(); return m.kind === 'google' && m.markers.length === 2; }); await sleep(500);
  const gf = await M.evaluate(() => topMap().map.fitted);
  check(gf.south === 10.10 && gf.north === 10.12, '구글: 불러오는 중에 하루로 옮기면 그날에 맞춤 (늦은 두 번째 맞춤도 그날)', gf);
  await closeAll();
  await M.evaluate(() => { window.__GMAPS_TEST_KEY__ = ''; });

  /* 빈 상태 */
  const ids = await M.evaluate(() => rowsOf('일정').filter(geoOf).map(r => r.id));
  await M.evaluate(ids => { window.__was = Object.fromEntries(ids.map(id => [id, rowsOf('일정').find(r => r.id === id).위치])); S.data.일정 = S.data.일정.map(r => (ids.includes(r.id) ? { ...r, 위치: '' } : r)); window.__wasS = S.data.숙소; window.__wasT = S.data.투어; S.data.숙소 = S.data.숙소.map(r => (r.id === 'al-s1' ? { ...r, 위치: '' } : r)); S.data.투어 = S.data.투어.map(r => (r.id === 'al-t1' ? { ...r, 위치: '' } : r)); render(); }, ids); // 화면의 값만 (저장 안 함)
  const libN = await M.evaluate(() => performance.getEntriesByType('resource').length);
  await tap(M, '#view [data-date="all"]');
  await sheetReady(M, '.ov.open .rt-none');
  const v4 = await view();
  check(v4.empty === '지도에 놓은 장소가 아직 없어요1일차 장소 고르기' && !v4.map && !await M.evaluate(() => topMap().map) && v4.more[0] === '위치 없는 일정 2개, 숙소 1곳', '아무 데도 위치가 없으면 지도 대신 한 줄과 할 일 (지도도 불러오지 않음)', { v4, libN });
  await shotsAt(M, 'route-all-empty', 390, 844);
  await M.evaluate(() => { S.data.숙소 = __wasS; render(); liveViews.forEach(f => f()); });
  const v8 = await M.evaluate(() => { const dots = q => [...document.querySelectorAll(`.ov.open ${q}`)].map(e => (e.classList.contains('none') ? '-' : 'o')).join(''); return { tabs: dots('.rt-days .rt-dot'), groups: dots('.rt-dh .rt-dot'), label: document.querySelectorAll('.ov.open .rt-days [role="tab"]')[4].getAttribute('aria-label') }; });
  check(v8.tabs === 'ooo------' && v8.groups === v8.tabs && v8.label.endsWith('지도에 놓은 곳 없음'), '숙소만 지도에 있는 날도 색 점, 아무것도 없는 날은 날짜 줄과 목록 모두 빈 점', v8);
  await M.evaluate(() => { S.data.숙소 = S.data.숙소.map(r => (r.id === 'al-s1' ? { ...r, 위치: '' } : r)); render(); liveViews.forEach(f => f()); });
  await tap(M, '.ov.open .rt-none .btn');
  check((await view()).title.includes('1일차') && (await view()).picks === 3, '‘장소 고르기’ → 그날 보기의 ‘지도에서 고르기’');
  await closeAll();
  await M.evaluate(() => { S.data.일정 = S.data.일정.map(r => (__was[r.id] ? { ...r, 위치: __was[r.id] } : r)); S.data.숙소 = __wasS; S.data.투어 = __wasT; render(); });

  /* ── 카카오: 국내 여행, 장소 ID 13곳 ── */
  const KP = Array.from({ length: 13 }, (_, i) => ({ id: String(2001 + i), name: `곳${String(i + 1).padStart(2, '0')}`, road: '강원 테스트로 1', x: String(128.80 + (i % 5) * 0.03), y: String(37.70 + Math.floor(i / 3) * 0.02) }));
  mode.kakaoPlaces = KP;
  await M.evaluate(o => { window.__KAKAO_TEST_KEY__ = '0123456789abcdef0123456789abcdef'; window.__KAKAO_TEST_ORIGIN__ = o; }, mode.mapOrigin);
  await newTrip({ 이름: '국내 동선', kind: 'trip', 지역: '국내', 시작일: D[0], 종료일: D[4], 멤버: 'Mira', 인원: 1 });
  await addPlans(KP.map((p, i) => [`ak-${i + 1}`, D[Math.floor(i / 3)], `${String(9 + (i % 3) * 2).padStart(2, '0')}:00`, `${i + 1}번째`, { src: 'kakao', kakaoId: p.id, q: p.name }]).concat([['ak-g', D[0], '20:00', '구글 것', { lat: 37.75, lng: 128.88, placeId: 'gp-9', at: Date.now() }], ['ak-lost', D[1], '21:00', '없어진 곳', { src: 'kakao', kakaoId: '9999', q: '곳01' }]]));
  await goTab(M, 'plan');
  await M.waitForFunction(() => S.pending === 0 && document.querySelector('#view [data-date="all"]'));
  await M.evaluate(() => { window.__asks = []; const real = window.kkResolve; window.kkResolve = (mv, gs) => { __asks.push(gs.map(g => g.kakaoId)); return real(mv, gs); }; });
  const kframe = () => M.frames().filter(f => f.url().startsWith(`${mode.mapOrigin}/kakao.html`)).pop();
  const inK = async (fn, ...a) => { const f = kframe(); return f ? f.evaluate(fn, ...a) : null; };
  const waitK = async (fn, what) => { const t = Date.now(); for (;;) { try { if (await inK(fn)) return; } catch (e) { /* 불러오는 중 */ } if (Date.now() - t > 15000) throw new Error(`카카오 iframe 기다림 실패: ${what} ${await inK(() => JSON.stringify({ pins: document.querySelectorAll('[data-pin]').length, maps: (window.__kk ? window.__kk.maps : []).map(m => m.lines.map(l => l.path.length)) })).catch(e => String(e))}`); await sleep(100); } };
  await tap(M, '#view [data-date="all"]');
  await waitK(() => document.querySelectorAll('[data-pin]').length === 13 && window.__kk.maps[0].lines.length === 8, '전체 핀 13 · 선 8');
  await sleep(300);
  const k1 = await inK(() => ({ pins: [...document.querySelectorAll('[data-pin]')].sort((a, b) => +a.textContent - +b.textContent).map(e => `${e.dataset.pin}:${e.textContent.trim()}`).join(' '), sm: [...document.querySelectorAll('[data-pin]')].every(e => e.classList.contains('sm') && e.offsetWidth === 26), bg: [1, 4, 7].map(i => document.querySelector(`[data-pin="ak-${i}"]`).style.getPropertyValue('--pin')), lines: window.__kk.maps[0].lines.map(l => `${l.o.strokeColor}/${l.o.strokeStyle}/${l.o.strokeWeight}`), ks: window.__kk.ks.length, maps: window.__kk.maps.length }));
  /** 핀 가운데가 그 좌표의 자리에서 가장 많이 벗어난 px */
  const pinOff = () => inK(() => { const m = window.__kk.maps[0]; return Math.max(...[...m.ovs].map(o => { const [x, y] = m.xy(o.pos), r = o.o.content.getBoundingClientRect(); return Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y); })); });
  const off = [await pinOff()];
  await M.evaluate(() => document.querySelector('.ov.open [data-rt-go="ak-2"]').click()); await sleep(300); off.push(await pinOff());
  await M.evaluate(() => document.querySelector('.ov.open [data-rt-go="ak-2"]').click()); await sleep(300);
  check(off.every(x => x < 1.5), '카카오: 작은 핀도 고른 큰 핀도 가운데가 제자리(선의 꼭짓점)에', off);
  await toDay('all'); await sleep(200);
  const kc = await M.evaluate(ds => ({ c: ds.map(d => cssVar(dayColor(d))), muted: cssVar('--muted'), asks: __asks.map(a => a.length), saved: rowsOf('일정').map(r => r.위치).filter(g => g.src).every(g => Object.keys(g).sort().join() === 'kakaoId,q,src') }), D.slice(0, 5));
  const v5 = await view();
  check(k1.pins === KP.map((_, i) => `ak-${i + 1}:${i + 1}`).join(' ') && k1.sm && k1.bg.join() === kc.c.slice(0, 3).join(), '카카오 전체: 핀 번호가 이어지고 날마다 색 (앱이 보낸 색)', k1);
  check(k1.lines.filter(l => l.includes('/solid/3')).join('|') === kc.c.slice(0, 4).map(c => `${c}/solid/3`).join('|') && k1.lines.filter(l => l === `${kc.muted}/shortdash/2`).length === 4, '카카오: Polyline 여러 개(날마다 색) + strokeStyle shortdash 점선', k1.lines);
  check(kc.asks.join() === '10,4' && k1.ks === 14 && kc.saved, '장소 ID 는 10곳씩 차례로 다시 찾음 · 받은 이름과 좌표는 저장하지 않음', { asks: kc.asks, ks: k1.ks });
  check(v5.miss === '구글 지도에서 고른 1곳은 이 지도에 나오지 않아요. 카카오맵에서 1곳을 찾지 못했어요.' && v5.rows.includes('ak-g-') && v5.rows.includes('ak-lost-'), '카카오맵에 못 그린 곳: 이유와 함께 목록에 · 몇 곳인지 한 줄', v5);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'route-all-kakao', 390, 844);
  await waitK(() => document.querySelector('[data-pin="ak-4"]').style.getPropertyValue('--pin') === '#836E04', '라이트로 돌아온 색');
  ok('다크로 바뀌었다 돌아오면 카카오 핀 · 선 색을 다시 보냄');
  await toDay(D[1]);
  await waitK(() => document.querySelectorAll('[data-pin]').length === 3 && window.__kk.maps[0].lines.length === 1, '하루 핀 3');
  await toDay('all');
  await waitK(() => document.querySelectorAll('[data-pin]').length === 13, '다시 전체');
  check(await inK(() => window.__kk.maps.length === 1 && window.__kk.ks.length === 14), '하루로 옮겼다 돌아와도 같은 카카오맵 · 이미 받은 곳은 다시 묻지 않음');
  await kframe().click('[data-pin="ak-13"]');
  await M.waitForFunction(() => document.querySelector('.ov.open .rt-row[data-rt="ak-13"].on'));
  ok('카카오 핀 → 목록의 그 줄');
  // 예전 앱이 보내는 setLine · 틀린 색 · 틀린 모양
  await M.evaluate(() => topMap().kk.send('setLine', { coords: [{ lat: 37.7, lng: 128.8 }, { lat: 37.8, lng: 128.9 }] }));
  await waitK(() => window.__kk.maps[0].lines.length === 1, 'setLine');
  check(await inK(() => { const l = window.__kk.maps[0].lines[0]; return l.o.strokeColor === getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() && l.o.strokeStyle === 'solid'; }), '새 지도 페이지는 예전 앱의 setLine(선 하나, --accent)도 그대로 받음');
  await M.evaluate(() => topMap().kk.send('setLines', { list: [{ coords: [{ lat: 37.7, lng: 128.8 }, { lat: 37.8, lng: 128.9 }], color: 'url(https://x.test/a)' }, null, { coords: 'x' }, { coords: [{ lat: 999, lng: 1 }], color: '#fff' }] }));
  await sleep(300);
  check(await inK(() => window.__kk.maps[0].lines.length === 1 && window.__kk.maps[0].lines[0].o.strokeColor === getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()), '지도 페이지는 받은 색과 좌표의 모양을 확인 (틀리면 --accent · 버림)');
  await closeAll();
  // 새 앱 + 예전 지도 페이지 (잠깐 캐시에 남은 때)
  mode.oldMapSite = true;
  await tap(M, '#view [data-date="all"]');
  await waitK(() => document.querySelectorAll('[data-pin]').length === 13 && window.__kk.maps[0].lines.length === 1 && window.__kk.maps[0].lines[0].path.length === 13, '예전 지도 페이지');
  ok('예전 지도 페이지(setLines 를 모름)에서도 핀과 한 색 선이 그대로 나옴');
  await closeAll();
  mode.oldMapSite = false;
  // 장소 ID 를 차례로 받는 동안: 줄을 골랐거나 손으로 확대했으면 묶음이 와도 지도를 옮기지 않음
  mode.kkDelay = 500;
  const kst = () => inK(() => { const m = window.__kk.maps[0]; return { lat: m.c.getLat(), lng: m.c.getLng(), l: m.l, fits: window.__kk.fits }; });
  for (const how of ['줄을 고름', '손으로 확대']) {
    await tap(M, '#view [data-date="all"]');
    await waitK(() => document.querySelectorAll('[data-pin]').length === 9, '첫 묶음 (10곳 중 없어진 곳 하나)');
    if (how === '줄을 고름') await M.evaluate(() => document.querySelector('.ov.open [data-rt-go="ak-1"]').click());
    else await inK(() => { document.dispatchEvent(new WheelEvent('wheel')); window.__kk.maps[0].setLevel(3); });
    await sleep(100);
    const s0 = await kst();
    await waitK(() => document.querySelectorAll('[data-pin]').length === 13, '마지막 묶음');
    await sleep(200);
    const s1 = await kst();
    check(JSON.stringify(s0) === JSON.stringify(s1), `카카오 장소를 받는 동안 ${how}: 묶음이 와도 지도가 튀지 않음`, { s0, s1 });
    if (how === '손으로 확대') { await toDay('all'); await sleep(200); check((await kst()).fits === s1.fits + 1, '‘전체’를 누르면 모든 핀이 들어오게 다시 맞춤'); }
    await closeAll();
  }
  // 앞날에 지도를 손으로 움직인 뒤 장소 ID 만 있는 먼 날로: 핀은 나중에 오지만 그날 자리로 맞춤 (여행의 날짜 줄 · 간단 모임의 화살표)
  mode.kkDelay = 300;
  mode.kakaoPlaces = [['3001', '한강가', 127, 37.5], ['3002', '한강나', 127.02, 37.52], ['3003', '바다가', 129, 35.1], ['3004', '바다나', 129.02, 35.12]].map(([id, name, x, y]) => ({ id, name, road: '', x: String(x), y: String(y) }));
  const kinView = () => inK(() => [...document.querySelectorAll('[data-pin]')].map(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));
  const wasRows = await M.evaluate(D => {
    const P = (id, d, kid, q) => normRow('일정', { id, 여행: S.trip, 날짜: d, 시간: '', 제목: id, 분류: '기타', 장소: '', 메모: '', 위치: { src: 'kakao', kakaoId: kid, q }, 순서: 1 });
    window.__wasR = S.data.일정;
    S.data.일정 = S.data.일정.filter(r => r.여행 !== S.trip).concat([P('far-a', D[0], '3001', '한강가'), P('far-b', D[0], '3002', '한강나'), P('far-c', D[1], '3003', '바다가'), P('far-d', D[1], '3004', '바다나')]);
    return curTrip().kind;
  }, D);
  for (const kind of ['trip', 'meetup']) {
    await M.evaluate((k, d) => { curTrip().kind = k; render(); openRoute(d); }, kind, D[0]);
    await waitK(() => document.querySelectorAll('[data-pin]').length === 2 && document.querySelector('[data-pin="far-a"]'), '앞날 핀 2');
    await sleep(200);
    // 여행은 끌기, 간단 모임은 방금 휠로 확대 (지금과 다른 단계여야 가짜 지도가 zoom_start 를 부름)
    await inK(k => { const m = window.__kk.maps[0]; if (k === 'trip') m.fire('dragstart'); else { document.dispatchEvent(new WheelEvent('wheel')); m.setLevel(m.getLevel() + 2); } }, kind);
    if (kind === 'trip') await toDay(D[1]); else await tap(M, '.ov.open [data-rt-step="1"]');
    await waitK(() => document.querySelectorAll('[data-pin]').length === 2 && document.querySelector('[data-pin="far-c"]'), '먼 날 핀 2');
    await sleep(300);
    const fv = await kinView();
    check(fv.length === 2 && fv.every(Boolean), `지도를 손으로 움직인 뒤 장소 ID 만 있는 다른 날로 옮기면 그날 핀이 보임 (${kind})`, fv);
    await closeAll();
  }
  // 받는 동안 붐비는 줄을 눌러 그날로 다가간 뒤 빈 곳을 눌러 고른 것만 풀면: 마지막 묶음이 와도 지도는 그대로
  mode.kkDelay = 900;
  mode.kakaoPlaces = Array.from({ length: 12 }, (_, i) => ({ id: `41${i + 10}`, name: `촘촘${i}`, road: '', x: String(i ? 127 + i * 0.002 : 129), y: String(i ? 37.5 + i * 0.001 : 35.1) }));
  await M.evaluate((D, ps) => {
    curTrip().kind = 'trip';
    S.data.일정 = S.data.일정.filter(r => r.여행 !== S.trip).concat(ps.map((x, i) => normRow('일정', { id: `cr-${i}`, 여행: S.trip, 날짜: D[i ? 1 : 0], 시간: '', 제목: x.name, 분류: '기타', 장소: '', 메모: '', 위치: { src: 'kakao', kakaoId: x.id, q: x.name }, 순서: i })));
    render(); openRoute('all');
  }, D, mode.kakaoPlaces);
  await waitK(() => document.querySelectorAll('[data-pin]').length === 10, '첫 묶음 10');
  const c0 = await kst();
  await M.evaluate(() => document.querySelector('.ov.open [data-rt-go="cr-5"]').click()); await sleep(100);
  const c1 = await kst();
  await inK(() => window.__kk.maps[0].fire('click', { latLng: new kakao.maps.LatLng(37.5, 127) }));
  await M.waitForFunction(() => !document.querySelector('.ov.open .rt-row.on'));
  await waitK(() => document.querySelectorAll('[data-pin]').length === 12, '마지막 묶음 12'); await sleep(200);
  const c2 = await kst();
  check(c1.l < c0.l && JSON.stringify(c1) === JSON.stringify(c2), '받는 동안 그날로 다가간 뒤 고른 것만 풀어도, 늦게 온 핀 때문에 지도가 튀지 않음', { c0, c1, c2 });
  await closeAll();
  await M.evaluate(k => { curTrip().kind = k; S.data.일정 = __wasR; render(); }, wasRows);
  mode.kkDelay = 0; mode.kakaoPlaces = null;
  // 카카오: 겹친 핀 · 불러오는 중 옮기기 · 구글을 받는 중에 카카오 날로 (화면의 값만)
  await M.evaluate(D => {
    const P = (id, d, lat, lng) => normRow('일정', { id, 여행: S.trip, 날짜: d, 시간: '', 제목: id, 분류: '기타', 장소: '', 메모: '', 위치: { lat, lng }, 순서: 1 });
    S.data.일정 = S.data.일정.filter(r => r.여행 !== S.trip).concat([P('kr-a', D[0], 37.5, 127), P('kr-b', D[0], 37.5, 127), P('kr-c', D[1], 35.10, 129), P('kr-d', D[1], 35.12, 129.02), P('kr-e', D[2], 37.9, 128)]);
    render();
  }, D);
  mode.sdkDelay = 700;
  await M.evaluate(d => { openRoute(d); }, D[0]); await sleep(300); await toDay(D[1]);
  await waitK(() => document.querySelectorAll('[data-pin]').length === 2 && document.querySelector('[data-pin="kr-c"]'), '하루 핀 2');
  await sleep(500);
  const kin = await inK(() => [...document.querySelectorAll('[data-pin]')].map(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));
  check(kin.length === 2 && kin.every(Boolean), '카카오맵을 불러오는 중에 다른 날로 옮겨도 그날 핀이 보이는 자리로 열림', kin);
  mode.sdkDelay = 0;
  check(await inK(() => [...document.querySelectorAll('[data-pin]')].every(e => e.tagName === 'BUTTON')), '카카오 하루 보기의 핀은 버튼');
  await toDay('all');
  await waitK(() => document.querySelectorAll('[data-pin]').length === 5, '전체 5');
  await sleep(200);
  check(await inK(() => [...document.querySelectorAll('[data-pin]')].every(e => e.tagName === 'SPAN' && e.getAttribute('aria-hidden') === 'true') && document.querySelector('[data-pin="kr-b"]').classList.contains('pile') && !document.querySelector('[data-pin="kr-a"]').classList.contains('pile')), '카카오 전체 보기의 핀은 Tab 에서 빠지고, 겹친 맨 위 핀에 표시');
  const ktap = [];
  for (let i = 0; i < 3; i++) { const el = await kframe().$('[data-pin="kr-b"]'), bb = await el.boundingBox(); await M.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); await sleep(200); ktap.push(await M.evaluate(() => (document.querySelector('.ov.open .rt-row.on') || { dataset: {} }).dataset.rt)); }
  check(ktap.join() === 'kr-b,kr-a,kr-b', '카카오: 겹친 핀은 보이는 것 먼저, 다시 누르면 그 밑의 것', ktap);
  await closeAll();
  await M.evaluate(d => { window.__GMAPS_TEST_KEY__ = 'test-key'; GM.failed = false; S.data.일정 = S.data.일정.concat(normRow('일정', { id: 'kr-x', 여행: S.trip, 날짜: d, 시간: '', 제목: '해외', 분류: '기타', 장소: '', 메모: '', 위치: { lat: 10, lng: 123 }, 순서: 1 })); render(); }, D[3]);
  const gmN = await M.evaluate(() => __gm.maps.length);
  await slowGoogle();
  await M.evaluate(() => openRoute('all')); await sleep(250); await toDay(D[1]);
  await waitK(() => document.querySelectorAll('[data-pin]').length === 2, '카카오 날'); await sleep(900);
  const race = await M.evaluate(() => ({ kind: topMap().kind, gm: __gm.maps.length, cls: document.querySelector('.ov.open [data-map]').className, kids: [...document.querySelector('.ov.open .map-c').children].map(e => e.className) }));
  check(race.kind === 'kakao' && race.gm === gmN && !race.cls.includes('gm') && race.kids.join() === 'kk-f', '구글을 받는 중에 국내 날로 옮기면 구글 지도를 만들지 않음 (카카오맵 자리에 섞이지 않음)', race);
  await closeAll();
  await M.evaluate(() => { window.__GMAPS_TEST_KEY__ = ''; });
  await M.evaluate(() => { window.__KAKAO_TEST_KEY__ = ''; });

  /* ── 행사는 날짜로, 간단 모임은 지금처럼 화살표 ── */
  const now = [ymdOff(0), ymdOff(1)];
  await newTrip({ 이름: '동선 행사', kind: 'event', 시작일: now[0], 종료일: now[1], 멤버: 'Mira' });
  await addPlans([['ae-1', now[0], '10:00', '개막', G(9.9, 123.3, '회관')], ['ae-2', now[1], '10:00', '둘째 날', G(9.95, 123.35, '공원')]]);
  await goTab(M, 'plan');
  await M.waitForFunction(() => S.pending === 0 && document.querySelector('#view [data-date="all"]')); // 두 행이 다 저장된 뒤 (저장 중 스냅샷이 화면을 한 번 더 그림)
  await tap(M, '#view [data-date="all"]');
  await sheetReady(M, '.ov.open .rt-day');
  const v6 = await view(), mdOf = await M.evaluate(ds => ds.map(d => md(d, false)), now);
  check(v6.tabs.join('|') === `전체*|오늘|${mdOf[1]}` && v6.rows === 'ae-1:1 ae-2:2', '행사: 전체 동선이 있고 날짜 줄은 n일차 대신 날짜, 오늘은 ‘오늘’', v6);
  const nowIn = await M.evaluate(() => ({ a: document.querySelector('.ov.open .rt-days .today').getAttribute('aria-label'), dh: [...document.querySelectorAll('.ov.open .rt-dh')].map(b => !!b.querySelector('.rt-now')) }));
  check(nowIn.a.startsWith('오늘, ') && nowIn.dh.join() === 'true,false', '오늘 칸은 읽기 이름에도, 목록의 날 제목에도 ‘오늘’', nowIn);
  await newTrip({ 이름: '동선 모임', kind: 'meetup', 시작일: D[0], 멤버: 'Mira' });
  await addPlans([['am-1', D[0], '10:00', '첫 모임', G(9.9, 123.3, '식당')], ['am-2', D[1], '10:00', '둘째 모임', G(9.95, 123.35, '카페')]]);
  await goTab(M, 'plan');
  await tap(M, `#view [data-action="route"][data-date="${D[0]}"]`);
  await sheetReady(M, '.ov.open [data-rt-go="am-1"]');
  const v7 = await view();
  const mb = await M.evaluate(() => { const g = getComputedStyle(document.querySelector('.ov.open .rt-n')).backgroundColor, p = document.createElement('i'); p.style.background = 'var(--accent)'; document.body.append(p); const a = getComputedStyle(p).backgroundColor; p.remove(); return g === a; });
  check(!await M.$('#view [data-date="all"]') && v7.steps === 2 && !v7.tabs.length && mb, '간단 모임: 전체 동선 없음 · 이전/다음 날 화살표 · --accent 핀 그대로', v7);
  await tap(M, '.ov.open [data-rt-step="1"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-rt-go="am-2"]') && document.querySelector('.ov.open [data-rt-step="1"]').disabled);
  ok('간단 모임: 화살표로 다음 날');
  await M.setViewport({ width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(500);
  const mland = await M.evaluate(() => { const r = s => document.querySelector(`.ov.open ${s}`).getBoundingClientRect(), f = r('[data-rt-foot] .btn'), b = r('.sheet-b'); return { bottom: f.bottom, h: f.height, gap: r('.sheet-f').top - b.bottom, list: b.height }; });
  check(mland.bottom <= 390 && mland.bottom > 340 && mland.h >= 44 && Math.abs(mland.gap) < 2 && mland.list > 150, '눕힌 폰의 간단 모임(날짜 줄 없음): 길찾기 단추가 화면 맨 아래에 온전히', mland);
  await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(300);
  await closeAll();
}
