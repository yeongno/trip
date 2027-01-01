/* 우리 모임 지도(카카오) — 앱(uri-trip-yeongno)이 iframe 으로 넣는 작은 페이지. 따로 된 Hosting 사이트(uri-trip-map)에서만 열림.
 * 왜 따로: 앱 페이지에는 사람들의 AI API 키가 있어서 바깥 회사 스크립트(카카오 지도 SDK)를 앱 출처에서 돌리지 않음.
 *   이 출처에는 AI 키 · Firebase · 로그인이 없고, 앱과는 postMessage 만 주고받음(양쪽 모두 출처 확인).
 *   받는 것은 지도에 필요한 것뿐: 좌표 · 번호 · 짧은 이름표 · 색 토큰 · 찾을 글자. 보내는 것: 지도 누름 · 핀 누름 · 찾기 결과 · 주소 · 오류.
 * 메시지 { ns: 'uritrip-map', v: 1, t: 종류, … }
 *   앱 → 지도: init(key, theme, view) · setMarkers(list[{id, lat, lng, n, label, pick, stay?, color?, small?, quiet?, click}]) · setLine(coords) · setLines(list[{coords, color, dash}]) · fitBounds(pts, auto?) · highlight(id) · pan(p) · view(p, zoom) · search(q, seq) · resolve(list[{id, q}], seq) · reverse(lat, lng, seq) · theme(theme)
 *     quiet = 손가락 · 마우스로만 누르는 핀(앱의 목록 줄이 같은 일을 함: Tab · 화면 읽기에서 뺌) · auto = 사람이 시킨 것이 아닌 맞춤(사람이 지도를 움직였으면 하지 않음)
 *     setLines = 날마다 다른 색의 선 여럿 + 다음 날로 가는 점선. setLine(한 색 선 하나)은 예전 앱을 위해 남겨 둠: 메시지는 더하기만 함(앱과 이 페이지가 따로 배포됨)
 *   지도 → 앱: loaded(lines: 1 = setLines 를 앎) · error(what, seq) · tap(lat, lng) · pin(id) · results(seq, list) · resolved(seq, list) · address(seq, 이름, 주소)
 *   찾기 결과 · 주소 · 다시 받은 좌표는 앱이 화면에만 씀(카카오 운영정책: 로컬 API 결과는 저장하지 않음, 장소 ID 와 사람이 적은 글만 저장).
 * 카카오 지도 Web API(https://apis.map.kakao.com/web/documentation/): sdk.js(autoload=false, libraries=services) → kakao.maps.load
 *   · Map · LatLng · CustomOverlay(번호 핀) · Polyline · LatLngBounds + setBounds · event 'click' · services.Places.keywordSearch · services.Geocoder.coord2Address */
