// 스모크 테스트: 숙소 지도 위치 · 숙소가 일정에 저절로 · 보류 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=plan2
// 에뮬레이터 두 계정: 피아(Pia, 주인) · 퀸(Quinn, 초대 링크로). 지도 서버는 smoke.map.mjs 의 가짜 응답만(Photon · OpenFreeMap · 가짜 google.maps · 가짜 카카오 SDK)
//   숙소 폼 ‘지도에서 고르기’: Photon {lat, lng, 이름, 주소} · 구글 {lat, lng, placeId, at} · 카카오 {src, kakaoId, q} 로 저장 + 예약 카드 ‘지도에서 보기’ 주소
//   → 일정 화면의 숙소 줄(체크인 날 맨 끝 · 사이의 밤 맨 끝 · 체크아웃 날 맨 앞, 손잡이 없음, 누르면 숙소 폼) → 숙소 줄이 있어도 끌어 옮기기(한 행만 저장)
//   → 하루 경로의 처음 · 끝 숙소(침대 핀 · 선이 지남 · 길찾기 출발 · 도착) → 보류(날짜 없이 만들기 · 보류 묶음 · 날마다 · 경로 · 홈 · .ics · 다음 일정에서 빠짐 · 순서)
//   → ‘일정에 넣기’(그날 시간순 자리 · 되돌리기) → 두 번째 계정 화면 → 가로 스크롤 · 화면 캡처. AI 요약은 tests/ai.smoke.mjs 8g
import { fakeMapServers, installFakeGoogle, findMapSite } from './smoke.map.mjs';

