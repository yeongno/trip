// 스모크 테스트: 그룹(circles) 1단계 ① 바탕과 화면(basics) · ② 참가 신청(asks) · ③ 초대와 바로 들어오는 링크(invites) · ④ 멤버 관리와 마무리(manages) (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=circles
// 그룹 줄 · 새 모임 창의 입구 · 만들기 · 그룹 화면(멤버) · 새로고침과 ‘뒤로’ · 실시간 · 없어진 그룹 · 사람 읽기(loadPeople)
// 두 계정: 두리(Duri, 그룹장) · 나비(Nabi, 나중에 들어온 사람). 멤버는 관리자 REST 로 넣고 뺌(들어오는 화면은 ② · ③ 에서)
export async function circlesFlow(h) {
  await basics(h);
  await asks(h);
  await invites(h);
  await manages(h);
}
/** 묶음들이 같이 쓰는 도우미 */
function kit({ restGet, fields, sleep }) {
  const REST = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents';
  const val = v => (Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : typeof v === 'boolean' ? { booleanValue: v } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'number' ? { integerValue: String(v) }
    : v && typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } } : { stringValue: String(v) });
  /** 규칙 없이 서버의 칸만 고침 (다른 사람이 한 일을 흉내). drop: 지울 칸 */
  const patch = async (path, o, drop = []) => {
    const mask = Object.keys(o).concat(drop).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
    const r = await fetch(`${REST}/${path}?${mask}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)])) }) });
    if (!r.ok) throw new Error(`REST ${r.status}: ${await r.text()}`);
  };
  const doc = async path => { const r = await restGet(path); return r.status === 200 ? fields(r.doc) : null; };
  const until = async (fn, what, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`); await sleep(250); } };
  const inCircle = (p, id) => p.waitForFunction(c => S.hub && S.circle === c && document.querySelector('#brand-t').textContent === curCircle().name && !!document.querySelector('#view [data-key="ci-mem"]'), {}, id);
  return { patch, doc, until, inCircle };
}
async function basics(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, hasToast, helpText, topText, text,
    shots, shotsAt, noSideScroll, restGet, restList, fields, mkGroup, sleep, denied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const row = p => p.evaluate(() => { const r = document.querySelector('#view .cir-row'); return r && { chips: [...r.querySelectorAll('[data-action="open-circle"]')].map(b => [b.textContent.trim(), b.getAttribute('aria-label')]), tool: r.lastElementChild.getAttribute('aria-label'), first: r.firstElementChild.textContent }; });
  const rowsOf = p => p.$$eval('#view [data-key="ci-mem"] [data-key^="cm-"]', els => els.map(e => { const s = e.querySelector('.t small'), t = e.querySelector('.t'); return [t.firstChild.textContent, s ? s.textContent : '', e.tagName, e.querySelector('.pav').textContent.trim()]; }));
  const head = p => p.evaluate(() => ({ back: !document.querySelector('#back').hidden && document.querySelector('#back').getAttribute('aria-label'), t: document.querySelector('#brand-t').textContent, h1: document.querySelector('#brand-t').getAttribute('aria-level'),
    hid: ['#ai-btn', '#fr-btn', '#me-btn', '#set-btn', '#tabbar', '#fab'].filter(s => document.querySelector(s).hidden || !document.querySelector(s).getClientRects().length).join(' ') }));

  /* ══════════ 데모: 그룹이 아예 없음 ══════════ */
  const ctxX = await browser.createBrowserContext();
  const X = await open(ctxX, `${BASE}?demo`, 'X');
  await X.waitForFunction(() => MODE === 'demo' && !document.querySelector('#app').hidden && S.hub);
  await tap(X, '[data-action="new-group"]'); await sheetReady(X, '.ov.open .tpl');
  const demo = await X.evaluate(() => { showCircle('x'.repeat(24)); openNewCircle(); return { row: !!document.querySelector('.cir-row'), gate: !!document.querySelector('.ov.open [data-new-circle]'), n: overlays.length, c: S.circle }; });
  check(!demo.row && !demo.gate && demo.n === 1 && !demo.c, '데모: 그룹 줄도, 새 모임 창의 ‘그룹 만들기’도 없고 만들기 창 · 그룹 화면이 열리지 않음', demo);
  await X.close(); await ctxX.close();

  /* ══════════ 두리: 그룹이 없을 때 → 새 모임 창에서 만들기 ══════════ */
  const [ctxD, ctxN] = await Promise.all([1, 2].map(() => browser.createBrowserContext()));
  const D = await open(ctxD, `${BASE}?emu&as=duri`, 'D');
  await signedIn(D); await onHub(D);
  await D.waitForFunction(() => CR.loaded);
  const me = await D.evaluate(() => myUid());
  check(!(await row(D)), '그룹이 없으면 내 모임에 그룹 줄이 없음');
  await tap(D, '[data-action="new-group"]');
  await sheetReady(D, '.ov.open [data-new-circle]');
  check((await text(D, '.ov.open [data-new-circle]')) === '그룹 만들기자주 만나는 사람을 묶어 둬요', '새 모임 창 맨 아래: 그룹 만들기 줄');
  await noSideScroll(D, '새 모임 창(그룹 만들기 줄)');
  await D.$eval('.ov.open .sheet-b', e => { e.scrollTop = 1e6; });
  await shots(D, 'circle-picker');
  await tap(D, '.ov.open [data-new-circle]');
  await D.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open input[name="name"]') && document.activeElement === document.querySelector('.ov.open input[name="name"]'));
  const inp = await D.$eval('.ov.open input[name="name"]', e => [e.maxLength, e.placeholder, e.enterKeyHint, e.closest('.sheet').querySelector('h3').textContent, e.closest('.field').querySelector('.f-label').textContent].join('|'));
  check(inp === '40|예: 등산 모임|done|그룹 만들기|그룹 이름', '만들기 창: 칸 하나 · 40자 · 열면 바로 적을 수 있음', inp);
  const nh = await helpText(D);
  check(nh.includes('새 모임에 한 번에 초대할 수 있어요') && nh.includes('만든 사람이 그룹장이 돼요') && nh.includes('내가 든 모임은 보이지 않아요') && !/[·•—–!]/.test(nh), '만들기 창의 ? 도움말 세 줄', nh);
  await tap(D, '.ov.open [data-ok]');
  await D.waitForSelector('.ov.open .field.invalid .f-err');
  check((await text(D, '.ov.open .f-err')) === '그룹 이름을 입력해 주세요.' && (await restList('circles')).filter(d => fields(d).owner === me).length === 0, '빈 이름이면 칸 아래에 이유 · 만들지 않음');
  await noSideScroll(D, '그룹 만들기 창');
  await shotsAt(D, 'circle-new', 360, 640);
  // 오프라인: 만들지 않고 적은 이름은 그대로
  await D.type('.ov.open input[name="name"]', '등산 모임');
  D.offline = true; await D.setOfflineMode(true);
  await tap(D, '.ov.open [data-ok]');
  await hasToast(D, '인터넷에 연결된 뒤에 할 수 있어요.');
  const off = await D.evaluate(() => ({ v: document.querySelector('.ov.open input[name="name"]').value, b: document.querySelector('.ov.open [data-ok]').textContent, dis: document.querySelector('.ov.open [data-ok]').disabled, n: CR.list.length }));
  await D.setOfflineMode(false); await sleep(300); D.offline = false; // 끊긴 동안의 연결 실패가 콘솔에 늦게 닿기도 함 (smoke.mjs 와 같은 관례)
  check(off.v === '등산 모임' && off.b === '만들기' && !off.dis && !off.n, '오프라인이면 알리고, 창과 적은 이름은 그대로 (먼저 그려 두지 않음)', off);
  await D.waitForFunction(() => navigator.onLine); await sleep(300);
  const busy = await D.evaluate(async () => {
    const real = createCircle, ov = document.querySelector('.ov.open'), b = ov.querySelector('[data-ok]'); let n = 0, end;
    createCircle = () => { n++; return new Promise(r => { end = r; }); };
    b.click(); ov.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const on = [b.textContent, b.disabled, !!b.querySelector('.spin')];
    end(''); await sleep(50); createCircle = real;
    return { n, on, off: [b.textContent, b.disabled, ov.querySelector('input').value], open: overlays.length };
  });
  check(busy.n === 1 && busy.on.join() === '만드는 중…,true,true' && busy.off.join() === '만들기,false,등산 모임' && busy.open === 1, '만드는 동안 ‘만드는 중…’(두 번 눌러도 한 번만), 못 만들면 창과 이름 그대로', busy);
  await D.focus('.ov.open input[name="name"]'); await D.keyboard.press('Enter');
  await D.waitForFunction(() => S.circle);
  await sheetReady(D, '.ov.open .inv-link');
  check((await topText(D)).startsWith('초대하기') && await D.evaluate(() => overlays.length === 1), '그룹을 만들면 바로 초대 창 (친구도 같은 모임 사람도 없을 때)');
  await closeSheets(D);
  const cid = await D.evaluate(() => S.circle);
  await inCircle(D, cid);
  const raw = (await restGet(`circles/${cid}`)).doc.fields, c0 = fields({ fields: raw });
  check(/^[\w-]{24}$/.test(cid) && Object.keys(raw).sort().join() === 'admins,at,banned,memberUids,memo,name,owner' && c0.name === '등산 모임' && c0.memo === '' && c0.owner === me && !c0.admins.length && !c0.banned.length && c0.memberUids.join() === me && !!raw.at.timestampValue,
    'Enter 로 만들기 → 바로 그룹 화면 · 서버에는 일곱 칸(만든 때는 서버 시각)', c0);

  /* ── 그룹 화면: 머리 · 나만 있음 ── */
  const h0 = await head(D);
  check(h0.back === '내 모임 목록으로' && h0.t === '등산 모임' && h0.h1 === '1' && h0.hid === '#ai-btn #fr-btn #me-btn #tabbar' && (await text(D, '#fab')) === '초대하기', '그룹 화면 머리: ‘‹’와 그룹 이름, 설정 (AI · 친구 · 얼굴 · 탭바 없음), 추가 버튼은 ‘초대하기’', h0);
  const mem0 = await rowsOf(D);
  check(mem0.length === 1 && mem0[0].slice(0, 3).join('|') === 'Duri|그룹장, 나|DIV' && (await text(D, '#view [data-key="ci-mem"] .card-h')) === '멤버 1명' && (await text(D, '#view .empty b')) === '아직 나만 있어요' && (await text(D, '#view .empty [data-action="circle-invite"]')) === '초대하기' && !(await D.$('#view [data-key="ci-memo"]')), '나만 있을 때: 내 줄(그룹장, 나) · ‘아직 나만 있어요’ · 빈 메모 띠 없음', mem0);
  const mh = await helpText(D, '#view [data-help="circle-members"]');
  check(['그룹장부그룹장을 정하고', '부그룹장참가 신청을 수락하고', '멤버멤버 목록을 보고 신청 링크를 보내요', '자기가 들지 않은 모임은 볼 수 없어요'].every(x => mh.includes(x)), '멤버 ? 도움말: 그룹장 · 부그룹장 · 멤버가 하는 일', mh);
  check(await D.evaluate(() => S.hub && S.circle && !FR.onHub && !curTrip()) && !(await D.evaluate(() => { const on = adsOn; try { adsOn = () => true; return adPage(); } finally { adsOn = on; } })), '그룹 화면: 모임을 연 것이 아니고 광고 자리도 아님');
  await noSideScroll(D, '그룹 화면(나만)');
  await shots(D, 'circle-alone');

  /* ── 새로고침 · 뒤로 ── */
  await D.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(D); await inCircle(D, cid);
  check(await D.evaluate(() => circlePushed && history.state.c === S.circle), '새로고침하면 보던 그룹 그대로');
  await tap(D, '#back'); await onHub(D);
  await D.waitForFunction(() => !S.circle && !circlePushed && !(history.state && history.state.c));
  let r = await row(D);
  check(r.first === '그룹' && r.chips.length === 1 && r.chips[0].join('|') === '등산 모임|등산 모임 그룹 열기' && r.tool === '그룹 만들기', '‘‹’ → 내 모임, 그룹 줄에 새 그룹과 더하기 (모임이 하나도 없어도)', r);
  await tap(D, `#view [data-action="open-circle"][data-cid="${cid}"]`); await inCircle(D, cid);
  await D.goBack(); await onHub(D);
  await D.waitForFunction(() => !S.circle);
  check((await head(D)).back === false && !(await D.$eval('#me-btn', b => b.hidden)), '브라우저 ‘뒤로’ → 내 모임 (머리도 처음대로)');
  // 창을 열어 둔 채 ‘뒤로’: 창만 닫힘
  await tap(D, `#view [data-action="open-circle"][data-cid="${cid}"]`); await inCircle(D, cid);
  await tap(D, '#view [data-help="circle-members"]'); await D.waitForFunction(() => overlays.length === 1 && overlays[0].pushed);
  await D.goBack(); await D.waitForFunction(() => !overlays.length);
  check(await D.evaluate(c => S.circle === c && history.state.c === c, cid), '그룹 화면의 창에서 ‘뒤로’ → 창만 닫히고 그룹 그대로');
  // 창 둘을 한꺼번에 닫아 남은 창 자리(ov)에서 ‘뒤로’: 그룹에 그대로 있고, 한 번 더 누르면 내 모임
  await D.evaluate(async () => { openSyncInfo(); openSyncInfo(); await sleep(400); closeOverlay(); closeOverlay(); await sleep(400); });
  check(await D.evaluate(c => S.circle === c && !overlays.length && history.state.ov === 1, cid), '창 둘을 한꺼번에 닫아도 그룹 화면 그대로');
  await D.goBack(); await sleep(200);
  check(await D.evaluate(c => S.hub && S.circle === c && history.state.c === c, cid), '남은 창 자리에서 ‘뒤로’를 눌러도 그룹에서 나가지 않음');
  await D.goBack(); await onHub(D); await D.waitForFunction(() => !S.circle);
  // 모임이 있을 때의 내 모임
  const gid = await mkGroup(D, { kind: 'meetup', 이름: '3월 산행', 시작일: '2027-03-06' });
  await D.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, gid);
  await D.evaluate(() => { S.hub = true; render(); });
  await D.waitForSelector('#view .cir-row + .hub-tabs');
  check(true, '모임이 있을 때: 그룹 줄은 종류 탭 바로 위');

  /* ── 둘째 그룹(긴 이름) · 줄만 옆으로 밀림 ── */
  await tap(D, '#view .cir-row [data-action="new-circle"]');
  await sheetReady(D, '.ov.open input[name="name"]');
  const long = '가나다라마바사아자차카타파하 아주 긴 이름을 가진 회사 점심 친구들 <b>모임</b>', kept = Array.from(long).slice(0, 40).join('');
  await D.type('.ov.open input[name="name"]', long);
  check((await D.$eval('.ov.open input[name="name"]', e => e.value)) === kept, '이름은 40자까지', kept.length);
  await tap(D, '.ov.open [data-ok]');
  await D.waitForFunction(c => S.circle && S.circle !== c, {}, cid);
  await sheetReady(D, '.ov.open .inv-link'); await closeSheets(D);
  const cid2 = await D.evaluate(() => S.circle);
  await inCircle(D, cid2);
  check((await doc(`circles/${cid2}`)).name === kept.trim() && !(await D.$('#brand-t b')) , '긴 이름의 그룹도 만들어지고 머리에 글자 그대로 (태그로 읽지 않음)');
  await noSideScroll(D, '그룹 화면(긴 이름)');
  await toHub(D);
  await D.evaluate(() => { window.scrollTo(0, 0); });
  await noSideScroll(D, '내 모임의 그룹 줄', false);
  r = await row(D);
  const cut = await D.evaluate(c => {
    const el = document.querySelector('#view .cir-row'), b = el.querySelector(`[data-cid="${c}"] b`), cs = getComputedStyle(b);
    el.scrollLeft = 1e4;
    return { cut: b.scrollWidth > b.clientWidth && cs.textOverflow === 'ellipsis' && cs.whiteSpace === 'nowrap', w: b.clientWidth, rowMoved: el.scrollLeft, doc: document.documentElement.scrollLeft + document.documentElement.scrollWidth - innerWidth, h: [...el.querySelectorAll('button')].map(x => Math.round(Math.min(x.getBoundingClientRect().height, x.getBoundingClientRect().width))) };
  }, cid2);
  check(cut.cut && cut.w <= 200 && cut.rowMoved > 0 && cut.doc === 0 && cut.h.every(n => n >= 44), '긴 이름은 말줄임 · 줄만 옆으로 밀리고 문서는 그대로 · 누르는 곳 44px', cut);
  check(r.chips.map(x => x[0]).join('|') === [kept.trim(), '등산 모임'].sort((a, b) => a.localeCompare(b, 'ko')).join('|') && r.chips.some(x => x[1] === `${kept.trim()} 그룹 열기`), '그룹 줄은 이름순 · 읽어 주는 이름은 전체', r);
  const moved = await D.evaluate(() => { render(); return document.querySelector('#view .cir-row').scrollLeft; });
  check(moved === cut.rowMoved, '다시 그려도 밀어 둔 자리 그대로', moved);
  await D.evaluate(() => { document.querySelector('#view .cir-row').scrollLeft = 0; });
  await shots(D, 'circle-row'); await shotsAt(D, 'circle-row', 360, 640);

  /* ── 모임 → 그룹 → 내 모임 (그룹에서 연 모임) ── */
  await tap(D, `#view [data-action="open-circle"][data-cid="${cid}"]`); await inCircle(D, cid);
  await D.evaluate((k, c) => openGroup(k, { circle: c }), gid, cid);
  await D.waitForFunction(k => !S.hub && S.trip === k && groupPushed && circlePushed, {}, gid);
  check((await head(D)).back === '그룹으로' && await D.evaluate(() => history.state.g === 1 && history.state.c === S.circle), '그룹에서 연 모임의 ‘‹’는 그룹으로');
  await D.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(D); await D.waitForFunction(k => !S.hub && S.trip === k && CR.loaded, {}, gid);
  await D.goBack(); await inCircle(D, cid);
  await D.goBack(); await onHub(D); await D.waitForFunction(() => !S.circle);
  await D.evaluate(c => showCircle(c), cid); await inCircle(D, cid);
  await D.evaluate((k, c) => openGroup(k, { circle: c }), gid, cid); await D.waitForFunction(() => !S.hub && groupPushed);
  await tap(D, '#back'); await inCircle(D, cid);
  await tap(D, '#back'); await onHub(D); await D.waitForFunction(() => !S.circle);
  check(true, '모임 → 그룹 → 내 모임: 새로고침 뒤의 ‘뒤로’와 ‘‹’ 둘 다 한 단계씩');
  // 그룹 화면에서 그룹과 상관없이 모임을 열면(가입 · 알림) 바로 내 모임으로
  await D.evaluate(c => showCircle(c), cid); await inCircle(D, cid);
  await D.evaluate(k => openGroup(k), gid); await D.waitForFunction(() => !S.hub && !S.circle && groupPushed && !circlePushed);
  await D.goBack(); await onHub(D); await D.waitForFunction(() => !S.circle && !groupPushed);
  // 모임 안에서 그룹으로 오면(알림의 ‘열기’) ‘뒤로’는 내 모임
  await D.evaluate(k => openGroup(k), gid); await D.waitForFunction(() => !S.hub && groupPushed);
  await D.evaluate(c => showCircle(c), cid); await inCircle(D, cid);
  await D.goBack(); await onHub(D); await D.waitForFunction(() => !S.circle && !groupPushed && !circlePushed);
  check(true, '그룹 → 상관없는 모임, 모임 → 그룹: 어느 쪽이든 ‘뒤로’ 한 번에 내 모임');

  /* ══════════ 나비: 멤버가 아니면 아무것도 안 보임 ══════════ */
  const N = await open(ctxN, `${BASE}?emu&as=nabi`, 'N');
  await signedIn(N); await onHub(N); await N.waitForFunction(() => CR.loaded);
  const nabi = await N.evaluate(() => myUid());
  const peek = await denied(N, async c => {
    const out = [];
    for (const f of [() => FB.F.getDocFromServer(circleRef(c)), () => FB.F.updateDoc(circleRef(c), { memberUids: FB.F.arrayUnion(myUid()) }), () => FB.F.updateDoc(circleRef(c), { name: '몰래' })]) out.push(await f().then(() => 'ok', e => e.code));
    showCircle(c);
    return { out: out.join(), c: S.circle };
  }, cid);
  check(!(await row(N)) && peek.out === 'permission-denied,permission-denied,permission-denied' && !peek.c, '멤버가 아니면 줄이 없고, 읽기 · 스스로 들어가기 · 이름 고치기는 규칙이 거절', peek);
  // 그룹장도 남을 바로 넣지는 못함 (화면을 속인 쓰기)
  const force = await denied(D, (c, u) => FB.F.updateDoc(circleRef(c), { memberUids: FB.F.arrayUnion(u) }).then(() => 'ok', e => e.code), cid, nabi);
  check(force === 'permission-denied' && (await doc(`circles/${cid}`)).memberUids.join() === me, '그룹장이 신청 없는 사람을 바로 넣는 쓰기는 거절', force);

  /* ── 다른 사람이 들어옴: 새로고침 없이 ── */
  await until(() => doc(`profiles/${nabi}`), '나비의 공개 프로필');
  await tap(D, `#view [data-action="open-circle"][data-cid="${cid}"]`); await inCircle(D, cid);
  await patch(`circles/${cid}`, { memberUids: [me, nabi] });
  await N.waitForSelector(`#view [data-action="open-circle"][data-cid="${cid}"]`);
  await D.waitForFunction(() => document.querySelectorAll('#view [data-key^="cm-"]').length === 2 && document.querySelector('#view').textContent.includes('Nabi'));
  let ms = await rowsOf(D);
  check(ms.map(x => x.slice(0, 2).join('|')).join() === 'Duri|그룹장, 나,Nabi|' && !(await D.$('#view .empty')), '들어온 사람이 서로의 화면에 바로: 나비의 그룹 줄 · 두리의 멤버 목록(이름은 공개 프로필에서)', ms);
  await tap(N, `#view [data-action="open-circle"][data-cid="${cid}"]`); await inCircle(N, cid);
  await N.waitForFunction(() => document.querySelector('#view').textContent.includes('Duri'));
  check((await rowsOf(N)).map(x => x.slice(0, 2).join('|')).join() === 'Duri|그룹장,Nabi|나', '보통 멤버가 본 멤버 목록');

  /* ── 여러 명: 차례 · 탈퇴한 사람 · 메모 · 이름이 바뀜 ── */
  const many = Array.from({ length: 23 }, (_, i) => `cir-u${String(i).padStart(2, '0')}`);
  for (const [i, u] of many.entries()) if (i !== 5) await patch(`profiles/${u}`, { name: `멤버${String(22 - i).padStart(2, '0')}`, photo: i % 3 ? '' : `av:${i % 6}` }); // 5번은 프로필이 없음(탈퇴)
  await patch(`circles/${cid}`, { memberUids: [me, nabi, ...many], admins: [many[3]], memo: '토요일 아침 7시\nhttps://example.com/hike <img src=x>' });
  await D.waitForFunction(() => document.querySelectorAll('#view [data-key^="cm-"]').length === 25 && !document.querySelector('#view').textContent.includes('이름 확인 중'));
  ms = await rowsOf(D);
  const names = ms.map(x => x[0]);
  check(names[0] === 'Duri' && ms[1].slice(0, 2).join('|') === '멤버19|부그룹장' && names[24] === '탈퇴한 사람' && ms[24][3] === '?' && names.slice(2, 24).join() === names.slice(2, 24).sort((a, b) => a.localeCompare(b, 'ko')).join() && (await text(D, '#view [data-key="ci-mem"] .card-h')) === '멤버 25명',
    '25명: 그룹장 → 부그룹장 → 이름순, 프로필이 없다고 서버가 확인한 사람은 ‘탈퇴한 사람’', names);
  check(await D.$eval('#view [data-key="ci-memo"] .sh-memo', e => e.querySelector('a.lnk').href === 'https://example.com/hike' && !e.querySelector('img') && e.textContent.includes('<img src=x>')), '메모: 주소는 링크, 나머지는 글자 그대로');
  await noSideScroll(D, '그룹 화면(25명 · 메모)', false); // 메모 글 속의 링크는 글자 크기 그대로 (공유함 메모와 같음). 버튼 크기는 위의 두 화면에서 봄
  await D.waitForFunction(() => document.querySelector('#sync').dataset.state === 'ok');
  await shots(D, 'circle-many'); await shotsAt(D, 'circle-many', 360, 640);
  await patch(`circles/${cid}`, { name: '일요 등산' });
  await D.waitForFunction(() => document.querySelector('#brand-t').textContent === '일요 등산');
  await N.waitForFunction(() => document.querySelector('#brand-t').textContent === '일요 등산');
  check(true, '그룹 이름이 바뀌면 보고 있는 머리도 바로');

  /* ── 사람 읽기: 기기에는 읽은 시각만 · 다시 열면 서버에 묻지 않음 · 못 읽음은 탈퇴가 아님 ── */
  const store = await D.evaluate(() => { const v = loadLS('ppl', {}); return { n: Object.keys(v).length, num: Object.values(v).every(x => typeof x === 'number'), len: JSON.stringify(v).length, cache: JSON.stringify(loadLS('cache', {}).circles || []) }; });
  check(store.n === 23 && store.num && !store.cache.includes('av:') && !store.cache.includes('data:'), '기기에 남기는 것은 읽은 시각뿐 (이름 · 사진은 없음, 탈퇴한 사람도 적지 않음)', store);
  await patch(`profiles/${many[0]}`, { name: '바뀐이름' });
  await D.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(D); await inCircle(D, cid);
  await D.waitForFunction(() => document.querySelectorAll('#view [data-key^="cm-"]').length === 25 && !document.querySelector('#view').textContent.includes('이름 확인 중'));
  const cachedNames = (await rowsOf(D)).map(x => x[0]);
  check(cachedNames.includes('멤버22') && !cachedNames.includes('바뀐이름'), '반나절 안에 읽은 사람은 다시 열어도 이 기기의 문서 캐시에서 (서버에 다시 묻지 않음)', cachedNames.slice(-4));
  await D.evaluate(() => { const v = loadLS('ppl', {}); for (const k in v) v[k] -= 13 * 3600e3; saveLS('ppl', v); });
  await D.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(D); await inCircle(D, cid);
  await D.waitForFunction(() => document.querySelector('#view').textContent.includes('바뀐이름'));
  check(true, '반나절이 지나면 서버에서 다시 읽음');
  D.offline = true; await D.setOfflineMode(true); await D.waitForFunction(() => !navigator.onLine);
  const st1 = await D.evaluate(async () => { const w = personState('cir-far').st, j = loadPeople(['cir-far']); await j; return [w, personState('cir-far').st, personState('cir-far').name, circleMemberRow(curCircle(), 'cir-far').includes('이름 없음')].join(); });
  await D.setOfflineMode(false); await D.waitForFunction(() => navigator.onLine); await sleep(300); D.offline = false;
  const st2 = await D.evaluate(async () => { for (let i = 0; i < 40 && personState('cir-far').st === 'err'; i++) { await loadPeople(['cir-far']); await sleep(500); } return personState('cir-far').st; });
  check(st1 === 'wait,err,이름 없음,true' && st2 === 'gone', '오프라인이라 못 읽은 사람은 ‘이름 없음’(탈퇴로 보지 않음), 연결된 뒤 서버가 확인하면 그때 ‘탈퇴한 사람’', { st1, st2 });

  /* ── 오프라인으로 열기: 기기 사본 ── */
  const copy = await D.evaluate(() => ({ list: loadLS('cache', {}).circles.map(c => c.id).sort().join(), now: CR.list.map(c => c.id).sort().join() }));
  check(copy.list === copy.now && copy.list.split(',').length === 2, '그룹 목록도 이 기기 사본에 (첫 그림 · 오프라인)', copy);

  /* ── 보던 그룹에서 빠짐 ── */
  await tap(N, '#view [data-help="circle-members"]'); await N.waitForFunction(() => overlays.length === 1);
  await patch(`circles/${cid}`, { memberUids: [me, ...many] });
  await onHub(N); await N.waitForFunction(() => !S.circle && !overlays.length);
  await hasToast(N, '일요 등산 그룹이 지워졌거나 멤버에서 빠졌어요.');
  check(!(await row(N)) && await N.evaluate(() => sessOpen() === ''), '보던 그룹에서 빠지면: 열린 창을 닫고 내 모임으로 + 한 번 알림 · 그룹 줄에서도 사라짐');
  // 그룹에서 연 모임 안에 있을 때 그룹이 없어지면: 모임은 그대로, 돌아갈 곳만 내 모임
  await D.evaluate((k, c) => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); openGroup(k, { circle: c }); }, gid, cid);
  await D.waitForFunction(() => !S.hub && !!S.circle && groupPushed);
  await patch(`circles/${cid}`, { owner: many[0], memberUids: many });
  await D.waitForFunction(() => !S.circle);
  check((await head(D)).back === '내 모임 목록으로' && !(await D.evaluate(() => document.querySelector('#toasts').textContent.includes('빠졌어요'))) && await D.evaluate(() => !S.hub), '모임을 보는 중에 그 그룹에서 빠지면 알림 없이 돌아갈 곳만 내 모임');
  await tap(D, '#back'); await onHub(D);
  await D.waitForFunction(() => !S.circle && S.hub);
  check((await row(D)).chips.length === 1, '남은 그룹만 줄에');
  // 새로고침하는 사이에 빠짐: 내 모임에서 알림
  await D.evaluate(c => showCircle(c), cid2); await inCircle(D, cid2);
  await D.goto('about:blank');
  await patch(`circles/${cid2}`, { owner: many[0], memberUids: many });
  await D.goto(`${BASE}?emu&as=duri`, { waitUntil: 'domcontentloaded' });
  await signedIn(D); await onHub(D);
  await hasToast(D, '그룹이 지워졌거나 멤버에서 빠졌어요.');
  check(!(await row(D)) && await D.evaluate(() => !S.circle && !overlays.length), '새로고침하는 사이에 빠졌으면 내 모임에서 알림 · 그룹 줄 없음');

  /* ── 로그아웃하면 남지 않음 ── */
  await D.evaluate(() => { for (const k of ['ppl', 'cinv', 'ginv']) saveLS(k, { a: { b: Date.now() } }); FB.A.signOut(FB.auth); });
  await D.waitForFunction(() => !FB.user && !document.querySelector('#gate').hidden);
  check(await D.evaluate(() => !CR.off && !CR.list.length && !PPL.map.size && !['ppl', 'cinv', 'ginv', 'cache'].some(k => loadLS(k, null))), '로그아웃: 듣기를 멈추고 그룹 목록 · 읽은 시각 · 보낸 초대 표시 · 기기 사본을 비움');
  await D.evaluate(() => { for (const k of ['ppl', 'cinv', 'ginv', 'cache']) saveLS(k, { a: { b: Date.now() } }); });
  await D.goto(`${BASE}?emu`, { waitUntil: 'domcontentloaded' });
  await D.waitForFunction(() => !document.querySelector('#gate').hidden && !!document.querySelector('#gate [data-action="login"]'));
  await D.waitForFunction(() => !['ppl', 'cinv', 'ginv', 'cache'].some(k => loadLS(k, null)));
  check(true, '켰을 때 이미 로그인이 풀려 있어도 앞 계정의 읽은 시각 · 보낸 초대 표시 · 기기 사본을 비움');
  const pv = await D.evaluate(() => { const d = document.createElement('div'); d.innerHTML = privacyHTML(); d.innerHTML += ['pv-0', 'pv-1', 'pv-3'].map(k => HELP.get(k).rows.join(' ')).join(' '); return d.textContent; }); // 자세한 글은 섹션마다의 ? 도움말에
  check(pv.includes('그룹 메모와 멤버 목록은 그 그룹의 멤버만 봐요. 그룹 이름은 초대나 링크를 받은 사람에게도 보여요.') && pv.includes('보낸 초대에는 그룹 이름과 내 이름이 적혀요.') && !pv.includes('그룹 이름과 메모, 멤버 목록은')
    && pv.includes('다른 기기나 친구 목록에서 보낸 초대는 상대가 답하기 전까지 남을 수 있어요.') && pv.includes('나온 그룹에는 내 계정 id와 빠진 시각이 남아요.'), '개인정보 안내: 그룹 이름은 초대 · 링크를 받은 사람에게도 · 보낸 초대에 적히는 것 · 탈퇴한 뒤에 남는 것');
  await closeSheets(N);
  await topText(N);
  for (const c of [ctxD, ctxN]) await c.close();
}