(() => {
  'use strict';
  const NS = 'uritrip-map', V = 1;
  const APP = ['https://uri-trip-yeongno.web.app', 'https://uri-trip-yeongno.firebaseapp.com', 'capacitor://uri-trip-yeongno.web.app']; // 마지막은 아이폰 앱
  // 개발(에뮬레이터)에서는 이 페이지도 localhost 에서 열림 → 그때만 localhost 의 앱을 부모로 받음
  const DEV = ['localhost', '127.0.0.1'].includes(location.hostname);
  const okOrigin = o => APP.includes(o) || (DEV && /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(o));
  const SDK = 'https://dapi.kakao.com/v2/maps/sdk.js';
  const WAIT = 12000;
  const BED = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18.5V6M3 14.5h18v4M21 14.5v-2.5a3 3 0 0 0-3-3h-7.5v5.5"/><circle cx="7" cy="11.2" r="1.8"/></svg>'; // 숙소 핀 (번호 대신)
  const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

  let parentOrigin = '', sdk = null, map = null, K = null, lines = [], touched = false, hand = 0, fitPts = [], focus = '';
  let kakaoOk, kakaoNo;
  const ready = new Promise((res, rej) => { kakaoOk = res; kakaoNo = rej; }); // init 이 SDK 를 다 불러오면 (찾기 · 주소는 이것을 기다림)
  ready.catch(() => { });
  const pins = new Map(); // id → { ov(CustomOverlay), el, d }
  const send = (t, d = {}) => { if (parentOrigin) window.parent.postMessage({ ns: NS, v: V, t, ...d }, parentOrigin); };

  /* ── 받은 값 다듬기: 숫자 · 짧은 글자만 ── */
  const num = (x, lo, hi) => { const n = Number(x); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const pt = p => { if (!p || typeof p !== 'object') return null; const lat = num(p.lat, -90, 90), lng = num(p.lng, -180, 180); return lat == null || lng == null ? null : { lat, lng }; };
  const txt = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);
  const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i;
  const LL = p => new K.LatLng(p.lat, p.lng);
  /** 구글 · MapLibre 의 확대 단계(zoom) → 카카오 지도 level(1 = 가장 가까이 … 14). 대략 20 - zoom */
  const lvl = z => Math.max(1, Math.min(14, Math.round(20 - (Number(z) || 14))));

  function theme(t) {
    if (!t || typeof t !== 'object') return;
    const root = document.documentElement.style;
    ['accent', 'on-accent', 'ink', 'bg', 'surface', 'chip'].forEach(k => { const v = String(t[k] || '').trim(); if (COLOR.test(v)) root.setProperty(`--${k}`, v); });
    document.documentElement.dataset.dark = t.dark ? '1' : '';
    lines.forEach(l => { if (!l.color) l.ov.setOptions({ strokeColor: accent() }); }); // 색을 받은 선은 앱이 새 색으로 다시 보냄
  }
  const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#6840DF';

  /** 카카오 SDK 를 한 번만 (키는 앱이 init 으로 보냄. 도메인을 등록한 공개 키) */
  function loadSdk(key) {
    if (sdk) return sdk;
    sdk = new Promise((res, rej) => {
      if (!/^[A-Za-z0-9]{16,64}$/.test(key)) { rej(new Error('key')); return; }
      const t = setTimeout(() => rej(new Error('timeout')), WAIT);
      const done = () => {
        try { window.kakao.maps.load(() => { clearTimeout(t); res(window.kakao.maps); }); }
        catch (e) { clearTimeout(t); rej(e); }
      };
      const s = document.createElement('script');
      s.src = `${SDK}?appkey=${encodeURIComponent(key)}&autoload=false&libraries=services`;
      s.onload = done;
      s.onerror = () => { clearTimeout(t); rej(new Error('sdk')); };
      document.head.appendChild(s);
    });
    return sdk;
  }

  async function init(m) {
    theme(m.theme);
    try {
      K = await loadSdk(String(m.key || ''));
      kakaoOk(K);
      const v = m.view || {}, pts = (Array.isArray(v.pts) ? v.pts : []).map(pt).filter(Boolean).slice(0, 200);
      const c = pts[0] || pt(v.center) || { lat: 36.5, lng: 127.8 };
      map = new K.Map(document.getElementById('map'), { center: LL(c), level: pts[0] ? 4 : lvl(v.zoom ?? 7) });
      K.event.addListener(map, 'click', e => { if (e && e.latLng) send('tap', { lat: e.latLng.getLat(), lng: e.latLng.getLng() }); });
      K.event.addListener(map, 'dragstart', () => { touched = true; });
      K.event.addListener(map, 'zoom_start', () => { if (Date.now() - hand < 1000) touched = true; }); // 손으로 확대한 것만 (앱이 시킨 맞춤도 이 이벤트를 부름)
      ['pointerdown', 'pointermove', 'wheel'].forEach(t => document.addEventListener(t, e => { if (t !== 'pointermove' || e.buttons) hand = Date.now(); }, { capture: true, passive: true }));
      K.event.addListener(map, 'idle', piles);
      if (pts.length > 1) fit(pts);
      // 창이 다 올라온 뒤 크기가 바뀌면 다시 맞춤 (사람이 아직 움직이지 않았을 때만)
      window.addEventListener('resize', () => { if (!map) return; map.relayout(); if (!touched && fitPts.length) fit(fitPts); });
      send('loaded', { lines: 1 });
    } catch (e) {
      kakaoNo(e);
      send('error', { what: 'load' });
    }
  }

  function fit(list) {
    const pts = (Array.isArray(list) ? list : []).map(pt).filter(Boolean);
    fitPts = pts;
    if (!map || !pts.length) return;
    if (pts.length === 1) { map.setCenter(LL(pts[0])); if (map.getLevel() > 4) map.setLevel(4); return; }
    const b = new K.LatLngBounds();
    pts.forEach(p => b.extend(LL(p)));
    map.setBounds(b, 48, 48, 48, 48);
    if (map.getLevel() < 3) map.setLevel(3); // 너무 가까이 들어가지 않게
  }

  /** 핀 가운데의 화면 자리 (그린 순서, 뒤가 위). 화면 밖이라 그리지 않은 핀은 뺌 */
  const spots = () => [...pins].map(([k, x]) => { const r = x.el.getBoundingClientRect(); return { k, x, w: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; }).filter(s => s.w).sort((a, b) => a.x.i - b.x.i);
  /** 겹친 곳을 누름: 누른 자리에 보이는(맨 위) 핀. 이미 고른 핀을 다시 누르면 그 밑의 것으로 차례로. 동그라미 밖(넓힌 누르는 곳)이면 가장 가까운 핀. 키보드로 누르면 그 핀. 앱의 pinAt 과 같은 셈 */
  function hit(ev, id) {
    if (!ev.detail) return id;
    const ps = spots().filter(s => s.x.d.click).map(s => ({ k: s.k, r: s.x.d.small ? 13 : 15, d: Math.hypot(s.cx - ev.clientX, s.cy - ev.clientY) }));
    const under = ps.filter(p => p.d <= p.r).map(p => p.k).reverse(), on = ps.find(p => p.k === focus);
    if (on && on.d <= 18) { const ring = under.includes(focus) ? under : [focus, ...under]; return ring[(ring.indexOf(focus) + 1) % ring.length]; }
    if (under.length) return under[0];
    const near = ps.sort((a, b) => a.d - b.d)[0];
    return near && near.d <= 24 ? near.k : id;
  }
  /** 밑에 가려진 핀이 있는 맨 위 핀에 표시 */
  function piles() {
    const ps = spots().sort((a, b) => (a.k === focus) - (b.k === focus)), hid = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy) < 10;
    ps.forEach((a, i) => a.x.el.classList.toggle('pile', ps.some((b, j) => j < i && hid(a, b)) && !ps.some((b, j) => j > i && hid(a, b))));
  }
  /** 핀 목록을 통째로 (번호 · 고른 것). 같은 id 는 옮기기만 */
  function setMarkers(list) {
    if (!map) return;
    const want = new Map();
    (Array.isArray(list) ? list : []).slice(0, 200).forEach(d => {
      const p = pt(d); if (!p) return;
      const id = txt(d.id, 80); if (!id || want.has(id)) return;
      want.set(id, { ...p, id, n: d.n ? String(num(d.n, 1, 999) || '') : '', label: txt(d.label, 120), cls: d.pick ? 'pick' : d.stay ? 'stay' : '', small: !!d.small, quiet: !!d.quiet, i: want.size + 1 + (d.pick || d.stay ? 500 : 0), color: COLOR.test(String(d.color || '')) ? String(d.color) : '', click: !!d.click });
    });
    pins.forEach((x, id) => { if (!want.has(id)) { x.ov.setMap(null); pins.delete(id); } });
    want.forEach((d, id) => {
      let x = pins.get(id);
      if (x && x.d.quiet !== d.quiet) { x.ov.setMap(null); pins.delete(id); x = null; } // 하루 ↔ 전체: 버튼과 버튼이 아닌 것
      if (!x) {
        const key = d.click && !d.quiet, el = document.createElement(key ? 'button' : 'span');
        if (key) el.type = 'button';
        if (d.click) { el.addEventListener('click', ev => { ev.stopPropagation(); send('pin', { id: hit(ev, id) }); }); }
        if (!key) el.setAttribute('aria-hidden', 'true');
        const ov = new K.CustomOverlay({ position: LL(d), content: el, xAnchor: 0, yAnchor: 0, clickable: d.click, zIndex: 1 }); // 가운데 맞춤은 .mk 의 transform: 카카오는 붙이는 순간의 크기로 셈해서, 크기가 바뀌는 핀(작은 핀 · 고른 핀)이 어긋남
        ov.setMap(map);
        x = { ov, el, d };
        pins.set(id, x);
      } else x.ov.setPosition(LL(d));
      x.d = d; x.i = d.i;
      x.el.className = `mk ${d.cls}${d.small ? ' sm' : ''}`.replace(/ +/g, ' ').trim();
      if (d.color) x.el.style.setProperty('--pin', d.color); else x.el.style.removeProperty('--pin');
      x.el.dataset.pin = id;
      if (d.label) x.el.setAttribute(d.click && !d.quiet ? 'aria-label' : 'title', d.label);
      x.el.innerHTML = d.n ? `<span class="num">${d.n}</span>` : d.cls === 'stay' ? BED : PIN;
    });
    highlight(focus);
  }
  function highlight(id) {
    focus = txt(id, 80);
    pins.forEach((x, k) => { const on = !!focus && k === focus; x.el.classList.toggle('on', on); x.ov.setZIndex(on ? 1000 : x.i); }); // 번호는 앱이 보낸 순서대로, 숙소는 그 위, 고른 핀이 맨 위
    requestAnimationFrame(piles);
  }
  /** 선을 통째로 다시. list = [{ path(LatLng), color('' = --accent), dash }] · 점선은 strokeStyle 'shortdash' */
  function drawLines(list) {
    lines.forEach(l => l.ov.setMap(null));
    lines = list.filter(l => l.path.length > 1).map(l => ({ color: l.color, ov: new K.Polyline({ map, path: l.path, strokeWeight: l.dash ? 2 : 3, strokeColor: l.color || accent(), strokeOpacity: 1, strokeStyle: l.dash ? 'shortdash' : 'solid', zIndex: l.dash ? 1 : 2 }) }));
  }
  const pathOf = coords => (Array.isArray(coords) ? coords : []).slice(0, 200).map(pt).filter(Boolean).map(LL);
  function setLine(coords) { if (map) drawLines([{ path: pathOf(coords), color: '', dash: false }]); }
  function setLines(list) {
    if (!map) return;
    drawLines((Array.isArray(list) ? list : []).slice(0, 200).map(l => (l && typeof l === 'object' ? { path: pathOf(l.coords), color: COLOR.test(String(l.color || '')) ? String(l.color) : '', dash: !!l.dash } : { path: [] })));
  }

  /* ── 장소 찾기 · 주소 (카카오 로컬, 지도 SDK 의 services 라이브러리) ── */
  async function search(m) {
    const seq = num(m.seq, 0, 1e9), q = txt(m.q, 100).trim();
    try {
      const k = await ready;
      if (q.length < 2) { send('results', { seq, list: [] }); return; }
      const near = pt(m.near) || (map ? { lat: map.getCenter().getLat(), lng: map.getCenter().getLng() } : null);
      const opt = { size: 8, ...(near ? { location: new k.LatLng(near.lat, near.lng) } : {}) };
      new k.services.Places().keywordSearch(q, (data, status) => {
        if (status === k.services.Status.ZERO_RESULT) { send('results', { seq, list: [] }); return; }
        if (status !== k.services.Status.OK) { send('error', { what: 'search', seq }); return; }
        const list = (data || []).slice(0, 8).map(d => ({
          kakaoId: txt(d.id, 30), 이름: txt(d.place_name, 100), 주소: txt(d.road_address_name || d.address_name, 200), lat: num(d.y, -90, 90), lng: num(d.x, -180, 180),
        })).filter(d => d.lat != null && d.lng != null);
        send('results', { seq, list });
      }, opt);
    } catch (e) { send('error', { what: 'search', seq }); }
  }
  /** 저장된 장소 ID → 지금 좌표 · 이름 (앱은 ID 와 사람이 적은 찾을 말만 저장함 · 카카오 운영정책). 그 말로 다시 찾아 같은 ID 를 고름. 답은 화면에만 씀 */
  async function resolve(m) {
    const seq = num(m.seq, 0, 1e9);
    try {
      const k = await ready, places = new k.services.Places();
      const one = x => new Promise(res => {
        const id = /^\d{1,30}$/.test(String(x && x.id)) ? String(x.id) : '', q = txt(x && x.q, 100).trim();
        if (!id || q.length < 2) { res(null); return; }
        places.keywordSearch(q, (data, status) => {
          const d = status === k.services.Status.OK ? (data || []).find(y => String(y.id) === id) : null;
          res(d ? { id, 이름: txt(d.place_name, 100), lat: num(d.y, -90, 90), lng: num(d.x, -180, 180) } : null);
        }, { size: 15 });
      });
      const list = await Promise.all((Array.isArray(m.list) ? m.list : []).slice(0, 30).map(one));
      send('resolved', { seq, list: list.filter(x => x && x.lat != null && x.lng != null) });
    } catch (e) { send('error', { what: 'resolve', seq }); }
  }
  async function reverse(m) {
    const seq = num(m.seq, 0, 1e9), p = pt(m);
    try {
      const k = await ready;
      if (!p) return;
      // coord2Address(x = 경도, y = 위도, 콜백)
      new k.services.Geocoder().coord2Address(p.lng, p.lat, (res, status) => {
        if (status !== k.services.Status.OK || !res || !res[0]) { send('address', { seq, 이름: '', 주소: '' }); return; }
        const r = res[0], road = r.road_address, jibun = r.address;
        send('address', { seq, 이름: txt((road && road.building_name) || '', 100), 주소: txt((road && road.address_name) || (jibun && jibun.address_name) || '', 200) });
      });
    } catch (e) { send('address', { seq, 이름: '', 주소: '' }); }
  }

  const ON = {
    setMarkers: m => setMarkers(m.list),
    setLine: m => setLine(m.coords),
    setLines: m => setLines(m.list),
    fitBounds: m => { if (m.auto && touched) return; touched = false; hand = 0; fit(m.pts); }, // hand: 방금 만진 직후의 맞춤이 부르는 zoom_start 를 손으로 확대한 것으로 보지 않게
    highlight: m => highlight(m.id),
    pan: m => { const p = pt(m); if (map && p) map.panTo(LL(p)); },
    view: m => { const p = pt(m); if (!map || !p) return; fitPts = [p]; map.setCenter(LL(p)); const l = lvl(m.zoom); if (map.getLevel() > l) map.setLevel(l); },
    search, reverse, resolve,
    theme: m => theme(m.theme),
  };
  window.addEventListener('message', e => {
    if (e.source !== window.parent || !okOrigin(e.origin)) return; // 부모(앱) 창 · 아는 출처만
    const m = e.data;
    if (!m || typeof m !== 'object' || m.ns !== NS || m.v !== V || typeof m.t !== 'string') return;
    if (m.t === 'init') {
      if (parentOrigin && parentOrigin !== e.origin) return;
      parentOrigin = e.origin;
      if (!map) init(m);
      return;
    }
    if (e.origin !== parentOrigin || !Object.prototype.hasOwnProperty.call(ON, m.t)) return;
    ON[m.t](m);
  });
})();