export async function plan2Flow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, helpText, signedIn, hasToast, goTab, closeSheets, onHub, openCard,
    shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, SHOTS, join } = h;
  const until = async (fn, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites));
  const mode = { block: false, log: [], kkMain: [], kkFrame: [], sdk: [], kakaoFail: false, mapOrigin: await findMapSite(BASE) };

  /* ══════════ 준비: 피아가 4일 여행 · 일정 넷, 퀸은 초대 링크로 ══════════ */
  const [ctxO, ctxY] = await Promise.all([1, 2].map(() => browser.createBrowserContext()));
  const O = await open(ctxO, `${BASE}?emu&as=pia`, 'O');
  await fakeMapServers(O, mode);
  await signedIn(O);
  await onHub(O);
  const d0 = ymdOff(40), d1 = ymdOff(41), d2 = ymdOff(42), d3 = ymdOff(43);
  const gid = await mkGroup(O, { 이름: '숙소 여행', kind: 'trip', 시작일: d0, 종료일: d3, 멤버: 'Pia, Quinn', 인원: 2 });
  await O.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(O, gid);
  const G = { a: { lat: 9.90, lng: 123.30, 이름: '가 해변', 주소: '' }, c: { lat: 9.95, lng: 123.35, 이름: '나 마을', 주소: '' }, d: { lat: 10.0, lng: 123.40, 이름: '다 폭포', 주소: '' } };
  await O.evaluate((d0, d1, d2, G) => {
    const mk = (id, 날짜, 시간, 제목, 위치) => createRow('일정', { id, 날짜, 시간, 제목, 분류: '기타', 장소: '', 메모: '', 위치: 위치 || '', 순서: orderFor(날짜, 시간) });
    mk('p2-z', d0, '16:00', '도착', null);
    mk('p2-a', d1, '10:00', '수영', G.a); mk('p2-b', d1, '', '산책', null); mk('p2-c', d1, '14:00', '마을', G.c);
    mk('p2-d', d2, '11:00', '폭포', G.d);
  }, d0, d1, d2, G);
  await settled(O);
  const invite = await O.evaluate(id => inviteURL(groupById(id)), gid);
  const Y = await open(ctxY, `${invite}&emu&as=quinn`, 'Y');
  await signedIn(Y);
  await Y.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  const canon = o => JSON.stringify(Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => a.localeCompare(b))));
  const saved = async (id, test, what) => until(async () => { const r = await restGet(`groups/${gid}/rows/${id}`); const f = r.status === 200 ? fields(r.doc) : null; return f && test(f) ? f : null; }, what);

  /* ══════════ 1. 숙소 폼: 지도에서 고르기 (Photon) → {lat, lng, 이름, 주소} · 숙소 이름은 그대로 ══════════ */
  await O.evaluate((d0, d2) => openForm('숙소', null, { 체크인: d0, 체크아웃: d2 }), d0, d2);
  await sheetReady(O, '.ov.open form [data-geo-pick]');
  check(await O.evaluate(() => { const n = document.querySelector('.ov.open input[name="주소"]').closest('.field').nextElementSibling; return !!n && n.matches('[data-geo]') && !!n.querySelector('[data-geo-pick]'); }), '숙소 폼: 주소 바로 아래 지도 위치 칸(일정과 같은 ‘지도에서 고르기’)');
  await O.type('.ov.open input[name="숙소명"]', '바다 리조트');
  await tap(O, '.ov.open [data-geo-pick]');
  await sheetReady(O, '.ov.open input[name="pp-q"]');
  await O.waitForSelector('.ov.open .pp-res:not([hidden]) .pp-r');
  check(await O.$eval('.ov.open input[name="pp-q"]', el => el.value) === '바다 리조트', '고르기 창은 숙소 이름으로 찾아 둠');
  await tap(O, '.ov.open .pp-r[data-i="0"]');
  await O.waitForFunction(() => !document.querySelector('.ov.open [data-pp-ok]').disabled);
  await shotsAt(O, 'plan2-stay-picker', 390, 844);
  await shotsAt(O, 'plan2-stay-picker', 360, 640);
  await tap(O, '.ov.open [data-pp-ok]');
  await O.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  check(await O.$eval('.ov.open input[name="숙소명"]', el => el.value) === '바다 리조트', '이미 적은 숙소 이름은 고른 곳 이름으로 바꾸지 않음');
  await O.evaluate(() => document.querySelector('.ov.open .geo-v').scrollIntoView({ block: 'center' }));
  await shotsAt(O, 'plan2-stay-form', 390, 844);
  await shotsAt(O, 'plan2-stay-form', 360, 640);
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction(() => S.pending === 0 && rowsOf('숙소').some(r => r.숙소명 === '바다 리조트'));
  const sA = await O.evaluate(() => rowsOf('숙소').find(r => r.숙소명 === '바다 리조트').id);
  const fA = await saved(sA, f => f.위치 && f.위치.lat, '숙소 A 위치');
  check(canon(fA.위치) === canon({ lat: 9.94, lng: 123.39, 이름: '바다 리조트 테스트 해변', 주소: '테스트시, 테스트국' }) && fA.tab === '숙소',
    '숙소 문서에 위치 {lat, lng, 이름, 주소} (OpenStreetMap 찾기 · 에뮬레이터에서 직접)', fA.위치);

  /* ══════════ 2. 구글(키가 있을 때, 가짜 google.maps) → {lat, lng, placeId, at} 만 ══════════ */
  await O.evaluate(installFakeGoogle);
  await O.evaluate((d2, d3) => openForm('숙소', null, { 체크인: d2, 체크아웃: d3 }), d2, d3);
  await sheetReady(O, '.ov.open form [data-geo-pick]');
  await O.type('.ov.open input[name="숙소명"]', '산 호텔');
  await tap(O, '.ov.open [data-geo-pick]');
  await sheetReady(O, '.ov.open input[name="pp-q"]');
  await O.waitForFunction(() => { const m = topMap(); return m && m.kind === 'google' && document.querySelector('.ov.open .pp-r'); });
  await tap(O, '.ov.open .pp-r[data-i="0"]');
  await O.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('산 호텔 구글 해변') && !document.querySelector('.ov.open [data-pp-ok]').disabled);
  await tap(O, '.ov.open [data-pp-ok]');
  await O.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction(() => S.pending === 0 && rowsOf('숙소').some(r => r.숙소명 === '산 호텔'));
  const sB = await O.evaluate(() => rowsOf('숙소').find(r => r.숙소명 === '산 호텔').id);
  const fB = await saved(sB, f => f.위치 && f.위치.placeId, '숙소 B 위치');
  check(Object.keys(fB.위치).sort().join() === 'at,lat,lng,placeId' && fB.위치.placeId === 'gp-0' && fB.위치.lat === 9.93 && fB.위치.at > 0,
    '구글에서 고른 숙소 = {lat, lng, placeId, at} 만 (이름 · 주소는 저장하지 않음 · 약관)', fB.위치);
  await O.evaluate(() => { window.__GMAPS_TEST_KEY__ = ''; });

  /* ══════════ 3. 카카오(국내, 가짜 SDK · 지도 사이트 iframe) → {src, kakaoId, q} 만 ══════════ */
  await O.evaluate(o => { window.__KAKAO_TEST_KEY__ = '0123456789abcdef0123456789abcdef'; window.__KAKAO_TEST_ORIGIN__ = o; }, mode.mapOrigin);
  await O.evaluate(() => openForm('숙소', null, { 체크인: '', 체크아웃: '' }));
  await sheetReady(O, '.ov.open form [data-geo-pick]');
  await O.type('.ov.open input[name="숙소명"]', '궁 한옥');
  await tap(O, '.ov.open [data-geo-pick]');
  await sheetReady(O, '.ov.open [data-pp-side="국내"]');
  await tap(O, '.ov.open [data-pp-side="국내"]');
  await O.waitForFunction(() => { const r = document.querySelector('.ov.open .pp-r[data-i="0"]'); return topMap() && topMap().kind === 'kakao' && r && r.textContent.includes('궁 한옥 테스트 궁'); }, { timeout: 20000 });
  await tap(O, '.ov.open .pp-r[data-i="0"]');
  await O.waitForFunction(() => document.querySelector('.ov.open [data-pp-sel]').textContent.includes('궁 한옥 테스트 궁') && !document.querySelector('.ov.open [data-pp-ok]').disabled);
  await tap(O, '.ov.open [data-pp-ok]');
  await O.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open .geo-v'));
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction(() => S.pending === 0 && rowsOf('숙소').some(r => r.숙소명 === '궁 한옥'));
  const sC = await O.evaluate(() => rowsOf('숙소').find(r => r.숙소명 === '궁 한옥').id);
  const fC = await saved(sC, f => f.위치 && f.위치.kakaoId, '숙소 C 위치');
  check(canon(fC.위치) === canon({ src: 'kakao', kakaoId: '1001', q: '궁 한옥' }), '카카오에서 고른 숙소 = {src, kakaoId, q} 만 (카카오 운영정책)', fC.위치);
  await O.evaluate(() => { window.__KAKAO_TEST_KEY__ = ''; saveLS(`mapside:${S.trip}`, ''); });

  /* ── 예약 카드: 핀 아이콘 줄 + ‘지도에서 보기’ (출처마다 공식 주소 모양) ── */
  await goTab(O, 'book');
  await O.waitForSelector(`#view [data-key="bk-${sC}"] [data-stay-map]`);
  const links = await O.evaluate((a, b, c) => Object.fromEntries([a, b, c].map(id => { const w = document.querySelector(`#view [data-key="bk-${id}"]`); const l = w.querySelector('[data-stay-map]'); return [id, { href: l && l.getAttribute('href'), rel: l && l.rel, t: l && l.target, pin: !!w.querySelector('.bk.row use[href="#i-pin"]') }]; })), sA, sB, sC);
  check(links[sA].href === 'https://www.google.com/maps/search/?api=1&query=9.94%2C123.39' && links[sB].href === 'https://www.google.com/maps/search/?api=1&query=9.93%2C123.36&query_place_id=gp-0'
    && links[sC].href === 'https://map.kakao.com/link/map/1001' && Object.values(links).every(l => l.pin && l.t === '_blank' && l.rel.includes('noopener') && l.rel.includes('noreferrer')),
    '예약 카드: 핀 줄 + ‘지도에서 보기’ = 좌표(구글 지도 찾기) · 구글은 query_place_id · 카카오는 /link/map/장소ID, 새 창 noopener', links);
  await noSideScroll(O, '예약(숙소 지도 링크)', false);

  /* ══════════ 4. 일정 화면: 숙소 줄 (저장하지 않음 · 손잡이 없음 · 누르면 숙소 폼) ══════════ */
  await goTab(O, 'plan');
  const dayList = (p, d) => p.evaluate(d => [...document.querySelectorAll(`#view .tl-list[data-day="${d}"] > *`)].map(el => (el.matches('.tl-s') ? `${el.dataset.stayK}:${el.dataset.stay}` : el.dataset.pid)).join(' '), d);
  await O.waitForSelector(`#view .tl-list[data-day="${d3}"] .tl-s`);
  const lists = Object.fromEntries(await Promise.all([d0, d1, d2, d3].map(async d => [d, await dayList(O, d)])));
  check(lists[d0] === `p2-z 체크인:${sA}` && lists[d1] === `p2-a p2-b p2-c 숙소:${sA}` && lists[d2] === `체크아웃:${sA} p2-d 체크인:${sB}` && lists[d3] === `체크아웃:${sB}`,
    '체크인 날 맨 끝 ‘체크인’ · 사이의 밤 맨 끝 ‘숙소’ · 체크아웃 날 맨 앞 ‘체크아웃’ (날짜 없는 숙소는 없음)', lists);
  const look = await O.evaluate(() => [...document.querySelectorAll('#view .tl-s')].map(s => ({ grip: !!s.querySelector('.tl-grip'), bed: !!s.querySelector('use[href="#i-bed"]'), k: s.querySelector('.stay-k').textContent, act: s.querySelector('.tl').dataset.action, sheet: s.querySelector('.tl').dataset.sheet, h: s.querySelector('.tl').getBoundingClientRect().height })));
  check(look.length === 5 && look.every(x => !x.grip && x.bed && x.act === 'edit' && x.sheet === '숙소' && x.h >= 44), '숙소 줄: 침대 아이콘 · 체크인/숙소/체크아웃 표시 · 손잡이 없음 · 누르는 곳 44px 이상', look);
  check(await O.evaluate(() => rowsOf('일정').length) === 5 && (await restList(`groups/${gid}/rows`)).filter(d => fields(d).tab === '일정').length === 5, '숙소 줄은 일정 행으로 저장되지 않음 (일정 5개 그대로, 에뮬레이터에서도)');
  await tap(O, `#view .tl-list[data-day="${d2}"] .tl-s[data-stay="${sB}"] .tl`);
  await sheetReady(O, '.ov.open input[name="숙소명"]');
  check(await O.$eval('.ov.open input[name="숙소명"]', el => el.value) === '산 호텔', '숙소 줄을 누르면 그 숙소의 폼');
  await closeSheets(O);
  await goTab(Y, 'plan');
  await Y.waitForFunction((d, s) => !!document.querySelector(`#view .tl-list[data-day="${d}"] .tl-s[data-stay="${s}"]`), { timeout: 20000 }, d2, sB);
  check(await dayList(Y, d2) === lists[d2], '두 번째 계정(퀸)에게도 같은 숙소 줄 (새로고침 없이)');

  /* ══════════ 5. 숙소 줄이 있어도 끌어 옮기기: 산책(시간 미정)을 맨 위로 → 숙소 줄은 그대로 끝, 저장은 한 행 ══════════ */
  const L1 = `#view .tl-list[data-day="${d1}"]`;
  const place = (p, L) => p.evaluate(sel => { const l = document.querySelector(sel); window.scrollTo(0, window.scrollY + l.getBoundingClientRect().top - 200); }, L).then(() => sleep(120));
  const pt = (p, L, id, part) => p.evaluate((sel, id, part) => {
    const w = document.querySelector(`${sel} > .tl-w[data-pid="${id}"]`); const r = (part === 'grip' ? w.querySelector('.tl-grip') : w).getBoundingClientRect();
    return part === 'grip' ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : { x: r.x + r.width / 2, y: r.y + 3 };
  }, L, id, part);
  async function drag(p, L, id, to) {
    await place(p, L);
    const a = await pt(p, L, id, 'grip'), b = await pt(p, L, to, 'top');
    await p.mouse.move(a.x, a.y); await p.mouse.down();
    for (let i = 1; i <= 8; i++) { await p.mouse.move(a.x, a.y + ((b.y - a.y) * i) / 8); await sleep(16); }
    await sleep(80); await p.mouse.up(); await sleep(120);
  }
  const before = await O.evaluate(() => Object.fromEntries(rowsOf('일정').map(r => [r.id, r.순서])));
  await drag(O, L1, 'p2-b', 'p2-a');
  await O.waitForFunction((L, s) => [...document.querySelectorAll(`${L} > *`)].map(el => el.dataset.pid || `s:${el.dataset.stay}`).join(' ') === `p2-b p2-a p2-c s:${s}`, {}, L1, sA);
  await settled(O);
  const after = await O.evaluate(() => Object.fromEntries(rowsOf('일정').map(r => [r.id, r.순서])));
  const moved = Object.keys(after).filter(k => after[k] !== before[k]);
  check(moved.join() === 'p2-b' && after['p2-b'] < after['p2-a'], '숙소 줄이 있어도 끌기: 산책이 맨 위로 · 숙소 줄은 그날 맨 끝 그대로 · 바뀐 순서는 옮긴 한 행만', { moved, after });
  await Y.waitForFunction(L => [...document.querySelectorAll(`${L} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'p2-b p2-a p2-c', { timeout: 20000 }, L1);
  ok('퀸 화면에도 같은 순서');
  await hasToast(O, '순서를 바꿨어요');

  /* ══════════ 6. 하루 경로: 처음 · 끝 숙소 (침대 핀 · 선 · 길찾기) ══════════ */
  await place(O, L1);
  await tap(O, `#view [data-action="route"][data-date="${d1}"]`);
  await sheetReady(O, '.ov.open [data-rt-list] .rt-row');
  await O.waitForFunction(() => { const m = topMap(); return m && m.map && m.map.loaded() && topMap().markers.length === 3; }, { timeout: 15000 });
  const r1 = await O.evaluate(() => ({
    rows: [...document.querySelectorAll('.ov.open .rt-row')].map(li => li.dataset.rt).join(' '),
    pins: topMap().markers.map(mk => mk.getElement().dataset.rtPin).join(' '),
    nums: topMap().markers.map(mk => mk.getElement().textContent.trim()).join(','),
    bed: topMap().markers[0].getElement().classList.contains('stay') && !!topMap().markers[0].getElement().querySelector('use[href="#i-bed"]'),
    coords: topMap().coords.map(c => c.join(',')).join('|'),
    dir: (document.querySelector('.ov.open [data-gdir]') || {}).href || '',
    first: document.querySelector('.ov.open .rt-row').textContent.replace(/\s+/g, ' ').trim(),
  }));
  check(r1.rows === `s:${sA} p2-b p2-a p2-c s:${sA}` && r1.pins === `s:${sA} p2-a p2-c` && r1.nums === ',1,2' && r1.bed,
    '사이의 밤인 날: 처음 · 끝 줄이 숙소 · 지도에는 침대 핀 하나(번호 없음, 같은 숙소라 하나) + 일정 번호 핀 1 · 2', r1);
  check(r1.coords === ['123.39,9.94', '123.3,9.9', '123.35,9.95', '123.39,9.94'].join('|'), '선은 숙소 → 1 → 2 → 숙소 (침대 핀을 지남)', r1.coords);
  check(r1.dir === `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent('9.94,123.39')}&destination=${encodeURIComponent('9.94,123.39')}&waypoints=${encodeURIComponent('9.9,123.3|9.95,123.35')}`,
    '구글 길찾기: 출발 · 도착 = 숙소, 경유 = 그날 일정', r1.dir);
  await tap(O, `.ov.open [data-rt-go="s:${sA}"]`);
  check(await O.evaluate(s => document.querySelector(`.ov.open [data-rt-pin="s:${s}"]`).classList.contains('on') && [...document.querySelectorAll(`.ov.open .rt-row[data-rt="s:${s}"]`)].every(li => li.classList.contains('on')), sA), '숙소 줄을 누르면 침대 핀이 강조됨');
  await O.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(O, 'plan2-route', 390, 844);
  await shotsAt(O, 'plan2-route', 360, 640);
  await tap(O, `.ov.open .rt-days [data-rt-day="${d2}"]`);
  await O.waitForFunction(s => document.querySelector('.ov.open .rt-row') && document.querySelector('.ov.open .rt-row').dataset.rt === `s:${s}` && topMap().markers.length === 2, {}, sA);
  const r2 = await O.evaluate(() => ({
    rows: [...document.querySelectorAll('.ov.open .rt-row')].map(li => `${li.dataset.rt}${li.classList.contains('none') ? '(none)' : ''}`).join(' '),
    last: [...document.querySelectorAll('.ov.open .rt-row')].pop().textContent.replace(/\s+/g, ' ').trim(),
    pins: topMap().markers.map(mk => mk.getElement().dataset.rtPin).join(' '),
    dir: (document.querySelector('.ov.open [data-gdir]') || {}).href || '',
  }));
  check(r2.rows === `s:${sA} p2-d s:${sB}(none)` && r2.last.includes('체크인') && r2.last.includes('구글 지도에서 고른 곳') && r2.pins === `s:${sA} p2-d`,
    '체크아웃 → 체크인 날: 처음 = 체크아웃 숙소, 끝 = 새 숙소 · 구글에서 고른 숙소는 이 지도(MapLibre)에 그리지 않고 줄에 안내', r2);
  check(r2.dir === `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent('9.94,123.39')}&destination=${encodeURIComponent('9.93,123.36')}&waypoints=${encodeURIComponent('10,123.4')}`,
    '길찾기(구글 지도 앱): 출발 = 나온 숙소, 도착 = 들어갈 숙소', r2.dir);
  await closeSheets(O);

  /* ══════════ 7. 보류: 날짜 없이 만들기 → 보류 묶음 · 날마다 · 경로 · 홈 · .ics · 다음 일정에서 빠짐 ══════════ */
  await O.evaluate(d => openForm('일정', null, { 날짜: d }), d1);
  await sheetReady(O, '.ov.open [data-sw="보류"]');
  check(await O.evaluate(() => { const m = document.querySelector('.ov.open [data-opt-if]'); return m && !m.hidden && document.querySelector('.ov.open [data-sw="보류"]').getAttribute('aria-checked') === 'false'; }), '일정 폼: 보류 스위치(꺼짐) · 날짜는 필수');
  await tap(O, '.ov.open [data-sw="보류"]');
  check(await O.evaluate(() => document.querySelector('.ov.open [data-sw="보류"]').getAttribute('aria-checked') === 'true' && document.querySelector('.ov.open [data-opt-if]').hidden && document.querySelector('.ov.open input[name="보류"]').value === '예'), '보류를 켜면 날짜의 ‘필수’ 표시가 사라짐');
  await O.$eval('.ov.open input[name="날짜"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await O.type('.ov.open input[name="제목"]', '야시장');
  await O.type('.ov.open input[name="장소"]', '야시장');
  await shotsAt(O, 'plan2-held-form', 390, 844);
  await tap(O, '.ov.open [data-save]');
  await hasToast(O, '보류에 담았어요');
  await O.waitForFunction(() => S.pending === 0 && rowsOf('일정').some(r => r.제목 === '야시장'));
  const h1 = await O.evaluate(() => rowsOf('일정').find(r => r.제목 === '야시장').id);
  const fh1 = await saved(h1, f => f.보류 === '예', '보류 저장');
  check(fh1.보류 === '예' && fh1.날짜 === '', '날짜 없이 보류로 저장 (보류 = 예, 날짜 = 빈 글자)', { 보류: fh1.보류, 날짜: fh1.날짜 });
  // 날짜 · 시간 · 위치가 있는 보류 (빠지는지 보려고)
  await O.evaluate((d0, G) => createRow('일정', { id: 'p2-h2', 날짜: d0, 시간: '09:00', 제목: '아침 시장', 분류: '기타', 장소: '', 메모: '', 위치: G.d, 보류: '예', 순서: orderFor(d0, '09:00', null, true) }), d0, G);
  await settled(O);
  await O.waitForSelector('#view #day-held .tl-list[data-day="held"] .tl-w[data-pid="p2-h2"]');
  const heldV = await O.evaluate(ids => ({
    held: [...document.querySelectorAll('#view .tl-list[data-day="held"] > .tl-w')].map(w => w.dataset.pid).join(' '),
    cnt: document.querySelector('#view .held-h .cnt').textContent.trim(),
    grips: document.querySelectorAll('#view .tl-list[data-day="held"] .tl-grip').length,
    ins: document.querySelectorAll('#view .tl-list[data-day="held"] [data-action="unhold"]').length,
    inDays: [...document.querySelectorAll('#view .tl-list:not([data-day="held"]) .tl-w')].some(w => ids.includes(w.dataset.pid)),
    last: [...document.querySelectorAll('#view section')].pop().id,
  }), [h1, 'p2-h2']);
  check(heldV.held === `${h1} p2-h2` && heldV.cnt === '2' && heldV.grips === 2 && heldV.ins === 2 && !heldV.inDays && heldV.last === 'day-held',
    '보류 묶음: 일정 화면 맨 아래 · 수 2 · 줄마다 손잡이 · ‘일정에 넣기’ · 날마다의 목록에는 없음 (날짜가 있는 보류도)', heldV);
  const ex = await O.evaluate((d0, gid) => ({
    route: routeDays(), routeBtn: !!document.querySelector(`#view [data-action="route"][data-date="${d0}"]`),
    ics: groupEvents(curTrip()).map(e => e.title), next: computeNext(curTrip().여행), rsvp: (rsvpTarget(curTrip(), true) || {}).key || '',
  }), d0, gid);
  check(!ex.route.includes(d0) && !ex.routeBtn && !ex.ics.includes('아침 시장') && !ex.ics.includes('야시장') && ex.next && ex.next.title === '도착' && ex.rsvp !== 'p2-h2',
    '보류는 경로(지도로 보기) · .ics · 다음 일정 · 참석 대상에서 빠짐', ex);
  await goTab(O, 'home');
  await O.waitForSelector('#view [data-key="h-plan"] .tl');
  const home = await O.evaluate(() => [...document.querySelectorAll('#view [data-key="h-plan"] .tl-list > *')].map(el => el.matches('.tl-s') ? `${el.dataset.stayK}` : el.dataset.id).join(' '));
  check(home === 'p2-z 체크인', '홈 다가오는 일정: 보류(같은 날 09:00)는 빠짐 · 오늘 밤 숙소 한 줄(체크인)만 맨 끝', home);
  await goTab(O, 'plan');
  // 보류끼리 순서: 아침 시장을 야시장 위로
  const LH = '#view .tl-list[data-day="held"]';
  await O.waitForSelector(`${LH} .tl-grip`);
  await drag(O, LH, 'p2-h2', h1);
  await O.waitForFunction((L, h1) => [...document.querySelectorAll(`${L} > .tl-w`)].map(w => w.dataset.pid).join(' ') === `p2-h2 ${h1}`, {}, LH, h1);
  await settled(O);
  check(await O.evaluate(() => { const h = heldRows(); return h[0].id === 'p2-h2' && num(h[0].순서) < num(h[1].순서); }), '보류끼리도 손잡이로 순서를 바꿈 (같은 movePlan)');
  await Y.waitForFunction((L, h1) => [...document.querySelectorAll(`${L} > .tl-w`)].map(w => w.dataset.pid).join(' ') === `p2-h2 ${h1}`, { timeout: 20000 }, LH, h1);
  ok('퀸 화면에도 보류 묶음 · 같은 순서');
  await O.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await O.evaluate(() => document.querySelector('#day-held').scrollIntoView({ block: 'center' }));
  await shotsAt(O, 'plan2-held', 390, 844);
  await shotsAt(O, 'plan2-held', 360, 640);
  // 접고 펴기
  await tap(O, '#view .held-h');
  await O.waitForFunction(() => document.querySelector('#view .held-h').getAttribute('aria-expanded') === 'false' && !document.querySelector('#view #held-list'));
  await tap(O, '#view .held-jump');
  await O.waitForFunction(() => document.querySelector('#view .held-h').getAttribute('aria-expanded') === 'true' && !!document.querySelector('#view #held-list'));
  await O.waitForSelector('.held-jump[aria-current="location"]');
  ok('보류 묶음 접기, 날짜 줄에서 보류로 바로 이동하며 펼치기');
  for (const width of [320, 360, 390, 430]) {
    await O.setViewport({ width, height: 740, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await sleep(120);
    const layout = await O.evaluate(id => {
      const item = document.querySelector(`.held-w[data-pid="${id}"]`);
      const actions = [...item.querySelectorAll('.tl-maps > *')].map(x => x.getBoundingClientRect());
      const add = document.querySelector('#fab').getBoundingClientRect(), jump = document.querySelector('.held-jump').getBoundingClientRect();
      return { sizes: actions.map(r => [r.top, r.height]), art: item.querySelector('.plan-stamp').offsetWidth,
        clear: add.left >= jump.right && add.bottom <= jump.bottom && document.documentElement.scrollWidth <= innerWidth };
    }, h1);
    check(layout.art >= 48 && layout.clear && layout.sizes.length === 3 && layout.sizes.every(([y, h]) => y === layout.sizes[0][0] && h >= 44),
      `${width}px: 보류 그림과 날짜 줄의 추가 버튼, 지도·사진과 후기·일정에 넣기 한 줄`, layout);
  }

  /* ══════════ 8. ‘일정에 넣기’ → 그날 시간순 자리 · 되돌리기 ══════════ */
  await tap(O, `#view [data-action="unhold"][data-id="${h1}"]`);
  await sheetReady(O, `.ov.open form[data-form="unhold"] .opt.dopt[data-v="${d1}"]`);
  await tap(O, `.ov.open .opt.dopt[data-v="${d1}"]`);
  await O.$eval('.ov.open input[name="시간"]', el => { el.value = '12:00'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await shotsAt(O, 'plan2-unhold', 390, 844);
  await shotsAt(O, 'plan2-unhold', 360, 640);
  await tap(O, '.ov.open [data-ok]');
  const dm = (() => { const [, m, d] = d1.split('-').map(Number); return `${m}월 ${d}일에 넣었어요`; })();
  await hasToast(O, dm);
  await O.waitForFunction((L, h1) => [...document.querySelectorAll(`${L} > .tl-w`)].map(w => w.dataset.pid).join(' ') === `p2-b p2-a ${h1} p2-c`, {}, L1, h1);
  const fu = await saved(h1, f => f.보류 === '' && f.날짜 === d1, '일정에 넣기 저장');
  check(fu.시간 === '12:00' && !(await O.$(`${LH} .tl-w[data-pid="${h1}"]`)), '‘일정에 넣기’: 보류가 풀리고 그날 10:00 과 14:00 사이(시간순 자리) · 보류 묶음에서 빠짐', { 날짜: fu.날짜, 시간: fu.시간, 보류: fu.보류 });
  await Y.waitForFunction((L, h1) => [...document.querySelectorAll(`${L} > .tl-w`)].map(w => w.dataset.pid).join(' ') === `p2-b p2-a ${h1} p2-c`, { timeout: 20000 }, L1, h1);
  ok('퀸 화면에도 바로 그날에');
  await O.evaluate(() => { const b = [...document.querySelectorAll('#toasts .toast button')].pop(); b.click(); });
  await O.waitForFunction((LH, h1) => !!document.querySelector(`${LH} .tl-w[data-pid="${h1}"]`), {}, LH, h1);
  await saved(h1, f => f.보류 === '예' && f.날짜 === '', '되돌리기 저장');
  ok('‘되돌리기’ → 다시 보류 (날짜도 비움, 에뮬레이터에서도)');
  await Y.waitForFunction((LH, h1) => !!document.querySelector(`${LH} .tl-w[data-pid="${h1}"]`), { timeout: 20000 }, LH, h1);
  // 두 주가 넘는 여행의 날짜 칸은 한 줄, 고른 날이 보임
  const line = await O.evaluate(async id => {
    const g = curTrip(), end = g.종료일; g.종료일 = addDays(g.시작일, 29); openUnhold(id); await new Promise(r => setTimeout(r, 450));
    const f = document.querySelector('.ov.open form'), box = f.querySelector('.opts.line'), i = f.querySelector('input[name="날짜"]'); i.value = g.종료일; i.dispatchEvent(new Event('input', { bubbles: true }));
    const on = box.querySelector('[aria-pressed="true"]').getBoundingClientRect(), r = { n: box.children.length, h: box.offsetHeight, seen: on.left >= 0 && on.right <= innerWidth };
    g.종료일 = end; closeOverlay(); return r;
  }, h1);
  check(line.n === 30 && line.h < 60 && line.seen, '30일 여행: 날짜 칸이 한 줄이고 날짜를 바꾸면 고른 날이 보임', line);
  await sleep(400);
  // 폼에서 보류를 끄고 날짜를 넣어도 옮겨짐
  await O.evaluate(id => openForm('일정', id), h1);
  await sheetReady(O, '.ov.open [data-sw="보류"]');
  await tap(O, '.ov.open [data-sw="보류"]');
  await tap(O, '.ov.open [data-save]');
  check(await O.evaluate(() => !!document.querySelector('.ov.open .field.invalid input[name="날짜"]')), '보류를 끄고 날짜가 없으면 ‘날짜를 입력해 주세요’');
  await tap(O, `.ov.open .opt.dopt[data-v="${d3}"]`);
  await tap(O, '.ov.open [data-save]');
  await O.waitForFunction((d3, h1) => [...document.querySelectorAll(`#view .tl-list[data-day="${d3}"] > *`)].map(el => el.dataset.pid || el.dataset.stayK).join(' ') === `체크아웃 ${h1}`, {}, d3, h1);
  ok('폼에서 보류를 끄고 날짜를 고르면 그날로 (체크아웃 줄 뒤)');

  // AI 요약(보류는 따로 한 줄 · 숙소 줄은 일정에 넣지 않음)은 ai.js 안쪽 함수라 tests/ai.smoke.mjs 의 8g 에서 (가짜 제공사로 실제 요청의 system 을 봄)

  /* ══════════ 10. 가로 스크롤 · 화면 캡처 (숙소 줄이 있는 날) ══════════ */
  await noSideScroll(O, '일정(숙소 줄 · 보류)');
  await O.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await O.evaluate(d => document.querySelector(`#day-${d}`).scrollIntoView({ block: 'start' }), d1);
  await O.evaluate(() => window.scrollBy(0, -120));
  await shotsAt(O, 'plan2-day-stays', 390, 844);
  await shotsAt(O, 'plan2-day-stays', 360, 640);
  check(mode.kkMain.length === 0 && mode.kkFrame.length > 0, '카카오 SDK 는 지도 사이트 iframe 에서만 (앱 페이지는 받지 않음)', mode.kkMain);
  await O.close(); await Y.close();
  await ctxO.close(); await ctxY.close();
}