/* ══════════════════ ② 참가 신청: 초대 창(신청 링크) · ?circle= · 신청 · 취소 · 수락 · 거절 · 배지 · 결과 알림 ══════════════════
 * 하루(Haru, 그룹장) · 준(Jun, 링크로 처음 가입 → 멤버 → 부그룹장) · 소라(Sora, 거절됨 → 다시 신청) · 나리(Nari, 취소 · 막힘 · 지워진 그룹) */
async function asks(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, hasToast, helpText, topText, text,
    shots, shotsAt, noSideScroll, restGet, fields, mkGroup, sleep, denied, quietDenied, stubLogin, fits } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const gone = async path => (await restGet(path)).status === 404;
  const wipe = path => fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/${path}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  const clearT = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const toasts = p => p.evaluate(() => document.querySelector('#toasts').textContent);
  const reload = async p => { await p.reload({ waitUntil: 'domcontentloaded' }); await signedIn(p); await p.waitForFunction(() => CR.loaded && CR.reqsLoaded); };
  const askSheet = async (p, part) => { await p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && !!o.querySelector('[data-cqb]') && o.textContent.includes(t); }, {}, part); await sleep(350); return topText(p); };
  const noSheet = p => p.waitForFunction(() => !overlays.length && !document.querySelector('.ov'));
  const chips = p => p.$$eval('#view .cir-row .tchip:not(.tool)', els => els.map(b => [b.dataset.action, b.textContent.replace(/\s+/g, ''), b.getAttribute('aria-label')].join('|')));
  const band = p => p.evaluate(() => { const s = document.querySelector('#view [data-key="ci-asks"]'); return s && { h: s.querySelector('.card-h').textContent.replace(/\s+/g, ' ').trim(), rows: [...s.querySelectorAll('.mem-row')].map(r => [r.querySelector('.t').firstChild.textContent, ...[...r.querySelectorAll('small')].map(x => x.textContent), ...[...r.querySelectorAll('button')].map(b => b.textContent + (b.disabled ? '(꺼짐)' : ''))].join('|')), text: s.textContent.replace(/\s+/g, ' ').trim() }; });
  const NO = '지금은 이 그룹에 신청할 수 없어요. 그룹이 꽉 찼거나 링크가 맞지 않을 수 있어요. 링크를 보낸 사람에게 물어봐 주세요.';

  /* ══════════ 하루: 초대 창 ══════════ */
  const [ctxH, ctxJ, ctxS, ctxN] = await Promise.all([1, 2, 3, 4].map(() => browser.createBrowserContext()));
  const H = await open(ctxH, `${BASE}?emu&as=haru`, 'H');
  await signedIn(H); await onHub(H); await H.waitForFunction(() => CR.loaded && FB.nick);
  const haru = await H.evaluate(() => myUid());
  await until(() => doc(`profiles/${haru}`), '하루의 공개 프로필');
  const cid = await H.evaluate(async () => { const id = await createCircle('회사 점심'); showCircle(id); return id; });
  await inCircle(H, cid);
  await tap(H, '#view .empty [data-action="circle-invite"]'); await sheetReady(H, '.ov.open .inv-link');
  check((await topText(H)).startsWith('초대하기'), '나만 있을 때의 ‘초대하기’ → 초대 창');
  await closeSheets(H);
  await H.evaluate(() => { window.shared = []; window.copied = []; navigator.share = async d => { shared.push(d); }; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { copied.push(t); } } }); });
  await tap(H, '#fab'); await sheetReady(H, '.ov.open .inv-link');
  const link = `${BASE}?circle=${cid}&t=${encodeURIComponent('회사 점심').replace(/%20/g, '+')}&by=${haru}`;
  const inv = await H.evaluate(() => ({ link: document.querySelector('.ov.open .inv-link').textContent, url: circleAskURL(circleById(S.circle)), b: [...document.querySelectorAll('.ov.open .inv-btns button')].map(b => `${b.textContent}${b.classList.contains('primary') ? '(주)' : ''}`).join() }));
  check(inv.url === link && inv.link === `${BASE}?circle=${cid}&t=회사+점심&by=${haru}` && inv.b === '신청 링크 보내기(주),링크 복사', '추가 버튼 ‘초대하기’ → 신청 링크(?circle=<그룹>&t=이름&by=<내 uid>), 읽는 글자로 보임', inv);
  await tap(H, '.ov.open [data-ci="share"]');
  await tap(H, '.ov.open [data-ci="copy"]'); await hasToast(H, '신청 링크를 복사했어요.');
  const sent = await H.evaluate(() => ({ s: shared[0], c: copied[0] }));
  check(sent.s.text === '회사 점심 그룹에서 함께해요. 링크를 열면 참가 신청을 보낼 수 있어요.' && sent.s.url === link && sent.c === link, '공유 글과 복사한 주소', sent);
  const ih = await helpText(H);
  check(ih.includes('신청 링크링크를 연 사람이 참가 신청을 보내요. 그룹장이나 부그룹장이 수락하면 들어와요.') && !/[·•—–!]/.test(ih), '초대 창의 ? 도움말', ih);
  await clearT(H); await noSideScroll(H, '그룹 초대 창');
  await shots(H, 'circle-invite'); await shotsAt(H, 'circle-invite', 360, 640);
  await closeSheets(H);
  // 추가 버튼과 알림의 자리: 탭바가 없으니 아래에서 16, 알림이 뜨면 그 위로
  await clearT(H);
  const at = await H.evaluate(async () => {
    const f = () => document.querySelector('#fab').getBoundingClientRect(), a = f();
    toast('자리 확인', { ms: 9000 }); await sleep(250);
    const t = document.querySelector('#toasts').getBoundingClientRect(), b = f();
    return { gap: Math.round(innerHeight - a.bottom), h: a.height, toast: Math.round(innerHeight - t.bottom), over: Math.round(t.top - b.bottom) };
  });
  check(at.gap === 16 && at.h >= 44 && at.toast === 16 && at.over >= 4, '그룹 화면: 추가 버튼은 아래에서 16, 알림이 뜨면 겹치지 않게 그 위로', at);
  await clearT(H);
  await patch(`circles/${cid}`, { memberUids: [haru, ...Array.from({ length: 49 }, (_, i) => `cap-u${i}`)] });
  await H.waitForFunction(() => curCircle().memberUids.length === 50);
  await tap(H, '#fab'); await sheetReady(H, '.ov.open .inv-link');
  check((await topText(H)).includes('멤버가 50명이라 더 들어올 수 없어요.') && await H.$$eval('.ov.open .inv-btns button', b => b.length === 2 && b.every(x => x.disabled)), '멤버가 50명이면 초대 창에 안내, 공유와 복사는 꺼짐');
  await patch(`circles/${cid}`, { memberUids: [haru] });
  await H.waitForFunction(() => !document.querySelector('.ov.open .start-hint') && !document.querySelector('.ov.open .inv-btns button').disabled);
  await closeSheets(H);

  /* ══════════ 준: 로그인 전 티켓 → 가입 → 신청 창 ══════════ */
  const J = await open(ctxJ, `${link}&emu`, 'J');
  await J.waitForSelector('#gate:not([hidden]) .gate-inv');
  const tk = await J.evaluate(() => ({ t: document.querySelector('.gate-inv').textContent.replace(/\s+/g, ' ').trim(), b: document.querySelector('.gate-inv b').textContent, q: location.search, p: pendingCircle(), i: circleInfo(), e: entryURL() }));
  check(tk.t === '회사 점심 그룹의 참가 신청 링크예요로그인하면 신청을 보낼 수 있어요 신청' && tk.b === '회사 점심' && tk.q === '?emu' && tk.p === cid && tk.i.by === haru && tk.e === link,
    '로그인 전: 그룹 신청 티켓(보낸 사람은 적지 않음) · 주소에서는 지우고 기억 · 다른 브라우저로 열 주소에는 그대로', tk);
  await noSideScroll(J, '로그인 화면(그룹 신청 링크)'); await fits(J, '로그인 화면(그룹 신청 링크)');
  await shotsAt(J, 'gate-circle', 360, 640);
  // 꾸밈 글자: 태그로 읽지 않고, 모양이 틀린 by 는 버림 · 모임 초대가 있으면 그것이 먼저
  const odd = await J.evaluate(() => {
    const keep = [pendingCircle(), circleInfo()], d = document.createElement('div');
    setPendingCircle(keep[0], { t: `<img src=x onerror=1>${'가'.repeat(60)}`, by: '../x' }); d.innerHTML = circleGateCard();
    const out = { img: !!d.querySelector('img'), len: d.querySelector('b').textContent.length, by: circleInfo().by };
    setPendingCircle(keep[0], null); d.innerHTML = circleGateCard(); out.none = d.querySelector('.inv-t').textContent;
    setPendingJoin(`g.${'a'.repeat(24)}`, { t: '강릉' }); d.innerHTML = inviteCard(); out.join = d.querySelector('.inv-t').textContent; setPendingJoin('');
    setPendingCircle(...keep); return out;
  });
  check(!odd.img && odd.len === 40 && odd.by === '' && odd.none === '그룹의 참가 신청 링크예요' && odd.join.includes('강릉'), '링크에서 온 글자는 자르고 글자 그대로 · 이름이 없는 링크 · 모임 초대 링크가 먼저', odd);
  await stubLogin(J, { as: 'jun', name: 'Jun', delay: 20 });
  await tap(J, '#gate [data-action="login"]');
  await J.waitForSelector('#gate form[data-welcome] input[name="nick"]');
  await sleep(400);
  check(await J.evaluate(() => !overlays.length && !!pendingCircle()), '새 계정은 이름 정하기를 마칠 때까지 기다림');
  await quietDenied(async () => {
    await J.evaluate(() => document.querySelector('#gate form[data-welcome]').requestSubmit());
    await askSheet(J, '참가 신청 보내기');
  });
  await J.waitForFunction(() => document.querySelector('.ov.open .pj-head small'));
  const a1 = await topText(J);
  check(a1.startsWith('참가 신청') && a1.includes('회사 점심링크에 Haru님이 적혀 있어요') && a1.includes('신청을 보내면 그룹장이나 부그룹장이 수락했을 때 들어가요. 내 이름과 프로필 사진이 함께 가요.') && a1.endsWith('취소참가 신청 보내기') && await J.evaluate(() => !pendingCircle()),
    '이름을 정하면 신청 창: 그룹 이름 · 링크에 적힌 사람 · 무엇을 보내는지', a1);
  const ah = await helpText(J);
  check(ah.includes('신청에는 내 이름과 사진, 링크를 보낸 사람이 적혀요. 그룹장과 부그룹장만 봐요.') && ah.includes('수락되기 전에는 언제든 취소할 수 있어요.'), '신청 창의 ? 도움말', ah);
  await clearT(J); await noSideScroll(J, '참가 신청 창(신청 전)');
  await shots(J, 'circle-ask-new'); await shotsAt(J, 'circle-ask-new', 360, 640);
  const jun = await J.evaluate(() => myUid());
  check(await gone(`circles/${cid}/requests/${jun}`), '창을 연 것만으로는 신청이 가지 않음');
  const once = await J.evaluate(async () => { // 두 번 눌러도 한 번
    const real = askCircle; let n = 0, end; askCircle = () => { n++; return new Promise(r => { end = r; }); };
    const b = () => document.querySelector('.ov.open [data-cq="send"]'); b().click(); const off = b().disabled; b().click(); end(''); await sleep(50); askCircle = real;
    return { n, off, on: !b().disabled, open: overlays.length };
  });
  check(once.n === 1 && once.off && once.on && once.open === 1, '보내는 동안 버튼이 꺼지고, 못 보내면 창이 그대로', once);
  await tap(J, '.ov.open [data-cq="send"]');
  await hasToast(J, '참가 신청을 보냈어요.'); await noSheet(J);
  const rq = (await restGet(`circles/${cid}/requests/${jun}`)).doc.fields, uj = await doc(`users/${jun}`);
  check(Object.keys(rq).sort().join() === 'at,by,name,photo' && rq.name.stringValue === 'Jun' && rq.by.stringValue === haru && !!rq.at.timestampValue && uj.circleReqs[cid].by === haru && uj.circleReqs[cid].name === '회사 점심' && !!uj.circleReqs[cid].at,
    '신청 = requests/{나} { name, photo, at(서버 시각), by } + 내 계정 문서의 circleReqs', { rq, c: uj.circleReqs });
  await onHub(J);
  const c1 = await chips(J);
  check(c1.join() === 'circle-ask|회사점심신청함|회사 점심 그룹, 신청함', '그룹이 하나도 없어도 그룹 줄에 ‘신청함’ 버튼', c1);
  await noSideScroll(J, '내 모임(신청함)', false);
  await clearT(J); await shots(J, 'circle-row-asked');
  // 다시 열기: 버튼 · 링크 둘 다 ‘기다리는 중’
  await quietDenied(async () => {
    await tap(J, '#view [data-action="circle-ask"]');
    const w = await askSheet(J, '수락을 기다리는 중');
    check(w.includes('참가 신청을 보냈어요. 수락되면 내 모임에 그룹이 생겨요.') && w.endsWith('신청 취소확인'), '‘신청함’을 누르면 기다리는 중 창', w);
    await J.evaluate(() => CR.reqsJob);
  });
  await noSideScroll(J, '참가 신청 창(기다리는 중)'); await shotsAt(J, 'circle-ask-wait', 360, 640);
  await closeSheets(J); await noSheet(J);
  await quietDenied(async () => { await J.goto(`${link}&emu`, { waitUntil: 'domcontentloaded' }); await askSheet(J, '수락을 기다리는 중'); });
  check(true, '이미 신청한 링크를 다시 열면 다시 보내지 않고 기다리는 중 창');
  const at1 = (await restGet(`circles/${cid}/requests/${jun}`)).doc.fields.at.timestampValue;
  check(at1 === rq.at.timestampValue, '먼저 보낸 신청 그대로');
  // 취소: 신청과 기록이 같이 없어지고, 거절된 것으로 보이지 않음
  await tap(J, '.ov.open [data-cq="cancel"]');
  await hasToast(J, '참가 신청을 취소했어요.'); await noSheet(J);
  check(await gone(`circles/${cid}/requests/${jun}`) && !(await doc(`users/${jun}`)).circleReqs[cid] && !(await J.$('#view .cir-row')), '신청 취소: 신청 문서와 내 기록이 없어지고 그룹 줄에서도 빠짐');
  // 다른 기기에서 취소한 것 (이 기기에는 예전 기록이 남음)
  await quietDenied(() => J.evaluate(async c => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); CR.reqs = { [c]: { by: '', name: '회사 점심' } }; render(); await checkCircleReqs({ force: true }); }, cid));
  check(!(await toasts(J)) && await J.evaluate(() => !Object.keys(CR.reqs).length) && !(await J.$('#view .cir-row')), '다른 기기에서 스스로 취소한 것은 거절 알림 없이 조용히 빠짐');

  /* ══════════ by 가 멤버가 아닌 신청 · 하루의 배지와 띠 ══════════ */
  await quietDenied(async () => { await J.goto(`${BASE}?circle=${cid}&t=회사 점심&by=cap-stranger&emu`, { waitUntil: 'domcontentloaded' }); await askSheet(J, '참가 신청 보내기'); });
  check(!(await J.$('.ov.open .pj-head small')), '적힌 사람의 프로필이 없으면 이름을 보이지 않음');
  await tap(J, '.ov.open [data-cq="send"]'); await hasToast(J, '참가 신청을 보냈어요.');
  check((await doc(`circles/${cid}/requests/${jun}`)).by === 'cap-stranger', '멤버인지는 보지 않고 적은 그대로 감 (규칙은 글자 모양만)');
  const S0 = await open(ctxS, `${link}&emu&as=sora`, 'S');
  await quietDenied(async () => { await signedIn(S0); await askSheet(S0, '참가 신청 보내기'); });
  await S0.waitForFunction(() => FB.nick); await tap(S0, '.ov.open [data-cq="send"]'); await hasToast(S0, '참가 신청을 보냈어요.');
  const sora = await S0.evaluate(() => myUid());
  await until(() => doc(`profiles/${sora}`), '소라의 공개 프로필');
  await toHub(H);
  await reload(H); await onHub(H);
  await H.waitForSelector('#view .cir-row .count-dot');
  const hb = { c: await chips(H), b: await text(H, '#fr-badge'), hid: await H.$eval('#fr-badge', b => b.hidden) };
  check(hb.c.join() === 'open-circle|회사점심2|회사 점심 그룹 열기, 참가 신청 2개' && hb.b === '2' && !hb.hid, '그룹장: 그룹 줄의 숫자 배지와 머리의 친구 배지에 기다리는 신청 수', hb);
  await noSideScroll(H, '내 모임(신청 배지)', false); await shots(H, 'circle-row-badge');
  await tap(H, '#fr-btn'); await sheetReady(H, '.ov.open [data-ci-open]');
  const fo = await H.evaluate(() => { const b = document.querySelector('.ov.open [data-ci-open]'), l = document.querySelector('.ov.open .fr-lbl'); return { l: l.textContent.trim(), t: b.textContent.trim(), first: l === document.querySelector('.ov.open [data-fr]').firstElementChild }; });
  check(fo.l === '참가 신청 2' && fo.t === '회사 점심기다리는 신청 2개' && fo.first, '친구 창 맨 위의 ‘참가 신청’: 그룹마다 한 줄', fo);
  await H.waitForFunction(() => document.querySelector('.ov.open .fr-code')); await noSideScroll(H, '친구 창(참가 신청)'); await shots(H, 'circle-friends'); await shotsAt(H, 'circle-friends', 360, 640);
  await tap(H, '.ov.open [data-ci-open]'); await inCircle(H, cid);
  await H.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-asks"] .mem-row').length === 2 && document.querySelector('#view [data-key="ci-asks"]').textContent.includes('Haru'));
  let bd = await band(H);
  check(bd.h === '참가 신청 2' && bd.rows[0].startsWith('Jun|') && bd.rows[0].endsWith('|거절|수락') && bd.rows[0].split('|').length === 4 && /^Sora\|[^|]+\|초대한 사람에 Haru님을 적었어요\|거절\|수락$/.test(bd.rows[1])
    && await H.$eval('#view [data-key="ci-asks"]', e => e.nextElementSibling.dataset.key === 'ci-mem'), '줄을 누르면 그 그룹: 멤버 위에 참가 신청 띠, 오래된 것부터 · 적힌 사람은 지금 멤버일 때만', bd);
  const bh = await helpText(H, '#view [data-help="circle-asks"]');
  check(bh.includes('초대한 사람은 신청에 적힌 값이에요. 정말 초대했는지는 그 멤버에게 물어보세요.') && bh.includes('거절하면 신청한 사람에게 수락되지 않았다고 한 번 알려요. 초대한 사람에게는 알리지 않아요.'), '참가 신청 ? 도움말', bh);
  check((await H.$eval('#view [data-action="circle-ask-ok"]', b => b.getAttribute('aria-label'))) === 'Jun님의 참가 신청 수락', '버튼의 읽어 주는 이름');
  await clearT(H); await noSideScroll(H, '그룹 화면(참가 신청)');
  await shots(H, 'circle-asks'); await shotsAt(H, 'circle-asks', 360, 640);

  /* ══════════ 수락 ══════════ */
  await onHub(J); await clearT(J);
  await tap(H, `#view [data-action="circle-ask-ok"][data-uid="${jun}"]`);
  await hasToast(H, 'Jun님이 그룹에 들어왔어요.');
  check((await doc(`circles/${cid}`)).memberUids.join() === [haru, jun].join() && await gone(`circles/${cid}/requests/${jun}`) && !(await gone(`circles/${cid}/requests/${sora}`)), '수락: 그 사람만 멤버 끝에 들어오고 그 신청만 없어짐');
  await H.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-mem"] [data-key^="cm-"]').length === 2 && document.querySelectorAll('#view [data-key="ci-asks"] .mem-row').length === 1);
  await hasToast(J, '회사 점심 그룹에 들어갔어요.');
  const js = await J.evaluate(() => ({ hub: S.hub && !S.circle, n: Object.keys(CR.reqs).length }));
  check(js.hub && !js.n && (await chips(J)).join() === 'open-circle|회사점심|회사 점심 그룹 열기', '신청한 사람: 화면은 그대로, 알림과 그룹 줄 (‘신청함’은 사라짐)', js);
  await until(async () => !((await doc(`users/${jun}`)).circleReqs || {})[cid], '수락된 신청의 기록 정리');
  await tap(J, '#toasts button'); await inCircle(J, cid);
  check(!(await J.$('#view [data-key="ci-asks"]')) && (await text(J, '#fab')) === '초대하기', '알림의 ‘열기’ → 그룹 화면. 보통 멤버에게는 참가 신청 띠가 없음');
  const peek = await denied(J, async (c, u) => {
    const { F, db } = FB, out = [];
    const b = F.writeBatch(db); b.update(circleRef(c), { memberUids: F.arrayUnion(u) }); b.delete(circleSub(c, 'requests', u));
    out.push(await b.commit().then(() => 'ok', e => e.code));
    out.push(await F.getDocsFromServer(F.collection(db, 'circles', c, 'requests')).then(() => 'ok', e => e.code));
    out.push(await F.deleteDoc(circleSub(c, 'requests', u)).then(() => 'ok', e => e.code));
    return out.join();
  }, cid, sora);
  check(peek === 'permission-denied,permission-denied,permission-denied' && !(await gone(`circles/${cid}/requests/${sora}`)), '보통 멤버가 화면을 속여 수락 · 목록 읽기 · 거절을 하면 규칙이 거절', peek);
  // 이미 멤버가 링크를 엶
  await toHub(J); await clearT(J);
  await J.goto(`${link}&emu`, { waitUntil: 'domcontentloaded' }); await signedIn(J); await inCircle(J, cid);
  await hasToast(J, '이미 들어가 있는 그룹이에요.');
  check(await J.evaluate(() => !overlays.length && !pendingCircle()), '이미 멤버가 링크를 열면 창 없이 그 그룹');
  await J.goBack(); await onHub(J); await J.waitForFunction(() => !S.circle);

  /* ══════════ 거절 → 한 번만 알림 ══════════ */
  await toHub(S0); await clearT(H);
  await tap(H, `#view [data-action="circle-ask-no"][data-uid="${sora}"]`);
  await hasToast(H, 'Sora님의 신청을 거절했어요.');
  check(await gone(`circles/${cid}/requests/${sora}`) && !(await H.$('#view [data-key="ci-asks"]')) && !(await doc(`circles/${cid}`)).memberUids.includes(sora), '거절: 신청만 없어지고, 남은 신청이 없으면 띠도 없음');
  await toHub(H);
  check((await chips(H)).join() === 'open-circle|회사점심|회사 점심 그룹 열기' && await H.$eval('#fr-badge', b => b.hidden), '처리하면 그룹 줄과 머리의 배지도 바로 줄어듦');
  await quietDenied(async () => { await reload(S0); await onHub(S0); await hasToast(S0, '회사 점심 그룹의 참가 신청이 수락되지 않았어요.'); });
  check(!(await S0.$('#view .cir-row')), '거절된 사람: 내 모임에서 알림 · ‘신청함’이 사라짐');
  await until(async () => !((await doc(`users/${sora}`)).circleReqs || {})[cid], '거절된 신청의 기록 정리');
  await reload(S0); await onHub(S0); await S0.waitForFunction(() => CR.onHub); await sleep(1200);
  check(!(await toasts(S0)).includes('수락되지'), '새로고침해도 다시 알리지 않음');

  /* ══════════ 부그룹장 · 이미 처리된 신청 · 탈퇴한 사람 · 정원 ══════════ */
  await quietDenied(async () => { await S0.goto(`${link}&emu`, { waitUntil: 'domcontentloaded' }); await askSheet(S0, '참가 신청 보내기'); });
  await tap(S0, '.ov.open [data-cq="send"]'); await hasToast(S0, '참가 신청을 보냈어요.');
  await J.evaluate(c => showCircle(c), cid); await inCircle(J, cid);
  await patch(`circles/${cid}`, { admins: [jun] });
  await J.waitForSelector(`#view [data-action="circle-ask-ok"][data-uid="${sora}"]`);
  check((await band(J)).h === '참가 신청 1', '부그룹장이 되면 보던 화면에 바로 참가 신청 띠');
  await clearT(J); await tap(J, `#view [data-action="circle-ask-ok"][data-uid="${sora}"]`);
  await hasToast(J, 'Sora님이 그룹에 들어왔어요.');
  check((await doc(`circles/${cid}`)).memberUids.join() === [haru, jun, sora].join(), '부그룹장도 수락할 수 있음');
  // 그새 취소한 신청
  const N = await open(ctxN, `${link}&emu&as=nari`, 'N');
  await quietDenied(async () => { await signedIn(N); await askSheet(N, '참가 신청 보내기'); });
  const nari = await N.evaluate(() => myUid());
  await until(() => doc(`profiles/${nari}`), '나리의 공개 프로필');
  await tap(N, '.ov.open [data-cq="send"]'); await hasToast(N, '참가 신청을 보냈어요.'); await noSheet(N);
  await patch(`circles/${cid}/requests/ghost-1`, { name: '예전사람', photo: '', at: new Date(Date.now() - 864e5) });
  await H.evaluate(c => showCircle(c), cid); await inCircle(H, cid);
  await H.evaluate(() => loadCircleAsks(curCircle(), { force: true }));
  await H.waitForFunction(() => document.querySelector('#view [data-key="cq-ghost-1"]') && document.querySelector('#view [data-key="cq-ghost-1"]').textContent.includes('탈퇴한 사람'));
  bd = await band(H);
  check(bd.rows.length === 2 && bd.rows[0] === '탈퇴한 사람|더는 없는 계정이에요|지우기' && bd.rows[1].startsWith('Nari|'), '탈퇴한 사람의 신청: ‘지우기’ 하나', bd);
  await clearT(H); await noSideScroll(H, '그룹 화면(탈퇴한 사람의 신청)'); await shots(H, 'circle-asks-gone');
  await tap(H, '#view [data-key="cq-ghost-1"] button'); await hasToast(H, '신청을 지웠어요.');
  check(await gone(`circles/${cid}/requests/ghost-1`), '지우기 → 신청 문서가 없어짐');
  await N.evaluate(c => unaskCircle(c), cid); await clearT(H);
  await quietDenied(async () => { await tap(H, `#view [data-action="circle-ask-ok"][data-uid="${nari}"]`); await hasToast(H, '이미 처리했거나 취소한 신청이에요.'); });
  await H.waitForFunction(() => !document.querySelector('#view [data-key="ci-asks"]'));
  check(!(await doc(`circles/${cid}`)).memberUids.includes(nari) && !(await toasts(H)).includes('권한'), '그새 취소한 신청을 수락하면 알리고 목록을 다시 읽음');
  await N.evaluate(async (c, by) => { await askCircle(c, { by, name: '회사 점심' }); render(); }, cid, haru);
  await H.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await H.waitForSelector(`#view [data-action="circle-ask-no"][data-uid="${nari}"]`);
  await N.evaluate(c => unaskCircle(c), cid); await clearT(H);
  await tap(H, `#view [data-action="circle-ask-no"][data-uid="${nari}"]`); await hasToast(H, '이미 처리했거나 취소한 신청이에요.');
  check(!(await toasts(H)).includes('거절했어요'), '그새 취소한 신청을 거절해도 같은 알림');
  // 수락의 답이 오기 전에 다른 그룹을 엶: 늦게 온 거절이 지금 보는 그룹의 신청 목록을 건드리지 않음
  await N.evaluate(async (c, by) => { await askCircle(c, { by, name: '회사 점심' }); render(); }, cid, haru);
  await H.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await H.waitForSelector(`#view [data-action="circle-ask-ok"][data-uid="${nari}"]`);
  const cidB = await H.evaluate(() => createCircle('독서 모임'));
  await patch(`circles/${cidB}/requests/book-1`, { name: '책벗', photo: '', at: new Date() });
  await H.evaluate(() => {
    const real = FB.F, gate = new Promise(res => { window.letGo = () => { FB.F = real; res(); }; });
    FB.F = { ...real, writeBatch: db => { const b = real.writeBatch(db), send = b.commit.bind(b); b.commit = () => gate.then(send); return b; } };
  });
  await tap(H, `#view [data-action="circle-ask-ok"][data-uid="${nari}"]`); await H.waitForFunction(u => CR.doing.has(u), {}, nari);
  await N.evaluate(c => unaskCircle(c), cid); await until(() => gone(`circles/${cid}/requests/${nari}`), '취소한 신청');
  await toHub(H); await clearT(H); await H.evaluate(c => showCircle(c), cidB); await inCircle(H, cidB); await H.waitForSelector('#view [data-key="cq-book-1"]');
  await quietDenied(async () => { await H.evaluate(() => letGo()); await hasToast(H, '이미 처리했거나 취소한 신청이에요.'); });
  await sleep(500);
  const moved = await H.evaluate((a, b) => ({ cid: CR.asks.cid === b, row: !!document.querySelector('#view [data-key="cq-book-1"]'), wait: !!document.querySelector('#view [data-key="cq-wait"]'), n: [CR.counts[a], CR.counts[b]].join(), doing: CR.doing.size }), cid, cidB);
  check(moved.cid && moved.row && !moved.wait && moved.n === '0,1' && !moved.doing && !(await toasts(H)).includes('못했어요'), '수락을 기다리는 사이 다른 그룹을 열면: 그 그룹의 신청 목록은 그대로, 알림은 맞는 까닭, 앞 그룹의 수만 줄어듦', moved);
  await wipe(`circles/${cidB}/requests/book-1`); await patch(`circles/${cidB}`, { gone: true, memberUids: [] }, ['name', 'memo', 'owner', 'admins', 'banned']);
  await onHub(H); await H.waitForFunction(c => !S.circle && !circleById(c), {}, cidB);
  await H.evaluate(c => showCircle(c), cid); await inCircle(H, cid);
  // 정원
  await N.evaluate(async (c, by) => { await askCircle(c, { by, name: '회사 점심' }); render(); }, cid, haru);
  const three = [haru, jun, sora], fill = three.concat(Array.from({ length: 47 }, (_, i) => `cap-u${i}`));
  await patch(`circles/${cid}`, { memberUids: fill });
  await H.evaluate(() => loadCircleAsks(curCircle(), { force: true }));
  await H.waitForFunction(() => document.querySelector('#view [data-key="cq-full"]'));
  bd = await band(H);
  check(bd.text.includes('멤버가 50명이라 지금은 수락할 수 없어요.') && bd.rows[0].endsWith('|거절|수락(꺼짐)'), '멤버가 50명이면 수락만 꺼지고 안내', bd);
  await clearT(H); await shotsAt(H, 'circle-asks-full', 360, 640);
  await patch(`circles/${cid}`, { memberUids: three }); await H.waitForFunction(() => !document.querySelector('#view [data-key="cq-full"]'));

  /* ── 불러오기 실패 → 다시 시도 ── */
  H.offline = true; await H.setOfflineMode(true); await H.waitForFunction(() => !navigator.onLine);
  await H.evaluate(async () => { CR.asks = { cid: '', list: null, err: false, busy: false, at: 0 }; await loadCircleAsks(curCircle()); });
  await H.waitForSelector('#view [data-key="cq-err"]');
  bd = await band(H);
  check(bd.text.includes('참가 신청을 불러오지 못했어요.') && bd.text.endsWith('다시 시도'), '신청을 못 불러오면 띠에 이유와 ‘다시 시도’', bd);
  await H.setOfflineMode(false); await H.waitForFunction(() => navigator.onLine); await sleep(300); H.offline = false;
  await H.waitForSelector(`#view [data-action="circle-ask-ok"][data-uid="${nari}"]`);
  check(true, '다시 연결되면 저절로 불러옴');

  /* ── 켠 뒤 한 번: 모임이 하나라 바로 그 모임이 열린 그룹장 ── */
  const gid = await mkGroup(H, { kind: 'meetup', 이름: '점심 모임', 시작일: '2027-03-06' });
  await H.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, gid);
  const H2 = await open(ctxH, `${BASE}?emu&as=haru`, 'H2');
  await signedIn(H2); await H2.waitForFunction(k => !S.hub && S.trip === k, {}, gid);
  await hasToast(H2, '회사 점심 그룹에 참가 신청 1개가 기다리고 있어요.');
  await H2.evaluate(() => [...document.querySelectorAll('#toasts .toast')].find(t => t.textContent.includes('참가 신청')).querySelector('button').click()); await inCircle(H2, cid);
  await H2.waitForSelector(`#view [data-action="circle-ask-ok"][data-uid="${nari}"]`);
  await H2.goBack(); await onHub(H2); await H2.waitForFunction(() => !S.circle);
  await H2.evaluate(async k => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); openGroup(k); crSettle(); await refreshCircleCounts({ age: 0 }); crSettle(); await sleep(700); }, gid);
  check(!(await toasts(H2)).includes('참가 신청'), '모임이 바로 열린 그룹장: 켠 뒤 한 번만 알리고 ‘보기’는 그 그룹, 뒤로는 내 모임');
  await H2.close();

  /* ══════════ 신청이 거절되는 때 (규칙) · 틀린 링크 · 오프라인 ══════════ */
  await clearT(N);
  await H.evaluate(c => { showCircle(c); return loadCircleAsks(curCircle(), { force: true }); }, cid); await inCircle(H, cid);
  // 보는 동안 다른 길로 멤버가 된 사람: 신청 목록과 수에서 저절로 빠짐 (화면 · 그룹 줄 · 머리 배지가 같은 수)
  await patch(`circles/${cid}/requests/link-1`, { name: '링크로온이', photo: '', at: new Date() });
  await H.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await H.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-asks"] .mem-row').length === 2);
  await patch(`circles/${cid}`, { memberUids: three.concat('link-1') });
  await H.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-asks"] .mem-row').length === 1);
  await toHub(H);
  const left = { c: (await chips(H)).join(), b: await text(H, '#fr-badge') };
  check(left.c.includes('참가 신청 1개') && left.b === '1', '신청한 사람이 다른 길로 멤버가 되면 목록 · 그룹 줄 · 머리 배지의 수가 같이 줄어듦', left);
  await patch(`circles/${cid}`, { memberUids: three });
  await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/circles/${cid}/requests/link-1`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  await H.waitForFunction(() => circleById(CR.asks.cid).memberUids.length === 3);
  await H.evaluate(c => { showCircle(c); return loadCircleAsks(curCircle(), { force: true }); }, cid); await inCircle(H, cid);
  // 내 모임에 나와 있는 동안 수만 다시 센 뒤에, 전에 읽은 목록의 사람이 멤버가 됨: 새로 온 신청은 수에 남음
  const askN = n => until(() => H.evaluate(async (c, k) => { await refreshCircleCounts({ age: 0 }); return CR.counts[c] === k; }, cid, n), `다시 센 신청 수 ${n}`);
  const joined = async (id, uids) => { await patch(`circles/${cid}`, { memberUids: uids }); await H.waitForFunction((c, u) => circleById(c).memberUids.includes(u), {}, cid, id); await H.waitForFunction(() => !CR.asks.busy); return [(await chips(H)).join().includes('참가 신청 2개'), await text(H, '#fr-badge')].join(); };
  await patch(`circles/${cid}/requests/link-2`, { name: '둘째', photo: '', at: new Date() });
  await H.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await H.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-asks"] .mem-row').length === 2);
  await toHub(H); await patch(`circles/${cid}/requests/link-3`, { name: '셋째', photo: '', at: new Date() }); await askN(3);
  await wipe(`circles/${cid}/requests/link-2`);
  const late = await joined('link-2', three.concat('link-2'));
  check(late === 'true,2', '전에 읽은 신청 목록에 없던 새 신청은, 목록의 다른 사람이 멤버가 되어도 그룹 줄과 배지에 남음', late);
  // 그 사람이 빠진 수를 먼저 셌고 멤버 목록이 늦게 옴
  await wipe(`circles/${cid}/requests/link-3`); await patch(`circles/${cid}/requests/link-4`, { name: '넷째', photo: '', at: new Date() });
  await askN(2); const late2 = await joined('link-3', three.concat('link-2', 'link-3'));
  check(late2 === 'true,2', '수를 먼저 다시 세고 멤버 목록이 늦게 와도 수가 두 번 줄지 않음', late2);
  await wipe(`circles/${cid}/requests/link-4`); await patch(`circles/${cid}`, { memberUids: three }); await H.waitForFunction(c => circleById(c).memberUids.length === 3, {}, cid);
  await H.evaluate(c => { showCircle(c); return loadCircleAsks(curCircle(), { force: true }); }, cid); await inCircle(H, cid);
  // 신청은 그대로인데 규칙이 수락을 거절 (여기서는 그새 막힌 사람): 처리한 신청이라고 말하지 않고 줄도 남음
  await patch(`circles/${cid}`, { banned: [nari] }); await H.waitForFunction(() => curCircle().banned.length === 1); await clearT(H);
  await H.waitForSelector(`#view [data-action="circle-ask-ok"][data-uid="${nari}"]:not(:disabled)`);
  await quietDenied(async () => { await tap(H, `#view [data-action="circle-ask-ok"][data-uid="${nari}"]`); await hasToast(H, '참가 신청을 수락하지 못했어요. 다시 확인해 주세요.'); });
  check(!(await toasts(H)).includes('이미 처리') && await H.$eval(`#view [data-action="circle-ask-ok"][data-uid="${nari}"]`, b => !b.disabled) && !(await gone(`circles/${cid}/requests/${nari}`)), '신청이 아직 있는데 수락이 거절되면: 못 했다고 알리고 줄은 그대로');
  await patch(`circles/${cid}`, { banned: [] }); await H.waitForFunction(() => !curCircle().banned.length);
  // 거절 → 알림의 ‘다시 못 들어오게’
  await clearT(H); await tap(H, `#view [data-action="circle-ask-no"][data-uid="${nari}"]`); await hasToast(H, 'Nari님의 신청을 거절했어요.');
  await H.evaluate(() => [...document.querySelectorAll('#toasts button')].find(b => b.textContent === '다시 못 들어오게').click());
  await H.waitForFunction(() => { const o = document.querySelector('.ov.open'); return o && o.textContent.includes('Nari님을 다시 못 들어오게 할까요?'); }); await sleep(350);
  check((await topText(H)).includes('신청, 초대, 링크로도 들어오지 못해요. 그룹 설정에서 풀 수 있어요.') && !((await doc(`circles/${cid}`)).banned || []).length, '거절한 알림의 ‘다시 못 들어오게’: 먼저 물어봄', await topText(H));
  await noSideScroll(H, '다시 못 들어오게 확인 창'); await shotsAt(H, 'circle-ask-ban', 360, 640);
  await tap(H, '.ov.open [data-ok]'); await hasToast(H, 'Nari님은 다시 들어오지 못해요.');
  check((await doc(`circles/${cid}`)).banned.join() === nari, '확인하면 막은 사람 목록에 (멤버가 아닌 사람)');
  const longNick = '가나다라마바사아자차카타';
  await patch('profiles/long-1', { name: longNick, photo: '' }); await patch(`circles/${cid}/requests/long-1`, { name: longNick, photo: '', at: new Date() });
  await H.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await H.waitForFunction(n => { const b = document.querySelector('#view [data-action="circle-ask-no"][data-uid="long-1"]'); return b && b.textContent === '거절' && b.closest('.mem-row').textContent.includes(n); }, {}, longNick);
  const vp = H.viewport(); await H.setViewport({ ...vp, width: 360, height: 640 }); await sleep(300); await clearT(H);
  await tap(H, '#view [data-action="circle-ask-no"][data-uid="long-1"]'); await hasToast(H, `${longNick}님의 신청을 거절했어요.`); await sleep(300);
  const tb = await H.evaluate(() => { const t = document.querySelector('#toasts .toast'), b = t.querySelector('button'), a = t.getBoundingClientRect(), c = b.getBoundingClientRect(); return { fit: a.left >= 0 && a.right <= innerWidth && c.right <= a.right + .5 && b.scrollWidth <= b.clientWidth + 1, line: b.getClientRects().length === 1 && c.height < 60, h: Math.round(c.height), side: document.documentElement.scrollWidth - innerWidth }; });
  await H.setViewport(vp); await shotsAt(H, 'circle-ask-refused', 360, 640); await clearT(H);
  check(tb.fit && tb.line && tb.h >= 44 && tb.side <= 0, '거절 알림: 360px 에서 긴 이름이어도 버튼 글자가 넘치지 않음', tb);
  await N.evaluate(c => unaskCircle(c), cid);
  await patch(`circles/${cid}`, { banned: [nari] });
  for (const [what, c] of [['다시 못 들어오게 한 사람', cid], ['없는 그룹', 'z'.repeat(24)]]) {
    await quietDenied(async () => {
      await N.goto(`${BASE}?circle=${c}&t=회사 점심&by=${haru}&emu`, { waitUntil: 'domcontentloaded' }); await askSheet(N, '참가 신청 보내기');
      await tap(N, '.ov.open [data-cq="send"]'); await askSheet(N, '지금은 이 그룹에');
    });
    const t = await topText(N);
    check(t.includes(NO) && t.endsWith('확인') && !(await toasts(N)).includes('권한') && !((await doc(`users/${nari}`)).circleReqs || {})[c], `${what}: 똑같은 한 가지 문구, 기록도 남지 않음`, t);
    if (c === cid) { await clearT(N); await noSideScroll(N, '참가 신청 창(거절됨)'); await shotsAt(N, 'circle-ask-no', 360, 640); }
  }
  await patch(`circles/${cid}`, { banned: [] });
  await N.goto(`${BASE}?circle=abc&t=회사&emu`, { waitUntil: 'domcontentloaded' });
  await signedIn(N); await hasToast(N, '링크가 올바르지 않아요. 보낸 사람에게 새 링크를 받아 주세요.');
  check(await N.evaluate(() => !overlays.length && !pendingCircle() && location.search === '?emu'), '모양이 틀린 링크는 알리고 끝');
  await N.waitForFunction(() => CR.loaded);
  N.offline = true; await N.setOfflineMode(true); await N.waitForFunction(() => !navigator.onLine);
  await N.evaluate((c, u) => { setPendingCircle(c, { t: '회사 점심', by: u }); crSettle(); crSettle(); }, cid, haru);
  await hasToast(N, '인터넷에 연결되면 그룹 링크를 열게요.');
  check(await N.evaluate(() => !overlays.length && !!pendingCircle() && [...document.querySelectorAll('#toasts .toast')].filter(t => t.textContent.includes('그룹 링크를')).length === 1), '오프라인이면 한 번 알리고 링크를 기억');
  await quietDenied(async () => { await N.setOfflineMode(false); await askSheet(N, '그룹을 확인').catch(() => { }); await N.waitForFunction(() => document.querySelector('.ov.open [data-cq]')); });
  if (await N.$('.ov.open [data-cq="look"]')) await quietDenied(async () => { await sleep(1500); await tap(N, '.ov.open [data-cq="look"]'); }); // 연결이 막 돌아온 참이면 ‘다시 시도’
  await sleep(300); N.offline = false;
  await askSheet(N, '참가 신청 보내기');
  check(true, '다시 연결되면 신청 창을 엶');
  for (const st of ['gone', 'err']) { await closeSheets(N); await N.evaluate((c, s) => openCircleAsk(c, { t: '회사 점심' }, s), cid, st); await sleep(300); check(await N.evaluate(() => !!document.querySelector('.ov.open [role="alert"]')), `신청 창의 ${st === 'gone' ? '지워진 그룹' : '확인하지 못한 그룹'}: 화면 읽기에도 바로 알림`); }
  await closeSheets(N);

  /* ══════════ 신청한 그룹이 지워짐 (껍데기) ══════════ */
  const cid2 = await H.evaluate(() => createCircle('등산 모임'));
  await quietDenied(async () => { await N.goto(`${BASE}?circle=${cid2}&t=등산 모임&by=${haru}&emu`, { waitUntil: 'domcontentloaded' }); await askSheet(N, '참가 신청 보내기'); });
  await tap(N, '.ov.open [data-cq="send"]'); await hasToast(N, '참가 신청을 보냈어요.'); await noSheet(N);
  await patch(`circles/${cid2}/joins/${nari}`, { code: 'k'.repeat(24), at: new Date() });
  await patch(`circles/${cid2}`, { gone: true, memberUids: [] }, ['name', 'memo', 'owner', 'admins', 'banned']);
  await H.waitForFunction(c => !circleById(c), {}, cid2);
  await reload(N); await onHub(N); await hasToast(N, '신청한 등산 모임 그룹이 지워졌어요.');
  await until(async () => await gone(`circles/${cid2}/requests/${nari}`) && await gone(`circles/${cid2}/joins/${nari}`) && !((await doc(`users/${nari}`)).circleReqs || {})[cid2], '껍데기에 남은 내 것 정리');
  check(!(await N.$('#view .cir-row')) && !(await toasts(N)).includes('수락되지'), '신청한 그룹이 지워지면 알리고, 내 신청 · 들어온 기록 · 계정 문서의 기록을 지움');
  await N.goto(`${BASE}?circle=${cid2}&t=등산 모임&emu`, { waitUntil: 'domcontentloaded' });
  check((await askSheet(N, '지워진 그룹이에요.')).endsWith('확인'), '지워진 그룹의 링크를 열면 ‘지워진 그룹이에요.’');
  await closeSheets(N);
  for (const c of [ctxH, ctxJ, ctxS, ctxN]) await c.close();
}

