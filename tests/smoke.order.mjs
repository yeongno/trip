// 스모크 테스트: 일정 순서 바꾸기 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=order
// 에뮬레이터 두 계정: 오리(Ori, 주인) · 유나(Yuna, 초대 링크로)
//   손잡이 끌기(마우스 · 손가락) → 시간 미정 일정을 시간 있는 일정 사이로(한 행만 저장) → 되돌리기 → 같은 시간끼리 자리 바꾸기
//   → 시간 순서를 어기는 자리(알림 · 그대로 · 쓰기 없음) → 끄는 중에 온 다른 사람의 쓰기(끌기가 끊기지 않음)
//   → 손잡이 메뉴(위로 · 아래로) → 키보드(스페이스 · 화살표 · Esc) → 자리가 없을 때 그날 다시 매기기 → 두 번째 계정 화면 · 하루 경로 핀 · 홈 순서
//   → 360 · 390 · 430 가로 스크롤 없음 → 화면 캡처(390 · 360, 라이트/다크: 손잡이 · 끄는 중 · 놓을 수 없는 자리 알림)
import { fakeMapServers } from './smoke.map.mjs';

export async function orderFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, helpText, signedIn, hasToast, goTab, closeSheets, onHub, openCard,
    shotsAt, noSideScroll, restList, fields, ymdOff, mkGroup, sleep, SHOTS, join } = h;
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
  const mode = { block: false, log: [], kkMain: [], kkFrame: [], sdk: [], kakaoFail: false, mapOrigin: '' };

  /* ══════════ 준비: 오리가 여행을 만들고 유나가 초대 링크로 · 하루에 일정 여섯 ══════════ */
  const [ctxO, ctxY] = await Promise.all([1, 2].map(() => browser.createBrowserContext()));
  const O = await open(ctxO, `${BASE}?emu&as=ori`, 'O');
  await fakeMapServers(O, mode);
  await signedIn(O);
  await onHub(O);
  const day = ymdOff(30);
  const gid = await mkGroup(O, { 이름: '순서 여행', kind: 'trip', 시작일: day, 종료일: ymdOff(31), 멤버: 'Ori, Yuna', 인원: 2 });
  await O.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(O, gid);
  const G = { a: { lat: 9.90, lng: 123.30, 이름: '가 해변', 주소: '' }, c: { lat: 9.95, lng: 123.35, 이름: '나 마을', 주소: '' }, u1: { lat: 10.0, lng: 123.40, 이름: '다 폭포', 주소: '' }, d: { lat: 10.05, lng: 123.45, 이름: '라 시장', 주소: '' } };
  await O.evaluate((day, G) => {
    const mk = (id, 시간, 제목, 위치) => createRow('일정', { id, 날짜: day, 시간, 제목, 분류: '기타', 장소: '', 메모: '', 위치: 위치 || '', 순서: orderFor(day, 시간) });
    mk('ord-a', '09:00', '아침', G.a); mk('ord-b', '11:00', '박물관', null); mk('ord-c', '11:00', '카페', G.c);
    mk('ord-u1', '', '산책', G.u1); mk('ord-d', '13:00', '점심', G.d); mk('ord-u2', '', '기념품', null);
  }, day, G);
  await settled(O);
  const invite = await O.evaluate(id => inviteURL(groupById(id)), gid);
  const Y = await open(ctxY, `${invite}&emu&as=yuna`, 'Y');
  await signedIn(Y);
  await Y.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await goTab(O, 'plan');
  await goTab(Y, 'plan');
  const L = `#view .tl-list[data-day="${day}"]`;
  const order = p => p.evaluate(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid.replace('ord-', '')).join(' '), L);
  const dataOrder = p => p.evaluate(d => rowsOf('일정').filter(r => r.날짜 === d).sort(planSort).map(r => r.id.replace('ord-', '')).join(' '), day);
  await O.waitForSelector(`${L} > .tl-w:nth-child(6) .tl-grip`);
  check(await order(O) === 'a b c u1 d u2' && await dataOrder(O) === 'a b c u1 d u2', '준비: 시간순 + 시간 미정은 만든 순서대로 (아침 · 박물관 · 카페 · 산책 · 점심 · 기념품)', await order(O));
  const grips = await O.evaluate(sel => [...document.querySelectorAll(`${sel} .tl-grip`)].map(g => { const r = g.getBoundingClientRect(); return { w: r.width, h: r.height, label: g.getAttribute('aria-label'), desc: g.getAttribute('aria-describedby') }; }), L);
  check(grips.length === 6 && grips.every(g => g.w >= 44 && g.h >= 44 && g.label.endsWith('순서 바꾸기') && g.desc === 'dnd-help'), '그날 일정 줄마다 손잡이(44px, ‘… 순서 바꾸기’, 쓰는 법 안내)', grips);
  check(await O.evaluate(() => [...document.querySelectorAll('#view .tl-list')].every(l => l.children.length > 1 || !l.querySelector('.tl-grip'))), '일정이 하나뿐인 날에는 손잡이가 없음');

  /* ── 쓰기 세기: 에뮬레이터에서 rows 문서의 updateTime ── */
  const snap = async () => Object.fromEntries((await restList(`groups/${gid}/rows`)).map(d => [d.name.split('/').pop(), { t: d.updateTime, f: fields(d) }]));
  const changed = (a, b) => Object.keys(b).filter(k => !a[k] || a[k].t !== b[k].t);
  /** 그 행의 순서가 v 가 될 때까지 (에뮬레이터에서 직접) */
  const savedOrder = (id, v) => until(async () => { const s = await snap(); return s[id] && s[id].f.순서 === v ? s : null; }, `${id} 순서 ${v}`);

  /* ── 끌기 도우미: 손잡이 가운데를 눌러 to 줄의 위쪽(또는 아래쪽) 끝으로 ── */
  const place = p => p.evaluate(sel => { const l = document.querySelector(sel); window.scrollTo(0, window.scrollY + l.getBoundingClientRect().top - 200); }, L).then(() => sleep(120));
  const pt = (p, id, part = 'grip') => p.evaluate((sel, id, part) => {
    const w = document.querySelector(`${sel} > .tl-w[data-pid="${id}"]`); const r = (part === 'grip' ? w.querySelector('.tl-grip') : w).getBoundingClientRect();
    return part === 'grip' ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : part === 'top' ? { x: r.x + r.width / 2, y: r.y + 3 } : { x: r.x + r.width / 2, y: r.bottom - 3 };
  }, L, `ord-${id}`, part);
  /** 마우스로 들어서 옮기기 (놓지 않음) */
  async function lift(p, id, to, part = 'top') {
    await place(p);
    // 작은 화면에서는 아래쪽 손잡이가 탭바 밑에 있음: 보일 만큼만 올림
    await p.evaluate((sel, id) => { const r = document.querySelector(`${sel} > .tl-w[data-pid="${id}"] .tl-grip`).getBoundingClientRect(), over = r.y + r.height / 2 - (document.querySelector('#tabbar').getBoundingClientRect().top - 60); if (over > 0) window.scrollBy(0, over); }, L, `ord-${id}`);
    await sleep(80);
    // 앞의 끌기가 남긴 알림이 아래쪽 손잡이를 덮고 있으면 사라질 때까지
    await p.waitForFunction((sel, id) => { const r = document.querySelector(`${sel} > .tl-w[data-pid="${id}"] .tl-grip`).getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!(e && e.closest('.tl-grip')); }, {}, L, `ord-${id}`);
    const a = await pt(p, id), b = await pt(p, to, part);
    await p.mouse.move(a.x, a.y);
    await p.mouse.down();
    for (let i = 1; i <= 8; i++) { await p.mouse.move(a.x, a.y + ((b.y - a.y) * i) / 8); await sleep(16); }
    await sleep(80);
  }
  async function mouseDrag(p, id, to, part = 'top') { await lift(p, id, to, part); await p.mouse.up(); await sleep(80); }

  /* ══════════ 1. 시간 미정 일정(기념품)을 시간 있는 일정 사이로 (마우스) → 한 행만 저장 ══════════ */
  const s0 = await snap();
  await mouseDrag(O, 'u2', 'b');
  check(await order(O) === 'a u2 b c u1 d', '마우스로 끌기: 시간 미정 일정을 아침과 박물관 사이로 (놓자마자 화면에)', await order(O));
  await hasToast(O, '순서를 바꿨어요');
  await settled(O);
  const s1 = await savedOrder('ord-u2', 1.5);
  check(changed(s0, s1).join() === 'ord-u2' && s1['ord-u2'].f.수정자 === await O.evaluate(() => myUid()), '저장은 옮긴 행 하나만 (순서 = 앞뒤 사이 1.5, 고친 사람도), 다른 행은 그대로 (에뮬레이터에서 직접)', changed(s0, s1));
  await Y.waitForFunction(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'ord-a ord-u2 ord-b ord-c ord-u1 ord-d', { timeout: 20000 }, L);
  ok('두 번째 계정(유나) 화면에도 새로고침 없이 같은 순서');

  /* ══════════ 2. 되돌리기 ══════════ */
  await O.evaluate(() => { const b = [...document.querySelectorAll('#toasts .toast button')].pop(); b.click(); });
  await O.waitForFunction(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'ord-a ord-b ord-c ord-u1 ord-d ord-u2', {}, L);
  await savedOrder('ord-u2', 6);
  ok('‘되돌리기’ → 원래 순서 (저장된 순서도 6으로)');

  /* ══════════ 3. 같은 일을 손가락으로 (터치) ══════════ */
  await place(O);
  {
    const a = await pt(O, 'u2'), b = await pt(O, 'b', 'top');
    await O.touchscreen.touchStart(a.x, a.y);
    for (let i = 1; i <= 8; i++) { await O.touchscreen.touchMove(a.x, a.y + ((b.y - a.y) * i) / 8); await sleep(16); }
    await sleep(80);
    check(await O.evaluate(() => DND.on && DND.mode === 'ptr' && document.querySelector('.tl-w.lift') && !document.querySelector('#dnd-line').hidden), '손가락으로 손잡이를 끌면 줄이 들리고 놓을 자리에 선');
    await O.touchscreen.touchEnd();
  }
  await O.waitForFunction(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'ord-a ord-u2 ord-b ord-c ord-u1 ord-d', {}, L);
  await settled(O);
  await savedOrder('ord-u2', 1.5);
  check(await O.evaluate(() => overlays.length === 0), '손가락 끌기로 옮김 · 놓은 뒤 손잡이 메뉴가 열리지 않음');

  /* ══════════ 4. 같은 시간(11:00)끼리 자리 바꾸기: 카페를 박물관 위로 ══════════ */
  const s3 = await snap();
  await mouseDrag(O, 'c', 'b');
  check(await order(O) === 'a u2 c b u1 d', '같은 시간 일정끼리 자리 바꾸기 (카페 ↔ 박물관)', await order(O));
  await settled(O);
  const s4 = await savedOrder('ord-c', 1.75);
  check(changed(s3, s4).join() === 'ord-c', '같은 시간 바꾸기도 한 행만 저장 (1.5와 2 사이 1.75)', changed(s3, s4));

  /* ══════════ 5. 시간 순서를 어기는 자리: 점심(13:00)을 맨 위로 → 놓지 않음 ══════════ */
  await lift(O, 'd', 'a');
  check(await O.evaluate(() => document.querySelector('#dnd-line').classList.contains('bad')), '끄는 중: 놓을 수 없는 자리는 점선(흐린 선)');
  await O.mouse.up();
  await hasToast(O, '시간 순서와 맞지 않아요. 시간을 바꾸려면 일정을 고쳐 주세요.');
  await sleep(400);
  const s5 = await snap();
  check(await order(O) === 'a u2 c b u1 d' && changed(s4, s5).length === 0 && await O.evaluate(() => S.pending === 0 && !DND.on && !document.querySelector('.tl-w.lift') && !document.querySelector('[style*="translate"]')),
    '시간 순서를 어기면: 알림 한 줄, 줄은 제자리로, 쓰기 없음', { o: await order(O), ch: changed(s4, s5) });
  // Esc 로 끌기 취소
  await lift(O, 'u1', 'a');
  await O.keyboard.press('Escape');
  await sleep(300);
  await O.mouse.up();
  await sleep(300);
  await sleep(400); // 손을 뗀 뒤 click 이 늦게 와도 메뉴가 열리지 않는지
  check(await order(O) === 'a u2 c b u1 d' && await O.evaluate(() => !DND.on && overlays.length === 0), '끄는 중 Esc: 옮기지 않음 · 손을 떼도 메뉴가 열리지 않음', { o: await order(O), ov: await O.evaluate(() => overlays.length) });

  /* ══════════ 6. 끄는 중에 온 다른 사람의 쓰기 ══════════ */
  await lift(O, 'u1', 'c');
  const live0 = await O.evaluate(() => ({ w: DND.w, n: document.querySelectorAll('#view .tl-w').length }));
  await Y.evaluate(() => updateRow('일정', 'ord-d', { 메모: 'SNAP 메모' }));
  await O.waitForFunction(() => (S.data.일정.find(r => r.id === 'ord-d') || {}).메모 === 'SNAP 메모' && DND.stale, { timeout: 20000 });
  const mid = await O.evaluate(() => ({ on: DND.on, conn: DND.w.isConnected, lift: DND.w.classList.contains('lift'), tf: DND.w.style.transform, shown: document.querySelector('#view').textContent.includes('SNAP 메모') }));
  check(mid.on && mid.conn && mid.lift && mid.tf.includes('translateY') && !mid.shown, '끄는 중에 다른 사람의 쓰기가 와도 끄는 줄은 그대로 (화면 다시 그리기는 놓은 뒤로)', mid);
  await O.mouse.move((await pt(O, 'c', 'grip')).x, (await pt(O, 'c', 'top')).y + 1);
  await sleep(60);
  await O.mouse.up();
  await O.waitForFunction(() => document.querySelector('#view').textContent.includes('SNAP 메모'));
  check(await order(O) === 'a u2 u1 c b d', '놓으면 옮긴 순서와 그사이 온 쓰기(메모)가 함께 보임', await order(O));
  await settled(O);
  await savedOrder('ord-u1', 1.625);
  await Y.waitForFunction(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'ord-a ord-u2 ord-u1 ord-c ord-b ord-d', { timeout: 20000 }, L);
  ok('유나 화면도 같은 순서');

  /* ══════════ 7. 손잡이 메뉴: 위로 · 아래로 ══════════ */
  await sleep(500); // 끌고 놓은 바로 뒤(350ms)의 누름은 메뉴를 열지 않음
  await O.evaluate(sel => document.querySelector(`${sel} [data-pid="ord-d"] .tl-grip`).click(), L);
  await sheetReady(O, '.ov.open [data-mv="-1"]');
  const m1 = await O.evaluate(() => ({ title: document.querySelector('.ov.open .sheet-h h3').textContent, up: document.querySelector('.ov.open [data-mv="-1"]').disabled, dn: document.querySelector('.ov.open [data-mv="1"]').disabled, hint: (document.querySelector('.ov.open .f-hint') || {}).textContent || '' }));
  check(m1.title === '점심' && m1.up && m1.dn && (await helpText(O)).includes('시간 순서대로'), '손잡이를 누르면 메뉴: 점심(13:00)은 위로(박물관 11:00 앞)도 아래로(마지막)도 못 함 + 안내(? 도움말)', m1);
  check(await O.evaluate(() => { const n = [...document.querySelectorAll('.ov.open .mem-note')]; return n.length === 1 && n[0].textContent.includes('시간 순서대로 놓여요'); }), '둘 다 막혔을 때는 이유 한 줄이 화면에도 보임');
  await noSideScroll(O, '순서 바꾸기 메뉴');
  await closeSheets(O);
  await O.evaluate(sel => document.querySelector(`${sel} [data-pid="ord-u1"] .tl-grip`).click(), L);
  await sheetReady(O, '.ov.open [data-mv="1"]');
  check(await O.evaluate(() => !document.querySelector('.ov.open [data-mv="-1"]').disabled && !document.querySelector('.ov.open [data-mv="1"]').disabled && !document.querySelector('.ov.open .f-hint') && !document.querySelector('.ov.open .mem-note')), '시간 미정 일정(산책)은 위로 · 아래로 둘 다');
  await tap(O, '.ov.open [data-mv="1"]');
  await O.waitForFunction(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'ord-a ord-u2 ord-c ord-u1 ord-b ord-d', {}, L);
  await settled(O);
  await savedOrder('ord-u1', 1.875);
  ok('메뉴 ‘아래로’: 산책이 카페 아래로 (한 행 저장)');

  /* ══════════ 8. 키보드: 스페이스로 들고 ↓↓ 스페이스로 놓기 · Esc 취소 ══════════ */
  const kbSel = `${L} [data-pid="ord-u2"] .tl-grip`;
  await O.focus(kbSel);
  await O.keyboard.press('Space');
  check(await O.evaluate(() => DND.on && DND.mode === 'kb' && overlays.length === 0), '키보드: 손잡이에서 스페이스로 들기 (메뉴는 열리지 않음)');
  await O.keyboard.press('ArrowUp');
  await O.keyboard.press('Escape');
  await sleep(100);
  check(await order(O) === 'a u2 c u1 b d' && await O.evaluate(() => !DND.on && overlays.length === 0), '키보드: Esc 로 취소하면 그대로');
  await O.focus(kbSel);
  await O.keyboard.press('Space');
  await O.keyboard.press('ArrowDown');
  await O.keyboard.press('ArrowDown');
  await sleep(80);
  const said = await O.evaluate(() => document.querySelector('#dnd-live').textContent);
  await O.keyboard.press('Space');
  await O.waitForFunction(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'ord-a ord-c ord-u1 ord-u2 ord-b ord-d', {}, L);
  await sleep(120);
  const kb = await O.evaluate(() => ({ live: document.querySelector('#dnd-live').textContent, focus: document.activeElement && document.activeElement.closest('.tl-w') ? document.activeElement.closest('.tl-w').dataset.pid : '' }));
  check(said.includes('6개 중 4번째') && kb.live.includes('4번째로 옮겼어요') && kb.focus === 'ord-u2', '키보드: 화살표로 자리 · 스페이스로 놓기 · 읽어 주는 글(aria-live) · 초점은 옮긴 줄의 손잡이', { said, kb });
  await settled(O);
  await savedOrder('ord-u2', 1.938);

  /* ══════════ 9. 사이에 자리가 없으면 그날을 1, 2, 3… 으로 다시 매김 ══════════ */
  await O.evaluate(() => updateRow('일정', 'ord-b', { 순서: 1.9385 })); // 기념품(1.938)과 박물관 사이를 거의 없앰
  await settled(O);
  const s8 = await savedOrder('ord-b', 1.9385);
  await mouseDrag(O, 'c', 'b');
  check(await order(O) === 'a u1 u2 c b d', '자리가 없는 곳(1.938 과 1.9385 사이)에도 놓임: 카페를 기념품과 박물관 사이로', await order(O));
  await settled(O);
  const s9 = await until(async () => { const s = await snap(); return ['a', 'u1', 'u2', 'c', 'b', 'd'].every((k, i) => s[`ord-${k}`].f.순서 === i + 1) ? s : null; }, '다시 매긴 순서');
  check(changed(s8, s9).sort().join() === ['ord-b', 'ord-c', 'ord-d', 'ord-u1', 'ord-u2'].join(), '그날 일정을 1~6으로 다시 매김 (값이 바뀐 행만 한 번에, 아침은 이미 1)', changed(s8, s9));
  await hasToast(O, '순서를 바꿨어요');
  await Y.waitForFunction(sel => [...document.querySelectorAll(`${sel} > .tl-w`)].map(w => w.dataset.pid).join(' ') === 'ord-a ord-u1 ord-u2 ord-c ord-b ord-d', { timeout: 20000 }, L);
  ok('다시 매긴 순서도 유나 화면에 그대로');
  check(await dataOrder(Y) === 'a u1 u2 c b d', '유나의 데이터 순서(planSort)도 같음');

  /* ══════════ 10. 같은 순서가 쓰이는 곳: 하루 경로 핀 · 홈의 다가오는 일정 ══════════ */
  await place(O);
  await tap(O, `#view [data-action="route"][data-date="${day}"]`);
  await sheetReady(O, '.ov.open [data-rt-list] .rt-row');
  await O.waitForFunction(() => { const m = topMap(); return m && m.map && m.map.loaded() && document.querySelectorAll('.ov.open [data-rt-pin]').length === 4; }, { timeout: 15000 });
  const rt = await O.evaluate(() => ({
    list: [...document.querySelectorAll('.ov.open [data-rt-go]')].map(b => b.dataset.rtGo.replace('ord-', '')).join(' '),
    pins: topMap().markers.map(mk => mk.getElement().dataset.rtPin.replace('ord-', '')).join(' '),
    nums: topMap().markers.map(mk => mk.getElement().textContent.trim()).join(' '),
    coords: topMap().coords.map(c => c.join(',')).join('|'),
  }));
  check(rt.list === 'a u1 c d' && rt.pins === 'a u1 c d' && rt.nums === '1 2 3 4' && rt.coords === [G.a, G.u1, G.c, G.d].map(g => `${g.lng},${g.lat}`).join('|'),
    '하루 경로: 번호 핀 · 선이 바꾼 순서대로 (아침 · 산책 · 카페 · 점심)', rt);
  await closeSheets(O);
  await goTab(O, 'home');
  await O.waitForSelector('#view [data-key="h-plan"] .tl');
  const home = await O.evaluate(() => [...document.querySelectorAll('#view [data-key="h-plan"] .tl')].map(t => t.dataset.id.replace('ord-', '')).join(' '));
  check(home === 'a u1 u2 c b', '홈의 다가오는 일정도 같은 순서 (다섯 개까지)', home);
  check(mode.log.every(u => !/kakao|daum/.test(u)), '지도는 가짜 응답으로만 (카카오 없음)');

  /* ══════════ 11. 가로 스크롤 · 화면 캡처 ══════════ */
  await goTab(O, 'plan');
  await O.waitForSelector(`${L} .tl-grip`);
  await noSideScroll(O, '일정(순서 손잡이)');
  await place(O);
  await O.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await shotsAt(O, 'order-list', 390, 844);
  await shotsAt(O, 'order-list', 360, 640);
  for (const [w, hh] of [[390, 844], [360, 640]]) {
    for (const scheme of ['light', 'dark']) {
      await O.setViewport({ width: w, height: hh, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await O.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await sleep(250);
      await O.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
      // 끄는 중(놓을 수 있는 자리: 기념품을 산책 위로)
      await lift(O, 'u2', 'u1');
      await sleep(250);
      check(await O.evaluate(() => !document.querySelector('#dnd-line').hidden && !document.querySelector('#dnd-line').classList.contains('bad')), `${w}px ${scheme}: 놓을 수 있는 자리는 --accent 선`);
      await O.screenshot({ path: join(SHOTS, `order-drag-${w}x${hh}-${scheme}.png`) });
      await O.keyboard.press('Escape'); await O.mouse.up(); await sleep(300);
      // 놓을 수 없는 자리에 놓기 → 알림
      await lift(O, 'd', 'u1');
      await sleep(250);
      check(await O.evaluate(() => document.querySelector('#dnd-line').classList.contains('bad')), `${w}px ${scheme}: 점심을 산책 위(아침과 카페 사이)로 끌면 점선`);
      await O.screenshot({ path: join(SHOTS, `order-bad-drag-${w}x${hh}-${scheme}.png`) });
      await O.mouse.up();
      await hasToast(O, '시간 순서와 맞지 않아요');
      await sleep(350);
      await O.screenshot({ path: join(SHOTS, `order-rejected-${w}x${hh}-${scheme}.png`) });
    }
  }
  await O.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await O.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  check(await order(O) === 'a u1 u2 c b d' && await dataOrder(O) === 'a u1 u2 c b d', '캡처 동안의 취소 · 거절로 순서가 바뀌지 않음', await order(O));
  await O.close(); await Y.close();
  await ctxO.close(); await ctxY.close();
}
