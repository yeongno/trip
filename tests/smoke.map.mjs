// 스모크 테스트: 일정 지도 — 장소 고르기(Photon) · 하루 경로(MapLibre + OpenFreeMap) · 구글 지도 길찾기 (tests/smoke.mjs 가 부름). 개발 중: SMOKE_ONLY=map
// 바깥 지도 서버에는 나가지 않는다: 이 페이지의 요청을 가로채서 작은 가짜 응답(빈 지도 스타일 · 가짜 장소 결과)을 주고,
// 가짜로 끝낸 요청은 guard.mjs 의 mapServed 에 표시 → 그 밖에 지도 서버로 간 요청이 하나라도 있으면 전체가 실패(realHits).
//   첫 화면은 MapLibre 를 받지 않음 → 일정 폼 ‘지도에서 고르기’(찾기 · 450ms 쉬고 한 번 · 2글자 이상) → 고르기 → 저장(Firestore 에 위치)
//   → 하루 경로(번호 핀 순서 = 목록 순서 · 선 좌표 순서) → 핀 ↔ 줄 강조 → 구글 길찾기 주소 → 위치 없는 일정에 고르기 + 되돌리기
//   → 지도 서버가 막힌 때(한 줄 안내 · 목록과 저장은 그대로) → 화면 캡처(390 · 360, 라이트/다크)
import { MAP_BACKEND, mapServed, mapSeen } from './guard.mjs';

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
async function fakeMapServers(page, mode) {
  await page.setRequestInterception(true);
  page.on('request', r => {
    const u = r.url();
    if (!MAP_BACKEND.test(u)) { r.continue(); return; }
    mapServed.add(r);
    mode.log.push(u);
    if (mode.block) { r.abort('internetdisconnected'); return; }
    const url = new URL(u);
    const json = body => r.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (url.hostname === 'tiles.openfreemap.org' && url.pathname.startsWith('/styles/')) return json(STYLE(url.pathname.endsWith('/dark')));
    if (url.hostname === 'photon.komoot.io' && url.pathname === '/api/') return json({ type: 'FeatureCollection', features: FAKE.map(p => feature(p, url.searchParams.get('q'))) });
    if (url.hostname === 'photon.komoot.io' && url.pathname === '/reverse') return json({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [+url.searchParams.get('lon'), +url.searchParams.get('lat')] }, properties: { name: '테스트 길 1', city: '테스트시', country: '테스트국' } }] });
    r.respond({ status: 404, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: 'not in fixture' });
  });
}

export async function mapFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, text, signedIn, hasToast, goTab, onHub, openCard, shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep } = h;
  const mode = { block: false, log: [] };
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
  await tap(M, '.ov.open [data-rt-step="1"]');
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 1 && document.querySelector('.ov.open [data-rt-go="plan-me"]'));
  const one = await M.$eval('.ov.open [data-gdir]', a => a.getAttribute('href'));
  check(one === 'https://www.google.com/maps/dir/?api=1&destination=10.3%2C123.9', '다음 날로 넘기기 · 한 곳뿐이면 도착지만(출발은 지금 위치)', one);
  await tap(M, '.ov.open [data-rt-step="-1"]');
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
  const failT = await text(M, '.ov.open .map-st');
  check(failT === '지도를 불러오지 못했어요. 인터넷 연결을 확인해 주세요' && await M.evaluate(() => document.querySelectorAll('.ov.open [data-rt-go]').length === 4 && !!document.querySelector('.ov.open [data-gdir]')),
    '지도 그림을 못 받으면: 한 줄 안내 · 목록과 길찾기 버튼은 그대로', failT);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'map-fail', 390, 844);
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
  await M.close();
  await ctx.close();
}