/* ══════════════════ ③ 초대와 바로 들어오는 링크: 사람 골라 초대 · 받은 초대(들어가기 · 거절 · 쓸 수 없는 초대) · 초대 받지 않기 · 링크 켜기/끄기 · 링크로 들어오기 ══════════════════
 * 보미(Bomi, 그룹장) · 가온(Gaon, 보미의 친구 → 멤버 → 부그룹장) · 다미(Dami, 친구는 아니고 같은 모임) · 로운(Rowun, 링크로 처음 가입) */
async function invites(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, hasToast, helpText, topText, text,
    shots, shotsAt, noSideScroll, restGet, fields, mkGroup, sleep, denied, quietDenied, stubLogin, fits } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const gone = async path => (await restGet(path)).status === 404;
  const raw = async path => (await restGet(path)).doc.fields;
  const clearT = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const toasts = p => p.evaluate(() => document.querySelector('#toasts').textContent);
  const ready = p => p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
  const topHas = async (p, t) => { await p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.replace(/\s+/g, ' ').includes(t); }, {}, t); await sleep(350); return topText(p); };
  const noSheet = p => p.waitForFunction(() => !overlays.length && !document.querySelector('.ov'));
  const card = (p, c) => p.evaluate(c => { const e = document.querySelector(`#view [data-key="cib-${c}"]`); return e && { t: e.textContent.replace(/\s+/g, ' ').trim(), b: [...e.querySelectorAll('button')].map(b => (b.textContent.trim() || '⋯') + (b.disabled ? '(꺼짐)' : '')).join(), al: [...e.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || '').join('|') }; }, c);
  const picks = p => p.evaluate(() => ({ lbl: [...document.querySelectorAll('.ov.open [data-cpb] .fr-lbl')].map(e => e.textContent), rows: [...document.querySelectorAll('.ov.open [data-cp-u]')].map(b => `${b.querySelector('.t').firstChild.textContent}|${(b.querySelector('small') || { textContent: '' }).textContent}|${b.getAttribute('aria-checked')}${b.disabled ? '|꺼짐' : ''}`), foot: [...document.querySelectorAll('.ov.open [data-cpf] button')].map(b => b.textContent + (b.disabled ? '(꺼짐)' : '')).join() }));
  const pick = async (p, ...uids) => { for (const u of uids) await tap(p, `.ov.open [data-cp-u="${u}"]`); };
  const openPicker = async p => { await tap(p, '#fab'); await sheetReady(p, '.ov.open [data-ci="pick"]'); await tap(p, '.ov.open [data-ci="pick"]'); await p.waitForFunction(() => document.querySelector('.ov.open [data-cpb]') && FR.friends && !document.querySelector('.ov.open [data-key="cp-wait"]')); await sleep(350); };
  const send = async p => { await clearT(p); await tap(p, '.ov.open [data-cp="send"]'); };

  /* ══════════ 채비: 친구 · 같은 모임 ══════════ */
  const [ctxB, ctxG, ctxD, ctxR] = await Promise.all([1, 2, 3, 4].map(() => browser.createBrowserContext()));
  const login = async (ctx, as, tag) => { const p = await open(ctx, `${BASE}?emu&as=${as}`, tag); await signedIn(p); await onHub(p); await ready(p); const uid = await p.evaluate(() => myUid()); await until(() => doc(`profiles/${uid}`), `${as} 의 공개 프로필`); return [p, uid]; };
  const [B, bomi] = await login(ctxB, 'bomi', 'B'), [G, gaon] = await login(ctxG, 'gaon', 'G'), [D, dami] = await login(ctxD, 'dami', 'D');
  const now = new Date();
  await patch(`users/${bomi}/friends/${gaon}`, { name: 'Gaon', photo: '', at: now }); await patch(`users/${gaon}/friends/${bomi}`, { name: 'Bomi', photo: '', at: now });
  const gid = await mkGroup(B, { kind: 'meetup', 이름: '독서 모임', 시작일: '2027-03-06' });
  await B.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, gid);
  const ppl = { [bomi]: { name: 'Bomi', photo: '' }, [dami]: { name: 'Dami', photo: '' } };
  await patch(`groups/${gid}`, { memberUids: [bomi, dami], people: ppl });
  await B.waitForFunction((g, u) => (groupById(g).memberUids || []).includes(u), {}, gid, dami);
  await B.evaluate(() => { FR.friends = null; S.hub = true; render(); }); await onHub(B);

  /* ══════════ 그룹을 만든 직후: 사람 골라 초대 ══════════ */
  await tap(B, '[data-action="new-group"]'); await sheetReady(B, '.ov.open [data-new-circle]');
  await tap(B, '.ov.open [data-new-circle]'); await B.waitForSelector('.ov.open input[name="name"]');
  await B.type('.ov.open input[name="name"]', '회사 점심'); await tap(B, '.ov.open [data-ok]');
  await B.waitForFunction(() => S.circle && document.querySelector('.ov.open [data-cpb]') && FR.friends);
  const cid = await B.evaluate(() => S.circle), box = u => `users/${u}/inbox/c-${cid}`;
  await sleep(350);
  let pk = await picks(B);
  check((await topText(B)).startsWith('사람 골라 초대') && pk.lbl.join() === '친구 1명,같은 모임 사람 1명' && pk.rows.join() === 'Gaon||false,Dami|독서 모임|false' && pk.foot === '나중에,사람을 골라 주세요(꺼짐)',
    '그룹을 만들면 바로 사람 고르기: 친구 → 같은 모임 사람(어느 모임인지), 고르기 전에는 보내기가 꺼짐', pk);
  await tap(B, `.ov.open [data-cp-u="${gaon}"]`);
  pk = await picks(B);
  check(pk.rows[0] === 'Gaon||true' && pk.foot === '나중에,1명 초대하기', '고르면 몇 명인지', pk);
  await noSideScroll(B, '사람 골라 초대'); await shots(B, 'circle-pick'); await shotsAt(B, 'circle-pick', 360, 640);
  await tap(B, `.ov.open [data-cp-u="${gaon}"]`);
  check((await picks(B)).foot === '나중에,사람을 골라 주세요(꺼짐)', '다시 누르면 고른 것이 풀림');

  /* ── 친구 초대 (보내기 전에 보미의 공개 이름만 바꿔 둠: 받는 쪽이 어느 이름을 쓰는지 보려고) ── */
  await patch(`profiles/${bomi}`, { name: '봄이', photo: 'av:2' });
  await pick(B, gaon); await send(B);
  await hasToast(B, 'Gaon님에게 그룹 초대를 보냈어요.'); await noSheet(B);
  let iv = await raw(box(gaon));
  check(Object.keys(iv).sort().join() === 'at,circle,circleName,fromName,fromUid,type' && iv.type.stringValue === 'circleInvite' && iv.circle.stringValue === cid && iv.circleName.stringValue === '회사 점심' && iv.fromUid.stringValue === bomi && iv.fromName.stringValue === 'Bomi' && !!iv.at.timestampValue,
    '친구 초대 = 받는 사람 알림함의 c-<그룹> (여섯 칸, 시각은 서버)', iv);
  await inCircle(B, cid); await openPicker(B);
  pk = await picks(B);
  check(pk.rows[0] === 'Gaon|초대를 보냈어요|false' && pk.foot.startsWith('취소,'), '이 기기에서 보낸 초대는 표시되고, 다시 고를 수는 있음', pk);

  /* ── 친구가 아닌 같은 모임 사람 ── */
  await pick(B, dami); await send(B); await hasToast(B, 'Dami님에게 그룹 초대를 보냈어요.');
  iv = await raw(box(dami));
  check(iv.viaGroup.stringValue === gid && Object.keys(iv).length === 7, '친구가 아니면 함께 든 모임(viaGroup)을 붙여 보냄', iv);
  await closeSheets(B);

  /* ══════════ 가온: 받은 초대 → 들어가기 ══════════ */
  await G.waitForSelector(`#view [data-key="cib-${cid}"]`);
  await G.waitForFunction(c => document.querySelector(`#view [data-key="cib-${c}"]`).textContent.includes('봄이'), {}, cid);
  let cd = await card(G, cid);
  check(/^회사 점심그룹 ?봄?봄이님이 초대했어요/.test(cd.t) && cd.b === '⋯,거절,들어가기' && cd.al === '봄이님의 초대 메뉴|회사 점심 초대 거절|회사 점심 들어가기' && (await text(G, '#view [data-key="h-inbox"]')) === '받은 초대 1' && (await text(G, '#fr-badge')) === '1',
    '새로고침 없이 내 모임의 받은 초대: 보낸 사람 이름은 초대에 적힌 글자가 아니라 공개 프로필에서 · 머리 배지 1', cd);
  await clearT(G); await noSideScroll(G, '내 모임(받은 그룹 초대)'); await shots(G, 'circle-inv-card'); await shotsAt(G, 'circle-inv-card', 360, 640);
  await tap(G, `#view [data-key="cib-${cid}"] [data-action="inviter-menu"]`); await topHas(G, '이 사람의 초대 받지 않기');
  await G.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); [...o.querySelectorAll('button')].find(b => b.textContent.includes('이 사람의 초대')).click(); });
  const fb = await topHas(G, '초대를 받지 않을까요?');
  check(fb.includes('그룹 초대가 더는 오지 않고, 지금 온 그룹 초대도 지워요. 친구라서 모임 초대는 그대로 와요. 봄이님에게는 알리지 않아요.'), '친구의 초대를 받지 않으려 하면: 모임 초대는 그대로 온다고 알림', fb);
  await closeSheets(G);
  check(await gone(`users/${gaon}/blocks/${bomi}`) && !(await gone(box(gaon))), '취소하면 그대로');
  // 친구 목록을 확인하는 동안: 눌린 것이 보이고, 다시 눌러도 창이 겹치지 않음 · 그사이 화면을 옮기면 확인 창이 뜨지 않음
  await clearT(G);
  const slow = await G.evaluate(async (c, u) => {
    const real = loadFriends; let end; loadFriends = () => new Promise(r => { end = r; });
    openInviterMenu(u, '봄이'); await sleep(400);
    [...document.querySelectorAll('.ov.open button')].find(b => b.textContent.includes('이 사람의 초대')).click(); await sleep(400);
    const say = document.querySelector('#toasts').textContent; openInviterMenu(u, '봄이'); await sleep(50); const n = overlays.length;
    S.hub = false; end(); await sleep(500); const after = overlays.length; S.hub = true; loadFriends = real; render();
    return { say, n, after, t: document.querySelector('#toasts').textContent, k: CR.doing.size };
  }, cid, bomi);
  check(slow.say.includes('친구인지 확인하는 중…') && slow.n === 0 && slow.after === 0 && !slow.t.includes('확인하는 중') && !slow.k, '초대 받지 않기: 확인하는 동안 알리고, 겹쳐 열리지 않고, 다른 화면으로 갔으면 그만둠', slow);
  await tap(G, '#fr-btn'); await sheetReady(G, `.ov.open [data-cib-ok="${cid}"]`); await G.waitForSelector('.ov.open .fr-code');
  check(/^받은 초대 1/.test(await text(G, '.ov.open [data-fr]')) && (await text(G, `.ov.open [data-key="cib-${cid}"]`)).startsWith('회사 점심봄이님이 보낸 그룹 초대, '), '친구 창에도 같은 초대', await text(G, `.ov.open [data-key="cib-${cid}"]`));
  await noSideScroll(G, '친구 창(받은 그룹 초대)'); await shots(G, 'circle-inv-friends');
  await closeSheets(G); await clearT(G);
  await tap(G, `#view [data-action="circle-inv-ok"][data-cid="${cid}"]`);
  await inCircle(G, cid); await hasToast(G, '회사 점심 그룹에 들어갔어요.');
  check((await doc(`circles/${cid}`)).memberUids.join() === [bomi, gaon].join() && await gone(box(gaon)) && await gone(`circles/${cid}/requests/${gaon}`), '들어가기 → 수락 없이 멤버, 그 그룹이 열림 · 알림함과 신청이 남지 않음');
  await B.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-mem"] [data-key^="cm-"]').length === 2);
  check(await B.evaluate((c, u) => !sentInvTo(c)[u] && Object.keys(sentInvTo(c)).length === 1, cid, gaon), '멤버가 되면 보낸 표시를 지움');

  /* ── 보통 멤버에게는 운영진의 줄이 없음 · 화면을 속여도 규칙이 거절 ── */
  await tap(G, '#fab'); await sheetReady(G, '.ov.open .inv-link');
  const gh = await helpText(G);
  const forced = await denied(G, async (c, d, g) => {
    const { F, db } = FB, out = []; const n = overlays.length;
    openCirclePicker(c); openCircleLink(c); const same = overlays.length === n;
    const go = f => f().then(() => out.push('ok'), e => out.push(e.code));
    await go(() => F.setDoc(F.doc(db, 'users', d, 'inbox', `c-${c}`), { type: 'circleInvite', circle: c, circleName: '회사 점심', fromUid: myUid(), fromName: 'Gaon', at: F.serverTimestamp() }));
    await go(() => F.getDocFromServer(circleSub(c, 'secret', 'invite')));
    await go(() => F.setDoc(circleSub(c, 'secret', 'invite'), { code: 'k'.repeat(24), exp: 0, at: F.serverTimestamp() }));
    return { same, out: out.join() };
  }, cid, dami, gid);
  check(!(await G.$('.ov.open [data-key="ci-run"]')) && !gh.includes('사람 골라') && !gh.includes('바로 들어오는') && forced.same && forced.out === 'permission-denied,permission-denied,permission-denied', '보통 멤버: ‘사람 골라 초대’ · ‘바로 들어오는 링크’ 줄이 없고, 속여서 보내기 · 링크 읽기 · 켜기는 규칙이 거절', { gh, forced });
  await closeSheets(G);

  /* ══════════ 다미: 거절 ══════════ */
  await toHub(D); await D.waitForSelector(`#view [data-key="cib-${cid}"]`);
  await patch('profiles/cap-x', { name: '진짜이름', photo: '' });
  await patch(`users/${dami}/inbox/other-group`, { type: 'invite', group: 'other-group', groupName: '등산 모임', kind: 'meetup', fromUid: 'cap-x', fromName: '낯선이', at: new Date(Date.now() - 36e5) });
  await D.waitForFunction(() => document.querySelectorAll('#view .inv-card').length === 2);
  await D.waitForFunction(c => !document.querySelector(`#view [data-key="cib-${c}"]`).textContent.includes('이름 확인 중'), {}, cid);
  const two = await D.evaluate(() => ({ h: document.querySelector('#view [data-key="h-inbox"]').textContent.replace(/\s+/g, ' ').trim(), k: [...document.querySelectorAll('#view .inv-card')].map(e => e.querySelector('b').textContent).join(), bdg: document.querySelector('#fr-badge').textContent }));
  check(two.h === '받은 초대 2' && two.k === '회사 점심,등산 모임' && two.bdg === '2', '모임 초대와 그룹 초대가 시간순으로 함께 · 제목과 배지의 수는 합', two);
  await D.waitForFunction(() => document.querySelector('#view [data-key="ib-other-group"]').textContent.includes('진짜이름')); // 모임 초대의 ⋯도 이름을 읽은 뒤에
  check(await D.$$eval('#view .inv-card [data-action="inviter-menu"]', b => b.length === 2), '친구가 아닌 사람이 보낸 모임 초대에도 ⋯');
  const ibOf = () => D.$eval('#view [data-key="ib-other-group"]', e => e.textContent.replace(/\s+/g, ' ').trim());
  const ib = await D.evaluate(() => { // 이름을 읽는 동안의 모습은 그 순간의 그림으로
    const cut = () => { const d = document.createElement('div'); d.innerHTML = hubTopHTML(); const c = d.querySelector('[data-key="ib-other-group"]'), f = document.createElement('div'); f.innerHTML = friendsHTML(); const r = f.querySelector('[data-key="ib-other-group"]') || f; return { t: c.textContent.replace(/\s+/g, ' ').trim(), m: !!c.querySelector('[data-action="inviter-menu"]'), al: (c.querySelector('[data-action="inviter-menu"]') || { ariaLabel: '' }).ariaLabel, f: r.textContent.replace(/\s+/g, ' ') }; };
    const now = cut(), p = PPL.map.get('cap-x'), q = FR.profiles.get('cap-x'); PPL.map.delete('cap-x'); FR.profiles.delete('cap-x');
    const wait = cut(); PPL.gone.add('cap-x'); const lost = cut(); PPL.gone.delete('cap-x'); if (p) PPL.map.set('cap-x', p); if (q) FR.profiles.set('cap-x', q);
    return { now, wait, lost };
  });
  check(ib.now.t.includes('진짜이름님이 초대했어요') && !ib.now.t.includes('낯선이') && ib.now.al === '진짜이름님의 초대 메뉴' && ib.now.f.includes('진짜이름님이 초대, ') && (await ibOf()).includes('진짜이름'), '친구가 아닌 사람의 모임 초대: 이름은 초대에 적힌 글자가 아니라 공개 프로필에서 (내 모임 · 친구 창)', ib.now);
  check(ib.wait.t.includes('이름 확인 중') && !ib.wait.t.includes('초대했어요') && !ib.wait.m && !ib.wait.f.includes('낯선이') && ib.wait.f.includes('모임 초대') && ib.lost.t.includes('탈퇴한 사람이 초대했어요') && !ib.lost.t.includes('낯선이') && ib.lost.m, '읽는 동안에는 이름을 비우고 ⋯도 아직 없음 · 프로필이 없으면 그룹 초대와 같은 말', ib);
  // 받은 초대가 있는 그룹을 남이 꾸민 링크로 열어도 이름과 보낸 사람은 그 초대에서
  await quietDenied(async () => { await D.evaluate(c => openCircleAsk(c, { t: '가짜 모임', by: 'cap-x' }, 'check'), cid); await topHas(D, '봄이님이 초대했어요'); });
  const forged = await topText(D);
  check(forged.includes('회사 점심봄이님이 초대했어요') && !forged.includes('가짜 모임') && !forged.includes('진짜이름'), '초대가 온 그룹의 링크를 열면 링크의 글자 대신 초대의 그룹 이름과 보낸 사람', forged);
  await shotsAt(D, 'circle-ask-inv', 360, 640); await closeSheets(D);
  await clearT(D); await shots(D, 'circle-inv-two');
  await tap(D, `#view [data-action="circle-inv-no"][data-cid="${cid}"]`); await hasToast(D, '회사 점심 그룹 초대를 거절했어요.');
  await until(() => gone(box(dami)), '거절한 초대');
  check(!(await card(D, cid)) && (await text(D, '#fr-badge')) === '1' && !(await doc(`circles/${cid}`)).memberUids.includes(dami), '거절: 초대만 없어지고 배지가 줄어듦');

  /* ══════════ 쓸 수 없게 된 초대 → 참가 신청 ══════════ */
  await patch(`circles/${cid}`, { admins: [gaon] });
  await patch(`groups/${gid}`, { memberUids: [bomi, dami, gaon], people: { ...ppl, [gaon]: { name: 'Gaon', photo: '' } } });
  await G.waitForFunction(g => !!groupById(g), {}, gid); await G.evaluate(c => showCircle(c), cid); await inCircle(G, cid);
  await G.waitForFunction(() => isCircleRun(curCircle()));
  await openPicker(G); pk = await picks(G);
  check(pk.rows.join().includes('Bomi|이미 그룹에 있어요|false|꺼짐') || pk.rows.join().includes('봄이|이미 그룹에 있어요|false|꺼짐'), '이미 멤버인 사람은 고를 수 없음', pk);
  await pick(G, dami); await send(G); await hasToast(G, 'Dami님에게 그룹 초대를 보냈어요.'); await closeSheets(G);
  await D.waitForSelector(`#view [data-key="cib-${cid}"]`);
  await patch(`circles/${cid}`, { admins: [] });
  await clearT(D);
  await quietDenied(async () => { await tap(D, `#view [data-action="circle-inv-ok"][data-cid="${cid}"]`); await D.waitForSelector(`#view [data-key="cib-${cid}"] [data-action="circle-inv-ask"]`); });
  cd = await card(D, cid);
  check(cd.t === '회사 점심그룹 이 초대로는 지금 들어갈 수 없어요 지우기참가 신청 보내기' && !(await gone(box(dami))) && !(await toasts(D)).includes('권한') && !(await doc(`circles/${cid}`)).memberUids.includes(dami), '보낸 사람이 부그룹장에서 물러난 초대: 들어가지지 않고 그 자리에서 참가 신청으로 (초대는 그대로)', cd);
  await clearT(D); await noSideScroll(D, '내 모임(쓸 수 없는 초대)'); await shots(D, 'circle-inv-dead'); await shotsAt(D, 'circle-inv-dead', 360, 640);
  await tap(D, '#fr-btn'); await sheetReady(D, `.ov.open [data-cib-ask="${cid}"]`); await noSideScroll(D, '친구 창(쓸 수 없는 초대)'); await closeSheets(D);
  await tap(D, `#view [data-action="circle-inv-ask"][data-cid="${cid}"]`); await hasToast(D, '참가 신청을 보냈어요.');
  await until(() => gone(box(dami)), '신청으로 바뀐 초대');
  check((await doc(`circles/${cid}/requests/${dami}`)).by === gaon && !(await card(D, cid)) && (await text(D, '#view .cir-row [data-action="circle-ask"]')).includes('신청함'), '참가 신청이 가고(by = 초대한 사람) 초대는 없어짐');
  // 보미의 고르기 창: 신청하고 기다리는 사람 · 다시 못 들어오게 한 사람
  await patch(`users/${bomi}/friends/inv-ban`, { name: '막힌이', photo: '', at: now });
  await patch(`circles/${cid}`, { banned: ['inv-ban'] });
  await B.evaluate(() => { FR.friends = null; CR.asks = { cid: '', list: null, err: false, busy: false, at: 0 }; });
  await openPicker(B); await B.waitForFunction(() => document.querySelector('.ov.open [data-cpb]').textContent.includes('참가 신청을 보냈어요'));
  pk = await picks(B);
  check(pk.rows.includes('Dami|참가 신청을 보냈어요|false|꺼짐') && pk.rows.includes('막힌이|다시 못 들어오게 한 사람이에요|false|꺼짐') && pk.rows.includes('Gaon|이미 그룹에 있어요|false|꺼짐'), '신청하고 기다리는 사람 · 다시 못 들어오게 한 사람 · 멤버는 까닭과 함께 꺼짐', pk);
  await closeSheets(B);
  await D.evaluate(c => unaskCircle(c), cid);
  await B.evaluate(() => loadCircleAsks(curCircle(), { force: true }));

  /* ══════════ 이 사람의 초대 받지 않기 → 풀기 ══════════ */
  await patch(`users/${bomi}/friends/inv-f1`, { name: '친구하나', photo: '', at: now }); await patch(`users/inv-f1/friends/${bomi}`, { name: 'Bomi', photo: '', at: now });
  await B.evaluate(() => { FR.friends = null; });
  await openPicker(B); await pick(B, dami); await send(B); await hasToast(B, 'Dami님에게 그룹 초대를 보냈어요.'); await closeSheets(B);
  await patch(`users/${dami}/inbox/${gid}x`, { type: 'invite', group: `${gid}x`, groupName: '영화 모임', kind: 'meetup', fromUid: bomi, fromName: 'Bomi', at: now });
  await D.waitForSelector(`#view [data-key="cib-${cid}"]`); await D.waitForFunction(() => document.querySelectorAll('#view .inv-card').length === 3); await clearT(D);
  await D.waitForSelector(`#view [data-key="cib-${cid}"] [data-action="inviter-menu"]`);
  await tap(D, `#view [data-key="cib-${cid}"] [data-action="inviter-menu"]`);
  check((await topHas(D, '이 사람의 초대 받지 않기')).startsWith('봄이'), '⋯ → 보낸 사람 이름과 ‘이 사람의 초대 받지 않기’', await topText(D));
  await D.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); [...o.querySelectorAll('button')].find(b => b.textContent.includes('이 사람의 초대')).click(); });
  const bt = await topHas(D, '초대를 받지 않을까요?');
  check(bt.includes('봄이님의 초대를 받지 않을까요?') && bt.includes('그룹 초대와 모임 초대가 더는 오지 않고, 지금 온 초대도 지워요. 봄이님에게는 알리지 않아요.'), '확인 창: 무엇이 오지 않는지 (친구가 아닐 때)', bt);
  await shotsAt(D, 'circle-block-ask', 360, 640);
  await D.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); [...o.querySelectorAll('button')].find(b => b.textContent === '받지 않기').click(); });
  await hasToast(D, '봄이님의 초대를 받지 않아요. 친구 창에서 풀 수 있어요.');
  const bl = await raw(`users/${dami}/blocks/${bomi}`);
  check(Object.keys(bl).join() === 'at' && !!bl.at.timestampValue && await gone(box(dami)) && await gone(`users/${dami}/inbox/${gid}x`) && !(await gone(`users/${dami}/inbox/other-group`)) && !(await card(D, cid)), '막음 기록 하나(시각만) · 그 사람이 보낸 그룹 초대와 모임 초대만 없어지고 다른 초대는 그대로');
  await openPicker(B); await pick(B, dami); await send(B); await hasToast(B, '초대를 보내지 못했어요. 신청 링크를 보내 주세요.').catch(() => { });
  await sleep(300);
  let tb = await toasts(B);
  check(tb.includes('초대를 보내지 못했어요. 신청 링크를 보내 주세요.') && !/권한|막|받지 않/.test(tb) && await gone(box(dami)) && await B.evaluate(() => !!document.querySelector('.ov.open [data-cpb]')), '보낸 쪽: 까닭 없이 한 가지 문구만, 창은 그대로 · 받는 쪽에는 오지 않음', tb);
  await pick(B, 'inv-f1'); await send(B); await hasToast(B, '신청 링크를 보내 주세요.');
  tb = await toasts(B);
  check(tb.includes('친구하나님에게 보냈어요. Dami님에게는 보내지 못했어요. 신청 링크를 보내 주세요.') && !(await gone(box('inv-f1'))), '일부만 갔을 때', tb);
  await closeSheets(B);
  await clearT(D); await tap(D, '#fr-btn'); await sheetReady(D, '.ov.open [data-fr="blocks"]'); await D.waitForSelector('.ov.open .fr-code');
  check((await text(D, '.ov.open [data-fr="blocks"]')) === '초대를 받지 않는 사람1명' && await D.evaluate(() => document.querySelector('.ov.open [data-fr]').lastElementChild.dataset.key === 'l-bl'), '친구 창 맨 아래 ‘초대를 받지 않는 사람 1명’');
  await noSideScroll(D, '친구 창(받지 않는 사람)'); await D.$eval('.ov.open .sheet-b', e => { e.scrollTop = 1e6; }); await shots(D, 'circle-block-row');
  await tap(D, '.ov.open [data-fr="blocks"]'); await topHas(D, '풀기');
  check((await topText(D)).includes('봄이풀기'), '목록: 이름과 풀기', await topText(D));
  await noSideScroll(D, '초대를 받지 않는 사람'); await shotsAt(D, 'circle-blocks', 360, 640);
  await tap(D, '.ov.open [data-unblock]'); await hasToast(D, '봄이님의 초대를 다시 받아요.');
  check(await gone(`users/${dami}/blocks/${bomi}`) && (await topText(D)).includes('초대를 받지 않는 사람이 없어요.'), '풀기 → 기록이 없어짐');
  await closeSheets(D);
  await openPicker(B); await pick(B, dami); await send(B); await hasToast(B, 'Dami님에게 그룹 초대를 보냈어요.'); await closeSheets(B);
  await D.waitForSelector(`#view [data-key="cib-${cid}"]`);
  check(!(await gone(box(dami))), '풀면 다시 옴');
  // 켠 뒤 한 번: 모임이 하나라 바로 그 모임이 열린 사람
  const D2 = await open(ctxD, `${BASE}?emu&as=dami`, 'D2');
  await signedIn(D2); await D2.waitForFunction(k => !S.hub && S.trip === k, {}, gid);
  await hasToast(D2, '받은 그룹 초대가 1개 있어요.');
  await tap(D2, '#toasts button'); await sheetReady(D2, `.ov.open [data-cib-ok="${cid}"]`);
  check(true, '모임이 바로 열린 사람에게 받은 초대를 한 번 알리고 ‘보기’는 친구 창');
  await D2.close();
  // 고르기 창에 모임을 넘기면 그 모임 사람이 모두 골라진 채
  await tap(B, '#back'); await onHub(B); await B.evaluate((c, g) => { showCircle(c); openCirclePicker(c, { from: g }); }, cid, gid);
  await topHas(B, '독서 모임'); pk = await picks(B);
  check(pk.lbl[0].startsWith('독서 모임 멤버 ') && pk.rows.includes('Dami|초대를 보냈어요|true') && pk.rows.filter(x => x.includes('|true')).length === 1 && pk.foot === '취소,1명 초대하기', '모임에서 고르기: 그 모임 사람이 맨 위에 골라진 채 (멤버는 빼고)', pk);
  await closeSheets(B); await inCircle(B, cid);
  await tap(D, `#view [data-action="circle-inv-no"][data-cid="${cid}"]`); await until(() => gone(box(dami)), '거절한 초대');

  /* ══════════ 바로 들어오는 링크: 켜기 · 기한 · 새로 만들기 · 끄기 ══════════ */
  const sec = `circles/${cid}/secret/invite`;
  await B.evaluate(() => { window.shared = []; window.copied = []; navigator.share = async d => { shared.push(d); }; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { copied.push(t); } } }); });
  await clearT(B); await tap(B, '#fab'); await sheetReady(B, '.ov.open [data-ci="link"]');
  await B.waitForFunction(() => document.querySelector('.ov.open [data-ci="link"] .d'));
  check((await text(B, '.ov.open [data-key="ci-run"]')) === '사람 골라 초대 바로 들어오는 링크꺼짐', '초대 창의 운영진 줄 둘 · 링크는 꺼짐');
  const bh = await helpText(B);
  check(bh.includes('사람 골라 초대친구와 같은 모임 사람에게 초대를 보내요.') && bh.includes('링크를 아는 사람은 수락 없이 들어와요. 함께할 사람에게만 보내 주세요.'), '초대 창 도움말의 운영진 두 줄', bh);
  await noSideScroll(B, '그룹 초대 창(운영진)'); await shots(B, 'circle-invite-run'); await shotsAt(B, 'circle-invite-run', 360, 640);
  await tap(B, '.ov.open [data-ci="link"]'); await topHas(B, '링크 켜기');
  check((await topText(B)).endsWith('링크 켜기수락 없이 들어와요') && await B.$eval('.ov.open [data-cl="sw"]', b => b.getAttribute('aria-checked') === 'false'), '꺼진 동안에는 스위치만', await topText(B));
  await tap(B, '.ov.open [data-cl="sw"]'); await hasToast(B, '바로 들어오는 링크를 켰어요. 7일 동안 쓸 수 있어요.');
  let s1 = await raw(sec); const week = 7 * 864e5;
  check(Object.keys(s1).sort().join() === 'at,code,exp' && /^[\w-]{20,64}$/.test(s1.code.stringValue) && Math.abs(Number(s1.exp.integerValue) - Date.now() - week) < 12e4 && !!s1.at.timestampValue, '켜기 = secret/invite { code, exp 7일 뒤, at 서버 시각 }', { ...s1, code: '…' });
  const direct = `${BASE}?circle=${cid}.${s1.code.stringValue}&t=${encodeURIComponent('회사 점심').replace(/%20/g, '+')}`;
  await sleep(300); await tap(B, '.ov.open [data-cl="share"]'); await tap(B, '.ov.open [data-cl="copy"]'); await hasToast(B, '바로 들어오는 링크를 복사했어요.');
  const sh = await B.evaluate(() => ({ s: shared[0], c: copied[0] }));
  check(sh.c === direct && sh.s.url === direct && sh.s.text === '회사 점심 그룹에 초대해요.', '공유 글과 주소(?circle=<그룹>.<코드>&t=이름, 보낸 사람은 없음)', sh.s.text);
  const lh = await helpText(B);
  check(lh.includes('링크를 아는 사람은 누구나 바로 멤버가 돼요.') && lh.includes('부그룹장이 빠지거나 해제되면 링크가 꺼져요.'), '링크 창의 ? 도움말', lh);
  await clearT(B); await noSideScroll(B, '바로 들어오는 링크 창'); await shots(B, 'circle-link'); await shotsAt(B, 'circle-link', 360, 640);
  await tap(B, '.ov.open [data-exp="0"]'); await hasToast(B, '바로 들어오는 링크를 기한 없이 써요.');
  let s2 = await raw(sec);
  check(s2.exp.integerValue === '0' && s2.code.stringValue === s1.code.stringValue && s2.at.timestampValue === s1.at.timestampValue, '기한만 바꾸면 코드와 만든 때는 그대로');
  await clearT(B); await tap(B, '.ov.open [data-cl="renew"]'); await topHas(B, '링크를 새로 만들까요?');
  await B.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); [...o.querySelectorAll('button')].find(b => b.textContent === '새로 만들기').click(); });
  await hasToast(B, '새 링크를 만들었어요.');
  const s3 = await raw(sec);
  check(s3.code.stringValue !== s1.code.stringValue && s3.at.timestampValue > s1.at.timestampValue && s3.exp.integerValue === '0', '새로 만들기: 코드와 만든 때가 바뀌고 기한은 그대로');
  const direct2 = direct.replace(s1.code.stringValue, s3.code.stringValue);
  await sleep(350);
  check((await B.evaluate(() => CR.link.v.code)) === s3.code.stringValue && (await text(B, '.ov.open [data-key="cl-url"]')).includes(s3.code.stringValue), '창의 주소도 새 링크');

  /* ══════════ 로운: 링크로 처음 옴 ══════════ */
  const R = await open(ctxR, `${direct2}&emu`, 'R');
  await R.waitForSelector('#gate:not([hidden]) .gate-inv');
  check((await text(R, '.gate-inv')) === '회사 점심 그룹에 초대받았어요로그인하면 들어갈 수 있어요 초대' && await R.evaluate(() => location.search === '?emu'), '로그인 전: 초대 티켓 · 코드는 주소에서 지움', await text(R, '.gate-inv'));
  await noSideScroll(R, '로그인 화면(바로 들어오는 링크)'); await fits(R, '로그인 화면(바로 들어오는 링크)'); await shotsAt(R, 'gate-circle-link', 360, 640);
  await stubLogin(R, { as: 'rowun', name: 'Rowun', delay: 20 });
  await tap(R, '#gate [data-action="login"]'); await R.waitForSelector('#gate form[data-welcome] input[name="nick"]'); await sleep(300);
  await R.evaluate(() => document.querySelector('#gate form[data-welcome]').requestSubmit());
  let rt = await topHas(R, '들어가면 그룹 멤버에게');
  const rowun = await R.evaluate(() => myUid());
  check(rt.replace('들어가기 회사', '들어가기회사') === '그룹 들어가기회사 점심들어가면 그룹 멤버에게 내 이름과 프로필 사진이 보여요.취소들어가기' && !(await doc(`circles/${cid}`)).memberUids.includes(rowun), '로그인하면 한 번 물어봄 (열기만 해서는 들어가지 않음)', rt);
  check(await R.evaluate(() => { const s = document.querySelector('.ov.open .sheet').getBoundingClientRect(), x = document.querySelector('.ov.open .sheet-h .x').getBoundingClientRect(); return s.right - x.right < 24; }), '도움말이 없는 동안에도 닫기 버튼은 오른쪽 끝');
  await clearT(R); await noSideScroll(R, '그룹 들어가기 창'); await shots(R, 'circle-enter'); await shotsAt(R, 'circle-enter', 360, 640);
  await tap(R, '.ov.open [data-cq="enter"]'); await inCircle(R, cid); await hasToast(R, '회사 점심 그룹에 들어갔어요.');
  const jn = await raw(`circles/${cid}/joins/${rowun}`);
  check((await doc(`circles/${cid}`)).memberUids.join() === [bomi, gaon, rowun].join() && Object.keys(jn).sort().join() === 'at,code' && jn.code.stringValue === s3.code.stringValue && !(await gone(sec)), '들어가기 → 바로 멤버, 들어온 기록(joins)에 코드 · 링크는 그대로 켜져 있음');
  await clearT(R); await R.goto(`${direct2}&emu`, { waitUntil: 'domcontentloaded' }); await signedIn(R); await inCircle(R, cid); await hasToast(R, '이미 들어가 있는 그룹이에요.');
  check(await R.evaluate(() => !overlays.length), '이미 멤버가 열면 창 없이 그 그룹');

  /* ══════════ 옛 코드 · 기한이 지난 링크 → 참가 신청 ══════════ */
  for (const [what, url, prep] of [['새로 만들기 전의 옛 링크', direct, null], ['기한이 지난 링크', direct2, () => patch(sec, { exp: Date.now() - 6e4 })]]) {
    if (prep) await prep();
    await D.goto(`${url}&emu`, { waitUntil: 'domcontentloaded' }); await topHas(D, '들어가면 그룹 멤버에게');
    await quietDenied(async () => { await tap(D, '.ov.open [data-cq="enter"]'); await topHas(D, '이 링크로는 지금'); });
    const t = await topText(D);
    check(t.startsWith('참가 신청') && t.includes('이 링크로는 지금 들어갈 수 없어요. 참가 신청은 보낼 수 있어요.') && t.endsWith('취소참가 신청 보내기') && !(await toasts(D)).includes('권한') && !(await doc(`circles/${cid}`)).memberUids.includes(dami) && await gone(`circles/${cid}/joins/${dami}`), `${what}: 들어가지지 않고 같은 창에서 참가 신청으로 (기록도 남지 않음)`, t);
    if (!prep) { await clearT(D); await noSideScroll(D, '들어갈 수 없는 링크'); await shotsAt(D, 'circle-link-no', 360, 640); await closeSheets(D); }
  }
  await tap(D, '.ov.open [data-cq="send"]'); await hasToast(D, '참가 신청을 보냈어요.');
  check((await doc(`circles/${cid}/requests/${dami}`)).name === 'Dami', '그 창에서 바로 참가 신청');
  await patch(sec, { exp: Date.now() + week });
  await D.goto(`${direct2}&emu`, { waitUntil: 'domcontentloaded' }); await topHas(D, '들어가면 그룹 멤버에게');
  await tap(D, '.ov.open [data-cq="enter"]'); await inCircle(D, cid);
  await until(async () => !((await doc(`users/${dami}`)).circleReqs || {})[cid], '신청한 기록 정리');
  check(await gone(`circles/${cid}/requests/${dami}`) && (await doc(`circles/${cid}`)).memberUids.includes(dami), '신청하고 기다리던 사람이 살아 있는 링크로 들어오면 신청과 기록도 같이 없어짐');

  /* ── 기한이 지난 모습 · 불러오지 못함 · 끄기 ── */
  await patch(sec, { exp: Date.now() - 6e4 });
  await closeSheets(B); await clearT(B); await tap(B, '#fab'); await sheetReady(B, '.ov.open [data-ci="link"]');
  await B.waitForFunction(() => /지났/.test((document.querySelector('.ov.open [data-ci="link"] .d') || { textContent: '' }).textContent));
  await tap(B, '.ov.open [data-ci="link"]'); const xt = await topHas(B, '링크 기한이 지났어요. 기한을 다시 정하면 쓸 수 있어요.');
  await noSideScroll(B, '바로 들어오는 링크(기한 지남)'); await shotsAt(B, 'circle-link-dead', 360, 640);
  const lnk = () => B.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(), off = s => [...o.querySelectorAll(s)].map(b => (b.disabled ? '꺼짐' : '켜짐')).join(); return `${off('.inv-btns button')}|${off('[data-cl="sw"]')}|${off('[data-exp="7"]')}|${off('[data-cl="renew"]')}`; });
  check((await lnk()) === '꺼짐,꺼짐|켜짐|켜짐|켜짐', '기한이 지난 링크는 공유와 복사가 꺼지고, 스위치 · 기한 · 새로 만들기는 그대로', await lnk());
  await tap(B, '.ov.open [data-exp="7"]'); await hasToast(B, '바로 들어오는 링크를 7일 동안 쓸 수 있어요.');
  check(Number((await raw(sec)).exp.integerValue) > Date.now() + week - 12e4 && !(await topText(B)).includes('지났어요'), '기한이 지난 링크: 안내, 7일을 다시 누르면 살아남', xt);
  check((await lnk()) === '켜짐,켜짐|켜짐|켜짐|켜짐', '기한을 다시 정하면 공유와 복사가 켜짐', await lnk());
  const mem0 = (await doc(`circles/${cid}`)).memberUids;
  await patch(`circles/${cid}`, { memberUids: mem0.concat(Array.from({ length: 50 - mem0.length }, (_, i) => `cap-u${i}`)) });
  await topHas(B, '멤버가 50명이라 더 들어올 수 없어요.');
  check((await lnk()) === '꺼짐,꺼짐|켜짐|켜짐|켜짐', '멤버가 50명이면 초대 창과 같은 안내 · 공유와 복사가 꺼짐', await lnk());
  await clearT(B); await shotsAt(B, 'circle-link-full', 360, 640);
  await patch(`circles/${cid}`, { memberUids: mem0 }); await B.waitForFunction(() => !document.querySelector('.ov.open [data-key="cl-full"]'));
  // 다른 운영진이 그새 새로 만든 링크: 기한을 바꾸려 하면 그 링크를 건드리지 않고 새 링크를 보여 줌
  const mine = await raw(sec), newer = 'n'.repeat(24); await patch(sec, { code: newer, at: new Date() }); await clearT(B);
  await quietDenied(async () => { await tap(B, '.ov.open [data-exp="0"]'); await hasToast(B, '링크를 바꾸지 못했어요. 다시 확인해 주세요.'); await B.waitForFunction(c => document.querySelector('.ov.open [data-key="cl-url"]').textContent.includes(c), {}, newer); });
  const kept2 = await raw(sec);
  check(kept2.code.stringValue === newer && kept2.exp.integerValue === mine.exp.integerValue, '다른 운영진이 그새 새로 만든 링크의 기한은 바꾸지 않고, 창에 새 링크를 보여 줌');
  B.offline = true; await B.setOfflineMode(true); await B.waitForFunction(() => !navigator.onLine);
  await B.evaluate(c => { CR.link = { cid: '', st: 'wait', v: null, at: 0, busy: false }; return loadCircleLink(c, { force: true }); }, cid);
  check((await topHas(B, '링크를 불러오지 못했어요.')).endsWith('다시 시도'), '못 불러오면 꺼진 것처럼 보이지 않고 ‘다시 시도’');
  await B.setOfflineMode(false); await B.waitForFunction(() => navigator.onLine); await sleep(300); B.offline = false;
  for (let i = 0; i < 20 && !(await B.$('.ov.open [data-key="cl-url"]')); i++) { const b = await B.$('.ov.open [data-cl="retry"]'); if (b) await B.evaluate(() => document.querySelector('.ov.open [data-cl="retry"]').click()); await sleep(700); }
  await B.waitForSelector('.ov.open [data-key="cl-url"]'); await clearT(B);
  // 다른 운영진이 그새 끈 링크: 기한을 바꾸려 하면 되살리지 않고 다시 읽음
  const off0 = await raw(sec); await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/${sec}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  await quietDenied(async () => { await tap(B, '.ov.open [data-exp="0"]'); await hasToast(B, '링크를 바꾸지 못했어요. 다시 확인해 주세요.'); await B.waitForFunction(() => document.querySelector('.ov.open [data-cl="sw"]').getAttribute('aria-checked') === 'false'); });
  check(await gone(sec) && !(await B.$('.ov.open [data-key="cl-url"]')), '다른 운영진이 그새 끈 링크의 기한을 바꾸면 다시 살리지 않고 꺼진 모습으로');
  await patch(sec, { code: off0.code.stringValue, exp: Date.now() + week, at: new Date(off0.at.timestampValue) });
  await B.evaluate(c => loadCircleLink(c, { force: true }), cid); await B.waitForSelector('.ov.open [data-key="cl-url"]'); await clearT(B);
  await tap(B, '.ov.open [data-cl="sw"]'); check((await topHas(B, '바로 들어오는 링크를 끌까요?')).includes('다시 켜면 새 링크가 만들어져요.'), '끄기 전에 물어봄');
  await B.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); [...o.querySelectorAll('button')].find(b => b.textContent === '끄기').click(); });
  await hasToast(B, '바로 들어오는 링크를 껐어요.');
  check(await gone(sec), '끄기 → 문서가 없어짐');
  await sleep(350); await clearT(B); await tap(B, '.ov.open [data-cl="sw"]'); await hasToast(B, '바로 들어오는 링크를 켰어요.');
  check((await raw(sec)).code.stringValue !== s3.code.stringValue, '다시 켜면 옛 코드가 아니라 새 코드');
  // 내 창에는 꺼져 있는데 다른 운영진이 그새 켬: 덮지 않고 그 링크를 보여 줌
  const wipe1 = () => fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/${sec}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  await wipe1(); await B.evaluate(c => loadCircleLink(c, { force: true }), cid); await B.waitForFunction(() => document.querySelector('.ov.open [data-cl="sw"]').getAttribute('aria-checked') === 'false');
  const other = 'o'.repeat(24); await patch(sec, { code: other, exp: 0, at: new Date() }); await clearT(B);
  await tap(B, '.ov.open [data-cl="sw"]'); await hasToast(B, '바로 들어오는 링크가 이미 켜져 있어요.');
  check((await raw(sec)).code.stringValue === other && (await text(B, '.ov.open [data-key="cl-url"]')).includes(other), '다른 운영진이 이미 켠 링크는 덮지 않고 그 링크를 보여 줌');
  await closeSheets(B);

  /* ── 지워진 그룹의 초대 ── */
  const cid2 = await B.evaluate(() => createCircle('등산 모임'));
  await B.waitForFunction(c => !!circleById(c), {}, cid2);
  await patch(`users/${rowun}/inbox/c-${cid2}`, { type: 'circleInvite', circle: cid2, circleName: '등산 모임', fromUid: bomi, fromName: 'Bomi', at: new Date() });
  await patch(`circles/${cid2}`, { gone: true, memberUids: [] }, ['name', 'memo', 'owner', 'admins', 'banned']);
  await toHub(R); await R.waitForSelector(`#view [data-key="cib-${cid2}"] [data-action="circle-inv-ok"]`); await clearT(R);
  await quietDenied(async () => { await tap(R, `#view [data-action="circle-inv-ok"][data-cid="${cid2}"]`); await hasToast(R, '지워진 그룹이에요.'); });
  await until(() => gone(`users/${rowun}/inbox/c-${cid2}`), '지워진 그룹의 초대');
  check(!(await card(R, cid2)) && await R.$eval('#fr-badge', b => b.hidden), '지워진 그룹의 초대: 알리고 초대를 지움');
  // 이미 멤버인 그룹의 초대는 조용히 없어짐
  await clearT(R); await patch(`users/${rowun}/inbox/c-${cid}`, { type: 'circleInvite', circle: cid, circleName: '회사 점심', fromUid: bomi, fromName: 'Bomi', at: new Date() });
  await until(() => gone(`users/${rowun}/inbox/c-${cid}`), '이미 멤버인 그룹의 초대');
  check(!(await card(R, cid)) && !(await toasts(R)), '이미 멤버인 그룹의 초대는 보이지 않고 조용히 지워짐');

  /* ── 만드는 동안 ? 도움말을 열어도 그룹 화면으로 · 창 둘을 닫은 뒤의 ‘뒤로’ ── */
  await toHub(B); await clearT(B);
  await B.evaluate(() => openNewCircle()); await sheetReady(B, '.ov.open input[name="name"]'); await B.type('.ov.open input[name="name"]', '도움말 그룹');
  await B.evaluate(async () => {
    const real = createCircle; let go; const gate = new Promise(r => { go = r; }); window.letGo = () => { createCircle = real; go(); };
    createCircle = async n => { await gate; return real(n); };
    document.querySelector('.ov.open [data-ok]').click(); document.querySelector('.ov.open [data-help="new-circle"]').click(); await sleep(400);
  });
  check(await B.evaluate(() => overlays.length === 2), '만드는 동안 도움말을 열 수 있음');
  await B.evaluate(() => letGo()); await B.waitForFunction(() => S.circle && curCircle() && curCircle().name === '도움말 그룹' && overlays.length === 1);
  await sheetReady(B, '.ov.open [data-cp-u]'); const cidH = await B.evaluate(() => S.circle);
  check(!(await B.$('.ov input[name="name"]')) && await B.evaluate(() => document.querySelectorAll('.ov.open').length === 1), '만들어지면 도움말과 만들기 창이 닫히고 그룹 화면과 사람 골라 초대', await topText(B));
  check((await h.restList('circles')).filter(d => h.fields(d).name === '도움말 그룹').length === 1, '서버에 만들어진 그룹은 하나');
  await B.evaluate(() => openSyncInfo()); await B.waitForFunction(() => overlays.length === 2 && overlays.every(o => o.pushed) && history.state.ov === 2);
  await patch(`circles/${cidH}`, { memberUids: ['cap-x'], owner: 'cap-x' });
  await onHub(B); await hasToast(B, '도움말 그룹이 지워졌거나 멤버에서 빠졌어요.'); await sleep(400);
  const clean = await B.evaluate(() => ({ n: overlays.length, ov: (history.state && history.state.ov) || 0, c: S.circle, wait: !!backDone }));
  check(!clean.n && !clean.ov && !clean.c && !clean.wait, '창 둘이 열린 그룹이 없어지면 창이 모두 닫히고 창 자리도 남지 않음', clean);
  await B.evaluate(() => openSyncInfo()); await B.waitForFunction(() => overlays.length === 1 && overlays[0].pushed); await sleep(300);
  await B.goBack(); await sleep(400);
  check(await B.evaluate(() => !overlays.length && S.hub && !((history.state && history.state.ov) || 0)), '그 뒤에 연 창은 ‘뒤로’ 한 번에 닫힘');

  /* ── 그룹 목록 듣기가 오류로 끊김 ── */
  await clearT(B);
  await B.evaluate(() => { window.realF = FB.F; FB.F = { ...realF, onSnapshot: (q, o, ok, no) => { setTimeout(() => no({ code: 'permission-denied', message: 'x' }), 10); return () => { }; } }; crStop(); CR.loaded = false; crStart(); });
  await B.waitForFunction(() => CR.err && syncState()[0] === 'error');
  await B.waitForFunction(() => CR.loaded, { timeout: 12000 });
  const lostNet = await B.evaluate(() => { S.error = ''; renderSync(); return { st: syncState().join(), retry: CR.retry, n: CR.list.length }; });
  check(lostNet.st === 'error,연결 오류' && lostNet.retry >= 1 && lostNet.n >= 1, '그룹 목록만 끊겨도 연결 상태에 보이고 · 6초 뒤에는 가진 목록으로 · 다시 시도의 간격은 늘어남', lostNet);
  await B.evaluate(() => { FB.F = realF; }); await B.waitForFunction(() => CR.fresh && !CR.err && !CR.retry && syncState()[0] !== 'error', { timeout: 40000 });
  check(true, '다시 연결되면 오류 표시가 없어짐');
  for (const c of [ctxB, ctxG, ctxD, ctxR]) await c.close();
}

