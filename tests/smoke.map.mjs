// 스모크 테스트: 일정 지도 — 장소 고르기(Photon) · 하루 경로(MapLibre + OpenFreeMap) · 구글 지도 길찾기 · 구글 지도(키가 있을 때, 가짜 google.maps) (tests/smoke.mjs 가 부름). 개발 중: SMOKE_ONLY=map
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
  await googleFlow(h, M, mode, { day, day2, gid, libReq });

  await M.close();
  await ctx.close();
}

/* ── 구글 지도 (GOOGLE_MAPS_KEY 가 있을 때): 페이지 안의 작은 가짜 google.maps ──
 * 진짜 maps.googleapis.com · maps.gstatic.com 에는 나가지 않는다(guard.mjs 가 막고 셈). 앱은 google.maps.importLibrary 가 이미 있으면 로더를 넣지 않음.
 * 가짜가 흉내 내는 것: importLibrary · Map(addListener · setCenter · setZoom · fitBounds · panTo · getBounds) · AdvancedMarkerElement(gmp-click · zIndex)
 *   · Polyline · Geocoder · AutocompleteSessionToken · AutocompleteSuggestion · Place.fetchFields. 좌표 리터럴에 모르는 칸이 있으면 진짜처럼 오류. */
function installFakeGoogle() {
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
      svg.innerHTML = this.lines.filter(l => l.map === this).map(l => `<polyline fill="none" stroke="${l.opts.strokeColor}" stroke-width="${l.opts.strokeWeight}" points="${l.path.map(p => this.xy(p).join(',')).join(' ')}"/>`).join('');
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
  await M.waitForFunction(() => { const m = topMap(); return m && m.kind === 'google' && document.querySelectorAll('.ov.open [data-rt-pin]').length === 4 && m.line; });
  const r1 = await M.evaluate(() => {
    const m = topMap(), fm = __gm.maps.at(-1);
    return {
      list: [...document.querySelectorAll('.ov.open [data-rt-go]')].map(b => b.dataset.rtGo),
      pins: m.markers.map(mk => mk.content.dataset.rtPin), pinNums: m.markers.map(mk => mk.content.textContent.trim()),
      titles: m.markers.map(mk => mk.title), click: m.markers.every(mk => mk.gmpClickable && mk.opts.anchorLeft === '-50%' && mk.opts.anchorTop === '-50%'),
      span: m.markers.every(mk => mk.content.tagName === 'SPAN'),
      path: m.line.path.map(p => `${p.lng},${p.lat}`), exp: m.coords.map(c => c.join(',')),
      color: m.line.opts.strokeColor, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      poi: fm.opts.clickableIcons, fitted: !!fm.fitted, maps: __gm.maps.length,
    };
  });
  check(r1.pins.join() === r1.list.join() && r1.pinNums.join() === '1,2,3,4' && r1.titles[0].startsWith('1번') && r1.click && r1.span,
    '구글 경로: 번호 핀(AdvancedMarkerElement, 가운데 기준 · 누를 수 있음 · 안쪽은 글자만) 순서 = 목록 순서', r1);
  check(r1.path.join('|') === r1.exp.join('|') && r1.path.length === 4 && r1.color === r1.accent && r1.poi === false && r1.fitted,
    '구글 경로: Polyline 이 같은 순서 · --accent 색 · 모든 핀이 보이게 맞춤(fitBounds) · 경로 지도는 장소 아이콘 누르기 끔', r1);
  await M.evaluate(() => document.querySelector('.ov.open [data-rt-pin="plan-mc"]').click());
  await M.waitForFunction(() => document.querySelector('.ov.open .rt-row[data-rt="plan-mc"]').classList.contains('on'));
  check(await M.evaluate(() => topMap().markers.find(mk => mk.content.dataset.rtPin === 'plan-mc').zIndex === 2 && document.querySelectorAll('.ov.open .rt-row.on').length === 1),
    '구글 핀을 누르면(gmp-click) 그 줄이 강조됨 · 핀이 위로(zIndex)');
  await tap(M, '.ov.open [data-rt-go="plan-mb"]');
  await M.waitForFunction(() => document.querySelector('.ov.open [data-rt-pin="plan-mb"]').classList.contains('on'));
  const pan = await M.evaluate(() => ({ p: __gm.maps.at(-1).panned, z: topMap().markers.map(mk => mk.zIndex) }));
  check(pan.p && pan.p.lat === 9.95 && pan.z.filter(z => z === 2).length === 1, '줄을 누르면 그 핀이 강조되고 지도가 그쪽으로(panTo)', pan);
  await M.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(M, 'gmap-route', 390, 844);
  await shotsAt(M, 'gmap-route', 360, 640);
  await noSideScroll(M, '구글 경로 창', false);
  await M.waitForFunction(() => topMap().kind === 'google' && document.querySelectorAll('.ov.open [data-rt-pin]').length === 4);
  const nMaps = await M.evaluate(() => __gm.maps.length);
  await tap(M, '.ov.open [data-rt-step="1"]');
  await M.waitForFunction(() => document.querySelectorAll('.ov.open [data-rt-pin]').length === 2);
  check(await M.evaluate(n => __gm.maps.length === n && topMap().map === __gm.maps.at(-1) && topMap().line.path.length === 2, nMaps), '다음 날로 넘겨도 같은 구글 지도를 다시 씀 (지도를 새로 불러오지 않음)');
  await tap(M, '.ov.open [data-rt-step="-1"]');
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
  const af = await M.evaluate(() => ({ kind: topMap().kind, st: document.querySelector('.ov.open .map-st').textContent, ml: !!document.querySelector('.ov.open .maplibregl-canvas, .ov.open .maplibregl-map'), gm: !!document.querySelector('.ov.open .map-box.gm'), rows: document.querySelectorAll('.ov.open [data-rt-go]').length, gdir: !!document.querySelector('.ov.open [data-gdir]') }));
  check(af.kind === 'none' && af.st === '지도를 불러오지 못했어요. 인터넷 연결을 확인해 주세요' && !af.ml && !af.gm && af.rows === 3 && af.gdir,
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