/* ══════════════════ ④ 멤버 관리와 마무리: 멤버 메뉴 · 부그룹장 · 넘기기 · 내보내기 · 그룹 설정 · 나가기 · 지우기 · 이어받기 · 모임 쪽 두 입구 · 내보내기 파일 · 탈퇴 ══════════════════
 * 가람(Garam, 그룹장) · 노을(Noeul, 보통 멤버 → 부그룹장 → 그룹장) · 도담(Dodam, 내보내지는 사람) · 아린(Arin, 모임 초대를 받는 사람) · 비트(Bit, 탈퇴) */
async function manages(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, hasToast, helpText, topText, text,
    shots, shotsAt, noSideScroll, restGet, restList, fields, mkGroup, sleep, denied, quietDenied, authUser } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const gone = async path => (await restGet(path)).status === 404;
  const drop = path => fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/${path}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  const raw = async path => (await restGet(path)).doc.fields;
  const clearT = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const toasts = p => p.evaluate(() => document.querySelector('#toasts').textContent);
  const topHas = async (p, t) => { await p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.replace(/\s+/g, ' ').includes(t); }, {}, t); await sleep(350); return topText(p); };
  const noSheet = async p => { await p.waitForFunction(() => !overlays.length && !document.querySelector('.ov')); };
  /** 맨 위 창의 버튼을 글자로 누름 */
  const press = (p, t) => p.evaluate(t => { const o = [...document.querySelectorAll('.ov.open')].pop(), b = [...o.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t)); if (!b || b.disabled) throw new Error(`누를 수 없음: ${t}`); b.click(); }, t);
  const tick = (p, name) => p.evaluate(n => { const o = [...document.querySelectorAll('.ov.open')].pop(); o.querySelector(`input[name="${n}"]`).click(); }, name);
  const rows = p => p.$$eval('#view [data-key="ci-mem"] [data-key^="cm-"]', els => els.map(e => [e.querySelector('.t').firstChild.textContent, (e.querySelector('.t small') || { textContent: '' }).textContent, e.tagName].join('|')));
  const menu = async (p, uid) => { await clearT(p); await p.waitForSelector(`#view [data-ci-mem][data-uid="${uid}"]:not(:disabled)`); await tap(p, `#view [data-ci-mem][data-uid="${uid}"]`); await p.waitForFunction(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.querySelector('.acct') && o.querySelector('[data-m]'); }); await sleep(350); };
  const items = p => p.evaluate(() => [...[...document.querySelectorAll('.ov.open')].pop().querySelectorAll('[data-m]')].map(b => b.querySelector('.t').textContent + (b.querySelector('.t.danger') ? '(위험)' : '')).join());
  const act = async (p, uid, t) => { await menu(p, uid); await press(p, t); };
  const setup = async p => { await clearT(p); await tap(p, '#set-btn'); await topHas(p, '그룹 설정'); };
  const setRows = p => p.evaluate(() => [...[...document.querySelectorAll('.ov.open')].pop().querySelectorAll('.set-row')].map(b => `${b.querySelector('.t').textContent}${b.querySelector('.d') ? `:${b.querySelector('.d').textContent}` : ''}|${b.tagName}`).join());
  const login = async as => { const ctx = await browser.createBrowserContext(), p = await open(ctx, `${BASE}?emu&as=${as}`, as[0].toUpperCase()); await signedIn(p); await onHub(p); await p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick); const uid = await p.evaluate(() => myUid()); await until(() => doc(`profiles/${uid}`), `${as} 의 공개 프로필`); return [p, uid, ctx]; };
  const linkOn = (p, c) => p.evaluate(c => newCircleLink(c, 0), c);
  const NO = '지금은 이 그룹에 신청할 수 없어요. 그룹이 꽉 찼거나 링크가 맞지 않을 수 있어요. 링크를 보낸 사람에게 물어봐 주세요.';

  /* ══════════ 채비 ══════════ */
  const [G, garam, ctxG] = await login('garam'), [N, noeul, ctxN] = await login('noeul'), [D, dodam, ctxD] = await login('dodam');
  const cid = await G.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`;
  await patch(`${base}/joins/${dodam}`, { code: 'j'.repeat(24), at: new Date() });
  await patch(base, { memberUids: [garam, noeul, dodam, 'mg-gone'] });
  const gid = await mkGroup(N, { kind: 'meetup', 이름: '독서 모임', 시작일: '2027-03-06' });
  await N.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  const face = n => ({ name: n, photo: '' });
  await patch(`groups/${gid}`, { memberUids: [noeul, dodam], people: { [noeul]: face('Noeul'), [dodam]: face('Dodam') } });
  for (const p of [G, N, D]) { await p.waitForFunction(c => (circleById(c) || { memberUids: [] }).memberUids.length === 4, {}, cid); await p.evaluate(c => showCircle(c), cid); await inCircle(p, cid); await p.waitForFunction(() => FR.friends && document.querySelector('#view').textContent.includes('탈퇴한 사람') && !document.querySelector('#view').textContent.includes('이름 확인 중')); }

  /* ══════════ 멤버 줄과 메뉴: 역할마다 ══════════ */
  check((await rows(G)).join() === 'Garam|그룹장, 나|DIV,Dodam||BUTTON,Noeul||BUTTON,탈퇴한 사람||BUTTON' && (await rows(N)).join() === 'Garam|그룹장|BUTTON,Noeul|나|DIV,Dodam||BUTTON,탈퇴한 사람||DIV', '멤버 줄: 할 일이 있는 사람만 누르는 줄 (나 · 보통 멤버가 본 탈퇴한 사람은 아님)', { g: await rows(G), n: await rows(N) });
  check(await G.$eval(`#view [data-uid="${noeul}"]`, b => b.getAttribute('aria-label') === 'Noeul, 메뉴 열기' && !!b.querySelector('.chev')) && await N.$eval(`#view [data-uid="${garam}"]`, b => b.getAttribute('aria-label')) === 'Garam, 그룹장, 메뉴 열기', '줄의 읽어 주는 이름: 이름, 역할, 메뉴 열기');
  await noSideScroll(G, '그룹 화면(누르는 멤버 줄)'); await shots(G, 'circle-manage');
  await menu(N, garam);
  check((await topText(N)).includes('Garam그룹장') && (await items(N)) === '친구 추가', '보통 멤버의 메뉴: 친구 추가뿐 (관리 줄 없음)', [await topText(N), await items(N)]);
  await closeSheets(N);
  await menu(G, noeul);
  check((await items(G)) === '친구 추가,부그룹장으로 정하기,그룹장 넘기기,내보내기(위험)' && (await topText(G)).includes('Noeul멤버') && (await topText(G)).includes('신청 수락과 초대, 내보내기를 함께 맡아요') && (await topText(G)).includes('나는 부그룹장이 돼요'), '그룹장의 메뉴: 정하기 · 넘기기 · 내보내기와 설명', await topText(G));
  await noSideScroll(G, '멤버 메뉴'); await shots(G, 'circle-member'); await shotsAt(G, 'circle-member', 360, 640);
  await closeSheets(G);
  await menu(G, 'mg-gone'); check((await items(G)) === '내보내기(위험)', '탈퇴한 사람: 내보내기만', await items(G));
  await press(G, '내보내기'); const gk = await topHas(G, '탈퇴한 사람을 내보낼까요?');
  check(!gk.includes('다시 못 들어오게'), '탈퇴한 사람을 내보낼 때는 막기를 묻지 않음', gk); await closeSheets(G);
  // 이름을 읽지 못한 사람: 한 번 더 읽어 보고, 그래도 모르면 ‘이 사람’
  await G.evaluate(u => { window.keepP = [PPL.map.get(u), FR.profiles.get(u), loadPeople]; PPL.map.delete(u); FR.profiles.delete(u); PPL.err.add(u); loadPeople = async () => { }; render(); }, dodam);
  await act(G, dodam, '내보내기'); const unk = await topHas(G, '내보낼까요?');
  check(unk.includes('이 사람을 내보낼까요?') && !unk.includes('이름'), '이름을 읽지 못한 사람은 ‘이 사람’으로', unk); await closeSheets(G);
  await G.evaluate(u => { loadPeople = keepP[2]; }, dodam);
  await act(G, dodam, '내보내기'); const kn = await topHas(G, '내보낼까요?');
  check(kn.includes('Dodam님을 내보낼까요?'), '메뉴를 고른 뒤 다시 읽어서 알게 되면 그 이름으로', kn); await closeSheets(G);
  await G.evaluate(() => { PPL.err.clear(); render(); });
  // 화면을 속인 보통 멤버의 쓰기
  const forced = await denied(N, async (c, d) => {
    const { F, db } = FB, me = myUid(), out = [], go = f => f().then(() => out.push('ok'), e => out.push(e.code));
    const batch = fn => () => { const b = F.writeBatch(db); fn(b); return b.commit(); };
    await go(() => F.updateDoc(circleRef(c), { name: '몰래' }));
    await go(() => F.updateDoc(circleRef(c), { admins: F.arrayUnion(me) }));
    await go(batch(b => { b.update(circleRef(c), { memberUids: F.arrayRemove(d) }); b.set(circleSub(c, 'cuts', d), { at: F.serverTimestamp() }); }));
    await go(() => F.updateDoc(circleRef(c), { banned: F.arrayUnion('x') }));
    await go(() => F.updateDoc(circleRef(c), { owner: me, admins: [] }));
    await go(() => closeCircleDocs(c));
    return out.join();
  }, cid, dodam);
  check(forced === Array(6).fill('permission-denied').join(), '보통 멤버가 화면을 속여 이름 · 부그룹장 · 내보내기 · 막기 · 이어받기 · 지우기를 써도 규칙이 거절', forced);

  /* ── 친구: 추가 → 취소 → 추가 → 상대가 수락 ── */
  await act(N, dodam, '친구 추가'); await hasToast(N, 'Dodam님에게 친구 요청을 보냈어요.');
  await menu(N, dodam); check((await items(N)) === '친구 요청 취소' && (await topText(N)).includes('수락을 기다리는 중'), '보낸 뒤에는 ‘친구 요청 취소’');
  await press(N, '친구 요청 취소'); await hasToast(N, '친구 요청을 취소했어요.');
  await act(N, dodam, '친구 추가'); await hasToast(N, '친구 요청을 보냈어요.');
  await D.waitForFunction(u => FR.reqs.some(r => r.uid === u), {}, noeul);
  await menu(D, noeul); check((await items(D)) === '친구 요청 수락' && (await topText(D)).includes('먼저 친구 요청을 보냈어요'), '요청을 받은 쪽: ‘친구 요청 수락’');
  await press(D, '친구 요청 수락'); await hasToast(D, 'Noeul님과 친구가 됐어요.');
  await D.waitForFunction(u => document.querySelector(`#view [data-key="cm-${u}"]`).tagName === 'DIV', {}, noeul);
  await N.waitForFunction(u => document.querySelector(`#view [data-key="cm-${u}"]`).tagName === 'DIV', {}, dodam);
  check(true, '친구가 되면 두 사람 모두 더 할 일이 없는 줄로 (새로고침 없이)');

  /* ══════════ 그룹 설정: 보통 멤버 ══════════ */
  check(await N.$eval('#set-btn', b => !b.hidden && b.getAttribute('aria-label') === '그룹 설정'), '머리의 설정 버튼 = 그룹 설정');
  await setup(N);
  check((await setRows(N)) === '등산 모임|DIV,그룹에서 나가기|BUTTON', '보통 멤버의 그룹 설정: 이름(누를 수 없음)과 나가기만', await setRows(N));
  await noSideScroll(N, '그룹 설정(멤버)'); await shots(N, 'circle-set-member'); await closeSheets(N);

  /* ══════════ 부그룹장 정하기 ══════════ */
  await act(G, noeul, '부그룹장으로 정하기'); await hasToast(G, 'Noeul님을 부그룹장으로 정했어요.');
  await N.waitForFunction(u => isCircleRun(curCircle()) && document.querySelector(`#view [data-key="cm-${u}"] small`).textContent === '부그룹장, 나', {}, noeul);
  check((await doc(base)).admins.join() === noeul && (await rows(N)).join() === 'Garam|그룹장|BUTTON,Noeul|부그룹장, 나|DIV,Dodam||BUTTON,탈퇴한 사람||BUTTON', '정하면 확인 없이 바로 · 그 사람 화면의 줄이 새로고침 없이 바뀜', await rows(N));
  await menu(N, dodam); check((await items(N)) === '내보내기(위험)' && (await topText(N)).includes('Dodam멤버, 친구'), '부그룹장의 메뉴: 보통 멤버는 내보내기만, 역할과 친구 여부', await topText(N)); await closeSheets(N);
  await menu(N, garam); check((await items(N)) === '친구 추가', '부그룹장은 그룹장을 관리하지 못함'); await closeSheets(N);
  await setup(N); check((await setRows(N)) === '등산 모임|BUTTON,그룹에서 나가기|BUTTON', '부그룹장의 그룹 설정: 이름을 누를 수 있음, 지우기는 없음', await setRows(N));
  // 열어 둔 설정이 역할을 따라감
  const wasAdm = (await doc(base)).admins; await patch(base, { admins: [] });
  await N.waitForFunction(() => document.querySelector('.ov.open .set-row').tagName === 'DIV'); await patch(base, { admins: wasAdm });
  await N.waitForFunction(() => document.querySelector('.ov.open .set-row').tagName === 'BUTTON'); await closeSheets(N);
  check(true, '설정을 연 채 역할이 바뀌면 줄이 바로 바뀜');
  const peer = await denied(N, async (c, g) => { const { F, db } = FB, b = F.writeBatch(db); b.update(circleRef(c), { memberUids: F.arrayRemove(g) }); b.set(circleSub(c, 'cuts', g), { at: F.serverTimestamp() }); return b.commit().then(() => 'ok', e => e.code); }, cid, garam);
  check(peer === 'permission-denied', '부그룹장이 그룹장을 내보내는 쓰기는 거절');

  /* ── 10명 ── */
  const ten = Array.from({ length: 10 }, (_, i) => `mg-a${i}`);
  await patch(base, { memberUids: [garam, noeul, dodam, 'mg-gone', ...ten], admins: ten });
  await G.waitForFunction(() => curCircle().admins.length === 10);
  await act(G, dodam, '부그룹장으로'); await hasToast(G, '부그룹장은 10명까지예요. 먼저 한 명을 해제해 주세요.');
  await act(G, dodam, '그룹장 넘기기'); await hasToast(G, '부그룹장이 10명이라 넘길 수 없어요. 먼저 한 명을 해제해 주세요.');
  check((await doc(base)).admins.length === 10 && (await doc(base)).owner === garam && await G.evaluate(() => !overlays.length), '부그룹장 10명: 더 정하기와 보통 멤버에게 넘기기는 창 없이 이유만');
  await patch(base, { memberUids: [garam, noeul, dodam, 'mg-gone'], admins: [noeul] });
  await G.waitForFunction(() => curCircle().memberUids.length === 4);

  /* ── 해제: 링크가 꺼져 있을 때 · 켜져 있을 때 · 새로 만들기 ── */
  await act(G, noeul, '부그룹장에서 해제'); await hasToast(G, 'Noeul님을 부그룹장에서 해제했어요.');
  check(!(await doc(base)).admins.length, '링크가 꺼져 있으면 확인 없이 해제');
  await N.waitForFunction(() => !isCircleRun(curCircle()));
  await act(G, noeul, '부그룹장으로'); await hasToast(G, '부그룹장으로 정했어요.');
  await linkOn(G, cid); const s1 = await raw(`${base}/secret/invite`);
  await act(G, noeul, '부그룹장에서 해제');
  const dm = await topHas(G, 'Noeul님을 부그룹장에서 해제할까요?');
  check(dm.includes('바로 들어오는 링크가 꺼지고, 전에 보낸 링크는 더 쓸 수 없어요.') && dm.includes('바로 들어오는 링크 새로 만들기새 링크를 다시 보내야 해요.') && await G.$eval('.ov.open input[name="link"]', e => !e.checked), '링크가 켜져 있으면 무엇이 달라지는지 물어봄 (새로 만들기는 꺼진 채)', dm);
  await noSideScroll(G, '부그룹장 해제'); await shotsAt(G, 'circle-demote', 360, 640);
  await closeSheets(G); check((await doc(base)).admins.join() === noeul, '닫으면 그대로');
  await act(G, noeul, '부그룹장에서 해제'); await topHas(G, '해제할까요?'); await press(G, '해제'); await hasToast(G, 'Noeul님을 부그룹장에서 해제했어요.');
  check(!(await doc(base)).admins.length && await gone(`${base}/secret/invite`) && await G.evaluate(() => CR.link.st === 'ok' && !CR.link.v), '해제하면 링크도 같이 꺼짐');
  await act(G, noeul, '부그룹장으로'); await hasToast(G, '부그룹장으로 정했어요.'); await linkOn(G, cid);
  await act(G, noeul, '부그룹장에서 해제'); await topHas(G, '해제할까요?'); await tick(G, 'link'); await press(G, '해제'); await hasToast(G, 'Noeul님을 부그룹장에서 해제하고 새 링크를 만들었어요.');
  const s2 = await raw(`${base}/secret/invite`);
  check(s2.code.stringValue !== s1.code.stringValue && s2.exp.integerValue === '0', '새로 만들기를 고르면 새 코드의 링크가 켜짐 (기한은 그대로)');
  await act(G, noeul, '부그룹장으로'); await hasToast(G, '부그룹장으로 정했어요.'); await N.waitForFunction(() => isCircleRun(curCircle()));

  /* ══════════ 내보내기 ══════════ */
  const link = `${BASE}?circle=${cid}.${s2.code.stringValue}&t=${encodeURIComponent('등산 모임')}`;
  await setup(D);
  await act(N, dodam, '내보내기');
  const kt = await topHas(N, 'Dodam님을 내보낼까요?');
  check(kt.includes('이 그룹과 멤버 목록을 더는 볼 수 없어요. 함께하는 모임은 그대로예요.') && kt.includes('다시 못 들어오게신청, 초대, 링크로도 들어오지 못해요. 그룹 설정에서 풀 수 있어요.') && kt.includes('새로 만들기전에 보낸 링크는 더 쓸 수 없어요.') && await N.$$eval('.ov.open input[type="checkbox"]', e => e.length === 2 && e.every(x => !x.checked)), '내보내기 창: 무엇이 달라지는지 · 고를 것 둘 (처음에는 끔)', kt);
  await noSideScroll(N, '내보내기 창'); await shots(N, 'circle-kick'); await shotsAt(N, 'circle-kick', 360, 640);
  await clearT(D); await press(N, '내보내기'); await hasToast(N, 'Dodam님을 내보냈어요.');
  await onHub(D); await noSheet(D); await hasToast(D, '등산 모임 그룹이 지워졌거나 멤버에서 빠졌어요.');
  let c = await doc(base);
  check(c.memberUids.join() === [garam, noeul, 'mg-gone'].join() && !c.banned.length && Object.keys(await raw(`${base}/cuts/${dodam}`)).join() === 'at' && await gone(`${base}/joins/${dodam}`) && (await raw(`${base}/secret/invite`)).code.stringValue === s2.code.stringValue, '내보내기: 멤버에서 빠지고 끊은 때가 남고 들어온 기록은 지워짐 · 링크는 그대로');
  check(await D.evaluate(() => !S.circle && !document.querySelector('.cir-row')), '내보내진 사람: 열어 둔 창이 닫히고 내 모임으로, 알림 한 번');
  await D.evaluate(k => openGroup(k), gid); await D.waitForFunction(k => !S.hub && S.trip === k && FB.loaded.has(k), {}, gid);
  check((await text(D, '#brand-t')) === '독서 모임', '함께 든 모임은 그대로 열림');
  // 옛 링크 · 옛 초대로는 못 돌아옴
  await D.goto(`${link}&emu`, { waitUntil: 'domcontentloaded' }); await topHas(D, '들어가면 그룹 멤버에게');
  await quietDenied(async () => { await press(D, '들어가기'); await topHas(D, '이 링크로는 지금 들어갈 수 없어요.'); });
  await closeSheets(D);
  await patch(`users/${dodam}/inbox/c-${cid}`, { type: 'circleInvite', circle: cid, circleName: '등산 모임', fromUid: garam, fromName: 'Garam', at: new Date(Date.now() - 36e5) });
  await toHub(D); await D.waitForSelector(`#view [data-action="circle-inv-ok"][data-cid="${cid}"]`);
  await quietDenied(async () => { await tap(D, `#view [data-action="circle-inv-ok"][data-cid="${cid}"]`); await D.waitForSelector(`#view [data-action="circle-inv-ask"][data-cid="${cid}"]`); });
  check(!(await doc(base)).memberUids.includes(dodam), '내보내진 사람은 전에 받은 링크와 초대로 돌아오지 못함');
  // 신청해서 수락되면 다시 들어올 수 있음 → 이번에는 다시 못 들어오게
  await tap(D, `#view [data-action="circle-inv-ask"][data-cid="${cid}"]`); await hasToast(D, '참가 신청을 보냈어요.');
  await G.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await tap(G, `#view [data-action="circle-ask-ok"][data-uid="${dodam}"]`); await hasToast(G, 'Dodam님이 그룹에 들어왔어요.');
  await D.waitForFunction(id => !!circleById(id), {}, cid);
  const many = Array.from({ length: 50 }, (_, i) => `mg-b${i}`);
  await patch(base, { banned: many }); await G.waitForFunction(() => curCircle().banned.length === 50);
  await act(G, dodam, '내보내기'); await topHas(G, '내보낼까요?'); await tick(G, 'ban'); await press(G, '내보내기');
  await hasToast(G, '다시 못 들어오게 한 사람이 50명이라 더 넣을 수 없어요. 그룹 설정에서 풀어 주세요.');
  check((await doc(base)).memberUids.includes(dodam), '막은 사람이 50명이면 이유를 알리고 내보내지 않음');
  await patch(base, { banned: [] }); await G.waitForFunction(() => !curCircle().banned.length);
  await act(G, dodam, '내보내기'); await topHas(G, '내보낼까요?'); await tick(G, 'ban'); await tick(G, 'link'); await press(G, '내보내기');
  await hasToast(G, 'Dodam님을 내보냈어요. 다시 들어오지 못해요.');
  c = await doc(base); const s3 = await raw(`${base}/secret/invite`);
  check(c.banned.join() === dodam && !c.memberUids.includes(dodam) && s3.code.stringValue !== s2.code.stringValue, '다시 못 들어오게 + 링크 새로 만들기: 막은 사람에 적히고 새 코드');
  await D.waitForFunction(id => !circleById(id), {}, cid); await clearT(D);
  await D.goto(`${BASE}?circle=${cid}&t=${encodeURIComponent('등산 모임')}&emu`, { waitUntil: 'domcontentloaded' }); await topHas(D, '참가 신청 보내기');
  await quietDenied(async () => { await press(D, '참가 신청 보내기'); await topHas(D, NO); });
  check(!/권한|막|못 들어오/.test(await topText(D) + await toasts(D)) && await gone(`${base}/requests/${dodam}`), '막힌 사람이 신청하면 꽉 찼을 때와 같은 한 가지 문구', await topText(D));
  await closeSheets(D);
  // 풀기
  await setup(G);
  check((await setRows(G)) === '등산 모임|BUTTON,다시 못 들어오는 사람:1명|BUTTON,그룹에서 나가기|BUTTON,그룹 지우기|BUTTON', '그룹장의 그룹 설정', await setRows(G));
  await noSideScroll(G, '그룹 설정(그룹장)'); await shots(G, 'circle-set'); await shotsAt(G, 'circle-set', 360, 640);
  await tap(G, '.ov.open [data-cs="bans"]'); await topHas(G, 'Dodam');
  await noSideScroll(G, '다시 못 들어오는 사람'); await shots(G, 'circle-bans');
  await tap(G, '.ov.open [data-unban]'); await hasToast(G, 'Dodam님이 다시 신청하거나 초대받을 수 있어요.'); await topHas(G, '다시 못 들어오게 한 사람이 없어요.');
  check(!(await doc(base)).banned.length, '풀기 → 목록에서 빠짐');
  await closeSheets(G);
  await D.evaluate((c, g) => openCircleAsk(c, { by: g, t: '등산 모임' }, 'check'), cid, garam); await topHas(D, '참가 신청 보내기'); await press(D, '참가 신청 보내기'); await hasToast(D, '참가 신청을 보냈어요.');
  check((await doc(`${base}/requests/${dodam}`)).name === 'Dodam', '풀린 뒤에는 신청할 수 있음');
  await closeSheets(D); await D.evaluate(c => unaskCircle(c), cid);

  /* ── 부그룹장 내보내기: 링크도 꺼짐 ── */
  await patch('profiles/mg-sub', { name: '부장', photo: '' }); await patch(base, { memberUids: [garam, noeul, 'mg-gone', 'mg-sub'], admins: [noeul, 'mg-sub'] }); // 프로필이 먼저: 거꾸로면 그 사이에 읽어서 ‘탈퇴한 사람’으로 보일 수 있음
  await G.waitForSelector('#view [data-uid="mg-sub"]'); await G.evaluate(() => { PPL.gone.clear(); return loadPeople(curCircle().memberUids); });
  await act(G, 'mg-sub', '내보내기'); const ks = await topHas(G, '부장님을 내보낼까요?');
  check(ks.includes('부그룹장을 내보내면 지금 링크는 꺼져요.'), '부그룹장을 내보낼 때의 링크 안내', ks);
  await press(G, '내보내기'); await hasToast(G, '부장님을 내보냈어요.');
  c = await doc(base); check(c.admins.join() === noeul && !c.memberUids.includes('mg-sub') && await gone(`${base}/secret/invite`), '부그룹장을 내보내면 역할과 링크도 같이 없어짐');

  /* ══════════ 이름과 메모 ══════════ */
  await setup(G); await tap(G, '.ov.open [data-cs="info"]'); await topHas(G, '그룹 이름과 메모');
  check(await G.evaluate(() => { const f = document.querySelector('.ov.open form'); return f.name0 === undefined && f.elements.name.maxLength === 40 && f.elements.memo.maxLength === 500 && f.elements.memo.placeholder === '예: 매달 첫째 토요일에 만나요' && f.elements.name.value === '등산 모임'; }) && (await helpText(G)).includes('메모는 멤버 모두에게 보여요.'), '이름과 메모 창: 지금 값 · 40자 · 500자 · 도움말');
  await noSideScroll(G, '그룹 이름과 메모'); await shots(G, 'circle-info'); await shotsAt(G, 'circle-info', 360, 640);
  await G.evaluate(() => { document.querySelector('.ov.open input[name="name"]').value = '  '; }); await press(G, '저장'); await G.waitForSelector('.ov.open .field.invalid .f-err');
  check((await text(G, '.ov.open .f-err')) === '그룹 이름을 입력해 주세요.', '빈 이름은 칸 아래에 이유');
  await G.evaluate(() => { document.querySelector('.ov.open input[name="name"]').value = '등산 모임'; }); await G.type('.ov.open textarea[name="memo"]', '토요일 아침 7시');
  await clearT(G); await G.keyboard.press('Escape'); await hasToast(G, '저장하지 않고 닫았어요.'); await sleep(350);
  await tap(G, '#toasts button'); await G.waitForFunction(() => (document.querySelector('.ov.open textarea[name="memo"]') || {}).value === '토요일 아침 7시'); await sleep(350);
  check(true, '실수로 닫으면 ‘다시 열기’로 적던 메모 그대로');
  await patch(base, { name: '일요 등산' }); await G.waitForFunction(() => curCircle().name === '일요 등산'); // 그새 다른 운영진이 이름을 바꿈
  await press(G, '저장'); await hasToast(G, '그룹 정보를 저장했어요.');
  c = await doc(base); check(c.name === '일요 등산' && c.memo === '토요일 아침 7시', '바꾼 칸만 저장 (그새 바뀐 이름을 덮지 않음)', c);
  await N.waitForFunction(() => (document.querySelector('#view [data-key="ci-memo"]') || { textContent: '' }).textContent.includes('토요일 아침 7시') && document.querySelector('#brand-t').textContent === '일요 등산');
  check(true, '다른 멤버의 화면에도 바로');
  await closeSheets(G);

  /* ══════════ 넘기기 → 넘기고 나가기 ══════════ */
  await act(G, noeul, '그룹장 넘기기'); const gv = await topHas(G, 'Noeul님에게 그룹장을 넘길까요?');
  check(gv.includes('Noeul님이 그룹장이 되고 나는 부그룹장이 돼요. 되돌리려면 Noeul님이 다시 넘겨줘야 해요.'), '넘기기 확인 창', gv);
  await press(G, '그룹장 넘기기'); await hasToast(G, 'Noeul님에게 그룹장을 넘겼어요. 이제 나는 부그룹장이에요.');
  c = await doc(base); check(c.owner === noeul && c.admins.join() === garam, '넘기면 받는 사람이 그룹장, 나는 부그룹장', c);
  await N.waitForFunction(() => curCircle().owner === myUid()); await setup(G);
  check(!(await setRows(G)).includes('그룹 지우기'), '넘긴 사람의 설정에서 지우기가 없어짐'); await closeSheets(G);
  // 나가기를 누르고 기다리는 동안: 줄이 꺼져 있고, 설정을 닫으면 창이 뒤늦게 뜨지 않음
  await setup(N);
  const hold = await N.evaluate(async () => {
    const real = loadPeople; let end; loadPeople = () => new Promise(r => { end = r; });
    const b = () => document.querySelector('.ov.open [data-cs="leave"]'); b().click(); await sleep(50); const off = b().disabled; b().click(); loadPeople = real;
    closeOverlay(); end(); await sleep(600); return { off, n: overlays.length, k: CR.doing.size };
  });
  check(hold.off && !hold.n && !hold.k, '그룹장이 나가기를 누르면 기다리는 동안 줄이 꺼지고, 그사이 설정을 닫으면 창이 뜨지 않음', hold);
  // 노을(그룹장)이 나가기: 넘기기는 됐는데 나가기가 멈춘 경우 → 다시
  await linkOn(N, cid); await setup(N); await tap(N, '.ov.open [data-cs="leave"]'); const pk = await topHas(N, '새 그룹장 고르기');
  check(pk.includes('나가기 전에 그룹을 맡을 사람을 골라 주세요.') && pk.includes('Garam부그룹장') && !pk.includes('탈퇴한 사람') && !pk.includes('Noeul'), '그룹장이 나가려면 새 그룹장부터 (탈퇴한 사람은 없음)', pk);
  await noSideScroll(N, '새 그룹장 고르기'); await shotsAt(N, 'circle-heir', 360, 640);
  await tap(N, `.ov.open [data-m="${garam}"]`); const gl = await topHas(N, 'Garam님에게 넘기고 나갈까요?');
  check(gl.includes('Garam님이 그룹장이 되고 나는 이 그룹에서 나가요. 바로 들어오는 링크가 켜져 있으면 꺼져요.'), '넘기고 나가기 확인 창', gl);
  await N.evaluate(() => { const real = leaveCircleDocs; leaveCircleDocs = () => { leaveCircleDocs = real; return Promise.reject(Object.assign(new Error('끊김'), { code: 'unavailable' })); }; });
  await press(N, '넘기고 나가기'); await hasToast(N, 'Garam님에게 그룹장을 넘겼어요. 나가기는 다시 눌러 주세요.');
  c = await doc(base); check(c.owner === garam && c.admins.join() === noeul && c.memberUids.includes(noeul) && await N.evaluate(c => S.circle === c && !!curCircle() && !CR.leaving.size, cid), '나가기만 멈추면: 넘긴 것은 그대로 · 아직 멤버 · 그룹 화면 그대로', c);
  await sleep(300); await clearT(N); await tap(N, '.ov.open [data-cs="leave"]'); const lv = await topHas(N, '일요 등산 그룹에서 나갈까요?');
  check(lv.includes('내 목록에서 그룹이 사라져요. 함께하는 모임은 그대로 남아요. 다시 들어오려면 신청하거나 초대받아야 해요. 바로 들어오는 링크가 켜져 있으면 꺼져요.'), '부그룹장의 나가기 확인 창', lv);
  await press(N, '나가기'); await hasToast(N, '일요 등산 그룹에서 나갔어요.'); await onHub(N); await noSheet(N);
  c = await doc(base);
  check(!c.memberUids.includes(noeul) && !c.admins.length && !!(await raw(`${base}/cuts/${noeul}`)).at && await gone(`${base}/secret/invite`) && !(await toasts(N)).includes('빠졌어요') && await N.evaluate(g => !S.circle && !!groupById(g), gid), '나가기: 역할과 링크도 같이 정리 · 내 모임으로 · 함께 든 모임은 그대로', c);
  // 한 번에 되는 경우
  await patch(base, { owner: noeul, admins: [], memberUids: [noeul, garam] }); await N.waitForFunction(c => !!circleById(c), {}, cid); await N.evaluate(c => showCircle(c), cid); await inCircle(N, cid);
  await setup(N); await tap(N, '.ov.open [data-cs="leave"]'); await topHas(N, '새 그룹장 고르기'); await tap(N, `.ov.open [data-m="${garam}"]`); await topHas(N, '넘기고 나갈까요?'); await press(N, '넘기고 나가기');
  await hasToast(N, 'Garam님에게 그룹장을 넘기고 나갔어요.'); await onHub(N); c = await doc(base);
  check(c.owner === garam && !c.admins.length && c.memberUids.join() === garam, '넘기고 나가기가 한 번에');
  // 보통 멤버
  await patch(base, { memberUids: [garam, dodam] }); await D.waitForFunction(c => !!circleById(c), {}, cid); await D.evaluate(c => showCircle(c), cid); await inCircle(D, cid);
  await patch(`${base}/secret/invite`, { code: 'k'.repeat(24), exp: 0, at: new Date() });
  await setup(D); await tap(D, '.ov.open [data-cs="leave"]'); check(!(await topHas(D, '나갈까요?')).includes('링크'), '보통 멤버의 나가기 창에는 링크 이야기가 없음');
  // 오프라인이면 그대로
  D.offline = true; await D.setOfflineMode(true); await D.waitForFunction(() => !navigator.onLine); await press(D, '나가기'); await hasToast(D, '인터넷에 연결된 뒤에 할 수 있어요.');
  await sleep(700); check(await D.evaluate(c => S.circle === c && !!curCircle(), cid), '오프라인에서는 나가지지 않고 그룹도 그대로');
  await D.setOfflineMode(false); await D.waitForFunction(() => navigator.onLine); await sleep(500); D.offline = false; await clearT(D);
  await tap(D, '.ov.open [data-cs="leave"]'); await topHas(D, '나갈까요?'); await press(D, '나가기'); await hasToast(D, '일요 등산 그룹에서 나갔어요.');
  check((await doc(base)).memberUids.join() === garam && !(await gone(`${base}/secret/invite`)) && !!(await raw(`${base}/cuts/${dodam}`)).at, '보통 멤버의 나가기 · 링크는 그대로');

  /* ══════════ 그룹 지우기 ══════════ */
  await patch(base, { memberUids: [garam, noeul] }); await G.waitForFunction(() => curCircle().memberUids.length === 2);
  await N.waitForFunction(c => !!circleById(c), {}, cid); await N.evaluate(c => showCircle(c), cid); await inCircle(N, cid); await clearT(N);
  for (let i = 0; i < 12; i++) { await patch(`${base}/requests/mg-r${i}`, { name: `신청${i}`, at: new Date() }); await patch(`${base}/joins/mg-j${i}`, { code: 'j'.repeat(24), at: new Date() }); await patch(`${base}/cuts/mg-c${i}`, { at: new Date() }); }
  const at0 = (await raw(base)).at.timestampValue;
  await setup(G); await tap(G, '.ov.open [data-cs="del"]'); const dl = await topHas(G, '일요 등산 그룹을 지울까요?');
  check(dl.includes('멤버 2명의 목록에서 사라지고 되돌릴 수 없어요. 함께하는 모임은 지워지지 않아요.'), '지우기 확인 창', dl);
  await noSideScroll(G, '그룹 지우기 창'); await shotsAt(G, 'circle-del', 360, 640);
  await G.evaluate(() => { const real = wipeRefs; let n = 0; wipeRefs = r => { if (++n === 2) { wipeRefs = real; return Promise.reject(Object.assign(new Error('끊김'), { code: 'unavailable' })); } return real(r); }; });
  await press(G, '그룹 지우기'); await hasToast(G, '그룹을 다 지우지 못했어요. 다시 눌러 주세요');
  check(!(await restList(`${base}/requests`)).length && (await restList(`${base}/joins`)).length === 12 && (await doc(base)).owner === garam && await G.evaluate(() => !!curCircle()), '중간에 멈추면: 그룹은 아직 살아 있고 알림');
  await sleep(700); await clearT(G); await tap(G, '.ov.open [data-cs="del"]'); await topHas(G, '지울까요?'); await press(G, '그룹 지우기'); await hasToast(G, '일요 등산 그룹을 지웠어요.'); await onHub(G); await noSheet(G);
  const shell = await raw(base), left = (await Promise.all(['requests', 'joins', 'cuts', 'secret'].map(x => restList(`${base}/${x}`)))).map(x => x.length).join();
  check(Object.keys(shell).sort().join() === 'at,gone,memberUids' && shell.gone.booleanValue === true && !(shell.memberUids.arrayValue.values || []).length && shell.at.timestampValue === at0 && left === '0,0,0,0', '다시 누르면 이어서: 껍데기(gone · 빈 멤버 · 만든 때)만 남고 아래 문서는 없음', { shell, left });
  await onHub(N); await hasToast(N, '일요 등산 그룹이 지워졌거나 멤버에서 빠졌어요.');
  check(!(await N.$('.cir-row')) && !(await G.$('.cir-row')) && !(await toasts(G)).includes('빠졌어요') && !(await toasts(G)).includes('지우는 중'), '모두의 그룹 줄에서 사라짐 (지운 사람에게는 지웠다는 알림만)');
  const solo = await G.evaluate(async () => { const id = await createCircle('혼자 그룹'); showCircle(id); return id; }); await inCircle(G, solo); await setup(G);
  check((await setRows(G)) === '혼자 그룹|BUTTON,그룹 지우기|BUTTON', '그룹장 혼자면 나가기가 없음', await setRows(G));
  await tap(G, '.ov.open [data-cs="del"]'); check((await topHas(G, '지울까요?')).includes('그룹이 사라지고 되돌릴 수 없어요.'), '나만 있을 때의 확인 글'); await press(G, '그룹 지우기'); await hasToast(G, '혼자 그룹을 지웠어요.');

  /* ══════════ 이어받기 ══════════ */
  const cid3 = 'mgtake'.repeat(4), t3 = `circles/${cid3}`;
  await patch('profiles/mg-old', { name: '옛그룹장', photo: '' }); await patch('users/mg-old', { name: '옛그룹장' });
  await patch(t3, { name: '회사 점심', memo: '', owner: 'mg-old', admins: [garam], memberUids: ['mg-old', garam, noeul], banned: [], at: new Date() });
  for (const p of [G, N]) { await p.waitForFunction(c => !!circleById(c), {}, cid3); await p.evaluate(c => showCircle(c), cid3); await inCircle(p, cid3); await p.waitForFunction(() => document.querySelector('#view').textContent.includes('옛그룹장')); }
  check(!(await G.$('#view [data-key="ci-take"]')), '그룹장이 있는 동안에는 이어받기 줄이 없음');
  await drop('profiles/mg-old');
  for (const p of [G, N]) { await p.evaluate(() => { PPL.map.delete('mg-old'); FR.profiles.delete('mg-old'); const v = loadLS('ppl', {}); delete v['mg-old']; saveLS('ppl', v); return loadPeople(['mg-old']); }); await p.waitForFunction(() => document.querySelector('#view').textContent.includes('탈퇴한 사람')); }
  check((await text(G, '#view [data-key="ci-take"]')) === '그룹장이 탈퇴한 것 같아요부그룹장이 이어받을 수 있어요이어받기' && !(await N.$('#view [data-key="ci-take"]')), '그룹장의 프로필이 없으면 부그룹장에게만 이어받기 줄');
  await clearT(G); await noSideScroll(G, '그룹 화면(이어받기)'); await shots(G, 'circle-take'); await shotsAt(G, 'circle-take', 360, 640);
  await tap(G, '#view [data-action="circle-take"]'); const tk = await topHas(G, '그룹장을 이어받을까요?');
  check(tk.includes('내가 그룹장이 되고, 예전 그룹장은 보통 멤버로 남아요.'), '이어받기 확인 창', tk);
  await quietDenied(async () => { await press(G, '이어받기'); await hasToast(G, '지금은 이어받을 수 없어요. 그룹장의 계정이 아직 있을 수 있어요.'); });
  check((await doc(t3)).owner === 'mg-old', '계정 문서가 남아 있으면 거절되고 알림');
  await drop('users/mg-old'); await clearT(G); await tap(G, '#view [data-action="circle-take"]'); await topHas(G, '이어받을까요?'); await press(G, '이어받기'); await hasToast(G, '이제 내가 그룹장이에요.');
  c = await doc(t3); check(c.owner === garam && !c.admins.length && c.memberUids.includes('mg-old'), '이어받으면 예전 그룹장은 보통 멤버로');
  await G.waitForFunction(() => !document.querySelector('#view [data-key="ci-take"]'));

  /* ══════════ 모임 초대 창의 ‘그룹 멤버 초대’ ══════════ */
  const [A, arin, ctxA] = await login('arin');
  await patch(t3, { memberUids: [garam, noeul, arin, dodam, 'mg-old', 'mg-x'] }); await patch('profiles/mg-x', { name: '다른이', photo: '' }); await patch('users/mg-x/blocks/' + noeul, { at: new Date() });
  const cid4 = 'mgtwo-'.repeat(4); await patch(`circles/${cid4}`, { name: '가나다라마바사아자차카타파하 아주 긴 이름의 그룹', memo: '', owner: garam, admins: [], memberUids: [garam, noeul], banned: [], at: new Date() });
  await N.waitForFunction((a, b) => (circleById(a) || { memberUids: [] }).memberUids.length === 6 && !!circleById(b), {}, cid3, cid4);
  await N.evaluate(k => openGroup(k), gid); await N.waitForFunction(k => !S.hub && FB.loaded.has(k), {}, gid);
  const openMates = async () => { await clearT(N); await N.evaluate(() => openInvite()); await sheetReady(N, '.ov.open [data-inv="mates"]'); await tap(N, '.ov.open [data-inv="mates"]'); await topHas(N, 'Arin'); };
  const mates = () => N.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return { opts: [...o.querySelectorAll('.opt')].map(b => `${b.textContent.slice(0, 5)}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`).join(), rows: [...o.querySelectorAll('.pick-row')].map(b => `${b.querySelector('.t').firstChild.textContent}|${(b.querySelector('small') || { textContent: '' }).textContent}|${b.getAttribute('aria-checked')}${b.disabled ? '|꺼짐' : ''}`), foot: [...o.querySelectorAll('[data-mif] button')].map(b => b.textContent + (b.disabled ? '(꺼짐)' : '')).join() }; });
  await N.evaluate(() => openInvite()); await sheetReady(N, '.ov.open [data-inv="mates"]');
  check((await helpText(N)).includes('그룹 멤버 초대고른 멤버의 받은 초대에 들어가요. 수락해야 들어와요.'), '모임 초대 창 도움말의 그룹 멤버 초대'); await noSideScroll(N, '모임 초대 창(그룹 멤버 초대)'); await shots(N, 'circle-group-invite'); await closeSheets(N);
  await openMates(); let m = await mates();
  check(m.opts === '가나다라마,회사 점심*' && m.rows.join() === '모두 고르기||false,다른이||false,Arin||false,Garam||false,Dodam|이미 함께해요|false|꺼짐' && m.foot === '취소,사람을 골라 주세요(꺼짐)', '처음은 이 모임 사람이 많은 그룹 · 이미 멤버는 뒤에 꺼진 채 · 탈퇴한 사람과 나는 없음', m);
  await tap(N, '.ov.open [data-mi="all"]'); m = await mates();
  check(m.rows.filter(x => x.endsWith('|true')).length === 4 && m.foot === '취소,3명에게 보내기', '모두 고르기', m);
  await noSideScroll(N, '그룹 멤버 초대'); await shots(N, 'circle-mates'); await shotsAt(N, 'circle-mates', 360, 640);
  await tap(N, `.ov.open [data-mi-c="${cid4}"]`); m = await mates();
  check(m.rows.join() === 'Garam||true' && m.foot === '취소,3명에게 보내기', '그룹을 바꿔도 고른 것이 남고, 한 명뿐이면 모두 고르기가 없음', m);
  await tap(N, `.ov.open [data-mi-u="${garam}"]`); check((await mates()).foot === '취소,2명에게 보내기', '다른 그룹에서 풀면 합친 수도 줄어듦');
  await tap(N, `.ov.open [data-mi-c="${cid3}"]`); await sleep(200);
  await quietDenied(async () => { await tap(N, '.ov.open [data-mi="send"]'); await hasToast(N, '1명에게 보냈어요. 1명에게는 보내지 못했어요. 초대 링크를 보내 주세요.'); });
  await N.waitForFunction(() => overlays.length === 1); await closeSheets(N);
  const iv = await raw(`users/${arin}/inbox/${gid}`);
  check(Object.keys(iv).sort().join() === 'at,code,fromName,fromUid,groupName,kind,via' && [cid3, cid4].includes(iv.via.stringValue) && iv.groupName.stringValue === '독서 모임' && await gone(`users/${garam}/inbox/${gid}`) && await gone(`users/mg-x/inbox/${gid}`), '보낸 초대 = 지금 모임 초대 + via(함께 든 그룹) · 받지 않기로 한 사람에게는 안 가고 까닭은 말하지 않음', iv);
  await openMates(); m = await mates();
  check(m.rows.includes('Arin|초대를 보냈어요|false') && m.rows[0].startsWith('모두 고르기'), '다시 열면 보낸 표시', m);
  // 초대 링크의 기한이 지난 모임: 규칙이 모두 거절하므로 보내지 않고 까닭만
  await patch(`groups/${gid}`, { inviteExp: Date.now() - 6e4 }); await N.waitForFunction(g => groupById(g).inviteExp > 0, {}, gid); await clearT(N);
  await tap(N, `.ov.open [data-mi-u="${garam}"]`); await tap(N, '.ov.open [data-mi="send"]'); await hasToast(N, '초대 링크 기한이 지났어요. 기한을 다시 정하면 보낼 수 있어요.');
  check(await gone(`users/${garam}/inbox/${gid}`) && (await mates()).foot === '취소,1명에게 보내기' && !(await toasts(N)).includes('못했어요'), '초대 링크 기한이 지났으면: 보내지 않고 까닭과 할 일을 알림, 고른 것은 그대로');
  await noSideScroll(N, '그룹 멤버 초대(기한 지남)'); await shotsAt(N, 'circle-mates-exp', 360, 640);
  const asMember = await N.evaluate(async (g, u) => { const t = groupById(g), was = t.owner; t.owner = 'mg-far'; try { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); await sendMateInvites(g, [u]); return document.querySelector('#toasts').textContent; } finally { t.owner = was; } }, gid, garam);
  check(asMember.includes('초대 링크 기한이 지났어요. 주인이나 관리자에게 알려 주세요.') && await gone(`users/${garam}/inbox/${gid}`), '관리자가 아니면 누구에게 알릴지', asMember);
  await patch(`groups/${gid}`, {}, ['inviteExp']); await N.waitForFunction(g => !groupById(g).inviteExp, {}, gid); await clearT(N); await tap(N, `.ov.open [data-mi-u="${garam}"]`);
  await tap(N, '.ov.open [data-mi="all"]'); check((await mates()).foot === '취소,2명에게 보내기', '모두 고르기는 이미 보낸 사람을 빼고'); await tap(N, '.ov.open [data-mi="all"]');
  await tap(N, `.ov.open [data-mi-u="${garam}"]`); await tap(N, '.ov.open [data-mi="send"]'); await hasToast(N, 'Garam님에게 모임 초대를 보냈어요.'); await closeSheets(N);
  await toHub(A); await A.waitForSelector(`#view [data-action="inbox-join"][data-gid="${gid}"]`); await tap(A, `#view [data-action="inbox-join"][data-gid="${gid}"]`);
  await A.waitForFunction(k => !S.hub && S.trip === k, {}, gid); check((await doc(`groups/${gid}`)).memberUids.includes(arin), '친구가 아닌 그룹 사람도 받은 초대에서 수락해 들어옴');
  await N.waitForFunction((g, u) => groupById(g).memberUids.includes(u), {}, gid, arin);
  await patch(`groups/${gid}`, { memberUids: [noeul, dodam, arin, garam, 'mg-x'] }); await N.waitForFunction(g => groupById(g).memberUids.length === 5, {}, gid);
  await N.evaluate(g => openMatesInvite(g), gid); check((await topHas(N, '이 그룹 사람은 모두 함께하고 있어요.')).includes('사람을 골라 주세요'), '모두 멤버인 그룹'); await closeSheets(N);
  await patch(`groups/${gid}`, { memberUids: [noeul, dodam, arin, garam], banned: ['mg-x'] }); await N.waitForFunction(g => groupById(g).memberUids.length === 4 && (groupById(g).banned || []).length === 1, {}, gid);
  await N.evaluate(g => openMatesInvite(g), gid); const nobody = await topHas(N, '초대할 수 있는 사람이 없어요.');
  check(!nobody.includes('모두 함께하고') && nobody.includes('다시 못 들어오게 한 사람이에요'), '함께하지 않는 사람이 남아 있는데 보낼 수 없으면 ‘모두 함께하고 있어요’라고 하지 않음', nobody); await closeSheets(N); await patch(`groups/${gid}`, {}, ['banned']);
  // 초대 권한이 없는 멤버
  await patch(`groups/${gid}`, { perms: { invite: 'admin' } }); await A.waitForFunction(() => !canInvite(curTrip()));
  await A.evaluate(() => openInvite()); await sleep(400); check(!(await A.$('.ov.open [data-inv="mates"]')), '모임을 초대할 수 없는 사람에게는 줄이 없음'); await closeSheets(A); await patch(`groups/${gid}`, {}, ['perms']);

  /* ══════════ 모임 멤버 창의 ‘이 사람들로 그룹 만들기’ ══════════ */
  await patch(`groups/${gid}`, { memberUids: [noeul, dodam, arin] }); await A.waitForFunction(g => canInvite(groupById(g)) && groupById(g).memberUids.length === 3, {}, gid);
  await A.evaluate(() => openMembers()); await sheetReady(A, '.ov.open [data-mem-circle]'); check((await text(A, '.ov.open [data-mem-circle]')) === '이 사람들로 그룹 만들기', '함께하는 사람 창: 멤버 누구에게나 그룹 만들기 줄');
  await noSideScroll(A, '함께하는 사람(그룹 만들기)'); await shots(A, 'circle-from-members');
  await tap(A, '.ov.open [data-mem-circle]'); await sheetReady(A, '.ov.open input[name="name"]'); await A.type('.ov.open input[name="name"]', '책 친구들'); await clearT(A); await press(A, '만들기');
  await topHas(A, '독서 모임 멤버 2명'); const from = await A.evaluate(() => [...document.querySelectorAll('.ov.open [data-cp-u]')].slice(0, 2).map(b => `${b.querySelector('.t').firstChild.textContent}|${b.getAttribute('aria-checked')}`).join());
  check(from === 'Dodam|true,Noeul|true' && (await topText(A)).endsWith('나중에2명 초대하기'), '만든 뒤: 그 모임의 멤버가 맨 위에 모두 골라진 채', from); await shotsAt(A, 'circle-from-pick', 360, 640);
  const cid5 = await A.evaluate(() => S.circle); await press(A, '2명 초대하기'); await hasToast(A, '2명에게 그룹 초대를 보냈어요.');
  check((await raw(`users/${noeul}/inbox/c-${cid5}`)).viaGroup.stringValue === gid && (await doc(`circles/${cid5}`)).memberUids.join() === arin, '친구가 아니어도 그 모임을 근거(viaGroup)로 감 · 수락하기 전에는 나만');
  await noSheet(A); await A.goBack(); await onHub(A); check(await A.evaluate(() => !S.circle && S.hub), '모임에서 만든 그룹의 ‘뒤로’는 내 모임');

  /* ══════════ 내보내기 파일 · 회원 탈퇴 ══════════ */
  const [B, bit, ctxB] = await login('bit');
  const own = await B.evaluate(() => createCircle('비트 그룹'));
  const subC = 'mgsub-'.repeat(4), askC = 'mgask-'.repeat(4), full = { memo: '', banned: [], at: new Date() };
  await patch(`circles/${own}`, { memberUids: [bit, 'mg-far'] });
  await patch(`circles/${subC}`, { ...full, name: '함께 그룹', owner: garam, admins: [bit], memberUids: [garam, bit] }); await patch(`circles/${subC}/secret/invite`, { code: 'q'.repeat(24), exp: 0, at: new Date() }); await patch(`circles/${subC}/joins/${bit}`, { code: 'q'.repeat(24), at: new Date() });
  await patch(`circles/${askC}`, { ...full, name: '신청한 그룹', owner: 'mg-far', admins: [], memberUids: ['mg-far'] });
  await B.waitForFunction((a, b) => (circleById(a) || { memberUids: [] }).memberUids.length === 2 && !!circleById(b), {}, own, subC);
  await B.evaluate(c => askCircle(c, { by: 'mg-far', name: '신청한 그룹' }), askC); await patch(`users/${bit}/blocks/mg-far`, { at: new Date() });
  const ex = await B.evaluate(async () => { const o = await buildExport(); return { g: o.그룹, p: Object.keys(o.프로필), t: JSON.stringify(o) }; });
  check(JSON.stringify(ex.g) === JSON.stringify([{ 이름: '비트 그룹', 내역할: '그룹장', 사람수: 2 }, { 이름: '함께 그룹', 내역할: '부그룹장', 사람수: 2 }]) && !ex.t.includes('circleReqs') && !ex.t.includes('mg-far') && !ex.t.includes(garam) && !ex.t.includes(askC) && !ex.t.includes(own) && ex.p.includes('name'), '내보내기 파일: 그룹은 이름 · 내 역할 · 사람 수만, 보낸 신청과 남의 계정 id 는 없음', ex);
  const delOpen = async () => { await tap(B, '[data-action="settings"]'); await sheetReady(B, '.ov.open [data-act="delete-account"]'); await tap(B, '.ov.open [data-act="delete-account"]'); };
  await toHub(B); await clearT(B); await delOpen(); const bk = await topHas(B, '아직 탈퇴할 수 없어요');
  check(bk.includes('그룹장인 그룹에 다른 멤버가 있어서 아직 탈퇴할 수 없어요.') && bk.includes('비트 그룹 멤버 2명다른 멤버에게 그룹장을 넘기거나 그룹을 지워 주세요.') && bk.includes('비트 그룹 열기') && !bk.includes('주인인 모임'), '탈퇴 막힘: 그룹장인 그룹에 다른 멤버가 있을 때', bk);
  await noSideScroll(B, '탈퇴 막힘(그룹)'); await shotsAt(B, 'delete-circle-blocked', 360, 640);
  await press(B, '비트 그룹 열기'); await inCircle(B, own); check(true, '‘그룹 열기’ → 그 그룹'); await noSheet(B);
  const srv = await B.evaluate(async () => { let n = 0; const real = AI.closeWallet; AI.closeWallet = async () => { n++; }; try { await runWipe({}); return 'ok'; } catch (e) { return [e.blocked, e.message, n, FB.wiping, !!CR.off, !!loadLS('wipe', null)].join('|'); } finally { AI.closeWallet = real; } });
  check(srv === 'true|그룹장인 그룹(비트 그룹)에 다른 멤버가 있어요. 그룹장을 넘기거나 그룹을 지운 뒤에 탈퇴할 수 있어요.|0|false|true|false' && !(await gone(`users/${bit}`)) && !!(await doc(`circles/${subC}`)).memberUids.includes(bit), '실행할 때도 서버 목록으로 다시 보고, AI 잔액을 지우기 전에 막음', srv);
  const bGroup = await mkGroup(B, { kind: 'meetup', 이름: '비트 모임', 시작일: '' }); await B.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, bGroup); await patch(`groups/${bGroup}`, { memberUids: [bit, 'mg-far'] });
  await B.waitForFunction(g => groupById(g).memberUids.length === 2, {}, bGroup); await B.evaluate(() => { S.hub = true; S.circle = ''; render(); }); await onHub(B); await delOpen();
  check((await topHas(B, '아직 탈퇴할 수 없어요')).includes('주인인 모임과 그룹장인 그룹에 다른 멤버가 있어서 아직 탈퇴할 수 없어요.'), '둘 다일 때의 글'); await closeSheets(B);
  await patch(`groups/${bGroup}`, { memberUids: [bit] }); await patch(`circles/${own}`, { memberUids: [bit] }); await B.waitForFunction((g, c) => groupById(g).memberUids.length === 1 && circleById(c).memberUids.length === 1, {}, bGroup, own);
  await delOpen(); const w1 = await topHas(B, '탈퇴하면 아래 일이');
  check(w1.includes('비트 그룹나만 있는 그룹이라 지워요') && w1.includes('함께 그룹이 그룹에서 나가요. 내 계정 id와 빠진 시각은 남아요') && w1.includes('보낸 요청과 참가 신청, 초대를 받지 않는 사람, 친구 코드'), '탈퇴 1단계: 그룹마다 무엇이 되는지', w1);
  await noSideScroll(B, '탈퇴 1단계(그룹)'); await shotsAt(B, 'delete-circles', 360, 640);
  // 이 기기가 기억하는 보낸 초대 둘(그룹 · 모임)과, 그새 남의 초대로 덮인 것 하나
  const far = 'users/mg-far/inbox', at9 = new Date();
  await patch(`${far}/c-${subC}`, { type: 'circleInvite', circle: subC, circleName: '함께 그룹', fromUid: bit, fromName: 'Bit', at: at9 }); await patch(`${far}/c-${own}`, { type: 'circleInvite', circle: own, circleName: '비트 그룹', fromUid: garam, fromName: 'Garam', at: at9 });
  await patch(`${far}/${bGroup}`, { groupName: '비트 모임', kind: 'meetup', code: 'i'.repeat(24), fromUid: bit, fromName: 'Bit', at: at9 });
  await B.evaluate((a, b, g) => { const n = Date.now(); saveLS('cinv', { [a]: { 'mg-far': n }, [b]: { 'mg-far': n } }); saveLS('ginv', { [g]: { 'mg-far': n } }); }, subC, own, bGroup);
  await tap(B, '.ov.open [data-next]'); await sheetReady(B, '.ov.open input[name="v"]'); await B.type('.ov.open input[name="v"]', '탈퇴');
  // 그룹을 정리한 뒤, 프로필을 지우기 전에 끊김 → 다시 시도하면 이어짐
  await B.evaluate(() => { window.beforeWipe = true; window.notes = []; const real = wipeFriends; wipeFriends = () => { wipeFriends = real; return Promise.reject(Object.assign(new Error('끊김'), { code: 'unavailable' })); }; const box = new MutationObserver(() => { const e = document.querySelector('.ov.open [data-wipe] li small'); if (e && notes[notes.length - 1] !== e.textContent) notes.push(e.textContent); }); box.observe(document.body, { childList: true, subtree: true, characterData: true }); });
  await tap(B, '.ov.open [data-go]'); await B.waitForSelector('.ov.open [data-retry]', { timeout: 30000 });
  const mid = await doc(`circles/${subC}`), notes = await B.evaluate(() => notes);
  check((await raw(`circles/${own}`)).gone.booleanValue === true && !mid.memberUids.includes(bit) && !mid.admins.length && !!(await raw(`circles/${subC}/cuts/${bit}`)).at && await gone(`circles/${subC}/joins/${bit}`) && await gone(`circles/${subC}/secret/invite`) && !(await gone(`profiles/${bit}`)) && await gone(`circles/${askC}/requests/${bit}`) && !Object.keys((await doc(`users/${bit}`)).circleReqs || {}).length && await B.evaluate(() => !CR.list.length && !Object.keys(CR.reqs).length) && (await topText(B)).includes('모임과 그룹 정리') && notes.some(x => /^그룹 2개 중 [12]번째, /.test(x)),
    '탈퇴: 혼자인 그룹은 껍데기 · 나머지는 나가기(역할 · 링크 · 들어온 기록까지) · 공개 프로필보다 먼저 · 보낸 참가 신청은 맨 먼저(정리하는 사이에 수락되지 않게) · 화면의 그룹 목록도 비움', { mid, notes });
  check(await gone(`${far}/c-${subC}`) && await gone(`${far}/${bGroup}`) && !(await gone(`${far}/c-${own}`)), '탈퇴: 이 기기가 기억하는 보낸 초대를 상대의 알림함에서 지움 (남의 초대로 덮인 것은 그대로 두고 넘어감)');
  await tap(B, '.ov.open [data-retry]'); await B.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  check(await gone(`circles/${askC}/requests/${bit}`) && !(await restList(`users/${bit}/blocks`)).length && await gone(`users/${bit}`) && await gone(`profiles/${bit}`) && !(await authUser(bit)) && await B.evaluate(() => !Object.keys(localStorage).some(k => /:(cinv|ginv|ppl)$/.test(k))), '다시 시도하면 이어서 끝까지: 보낸 참가 신청 · 초대를 받지 않는 사람 · 계정까지 남지 않음');
  // 프로필까지 지운 뒤 멈춘 탈퇴를 그만둠: 공개 프로필을 다시 만듦
  await closeSheets(A); await until(() => doc(`profiles/${arin}`), '아린의 공개 프로필'); await drop(`profiles/${arin}`); await A.evaluate(() => saveLS('wipe', { uid: myUid(), mine: false, at: '' }));
  await A.reload({ waitUntil: 'domcontentloaded' }); await topHas(A, '회원 탈퇴를 마저 할까요?'); check(await gone(`profiles/${arin}`), '멈춘 탈퇴가 있는 동안에는 프로필을 만들지 않음');
  await A.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); (o.querySelector('.sheet-f .btn.ghost') || o.querySelector('[data-close]')).click(); }); await hasToast(A, '탈퇴를 그만뒀어요.');
  await until(() => doc(`profiles/${arin}`), '다시 만든 공개 프로필'); check(!(await gone(`users/${arin}`)), '탈퇴를 그만두면 공개 프로필을 다시 만듦');
  for (const x of [ctxG, ctxN, ctxD, ctxA, ctxB]) await x.close();
}
