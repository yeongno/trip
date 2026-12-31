// 스모크 테스트: 그룹(circles) 1단계 ① 바탕과 화면(basics) · ② 참가 신청(asks) · ③ 초대와 바로 들어오는 링크(invites) · ④ 멤버 관리와 마무리(manages), 4단계 모아 보기 [일정](gathers) · [피드](feeds) · 드문 때(firsts), 5단계 공개 범위와 카드(scopes) · 모집(recruits) · 새 모집 점(dots), 6단계 글의 폭: 올리기와 정리(wides) · 그룹에서 보기(shares) · 새 글 점과 마무리(sweeps) (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=circles
// 그룹 줄 · 새 모임 창의 입구 · 만들기 · 그룹 화면(멤버) · 새로고침과 ‘뒤로’ · 실시간 · 없어진 그룹 · 사람 읽기(loadPeople)
// 두 계정: 두리(Duri, 그룹장) · 나비(Nabi, 나중에 들어온 사람). 멤버는 관리자 REST 로 넣고 뺌(들어오는 화면은 ② · ③ 에서)
// 개발 중에는 몇 묶음만: SMOKE_ONLY=circles CIRCLES_ONLY=puts,accepts
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export async function circlesFlow(h) {
  const only = (process.env.CIRCLES_ONLY || '').split(',').filter(Boolean);
  for (const part of [basics, asks, invites, manages, meets, mingles, outsiders, tidies, puts, accepts, turns, runs, closes, gathers, feeds, firsts, scopes, recruits, dots, wides, shares, sweeps]) if (!only.length || only.includes(part.name)) await part(h);
}
/** 묶음들이 같이 쓰는 도우미 */
function kit({ restGet, fields, sleep }) {
  const REST = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents';
  const val = v => (Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : typeof v === 'boolean' ? { booleanValue: v } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'number' ? { integerValue: String(v) }
    : v && typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } } : { stringValue: String(v) });
  /** 규칙 없이 서버의 칸만 고침 (다른 사람이 한 일을 흉내). drop: 지울 칸 */
  const patch = async (path, o, drop = []) => {
    const mask = Object.keys(o).concat(drop).map(k => `updateMask.fieldPaths=${encodeURIComponent(/^\w+$/.test(k) ? k : `\`${k}\``)}`).join('&');
    const r = await fetch(`${REST}/${path}?${mask}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)])) }) });
    if (!r.ok) throw new Error(`REST ${r.status}: ${await r.text()}`);
  };
  const doc = async path => { const r = await restGet(path); return r.status === 200 ? fields(r.doc) : null; };
  const until = async (fn, what, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`); await sleep(250); } };
  /** 그 그룹의 화면이 열리기를 기다림. members: [멤버] 칸이 아니면 눌러서 엶 · meets · plan: 그 칸이 이미 열려 있어야 함 */
  const inCircle = async (p, id, tab = 'members') => {
    await p.waitForFunction(c => S.hub && S.circle === c && document.querySelector('#brand-t').textContent === curCircle().name && !!document.querySelector('#view [data-key="ci-tabs"]'), {}, id);
    if (tab === 'members') await p.evaluate(() => { if (!document.querySelector('#view [data-key="ci-mem"]')) document.querySelector('#view [data-action="circle-tab"][data-ct="members"]').click(); });
    await p.waitForFunction(t => !!document.querySelector(`#view [data-ct="${t}"][aria-selected="true"]`) && !!document.querySelector(t === 'members' ? '#view [data-key="ci-mem"]' : `#view [data-help="circle-${t}"]`), {}, tab);
    if (tab === 'meets') await p.waitForFunction(c => !navigator.onLine || (CR.cards.cid === c && !CR.cards.busy && (!!CR.cards.list || !!CR.cards.err)), {}, id); // 그룹의 다른 모임(카드)까지 읽은 다음: 그 전에는 비었다고 말하지 않음
  };
  return { patch, doc, until, inCircle };
}
/** 신청 목록을 지금 다시 읽음. 앞의 읽기가 도는 중이면 끝난 뒤에 (도는 중에는 새로 읽지 않아서, 방금 보낸 신청을 놓침) */
const readAsks = async () => { while (CR.asks.busy) await new Promise(r => setTimeout(r, 30)); await loadCircleAsks(curCircle(), { force: true }); };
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
  check(nh.includes('새 모임에 한 번에 초대할 수 있어요') && nh.includes('만든 사람이 그룹장이 돼요') && nh.includes('같은 그룹이어도 내가 어느 모임에 들었는지는 보이지 않아요. 그룹 전체로 글을 올리면 글쓴이가 보이고, 그룹 내 공개 모임이면 모임 이름도 보여요.') && !/[·•—–!]/.test(nh), '만들기 창의 ? 도움말 세 줄', nh);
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
  check(['그룹장부그룹장을 정하고', '부그룹장참가 신청을 수락하고', '멤버멤버 목록을 보고 신청 링크를 보내요', '자기가 들지 않은 모임의 내용은 볼 수 없어요'].every(x => mh.includes(x)), '멤버 ? 도움말: 그룹장 · 부그룹장 · 멤버가 하는 일', mh);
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
  const hadTab = await D.evaluate(() => !!sessionStorage.getItem(CTAB_KEY));
  await D.evaluate(() => { for (const k of ['ppl', 'cinv', 'ginv']) saveLS(k, { a: { b: Date.now() } }); FB.A.signOut(FB.auth); });
  await D.waitForFunction(() => !FB.user && !document.querySelector('#gate').hidden);
  check(hadTab && !(await D.evaluate(() => sessionStorage.getItem(CTAB_KEY))), '로그아웃: 그룹 화면에서 보던 칸(그룹 id)도 이 탭에서 지움');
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
  /** 나리가 다시 신청: 서버가 받았는지와 신청 문서까지 봄 (여기서 어긋나면 운영진 화면에 줄이 안 나타나는 까닭을 알 수 없음) */
  const askAgain = async () => {
    // 운영진의 다시 읽기가 끝난 다음에 신청: 겹치면 에뮬레이터가 ‘그 문서는 없음’을 새 신청보다 늦은 시각으로 답해서, SDK 가 새 신청을 옛 것으로 보고 계속 빈 목록을 냄 (진짜 서버는 읽은 시각이 어긋나지 않음)
    await H.waitForFunction(() => !CR.asks.busy);
    const r = await N.evaluate(async (c, by) => { const r = await askCircle(c, { by, name: '회사 점심' }); render(); return { r, toasts: [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent), reqs: CR.reqs }; }, cid, haru);
    check(r.r === 'ok' && !!(await doc(`circles/${cid}/requests/${nari}`)), '다시 신청하면 서버가 받고 신청 문서가 있음', r);
  };
  const askRow = async b => { await H.evaluate(readAsks); try { await H.waitForSelector(b); } catch (e) { throw new Error(`신청 줄이 안 나타남: ${b} · ${JSON.stringify({ doc: await doc(`circles/${cid}/requests/${nari}`), app: await H.evaluate(u => ({ asks: CR.asks, counts: CR.counts, at: S.circle, hub: S.hub, gone: PPL.gone.has(u), view: (document.querySelector('#view [data-key="ci-asks"]') || { textContent: '' }).textContent }), nari) })}`); } };
  const N = await open(ctxN, `${link}&emu&as=nari`, 'N');
  await quietDenied(async () => { await signedIn(N); await askSheet(N, '참가 신청 보내기'); });
  const nari = await N.evaluate(() => myUid());
  await until(() => doc(`profiles/${nari}`), '나리의 공개 프로필');
  await tap(N, '.ov.open [data-cq="send"]'); await hasToast(N, '참가 신청을 보냈어요.'); await noSheet(N);
  await patch(`circles/${cid}/requests/ghost-1`, { name: '예전사람', photo: '', at: new Date(Date.now() - 864e5) });
  await H.evaluate(c => showCircle(c), cid); await inCircle(H, cid);
  await H.evaluate(readAsks);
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
  await askAgain();
  await askRow(`#view [data-action="circle-ask-no"][data-uid="${nari}"]`);
  await N.evaluate(c => unaskCircle(c), cid); await clearT(H);
  await tap(H, `#view [data-action="circle-ask-no"][data-uid="${nari}"]`); await hasToast(H, '이미 처리했거나 취소한 신청이에요.');
  check(!(await toasts(H)).includes('거절했어요'), '그새 취소한 신청을 거절해도 같은 알림');
  // 수락의 답이 오기 전에 다른 그룹을 엶: 늦게 온 거절이 지금 보는 그룹의 신청 목록을 건드리지 않음
  await askAgain();
  await askRow(`#view [data-action="circle-ask-ok"][data-uid="${nari}"]`);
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
  await askAgain();
  const three = [haru, jun, sora], fill = three.concat(Array.from({ length: 47 }, (_, i) => `cap-u${i}`));
  await patch(`circles/${cid}`, { memberUids: fill });
  await H.evaluate(readAsks);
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
  await H.evaluate(readAsks); await H.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-asks"] .mem-row').length === 2);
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
  await H.evaluate(readAsks); await H.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-asks"] .mem-row').length === 2);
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
  await H.evaluate(readAsks); await H.waitForFunction(n => { const b = document.querySelector('#view [data-action="circle-ask-no"][data-uid="long-1"]'); return b && b.textContent === '거절' && b.closest('.mem-row').textContent.includes(n); }, {}, longNick);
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
  for (let i = 0; i < 12; i++) { await patch(`${base}/requests/mg-r${i}`, { name: `신청${i}`, at: new Date() }); await patch(`${base}/joins/mg-j${i}`, { code: 'j'.repeat(24), at: new Date() }); await patch(`${base}/cuts/mg-c${i}`, { at: new Date() }); await patch(`${base}/asks/mg-a${i}`, { name: `모임${i}`, kind: 'trip', date: '', count: 1, no: 1, by: 'mg-x', byName: '', at: new Date() }); await patch(`${base}/meets/mg-m${i}`, { name: `공개${i}`, kind: 'trip', date: '', end: '', nextDate: '', last: '9999-12-31', count: 1, open: 'card', max: 0, until: 0, born: new Date(), at: new Date() }); }
  const at0 = (await raw(base)).at.timestampValue;
  await setup(G); await tap(G, '.ov.open [data-cs="del"]'); const dl = await topHas(G, '일요 등산 그룹을 지울까요?');
  check(dl.includes('멤버 2명의 목록에서 사라지고 되돌릴 수 없어요. 모임은 지워지지 않고 그룹 없는 모임이 돼요. 내가 못 보는 모임도 있을 수 있어요.'), '지우기 확인 창', dl);
  await noSideScroll(G, '그룹 지우기 창'); await shotsAt(G, 'circle-del', 360, 640);
  await G.evaluate(() => { const real = wipeRefs; let n = 0; wipeRefs = r => { if (++n === 4) { wipeRefs = real; return Promise.reject(Object.assign(new Error('끊김'), { code: 'unavailable' })); } return real(r); }; });
  await press(G, '그룹 지우기'); await hasToast(G, '그룹을 다 지우지 못했어요. 다시 눌러 주세요');
  check(!(await restList(`${base}/asks`)).length && !(await restList(`${base}/meets`)).length && !(await restList(`${base}/requests`)).length && (await restList(`${base}/joins`)).length === 12 && (await doc(base)).owner === garam && await G.evaluate(() => !!curCircle()), '중간에 멈추면: 그룹은 아직 살아 있고 알림');
  await sleep(700); await clearT(G); await tap(G, '.ov.open [data-cs="del"]'); await topHas(G, '지울까요?'); await press(G, '그룹 지우기'); await hasToast(G, '일요 등산 그룹을 지웠어요.'); await onHub(G); await noSheet(G);
  const shell = await raw(base), left = (await Promise.all(['asks', 'meets', 'requests', 'joins', 'cuts', 'secret'].map(x => restList(`${base}/${x}`)))).map(x => x.length).join();
  check(Object.keys(shell).sort().join() === 'at,gone,memberUids' && shell.gone.booleanValue === true && !(shell.memberUids.arrayValue.values || []).length && shell.at.timestampValue === at0 && left === '0,0,0,0,0,0', '다시 누르면 이어서: 껍데기(gone · 빈 멤버 · 만든 때)만 남고 아래 문서는 없음', { shell, left });
  await onHub(N); await hasToast(N, '일요 등산 그룹이 지워졌거나 멤버에서 빠졌어요.');
  check(!(await N.$('.cir-row')) && !(await G.$('.cir-row')) && !(await toasts(G)).includes('빠졌어요') && !(await toasts(G)).includes('지우는 중'), '모두의 그룹 줄에서 사라짐 (지운 사람에게는 지웠다는 알림만)');
  const solo = await G.evaluate(async () => { const id = await createCircle('혼자 그룹'); showCircle(id); return id; }); await inCircle(G, solo); await setup(G);
  check((await setRows(G)) === '혼자 그룹|BUTTON,그룹 지우기|BUTTON', '그룹장 혼자면 나가기가 없음', await setRows(G));
  await tap(G, '.ov.open [data-cs="del"]'); const dl1 = await topHas(G, '지울까요?'); check(dl1.includes('그룹이 사라지고 되돌릴 수 없어요. 모임은 지워지지 않고 그룹 없는 모임이 돼요.') && !dl1.includes('못 보는 모임'), '나만 있을 때의 확인 글', dl1); await press(G, '그룹 지우기'); await hasToast(G, '혼자 그룹을 지웠어요.');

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
/** 그룹 안의 모임: [모임] 칸 · 처음 칸 · 그룹 안에 만들기 (2단계) */
/** 그룹 안의 모임을 보는 흐름들이 같이 쓰는 도우미 (새 모임 폼 · 알림 · 서버 문서) */
function formKit({ browser, BASE, open, tap, sheetReady, signedIn, onHub, restGet, restList, fields, sleep }) {
  const drop = path => fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/${path}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  const raw = async path => { const r = await restGet(path); return r.status === 200 ? r.doc.fields : null; };
  const clearT = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const toasts = p => p.$$eval('#toasts .toast', els => els.map(e => e.textContent));
  const login = async as => { const ctx = await browser.createBrowserContext(), p = await open(ctx, `${BASE}?emu&as=${as}`, as[0].toUpperCase()); await signedIn(p); await onHub(p); await p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick); return [p, await p.evaluate(() => myUid()), ctx]; };
  const FORM = '.ov.open form[data-form="edit"]', FOOT = '.ov.open .sheet-f';
  /** 폼에서 고른 그룹 · 공개 범위(mode)와 들어오는 방법(how) · 아래 버튼 · 까닭 · 잠겼는지 */
  const st = p => p.evaluate(() => {
    const o = [...document.querySelectorAll('.ov.open')].find(x => x.querySelector('form[data-form="edit"]')); if (!o) return null;
    const f = o.querySelector('form'), on = s => { const b = f.querySelector(`${s}[aria-pressed="true"]`); return b ? b.textContent : null; }, say = f.querySelector('[data-cfe]');
    return { name: f.elements['이름'].value, note: f.querySelector('.form-note') ? f.querySelector('.form-note').textContent : '', opts: [...f.querySelectorAll('[data-nf-c]')].map(b => b.textContent).join(), cir: on('[data-nf-c]'), hid: f.elements._circle && f.elements._circle.value,
      mode: on('[data-nf-s]'), modeShown: !!f.querySelector('[data-nf-s]') && !!f.querySelector('[data-nf-s]').getClientRects().length, how: on('[data-nf-m]'), howShown: !!f.querySelector('[data-nf-m]') && !!f.querySelector('[data-nf-m]').getClientRects().length, pw: f.elements.pw ? f.elements.pw.value : null, pwShown: !!f.elements.pw && !!f.elements.pw.getClientRects().length,
      foot: [...o.querySelectorAll('.sheet-f .btn')].map(b => b.textContent + (b.disabled ? '(꺼짐)' : '')).join(), say: say ? say.textContent.trim() : '', role: say && say.firstElementChild ? say.firstElementChild.getAttribute('role') : '',
      locked: [...f.querySelectorAll('input,textarea,select,button')].filter(x => x.type !== 'hidden').every(x => x.disabled), focus: document.activeElement ? document.activeElement.textContent.trim().slice(0, 20) : '' };
  });
  const pick = async (p, sel) => { await sheetReady(p, `.ov.open ${sel}`); await tap(p, `.ov.open ${sel}`); await p.waitForSelector(`${FORM} input[name="이름"]`); await sleep(200); };
  /** 그룹 화면의 추가 버튼 → 종류 고르기 → 폼 */
  const newIn = async (p, sel = '[data-kind="meetup"]') => { await tap(p, '#fab'); await pick(p, sel); };
  const newOut = async (p, sel = '[data-kind="meetup"]') => { await tap(p, '[data-action="new-group"]'); await pick(p, sel); };
  const named = async (p, name) => { await p.$eval(`${FORM} input[name="이름"]`, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, name); };
  const save = p => tap(p, `${FOOT} [data-save]`);
  const press = (p, t) => p.evaluate(t => { const b = [...[...document.querySelectorAll('.ov.open')].pop().querySelectorAll('button')].find(b => b.textContent.trim() === t); if (!b || b.disabled) throw new Error(`누를 수 없음: ${t}`); b.click(); }, t);
  const opened = async (p, name) => { await p.waitForFunction(n => !S.hub && curTrip() && curTrip().이름 === n && !overlays.length, {}, name); return p.evaluate(() => curTrip().id); };
  /** 서버에 있는 그 이름의 모임들 */
  const served = async name => (await restList('groups')).filter(d => fields(d).이름 === name);
  const said = (p, t) => p.waitForFunction(t => { const e = document.querySelector('.ov.open [data-cfe]'); return e && e.textContent.includes(t); }, {}, t);
  /** 모임 문서를 쓰는 setDoc 만 가로챔. how: hold 진짜로 보내고 답만 붙듦 · lost 진짜로 보내고 답은 잃음(한 번) */
  const trap = (p, how) => p.evaluate(how => {
    const real = window.__realF = window.__realF || FB.F; window.__sent = 0;
    const wait = new Promise(r => { window.__go = r; }); let once = true;
    FB.F = { ...real, setDoc: async (ref, ...a) => {
      if (!ref.path.startsWith('groups/')) return real.setDoc(ref, ...a);
      window.__sent++; const v = await real.setDoc(ref, ...a);
      if (how === 'hold') await wait;
      if (how === 'lost' && once) { once = false; throw Object.assign(new Error('x'), { code: 'unavailable' }); }
      return v;
    } };
  }, how);
  const untrap = p => p.evaluate(() => { FB.F = window.__realF || FB.F; if (window.__go) window.__go(); });
  const tabs = p => p.$$eval('#view [data-key="ci-tabs"] button', els => els.map(b => `${b.textContent}${b.getAttribute('aria-selected') === 'true' ? '*' : ''}`).join());
  const cards = p => p.evaluate(() => ({ list: [...document.querySelectorAll('#view .gcard:not(.arch) .gc-t b')].map(b => b.textContent).join(), arch: [...document.querySelectorAll('#view .gcard.arch .gc-t b')].map(b => b.textContent).join(), tog: (document.querySelector('#view .arch-tog') || { textContent: '' }).textContent.trim(), none: (document.querySelector('#view .hub-none, #view .hub-empty p') || { textContent: '' }).textContent }));
  const chip = c => `#view [data-action="open-circle"][data-cid="${c}"]`;
  const noKeys = f => !!f && !Object.keys(f).some(k => k.startsWith('circle'));
  return { drop, raw, clearT, toasts, login, FORM, FOOT, st, pick, newIn, newOut, named, save, press, opened, served, said, trap, untrap, tabs, cards, chip, noKeys };
}
async function meets(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, hasToast, helpText, text,
    shots, shotsAt, noSideScroll, restGet, restList, fields, mkGroup, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, FORM, FOOT, st, pick, newIn, newOut, named, save, press, opened, served, said, trap, untrap, tabs, cards, chip, noKeys } = formKit(h);

  /* ══════════ 그룹이 없는 사람: 폼과 저장이 예전 그대로 ══════════ */
  const [[M, mira, ctxM], [T, taeo, ctxT]] = [await login('mira'), await login('taeo')];
  await newOut(T);
  const plain = await T.$eval(FORM, f => ({ sec: !!f.querySelector('.f-sec, [data-nf-c], [data-cfe]'), names: [...f.elements].map(e => e.name).filter(n => /^_|^pw$/.test(n)).join() }));
  const ph = await helpText(T);
  check(!plain.sec && !plain.names && ph.includes('날짜') && !ph.includes('그룹') && !ph.includes('친구'), '그룹이 없으면 새 모임 폼과 그 도움말에 그룹 이야기가 없음', [plain, ph]);
  await named(T, '혼자 모임'); await save(T);
  const solo0 = await opened(T, '혼자 모임'); await until(() => raw(`groups/${solo0}`), '혼자 모임');
  check(noKeys(await raw(`groups/${solo0}`)), '그룹이 없는 사람의 모임 문서에는 그룹 칸이 아예 없음 (빈 값으로도)');
  await toHub(T);

  /* ══════════ 처음 칸 · 배지 · 새로고침 ══════════ */
  const cid = await M.evaluate(() => createCircle('등산 모임')), cid2 = await M.evaluate(() => createCircle('회사 점심')), base = `circles/${cid}`;
  await tap(M, chip(cid)); await inCircle(M, cid, 'meets');
  check((await tabs(M)) === '모임*,일정,피드,멤버' && (await text(M, '#fab')) === '새 모임' && (await cards(M)).none === '이 그룹에서 함께하는 모임이 아직 없어요' && (await text(M, '#view .hub-empty .btn')) === '새 모임' && !(await M.$('#view [data-key="ci-mem"]')), '내 모임에서 들어오면 [모임] 칸: 빈 칸 · 추가 버튼은 ‘새 모임’', [await tabs(M), await cards(M)]);
  const mh = await helpText(M, '#view [data-help="circle-meets"]');
  check(['내가 든 모임과, 그룹 내 공개로 연 다른 모임이 보여요. 비공개인 모임은 그룹장에게도 보이지 않아요.', '들지 않은 모임은 이름, 날짜, 인원만 보여요.', '그룹 멤버만 들어올 수 있어요', '그룹에서 뺄 수 있어요'].every(x => mh.includes(x)) && !/[·•—–!]/.test(mh), '모임 도움말 네 줄', mh);
  await noSideScroll(M, '그룹 [모임] 칸(빔)'); await shots(M, 'circle-meets-empty'); await shotsAt(M, 'circle-meets-empty', 360, 640);
  await tap(M, '#view [data-ct="members"]'); await M.waitForSelector('#view [data-key="ci-mem"]');
  check((await tabs(M)) === '모임,일정,피드,멤버*' && (await text(M, '#fab')) === '초대하기' && await M.evaluate(() => history.state.c === S.circle && loadLS('prefs', {}).circleTab === undefined), '[멤버] 칸: 추가 버튼은 ‘초대하기’ · 칸을 바꿔도 history 와 기기 설정에는 그대로');
  await M.reload({ waitUntil: 'domcontentloaded' }); await signedIn(M);
  await M.waitForFunction(c => S.circle === c && !!document.querySelector('#view [data-key="ci-mem"]'), {}, cid);
  check((await tabs(M)) === '모임,일정,피드,멤버*', '새로고침하면 보던 칸 그대로');
  await tap(M, '#back'); await onHub(M); await tap(M, chip(cid)); await inCircle(M, cid, 'meets');
  check((await tabs(M)) === '모임*,일정,피드,멤버', '나갔다가 다시 들어오면 다시 [모임]');
  await patch(`${base}/requests/${taeo}`, { name: 'Taeo', photo: '', at: new Date() });
  await toHub(M); await M.reload({ waitUntil: 'domcontentloaded' }); await signedIn(M); await onHub(M); await M.waitForSelector(`${chip(cid)} .count-dot`);
  await tap(M, chip(cid)); await M.waitForFunction(() => !!document.querySelector('#view [data-key="ci-asks"] .mem-row'));
  check((await tabs(M)) === '모임,일정,피드,멤버*', '기다리는 참가 신청이 있는 그룹은 [멤버] 칸부터 (배지는 아래 띠에 있어서 안 그림)', await tabs(M));
  await tap(M, '#view [data-ct="meets"]'); await M.waitForSelector('#view [data-key="cm-none"]');
  check((await tabs(M)) === '모임*,일정,피드,멤버1' && await M.$eval('#view [data-ct="members"]', b => b.getAttribute('aria-label')) === '멤버, 참가 신청 1개', '[모임]을 볼 때는 [멤버] 탭에 신청 수', await tabs(M));
  await noSideScroll(M, '그룹 칸 고르기(배지)'); await shots(M, 'circle-tabs-badge'); await shotsAt(M, 'circle-tabs-badge', 360, 640);
  await drop(`${base}/requests/${taeo}`); await M.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await M.waitForFunction(() => !document.querySelector('#view [data-ct="members"] .count-dot'));

  /* ══════════ 그룹 화면에서 만들기: 서버의 답을 기다림 ══════════ */
  await tap(M, '#view .hub-empty [data-action="circle-meet"]'); await sheetReady(M, '.ov.open .tpl');
  check(!(await M.$('.ov.open [data-new-circle]')), '그룹에서 연 종류 고르기에는 ‘그룹 만들기’ 줄이 없음');
  await pick(M, '[data-kind="meetup"]');
  let s = await st(M);
  check(s.note === '등산 모임 그룹 안에 만들어요.' && s.opts === '없음,등산 모임,회사 점심' && s.cir === '등산 모임' && s.hid === cid && s.mode === '그룹 내 공개' && s.modeShown && !s.howShown && !s.pwShown && s.foot === '추가하기' && !s.say, '폼: 맨 위 한 줄 · 그룹이 골라져 있고 공개 범위는 그룹 내 공개가 처음', s);
  const fh = await helpText(M);
  check(['그룹그룹 안에 만들면 그 그룹의 멤버만', '함께할 사람고른 사람의 받은 초대에', '공개 범위이 모임이 있다는 것을 누구에게 보일지 정해요. 내용은 들어온 사람만 봐요.'].every(x => fh.includes(x)) && !fh.includes('친구에게 보이기') && !/[·•—–!]/.test(fh), '폼의 ? 도움말: 그룹 · 함께할 사람 · 공개 범위', fh);
  await noSideScroll(M, '새 모임 폼(그룹)'); await shots(M, 'circle-form'); await shotsAt(M, 'circle-form', 360, 640);
  await named(M, '3월 산행');
  await trap(M, 'hold'); await save(M);
  await M.waitForFunction(() => window.__sent === 1 && FB.tripDocs.some(d => d.data.이름 === '3월 산행')); await sleep(300);
  s = await st(M);
  check(s.locked && s.foot === '만드는 중…(꺼짐)' && s.name === '3월 산행' && await M.evaluate(() => S.hub && !S.data.여행.some(t => t.이름 === '3월 산행') && document.querySelector('.ov.open [data-save]').getAttribute('aria-busy') === 'true'), '답을 기다리는 동안: 창과 적은 글 그대로 · 칸은 잠금 · 목록에는 아직 없음', s);
  await shots(M, 'circle-form-wait'); await clearT(M);
  await untrap(M);
  const g1 = await opened(M, '3월 산행'); await hasToast(M, '3월 산행 모임을 만들었어요.');
  const f1 = await raw(`groups/${g1}`), c1 = await raw(`${base}/meets/${g1}`);
  check(f1.circle.stringValue === cid && f1.circleNo.integerValue === '1' && f1.circleName.stringValue === '등산 모임' && f1.circleOpen.stringValue === 'card' && f1.circleMax.integerValue === '0' && f1.circleUntil.integerValue === '0' && Object.keys(f1).filter(k => k.startsWith('circle')).length === 6 && !!c1 && !f1.joinMode && f1.owner.stringValue === mira && f1.kind.stringValue === 'meetup', '서버의 모임: circle · circleNo(정수 1) · circleName 에 이어 범위 칸 셋과 카드, 친구 공개 칸 없음', Object.keys(f1));
  check((await toasts(M)).length === 1, '알림은 하나만', await toasts(M));

  /* ── 뒤로 세 단계 · 새로고침 뒤에도 ── */
  check((await M.$eval('#back', b => b.getAttribute('aria-label'))) === '그룹으로', '그룹에서 만든 모임의 ‘‹’는 그룹으로');
  await tap(M, '#back'); await inCircle(M, cid, 'meets');
  check((await tabs(M)) === '모임*,일정,피드,멤버' && (await cards(M)).list === '3월 산행' && !!(await M.$('#view .gcard .k-meetup')), '모임 → 그룹의 [모임] 칸: 카드에 종류 태그', await cards(M));
  await tap(M, '#view .gcard [data-action="open-group"]'); await opened(M, '3월 산행');
  await M.reload({ waitUntil: 'domcontentloaded' }); await signedIn(M); await opened(M, '3월 산행');
  await M.goBack(); await inCircle(M, cid, 'meets'); check((await tabs(M)) === '모임*,일정,피드,멤버', '새로고침한 뒤의 ‘뒤로’도 그룹의 [모임] 칸');
  await M.goBack(); await onHub(M); await M.waitForFunction(() => !S.circle);
  await tap(M, chip(cid)); await inCircle(M, cid, 'meets'); await tap(M, '#view .gcard [data-action="group-menu"]'); await sheetReady(M, '.ov.open [data-g="open"]'); await tap(M, '.ov.open [data-g="open"]'); await opened(M, '3월 산행');
  await tap(M, '#back'); await inCircle(M, cid, 'meets'); check(true, '카드 메뉴의 ‘열기’로 연 모임도 ‘‹’가 그룹으로');

  /* ── 카드 차례 · 보관함 (서버에서 바뀐 것도 바로) ── */
  const mk = async (이름, 시작일, c = cid, n = '등산 모임') => { const id = await mkGroup(M, { kind: 'meetup', 이름, 시작일 }); await M.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, id); if (c) await patch(`groups/${id}`, { circle: c, circleNo: 1, circleName: n }); return id; };
  await patch(`groups/${g1}`, { 시작일: '2031-03-06', 종료일: '2031-03-06' });
  await mk('2월 산행', '2031-02-06'); await mk('아무 때나', ''); const past = await mk('지난 산행', '2020-01-04'); await mk('그룹 밖', '2031-01-01', '');
  await M.waitForFunction(() => document.querySelectorAll('#view .gcard').length === 3 && !!document.querySelector('#view .arch-tog'));
  let k = await cards(M); const arch0 = await M.evaluate(() => S.archOpen);
  check(k.list === '2월 산행,3월 산행,아무 때나' && !k.arch && k.tog === '보관함 1', '[모임]: 이 그룹의 것만, 다가오는 순 → 날짜 없음 → 보관함', k);
  await tap(M, '#view .arch-tog'); await M.waitForSelector('#view .gcard.arch');
  k = await cards(M); check(k.arch === '지난 산행' && await M.evaluate(a => S.archOpen === a && S.circleArch, arch0), '보관함 펼침은 내 모임의 것과 따로', k);
  await noSideScroll(M, '그룹 [모임] 칸'); await shots(M, 'circle-meets'); await shotsAt(M, 'circle-meets', 360, 640);
  await tap(M, `#view .gcard[data-key="g-${past}"] [data-action="fav-toggle"]`); await M.waitForFunction(() => !document.querySelector('#view .arch-tog'));
  check((await M.$eval('#view .gcard .gc-t b', b => b.textContent)) === '지난 산행', '즐겨찾기는 지난 것도 맨 위'); await clearT(M);
  await mk('작년 점심', '2020-05-05', cid2, '회사 점심'); await toHub(M); await tap(M, chip(cid2)); await inCircle(M, cid2, 'meets'); await M.waitForSelector('#view .arch-tog');
  k = await cards(M); check(k.none === '다가오는 모임이 없어요' && k.tog === '보관함 1', '지난 모임만 있을 때', k); await shots(M, 'circle-meets-past');
  await toHub(M); await tap(M, chip(cid)); await inCircle(M, cid, 'meets');

  /* ── 일반 저장으로는 그룹 칸이 바뀌지 않음 ── */
  await M.evaluate(id => updateRow('여행', id, { circle: '', circleNo: 2, circleName: '몰래', circleMax: 3, 메모: '물 챙기기' }), g1);
  await until(async () => (await doc(`groups/${g1}`)).메모 === '물 챙기기', '메모 저장'); const kept = await doc(`groups/${g1}`);
  check(kept.circle === cid && kept.circleNo === 1 && kept.circleName === '등산 모임' && kept.circleMax === 0 && kept.circleOpen === 'card', '일반 저장에 섞인 그룹 칸은 보내지 않음 (정보 고치기 · 되돌리기 · AI 제안이 타는 길)', kept);

  /* ══════════ 템플릿: 모임이 생긴 다음에 행 ══════════ */
  await M.evaluate(() => putTemplate(uid('템플릿'), { name: '산행 틀', kind: 'meetup', modules: ['plan', 'prep'], bar: [], prep: [{ t: '물', g: '' }, { t: '간식', g: '' }], plans: [{ d: 0, t: '09:00', title: '출발', place: '', c: '' }] }));
  await newIn(M, '.tpl.mine'); s = await st(M);
  check(s.note.startsWith('등산 모임 그룹 안에 만들어요.') && (await M.$$eval(`${FORM} .form-note`, e => e.map(x => x.textContent).join('|'))) === '등산 모임 그룹 안에 만들어요.|산행 틀 템플릿으로 만들어요. 기능 2개, 할 일 2개, 일정 1개', '템플릿이면 그룹 줄이 먼저, 템플릿 줄이 다음');
  await named(M, '틀로 만든 산행'); await trap(M, 'hold'); await save(M); await M.waitForFunction(() => window.__sent === 1); await sleep(500);
  const tid = await M.evaluate(() => FB.tripDocs.find(d => d.data.이름 === '틀로 만든 산행').id);
  const before = [await M.evaluate(i => S.data.준비.concat(S.data.일정).filter(r => r.여행 === i).length, tid), (await restList(`groups/${tid}/rows`)).length];
  await clearT(M); await untrap(M); await opened(M, '틀로 만든 산행'); await hasToast(M, '틀로 만든 산행 모임을 만들었어요. 템플릿의 할 일 2개, 일정 1개도 넣었어요.');
  await until(async () => (await restList(`groups/${tid}/rows`)).length === 3, '템플릿 행 3개');
  check(before.join() === '0,0', '템플릿의 행은 모임이 확정된 뒤에만 보냄', before);
  await tap(M, '#back'); await inCircle(M, cid, 'meets');

  /* ══════════ 거절 · 이름이 바뀜 · 그룹에서 빠짐 ══════════ */
  // 이 기기가 아직 옛 이름을 아는 채로 저장: 조용히 새 이름으로 한 번 더
  await quietDenied(async () => {
    await M.evaluate(() => { CR.off(); CR.off = null; }); // 그룹 목록 듣기를 멈춤 → 그새 바뀐 것을 모름
    await patch(base, { name: '일요 등산' });
    await newIn(M); await named(M, '이름이 바뀐 날'); await clearT(M); await save(M); await opened(M, '이름이 바뀐 날');
  });
  const renamed = (await served('이름이 바뀐 날')).map(fields); await hasToast(M, '이름이 바뀐 날 모임을 만들었어요.');
  check(renamed.length === 1 && renamed[0].circleName === '일요 등산' && renamed[0].circle === cid && (await toasts(M)).length === 1, '그새 그룹 이름이 바뀌었으면 말하지 않고 새 이름으로 만들어짐', renamed.map(x => x.circleName));
  await tap(M, '#back'); await inCircle(M, cid, 'meets');
  await quietDenied(async () => {
    await patch(base, { owner: taeo, memberUids: [taeo] });
    await newIn(M, '.tpl.mine'); await named(M, '빠진 날'); await save(M); await said(M, '그룹 안에 만들지 못했어요.');
  });
  s = await st(M);
  check(s.say === '그룹 안에 만들지 못했어요. 그룹이 지워졌거나 그룹에서 빠졌을 수 있어요.' && s.role === 'alert' && s.foot === '그룹 없이 만들기,다시 시도' && s.focus === '다시 시도' && s.name === '빠진 날' && s.cir === '등산 모임' && !s.locked, '그룹에서 빠졌으면: 적은 것 그대로 · 까닭 한 줄 · 두 버튼', s);
  check(!(await served('빠진 날')).length && await M.evaluate(() => !S.data.여행.some(t => t.이름 === '빠진 날') && !S.data.준비.concat(S.data.일정).some(r => !S.data.여행.some(t => t.여행 === r.여행))), '거절되면 모임도 템플릿의 행도 없음');
  await noSideScroll(M, '새 모임 폼(거절)'); await shots(M, 'circle-form-no'); await shotsAt(M, 'circle-form-no', 360, 640);
  await named(M, '빠진 날 산책'); s = await st(M);
  check(!s.say && s.foot === '추가하기', '칸을 고치면 까닭과 두 버튼을 거둠', s);
  await quietDenied(async () => { await save(M); await said(M, '그룹 안에 만들지 못했어요.'); });
  await clearT(M); await press(M, '그룹 없이 만들기'); const solo = await opened(M, '빠진 날 산책'); await hasToast(M, '빠진 날 산책 모임을 만들었어요. 템플릿의 할 일 2개, 일정 1개도 넣었어요.');
  await until(async () => (await restList(`groups/${solo}/rows`)).length === 3, '그룹 없는 모임의 템플릿 행');
  check(noKeys(await raw(`groups/${solo}`)) && (await served('빠진 날 산책')).length === 1, '‘그룹 없이 만들기’: 그룹 칸이 없는 모임 하나');
  await toHub(M);

  /* ── 적는 동안 그룹에서 빠짐: 폼은 그대로 ── */
  await patch(base, { owner: mira, memberUids: [mira, taeo], name: '등산 모임' }); await M.evaluate(() => crStart()); await M.waitForFunction(c => (circleById(c) || {}).name === '등산 모임' && CR.fresh, {}, cid);
  await tap(M, chip(cid)); await inCircle(M, cid, 'meets'); await newIn(M); await named(M, '적던 모임'); await clearT(M);
  await patch(base, { owner: taeo, memberUids: [taeo] }); await M.waitForFunction(c => !circleById(c) && !S.circle, {}, cid); await hasToast(M, '이 그룹을 더는 볼 수 없어요.');
  s = await st(M);
  check(s && s.name === '적던 모임' && s.cir === '없음' && s.hid === '' && !s.note && !s.modeShown && s.opts === '없음,회사 점심' && (await toasts(M)).length === 1, '적는 동안 그룹에서 빠지면 폼은 그대로, 그룹 고르기만 ‘없음’ (알림 하나)', [s, await toasts(M)]);
  await M.goBack(); await M.waitForFunction(() => !overlays.length); await onHub(M);
  // 닫아 둔 사이에 빠짐
  await patch(base, { owner: mira, memberUids: [mira, taeo] }); await M.waitForFunction(c => !!circleById(c), {}, cid);
  await newOut(M); await named(M, '닫아 둔 모임'); await tap(M, `${FORM} [data-nf-c="${cid}"]`); await clearT(M);
  await M.goBack(); await hasToast(M, '저장하지 않고 닫았어요.'); await patch(base, { owner: taeo, memberUids: [taeo] }); await M.waitForFunction(c => !circleById(c), {}, cid);
  await tap(M, '#toasts button'); await M.waitForSelector(FORM); await hasToast(M, '이 그룹을 더는 볼 수 없어요.'); s = await st(M);
  check(s.name === '닫아 둔 모임' && s.cir === '없음', '닫아 둔 사이에 빠졌으면 다시 연 폼에서 ‘없음’으로 · 적은 것은 그대로', s);
  await closeSheets(M); await clearT(M);
  await patch(base, { owner: mira, memberUids: [mira, taeo] }); await M.waitForFunction(c => !!circleById(c), {}, cid);

  /* ══════════ 오프라인 · 느린 연결 ══════════ */
  await tap(M, chip(cid)); await inCircle(M, cid, 'meets'); await newIn(M); await named(M, '비행기 안에서');
  M.offline = true; await M.setOfflineMode(true); await M.waitForFunction(() => !navigator.onLine); await save(M); await said(M, '인터넷에 연결되어 있지 않아 그룹 안에 만들 수 없어요.');
  s = await st(M); check(s.name === '비행기 안에서' && s.cir === '등산 모임' && s.role === 'alert' && s.foot === '그룹 없이 만들기,다시 시도' && !s.locked, '오프라인: 폼 그대로 · 두 버튼', s);
  await shots(M, 'circle-form-off'); await shotsAt(M, 'circle-form-off', 360, 640);
  await M.setOfflineMode(false); await M.waitForFunction(() => navigator.onLine); await sleep(500); M.offline = false;
  await clearT(M); await press(M, '다시 시도'); const off = await opened(M, '비행기 안에서');
  check((await served('비행기 안에서')).length === 1 && (await doc(`groups/${off}`)).circle === cid, '연결된 뒤 ‘다시 시도’ → 그룹 안의 모임 하나');
  await tap(M, '#back'); await inCircle(M, cid, 'meets');
  await newIn(M); await named(M, '느린 산행'); await trap(M, 'hold'); await save(M); await said(M, '연결이 느려요. 창을 닫아도 이어서 만들어요.');
  s = await st(M); check(s.foot === '만드는 중…(꺼짐)' && s.role === 'status' && s.locked, '오래 걸리면 한 줄만 (‘그룹 없이 만들기’는 주지 않음)', s); await shots(M, 'circle-form-slow'); await clearT(M);
  await M.goBack(); await M.waitForFunction(() => !overlays.length); await sleep(400); const shut = await toasts(M);
  await untrap(M); await hasToast(M, '느린 산행 모임을 만들었어요.');
  check(!shut.length && await M.evaluate(c => S.hub && S.circle === c && S.data.여행.some(t => t.이름 === '느린 산행'), cid), '기다리다 창을 닫으면 ‘다시 열기’ 없이 이어서 만들고 화면은 그대로', shut);
  await tap(M, '#toasts button'); await opened(M, '느린 산행'); await tap(M, '#back'); await inCircle(M, cid, 'meets'); check(true, '알림의 ‘열기’ → 그 모임, 뒤로는 그룹');

  /* ══════════ 내 모임에서 시작 · 친구에게 보이기 · 답을 잃음 ══════════ */
  await toHub(M); await newOut(M); s = await st(M);
  check(s.opts === '없음,등산 모임,회사 점심' && s.cir === '없음' && !s.note && !s.modeShown && s.foot === '추가하기', '내 모임에서 연 폼: 그룹은 ‘없음’이 처음 · 아래 칸은 없음', s);
  await shots(M, 'circle-form-hub'); await shotsAt(M, 'circle-form-hub', 360, 640);
  await named(M, '점심 번개'); await tap(M, `${FORM} [data-nf-c="${cid2}"]`); await tap(M, `${FORM} [data-nf-s="friends"]`); await tap(M, `${FORM} [data-nf-m="password"]`); await M.type(`${FORM} input[name="pw"]`, '1234'); await save(M); await M.waitForSelector(`${FORM} .f-err`);
  check((await text(M, `${FORM} .f-err`)) === '비밀번호는 6자 이상이어야 해요.' && !(await served('점심 번개')).length, '짧은 비밀번호는 지금 창과 같은 글로 막음');
  await M.type(`${FORM} input[name="pw"]`, 'lunch'); await noSideScroll(M, '새 모임 폼(비밀번호)'); await shots(M, 'circle-form-pass'); await shotsAt(M, 'circle-form-pass', 360, 640); await clearT(M);
  await M.goBack(); await hasToast(M, '저장하지 않고 닫았어요.'); await tap(M, '#toasts button'); await M.waitForSelector(FORM); await sleep(200); s = await st(M);
  check(s.name === '점심 번개' && s.cir === '회사 점심' && s.mode === '친구만 공개' && s.how === '비밀번호' && s.howShown && s.pw === '1234lunch' && s.pwShown, '실수로 닫고 ‘다시 열기’: 고른 그룹 · 공개 범위 · 비밀번호까지 그대로', s);
  await trap(M, 'lost'); await save(M); await said(M, '그룹 안에 만들지 못했어요 (서버에 연결하지 못했어요)'); await clearT(M); await press(M, '다시 시도');
  const lunch = await opened(M, '점심 번개'); await hasToast(M, '점심 번개 모임을 만들었어요.'); await untrap(M);
  const lf = await doc(`groups/${lunch}`);
  check((await served('점심 번개')).length === 1 && lf.circle === cid2 && lf.circleName === '회사 점심' && lf.joinMode.friends === 'password' && /^[0-9a-f]{64}$/.test(lf.passHash) && lf.passV === 2 && !lf.circleOpen, '답을 못 받은 뒤 ‘다시 시도’ → 모임은 하나 · 친구만 공개(비밀번호)까지 켜짐', lf);
  await M.goBack(); await onHub(M); check(await M.evaluate(() => !S.circle), '내 모임에서 시작했으면 ‘뒤로’는 내 모임');
  // 답만 잃고 이미 만들어진 뒤 ‘그룹 없이 만들기’: 하나 더 만들지 않고 만들어진 모임으로
  await newOut(M); await named(M, '답 잃은 번개'); await tap(M, `${FORM} [data-nf-c="${cid2}"]`); await trap(M, 'lost'); await save(M); await said(M, '그룹 안에 만들지 못했어요 (서버에 연결하지 못했어요)');
  await M.waitForFunction(() => S.data.여행.some(t => t.이름 === '답 잃은 번개')); await clearT(M); await press(M, '그룹 없이 만들기'); await opened(M, '답 잃은 번개'); await untrap(M); await hasToast(M, '답 잃은 번개 모임을 만들었어요.'); /* 공개 범위까지 끝난 뒤의 알림: 늦게 오면 다음 확인에 섞임 */
  const lost = (await served('답 잃은 번개')).map(fields);
  check(lost.length === 1 && lost[0].circle === cid2 && await M.evaluate(() => S.data.여행.filter(t => t.이름 === '답 잃은 번개').length) === 1, '답을 잃었지만 이미 만들어졌으면 ‘그룹 없이 만들기’도 그 모임을 엶 (모임은 하나)', lost);
  await M.goBack(); await onHub(M);
  // 둘째 쓰기(공개 범위)만 실패
  await newOut(M); await named(M, '저녁 번개'); await tap(M, `${FORM} [data-nf-c="${cid2}"]`); await tap(M, `${FORM} [data-nf-s="friends"]`); s = await st(M);
  check(s.how === '승인' && s.howShown && !s.pwShown, '친구만 공개를 고르면 들어오는 방법이 나오고 처음은 승인', s);
  await M.evaluate(() => { const real = window.__realF = window.__realF || FB.F; FB.F = { ...real, runTransaction: () => Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' })) }; });
  await clearT(M); await save(M); const dinner = await opened(M, '저녁 번개'); await hasToast(M, '저녁 번개 모임을 만들었어요. 공개 범위는 바꾸지 못해서 비공개예요.');
  check((await toasts(M)).join() === '저녁 번개 모임을 만들었어요. 공개 범위는 바꾸지 못해서 비공개예요.다시 하기' && !(await doc(`groups/${dinner}`)).joinMode && !(await doc(`groups/${dinner}`)).circleOpen, '공개 범위만 실패하면 비공개로 남고 알림 하나에 ‘다시 하기’', await toasts(M));
  await M.evaluate(() => { FB.F = window.__realF; }); await tap(M, '#toasts button'); await sheetReady(M, '.ov.open [data-sc="friends"]'); await tap(M, '.ov.open [data-sc="friends"]'); await tap(M, '.ov.open [data-sc-save]');
  await until(async () => ((await doc(`groups/${dinner}`)).joinMode || {}).friends === 'approval', '다시 하기 → 승인으로 켜짐'); check(true, '‘다시 하기’ → 공개 범위 창에서 켜짐'); await M.waitForFunction(() => !overlays.length); await toHub(M);

  /* ══════════ 그룹에서 연 모임을 지움 → 그룹의 [모임] ══════════ */
  await tap(M, chip(cid)); await inCircle(M, cid, 'meets'); await clearT(M); await tap(M, `#view .gcard[data-key="g-${off}"] [data-action="open-group"]`); await opened(M, '비행기 안에서');
  await M.evaluate(() => openForm('여행', curTrip().id)); await sheetReady(M, '.ov.open [data-del]'); await tap(M, '.ov.open [data-del]'); await sheetReady(M, '.ov.open .confirm-msg'); await tap(M, '.ov.open .btn.danger.solid');
  await inCircle(M, cid, 'meets'); await until(async () => !(await raw(`groups/${off}`)), '모임 지움'); await M.waitForFunction(() => !overlays.length && !backDone);
  check((await tabs(M)) === '모임*,일정,피드,멤버' && !(await cards(M)).list.includes('비행기 안에서'), '그룹에서 연 모임을 지우면 그 그룹의 [모임] 칸으로', await cards(M));
  await M.goBack(); await onHub(M); await M.waitForFunction(() => !S.circle); check(true, '그 뒤의 ‘뒤로’ 한 번에 내 모임');
  for (const c of [ctxM, ctxT]) await c.close();
}
/* ⑥ 함께할 사람 · 모임에 보이는 그룹 · 빼기
 * Mina 그룹장이자 모임 주인 · Dori 보통 멤버 · Juno 부그룹장 · Hani 그룹 밖의 친구. 나머지(mt-…)는 문서만 있는 사람 */
async function mingles(h) {
  const { check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, mkGroup, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { raw, clearT, toasts, login, FORM, st, newIn, newOut, named, save, press, opened, served, said, trap, untrap, chip, noKeys } = formKit(h);
  const [[M, mina, ctxM], [D, dori, ctxD], [J, juno, ctxJ], [H, hani, ctxH]] = [await login('mina'), await login('dori'), await login('juno'), await login('hani')];
  const now = new Date(), inbox = (u, g) => raw(`users/${u}/inbox/${g}`), keys = o => Object.keys(o || {}).sort().join();
  for (const [u, name] of [['mt-a', '노을'], ['mt-b', '바다']]) await patch(`profiles/${u}`, { name, photo: '' });
  await patch(`users/mt-b/blocks/${mina}`, { at: now }); // 바다는 Mina 의 초대를 받지 않음
  for (const [u, name] of [[hani, 'Hani'], [dori, 'Dori'], ['mt-f', '막힌 친구']]) { await patch(`users/${mina}/friends/${u}`, { name, photo: '', at: now }); await patch(`users/${u}/friends/${mina}`, { name: 'Mina', photo: '', at: now }); }
  await patch(`users/${dori}/friends/${hani}`, { name: 'Hani', photo: '', at: now }); await patch(`users/${hani}/friends/${dori}`, { name: 'Dori', photo: '', at: now });
  const [cid, solo, other] = await M.evaluate(async () => [await createCircle('등산 모임'), await createCircle('혼자 그룹'), await createCircle('회사 점심')]), base = `circles/${cid}`, all4 = [mina, dori, juno, 'mt-a', 'mt-b'];
  await patch(base, { memberUids: all4, admins: [juno], banned: ['mt-f'] }); await patch(`circles/${other}`, { memberUids: [mina, 'mt-a', juno] });
  await M.waitForFunction((c, o) => (circleById(c) || { memberUids: [] }).memberUids.length === 5 && circleById(o).memberUids.length === 3, {}, cid, other);
  /** 폼의 ‘함께할 사람’ 줄 */
  const row = () => M.$eval(`${FORM} [data-nf-people]`, b => `${b.querySelector('.d').textContent}${b.disabled ? '(꺼짐)' : ''}${b.getClientRects().length ? '' : '(안 보임)'}`);
  /** 맨 위 고르기 창 */
  const box = (p = M) => p.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return { t: o.querySelector('h3').textContent, lbl: (o.querySelector('.fr-lbl') || { textContent: '' }).textContent, opts: o.querySelectorAll('.opt').length, rows: [...o.querySelectorAll('.pick-row')].map(b => `${b.querySelector('.t').firstChild.textContent}|${(b.querySelector('small') || { textContent: '' }).textContent}|${b.getAttribute('aria-checked') === 'true' ? '고름' : ''}${b.disabled ? '꺼짐' : ''}`), foot: [...o.querySelectorAll('.sf-row button')].map(b => b.textContent + (b.disabled ? '(꺼짐)' : '')).join(), note: (o.querySelector('.mem-note') || { textContent: '' }).textContent }; });
  const openPick = async () => { await M.focus(`${FORM} [data-nf-people]`); await tap(M, `${FORM} [data-nf-people]`); await M.waitForFunction(() => overlays.length === 2 && [...document.querySelectorAll('.ov.open')].length === 2); await sleep(250); };
  const tick = (u, p = M) => tap(p, `.ov.open [data-mi-u="${u}"]`);
  const picked = async () => { await press(M, (await box()).foot.split(',')[1]); await M.waitForFunction(() => overlays.length === 1); };

  /* ══════════ 새 모임 폼의 함께할 사람 ══════════ */
  await toHub(M); await newOut(M);
  check((await row()) === '나중에 초대해도 돼요(꺼짐)(안 보임)', '그룹이 ‘없음’이면 함께할 사람 줄이 안 보임', await row()); await closeSheets(M);
  await tap(M, chip(cid)); await inCircle(M, cid, 'meets'); await newIn(M);
  check((await row()) === '나중에 초대해도 돼요', '그룹을 고르면 함께할 사람 줄', await row());
  await openPick(); await M.waitForFunction(() => !document.querySelector('.ov.open [data-mib]').textContent.includes('이름 확인 중'));
  let b = await box();
  check(b.t === '함께할 사람' && b.lbl === '등산 모임 그룹 4명' && !b.opts && b.rows.join() === '모두 고르기||,노을||,바다||,Dori||,Juno||' && b.foot === '취소,고르지 않기' && !b.note, '고르기 창: 나를 뺀 멤버 · 모두 고르기 · 그룹 고르기 줄은 없음', b);
  await tick(dori); await tick(juno); b = await box(); check(b.foot === '취소,2명 고르기', '고른 수가 버튼에', b.foot);
  await noSideScroll(M, '함께할 사람 창'); await shots(M, 'circle-form-pick'); await shotsAt(M, 'circle-form-pick', 360, 640);
  await picked(); let s = await st(M);
  check((await row()) === 'Dori님 외 1명' && s.cir === '등산 모임' && await M.evaluate(u => document.querySelector('.ov.open form').elements._mates.value === u && document.activeElement.hasAttribute('data-nf-people'), `${dori},${juno}`), '고르면 폼의 줄에 이름과 나머지 수, 초점은 그 줄로', await row());
  await openPick(); await tap(M, '.ov.open [data-mi="all"]'); check((await box()).foot === '취소,4명 고르기', '모두 고르기'); await M.goBack(); await M.waitForFunction(() => overlays.length === 1);
  check((await row()) === 'Dori님 외 1명' && !(await toasts(M)).some(t => t.includes('다시 열기')), '고르기 창에서 ‘뒤로’: 열기 전에 고른 것 그대로', await row());
  await tap(M, `${FORM} [data-nf-c="${solo}"]`); const alone = await row(); await tap(M, `${FORM} [data-nf-c="${cid}"]`);
  check(alone === '그룹에 아직 나만 있어요(꺼짐)' && (await row()) === 'Dori님 외 1명', '나뿐인 그룹이면 꺼진 줄 · 그룹을 되돌리면 고른 사람이 다시', [alone, await row()]);
  await named(M, '가을 산행'); await noSideScroll(M, '새 모임 폼(함께할 사람)'); await shots(M, 'circle-form-mates'); await shotsAt(M, 'circle-form-mates', 360, 640);
  await clearT(M); await M.goBack(); await hasToast(M, '저장하지 않고 닫았어요.'); await tap(M, '#toasts button'); await M.waitForSelector(FORM); await sleep(200); s = await st(M);
  check(s.name === '가을 산행' && s.cir === '등산 모임' && (await row()) === 'Dori님 외 1명', '실수로 닫고 ‘다시 열기’: 고른 사람까지 그대로', [s, await row()]);
  await clearT(M); await save(M); const g1 = await opened(M, '가을 산행'); await hasToast(M, '가을 산행 모임을 만들고 2명에게 초대를 보냈어요.');
  const [i1, i2, gd] = [await inbox(dori, g1), await inbox(juno, g1), await doc(`groups/${g1}`)];
  check([i1, i2].every(i => keys(i) === 'at,circle,circleName,code,fromName,fromUid,groupName,kind,via' && i.circle.stringValue === cid && i.via.stringValue === cid && i.circleName.stringValue === '등산 모임' && i.code.stringValue === gd.inviteCode && i.groupName.stringValue === '가을 산행') && !(await inbox('mt-a', g1)), '고른 두 사람의 받은 초대: via · circle · circleName · 고르지 않은 사람에게는 없음', [i1, i2]);
  check(gd.memberUids.join() === mina && (await toasts(M)).length === 1, '남을 바로 넣지 않음 (멤버는 나뿐) · 알림은 하나', [gd.memberUids, await toasts(M)]);
  await D.waitForSelector(`#view [data-action="inbox-join"][data-gid="${g1}"]`); await tap(D, `#view [data-action="inbox-join"][data-gid="${g1}"]`); await opened(D, '가을 산행');
  check((await doc(`groups/${g1}`)).memberUids.includes(dori), '받은 사람이 수락하면 들어옴');
  await tap(M, '#back'); await inCircle(M, cid, 'meets');

  /* ── 다 가지 못한 때 (누구인지 · 왜인지는 말하지 않음) ── */
  const make = async (name, ids) => { await newIn(M); await named(M, name); await openPick(); for (const u of ids) await tick(u); await picked(); await clearT(M); };
  await quietDenied(async () => { await make('일부만', [juno, 'mt-b']); await save(M); await opened(M, '일부만'); await hasToast(M, '일부만 모임을 만들었어요. 2명 중 1명에게는 초대를 보내지 못했어요.'); });
  let ts = await toasts(M); check(ts.join() === '일부만 모임을 만들었어요. 2명 중 1명에게는 초대를 보내지 못했어요.초대하기' && !ts.join().includes('바다'), '한 명에게 못 보냈으면 알림에 그 수와 ‘초대하기’', ts);
  await tap(M, '#toasts button'); await sheetReady(M, '.ov.open [data-inv="copy"]'); check((await topText(M)).startsWith('친구 초대'), '‘초대하기’ → 초대 창'); await closeSheets(M); await tap(M, '#back'); await inCircle(M, cid, 'meets');
  await quietDenied(async () => { await make('아무도', ['mt-b']); await save(M); await opened(M, '아무도'); await hasToast(M, '아무도 모임을 만들었어요. 초대는 보내지 못했어요.'); }); await tap(M, '#back'); await inCircle(M, cid, 'meets');
  await quietDenied(async () => {
    await make('둘 다', ['mt-b']);
    await M.evaluate(() => { const real = window.__realF = window.__realF || FB.F; FB.F = { ...real, runTransaction: () => Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' })) }; });
    await save(M); await opened(M, '둘 다'); await hasToast(M, '둘 다 모임을 만들었어요. 초대는 보내지 못했고, 공개 범위는 비공개예요.'); await untrap(M);
  });
  check((await toasts(M)).length === 1, '초대와 공개 범위가 다 안 되면 알림 하나', await toasts(M)); await tap(M, '#back'); await inCircle(M, cid, 'meets');
  // 오프라인 → 그룹 없이: 고른 사람에게 보내지 않음
  await make('산책', [juno]); M.offline = true; await M.setOfflineMode(true); await M.waitForFunction(() => !navigator.onLine); await save(M); await said(M, '인터넷에 연결되어 있지 않아'); await M.setOfflineMode(false); await M.waitForFunction(() => navigator.onLine); await sleep(500); M.offline = false;
  await clearT(M); await press(M, '그룹 없이 만들기'); const walk = await opened(M, '산책'); await hasToast(M, '산책 모임을 만들었어요. 고른 사람은 초대하지 않았어요.'); await until(() => raw(`groups/${walk}`), '산책');
  check(!(await inbox(juno, walk)) && noKeys(await raw(`groups/${walk}`)), '‘그룹 없이 만들기’는 고른 사람을 초대하지 않고 그렇게 알림'); await toHub(M);
  // 기다리다 창을 닫아도 고른 사람에게 감
  await tap(M, chip(cid)); await inCircle(M, cid, 'meets'); await make('닫고 만들기', [juno]); await trap(M, 'hold'); await save(M); await M.waitForFunction(() => window.__sent === 1); await M.goBack(); await M.waitForFunction(() => !overlays.length); await untrap(M);
  await hasToast(M, '닫고 만들기 모임을 만들고 1명에게 초대를 보냈어요.'); const shut = (await served('닫고 만들기'))[0].name.split('/').pop();
  check(!!(await inbox(juno, shut)) && await M.evaluate(c => S.hub && S.circle === c, cid), '기다리다 폼을 닫아도 초대는 가고 화면은 그대로');
  // 적는 동안 그룹에서 빠진 사람은 저절로 빠짐 · 29명을 넘게 고름
  await newIn(M); await openPick(); await tick(dori); await tick(juno); await picked();
  await patch(base, { memberUids: [mina, juno, 'mt-a', 'mt-b'] }); await M.waitForFunction(() => document.querySelector('.ov.open [data-nf-people] .d').textContent === 'Juno님'); check(true, '고른 뒤 그룹에서 빠진 사람은 저절로 빠짐');
  const many = Array.from({ length: 28 }, (_, i) => `mt-m${String(i).padStart(2, '0')}`); await Promise.all(many.map((u, i) => patch(`profiles/${u}`, { name: `멤버${String(i + 1).padStart(2, '0')}`, photo: '' })));
  await patch(base, { memberUids: [...all4, ...many] }); await M.waitForFunction(c => circleById(c).memberUids.length === 33, {}, cid); await openPick(); await M.waitForFunction(() => !document.querySelector('.ov.open [data-mib]').textContent.includes('이름 확인 중'));
  check(!(await box()).note, '29명까지는 알림이 없음'); await tap(M, '.ov.open [data-mi="all"]'); b = await box();
  check(b.foot === '취소,32명 고르기' && b.note === '모임은 30명까지예요. 먼저 수락한 29명까지 들어와요.' && b.lbl === '등산 모임 그룹 32명', '29명을 넘으면 막지 않고 목록 위에 알림', b);
  await noSideScroll(M, '함께할 사람(29명 넘음)'); await shots(M, 'circle-form-pick-max'); await shotsAt(M, 'circle-form-pick-max', 360, 640);
  // 고르는 중에 내가 그룹에서 빠짐: 고르기 창만 닫히고 폼은 ‘없음’으로
  await clearT(M); await patch(base, { owner: juno, admins: [], memberUids: [juno, dori] }); await M.waitForFunction(() => overlays.length === 1); await hasToast(M, '이 그룹을 더는 볼 수 없어요.'); s = await st(M);
  check(s.cir === '없음' && !s.opts.includes('등산 모임') && (await toasts(M)).length === 1, '고르는 중에 그룹에서 빠지면 고르기 창을 닫고 폼은 ‘없음’으로', [s, await toasts(M)]); await closeSheets(M); await clearT(M);
  await patch(base, { owner: mina, admins: [juno], memberUids: all4 }); await M.waitForFunction(c => circleById(c) && CR.fresh, {}, cid);

  /* ══════════ 표시: 카드 · 홈 · 멤버 창 · 설정 ══════════ */
  const kinds = async p => p.evaluate(g => { const c = document.querySelector(`#view .gcard[data-key="g-${g}"]`); return c && { cir: (c.querySelector('[data-gc-ci]') || { textContent: '' }).textContent, tag: !!c.querySelector('.gc-d .kb'), label: c.querySelector('.gc-main').getAttribute('aria-label'), seq: [...c.querySelector('.gc-main').children].map(x => (x.hasAttribute('data-gc-ci') ? 'cir' : x.className.split(' ')[0])).join() }; }, g1);
  const long = '아주 긴 이름의 그룹이라 한 줄에 다 들어가지 않는 이름 스물아홉 자도 넘게';
  await patch(`groups/${g1}`, { 시작일: '2031-10-04', 종료일: '2031-10-04', next: { date: '2031-10-04', time: '09:00', title: '출발' } });
  await toHub(M); await M.evaluate(() => setHubTab('meetup')); await M.waitForFunction(g => !!document.querySelector(`#view [data-key="g-${g}"] [data-gc-ci]`) && !!document.querySelector(`#view [data-key="g-${g}"] .gc-n:not([data-gc-ci])`), {}, g1);
  let k = await kinds(M);
  check(k.cir === '등산 모임 그룹' && !k.tag && k.label === '가을 산행 간단 모임 열기, 등산 모임 그룹' && k.seq.replace(/^cover,/, '').startsWith('gc-t,gc-d,gc-n,cir'), '내 모임 카드: 다음 일정 아래에 그룹 이름 한 줄 · 읽어 주는 이름에도', k);
  check(!(await M.$(`#view [data-key="g-${walk}"] [data-gc-ci]`)) && await M.$eval(`#view [data-key="g-${walk}"] .gc-main`, b => b.getAttribute('aria-label')) === '산책 간단 모임 열기', '그룹에 안 든 모임의 카드는 그대로');
  await patch(base, { name: long }); await M.waitForFunction((g, n) => document.querySelector(`#view [data-key="g-${g}"] [data-gc-ci]`).textContent.startsWith(n), {}, g1, long.slice(0, 20)); await noSideScroll(M, '내 모임 카드(긴 그룹 이름)');
  await tap(M, `#view [data-key="g-${g1}"] [data-action="fav-toggle"]`); await M.evaluate(() => setHubTab('fav')); await M.waitForFunction(g => !!document.querySelector(`#view [data-key="g-${g}"] .gc-d .kb`), {}, g1); k = await kinds(M);
  check(k.tag && !!k.cir && (await doc(`groups/${g1}`)).circleName === '등산 모임', '별 탭에도 종류 태그와 그룹 이름 · 내가 그 그룹에 있으면 모임 문서보다 새 이름', k); await clearT(M); await shots(M, 'hub-circle-card'); await shotsAt(M, 'hub-circle-card', 360, 640);
  await patch(base, { name: '등산 모임' }); await tap(M, chip(cid)); await inCircle(M, cid, 'meets'); await M.waitForSelector(`#view [data-key="g-${g1}"]`); check(!(await M.$('#view [data-gc-ci]')) && await M.$eval(`#view [data-key="g-${g1}"] .gc-main`, b => !b.getAttribute('aria-label').includes('그룹')), '그룹 화면 안의 카드에는 그룹 이름이 없음');
  await tap(M, `#view [data-key="g-${g1}"] [data-action="open-group"]`); await opened(M, '가을 산행'); await M.waitForSelector('#view [data-key="h-circle"]');
  const home = () => M.$$eval('#view .view > *', els => els.slice(0, 3).map(e => e.dataset.key || e.className.split(' ')[0]).join());
  check((await text(M, '#view [data-key="h-circle"]')) === '등산 모임 그룹' && await M.$eval('#view [data-key="h-circle"]', e => e.tagName === 'P' && e.previousElementSibling.classList.contains('hero')), '모임 홈: 티켓 바로 아래 조용한 한 줄 (누르지 않는 글)', await home()); await shots(M, 'home-circle-plain');
  await patch(`groups/${g1}`, { 메모: '물과 간식을 챙겨요' }); await M.waitForSelector('#view [data-key="h-memo"]'); check(await M.$eval('#view [data-key="h-circle"]', e => e.nextElementSibling.dataset.key === 'h-memo'), '메모는 그룹 줄 다음'); await noSideScroll(M, '모임 홈(그룹 줄)'); await shots(M, 'home-circle'); await shotsAt(M, 'home-circle', 360, 640);
  await patch(base, { name: '일요 등산' }); await M.waitForFunction(() => document.querySelector('#view [data-key="h-circle"]').textContent === '일요 등산 그룹'); check(true, '그룹 이름이 바뀌면 열어 둔 모임 홈에도 바로'); const named1 = n => until(async () => (await doc(`groups/${g1}`)).circleName === n, `모임에 적힌 그룹 이름 ${n}`); await named1('일요 등산');
  await patch(base, { name: '등산 모임' }); await M.waitForFunction(() => document.querySelector('#view [data-key="h-circle"]').textContent === '등산 모임 그룹'); await named1('등산 모임');
  // 함께하는 사람 → 그룹 열기
  await M.evaluate(() => openMembers()); await sheetReady(M, '.ov.open [data-mem-cgo]'); check((await text(M, '.ov.open [data-mem-cgo]')) === '등산 모임 그룹 열기' && !(await M.$('.ov.open [data-mem-circle]')), '그룹에 든 모임의 멤버 창: ‘이 사람들로 그룹 만들기’ 대신 그룹 열기'); await noSideScroll(M, '멤버 창(그룹 열기)'); await shots(M, 'members-circle'); await shotsAt(M, 'members-circle', 360, 640);
  await tap(M, '.ov.open [data-mem-cgo]'); await inCircle(M, cid, 'meets'); await M.waitForFunction(() => !backDone && !(history.state && history.state.g)); await M.goBack(); await onHub(M); await M.waitForFunction(() => !S.circle); check(true, '그룹에서 연 모임에서 그룹 열기 → 그 뒤의 ‘뒤로’ 한 번에 내 모임');
  // 설정의 그룹 구역
  const set = p => p.evaluate(() => { const g = document.querySelector('.ov.open [data-setc] .set-group'); return g && [...g.querySelectorAll('.set-row')].map(r => `${r.querySelector('.t').textContent}|${r.tagName}${r.disabled ? '|꺼짐' : ''}`).join(); });
  const openSet = async p => { await p.evaluate(() => openSettings()); await sheetReady(p, '.ov.open [data-act="members"]'); };
  await tap(M, `#view [data-key="g-${g1}"] [data-action="open-group"]`); await opened(M, '가을 산행'); await openSet(M);
  check((await set(M)) === '등산 모임|BUTTON,그룹에서 빼기|BUTTON' && await M.$eval('.ov.open [data-setc]', e => !!e.previousElementSibling.querySelector('[data-act="trip"]')), '모임 설정: 모임 묶음 다음에 그룹 구역', await set(M));
  const sh = await helpText(M, '.ov.open [data-help="set-circle"]'); check(sh.includes('이 모임에는 그룹 멤버만 들어올 수 있어요') && sh.includes('막으려면 초대 링크를 새로 만들어요') && !/[·•—–!]/.test(sh), '그룹 구역의 도움말', sh);
  await M.$eval('.ov.open [data-setc]', e => e.scrollIntoView({ block: 'center' })); await noSideScroll(M, '설정(그룹 구역)'); await shots(M, 'set-circle'); await shotsAt(M, 'set-circle', 360, 640);
  await tap(M, '.ov.open [data-act="circle-go"]'); await inCircle(M, cid, 'meets'); await M.waitForFunction(() => !overlays.length && !backDone); await M.goBack(); await onHub(M); check(true, '설정의 그룹 줄 → 그룹 화면, 뒤로는 내 모임');
  // 그룹 없는 모임: 내 그룹이 있는 관리자의 설정에 ‘그룹에 넣기’ 하나뿐
  await M.evaluate(() => setHubTab('meetup')); await tap(M, `#view [data-key="g-${walk}"] [data-action="open-group"]`); await opened(M, '산책'); await openSet(M);
  const plain = { set: await set(M), home: !!(await M.$('#view [data-key="h-circle"]')) }; await closeSheets(M); await M.evaluate(() => openInvite()); await sheetReady(M, '.ov.open [data-inv="friends"]');
  const inv = (p = M) => p.evaluate(() => { const o = document.querySelector('.ov.open .sheet-b'), u = new URL(inviteURL(curTrip())); return { rows: [...o.querySelectorAll('[data-inv].set-row')].map(b => b.dataset.inv).join(), top: o.firstElementChild.dataset.key || o.firstElementChild.className, line: (o.querySelector('[data-key="inv-circle"]') || { textContent: '' }).textContent, c: u.searchParams.get('c'), cn: u.searchParams.get('cn') }; });
  let v = await inv(); const vh = await helpText(M); check(plain.set === '그룹에 넣기|BUTTON' && !plain.home && v.rows === 'friends,mates,renew' && !v.line && v.c === null && v.cn === null && vh.includes('함께 보고 고쳐요. 함께할 사람에게만 보내 주세요.'), '그룹 없는 모임: 홈 · 초대 창 · 링크가 예전 그대로, 설정에는 ‘그룹에 넣기’만', [plain, v, vh]); await closeSheets(M); await toHub(M);

  /* ══════════ 초대 창 ══════════ */
  await M.evaluate(g => openGroup(g), g1); await opened(M, '가을 산행'); await M.evaluate(() => openInvite()); await sheetReady(M, '.ov.open [data-inv="mates"]'); v = await inv();
  check(v.top === 'inv-circle' && v.line === '등산 모임 그룹에 든 사람만 들어올 수 있어요.' && v.rows === 'mates,friends,renew' && v.c === cid && v.cn === '등산 모임', '그룹에 든 모임의 초대 창: 맨 위 한 줄 · 그룹 멤버 초대가 먼저 · 링크에 c 와 cn', v);
  const ih = await helpText(M); check(ih.includes('등산 모임 그룹에 없는 사람은 참가 신청을 먼저 보내고, 수락되면 이 모임에 저절로 들어와요.') && !/[·•—–!]/.test(ih), '초대 창의 도움말', ih);
  await noSideScroll(M, '초대 창(그룹)'); await shots(M, 'invite-circle'); await shotsAt(M, 'invite-circle', 360, 640);
  await patch(`groups/${g1}`, { inviteExp: Date.now() - 6e4 }); await M.waitForSelector('.ov.open [data-key="inv-dead"]'); v = await inv(); check(v.top === 'inv-dead' && !!v.line, '기한이 지났으면 경고가 먼저', v); await shots(M, 'invite-circle-dead'); await patch(`groups/${g1}`, {}, ['inviteExp']); await M.waitForFunction(() => !document.querySelector('.ov.open [data-key="inv-dead"]'));
  // 이 모임의 그룹만: 내 다른 그룹(회사 점심)은 나오지 않음. 보내는 이름은 모임 문서에 적힌 값(규칙이 견줌)이고, 연 모임이라 그 값은 이미 새 이름
  await patch(base, { name: '일요 등산' }); await M.waitForFunction(c => circleById(c).name === '일요 등산', {}, cid); await named1('일요 등산');
  await tap(M, '.ov.open [data-inv="mates"]'); await M.waitForFunction(() => overlays.length === 2); await sleep(300); b = await box();
  check(!b.opts && b.lbl === '일요 등산 그룹 4명' && b.rows.includes('Dori|이미 함께해요|꺼짐') && b.rows.includes('Juno|초대를 보냈어요|'), '그룹 멤버 초대는 이 모임의 그룹만 (폼에서 보낸 사람은 표시)', b);
  await tick('mt-a'); await tap(M, '.ov.open [data-mi="send"]'); await hasToast(M, '노을님에게 모임 초대를 보냈어요.'); const ia = await inbox('mt-a', g1);
  check(ia.via.stringValue === cid && ia.circle.stringValue === cid && ia.circleName.stringValue === '일요 등산', '초대의 그룹 이름은 모임 문서에 적힌 값', ia); await M.waitForFunction(() => overlays.length === 1); await patch(base, { name: '등산 모임' }); await named1('등산 모임');
  // 친구 고르기: 운영진이면 그룹 초대도 함께
  await M.evaluate(() => loadFriends({ force: true })); // 친구는 테스트가 REST 로 넣어서 기억한 목록을 새로 읽음
  await tap(M, '.ov.open [data-inv="friends"]'); await M.waitForSelector(`.ov.open [data-pk-u="${hani}"]`); await sleep(250); b = await box();
  check(b.rows.includes('Hani|그룹 초대도 함께 가요|') && b.rows.includes('막힌 친구|그룹에 먼저 들어가야 해요|') && b.rows.includes('Dori|이미 함께해요|꺼짐'), '친구 고르기: 그룹에 없는 친구 아래 작은 글', b); await noSideScroll(M, '친구 고르기(그룹)'); await shots(M, 'friend-picker-circle'); await shotsAt(M, 'friend-picker-circle', 360, 640);
  await tap(M, `.ov.open [data-pk-u="${hani}"]`); await tap(M, '.ov.open [data-pk-u="mt-f"]'); await clearT(M); await tap(M, '.ov.open [data-pk="send"]'); await hasToast(M, '2명에게 초대를 보냈어요.');
  const [hi, hc] = [await inbox(hani, g1), await inbox(hani, `c-${cid}`)];
  check(hi.circle.stringValue === cid && !hi.via && hc && hc.type.stringValue === 'circleInvite' && hc.circleName.stringValue === '등산 모임' && !!(await inbox('mt-f', g1)) && !(await inbox('mt-f', `c-${cid}`)) && (await toasts(M)).length === 1, '그룹 밖 친구에게는 모임 초대와 그룹 초대 · 다시 못 들어오게 한 사람에게는 모임 초대만', [hi, hc]);
  await closeSheets(M);
  // 운영진이 아닌 멤버: 모임 초대만
  await H.evaluate(async (g, c) => { const { F, db } = FB; await F.deleteDoc(F.doc(db, 'users', myUid(), 'inbox', g)); await F.deleteDoc(F.doc(db, 'users', myUid(), 'inbox', `c-${c}`)); }, g1, cid);
  await D.waitForFunction(c => !!circleById(c), {}, cid); await D.evaluate(() => loadFriends({ force: true })); await D.evaluate(g => { openGroup(g); openInvite(); openFriendPicker(g); }, g1); await D.waitForSelector(`.ov.open [data-pk-u="${hani}"]`); await sleep(300); b = await box(D);
  check(b.rows.join() === 'Hani|그룹에 먼저 들어가야 해요|,Mina|이미 함께해요|꺼짐', '운영진이 아니면 ‘그룹에 먼저 들어가야 해요’', b); await tap(D, `.ov.open [data-pk-u="${hani}"]`); await tap(D, '.ov.open [data-pk="send"]'); await hasToast(D, 'Hani님에게 초대를 보냈어요.');
  check((await inbox(hani, g1)).fromUid.stringValue === dori && !(await inbox(hani, `c-${cid}`)), '운영진이 아닌 사람이 부르면 그룹 초대는 가지 않음'); await closeSheets(D);

  /* ══════════ 그룹에서 나간 모임 관리자 ══════════ */
  await patch(`groups/${g1}`, { memberUids: [mina, dori, juno], admins: [juno], people: { [mina]: { name: 'Mina', photo: '' }, [dori]: { name: 'Dori', photo: '' }, [juno]: { name: 'Juno', photo: '' } } });
  await J.waitForFunction((g, c) => !!groupById(g) && !!circleById(c), {}, g1, cid);
  await toHub(M); // 모임을 연 관리자의 앱이 새 이름을 적지 않게
  await patch(base, { memberUids: [mina, dori, 'mt-a', 'mt-b'], admins: [], name: '일요 등산' }); await J.waitForFunction((c, o) => !circleById(c) && !!circleById(o), {}, cid, other);
  await J.evaluate(g => openGroup(g), g1); await opened(J, '가을 산행'); await J.waitForSelector('#view [data-key="h-circle"]'); check((await text(J, '#view [data-key="h-circle"]')) === '등산 모임 그룹', '그룹에서 나간 사람에게는 모임 문서에 적힌 이름', await text(J, '#view [data-key="h-circle"]'));
  await J.evaluate(() => openInvite()); await sheetReady(J, '.ov.open [data-inv="friends"]'); v = await inv(J); const jh = await helpText(J);
  check(v.rows === 'friends,renew' && v.line === '등산 모임 그룹에 든 사람만 들어올 수 있어요.' && v.c === cid && v.cn === '등산 모임' && !jh.includes('그룹 멤버 초대') && await J.evaluate(g => { const n = overlays.length; openMatesInvite(g); return overlays.length === n; }, g1), '초대 창: ‘그룹 멤버 초대’ 줄이 없고 다른 그룹으로 넘어가지 않음 · 링크의 c · cn 은 그대로', [v, jh]); await closeSheets(J);
  await J.evaluate(() => openMembers()); await sheetReady(J, '.ov.open [data-mem-inv]'); check(!(await J.$('.ov.open [data-mem-cgo]')) && !(await J.$('.ov.open [data-mem-circle]')), '멤버 창에는 그룹 줄이 없음'); await closeSheets(J);
  await openSet(J); check((await set(J)) === '등산 모임|DIV,그룹에서 빼기|BUTTON', '설정: 그룹 이름은 누르지 않는 줄 · 모임 관리자라 빼기는 있음', await set(J)); await J.$eval('.ov.open [data-setc]', e => e.scrollIntoView({ block: 'center' })); await shots(J, 'set-circle-out'); await closeSheets(J); await toHub(J);

  /* ══════════ 친구 카드의 circle 칸 ══════════ */
  await M.evaluate(g => setScope(g, { cid: groupById(g).circle, scope: 'friends', mode: 'approval', was: scopeSig(groupById(g)) }), g1); await until(() => raw(`users/${mina}/cards/${g1}`), '친구 카드'); const card = await raw(`users/${mina}/cards/${g1}`);
  check(card.circle.stringValue === cid && !JSON.stringify(card).includes('등산 모임'), '그룹에 든 모임의 친구 카드: circle 은 모임 문서와 같고 이름은 없음', card);
  const pub = await mkGroup(M, { kind: 'meetup', 이름: '공개 산책' }); await M.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, pub); await M.evaluate(g => setJoinMode(g, 'approval'), pub); await until(() => raw(`users/${mina}/cards/${pub}`), '그룹 없는 카드'); check(!('circle' in await raw(`users/${mina}/cards/${pub}`)), '그룹 없는 모임의 카드에는 칸이 없음'); await toHub(M);

  /* ══════════ 빼기 ══════════ */
  const canOut = (p, g) => p.evaluate(g => { openGroupCardMenu(g); const o = [...document.querySelectorAll('.ov')].pop(), r = !!o.querySelector('[data-g="uncircle"]'); closeOverlay(); return r; }, g);
  await openSet(D); check((await set(D)) === '일요 등산|BUTTON' && !(await canOut(D, g1)), '보통 멤버에게는 빼기 줄이 없음', await set(D)); await closeSheets(D);
  // 화면을 속인 쓰기: 다른 칸을 섞음 · 번호를 지움 · 한 칸만 · 뒤 단계의 칸
  await quietDenied(async () => {
    const no = await M.evaluate(async g => { const { F } = FB, out = []; for (const x of [{ circle: '', circleName: '', 메모: '몰래' }, { circle: '', circleName: '', circleNo: F.deleteField() }, { circle: '' }, { circle: '', circleName: '', circleMax: 3 }, { circle: F.deleteField(), circleName: F.deleteField() }]) out.push(await F.updateDoc(tripRef(g), x).then(() => 'ok', e => e.code)); return out; }, g1);
    const byD = await D.evaluate(g => FB.F.updateDoc(tripRef(g), { circle: '', circleName: '' }).then(() => 'ok', e => e.code), g1);
    check(no.every(x => x === 'permission-denied') && byD === 'permission-denied' && (await doc(`groups/${g1}`)).circle === cid, '칸을 섞거나 보통 멤버가 보낸 빼기는 서버가 거절', [no, byD]);
  });
  // 주인: 설정에서
  await M.evaluate(g => openGroup(g), g1); await opened(M, '가을 산행'); await openSet(M); await M.waitForFunction(() => jm(curTrip()) === 'approval'); await tap(M, '.ov.open [data-act="uncircle"]'); await M.waitForFunction(() => overlays.length === 2); await sleep(300); let q = await topText(M);
  check(q.includes('가을 산행 모임을 일요 등산 그룹에서 뺄까요?') && q.includes('멤버와 내용은 그대로예요. 뺀 뒤로는 그룹에 없는 사람도 초대를 받으면 들어올 수 있어요. 친구만 공개는 그대로 켜져 있어요.') && !q.includes('다시 넣을 수 없어요') && q.includes('그룹에서 빼기'), '빼기 확인 창 (친구만 공개인 글)', q); await noSideScroll(M, '빼기 확인 창'); await shots(M, 'uncircle-ask'); await shotsAt(M, 'uncircle-ask', 360, 640);
  await press(M, '취소'); await M.waitForFunction(() => overlays.length === 1); await sleep(300); check((await doc(`groups/${g1}`)).circle === cid, '취소하면 그대로'); await clearT(M);
  await M.evaluate(() => { const real = window.__realF = window.__realF || FB.F; const wait = new Promise(r => { window.__go = r; }); FB.F = { ...real, runTransaction: async (...a) => { await wait; return real.runTransaction(...a); } }; });
  await tap(M, '.ov.open [data-act="uncircle"]'); await M.waitForFunction(() => overlays.length === 2); await sleep(300); await press(M, '그룹에서 빼기'); await M.waitForFunction(() => overlays.length === 1 && !!document.querySelector('.ov.open [data-act="uncircle"]:disabled'));
  check((await set(M)) === '일요 등산|BUTTON,그룹에서 빼기|BUTTON|꺼짐' && !!(await M.$('#view [data-key="h-circle"]')) && !(await toasts(M)).length, '답을 기다리는 동안 줄은 꺼지고 화면은 아직 그대로', await set(M));
  const was = await raw(`groups/${g1}`); await untrap(M); await hasToast(M, '일요 등산 그룹에서 뺐어요.'); const out = await raw(`groups/${g1}`);
  check(out.circle.stringValue === '' && out.circleName.stringValue === '' && out.circleNo.integerValue === '1' && keys(out) === keys(was) && keys(was).split(',').every(x => /^circle/.test(x) || JSON.stringify(out[x]) === JSON.stringify(was[x])), '서버: circle · circleName 만 비고 나머지는 그대로', keys(out));
  check((await set(M)) === '그룹에 넣기|BUTTON' && !(await M.$('#view [data-key="h-circle"]')) && (await toasts(M)).join() === '일요 등산 그룹에서 뺐어요.', '설정의 구역은 ‘그룹에 넣기’로 바뀌고 홈의 줄이 사라짐, 되돌리기는 없음', await toasts(M)); await closeSheets(M);
  await until(async () => { const c = await raw(`users/${mina}/cards/${g1}`); return c && !('circle' in c); }, '카드에서 그룹 칸이 빠짐'); check(true, '빼도 친구 카드는 남고 circle 칸만 빠짐 (주인의 앱이 고침)');
  await M.evaluate(() => openInvite()); await sheetReady(M, '.ov.open [data-inv="friends"]'); v = await inv(); check(!v.line && v.c === null && v.rows === 'friends,mates,renew', '뺀 뒤의 초대 창과 링크에는 그룹이 없음', v); await closeSheets(M);
  await toHub(M); await M.waitForFunction(g => !document.querySelector(`#view [data-key="g-${g}"] [data-gc-ci]`), {}, g1);
  // 운영진이면서 모임의 보통 멤버: 그룹 화면의 카드 메뉴에서
  await patch(base, { memberUids: all4, admins: [juno], name: '등산 모임' }); const g2 = shut; await patch(`groups/${g2}`, { memberUids: [mina, juno] }); await J.waitForFunction((g, c) => !!groupById(g) && isCircleRun(circleById(c)), {}, g2, cid);
  check(!(await J.evaluate(g => canManage(groupById(g)), g2)), 'Juno 는 이 모임의 관리자가 아님'); await tap(J, chip(cid)); await inCircle(J, cid, 'meets'); await tap(J, `#view [data-key="g-${g2}"] [data-action="group-menu"]`); await sheetReady(J, '.ov.open [data-g="uncircle"]');
  check((await text(J, '.ov.open [data-g="uncircle"]')) === '그룹에서 빼기모임과 멤버는 그대로예요' && await J.$eval('.ov.open [data-g="uncircle"]', b => !b.nextElementSibling), '카드 메뉴 맨 아래에 그룹에서 빼기'); await noSideScroll(J, '카드 메뉴(그룹에서 빼기)'); await shots(J, 'group-menu-circle'); await shotsAt(J, 'group-menu-circle', 360, 640);
  // 그새 부그룹장에서 해제된 것을 이 기기가 모름 → 규칙이 거절, 화면은 그대로
  await quietDenied(async () => {
    await J.evaluate(() => { CR.off(); CR.off = null; }); await patch(base, { admins: [] }); await clearT(J); await tap(J, '.ov.open [data-g="uncircle"]'); await J.waitForFunction(() => !!document.querySelector('.ov.open .confirm-msg')); await sleep(300); q = await topText(J); await press(J, '그룹에서 빼기'); await hasToast(J, '그룹에서 빼지 못했어요. 다시 확인해 주세요.');
  });
  check(!q.includes('친구만 공개') && (await doc(`groups/${g2}`)).circle === cid && !!(await J.$(`#view [data-key="g-${g2}"]`)), '거절되면 알리고 카드는 그대로', q);
  await patch(base, { admins: [juno] }); await J.evaluate(() => crStart()); await J.waitForFunction(() => CR.fresh); await clearT(J);
  await tap(J, `#view [data-key="g-${g2}"] [data-action="group-menu"]`); await sheetReady(J, '.ov.open [data-g="uncircle"]'); await tap(J, '.ov.open [data-g="uncircle"]'); await J.waitForFunction(() => !!document.querySelector('.ov.open .confirm-msg')); await sleep(300); await press(J, '그룹에서 빼기'); await hasToast(J, '등산 모임 그룹에서 뺐어요.');
  await J.waitForFunction(g => !document.querySelector(`#view [data-key="g-${g}"]`), {}, g2); const f2 = await doc(`groups/${g2}`); check(f2.circle === '' && f2.circleName === '' && f2.circleNo === 1 && f2.memberUids.join() === `${mina},${juno}`, '운영진이 빼면 [모임] 칸에서 사라지고 모임의 멤버는 그대로', f2);
  // 확인 창을 연 사이에 이미 빠짐: 아무 말 없이 끝
  const g3 = (await served('일부만'))[0].name.split('/').pop(); await clearT(M); await M.evaluate(g => { uncircleAsk(g); }, g3); await M.waitForFunction(() => !!document.querySelector('.ov.open .confirm-msg')); await sleep(300); await patch(`groups/${g3}`, { circle: '', circleName: '' }); await M.waitForFunction(g => groupById(g).circle === '', {}, g3); await press(M, '그룹에서 빼기'); await sleep(700);
  check(!(await toasts(M)).length && !(await M.evaluate(g => CR.doing.has(`out:${g}`), g3)), '그새 이미 빠졌으면 알림 없이 끝', await toasts(M));
  for (const c of [ctxM, ctxD, ctxJ, ctxH]) await c.close();
}

/* ══════════════════ ⑦ 그룹에 든 모임에 초대받은 그룹 밖 사람(2단계): 안내 창 · 신청하며 모임 걸어 두기 · 수락되면 조용히 가입 · 거절 · 취소 · 만료 · 친구 공개(비밀번호 · 승인) · 예전 링크 · 처음 가입하는 사람 ══════════════════
 * 호야(Hoya, 그룹장이자 모임 주인) · 토마(Toma, 아는 사이 아님) · 연이(Yeon, 호야의 친구) */
async function outsiders(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, topText, text, shots, shotsAt, noSideScroll, mkGroup, sleep, quietDenied, stubLogin, fits } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, press, FORM, newIn, named, save, opened, trap, untrap } = formKit(h);
  const [[H, hoya, ctxH], [T, toma, ctxT], [Y, yeon, ctxY]] = [await login('hoya'), await login('toma'), await login('yeon')];
  const now = () => new Date();
  await patch(`users/${hoya}/friends/${yeon}`, { name: 'Yeon', photo: '', at: now() }); await patch(`users/${yeon}/friends/${hoya}`, { name: 'Hoya', photo: '', at: now() });
  for (const p of [H, Y]) await p.evaluate(() => loadFriends({ force: true }).then(frChanged));

  /* ── 도우미 ── */
  const hasToast = async (p, part) => { try { await h.hasToast(p, part); } catch (e) { throw new Error(`알림이 안 뜸: ${part} · 지금 ${JSON.stringify(await p.evaluate(() => ({ toasts: [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent), pend: pendingJoin(), joining: FB.joining, reqs: CR.reqs, out: CR.meetOut, ov: overlays.length, trip: S.hub ? '' : S.trip, inbox: FR.inbox.map(i => i.groupName)})))}`); } };
  const gone = async path => !(await raw(path));
  const user = async u => (await doc(`users/${u}`)) || {}, reqOf = async (u, c) => ((await user(u)).circleReqs || {})[c] || null;
  const members = async g => (await doc(`groups/${g}`)).memberUids, folks = async c => (await doc(`circles/${c}`)).memberUids;
  /** 호야의 그룹 하나와 그 안의 모임들 */
  const mk = async (name, ...moims) => {
    const cid = await H.evaluate(n => createCircle(n), name), gids = [];
    for (const m of moims) {
      const gid = await mkGroup(H, { kind: 'meetup', 시작일: '2027-03-06', ...(typeof m === 'string' ? { 이름: m } : m) });
      await H.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, gid);
      await patch(`groups/${gid}`, { circle: cid, circleNo: 1, circleName: name }); await H.waitForFunction((g, c) => groupById(g).circle === c, {}, gid, cid);
      gids.push(gid);
    }
    return [cid, ...gids];
  };
  const link = async g => `${(await H.evaluate(id => inviteURL(groupById(id)), g)).replace(/^[^?]*/, BASE)}&emu`;
  const go = (p, url) => p.goto(url, { waitUntil: 'domcontentloaded' });
  const top = async (p, part) => { await p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.includes(t); }, {}, part); await sleep(250); return topText(p); };
  const none = p => p.waitForFunction(() => !overlays.length && !document.querySelector('.ov'));
  const ready = async p => { await signedIn(p); await p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick); };
  const SENT = '참가 신청을 보냈어요. 수락되면 이 모임에 들어가요.', SENT_PW = '참가 신청을 보냈어요. 수락되면 비밀번호를 확인하고 들어가요.';
  /** 링크를 열고 참가 신청까지 */
  const askBy = async (p, g) => { await quietDenied(async () => { await go(p, await link(g)); await top(p, '먼저 들어가야 해요'); await press(p, '참가 신청 보내기'); await hasToast(p, SENT); }); await none(p); await ready(p); };
  /** 호야가 신청을 화면에서 수락 · 거절 */
  const answer = async (cid, u, yes = true) => {
    await clearT(H); await H.evaluate(c => showCircle(c, { tab: 'members' }), cid); await inCircle(H, cid); await H.evaluate(readAsks);
    const b = `#view [data-action="circle-ask-${yes ? 'ok' : 'no'}"][data-uid="${u}"]`;
    await H.waitForSelector(b); await tap(H, b);
    if (yes) await until(async () => (await folks(cid)).includes(u), '수락'); else await until(() => gone(`circles/${cid}/requests/${u}`), '거절');
  };
  const inList = (p, g) => p.waitForFunction(id => !!groupById(id), {}, g);
  const act = p => p.evaluate(() => [...document.querySelectorAll('#toasts .toast')].map(t => `${t.querySelector('.msg').textContent}|${(t.querySelector('button') || { textContent: '' }).textContent}`));
  const tapToast = (p, part) => p.evaluate(s => [...document.querySelectorAll('#toasts .toast')].find(t => t.textContent.includes(s)).querySelector('button').click(), part);
  const card = (p, g) => p.evaluate(id => { const c = document.querySelector(`#view [data-key="ib-${id}"]`); return c && { note: (c.querySelector('.mem-note') || { textContent: '' }).textContent.trim(), btns: [...c.querySelectorAll('.ic-act .btn')].map(b => b.textContent.trim()).join(), aria: c.querySelector('[data-action="inbox-join"]').getAttribute('aria-label') }; }, g);
  /** 친구가 아닌 사람의 초대 카드: ⋯ 까지 그려진 다음(버튼 자리가 정해진 다음) */
  const seen = (p, g) => p.waitForSelector(`#view [data-key="ib-${g}"] [data-action="inviter-menu"]`);
  const wideOK = async (p, name, what) => { await noSideScroll(p, what); await clearT(p); await shots(p, name); await shotsAt(p, `${name}-sm`, 360, 640); };

  /* ══════════ 링크로 온 그룹 밖 사람: 안내 → 신청 → 수락 → 화면은 그대로인데 모임이 생김 ══════════ */
  const [c1, g1, g1b] = await mk('등산 모임', '3월 산행', '4월 산행');
  const own = await mkGroup(T, { kind: 'meetup', 이름: '토마네', 시작일: '2027-05-01' }); await T.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, own);
  const url1 = await link(g1), q1 = new URL(url1).searchParams;
  check(q1.get('c') === c1 && q1.get('cn') === '등산 모임', '그룹에 든 모임의 초대 링크에는 그룹 id 와 이름이 붙음', url1);
  // 안내가 뜰 때까지 그 모임과 그룹에 보내는 쓰기를 직접 셈 (거절된 쓰기는 서버에 자취가 없음). 마지막은 세는 것이 맞는지: 들어가 보면 세어져야 함
  const tries = await quietDenied(() => T.evaluate(async (g, c, code, name) => {
    const real = FB.F, hit = [], see = ref => { if (ref.path.startsWith(`groups/${g}`) || ref.path.startsWith(`circles/${c}`)) hit.push(ref.path); };
    const one = k => (ref, ...a) => { see(ref); return real[k](ref, ...a); };
    FB.F = { ...real, updateDoc: one('updateDoc'), setDoc: one('setDoc'), deleteDoc: one('deleteDoc'), writeBatch: db => { const b = real.writeBatch(db); for (const k of ['set', 'update', 'delete']) { const f = b[k].bind(b); b[k] = (ref, ...a) => { see(ref); return f(ref, ...a); }; } return b; } };
    try {
      setPendingJoin(`${g}.${code}`, { t: '3월 산행', by: 'Hoya', k: 'meetup', c, cn: name }); await maybeJoin();
      for (let i = 0; i < 100 && !document.querySelector('.ov.open [data-cq="send"]'); i++) await new Promise(r => setTimeout(r, 100));
      const shown = !!document.querySelector('.ov.open [data-cq="send"]'), n = hit.length;
      await meetEnter(g, 'code', code.replace(/./g, 'x'));
      return { shown, n, probe: hit.length };
    } finally { FB.F = real; }
  }, g1, c1, q1.get('join').split('.')[1], '등산 모임'));
  check(tries.shown && tries.n === 0 && tries.probe > 0, '안내가 뜰 때까지 그 모임에도 그룹에도 쓰기를 한 번도 보내지 않음', tries); await closeSheets(T);
  await go(T, url1); let t = await top(T, '먼저 들어가야 해요');
  check(t.includes('3월 산행') && t.includes('링크에 Hoya님이 적혀 있어요') && t.includes('등산 모임 그룹에 먼저 들어가야 해요. 신청이 수락되면 이 모임에 들어가요. 신청에는 내 이름과 프로필 사진이 함께 가요.') && t.includes('취소') && t.includes('참가 신청 보내기'), '그룹 밖 사람이 링크를 열면: 어느 모임인지와 그룹에 먼저 들어가야 한다는 안내', t);
  check(await gone(`groups/${g1}/joins/${toma}`) && await gone(`circles/${c1}/requests/${toma}`) && !(await reqOf(toma, c1)) && await T.evaluate(() => location.search === '?emu' && !pendingJoin()), '안내를 보는 동안 남은 가입 기록과 신청이 없음, 주소는 정리됨');
  await wideOK(T, 'outask-new', '참가 신청 창(모임 때문에)');
  await quietDenied(async () => { await press(T, '참가 신청 보내기'); await hasToast(T, SENT); }); await none(T); await ready(T);
  let rq = await doc(`circles/${c1}/requests/${toma}`), my = await reqOf(toma, c1);
  check(rq.name === 'Toma' && !('by' in rq) && JSON.stringify(my.meets) === `{"${g1}":"code"}` && my.name === '등산 모임' && !!(await doc(`groups/${g1}/joins/${toma}`)).code && !(await members(g1)).includes(toma), '보내면: 그룹 신청(링크에 적힌 이름은 넣지 않음) + 모임에 적어 둔 코드 + 내 계정 문서에 걸어 둔 모임', { rq, my });
  await toHub(T); await T.waitForSelector(`#view [data-action="circle-ask"][data-cid="${c1}"]`); await tap(T, `#view [data-action="circle-ask"][data-cid="${c1}"]`);
  check((await top(T, '수락되면')).includes('참가 신청을 보냈어요. 수락되면 그룹과 초대받은 모임 1개에 들어가요.'), '기다리는 창: 걸어 둔 모임의 수'); await closeSheets(T);
  // 운영진 쪽
  await H.evaluate(c => showCircle(c, { tab: 'members' }), c1); await inCircle(H, c1); await H.evaluate(readAsks); await H.waitForSelector(`#view [data-key="cq-${toma}"]`);
  const row = await text(H, `#view [data-key="cq-${toma}"]`);
  check(row.includes('Toma') && !row.includes('산행') && !row.includes('초대한 사람'), '운영진의 참가 신청 줄에는 모임 이름이 없음', row);
  await tap(H, '#view [data-help="circle-asks"]'); check((await top(H, '그룹에 든 모임에 초대받은')).includes('그룹에 든 모임에 초대받은 사람도 여기에 신청해요. 수락하면 그 모임에도 들어갈 수 있어요.'), '참가 신청의 도움말에 한 줄'); await closeSheets(H);
  await T.evaluate(k => openGroup(k), own); await clearT(T);
  await answer(c1, toma); await inList(T, g1); await hasToast(T, '3월 산행 모임에 들어갔어요.');
  check((await act(T)).join() === '3월 산행 모임에 들어갔어요.|열기' && await T.evaluate(k => S.trip === k && !S.hub, own), '수락되면: 보던 모임 화면 그대로, 알림은 모임 하나뿐(그룹 알림은 따로 안 냄)', await act(T));
  await until(async () => !(await reqOf(toma, c1)), '끝난 기록'); await until(async () => ((await doc(`groups/${g1}`)).people || {})[toma], '이름');
  check((await members(g1)).includes(toma) && (await doc(`groups/${g1}`)).people[toma].name === 'Toma', '모임 멤버에 들고, 열지 않아도 내 이름이 들어감, 걸어 둔 기록은 지워짐'); await until(() => gone(`groups/${g1}/joins/${toma}`), '적어 둔 초대 코드'); check(true, '들어간 뒤에는 모임에 적어 둔 초대 코드도 지움');
  await tapToast(T, '3월 산행'); await T.waitForFunction(k => !S.hub && S.trip === k, {}, g1); check(true, '알림의 ‘열기’는 그 모임');
  // 그룹 멤버는 지금처럼 한 번에
  await go(T, await link(g1b)); await hasToast(T, '4월 산행 모임에 참여했어요.');
  check(await T.evaluate(k => S.trip === k && !overlays.length, g1b) && (await members(g1b)).includes(toma), '그룹 멤버가 링크를 열면 묻지 않고 바로 들어감');

  /* ══════════ 비용 폼 · 글쓰기 창을 연 채 수락됨 ══════════ */
  const mine = await mkGroup(Y, { kind: 'trip', 이름: '부산 여행', 시작일: '2027-04-01', 종료일: '2027-04-02', 지역: '국내' }); await Y.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, mine);
  await askBy(Y, g1); await Y.evaluate(k => { openGroup(k, { tab: 'money' }); openForm('비용'); }, mine); await sheetReady(Y, '.ov.open form[data-form="edit"] input[name="항목"]');
  await Y.type('.ov.open input[name="항목"]', '점심값'); await clearT(Y);
  await answer(c1, yeon); await inList(Y, g1); await hasToast(Y, '3월 산행 모임에 들어갔어요.');
  check(await Y.evaluate(k => overlays.length === 1 && document.querySelector('.ov.open input[name="항목"]').value === '점심값' && S.trip === k && S.tab === 'money', mine), '비용을 적는 동안 수락되면 폼도 적던 글도 그대로');
  await Y.evaluate(() => { const f = document.querySelector('.ov.open form[data-form="edit"]'), a = [...f.querySelectorAll('input')].find(i => i.name.startsWith('금액')); a.value = '12000'; a.dispatchEvent(new Event('input', { bubbles: true })); });
  await tap(Y, '.ov.open [data-save]'); await none(Y); await Y.waitForFunction(() => S.pending === 0);
  const pay = await until(async () => (await h.restList(`groups/${mine}/rows`)).map(h.fields).find(r => r.tab === '비용'), '저장한 비용');
  check(pay.항목 === '점심값' && !(await h.restList(`groups/${g1}/rows`)).length, '저장은 폼을 연 모임에', pay.항목);

  /* ══════════ 같은 그룹의 두 모임: 신청은 하나, 걸어 둔 모임은 둘 ══════════ */
  const [c2, g2, g2b] = await mk('독서 모임', '첫 책', '둘째 책');
  await askBy(T, g2);
  await quietDenied(async () => { await go(T, await link(g2b)); t = await top(T, '이미 참가 신청을'); });
  check(t.includes('둘째 책') && t.includes('독서 모임 그룹에는 이미 참가 신청을 보냈어요. 수락되면 이 모임에도 들어가요.') && t.includes('수락을 기다리는 중') && t.endsWith('확인') && !t.includes('신청 취소'), '이미 신청한 그룹의 다른 모임: 묻지 않고 더한 뒤 알려 줌', t);
  await wideOK(T, 'outask-wait', '참가 신청 창(이미 신청한 그룹)'); await closeSheets(T); await ready(T);
  my = await reqOf(toma, c2);
  check(Object.keys(my.meets).sort().join() === [g2, g2b].sort().join() && (await h.restList(`circles/${c2}/requests`)).length === 1 && !!(await doc(`groups/${g2b}/joins/${toma}`)).code, '신청은 하나, 걸어 둔 모임은 둘', my);
  await toHub(T); await T.evaluate(k => { openGroup(k, { tab: 'feed' }); openCompose(); }, own); await sheetReady(T, '.ov.open textarea[name="text"]'); await T.type('.ov.open textarea[name="text"]', '쓰다 만 글'); await clearT(T);
  await answer(c2, toma); await inList(T, g2); await inList(T, g2b); await hasToast(T, '모임 2개에 들어갔어요.');
  check((await act(T)).join() === '모임 2개에 들어갔어요.|열기' && await T.$eval('.ov.open textarea[name="text"]', e => e.value) === '쓰다 만 글' && await T.evaluate(k => S.trip === k, own), '글을 쓰는 동안 두 모임에 함께 들어가도 창과 글은 그대로, 알림은 하나', await act(T));
  await tapToast(T, '모임 2개'); await inCircle(T, c2, 'meets'); await until(async () => !(await reqOf(toma, c2)), '끝난 기록');
  check(true, '둘 이상이면 ‘열기’는 그 그룹의 모임 칸'); await clearT(T);

  /* ══════════ 거절 · 취소 ══════════ */
  const [c3, g3] = await mk('회사 점심', '금요 점심');
  await askBy(T, g3); await toHub(T); await answer(c3, toma, false); await clearT(T);
  await quietDenied(async () => { await T.evaluate(() => checkCircleReqs({ force: true })); await hasToast(T, '회사 점심 그룹의 참가 신청이 수락되지 않았어요.'); });
  await until(async () => !(await reqOf(toma, c3)) && await gone(`groups/${g3}/joins/${toma}`), '거절 뒤 정리');
  check((await act(T)).length === 1 && !(await members(g3)).includes(toma), '거절되면 알림 한 번, 걸어 둔 기록과 모임에 적어 둔 코드가 지워짐', await act(T));
  await askBy(T, g3); await toHub(T); await tap(T, `#view [data-action="circle-ask"][data-cid="${c3}"]`); await top(T, '신청 취소'); await press(T, '신청 취소'); await hasToast(T, '참가 신청을 취소했어요.');
  await until(async () => await gone(`circles/${c3}/requests/${toma}`) && !(await reqOf(toma, c3)) && await gone(`groups/${g3}/joins/${toma}`), '취소 뒤 정리');
  check(true, '신청을 취소하면 걸어 둔 모임과 코드까지 지워짐');

  /* ══════════ 기다리는 사이 초대가 만료됨 · 새 코드로 다시 초대받음 ══════════ */
  await askBy(T, g3); await toHub(T); await H.evaluate(g => renewInvite(g), g3); await clearT(T);
  await quietDenied(async () => { await answer(c3, toma); await hasToast(T, '그룹에 들어갔어요.'); await sleep(300); });
  check((await act(T)).join() === '그룹에 들어갔어요. 지금은 모임에 들어갈 수 없어서 초대를 새로 받아야 해요.|열기' && (await folks(c3)).includes(toma) && !(await members(g3)).includes(toma), '그사이 초대 링크가 바뀌었으면: 그룹에는 들고 모임은 새 초대가 필요하다고 한 번', await act(T));
  await until(async () => !(await reqOf(toma, c3)) && await gone(`groups/${g3}/joins/${toma}`), '만료 뒤 정리');
  await tapToast(T, '그룹에 들어갔어요.'); await inCircle(T, c3, 'meets');
  const invite = (to, g) => H.evaluate((u, g) => sendInvites(g, [u]), to, g);
  /** 초대를 화면에 그림: 다른 창에서 온 것처럼 서버에 바로 (토마는 친구가 아니라 호야의 앱에서는 못 보냄) */
  const putInbox = async (u, g) => { const d = await doc(`groups/${g}`); await patch(`users/${u}/inbox/${g}`, { groupName: d.이름, kind: 'meetup', fromUid: hoya, fromName: 'Hoya', code: d.inviteCode, circle: d.circle, circleName: d.circleName, at: now() }); };
  const [c4, g4] = await mk('배드민턴', '토요 배드민턴');
  await patch(`circles/${c4}`, { banned: [] }); await toHub(Y); await putInbox(yeon, g4);
  await Y.waitForSelector(`#view [data-key="ib-${g4}"]`); let cd = await card(Y, g4);
  check(cd.note === '배드민턴 그룹에 먼저 들어가야 해요.' && cd.btns === '거절,참여' && cd.aria === '토요 배드민턴 참여, 배드민턴 그룹에 먼저 들어가야 해요', '받은 초대 카드: 그룹에 먼저 들어가야 한다는 한 줄', cd);
  await wideOK(Y, 'inv-card-circle', '받은 초대 카드(그룹 밖)');
  await quietDenied(async () => { await tap(Y, `#view [data-action="inbox-join"][data-gid="${g4}"]`); t = await top(Y, '먼저 들어가야 해요'); });
  check(t.includes('Hoya님이 초대했어요') && !(await toasts(Y)).join().includes('들어가는 중'), '받은 초대의 안내 창에는 보낸 사람, ‘들어가는 중’이라고 하지 않음', t);
  await quietDenied(async () => { await press(Y, '참가 신청 보내기'); await hasToast(Y, SENT); }); await none(Y);
  check((await doc(`circles/${c4}/requests/${yeon}`)).by === hoya, '받은 초대로 온 신청에는 보낸 사람을 적음');
  await Y.waitForFunction(g => document.querySelector(`#view [data-key="ib-${g}"]`).textContent.includes('신청함'), {}, g4); cd = await card(Y, g4);
  check(cd.note === '배드민턴 그룹에 참가 신청을 보냈어요.' && cd.btns === '거절,신청함', '신청한 뒤의 카드', cd);
  await wideOK(Y, 'inv-card-asked', '받은 초대 카드(신청함)');
  await tap(Y, `#view [data-action="inbox-join"][data-gid="${g4}"]`); check((await top(Y, '수락되면')).includes('신청 취소'), '‘신청함’은 기다리는 창'); await closeSheets(Y);
  await Y.evaluate(() => openFriends()); await sheetReady(Y, `.ov.open [data-ib-ok="${g4}"]`); const fr = await Y.$eval(`.ov.open [data-key="ib-${g4}"]`, e => e.textContent);
  check(fr.includes('배드민턴 그룹에 참가 신청을 보냈어요.') && fr.endsWith('거절신청함'), '친구 창의 받은 초대 줄도 같은 상태', fr); await noSideScroll(Y, '친구 창(그룹에 든 모임 초대)'); await closeSheets(Y);
  await H.evaluate(g => renewInvite(g), g4); await until(async () => (await doc(`groups/${g4}`)).inviteCode !== (await doc(`users/${yeon}/inbox/${g4}`)).code, '새 코드'); await putInbox(yeon, g4);
  await Y.waitForFunction((g, c) => FR.inbox.some(i => i.gid === g && i.code === c), {}, g4, (await doc(`groups/${g4}`)).inviteCode); await clearT(Y);
  await answer(c4, yeon); await inList(Y, g4); await hasToast(Y, '토요 배드민턴 모임에 들어갔어요.'); await until(() => gone(`users/${yeon}/inbox/${g4}`), '받은 초대 정리');
  check((await members(g4)).includes(yeon), '기다리는 사이 새 코드로 다시 초대받았으면 새 초대로 들어감');

  /* ══════════ 모임 초대와 그룹 초대가 함께 옴 → 카드 하나, 한 번에 ══════════ */
  const [c5, g5] = await mk('캠핑', '봄 캠핑');
  await clearT(Y); await H.waitForFunction(() => FR.friends && FR.friends.length === 1); await invite(yeon, g5); await until(async () => !(await gone(`users/${yeon}/inbox/c-${c5}`)) && !(await gone(`users/${yeon}/inbox/${g5}`)), '초대 둘');
  await Y.waitForFunction((g, c) => CR.inv.some(i => i.cid === c) && !!document.querySelector(`#view [data-key="ib-${g}"]`), {}, g5, c5); cd = await card(Y, g5);
  const both = await Y.evaluate(c => ({ cir: !!document.querySelector(`#view [data-key="cib-${c}"]`), h: document.querySelector('#view [data-key="h-inbox"]').textContent, b: document.querySelector('#fr-badge').textContent }), c5);
  check(cd.note === '캠핑 그룹에도 함께 들어가요.' && !both.cir && both.h === '받은 초대 1' && both.b === '1', '두 초대는 카드 하나로 보이고 하나로 셈', { cd, both });
  await wideOK(Y, 'inv-card-both', '받은 초대 카드(그룹 초대도)');
  await tap(Y, `#view [data-action="inbox-no"][data-gid="${g5}"]`); await Y.waitForSelector(`#view [data-key="cib-${c5}"]`); check(await gone(`users/${yeon}/inbox/${g5}`) || await until(() => gone(`users/${yeon}/inbox/${g5}`), '거절'), '모임 초대만 거절하면 그룹 초대 카드가 나타남');
  await invite(yeon, g5); await Y.waitForFunction((g, c) => !!document.querySelector(`#view [data-key="ib-${g}"]`) && !document.querySelector(`#view [data-key="cib-${c}"]`), {}, g5, c5); await clearT(Y);
  await tap(Y, `#view [data-action="inbox-join"][data-gid="${g5}"]`); await hasToast(Y, '봄 캠핑 모임에 참여했어요.');
  check(await Y.evaluate(k => S.trip === k && !S.hub && !overlays.length, g5) && (await folks(c5)).includes(yeon) && (await members(g5)).includes(yeon) && !(await toasts(Y)).join().includes('캠핑 그룹에 들어갔어요'), '‘참여’ 한 번으로 그룹과 모임에 차례로 들어가 모임이 열림', await toasts(Y));
  await until(async () => !(await reqOf(yeon, c5)) && await gone(`users/${yeon}/inbox/c-${c5}`), '정리');
  // 링크로 왔는데 그룹 초대도 받아 둠
  const [c6, g6] = await mk('보드게임', '보드게임의 밤');
  await patch(`users/${toma}/inbox/c-${c6}`, { type: 'circleInvite', circle: c6, circleName: '보드게임', fromUid: hoya, fromName: 'Hoya', at: now() }); await toHub(T); await T.waitForFunction(c => CR.inv.some(i => i.cid === c), {}, c6);
  await quietDenied(async () => { await go(T, await link(g6)); t = await top(T, '그룹에도 초대받았어요'); });
  check(t.startsWith('그룹 들어가기') && t.includes('보드게임의 밤') && t.includes('보드게임 그룹에도 초대받았어요. 들어가면 그룹 멤버에게 내 이름과 프로필 사진이 보여요.') && t.endsWith('들어가기'), '링크로 왔는데 받은 그룹 초대가 있으면 신청 대신 들어가기', t);
  await wideOK(T, 'outask-both', '참가 신청 창(그룹 초대도)'); await press(T, '들어가기'); await hasToast(T, '보드게임의 밤 모임에 참여했어요.');
  check(await T.evaluate(k => S.trip === k && !S.hub, g6) && (await members(g6)).includes(toma), '들어가기 한 번으로 그룹과 모임에 들어가 모임이 열림');

  /* ══════════ 친구 공개: 비밀번호 · 승인 ══════════ */
  const [c7, g7, g7b, g7c] = await mk('영화', '심야 영화', '조조 영화', '영화제');
  const PW = 'moim-1234'; await H.evaluate(async (a, b, c, pw) => { await setJoinMode(a, 'password', pw); await setJoinMode(b, 'password', pw); await setJoinMode(c, 'approval'); await syncCards(); }, g7, g7b, g7c, PW);
  for (const g of [g7, g7b, g7c]) await until(async () => ((await doc(`users/${hoya}/cards/${g}`)) || {}).circle === c7, '친구 카드의 그룹');
  await toHub(Y); await clearT(Y); await Y.evaluate(() => { S.hubTab = 'meetup'; loadFriendCards({ force: true }); }); await Y.waitForFunction(g => (FR.cards || []).some(c => c.gid === g), {}, g7);
  await Y.evaluate(() => { const b = [...document.querySelectorAll('.hub-tabs button')].find(x => x.textContent.includes('간단 모임')); if (b) b.click(); });
  const fc = g => Y.$eval(`#view [data-key="fc-${g}"]`, b => [b.querySelector('.fc-m').textContent, b.getAttribute('aria-label').split(', ').pop()].join('|'));
  await Y.waitForSelector(`#view [data-key="fc-${g7}"]`);
  check(await fc(g7) === '그룹 먼저|그룹에 먼저 들어가야 해요' && await fc(g7c) === '그룹 먼저|그룹에 먼저 들어가야 해요', '친구의 모임 카드: 그룹 먼저', [await fc(g7), await fc(g7c)]);
  await wideOK(Y, 'fcard-circle', '친구의 모임(그룹 먼저)');
  const passAsk = async (g, pw, saved) => {
    await tap(Y, `#view [data-key="fc-${g}"]`); t = await top(Y, '이 모임이 든 그룹에 먼저'); if (saved) await wideOK(Y, 'passjoin-circle', '비밀번호 창(그룹 밖)');
    await Y.type('.ov.open input[name="pw"]', pw); await quietDenied(async () => { await press(Y, '참가 신청 보내기'); await Y.waitForFunction(g => (((CR.reqs || {})[Object.keys(CR.reqs).find(c => (CR.reqs[c].meets || {})[g])]) || null) !== null, {}, g); });
  };
  await passAsk(g7, PW, true);
  check(t.includes('비밀번호로 들어가기') && t.includes('이 모임이 든 그룹에 먼저 들어가야 해요. 비밀번호는 신청이 수락된 뒤에 확인해요. 신청에는 내 이름과 프로필 사진이 함께 가요.'), '비밀번호 창의 안내', t);
  await hasToast(Y, SENT_PW); await none(Y); const jo = await doc(`groups/${g7}/joins/${yeon}`), qs7 = await doc(`circles/${c7}/requests/${yeon}`); my = await reqOf(yeon, c7);
  check(/^[0-9a-f]{64}$/.test(jo.pass) && !('by' in qs7) && my.meets[g7] === 'pass' && !JSON.stringify(my).includes(jo.pass) && !JSON.stringify(my).includes(PW), '비밀번호 시도는 모임에만 남고 계정 문서에는 방법만, 신청에는 초대한 사람이 없음', my);
  check(await fc(g7) === '신청함|그룹에 참가 신청함', '신청한 카드는 신청함', await fc(g7));
  await clearT(Y); await passAsk(g7b, 'wrong-pass'); t = await top(Y, '이미 참가 신청을'); check(t.includes('조조 영화') && t.endsWith('확인'), '같은 그룹의 둘째 비밀번호 모임: 걸어 두고 기다리는 창', t); check(t.includes('그룹에는 이미 참가 신청을 보냈어요. 수락되면 비밀번호를 확인하고 이 모임에도 들어가요.'), '비밀번호로 건 모임은 저절로 들어간다고 하지 않음', t); await closeSheets(Y);
  await tap(Y, `#view [data-action="circle-ask"][data-cid="${c7}"]`); t = await top(Y, '수락되면');
  check(t.includes('참가 신청을 보냈어요. 수락되면 그룹과 모임 2개에 들어가요. 비밀번호를 넣은 모임은 비밀번호가 맞아야 들어가요.'), '기다리는 창: 비밀번호로 건 모임이 있으면 비밀번호가 맞아야 한다고 알림', t); await closeSheets(Y);
  await tap(Y, `#view [data-key="fc-${g7c}"]`); await quietDenied(async () => { t = await top(Y, '예약'); });
  check(t.includes('영화제') && t.includes('그룹에는 이미 참가 신청을 보냈어요. 수락되면 이 모임에 참여 요청을 보낼까요?') && t.endsWith('참여 요청 예약'), '승인 모임은 걸어 두기 전에 물어봄', t);
  await wideOK(Y, 'askjoin-circle', '참가 신청 창(승인 모임)');
  await quietDenied(async () => { await press(Y, '참여 요청 예약'); await top(Y, '수락을 기다리는 중'); }); await closeSheets(Y); my = await reqOf(yeon, c7);
  check(my.meets[g7c] === 'ask' && await gone(`groups/${g7c}/requests/${yeon}`), '예약만 하고 모임에는 아직 요청을 보내지 않음', my); await clearT(Y);
  await quietDenied(async () => { await answer(c7, yeon); await hasToast(Y, '들어갔어요.'); });
  await until(async () => !(await reqOf(yeon, c7)), '끝난 기록');
  check((await members(g7)).includes(yeon) && !(await members(g7b)).includes(yeon) && (await doc(`groups/${g7c}/requests/${yeon}`)).name === 'Yeon' && (await act(Y)).join() === '모임 1개에 들어갔어요. 나머지 초대는 새로 받아야 해요.|열기', '수락되면: 맞는 비밀번호는 들어가고, 틀린 것은 못 들어가고, 승인 모임에는 요청이 저절로 감', await act(Y));
  // 비밀번호만 틀림 → 다시 물음
  const [c8, g8] = await mk('요리', '파스타 모임'); await H.evaluate(async (g, pw) => { await setJoinMode(g, 'password', pw); await syncCards(); }, g8, PW); await until(async () => ((await doc(`users/${hoya}/cards/${g8}`)) || {}).circle === c8, '친구 카드');
  await toHub(Y); await Y.evaluate(() => loadFriendCards({ force: true })); await Y.waitForSelector(`#view [data-key="fc-${g8}"]`); await clearT(Y); await passAsk(g8, 'wrong-pass'); await none(Y); await clearT(Y);
  await quietDenied(async () => { await answer(c8, yeon); await hasToast(Y, '비밀번호를 다시'); });
  check((await act(Y)).join() === '그룹에 들어갔어요. 모임에는 비밀번호를 다시 넣어야 해요.|넣기', '비밀번호로 못 들어가면 다시 넣으라고', await act(Y));
  await tapToast(Y, '비밀번호를 다시'); t = await top(Y, '파스타 모임'); check(t.includes('비밀번호는 Hoya님에게 물어보세요.'), '‘넣기’는 평소의 비밀번호 창(이제 그룹 멤버)', t);
  await patch(`groups/${g8}/joins/${yeon}`, { passAt: new Date(Date.now() - 60000) }); await Y.evaluate(() => FR.tries.clear()); await Y.waitForFunction(() => !document.querySelector('.ov.open [data-pj-go]').disabled);
  await Y.type('.ov.open input[name="pw"]', PW); await press(Y, '들어가기'); await hasToast(Y, '파스타 모임에 참여했어요.'); check((await members(g8)).includes(yeon), '맞는 비밀번호를 다시 넣으면 들어감');
  // 승인하는 쪽: 요청한 뒤 그룹에서 빠진 사람
  const eight = await folks(c7); await H.evaluate(g => openJoinMode(g), g7c); await H.waitForSelector(`.ov.open [data-jr-ok="${yeon}"]:not(:disabled)`);
  const jh = await h.helpText(H); check((await topText(H)).startsWith('공개 범위') && jh.includes('친구만 공개모임 주인의 친구에게 다음 일정도 함께 보여요. 이 그룹에 없는 친구는 그룹에 먼저 들어가야 해요.') && jh.includes('친구만 공개와 그룹 내 공개는 함께 켤 수 없어요.') && !/[·•—–!]/.test(jh), '그룹에 든 모임이면 공개 범위 창과 그 도움말', jh);
  await patch(`circles/${c7}`, { memberUids: eight.filter(u => u !== yeon) }); await H.waitForSelector(`.ov.open [data-jr-ok="${yeon}"]:disabled`);
  const jr = await H.$eval(`.ov.open [data-key="jr-${yeon}"]`, e => e.textContent); check(jr.includes('지금 그룹에 없는 사람이에요') && await H.$eval(`.ov.open [data-jr-no="${yeon}"]`, b => !b.disabled), '요청한 뒤 그룹에서 빠진 사람: 수락은 꺼지고 거절만', jr);
  await wideOK(H, 'joinreq-circle', '공개 범위(그룹에 없는 요청)');
  await quietDenied(async () => { await H.evaluate((g, u) => approveJoin(g, { uid: u, name: 'Yeon' }), g7c, yeon); await hasToast(H, 'Yeon님은 지금 들어올 수 없어요. 그룹에서 빠졌거나 모임이 꽉 찼을 수 있어요.'); });
  check(!(await gone(`groups/${g7c}/requests/${yeon}`)) && !(await members(g7c)).includes(yeon), '규칙이 수락을 거절하면 까닭을 말하고 요청은 남음');
  await patch(`circles/${c7}`, { memberUids: eight }); await H.waitForSelector(`.ov.open [data-jr-ok="${yeon}"]:not(:disabled)`); await tap(H, `.ov.open [data-jr-ok="${yeon}"]`); await top(H, '함께 고치기로 수락'); await press(H, '함께 고치기로 수락내용을 같이 고쳐요'); await until(async () => (await members(g7c)).includes(yeon), '승인'); await closeSheets(H);
  check(await gone(`groups/${g7c}/requests/${yeon}`), '다시 그룹에 들면 수락됨');

  /* ══════════ 그룹 정보가 없는 예전 링크 · 다른 그룹을 가리키는 링크 · 꾸민 값 ══════════ */
  const [c9, g9] = await mk('사진', '벚꽃 출사');
  const url9 = await link(g9), old = url9.replace(/&c=[^&]*/, '').replace(/&cn=[^&]*/, '');
  await quietDenied(async () => { await go(T, old); await hasToast(T, '초대 링크가 만료됐거나 그룹에 든 모임이에요. 새 링크를 받아 주세요.'); }); check(true, '그룹 정보가 없는 예전 링크: 그룹에 든 모임일 수 있다고 알림');
  await quietDenied(async () => { await go(T, url9.replace(c9, c1)); await hasToast(T, '초대 링크가 만료됐거나 올바르지 않아요.'); }); check(await T.evaluate(() => !overlays.length) && !(await members(g9)).includes(toma), '내가 든 다른 그룹을 가리키는 링크: 만료 안내');
  await patch(`users/${toma}/inbox/${g9}`, { groupName: '벚꽃 출사', kind: 'meetup', fromUid: hoya, fromName: 'Hoya', code: (await doc(`groups/${g9}`)).inviteCode, at: now() }); await toHub(T); await seen(T, g9); await clearT(T);
  check((await card(T, g9)).note === '', '그룹 정보가 없는 받은 초대는 지금 그대로의 카드');
  const late = await T.evaluate(g => { const q = s => document.querySelector(`#view [data-key="ib-${g}"] [data-action="${s}"]`), keep = FR.friends, x = b => Math.round(b.getBoundingClientRect().x); FR.friends = null; render();
    const was = { menu: !!q('inviter-menu'), yes: q('inbox-join'), no: q('inbox-no') }, at = [x(was.yes), x(was.no)]; was.yes.focus(); FR.friends = keep; render();
    return { none: !was.menu, menu: !!q('inviter-menu'), same: q('inbox-join') === was.yes && q('inbox-no') === was.no && document.activeElement === was.yes, at: at.join() === [x(q('inbox-join')), x(q('inbox-no'))].join() }; }, g9);
  check(late.none && late.menu && late.same && late.at, '⋯ 단추가 나중에 나타나도 ‘참여’와 ‘거절’은 같은 단추 · 같은 자리 · 초점도 그대로', late);
  await quietDenied(async () => { await tap(T, `#view [data-action="inbox-join"][data-gid="${g9}"]`); await hasToast(T, '초대가 만료됐거나 그룹에 든 모임이에요. 새 초대를 받아 주세요.'); }); await until(() => gone(`users/${toma}/inbox/${g9}`), '낡은 초대'); check(true, '예전 앱이 보낸 초대가 거절되면 알리고 지움');
  await quietDenied(async () => { await go(T, url9.replace(c9, 'abc')); await hasToast(T, '초대 링크가 만료됐거나 그룹에 든'); }); check(await T.evaluate(() => !overlays.length && location.search === '?emu'), '짧은 가짜 그룹 id 는 버림');
  await quietDenied(async () => { await go(T, url9.replace(/&cn=[^&]*/, `&cn=${encodeURIComponent('<img src=x onerror=window.__x=1><b>가짜</b>')}`)); t = await top(T, '먼저 들어가야 해요'); });
  check(t.includes('<img src=x onerror=') && await T.evaluate(() => !window.__x && !document.querySelector('.ov.open img[src="x"]')), '태그를 넣은 그룹 이름은 글자로만', t); await closeSheets(T);

  /* ══════════ 받은 초대를 거절 · 보낸 사람을 막음 → 그룹이 수락돼도 그 모임에는 안 들어감 ══════════ */
  await putInbox(toma, g9); await seen(T, g9); await quietDenied(async () => { await tap(T, `#view [data-action="inbox-join"][data-gid="${g9}"]`); await top(T, '먼저 들어가야'); await press(T, '참가 신청 보내기'); await hasToast(T, SENT); }); await none(T);
  await T.waitForFunction(g => document.querySelector(`#view [data-key="ib-${g}"]`).textContent.includes('신청함'), {}, g9); await tap(T, `#view [data-action="inbox-no"][data-gid="${g9}"]`);
  await until(async () => await gone(`users/${toma}/inbox/${g9}`) && await gone(`groups/${g9}/joins/${toma}`) && !((await reqOf(toma, c9)).meets || {})[g9], '거절 뒤 정리'); check(!(await gone(`circles/${c9}/requests/${toma}`)), '받은 초대만 거절하면 걸어 둔 것과 코드만 지워지고 그룹 신청은 남음');
  await clearT(T); await answer(c9, toma); await hasToast(T, '사진 그룹에 들어갔어요.'); await until(async () => !(await reqOf(toma, c9)), '기록'); check(!(await members(g9)).includes(toma) && await T.evaluate(g => !groupById(g), g9), '거절한 모임에는 수락돼도 들어가지 않음');
  const [c10, g10] = await mk('러닝', '한강 러닝'); await toHub(T); await putInbox(toma, g10); await seen(T, g10); await quietDenied(async () => { await tap(T, `#view [data-action="inbox-join"][data-gid="${g10}"]`); await top(T, '먼저 들어가야'); await press(T, '참가 신청 보내기'); await hasToast(T, SENT); }); await none(T);
  await tap(T, `#view [data-key="ib-${g10}"] [data-action="inviter-menu"]`); await top(T, '이 사람의 초대 받지 않기'); await press(T, '이 사람의 초대 받지 않기'); await top(T, '초대를 받지 않을까요?'); await press(T, '받지 않기'); await hasToast(T, '초대를 받지 않아요.');
  await until(async () => await gone(`groups/${g10}/joins/${toma}`) && !((await reqOf(toma, c10)).meets || {})[g10], '막은 뒤 정리'); await clearT(T); await answer(c10, toma); await hasToast(T, '러닝 그룹에 들어갔어요.'); check(!(await members(g10)).includes(toma), '보낸 사람의 초대를 받지 않기로 하면 그 모임에도 들어가지 않음');

  /* ══════════ 그새 그룹이 지워짐 · 모임이 그룹에서 빠짐 ══════════ */
  const [c11, g11] = await mk('없어질 그룹', '남을 모임'); await toHub(H); await askBy(T, g11); await toHub(T); await clearT(T);
  await patch(`circles/${c11}`, { gone: true, memberUids: [] }, ['name', 'memo', 'owner', 'admins', 'banned']); await quietDenied(async () => { await T.evaluate(() => checkCircleReqs({ force: true })); });
  await inList(T, g11); await hasToast(T, '남을 모임에 들어갔어요.'); await until(async () => await gone(`circles/${c11}/requests/${toma}`) && !(await reqOf(toma, c11)), '껍데기 정리'); check((await members(g11)).includes(toma) && !(await toasts(T)).join().includes('지워졌어요'), '기다리는 사이 그룹이 지워지면 모임에 바로 들어가고 그 알림만', await toasts(T));
  const [c12, g12, g12b] = await mk('빠질 그룹', '빠진 모임', '지워진 그룹의 모임'); await toHub(H); await go(T, await link(g12)); await top(T, '먼저 들어가야 해요'); await patch(`groups/${g12}`, { circle: '', circleName: '' }); await clearT(T); await press(T, '참가 신청 보내기'); await hasToast(T, '빠진 모임에 참여했어요.');
  check(await T.evaluate(k => S.trip === k && !overlays.length, g12) && await gone(`circles/${c12}/requests/${toma}`) && !(await reqOf(toma, c12)), '신청을 누를 때 모임이 이미 그룹에서 빠졌으면 신청 없이 들어감');
  const u12 = await link(g12b); await patch(`circles/${c12}`, { gone: true, memberUids: [] }, ['name', 'memo', 'owner', 'admins', 'banned']); await quietDenied(async () => { await go(T, u12); await hasToast(T, '지워진 그룹의 모임에 참여했어요.'); }); check((await members(g12b)).includes(toma) && (await doc(`groups/${g12b}`)).circle === c12, '지워진 그룹의 모임 링크는 묻지 않고 바로 들어감');

  /* ══════════ 앱이 닫혀 있는 동안 수락됨 · 가입 쓰기만 끊김 · 화면이 가려져 있음 ══════════ */
  const [c13, g13] = await mk('새벽 수영', '첫 수영'); await askBy(T, g13); await toHub(T); await T.close(); await answer(c13, toma); check(!(await members(g13)).includes(toma), '앱이 닫혀 있으면 아직 모임에 들지 않음');
  const T2 = await open(ctxT, `${BASE}?emu&as=toma`, 'T2'); await ready(T2); await inList(T2, g13); await hasToast(T2, '첫 수영 모임에 들어갔어요.'); await until(async () => !(await reqOf(toma, c13)), '기록'); check((await members(g13)).includes(toma), '다음에 켜면 이어서 모임에 들어가고 한 번 알림');
  const [c14, g14] = await mk('기타 연습', '합주'); await askBy(T2, g14); await toHub(T2); await clearT(T2);
  await quietDenied(async () => { await T2.evaluate(c => { CR.reqs = {}; openCircleAsk(c, {}, 'check'); }, c14); await top(T2, '초대받은 모임 1개에'); }); check(await T2.evaluate((c, g) => heldMeets(c)[g] === 'code', c14, g14) && (await reqOf(toma, c14)).meets[g14] === 'code', '이 기기가 모르던 신청(다른 기기에서 보냄)을 알게 되면 걸어 둔 모임도 읽어 오고, 서버의 기록은 지우지 않음'); await closeSheets(T2);
  await patch(`groups/${g14}`, { joinRole: 'viewer' });
  await T2.evaluate(g => { const real = window.__cut = FB.F; window.__cuts = 0; const bad = () => { window.__cuts++; return Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' })); };
    FB.F = { ...real, updateDoc: (ref, ...a) => (ref.path === `groups/${g}` ? bad() : real.updateDoc(ref, ...a)) }; }, g14);
  await answer(c14, toma); await hasToast(T2, '기타 연습 그룹에 들어갔어요.'); await T2.evaluate(async () => { for (let i = 0; i < 3; i++) { CR.meetAfter = 0; crSettle(); await new Promise(r => setTimeout(r, 300)); } });
  check((await act(T2)).length === 1 && await T2.evaluate(() => window.__cuts > 1) && (await reqOf(toma, c14)).meets[g14] === 'code', '모임 가입만 끊기면: 다시 해 보는 동안 그룹 알림은 한 번만, 기록은 남음', await act(T2));
  await T2.evaluate(() => { FB.F = window.__cut; Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.querySelectorAll('#toasts > *').forEach(t => t.remove()); crOnline(); });
  await quietDenied(async () => { await inList(T2, g14); await until(async () => !(await reqOf(toma, c14)), '기록'); }); await sleep(500); check((await doc(`groups/${g14}`)).viewers.join() === toma, '새로 들어오는 사람이 보기만인 모임이면 보기만으로 들어감'); check(!(await toasts(T2)).length && (await members(g14)).includes(toma), '화면이 가려져 있으면 가입은 하고 알림은 미룸');
  await T2.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }); await hasToast(T2, '합주 모임에 들어갔어요.'); check(true, '다시 보면 그때 알림');
  // 모임에 못 들어간 채 그룹에서 나가면 걸어 둔 것도 끝남
  const [c15, g15] = await mk('나갈 그룹', '못 들어간 모임'); await askBy(T2, g15); await toHub(T2); await clearT(T2);
  await T2.evaluate(g => { const real = window.__cut = FB.F; FB.F = { ...real, updateDoc: (ref, ...a) => (ref.path === `groups/${g}` ? Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' })) : real.updateDoc(ref, ...a)) }; }, g15);
  await answer(c15, toma); await hasToast(T2, '나갈 그룹에 들어갔어요.'); check((await reqOf(toma, c15)).meets[g15] === 'code' && !(await gone(`groups/${g15}/joins/${toma}`)), '모임 가입이 끊긴 채 그룹에만 듦');
  await T2.evaluate(c => showCircle(c), c15); await inCircle(T2, c15); await clearT(T2); await tap(T2, '#set-btn'); await top(T2, '그룹 설정'); await tap(T2, '.ov.open [data-cs="leave"]'); await top(T2, '나갈까요?'); await press(T2, '나가기'); await hasToast(T2, '나갈 그룹에서 나갔어요.');
  await until(async () => !(await reqOf(toma, c15)) && await gone(`groups/${g15}/joins/${toma}`), '나간 뒤 정리'); await T2.evaluate(() => { FB.F = window.__cut; CR.meetAfter = 0; crSettle(); }); await sleep(600);
  check(await T2.evaluate(c => !CR.reqs[c] && !askedCircles().includes(c), c15) && !(await members(g15)).includes(toma), '그룹에서 나가면 걸어 둔 모임과 신청 기록도 지워짐');

  /* ══════════ 같은 계정의 두 기기: 걸어 둔 모임은 기기의 기억이 아니라 서버의 기록이 기준 ══════════
   * 규리(Gyuri)의 A · B 는 서로 다른 브라우저 = 두 기기. 계정 문서는 켤 때 한 번만 읽어서, 한쪽이 한 일을 다른 쪽은 모름 */
  const [A, gyuri, ctxA] = await login('gyuri'), [B, gyuriB, ctxB] = await login('gyuri'), fresh = p => go(p, `${BASE}?emu&as=gyuri`).then(() => ready(p)).then(() => toHub(p));
  check(gyuri === gyuriB, '두 기기가 같은 계정');
  /** 이미 신청한 그룹의 다른 모임 링크를 열어 걸어 둠 */
  const more = async (p, g) => { await quietDenied(async () => { await go(p, await link(g)); await top(p, '이미 참가 신청을'); }); await closeSheets(p); await ready(p); await toHub(p); };
  const settled = (p, c) => p.waitForFunction(c => !!circleById(c) && !CR.reqs[c] && !CR.meeting.size && !(CR.ends || { size: 0 }).size, {}, c);
  const askOnly = (p, c, name) => p.evaluate(async (c, name) => { const r = await askCircle(c, { name }); frChanged(); return r; }, c, name);
  const metsOf = async c => ((await reqOf(gyuri, c)) || {}).meets || {}, heldOn = (p, c) => p.evaluate(c => Object.keys(heldMeets(c)), c);
  const cir = async (p, c) => { await toHub(p); await tap(p, `#view [data-action="open-circle"][data-cid="${c}"]`); await inCircle(p, c, 'meets'); };

  // A 가 신청하고 B 가 모임을 걸어 둠 → 수락될 때 A 만 떠 있음
  const [c21, g21] = await mk('바둑 교실', '바둑 대회');
  const first = await askOnly(A, c21, '바둑 교실'); await more(B, g21); await B.goto('about:blank');
  check(first === 'ok' && !(await heldOn(A, c21)).length && (await metsOf(c21))[g21] === 'code', '다른 기기에서 걸어 둔 모임을 이 기기는 모름', await metsOf(c21));
  await clearT(A); await answer(c21, gyuri); await inList(A, g21); await hasToast(A, '바둑 대회 모임에 들어갔어요.');
  await until(async () => !(await reqOf(gyuri, c21)) && await gone(`groups/${g21}/joins/${gyuri}`), '끝난 기록'); await settled(A, c21);
  check((await members(g21)).includes(gyuri), '다른 기기에서 걸어 둔 모임에도 이어서 들어가고, 신청 기록과 적어 둔 코드가 지워짐');
  await fresh(B);
  // 서버의 기록을 못 읽으면 지우지도 들어가지도 않고, 다음에 이어서
  const [c20, g20] = await mk('탁구장', '탁구 시합'); await askOnly(A, c20, '탁구장'); await more(B, g20); await B.goto('about:blank'); await clearT(A);
  await A.evaluate(() => { const real = window.__cut = FB.F; window.__cuts = 0; FB.F = { ...real, getDocFromServer: ref => (ref.path === `users/${myUid()}` ? (window.__cuts++, Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' }))) : real.getDocFromServer(ref)) }; });
  await answer(c20, gyuri); await hasToast(A, '탁구장 그룹에 들어갔어요.'); await A.waitForFunction(() => window.__cuts > 0); await sleep(600);
  check((await metsOf(c20))[g20] === 'code' && !(await members(g20)).includes(gyuri) && await A.evaluate(() => window.__cuts < 5), '서버의 기록을 못 읽었으면 지우지도 들어가지도 않음 (되풀이해서 묻지도 않음)', await A.evaluate(() => window.__cuts));
  await A.evaluate(() => { FB.F = window.__cut; crOnline(); }); await inList(A, g20); await until(async () => !(await reqOf(gyuri, c20)) && await gone(`groups/${g20}/joins/${gyuri}`), '이어서 한 기록');
  check((await members(g20)).includes(gyuri), '다시 연결되면 이어서 들어감'); await settled(A, c20); await fresh(B);

  // B 에서 걸고 A 에서 그 초대를 거절
  const [c22, g22, g22b] = await mk('도자기', '첫 물레', '둘째 물레');
  await putInbox(gyuri, g22); await putInbox(gyuri, g22b); await seen(A, g22); await seen(B, g22b);
  await quietDenied(async () => { await tap(B, `#view [data-action="inbox-join"][data-gid="${g22}"]`); await top(B, '먼저 들어가야'); await press(B, '참가 신청 보내기'); await hasToast(B, SENT); }); await none(B);
  await tap(B, `#view [data-action="inbox-join"][data-gid="${g22b}"]`); await quietDenied(() => top(B, '이미 참가 신청을')); await closeSheets(B);
  check(Object.keys(await metsOf(c22)).length === 2 && !(await heldOn(A, c22)).length && (await card(A, g22)).btns === '거절,참여', '한 기기에서 걸어 둔 두 초대: 다른 기기의 카드는 아직 ‘참여’', await card(A, g22));
  await tap(A, `#view [data-action="inbox-no"][data-gid="${g22}"]`); await hasToast(A, '첫 물레 초대를 거절했어요.');
  await until(async () => await gone(`users/${gyuri}/inbox/${g22}`) && !(await metsOf(c22))[g22] && await gone(`groups/${g22}/joins/${gyuri}`), '거절 뒤 정리');
  check((await metsOf(c22))[g22b] === 'code' && !(await gone(`circles/${c22}/requests/${gyuri}`)), '다른 기기에서 거절해도 서버의 기록과 코드에서 그 모임만 빠지고, 신청과 다른 모임은 그대로', await metsOf(c22));
  // 오프라인에서 거절: 기기에 남은 쓰기가 다시 연결되면 지움
  A.offline = true; await A.setOfflineMode(true); await A.waitForFunction(() => !navigator.onLine); await tap(A, `#view [data-action="inbox-no"][data-gid="${g22b}"]`); await sleep(500);
  const offKept = !!(await metsOf(c22))[g22b]; await A.setOfflineMode(false);
  await until(async () => !(await metsOf(c22))[g22b] && await gone(`groups/${g22b}/joins/${gyuri}`) && await gone(`users/${gyuri}/inbox/${g22b}`), '다시 연결된 뒤 정리', 60000); await sleep(300); A.offline = false;
  check(offKept, '끊긴 채 거절한 것은 다시 연결되면 서버의 기록에서 빠짐');
  const stale = await heldOn(B, c22); await answer(c22, gyuri); await settled(A, c22); await settled(B, c22); await sleep(500);
  check(stale.length === 2 && !(await members(g22)).includes(gyuri) && !(await members(g22b)).includes(gyuri) && !(await reqOf(gyuri, c22)), '거절한 모임에는 수락돼도, 옛 기억을 든 기기가 떠 있어도 들어가지 않음', stale);
  // B 에서 건 모임이 그룹에서 빠지고 초대가 다시 옴(그룹이 안 적힘): A 에서 거절해도 걸어 둔 것이 빠짐
  const [c29, g29, g29b] = await mk('뜨개질', '목도리 뜨기', '장갑 뜨기'); for (const g of [g29, g29b]) { await putInbox(gyuri, g); await seen(B, g); }
  await quietDenied(async () => { await tap(B, `#view [data-action="inbox-join"][data-gid="${g29}"]`); await top(B, '먼저 들어가야'); await press(B, '참가 신청 보내기'); await hasToast(B, SENT); }); await none(B);
  await tap(B, `#view [data-action="inbox-join"][data-gid="${g29b}"]`); await quietDenied(() => top(B, '이미 참가 신청을')); await closeSheets(B);
  await patch(`groups/${g29}`, { circle: '', circleName: '' }); await putInbox(gyuri, g29); await A.waitForFunction(g => FR.inbox.some(i => i.gid === g && !i.circle), {}, g29); await seen(A, g29);
  const had29 = [Object.keys(await metsOf(c29)).length === 2, !(await heldOn(A, c29)).length, !(await gone(`groups/${g29}/joins/${gyuri}`))];
  await tap(A, `#view [data-action="inbox-no"][data-gid="${g29}"]`); await hasToast(A, '목도리 뜨기 초대를 거절했어요.');
  await until(async () => !(await metsOf(c29))[g29] && await gone(`groups/${g29}/joins/${gyuri}`), '그룹이 안 적힌 초대를 거절한 뒤 정리');
  const kept29 = (await metsOf(c29))[g29b] === 'code' && !(await gone(`groups/${g29b}/joins/${gyuri}`)); await answer(c29, gyuri); await until(async () => (await members(g29b)).includes(gyuri), '남은 모임'); await settled(A, c29); await settled(B, c29); await sleep(500);
  check(had29.every(Boolean) && kept29 && !(await members(g29)).includes(gyuri), '그룹에서 빠진 뒤 다시 온 초대를 다른 기기에서 거절해도 걸어 둔 그 모임만 빠지고, 수락돼도 들어가지 않음', had29);
  // 거는 적 없는 그룹의 초대를 거절: 계정 문서에 빈 칸이 생기지 않음
  const [c28, g28] = await mk('서예', '서예 모임날'); await putInbox(gyuri, g28); await seen(A, g28); await tap(A, `#view [data-action="inbox-no"][data-gid="${g28}"]`);
  await until(() => gone(`users/${gyuri}/inbox/${g28}`), '거절'); await A.waitForFunction(() => FB.F && S.pending === 0); await A.evaluate(() => FB.F.waitForPendingWrites(FB.db)); check(!(c28 in ((await user(gyuri)).circleReqs || {})), '걸어 둔 적 없는 초대를 거절해도 신청 기록이 생기지 않음');

  // B 에서 신청을 취소하고 따로 그룹에 들어감: 옛 기억을 든 A 는 들어가지 않음
  const [c24, g24, g24b] = await mk('클라이밍', '볼더링', '리드'); await putInbox(gyuri, g24); await seen(A, g24); await seen(B, g24);
  await quietDenied(async () => { await tap(B, `#view [data-action="inbox-join"][data-gid="${g24}"]`); await top(B, '먼저 들어가야'); await press(B, '참가 신청 보내기'); await hasToast(B, SENT); }); await none(B);
  await more(A, g24b); await A.waitForFunction(c => Object.keys(heldMeets(c)).length === 2, {}, c24); await clearT(B);
  await tap(B, `#view [data-action="circle-ask"][data-cid="${c24}"]`); await top(B, '신청 취소'); await press(B, '신청 취소'); await hasToast(B, '참가 신청을 취소했어요.');
  await until(async () => await gone(`circles/${c24}/requests/${gyuri}`) && !(await reqOf(gyuri, c24)) && await gone(`groups/${g24}/joins/${gyuri}`) && await gone(`groups/${g24b}/joins/${gyuri}`), '취소 뒤 정리');
  check(true, '취소하면 이 기기가 모르던 모임의 코드까지 지워짐');
  const old24 = await heldOn(A, c24); await clearT(A); await patch(`circles/${c24}`, { memberUids: [hoya, gyuri] }); await settled(A, c24); await settled(B, c24); await sleep(700);
  check(old24.length === 2 && !(await members(g24)).includes(gyuri) && !(await members(g24b)).includes(gyuri) && !(await toasts(A)).length, '취소한 다음 따로 그룹에 들어가면: 옛 기억으로 모임에 들어가지 않고 알림도 없음', { old24, t: await toasts(A) });

  // 걸어 둔 모임이 그룹에서 빠진 뒤 같은 링크로 바로 들어감
  const [c25, g25] = await mk('목공', '의자 만들기'), u25 = await link(g25); await askBy(A, g25); const kept25 = !(await gone(`groups/${g25}/joins/${gyuri}`));
  await patch(`groups/${g25}`, { circle: '', circleName: '' }); await go(A, u25); await hasToast(A, '의자 만들기 모임에 참여했어요.');
  await until(async () => !(await metsOf(c25))[g25] && await gone(`groups/${g25}/joins/${gyuri}`), '바로 들어간 뒤 정리'); check(kept25 && (await members(g25)).includes(gyuri), '걸어 둔 모임에 바로 들어가면 걸어 둔 기록과 적어 둔 코드가 지워짐');

  // 예전에 들었던 모임의 초대: 먼저 들어가 보는 쓰기가 거절되기 전에 목록에 잠깐 나타나도 초대를 지우지 않음
  await fresh(A); await A.evaluate(g => leaveTrip(g), g21); await A.waitForFunction(g => !groupById(g), {}, g21); await patch(`circles/${c21}`, { memberUids: [hoya] }); await A.waitForFunction(c => !circleById(c), {}, c21);
  await toHub(A); await putInbox(gyuri, g21); await seen(A, g21); await tap(A, `#view [data-action="inbox-join"][data-gid="${g21}"]`); await quietDenied(() => top(A, '먼저 들어가야'));
  await A.evaluate(g => { window.__ghost = false; window.__gt = setInterval(() => { if (groupById(g)) window.__ghost = true; }, 2); }, g21);
  await quietDenied(async () => { await press(A, '참가 신청 보내기'); await hasToast(A, SENT); }); await sleep(700);
  const ghost = await A.evaluate(() => { clearInterval(window.__gt); return window.__ghost; });
  check(ghost && !(await gone(`users/${gyuri}/inbox/${g21}`)) && (await card(A, g21)).btns === '거절,신청함', '나갔던 모임에 다시 초대받아 신청하면: 모임이 잠깐 목록에 나타나도 받은 초대는 남음', ghost);
  await clearT(A); await answer(c21, gyuri); await inList(A, g21); await until(() => gone(`users/${gyuri}/inbox/${g21}`), '들어간 뒤의 초대'); await settled(A, c21); check((await members(g21)).includes(gyuri), '수락되면 들어가고 그때 초대가 지워짐');

  // 같은 그룹의 모임 초대 둘을 잇달아 ‘참여’
  const [c26, g26, g26b] = await mk('천문대', '별자리', '유성우'); await toHub(A); await clearT(A);
  await patch(`users/${gyuri}/inbox/c-${c26}`, { type: 'circleInvite', circle: c26, circleName: '천문대', fromUid: hoya, fromName: 'Hoya', at: now() }); await putInbox(gyuri, g26); await putInbox(gyuri, g26b); await seen(A, g26); await seen(A, g26b);
  await A.waitForFunction((c, g) => CR.inv.some(i => i.cid === c) && document.querySelector(`#view [data-key="ib-${g}"]`).textContent.includes('함께 들어가요'), {}, c26, g26b);
  await A.evaluate((a, b) => { for (const g of [a, b]) document.querySelector(`#view [data-action="inbox-join"][data-gid="${g}"]`).click(); }, g26, g26b);
  await inList(A, g26); await inList(A, g26b); await settled(A, c26); await none(A);
  check((await members(g26)).includes(gyuri) && (await members(g26b)).includes(gyuri) && (await folks(c26)).includes(gyuri), '같은 그룹의 초대 둘을 잇달아 누르면 둘째도 이어서 들어감', await toasts(A));

  // 신청할 수 없는 그룹: 링크로 온 것이 아니면 링크 이야기를 하지 않고, 적은 비밀번호를 남기지 않음
  const [c27, g27, g27b] = await mk('와인', '와인 시음', '비밀 시음'); await patch(`circles/${c27}`, { banned: [gyuri, yeon] });
  await H.evaluate(async (g, pw) => { await setJoinMode(g, 'password', pw); await syncCards(); }, g27b, PW); await until(async () => ((await doc(`users/${hoya}/cards/${g27b}`)) || {}).circle === c27, '친구 카드');
  const NOASK = '지금은 이 그룹에 신청할 수 없어요. 그룹이 꽉 찼을 수 있어요. 모임 주인에게 물어봐 주세요.';
  await toHub(Y); await Y.evaluate(() => loadFriendCards({ force: true })); await Y.waitForSelector(`#view [data-key="fc-${g27b}"]`); await tap(Y, `#view [data-key="fc-${g27b}"]`); await top(Y, '이 모임이 든 그룹에 먼저'); await Y.type('.ov.open input[name="pw"]', PW);
  await quietDenied(async () => { await press(Y, '참가 신청 보내기'); t = await top(Y, '신청할 수 없어요'); }); const pwAt = Date.now(), pwKept = !(await gone(`groups/${g27b}/joins/${yeon}`));
  check(t.includes(NOASK) && !t.includes('링크'), '친구의 모임에서 왔는데 신청할 수 없으면: 링크 이야기 없이', t); await closeSheets(Y);
  await toHub(A); await putInbox(gyuri, g27); await seen(A, g27); await quietDenied(async () => { await tap(A, `#view [data-action="inbox-join"][data-gid="${g27}"]`); await top(A, '먼저 들어가야'); await press(A, '참가 신청 보내기'); t = await top(A, '신청할 수 없어요'); });
  check(t.includes(NOASK) && !t.includes('링크'), '받은 초대에서 왔을 때도', t); await closeSheets(A);
  await quietDenied(async () => { await go(A, await link(g27)); await top(A, '먼저 들어가야'); await press(A, '참가 신청 보내기'); t = await top(A, '신청할 수 없어요'); }); check(t.includes('링크를 보낸 사람에게 물어봐 주세요.'), '링크로 온 사람에게는 그대로', t); await closeSheets(A); await ready(A); await toHub(A);
  await A.evaluate((g, c) => { const real = window.__cut = FB.F; FB.F = { ...real, getDocFromServer: () => Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' })) }; setPendingJoin(`${g}.${'x'.repeat(24)}`, { t: '와인 시음', c, cn: '와인' }); maybeJoin(); }, g27, c27);
  t = await top(A, '와인 시음'); await A.waitForFunction(() => !!document.querySelector('.ov.open [data-cq="look"]')); t = await topText(A); await A.evaluate(() => { FB.F = window.__cut; }); check(t.includes('그룹을 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.') && t.endsWith('다시 시도') && !t.includes('undefined'), '그룹을 확인하지 못했으면 까닭과 다시 시도', t); await closeSheets(A);

  // B 에서 걸고 A 에서 보낸 사람의 초대를 받지 않기로 함
  const [c23, g23] = await mk('합창', '봄 공연'); await putInbox(gyuri, g23); await fresh(B); await seen(A, g23); await seen(B, g23);
  await quietDenied(async () => { await tap(B, `#view [data-action="inbox-join"][data-gid="${g23}"]`); await top(B, '먼저 들어가야'); await press(B, '참가 신청 보내기'); await hasToast(B, SENT); }); await none(B);
  await tap(A, `#view [data-key="ib-${g23}"] [data-action="inviter-menu"]`); await top(A, '이 사람의 초대 받지 않기'); await press(A, '이 사람의 초대 받지 않기'); await top(A, '초대를 받지 않을까요?'); await press(A, '받지 않기'); await hasToast(A, '초대를 받지 않아요.');
  await until(async () => !(await metsOf(c23))[g23] && await gone(`groups/${g23}/joins/${gyuri}`), '막은 뒤 정리'); await answer(c23, gyuri); await settled(A, c23); await settled(B, c23); await sleep(500);
  check(!(await members(g23)).includes(gyuri), '다른 기기에서 보낸 사람을 막아도 그 모임에 들어가지 않음');

  /* ══════════ 그룹에서 연 모임과 ‘뒤로’ ══════════ */
  const spot = p => p.evaluate(() => ({ hub: S.hub, c: S.circle, ov: overlays.length, st: history.state })), back = p => p.evaluate(() => history.back());
  const inMoim = async (c, g) => { await cir(H, c); await H.evaluate(g => openGroup(g, { circle: S.circle }), g); await H.waitForFunction(g => S.trip === g && !S.hub && !!(history.state && history.state.g), {}, g); };
  await inMoim(c21, g21); await H.reload({ waitUntil: 'domcontentloaded' }); await signedIn(H); await H.waitForFunction(g => S.trip === g && !S.hub && CR.loaded, {}, g21);
  await H.evaluate(c => goCircle(c, 'members'), c21); await H.waitForFunction(() => !!document.querySelector('#view [data-key="ci-mem"]')); await inCircle(H, c21); await tap(H, '#back'); await onHub(H);
  check(!(await spot(H)).c, '그룹에서 연 모임 안에서 알림의 ‘보기’로 그 그룹에 가도 ‘뒤로’ 한 번에 내 모임', await spot(H));
  await inMoim(c21, g21); await H.evaluate(c => { openInvite(); setTimeout(() => goCircle(c, 'members'), 400); }, c21); await sleep(500); await H.waitForFunction(() => !!document.querySelector('#view [data-key="ci-mem"]')); await inCircle(H, c21); await sleep(400); await back(H); await onHub(H);
  check(!(await spot(H)).c && !(await spot(H)).ov, '창이 열려 있어도 같음', await spot(H));
  await inMoim(c21, g21); await H.evaluate(c => goCircle(c, 'meets'), c22); await inCircle(H, c22, 'meets'); await H.waitForFunction(c => history.state && history.state.c === c, {}, c22); await sleep(300); await back(H); await onHub(H);
  const s22 = await spot(H); check(!s22.c && !(s22.st && s22.st.c), '다른 그룹으로 가도 ‘뒤로’ 한 번에 내 모임, 앞 그룹의 자리도 남지 않음', s22);
  // 그룹에서 새 모임을 적다가 내 모임까지 나온 뒤 ‘다시 열기’로 만듦
  await cir(H, c21); await newIn(H); await named(H, '새 대국'); await clearT(H); await back(H); await hasToast(H, '저장하지 않고 닫았어요.'); await none(H); await back(H); await onHub(H);
  await tapToast(H, '저장하지 않고'); await H.waitForSelector(`${FORM} input[name="이름"]`); await sleep(400); await save(H); await opened(H, '새 대국'); await sleep(400);
  await back(H); await inCircle(H, c21, 'meets'); const mid = await spot(H); await back(H); await onHub(H);
  check(mid.c === c21 && !(await spot(H)).c, '내 모임에서 다시 연 폼으로 그룹의 모임을 만들면: ‘뒤로’는 그 그룹, 한 번 더 ‘뒤로’는 내 모임 (앱 밖으로 나가지 않음)', mid);
  // 만드는 동안 창을 닫고 그룹 없는 다른 모임에 들어가 있다가 알림의 ‘열기’
  const alone = await mkGroup(H, { kind: 'meetup', 시작일: '2027-03-06', 이름: '혼자 하는 모임' }); await H.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, alone);
  /** ‘뒤로’ 두 번: 그룹 → 내 모임. 마지막 자리에 그룹이나 모임이 남지 않음 */
  const backTwice = async c => { await back(H); await inCircle(H, c, 'meets'); const m = await spot(H); await back(H); await onHub(H); await H.waitForFunction(() => !S.circle); const e = await spot(H); return { ok: m.c === c && !!m.st && m.st.c === c && !(e.st && (e.st.c || e.st.g)), m, e }; };
  await cir(H, c21); await newIn(H); await named(H, '느린 대국'); await trap(H, 'hold'); await save(H); await H.waitForFunction(() => window.__sent === 1); await back(H); await none(H); await back(H); await onHub(H); await H.waitForFunction(() => !S.circle && !backDone);
  await tap(H, `#view .gcard[data-key="g-${alone}"] [data-action="open-group"]`); await opened(H, '혼자 하는 모임'); await clearT(H); await untrap(H); await hasToast(H, '느린 대국 모임을 만들었어요.');
  await tapToast(H, '느린 대국'); await opened(H, '느린 대국'); await sleep(300); let two = await backTwice(c21);
  check(two.ok, '다른 모임 안에서 알림의 ‘열기’로 그룹의 모임을 열어도: ‘뒤로’는 그 그룹, 한 번 더 ‘뒤로’는 내 모임', two);
  // 그룹에서 연 모임 → 그룹 없이 연 모임 → 다시 그룹의 모임: 그룹 자리가 겹치지 않음
  await inMoim(c21, g21); await H.evaluate(g => openGroup(g), alone); await H.evaluate((g, c) => openGroup(g, { circle: c }), g21, c21); two = await backTwice(c21);
  check(two.ok, '그 사이 다른 모임을 거쳐도 그룹 자리는 하나', two);

  await until(() => gone(`groups/${g27b}/joins/${yeon}`), '신청할 수 없던 비밀번호', 45000); check(pwKept, '신청할 수 없으면 적은 비밀번호를 30초가 지난 뒤 지움', Date.now() - pwAt);

  /* ══════════ 처음 가입하는 사람 ══════════ */
  const ctxN = await browser.createBrowserContext(), N = await open(ctxN, await link(g1), 'N'); await N.waitForSelector('#gate .gate-inv');
  check((await text(N, '#gate .gate-inv')).includes('등산 모임 그룹에 든 모임이에요. 로그인하면 이어서 알려 드려요.'), '로그인 전 티켓: 바로 들어간다고 하지 않음', await text(N, '#gate .gate-inv'));
  check(await N.evaluate(c => { const q = new URL(entryURL()).searchParams; return q.get('c') === c && q.get('cn') === '등산 모임'; }, c1), '다른 브라우저로 여는 주소에도 그룹 정보가 남음');
  await fits(N, '로그인 화면(그룹에 든 모임의 초대)'); await shots(N, 'gate-invite-circle'); await shotsAt(N, 'gate-invite-circle-sm', 360, 640); await shotsAt(N, 'gate-invite-circle-lg', 430, 932);
  await stubLogin(N, { as: 'nuri', name: 'Nuri', delay: 100 }); await tap(N, '#gate [data-action="login"]'); await N.waitForSelector('form[data-welcome] input[name="nick"]');
  check((await text(N, '.gate-join')) === '이어서 3월 산행 모임의 초대를 열게요' && await N.evaluate(() => !overlays.length), '이름 정하기: 함께하게 된다고 하지 않고, 그 위에 창이 뜨지 않음', await text(N, '.gate-join')); await sleep(1500); check(await N.evaluate(() => !overlays.length && !!pendingJoin()), '이름을 정하는 동안 기다림');
  await N.$eval('form[data-welcome] input[name="nick"]', e => { e.value = '누리'; }); await tap(N, 'form[data-welcome] [type="submit"]'); await top(N, '먼저 들어가야 해요'); await quietDenied(async () => { await press(N, '참가 신청 보내기'); await hasToast(N, SENT); });
  const nuri = await N.evaluate(() => myUid()); check((await doc(`circles/${c1}/requests/${nuri}`)).name === '누리', '이름을 정한 다음 창이 뜨고, 신청의 이름은 정한 이름');

  /* ══════════ 걸어 둔 모임이 있는 채로 탈퇴 ══════════ */
  const [c16, g16, g16b] = await mk('탈퇴할 그룹', '코드로 건 모임', '늦게 지워지는 모임'); await toHub(H); await askBy(T2, g16);
  await quietDenied(async () => { await go(T2, await link(g16b)); await top(T2, '이미 참가 신청을'); }); await closeSheets(T2); await ready(T2); await toHub(T2); await clearT(T2);
  const had16 = [Object.keys((await reqOf(toma, c16)).meets).sort().join() === [g16, g16b].sort().join(), !(await gone(`groups/${g16}/joins/${toma}`)), !(await gone(`groups/${g16b}/joins/${toma}`)), !(await gone(`circles/${c16}/requests/${toma}`))];
  // 하나는 처음에 거절됨 (비밀번호를 적은 지 30초가 안 된 것과 같음) → 마지막에 한 번 더
  await T2.evaluate(g => { const real = FB.F; window.beforeWipe = true; window.__no = 0; FB.F = { ...real, deleteDoc: ref => (ref.path.startsWith(`groups/${g}/joins/`) && !window.__no++ ? Promise.reject(Object.assign(new Error('x'), { code: 'permission-denied' })) : real.deleteDoc(ref)) }; }, g16b);
  await tap(T2, '[data-action="settings"]'); await sheetReady(T2, '.ov.open [data-act="delete-account"]'); await tap(T2, '.ov.open [data-act="delete-account"]'); await sheetReady(T2, '.ov.open [data-next]');
  await tap(T2, '.ov.open [data-next]'); await sheetReady(T2, '.ov.open input[name="v"]'); await T2.type('.ov.open input[name="v"]', '탈퇴'); await tap(T2, '.ov.open [data-go]');
  await T2.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  check(had16.every(Boolean) && await gone(`groups/${g16}/joins/${toma}`) && await gone(`groups/${g16b}/joins/${toma}`) && await gone(`circles/${c16}/requests/${toma}`) && await gone(`users/${toma}`) && await gone(`profiles/${toma}`), '탈퇴: 걸어 둔 모임에 적은 초대 코드와 참가 신청이 하나도 남지 않음 (처음에 거절된 것은 마지막에 한 번 더)', had16);
  check(!(await members(g1)).includes(toma) && !(await folks(c1)).includes(toma) && (await members(g1)).includes(hoya), '탈퇴: 그룹과 그룹에 든 모임에서도 나감');
  await ctxN.close(); for (const c of [ctxH, ctxT, ctxY, ctxA, ctxB]) await c.close();
}

/* ══════════════════ ⑧ 정리: 그룹 이름이 바뀜 · 주인 넘기고 나가기 · 내보내기 파일과 개인정보 안내 · 그룹 지우기와 남은 모임 ══════════════════
 * 소라(Sora, 그룹장이자 모임 주인) · 키위(Kiwi, 부그룹장이자 모임 관리자) · 나라(Nara, 그룹에 없는 모임 주인) */
async function tidies(h) {
  const { check, tap, sheetReady, onHub, toHub, closeSheets, hasToast, helpText, topText, text, shots, noSideScroll, mkGroup, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { raw, clearT, toasts, login, press, opened } = formKit(h);
  const [[S1, sora, ctxS], [K, kiwi, ctxK], [N, nara, ctxN]] = [await login('sora'), await login('kiwi'), await login('nara')];
  const has = async (p, t) => { await p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.includes(t); }, {}, t); await sleep(300); return topText(p); };
  const cid = await S1.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`, ppl = { [sora]: { name: 'Sora', photo: '' }, [kiwi]: { name: 'Kiwi', photo: '' }, [nara]: { name: 'Nara', photo: '' } };
  await patch(base, { memberUids: [sora, kiwi], admins: [kiwi] });
  const mk = async (p, 이름, x, more = {}) => {
    const id = await mkGroup(p, { kind: 'meetup', 이름, 시작일: '2031-03-06', ...more }); await p.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, id);
    await patch(`groups/${id}`, { ...x, people: Object.fromEntries(x.memberUids.map(u => [u, ppl[u]])), circle: cid, circleNo: 1, circleName: '등산 모임' }); return id;
  };
  const g1 = await mk(S1, '3월 산행', { memberUids: [sora] }), g2 = await mk(S1, '4월 산행', { memberUids: [sora, kiwi], admins: [kiwi] }), trip = await mkGroup(S1, { kind: 'meetup', 이름: '그룹 밖 모임', 시작일: '2031-05-01' });
  const g3 = await mk(N, '나라네 산행', { memberUids: [nara, sora, kiwi] }); // 소라와 키위는 보통 멤버
  await toHub(S1); await toHub(N); await S1.waitForFunction((a, b) => groupById(a) && groupById(b) && groupById(b).circle && !FB.tripDocs.some(d => d.pending), {}, g2, g3); await K.waitForFunction((a, b, c) => groupById(a) && groupById(b) && circleById(c), {}, g2, g3, cid);
  const nameIn = async g => (await doc(`groups/${g}`)).circleName, rename = async name => {
    await S1.evaluate(c => showCircle(c), cid); await inCircle(S1, cid); await clearT(S1); await tap(S1, '#set-btn'); await has(S1, '그룹 설정'); await tap(S1, '.ov.open [data-cs="info"]'); await has(S1, '그룹 이름과 메모');
    await S1.$eval('.ov.open input[name="name"]', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, name); await press(S1, '저장'); await hasToast(S1, '그룹 정보를 저장했어요.');
    await S1.waitForFunction(() => overlays.length === 1 && !backDone); await S1.goBack(); await S1.waitForFunction(() => !overlays.length);
  };

  /* ── 그룹 이름을 바꾸면 모임에 적힌 이름도 ── */
  await S1.evaluate(() => { const real = window.__f = FB.F; window.__w = []; FB.F = { ...real, updateDoc: (ref, ...a) => { window.__w.push(`${ref.path.split('/')[0]}|${Object.keys(a[0] || {}).join()}`); return real.updateDoc(ref, ...a); } }; });
  await rename('일요 등산'); await until(async () => await nameIn(g1) === '일요 등산' && await nameIn(g2) === '일요 등산', '모임에 적힌 이름');
  const w = await S1.evaluate(() => { FB.F = window.__f; return window.__w; }); await sleep(500);
  check(w[0] === 'circles|name' && w.slice(1).join() === 'groups|circleName,groups|circleName' && await nameIn(g3) === '등산 모임', '그룹 이름을 바꾸면: 그룹이 먼저, 그다음 내가 관리하는 모임마다 따로 circleName 하나만 (관리하지 않는 모임은 그대로)', w);
  // 모임을 연 관리자의 앱이 맞춤: 그룹 멤버여야 함
  await K.evaluate(g => openGroup(g), g3); await opened(K, '나라네 산행'); await sleep(900); check(await nameIn(g3) === '등산 모임', '보통 멤버가 열어도 모임 문서는 그대로');
  await toHub(K); await patch(base, { name: '토요 등산' }); await K.waitForFunction(c => circleById(c).name === '토요 등산', {}, cid); await sleep(700); check(await nameIn(g2) === '일요 등산', '모임을 열기 전에는 쓰지 않음');
  await K.evaluate(g => openGroup(g), g2); await opened(K, '4월 산행'); await until(async () => await nameIn(g2) === '토요 등산', '연 모임의 이름'); check((await toasts(K)).length === 0 && await nameIn(g1) === '일요 등산', '모임의 관리자가 열면 새 이름을 조용히 적음 (연 모임만)', await toasts(K)); await toHub(K);

  /* ── 내보내기 파일 · 개인정보 안내 ── */
  await S1.waitForFunction(c => circleById(c).name === '토요 등산', {}, cid);
  const ex = await S1.evaluate(async () => { const o = await buildExport(); return { by: Object.fromEntries(o.모임.map(g => [g.정보.이름, [g.정보.그룹 === undefined ? '없음' : g.정보.그룹, Object.keys(g.정보).filter(k => /^circle/.test(k)).join()]])), t: JSON.stringify(o) }; });
  check(JSON.stringify(ex.by['3월 산행']) === '["토요 등산",""]' && JSON.stringify(ex.by['나라네 산행']) === '["토요 등산",""]' && JSON.stringify(ex.by['그룹 밖 모임']) === '["없음",""]' && !ex.t.includes(cid), '내보내기 파일: 그룹에 든 모임은 그룹 이름 한 칸, 그룹 칸들과 그룹 id 는 없음', ex.by);
  await S1.evaluate(() => openPrivacy()); await has(S1, '개인정보와 데이터 안내'); let pv = ''; for (const k of ['pv-0', 'pv-1', 'pv-3']) pv += await helpText(S1, `.ov.open [data-help="${k}"]`); await closeSheets(S1);
  check(['모임이 그룹에 들어 있거나 넣는 중이면 그 그룹의 이름도 모임 정보에 저장해요.', '모임을 그룹에 넣겠다고 신청하면 모임의 이름과 종류, 날짜, 인원, 신청한 사람의 이름과 계정 id, 시각을 그 그룹에 저장해요. 수락하거나 거절하거나 그만두면 지워요.', '넣기 신청은 그룹장과 부그룹장, 그 모임의 주인과 관리자만 봐요. 그 모임에 들지 않은 그룹장과 부그룹장도 신청에 적힌 것은 볼 수 있지만 모임의 내용은 볼 수 없어요. 모임을 그룹에 넣으려는 주인과 관리자는 자기가 그 그룹의 멤버이면 모임 멤버 가운데 누가 아직 그룹에 없는지 봐요.', '내가 보낸 넣기 신청', '탈퇴하기 전에 나온 모임의 넣기 신청에 적힌 이름은 그 신청이 끝날 때까지 남을 수 있어요.', '보낸 참가 신청과 그 신청이 수락되면 들어갈 모임 목록, 초대를 받지 않는 사람도 여기에 있고 나만 읽어요.', '신청하는 동안 받은 초대 코드나 바꿔 적은 비밀번호는 그 모임에 두고, 나와 그 모임의 주인, 관리자만 읽어요. 신청이 끝나면 지워요. 비밀번호는 적은 지 30초가 지나야 지울 수 있어서, 그 전에 앱을 닫거나 탈퇴하면 남을 수 있어요.', '친구에게 보이기를 켠 모임(그룹에 든 모임은 친구만 공개로 둔 모임)의 카드(모임 이름, 날짜, 다음 일정, 인원, 그룹에 든 모임인지).', '그룹에 든 모임에는 그 그룹의 멤버만 들어올 수 있어요.', '그룹에 들었거나 넣는 중인 모임의 멤버는 그룹에 없어도 그룹 이름을 봐요.', '참가 신청에는 어느 모임 때문인지 적지 않아요.', '내가 속한 모든 모임의 내용과 모임이 든 그룹의 이름'].every(x => pv.includes(x)), '개인정보 안내에 그룹 안의 모임이 적힘');

  /* ── 그룹에서 연 모임: 주인을 넘기고 나가기 ── */
  await S1.evaluate(g => setJoinMode(g, 'approval'), g2); await until(() => raw(`users/${sora}/cards/${g2}`), '친구 카드');
  await S1.evaluate(() => { syncCards = async () => { }; }); // 카드 맞추기를 멈춤: 넘기는 묶음이 스스로 지우는지
  await S1.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(S1, cid, 'meets'); await tap(S1, `#view .gcard[data-key="g-${g2}"] [data-action="open-group"]`); await opened(S1, '4월 산행'); await clearT(S1);
  await S1.evaluate(() => openMembers()); await sheetReady(S1, '.ov.open [data-leave]'); await tap(S1, '.ov.open [data-leave]'); await has(S1, '새 주인 고르기'); await tap(S1, `.ov.open [data-m="${kiwi}"]`); await has(S1, 'Kiwi님에게 넘기고 나갈까요?'); await press(S1, '넘기고 나가기'); await hasToast(S1, 'Kiwi님에게 주인을 넘기고 나갔어요.');
  await inCircle(S1, cid, 'meets'); await S1.waitForFunction(() => !overlays.length && !backDone && history.state && history.state.c && !history.state.g); const f2 = await doc(`groups/${g2}`);
  check(f2.owner === kiwi && f2.memberUids.join() === kiwi && f2.circle === cid && !(await raw(`users/${sora}/cards/${g2}`)) && await S1.evaluate(g => !FR.mine || !FR.mine.has(g), g2), '주인을 넘기면 내 친구에게 보이던 카드가 같이 지워지고, 나가도 모임은 그룹에 남음', f2);
  check(await S1.evaluate(g => S.hub && !document.querySelector(`#view [data-key="g-${g}"]`) && !!document.querySelector('#view .gcard'), g2), '그룹에서 연 모임을 나가면 그 그룹의 [모임] 칸으로'); await S1.goBack(); await onHub(S1); await S1.waitForFunction(() => !S.circle); check(true, '그 뒤의 ‘뒤로’ 한 번에 내 모임');

  /* ── 그룹 지우기 ── */
  await S1.evaluate(c => showCircle(c), cid); await inCircle(S1, cid); await clearT(S1); await tap(S1, '#set-btn'); await has(S1, '그룹 설정'); await tap(S1, '.ov.open [data-cs="del"]'); const q = await has(S1, '토요 등산 그룹을 지울까요?');
  check(q.includes('멤버 2명의 목록에서 사라지고 되돌릴 수 없어요. 모임은 지워지지 않고 그룹 없는 모임이 돼요. 내가 못 보는 모임도 있을 수 있어요.'), '그룹 지우기 확인: 모임이 어떻게 되는지', q);
  await K.evaluate(g => openGroup(g), g3); await opened(K, '나라네 산행'); await clearT(K); // 관리하지 않는 모임을 열어 둠
  await press(S1, '그룹 지우기'); await hasToast(S1, '토요 등산 그룹을 지웠어요.'); await onHub(S1);
  await until(async () => (await doc(`groups/${g1}`)).circle === '', '내 모임의 그룹 칸'); await sleep(600); const f1 = await doc(`groups/${g1}`);
  check(f1.circleName === '' && f1.circleNo === 1 && f1.이름 === '3월 산행' && f1.memberUids.join() === sora && (await toasts(S1)).join() === '토요 등산 그룹을 지웠어요.' && (await doc(`groups/${g2}`)).circle === cid && (await doc(`groups/${g3}`)).circle === cid, '그룹을 지우면: 내가 관리하는 모임은 바로 그룹 없는 모임, 모임은 그대로 (알림은 지웠다는 것 하나)', [f1, await toasts(S1)]);
  await S1.evaluate(g => openGroup(g), g1); await opened(S1, '3월 산행'); await sleep(600); check(!(await S1.$('#view [data-key="h-circle"]')) && !(await toasts(S1)).some(x => x.includes('지워져서')), '스스로 지운 사람에게는 모임마다 알리지 않음', await toasts(S1));
  // 보통 멤버: 칸은 못 비움, 지워진 것을 확인하면 초대 창의 맞지 않는 줄만 거둠
  await K.waitForFunction(c => !circleById(c), {}, cid); await quietDenied(async () => { check(await K.evaluate((g, c) => circleOut(g, c).then(() => 'ok', e => e.code), g3, cid) === 'permission-denied', '지워진 그룹의 운영진이었어도 모임의 관리자가 아니면 칸을 못 비움'); });
  await K.evaluate(() => { CR.over.clear(); openInvite(); }); await sheetReady(K, '.ov.open [data-inv="friends"]'); await K.waitForFunction(() => !document.querySelector('.ov.open [data-key="inv-circle"]') && CR.over.size === 1);
  check((await text(K, '#view [data-key="h-circle"]')) === '등산 모임 그룹', '지워진 것을 확인하면 초대 창의 ‘그룹에 든 사람만’ 줄은 없고, 홈의 이름은 관리자가 비울 때까지 그대로', await text(K, '#view [data-key="h-circle"]')); await shots(K, 'invite-circle-over'); await closeSheets(K); await toHub(K); await clearT(K);
  // 새 주인(그룹 멤버였던 사람)과 그룹에 없던 주인: 모임을 열면 비우고 한 번 알림
  await K.evaluate(g => openGroup(g), g2); await opened(K, '4월 산행'); await hasToast(K, '토요 등산 그룹이 지워져서 4월 산행은 이제 그룹 없는 모임이에요.'); const k2 = await doc(`groups/${g2}`); check(k2.circle === '' && k2.circleName === '' && k2.circleNo === 1 && k2.memberUids.join() === kiwi, '지워진 그룹의 모임을 관리자가 열면 두 칸만 비우고 그렇게 알림', k2);
  await noSideScroll(K, '모임 홈(지워진 그룹 알림)'); await K.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await noSideScroll(K, '모임 홈(지워진 그룹 알림, 360)'); await K.screenshot({ path: h.join(h.SHOTS, 'circle-over-360x640-light.png') }); await K.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await clearT(K); await toHub(K); await K.evaluate(g => openGroup(g), g2); await opened(K, '4월 산행'); await sleep(700); check(!(await toasts(K)).length && !(await K.$('#view [data-key="h-circle"]')), '다시 열어도 알림은 한 번뿐', await toasts(K));
  await clearT(N); await N.evaluate(g => openGroup(g), g3); await opened(N, '나라네 산행'); await hasToast(N, '등산 모임 그룹이 지워져서 나라네 산행은 이제 그룹 없는 모임이에요.'); check((await doc(`groups/${g3}`)).circle === '' && await N.evaluate(() => !CR.list.length), '그룹에 든 적 없는 모임 주인의 앱도 비움');
  await K.waitForFunction(g => groupById(g).circle === '', {}, g3); check((await toasts(K)).length === 0, '다른 사람에게는 줄만 사라지고 알림은 없음', await toasts(K));
  // 살아 있는 남의 그룹이면 그대로 (물어보는 것은 실행에 한 번)
  const other = 'tdalive-'.repeat(3); await patch(`circles/${other}`, { name: '남의 그룹', memo: '', owner: kiwi, admins: [], memberUids: [kiwi], banned: [], at: new Date() }); await toHub(N); await clearT(N);
  await patch(`groups/${g3}`, { circle: other, circleName: '예전 이름' }); await N.waitForFunction((g, c) => groupById(g).circle === c, {}, g3, other);
  await quietDenied(async () => { await N.evaluate(() => { const real = window.__f = FB.F; window.__g = 0; FB.F = { ...real, getDocFromServer: ref => { if (ref.path.startsWith('circles/')) window.__g++; return real.getDocFromServer(ref); } }; }); for (let i = 0; i < 2; i++) { await N.evaluate(g => openGroup(g), g3); await opened(N, '나라네 산행'); await sleep(900); await toHub(N); } });
  const f3 = await doc(`groups/${g3}`); check(f3.circle === other && f3.circleName === '예전 이름' && !(await toasts(N)).length && await N.evaluate(() => { FB.F = window.__f; return window.__g; }) === 1, '내가 들지 않은 살아 있는 그룹이면 칸도 이름도 그대로, 서버에는 한 번만 물어봄', f3);
  for (const c of [ctxS, ctxK, ctxN]) await c.close();
}

/** 넣기(3단계) 묶음들이 같이 쓰는 것: 사람 · 모임 · 설정의 그룹 구역 · 넣기 창 */
function putKit(h) {
  const { tap, sheetReady, mkGroup, sleep, topText } = h, { patch, doc, until } = kit(h), { raw } = formKit(h);
  const names = {}; // uid → 화면 이름
  const people = uids => Object.fromEntries(uids.map(u => [u, { name: names[u] || u, photo: '' }]));
  /** p 의 모임 하나. members · admins 는 관리자 REST 로 */
  const moim = async (p, 이름, members = null, { more = {}, admins = [], kind = 'meetup' } = {}) => {
    const id = await mkGroup(p, { kind, 이름, 시작일: '2031-03-06', ...more }); await p.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, id); await sleep(200);
    if (members) { await patch(`groups/${id}`, { memberUids: members, admins, people: people(members) }); await p.waitForFunction((g, n) => groupById(g).memberUids.length === n && !FB.tripDocs.some(d => d.pending), {}, id, members.length); }
    return id;
  };
  const openSet = async (p, g) => { await p.evaluate(g => { if (S.hub || S.trip !== g) openGroup(g); openSettings(); }, g); await sheetReady(p, '.ov.open [data-act="members"]'); };
  /** 설정의 그룹 구역: 줄마다 글|설명|태그|꺼짐 (없으면 null) */
  const set = p => p.evaluate(() => { const g = document.querySelector('.ov.open [data-setc] .set-group'); return g && [...g.querySelectorAll('.set-row')].map(r => `${r.querySelector('.t').textContent}|${(r.querySelector('.d') || { textContent: '' }).textContent}|${r.tagName}${r.disabled ? '|꺼짐' : ''}`).join(); });
  /** 넣기 창의 지금 모습 */
  const win = p => p.evaluate(() => {
    const o = [...document.querySelectorAll('.ov.open')].find(x => x.querySelector('[data-putb]')); if (!o) return null;
    const b = o.querySelector('[data-putb]'), t = s => { const e = b.querySelector(s); return e ? e.textContent.trim() : ''; };
    return { title: o.querySelector('h3').textContent, head: t('.pj-head b'), sub: t('.pj-head small'), msg: t('.confirm-msg'), role: b.querySelector('.confirm-msg') ? b.querySelector('.confirm-msg').getAttribute('role') : null, lbl: t('.fr-lbl'), who: [...b.querySelectorAll('.mem-row .t')].map(e => `${e.firstChild.textContent}${e.querySelector('small') ? `(${e.querySelector('small').textContent})` : ''}`).join(),
      rows: [...b.querySelectorAll('.set-row')].map(r => `${r.querySelector('.t').textContent}${r.querySelector('.count, .count-dot') ? r.querySelector('.count, .count-dot').textContent : ''}${r.disabled ? '(꺼짐)' : ''}`).join(), names: t('[data-key="put-names"]'), link: t('[data-key="put-link"]'), err: t('[data-key="put-err"]'), tag: t('[data-key="put-tag"]'), wait: t('.wait-box'), slow: t('[data-key="put-slow"]'),
      foot: [...o.querySelectorAll('.sheet-f .btn')].map(b => b.textContent.trim() + (b.disabled ? '(꺼짐)' : '')).join(), focus: document.activeElement ? document.activeElement.textContent.trim() : '' };
  });
  const winHas = async (p, t) => { await p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].find(x => x.querySelector('[data-putb]')); return o && o.textContent.includes(t); }, {}, t); await sleep(300); return win(p); };
  const none = p => p.waitForFunction(() => !overlays.length && !backDone && !document.querySelector('.ov'));
  /** 설정에서 ‘그룹에 넣기’(또는 넣는 중 줄)를 눌러 넣기 창까지 */
  const start = async (p, g, wait = '그룹') => { await openSet(p, g); await tap(p, '.ov.open [data-act="put"]'); return winHas(p, wait); };
  const cir = async g => { const f = await raw(`groups/${g}`) || {}; return ['circle', 'circleNo', 'circleName', 'circleAsk'].map(k => (f[k] ? Object.values(f[k])[0] : '-')).join('|'); };
  /** 트랜잭션을 붙들거나(hold) 보내고 답을 잃음 · 센 수는 window.__tx */
  const hold = p => p.evaluate(() => { const real = window.__realF = window.__realF || FB.F, wait = new Promise(r => { window.__go = r; }); window.__tx = 0; FB.F = { ...real, runTransaction: async (...a) => { window.__tx++; await wait; return real.runTransaction(...a); } }; });
  const asks = (c, g) => raw(`circles/${c}/asks/${g}`);
  const hasAsk = (c, g) => until(() => asks(c, g), '넣기 신청');
  const say = async (p, t) => { await p.waitForFunction(t => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.includes(t); }, {}, t); await sleep(300); return topText(p); };
  return { names, people, moim, openSet, set, win, winHas, none, start, cir, hold, asks, hasAsk, say };
}

/* ══════════════════ ⑨ 있던 모임을 그룹에 넣기(3단계): 바로 넣기 · 다시 넣기 · 그룹 화면의 입구 · 준비 · 넣기 신청 · 그만두기 · 답을 기다리는 동안 ══════════════════
 * 가온(그룹장) · 비나(그룹의 보통 멤버, 모임 주인) · 다나(비나 모임의 관리자, 그룹 밖) · 루미(모임의 보통 멤버, 그룹 밖) · 파로(그룹이 없는 사람) */
async function puts(h) {
  const { check, tap, sheetReady, toHub, onHub, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { raw, drop, clearT, toasts, login, press, opened, untrap, chip, noKeys } = formKit(h);
  const { names, people, moim, openSet, set, win, winHas, none, start, cir, hold, asks, hasAsk, say } = putKit(h);
  const clean = t => !/[·•—–!]/.test(t);

  /* ══════════ 그룹이 없는 사람: 설정 · 새 모임 창 · 폼 · 저장이 예전 그대로 ══════════ */
  const [P, paro, ctxP] = await login('paro'); names[paro] = 'Paro';
  const solo = await moim(P, '파로 모임'); await openSet(P, solo);
  const p0 = await P.evaluate(() => ({ row: !!document.querySelector('.ov.open [data-act="put"], .ov.open [data-help="set-circle"]'), box: document.querySelector('.ov.open [data-setc]').innerHTML }));
  await closeSheets(P); await P.evaluate(() => openInvite()); await sheetReady(P, '.ov.open [data-inv="friends"]'); const pi = await P.$$eval('.ov.open .start-hint', e => e.length); await closeSheets(P);
  await toHub(P); await tap(P, '[data-action="new-group"]'); await sheetReady(P, '.ov.open .tpl'); const pn = await P.evaluate(() => ({ put: !!document.querySelector('.ov.open [data-put-pick]'), mk: !!document.querySelector('.ov.open [data-new-circle]') })); await closeSheets(P);
  check(!p0.row && p0.box === '' && !pi && !pn.put && pn.mk && noKeys(await raw(`groups/${solo}`)) && !(await P.$('#view [data-action="put-open"], #view [data-action="put-pick"]')), '그룹이 없는 사람: 설정에 그룹 구역이 없고 새 모임 창 · 초대 창 · 모임 문서가 예전 그대로', [p0, pi, pn]);
  await P.evaluate(g => openPutCircle(g), solo); await sleep(300); check(!(await P.evaluate(() => overlays.length)), '그룹이 없으면 넣기 창이 열리지 않음'); await ctxP.close();

  /* ══════════ 운영진 + 모두 그룹에 있음: 바로 넣기 ══════════ */
  const [[G, goeun, ctxG], [B, bina, ctxB], [D, dana, ctxD], [R, rumi, ctxR]] = [await login('goeun'), await login('bina'), await login('dana'), await login('rumi')];
  Object.assign(names, { [goeun]: 'Goeun', [bina]: 'Bina', [dana]: 'Dana', [rumi]: 'Rumi' });
  const cid = await G.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`;
  await patch(base, { memberUids: [goeun, bina] }); await B.waitForFunction(c => !!circleById(c), {}, cid); await G.waitForFunction(c => circleById(c).memberUids.length === 2, {}, cid);
  const g1 = await moim(G, '3월 산행', [goeun, bina]);
  await openSet(G, g1); check((await set(G)) === '그룹에 넣기||BUTTON', '모임 설정: 그룹에 없는 모임의 관리자에게 ‘그룹에 넣기’', await set(G));
  const sh = await helpText(G, '.ov.open [data-help="set-circle"]'); check(sh.includes('모임의 멤버가 모두 그룹에 있을 때 넣을 수 있어요.') && sh.includes('넣기 신청을 보내고 수락을 기다려요.') && clean(sh), '그 구역의 도움말', sh);
  await G.$eval('.ov.open [data-setc]', e => e.scrollIntoView({ block: 'center' })); await noSideScroll(G, '설정(그룹에 넣기)'); await shots(G, 'set-put'); await shotsAt(G, 'set-put', 360, 640);
  await G.evaluate(g => { FB.fresh.add(g); liveViews.forEach(f => f()); }, g1); check((await set(G)) === '그룹에 넣기|아직 서버에 올라가지 않았어요|BUTTON|꺼짐', '서버에 아직 안 올라간 모임: 줄이 꺼지고 까닭이 줄 안에', await set(G)); await shots(G, 'set-put-off'); await G.evaluate(g => { FB.fresh.delete(g); liveViews.forEach(f => f()); }, g1);
  await tap(G, '.ov.open [data-act="put"]'); let w = await winHas(G, '모두 그룹에 있어요');
  check(w.title === '그룹에 넣기' && w.head === '등산 모임' && w.sub === '3월 산행 모임을 이 그룹에 넣어요' && w.msg === '멤버 2명이 모두 그룹에 있어요.' && w.link === '넣으면 전에 보낸 초대 링크로는 그룹 사람만 들어올 수 있어요.' && !w.rows && !w.lbl && w.foot === '취소,그룹에 넣기', '그룹이 하나면 바로 넣기 창: 모두 있음 · 바로 넣기', w);
  const wh = await helpText(G); check(['지금 함께하는 사람과 모임의 내용은 그대로예요', '넣은 뒤에 복사한 링크를 받으면 참가 신청부터 할 수 있어요', '넣기 신청에는 모임의 이름과 종류, 날짜, 인원, 내 이름이 적혀요', '넣은 뒤에도 그룹에서 뺄 수 있어요'].every(x => wh.includes(x)) && clean(wh), '넣기 창의 도움말', wh);
  await noSideScroll(G, '넣기 창(바로)'); await shots(G, 'put-now'); await shotsAt(G, 'put-now', 360, 640);
  // 오프라인
  await G.evaluate(() => Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })); await clearT(G); await press(G, '그룹에 넣기'); await hasToast(G, '인터넷에 연결된 뒤에 할 수 있어요.'); w = await win(G); await G.evaluate(() => { delete navigator.onLine; });
  check(w.foot === '취소,그룹에 넣기' && !w.err && (await cir(g1)) === '-|-|-|-', '오프라인이면 알리고 창은 그대로', w); await clearT(G);
  // 답을 붙들어 둔 동안
  const was = await raw(`groups/${g1}`); await hold(G); await press(G, '그룹에 넣기'); await G.waitForFunction(() => window.__tx === 1); await sleep(300); w = await win(G);
  check(w.foot === '취소(꺼짐),넣는 중…(꺼짐)' && await G.evaluate(g => !groupById(g).circle && document.querySelector('.ov.open [data-put="in"]').getAttribute('aria-busy') === 'true' && !document.querySelector('#view [data-key="h-circle"]') && CR.doing.has(`put:${g}`), g1), '답을 기다리는 동안: 두 버튼이 꺼지고 목록과 화면은 아직 그대로', w); await shots(G, 'put-busy');
  await sleep(8200 - 1500); w = await winHas(G, '연결이 느려요'); check(w.slow === '연결이 느려요. 창을 닫아도 이어서 해요.', '8초가 넘으면 느리다고 알림', w); await shots(G, 'put-slow'); await clearT(G);
  await untrap(G); w = await winHas(G, '등산 모임 그룹에 넣었어요'); const f1 = await raw(`groups/${g1}`);
  check(f1.circle.stringValue === cid && f1.circleNo.integerValue === '1' && f1.circleName.stringValue === '등산 모임' && f1.circleAsk.stringValue === '' && !(await asks(cid, g1)) && Object.keys(was).every(x => /^circle/.test(x) || JSON.stringify(f1[x]) === JSON.stringify(was[x])) && Object.keys(f1).length === Object.keys(was).length + 4, '서버: 네 칸만 쓰고(circleNo 정수 1 · circleAsk 빈 글자) 나머지는 그대로, 넣기 신청은 없음', Object.keys(f1));
  check(w.title === '그룹에 넣기' && w.sub === '3월 산행 모임이 들어 있어요' && w.msg === '등산 모임 그룹에 넣었어요. 전에 보낸 초대 링크로는 이제 그룹 사람만 들어올 수 있어요. 아직 이 모임의 멤버에게만 보여요. 모임 설정의 공개 범위에서 바꿀 수 있어요.' && w.role === 'status' && !w.link && !w.rows && w.foot === '새 링크 복사,확인' && w.focus === '확인' && !(await toasts(G)).length, '같은 창이 끝 모습으로: 달라진 것 한 줄 · 새 링크 복사 · 초점은 ‘확인’ · 알림은 없음', [w, await toasts(G)]);
  await noSideScroll(G, '넣기 창(끝)'); await shots(G, 'put-done'); await shotsAt(G, 'put-done', 360, 640);
  await G.evaluate(() => { navigator.clipboard.writeText = async t => { window.__copied = t; }; }); await press(G, '새 링크 복사'); await hasToast(G, '초대 링크를 복사했어요.');
  const u = new URL(await G.evaluate(() => window.__copied)); check(u.searchParams.get('c') === cid && u.searchParams.get('cn') === '등산 모임' && u.searchParams.get('join').includes(was.inviteCode.stringValue) && !!(await win(G)), '새 링크에 그룹(c · cn)이 붙고 초대 코드는 그대로, 창은 열어 둠', String(u));
  await press(G, '확인'); await none(G); check((await text(G, '#view [data-key="h-circle"]')) === '등산 모임 그룹', '넣은 뒤 모임 홈에 그룹 이름'); await openSet(G, g1); check((await set(G)) === '등산 모임||BUTTON,그룹에서 빼기||BUTTON', '설정은 그룹에 든 모임의 모습으로', await set(G)); await closeSheets(G);
  await toHub(G); await G.waitForSelector(`#view [data-key="g-${g1}"] [data-gc-ci]`); check((await text(G, `#view [data-key="g-${g1}"] [data-gc-ci]`)).includes('등산 모임'), '내 모임 카드에 그룹 이름');

  /* ══════════ 뺐다가 다시 넣기 ══════════ */
  const outOf = async g => { await openSet(G, g); await tap(G, '.ov.open [data-act="uncircle"]'); const q = await say(G, '그룹에서 뺄까요?'); await press(G, '그룹에서 빼기'); await hasToast(G, '등산 모임 그룹에서 뺐어요.'); await until(async () => (await doc(`groups/${g}`)).circle === '', '빼기'); await closeSheets(G); await clearT(G); return q; };
  const q1 = await outOf(g1); check(!q1.includes('다시 넣을 수 없어요') && (await cir(g1)) === '|1||', '빼기 확인 창에 ‘다시 넣을 수 없어요’가 없음 · 빼도 번호는 남음', [q1, await cir(g1)]);
  await start(G, g1); await press(G, '그룹에 넣기'); await winHas(G, '넣었어요'); const f2 = await raw(`groups/${g1}`); check(f2.circle.stringValue === cid && f2.circleNo.integerValue === '2' && f2.circleAsk.stringValue === '', '다시 넣으면 번호 2', await cir(g1)); await closeSheets(G);
  await outOf(g1); // 멤버가 저장 형식을 소수로 바꿔 둔 모임
  await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/groups/${g1}?updateMask.fieldPaths=circleNo`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { circleNo: { doubleValue: 2 } } }) });
  await until(async () => 'doubleValue' in (await raw(`groups/${g1}`)).circleNo, '소수로 저장된 번호');
  // 창을 닫아도 이어서: 끝나면 알림
  await start(G, g1); await hold(G); await press(G, '그룹에 넣기'); await G.waitForFunction(() => window.__tx === 1); await closeSheets(G); await clearT(G); await untrap(G); await hasToast(G, '3월 산행 모임이 등산 모임 그룹에 들어갔어요. 전에 보낸 초대 링크로는 이제 그룹 사람만 들어올 수 있어요.');
  check((await raw(`groups/${g1}`)).circleNo.integerValue === '3' && await G.$eval('#toasts .toast button', b => b.textContent) === '링크 복사' && !(await win(G)), '저장 형식이 소수여도 다음 번호를 정수로 · 창을 닫았으면 알림과 ‘링크 복사’', [await cir(g1), await toasts(G)]);
  await shotsAt(G, 'toast-put-in', 360, 640); await G.evaluate(() => { window.__copied = ''; }); await G.evaluate(() => { const b = document.querySelector('#toasts .toast button'); if (b) b.click(); }); await clearT(G);

  /* ══════════ 그룹 화면의 입구 ══════════ */
  const cid2 = await G.evaluate(() => createCircle('회사 점심')); await toHub(G); await tap(G, chip(cid2)); await inCircle(G, cid2, 'meets');
  const past = await moim(G, '지난 봄 나들이', [goeun, rumi], { kind: 'trip', more: { 시작일: '2024-05-01', 종료일: '2024-05-01', 멤버: '' } }), ev = await moim(G, '날짜 없는 송년회', [goeun, bina], { kind: 'event', more: { 시작일: '' } }), notMine = await moim(B, '비나의 모임', [bina, goeun]), going = await moim(G, '넣는 중인 모임', [goeun, bina]);
  await patch(`groups/${going}`, { circleAsk: cid, circleName: '등산 모임' }); await G.waitForFunction((a, b, c) => groupById(a) && groupById(a).circleAsk && groupById(b) && S.pending === 0, {}, going, notMine); await toHub(G); await tap(G, chip(cid2)); await inCircle(G, cid2, 'meets');
  const em = await G.$$eval('#view .hub-empty .btn', b => b.map(x => x.textContent).join()); const mh = await helpText(G, '#view [data-help="circle-meets"]');
  check(em === '새 모임,있던 모임 넣기' && mh.includes('있던 모임도 넣을 수 있어요. 새 모임을 누르면 맨 아래에 있어요.') && clean(mh), '빈 [모임] 칸: ‘새 모임’ 다음에 ‘있던 모임 넣기’ · 도움말 한 줄', [em, mh]); await noSideScroll(G, '빈 [모임] 칸(넣기)'); await shots(G, 'circle-meets-empty-put'); await shotsAt(G, 'circle-meets-empty-put', 360, 640);
  await tap(G, '#fab'); await sheetReady(G, '.ov.open [data-put-pick]'); check((await text(G, '.ov.open [data-put-pick]')) === '있던 모임 넣기이미 있는 모임을 이 그룹에 넣어요' && !(await G.$('.ov.open [data-new-circle]')), '추가 버튼은 그대로 새 모임 창, 그 맨 아래에 ‘있던 모임 넣기’'); await G.$eval('.ov.open [data-put-pick]', e => e.scrollIntoView({ block: 'end' })); await noSideScroll(G, '새 모임 창(넣기 줄)'); await shots(G, 'picker-circle-put'); await shotsAt(G, 'picker-circle-put', 360, 640);
  await tap(G, '.ov.open [data-put-pick]'); await sheetReady(G, '.ov.open [data-pp]'); await sleep(300);
  const pp = () => G.evaluate(() => { const o = document.querySelector('.ov.open'); return { lbl: (o.querySelector('.fr-lbl') || { textContent: '' }).textContent, rows: [...o.querySelectorAll('[data-pp]')].map(b => [b.querySelector('.t').textContent, ...[...b.querySelectorAll('.d')].map(s => s.textContent)].join('|')), none: (o.querySelector('.cm-empty') || { textContent: '' }).textContent }; });
  let l = await pp(); check(l.lbl === '넣을 수 있는 모임 2개' && l.rows.length === 2 && l.rows[0] === '날짜 없는 송년회|행사, 날짜 미정|아직 그룹에 없는 사람 1명' && /^지난 봄 나들이\|여행, 2024년 5월 1일 \(수\)\|아직 그룹에 없는 사람 1명$/.test(l.rows[1]), '있던 모임 넣기: 관리하지 않는 · 이미 그룹에 든 · 넣는 중인 모임은 없고, 지난 모임도 있음', l);
  const ph = await helpText(G); check(ph.includes('내가 주인이나 관리자인 모임만 보여요.') && ph.includes('다른 그룹에 든 모임은 먼저 그 그룹에서 빼야 해요.') && clean(ph), '고르기 창의 도움말', ph); await noSideScroll(G, '있던 모임 넣기'); await shots(G, 'put-meets'); await shotsAt(G, 'put-meets', 360, 640);
  for (const g of [past, ev]) await patch(`groups/${g}`, { circleAsk: cid, circleName: '등산 모임' }); await G.waitForFunction(() => !!document.querySelector('.ov.open .cm-empty')); l = await pp(); check(l.none === '넣을 수 있는 모임이 없어요.' && !l.rows.length, '보는 동안 마지막 하나가 사라지면 그렇게 적음', l);
  await hasAsk(cid, ev); await G.waitForFunction(() => !CR.doing.size); for (const g of [past, ev]) await patch(`groups/${g}`, { circleAsk: '', circleName: '' }); await drop(`${base}/asks/${ev}`); await G.waitForSelector(`.ov.open [data-pp="${ev}"]`); await tap(G, `.ov.open [data-pp="${ev}"]`); w = await winHas(G, '아직 그룹에 없는 사람'); check(w.head === '회사 점심' && w.sub === '날짜 없는 송년회 모임을 이 그룹에 넣어요' && w.who === 'Bina' && w.foot === '취소,넣기 준비', '고르면 그 그룹의 넣기 창', w); await press(G, '취소'); await none(G); check(await G.evaluate(c => S.hub && S.circle === c, cid2), '취소하면 시작한 그룹 화면 그대로');
  // 그룹이 둘: 설정에서는 먼저 고름
  await openSet(G, ev); await tap(G, '.ov.open [data-act="put"]'); await say(G, '어느 그룹에 넣을까요?'); const cs = await G.$$eval('.ov.open [data-m]', b => b.map(x => `${x.querySelector('.t').textContent}|${x.querySelector('.d').textContent}`).join());
  check(cs === '등산 모임|모두 그룹에 있어요,회사 점심|아직 그룹에 없는 사람 1명', '그룹이 둘이면 고르기: 모두 있는지 줄마다', cs); await noSideScroll(G, '어느 그룹에 넣을까요'); await shots(G, 'put-circles'); await shotsAt(G, 'put-circles', 360, 640); await tap(G, `.ov.open [data-m="${cid}"]`); w = await winHas(G, '모두 그룹에 있어요'); check(w.head === '등산 모임' && w.foot === '취소,그룹에 넣기', '고른 그룹의 넣기 창', w); await closeSheets(G);

  /* ══════════ 그새 바뀜 ══════════ */
  const stale = async fn => { await G.evaluate(() => { FB.tripsOff(); FB.tripsOff = null; }); await fn(); await clearT(G); await press(G, '그룹에 넣기'); };
  const back = () => G.evaluate(() => fbStart());
  await start(G, going, '지금 넣을 수 있어요'); await stale(() => patch(`groups/${going}`, { memberUids: [goeun, bina, rumi], people: people([goeun, bina, rumi]) })); w = await winHas(G, '모임 멤버가 바뀌어서'); check(w.err === '모임 멤버가 바뀌어서 지금은 넣을 수 없어요.' && w.foot.startsWith('취소,그룹에 넣기') && (await cir(going)) === `-|-|등산 모임|${cid}`, '그새 그룹 밖 사람이 들어왔으면 까닭을 창 안에, 서버는 그대로', w); await shots(G, 'put-no'); await back(); w = await winHas(G, '아직 그룹에 없는 사람 1명'); check(w.who.startsWith('Rumi') && w.foot === '확인' && !w.err, '목록이 오면 없는 사람이 보이고, 넣지 못한 까닭은 거둠', w); await closeSheets(G);
  await openSet(G, ev); await tap(G, '.ov.open [data-act="put"]'); await say(G, '어느 그룹에 넣을까요?'); await tap(G, `.ov.open [data-m="${cid}"]`); await winHas(G, '모두 그룹에 있어요'); await stale(() => patch(`groups/${ev}`, { circleAsk: cid2, circleName: '회사 점심' })); await hasToast(G, '이미 회사 점심 그룹에 넣는 중이에요.'); await none(G); check((await cir(ev)) === `-|-|회사 점심|${cid2}`, '그새 다른 그룹으로 준비했으면 창을 닫고 알림', await cir(ev)); await back(); await G.waitForFunction(g => groupById(g).circleAsk, {}, ev);
  await patch(`groups/${ev}`, { circleAsk: '', circleName: '' }); await G.waitForFunction(g => !groupById(g).circleAsk, {}, ev); await openSet(G, ev); await tap(G, '.ov.open [data-act="put"]'); await say(G, '어느 그룹에 넣을까요?'); await tap(G, `.ov.open [data-m="${cid}"]`); await winHas(G, '모두 그룹에 있어요'); await clearT(G); await patch(`groups/${ev}`, { circle: cid, circleNo: 1, circleName: '등산 모임' }); await hasToast(G, '이미 등산 모임 그룹에 들어 있어요.'); await none(G); check(true, '창을 보는 사이에 다른 사람이 넣었으면 창을 닫고 알림');

  /* ══════════ 그만두는 동안 아래 버튼도 꺼짐 (운영진: 바로 넣을 수 있는 준비 중 모임) ══════════ */
  const halt = await moim(G, '그만둘 모임', [goeun, bina]); await patch(`groups/${halt}`, { circleAsk: cid, circleName: '등산 모임' }); await hasAsk(cid, halt); await G.waitForFunction(g => CR.putSt.get(g) === 'on' && !CR.doing.size, {}, halt); w = await start(G, halt, '지금 넣을 수 있어요'); check(w.foot === '취소,그룹에 넣기' && w.rows === '넣기 그만두기', '준비가 끝난 모임의 창', w);
  await hold(G); await press(G, '넣기 그만두기'); await say(G, '그만둘까요?'); await G.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); await G.waitForFunction(() => window.__tx === 1); await sleep(400); w = await win(G); check(w.foot === '취소,그룹에 넣기(꺼짐)' && w.rows === '넣기 그만두기(꺼짐)', '그만두기의 답을 기다리는 동안 ‘그룹에 넣기’도 누를 수 없음', w);
  await clearT(G); await untrap(G); await hasToast(G, '넣기를 그만뒀어요.'); await none(G); check((await cir(halt)) === '-|-||' && !(await asks(cid, halt)), '그만두면 두 칸과 신청이 비고 창이 닫힘', await cir(halt)); await clearT(G);

  /* ══════════ 없는 사람이 있음: 준비 (비나 = 그룹의 보통 멤버) ══════════ */
  const camp = await moim(B, '여름 캠프', [bina, goeun, dana, rumi], { kind: 'trip', admins: [dana], more: { 멤버: 'Bina, 철수, 영희', 지역: '국내', 종료일: '2031-03-07' } });
  for (const p of [G, D, R]) await p.waitForFunction(g => !!groupById(g), {}, camp);
  w = await start(B, camp); check(w.lbl === '아직 그룹에 없는 사람 2명' && w.who === 'Dana,Rumi' && w.msg === '이 사람들이 모두 그룹에 들어와야 넣을 수 있어요. 준비를 시작하면 그 사람들의 홈에 참가 신청 안내가 떠요.' && w.names === '이름만 적어 둔 2명은 계정이 없어서 그룹에 있는지 알 수 없어요.' && !w.link && !w.rows && w.foot === '취소,넣기 준비' && w.sub === '여름 캠프 여행을 이 그룹에 넣어요', '없는 사람의 이름 · 이름만 적힌 사람 한 줄 · ‘넣기 준비’', w); await noSideScroll(B, '넣기 창(준비 전)'); await shots(B, 'put-prep'); await shotsAt(B, 'put-prep', 360, 640);
  await hold(B); await press(B, '넣기 준비'); await B.waitForFunction(() => window.__tx === 1); await sleep(200); w = await win(B); check(w.foot === '취소(꺼짐),준비하는 중…(꺼짐)' && await B.evaluate(g => !groupById(g).circleAsk, camp) && (await cir(camp)) === '-|-|-|-', '준비의 답을 기다리는 동안도 화면이 먼저 바뀌지 않음', w); await clearT(B); await untrap(B); w = await winHas(B, '저절로 가요');
  check((await cir(camp)) === `-|-|등산 모임|${cid}` && !(await asks(cid, camp)) && w.msg === '이 사람들이 모두 그룹에 들어온 뒤 앱을 열면 넣기 신청이 저절로 가요.' && w.who === 'Dana,Rumi' && w.rows === '신청 링크 보내기,넣기 그만두기' && w.foot === '확인' && w.focus === '확인' && await B.$eval('.ov.open [data-key="put-said"]', e => e.textContent === '준비를 시작했어요.' && e.getAttribute('role') === 'status') && !(await toasts(B)).length, '준비: 서버에는 circleAsk · circleName 둘뿐이고 넣기 신청은 없음, 창은 준비 중 모습으로', [w, await cir(camp)]);
  const bh = await helpText(B); check(bh.includes('누가 신청했는지는 그룹장과 부그룹장만 볼 수 있어요.') && clean(bh), '운영진이 아닌 관리자의 도움말에 한 줄 더', bh); await noSideScroll(B, '넣기 창(준비 중)'); await shots(B, 'put-wait-missing'); await shotsAt(B, 'put-wait-missing', 360, 640);
  await tap(B, '.ov.open [data-put="link"]'); check((await say(B, '신청 링크')).includes('초대하기') && await B.evaluate(() => overlays.length === 2 && document.querySelectorAll('.ov.open .inv-link')[0].textContent.includes('circle=')), '신청 링크 보내기 → 그룹의 신청 링크 창', await topText(B)); await B.evaluate(() => closeOverlay()); await B.waitForFunction(() => overlays.length === 1 && !backDone); await closeSheets(B);
  // 준비 중인 모임의 다른 화면
  await openSet(B, camp); check((await set(B)) === '등산 모임 그룹에 넣는 중|아직 그룹에 없는 사람 2명|BUTTON', '설정의 준비 줄(관리자)', await set(B)); const bs = await helpText(B, '.ov.open [data-help="set-circle"]'); check(bs.includes('넣기 전까지는 달라지는 것이 없어요. 초대 링크도 그대로 쓸 수 있어요.') && bs.includes('넣기를 그만두려면 이 줄을 눌러요.') && clean(bs), '준비 중인 구역의 도움말', bs); await B.$eval('.ov.open [data-setc]', e => e.scrollIntoView({ block: 'center' })); await noSideScroll(B, '설정(넣는 중)'); await shots(B, 'set-putting'); await shotsAt(B, 'set-putting', 360, 640); await closeSheets(B);
  await B.evaluate(() => openInvite()); await sheetReady(B, '.ov.open [data-inv="friends"]'); const iv = await B.evaluate(() => { const o = document.querySelector('.ov.open'), v = new URL(inviteURL(curTrip())); return { t: (o.querySelector('[data-key="inv-put"]') || { textContent: '' }).textContent, c: !!o.querySelector('[data-key="inv-circle"]'), url: v.searchParams.get('c') }; }); check(iv.t === '등산 모임 그룹에 넣는 중이에요. 새로 들어온 사람도 그룹에 들어가야 해요.' && !iv.c && iv.url === null, '초대 창: 넣는 중이라는 한 줄, 링크는 아직 예전 모양', iv); await noSideScroll(B, '초대 창(넣는 중)'); await shots(B, 'invite-putting'); await closeSheets(B); check(!(await B.$('#view [data-key="h-circle"]')), '모임 홈에는 그룹 줄이 없음');
  await toHub(B); check(!(await B.$(`#view [data-key="g-${camp}"] [data-gc-ci]`)), '내 모임 카드에도 표시하지 않음'); await tap(B, chip(cid)); await inCircle(B, cid, 'meets'); const cl = () => B.$eval(`#view [data-key="cp-mine-${camp}"]`, e => [e.querySelector('.t').textContent, e.querySelector('.d').textContent, e.querySelector('button').getAttribute('aria-label')].join('|')); check((await cl()) === '여름 캠프 여행을 넣는 중|아직 그룹에 없는 사람 2명|여름 캠프 여행 넣기 보기', '그룹 [모임] 칸의 ‘넣는 중’ 줄 (관리자에게)', await cl()); await noSideScroll(B, '[모임] 칸(넣는 중)'); await shots(B, 'circle-putting-line'); await shotsAt(B, 'circle-putting-line', 360, 640);
  await tap(B, `#view [data-key="cp-mine-${camp}"] button`); w = await winHas(B, '저절로 가요'); check(w.sub.startsWith('여름 캠프'), '‘보기’ → 넣기 창'); await closeSheets(B); await toHub(G); await tap(G, chip(cid)); await inCircle(G, cid, 'meets'); check(!(await G.$(`#view [data-key="cp-mine-${camp}"]`)) && !!(await G.$(`#view [data-key="cp-mine-${going}"]`)), '그 모임의 보통 멤버에게는 그룹장이어도 줄이 없고, 자기가 관리하는 모임의 줄은 있음');
  // 그룹 밖 관리자 · 보통 멤버
  await openSet(D, camp); check((await set(D)) === '등산 모임 그룹에 넣는 중|나도 그룹에 들어가야 해요|BUTTON', '설정(그룹 밖 관리자)', await set(D)); await tap(D, '.ov.open [data-act="put"]'); w = await winHas(D, '참가 신청이 필요해요'); check(w.head === '등산 모임' && w.msg === '이 그룹에 들어 있지 않아서 누가 더 들어와야 하는지 볼 수 없어요. 나도 참가 신청이 필요해요.' && !w.who && !w.names && w.rows === '넣기 그만두기' && w.foot === '취소,참가 신청', '그룹 밖 관리자: 목록 대신 한 줄 · 참가 신청', w); await noSideScroll(D, '넣기 창(그룹 밖)'); await shots(D, 'put-wait-out'); await shotsAt(D, 'put-wait-out', 360, 640);
  await quietDenied(async () => { await press(D, '참가 신청'); const t = await say(D, '참가 신청 보내기'); check(t.includes('등산 모임') && !t.includes('링크에'), '참가 신청 창으로 이음', t); await closeSheets(D); });
  // 참가 신청을 보낸 관리자: 설정의 줄과 넣기 창이 ‘보냈다’로 바뀌고, 그 창에서 신청을 볼 수 있음
  await quietDenied(async () => { await start(D, camp, '참가 신청이 필요해요'); await press(D, '참가 신청'); await say(D, '참가 신청 보내기'); await press(D, '참가 신청 보내기'); await until(() => raw(`${base}/requests/${dana}`), '다나의 참가 신청'); await hasToast(D, '참가 신청을 보냈어요.'); await none(D); });
  await openSet(D, camp); check((await set(D)) === '등산 모임 그룹에 넣는 중|참가 신청을 보냈어요|BUTTON', '신청한 관리자의 설정: 보냈다고 적음', await set(D)); await tap(D, '.ov.open [data-act="put"]'); w = await winHas(D, '이 그룹에 들어 있지 않아서'); check(w.msg === '이 그룹에 들어 있지 않아서 누가 더 들어와야 하는지 볼 수 없어요. 참가 신청을 보냈어요. 수락을 기다리고 있어요.' && w.foot === '취소,참가 신청 보기' && w.rows === '넣기 그만두기', '신청한 관리자의 넣기 창', w); await noSideScroll(D, '넣기 창(그룹 밖, 신청함)'); await shots(D, 'put-wait-out-sent'); await shotsAt(D, 'put-wait-out-sent', 360, 640);
  await press(D, '참가 신청 보기'); const dw = await say(D, '수락을 기다리는 중'); check(dw.includes('신청 취소'), '‘참가 신청 보기’ → 기다리는 창', dw); await closeSheets(D);
  await start(D, camp, '수락을 기다리고 있어요'); await drop(`${base}/requests/${dana}`); await clearT(D); await quietDenied(async () => { await D.evaluate(() => { CR.reqsAt = 1; crBack(); }); await hasToast(D, '등산 모임 그룹의 참가 신청이 수락되지 않았어요.'); }); w = await winHas(D, '나도 참가 신청이 필요해요'); check(w.foot === '취소,참가 신청', '넣기 창을 보는 사이에 신청이 거절되면 그 창도 처음 모습으로', w); await closeSheets(D); await clearT(D);
  await openSet(R, camp); check((await set(R)) === '등산 모임 그룹에 넣는 중|참가 신청이 필요해요|BUTTON', '설정(그룹 밖 보통 멤버)', await set(R)); const rs = await helpText(R, '.ov.open [data-help="set-circle"]'); check(!rs.includes('그만두려면'), '보통 멤버의 도움말에는 그만두기가 없음', rs); await R.$eval('.ov.open [data-setc]', e => e.scrollIntoView({ block: 'center' })); await shots(R, 'set-putting-member');
  await quietDenied(async () => { await tap(R, '.ov.open [data-act="put-join"]'); await say(R, '참가 신청 보내기'); await press(R, '참가 신청 보내기'); await until(() => raw(`${base}/requests/${rumi}`), '루미의 참가 신청'); }); await closeSheets(R); await openSet(R, camp); check((await set(R)) === '등산 모임 그룹에 넣는 중|참가 신청을 보냈어요|BUTTON', '신청하면 그 줄이 바뀜', await set(R)); await closeSheets(R);
  await openSet(G, camp); check((await set(G)) === '등산 모임 그룹에 넣는 중||DIV', '설정(보통 멤버이고 그룹에는 있음): 누르지 않는 줄', await set(G)); await closeSheets(G);
  // 화면을 속여 열어도: 보통 멤버에게는 창이 없음
  await clearT(R); await R.evaluate(g => openPutCircle(g), camp); await hasToast(R, '그사이 바뀌었어요. 다시 확인해 주세요.'); check(!(await R.evaluate(() => overlays.length)), '모임을 관리하지 않으면 넣기 창이 열리지 않음');

  /* ══════════ 운영진의 준비 중 창 · 자리 ══════════ */
  await patch(base, { banned: ['pt-ban'] }); names['pt-ban'] = '막힌 사람'; names['pt-old'] = '초대한 사람'; await G.evaluate((c, u) => { const v = loadLS('cinv', {}) || {}; saveLS('cinv', { ...v, [c]: { ...(v[c] || {}), [u]: Date.now() } }); }, cid, 'pt-old');
  const pic = await moim(G, '사진 모임', [goeun, bina, rumi, 'pt-ban', 'pt-old']); w = await (async () => { await openSet(G, pic); await tap(G, '.ov.open [data-act="put"]'); await say(G, '어느 그룹에 넣을까요?'); await tap(G, `.ov.open [data-m="${cid}"]`); return winHas(G, '넣기 준비'); })();
  check(w.who === 'Rumi,막힌 사람(다시 못 들어오게 한 사람이에요),초대한 사람', '운영진에게는 다시 못 들어오게 한 사람을 표시', w); await press(G, '넣기 준비'); await winHas(G, '들어오면 넣을 수 있어요'); await G.waitForFunction(() => !!document.querySelector('.ov.open [data-put="asks"]')); w = await win(G);
  check(w.msg === '이 사람들이 모두 그룹에 들어오면 넣을 수 있어요.' && w.who === 'Rumi(참가 신청을 보냈어요),막힌 사람(다시 못 들어오게 한 사람이에요),초대한 사람(초대를 보냈어요)' && w.rows === '그룹 초대 보내기,참가 신청 보기1,넣기 그만두기' && w.foot === '확인', '운영진의 준비 중 창: 신청함 · 초대함 표시, 초대와 참가 신청으로 가는 줄', w); await noSideScroll(G, '넣기 창(준비 중, 운영진)'); await shots(G, 'put-wait-run'); await shotsAt(G, 'put-wait-run', 360, 640);
  const dot = await G.$eval('.ov.open [data-put="asks"]', b => { const n = b.querySelector('.count-dot'); return n && [n.getAttribute('aria-label'), n.textContent, getComputedStyle(n).backgroundColor !== 'rgba(0, 0, 0, 0)'].join('|'); }); check(dot === '참가 신청 1개|1|true', '참가 신청 보기의 수: 다른 곳과 같은 배지이고 무엇의 수인지 이름이 있음', dot);
  await tap(G, '.ov.open [data-put="invite"]'); await say(G, '사진 모임 멤버'); check(await G.evaluate(() => overlays.length === 2), '그룹 초대 보내기 → 이 모임 멤버가 맨 위인 사람 고르기'); await G.evaluate(() => closeOverlay()); await G.waitForFunction(() => overlays.length === 1 && !backDone); await sleep(350);
  await patch(base, { memberUids: [goeun, bina, ...Array.from({ length: 46 }, (x, i) => `pt-m${i}`)] }); w = await winHas(G, '50명까지'); check(w.msg === '그룹은 50명까지예요. 지금 48명이라 이 사람들이 모두 들어올 수 없어요.' && w.role === 'alert' && w.rows === '넣기 그만두기' && w.foot === '확인', '준비한 뒤에 그룹이 차면 까닭을 적음', w); await shots(G, 'put-wait-full'); await closeSheets(G);
  const full = await moim(G, '꽉 찬 모임', [goeun, 'pt-a', 'pt-b', 'pt-c']); await openSet(G, full); await tap(G, '.ov.open [data-act="put"]'); await say(G, '어느 그룹에 넣을까요?'); await tap(G, `.ov.open [data-m="${cid}"]`); w = await winHas(G, '50명까지'); check(w.msg === '그룹은 50명까지예요. 지금 48명이라 이 모임의 멤버가 모두 들어올 수 없어요.' && w.foot === '확인', '시작하기 전에 자리가 모자라면 막음', w); await shots(G, 'put-full'); await closeSheets(G); await patch(base, { memberUids: [goeun, bina] });
  await tap(G, '#back').catch(() => { }); await G.waitForFunction(() => !overlays.length); 
  // 이름 스무 개
  const many = Array.from({ length: 20 }, (x, i) => `pt-n${i}`); many.forEach((u, i) => { names[u] = i ? `이름이 조금 긴 사람 ${i}` : '아주아주아주아주아주아주긴이름의사람'; }); const big = await moim(B, '스무 명이 넘게 모이는 이름이 아주 긴 가을 단풍 산행', [bina, ...many]); w = await start(B, big); check(w.who.split(',').length === 20 && w.lbl === '아직 그룹에 없는 사람 20명', '스무 명도 모두 보임', w.lbl); await noSideScroll(B, '넣기 창(스무 명)'); await shots(B, 'put-prep-many'); await shotsAt(B, 'put-prep-many', 360, 640); await closeSheets(B);

  /* ══════════ 그만두기 ══════════ */
  await until(async () => (await doc(base)).memberUids.length === 2, '그룹 멤버'); w = await start(B, camp, '저절로 가요'); await press(B, '넣기 그만두기'); let q = await say(B, '그만둘까요?');
  check(q.includes('등산 모임 그룹에 넣기를 그만둘까요?') && q.includes('참가 신청 안내가 사라져요. 이미 그룹에 들어간 사람은 그대로 그룹에 남아요.') && !q.includes('보낸 넣기 신청도'), '그만두기 확인 창 (신청이 가기 전)', q); await noSideScroll(B, '그만두기 확인 창'); await shots(B, 'put-stop'); await shotsAt(B, 'put-stop', 360, 640);
  await press(B, '취소'); await B.waitForFunction(() => overlays.length === 1); check((await cir(camp)) === `-|-|등산 모임|${cid}`, '취소하면 그대로'); await sleep(350); await clearT(B); await press(B, '넣기 그만두기'); await say(B, '그만둘까요?'); await B.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); await hasToast(B, '넣기를 그만뒀어요.'); await none(B);
  check((await cir(camp)) === '-|-||' && !(await asks(cid, camp)) && (await toasts(B)).length === 1, '그만두면 서버의 두 칸이 비고 창이 닫힘', [await cir(camp), await toasts(B)]); await R.waitForFunction(g => !groupById(g).circleAsk, {}, camp); await openSet(R, camp); check((await set(R)) === null, '다른 멤버의 설정에서도 구역이 사라짐', await set(R)); await closeSheets(R);
  // 넣기 신청까지 간 것 (모두 있음 + 운영진 아님 = 한 묶음) → 그만두면 신청도
  const s1 = await moim(B, '가을 산행', [bina, goeun]); w = await start(B, s1); check(w.msg === '멤버 2명이 모두 그룹에 있어요. 신청을 보내면 그룹장이나 부그룹장이 수락했을 때 들어가요.' && w.foot === '취소,넣기 신청' && !!w.link, '모두 있고 운영진이 아님: 넣기 신청', w); await shots(B, 'put-ask'); await shotsAt(B, 'put-ask', 360, 640); await clearT(B); await press(B, '넣기 신청'); await hasToast(B, '등산 모임 그룹에 넣기 신청을 보냈어요.'); await none(B); const a1 = await asks(cid, s1), d1 = await raw(`groups/${s1}`);
  check((await cir(s1)) === `-|-|등산 모임|${cid}` && Object.keys(a1).sort().join() === 'at,by,byName,count,date,kind,name,no' && a1.name.stringValue === '가을 산행' && a1.kind.stringValue === 'meetup' && a1.date.stringValue === d1.시작일.stringValue && a1.count.integerValue === '2' && a1.no.integerValue === '1' && a1.by.stringValue === bina && a1.byName.stringValue === 'Bina' && !!a1.at.timestampValue, '준비와 넣기 신청을 한 번에: 신청은 여덟 칸 그대로', a1);
  await sleep(900); check((await toasts(B)).length <= 1 && (await asks(cid, s1)).at.timestampValue === a1.at.timestampValue, '보낸 뒤 앱이 신청을 또 쓰지 않음', await toasts(B)); w = await start(B, s1, '수락하면'); check(w.msg === '그룹장이나 부그룹장이 수락하면 그룹에 들어가요.' && w.tag === '수락을 기다리는 중' && w.rows === '넣기 그만두기' && !w.link && w.foot === '확인', '신청이 가 있는 준비 중 창', w); await shots(B, 'put-wait-sent'); await shotsAt(B, 'put-wait-sent', 360, 640);
  await clearT(B); await press(B, '넣기 그만두기'); q = await say(B, '그만둘까요?'); check(q.includes('보낸 넣기 신청도 취소돼요. 참가 신청 안내가 사라져요.'), '신청이 가 있으면 그것도 취소된다고 적음', q); await B.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); await hasToast(B, '넣기를 그만뒀어요.'); await none(B); check((await cir(s1)) === '-|-||' && !(await asks(cid, s1)), '두 칸이 비고 넣기 신청도 없어짐', await cir(s1));
  await sleep(700); check(!(await asks(cid, s1)) && (await cir(s1)) === '-|-||', '그만둔 뒤 앱이 다시 만들지 않음');
  // 그룹 밖 관리자도 그만둘 수 있음
  await patch(`groups/${camp}`, { circleAsk: cid, circleName: '등산 모임' }); await D.waitForFunction(g => !!groupById(g).circleAsk, {}, camp); await openSet(D, camp); await tap(D, '.ov.open [data-act="put"]'); await winHas(D, '참가 신청이 필요해요'); await press(D, '넣기 그만두기'); await say(D, '그만둘까요?'); await D.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); await hasToast(D, '넣기를 그만뒀어요.'); check((await cir(camp)) === '-|-||', '그룹 밖 관리자도 그만둘 수 있음', await cir(camp));

  /* ══════════ 뒤로 가기: 그룹에서 시작한 넣기 ══════════ */
  await toHub(G); await tap(G, chip(cid)); await inCircle(G, cid); await tap(G, '#view [data-ct="meets"]'); await inCircle(G, cid, 'meets'); const last = await moim(G, '마지막 모임', [goeun]); await G.waitForSelector('#fab'); await tap(G, '#fab'); await sheetReady(G, '.ov.open [data-put-pick]'); await tap(G, '.ov.open [data-put-pick]'); await sheetReady(G, `.ov.open [data-pp="${last}"]`); await tap(G, `.ov.open [data-pp="${last}"]`); w = await winHas(G, '넣으면 전에'); check(!w.msg && w.foot === '취소,그룹에 넣기', '나 혼자인 모임: 상태 글 없이 달라지는 것 한 줄만', w); await press(G, '그룹에 넣기'); await winHas(G, '넣었어요'); await press(G, '확인'); await none(G); await G.waitForSelector(`#view [data-key="g-${last}"]`); check(await G.evaluate(c => S.hub && S.circle === c && history.state.c === c && !history.state.g, cid), '확인하면 시작한 그룹 화면이고 카드가 보임'); await G.goBack(); await onHub(G); await G.waitForFunction(() => !S.circle); check(true, '그 뒤의 ‘뒤로’ 한 번에 내 모임');

  /* ══════════ 일반 저장 길은 그룹 칸을 안 건드림 ══════════ */
  await patch(`groups/${s1}`, { circleAsk: cid, circleName: '등산 모임' }); await hasAsk(cid, s1); await B.evaluate(g => openGroup(g), s1); await opened(B, '가을 산행'); const c0 = await cir(s1);
  await B.evaluate(g => { updateRow('여행', g, { 메모: '물 챙기기', circleAsk: 'x'.repeat(20), circle: 'x'.repeat(20), circleNo: 9, circleName: '몰래' }); }, s1); await until(async () => (await doc(`groups/${s1}`)).메모 === '물 챙기기', '메모'); const tpl = await B.evaluate(() => JSON.stringify(buildTemplate(curTrip(), '틀', true))), exp = await B.evaluate(async g => { const o = await buildExport(); return JSON.stringify(o.모임.find(x => x.정보.이름 === '가을 산행').정보); }, s1);
  check((await cir(s1)) === c0 && !/circle|등산 모임/.test(tpl) && !/circle|"그룹"/.test(exp), '일반 저장 · 템플릿 · 내보내기: 넣는 중의 그룹 칸이 바뀌거나 새어 나가지 않음', [await cir(s1), exp.slice(0, 200)]);
  for (const c of [ctxG, ctxB, ctxD, ctxR]) await c.close();
}

/* ══════════════════ ⑩ 모두 그룹 멤버가 됐을 때(3단계): 관리자의 앱이 넣기 신청을 조용히 · 관리자가 여럿일 때 하나 · 다시 든 때 · 운영진은 한 번 눌러 넣음 · 화면을 속인 쓰기 ══════════════════
 * 세찬(그룹장) · 유나(그룹의 보통 멤버, 모임 주인) · 태린(유나 모임의 관리자) */
async function accepts(h) {
  const { BASE, check, tap, sheetReady, signedIn, toHub, closeSheets, hasToast, shots, shotsAt, noSideScroll, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { raw, drop, clearT, toasts, login, press, chip } = formKit(h);
  const { names, people, moim, openSet, set, win, winHas, none, start, cir, asks, hasAsk, say } = putKit(h);
  const [[C, sechan, ctxC], [Y, yebin, ctxY], [T, taerin, ctxT]] = [await login('sechan'), await login('yebin'), await login('taerin')];
  Object.assign(names, { [sechan]: 'Sechan', [yebin]: 'Yebin', [taerin]: 'Taerin', 'at-m': '무무' });
  const cid = await C.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`, folk = async (...u) => { await patch(base, { memberUids: [sechan, ...u] }); };
  await folk(yebin, taerin); for (const p of [Y, T]) await p.waitForFunction(c => !!circleById(c), {}, cid);

  /* ══════════ 마지막 사람이 듦 → 모임을 열지 않아도 신청이 감 ══════════ */
  const g1 = await moim(Y, '3월 산행', [yebin, sechan, 'at-m']); await start(Y, g1); await press(Y, '넣기 준비'); await winHas(Y, '저절로 가요'); await closeSheets(Y); await toHub(Y); await clearT(Y); check(!(await asks(cid, g1)), '없는 사람이 있는 동안에는 신청이 없음');
  await folk(yebin, taerin, 'at-m'); await hasAsk(cid, g1); await hasToast(Y, '모두 등산 모임 그룹에 들어와서 3월 산행 모임의 넣기 신청을 보냈어요.'); const a1 = await asks(cid, g1);
  check(a1.name.stringValue === '3월 산행' && a1.count.integerValue === '3' && a1.no.integerValue === '1' && a1.by.stringValue === yebin && Object.keys(a1).length === 8 && await Y.evaluate(() => S.hub && !overlays.length) && (await toasts(Y)).length === 1 && (await cir(g1)) === `-|-|등산 모임|${cid}`, '모두 들어오면 관리자의 앱이 내 모임 화면에서도 넣기 신청을 올림 (화면은 그대로, 알림 하나)', a1); await shotsAt(Y, 'toast-put-sent', 360, 640);
  await Y.evaluate(() => { CR.putTried.clear(); crPuts(); }); await sleep(6000); check((await asks(cid, g1)).at.timestampValue === a1.at.timestampValue && (await toasts(Y)).length <= 1, '이미 있는 신청은 다시 쓰지 않고 알리지도 않음');
  // 앱을 다시 켜도
  await clearT(Y); await Y.reload({ waitUntil: 'domcontentloaded' }); await Y.waitForFunction(g => CR.putSt.get(g) === 'on' && !CR.doing.size, {}, g1); check((await asks(cid, g1)).at.timestampValue === a1.at.timestampValue && !(await toasts(Y)).length, '앱을 다시 켜면 있는지 한 번 볼 뿐');
  // 알림의 ‘보기’와 넣기 창에서 보는 중에 들어온 경우
  await openSet(Y, g1); check((await set(Y)) === '등산 모임 그룹에 넣는 중|수락을 기다리는 중|BUTTON', '설정의 줄: 수락을 기다리는 중', await set(Y)); await closeSheets(Y);
  const g2 = await moim(Y, '4월 산행', [yebin, 'at-n']); names['at-n'] = '노노'; await start(Y, g2); await press(Y, '넣기 준비'); await winHas(Y, '저절로 가요'); await clearT(Y); await folk(yebin, taerin, 'at-m', 'at-n'); const w1 = await winHas(Y, '수락하면'); check(w1.tag === '수락을 기다리는 중' && !!(await asks(cid, g2)) && !(await toasts(Y)).length, '넣기 창을 보는 중이면 창이 바뀌고 알림은 없음', [w1, await toasts(Y)]);
  // 신청이 거절되고(신청만 지워짐) 한 명이 빠졌다 다시 듦 → 앱을 다시 켜지 않아도
  await closeSheets(Y); await drop(`${base}/asks/${g2}`); await folk(yebin, taerin, 'at-m'); await Y.waitForFunction(c => !circleById(c).memberUids.includes('at-n'), {}, cid); await sleep(300); await folk(yebin, taerin, 'at-m', 'at-n'); await hasAsk(cid, g2); check(true, '한 명이 그룹에서 빠졌다가 다시 들면 신청이 다시 감');
  // 모두 든 채로 신청이 없어진 것: 넣기 창을 열면 다시 올림
  await sleep(500); await drop(`${base}/asks/${g2}`); const w2 = await start(Y, g2, '수락하면'); check(!!(await hasAsk(cid, g2)) && w2.foot === '확인', '넣기 창을 열었는데 신청이 없으면 다시 올림', w2); await closeSheets(Y);
  // 연결 문제: 다시 시도
  await drop(`${base}/asks/${g2}`); await Y.evaluate(() => { const real = window.__realF = FB.F; FB.F = { ...real, runTransaction: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; CR.putSt.clear(); }); let w3 = await start(Y, g2, '확인하지 못했어요'); check(w3.msg === '넣기 신청을 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.' && w3.role === 'alert' && w3.rows === '넣기 그만두기' && w3.foot === '취소,다시 시도', '신청을 확인하지 못했으면 그렇게 적고 다시 시도', w3); await shots(Y, 'put-wait-err');
  await closeSheets(Y); await openSet(Y, g2); check((await set(Y)) === '등산 모임 그룹에 넣는 중|넣기 신청을 확인하지 못했어요|BUTTON', '확인하지 못한 동안 설정의 줄도 기다리는 중이라고 하지 않음', await set(Y)); await closeSheets(Y);
  // 그룹 화면의 ‘넣는 중’ 줄: 보는 동안 바뀌어도 따라감 (바뀐 문서가 없어서 스냅샷은 오지 않음)
  const mine2 = t => Y.waitForFunction((g, t) => { const d = document.querySelector(`#view [data-key="cp-mine-${g}"] .d`); return !!d && d.textContent === t; }, {}, g2, t);
  await Y.evaluate(() => { FB.F = window.__realF; crPuts(); }); await Y.waitForFunction(g => CR.putSt.get(g) === 'on' && !CR.doing.size, {}, g2); await Y.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await mine2('수락을 기다리는 중');
  await drop(`${base}/asks/${g2}`); await Y.evaluate(() => { FB.F = { ...window.__realF, runTransaction: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; CR.putTried.clear(); CR.putSt.clear(); crPuts(); }); await mine2('넣기 신청을 확인하지 못했어요'); await noSideScroll(Y, '[모임] 칸(확인하지 못함)'); await shotsAt(Y, 'circle-putting-err', 360, 640);
  // 다시 해 보는 사이에 그룹 화면이 그려지고 또 실패함: 넣기 창을 열었다 닫고 칸을 오감
  await Y.evaluate(() => { FB.F = { ...window.__realF, runTransaction: () => new Promise((_, no) => { const bad = () => no(Object.assign(new Error('x'), { code: 'unavailable' })); if (window.__no) bad(); else window.__no = bad; }) }; }); // 첫 번째만 붙듦
  await tap(Y, `#view [data-key="cp-mine-${g2}"] [data-action="put-open"]`); await winHas(Y, '넣기'); await Y.waitForFunction(g => !!window.__no && CR.doing.has(`put:${g}`), {}, g2); await closeSheets(Y);
  await tap(Y, '#view [data-ct="members"]'); await inCircle(Y, cid); await sleep(1500); await tap(Y, '#view [data-ct="meets"]'); await inCircle(Y, cid, 'meets'); await mine2('수락을 기다리는 중'); await Y.evaluate(() => window.__no()); await Y.waitForFunction(() => !CR.doing.size); await sleep(500);
  const m2 = await Y.$eval(`#view [data-key="cp-mine-${g2}"] .d`, e => e.textContent); check(m2 === '넣기 신청을 확인하지 못했어요' && !(await asks(cid, g2)), '다시 해 본 것도 실패하면 그사이 그려진 줄이 기다리는 중으로 남지 않음', m2);
  await Y.evaluate(() => { FB.F = window.__realF; crPuts(); }); await Y.waitForFunction(g => CR.putSt.get(g) === 'on' && !CR.doing.size, {}, g2); await mine2('수락을 기다리는 중'); check(!!(await asks(cid, g2)), '보던 그룹 화면의 줄이 확인하지 못함에서 기다리는 중으로 저절로 바뀌고 신청이 올라감'); await toHub(Y);
  await drop(`${base}/asks/${g2}`); await Y.evaluate(() => { FB.F = { ...window.__realF, runTransaction: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; CR.putSt.clear(); }); await start(Y, g2, '확인하지 못했어요');
  await Y.evaluate(() => { FB.F = window.__realF; }); await press(Y, '다시 시도'); w3 = await winHas(Y, '수락하면'); check(!!(await asks(cid, g2)), '다시 시도하면 올라감', w3); await closeSheets(Y); await toHub(Y);

  /* ══════════ 관리자 둘이 함께 켜 둠 → 신청 하나 (거절된 쓰기가 있으면 콘솔 오류로 실패함) ══════════ */
  const g3 = await moim(Y, '5월 산행', [yebin, taerin, 'at-o'], { admins: [taerin] }); names['at-o'] = '오오'; await T.waitForFunction(g => !!groupById(g) && canManage(groupById(g)), {}, g3); await toHub(T); await start(Y, g3); await press(Y, '넣기 준비'); await winHas(Y, '저절로 가요'); await closeSheets(Y); await toHub(Y); await T.waitForFunction(g => !!groupById(g).circleAsk, {}, g3); await clearT(Y); await clearT(T);
  for (const p of [Y, T]) await p.evaluate(() => { const real = window.__realF = FB.F; window.__set = 0; FB.F = { ...real, runTransaction: (db, fn) => real.runTransaction(db, tx => fn({ get: r => tx.get(r), update: (...a) => tx.update(...a), delete: (...a) => tx.delete(...a), set: (...a) => { window.__set++; return tx.set(...a); } })) }; });
  await folk(yebin, taerin, 'at-m', 'at-n', 'at-o'); const a3 = await hasAsk(cid, g3); for (const p of [Y, T]) await p.waitForFunction(g => CR.putSt.get(g) === 'on' && !CR.doing.size, {}, g3); await sleep(1500); const n3 = await Promise.all([Y, T].map(p => p.evaluate(() => { FB.F = window.__realF; return window.__set; }))), t3 = (await toasts(Y)).concat(await toasts(T)).filter(x => x.includes('5월 산행'));
  check((await asks(cid, g3)).at.timestampValue === a3.at.timestampValue && t3.length === 1 && n3[0] + n3[1] >= 1 && n3[0] + n3[1] <= 2, '관리자 둘의 앱이 함께 봐도 신청은 하나, 알림도 만든 쪽 하나, 되풀이해 쓰지 않음', [n3, t3]);

  /* ══════════ 준비한 관리자가 그룹에서 빠졌다 든 사이 다른 관리자가 이음 ══════════ */
  const g4 = await moim(Y, '6월 산행', [yebin, taerin, 'at-p'], { admins: [taerin] }); names['at-p'] = '포포'; await start(Y, g4); await press(Y, '넣기 준비'); await winHas(Y, '저절로 가요'); await closeSheets(Y); await folk(taerin, 'at-m', 'at-n', 'at-o'); await Y.waitForFunction(c => !circleById(c), {}, cid); await openSet(Y, g4); check((await set(Y)) === '등산 모임 그룹에 넣는 중|나도 그룹에 들어가야 해요|BUTTON', '그룹에서 빠진 관리자의 설정', await set(Y)); await closeSheets(Y);
  await toHub(Y); await Y.goto('about:blank'); await toHub(T); await openSet(T, g4); check((await set(T)) === '등산 모임 그룹에 넣는 중|아직 그룹에 없는 사람 2명|BUTTON', '남은 관리자에게는 두 사람이 없음', await set(T)); await closeSheets(T); await toHub(T); await clearT(T);
  await folk(yebin, taerin, 'at-m', 'at-n', 'at-o', 'at-p'); const a4 = await hasAsk(cid, g4); check(a4.by.stringValue === taerin && a4.byName.stringValue === 'Taerin', '준비한 사람의 앱이 꺼져 있어도 다른 관리자의 앱이 이음', a4); await hasToast(T, '6월 산행 모임의 넣기 신청을 보냈어요.');

  /* ══════════ 운영진인 관리자: 저절로 넣지 않고 한 번 눌러 넣음 ══════════ */
  const g5 = await moim(C, '7월 산행', [sechan, 'at-q']); names['at-q'] = '큐큐'; await start(C, g5); await press(C, '넣기 준비'); await winHas(C, '들어오면 넣을 수 있어요'); await closeSheets(C); await toHub(C); await clearT(C); await folk(yebin, taerin, 'at-m', 'at-n', 'at-o', 'at-p', 'at-q'); await hasAsk(cid, g5); await hasToast(C, '모두 등산 모임 그룹에 들어왔어요. 이제 7월 산행 모임을 넣을 수 있어요.'); await sleep(700);
  check((await cir(g5)) === `-|-|등산 모임|${cid}`, '운영진의 앱도 저절로 넣지 않음', await cir(g5)); await C.evaluate(() => { const b = [...document.querySelectorAll('#toasts .toast')].find(t => t.textContent.includes('7월 산행')).querySelector('button'); b.click(); }); const w5 = await winHas(C, '지금 넣을 수 있어요'); check(w5.msg === '모두 그룹에 들어왔어요. 지금 넣을 수 있어요.' && !!w5.link && w5.rows === '넣기 그만두기' && w5.foot === '취소,그룹에 넣기' && await C.evaluate(() => S.hub), '알림의 ‘보기’ → 넣기 창 (화면은 그대로)', w5); await noSideScroll(C, '넣기 창(넣을 수 있음)'); await shots(C, 'put-wait-ready'); await shotsAt(C, 'put-wait-ready', 360, 640);
  await press(C, '그룹에 넣기'); await winHas(C, '넣었어요'); check((await cir(g5)) === `${cid}|1|등산 모임|` && !(await asks(cid, g5)), '넣으면 네 칸과 함께 넣기 신청이 없어짐', await cir(g5)); await press(C, '확인'); await none(C);

  /* ══════════ 화면을 속인 쓰기: 규칙이 거절 ══════════ */
  const g6 = await moim(C, '속이는 모임', [sechan, 'at-out']), g7 = await moim(T, '태린의 모임', [taerin, sechan]), g8 = await moim(C, '번호 모임', [sechan]); await patch(`groups/${g3}`, { 메모: '' });
  await quietDenied(async () => {
    const w = (p, fn, ...a) => p.evaluate(fn, cid, ...a);
    const put = (c, g, no, more = {}) => { const { F, db } = FB, b = F.writeBatch(db); b.update(tripRef(g), { circle: c, circleNo: no, circleName: '등산 모임', circleAsk: '', ...more }); b.delete(circleSub(c, 'asks', g)); return b.commit().then(() => 'ok', e => e.code); };
    const ask = (c, g, more) => { const d = FB.tripDocs.find(x => x.id === g).data; return FB.F.setDoc(circleSub(c, 'asks', g), { ...askRec(d), ...more }).then(() => 'ok', e => e.code); };
    const out = { '그룹 밖 멤버가 있는 모임': await w(C, put, g6, 1), '준비 없는 남의 모임': await w(C, put, g7, 1), '이름을 섞음': await w(C, put, g8, 1, { 이름: '몰래' }), '번호 건너뛰기': await w(C, put, g8, 2), '보통 멤버가 넣기': await w(T, put, g7, 1), '원본과 다른 인원': await w(T, ask, g3, { count: 9 }), '원본과 다른 이름': await w(T, ask, g3, { name: '가짜' }), '모르는 칸': await w(T, ask, g3, { memo: 'x' }),
      '보통 멤버의 준비': await w(C, (c, g) => FB.F.updateDoc(tripRef(g), { circleAsk: c, circleName: '등산 모임' }).then(() => 'ok', e => e.code), g7), '준비에 새 소식을 섞음': await w(C, (c, g) => FB.F.updateDoc(tripRef(g), { circleAsk: c, circleName: '등산 모임', 메모: 'x' }).then(() => 'ok', e => e.code), g8) };
    check(Object.values(out).every(x => x === 'permission-denied') && (await cir(g6)) === '-|-|-|-' && (await cir(g7)) === '-|-|-|-' && (await cir(g8)) === '-|-|-|-' && (await asks(cid, g3)).by.stringValue === a3.by.stringValue, '화면을 속인 쓰기는 서버가 모두 거절', out);
  });
  check(!!(await C.evaluate(g => putInCircle(g, S.circle || CR.list[0].id), g8)) && (await cir(g8)) === `${cid}|1|등산 모임|`, '같은 모임도 앱의 길로는 넣어짐 (위의 거절이 모양 때문임을 확인)', await cir(g8));

  /* ══════════ 신청이 올라간 뒤 없어짐: 앱을 켜 둔 다른 관리자가 다시 올림 ══════════ */
  await Y.goto(`${BASE}?emu&as=yebin`, { waitUntil: 'domcontentloaded' }); await signedIn(Y); await Y.waitForFunction(c => CR.fresh && !!circleById(c), {}, cid);
  const g9 = await moim(Y, '8월 산행', [yebin, taerin], { admins: [taerin] }); await T.waitForFunction(g => groupById(g) && canManage(groupById(g)), {}, g9); await start(T, g9); await press(T, '넣기 신청'); await hasToast(T, '넣기 신청을 보냈어요.'); await none(T); check((await hasAsk(cid, g9)).by.stringValue === taerin, '태린이 올린 신청'); await Y.waitForFunction(g => CR.putSt.get(g) === 'on' && !CR.doing.size, {}, g9);
  await T.evaluate(() => openMembers()); await sheetReady(T, '.ov.open [data-leave]'); await tap(T, '.ov.open [data-leave]'); await say(T, '이 모임에서 나갈까요?'); await press(T, '나가기'); await until(async () => (await doc(`groups/${g9}`)).memberUids.join() === yebin, '모임에서 나가기'); await Y.waitForFunction(g => groupById(g).memberUids.length === 1, {}, g9); await sleep(6000);
  check((await asks(cid, g9)).by.stringValue === taerin, '신청한 사람이 모임에서만 나가면 신청은 그대로'); await clearT(Y); await C.evaluate(c => showCircle(c, { tab: 'members' }), cid); await inCircle(C, cid); await C.evaluate((c, u) => { kickFromCircle(c, u, 'Taerin님'); }, cid, taerin); await say(C, '내보낼까요?'); await press(C, '내보내기'); await until(async () => !(await doc(base)).memberUids.includes(taerin), '그룹에서 내보내기');
  const a9 = await until(async () => { const a = await asks(cid, g9); return a && a.by.stringValue === yebin ? a : null; }, '남은 관리자의 새 신청'); await hasToast(Y, '모두 등산 모임 그룹에 들어와서 8월 산행 모임의 넣기 신청을 보냈어요.'); check(a9.byName.stringValue === 'Yebin' && a9.count.integerValue === '1' && (await cir(g9)) === `-|-|등산 모임|${cid}` && (await toasts(Y)).filter(t => t.includes('8월 산행')).length === 1 && await Y.evaluate(() => S.hub && !overlays.length), '신청한 사람이 모임에서 나간 뒤 그룹에서 내보내지면, 켜 둔 다른 관리자의 앱이 제 이름으로 다시 올림', [a9, await toasts(Y)]);
  // 멤버가 그대로인데 신청만 없어진 것은 앱으로 돌아왔을 때 (30초에 한 번까지)
  await Y.waitForFunction(() => !CR.doing.size); await drop(`${base}/asks/${g9}`); await sleep(1200); check(!(await asks(cid, g9)), '아무것도 바뀌지 않으면 스스로는 모름'); const seen9 = await Y.evaluate(() => [1, 2].map(() => { CR.putTried.set('x', 'y'); crBack(); return CR.putTried.has('x'); }).join()); await hasAsk(cid, g9);
  check(seen9 === 'false,true' && (await asks(cid, g9)).by.stringValue === yebin, '앱으로 돌아오면 신청이 있는지 다시 보고 없으면 올림, 잇달아 돌아와도 다시 보는 것은 한 번', seen9);

  /* ══════════ 신청한 기기를 꺼 둔 사이 다른 관리자가 그만두고 다른 그룹으로 준비 ══════════ */
  await patch(base, { memberUids: [sechan, yebin, taerin, 'at-m', 'at-n', 'at-o', 'at-p', 'at-q'] }); await T.waitForFunction(c => !!circleById(c), {}, cid); const ga = await moim(Y, '9월 산행', [yebin, taerin], { admins: [taerin] }); await T.waitForFunction(g => groupById(g) && canManage(groupById(g)), {}, ga); await start(Y, ga); await press(Y, '넣기 신청'); await hasToast(Y, '넣기 신청을 보냈어요.'); await none(Y); await hasAsk(cid, ga); const put0 = await Y.evaluate(g => (lsObj('crputs')[g] || {}).c, ga); await Y.goto('about:blank');
  const cid2 = await T.evaluate(() => createCircle('탁구 모임')); await T.waitForFunction(c => !!circleById(c), {}, cid2); await toHub(T); await start(T, ga, '수락하면'); await press(T, '넣기 그만두기'); await say(T, '그만둘까요?'); await T.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); await hasToast(T, '넣기를 그만뒀어요.'); await none(T);
  await openSet(T, ga); await tap(T, '.ov.open [data-act="put"]'); await say(T, '어느 그룹에 넣을까요?'); await tap(T, `.ov.open [data-m="${cid2}"]`); await winHas(T, '넣기 준비'); await press(T, '넣기 준비'); await winHas(T, '들어오면 넣을 수 있어요'); await closeSheets(T); check((await cir(ga)) === `-|-|탁구 모임|${cid2}` && !(await asks(cid, ga)) && put0 === cid, '태린이 다른 그룹으로 준비함', [await cir(ga), put0]);
  await Y.goto(`${BASE}?emu&as=yebin`, { waitUntil: 'domcontentloaded' }); await signedIn(Y); await hasToast(Y, '9월 산행 모임은 등산 모임 그룹에 들어가지 않았어요. 신청이 거절됐거나 다른 관리자가 그만뒀어요.'); await sleep(900); check((await toasts(Y)).filter(t => t.includes('9월 산행')).length === 1 && await Y.evaluate(g => !lsObj('crputs')[g], ga), '켜면 신청했던 그룹에 들어가지 않았다고 한 번 알리고 기록을 지움', await toasts(Y));
  await clearT(Y); await Y.reload({ waitUntil: 'domcontentloaded' }); await signedIn(Y); await Y.waitForFunction(() => putsReady()); await sleep(900); check(!(await toasts(Y)).some(t => t.includes('9월 산행')), '다시 켜도 두 번 알리지 않음', await toasts(Y));
  for (const c of [ctxC, ctxY, ctxT]) await c.close();
}

/* ══════════════════ ⑪ 넣는 중인 그룹에 없는 사람(3단계): 홈의 ‘내 차례’ 줄 · 참가 신청 창 · 신청함 · 수락 · 거절 · 받은 초대 · 줄 닫기 ══════════════════
 * 소리(그룹장, 모임 주인) · 나무(그룹 밖 멤버) · 하늘(그룹 밖, 보기 전용) */
async function turns(h) {
  const { check, tap, sheetReady, toHub, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, sleep, quietDenied } = h;
  const { patch, doc, until } = kit(h);
  const { raw, drop, clearT, toasts, login, press } = formKit(h);
  const { names, moim, openSet, set, winHas, none, start, cir, say } = putKit(h);
  const clean = t => !/[·•—–!]/.test(t);
  const [[S, sori, ctxS], [N, namu, ctxN], [H, haneul, ctxH]] = [await login('sori'), await login('namu'), await login('haneul')];
  Object.assign(names, { [sori]: 'Sori', [namu]: 'Namu', [haneul]: 'Haneul' });
  const cid = await S.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`; await S.waitForFunction(c => !!circleById(c), {}, cid);
  const secs = p => p.$$eval('#view section[data-key], #view .card[data-key]', els => [...new Set(els.map(e => e.dataset.key))].join());
  /** 그 줄의 지금 모습: 글|설명|아이콘|칸 제목의 수|칸의 줄 수 (없으면 null) */
  const turn = p => p.evaluate(() => { const r = document.querySelector('#view [data-key="hm-put"]'); if (!r) return null; const c = r.closest('.card'); return [r.querySelector('.t').textContent, r.querySelector('.d').textContent, r.querySelector('.ico use').getAttribute('href').replace('#i-', ''), (c.querySelector('.count') || { textContent: '' }).textContent, c.querySelectorAll('.list > *').length].join('|'); });
  const turnIs = async (p, part) => { await p.waitForFunction(t => { const r = document.querySelector('#view [data-key="hm-put"]'); return !!r && r.textContent.includes(t); }, {}, part); return turn(p); };
  const noTurn = p => p.waitForFunction(() => !document.querySelector('#view [data-key="hm-put"]'));
  const home = async (p, g) => { await p.waitForFunction(g => !!groupById(g), {}, g); await p.evaluate(g => openGroup(g), g); await p.waitForFunction(g => !S.hub && S.trip === g && !notLoaded(curTrip()) && !!document.querySelector('#view .card'), {}, g); await sleep(300); };
  const NEW = '등산 모임 그룹 참가 신청|이 모임을 그룹에 넣으려고 해요|users', SENT = '등산 모임 그룹 참가 신청|신청함, 수락을 기다리고 있어요|clock';

  /* ══════════ 여행의 그룹 밖 멤버: 새로고침 없이 줄이 생김 ══════════ */
  const trip = await moim(S, '가을 여행', [sori, namu], { kind: 'trip', more: { 지역: '국내', 종료일: '2031-03-07', 멤버: '' } });
  await S.evaluate(g => { openGroup(g); createRow('준비', { 여행: g, 할일: '숙소 정하기', 상태: '할일', 담당: '' }); }, trip); await S.waitForFunction(() => S.pending === 0);
  await home(N, trip); await N.waitForFunction(() => rowsOf('준비').length === 1); await sleep(300); const before = await secs(N);
  check(before.includes('h-todo') && !before.includes('h-mine') && !(await turn(N)), '넣기 전: 홈에 ‘지금 할 일’만 있고 참가 신청 줄은 없음', before);
  await start(S, trip); await press(S, '넣기 준비'); await winHas(S, '아직 그룹에 없는 사람 1명'); await closeSheets(S);
  const t1 = await turnIs(N, '참가 신청'), after = await secs(N);
  check(t1 === `${NEW}|1|1` && after.split(',').filter(k => k !== 'h-mine').join() === before && after.includes('h-mine'), '준비를 시작하면 없는 사람의 홈 ‘내 차례’에 새로고침 없이 한 줄, ‘지금 할 일’ 칸은 그대로', [t1, before, after]);
  check(await N.$eval('#view [data-key="hm-put"]', r => r.querySelector('.ib').getAttribute('aria-label') === '등산 모임 그룹 참가 신청 안내 닫기' && [...r.querySelectorAll('button')].every(b => { const x = b.getBoundingClientRect(); return x.height >= 44 && x.width >= 44; })) && clean(t1.replace(/\|/g, '')), '줄과 닫기 단추: 이름이 있고 44px 이상');
  check(!(await turn(S)) && !(await S.$('#view [data-key="hm-put"]')), '그룹에 이미 있는 사람(준비한 사람)에게는 줄이 없음');
  await noSideScroll(N, '홈(참가 신청 줄)'); await shots(N, 'home-turn-put'); await shotsAt(N, 'home-turn-put', 360, 640);

  /* ══════════ 줄 → 참가 신청 창 → 보냄 ══════════ */
  await quietDenied(async () => { await tap(N, '#view [data-key="hm-put"] .body'); await say(N, '신청을 보내면'); }); const w = await topText(N);
  check(w.includes('참가 신청') && w.includes('등산 모임') && w.includes('가을 여행을 이 그룹에 넣으려고 해요') && !w.includes('Sori') && !w.includes('초대'), '참가 신청 창: 어느 모임 때문인지 적고, 누가 준비했는지는 적지 않음', w);
  const ah = await helpText(N); check(ah.includes('신청에는 내 이름과 사진이 적혀요. 그룹장과 부그룹장만 봐요.') && !ah.includes('링크를 보낸 사람') && clean(ah), '그 창의 도움말에 링크 이야기가 없음', ah);
  await noSideScroll(N, '참가 신청 창(넣는 중)'); await shots(N, 'circle-ask-put'); await shotsAt(N, 'circle-ask-put', 360, 640);
  await quietDenied(async () => { await press(N, '참가 신청 보내기'); await until(() => raw(`${base}/requests/${namu}`), '참가 신청'); }); await hasToast(N, '참가 신청을 보냈어요.'); await none(N);
  const rq = await raw(`${base}/requests/${namu}`), mine = (await doc(`users/${namu}`)).circleReqs[cid], t2 = await turnIs(N, '신청함');
  check(((rq.by || {}).stringValue || '') === '' && !mine.meets && !(await raw(`groups/${trip}/joins/${namu}`)), '서버의 참가 신청: 초대한 사람은 비어 있고, 모임을 걸어 두지 않음 (이미 그 모임의 멤버)', [rq, mine]);
  check(t2 === `${SENT}||1` && (await secs(N)) === after, '신청한 뒤: ‘신청함’으로 남고 수에 세지 않음, 다른 칸은 그대로', t2); await noSideScroll(N, '홈(신청함)'); await shots(N, 'home-turn-sent'); await shotsAt(N, 'home-turn-sent', 360, 640);
  await tap(N, '#view [data-key="hm-put"] .body'); check((await say(N, '수락을 기다리는 중')).includes('신청 취소'), '‘신청함’ 줄을 누르면 기다리는 창 (취소할 수 있음)'); await closeSheets(N);

  /* ══════════ 거절됨: 모임만 여는 사람도 돌아왔을 때 앎 → 줄은 다시 신청할 수 있게 ══════════ */
  await drop(`${base}/requests/${namu}`); await clearT(N); await quietDenied(async () => { await N.evaluate(() => { CR.reqsAt = 1; crBack(); }); await hasToast(N, '등산 모임 그룹의 참가 신청이 수락되지 않았어요.'); }); const t3 = await turnIs(N, '넣으려고 해요');
  check(t3 === `${NEW}|1|1` && !((await doc(`users/${namu}`)).circleReqs || {})[cid] && await N.evaluate(g => !S.hub && S.trip === g, trip), '거절되면 모임 안에서도 한 번 알리고 줄이 처음 모습으로', t3); await clearT(N);

  /* ══════════ 꽉 참 · 막힘: 신청할 수 없음 ══════════ */
  await patch(base, { banned: [namu] }); await quietDenied(async () => { await tap(N, '#view [data-key="hm-put"] .body'); await say(N, '신청을 보내면'); await press(N, '참가 신청 보내기'); await say(N, '지금은 이 그룹에 신청할 수 없어요'); }); const no = await topText(N);
  check(no.includes('지금은 이 그룹에 신청할 수 없어요. 그룹이 꽉 찼을 수 있어요. 모임의 주인이나 관리자에게 물어봐 주세요.') && !/막|내보|링크/.test(no) && !(await raw(`${base}/requests/${namu}`)), '신청이 거절되면 막혔다는 말 없이 물어볼 사람을 적음', no); await noSideScroll(N, '참가 신청 창(할 수 없음)'); await shots(N, 'circle-ask-no'); await shotsAt(N, 'circle-ask-no', 360, 640);
  await closeSheets(N); await patch(base, { banned: [] });

  /* ══════════ 다시 신청 → 그룹장이 수락 → 줄이 사라짐 ══════════ */
  await quietDenied(async () => { await tap(N, '#view [data-key="hm-put"] .body'); await say(N, '신청을 보내면'); await press(N, '참가 신청 보내기'); await none(N); }); await turnIs(N, '신청함'); await clearT(N);
  await S.evaluate(c => showCircle(c, { tab: 'members' }), cid); await S.evaluate(readAsks); await S.waitForSelector(`#view [data-action="circle-ask-ok"][data-uid="${namu}"]`); await tap(S, `#view [data-action="circle-ask-ok"][data-uid="${namu}"]`);
  await noTurn(N); await hasToast(N, '등산 모임 그룹에 들어갔어요.'); check((await secs(N)) === before && await N.evaluate(g => !S.hub && S.trip === g && !overlays.length, trip), '수락되면 보던 홈 그대로 줄과 ‘내 차례’ 칸이 사라짐', await secs(N));
  await S.waitForFunction((c, u) => circleById(c).memberUids.includes(u), {}, cid, namu); await closeSheets(S);

  /* ══════════ 일정 · 예약 · 피드만 켠 모임의 보기 전용 멤버 ══════════ */
  const few = await moim(S, '봄 여행', [sori, haneul], { kind: 'trip', more: { 지역: '국내', 종료일: '2031-03-07', 멤버: '', modules: ['plan', 'book', 'feed'] } });
  await patch(`groups/${few}`, { viewers: [haneul] }); await home(H, few); await H.waitForFunction(() => isViewer(curTrip())); check(!(await turn(H)) && !(await secs(H)).includes('h-mine'), '일정 · 예약 · 피드만 켠 모임에는 ‘내 차례’ 칸이 없음', await secs(H));
  await start(S, few); await press(S, '넣기 준비'); await winHas(S, '아직 그룹에 없는 사람 1명'); await closeSheets(S); const t4 = await turnIs(H, '참가 신청');
  check(t4 === `${NEW}|1|1` && await H.$eval('#view [data-key="hm-put"] .body', b => getComputedStyle(b).display !== 'none' && !b.disabled), '그런 모임에서도, 보기 전용이어도 줄이 보임', t4); await noSideScroll(H, '홈(줄 하나뿐인 내 차례)'); await shots(H, 'home-turn-only'); await shotsAt(H, 'home-turn-only', 360, 640);
  const LONG = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노도로모보소오조초코토'; await toHub(S); await patch(`groups/${few}`, { circleName: LONG }); await turnIs(H, LONG); await sleep(700); await noSideScroll(H, '홈(긴 그룹 이름)'); await shotsAt(H, 'home-turn-long', 360, 640); const lt = await turn(H); check(lt.startsWith(`${LONG} 그룹 참가 신청|`), '찍는 동안에도 긴 이름 그대로 (모임의 관리자 화면이 되돌리지 않음)', lt); await patch(`groups/${few}`, { circleName: '등산 모임' }); await turnIs(H, '등산 모임 그룹 참가 신청');

  /* ══════════ 줄 닫기 ══════════ */
  await tap(H, '#view [data-key="hm-put"] .ib'); await noTurn(H); check(!(await secs(H)).includes('h-mine') && await H.evaluate(() => document.activeElement && document.activeElement !== document.body && !!document.activeElement.closest('#view')) && !(await toasts(H)).length, '닫으면 그 줄만 사라지고 초점은 화면 안에', await secs(H));
  await H.reload({ waitUntil: 'domcontentloaded' }); await H.waitForFunction(g => S.landed && !S.hub && S.trip === g && CR.loaded && CR.reqsLoaded && FB.meta.trips && !FB.meta.trips.fromCache && CR.fresh, {}, few); await sleep(500); check(!(await turn(H)) && !!(await H.evaluate(() => loadLS('crhide', null))), '앱을 다시 열어도 닫은 채로');
  await openSet(H, few); check((await set(H)) === '등산 모임 그룹에 넣는 중|참가 신청이 필요해요|BUTTON', '설정에는 그대로 있음', await set(H));
  await quietDenied(async () => { await tap(H, '.ov.open [data-act="put-join"]'); await H.waitForFunction(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && !!o.querySelector('[data-cq="send"]'); }); await sleep(300); }); check((await topText(H)).includes('봄 여행을 이 그룹에 넣으려고 해요'), '설정에서는 계속 신청할 수 있음 (같은 창)', await topText(H)); await closeSheets(H);
  // 그만두고 다시 시작 → 다시 보임
  await start(S, few, '아직 그룹에 없는 사람 1명'); await press(S, '넣기 그만두기'); await say(S, '그만둘까요?'); await S.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); await none(S); await H.waitForFunction(g => !groupById(g).circleAsk && !loadLS('crhide', null), {}, few); await openSet(H, few); check((await set(H)) === null, '넣기를 그만두면 설정의 줄도, 닫은 기억도 없어짐', await set(H)); await closeSheets(H);
  await start(S, few); await press(S, '넣기 준비'); await winHas(S, '아직 그룹에 없는 사람 1명'); await closeSheets(S); check((await turnIs(H, '참가 신청')) === `${NEW}|1|1`, '다시 시작하면 다시 보임');

  /* ══════════ 받은 초대가 있음 ══════════ */
  await clearT(H); await S.evaluate((c, u) => sendCircleInvites(c, [{ uid: u, name: 'Haneul' }]), cid, haneul); const t5 = await turnIs(H, '들어가기');
  check(t5 === '등산 모임 그룹 들어가기|이 모임을 그룹에 넣으려고 해요. 받은 초대가 있어요|users|1|1', '그 그룹의 초대를 받았으면 그렇게 적음', t5); await noSideScroll(H, '홈(받은 초대)'); await shots(H, 'home-turn-inv'); await shotsAt(H, 'home-turn-inv', 360, 640);
  await quietDenied(async () => { await tap(H, '#view [data-key="hm-put"] .body'); await say(H, '바로 들어갈 수 있어요'); }); check((await topText(H)).includes('Sori'), '초대 창에는 초대를 보낸 사람 (알림함에 적힌 사람)', await topText(H)); await press(H, '들어가기'); await until(async () => (await doc(base)).memberUids.includes(haneul), '들어가기'); await H.waitForFunction(c => !!circleById(c), {}, cid);
  check(!(await raw(`${base}/requests/${haneul}`)), '초대로 들어가면 참가 신청은 남지 않음');

  /* ══════════ 마지막 사람이 듦 → 주인(그룹장)의 앱이 신청을 올리고, 넣으면 그 사람 화면에 그룹 이름 ══════════ */
  await H.waitForFunction(() => !overlays.length || document.querySelector('.ov.open')); await closeSheets(H); await toHub(H); await S.waitForFunction((c, u) => circleById(c).memberUids.includes(u), {}, cid, haneul); await start(S, few, '지금 넣을 수 있어요'); await press(S, '그룹에 넣기'); await winHas(S, '넣었어요'); await press(S, '확인'); await none(S);
  await home(H, few); check(!(await turn(H)) && (await text(H, '#view [data-key="h-circle"]')).includes('등산 모임') && (await cir(few)) === `${cid}|1|등산 모임|`, '넣은 뒤 그 사람의 홈: 줄은 없고 그룹 이름이 있음');

  /* ══════════ 기기 기억은 로그아웃하면 지워짐 ══════════ */
  await H.evaluate(() => { saveLS('crhide', { 'a|b': 1 }); saveLS('crputs', { a: { c: 'b', n: 'x', no: 0 } }); FB.tripsLoaded = false; FB.A.signOut(FB.auth); }); await H.waitForFunction(() => !FB.user); await sleep(300); check(await H.evaluate(() => !loadLS('crhide', null) && !loadLS('crputs', null)), '로그아웃하면 닫은 안내와 알림 기록이 기기에서 지워짐');
  for (const c of [ctxS, ctxN, ctxH]) await c.close();
}

/* ══════════════════ ⑫ 넣기 신청을 받는 운영진(3단계): 수와 배지 · 수락 · 거절 · 그새 바뀜 · 신청한 쪽의 알림 · 넣은 뒤 그룹 밖 사람 ══════════════════
 * 보라(그룹장) · 선아(부그룹장) · 준서(그룹의 보통 멤버, 모임 주인) · 단비(그룹 밖 사람) */
async function runs(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, toHub, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { raw, drop, clearT, toasts, login, press, chip, tabs } = formKit(h);
  const { names, people, moim, openSet, winHas, none, start, cir, asks, hasAsk, say } = putKit(h);
  const clean = t => !/[·•—–!]/.test(t);
  const [[B, bora, ctxB], [E, seona, ctxE], [J, junseo, ctxJ], [D, danbi, ctxD]] = [await login('bora'), await login('seona'), await login('junseo'), await login('danbi')];
  Object.assign(names, { [bora]: 'Bora', [seona]: 'Seona', [junseo]: 'Junseo', [danbi]: 'Danbi' });
  const cid = await B.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`, all = [bora, seona, junseo, 'ru-a', 'ru-b', 'ru-c', 'ru-d'];
  await patch(base, { memberUids: all, admins: [seona] }); for (const p of [E, J]) await p.waitForFunction(c => !!circleById(c), {}, cid); await B.waitForFunction((c, n) => circleById(c).memberUids.length === n, {}, cid, all.length);
  /** 준서의 모임 하나를 넣기 신청까지 */
  const asked = async (이름, members, opt) => { const g = await moim(J, 이름, members, opt); await start(J, g); await press(J, '넣기 신청'); await hasToast(J, '넣기 신청을 보냈어요.'); await none(J); await hasAsk(cid, g); await clearT(J); return g; };
  const row = (p, g) => p.evaluate(g => { const r = document.querySelector(`#view [data-key="cp-put-${g}"]`); return r && [r.querySelector('.t').firstChild.textContent, ...[...r.querySelectorAll('small')].map(s => s.textContent), [...r.querySelectorAll('.sbtn')].map(b => b.textContent + (b.disabled ? '(꺼짐)' : '')).join('/')].join('|'); }, g);
  const rows = p => p.$$eval('#view [data-key^="cp-put-"]', els => els.length), putN = p => p.evaluate(() => (document.querySelector('#view [data-key="ci-puts"] .count') || { textContent: '' }).textContent);
  const see = async (p, g) => { await p.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(p, cid, 'meets'); await p.evaluate(async () => { while (CR.puts.busy) await new Promise(r => setTimeout(r, 30)); await loadCirclePuts(curCircle(), { force: true }); }); if (g) await p.waitForSelector(`#view [data-key="cp-put-${g}"]`); };
  const act = (p, g, yes) => tap(p, `#view [data-action="put-${yes ? 'ok' : 'no'}"][data-gid="${g}"]`);
  const okTop = p => p.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click());
  const noRow = (p, g) => p.waitForFunction(g => !document.querySelector(`#view [data-key="cp-put-${g}"]`), {}, g);

  /* ══════════ 신청이 없을 때: 띠도 배지도 없음 ══════════ */
  await see(B); check(!(await B.$('#view [data-key="ci-puts"]')) && (await tabs(B)) === '모임*,일정,피드,멤버', '넣기 신청이 없으면 띠도 배지도 없음', await tabs(B)); await toHub(B);

  /* ══════════ 수와 배지 ══════════ */
  const g1 = await asked('3월 산행', [junseo, seona, 'ru-a', 'ru-b', 'ru-c']); await B.evaluate(() => refreshCircleCounts({ age: 0 })); await B.waitForFunction(c => CR.putCounts[c] === 1, {}, cid);
  await B.waitForSelector(`${chip(cid)} .count-dot`); const c1 = await B.evaluate(s => { const b = document.querySelector(s); return `${b.getAttribute('aria-label')}|${b.querySelector('.count-dot').textContent}`; }, chip(cid));
  check(c1 === '등산 모임 그룹 열기, 넣기 신청 1개|1', '내 모임의 그룹 줄: 넣기 신청 수', c1); await noSideScroll(B, '내 모임(넣기 신청 배지)'); await shots(B, 'circle-row-put'); await shotsAt(B, 'circle-row-put', 360, 640);
  await B.evaluate(() => openFriends()); await B.waitForSelector('.ov.open [data-key="l-ci"]'); await sleep(300); const f1 = await B.evaluate(c => [document.querySelector('.ov.open [data-key="l-ci"]').textContent.trim(), document.querySelector(`.ov.open [data-ci-open="${c}"]`) ? document.querySelector(`.ov.open [data-ci-open="${c}"]`).closest('[data-key]').querySelector('small').textContent : ''].join('|'), cid);
  check(f1 === '그룹 신청 1|넣기 신청 1개', '친구 창: ‘그룹 신청’과 그 그룹의 줄', f1); await noSideScroll(B, '친구 창(넣기 신청)'); await shots(B, 'friends-put'); await shotsAt(B, 'friends-put', 360, 640);
  await tap(B, `.ov.open [data-ci-open="${cid}"]`); await inCircle(B, cid, 'meets'); check((await tabs(B)).startsWith('모임*'), '넣기 신청뿐이면 [모임] 칸부터 (친구 창에서)', await tabs(B));
  await patch(`${base}/requests/${danbi}`, { name: 'Danbi', photo: '', by: '', at: new Date() });
  await toHub(B); await B.evaluate(() => refreshCircleCounts({ age: 0 })); await B.waitForFunction(c => CR.counts[c] === 1 && CR.putCounts[c] === 1, {}, cid); const c2 = await B.$eval(chip(cid), b => `${b.getAttribute('aria-label')}|${b.querySelector('.count-dot').textContent}`); check(c2 === '등산 모임 그룹 열기, 참가 신청 1개, 넣기 신청 1개|2', '두 가지가 함께 기다리면 더한 수와 둘의 이름', c2);
  await tap(B, chip(cid)); await inCircle(B, cid); const tb = await B.$eval('#view [data-ct="meets"]', b => b.getAttribute('aria-label')); check((await tabs(B)) === '모임1,일정,피드,멤버*' && tb === '모임, 넣기 신청 1개', '참가 신청이 함께면 [멤버]부터, [모임]에 넣기 신청의 수', [await tabs(B), tb]); await shots(B, 'circle-tabs-put'); await drop(`${base}/requests/${danbi}`);

  /* ══════════ 띠 ══════════ */
  await see(B, g1); await B.waitForFunction(() => document.querySelector('#view [data-key="ci-puts"]').textContent.includes('Junseo님이')); const r1 = await row(B, g1); check(/^3월 산행\|간단 모임, 5명\|Junseo님이 신청, (방금|\d+분 전)\|거절\/수락$/.test(r1) && (await putN(B)) === '1' && clean(r1.replace(/\|/g, '')), '띠의 줄: 모임 이름, 종류와 인원, 누가 언제', r1);
  check(await B.$eval(`#view [data-key="cp-put-${g1}"]`, r => [...r.querySelectorAll('.sbtn')].map(b => b.getAttribute('aria-label')).join() === '3월 산행 모임의 넣기 신청 거절,3월 산행 모임의 넣기 신청 수락') && (await tabs(B)).startsWith('모임*'), '버튼의 이름에 어느 모임인지', await tabs(B));
  const ph = await helpText(B, '#view [data-help="circle-puts"]'); check(['모임의 멤버가 모두 그룹에 있을 때 와요', '이름과 인원은 신청할 때의 값이에요', '내 화면에 나오지 않아요', '한 번 알려요'].every(x => ph.includes(x)) && clean(ph), '띠의 도움말', ph); const mh = await helpText(B, '#view [data-help="circle-meets"]'); check(mh.includes('넣기 신청에 적힌 이름과 인원은 볼 수 있어요.'), '[모임] 도움말: 운영진에게 한 줄', mh);
  await noSideScroll(B, '그룹 [모임] 칸(넣기 신청)'); await shots(B, 'circle-puts'); await shotsAt(B, 'circle-puts', 360, 640);
  await J.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(J, cid, 'meets'); check(!(await J.$('#view [data-key="ci-puts"]')) && !(await helpText(J, '#view [data-help="circle-meets"]')).includes('넣기 신청에 적힌') && !!(await J.$(`#view [data-key="cp-mine-${g1}"]`)), '보통 멤버에게는 띠도 그 도움말도 없고, 신청한 사람에게는 ‘넣는 중’ 줄'); await toHub(J);

  /* ══════════ 수락: 내가 들지 않은 모임 ══════════ */
  const at1 = (await asks(cid, g1)).at.timestampValue; await act(B, g1, true); let q = await say(B, '그룹에 넣을까요?'); check(q.includes('3월 산행 모임을 그룹에 넣을까요?') && /간단 모임, 2031년 3월 6일 \(목\), 5명이에요\. 내가 들지 않은 모임이라 그룹 내 공개로 바꾸기 전에는 내 화면에 나오지 않고, 빼는 일은 모임의 주인이나 관리자가 해요\./.test(q) && clean(q), '들지 않은 모임의 수락은 되돌릴 수 없어서 물어봄 (날짜도 여기서)', q); await noSideScroll(B, '수락 확인 창'); await shots(B, 'put-ok-ask'); await shotsAt(B, 'put-ok-ask', 360, 640);
  await press(B, '취소'); await none(B); check((await asks(cid, g1)).at.timestampValue === at1 && (await cir(g1)) === `-|-|등산 모임|${cid}` && !!(await row(B, g1)), '취소하면 그대로');
  await clearT(B); await clearT(J); await act(B, g1, true); await say(B, '넣을까요?'); await okTop(B); await hasToast(B, '3월 산행 모임을 그룹에 넣었어요.'); await noRow(B, g1);
  check((await cir(g1)) === `${cid}|1|등산 모임|` && !(await asks(cid, g1)) && (await raw(`groups/${g1}`)).circleNo.integerValue === '1' && !(await B.$('#view [data-key="ci-puts"]')) && await B.evaluate(c => CR.putCounts[c] === 0, cid), '수락: 서버의 네 칸이 맞고 신청은 없어짐, 띠와 수도 사라짐', await cir(g1));
  await hasToast(J, '3월 산행 모임이 등산 모임 그룹에 들어갔어요. 전에 보낸 초대 링크로는 이제 그룹 사람만 들어올 수 있어요.'); await sleep(600); check((await toasts(J)).length === 1 && await J.evaluate(() => S.hub && !overlays.length && document.querySelector('#toasts .toast button').textContent === '링크 복사' && !loadLS('crputs', null)), '신청한 기기에 한 번 알림 (‘링크 복사’)', await toasts(J)); await shotsAt(J, 'toast-put-in2', 360, 640);
  await J.reload({ waitUntil: 'domcontentloaded' }); await J.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.meta.trips && !FB.meta.trips.fromCache && CR.fresh && S.landed); await sleep(900); check(!(await toasts(J)).length, '다시 켜도 두 번 알리지 않음', await toasts(J));

  /* ══════════ 수락: 내가 든 모임 (부그룹장) · 신청을 보는 중에 다른 운영진이 처리 ══════════ */
  const g2 = await asked('4월 산행', [junseo, seona]); await E.waitForFunction(g => !!groupById(g), {}, g2); await see(E, g2); await see(B, g2); await clearT(E); await act(E, g2, true); await hasToast(E, '4월 산행 모임을 그룹에 넣었어요.'); check(!(await E.evaluate(() => overlays.length)) && (await cir(g2)) === `${cid}|1|등산 모임|` && !!(await E.waitForSelector(`#view [data-key="g-${g2}"]`)), '내가 든 모임은 묻지 않고 바로, 카드가 나타남', await cir(g2));
  await clearT(B); await act(B, g2, true); await say(B, '넣을까요?'); await okTop(B); await hasToast(B, '이미 처리했거나 취소한 신청이에요.'); await noRow(B, g2); check((await cir(g2)) === `${cid}|1|등산 모임|`, '낡은 띠에서 누르면 그렇게 알리고 다시 읽음 (번호는 그대로)', await cir(g2)); await hasToast(J, '4월 산행 모임이'); await clearT(J);
  // 내가 든 모임을 다른 운영진이 넣으면 띠에서도 사라짐
  const g2b = await asked('든 모임', [junseo, seona]); await see(E, g2b); await see(B, g2b); await act(B, g2b, true); await say(B, '넣을까요?'); await okTop(B); await noRow(E, g2b); check(!(await E.$('#view [data-key="ci-puts"]')) && await E.evaluate(c => !CR.putCounts[c], cid), '다른 운영진이 수락한, 내가 든 모임은 다시 읽지 않아도 띠에서 빠짐'); await hasToast(J, '든 모임'); await clearT(J);

  /* ══════════ 거절 · 신청한 기기의 알림 (앱을 닫았다 켠 것도) ══════════ */
  const g3 = await asked('5월 산행', [junseo, 'ru-a']), g4 = await asked('6월 산행', [junseo, 'ru-b']), g5 = await asked('7월 산행', [junseo, 'ru-c']); await toHub(J);
  await see(B, g5); check((await rows(B)) === 3 && (await putN(B)) === '3' && await B.$$eval('#view [data-key^="cp-put-"] .t', e => e.map(x => x.firstChild.textContent).join()) === '5월 산행,6월 산행,7월 산행', '오래 기다린 것부터');
  await act(B, g3, false); q = await say(B, '거절할까요?'); check(q.includes('5월 산행 모임의 넣기 신청을 거절할까요?') && q.includes('모임은 그대로 있고 그룹에는 들어오지 않아요. 다시 넣으려면 모임의 주인이나 관리자가 새로 신청해야 해요.') && clean(q), '거절도 물어봄', q); await noSideScroll(B, '거절 확인 창'); await shots(B, 'put-no-ask'); await shotsAt(B, 'put-no-ask', 360, 640);
  await clearT(B); await okTop(B); await hasToast(B, '5월 산행 모임의 넣기 신청을 거절했어요.'); await noRow(B, g3); check((await cir(g3)) === '-|-||' && !(await asks(cid, g3)) && (await rows(B)) === 2 && (await putN(B)) === '2', '거절: 모임의 두 칸이 비고 신청은 없어짐', await cir(g3));
  await hasToast(J, '5월 산행 모임은 등산 모임 그룹에 들어가지 않았어요. 신청이 거절됐거나 다른 관리자가 그만뒀어요.'); await sleep(800); check((await toasts(J)).length === 1 && !(await asks(cid, g3)), '신청한 기기에 한 번 알림, 신청을 다시 올리지 않음', await toasts(J)); await shotsAt(J, 'toast-put-out', 360, 640); await clearT(J);
  await J.goto('about:blank'); await act(B, g4, false); await say(B, '거절할까요?'); await okTop(B); await noRow(B, g4); await act(B, g5, true); await say(B, '넣을까요?'); await okTop(B); await noRow(B, g5);
  await J.goto(`${BASE}?emu&as=junseo`, { waitUntil: 'domcontentloaded' }); await signedIn(J); await hasToast(J, '6월 산행 모임은 등산 모임 그룹에 들어가지 않았어요.'); await hasToast(J, '7월 산행 모임이 등산 모임 그룹에 들어갔어요.'); check(await J.evaluate(() => !loadLS('crputs', null)), '앱을 닫아 둔 사이에 끝난 것도 켤 때 한 번 알림', await toasts(J)); await clearT(J);

  /* ══════════ 넣기 창을 보는 중에 수락됨 · 스스로 그만둠 ══════════ */
  const g6 = await asked('8월 산행', [junseo, 'ru-a']); await start(J, g6, '수락하면'); await see(B, g6); await clearT(J); await act(B, g6, true); await say(B, '넣을까요?'); await okTop(B); await noRow(B, g6); await none(J); await hasToast(J, '8월 산행 모임이 등산 모임 그룹에 들어갔어요.'); await sleep(600); check((await toasts(J)).length === 1, '넣기 창을 보는 중에 수락되면 창이 닫히고 알림은 하나', await toasts(J)); await clearT(J);
  const g7 = await asked('9월 산행', [junseo, 'ru-a']); await see(B, g7); await start(J, g7, '수락하면'); await press(J, '넣기 그만두기'); await say(J, '그만둘까요?'); await okTop(J); await hasToast(J, '넣기를 그만뒀어요.'); await none(J); await sleep(600); check((await toasts(J)).length === 1 && await J.evaluate(() => !loadLS('crputs', null)), '스스로 그만두면 ‘들어가지 않았어요’는 없음', await toasts(J));
  await clearT(B); await act(B, g7, false); await say(B, '거절할까요?'); await okTop(B); await hasToast(B, '이미 처리했거나 취소한 신청이에요.'); await noRow(B, g7); check(!(await B.$('#view [data-key="ci-puts"]')), '그사이 취소한 신청을 거절하면 그렇게 알림');
  /* ══════════ 거절된 모임을 다시 신청 · 운영진이 자기 신청을 띠에서 수락 ══════════ */
  await start(J, g3); await press(J, '넣기 신청'); await hasToast(J, '넣기 신청을 보냈어요.'); await none(J); const a3 = await hasAsk(cid, g3); await clearT(J); await see(B, g3); check((await cir(g3)) === `-|-|등산 모임|${cid}` && a3.no.integerValue === '1' && a3.by.stringValue === junseo && (await rows(B)) === 1, '거절된 모임도 다시 신청할 수 있음', a3);
  await clearT(B); await act(B, g3, true); await say(B, '넣을까요?'); await okTop(B); await noRow(B, g3); check((await cir(g3)) === `${cid}|1|등산 모임|` && !(await asks(cid, g3)), '다시 신청한 것을 수락하면 들어감', await cir(g3)); await hasToast(J, '5월 산행 모임이 등산 모임 그룹에 들어갔어요.'); await sleep(600); check((await toasts(J)).length === 1, '이번에는 들어갔다고 한 번 알림', await toasts(J)); await clearT(J);
  const gb = await moim(B, '보라의 산행', [bora, 'ru-z']); names['ru-z'] = '지지'; await start(B, gb); await press(B, '넣기 준비'); await winHas(B, '들어오면 넣을 수 있어요'); await closeSheets(B); await clearT(B); await patch(base, { memberUids: [...all, 'ru-z'] }); await hasAsk(cid, gb); await hasToast(B, '이제 보라의 산행 모임을 넣을 수 있어요.'); await see(B, gb); const rb = await row(B, gb), pb = await B.evaluate(g => (lsObj('crputs')[g] || {}).c, gb); check(/^보라의 산행\|간단 모임, 2명\|내가 신청, /.test(rb) && pb === cid, '운영진의 앱이 올린 신청은 띠에 ‘내가 신청’', [rb, pb]);
  await clearT(B); await act(B, gb, true); await hasToast(B, '보라의 산행 모임을 그룹에 넣었어요.'); await noRow(B, gb); await sleep(900); check((await toasts(B)).join() === '보라의 산행 모임을 그룹에 넣었어요.' && (await cir(gb)) === `${cid}|1|등산 모임|` && await B.evaluate(g => !lsObj('crputs')[g], gb), '자기 신청을 띠에서 수락하면 알림은 하나이고 기기의 기록도 지워짐', await toasts(B)); await clearT(B); await patch(base, { memberUids: all });

  /* ══════════ 수락하기 전에 그룹 밖 사람이 모임에 들어옴 ══════════ */
  const g8 = await asked('10월 산행', [junseo, 'ru-a']); await see(B, g8); const in8 = `${(await J.evaluate(g => inviteURL(groupById(g)), g8)).replace(/^[^?]*/, BASE)}&emu`; await D.goto(in8, { waitUntil: 'domcontentloaded' }); await signedIn(D); await until(async () => (await doc(`groups/${g8}`)).memberUids.includes(danbi), '초대 링크로 들어오기'); check(!new URL(in8).searchParams.get('c') && (await doc(`groups/${g8}`)).memberUids.join() === [junseo, 'ru-a', danbi].join() && (await cir(g8)) === `-|-|등산 모임|${cid}`, '넣는 중인 모임에는 그룹 밖 사람도 초대 링크로 바로 들어옴', await cir(g8)); await D.waitForFunction(g => !!groupById(g), {}, g8); await D.evaluate(g => { if (S.hub || S.trip !== g) openGroup(g); }, g8); await D.waitForSelector('#view [data-key="hm-put"]');
  await clearT(B); await quietDenied(async () => { await act(B, g8, true); await say(B, '넣을까요?'); await okTop(B); await hasToast(B, '모임 멤버가 바뀌어서 지금은 넣을 수 없어요.'); }); await noRow(B, g8); check((await cir(g8)) === `-|-|등산 모임|${cid}` && !(await asks(cid, g8)), '수락이 거절되고 신청만 없어짐, 모임은 준비 중 그대로', await cir(g8));
  check((await text(D, '#view [data-key="hm-put"]')).includes('등산 모임 그룹 참가 신청'), '새로 들어온 사람의 홈에 참가 신청 줄'); await sleep(500); check(!(await toasts(J)).some(t => t.includes('10월 산행')), '준비가 이어지므로 신청한 사람에게 끝났다고 알리지 않음', await toasts(J));
  await clearT(J); await patch(base, { memberUids: [...all, danbi] }); await hasAsk(cid, g8); await hasToast(J, '10월 산행 모임의 넣기 신청을 보냈어요.'); check((await asks(cid, g8)).count.integerValue === '3', '그 사람이 그룹에 들면 앱을 다시 켜지 않아도 새 신청이 감'); await D.waitForFunction(() => !document.querySelector('#view [data-key="hm-put"]')); await clearT(J);

  /* ══════════ 그룹 이름이 막 바뀜 → 새 이름으로 한 번 더 ══════════ */
  await see(B, g8); await B.evaluate(() => { CR.off(); }); await patch(base, { name: '산악회' }); await clearT(B); await quietDenied(async () => { await act(B, g8, true); await say(B, '넣을까요?'); await okTop(B); await hasToast(B, '10월 산행 모임을 그룹에 넣었어요.'); }); check((await cir(g8)) === `${cid}|1|산악회|`, '이름이 막 바뀐 그룹: 새 이름으로 다시 보내 넣음', await cir(g8));
  await B.reload({ waitUntil: 'domcontentloaded' }); await B.waitForFunction(c => circleById(c) && circleById(c).name === '산악회', {}, cid); await patch(base, { name: '등산 모임' }); await B.waitForFunction(c => circleById(c).name === '등산 모임', {}, cid); await hasToast(J, '10월 산행 모임이'); await clearT(J);

  /* ══════════ 지워진 모임의 신청 · 연결 문제 ══════════ */
  const g9 = await asked('지울 모임', [junseo, 'ru-a']), g10 = await asked('남길 모임', [junseo, 'ru-a']); await see(B, g10); await drop(`groups/${g9}`); await clearT(B); await quietDenied(async () => { await act(B, g9, false); await say(B, '거절할까요?'); await okTop(B); await hasToast(B, '지울 모임의 넣기 신청을 거절했어요.'); }); check(!(await asks(cid, g9)) && !(await raw(`groups/${g9}`)) && (await rows(B)) === 1, '이미 지워진 모임의 신청도 치울 수 있고 모임이 되살아나지 않음');
  await B.evaluate(() => { const real = window.__realF = FB.F; FB.F = { ...real, runTransaction: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; }); await clearT(B); await act(B, g10, true); await say(B, '넣을까요?'); await okTop(B); await hasToast(B, '넣기 신청을 수락하지 못했어요'); await B.waitForFunction(() => !CR.doing.size); await B.evaluate(() => { FB.F = window.__realF; }); check(!!(await asks(cid, g10)) && (await row(B, g10)).endsWith('거절/수락'), '연결이 끊기면 신청을 건드리지 않고 다시 누를 수 있음', await row(B, g10));
  await clearT(B); await B.evaluate(() => { const real = window.__realF = FB.F; FB.F = { ...real, getDocsFromServer: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; CR.puts = { cid: '', list: null }; return loadCirclePuts(curCircle(), { force: true }); }); await B.waitForSelector('#view [data-key="cp-err"]'); check((await text(B, '#view [data-key="cp-err"]')) === '넣기 신청을 불러오지 못했어요.', '읽지 못하면 그렇게 적음'); await noSideScroll(B, '넣기 신청(오류)'); await shots(B, 'circle-puts-err'); await B.evaluate(() => { FB.F = window.__realF; }); await tap(B, '#view [data-action="circle-puts"]'); await B.waitForSelector(`#view [data-key="cp-put-${g10}"]`); check((await rows(B)) === 1, '다시 시도하면 나옴');

  /* ══════════ 신청한 사람을 그룹에서 내보냄 → 그 사람의 신청도 ══════════ */
  await toHub(J); await clearT(J); await B.evaluate((c, u) => { kickFromCircle(c, u, 'Junseo님'); }, cid, junseo); q = await say(B, '내보'); await okTop(B); await until(async () => !(await doc(base)).memberUids.includes(junseo), '내보내기'); await until(async () => !(await asks(cid, g10)), '내보낸 사람의 신청'); await noRow(B, g10); check((await cir(g10)) === `-|-|등산 모임|${cid}`, '내보낸 사람이 올린 넣기 신청이 없어지고 띠에서도 빠짐', await cir(g10)); await closeSheets(B);
  await J.waitForFunction(c => !circleById(c), {}, cid); await J.evaluate(g => openGroup(g), g10); await J.waitForSelector('#view [data-key="hm-put"]'); check(true, '내보내진 주인의 홈에는 참가 신청 줄'); await toHub(J); await patch(base, { memberUids: [...all, danbi] }); await hasAsk(cid, g10); await B.evaluate(() => loadCirclePuts(curCircle(), { force: true })); await B.waitForSelector(`#view [data-key="cp-put-${g10}"]`); check(true, '다시 들면 신청이 다시 감'); await act(B, g10, false); await say(B, '거절할까요?'); await okTop(B); await noRow(B, g10);

  /* ══════════ 많이 쌓임: 오래된 30개까지, 처리하면 이어서 읽음 ══════════ */
  const t0 = Date.now() - 864e5; for (let i = 0; i < 32; i++) await patch(`${base}/asks/many-${String(i).padStart(2, '0')}`, { name: i === 1 ? '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노도로모보소오조초코토' : `모임 ${i + 1}`, kind: 'trip', date: '', count: 3, no: 1, by: 'ru-a', byName: '루아', at: new Date(t0 + i * 1000) });
  await see(B, 'many-00'); await B.evaluate(() => refreshCircleCounts({ age: 0 })); await B.waitForFunction(c => CR.putCounts[c] === 32, {}, cid); await sleep(300); check((await rows(B)) === 30 && (await putN(B)) === '32' && !(await row(B, 'many-30')), '서른 개까지 보이고 수는 모두 셈', [await rows(B), await putN(B)]); await B.waitForFunction(() => document.querySelector('#view [data-key="cp-put-many-00"]').textContent.includes('탈퇴한 사람이 신청')); check(/^모임 1\|여행, 3명\|탈퇴한 사람이 신청, (어제|\d+시간 전|1일 전)/.test(await row(B, 'many-00')), '프로필이 없는 사람의 신청', await row(B, 'many-00')); await noSideScroll(B, '넣기 신청(긴 이름)'); await shotsAt(B, 'circle-puts-many', 360, 640);
  await quietDenied(async () => { await act(B, 'many-00', false); q = await say(B, '거절할까요?'); await okTop(B); await B.waitForSelector('#view [data-key="cp-put-many-30"]'); }); check((await rows(B)) === 30 && (await putN(B)) === '31' && !(await row(B, 'many-00')), '하나를 처리하면 다음 것이 이어서 나옴', [await rows(B), await putN(B)]);
  for (let i = 1; i < 32; i++) await drop(`${base}/asks/many-${String(i).padStart(2, '0')}`);

  /* ══════════ 내 모임을 거치지 않고 모임이 바로 열린 운영진에게 한 번 알림 ══════════ */
  const own = await moim(B, '보라네', [bora]); const g11 = await asked('11월 산행', [junseo, 'ru-a']); await B.evaluate(g => openGroup(g), own); await sleep(300); await B.reload({ waitUntil: 'domcontentloaded' }); await hasToast(B, '등산 모임 그룹에 넣기 신청 1개가 기다리고 있어요.'); await B.evaluate(() => [...document.querySelectorAll('#toasts .toast')].find(t => t.textContent.includes('넣기 신청')).querySelector('button').click()); await inCircle(B, cid, 'meets'); await B.waitForSelector(`#view [data-key="cp-put-${g11}"]`); check(true, '켤 때 한 번 알리고 ‘보기’는 [모임] 칸으로'); await clearT(B);

  /* ══════════ 넣은 뒤 그룹 밖 사람: 넣기 전의 링크 · 받은 초대 · 승인 요청 ══════════ */
  await patch(base, { memberUids: all }); await D.waitForFunction(c => !circleById(c), {}, cid); await toHub(D);
  const old = `${(await J.evaluate(g => inviteURL(groupById(g)), g11)).replace(/^[^?]*/, BASE)}&emu`; check(!new URL(old).searchParams.get('c'), '넣기 전의 링크에는 그룹이 없음', old); const code = (await raw(`groups/${g11}`)).inviteCode.stringValue;
  await patch(`groups/${g11}`, { joinMode: { friends: 'approval' } }); await patch(`groups/${g11}/requests/${danbi}`, { name: 'Danbi', photo: '', at: new Date() }); await patch(`users/${danbi}/inbox/${g11}`, { groupName: '11월 산행', kind: 'meetup', code, fromUid: junseo, fromName: 'Junseo', fromPhoto: '', at: new Date() }); await D.waitForFunction(g => FR.inbox.some(i => i.gid === g), {}, g11);
  await act(B, g11, true); await say(B, '넣을까요?'); await okTop(B); await noRow(B, g11); await J.waitForFunction(g => !!groupById(g).circle, {}, g11);
  await quietDenied(async () => { await tap(D, `#view [data-action="inbox-join"][data-gid="${g11}"]`); await hasToast(D, '초대가 만료됐거나 그룹에 든 모임이에요. 새 초대를 받아 주세요.'); }); check(!(await doc(`groups/${g11}`)).memberUids.includes(danbi), '넣기 전에 받은 초대로는 들어오지 못하고 그렇게 알림');
  await quietDenied(async () => { await D.goto(old, { waitUntil: 'domcontentloaded' }); await hasToast(D, '초대 링크가 만료됐거나 그룹에 든 모임이에요. 새 링크를 받아 주세요.'); }); check(!(await doc(`groups/${g11}`)).memberUids.includes(danbi), '넣기 전의 링크로도');
  const now = `${(await J.evaluate(g => inviteURL(groupById(g)), g11)).replace(/^[^?]*/, BASE)}&emu`; await quietDenied(async () => { await D.goto(now, { waitUntil: 'domcontentloaded' }); await say(D, '먼저 들어가야 해요'); }); check(new URL(now).searchParams.get('c') === cid && (await topText(D)).includes('등산 모임') && !!(await D.$('.ov.open [data-cq="send"]')), '새 링크를 받으면 참가 신청부터 할 수 있음', await topText(D)); await closeSheets(D);
  await J.evaluate(g => openJoinMode(g), g11); await J.waitForSelector(`.ov.open [data-jr-ok="${danbi}"]`); check(await J.$eval(`.ov.open [data-key="jr-${danbi}"]`, (e, u) => e.textContent.includes('지금 그룹에 없는 사람이에요') && e.querySelector(`[data-jr-ok="${u}"]`).disabled && !e.querySelector(`[data-jr-no="${u}"]`).disabled, danbi), '기다리던 승인 요청: 그룹에 없는 사람이라고 적고 수락은 꺼짐'); await closeSheets(J);

  /* ══════════ 화면을 속인 수락 · 거절 ══════════ */
  await clearT(J); const g12 = await asked('12월 산행', [junseo, 'ru-a']);
  await quietDenied(async () => {
    const f = (c, g, m, delFirst) => { const { F, db } = FB, b = F.writeBatch(db); if (m) b.update(tripRef(g), m); if (delFirst) b.delete(circleSub(c, 'asks', g)); return b.commit().then(() => 'ok', e => e.code); };
    const put = { circle: cid, circleNo: 1, circleName: '등산 모임', circleAsk: '' }, out = {
      '신청한 사람이 스스로 수락': await J.evaluate(f, cid, g12, put, true), '신청을 남긴 수락': await B.evaluate(f, cid, g12, put, false), '번호를 건너뛴 수락': await B.evaluate(f, cid, g12, { ...put, circleNo: 2 }, true), '다른 칸을 섞은 수락': await B.evaluate(f, cid, g12, { ...put, 이름: '몰래' }, true), '신청을 남긴 거절': await B.evaluate(f, cid, g12, { circleAsk: '', circleName: '' }, false),
      '들지 않은 모임 읽기': await B.evaluate(g => FB.F.getDocFromServer(tripRef(g)).then(() => 'ok', e => e.code), g12), '보통 멤버의 목록 읽기': await J.evaluate(c => FB.F.getDocsFromServer(FB.F.collection(FB.db, CIRCLES, c, 'asks')).then(() => 'ok', e => e.code), cid) };
    check(Object.values(out).every(x => x === 'permission-denied') && (await cir(g12)) === `-|-|등산 모임|${cid}` && !!(await asks(cid, g12)), '화면을 속인 수락과 거절, 읽기는 서버가 모두 거절', out);
  });
  // 부그룹장에서 막 빠졌는데 화면이 아직 모름: 띠에서 눌러도 서버는 그대로
  await see(E, g12); await E.evaluate(() => { CR.off(); }); const at12 = (await asks(cid, g12)).at.timestampValue; await patch(base, { admins: [] }); await clearT(E); await quietDenied(async () => { await act(E, g12, true); await say(E, '넣을까요?'); await okTop(E); await hasToast(E, '그사이 바뀌었어요. 다시 확인해 주세요.'); }); check((await asks(cid, g12) || { at: {} }).at.timestampValue === at12 && (await cir(g12)) === `-|-|등산 모임|${cid}` && (await toasts(E)).length === 1, '더는 운영진이 아니면 그렇게 알리고 신청과 모임은 그대로', [await cir(g12), await toasts(E)]);
  for (const c of [ctxB, ctxE, ctxJ, ctxD]) await c.close();
}

/* ══════════════════ ⑬ 끝내는 길: 넣는 중인 모임과 그룹이 지워지거나, 신청한 사람이 나가거나 탈퇴함 · 오가는 순서와 ‘뒤로’ · 거절될 쓰기를 멤버로 보지 않음 ══════════════════
 * 라온(Raon, 그룹장) · 별(Byeol, 모임 주인) · 미래(Mirae, 모임 관리자이자 신청한 사람, 탈퇴함) · 온유(Onyu, 모임 주인이었다가 그룹에서 나감) */
async function closes(h) {
  const { BASE, check, tap, sheetReady, onHub, toHub, signedIn, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, press, opened } = formKit(h);
  const { names, moim, openSet, set, win, none, start, cir, asks, hasAsk, say } = putKit(h);
  const [[R, raon, ctxR], [Q, byeol, ctxQ], [P, mirae, ctxP], [W, onyu, ctxW]] = [await login('raon'), await login('byeol'), await login('mirae'), await login('onyu')];
  Object.assign(names, { [raon]: 'Raon', [byeol]: 'Byeol', [mirae]: 'Mirae', [onyu]: 'Onyu', 'cl-x': '없는이' });
  const cid = await R.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`, folk = (...u) => patch(base, { memberUids: [raon, ...u] });
  await folk(byeol, mirae, onyu); for (const p of [Q, P, W]) await p.waitForFunction(c => !!circleById(c), {}, cid);
  /** p 의 앱이 넣기 신청을 올림 */
  const put = async (p, g) => { await p.waitForFunction(g => groupById(g) && canManage(groupById(g)), {}, g); const r = await p.evaluate((g, c) => prepCircle(g, c, true), g, cid); if (r !== 'ok') throw new Error(`넣기 신청을 못 올림: ${JSON.stringify(r)}`); await hasAsk(cid, g); };
  const by = async g => ((await asks(cid, g)) || { by: {} }).by.stringValue || '', left = async () => (await h.restList(`${base}/asks`)).length;

  /* ══════════ 그룹과 모임을 오가는 순서와 ‘뒤로’ ══════════ */
  const spot = () => R.evaluate(() => ({ hub: S.hub, c: S.circle, st: history.state })), back = () => R.evaluate(() => history.back());
  const cB = await R.evaluate(() => createCircle('바둑')), A = cid, mA = await moim(R, '산에 든 모임'), mB = await moim(R, '바둑에 든 모임'), alone = await moim(R, '혼자인 모임'), alone2 = await moim(R, '또 혼자인 모임');
  await patch(`groups/${mA}`, { circle: A, circleNo: 1, circleName: '등산 모임' }); await patch(`groups/${mB}`, { circle: cB, circleNo: 1, circleName: '바둑' }); await R.waitForFunction((a, b) => groupById(a).circle && groupById(b).circle, {}, mA, mB);
  const calm = () => R.waitForFunction(() => !backDone && !skipPops && !overlays.length);
  const enter = async (g, c = '') => { await R.evaluate((g, c) => openGroup(g, { circle: c }), g, c); await R.waitForFunction(g => !S.hub && S.trip === g, {}, g); await sleep(120); await calm(); };
  /** 차례대로 열고 ‘뒤로’를 눌러 지나는 곳: 모임 이름 · 그룹 이름 · 내 모임. 내 모임에 오면 그 자리에 그룹도 모임도 남지 않아야 함 */
  const walk = async (...steps) => {
    await R.evaluate(() => { if (!S.hub) goHub(); }); await sleep(250); if (await R.evaluate(() => !!S.circle)) { await tap(R, '#back'); } await onHub(R); await R.waitForFunction(() => !S.circle); await sleep(150); await calm();
    const clean = await spot(); if (clean.st && (clean.st.c || clean.st.g)) return `시작부터 남음 ${JSON.stringify(clean)}`;
    if (!steps.length) return '';
    for (const s of steps) await s();
    const seen = [];
    for (let i = 0; i < 6; i++) {
      await back(); await sleep(250); await calm();
      const x = await R.evaluate(() => (S.hub ? (S.circle ? circleById(S.circle).name : '내 모임') : curTrip().이름)); seen.push(x);
      if (x === '내 모임') break;
    }
    const e = await spot(); return seen.join(' > ') + (e.st && (e.st.c || e.st.g) ? ` (남음 ${JSON.stringify(e.st)})` : '');
  };
  const see = c => async () => { await R.evaluate(c => showCircle(c, { tab: 'meets' }), c); await inCircle(R, c, 'meets'); }, inA = () => enter(mA, A), inB = () => enter(mB, cB), lone = () => enter(alone), lone2 = () => enter(alone2);
  const went = {
    '그룹 > 모임': [await walk(see(A), inA), '등산 모임 > 내 모임'],
    '그룹의 모임 > 혼자인 모임': [await walk(see(A), inA, lone), '내 모임'],
    '그룹의 모임 > 혼자 > 또 혼자': [await walk(see(A), inA, lone, lone2), '내 모임'],
    '혼자 > 그룹의 모임': [await walk(lone, inA), '등산 모임 > 내 모임'],
    '그룹의 모임 > 혼자 > 그 모임': [await walk(see(A), inA, lone, inA), '등산 모임 > 내 모임'],
    '그룹의 모임 > 다른 그룹의 모임': [await walk(see(A), inA, inB), '바둑 > 내 모임'],
    '그룹의 모임 > 다른 그룹의 모임 > 혼자': [await walk(see(A), inA, inB, lone), '내 모임'],
    '그룹의 모임 > 다른 그룹의 모임 > 처음 그룹의 모임': [await walk(see(A), inA, inB, inA), '등산 모임 > 내 모임'],
    '혼자 > 다른 그룹 화면 > 그 모임': [await walk(lone, () => R.evaluate(c => goCircle(c, 'meets'), cB), inB), '바둑 > 내 모임'],
    '그룹 화면 > 다른 그룹 화면': [await walk(see(A), see(cB)), '내 모임']
  };
  check(Object.values(went).every(([a, b]) => a === b), '그룹의 모임, 그룹 없는 모임, 다른 그룹의 모임을 어떤 순서로 오가도 ‘뒤로’는 그룹에 한 번, 내 모임에 한 번', Object.entries(went).filter(([, [a, b]]) => a !== b));
  // 곧바로 잇달아 열어도 (history 를 걷는 동안)
  const quick = await walk(see(A), inA, async () => { await R.evaluate((l, b, c) => { openGroup(l); openGroup(b, { circle: c }); }, alone, mB, cB); await sleep(500); await calm(); }); check(quick === '바둑 > 내 모임', '걷는 사이에 이어서 열어도', quick);
  // 다른 그룹의 모임에서 돌아온 그 그룹 화면에서 창을 ‘뒤로’로 닫음
  await walk(); await see(A)(); await inA(); await inB(); await back(); await inCircle(R, cB, 'meets'); await calm(); await tap(R, '#set-btn'); await say(R, '그룹 설정'); await back(); await R.waitForFunction(() => !overlays.length && !document.querySelector('.ov')); await sleep(200); const s1 = await spot();
  check(s1.hub && s1.c === cB && s1.st && s1.st.c === cB && !s1.st.g, '다른 그룹의 모임에서 돌아온 그룹 화면에서 창을 ‘뒤로’로 닫으면 그 그룹 그대로', s1);
  // 모임 안에 있는 동안 그 그룹이 내 목록에서 없어짐
  await walk(); await see(cB)(); await inB(); await patch(`circles/${cB}`, { memberUids: [mirae], owner: mirae }); await R.waitForFunction(c => !circleById(c) && !S.circle, {}, cB); await back(); await onHub(R); await sleep(300); await calm(); const s2 = await spot();
  check(s2.hub && !(s2.st && (s2.st.c || s2.st.g)), '모임 안에 있는 동안 그룹이 없어지면 ‘뒤로’ 한 번에 내 모임, 남는 자리 없음', s2);
  // 보던 그룹이 없어짐
  await patch(`circles/${cB}`, { memberUids: [mirae, raon] }); await R.waitForFunction(c => !!circleById(c), {}, cB); await see(cB)(); await patch(`circles/${cB}`, { memberUids: [mirae] }); await hasToast(R, '바둑 그룹이 지워졌거나 멤버에서 빠졌어요.'); await onHub(R); await sleep(300); await calm(); const s3 = await spot();
  check(s3.hub && !(s3.st && s3.st.c), '보던 그룹이 없어져 내 모임으로 와도 남는 자리 없음', s3); await clearT(R);

  /* ══════════ 그룹 없는 모임을 연 채 지움: 그 모임의 자리도 남지 않음 ══════════ */
  const wipe = async (p, g) => { await openSet(p, g); await tap(p, '.ov.open [data-act="trip"]'); await sheetReady(p, '.ov.open [data-del]'); await tap(p, '.ov.open [data-del]'); await say(p, '모임을 지울까요?'); await press(p, '모임 지우기'); await hasToast(p, '모임을 지웠어요.'); await p.waitForFunction(() => !overlays.length && !backDone && !skipPops && !document.querySelector('.ov')); await sleep(400); await clearT(p); };
  const at0 = p => p.evaluate(() => ({ hub: S.hub, c: S.circle, t: S.hub ? '' : S.trip, st: history.state })), bare = x => x.hub && !x.c && !(x.st && (x.st.g || x.st.c));
  await walk(); const gone1 = await moim(R, '지울 혼자 모임'); await toHub(R); await calm(); await enter(gone1); await wipe(R, gone1); await onHub(R); const s4 = await at0(R); await enter(alone); await back(); await sleep(300); await calm(); const s5 = await at0(R);
  check(bare(s4) && bare(s5) && !(await raw(`groups/${gone1}`)), '연 모임을 지워 내 모임으로 와도 남는 자리가 없고, 다음 모임에서 ‘뒤로’ 한 번에 내 모임', [s4, s5]);
  // 지운 뒤 하나만 남아 그 모임이 바로 열리는 사람 · 다른 관리자가 지운 것처럼 보던 모임이 없어짐
  const solo = await moim(W, '온유의 남는 모임'), gone2 = await moim(W, '온유의 지울 모임'); await toHub(W); await W.evaluate(g => openGroup(g), gone2); await opened(W, '온유의 지울 모임'); await wipe(W, gone2); await opened(W, '온유의 남는 모임'); const s6 = await at0(W); await W.evaluate(() => history.back()); await onHub(W); await sleep(300); const s7 = await at0(W);
  check(s6.t === solo && !s6.hub && bare(s7), '지운 뒤 하나 남은 모임이 바로 열려도 ‘뒤로’ 한 번에 내 모임, 남는 자리 없음', [s6, s7]);
  const gone3 = await moim(R, '사라질 혼자 모임'); await toHub(R); await calm(); await enter(gone3); await drop(`groups/${gone3}`); await onHub(R); await sleep(400); await calm(); const s8 = await at0(R); check(bare(s8), '보던 모임을 다른 사람이 지워도 남는 자리 없음', s8); await clearT(R);
  // 창이 열린 동안 모임이 없어짐: 창이 닫힌 다음에 걷음. 멤버 창에서 나가기 · 주인이 넘기고 나가기 · 일정 폼을 연 채 없어진 모임(‘뒤로’와 닫기 버튼)
  const settled = async () => { await R.waitForFunction(() => !overlays.length && !document.querySelector('.ov')); await onHub(R); await sleep(400); await calm(); const a = await at0(R); await enter(alone); await back(); await sleep(300); await calm(); const b = await at0(R); await toHub(R); await calm(); await clearT(R); return [a, b]; };
  const quit = await moim(Q, '나갈 별의 모임', [byeol, raon]); await R.waitForFunction(g => !!groupById(g), {}, quit); await walk(); await enter(quit); await R.evaluate(() => openMembers()); await sheetReady(R, '.ov.open [data-leave]'); await tap(R, '.ov.open [data-leave]'); await say(R, '이 모임에서 나갈까요?'); await press(R, '나가기'); await hasToast(R, '모임에서 나갔어요.');
  const s9 = await settled(); check(s9.every(bare) && (await doc(`groups/${quit}`)).memberUids.join() === byeol, '멤버 창에서 나가도 남는 자리가 없고, 다음 모임에서 ‘뒤로’ 한 번에 내 모임', s9);
  const give = await moim(R, '넘길 라온의 모임', [raon, byeol]); await walk(); await enter(give); await R.evaluate(() => openMembers()); await sheetReady(R, '.ov.open [data-leave]'); await tap(R, '.ov.open [data-leave]'); await say(R, '새 주인 고르기'); await tap(R, `.ov.open [data-m="${byeol}"]`); await say(R, 'Byeol님에게 넘기고 나갈까요?'); await press(R, '넘기고 나가기'); await hasToast(R, 'Byeol님에게 주인을 넘기고 나갔어요.');
  const s10 = await settled(), dG = await doc(`groups/${give}`); check(s10.every(bare) && dG.owner === byeol && dG.memberUids.join() === byeol, '주인을 넘기고 나가도 남는 자리 없음', s10);
  for (const [how, close] of [['‘뒤로’로', back], ['닫기 버튼으로', () => tap(R, '.ov.open [data-close].x')]]) {
    const g = await moim(R, '폼을 연 채 사라질 모임'); await toHub(R); await calm(); await enter(g); await R.evaluate(() => openForm('일정')); await sheetReady(R, '.ov.open form[data-form="edit"]'); await drop(`groups/${g}`); await R.waitForFunction(() => S.hub); await sleep(300);
    check(await R.evaluate(() => overlays.length === 1 && history.state.ov === 1), `모임이 없어져도 열어 둔 폼은 그대로 (${how} 닫기 전)`); await close(); const s = await settled(); check(s.every(bare), `열어 둔 폼을 ${how} 닫으면 없어진 모임의 자리도 걷음`, s);
  }

  /* ══════════ 아직 서버가 받지 않은 쓰기로 목록에 보이는 모임은 ‘이미 멤버’가 아님 ══════════ */
  const cG = await Q.evaluate(() => createCircle('밴드')), gG = await moim(Q, '봄 합주'); await patch(`groups/${gG}`, { circle: cG, circleNo: 1, circleName: '밴드' }); await Q.waitForFunction(g => groupById(g).circle, {}, gG);
  const url = `${(await Q.evaluate(g => inviteURL(groupById(g)), gG)).replace(/^[^?]*/, BASE)}&emu`;
  await quietDenied(async () => { await P.goto(url, { waitUntil: 'domcontentloaded' }); await say(P, '먼저 들어가야 해요'); await press(P, '참가 신청 보내기'); await hasToast(P, '참가 신청을 보냈어요.'); }); await none(P); await signedIn(P); await P.waitForFunction(c => CR.loaded && CR.reqsLoaded && !!CR.reqs[c] && !!CR.reqs[c].meets, {}, cG);
  await P.evaluate((g, c) => { // 거절될 가입 쓰기의 사본이 목록에 잠깐 보이는 것을 흉내: runMeets 가 도는 동안만
    window.__seen = 0; const ghost = { id: g, pending: true, data: { 이름: '봄 합주', kind: 'meetup', owner: 'x', admins: [], memberUids: [myUid()], people: {}, circle: c, circleName: '밴드' } };
    const real = FB.F; FB.F = { ...real, getDocFromServer: async ref => { const q = await real.getDocFromServer(ref); if (ref.path === `users/${myUid()}` && CR.meeting.has(c) && !window.__seen++) { FB.tripDocs = FB.tripDocs.concat(ghost); S.data.여행 = S.data.여행.concat({ ...ghost.data, id: g, 여행: g }); setTimeout(() => { FB.tripDocs = FB.tripDocs.filter(d => d !== ghost); S.data.여행 = S.data.여행.filter(t => t.id !== g || isJoined(g)); }, 700); } return q; } };
  }, gG, cG);
  await drop(`circles/${cG}/requests/${mirae}`); await patch(`circles/${cG}`, { memberUids: [byeol, mirae] }); // 수락 한 묶음과 같은 모양
   await P.waitForFunction(() => window.__seen > 0); await P.waitForFunction(c => !CR.meeting.has(c) && !CR.reqs[c], {}, cG); await sleep(500);
  const mG = (await doc(`groups/${gG}`)).memberUids; check(mG.includes(mirae), '수락된 순간 거절될 쓰기로 목록에 보여도, 서버의 멤버가 될 때까지 들어가기를 끝내지 않음', mG); await clearT(P); await toHub(P);

  /* ══════════ 넣는 중인 모임을 지움 · 모임만 지워지고 남은 신청 ══════════ */
  const g1 = await moim(W, '지울 산행', [onyu, byeol]); await put(W, g1); await toHub(W); await W.evaluate(() => { const real = window.__realF = FB.F; window.__del = []; FB.F = { ...real, writeBatch: db => { const b = real.writeBatch(db), d = [], o = b.delete.bind(b), c = b.commit.bind(b); b.delete = r => { d.push(r.path.split('/')[0]); return o(r); }; b.commit = () => { window.__del.push(d.join()); return c(); }; return b; }, deleteDoc: r => { window.__del.push(`한 장 ${r.path.split('/')[0]}`); return real.deleteDoc(r); } }; });
  check(await W.evaluate(g => deleteTrip(g), g1), '넣는 중인 모임을 지울 수 있음'); const del = await W.evaluate(() => { FB.F = window.__realF; return window.__del; });
  check(!(await raw(`groups/${g1}`)) && !(await asks(cid, g1)) && del.includes('groups,circles'), '모임을 지우면 넣기 신청이 같은 묶음에서 없어짐', del); await toHub(W);
  const g0 = await moim(W, '그냥 산행'); await W.evaluate(() => { const real = window.__realF = FB.F; window.__del = []; FB.F = { ...real, deleteDoc: r => { window.__del.push(r.path.split('/')[0]); return real.deleteDoc(r); }, writeBatch: db => { const b = real.writeBatch(db), o = b.delete.bind(b); b.delete = r => { window.__del.push(`묶음 ${r.path.split('/')[0]}`); return o(r); }; return b; } }; }); await W.evaluate(g => deleteTrip(g), g0);
  const del0 = await W.evaluate(() => { FB.F = window.__realF; return window.__del; }); check(!(await raw(`groups/${g0}`)) && del0.includes('groups') && !del0.some(x => x.includes('circles')), '그룹과 상관없는 모임은 예전과 같은 쓰기로 지움', del0);
  const g2 = await moim(W, '사라진 산행', [onyu, byeol]); await put(W, g2); await toHub(W); await drop(`groups/${g2}`); await toHub(R); await see(cid)(); await R.waitForSelector(`#view [data-key="cp-put-${g2}"]`); await quietDenied(async () => { await R.evaluate(g => { const b = [...document.querySelectorAll(`#view [data-key="cp-put-${g}"] .sbtn`)].find(b => b.textContent === '거절'); b.click(); }, g2); await say(R, '거절할까요?'); await press(R, '거절'); await until(async () => !(await asks(cid, g2)), '남은 신청'); await sleep(500); }); await R.waitForFunction(g => !document.querySelector(`#view [data-key="cp-put-${g}"]`), {}, g2); check(true, '모임만 지워지고 남은 넣기 신청은 운영진이 거절하면 치워짐'); await clearT(R);

  /* ══════════ 그룹 이름을 바꿈: 넣는 중인 모임에 적힌 이름도 ══════════ */
  const gR = await moim(R, '라온의 산행', [raon, 'cl-x']), gQ = await moim(Q, '별의 산행', [byeol, mirae], { admins: [mirae] }); await R.evaluate((g, c) => prepCircle(g, c), gR, cid); await put(P, gQ); await toHub(Q); const at = c => `-|-|${c}|${cid}`;
  check((await cir(gR)) === at('등산 모임') && (await cir(gQ)) === at('등산 모임') && (await by(gQ)) === mirae, '넣는 중인 모임 둘'); await see(cid)(); await tap(R, '#set-btn'); await say(R, '그룹 설정'); await tap(R, '.ov.open [data-cs="info"]'); await say(R, '그룹 이름과 메모');
  await R.$eval('.ov.open input[name="name"]', e => { e.value = '일요 등산'; e.dispatchEvent(new Event('input', { bubbles: true })); }); await press(R, '저장'); await hasToast(R, '그룹 정보를 저장했어요.'); await until(async () => (await cir(gR)) === at('일요 등산'), '넣는 중인 모임의 이름'); check((await cir(gQ)) === at('등산 모임'), '그룹 이름을 바꾸면 내가 관리하는 넣는 중 모임의 이름도 바뀜 (남의 모임은 그대로)', await cir(gQ)); await closeSheets(R);
  await Q.waitForFunction(c => circleById(c).name === '일요 등산', {}, cid); await clearT(Q); await Q.evaluate(g => openGroup(g), gQ); await until(async () => (await cir(gQ)) === at('일요 등산'), '연 모임의 이름'); check(!(await toasts(Q)).length && (await by(gQ)) === mirae, '남의 모임은 그 모임의 관리자가 열 때 조용히', await toasts(Q)); await toHub(Q);
  const ex = await Q.evaluate(async () => { const o = await buildExport(), g = o.모임.find(x => x.정보.이름 === '별의 산행'); return { keys: Object.keys(g.정보).filter(k => /^circle|그룹/.test(k)), t: JSON.stringify(o) }; }); check(!ex.keys.length && !ex.t.includes(cid), '내보내기 파일: 넣는 중인 모임에는 그룹 칸이 없음', ex.keys);

  /* ══════════ 신청이 있는 그룹장이 그룹장을 넘기고 나감 ══════════ */
  const cV = await R.evaluate(() => createCircle('볼링')); await patch(`circles/${cV}`, { memberUids: [raon, byeol] }); await R.waitForFunction(c => circleById(c) && circleById(c).memberUids.length === 2, {}, cV); const gV = await moim(R, '볼링 치는 날', [raon, byeol]); await toHub(R); await R.evaluate((g, c) => prepCircle(g, c, true), gV, cV); const aV = await hasAsk(cV, gV); await clearT(R);
  await see(cV)(); await tap(R, '#set-btn'); await say(R, '그룹 설정'); await tap(R, '.ov.open [data-cs="leave"]'); await say(R, '새 그룹장 고르기'); await tap(R, `.ov.open [data-m="${byeol}"]`); await say(R, 'Byeol님에게 넘기고 나갈까요?'); await press(R, '넘기고 나가기'); await hasToast(R, 'Byeol님에게 그룹장을 넘기고 나갔어요.'); await until(async () => !(await asks(cV, gV)), '넘기고 나간 사람의 신청');
  const dV = await doc(`circles/${cV}`); check(aV.by.stringValue === raon && dV.owner === byeol && dV.memberUids.join() === byeol && (await cir(gV)) === `-|-|볼링|${cV}`, '그룹장을 넘기고 나가도 내가 관리하는 모임의 넣기 신청이 없어지고 모임은 넣는 중 그대로', [dV.owner, await cir(gV)]); await onHub(R); await clearT(R);

  /* ══════════ 신청한 사람이 그룹에서 나감 ══════════ */
  const g4 = await moim(W, '온유의 산행', [onyu, byeol], { admins: [byeol] }); await Q.waitForFunction(g => canManage(groupById(g)), {}, g4); await put(W, g4); await toHub(W); await clearT(W); await W.evaluate(c => showCircle(c), cid); await inCircle(W, cid, 'meets'); await tap(W, '#set-btn'); await say(W, '그룹 설정'); await tap(W, '.ov.open [data-cs="leave"]'); await say(W, '나갈까요?'); await press(W, '나가기'); await hasToast(W, '일요 등산 그룹에서 나갔어요.'); await until(async () => !(await asks(cid, g4)), '나간 사람의 신청');
  check((await cir(g4)) === at('일요 등산'), '그룹에서 나가면 내가 보낸 넣기 신청은 없어지고 모임은 넣는 중 그대로', await cir(g4)); await onHub(W); await W.evaluate(g => openGroup(g), g4); await W.waitForSelector('#view [data-key="hm-put"]'); const turn = await W.evaluate(() => document.querySelector('#view').textContent); check(turn.includes('이 모임을 그룹에 넣으려고 해요'), '나간 사람의 홈에는 참가 신청 줄이 뜸', turn.slice(0, 200)); await toHub(W);
  await Q.waitForFunction((c, u) => !circleById(c).memberUids.includes(u), {}, cid, onyu); await W.goto('about:blank'); await folk(byeol, mirae, onyu); await hasAsk(cid, g4); check((await by(g4)) === byeol, '다시 들면 남은 관리자의 앱이 이어서 신청', await by(g4)); await clearT(Q);

  /* ══════════ 신청한 사람이 탈퇴함 ══════════ */
  const g5 = await moim(Q, '물러난 산행', [byeol, mirae], { admins: [mirae] }); await put(P, g5); await patch(`groups/${g5}`, { admins: [] }); await P.waitForFunction(g => !canManage(groupById(g)), {}, g5); // 신청한 뒤 관리자에서 물러남
  const g6 = await moim(Q, '별이 신청한 산행', [byeol, mirae], { admins: [mirae] }); await put(Q, g6); const at6 = (await asks(cid, g6)).at.timestampValue; await P.waitForFunction(g => groupById(g).circleAsk && canManage(groupById(g)), {}, g6);
  await toHub(Q); await Q.goto('about:blank'); await toHub(P); await P.evaluate(() => { window.beforeWipe = true; const real = FB.F; window.__del = []; FB.F = { ...real, deleteDoc: r => { if (r.path.includes('/asks/')) window.__del.push(r.path.split('/')[3]); return real.deleteDoc(r); } }; });
  await quietDenied(async () => { await tap(P, '[data-action="settings"]'); await sheetReady(P, '.ov.open [data-act="delete-account"]'); await tap(P, '.ov.open [data-act="delete-account"]'); await sheetReady(P, '.ov.open [data-next]'); await tap(P, '.ov.open [data-next]'); await sheetReady(P, '.ov.open input[name="v"]'); await P.type('.ov.open input[name="v"]', '탈퇴'); await tap(P, '.ov.open [data-go]'); await P.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 }); });
  const after = [await asks(cid, gQ), await asks(cid, g5), (await asks(cid, g6) || { at: {} }).at.timestampValue]; check(!after[0] && !after[1] && after[2] === at6 && !(await raw(`users/${mirae}`)) && !(await doc(`groups/${gQ}`)).memberUids.includes(mirae), '탈퇴하면 내가 보낸 넣기 신청만 없어짐 (관리자에서 물러난 뒤에도, 남이 보낸 것은 그대로)', after);
  await Q.goto(`${BASE}?emu&as=byeol`, { waitUntil: 'domcontentloaded' }); await signedIn(Q); await hasAsk(cid, gQ); await hasAsk(cid, g5); const a5 = await asks(cid, g5); check((await by(gQ)) === byeol && a5.by.stringValue === byeol && a5.count.integerValue === '1', '남은 관리자의 앱이 제 이름과 지금 인원으로 다시 올림', a5); await Q.waitForFunction(() => !CR.doing.size); await sleep(500);

  /* ══════════ 그룹을 지움 ══════════ */
  await clearT(R); await toHub(R); await folk(byeol, onyu); check((await left()) >= 4, '지우기 전에 넣기 신청이 여럿', await left());
  await Q.evaluate(g => openGroup(g), g5); await opened(Q, '물러난 산행'); await clearT(Q); await start(Q, g5, '수락하면'); // 넣기 창을 보는 동안
  await see(cid)(); await tap(R, '#set-btn'); await say(R, '그룹 설정'); await tap(R, '.ov.open [data-cs="del"]'); await say(R, '일요 등산 그룹을 지울까요?'); await press(R, '그룹 지우기'); await hasToast(R, '일요 등산 그룹을 지웠어요.'); await until(async () => (await cir(gR)) === '-|-||' || (await cir(gR)) === '-|-|-|-', '내가 관리하는 넣는 중 모임'); await sleep(500);
  check((await left()) === 0 && (await doc(base)).gone === true && (await toasts(R)).join() === '일요 등산 그룹을 지웠어요.', '그룹을 지우면 넣기 신청이 하나도 남지 않고, 내가 관리하는 넣는 중 모임의 두 칸이 비며, 알림은 지웠다는 것 하나', [await left(), await toasts(R)]);
  await R.evaluate(g => openGroup(g), gR); await opened(R, '라온의 산행'); await sleep(600); check(!(await toasts(R)).some(x => x.includes('지워져서')), '스스로 지운 사람에게는 모임마다 알리지 않음', await toasts(R));
  await hasToast(Q, '일요 등산 그룹이 지워져서 물러난 산행 모임을 넣지 못했어요.'); await Q.waitForFunction(() => ![...document.querySelectorAll('.ov.open')].some(x => x.querySelector('[data-putb]'))); await sleep(400); const tq = await toasts(Q);
  check(tq.length === 1 && ['-|-||', '-|-|-|-'].includes(await cir(g5)), '넣기 창을 보던 관리자: 창이 닫히고 알림은 하나, 두 칸이 빔', [tq, await cir(g5)]); await noSideScroll(Q, '그룹이 지워져서 넣지 못함'); await shotsAt(Q, 'toast-put-gone', 360, 640); await closeSheets(Q);
  check((await cir(gQ)) === at('일요 등산'), '열지 않은 모임은 아직 그대로', await cir(gQ)); await clearT(Q); await toHub(Q); await Q.evaluate(g => openGroup(g), gQ); await hasToast(Q, '일요 등산 그룹이 지워져서 별의 산행 모임을 넣지 못했어요.'); check(['-|-||', '-|-|-|-'].includes(await cir(gQ)), '그 모임을 열면 비우고 한 번 알림', await cir(gQ));
  await clearT(Q); await toHub(Q); await Q.evaluate(g => openGroup(g), gQ); await opened(Q, '별의 산행'); await sleep(700); check(!(await toasts(Q)).length, '다시 열어도 알림은 한 번뿐', await toasts(Q));
  for (const c of [ctxR, ctxQ, ctxP, ctxW]) await c.close();
}

/* ══════════════════ 모아 보기 [일정](4단계): 칸 넷 · 읽는 때와 수 · 하루의 덩어리 · 펼치기 · 그 날로 가기와 돌아오기 · 기억 · 못 읽음 · 오프라인 · 빈 칸 · 지우는 곳 ══════════════════
 * 하온(그룹장) · 지호(그룹 멤버이고 모임들에 같이 든 사람, 하온이 들지 않은 모임도 하나) · 설(그룹이 없는 사람). 오늘은 2027-01-14 (목) */
/** 앱이 켜지자마자 모아 보기의 서버 읽기를 셈 (새로고침해도 다시 붙음). __rd 모임마다 한 줄([피드]는 앞에 ‘feed:’) · __bad 이 모임은 그 오류로 실패한 척 · __hold 답을 붙듦 · __slow 이 모임의 답만 붙듦 · __got 서버에서 받은 행 수. 참가 신청 · 넣기 신청의 읽기는 안 셈 */
const meter = p => p.evaluateOnNewDocument(() => {
  window.__rd = []; window.__bad = new Map(); window.__hold = null; window.__slow = new Map(); window.__got = 0; const tag = new WeakMap();
  const t = setInterval(() => {
    try { if (typeof mixPlanQuery !== 'function' || !FB.F || !FB.F.getDocsFromServer) return; } catch (e) { return; }
    clearInterval(t); const q0 = mixPlanQuery, q1 = mixFeedQuery, F = FB.F;
    mixPlanQuery = (g, ...a) => { const q = q0(g, ...a); tag.set(q, g); return q; };
    mixFeedQuery = (g, ...a) => { const q = q1(g, ...a); tag.set(q, `feed:${g}`); return q; };
    FB.F = { ...F, getDocsFromServer: async q => { const g = tag.get(q); if (!g) return F.getDocsFromServer(q); window.__rd.push(g); if (window.__hold) await window.__hold; if (window.__slow.has(g)) await window.__slow.get(g); if (window.__bad.has(g)) throw Object.assign(new Error('일부러'), { code: window.__bad.get(g) }); const s = await F.getDocsFromServer(q); window.__got += s.docs.length; return s; } };
  }, 2);
});
async function gathers(h) {
  const { browser, BASE, open, check, tap, onHub, toHub, signedIn, hasToast, helpText, text, sheetReady, shots, shotsAt, noSideScroll, restGet, sleep, quietDenied, mkGroup } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, clearT, toasts, tabs, chip } = formKit(h);
  const DAY = '2027-01-14', D = n => `2027-01-${n}`;
  const enter = async (as, day = DAY) => {
    const ctx = await browser.createBrowserContext(), p = await open(ctx, 'about:blank', as[0].toUpperCase()); await meter(p);
    await p.goto(`${BASE}?emu&as=${as}&today=${day}`, { waitUntil: 'domcontentloaded' }); await signedIn(p); await onHub(p); await p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
    return [p, await p.evaluate(() => myUid()), ctx];
  };
  const [[H, haon, ctxH], [J, jiho, ctxJ]] = [await enter('haon'), await enter('jiho')];
  const people = { [haon]: { name: 'Haon', photo: '' }, [jiho]: { name: 'Jiho', photo: '' } };
  const mk = async (p, kind, 이름, more = {}, x = {}, c = null) => {
    const id = await mkGroup(p, { kind, 이름, 시작일: '', ...more }); await p.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, id);
    await patch(`groups/${id}`, { memberUids: [haon, jiho], people, circle: c || cid, circleNo: 1, circleName: '등산 모임', ...x }); return id;
  };
  const row = (g, id, tab, o) => patch(`groups/${g}/rows/${id}`, { tab, uid: haon, ...o }), plan = (g, id, 날짜, 시간, 제목, o = {}) => row(g, id, '일정', { 날짜, 시간, 제목, ...o });
  const reads = p => p.evaluate(() => window.__rd.splice(0)), nil = async p => { await sleep(700); return (await reads(p)).length === 0; };
  /** 모아 보기가 더 읽을 것이 없을 때까지 */
  const calm = p => p.waitForFunction(() => S.circleTab === 'plan' && !!document.querySelector('#view [data-help="circle-plan"]') && !CR.mix.busy.size && ![...mixWant(curCircle())].some(id => !CR.mix.plan.has(id) || CR.mix.plan.get(id).st === 'wait'));
  const toPlan = async (p, c) => { if (!(await p.evaluate(c => S.hub && S.circle === c, c))) { await p.evaluate(c => showCircle(c, { tab: 'meets' }), c); await inCircle(p, c, 'meets'); } await tap(p, '#view [data-ct="plan"]'); await inCircle(p, c, 'plan'); await calm(p); };
  /** 화면: 날짜마다 [읽어 주는 제목, ...덩어리 '이름(n일차): 줄 / 줄 [마지막 자리]'] */
  const seen = p => p.evaluate(() => [...document.querySelectorAll('#view section.day')].map(s => [s.querySelector('h2').textContent, ...[...s.querySelectorAll('.mix-g')].map(g => {
    const b = g.querySelector('h3 b'), line = e => [e.querySelector('.time.none') ? '' : e.querySelector('.time').textContent, e.querySelector('.stay-k') ? e.querySelector('.stay-k').textContent : '', (e.querySelector('.stay-n') || e.querySelector('.t > span:not(.bub)')).textContent, ...[...e.querySelectorAll('.d')].map(d => `(${d.textContent})`)].filter(Boolean).join(' ');
    const last = [...g.querySelectorAll(':scope > .day-add, :scope > .cm-empty, :scope > .day-empty')].map(e => e.textContent).join(' ');
    return `${g.querySelector('h3 span').textContent}${b ? `(${b.textContent})` : ''}: ${[...g.querySelectorAll('.tl')].map(line).join(' / ')}${last ? ` [${last}]` : ''}`;
  })]));
  const more = (p, g) => tap(p, `#view [data-action="mix-more"][data-trip="${g}"]`), line = (g, id) => `#view [data-action="mix-plan"][data-trip="${g}"][data-id="${id}"]`;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /* ══════════ 준비 ══════════ */
  const cid = await H.evaluate(() => createCircle('등산 모임')), base = `circles/${cid}`; await patch(base, { memberUids: [haon, jiho] }); await J.waitForFunction(c => !!circleById(c), {}, cid);
  const jeju = await mk(H, 'trip', '제주 여행', { 시작일: D(12), 종료일: D(17) }), hike = await mk(H, 'meetup', '주말 산행', {}, { next: { date: DAY, time: '07:00', title: '집결' } }), game = await mk(H, 'meetup', '보드게임', { 시작일: DAY });
  const fair = await mk(H, 'event', '신년 행사', { 시작일: D(20), 종료일: D(22) }), tong = await mk(H, 'trip', '통영 여행', { 시작일: '2027-02-01', 종료일: '2027-02-03' }), some = await mk(H, 'trip', '언젠가 여행'), read = await mk(H, 'meetup', '독서 모임', {}, { next: { date: D('02'), time: '', title: '지난 모임' } });
  const quiet = await mk(H, 'meetup', '조용한 모임'), pics = await mk(H, 'trip', '사진 여행', { 시작일: D(25), 종료일: D(26), modules: ['feed'] }), other = await mk(J, 'meetup', '비밀 산행', { 시작일: D(15) }, { memberUids: [jiho] }), lone = await mk(H, 'meetup', '그룹 밖 모임', { 시작일: D(15) }, { circle: '', circleName: '' });
  await Promise.all([
    plan(jeju, 'j-past', D(13), '10:00', '어제 일정'), plan(jeju, 'j-1', DAY, '09:00', '성산일출봉', { 장소: '주차장', 메모: '우비 챙기기', 분류: '관광' }), plan(jeju, 'j-2', DAY, '', '흑돼지 골목'), plan(jeju, 'j-hold', DAY, '', '보류한 곳', { 보류: '예' }), plan(jeju, 'j-end', D(17), '16:00', '동문시장'),
    row(jeju, 'a-1', '항공', { 날짜: DAY, 출발시각: '08:00', 도착시각: '09:10', 구간: '가는 편', 편명: 'KE 777', 출발지: '김포', 도착지: '제주' }), row(jeju, 'a-2', '항공', { 날짜: D(15), 출발시각: '23:30', 도착날짜: D(16), 도착시각: '06:00', 수단: '버스', 출발지: '제주', 도착지: '서귀포' }), row(jeju, 't-1', '투어', { 날짜: D(15), 시간: '10:00', 투어명: '호핑' }),
    row(jeju, 's-1', '숙소', { 체크인: DAY, 체크아웃: D(16), 숙소명: '바다 숙소' }), ...Array.from({ length: 22 }, (_, i) => row(jeju, `c-${String(i).padStart(2, '0')}`, '비용', { 날짜: DAY, 항목: `숨은 비용 ${i}`, 금액: 1000 })),
    plan(hike, 'h-1', DAY, '07:00', '집결'), plan(hike, 'h-2', D(21), '07:00', '다음 산행', { 시리즈: 'h-2' }), plan(game, 'g-1', DAY, '', '간식 사기'), plan(tong, 'n-odd', '미정', '', '날짜가 글자'), plan(fair, 'f-1', D(21), '10:00', '개막'), plan(some, 'u-1', '2031-02-06', '', '먼 약속'), plan(other, 'o-1', D(15), '09:00', '남의 일정'), plan(lone, 'l-1', D(15), '09:00', '그룹 밖 일정'),
  ]);
  await H.waitForFunction((a, n) => a.every(id => (groupById(id) || {}).circle) && !FB.tripDocs.some(d => d.pending) && S.data.여행.length === n, {}, [jeju, hike, game, fair, tong, some, read, quiet, pics], 10); await reads(H);
  const stamp = async () => { const u = await restGet(`users/${haon}`), gs = await Promise.all([jeju, hike, game, fair, tong, some, read].map(g => restGet(`groups/${g}`))); return [JSON.stringify(((u.doc || {}).fields || {}).seen || null), ...gs.map(g => g.doc.updateTime)]; }, was = await stamp();

  /* ══════════ 칸 넷 · 다른 칸만 보는 동안에는 읽지 않음 ══════════ */
  await tap(H, chip(cid)); await inCircle(H, cid, 'meets');
  check((await tabs(H)) === '모임*,일정,피드,멤버', '칸 넷: 모임 · 일정 · 피드 · 멤버, 처음은 [모임]', await tabs(H));
  await tap(H, '#view [data-ct="members"]'); await H.waitForSelector('#view [data-key="ci-mem"]'); await tap(H, '#view [data-ct="meets"]'); await inCircle(H, cid, 'meets');
  check(await nil(H) && await H.evaluate(() => loadLS('cmix', null) === null), '[모임]과 [멤버]만 보는 동안: 모아 보기 읽기 0, 이 기기에 남는 것도 없음');

  /* ══════════ 처음 여는 동안: 아는 것부터 · 빈 글이 잠깐도 안 보임 ══════════ */
  await H.evaluate(() => { window.__hold = new Promise(r => { window.__free = r; }); window.__says = []; const look = () => { const t = document.querySelector('#view').textContent; for (const w of ['없어요', '못했어요']) if (t.includes(w) && !window.__says.includes(w)) window.__says.push(w); }; window.__obs = new MutationObserver(look); window.__obs.observe(document.querySelector('#view'), { childList: true, subtree: true, characterData: true }); });
  await tap(H, '#view [data-ct="plan"]'); await inCircle(H, cid, 'plan'); await H.waitForFunction(() => window.__rd.length === 3); await sleep(200);
  let v = await seen(H);
  check(v[0][0] === '1월 14일 (목), 오늘' && same(v[0].slice(1), ['주말 산행: 07:00 집결 [불러오는 중…]', '제주 여행(3일차): 여행 중 (1월 12일~17일) [불러오는 중…]', '보드게임: 모임 날 [불러오는 중…]']), '읽는 동안: 모임 문서로 아는 줄을 바로 보이고 마지막 자리에 ‘불러오는 중’', v);
  check(await H.evaluate(() => [...document.querySelectorAll('#view .day-add[aria-busy="true"]')].every(b => b.disabled)) && await H.evaluate(() => document.querySelector('#fab').hidden), '읽는 중 버튼은 눌리지 않고, [일정]에는 추가 버튼이 없음');
  await shots(H, 'mix-plan-wait'); await shotsAt(H, 'mix-plan-wait', 360, 640);
  await H.evaluate(() => { window.__hold = null; window.__free(); }); await calm(H);
  const said = await H.evaluate(() => { window.__obs.disconnect(); return window.__says; }); check(!said.length, '처음 여는 동안 ‘없어요’ · ‘못했어요’가 잠깐도 안 보임', said);

  /* ══════════ 하루의 덩어리 · 보이는 것과 안 보이는 것 ══════════ */
  const r1 = await reads(H), cnt = g => r1.filter(x => x === g).length;
  check(new Set(r1).size === 3 && cnt(hike) === 1 && cnt(game) === 1 && cnt(jeju) === 2, '가까운 모임 셋만 읽음. 비용 22개가 앞에 있는 여행은 이어서 한 쪽 더', r1.length);
  v = await seen(H);
  check(same(v[0], ['1월 14일 (목), 오늘', '주말 산행: 07:00 집결', '제주 여행(3일차): 08:00 가는 편 KE 777 (김포제주09:10 도착) / 09:00 성산일출봉 (주차장) / 흑돼지 골목', '보드게임: 간식 사기']), '같은 날: 모임마다 한 덩어리, 이른 시간 순, 시간 없는 덩어리는 뒤. 여행의 이름표에 ‘3일차’', v[0]);
  check(same(v.slice(1, 4).map(d => d[0]), ['1월 15일 (금)', '1월 16일 (토)', '1월 17일 (일)']) && v[1][1].startsWith('제주 여행(4일차): 10:00 투어 호핑 / 23:30') && v[2].length === 2 && /^제주 여행\(5일차\): 06:00 도착/.test(v[2][1]) && v[3][1] === '제주 여행(6일차): 16:00 동문시장', '여행의 여러 날이 날마다 한 칸, 교통의 출발과 도착 날이 다르면 도착 줄 하나 더', v.slice(1, 4));
  const wide = await H.evaluate(g => document.querySelector(`#view [data-action="mix-plan"][data-trip="${g}"][data-id=""]`).getAttribute('aria-label'), fair); check(wide === '신년 행사, 1월 20일 (수), 행사 날, 1월 20일~22일', '아는 날짜 줄을 읽어 주는 이름에 화면의 기간도', wide);
  const day = d => v.find(x => x[0] === d) || [], und = () => { const x = v[v.length - 1]; return [x[0], ...x.slice(1).sort()]; }; // 날짜 없는 것끼리의 차례는 내 모임과 같음(만든 때)
  check(same(day('1월 20일 (수)').slice(1), ['신년 행사: 행사 날 (1월 20일~22일) [일정 더 보기]']) && same(day('1월 21일 (목)').slice(1), ['주말 산행: 07:00 다음 산행']) && same(day('2월 1일 (월)').slice(1), ['통영 여행(1일차): 여행 시작 (2월 1일~3일) [일정 더 보기]']) && same(day('1월 25일 (월)').slice(1), ['사진 여행(1일차): 여행 시작 (1월 25일~26일)']), '먼 모임은 자기 날짜 자리에 접힌 줄, 일정 기능이 꺼진 모임은 날짜만', v);
  check(same(und(), ['날짜 미정', '독서 모임:  [일정 더 보기]', '언젠가 여행:  [일정 더 보기]']), '맨 아래 ‘날짜 미정’: 날짜 없는 여행과 다음 일정이 지난 날짜로 남은 모임만', v[v.length - 1]);
  const all = await text(H, '#view');
  check(!/어제 일정|보류한 곳|바다 숙소|숨은 비용|우비|조용한 모임|그룹 밖/.test(all), '지난 날 · 보류 · 숙소 · 비용 · 메모 · 날짜 없는 간단 모임 · 그룹 밖 모임은 안 보임');
  check(await H.evaluate(() => !document.querySelector('#view [data-action="edit"], #view [id^="day-"], #view [data-day], #view .tl-grip, #view .days') && [...document.querySelectorAll('#view .day, #view .mix-g, #view [data-action="mix-plan"]')].every(e => !!e.closest('[data-key]')) && new Set([...document.querySelectorAll('#view [data-key]')].map(e => e.dataset.key)).size === document.querySelectorAll('#view [data-key]').length), '모임의 일정 화면이 찾는 이름(고치기 · day- · 손잡이)이 없고 data-key 가 겹치지 않음');
  check(same(await H.evaluate((a, b) => [document.querySelector(a).getAttribute('aria-label'), document.querySelector(b).getAttribute('aria-label')], line(jeju, 'j-1'), line(jeju, 'a-1')), ['제주 여행, 1월 14일 (목), 09:00 성산일출봉, 주차장', '제주 여행, 1월 14일 (목), 08:00 가는 편 KE 777']), '줄을 읽어 주는 이름에 모임과 날짜');
  // 남의 모임
  check(!all.includes('비밀 산행') && !all.includes('남의 일정') && !r1.includes(other), '그룹장이어도 내가 들지 않은 모임은 화면에도 읽기에도 없음');
  await quietDenied(async () => { check(await H.evaluate(g => FB.F.getDocsFromServer(mixPlanQuery(g, TODAY)).then(() => '읽힘', e => e.code), other) === 'permission-denied', '화면을 속여 남의 모임으로 물어도 규칙이 거절'); }); await reads(H);
  await noSideScroll(H, '그룹 [일정] 칸'); await shots(H, 'mix-plan'); await shotsAt(H, 'mix-plan', 360, 640); await shotsAt(H, 'mix-plan', 430, 932);
  await H.evaluate(() => document.querySelector('[data-key="mxd-2027-01-15"]').scrollIntoView({ block: 'center' })); await shots(H, 'mix-plan-book'); await H.evaluate(() => document.querySelector('[data-key="mxd-2027-01-20"]').scrollIntoView({ block: 'center' })); await shots(H, 'mix-plan-known'); await shotsAt(H, 'mix-plan-known', 360, 640); await H.evaluate(() => window.scrollTo(0, 0));
  const hp = await helpText(H, '#view [data-help="circle-plan"]'); check(['내가 든 모임의 일정만 보여요', '오늘부터의 일정을 날짜순으로', '숙소와 보류한 일정은'].every(x => hp.includes(x)) && !/[·•—–!]/.test(hp), '일정 도움말 세 줄', hp);

  /* ══════════ 접힌 모임 펼치기 · 날짜 미정 ══════════ */
  await more(H, fair); await H.waitForSelector(line(fair, 'f-1')); await calm(H); v = await seen(H);
  check(same(await reads(H), [fair]) && same(day('1월 20일 (수)').slice(1), ['신년 행사: 행사 날 (1월 20일~22일)']) && same(day('1월 21일 (목)').slice(1), ['주말 산행: 07:00 다음 산행', '신년 행사: 10:00 개막']), '펼치면 그 모임만 한 번 읽고 제 날짜로 섞임', v);
  await H.waitForFunction(s => document.activeElement === document.querySelector(s), {}, line(fair, 'f-1')); check(true, '펼친 뒤 초점은 새로 나온 첫 줄'); await shots(H, 'mix-plan-open'); await clearT(H);
  await more(H, tong); await hasToast(H, '더 있는 일정이 없어요.'); await calm(H); v = await seen(H); check(same(day('2월 1일 (월)').slice(1), ['통영 여행(1일차): 여행 시작 (2월 1일~3일)']) && same(await reads(H), [tong]) && !(await text(H, '#view')).includes('날짜가 글자'), '더 나올 것이 없으면(날짜 칸이 글자인 행뿐이어도) 버튼이 사라지고 알림 한 줄', day('2월 1일 (월)')); await clearT(H);
  await H.evaluate(() => document.querySelector('[data-key="mxd-none"]').scrollIntoView({ block: 'center' })); await shots(H, 'mix-plan-undated');
  await more(H, read); await H.waitForFunction(() => document.querySelector('#view .day-empty')); await calm(H); v = await seen(H); check(same(und(), ['날짜 미정', '독서 모임:  [다가오는 일정이 없어요]', '언젠가 여행:  [일정 더 보기]']) && !(await toasts(H)).length, '날짜 미정의 모임에 앞으로의 일정이 없으면 그 자리에 그렇게 적음', v[v.length - 1]);
  await more(H, some); await H.waitForSelector(line(some, 'u-1')); await calm(H); v = await seen(H); await reads(H); check(same(v[v.length - 2], ['2031년 2월 6일 (목)', '언젠가 여행: 먼 약속']) && v[v.length - 1].length === 2 && await H.evaluate(() => [...document.querySelectorAll('[data-key="mxd-2031-02-06"] .day-h .dm')].map(e => e.textContent).join()) === '2031년,2월', '날짜가 있는 일정이 나오면 제 날짜로 옮겨 가고, 먼 해는 연도를 적음', v.slice(-2)); await shots(H, 'mix-plan-year');
  check(same(await stamp(), was), '모아 보기는 읽기만: 내 본 시각도 모임 문서도 그대로');

  /* ══════════ 그 날로 가기 · 돌아오기 ══════════ */
  const at = p => p.evaluate(() => ({ hub: S.hub, c: S.circle, t: S.circleTab, n: history.length, y: Math.round(scrollY), st: history.state, back: !!CR.mix.back })), top = (p, s) => p.evaluate(s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top) : null; }, s);
  /** 줄을 눌러 그 모임의 그 날이 보일 때까지 */
  const go = async (p, g, id, d) => { await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), line(g, id)); await sleep(150); const a = { ...(await at(p)), top: await top(p, line(g, id)) }; await tap(p, line(g, id)); await p.waitForFunction((g, d) => !S.hub && S.trip === g && S.tab === 'plan' && !GO && !!document.getElementById(`day-${d}`), {}, g, d); await sleep(250); return a; };
  /** 그 날의 띠가 머리 아래에 보이고 누른 줄이 탭바 위에 있음 */
  const there = (p, d, id) => p.evaluate((d, id) => { const r = document.getElementById(`day-${d}`).getBoundingClientRect(), e = [...document.querySelectorAll('#view [data-pid], #view [data-bk]')].find(x => (x.dataset.pid || x.dataset.bk) === id && x.closest(`#day-${CSS.escape(d)}`)), b = e && e.getBoundingClientRect(), end = document.querySelector('#tabbar').getBoundingClientRect().top; return [!!b && b.bottom <= end + 1 && b.top >= document.querySelector('#top').offsetHeight - 1, r.top < innerHeight && r.bottom > 0, Math.round(r.top)]; }, d, id);
  const a1 = await go(H, jeju, 'j-end', D(17)), w1 = await there(H, D(17), 'j-end');
  check(w1[0] && w1[1] && (await at(H)).st.g === 1, '줄을 누르면 그 모임의 일정 탭, 그 날이 보이는 자리', w1); await shots(H, 'mix-arrive');
  await H.goBack(); await inCircle(H, cid, 'plan'); await sleep(300); const b1 = await at(H), t1 = await top(H, line(jeju, 'j-end'));
  check(Math.abs(t1 - a1.top) <= 40 && b1.t === 'plan' && !b1.back && await H.evaluate(s => document.activeElement === document.querySelector(s), line(jeju, 'j-end')), '뒤로: 그 그룹의 같은 칸, 누른 줄이 같은 높이에 있고 초점도 그 줄', [a1, b1, t1]); await shots(H, 'mix-back');
  check(!!(await H.$(line(fair, 'f-1'))) && !!(await H.$(line(some, 'u-1'))), '모임에 들렀다 와도 펼친 것이 그대로'); check(await nil(H), '열어 보고 온 모임은 서버에 다시 묻지 않음'); check(!(await H.$(`#view [data-action="mix-more"][data-trip="${jeju}"]`)), '행이 스무 개가 넘어도 다 받은 모임에는 ‘일정 더 보기’가 없음');
  const a2 = await go(H, jeju, 'a-2', D(15)); const w2 = await there(H, D(15), 'a-2'); await tap(H, '#back'); await inCircle(H, cid, 'plan'); await sleep(300); const t2 = await top(H, line(jeju, 'a-2'));
  check(w2[0] && Math.abs(t2 - a2.top) <= 40, '교통 줄도 일정 화면의 그 날로, ‘‹’로 돌아와도 같은 자리', [w2, a2.top, t2]);
  const len = (await at(H)).n; for (let i = 0; i < 3; i++) { await go(H, hike, 'h-2', D(21)); await H.goBack(); await inCircle(H, cid, 'plan'); } await sleep(200); check((await at(H)).n === len && (await H.evaluate(() => history.state.c === S.circle && !history.state.g)), '몇 번을 오가도 history 항목이 늘지 않음', [len, (await at(H)).n]);
  await tap(H, `#view [data-action="mix-plan"][data-trip="${pics}"]`); await H.waitForFunction(g => !S.hub && S.trip === g, {}, pics); check(await H.evaluate(() => S.tab === 'home' && !GO), '일정 기능이 꺼진 모임은 그 모임의 홈으로'); await H.goBack(); await inCircle(H, cid, 'plan');
  // 그사이 지워진 줄: 알림 없이 그 날로. 사람이 먼저 움직이면 끌려가지 않음
  await drop(`groups/${hike}/rows/h-1`); await clearT(H); await H.evaluate(s => document.querySelector(s).click(), line(hike, 'h-1')); await H.waitForFunction(g => !S.hub && S.trip === g && S.tab === 'plan' && !GO, {}, hike); await sleep(400); check(!(await toasts(H)).length && await H.evaluate(() => !!document.querySelector('#view section.day')), '그사이 지워진 줄을 누르면 알림 없이 그 모임의 일정', await toasts(H)); await H.goBack(); await inCircle(H, cid, 'plan'); await H.waitForFunction(s => !document.querySelector(s), {}, line(hike, 'h-1')); check(true, '돌아오면 그 줄이 없음');
  await H.evaluate(s => { document.querySelector(s).click(); window.dispatchEvent(new Event('touchstart')); }, line(jeju, 'j-end')); await H.waitForFunction(g => !S.hub && S.trip === g, {}, jeju); await sleep(500); check(await H.evaluate(() => !GO && scrollY < 5), '사람이 먼저 움직이면 끌려가지 않음'); await H.goBack(); await inCircle(H, cid, 'plan');
  // 칸을 바꾸면 자리를 잊음 · 한 번 더 뒤로는 내 모임
  await go(H, jeju, 'j-end', D(17)); await H.goBack(); await inCircle(H, cid, 'plan'); await tap(H, '#view [data-ct="meets"]'); await inCircle(H, cid, 'meets'); await H.evaluate(() => window.scrollTo(0, 0)); await tap(H, '#view .gcard [data-action="open-group"]'); await H.waitForFunction(() => !S.hub); await H.goBack(); await inCircle(H, cid, 'meets'); check((await at(H)).y < 5, '[모임]에서 연 모임은 예전처럼 맨 위로 돌아옴');
  await H.goBack(); await onHub(H); await H.waitForFunction(() => !S.circle && !CR.mix.open.size && !CR.mix.key); check(true, '한 번 더 뒤로 가면 내 모임, 펼친 것은 잊음'); await reads(H);
  // 이 기기에서 모임을 연 적이 없는 사람 (모아 보기가 넣어 둔 일부 행은 있음. 서버의 답이 늦는 때와 자리는 firsts 에서)
  await toPlan(J, cid); const rj = await reads(J); check(!rj.includes(lone), '그룹 밖 모임은 읽지 않음', rj); await more(J, other); await J.waitForSelector(line(other, 'o-1')); check(true, '그 모임에 든 사람에게는 보임'); await go(J, jeju, 'j-end', D(17)); const w3 = await there(J, D(17), 'j-end'); check(w3[0], '연 적 없는 모임도 다 받은 다음 그 날로', w3); await J.goBack(); await inCircle(J, cid, 'plan');

  /* ══════════ 기억: 다시 열기 · 남의 고침 · 내 고침 · 새로고침 · 다음 날 ══════════ */
  await toPlan(H, cid); check(await nil(H), '두 번째로 열면 서버에 묻지 않음'); await tap(H, '#view [data-ct="meets"]'); await tap(H, '#view [data-ct="plan"]'); await calm(H); check(await nil(H), '칸을 오가도');
  const act = (g, o) => patch(`groups/${g}`, { activity: o }), now = () => new Date();
  await H.evaluate(() => { CR.mix.gap = 0; }); await plan(hike, 'h-3', D(16), '12:00', '지호가 더한 점심'); await act(hike, { plan: now() }); await H.waitForSelector(line(hike, 'h-3')); await sleep(500); check(same(await reads(H), [hike]), '다른 사람이 고치면 그 모임만 한 번 다시 읽음');
  await act(hike, { plan: now(), feed: now() }); await sleep(900); const rf = await reads(H); await act(hike, { plan: new Date(Date.now() - 5000), feed: now() }); await H.waitForFunction(() => window.__rd.length > 0); await sleep(300); await reads(H); const last = (await doc(`groups/${hike}`)).activity.plan; await patch(`groups/${hike}`, { activity: { plan: new Date(last), feed: new Date(Date.now() + 1000) } }); check(await nil(H) && rf.length === 1, '글만 올라온 것으로는 일정을 다시 읽지 않음', rf);
  // 1분에 한 번: 넘긴 것은 미뤘다가 한 번
  await H.evaluate(() => { CR.mix.gap = 4000; for (const e of CR.mix.plan.values()) e.at = Date.now(); }); await plan(hike, 'h-4', D(16), '13:00', '잇달아 하나'); await act(hike, { plan: now() }); await sleep(600); await plan(hike, 'h-5', D(16), '14:00', '잇달아 둘'); await act(hike, { plan: now() }); await sleep(900); const early = (await reads(H)).length; await H.waitForSelector(line(hike, 'h-5')); await sleep(500); check(early === 0 && same(await reads(H), [hike]), '잇달아 고치면 간격 뒤에 한 번만, 마지막 것까지 보임', early); await H.evaluate(() => { CR.mix.gap = 60000; });
  // 내가 그 모임에서 고치고 돌아옴
  await go(H, game, 'g-1', DAY); await H.evaluate(g => createRow('일정', { id: uid('일정'), 여행: g, 날짜: TODAY, 시간: '20:00', 제목: '내가 더한 게임', 분류: '', 장소: '', 메모: '', 순서: 9 }), game); await H.waitForFunction(() => S.pending === 0 && !FB.tripDocs.some(d => d.pending) && FB.meta.rows && !FB.meta.rows.fromCache && !FB.meta.rows.hasPendingWrites); await sleep(400); await reads(H);
  await H.goBack(); await inCircle(H, cid, 'plan'); await H.waitForFunction(() => document.querySelector('#view').textContent.includes('내가 더한 게임')); check(await nil(H), '내가 그 모임에서 고친 것은 돌아오자마자 보이고 읽기 0'); check(await H.evaluate(() => JSON.stringify(S.data).includes('내가 더한 게임') && !JSON.stringify(S.data).includes('지호가 더한 점심')), '모은 줄은 S.data 에 섞이지 않음');
  // 남이 지운 것
  await drop(`groups/${hike}/rows/h-4`); await H.evaluate(() => { CR.mix.gap = 0; }); await act(hike, { plan: now() }); await H.waitForFunction(s => !document.querySelector(s), {}, line(hike, 'h-4')); check(true, '남이 지운 줄은 다시 읽으면 사라짐'); await reads(H);
  const mark = await H.evaluate(() => localStorage.getItem(`${STORE}:cmix`)), mo = JSON.parse(mark); check(mo.uid === haon && Object.keys(mo).sort().join() === 'f,p,uid' && [mo.p, mo.f].every(o => Object.values(o).length && Object.values(o).every(x => Object.keys(x).every(k => ['a', 'at', 'n', 'p', 'm', 'day', 'soft'].includes(k)))) && !/[가-힣]/.test(mark), '이 기기에 남는 것은 언제 읽었는지뿐 (글자 내용 없음)', mark);
  const reload = async (p, day = DAY) => { await p.goto(`${BASE}?emu&as=${p === H ? 'haon' : 'jiho'}&today=${day}`, { waitUntil: 'domcontentloaded' }); await signedIn(p); };
  await reload(H); await inCircle(H, cid, 'plan'); await calm(H); check((await tabs(H)) === '모임,일정*,피드,멤버' && await nil(H) && !(await H.$(`#view [data-action="mix-more"][data-trip="${jeju}"]`)) && !!(await H.$(line(hike, 'h-5'))) && !(await H.$(line(hike, 'h-4'))), '새로고침: 보던 칸 그대로, 바뀐 것이 없으면 읽기 0, 지워진 줄이 되살아나지 않음', await seen(H));
  await H.goto('about:blank'); await plan(game, 'g-9', DAY, '21:00', '없는 사이에'); await act(game, { plan: now() }); await reload(H); await inCircle(H, cid, 'plan'); await H.waitForSelector(line(game, 'g-9')); await calm(H); await sleep(500); check(same(await reads(H), [game]), '없는 사이에 바뀐 모임만 한 번');
  await H.evaluate(() => delLS('cmix')); await reload(H); await inCircle(H, cid, 'plan'); await H.waitForFunction(() => new Set(window.__rd).size === 3); await calm(H); await sleep(400); const r3 = await reads(H); check(new Set(r3).size === 3 && [hike, game].every(g => r3.filter(x => x === g).length === 1), '목록에 바뀐 것이 없어도 표시가 없는 모임은 읽기가 시작되고, 모임마다 한 번만', r3.length);
  await reload(H, D(15)); await inCircle(H, cid, 'plan'); await H.waitForFunction(() => window.__rd.length >= 3); await calm(H); v = await seen(H); check(v[0][0] === '1월 15일 (금), 오늘' && !(await H.$('[data-key="mxd-2027-01-14"]')) && v[0][1].startsWith('제주 여행(4일차)'), '다음 날 열면 새로 읽고 어제 줄이 없음', v[0]); await reload(H); await inCircle(H, cid, 'plan'); await calm(H);

  /* ══════════ 못 읽음: 하나 · 둘 · 거절 ══════════ */
  await H.evaluate(() => { CR.mix.gap = 0; }); await clearT(H); await reads(H);
  await H.evaluate(g => { window.__bad.set(g, 'unavailable'); }, hike); await act(hike, { plan: now() }); await H.waitForSelector('#view [data-action="mix-retry"]'); await sleep(300); for (let i = 0; i < 4; i++) { await H.evaluate(() => render()); await sleep(150); }
  const slot = () => H.evaluate(() => { const p = document.querySelector('#view .mix-g .cm-empty'); return p && [p.textContent, p.getAttribute('role'), p.closest('.mix-g').querySelector('h3 span').textContent, p.nextElementSibling.textContent, p.closest('.mix-g').querySelectorAll('.tl').length, document.querySelectorAll('#view .cm-empty').length].join('|'); });
  check((await slot()) === '주말 산행의 일정을 불러오지 못했어요.|alert|주말 산행|다시 시도|1|1' && !!(await H.$(line(game, 'g-9'))) && same(await reads(H), [hike]), '한 모임만 못 읽으면 그 덩어리 안에 한 줄과 ‘다시 시도’. 있던 줄과 다른 모임은 그대로, 저절로 되풀이해 묻지 않음', await slot());
  await H.evaluate(() => document.querySelector('#view .cm-empty').scrollIntoView({ block: 'center' })); await shots(H, 'mix-plan-err'); await noSideScroll(H, '그룹 [일정] 칸(하나 못 읽음)');
  await act(hike, { plan: now() }); await H.waitForFunction(() => window.__rd.length > 0); await sleep(400); check(same(await reads(H), [hike]), '그 모임이 또 바뀌면 한 번 더 물어봄');
  await H.evaluate(g => window.__bad.set(g, 'unavailable'), game); await act(game, { plan: now() }); await H.waitForSelector('#view [data-key="mx-err"]'); check((await text(H, '#view [data-key="mx-err"]')) === '모임 2개의 일정을 불러오지 못했어요.다시 시도' && !(await H.$('#view .cm-empty')) && await H.$eval('#view [data-key="mx-err"]', e => e.getAttribute('role')) === 'alert', '둘이 넘으면 칸 고르기 아래 한 줄로', await text(H, '#view [data-key="mx-err"]'));
  await H.evaluate(() => window.scrollTo(0, 0)); await shots(H, 'mix-plan-errs'); await shotsAt(H, 'mix-plan-errs', 360, 640); await noSideScroll(H, '그룹 [일정] 칸(둘 못 읽음)'); await reads(H);
  await H.evaluate(() => { window.__hold = new Promise(r => { window.__free = r; }); }); await tap(H, '#view [data-key="mx-err"] [data-action="mix-retry"]'); await H.waitForFunction(() => window.__rd.length === 2); check((await text(H, '#view [data-key="mx-err"]')) === '모임 2개의 일정을 불러오지 못했어요.불러오는 중…' && await H.$eval('#view [data-key="mx-err"] button', b => b.disabled), '다시 시도하는 동안');
  await H.evaluate(() => { window.__bad.clear(); window.__hold = null; window.__free(); }); await H.waitForFunction(() => !document.querySelector('#view [data-key="mx-err"], #view .cm-empty') && !CR.mix.busy.size); check(same((await reads(H)).sort(), [hike, game].sort()), '‘다시 시도’는 못 읽은 모임만, 다 읽으면 줄이 사라짐');
  await H.evaluate(g => window.__bad.set(g, 'permission-denied'), game); await act(game, { plan: now() }); await H.waitForFunction(g => !document.querySelector(`#view [data-trip="${g}"]`), {}, game); check(!(await H.$('#view .cm-empty, #view [data-key="mx-err"]')) && !(await toasts(H)).length, '거절되면(방금 빠진 모임) 오류로 보이지 않고 그 모임만 빠짐', await toasts(H)); await H.evaluate(() => window.__bad.clear()); await toPlan(H, cid); await tap(H, '#view [data-ct="meets"]'); await toPlan(H, cid); await H.waitForSelector(line(game, 'g-9'));
  // 받아 둔 것이 하나도 없는 기기에서 모두 실패
  const [K, , ctxK] = await enter('jiho'); await K.evaluate(gs => gs.forEach(g => window.__bad.set(g, 'unavailable')), [jeju, hike, game, other]); await K.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(K, cid, 'meets'); await tap(K, '#view [data-ct="plan"]'); await K.waitForSelector('#view [data-key="mx-err"]'); await K.waitForFunction(() => !CR.mix.busy.size); const vk = await seen(K);
  check((await text(K, '#view [data-key="mx-err"]')).startsWith('모임 3개의') && vk[0].length === 4 && !(await text(K, '#view')).includes('없어요'), '받아 둔 것 없이 모두 못 읽어도 모임 문서로 아는 줄이 있고 ‘없어요’라고 하지 않음', vk[0]); await ctxK.close();

  /* ══════════ 오프라인 ══════════ */
  await tap(H, '#view [data-ct="meets"]'); await clearT(H); await reads(H); H.offline = true; await H.setOfflineMode(true); await H.waitForFunction(() => !navigator.onLine); await tap(H, '#view [data-ct="plan"]'); await inCircle(H, cid, 'plan'); await H.waitForFunction(s => !!document.querySelector(s) && !CR.mix.busy.size, {}, line(jeju, 'j-1'));
  check((await text(H, '#view [data-key="mx-off"]')) === '오프라인이라 이 기기에 받아 둔 일정만 보여요.' && !(await H.$('#view .cm-empty, #view [data-key="mx-err"], #view .day-add[aria-busy]')) && !(await reads(H)).length, '오프라인: 받아 둔 것이 보이고 까닭 한 줄, 실패나 읽는 중으로 보이지 않음'); await shots(H, 'mix-plan-off'); await shotsAt(H, 'mix-plan-off', 360, 640);
  await more(H, read); await hasToast(H, '인터넷에 연결된 뒤에 할 수 있어요.'); check(!!(await H.$(`#view [data-action="mix-more"][data-trip="${read}"]:not([disabled])`)), '받아 둔 것이 없는 모임을 펼치면 알림, 버튼은 그대로'); await clearT(H); await more(H, fair); await H.waitForSelector(line(fair, 'f-1')); check(!(await toasts(H)).length, '받아 둔 모임은 오프라인에도 펼쳐짐');
  await plan(hike, 'h-6', D(16), '18:00', '끊긴 사이에'); await act(hike, { plan: now() }); await H.setOfflineMode(false); await H.waitForFunction(() => navigator.onLine); await H.waitForSelector(line(hike, 'h-6')); await H.waitForFunction(() => !document.querySelector('#view [data-key="mx-off"]')); await sleep(500); H.offline = false; check(!(await H.$('#view .cm-empty, #view [data-key="mx-err"]')), '이어지면 저절로 새것이 붙고 까닭 줄이 사라짐'); await calm(H);

  /* ══════════ 20개가 넘는 여행 · 긴 이름 · 배지 ══════════ */
  const big = await H.evaluate(() => createCircle('긴 그룹')), many = await mk(H, 'trip', '아주 길고 긴 이름을 가진 겨울 남해안 일주 자동차 여행 모임 이천이십칠', { 시작일: DAY, 종료일: '2027-02-20' }, {}, big), n2 = i => String(i).padStart(2, '0');
  await Promise.all(Array.from({ length: 45 }, (_, i) => plan(many, `b-${n2(i)}`, i < 18 ? D(14 + i) : `2027-02-${n2(i - 17)}`, i % 3 ? '10:00' : '', i ? `일정 ${i}` : '끝까지 다 적으면 두 줄이 넘어가는 아주 긴 제목의 일정도 잘리지 않고 그대로 보여야 해요', { 장소: i ? '' : '경상남도 통영시 어딘가에 있는 이름이 아주 긴 식당' }))); await H.waitForFunction(g => groupById(g).circle, {}, many);
  await toPlan(H, big); await reads(H); const nb = () => H.$$eval('#view [data-action="mix-plan"]', e => e.length), btn = () => H.evaluate(() => { const b = document.querySelector('#view [data-action="mix-more"]'), g = b && b.closest('section'); return b && [document.querySelectorAll('#view [data-action="mix-more"]').length, g === [...document.querySelectorAll('#view section.day')].pop(), b.getAttribute('aria-label')].join(); });
  check((await nb()) === 20 && (await btn()) === '1,true,아주 길고 긴 이름을 가진 겨울 남해안 일주 자동차 여행 모임 이천이십칠의 일정 더 보기', '스무 개를 받고 더 있으면 마지막으로 받은 날의 끝에 ‘일정 더 보기’', [await nb(), await btn()]);
  await noSideScroll(H, '그룹 [일정] 칸(긴 이름)'); await H.evaluate(() => window.scrollTo(0, 0)); await shots(H, 'mix-plan-long'); await shotsAt(H, 'mix-plan-long', 360, 640); await H.evaluate(() => document.querySelector('#view [data-action="mix-more"]').scrollIntoView({ block: 'center' })); await shots(H, 'mix-plan-more');
  await more(H, many); await H.waitForFunction(() => document.querySelectorAll('#view [data-action="mix-plan"]').length === 40); check(same(await reads(H), [many]) && (await btn()).startsWith('1,true') && await H.evaluate(() => document.activeElement.dataset.id === 'b-20'), '누르면 이어서 스무 개, 초점은 새 첫 줄');
  await go(H, many, 'b-30', '2027-02-13'); await H.goBack(); await inCircle(H, big, 'plan'); await calm(H); await sleep(300); check((await nb()) === 40 && await nil(H), '모임에 들렀다 와도 늘린 만큼 그대로', await nb());
  await H.evaluate(() => { CR.mix.gap = 0; }); await act(many, { plan: now() }); await H.waitForFunction(() => window.__rd.length > 0); await calm(H); await sleep(300); check((await nb()) === 40 && same(await reads(H), [many]), '누가 고쳐 다시 읽어도 받아 둔 만큼 한 번에', await nb());
  await more(H, many); await H.waitForFunction(() => document.querySelectorAll('#view [data-action="mix-plan"]').length === 45); check((await btn()) === null, '다 받으면 버튼이 없음');
  await H.evaluate(() => window.scrollTo(0, 0)); await Promise.all(Array.from({ length: 11 }, (_, i) => patch(`circles/${big}/requests/ga-${i}`, { name: `신청 ${i}`, photo: '', at: new Date() }))); await H.evaluate(() => loadCircleAsks(curCircle(), { force: true })); await H.waitForFunction(() => (document.querySelector('#view [data-ct="members"] .count-dot') || {}).textContent === '9+');
  check((await tabs(H)) === '모임,일정*,피드,멤버9+', '[일정]을 보는 동안에도 [멤버]에 신청 수', await tabs(H)); await noSideScroll(H, '그룹 칸 넷(배지 9+)'); await shots(H, 'mix-tabs'); await shotsAt(H, 'mix-tabs', 360, 640);

  /* ══════════ 빠진 모임은 그 자리에서 사라짐 ══════════ */
  await toPlan(H, cid); await clearT(H); await patch(`groups/${hike}`, { circle: '', circleName: '' }); await H.waitForFunction(g => !document.querySelector(`#view [data-trip="${g}"]`), {}, hike); check(!!(await H.$(line(jeju, 'j-1'))), '그룹에서 빼면 바로 사라지고 다른 모임은 그대로');
  await patch(`groups/${game}`, { memberUids: [jiho], owner: jiho }); await H.waitForFunction(g => !groupById(g) && !document.querySelector(`#view [data-trip="${g}"]`), {}, game); await drop(`groups/${jeju}`); await H.waitForFunction(g => !groupById(g) && !document.querySelector(`#view [data-trip="${g}"]`), {}, jeju); await sleep(500); check(!(await H.$('#view .cm-empty, #view [data-key="mx-err"]')) && await H.evaluate(() => S.circleTab === 'plan'), '모임에서 내보내지거나 다른 사람이 모임을 지워도 그 줄만 사라지고 오류가 없음');
  await toPlan(J, cid); await go(J, other, 'o-1', D(15)); await J.evaluate(g => { const real = confirmDialog; confirmDialog = async () => true; return Promise.resolve(deleteTrip(g)).finally(() => { confirmDialog = real; }); }, other); await inCircle(J, cid, 'meets'); check(await J.evaluate(() => !CR.mix.back && !GO), '연 모임을 지우면 그 그룹의 [모임] 칸으로, 돌아올 자리는 잊음'); await clearT(J);

  /* ══════════ 빈 칸 ══════════ */
  const c2 = await H.evaluate(() => createCircle('빈 그룹')), c3 = await H.evaluate(() => createCircle('잠잠한 그룹')); await toPlan(H, c2);
  check((await text(H, '#view .empty b')) === '이 그룹에서 함께하는 모임이 아직 없어요' && (await text(H, '#view .empty-go')) === '새 모임' && !!(await H.$('#view .empty-go.primary')) && !!(await H.$('#view [data-help="circle-plan"]')), '든 모임이 없는 그룹: 빈 칸과 ‘새 모임’'); await shots(H, 'mix-empty-plan-none'); await tap(H, '#view .empty-go'); await sheetReady(H, '.ov.open .tpl'); await h.closeSheets(H);
  await patch(`groups/${quiet}`, { circle: c3, circleName: '잠잠한 그룹' }); await H.waitForFunction((g, c) => groupById(g).circle === c, {}, quiet, c3); await toPlan(H, c3); check((await text(H, '#view .empty')) === '다가오는 일정이 없어요모임에 날짜나 일정을 더하면 여기에 모여요.모임 보기', '모임은 있는데 보일 것이 없음', await text(H, '#view .empty')); await shots(H, 'mix-empty-plan'); await shotsAt(H, 'mix-empty-plan', 360, 640); await noSideScroll(H, '그룹 [일정] 칸(빔)');
  const ph = await helpText(H, '#view [data-help="circle-plan"]'); check(ph.includes('내가 든 모임의 일정만 보여요. 그룹장도 자기가 들지 않은 모임의 일정은 볼 수 없어요.') && ph.includes('일정을 누르면 그 모임의 그날로 가요.') && ph.includes('숙소와 보류한 일정은 여기에 나오지 않아요.') && !/[·•—–!]/.test(ph), '[일정]의 도움말', ph);
  await tap(H, '#view [data-help="circle-plan"]'); await H.waitForFunction(() => overlays.length === 1); await sleep(400); await shots(H, 'mix-help-plan'); await H.goBack(); await H.waitForFunction(() => !overlays.length); await sleep(400);
  await tap(H, '#view .empty-go'); await inCircle(H, c3, 'meets'); check(true, '‘모임 보기’는 [모임] 칸으로');

  /* ══════════ 이 기기에 남은 표시를 지우는 곳 · 그룹이 없는 사람과 데모 ══════════ */
  const left = p => p.evaluate(() => Object.keys(localStorage).filter(k => /cmix$/.test(k)).length); check((await left(H)) === 1 && (await left(J)) === 1, '모아 보기를 연 사람에게는 표시가 하나');
  await H.evaluate(() => { history.replaceState(history.state, '', location.pathname + '?emu'); logout(); }); await sheetReady(H, '.ov.open .btn.danger, .ov.open .sheet-f .btn, .ov.open .btn.primary'); await H.evaluate(() => { const b = [...[...document.querySelectorAll('.ov.open')].pop().querySelectorAll('button')].find(b => b.textContent.trim() === '로그아웃'); b.click(); }); await H.waitForFunction(() => document.querySelector('#app').hidden && !FB.user); await sleep(300);
  check((await left(H)) === 0, '로그아웃하면 표시가 없어짐');
  await H.evaluate(() => localStorage.setItem(`${STORE}:cmix`, JSON.stringify({ uid: 'someone', p: { g: { a: '1' } } }))); await H.goto(`${BASE}?emu`, { waitUntil: 'domcontentloaded' }); await H.waitForFunction(() => FB.known && !FB.user); await sleep(200); check((await left(H)) === 0, '켰을 때 이미 풀려 있던 로그인에서도');
  await H.evaluate(() => localStorage.setItem(`${STORE}:cmix`, JSON.stringify({ uid: 'someone', p: { g: { a: '1' } } }))); await H.goto(`${BASE}?emu&as=seol&today=${DAY}`, { waitUntil: 'domcontentloaded' }); await signedIn(H); await onHub(H); await H.waitForFunction(() => CR.loaded); check(await H.evaluate(() => !CR.mix.plan.size && mixMark('g') === null), '다른 계정의 표시는 쓰지 않음'); await ctxH.close();
  const [N, seol, ctxN] = await enter('seol'); const solo = await mkGroup(N, { kind: 'trip', 이름: '설의 여행', 시작일: D(14), 종료일: D(16) }); await N.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, solo); await N.evaluate(g => openGroup(g, { tab: 'plan' }), solo); await sleep(600); await toHub(N); check(!!seol && (await left(N)) === 0 && await nil(N) && !(await N.$('.cir-row')), '그룹이 없는 사람: 모임을 열고 나와도 표시가 생기지 않고 모아 보기 읽기 0'); await ctxN.close();
  const ctxX = await browser.createBrowserContext(), X = await open(ctxX, `${BASE}?demo`, 'X'); await X.waitForFunction(() => MODE === 'demo' && S.landed); check(await X.evaluate(() => { showCircle('x'); mixVisit(curCircle()); return !S.circle && !CR.mix.key && !Object.keys(localStorage).some(k => /cmix$/.test(k)); }), '데모에는 아무것도 생기지 않음'); await ctxX.close();
  // 탈퇴: 지우는 동안 모임을 읽거나 표시를 다시 남기지 않음
  await toHub(J); await patch(`groups/${game}`, { memberUids: [jiho] }); for (const g of await J.evaluate(me => S.data.여행.filter(t => t.owner === me).map(t => t.id), jiho)) await patch(`groups/${g}`, { memberUids: [jiho] }); await sleep(500); await J.evaluate(() => { window.beforeWipe = true; });
  await quietDenied(async () => { await tap(J, '[data-action="settings"]'); await sheetReady(J, '.ov.open [data-act="delete-account"]'); await tap(J, '.ov.open [data-act="delete-account"]'); await sheetReady(J, '.ov.open [data-next]'); await tap(J, '.ov.open [data-next]'); await sheetReady(J, '.ov.open input[name="v"]'); await J.type('.ov.open input[name="v"]', '탈퇴'); await tap(J, '.ov.open [data-go]'); await J.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden])'), { timeout: 60000 }); });
  await sleep(500); check((await left(J)) === 0, '탈퇴 뒤에도 표시가 없음'); await ctxJ.close();
}

/* ══════════════════ 모아 보기 [피드](4단계): 최신순과 안전선 · 더 보기 · 사진 · 그 글로 가기와 돌아오기 · 새 글과 지운 글 · 기억 · 못 읽음 · 오프라인 · 모임이 열이 넘을 때 · 빈 칸 ══════════════════
 * 아름(Areum, 그룹장) · 나루(Naru, 같은 그룹. 아름이 들지 않은 모임이 하나 있음) */
async function feeds(h) {
  const { browser, BASE, open, check, tap, onHub, signedIn, hasToast, helpText, text, shots, shotsAt, noSideScroll, restGet, sleep, quietDenied, mkGroup } = h;
  const { patch, doc, inCircle } = kit(h);
  const { drop, clearT, toasts, tabs, chip } = formKit(h);
  const DAY = '2027-01-14', T0 = Date.now(), iso = min => `${new Date(T0 - min * 60000 + 9 * 3600000).toISOString().slice(0, 19)}+09:00`;
  const enter = async (as, name) => {
    const ctx = await browser.createBrowserContext(), p = await open(ctx, 'about:blank', name); await meter(p);
    await p.goto(`${BASE}?emu&as=${as}&today=${DAY}`, { waitUntil: 'domcontentloaded' }); await signedIn(p); await onHub(p); await p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
    return [p, await p.evaluate(() => myUid()), ctx];
  };
  const [[G, areum, ctxG], [N, naru, ctxN]] = [await enter('areum', 'G'), await enter('naru', 'N')];
  const people = { [areum]: { name: 'Areum', photo: 'av:1' }, [naru]: { name: 'Naru', photo: 'av:4' } };
  const mk = async (p, kind, 이름, more = {}, x = {}) => {
    const id = await mkGroup(p, { kind, 이름, 시작일: '', ...more }); await p.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, id);
    await patch(`groups/${id}`, { memberUids: [areum, naru], people, circle: cid, circleNo: 1, circleName: '등산 모임', ...x }); return id;
  };
  const post = (g, id, min, 본문, o = {}) => patch(`groups/${g}/rows/${id}`, { tab: '피드', uid: naru, 작성자: '옛 이름', 작성시각: iso(min), 본문, 사진정보: '', 좋아요: [], 토픽: '', ...o }), act = (g, o = { feed: new Date() }) => patch(`groups/${g}`, { activity: o });
  const pics = await G.evaluate(() => [['#2f6f5e', 800, 600], ['#b4552d', 600, 800], ['#345', 640, 640]].map(([c, w, h], i) => { const v = document.createElement('canvas'); v.width = w; v.height = h; const x = v.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.font = '90px sans-serif'; x.fillText(`photo ${i + 1}`, 60, h / 2); const b = v.toDataURL('image/jpeg', .8).split(',')[1]; v.width = v.height = 16; x.fillStyle = c; x.fillRect(0, 0, 16, 16); return { b, w, h, t: v.toDataURL('image/jpeg', .5) }; }));
  const photo = async (g, id, k) => { const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/groups/${g}/photos/${id}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { data: { bytesValue: pics[k].b }, mime: { stringValue: 'image/jpeg' }, w: { integerValue: `${pics[k].w}` }, h: { integerValue: `${pics[k].h}` }, uid: { stringValue: naru } } }) }); if (!r.ok) throw new Error(await r.text()); };
  const info = list => JSON.stringify(list.map(([id, k]) => ({ id, w: pics[k].w, h: pics[k].h, t: pics[k].t })));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), F = g => `feed:${g}`;
  const reads = p => p.evaluate(() => window.__rd.splice(0)), nil = async p => { await sleep(700); return !(await reads(p)).length; };
  /** 보이는 글의 id (위에서부터) */
  const posts = p => p.$$eval('#view article.post', e => e.map(x => x.dataset.id)), card = id => `#view article.post[data-id="${id}"]`;
  const next = p => p.evaluate(() => { const f = document.querySelector('#view [data-key="mx-next"]'); return f && [...f.children].map(e => `${e.textContent}${e.disabled ? '(꺼짐)' : ''}`).join('|'); });
  const calm = p => p.waitForFunction(() => S.circleTab === 'feed' && !!document.querySelector('#view [data-help="circle-feed"]') && ![...CR.mix.busy.keys()].some(k => k.startsWith('feed|')) && !CR.mix.next.size && !CR.mix.nexting && ![...mixWant(curCircle(), 'feed')].some(id => !CR.mix.feed.has(id) || CR.mix.feed.get(id).st === 'wait'));
  const toFeed = async (p, c) => { if (!(await p.evaluate(c => S.hub && S.circle === c, c))) { await p.evaluate(c => showCircle(c, { tab: 'meets' }), c); await inCircle(p, c, 'meets'); } await tap(p, '#view [data-ct="feed"]'); await inCircle(p, c, 'feed'); await calm(p); };
  /** 가로 스크롤과 누르는 곳. 글 안의 링크는 문장 속의 글자라 빼고 잼 (그 모임의 피드와 같은 모양) */
  const wide = async (p, where) => { await noSideScroll(p, where, false); const small = await p.$$eval('#view button', e => e.map(b => [b, b.getBoundingClientRect()]).filter(([, r]) => r.width && Math.min(r.width, r.height) < 43.5).map(([b, r]) => `${b.className} ${Math.round(r.width)}×${Math.round(r.height)}`)); check(!small.length, `${where}: 버튼은 44px 이상`, small); };
  const top = (p, s) => p.evaluate(s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top) : null; }, s);
  /** 처음부터 끝까지 화면에 그 글이 잠깐이라도 나왔는지 */
  const watch = (p, words) => p.evaluate(words => { window.__says = []; const look = () => { const t = document.querySelector('#view').textContent; for (const w of words) if (t.includes(w) && !window.__says.includes(w)) window.__says.push(w); }; window.__obs = new MutationObserver(look); window.__obs.observe(document.querySelector('#view'), { childList: true, subtree: true, characterData: true }); }, words), saw = p => p.evaluate(() => { window.__obs.disconnect(); return window.__says; });

  /* ══════════ 준비 ══════════ */
  const cid = await G.evaluate(() => createCircle('등산 모임')); await patch(`circles/${cid}`, { memberUids: [areum, naru] }); await N.waitForFunction(c => !!circleById(c), {}, cid);
  const jeju = await mk(G, 'trip', '제주 여행', { 시작일: '2026-11-01', 종료일: '2026-11-03', 토픽: '맛집, 풍경' }), hike = await mk(G, 'meetup', '주말 산행'), game = await mk(G, 'meetup', '보드게임', {}, { viewers: [areum], owner: naru });
  const kept = await mk(G, 'meetup', '보관한 모임'), shut = await mk(G, 'meetup', '피드 끈 모임', { modules: ['plan'] }), other = await mk(N, 'meetup', '비밀 산행', {}, { memberUids: [naru] }), lone = await mk(G, 'meetup', '그룹 밖 모임', {}, { circle: '', circleName: '' });
  const LONG = `바다가 보이는 길 https://example.com/walk 에서 시작해요.\n${'천천히 걸으면서 사진도 찍고 쉬었어요. '.repeat(12)}`;
  await Promise.all([
    ...[10, 20, 30, 40, 50, 60, 70].map((m, i) => post(hike, `h${i + 1}`, m, `산행 글 ${i + 1}`, i ? {} : { uid: areum, 좋아요: [naru, areum] })),
    post(jeju, 'j1', 15, '성산에서', { 사진정보: info([['mx-p1', 0], ['mx-p2', 1], ['mx-p3', 2]]), 토픽: '풍경', 수정됨: '예' }), post(jeju, 'j2', 45, LONG), post(jeju, 'j3', 9000, '지난 여행의 마지막 글'), patch(`groups/${jeju}/rows/c1`, { tab: '댓글', uid: naru, 글id: 'j1', 내용: '댓글 내용', 작성시각: iso(1) }),
    post(game, 'g1', 25, '사진이 없어진 글', { 사진정보: info([['mx-none', 0]]) }), post(game, 'g2', 55, '보드게임 글', { 사진정보: info([['mx-g2', 1]]) }),
    photo(jeju, 'mx-p1', 0), photo(jeju, 'mx-p2', 1), photo(jeju, 'mx-p3', 2), photo(game, 'mx-g2', 1),
    post(kept, 'k1', 5, '보관함에 든 글'), post(shut, 's1', 6, '피드를 끈 모임의 글'), post(other, 'o1', 7, '남의 모임의 글'), post(lone, 'l1', 8, '그룹 밖의 글'), photo(other, 'mx-o', 0),
  ]);
  await G.waitForFunction(ids => ids.every(id => (groupById(id) || {}).circle) && !FB.tripDocs.some(d => d.pending), {}, [jeju, hike, game, kept, shut]); await G.evaluate(g => setArchived(groupById(g), true), kept); await G.waitForFunction(() => S.pending === 0);
  await G.evaluate(g => openGroup(g, { tab: 'home' }), lone); await G.waitForFunction(() => FB.meta.rows && !FB.meta.rows.fromCache); await G.goBack(); await onHub(G); await G.waitForFunction(g => S.trip === g, {}, lone); await reads(G); // 마지막에 연 모임은 그룹 밖의 모임
  const stamp = async () => { const u = await restGet(`users/${areum}`), gs = await Promise.all([jeju, hike, game].map(g => restGet(`groups/${g}`))); return [JSON.stringify(((u.doc || {}).fields || {}).seen || null), ...gs.map(g => g.doc.updateTime)]; }, was = await stamp();

  /* ══════════ 누르기 전에는 읽지 않음 · 처음 여는 동안 ══════════ */
  await tap(G, chip(cid)); await inCircle(G, cid, 'meets'); await tap(G, '#view [data-ct="plan"]'); await inCircle(G, cid, 'plan'); await sleep(700); await tap(G, '#view [data-ct="members"]'); await sleep(300);
  check(!(await reads(G)).some(x => x.startsWith('feed:')) && await G.evaluate(() => !(loadLS('cmix', {}) || {}).f), '다른 세 칸을 보는 동안: 글을 읽지 않고 글의 표시도 없음');
  await watch(G, ['없어요', '못했어요', '산행 글', '성산에서']); await G.evaluate(() => { window.__hold = new Promise(r => { window.__free = r; }); });
  await tap(G, '#view [data-ct="feed"]'); await inCircle(G, cid, 'feed'); await G.waitForFunction(() => window.__rd.length === 3); await sleep(200);
  check((await tabs(G)) === '모임,일정,피드*,멤버' && !!(await G.$('#view .wait-box')) && await G.evaluate(() => { const f = document.querySelector('#fab'); return !f.hidden && f.textContent === '글쓰기'; }) && !(await saw(G)).length, '처음 여는 동안 ‘불러오는 중’ 하나뿐, ‘없어요’는 잠깐도 안 보이고 추가 버튼은 ‘글쓰기’', await tabs(G)); await shots(G, 'mix-feed-wait');
  await watch(G, ['없어요', '못했어요']); await G.evaluate(() => { window.__hold = null; window.__free(); }); await calm(G); await G.waitForSelector('#view article.post');
  const r1 = await reads(G); check(same(r1.slice().sort(), [F(game), F(hike), F(jeju)].sort()), '내가 든 이 그룹의 모임만 한 번씩 읽음(지난 여행도, 보기만 하는 모임도). 보관함에 넣은 모임, 피드를 끈 모임, 그룹 밖 모임, 남의 모임은 안 읽음', r1);

  /* ══════════ 최신순 · 안전선 · 카드 ══════════ */
  let v = await posts(G); check(same(v, ['h1', 'j1', 'h2', 'g1', 'h3', 'h4', 'j2', 'h5']) && (await next(G)) === '더 보기', '세 모임의 글이 최신순으로 섞이고, 다섯에서 끊긴 모임의 마지막 글보다 오래된 글(보드게임 하나, 여행 하나)은 아직 안 보임. 맨 아래 ‘더 보기’ 하나', [v, await next(G)]);
  const c = await G.evaluate(() => [...document.querySelectorAll('#view article.post')].slice(0, 2).map(a => ({ aria: a.getAttribute('aria-label'), who: a.querySelector('.who b').textContent, meet: a.querySelector('.gc-n span').textContent, time: a.querySelector('time').textContent, pav: (a.querySelector('.post-h img') || {}).src || '', btn: [a.querySelector('.post-more').textContent, a.querySelector('.post-more').getAttribute('aria-label')], like: (a.querySelector('.post-likes') || {}).textContent || '', order: [...a.children].map(e => e.className.split(' ')[0]).join(), cnt: (a.querySelector('.car-count') || {}).textContent || '', slides: a.querySelectorAll('.slide').length, pic: (a.querySelector('.slide') || { getAttribute() { return ''; } }).getAttribute('aria-label') })));
  check(c[0].aria === `Areum, 주말 산행, ${c[0].time}` && /^1\d분 전$/.test(c[0].time) && c[0].who === 'Areum' && c[0].meet === '주말 산행' && c[0].pav.endsWith('img/avatars/a1.webp') && same(c[0].btn, ['모임에서 보기', 'Areum의 글, 주말 산행 모임에서 보기']) && c[0].like === '좋아요 2Areum, Naru' && c[0].order === 'post-h,post-text,post-likes,post-more,post-pad', '글만 있는 카드: 쓴 사람의 얼굴과 이름, 모임 이름, 때, 좋아요 수, ‘모임에서 보기’', c[0]);
  check(c[1].who === 'Naru' && c[1].meet === '제주 여행' && same(c[1].btn, ['여행에서 보기', 'Naru의 글, 제주 여행에서 보기']) && c[1].cnt === '3장' && c[1].slides === 1 && c[1].pic === '사진 3장, 글 보기' && c[1].order === 'post-h,car,post-text,post-more,post-pad', '사진 글: 첫 장만 크게, 장수는 ‘3장’, 이름은 지금 모임의 것', c[1]);
  const all = await text(G, '#view'); check(!/보관함에 든|피드를 끈|남의 모임|그룹 밖|댓글 내용|수정됨|풍경|옛 이름|undefined|NaN/.test(all) && await G.evaluate(() => !document.querySelector('#view [id^="post-"], #view [id^="up-"], #view .ab, #view .post-cms, #view .ptopic, #view .more, #view [data-action="edit"], #view [data-action="lightbox"], #view .composer') && new Set([...document.querySelectorAll('#view [data-key]')].map(e => e.dataset.key)).size === document.querySelectorAll('#view [data-key]').length), '하트 · 댓글 · 토픽 · 글 메뉴 · 글쓰기 칸이 없고, 그 모임의 피드가 찾는 이름과 겹치지 않음');
  await quietDenied(async () => { check(same(await G.evaluate(g => Promise.all([FB.F.getDocsFromServer(mixFeedQuery(g)), FB.F.getDocFromServer(photoRef(g, 'mx-o'))].map(q => q.then(() => '읽힘', e => e.code))), other), ['permission-denied', 'permission-denied']), '화면을 속여 남의 모임의 글과 사진을 물어도 규칙이 거절'); }); await reads(G);

  /* ══════════ 사진 ══════════ */
  await G.waitForFunction(() => { const i = document.querySelector('#view img[data-pid="mx-p1"]'); return i && i.classList.contains('ok') && i.src.startsWith('blob:') && i.naturalWidth === 800; });
  await G.waitForFunction(() => PHOTO_GONE.has('mx-none')); check(await G.evaluate(g => S.trip === g && !PHOTO_URL.has('mx-p2') && !PHOTO_URL.has('mx-p3') && [...PHOTO_GONE].join() === 'mx-none', lone) && (await text(G, `${card('g1')} .slide`)) === '사진을 불러올 수 없어요', '마지막에 연 모임이 다른 모임이어도 그 글의 모임에서 사진을 받음. 카드마다 첫 장만, 정말 없는 사진만 ‘불러올 수 없어요’', await G.evaluate(() => [[...PHOTO_URL.keys()], [...PHOTO_GONE]]));
  await wide(G, '그룹 [피드] 칸'); await G.evaluate(() => window.scrollTo(0, 0)); await shots(G, 'mix-feed'); await shotsAt(G, 'mix-feed', 360, 640); await shotsAt(G, 'mix-feed', 430, 932);
  await G.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), card('g1')); await shots(G, 'mix-feed-photo-gone');
  await G.evaluate(s => { const i = document.querySelector(s); i.classList.remove('ok'); i.src = photosOf([...CR.mix.feed.values()].flatMap(e => e.rows).find(x => x.r.id === 'j1').r)[0].t; document.querySelector('#view article.post[data-id="j1"]').scrollIntoView({ block: 'center' }); }, '#view img[data-pid="mx-p1"]'); await G.screenshot({ path: h.join(h.SHOTS, 'mix-feed-photo-wait-light.png') }); await G.evaluate(() => render()); await G.waitForFunction(() => document.querySelector('#view img[data-pid="mx-p1"]').classList.contains('ok')); check(true, '흐린 미리보기에서 받은 사진으로');

  /* ══════════ 긴 글 · 링크 · 더 보기 ══════════ */
  check(await G.evaluate(s => { const a = document.querySelector(s); return a.querySelector('.post-text').classList.contains('clamp') && a.querySelector('[data-action="more-text"]').textContent === '더 보기'; }, card('j2')), '긴 글은 네 줄까지와 ‘더 보기’'); await G.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), card('j2')); await shots(G, 'mix-feed-long');
  await tap(G, `${card('j2')} [data-action="more-text"]`); await G.waitForFunction(s => !document.querySelector(`${s} .clamp`), {}, card('j2')); check(await G.evaluate(() => S.hub && S.circleTab === 'feed'), '‘더 보기’는 그 자리에서 펼침');
  await G.evaluate(s => { document.addEventListener('click', e => e.preventDefault(), { once: true }); document.querySelector(`${s} .post-text a`).click(); }, card('j2')); await sleep(200); const stay1 = await G.evaluate(() => S.hub && !GO);
  await G.evaluate(s => { const t = document.querySelector(`${s} .post-text`); getSelection().selectAllChildren(t); t.click(); }, card('j2')); await sleep(200); check(stay1 && await G.evaluate(() => { const ok = S.hub && !GO; getSelection().removeAllRanges(); return ok; }), '글 안의 링크를 누르거나 글자를 골라 둔 때는 그 모임으로 가지 않음');
  await G.evaluate(() => { window.__hold = new Promise(r => { window.__free = r; }); document.querySelector('#view [data-key="mx-next"]').scrollIntoView({ block: 'center' }); }); await reads(G); await tap(G, '#view [data-action="mix-next"]'); await G.waitForFunction(() => window.__rd.length === 1); check((await next(G)) === '불러오는 중…(꺼짐)' && same(await posts(G), v), '더 읽는 동안 버튼 자리에 ‘불러오는 중’, 보던 글은 그대로', await next(G)); await shots(G, 'mix-feed-more');
  await G.evaluate(() => { window.__hold = null; window.__free(); }); await G.waitForFunction(() => document.querySelectorAll('#view article.post').length === 12); await calm(G); const v2 = await posts(G);
  check(same(v2, [...v, 'g2', 'h6', 'h7', 'j3']) && same(await reads(G), [F(hike)]) && (await next(G)) === null, '‘더 보기’: 끊긴 모임만 한 번 더 읽고, 그 뒤의 글이 모두 아래에 붙음. 다 받으면 버튼이 없음', [v2, await next(G)]);
  await G.waitForFunction(s => document.activeElement === document.querySelector(s), {}, `${card('g2')} .post-more[data-action="mix-post"]`); check(true, '초점은 새로 보인 첫 글의 ‘모임에서 보기’'); await G.keyboard.press('Tab'); const ring = await G.evaluate(s => { const b = document.querySelector(s); b.focus({ preventScroll: true }); return [b.matches(':focus-visible'), parseFloat(getComputedStyle(b).outlineOffset)]; }, `${card('g2')} .post-more[data-action="mix-post"]`); check(ring[0] && ring[1] < 0, '초점 테두리는 버튼 안쪽에 (카드가 밖을 자름)', ring); check(same(await stamp(), was), '보기만 하는 동안: 내 본 시각도 모임 문서도 그대로'); await G.evaluate(() => window.scrollTo(0, 0));

  /* ══════════ 그 글로 가기 · 돌아오기 ══════════ */
  const at = p => p.evaluate(() => ({ hub: S.hub, c: S.circle, t: S.circleTab, n: history.length, back: !!CR.mix.back }));
  const arrive = (p, g, id) => p.waitForFunction((g, id) => !S.hub && S.trip === g && S.tab === 'feed' && !GO && !!document.getElementById(`post-${id}`), {}, g, id);
  const go = async (p, g, id, s) => { await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), card(id)); await sleep(150); const a = { ...(await at(p)), top: await top(p, card(id)) }; await tap(p, s || `${card(id)} .post-more[data-action="mix-post"]`); await arrive(p, g, id); await sleep(250); return a; };
  const back = async (p, c, how = 'goBack') => { if (how === 'goBack') await p.goBack(); else await tap(p, '#back'); await inCircle(p, c, 'feed'); await sleep(300); };
  /** 그 글의 머리가 화면 머리 바로 아래에 보임 (맨 아래 글이면 화면 안) */
  const there = (p, id) => p.evaluate(id => { const r = document.getElementById(`post-${id}`).getBoundingClientRect(), t = document.querySelector('#top').offsetHeight; return [r.top >= t - 1 && r.top < innerHeight - 80, Math.round(r.top - t)]; }, id);
  const a1 = await go(G, hike, 'h2', `${card('h2')} .post-text`), w1 = await there(G, 'h2'); check(w1[0] && w1[1] < 40, '글을 누르면 그 모임의 피드, 그 글이 맨 위에', w1); await shots(G, 'mix-feed-arrive'); await back(G, cid); const t1 = await top(G, card('h2'));
  check(Math.abs(t1 - a1.top) <= 2 && !(await at(G)).back && await G.evaluate(s => document.activeElement === document.querySelector(s), `${card('h2')} .post-more[data-action="mix-post"]`) && same(await posts(G), v2) && await nil(G), '뒤로: [피드]의 같은 자리, 초점은 그 글의 버튼, 늘린 글도 그대로이고 다시 묻지 않음', [a1.top, t1]); await shots(G, 'mix-back');
  // 토픽을 골라 두었거나 앨범을 보던 모임
  await G.evaluate(g => { saveLS('feedTopics', { [g]: ['맛집'] }); FEED_MODE = 'album'; }, jeju); await post(jeju, 'j4', 9001, '맛집 글', { 토픽: '맛집' }); await go(G, jeju, 'j1', `${card('j1')} .slide`); check((await there(G, 'j1'))[0] && await G.evaluate(g => FEED_MODE === 'posts' && !loadLS('feedTopics', {})[g].length && !document.querySelector('.lb'), jeju), '사진을 누르면 크게 보기가 아니라 그 글로. 앨범 보기나 고른 토픽에 가려진 글도 보이게 풂', await there(G, 'j1'));
  await G.waitForFunction(() => ['mx-p1', 'mx-p2', 'mx-p3'].every(id => document.querySelector(`#view img[data-pid="${id}"]`).classList.contains('ok'))); check(await G.evaluate(() => [...PHOTO_GONE].join() === 'mx-none'), '그 모임에서도 사진 세 장이 다 나옴'); await back(G, cid, 'back'); check((await at(G)).t === 'feed', '‘‹’로도 [피드]로');
  await G.evaluate(g => saveLS('feedTopics', { [g]: ['풍경'] }), jeju); await go(G, jeju, 'j1'); check(await G.evaluate(g => loadLS('feedTopics', {})[g].join() === '풍경', jeju), '고른 토픽에 든 글이면 토픽을 건드리지 않음'); await G.evaluate(() => delLS('feedTopics')); await back(G, cid);
  const len = (await at(G)).n; for (let i = 0; i < 2; i++) { await go(G, hike, 'h4'); await back(G, cid); } check((await at(G)).n === len, '몇 번을 오가도 history 항목이 늘지 않음', [len, (await at(G)).n]);
  await go(G, hike, 'h7'); check((await there(G, 'h7'))[0], '맨 아래의 글도 화면 안에'); await back(G, cid); await reads(G);

  /* ══════════ 새 글 · 보던 자리 · 지운 글 ══════════ */
  await G.evaluate(() => { CR.mix.gap = 0; }); await calm(G); v = await posts(G);
  await G.evaluate(s => { const a = document.querySelector(s); a.scrollIntoView({ block: 'start' }); window.__img = a.querySelector('.slide img'); }, card('j1')); await sleep(200); const y0 = await top(G, card('j1'));
  await post(hike, 'h8', 1, '방금 올린 글'); await act(hike); await G.waitForSelector(card('h8')); await calm(G); const y1 = await top(G, card('j1'));
  check(same(await reads(G), [F(hike)]) && same(await posts(G), ['h8', ...v]) && Math.abs(y1 - y0) <= 1 && await G.evaluate(() => window.__img.isConnected && window.__img === document.querySelector('#view img[data-pid="mx-p1"]')) && !(await toasts(G)).length && !(await G.$('#newpill.show')), '새 글이 오면 그 모임만 한 번 읽음. 보던 글은 같은 높이, 사진도 그대로, 알림 없음', [y0, y1, await posts(G)]);
  await act(hike, { plan: new Date(), feed: new Date((await doc(`groups/${hike}`)).activity.feed) }); check(await nil(G), '일정만 바뀐 것으로는 글을 다시 읽지 않음');
  await drop(`groups/${hike}/rows/h3`); await act(hike); await G.waitForFunction(s => !document.querySelector(s), {}, card('h3')); await calm(G); check(same(await posts(G), ['h8', ...v.filter(x => x !== 'h3')]), '남이 지운 글은 다시 읽으면 사라지고 나머지는 그대로', await posts(G));
  await drop(`groups/${hike}/rows/h2`); await clearT(G); await G.evaluate(s => document.querySelector(s).click(), `${card('h2')} .post-more`); await G.waitForFunction(g => !S.hub && S.trip === g && S.tab === 'feed' && !GO, {}, hike); await sleep(300); check(!(await toasts(G)).length && !!(await G.$('#post-h8')), '그사이 지워진 글을 누르면 알림 없이 그 모임의 피드'); await back(G, cid); await G.waitForFunction(s => !document.querySelector(s), {}, card('h2')); check(true, '돌아오면 그 글이 없음'); await reads(G);
  // 다섯이 넘게 밀려도 이어지고, 하나만 묻고 이어 붙임
  await G.evaluate(() => { const e = [...CR.mix.feed.values()].find(x => x.rows.some(y => y.r.id === 'h8')); e.want = 5; }); v = await posts(G); await post(hike, 'h9', .8, '또 새 글'); await act(hike); await G.waitForSelector(card('h9')); await calm(G); check(same(await posts(G), ['h9', ...v]) && same(await reads(G), [F(hike)]), '새 글이 옛 글을 밀어내도 보던 글이 줄지 않음', await posts(G));

  /* ══════════ 기억 · 새로고침 ══════════ */
  await tap(G, '#view [data-ct="meets"]'); await tap(G, '#view [data-ct="feed"]'); await calm(G); check(await nil(G), '칸을 오가도 다시 묻지 않음');
  const mark = await G.evaluate(() => localStorage.getItem(`${STORE}:cmix`)), mo = JSON.parse(mark); check(Object.values(mo.f).length === 3 && Object.values(mo.f).every(x => Object.keys(x).every(k => ['a', 'at', 'n', 'p', 'm', 'soft'].includes(k))) && !/[가-힣]|mx-p|data:/.test(mark), '이 기기에 남는 것은 언제 읽었는지뿐 (글과 사진 없음)', mark);
  check(await G.evaluate(() => !JSON.stringify(S.data).includes('보드게임 글')), '모은 글은 S.data 에 섞이지 않음');
  const reload = async () => { await G.goto(`${BASE}?emu&as=areum&today=${DAY}`, { waitUntil: 'domcontentloaded' }); await signedIn(G); await inCircle(G, cid, 'feed'); await calm(G); };
  await reload(); v = await posts(G); check((await tabs(G)) === '모임,일정,피드*,멤버' && await nil(G) && v[0] === 'h9' && v.includes('j1') && !v.includes('h3') && !v.includes('h2'), '새로고침: 보던 칸 그대로, 바뀐 것이 없으면 읽기 0', v);
  await G.goto('about:blank'); await post(game, 'g3', .5, '없는 사이에'); await act(game); await reload(); await G.waitForSelector(card('g3')); await sleep(500); check(same(await reads(G), [F(game)]), '없는 사이에 바뀐 모임만 한 번');
  await G.evaluate(() => { const v = loadLS('cmix', {}); for (const x of Object.values(v.f)) x.at -= 61 * 60000; saveLS('cmix', v); }); await reload(); await sleep(300); check((await reads(G)).length === 3, '한 시간이 지나면 다시 읽음(좋아요와 지운 글)');

  /* ══════════ 못 읽음: 하나 · 둘 · ‘더 보기’ · 거절 · 모두 ══════════ */
  await G.evaluate(() => { CR.mix.gap = 0; }); await clearT(G); await reads(G); v = await posts(G);
  await G.evaluate(k => window.__bad.set(k, 'unavailable'), F(game)); await act(game); await G.waitForSelector('#view [data-key="mx-err"]'); await sleep(300); for (let i = 0; i < 4; i++) { await G.evaluate(() => render()); await sleep(150); }
  const err = () => G.evaluate(() => { const e = document.querySelector('#view [data-key="mx-err"]'); return e && `${e.textContent}|${e.getAttribute('role')}|${document.querySelectorAll('#view [role="alert"]').length}`; });
  check((await err()) === '보드게임의 글을 불러오지 못했어요.다시 시도|alert|1' && same(await posts(G), v) && same(await reads(G), [F(game)]), '한 모임만 못 읽으면 칸 고르기 아래 한 줄. 있던 글은 그대로, 저절로 되풀이해 묻지 않음', await err()); await G.evaluate(() => window.scrollTo(0, 0)); await shots(G, 'mix-feed-err'); await shotsAt(G, 'mix-feed-err', 360, 640); await wide(G, '그룹 [피드] 칸(하나 못 읽음)');
  await G.evaluate(k => window.__bad.set(k, 'unavailable'), F(jeju)); await act(jeju); await G.waitForFunction(() => document.querySelector('#view [data-key="mx-err"]').textContent.startsWith('모임 2개의 글을')); check((await err()) === '모임 2개의 글을 불러오지 못했어요.다시 시도|alert|1', '둘이면 수로', await err()); await reads(G);
  await G.evaluate(() => { window.__hold = new Promise(r => { window.__free = r; }); }); await tap(G, '#view [data-key="mx-err"] [data-action="mix-retry"]'); await G.waitForFunction(() => window.__rd.length === 2); check((await err()).startsWith('모임 2개의 글을 불러오지 못했어요.불러오는 중…') && await G.$eval('#view [data-key="mx-err"] button', b => b.disabled), '다시 시도하는 동안'); await G.evaluate(() => { window.__bad.clear(); window.__hold = null; window.__free(); });
  await G.waitForFunction(() => !document.querySelector('#view [data-key="mx-err"]')); await calm(G); check(same((await reads(G)).sort(), [F(game), F(jeju)].sort()) && same(await posts(G), v), '‘다시 시도’는 못 읽은 모임만, 다 읽으면 줄이 사라짐');
  // 더 보기가 실패
  await Promise.all([80, 81, 82, 83, 84, 85, 86].map((m, i) => post(game, `e${i}`, m, `보드게임의 옛 글 ${i}`))); await G.evaluate(() => delLS('cmix')); await reload(); await G.waitForSelector('#view [data-action="mix-next"]'); await reads(G); v = await posts(G);
  await G.evaluate(() => { for (const g of CR.mix.feed.keys()) window.__bad.set(`feed:${g}`, 'unavailable'); }); await tap(G, '#view [data-action="mix-next"]'); await G.waitForSelector('#view [data-key="mx-next"] [role="alert"]'); await sleep(300);
  check((await next(G)) === '글을 더 불러오지 못했어요.|다시 시도' && !(await G.$('#view [data-key="mx-err"]')) && same(await posts(G), v) && (await reads(G)).length === 1, '‘더 보기’를 못 읽으면 그 자리에만 알리고 있던 글은 그대로, 되풀이해 묻지 않음', await next(G)); await G.evaluate(() => document.querySelector('#view [data-key="mx-next"]').scrollIntoView({ block: 'center' })); await shots(G, 'mix-feed-more-err'); await wide(G, '그룹 [피드] 칸(더 보기 실패)');
  await G.evaluate(() => window.__bad.clear()); await tap(G, '#view [data-key="mx-next"] [data-action="mix-next"]'); await G.waitForFunction(n => document.querySelectorAll('#view article.post').length > n, {}, v.length); await calm(G); check(!(await G.$('#view [role="alert"]')) && same((await posts(G)).slice(0, v.length), v), '다시 누르면 아래에 이어 붙음');
  for (let i = 0; i < 6 && await G.$('#view [data-action="mix-next"]'); i++) { const n = (await posts(G)).length; await tap(G, '#view [data-action="mix-next"]'); await calm(G); if ((await posts(G)).length <= n) break; } v = await posts(G); check(!(await G.$('#view [data-action="mix-next"]')) && new Set(v).size === v.length && ['h7', 'e6', 'j3', 'j4'].every(x => v.includes(x)), '끝까지 누르면 빠진 글도 두 번 나온 글도 없음', v);
  await G.evaluate(k => window.__bad.set(k, 'permission-denied'), F(game)); await G.evaluate(() => { CR.mix.gap = 0; }); await act(game); await G.waitForFunction(g => !document.querySelector(`#view [data-trip="${g}"]`), {}, game); check(!(await G.$('#view [role="alert"]')) && !(await toasts(G)).length, '거절되면(방금 빠진 모임) 오류로 보이지 않고 그 모임의 글만 빠짐'); await G.evaluate(() => window.__bad.clear()); await tap(G, '#view [data-ct="meets"]'); await toFeed(G, cid); await G.waitForSelector(card('g3'));
  // 한 모임의 답이 늦음: 8초 뒤에는 온 것부터
  await G.evaluate(() => delLS('cmix')); await G.goto(`${BASE}?emu&as=areum&today=${DAY}`, { waitUntil: 'domcontentloaded' }); await signedIn(G); await tap(G, '#view [data-ct="meets"]'); await inCircle(G, cid, 'meets'); await G.waitForFunction(() => !CR.mix.busy.size); await G.evaluate(k => { CR.mix.feed.clear(); CR.mix.next.clear(); delLS('cmix'); window.__slow.set(k, new Promise(r => { window.__go = r; })); }, F(jeju)); await reads(G); await post(hike, 'h10', .2, '늦지 않은 글'); await act(hike); await sleep(400);
  await tap(G, '#view [data-ct="feed"]'); await G.waitForFunction(() => window.__rd.length === 3); await sleep(1500); const soon = !!(await G.$(card('h10'))); await G.waitForSelector(card('h10'), { timeout: 12000 }); check(!soon && await G.evaluate(() => CR.mix.busy.size === 1), '모임 하나가 늦으면 조금 기다렸다가 온 것부터 보임'); await G.evaluate(() => { window.__slow.clear(); window.__go(); }); await calm(G); await G.waitForSelector(card('j1'));
  // 받아 둔 것이 없는 기기에서 모두 실패
  const [K, , ctxK] = await enter('areum', 'K'); await K.evaluate(ks => ks.forEach(k => window.__bad.set(k, 'unavailable')), [jeju, hike, game].map(F)); await K.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(K, cid, 'meets'); await tap(K, '#view [data-ct="feed"]'); await K.waitForSelector('#view .empty'); await K.waitForFunction(() => !CR.mix.busy.size);
  check((await K.$$eval('#view .card', e => e.map(x => x.getAttribute('role')).join())) === 'alert', '모두 못 읽은 까닭은 바로 읽어 줌(role=alert)');
  check((await text(K, '#view .empty')) === '글을 불러오지 못했어요다시 시도' && !(await K.$('#view .e-art, #view [data-key="mx-err"], #view [data-key="mx-next"]')), '받아 둔 것 없이 모두 못 읽으면 가운데에 까닭과 ‘다시 시도’, 비었다고 하지 않음', await text(K, '#view .empty')); await shots(K, 'mix-feed-err-all'); await shotsAt(K, 'mix-feed-err-all', 360, 640);
  await tap(K, '#view [data-ct="plan"]'); await inCircle(K, cid, 'plan'); await K.waitForFunction(() => !CR.mix.busy.size); check(!(await text(K, '#view')).includes('못했어요'), '피드만 못 읽어도 다른 칸은 그대로'); await K.evaluate(() => window.__bad.clear()); await tap(K, '#view [data-ct="feed"]'); await K.waitForSelector(card('h10')); check(true, '칸을 다시 열면 다시 물어봄'); await ctxK.close();

  /* ══════════ 오프라인 ══════════ */
  await tap(G, '#view [data-ct="meets"]'); await clearT(G); await reads(G); await G.evaluate(() => CR.mix.feed.clear()); await watch(G, ['글이 없어요', '못했어요']); G.offline = true; await G.setOfflineMode(true); await G.waitForFunction(() => !navigator.onLine); await tap(G, '#view [data-ct="feed"]'); await inCircle(G, cid, 'feed'); await G.waitForSelector(card('h10')); await G.waitForFunction(() => !CR.mix.busy.size);
  check((await text(G, '#view [data-key="mx-off"]')) === '오프라인이라 이 기기에 받아 둔 글만 보여요.' && !(await G.$('#view [role="alert"], #view .wait-box')) && !(await reads(G)).length && !(await saw(G)).length, '오프라인: 받아 둔 글과 까닭 한 줄, 실패로 보이지 않고 여는 동안 ‘글이 없어요’가 잠깐도 안 보임'); await shots(G, 'mix-feed-off'); await shotsAt(G, 'mix-feed-off', 360, 640);
  if (await G.$('#view [data-action="mix-next"]')) { await tap(G, '#view [data-action="mix-next"]'); await hasToast(G, '인터넷에 연결된 뒤에 할 수 있어요.'); check((await next(G)) === '더 보기', '오프라인에서 ‘더 보기’: 알림, 버튼은 그대로'); await clearT(G); } else check(false, '오프라인에서 ‘더 보기’가 있어야 함', await posts(G));
  await post(hike, 'h11', .1, '끊긴 사이에'); await act(hike); await G.setOfflineMode(false); await G.waitForFunction(() => navigator.onLine); await G.waitForSelector(card('h11')); await G.waitForFunction(() => !document.querySelector('#view [data-key="mx-off"]')); await sleep(500); G.offline = false; check(!(await G.$('#view [role="alert"]')), '이어지면 저절로 새 글이 붙음'); await calm(G);
  // 받아 둔 글이 하나도 없음 (글을 연 적 없는 나루)
  await N.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(N, cid, 'meets'); N.offline = true; await N.setOfflineMode(true); await N.waitForFunction(() => !navigator.onLine); await tap(N, '#view [data-ct="feed"]'); const first = await N.evaluate(() => !!document.querySelector('#view .empty')); await N.waitForSelector('#view .empty'); check((await text(N, '#view .empty')) === '받아 둔 글이 없어요인터넷에 연결되면 불러와요.' && !first && !(await N.$('#view .e-art, #view [data-key="mx-off"]')), '오프라인이고 받아 둔 글이 없음', await text(N, '#view .empty')); await shots(N, 'mix-feed-off-none');
  await N.setOfflineMode(false); await N.waitForFunction(() => navigator.onLine); await N.waitForSelector(card('o1')); await sleep(500); N.offline = false; check((await posts(N)).includes('k1') && !(await posts(N)).includes('l1'), '그 모임에 든 사람에게는 그 글이 보이고, 보관함은 사람마다', await posts(N));

  /* ══════════ 빠진 모임 · 끈 기능 ══════════ */
  await toFeed(G, cid); await patch(`groups/${game}`, { modules: ['plan'] }); await G.waitForFunction(g => !document.querySelector(`#view article[data-trip="${g}"]`), {}, game); check(true, '그 모임에서 피드를 끄면 글이 바로 빠짐');
  await patch(`groups/${jeju}`, { memberUids: [naru], owner: naru }); await G.waitForFunction(g => !groupById(g) && !document.querySelector(`#view [data-trip="${g}"]`), {}, jeju); await sleep(400); check(!(await G.$('#view [role="alert"]')) && (await posts(G)).length > 0, '모임에서 내보내지면 그 모임의 글만 사라지고 오류가 없음');

  /* ══════════ 모임이 열이 넘을 때 ══════════ */
  const c2 = await G.evaluate(() => createCircle('모임이 많은 그룹')), c3 = await G.evaluate(() => createCircle('조용한 그룹')), n2 = i => String(i).padStart(2, '0'), base = (i, c, 이름, feed) => ({ 이름, kind: 'meetup', modules: ['plan', 'feed'], owner: areum, admins: [], memberUids: [areum, naru], people, inviteCode: `mixfeed${c.slice(0, 6)}${n2(i)}`, 시작일: '', 종료일: '', circle: c, circleNo: 1, circleName: '많은 그룹', ...(feed ? { activity: { feed } } : {}) });
  const at2 = m => new Date(T0 - m * 60000);
  for (let i = 0; i < 13; i++) { await patch(`groups/mixmany${n2(i)}`, base(i, c2, `모임 ${n2(i)}`, at2(100 + i * 10))); await post(`mixmany${n2(i)}`, `m${n2(i)}`, 100 + i * 10, `모임 ${n2(i)}의 글`); if (i === 2) for (let k = 0; k < 6; k++) await post(`mixmany${n2(i)}`, `x${k}`, 205 + k * 5, `이어지는 글 ${k}`); }
  for (let i = 0; i < 11; i++) await patch(`groups/mixcalm${n2(i)}`, base(i, c3, `조용한 ${n2(i)}`, i < 10 ? at2(10 + i) : null)); await post('mixcalm10', 'q1', 500, '열한 번째 모임의 글');
  await G.waitForFunction(() => S.data.여행.filter(g => /^mix(many|calm)/.test(g.id)).length === 24); await clearT(G); await reads(G); await toFeed(G, c2); let r2 = await reads(G); v = await posts(G);
  check(r2.length === 10 && new Set(r2).size === 10 && !r2.some(x => /1[012]$/.test(x)) && same(v, Array.from({ length: 10 }, (_, i) => `m${n2(i)}`).concat('x0', 'x1', 'x2', 'x3')) && (await next(G)) === '더 보기', '최근에 움직인 열 모임만 읽음', [r2.length, v]);
  const t2 = await G.evaluate(() => { const m = feedModel(curCircle()); return m.posts.map(p => p.t); }); check(t2.every((t, i) => !i || t <= t2[i - 1]) && t2.length === v.length, '화면의 글이 때 순서로'); await G.evaluate(() => document.querySelector('#view [data-key="mx-next"]').scrollIntoView({ block: 'center' })); await wide(G, '그룹 [피드] 칸(모임이 많음)');
  for (let i = 0; i < 6 && await G.$('#view [data-action="mix-next"]'); i++) { const old = await posts(G); await tap(G, '#view [data-action="mix-next"]'); await sleep(100); await calm(G); const now = await posts(G); if (!old.every(x => now.includes(x))) { check(false, '‘더 보기’ 뒤에 보던 글이 사라짐', [old, now]); break; } } v = await posts(G); r2 = await reads(G);
  check(v.length === 19 && new Set(v).size === 19 && same(v.filter(x => x[0] === 'm'), Array.from({ length: 13 }, (_, i) => `m${n2(i)}`)) && ['10', '11', '12'].every(k => r2.filter(x => x === `feed:mixmany${k}`).length === 1), '‘더 보기’로 나머지 모임도 한 번씩만 읽어 빠진 글이 없음. 그동안 보던 글이 도로 숨지 않음', [v, r2]);
  await watch(G, ['아직 올라온 글이 없어요', '더 보기']); await toFeed(G, c3); await G.waitForSelector(card('q1')); r2 = await reads(G); check(r2.length === 11 && !(await saw(G)).length, '앞의 열 모임에 글이 하나도 없으면 나머지를 저절로 이어서 읽고, 그동안 비었다고 하지 않음', r2.length);

  /* ══════════ 배지 · 빈 칸 · 도움말 · 개인정보 ══════════ */
  await toFeed(G, c2); await G.evaluate(() => window.scrollTo(0, 0)); await patch(`circles/${c2}`, { memberUids: [areum, naru] }); await Promise.all([...Array.from({ length: 11 }, (_, i) => patch(`circles/${c2}/requests/fa-${i}`, { name: `신청 ${i}`, photo: '', at: new Date() })), ...Array.from({ length: 11 }, (_, i) => patch(`circles/${c2}/asks/fp-${i}`, { name: `넣을 모임 ${i}`, kind: 'meetup', start: '', end: '', n: 2, no: 0, by: naru, at: new Date() }))]); await G.evaluate(async () => { await loadCircleAsks(curCircle(), { force: true }); await loadCirclePuts(curCircle(), { force: true }); });
  await G.waitForFunction(() => document.querySelectorAll('#view [data-key="ci-tabs"] .count-dot').length === 2); check((await tabs(G)) === '모임9+,일정,피드*,멤버9+', '[피드]를 보는 동안에도 두 칸의 신청 수', await tabs(G));
  for (const [w, k] of [[360, 640], [390, 844], [430, 932]]) { await G.setViewport({ width: w, height: k, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(250); const s = await G.evaluate(() => { const b = [...document.querySelectorAll('#view [data-key="ci-tabs"] button')], r = b.map(x => x.getBoundingClientRect()); return { side: document.documentElement.scrollWidth - innerWidth, h: Math.min(...r.map(x => x.height)), one: new Set(r.map(x => Math.round(x.top))).size, cut: b.filter(x => x.scrollWidth > x.clientWidth + 1).length, lines: b.filter(x => x.getBoundingClientRect().height > 60).length }; }); check(s.side <= 0 && s.h >= 40 && s.one === 1 && !s.cut && !s.lines, `네 칸과 배지 9+ 둘이 ${w}px 한 줄에 들어감, 잘린 글자 없음`, s); }
  await shotsAt(G, 'mix-tabs-badge', 360, 640); await shotsAt(G, 'mix-tabs-badge', 430, 932);
  const c4 = await G.evaluate(() => createCircle('빈 그룹')); await toFeed(G, c4); check((await text(G, '#view .empty')) === '이 그룹에서 함께하는 모임이 아직 없어요새 모임' && !!(await G.$('#view .empty-go.primary[data-action="circle-meet"]')) && !!(await G.$('#view .e-art')), '든 모임이 없는 그룹', await text(G, '#view .empty')); await shots(G, 'mix-empty-feed-none');
  await patch('groups/mixcalm00', { circle: c4 }); await G.waitForFunction(c => groupById('mixcalm00').circle === c, {}, c4); await calm(G); await G.waitForFunction(() => document.querySelector('#view .empty b').textContent.startsWith('아직')); check((await text(G, '#view .empty')) === '아직 올라온 글이 없어요모임에 올린 글과 그룹 전체 글이 여기에 모여요.' && await G.evaluate(() => !document.querySelector('#fab').hidden), '모임은 있는데 글이 없음: 추가 버튼 ‘글쓰기’가 있어서 버튼을 하나 더 두지 않음', await text(G, '#view .empty')); await shots(G, 'mix-empty-feed'); await shotsAt(G, 'mix-empty-feed', 360, 640); await wide(G, '그룹 [피드] 칸(빔)');
  const hp = await helpText(G, '#view [data-help="circle-feed"]'); check(['내가 든 모임의 글과, 다른 모임에서 그룹 전체로 올린 글이 보여요. 모임에만 올린 글은 그룹장도 볼 수 없어요.', '내가 든 모임의 글은 눌러서 그 모임에서 좋아요와 댓글을 남겨요.', '댓글은 그 모임의 멤버만 봐요.', '여기서 봐도 모임의 새 소식 표시는 그대로 남아요.'].every(x => hp.includes(x)) && !/[·•—–!]/.test(hp), '[피드]의 도움말', hp);
  await tap(G, '#view [data-help="circle-feed"]'); await G.waitForFunction(() => overlays.length === 1); await sleep(400); await shots(G, 'mix-help-feed'); await G.goBack(); await G.waitForFunction(() => !overlays.length); await sleep(400);
  await patch('groups/mixcalm00', { owner: naru, viewers: [areum] }); await G.waitForSelector('#view .empty-go'); check((await text(G, '#view .empty')).endsWith('여기에 모여요.모임 보기') && await G.evaluate(() => document.querySelector('#fab').hidden), '글을 쓸 수 있는 모임이 없으면 추가 버튼이 없고 ‘모임 보기’', await text(G, '#view .empty'));
  await tap(G, '#view .empty-go'); await inCircle(G, c4, 'meets'); check(true, '‘모임 보기’는 [모임] 칸으로');
  const pv = await G.evaluate(() => { const d = document.createElement('div'); d.innerHTML = privacyHTML(); d.innerHTML += HELP.get('pv-0').rows.join(' '); return d.textContent; }); check(pv.includes('그룹 화면에서 모임의 일정과 글을 마지막으로 받은 시각도 적어 둬요.') && pv.includes('로그아웃하면 사본과 사진 캐시, 받은 시각, AI 대화를 지워요.'), '개인정보 안내: 이 기기에 받은 시각을 적어 두고 로그아웃하면 지움');
  // 날짜 칸이 글자인 예전 일정이 있는 모임의 일정 화면
  await patch(`groups/${hike}/rows/odd`, { tab: '일정', uid: naru, 날짜: '미정', 시간: '', 제목: '날짜가 글자인 일정' }); await G.evaluate(g => openGroup(g, { tab: 'plan' }), hike); await G.waitForFunction(() => document.querySelector('#view').textContent.includes('날짜가 글자인 일정')); check(await G.evaluate(() => { const s = [...document.querySelectorAll('#view section.day')].find(x => x.textContent.includes('날짜가 글자인 일정')); return s.querySelector('h2').textContent === '날짜 미정' && !document.querySelector('#day-미정'); }), '날짜 칸에 글자가 든 일정도 일정 화면이 멈추지 않고 ‘날짜 미정’에');
  for (const x of [ctxG, ctxN]) await x.close();
}

/* ══════════════════ 모아 보기(4단계)의 드문 때: 이 기기에서 처음 여는 모임(보관본에 일부만 있음) · 보는 동안 차례가 바뀜 · 펼친 것을 못 읽음 · 서버에 닿지 않음 · 읽을 모임이 없음 ══════════════════
 * 솔비(Solbi, 그룹장. 글과 일정을 쓴 사람) · 태희(Taehee, 같은 그룹. 이 기기에서 모임을 연 적이 없음). 오늘은 2027-01-14 (목) */
async function firsts(h) {
  const { browser, BASE, open, check, tap, onHub, toHub, signedIn, text, shots, shotsAt, noSideScroll, sleep, mkGroup } = h;
  const { patch, inCircle } = kit(h);
  const DAY = '2027-01-14', D = n => `2027-01-${String(n).padStart(2, '0')}`, T0 = Date.now(), iso = min => `${new Date(T0 - min * 60000 + 9 * 3600000).toISOString().slice(0, 19)}+09:00`;
  const enter = async (as, name) => {
    const ctx = await browser.createBrowserContext(), p = await open(ctx, 'about:blank', name); await meter(p);
    await p.goto(`${BASE}?emu&as=${as}&today=${DAY}`, { waitUntil: 'domcontentloaded' }); await signedIn(p); await onHub(p); await p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
    return [p, await p.evaluate(() => myUid()), ctx];
  };
  const [[O, solbi, ctxO], [T, taehee, ctxT]] = [await enter('solbi', 'O'), await enter('taehee', 'T')];
  const people = { [solbi]: { name: 'Solbi', photo: '' }, [taehee]: { name: 'Taehee', photo: '' } }, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const club = async name => { const c = await O.evaluate(n => createCircle(n), name); await patch(`circles/${c}`, { memberUids: [solbi, taehee] }); await T.waitForFunction(c => !!circleById(c), {}, c); return c; };
  const mk = async (c, kind, 이름, more = {}, x = {}) => {
    const id = await mkGroup(O, { kind, 이름, 시작일: '', ...more }); await O.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0 && !!groupById(id), {}, id);
    await patch(`groups/${id}`, { memberUids: [solbi, taehee], people, circle: c, circleNo: 1, circleName: '모임들', ...x }); await T.waitForFunction((g, c) => (groupById(g) || {}).circle === c, {}, id, c); return id;
  };
  const row = (g, id, tab, o) => patch(`groups/${g}/rows/${id}`, { tab, uid: solbi, ...o }), plan = (g, id, 날짜, 시간, 제목) => row(g, id, '일정', { 날짜, 시간, 제목 });
  const post = (g, id, min) => row(g, id, '피드', { 작성자: 'Solbi', 작성시각: iso(min), 본문: `${id} 지난 이야기\n둘째 줄\n셋째 줄`, 사진정보: '', 좋아요: [], 토픽: '' });
  const line = (g, id) => `#view [data-action="mix-plan"][data-trip="${g}"][data-id="${id}"]`, card = id => `#view article.post[data-id="${id}"]`;
  const calm = (p, kind) => p.waitForFunction(k => S.circleTab === k && !!document.querySelector(`#view [data-help="circle-${k}"]`) && !CR.mix.busy.size && !CR.mix.next.size && ![...mixWant(curCircle(), k)].some(id => !CR.mix[k].has(id) || CR.mix[k].get(id).st === 'wait'), {}, kind);
  const to = async (p, c, kind) => { if (!(await p.evaluate(c => S.hub && S.circle === c, c))) { await p.evaluate(c => showCircle(c, { tab: 'meets' }), c); await inCircle(p, c, 'meets'); } await tap(p, `#view [data-ct="${kind}"]`); await inCircle(p, c, kind); await calm(p, kind); };
  /** 모임 rows 의 서버 답(서버와 맞춰진 스냅샷)을 붙듦 · 놓음. 보관본의 스냅샷은 그대로 옴 */
  const hold = p => p.evaluate(() => {
    window.__sync = new Promise(r => { window.__synced = r; }); if (window.__held) return; window.__held = true; const F = FB.F;
    FB.F = { ...F, onSnapshot: (q, o, ok, no) => (/\/rows$/.test(q.path || '') ? F.onSnapshot(q, o, async s => { if (!s.metadata.fromCache && window.__sync) await window.__sync; ok(s); }, no) : F.onSnapshot(q, o, ok, no)) };
  }), free = p => p.evaluate(() => { const go = window.__synced; window.__sync = null; go(); });
  const inGroup = (p, g, tab) => p.waitForFunction((g, t) => !S.hub && S.trip === g && S.tab === t && FB.rowsTrip === g && !!FB.meta.rows, {}, g, tab), synced = (p, g) => p.waitForFunction(g => FB.rowsTrip === g && !!FB.meta.rows && !FB.meta.rows.fromCache && !GO, {}, g);
  const known = (p, g) => p.evaluate(g => ({ loaded: FB.loaded.has(g), part: !!(FB.part && FB.part.has(g)), kept: (loadLS('cache', {}).loaded || []).includes(g), wait: !!document.querySelector('#view .wait-box') }), g), WAIT = { loaded: false, part: false, kept: false, wait: true }, PART = { loaded: false, part: true, kept: false, wait: false }, DONE = { loaded: true, part: false, kept: true, wait: false };
  /** 그 요소가 머리 아래, 탭바 위에 있음 */
  const inView = (p, s) => p.evaluate(s => { const e = document.querySelector(s), r = e && e.getBoundingClientRect(); return !!r && r.top >= document.querySelector('#top').offsetHeight - 1 && r.top < document.querySelector('#tabbar').getBoundingClientRect().top - 40; }, s), pill = p => p.evaluate(() => (document.querySelector('#newpill.show') || {}).textContent || '');

  /* ══════════ 처음 여는 모임의 글: 옛 글이 ‘새 글’로 뜨지 않음 ══════════ */
  const c1 = await club('글 많은 그룹'), a = await mk(c1, 'meetup', '이야기 모임'), b = await mk(c1, 'meetup', '수다 모임');
  await Promise.all(Array.from({ length: 14 }, (_, i) => [post(a, `fa-${i}`, 2 + i * 2), post(b, `fb-${i}`, 3 + i * 2)]).flat()); await patch(`groups/${a}`, { activity: { feed: new Date() } }); await patch(`groups/${b}`, { activity: { feed: new Date() } });
  const press = async (p, id) => { await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), card(id)); await tap(p, `${card(id)} .post-more[data-action="mix-post"]`); };
  await sleep(500); await to(T, c1, 'feed'); await T.waitForSelector(card('fa-2')); await hold(T); await press(T, 'fa-2'); await inGroup(T, a, 'feed'); await sleep(900);
  let k = await known(T, a); check(same(k, WAIT) && !(await T.$('#view article.post')), '이 기기에서 연 적 없는 모임: 보관본에 글 다섯이 있어도 서버의 답이 올 때까지 ‘불러오는 중’', k);
  await free(T); await synced(T, a); await T.waitForFunction(() => rowsOf('피드').length === 14 && !!document.getElementById('post-fa-13')); await sleep(500); k = await known(T, a);
  const y1 = await T.evaluate(() => scrollY); check(y1 > 200 && (await pill(T)) === '' && await inView(T, '#post-fa-2') && same(k, DONE), '다 받은 다음 누른 셋째 글로 가고, 옛 글이 ‘새 글’로 뜨지 않음', [y1, await pill(T), k]);
  await post(a, 'fa-new', 0); await T.waitForFunction(() => rowsOf('피드').length === 15); await sleep(400); check((await pill(T)) === '새 글 1개' && await inView(T, '#post-fa-2'), '정말 새로 온 글은 알약으로', await pill(T));
  // 6초가 지나도 답이 없으면 보관본만으로 보여 주고, 늦게 온 답의 옛 글은 새 글로 세지 않음
  await T.goBack(); await inCircle(T, c1, 'feed'); await calm(T, 'feed'); await hold(T); await press(T, 'fb-2'); await inGroup(T, b, 'feed'); await T.waitForFunction(() => !!document.getElementById('post-fb-2') && !GO, { timeout: 12000 }); await sleep(400);
  k = await known(T, b); const n5 = await T.$$eval('#view article.post', e => e.length); check(n5 === 5 && same(k, PART) && (await T.evaluate(() => scrollY)) > 200, '6초 넘게 답이 없으면 받아 둔 글만으로 보여 주되, 다 받은 모임으로 치지 않음(기기에도 안 적음)', [n5, k]);
  await free(T); await synced(T, b); await T.waitForFunction(() => rowsOf('피드').length === 14 && !!document.getElementById('post-fb-13')); await sleep(500); k = await known(T, b); check((await pill(T)) === '' && await inView(T, '#post-fb-2') && same(k, DONE), '늦게 온 답의 옛 글도 ‘새 글’로 뜨지 않고, 그때 다 받은 모임이 됨', [await pill(T), k]);
  await post(b, 'fb-new', 0); await T.waitForFunction(() => rowsOf('피드').length === 15); await sleep(400); check((await pill(T)) === '새 글 1개', '그 뒤에 온 새 글은 알약으로', await pill(T));
  // 다 받은 적 있는 모임은 기다리지 않음
  await T.goBack(); await inCircle(T, c1, 'feed'); await hold(T); await T.evaluate(g => openGroup(g, { tab: 'feed', circle: S.circle }), a); await inGroup(T, a, 'feed'); await sleep(500); k = await T.evaluate(() => [document.querySelectorAll('#view article.post').length, FB.meta.rows.fromCache, !!document.querySelector('#view .wait-box')]); check(same(k, [15, true, false]), '다 받은 적 있는 모임은 서버의 답을 기다리지 않고 보관본으로 바로', k); await free(T); await synced(T, a);

  /* ══════════ 지난 회차가 여럿인 모임: 누른 날이 밀려나지 않음 ══════════ */
  const c2 = await club('회차 그룹'), wk = await mk(c2, 'meetup', '매주 모임', {}, { next: { date: D(16), time: '10:00', title: '다음 회차' } });
  await Promise.all([1, 3, 5, 6, 7, 9, 11, 12].map(n => plan(wk, `past-${n}`, D(n), '10:00', `지난 회차 ${n}`)).concat(plan(wk, 'w-1', D(16), '10:00', '다음 회차'), plan(wk, 'w-2', D(23), '10:00', '그다음 회차')));
  await to(T, c2, 'plan'); await hold(T); await tap(T, line(wk, 'w-1')); await inGroup(T, wk, 'plan'); await sleep(900); k = await known(T, wk); check(same(k, WAIT), '연 적 없는 모임의 줄을 누르면 서버의 답까지 ‘불러오는 중’', k);
  await free(T); await synced(T, wk); await T.waitForSelector('#day-2027-01-01'); await sleep(500); check(await inView(T, '#day-2027-01-16 [data-pid="w-1"]') && await inView(T, '#day-2027-01-16') && (await T.$$eval('#view section.day', e => e.length)) === 10, '지난 회차까지 다 그린 다음 누른 날로: 그 날이 화면 안에 있음', await T.evaluate(() => [scrollY, Math.round(document.querySelector('#day-2027-01-16').getBoundingClientRect().top)])); await shots(T, 'mix-arrive-first');

  /* ══════════ 오프라인에서 처음 여는 여행: 보이되 다 받은 것으로 치지 않음 ══════════ */
  const c3 = await club('바다 그룹'), sea = await mk(c3, 'trip', '남해 여행', { 시작일: D(10), 종료일: D(20) }, { 지역: '해외', 외화: 'USD' });
  await plan(sea, 's-1', D(16), '09:00', '바다 산책'); await row(sea, 'usd', '비용', { 날짜: D(11), 항목: '지난 외화 비용', 금액: 10, 통화: 'USD', 지불: '완료', 결제자: 'Solbi' }); await sleep(300);
  await to(T, c3, 'plan'); await T.waitForSelector(line(sea, 's-1')); T.offline = true; await T.setOfflineMode(true); await T.waitForFunction(() => !navigator.onLine); await tap(T, line(sea, 's-1')); await inGroup(T, sea, 'plan'); await T.waitForSelector('#day-2027-01-16 [data-pid="s-1"]', { timeout: 15000 }); await sleep(400);
  const stop = () => T.evaluate(() => regionStop(curTrip())); k = await known(T, sea); const s1 = await stop(); check(same(k, PART) && s1 === '비용을 아직 받는 중이에요. 잠시 뒤에 다시 골라 주세요.', '오프라인에서 처음 열면 받아 둔 일정이 보이고, 다 받은 모임이 아니라서 국내로 바꾸기는 기다리게 함', [k, s1]);
  await T.setOfflineMode(false); await T.waitForFunction(() => navigator.onLine); await T.waitForFunction(g => FB.meta.rows && !FB.meta.rows.fromCache && S.data.비용.some(r => r.id === 'usd'), { timeout: 40000 }, sea); await sleep(500); T.offline = false; k = await known(T, sea); const s2 = await stop(); check(same(k, DONE) && s2.startsWith('외화로 적은 금액이 1건'), '다시 연결되면 다 받은 모임이 되고, 지난 외화 비용까지 보고 답함', [k, s2]);

  /* ══════════ 다 받았던 모임의 보관본이 정리됨: 일부만 다시 담긴 것을 다 받은 것으로 보지 않음 ══════════ */
  // 같은 계정의 새 브라우저에 T 의 기기 사본(다 받은 모임 표시와 행 · 모아 보기를 읽은 때)만 옮김 = Firestore 보관본만 비워진 기기
  const kept = await T.evaluate(() => { persist(); return Object.fromEntries(['cache', 'cmix'].map(k => [k, loadLS(k, null)])); }), [Z, , ctxZ] = await enter('taehee', 'Z');
  await Promise.all([Z.waitForNavigation({ waitUntil: 'domcontentloaded' }), Z.evaluate(v => { persist = () => { }; for (const k of Object.keys(v)) saveLS(k, v[k]); location.reload(); }, kept)]);
  await signedIn(Z); await onHub(Z); await Z.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
  const had = await Z.evaluate((a, sea) => [FB.loaded.has(a) && FB.loaded.has(sea), S.data.피드.filter(r => r.여행 === a).length, S.data.비용.filter(r => r.여행 === sea).length], a, sea);
  await to(Z, c1, 'feed'); await Z.waitForSelector(card('fa-2')); await hold(Z); await press(Z, 'fa-2'); await inGroup(Z, a, 'feed'); await sleep(900);
  k = await known(Z, a); const z1 = await Z.evaluate(() => [FB.meta.rows.fromCache, FB.rowDocs.get(S.trip).length, document.querySelectorAll('#view article.post').length]); check(same(had, [true, 15, 1]) && !k.loaded && !k.part && z1[0] && z1[1] === 5 && z1[2] !== 5, '다 받았던 모임도 보관본에 글 다섯만 남아 있으면 그 다섯으로 바꾸지 않고 서버의 답을 기다림', [had, k, z1]);
  await free(Z); await synced(Z, a); await Z.waitForFunction(() => rowsOf('피드').length === 15 && !!document.getElementById('post-fa-13')); await sleep(500); k = await known(Z, a); check((await pill(Z)) === '' && await inView(Z, '#post-fa-2') && same(k, DONE), '답이 온 다음 누른 글이 화면 안에 있고, 옛 글이 ‘새 글’로 뜨지 않음', [await pill(Z), k]);
  await to(Z, c3, 'plan'); await Z.waitForSelector(line(sea, 's-1')); Z.offline = true; await Z.setOfflineMode(true); await Z.waitForFunction(() => !navigator.onLine); await tap(Z, line(sea, 's-1')); await inGroup(Z, sea, 'plan'); await Z.waitForSelector('#day-2027-01-16 [data-pid="s-1"]', { timeout: 15000 }); await sleep(400);
  k = await known(Z, sea); const z2 = await Z.evaluate(() => regionStop(curTrip())); check(same(k, PART) && z2 === '비용을 아직 받는 중이에요. 잠시 뒤에 다시 골라 주세요.', '오프라인이면 남은 것만 보이되 다 받은 모임으로 치지 않아서, 지난 외화 비용이 빠진 채로 국내로 바꾸게 두지 않음', [k, z2]);
  await Z.setOfflineMode(false); await Z.waitForFunction(() => navigator.onLine); await Z.waitForFunction(() => FB.meta.rows && !FB.meta.rows.fromCache && S.data.비용.some(r => r.id === 'usd'), { timeout: 40000 }); await sleep(500); Z.offline = false; k = await known(Z, sea); check(same(k, DONE), '다시 연결되면 다시 다 받은 모임', k); await ctxZ.close();

  /* ══════════ [일정]을 보는 동안 다른 모임이 앞으로 옴 ══════════ */
  const c4 = await club('차례 그룹'), g = []; for (const [n, name] of [[15, '첫째'], [16, '둘째'], [17, '셋째'], [25, '넷째'], [27, '다섯째']]) { const id = await mk(c4, 'trip', `${name} 여행`, { 시작일: D(n), 종료일: D(n + 1) }); g.push(id); await plan(id, `p${g.length}-1`, D(n), '09:00', `${name} 하나`); await plan(id, `p${g.length}-2`, D(n + 1), '09:00', `${name} 둘`); }
  const of = id => T.evaluate(id => [document.querySelectorAll(`#view [data-action="mix-plan"][data-trip="${id}"]`).length, !!document.querySelector(`#view [data-action="mix-more"][data-trip="${id}"]`)], id), slot = id => T.evaluate(id => { const x = [...document.querySelectorAll('#view .mix-g')].filter(e => e.dataset.key.startsWith(`mxg-${id}-`)).pop(); return [...x.querySelectorAll(':scope > .cm-empty, :scope > .day-add')].map(e => e.textContent).join('|'); }, id);
  await to(T, c4, 'plan'); check(same([await of(g[2]), await of(g[3])], [[2, false], [1, true]]), '가까운 셋은 줄이 보이고 넷째는 접힘', [await of(g[2]), await of(g[3])]);
  await plan(g[3], 'p4-0', DAY, '08:00', '앞당긴 일정'); await patch(`groups/${g[3]}`, { 시작일: DAY, activity: { plan: new Date() } }); await T.waitForSelector(line(g[3], 'p4-0')); await calm(T, 'plan'); await sleep(300); check(same(await of(g[2]), [2, false]) && !(await T.evaluate(id => CR.mix.open.has(id), g[2])), '넷째 모임이 맨 앞으로 와도 보던 셋째 모임의 줄이 그대로(눌러서 펼친 것으로 치지도 않음)', await of(g[2]));
  // 저절로 읽은 하나를 못 읽은 채로, 눌러서 펼친 모임도 못 읽음
  await T.evaluate(id => { CR.mix.gap = 0; window.__bad.set(id, 'unavailable'); }, g[0]); await patch(`groups/${g[0]}`, { activity: { plan: new Date() } }); await T.waitForSelector('#view [data-action="mix-retry"]'); await sleep(300); const e0 = [await slot(g[0]), !!(await T.$('#view [data-key="mx-err"]'))];
  await T.evaluate(id => window.__bad.set(id, 'unavailable'), g[4]); await tap(T, `#view [data-action="mix-more"][data-trip="${g[4]}"]`); await T.waitForFunction(() => !!document.querySelector('#view [data-key="mx-err"]') && !CR.mix.busy.size); await sleep(300);
  const e1 = [await slot(g[4]), await slot(g[0]), await text(T, '#view [data-key="mx-err"]')]; check(same(e0, ['첫째 여행의 일정을 불러오지 못했어요.|다시 시도', false]) && same(e1, ['다섯째 여행의 일정을 불러오지 못했어요.|다시 시도', '', '모임 2개의 일정을 불러오지 못했어요.다시 시도']), '‘일정 더 보기’를 못 읽으면 다른 모임을 이미 못 읽은 때에도 누른 자리에 까닭과 ‘다시 시도’가 남음. 저절로 읽은 것은 맨 위 한 줄로만', [e0, e1]);
  await T.evaluate(id => [...document.querySelectorAll('#view .mix-g')].filter(e => e.dataset.key.startsWith(`mxg-${id}-`)).pop().scrollIntoView({ block: 'center' }), g[4]); await shots(T, 'mix-plan-open-err'); await shotsAt(T, 'mix-plan-open-err', 360, 640); await noSideScroll(T, '그룹 [일정] 칸(펼친 것을 못 읽음)');
  await T.evaluate(() => window.__bad.clear()); if (await T.evaluate(id => { const x = [...document.querySelectorAll('#view .mix-g')].filter(e => e.dataset.key.startsWith(`mxg-${id}-`)).pop().querySelector('[data-action="mix-retry"]'); if (x) x.click(); return !!x; }, g[4])) { await T.waitForSelector(line(g[4], 'p5-2')); await calm(T, 'plan'); check(!(await T.$('#view [data-action="mix-retry"]')), '그 자리의 ‘다시 시도’로 다시 읽힘'); } else check(false, '그 자리의 ‘다시 시도’로 다시 읽힘');
  await toHub(T); await T.waitForFunction(() => !S.circle); await to(T, c4, 'plan'); check(same([await of(g[2]), await of(g[4])], [[1, true], [1, true]]), '그룹을 떠났다 오면 다시 가까운 셋만', [await of(g[2]), await of(g[4])]);

  /* ══════════ 서버에 닿지 않음: 한도가 지난 뒤 칸을 바꿔도 멈추지 않음 ══════════ */
  const c5 = await club('느린 그룹'), far = await mk(c5, 'trip', '먼 여행', { 시작일: D(20), 종료일: D(21) }); await plan(far, 'far-1', D(20), '09:00', '출발'); await sleep(300);
  await T.evaluate(c => showCircle(c, { tab: 'meets' }), c5); await inCircle(T, c5, 'meets'); await T.evaluate(() => { window.__trips = FB.meta.trips; Object.defineProperty(FB.meta, 'trips', { configurable: true, enumerable: true, get: () => ({ fromCache: true, hasPendingWrites: false }), set(v) { window.__trips = v; } }); }); // 모임 목록이 서버와 맞춰지지 않은 척
  const again = () => T.waitForSelector('#view [data-action="mix-retry"]', { timeout: 12000 }).then(() => true, () => false);
  await tap(T, '#view [data-ct="plan"]'); await inCircle(T, c5, 'plan'); const r1 = await again(); await tap(T, '#view [data-ct="feed"]'); await inCircle(T, c5, 'feed'); const w2 = !!(await T.$('#view .wait-box')), r2 = await again(); await tap(T, '#view [data-ct="plan"]'); await inCircle(T, c5, 'plan'); const r3 = await again();
  check(r1 && w2 && r2 && r3, '8초가 한 번 지난 뒤 칸을 바꿔도 ‘불러오는 중’에서 멈추지 않고 8초 뒤 ‘다시 시도’가 나옴', [r1, w2, r2, r3]);
  await T.evaluate(() => { Object.defineProperty(FB.meta, 'trips', { configurable: true, enumerable: true, writable: true, value: window.__trips }); mixVisit(curCircle()); }); await T.waitForSelector(line(far, 'far-1')); await calm(T, 'plan'); check(!(await T.$('#view [data-action="mix-retry"]')), '서버와 맞춰지면 저절로 읽음');

  /* ══════════ 읽을 모임이 없는 그룹의 [피드]: 다시 연결되면 까닭이 바뀜 ══════════ */
  const c6 = await club('글 없는 그룹'); await mk(c6, 'meetup', '피드 끈 모임', { modules: ['plan'] }); await to(T, c6, 'feed'); const says = () => T.evaluate(() => (document.querySelector('#view .empty b') || {}).textContent), f1 = await says();
  T.offline = true; await T.setOfflineMode(true); await T.waitForFunction(() => !navigator.onLine && document.querySelector('#view .empty b').textContent === '받아 둔 글이 없어요'); await T.setOfflineMode(false); await T.waitForFunction(() => navigator.onLine);
  const back = await T.waitForFunction(() => (document.querySelector('#view .empty b') || {}).textContent === '아직 올라온 글이 없어요', { timeout: 20000 }).then(() => true, () => false); await sleep(500); T.offline = false; check(f1 === '아직 올라온 글이 없어요' && back, '피드를 끈 모임만 있는 그룹: 다시 연결되면 ‘아직 올라온 글이 없어요’로 돌아옴', [f1, await says()]);
  for (const x of [ctxO, ctxT]) await x.close();
}

/* ══════════════════ 5단계 공개 범위와 카드: 비공개 · 친구만 공개 · 그룹 내 공개, 들지 않은 멤버가 보는 카드, 낡은 카드 맞추기, 정리하는 길 ══════════════════
 * 마루(Maru, 그룹장. 채원의 모임에는 들지 않음) · 채원(Chaewon, 모임 주인) · 민재(Minjae, 부그룹장. 역시 들지 않음) · 현아(Hyuna, 채원 모임의 관리자) · 결(Gyeol, 그룹 밖. 채원의 친구) */
async function scopes(h) {
  const { check, tap, sheetReady, onHub, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, restList, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, st, newIn, named, save, press, opened, cards, untrap } = formKit(h);
  const { names, moim, openSet, none, say } = putKit(h);
  const [[M, maru, ctxM], [C, chaewon, ctxC], [J, minjae, ctxJ], [Y, hyuna, ctxY], [X, gyeol, ctxX]] = [await login('maru'), await login('chaewon'), await login('minjae'), await login('hyuna'), await login('gyeol')];
  Object.assign(names, { [maru]: 'Maru', [chaewon]: 'Chaewon', [minjae]: 'Minjae', [hyuna]: 'Hyuna', [gyeol]: 'Gyeol' });
  await patch(`users/${chaewon}/friends/${gyeol}`, { name: 'Gyeol', photo: '', at: new Date() }); await patch(`users/${gyeol}/friends/${chaewon}`, { name: 'Chaewon', photo: '', at: new Date() });
  const TWELVE = 'at,born,count,date,end,kind,last,max,name,nextDate,open,until', clean = t => !/[·•—–!]/.test(t), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const cid = await M.evaluate(() => createCircle('동네 산악회')), base = `circles/${cid}`, all = [maru, chaewon, minjae, hyuna];
  await patch(base, { memberUids: all, admins: [minjae] }); for (const p of [C, J, Y]) await p.waitForFunction(c => (circleById(c) || { memberUids: [] }).memberUids.length === 4, {}, cid); await J.waitForFunction(c => isCircleRun(circleById(c)), {}, cid);
  const card = g => doc(`${base}/meets/${g}`), fcard = g => doc(`users/${chaewon}/cards/${g}`), grp = g => doc(`groups/${g}`);
  const scope = async g => { const d = await grp(g); return `${d.circleOpen || '-'}|${d.circleMax ?? '-'}|${d.circleUntil ?? '-'}|${(d.joinMode || {}).friends || '-'}`; };
  /** 채원의 모임을 그룹에 넣은 상태로 (범위는 비공개) */
  const mk = async (이름, members = [chaewon, hyuna], more = {}, x = {}) => {
    const id = await moim(C, 이름, members, { admins: members.includes(hyuna) ? [hyuna] : [], more });
    await patch(`groups/${id}`, { circle: cid, circleNo: 1, circleName: '동네 산악회', ...x }); await C.waitForFunction((g, c) => groupById(g).circle === c && !FB.tripDocs.some(d => d.pending), {}, id, cid); if (members.includes(hyuna)) await Y.waitForFunction((g, c) => (groupById(g) || {}).circle === c, {}, id, cid); return id;
  };
  /** 서버에 카드까지 심어 열어 둠. o: 카드의 칸을 일부러 낡게 */
  const plant = async (g, o = {}, open = 'card') => { const d = await grp(g), day = v => v || '', nx = (d.next || {}).date || ''; await patch(`groups/${g}`, { circleOpen: open, circleMax: 0, circleUntil: 0 }); await patch(`${base}/meets/${g}`, { name: d.이름, kind: d.kind, date: day(d.시작일), end: day(d.종료일), nextDate: nx, last: [day(d.시작일), day(d.종료일), nx].sort().pop() || '9999-12-31', count: d.memberUids.length, open, max: 0, until: 0, born: new Date(Date.now() - 864e5), at: new Date(Date.now() - 864e5), ...o }); };
  /** 공개 범위 창의 지금 모습 */
  const win = p => p.evaluate(() => {
    const o = [...document.querySelectorAll('.ov.open')].find(x => x.querySelector('[data-scb]')); if (!o) return null; const b = o.querySelector('[data-scb]'), vis = e => !!e && !!e.getClientRects().length;
    return { title: o.querySelector('h3').textContent, opts: [...b.querySelectorAll('[data-sc]')].map(x => `${x.querySelector('.t').textContent}${x.getAttribute('aria-checked') === 'true' ? '*' : ''}${x.disabled ? '(꺼짐)' : ''}`).join(), d: [...b.querySelectorAll('[data-sc] .d')].map(x => x.textContent).join('|'), how: vis(b.querySelector('[data-sc-m]')) ? b.querySelector('[data-sc-m][aria-pressed="true"]').textContent : '', pw: vis(b.querySelector('input[name=pw]')), why: (b.querySelector('#sc-why') || { textContent: '' }).textContent, reqs: (b.querySelector('[data-key="jm-reqs"]') || { textContent: '' }).textContent, foot: [...o.querySelectorAll('.sheet-f .btn')].map(x => x.textContent.trim() + (x.disabled ? '(꺼짐)' : '')).join() };
  });
  const openWin = async (p, g) => { await openSet(p, g); await tap(p, '.ov.open [data-act="joinmode"]'); await p.waitForSelector('.ov.open [data-scb]'); await sleep(350); return win(p); };
  const pick = async (p, s) => { await tap(p, `.ov.open [data-sc="${s}"]`); await sleep(150); }, store = p => tap(p, '.ov.open [data-sc-save]');
  const line = (p, act = 'joinmode') => p.$eval(`.ov.open [data-act="${act}"]`, e => `${e.querySelector('.t').firstChild.textContent.trim()}|${e.querySelector('.d').textContent}`);
  /** 설정을 다시 열어 그 줄을 봄 (범위 창은 설정을 닫고 열림). 설정은 연 채로 */
  const setLine = async (p, g) => { await none(p); await openSet(p, g); return line(p); };
  /** 내 모임까지 (그룹에서 연 모임이면 ‘뒤로’가 두 번) */
  const home = async p => { await closeSheets(p); await p.waitForFunction(() => !backDone); while (!(await p.evaluate(() => S.hub && !S.circle))) { const at = await p.evaluate(() => `${S.hub}|${S.circle}`); await tap(p, '#back'); await p.waitForFunction(a => `${S.hub}|${S.circle}` !== a, {}, at); } await onHub(p); };
  /** 그룹 화면 [모임] 칸을 새로 엶 (카드를 서버에서 다시 읽음) */
  const see = async (p, force = true) => { await home(p); if (force) await p.evaluate(() => { CR.cards.at = 0; }); await p.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(p, cid, 'meets'); await p.waitForFunction(() => CR.cards.cid === S.circle && !CR.cards.busy && (!!CR.cards.list || !!CR.cards.err)); await sleep(250); };
  /** ‘그룹의 다른 모임’의 줄들 */
  const rows = p => p.$$eval('#view [data-action="circle-card"]', els => els.map(e => [e.querySelector('b').textContent, ...[...e.querySelectorAll('.fc-d span')].map(x => x.textContent)].join('|'))), row = g => `#view [data-key="cc-${g}"]`;
  /** 카드 읽기와 모임 · 카드에 쓰는 것을 셈. __cbad: 읽기를 실패시킴 · __chold: 답을 붙듦 */
  const watch = p => p.evaluate(() => {
    const real = window.__watched = FB.F, tag = new WeakMap(), isCards = x => /^circles\/[^/]+\/meets$/.test(x || ''); born = new WeakSet(); window.__cr = 0; window.__cw = 0; window.__cbad = ''; window.__chold = null; // 새 모집 점의 읽기(born 순)는 dots 가 따로 셈
    FB.F = { ...real, orderBy: (k, ...a) => { const c = real.orderBy(k, ...a); if (k === 'born') born.add(c); return c; }, query: (r, ...a) => { const q = real.query(r, ...a); if (!a.some(c => born.has(c))) tag.set(q, r.path); return q; }, runTransaction: (...a) => { window.__cw++; return real.runTransaction(...a); }, updateDoc: (...a) => { window.__cw++; return real.updateDoc(...a); }, setDoc: (...a) => { window.__cw++; return real.setDoc(...a); }, deleteDoc: (...a) => { window.__cw++; return real.deleteDoc(...a); },
      getDocsFromServer: async q => { if (!isCards(tag.get(q))) return real.getDocsFromServer(q); window.__cr++; if (window.__chold) await window.__chold; if (window.__cbad) throw Object.assign(new Error('일부러'), { code: window.__cbad }); return real.getDocsFromServer(q); } };
  });
  const cnt = p => p.evaluate(() => { const r = [window.__cr, window.__cw]; window.__cr = window.__cw = 0; return r.join(); });
  const both = async (p, name) => { await clearT(p); await shots(p, name); await shotsAt(p, name, 360, 640); };

  /* ══════════ 그룹 없는 모임: 창도 쓰기도 예전 그대로 ══════════ */
  const free = await moim(C, '혼자 산책'); await openSet(C, free); check((await line(C)) === '친구에게 보이기|꺼짐, 초대 링크로만 들어와요', '그룹 없는 모임의 설정 줄은 ‘친구에게 보이기’', await line(C));
  await tap(C, '.ov.open [data-act="joinmode"]'); await sheetReady(C, '.ov.open [data-jm="off"]'); const old = await C.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return [o.querySelector('h3').textContent, [...o.querySelectorAll('.jm-opt .t')].map(e => e.textContent.trim()).join(), [...o.querySelectorAll('.sheet-f .btn')].map(e => e.textContent).join(), !!o.querySelector('[data-sc], [data-scb]')]; }), oh = await helpText(C);
  check(same(old, ['친구에게 보이기', '끄기 지금,비밀번호,승인', '닫기,저장', false]) && oh.includes('켜면 내 친구들이 친구의 모임에서 이 모임을 보고 들어와요.') && oh.includes('친구에게는 이름, 날짜, 다음 일정, 인원만 보여요.') && !/공개 범위|그룹/.test(oh), '그룹 없는 모임의 창: 제목 · 고르기 셋 · 버튼 · 도움말이 그대로이고 그룹 말이 없음', [old, oh]);
  await C.evaluate(() => { const real = window.__realF = FB.F; window.__w = []; FB.F = { ...real, updateDoc: (r, ...a) => { window.__w.push(`${r.path.split('/')[0]}|${Object.keys(a[0] || {}).sort().join()}`); return real.updateDoc(r, ...a); }, runTransaction: (...a) => { window.__w.push('tx'); return real.runTransaction(...a); } }; });
  await tap(C, '.ov.open [data-jm="approval"]'); await tap(C, '.ov.open [data-jm-save]'); await until(() => fcard(free), '친구 카드'); const w0 = await C.evaluate(() => { FB.F = window.__realF; return window.__w; }), f0 = await raw(`groups/${free}`);
  check(same(w0, ['groups|joinMode,passHash,passV']) && f0.joinMode.mapValue.fields.friends.stringValue === 'approval' && !Object.keys(f0).some(k => k.startsWith('circle')) && !('circle' in await fcard(free)), '그룹 없는 모임의 저장: 쓰기 하나에 예전 세 칸뿐, 그룹 칸은 생기지 않음', [w0, Object.keys(f0)]); await closeSheets(C); await home(C);

  /* ══════════ 비공개 → 그룹 내 공개 ══════════ */
  const day = '2031-03-06', g1 = await mk('3월 산행', [chaewon, hyuna], { 시작일: day }, { 종료일: '2031-03-07', 메모: '비밀 메모', next: { date: day, time: '07:00', title: '비밀 집결지' } });
  await patch(`groups/${g1}/rows/plan-s1`, { tab: '일정', uid: chaewon, 날짜: day, 시간: '07:00', 제목: '비밀 집결지' });
  await openSet(C, g1); check((await line(C)) === '공개 범위|비공개, 초대 링크로만 들어와요', '그룹에 든 모임의 설정 줄은 ‘공개 범위’, 처음은 비공개', await line(C)); await closeSheets(C);
  await see(M); check(!(await text(M, '#view')).includes('3월 산행') && !(await M.$('#view [data-key="h-cc"]')) && (await cards(M)).none === '이 그룹에서 함께하는 모임이 아직 없어요', '비공개인 모임은 그룹장에게도 있는지조차 안 보임', await cards(M));
  let w = await openWin(C, g1); check(w.title === '공개 범위' && w.opts === '비공개 지금*,친구만 공개,그룹 내 공개' && w.d === '초대 링크로만 들어와요|내 친구가 이름과 날짜를 봐요|동네 산악회 그룹의 멤버가 이름과 날짜를 봐요' && !w.how && !w.pw && !w.why && w.foot === '닫기,저장', '공개 범위 창: 셋, 지금 것이 골라져 있음', w);
  const sh = await helpText(C); check(['친구나 그룹 멤버에게는 이름, 종류, 날짜, 인원만 보여요. 모임의 내용은 들어온 사람만 봐요.', '그룹 내 공개그룹 멤버 모두에게 보여요. 다음 일정은 날짜만 보여요.', '함께 켤 수 없어요', '그룹 멤버만 들어올 수 있어요'].every(x => sh.includes(x)) && clean(sh), '공개 범위의 도움말', sh);
  await noSideScroll(C, '공개 범위 창'); await both(C, 'scope-off'); await pick(C, 'friends'); w = await win(C); check(w.opts === '비공개 지금,친구만 공개*,그룹 내 공개' && w.how === '승인' && !w.pw, '친구만 공개를 고르면 들어오는 방법, 처음은 승인', w); await tap(C, '.ov.open [data-sc-m="password"]'); await sleep(200); w = await win(C); check(w.how === '비밀번호' && w.pw, '비밀번호를 고르면 칸이 열림', w); await noSideScroll(C, '공개 범위 창(친구만 공개)'); await both(C, 'scope-friends');
  await clearT(C); await C.goBack(); await sleep(500); check(!(await toasts(C)).some(t => t.includes('다시 열기')) && await scope(g1) === '-|-|-|-', '고르기만 하고 닫으면 저장하지 않고 ‘다시 열기’도 안 뜸', await toasts(C)); await closeSheets(C);
  await openWin(C, g1); await pick(C, 'circle'); await clearT(C); await store(C); await hasToast(C, '그룹 내 공개로 바꿨어요.'); await C.waitForFunction(() => !document.querySelector('.ov.open [data-scb]')); const c1 = await card(g1);
  check((await scope(g1)) === 'card|0|0|-' && Object.keys(c1).sort().join() === TWELVE && same([c1.name, c1.kind, c1.date, c1.end, c1.nextDate, c1.last, c1.count, c1.open, c1.max, c1.until], ['3월 산행', 'meetup', day, '2031-03-07', day, '2031-03-07', 2, 'card', 0, 0]), '그룹 내 공개: 범위 칸 셋과 카드 열두 칸이 모임과 같음', c1);
  check(!/비밀|Chaewon|Hyuna|inviteCode/.test(JSON.stringify(c1)) && !JSON.stringify(c1).includes(chaewon), '카드에 일정 제목 · 메모 · 멤버가 없음', c1); const one = (await toasts(C)).length; check((await setLine(C, g1)) === '공개 범위|그룹 내 공개' && one === 1, '설정의 줄이 바뀌고 알림은 하나', [await line(C), one]); await C.$eval('.ov.open [data-act="joinmode"]', e => e.scrollIntoView({ block: 'center' })); await both(C, 'set-scope'); await closeSheets(C);
  w = await openWin(C, g1); check(w.opts === '비공개,친구만 공개,그룹 내 공개 지금*', '다시 열면 그룹 내 공개가 지금 것', w); await both(C, 'scope-circle'); await store(C); await sleep(500); check(!(await win(C)) && (await card(g1)).at === c1.at, '바꾼 것이 없으면 저장은 닫기만 (쓰기 없음)'); await closeSheets(C);

  /* ══════════ 들지 않은 사람이 보는 것 ══════════ */
  await see(M); check(same(await rows(M), ['3월 산행|간단 모임|2031년 3월 6일~7일|2명']) && (await text(M, '#view [data-key="cm-no"]')) === '아직 내가 든 모임이 없어요' && (await text(M, '#view [data-key="h-cc"]')).startsWith('그룹의 다른 모임 1'), '들지 않은 그룹장: 카드 하나, 내가 든 모임은 없다고', [await rows(M), await text(M, '#view')]);
  check((await M.$eval(row(g1), e => e.getAttribute('aria-label'))) === '간단 모임 3월 산행, 2031년 3월 6일~7일, 2명' && !/비밀|Chaewon|Hyuna/.test(await text(M, '#view')), '카드 줄을 읽어 주는 이름 · 모임의 내용은 화면에 없음', await M.$eval(row(g1), e => e.getAttribute('aria-label'))); await noSideScroll(M, '그룹의 다른 모임(내 모임 없음)'); await both(M, 'circle-cards-only');
  await quietDenied(async () => {
    const peek = p => p.evaluate(async (c, g) => { const { F, db } = FB, t = f => f().then(() => 'ok', e => e.code); return [await t(() => F.getDocFromServer(tripRef(g))), await t(() => F.getDocsFromServer(F.collection(db, 'groups', g, 'rows'))), await t(() => F.getDocFromServer(F.doc(db, 'circles', c, 'meets', g))), await t(() => F.getDocsFromServer(F.collection(db, 'circles', c, 'meets')))].join(); }, cid, g1), no = 'permission-denied';
    const [a, b, x] = [await peek(M), await peek(J), await peek(X)]; check(a === `${no},${no},ok,ok` && a === b && x === `${no},${no},${no},${no}`, '들지 않은 그룹장과 부그룹장은 카드만, 모임과 일정은 서버가 거절. 그룹 밖 사람은 카드도 거절', [a, b, x]);
  });
  await tap(M, row(g1)); let t = await say(M, '지금은 모집하지 않아요'); check(t.includes('3월 산행') && t.includes('간단 모임, 2031년 3월 6일~7일, 2명') && t.includes('이 모임에 있는 사람이 초대하면 들어갈 수 있어요.') && t.includes('그룹에서 빼기') && !/비밀|참여 요청/.test(t), '카드 창(운영진): 카드에 적힌 것과 ‘그룹에서 빼기’만', t); await M.waitForSelector('.ov.open [data-cc-out]:not(:disabled)'); await noSideScroll(M, '카드 창'); await both(M, 'circle-card-run'); await closeSheets(M);
  const g2 = await mk('저녁 약속', [chaewon], { 시작일: '' }); await plant(g2); await see(Y); check(same(await rows(Y), ['저녁 약속|간단 모임|날짜 미정|1명']) && (await cards(Y)).list === '3월 산행' && (await text(Y, '#view [data-key="h-cc"]')).startsWith('그룹의 다른 모임'), '보통 멤버: 내가 든 모임은 위에, 들지 않은 모임은 ‘그룹의 다른 모임’에 (겹치지 않음)', [await rows(Y), await cards(Y)]); await noSideScroll(Y, '그룹의 다른 모임'); await both(Y, 'circle-cards');
  await tap(Y, row(g2)); t = await say(Y, '지금은 모집하지 않아요'); check(t.includes('날짜 미정, 1명') && !t.includes('그룹에서 빼기'), '카드 창(보통 멤버): 빼기 줄이 없음', t); await both(Y, 'circle-card-closed'); await drop(`${base}/meets/${g2}`); await closeSheets(Y); await tap(Y, row(g2)); t = await say(Y, '이 모임은 이제 그룹에 보이지 않아요.'); await closeSheets(Y); await Y.waitForFunction(s => !document.querySelector(s), {}, row(g2)); check(true, '그사이 없어진 카드를 누르면 한 줄로 알리고 목록에서도 빠짐'); await plant(g2);

  /* ══════════ 그룹 내 공개 → 친구만 공개(비밀번호) → 다시 그룹 내 공개 ══════════ */
  await openWin(C, g1); await pick(C, 'friends'); await tap(C, '.ov.open [data-sc-m="password"]'); await store(C); await C.waitForSelector('.ov.open .f-err'); check((await text(C, '.ov.open .f-err')) === '비밀번호는 6자 이상이어야 해요.' && !!(await card(g1)), '비밀번호가 짧으면 보내지 않음');
  await C.type('.ov.open input[name=pw]', 'sanhaeng'); await clearT(C); await store(C); await hasToast(C, '친구만 공개로 바꿨어요. 비밀번호는 친구에게 직접 알려 주세요.'); await until(() => fcard(g1), '친구 카드'); const d1 = await grp(g1);
  check(!(await card(g1)) && (await scope(g1)) === '-|0|0|password' && d1.passV === 2 && /^[0-9a-f]{64}$/.test(d1.passHash) && (await fcard(g1)).circle === cid, '친구만 공개: 그룹의 카드가 없어지고 주인의 친구 카드가 생김', [await scope(g1), await fcard(g1)]); check((await setLine(C, g1)) === '공개 범위|친구만 공개, 비밀번호로 들어와요', '설정의 줄', await line(C)); await closeSheets(C);
  await see(M); check(!(await rows(M)).some(x => x.startsWith('3월 산행')), '들지 않은 그룹 멤버의 화면에서도 사라짐', await rows(M));
  await openWin(C, g1); await pick(C, 'circle'); await store(C); t = await say(C, '그룹 내 공개로 바꿀까요?'); check(t.includes('내 친구에게는 더 보이지 않고, 그룹에 있는 사람에게만 보여요.') && clean(t), '친구만 → 그룹 내: 친구에게 안 보이게 된다고 먼저 물어봄', t); await press(C, '취소'); await sleep(400); check((await win(C)).opts.includes('그룹 내 공개*') && !(await card(g1)), '취소하면 고른 채로 그대로');
  await store(C); await say(C, '그룹 내 공개로 바꿀까요?'); await clearT(C); await press(C, '바꾸기'); await hasToast(C, '그룹 내 공개로 바꿨어요.'); const d2 = await grp(g1); check((await scope(g1)) === 'card|0|0|off' && !('passHash' in d2) && !('passV' in d2) && !!(await card(g1)) && !(await fcard(g1)), '다시 그룹 내 공개: 카드가 생기고 친구 카드와 비밀번호는 없어짐', [await scope(g1), await fcard(g1)]); await closeSheets(C);
  // 승인제에 기다리는 요청이 있을 때
  await patch(`groups/${g2}`, { circleOpen: '', joinMode: { friends: 'approval' } }); await drop(`${base}/meets/${g2}`); await patch(`groups/${g2}/requests/${gyeol}`, { name: 'Gyeol', photo: '', at: new Date() }); await C.waitForFunction(g => jm(groupById(g)) === 'approval' && !groupById(g).circleOpen, {}, g2); w = await openWin(C, g2); await C.waitForSelector(`.ov.open [data-key="jr-${gyeol}"]`); await pick(C, 'circle'); await store(C); t = await say(C, '그룹 내 공개로 바꿀까요?');
  check(t.includes('기다리는 참여 요청 1개는 지워져요.'), '기다리는 요청이 있으면 지워진다고', t); await noSideScroll(C, '범위 확인 창'); await both(C, 'scope-ask-circle'); await press(C, '바꾸기'); await hasToast(C, '그룹 내 공개로 바꿨어요.'); await until(async () => !(await restList(`groups/${g2}/requests`)).length, '요청 지움'); check((await scope(g2)) === 'card|0|0|off' && !!(await card(g2)), '바꾼 다음 요청 0개', await scope(g2)); await closeSheets(C);
  // 그룹에 든 적이 있는 모임의 남은 옛 요청: 승인제를 켤 때 지워짐 (공개 범위 창 · 그룹에서 빠진 뒤의 ‘친구에게 보이기’ 창)
  const gL = await mk('옛 요청 모임', [chaewon]), lsOf = async () => (await restList(`groups/${gL}/requests`)).length, stale = () => patch(`groups/${gL}/requests/${gyeol}`, { name: 'Gyeol', photo: '', at: new Date(Date.now() - 864e5) }); await stale();
  await openWin(C, gL); await pick(C, 'friends'); await clearT(C); await store(C); await hasToast(C, '친구만 공개로 바꿨어요.'); check((await grp(gL)).joinMode.friends === 'approval' && !(await lsOf()), '공개 범위 창에서 승인제를 켜면 남아 있던 옛 요청이 지워짐', await lsOf()); await closeSheets(C);
  await patch(`groups/${gL}`, { circle: '', circleName: '', joinMode: { friends: 'off' } }); await stale(); await C.waitForFunction(g => !groupById(g).circle && jm(groupById(g)) === 'off', {}, gL); await openSet(C, gL); await tap(C, '.ov.open [data-act="joinmode"]'); await sheetReady(C, '.ov.open [data-jm="approval"]'); await tap(C, '.ov.open [data-jm="approval"]'); await tap(C, '.ov.open [data-jm-save]'); await until(async () => (await grp(gL)).joinMode.friends === 'approval', '승인제');
  check(!(await lsOf()), '그룹에서 빠진 모임의 승인제를 켜면 모집에 왔던 옛 요청이 지워짐', await lsOf()); await stale(); await closeSheets(C); await openSet(C, gL); await tap(C, '.ov.open [data-act="joinmode"]'); await sheetReady(C, '.ov.open [data-jm-save]'); await tap(C, '.ov.open [data-jm-save]'); await sleep(700); check((await lsOf()) === 1, '이미 승인제인 채 저장하면 기다리는 요청은 그대로', await lsOf()); await closeSheets(C); await home(C);

  /* ══════════ 주인이 아닌 관리자 · 보통 멤버 ══════════ */
  await patch(`groups/${g1}`, { circleOpen: '', memberUids: [chaewon, hyuna, minjae], people: { [chaewon]: { name: 'Chaewon', photo: '' }, [hyuna]: { name: 'Hyuna', photo: '' }, [minjae]: { name: 'Minjae', photo: '' } } }); await drop(`${base}/meets/${g1}`); await C.waitForFunction(g => !groupById(g).circleOpen, {}, g1); await sleep(800);
  await patch(`users/${chaewon}/cards/${g1}`, { name: '3월 산행', kind: 'meetup', at: new Date() }); // 친구 공개는 꺼졌는데 주인의 친구 카드만 남은 상태 (관리자는 이 카드를 못 읽음)
  await Y.waitForFunction(g => !groupById(g).circleOpen, {}, g1); w = await openWin(Y, g1); check(w.d.startsWith('초대 링크로만 들어와요|Chaewon님의 친구가 이름과 날짜를 봐요|'), '관리자의 창에는 주인의 이름으로', w); await pick(Y, 'circle'); await clearT(Y); await store(Y); await hasToast(Y, '그룹 내 공개로 바꿨어요.'); check((await scope(g1)) === 'card|0|0|off' && (await card(g1)).count === 3 && !(await fcard(g1)), '관리자가 엶: 주인의 남은 친구 카드도 같은 묶음에서 지워짐', [await scope(g1), await fcard(g1)]); await closeSheets(Y);
  await J.waitForFunction(g => !!groupById(g), {}, g1); await openSet(J, g1); if (await J.$('.ov.open [data-act="joinmode"]')) { await tap(J, '.ov.open [data-act="joinmode"]'); } else await J.evaluate(g => openScope(g), g1); await J.waitForSelector('.ov.open [data-scb]'); await sleep(350); w = await win(J); check(w.opts === '비공개(꺼짐),친구만 공개(꺼짐),그룹 내 공개 지금*(꺼짐)' && w.why === '주인과 관리자만 바꿀 수 있어요.' && w.foot === '확인', '보통 멤버(부그룹장이어도): 보기만', w); await both(J, 'scope-member'); await closeSheets(J); await home(J);
  // 화면을 속인 쓰기
  await quietDenied(async () => {
    const no = await C.evaluate(async (g, c) => { const { F, db } = FB, t = p => p.then(() => 'ok', e => e.code), card = F.doc(db, 'circles', c, 'meets', g), d = (await F.getDocFromServer(card)).data(); return [await t(setJoinMode(g, 'password', 'sanhaeng')), await t(F.updateDoc(tripRef(g), { joinMode: { friends: 'approval' } })), await t(F.updateDoc(tripRef(g), { circleOpen: '', circleMax: 0, circleUntil: 0 })), await t(F.updateDoc(card, { ...d, name: '꾸민 이름', at: F.serverTimestamp() })), await t(F.updateDoc(card, { 메모: '비밀 메모' })), await t(F.updateDoc(tripRef(g), { circleOpen: 'card', circleMax: 3, circleUntil: 0, 메모: '몰래' }))]; }, g1, cid);
    check(same(no, Array(6).fill('permission-denied')), '친구 공개와 함께 켜기 · 카드를 남기고 닫기 · 꾸민 카드 · 카드에 칸 더하기 · 다른 칸 섞기는 서버가 거절', no);
    const jr = await J.evaluate(g => setScope(g, { cid: groupById(g).circle, scope: 'off', was: scopeSig(groupById(g)) }), g1); check(jr === 'moved' && (await scope(g1)) === 'card|0|0|off', '보통 멤버가 화면을 속여 불러도 아무것도 안 바뀜', jr);
  });
  check((await C.evaluate(g => setScope(g, { cid: groupById(g).circle, scope: 'off', was: '|0|0|approval' }), g1)) === 'moved' && (await scope(g1)) === 'card|0|0|off' && !!(await card(g1)), '창을 연 뒤 남이 바꾼 것은 덮지 않음(‘그사이 바뀌었어요’)');
  w = await openWin(C, g1); check(w.opts === '비공개,친구만 공개,그룹 내 공개 지금*', '거절된 뒤의 창은 서버 값', w); await closeSheets(C);

  /* ══════════ 그룹에서 나간 관리자: 닫기만 ══════════ */
  await patch(base, { memberUids: [maru, chaewon, minjae] }); await Y.waitForFunction(c => !circleById(c), {}, cid); w = await openWin(Y, g1); check(w.opts === '비공개,친구만 공개,그룹 내 공개 지금*(꺼짐)' && w.why === '그룹에 들어 있지 않아서 끄는 것만 할 수 있어요.', '그룹을 나간 관리자: 그룹 내 공개는 꺼져 있고 까닭 한 줄', w); await noSideScroll(Y, '공개 범위 창(그룹 밖)'); await both(Y, 'scope-left');
  await pick(Y, 'off'); await clearT(Y); await store(Y); await hasToast(Y, '비공개로 바꿨어요. 이제 초대 링크로만 들어와요.'); check((await scope(g1)) === '-|0|0|off' && !(await card(g1)), '그룹도 카드도 못 읽지만 닫기는 됨', await scope(g1)); await closeSheets(Y); w = await openWin(Y, g1); check(w.why === '그룹에 들어 있지 않아서 그룹 내 공개는 고를 수 없어요.' && w.opts.includes('그룹 내 공개(꺼짐)'), '닫힌 뒤에는 다시 켤 수 없다고', w); await closeSheets(Y);
  await quietDenied(async () => { const r = await Y.evaluate(g => setScope(g, { cid: groupById(g).circle, scope: 'circle', was: scopeSig(groupById(g)) }), g1); check(r === 'out' && !(await card(g1)), '나간 관리자가 화면을 속여 켜도 안 됨', r); });
  await patch(base, { memberUids: all }); await Y.waitForFunction(c => !!circleById(c), {}, cid);

  /* ══════════ 낡은 카드 맞추기 ══════════ */
  await plant(g1, { name: '옛 이름', date: '2031-01-01', end: '2031-01-01', nextDate: '', last: '2031-01-01', count: 9 }); await drop(`${base}/meets/${g2}`); await patch(`groups/${g2}`, { circleOpen: '' }); const b0 = (await card(g1)).born; await C.goto('about:blank'); await home(J); await J.goto('about:blank');
  await see(M); check(same(await rows(M), ['옛 이름|간단 모임|2031년 1월 1일 (수)|9명']) && (await card(g1)).name === '옛 이름', '들지 않은 사람의 앱은 카드를 못 맞춤 (읽은 그대로 보임)', await rows(M));
  await Y.waitForFunction(g => groupById(g).circleOpen === 'card', {}, g1); await home(Y); await watch(Y); await see(Y); await until(async () => (await card(g1)).name === '3월 산행', '맞춘 카드'); const c2 = await card(g1); check(same([c2.date, c2.end, c2.nextDate, c2.last, c2.count], [day, '2031-03-07', day, '2031-03-07', 3]) && c2.born === b0 && c2.at !== b0, '모임에 든 멤버가 그룹 화면을 열면 이름 · 날짜 · 인원이 맞고 born 은 그대로', c2); check(!(await toasts(Y)).length, '맞춘 것은 말하지 않음', await toasts(Y));
  await sleep(500); await cnt(Y); await see(Y); await sleep(700); let n = await cnt(Y); check(n === '1,0', '다시 읽어도 같으면 쓰기 0', n); await see(Y, false); await sleep(500); n = await cnt(Y); check(n === '0,0', '5분 안에 다시 열면 읽기도 0', n);
  // 지난 날로 적힌 낡은 카드 · 앞날로 옮긴 모임
  await patch(`${base}/meets/${g1}`, { date: '2020-01-01', end: '2020-01-01', nextDate: '', last: '2020-01-01' }); await see(M); check(!(await rows(M)).length, '지난 날의 카드는 목록에 없음', await rows(M)); await Y.evaluate(() => CR.cardTried.clear()); await see(Y); await until(async () => (await card(g1)).last === '2031-03-07', '앞날의 카드'); await see(M); check(same(await rows(M), ['3월 산행|간단 모임|2031년 3월 6일~7일|3명']), '앞날로 옮긴 모임은 멤버가 열면 다시 나타남', await rows(M));
  // 첫날이 지난 정기 모임: 다음 일정의 날짜로
  await patch(`groups/${g1}`, { 시작일: '2020-01-04', 종료일: '2020-01-04' }); await Y.waitForFunction(g => groupById(g).시작일 === '2020-01-04', {}, g1); await see(Y); await until(async () => (await card(g1)).date === '2020-01-04', '첫날이 지난 카드'); await see(M); check(same(await rows(M), ['3월 산행|간단 모임|다음 일정 3월 6일 (목)|3명']), '첫날이 지났어도 다음 일정이 남았으면 그날로 보임', await rows(M));
  // 닫혔는데 남은 카드
  await patch(`groups/${g1}`, { circleOpen: '' }); await Y.waitForFunction(g => !groupById(g).circleOpen, {}, g1); await see(Y); await until(async () => !(await card(g1)), '닫힌 모임의 카드'); check(true, '닫힌 모임의 남은 카드는 멤버의 앱이 치움'); await Y.evaluate(() => { FB.F = window.__watched; });

  /* ══════════ 예전 판이 보내는 모양 ══════════ */
  await C.goto(`${h.BASE}?emu&as=chaewon`, { waitUntil: 'domcontentloaded' }); await h.signedIn(C); await C.waitForFunction((g, c) => !!groupById(g) && !!circleById(c) && CR.fresh, {}, g1, cid); await home(C);
  await J.goto(`${h.BASE}?emu&as=minjae`, { waitUntil: 'domcontentloaded' }); await h.signedIn(J); await J.waitForFunction(c => !!circleById(c) && CR.fresh, {}, cid); await home(J);
  await patch(`groups/${g1}`, { 시작일: day, 종료일: '2031-03-07' }); await plant(g1); await C.waitForFunction(g => groupById(g).circleOpen === 'card', {}, g1);
  await quietDenied(async () => {
    const r = await C.evaluate(async g => { const { F } = FB, t = p => p.then(() => 'ok', e => e.code), del = { passHash: F.deleteField(), passV: F.deleteField() }; return [await t(F.updateDoc(tripRef(g), { joinMode: { friends: 'off' }, ...del })), await t(F.updateDoc(tripRef(g), { joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), passV: 2 })), await t(F.updateDoc(tripRef(g), { circle: '', circleName: '' }))]; }, g1);
    check(same(r, ['ok', 'permission-denied', 'permission-denied']) && (await scope(g1)) === 'card|0|0|off' && (await grp(g1)).circle === cid, '예전 판: 열린 모임의 친구 공개를 끄는 것은 되고, 켜기와 두 칸 빼기는 거절', r);
  });
  const g3 = await mk('닫힌 모임'); check((await C.evaluate(g => FB.F.updateDoc(tripRef(g), { circle: '', circleName: '' }).then(() => 'ok', e => e.code), g3)) === 'ok', '예전 판: 닫힌 모임의 두 칸 빼기는 됨');

  /* ══════════ 카드가 많을 때 · 지난 모임 · 못 읽음 ══════════ */
  const mine = await moim(M, '마루의 모임', [maru]); await patch(`groups/${mine}`, { circle: cid, circleNo: 1, circleName: '동네 산악회' }); const z = i => String(i).padStart(2, '0'), fake = (id, o) => patch(`${base}/meets/${id}`, { name: id, kind: 'meetup', date: '2031-05-01', end: '2031-05-01', nextDate: '', last: '2031-05-01', count: 3, open: 'card', max: 0, until: 0, born: new Date(), at: new Date(), ...o });
  await Promise.all(Array.from({ length: 34 }, (_, i) => fake(`sc-x${z(i)}`, { name: `모임 ${z(i)}`, date: `2031-05-${z(i % 28 + 1)}`, end: `2031-05-${z(i % 28 + 1)}`, last: `2031-05-${z(i % 28 + 1)}` })));
  await Promise.all([1, 2, 3].map(i => fake(`sc-p${i}`, { name: `지난 모임 ${i}`, date: `2024-0${i}-01`, end: '', last: `2024-0${i}-01` }))); await fake('sc-long', { name: '아주 긴 이름의 모임이라 한 줄에 다 들어가지 않고 두 줄에도 겨우 들어가는 이름 마흔 자가 넘게', kind: 'trip', date: '2030-12-28', end: '2031-01-04', last: '2031-01-04', count: 30 });
  await M.waitForFunction((g, c) => groupById(g).circle === c, {}, mine, cid); await home(M); await watch(M); await see(M); let r = await rows(M); check(r.length === 30 && r[0].startsWith('아주 긴 이름') && r[1].startsWith('3월 산행') && (await text(M, '#view [data-key="h-cc"]')).startsWith('그룹의 다른 모임새로') && (await text(M, '#view [data-action="circle-cards-more"]')) === '더 보기' && (await cards(M)).list === '마루의 모임' && (await cnt(M)).startsWith('1,'), '서른 개까지, 가까운 날부터. 더 있으면 수를 적지 않음', [r.length, r.slice(0, 2), await text(M, '#view [data-key="h-cc"]')]); await noSideScroll(M, '그룹의 다른 모임(긴 이름)'); await both(M, 'circle-cards-long');
  await M.$eval('#view [data-action="circle-cards-more"]', e => e.scrollIntoView({ block: 'center' })); await tap(M, '#view [data-action="circle-cards-more"]'); await M.waitForFunction(() => document.querySelectorAll('#view [data-action="circle-card"]').length === 36); r = await rows(M); check(new Set(r).size === 36 && !(await M.$('#view [data-action="circle-cards-more"]')) && (await text(M, '#view [data-key="h-cc"]')).startsWith('그룹의 다른 모임 36') && await M.evaluate(() => document.activeElement.dataset.action === 'circle-card'), '더 보기: 나머지가 이어지고 겹치지 않음, 초점은 새로 나온 첫 줄', r.length);
  await cnt(M); await M.$eval('#view [data-action="circle-past"]', e => e.scrollIntoView({ block: 'center' })); await tap(M, '#view [data-action="circle-past"]'); await M.waitForSelector(row('sc-p1')); r = (await rows(M)).slice(-3); check(same(r.map(x => x.split('|')[0]), ['지난 모임 3', '지난 모임 2', '지난 모임 1']) && (await M.$eval(row('sc-p1'), e => e.getAttribute('aria-label'))).endsWith(', 지난 모임'), '지난 모임: 펼치면 가까운 날부터', r); await M.$eval(row('sc-p1'), e => e.scrollIntoView({ block: 'center' })); await noSideScroll(M, '지난 모임 펼침'); await both(M, 'circle-cards-past');
  await tap(M, '#view [data-action="circle-past"]'); await M.waitForFunction(s => !document.querySelector(s), {}, row('sc-p1')); await tap(M, '#view [data-action="circle-past"]'); await M.waitForSelector(row('sc-p1')); check((await cnt(M)).startsWith('1,'), '접었다 펴도 읽기는 처음 한 번'); await tap(M, row('sc-p1')); t = await say(M, '지난 모임이에요.'); check(t.includes('그룹에서 빼기'), '지난 모임의 카드 창', t); await closeSheets(M);
  // 다시 읽기를 실패: 있던 목록은 그대로
  await M.evaluate(() => { window.__cbad = 'unavailable'; scrollTo(0, 0); }); await tap(M, '#view [data-action="circle-cards-refresh"]'); await M.waitForSelector('#view [data-key="cc-err"]'); check((await text(M, '#view [data-key="cc-err"]')) === '그룹의 다른 모임을 불러오지 못했어요.' && (await rows(M)).length >= 36, '새로 고침을 못 하면 한 줄만, 있던 목록은 그대로', [await text(M, '#view [data-key="cc-err"]'), (await rows(M)).length]); await both(M, 'circle-cards-err-kept');
  // 읽는 동안: 0.5초까지는 조용히, 그 뒤에 제목과 도는 표시. 빈 화면이라고 말하지 않음
  await M.evaluate(() => { window.__cbad = ''; window.__chold = new Promise(r => { window.__cgo = r; }); }); await home(M); await M.evaluate(c => { CR.cards = newCards(); window.__none = 0; window.__no = new MutationObserver(() => { if (document.querySelector('#view [data-key="cm-none"], #view [data-key="cm-no"]')) window.__none++; }); window.__no.observe(document.querySelector('#view'), { childList: true, subtree: true }); showCircle(c, { tab: 'meets' }); }, cid);
  await M.waitForSelector('#view [data-key="h-cc"] .spin'); const w8 = await M.evaluate(() => [window.__none, document.querySelectorAll('#view [data-action="circle-card"]').length]); await M.evaluate(() => { window.__chold = null; window.__cgo(); }); await M.waitForSelector(row('sc-long')); check(same(w8, [0, 0]) && await M.evaluate(() => { window.__no.disconnect(); return window.__none === 0; }), '읽는 동안 ‘없다’는 글이 잠깐도 안 보이고 제목 옆에 도는 표시', w8);
  await home(M); await M.evaluate(() => { CR.cards = newCards(); }); M.offline = true; await M.setOfflineMode(true); await M.waitForFunction(() => !navigator.onLine); await M.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await M.waitForSelector('#view [data-key="cc-off"]'); check((await text(M, '#view [data-key="cc-off"]')) === '인터넷에 연결되면 그룹의 다른 모임이 보여요.' && (await cards(M)).list === '마루의 모임', '오프라인으로 열면 한 줄, 내 모임은 그대로'); await M.setOfflineMode(false); await M.waitForFunction(() => navigator.onLine); await M.waitForSelector(row('sc-long')); await sleep(500); M.offline = false; check(!(await M.$('#view [data-key="cc-off"]')), '연결되면 저절로 읽음');
  // 읽어 둔 채 끊겼을 때: 새로 고침은 까닭을 말하고, ‘지난 모임’은 도는 채로 남지 않고 ‘다시 시도’
  const soon = (sel, no = false) => M.waitForFunction((x, no) => !!document.querySelector(x) !== no, { timeout: 5000 }, sel, no).then(() => true, () => false), at = async sel => { await M.$eval(sel, e => e.scrollIntoView({ block: 'center' })); await tap(M, sel); };
  M.offline = true; await M.setOfflineMode(true); await M.waitForFunction(() => !navigator.onLine); await clearT(M); await at('#view [data-action="circle-cards-refresh"]'); await sleep(300); check(same(await toasts(M), ['인터넷에 연결된 뒤에 할 수 있어요.']) && (await rows(M)).length === 30, '오프라인에서 새로 고침: 한 줄로 알리고 목록은 그대로', await toasts(M));
  await at('#view [data-action="circle-past"]'); check(await soon('#view [data-key="cc-past"] [data-action="circle-past-more"]') && !(await M.$('#view [data-key="cc-p-wait"]')) && (await text(M, '#view [data-key="cc-past"]')) === '그룹의 다른 모임을 불러오지 못했어요.다시 시도', '오프라인에서 ‘지난 모임’을 펼치면 ‘다시 시도’', await M.$$eval('#view [data-key^="cc-p"]', l => l.map(e => e.textContent))); await noSideScroll(M, '지난 모임을 못 읽음'); await both(M, 'circle-cards-past-off');
  // 연결됐지만 목록의 다시 읽기를 실패: ‘다시 시도’가 도는 표시로 바뀌지 않고, 누르면 지난 것만 읽음
  const PR = '#view [data-key="cc-past"] [data-action="circle-past-more"]', MR = '#view [data-key="cc-more"] [data-action="circle-cards-more"]', label = async s => ((await M.$(s)) ? text(M, s) : ''), idle = () => M.waitForFunction(() => !CR.cards.busy), hold = () => M.evaluate(() => { window.__chold = new Promise(r => { window.__cgo = r; }); }), letGo = () => M.evaluate(() => { window.__chold = null; window.__cgo(); });
  const anew = async () => { await home(M); await M.evaluate(() => { CR.cards = newCards(); }); await see(M, false); };
  await M.evaluate(() => { window.__cbad = 'unavailable'; }); await M.setOfflineMode(false); await M.waitForFunction(() => navigator.onLine); await M.waitForSelector('#view [data-key="cc-err"]'); await idle(); await sleep(300); M.offline = false; check((await label(PR)) === '다시 시도' && !(await M.$('#view [data-key="cc-p-wait"]')), '지난 모임을 못 읽은 뒤 목록 다시 읽기까지 실패해도 ‘다시 시도’가 남음', await M.$$eval('#view [data-key^="cc-p"]', l => l.map(e => e.textContent)));
  await M.evaluate(() => { window.__cbad = ''; }); await cnt(M); await sleep(700); check((await cnt(M)) === '0,0' && !(await M.$(row('sc-p1'))), '누르기 전에는 저절로 읽지 않음'); await at(PR); check(await soon(row('sc-p1')) && (await cnt(M)) === '1,0', '‘다시 시도’를 누르면 지난 모임만 읽어서 나옴');
  // 끊긴 채 펼쳤다가 연결됨: 누르지 않아도 이어서 읽음
  await anew(); M.offline = true; await M.setOfflineMode(true); await M.waitForFunction(() => !navigator.onLine); await at('#view [data-action="circle-past"]'); await M.waitForSelector(PR); await M.setOfflineMode(false); await M.waitForFunction(() => navigator.onLine); check(await soon(row('sc-p1')), '연결되면 펼쳐 둔 지난 모임도 저절로 읽음'); await sleep(500); M.offline = false;
  // 새로 고침을 읽는 동안 펼쳤는데 그 읽기가 실패
  await anew(); await hold(); await at('#view [data-action="circle-cards-refresh"]'); await at('#view [data-action="circle-past"]'); check(!!(await M.$('#view [data-key="cc-p-wait"]')), '새로 고침을 기다리는 동안에는 도는 표시'); await M.evaluate(() => { window.__cbad = 'unavailable'; }); await letGo(); await M.waitForSelector('#view [data-key="cc-err"]'); await idle(); await sleep(300); check((await label(PR)) === '다시 시도' && !(await M.$('#view [data-key="cc-p-wait"]')), '새로 고침이 실패하면 그사이 펼친 ‘지난 모임’은 ‘다시 시도’', await M.$$eval('#view [data-key^="cc-p"]', l => l.map(e => e.textContent))); await M.$eval(PR, e => e.scrollIntoView({ block: 'center' })); await noSideScroll(M, '새로 고침과 지난 모임을 못 읽음'); await both(M, 'circle-cards-past-err');
  // ‘더 보기’를 읽는 동안 펼쳤는데 ‘더 보기’가 실패: 지난 것을 읽어도 ‘더 보기’의 실패가 남음
  await M.evaluate(() => { window.__cbad = ''; }); await anew(); await hold(); await at(MR); await at('#view [data-action="circle-past"]'); await M.evaluate(() => { window.__cbad = 'unavailable'; }); await letGo(); await idle(); await sleep(300); const two = [await label(MR), await label(PR)]; await M.evaluate(() => { window.__cbad = ''; }); await at(PR); const pOk = await soon(row('sc-p1')); check(same(two, ['다시 시도', '다시 시도']) && pOk && (await label(MR)) === '다시 시도', '‘더 보기’가 실패한 표시는 지난 모임을 읽어도 지워지지 않음', [two, pOk, await label(MR)]); await at(MR); await M.waitForFunction(() => document.querySelectorAll('#view [data-action="circle-card"]').length === 39);
  // ‘더 보기’를 읽는 동안 펼치고 새로 고침도 누름: 새로 고침이 버려지지 않음
  await anew(); await hold(); await at(MR); await at('#view [data-action="circle-past"]'); await at('#view [data-action="circle-cards-refresh"]'); await fake('sc-new', { name: '방금 연 모임', date: '2031-01-02', end: '2031-01-02', last: '2031-01-02' }); await letGo(); check(await soon(row('sc-new')) && await soon(row('sc-p1')), '‘더 보기’를 읽는 동안 누른 새로 고침도 처음부터 다시 읽고, 지난 모임까지 이어 읽음', (await rows(M)).length); await idle(); await drop(`${base}/meets/sc-new`);
  await home(M); await M.evaluate(() => { CR.cards = newCards(); }); await see(M, false); await M.evaluate(() => { window.__chold = new Promise(r => { window.__cgo = r; }); }); await at('#view [data-action="circle-cards-more"]'); await at('#view [data-action="circle-past"]'); await M.evaluate(() => { window.__chold = null; window.__cgo(); });
  check(await soon(row('sc-p1')) && await soon('#view [data-key="cc-p-wait"]', true) && (await rows(M)).length === 39, '‘더 보기’를 읽는 동안 ‘지난 모임’을 펼쳐도 이어서 읽음', (await rows(M)).length);
  await M.evaluate(() => { window.__cbad = 'unavailable'; });
  // 처음부터 못 읽음: 내 모임은 그대로, 다시 그려도 저절로 되풀이해서 읽지 않음
  await home(M); await M.evaluate(() => { CR.cards = newCards(); }); await cnt(M); await see(M, false); check((await text(M, '#view [data-key="cc-err"]')) === '그룹의 다른 모임을 불러오지 못했어요.다시 시도' && (await cards(M)).list === '마루의 모임' && !(await rows(M)).length, '처음 읽기를 실패해도 내 모임은 그대로, 한 줄과 ‘다시 시도’', await text(M, '#view')); await noSideScroll(M, '카드를 못 읽음'); await both(M, 'circle-cards-err');
  for (let i = 0; i < 6; i++) { await M.evaluate(() => { frChanged(); render(); }); await sleep(150); } n = await cnt(M); check(n.startsWith('1,'), '못 읽은 채 여러 번 다시 그려도 읽기는 한 번', n);
  await M.evaluate(() => { window.__cbad = ''; }); await tap(M, '#view [data-key="cc-err"] [data-action="circle-cards-refresh"]'); await M.waitForSelector(row('sc-long')); check((await rows(M)).length === 30 && !(await M.$('#view [data-key="cc-err"]')), '‘다시 시도’로 읽힘'); await M.evaluate(() => { FB.F = window.__watched; });
  for (const id of [...Array.from({ length: 34 }, (_, i) => `sc-x${z(i)}`), 'sc-p1', 'sc-p2', 'sc-p3']) await drop(`${base}/meets/${id}`);

  /* ══════════ 새 모임 폼의 공개 범위 ══════════ */
  await see(C); await newIn(C); let s = await st(C); const hint = () => C.$eval('.ov.open [data-key="nf-sh"]', e => e.textContent), hs = [await hint()]; for (const x of ['friends', 'off', 'circle']) { await tap(C, `.ov.open [data-nf-s="${x}"]`); hs.push(await hint()); }
  check(s.mode === '그룹 내 공개' && same(hs, ['그룹 멤버 모두가 이름, 날짜, 인원을 봐요', '내 친구가 이름과 날짜를 봐요', '초대한 사람만 알아요', '그룹 멤버 모두가 이름, 날짜, 인원을 봐요']), '새 모임 폼: 처음은 그룹 내 공개, 고른 것마다 누가 보는지 한 줄', [s.mode, hs]); await C.$eval('.ov.open [data-nf-s="circle"]', e => e.scrollIntoView({ block: 'center' })); await noSideScroll(C, '새 모임 폼(공개 범위)'); await both(C, 'circle-form-scope');
  const only = '고른 사람 말고는 이 모임이 있는지 알 수 없어요.', fh = async () => (await helpText(C)).includes(only), f1 = await fh(); await tap(C, '.ov.open [data-nf-c=""]'); const f2 = await fh(); await tap(C, `.ov.open [data-nf-c="${cid}"]`); await tap(C, '.ov.open [data-nf-s="off"]'); const f3 = await fh(); await tap(C, '.ov.open [data-nf-s="circle"]'); check(same([f1, f2, f3], [false, false, true]), '새 모임 도움말의 ‘고른 사람 말고는’은 비공개를 골랐을 때만 (그룹 없음 · 그룹 내 공개에는 없음)', [f1, f2, f3]);
  await named(C, '가을 소풍'); await clearT(C); await save(C); const g4 = await opened(C, '가을 소풍'); await hasToast(C, '가을 소풍 모임을 만들었어요.'); check((await scope(g4)).startsWith('card|0|0|') && (await card(g4)).name === '가을 소풍', '그룹 내 공개로 만들면 카드까지', await scope(g4)); await see(M); check((await rows(M)).some(x => x.startsWith('가을 소풍|')), '다른 멤버의 화면에 보임', await rows(M)); const mh = await helpText(M, '#view [data-help="circle-meets"]'); check(mh.includes('들지 않은 모임은 줄을 눌러 연 창에서 빼요.') && clean(mh), '운영진의 [모임] 도움말: 들지 않은 모임을 빼는 길', mh);
  await see(C); await newIn(C); await named(C, '막힌 소풍'); await C.evaluate(() => { const real = window.__realF = FB.F; FB.F = { ...real, runTransaction: () => Promise.reject(Object.assign(new Error('x'), { code: 'permission-denied' })) }; }); await clearT(C); await save(C); const g5 = await opened(C, '막힌 소풍'); await hasToast(C, '막힌 소풍 모임을 만들었어요. 공개 범위는 바꾸지 못해서 비공개예요.'); await untrap(C);
  check((await scope(g5)) === '-|-|-|-' && !(await card(g5)), '둘째 쓰기가 거절되면 비공개로 남음', await scope(g5)); await tap(C, '#toasts button'); await C.waitForSelector('.ov.open [data-scb]'); await sleep(300); await pick(C, 'circle'); await store(C); await until(() => card(g5), '다시 하기'); check((await scope(g5)).startsWith('card|0|0|'), '‘다시 하기’ → 공개 범위 창에서 열림'); await closeSheets(C);
  // 답이 10초를 넘김: 못 바꿨다고도 바꿨다고도 하지 않고, 답이 온 뒤에야 공개 범위 창이 풀림
  await see(C); await newIn(C); await named(C, '느린 소풍'); await C.evaluate(() => { const real = window.__realF = FB.F; let go; const hold = new Promise(r => { go = r; }); window.__slow = () => { FB.F = window.__realF; go(); }; FB.F = { ...real, runTransaction: async (...a) => { await hold; return real.runTransaction(...a); } }; }); await clearT(C); await save(C); const gS = await opened(C, '느린 소풍'); await hasToast(C, '공개 범위는 아직 바꾸는 중이에요. 모임 설정에서 확인해 주세요.');
  const doing = () => C.evaluate(g => CR.doing.has(`scope:${g}`), gS), d0 = await doing(); await C.evaluate(() => window.__slow()); await until(() => card(gS), '늦은 답'); await until(async () => !(await doing()), '하는 중이 풀림'); check(d0 && (await scope(gS)).startsWith('card|0|0|'), '늦은 답: 기다리는 동안 다시 바꿀 수 없고, 끝내 그룹 내 공개', [d0, await scope(gS)]); await clearT(C);
  await see(C); await newIn(C); await named(C, '조용한 소풍'); await tap(C, '.ov.open [data-nf-s="off"]'); await save(C); const g6 = await opened(C, '조용한 소풍'); await hasToast(C, '조용한 소풍 모임을 만들었어요.'); await sleep(700); check((await scope(g6)) === '-|-|-|-' && !(await card(g6)) && Object.keys(await grp(g6)).filter(k => k.startsWith('circle')).length === 3, '비공개로 만들면 둘째 쓰기가 없음', await scope(g6)); await home(C);

  /* ══════════ 그룹에서 빼기: 들지 않은 운영진(카드 창) · 모임의 주인 ══════════ */
  await see(J); await tap(J, row(g4)); await J.waitForSelector('.ov.open [data-cc-out]:not(:disabled)'); await tap(J, '.ov.open [data-cc-out]'); t = await say(J, '그룹에서 뺄까요?'); check(t.includes('가을 소풍 모임을 동네 산악회 그룹에서 뺄까요?') && t.includes('멤버와 내용은 그대로예요. 그룹 멤버에게는 더 보이지 않고, 다시 넣는 일은 모임의 주인이나 관리자가 해요.') && clean(t), '들지 않은 부그룹장의 빼기: 다시 넣지 못한다고 물어봄', t); await clearT(J); await press(J, '그룹에서 빼기'); await hasToast(J, '동네 산악회 그룹에서 뺐어요.'); const d4 = await grp(g4);
  check(same([d4.circle, d4.circleName, d4.circleOpen, d4.circleMax, d4.circleUntil, d4.circleNo, d4.memberUids.join()], ['', '', '', 0, 0, 1, chaewon]) && !(await card(g4)) && !(await J.$(row(g4))), '열린 모임: 그룹 칸과 범위 칸을 비우고 카드를 지움, 멤버와 번호는 그대로', d4);
  await see(M); await tap(M, row('sc-long')); await M.waitForSelector('.ov.open [data-cc-out]:not(:disabled)'); await tap(M, '.ov.open [data-cc-out]'); await say(M, '그룹에서 뺄까요?'); await clearT(M); await quietDenied(async () => { await press(M, '그룹에서 빼기'); await hasToast(M, '이 모임은 이제 그룹에 보이지 않아요.'); }); check(!(await card('sc-long')) && !(await M.$(row('sc-long'))) && !(await toasts(M)).some(x => x.includes('뺐어요')), '모임 없이 카드만 남은 것: 그룹장이 카드를 치움', await toasts(M));
  await C.evaluate(g => { openGroup(g); }, g5); await opened(C, '막힌 소풍'); await C.evaluate(g => { uncircleAsk(g); }, g5); t = await say(C, '그룹에서 뺄까요?'); check(t.includes('그룹에 없는 사람도 초대를 받으면 들어올 수 있어요. 그룹 멤버에게는 더 보이지 않아요.') && !/친구만|모집/.test(t), '모임 주인의 빼기: 열려 있으면 그룹 멤버에게 안 보이게 된다고', t); await both(C, 'uncircle-ask-open'); await press(C, '그룹에서 빼기'); await hasToast(C, '동네 산악회 그룹에서 뺐어요.'); const d5 = await grp(g5); check(same([d5.circle, d5.circleName, d5.circleOpen, d5.circleMax, d5.circleUntil], ['', '', '', 0, 0]) && !(await card(g5)), '다섯 칸과 카드가 함께', d5); await home(C);

  /* ══════════ 모임 지우기 · 그룹에서 나가기의 글 · 그룹 지우기 ══════════ */
  await patch(`groups/${g1}/joins/${gyeol}`, { code: 'x', at: new Date() }); await C.evaluate(g => openGroup(g), g1); await opened(C, '3월 산행'); await C.evaluate(() => { const real = window.__realF = FB.F; window.__o = []; FB.F = { ...real, writeBatch: db => { const b = real.writeBatch(db), l = [], w = { update: (r, ...a) => { l.push(`u:${r.path}:${Object.keys(a[0]).sort().join()}`); b.update(r, ...a); return w; }, set: (r, ...a) => { l.push(`s:${r.path}`); b.set(r, ...a); return w; }, delete: r => { l.push(`d:${r.path}`); b.delete(r); return w; }, commit: () => { window.__o.push(l); return b.commit(); } }; return w; } }; });
  await C.evaluate(() => openForm('여행', curTrip().id)); await sheetReady(C, '.ov.open [data-del]'); await tap(C, '.ov.open [data-del]'); await sheetReady(C, '.ov.open .confirm-msg'); await clearT(C); await tap(C, '.ov.open .btn.danger.solid'); await until(async () => !(await grp(g1)), '모임 지움'); const o1 = await C.evaluate(() => { FB.F = window.__realF; return window.__o; }), left = await Promise.all(['rows', 'photos', 'joins', 'requests'].map(k => restList(`groups/${g1}/${k}`)));
  check(same(o1[0], [`u:groups/${g1}:circleMax,circleOpen,circleUntil`, `d:${base}/meets/${g1}`]) && same(o1[o1.length - 1].slice().sort(), [`d:${base}/meets/${g1}`, `d:groups/${g1}`].sort()) && !(await card(g1)) && left.every(l => !l.length), '열린 모임 지우기: 먼저 닫고, 아래 문서를 지우고, 모임과 카드를 한 묶음으로. 남은 문서 0', [o1, left.map(l => l.length)]); await C.waitForFunction(() => !overlays.length && !backDone);
  await home(C); await until(async () => !(await C.evaluate(g => !!groupById(g), g1)), '목록에서 빠짐');
  const g7 = await mk('남는 모임'); await plant(g7); await C.waitForFunction(g => groupById(g).circleOpen === 'card', {}, g7); await C.evaluate(c => showCircle(c), cid); await inCircle(C, cid); await tap(C, '#set-btn'); await say(C, '그룹 설정'); await tap(C, '.ov.open [data-cs="leave"]'); t = await say(C, '그룹에서 나갈까요?'); check(t.includes('내가 관리하는 모임은 그룹에 계속 보이고, 나간 뒤에는 닫는 것만 할 수 있어요.') && clean(t), '열어 둔 모임이 있으면 나가기 전에 알림', t); await press(C, '취소'); await closeSheets(C); await home(C);
  await openWin(C, g7); await pick(C, 'off'); await store(C); await until(async () => !(await card(g7)), '비공개'); await closeSheets(C); check((await scope(g7)) === '-|0|0|-', '그룹 내 공개 → 비공개는 묻지 않고, 친구 공개 칸은 만들지 않음', await scope(g7)); await plant(g7); await home(C);
  await see(M); check((await rows(M)).some(x => x.startsWith('남는 모임')), '지우기 전에는 보임'); await home(M); await M.evaluate(c => showCircle(c), cid); await inCircle(M, cid); await tap(M, '#set-btn'); await say(M, '그룹 설정'); await tap(M, '.ov.open [data-cs="del"]'); await say(M, '그룹을 지울까요?'); await clearT(M); await press(M, '그룹 지우기'); await hasToast(M, '동네 산악회 그룹을 지웠어요.');
  check(!(await restList(`${base}/meets`)).length && (await doc(base)).gone === true, '그룹을 지우면 카드가 하나도 안 남음 (들지 않은 모임의 것도)'); await C.waitForFunction(c => !circleById(c), {}, cid); await C.evaluate(g => openGroup(g), g7); await opened(C, '남는 모임'); await hasToast(C, '이제 그룹 없는 모임이에요.'); const d7 = await grp(g7); check(same([d7.circle, d7.circleName, d7.circleOpen, d7.circleMax, d7.circleUntil], ['', '', '', 0, 0]), '지워진 그룹의 열려 있던 모임을 관리자가 열면 범위 칸까지 비움', d7); await none(C);
  await openSet(C, g7); check((await line(C)).startsWith('친구에게 보이기|'), '그룹 없는 모임이 되면 줄은 다시 ‘친구에게 보이기’', await line(C)); await closeSheets(C);
  for (const x of [ctxM, ctxC, ctxJ, ctxY, ctxX]) await x.close();
}
async function recruits(h) {
  const { check, tap, sheetReady, onHub, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, restList, sleep, quietDenied, ymdOff, authUser } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, newIn, named, press, opened, cards, untrap } = formKit(h);
  const { names, moim, openSet, none, say } = putKit(h);
  const [[O, ongi, ctxO], [N, narae, ctxN], [A, sia, ctxA], [R, roun, ctxR], [D, dohun, ctxD]] = [await login('ongi'), await login('narae'), await login('sia'), await login('roun'), await login('dohun')];
  Object.assign(names, { [ongi]: 'Ongi', [narae]: 'Narae', [sia]: 'Sia', [roun]: 'Roun', [dohun]: 'Dohun' });
  const clean = t => !/[·•—–!]/.test(t), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const cid = await O.evaluate(() => createCircle('주말 등산회')), base = `circles/${cid}`, all = [ongi, narae, sia, roun, dohun], CIR = '주말 등산회';
  await patch(base, { memberUids: all, admins: [dohun] }); for (const p of [N, A, R, D]) await p.waitForFunction(c => (circleById(c) || { memberUids: [] }).memberUids.length === 5, {}, cid); await D.waitForFunction(c => isCircleRun(circleById(c)), {}, cid);
  const card = g => doc(`${base}/meets/${g}`), grp = g => doc(`groups/${g}`), ask = (g, u = roun) => raw(`groups/${g}/requests/${u}`), asksOf = async g => (await restList(`groups/${g}/requests`)).length, sent = async (u = roun) => (await doc(`users/${u}`)).meetReqs || {};
  /** 모임의 범위 칸과 카드의 같은 칸. 서로 같아야 함 */
  const rec = async g => { const d = await grp(g), c = await card(g), k = [d.circleOpen, d.circleMax, d.circleUntil].join('|'); return !c || k === [c.open, c.max, c.until].join('|') ? k : `${k} 카드 ${[c.open, c.max, c.until].join('|')}`; };
  /** 나래가 주인인 모임을 그룹에 넣은 상태로 */
  const mk = async (이름, members = [narae], more = {}, x = {}) => {
    const id = await moim(N, 이름, members, { admins: members.includes(sia) ? [sia] : [], more });
    await patch(`groups/${id}`, { circle: cid, circleNo: 1, circleName: CIR, ...x }); await N.waitForFunction((g, c) => groupById(g).circle === c && !FB.tripDocs.some(d => d.pending), {}, id, cid); if (members.includes(sia)) await A.waitForFunction((g, c) => (groupById(g) || {}).circle === c, {}, id, cid); return id;
  };
  /** 서버에 범위와 카드를 심음 */
  const plant = async (g, open = 'ask', max = 0, end = 0) => {
    const d = await grp(g), nx = (d.next || {}).date || ''; await patch(`groups/${g}`, { circleOpen: open, circleMax: max, circleUntil: end });
    await patch(`${base}/meets/${g}`, { name: d.이름, kind: d.kind, date: d.시작일 || '', end: d.종료일 || '', nextDate: nx, last: [d.시작일 || '', d.종료일 || '', nx].sort().pop() || '9999-12-31', count: d.memberUids.length, open, max, until: end, born: new Date(Date.now() - 36e5), at: new Date(Date.now() - 36e5) });
    if (d.memberUids.includes(narae)) await N.waitForFunction((g, ...w) => { const x = groupById(g); return [x.circleOpen, Number(x.circleMax), Number(x.circleUntil)].join() === w.join(); }, {}, g, open, max, end);
  };
  const openWin = async (p, g) => { await openSet(p, g); await tap(p, '.ov.open [data-act="joinmode"]'); await p.waitForSelector('.ov.open [data-scb]'); await sleep(350); };
  /** 범위 창의 모집 줄: 글|설명|버튼인지 */
  const recRow = p => p.evaluate(() => { const e = [...document.querySelectorAll('.ov.open [data-key="sc-rec"]')].pop(); return e ? `${e.querySelector('.t').textContent}|${e.querySelector('.d').textContent}|${e.tagName}${e.disabled ? '|꺼짐' : ''}` : ''; });
  /** 모집 창의 지금 모습 */
  const win = p => p.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].find(x => x.querySelector('[data-rcf]')); if (!o) return null; const f = o.querySelector('[data-rcf]'); return { title: o.querySelector('h3').textContent, max: f.max.value, until: f.until.value, hint: o.querySelector('[data-rc-n]').textContent, note: o.querySelector('[data-rcn]').textContent.trim(), err: [...o.querySelectorAll('.f-err')].map(e => e.textContent).join('|'), clear: !!o.querySelector('[data-rc-clear]'), foot: [...o.querySelectorAll('.sheet-f .btn')].map(x => x.textContent.trim() + (x.disabled ? '(꺼짐)' : '')).join() }; });
  const openRec = async (p, g) => { await openWin(p, g); await tap(p, '.ov.open [data-act="recruit"]'); await p.waitForSelector('.ov.open [data-rcf]'); await sleep(350); return win(p); };
  const fill = (p, o) => p.evaluate(o => { const f = document.querySelector('.ov.open [data-rcf]'); for (const [k, v] of Object.entries(o)) { f[k].value = v; f[k].dispatchEvent(new Event('input', { bubbles: true })); } }, o), keep = p => tap(p, '.ov.open [data-rc-save]');
  const line = p => p.$eval('.ov.open [data-act="joinmode"]', e => `${e.querySelector('.t').firstChild.textContent.trim()}|${e.querySelector('.d').textContent}`);
  const home = async p => { await closeSheets(p); await p.waitForFunction(() => !backDone); while (!(await p.evaluate(() => S.hub && !S.circle))) { const at = await p.evaluate(() => `${S.hub}|${S.circle}`); await tap(p, '#back'); await p.waitForFunction(a => `${S.hub}|${S.circle}` !== a, {}, at); } await onHub(p); };
  /** 그룹 화면 [모임] 칸을 새로 엶 (카드와 보낸 요청, 온 요청을 서버에서 다시 읽음) */
  const see = async p => { await home(p); await p.evaluate(() => { CR.cards.at = 0; FR.recAt = 0; FR.pendAt = 0; }); await p.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(p, cid, 'meets'); await p.waitForFunction(() => CR.cards.cid === S.circle && !CR.cards.busy && (!!CR.cards.list || !!CR.cards.err)); await sleep(250); };
  const row = g => `#view [data-key="cc-${g}"]`;
  /** 카드 한 줄: 둘째 줄|오른쪽 (없으면 null) */
  const one = (p, g) => p.evaluate(s => { const e = document.querySelector(s); return e && `${[...e.querySelectorAll('.fc-d')][1].textContent && [...[...e.querySelectorAll('.fc-d')][1].children].map(x => x.textContent).join()}|${[...e.children].slice(2).map(x => x.textContent.trim()).join()}`; }, row(g)), aria = (p, g) => p.$eval(row(g), e => e.getAttribute('aria-label'));
  const becomes = (p, g, t) => p.waitForFunction((s, t) => { const e = document.querySelector(s); return !!e && [...e.children].slice(2).map(x => x.textContent.trim()).join() === t; }, {}, row(g), t);
  /** 카드 창을 열고 서버의 카드를 다시 본 다음까지 */
  const openCard = async (p, g, t) => { await tap(p, row(g)); await p.waitForSelector('.ov.open [data-ccb]'); await say(p, t); await p.waitForFunction(() => !document.querySelector('.ov.open [data-ccf] :disabled')); await sleep(250); return p.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].find(x => x.querySelector('[data-ccb]')); return [o.querySelector('h3').textContent, o.querySelector('.ask-msg').textContent, [...o.querySelectorAll('.sheet-f .btn')].map(b => b.textContent.trim()).join()].join('|'); }); };
  const go = p => tap(p, '.ov.open [data-cc-ask="send"]');
  const request = async (p, g, u = roun) => { await see(p); await openCard(p, g, '참여 요청을 보내면'); await go(p); await p.waitForFunction(() => !document.querySelector('.ov.open [data-ccb]')); await until(() => ask(g, u), '요청 문서'); await becomes(p, g, '요청함'); await until(async () => !!(await sent(u))[g], '계정의 기록'); await clearT(p); };
  const both = async (p, name) => { await clearT(p); await shots(p, name); await shotsAt(p, name, 360, 640); };

  /* ══════════ 켜기 ══════════ */
  const day = '2031-03-06', last = ymdOff(10), endMs = ymd => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59, 999).getTime(); }, till = `${Number(last.slice(5, 7))}월 ${Number(last.slice(8))}일까지`;
  const g1 = await mk('3월 산행', [narae, sia], { 시작일: day, 종료일: '2031-03-07' }, { next: { date: day, time: '07:00', title: '비밀 집결지' } }); await patch(`groups/${g1}/requests/${dohun}`, { name: 'Dohun', photo: '', at: new Date(Date.now() - 40 * 864e5) });
  await openWin(N, g1); check((await recRow(N)) === '', '비공개일 때는 범위 창에 모집 줄이 없음'); await tap(N, '.ov.open [data-sc="circle"]'); await sleep(200); check((await recRow(N)) === '모집|저장하면 켤 수 있어요|BUTTON|꺼짐', '저장하기 전에는 모집을 켤 수 없음', await recRow(N)); await noSideScroll(N, '공개 범위 창(모집 줄)'); await both(N, 'scope-circle-new');
  await clearT(N); await tap(N, '.ov.open [data-sc-save]'); await hasToast(N, '그룹 내 공개로 바꿨어요.'); await N.waitForFunction(() => !document.querySelector('.ov.open [data-scb]')); await sleep(300); check(same(await toasts(N), ['그룹 내 공개로 바꿨어요.모집 켜기']), '바꾼 알림 하나에 ‘모집 켜기’', await toasts(N));
  await N.evaluate(() => [...document.querySelectorAll('#toasts button')].find(b => b.textContent === '모집 켜기').click()); await N.waitForSelector('.ov.open [data-rcf]'); await sleep(350); let w = await win(N), t = await topText(N), ht = await helpText(N);
  check(w.title === '모집 켜기' && !w.max && !w.until && w.hint === '지금 2명이에요' && !w.note && !w.clear && w.foot === '취소,모집 켜기' && t.includes('들어온 사람은 지난 글과 정산을 보고, 모임의 AI 잔액도 써요.') && t.includes('전체 인원') && t.includes('마감 날짜') && clean(t), '모집 켜기 창', [w, t]);
  check(['그룹 멤버가 참여 요청을 보내면 모임의 주인이나 관리자가 수락해요. 바로 들어오지는 않아요.', '지금 함께하는 사람을 합친 수예요. 이 수가 차면 새 요청을 받지 않아요. 비워 두면 30명까지 받아요.', '그날 밤 12시까지 받아요. 비워 두면 끌 때까지 받아요.', '이미 온 요청은 인원이 차거나 마감이 지나도 수락할 수 있어요.'].every(x => ht.includes(x)) && clean(ht), '모집의 도움말', ht); await noSideScroll(N, '모집 창'); await both(N, 'recruit-new');
  const errs = []; for (const o of [{ max: '2' }, { max: '31' }, { max: '열' }, { max: '4', until: '2020-01-01' }]) { await fill(N, { max: '', until: '', ...o }); await keep(N); await N.waitForSelector('.ov.open .f-err'); errs.push((await win(N)).err); if (o.max === '2') await both(N, 'recruit-err'); }
  check(same(errs, ['지금 2명이라 3명부터 적을 수 있어요.', '3명부터 30명까지 적어 주세요.', '3명부터 30명까지 적어 주세요.', '오늘이나 그 뒤 날짜를 골라 주세요.']) && (await rec(g1)) === 'card|0|0', '인원은 지금보다 많고 30 이하, 지난 날짜는 안 됨. 틀리면 보내지 않음', errs);
  await fill(N, { max: '4', until: last }); w = await win(N); check(!w.err && w.clear && (await asksOf(g1)) === 1, '고치면 오류가 없어지고 날짜를 지울 수 있음', w); await clearT(N); await keep(N); await hasToast(N, '모집을 켰어요. 그룹 멤버가 참여 요청을 보낼 수 있어요.'); check((await rec(g1)) === `ask|4|${endMs(last)}` && !(await asksOf(g1)), '켜기: 고른 날의 끝까지, 카드도 같고, 전에 남아 있던 요청은 지워짐', [await rec(g1), endMs(last)]); await none(N);
  await openSet(N, g1); check((await line(N)) === '공개 범위|그룹 내 공개, 모집 중', '설정의 줄', await line(N)); await N.$eval('.ov.open [data-act="joinmode"]', e => e.scrollIntoView({ block: 'center' })); await both(N, 'set-scope-rec'); await closeSheets(N); await openWin(N, g1); check((await recRow(N)) === `모집 중|2/4명, ${till}|BUTTON` && (await topText(N)).includes('기다리는 요청이 없어요.'), '범위 창의 모집 줄과 빈 요청 목록', [await recRow(N), await topText(N)]); await noSideScroll(N, '공개 범위 창(모집 중)'); await both(N, 'scope-circle-rec'); await closeSheets(N);
  w = await openRec(N, g1); check(w.title === '모집' && w.max === '4' && w.until === last && w.foot === '모집 끄기,취소,저장', '다시 연 창의 값: 인원은 숫자로, 마감은 고른 그 날짜로', w); await noSideScroll(N, '모집 고치기 창'); await both(N, 'recruit-on'); const c0 = await card(g1); await keep(N); await sleep(600); check(!(await win(N)) && (await card(g1)).at === c0.at, '바꾼 것이 없으면 쓰지 않고 닫힘'); await closeSheets(N);
  await openRec(N, g1); await tap(N, '.ov.open [data-rc-clear]'); w = await win(N); check(!w.until && !w.clear && await N.evaluate(() => document.activeElement.name === 'until'), '‘지우기’로 마감을 비움', w); const hOf = () => N.$eval('.ov.open .b-row', e => e.offsetHeight), h1 = await hOf(); await fill(N, { until: last }); const h2 = await hOf(); check(h1 === h2 && h1 >= 44, '마감 날짜 줄의 높이는 ‘지우기’가 생기고 없어져도 같음', [h1, h2]); await tap(N, '.ov.open [data-rc-clear]'); await fill(N, { max: '5' }); await clearT(N); await N.focus('.ov.open [data-rcf] [name="max"]'); await N.keyboard.press('Enter'); await hasToast(N, '모집을 고쳤어요.'); check(true, '전체 인원 칸에서 엔터로 저장됨'); const c1 = await card(g1); check((await rec(g1)) === 'ask|5|0' && c1.born === c0.born && c1.at !== c0.at, '고치기: 카드가 생긴 때는 그대로', [await rec(g1), c0.born, c1.born]); await closeSheets(N);
  await see(N); const badge = p => p.$$eval('#view .gcard', els => els.map(e => `${e.querySelector('.gc-t b').textContent}${[...e.querySelectorAll('.gc-d .kb')].some(k => k.textContent === '모집 중') ? '+모집 중' : ''}${(e.querySelector('.kb.req') || { textContent: '' }).textContent}|${/, 모집 중/.test(e.querySelector('.gc-main').getAttribute('aria-label'))}`).join()); check((await badge(N)) === '3월 산행+모집 중|true', '그룹 화면에서 내가 든 모임의 카드에 ‘모집 중’', await badge(N)); await both(N, 'circle-mine-rec'); await home(N); check((await badge(N)).split(',').every(x => !x.includes('모집')), '내 모임 화면의 카드에는 없음', await badge(N));

  /* ══════════ 참여 요청 ══════════ */
  const gc = await mk('공개만 한 모임'), gv = await mk('마감한 모임'), gf = await mk('다 찬 모임'); await plant(gc, 'card'); await plant(gv, 'ask', 0, Date.now() - 864e5 * 2); await plant(gf, 'ask', 1); await see(R); const ov = `${(d => `${d.getMonth() + 1}월 ${d.getDate()}일`)(new Date(Date.now() - 864e5 * 2))}`;
  check(same(await Promise.all([g1, gc, gv, gf].map(g => one(R, g))), ['모집 중,2/5명|참여', '1명|', '1명,모집 마감|', '1/1명,모집 인원 참|']) && await R.evaluate(s => document.querySelector('#view [data-action="circle-card"]').matches(s), row(g1)), '카드의 상태마다: 모집 중만 ‘참여’가 있고 맨 위', await Promise.all([g1, gc, gv, gf].map(g => one(R, g))));
  check(same(await Promise.all([g1, gc, gv, gf].map(g => aria(R, g))), ['새 모집, 간단 모임 3월 산행, 2031년 3월 6일~7일, 모집 중, 5명 중 2명, 참여하기', '간단 모임 공개만 한 모임, 2031년 3월 6일 (목), 1명', '간단 모임 마감한 모임, 2031년 3월 6일 (목), 1명, 모집 마감', '간단 모임 다 찬 모임, 2031년 3월 6일 (목), 1명, 모집 인원이 참']), '읽어 주는 이름', await Promise.all([g1, gc, gv, gf].map(g => aria(R, g)))); await noSideScroll(R, '그룹의 다른 모임(모집)'); await both(R, 'circle-cards-rec');
  ht = await helpText(R, '#view [data-help="circle-meets"]'); check(ht.includes('모집 중이면 참여 요청을 보낼 수 있고, 모임의 주인이나 관리자가 수락하면 들어가요.') && clean(ht), '[모임] 칸의 도움말', ht);
  let v = await openCard(R, g1, '참여 요청을 보내면'); check(v === '참여 요청|참여 요청을 보내면 모임의 주인이나 관리자가 수락했을 때 들어가요. 내 이름과 프로필 사진이 함께 가요.|취소,참여 요청 보내기' && (await topText(R)).includes('간단 모임, 2031년 3월 6일~7일, 2/5명') && !/비밀|Narae|Sia/.test(await topText(R)), '카드 창: 참여 요청', [v, await topText(R)]); await noSideScroll(R, '참여 요청 창'); await both(R, 'circle-card-ask');
  // 끊긴 채 · 답을 못 받음: 요청함으로 바뀌지 않음
  R.offline = true; await R.setOfflineMode(true); await R.waitForFunction(() => !navigator.onLine); await go(R); await hasToast(R, '인터넷에 연결된 뒤에 할 수 있어요.'); check((await one(R, g1)).endsWith('|참여') && !!(await R.$('.ov.open [data-cc-ask="send"]')), '오프라인: 요청함으로 바뀌지 않음'); await R.setOfflineMode(false); await R.waitForFunction(() => navigator.onLine); await sleep(800); R.offline = false;
  await R.evaluate(() => { const real = window.__realF = FB.F; window.__sent = []; FB.F = { ...real, writeBatch: db => { const b = real.writeBatch(db), l = [], w = { set: (r, d, ...a) => { l.push(`${r.path}|${Object.keys(d).sort().join()}`); b.set(r, d, ...a); return w; }, commit: () => { window.__sent.push(l); return Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' })); } }; return w; } }; }); await clearT(R); await go(R); t = await say(R, '보내지 못했어요. 다시 시도해 주세요.'); await untrap(R);
  const bt = await R.evaluate(() => window.__sent); check(same(bt, [[`groups/${g1}/requests/${roun}|at,name,photo`, `users/${roun}|groupReqs,meetReqs`]]), '참여 요청과 내 계정의 기록은 한 묶음', bt);
  check(!(await ask(g1)) && !Object.keys(await sent()).length && (await one(R, g1)).endsWith('|참여') && !(await toasts(R)).length && await R.evaluate(() => !document.querySelector('.ov.open [data-cc-ask="send"]').disabled), '못 보냈으면 창에 한 줄, 어디에도 요청함이라고 하지 않음', t); await both(R, 'circle-card-net');
  await go(R); await hasToast(R, '3월 산행 모임에 참여 요청을 보냈어요.'); const q1 = await ask(g1); await becomes(R, g1, '요청함'); check(Object.keys(q1).sort().join() === 'at,name,photo' && q1.name.stringValue === 'Roun' && !!q1.at.timestampValue && !(await R.$('.ov.open')), '요청 문서는 세 칸, 창은 닫히고 줄은 ‘요청함’', q1);
  await until(async () => !!(await sent())[g1], '계정의 기록'); check(same(await sent(), { [g1]: { c: cid, name: '3월 산행 모임' } }) || same(await sent(), { [g1]: { name: '3월 산행 모임', c: cid } }), '내 계정 문서에 어느 그룹의 모집인지', await sent()); check((await aria(R, g1)).endsWith('2명, 참여 요청함'), '요청함을 읽어 주는 이름', await aria(R, g1)); await both(R, 'circle-cards-sent');
  v = await openCard(R, g1, '참여 요청을 보냈어요.'); check(v === '참여 요청|참여 요청을 보냈어요. 모임의 주인이나 관리자가 수락하면 내 모임에 생겨요.|요청 취소,확인' && (await topText(R)).includes('수락을 기다리는 중'), '요청한 뒤의 창', v); await noSideScroll(R, '요청한 뒤의 창'); await both(R, 'circle-card-sent'); await closeSheets(R);
  const [R2, , ctxR2] = await login('roun'); await see(R2); await becomes(R2, g1, '요청함'); check(true, '같은 계정의 다른 기기에서도 요청함'); await R2.close(); await ctxR2.close();

  /* ══════════ 모임 쪽: 요청 n → 수락 ══════════ */
  await patch(`groups/${g1}/requests/rc-ghost`, { name: '떠난 사람', photo: '', at: new Date(Date.now() - 60000) }); await home(A); await A.evaluate(() => { FR.pendAt = 0; }); await see(A); await A.waitForSelector(`#view [data-key="g-${g1}"] .kb.req`); check((await badge(A)) === '3월 산행+모집 중요청 2|true', '관리자의 카드에 ‘요청 2’', await badge(A)); await both(A, 'circle-mine-asks');
  await clearT(A); await tap(A, `#view [data-key="g-${g1}"] .gc-main`); await opened(A, '3월 산행'); await hasToast(A, '참여 요청 2개가 기다리고 있어요.'); await A.evaluate(() => [...document.querySelectorAll('#toasts button')].find(b => b.textContent === '보기').click()); await A.waitForSelector(`.ov.open [data-key="jr-${roun}"]`); await sleep(350);
  const reqRow = (p, u) => p.evaluate(u => { const e = document.querySelector(`.ov.open [data-key="jr-${u}"]`); return e && `${e.querySelector('.t').firstChild.textContent}|${e.querySelector('small').textContent}|${[...e.querySelectorAll('button')].map(b => b.textContent + (b.disabled ? '(꺼짐)' : '')).join()}`; }, u);
  check(/^Roun\|[^|]*전\|거절,수락$|^Roun\|방금[^|]*\|거절,수락$/.test(await reqRow(A, roun)) && (await reqRow(A, 'rc-ghost')) === '떠난 사람|지금 그룹에 없는 사람이에요|거절,수락(꺼짐)' && !(await topText(A)).includes('님의 친구, '), '요청 줄: 보낸 때만, 그룹에 없는 사람은 수락할 수 없음', [await reqRow(A, roun), await reqRow(A, 'rc-ghost')]); await noSideScroll(A, '공개 범위 창(요청)'); await A.$eval(`.ov.open [data-key="jr-${roun}"]`, e => e.scrollIntoView({ block: 'center' })); await both(A, 'scope-recruiting');
  // 요청한 사람은 다른 것을 적는 중
  await see(R); await newIn(R); await named(R, '적던 모임'); await clearT(R); await tap(A, `.ov.open [data-jr-ok="${roun}"]`); await sheetReady(A, '.ov.open [data-ar="viewer"]'); check((await topText(A)).includes('함께 고치기로 수락') && (await topText(A)).includes('보기만으로 수락'), '수락하는 사람이 역할을 고름'); await clearT(A); await tap(A, '.ov.open [data-ar="viewer"]'); await hasToast(A, 'Roun님이 보기만 하는 멤버로 들어왔어요.');
  let d = await grp(g1); check(d.memberUids.join() === [narae, sia, roun].join() && d.viewers.join() === roun && !(await ask(g1)), '수락: 끝에 한 명, 보기 전용, 요청은 지워짐', d.memberUids); await until(async () => (await card(g1)).count === 3, '카드의 인원'); check(true, '카드의 인원도 맞춰짐');
  await hasToast(R, '3월 산행 모임에 들어갔어요.'); check(same(await toasts(R), ['3월 산행 모임에 들어갔어요.열기']) && await R.evaluate(() => S.hub && document.querySelector('.ov.open form[data-form="edit"]').elements['이름'].value === '적던 모임'), '수락된 사람: 알림 하나, 보던 화면과 적던 글은 그대로', await toasts(R)); await until(async () => !Object.keys(await sent()).length, '기록 지움'); await until(async () => ((await grp(g1)).people[roun] || {}).name === 'Roun', '내 이름'); check(true, '모임을 열기 전에도 멤버 목록에 이름이 들어감');
  await A.waitForFunction(g => ![...document.querySelectorAll('.ov.open [data-key^="jr-"][data-key$="ghost"]')].length || document.querySelectorAll('.ov.open .fr-row').length === 1, {}, g1); await clearT(A); await tap(A, '.ov.open [data-jr-no="rc-ghost"]'); await hasToast(A, '떠난 사람님의 요청을 거절했어요.'); check(!(await asksOf(g1)), '거절하면 요청이 지워짐'); await closeSheets(A);
  await closeSheets(R); await clearT(R); await see(R); check((await cards(R)).list === '3월 산행' && (await one(R, g1)) === null && !(await toasts(R)).length, '카드가 내가 든 모임 쪽으로 옮겨지고 다시 알리지 않음', [await cards(R), await toasts(R)]); await home(A); await A.evaluate(() => refreshPending({ force: true })); await sleep(300); check(!(await A.$('#view .kb.req')), '‘요청’ 배지가 없어짐');

  /* ══════════ 거절 · 다시 요청 · 취소 ══════════ */
  const g2 = await mk('저녁 산책', [narae, sia]); await plant(g2); await request(R, g2); await openWin(N, g2); await N.waitForSelector(`.ov.open [data-key="jr-${roun}"]`); await tap(N, `.ov.open [data-jr-no="${roun}"]`); await hasToast(N, 'Roun님의 요청을 거절했어요.'); await closeSheets(N);
  await home(R); await clearT(R); await see(R); await becomes(R, g2, '참여'); await sleep(400); check(!(await toasts(R)).length && !Object.keys(await sent()).length, '거절: 요청함이 풀릴 뿐 알리지 않음', await toasts(R)); await request(R, g2); check(!!(await ask(g2)), '거절된 뒤에도 다시 요청할 수 있음');
  await openCard(R, g2, '참여 요청을 보냈어요.'); await tap(R, '.ov.open [data-cc-ask="cancel"]'); await hasToast(R, '참여 요청을 취소했어요.'); await becomes(R, g2, '참여'); await until(async () => !Object.keys(await sent()).length, '취소한 기록'); check(!(await ask(g2)) && !(await R.$('.ov.open')), '요청 취소: 요청과 기록이 지워지고 ‘참여’로'); await clearT(R);
  // 취소를 누르는 사이에 거절되거나 수락됨: ‘취소했어요’라고 하지 않음
  const ga = await mk('별 보기', [narae, sia]); await plant(ga); await request(R, ga); await openCard(R, ga, '참여 요청을 보냈어요.'); await drop(`groups/${ga}/requests/${roun}`); await clearT(R); await tap(R, '.ov.open [data-cc-ask="cancel"]'); await none(R); await until(async () => !Object.keys(await sent()).length, '거절된 기록'); await sleep(400); check(!(await toasts(R)).length && (await one(R, ga)).endsWith('|참여'), '이미 거절된 요청을 취소: 말없이 창이 닫히고 ‘참여’로', [await toasts(R), await one(R, ga)]);
  await request(R, ga); await openCard(R, ga, '참여 요청을 보냈어요.'); await clearT(R); await R.evaluate(() => { const real = window.__realF = FB.F; window.__cgo = null; const hold = new Promise(r => { window.__cgo = r; }), wait = f => async r => { if (/\/requests\//.test(r.path)) await hold; return f(r); }; FB.F = { ...real, getDocFromServer: wait(real.getDocFromServer), deleteDoc: wait(real.deleteDoc) }; }); await tap(R, '.ov.open [data-cc-ask="cancel"]');
  const p0 = (await grp(ga)).people; await patch(`groups/${ga}`, { memberUids: [narae, sia, roun], people: { ...p0, [roun]: { name: 'Roun', photo: '' } } }); await drop(`groups/${ga}/requests/${roun}`); await R.waitForFunction(g => isJoined(g), {}, ga); await R.evaluate(() => { FB.F = window.__realF; window.__cgo(); }); await hasToast(R, '별 보기 모임에 들어갔어요.'); await until(async () => !Object.keys(await sent()).length, '수락된 기록'); await sleep(500);
  check((await toasts(R)).filter(x => x.includes('별 보기')).length === 1 && !(await toasts(R)).some(x => x.includes('취소했어요')), '이미 수락된 요청을 취소: ‘들어갔어요’ 한 번, ‘취소했어요’ 없음', await toasts(R)); await closeSheets(R); await clearT(R);

  /* ══════════ 마감 · 인원이 참 ══════════ */
  v = await openCard(R, gv, '에 끝났어요'); check(v === `그룹의 다른 모임|모집이 ${ov}에 끝났어요. 이 모임에 있는 사람이 초대하면 들어갈 수 있어요.|확인`, '마감이 지난 카드: 보내는 버튼이 없음', v); await both(R, 'circle-card-over'); await closeSheets(R); v = await openCard(R, gf, '모집 인원이'); check(v === '그룹의 다른 모임|모집 인원이 모두 찼어요.|확인', '인원이 찬 카드: 보내는 버튼이 없음', v); await closeSheets(R);
  await quietDenied(async () => { const no = await R.evaluate(async l => Promise.all(l.map(g => putAsk(g).then(() => 'ok', e => e.code))), [gv, gf, gc]); check(same(no, Array(3).fill('permission-denied')), '화면을 속여 보내도 마감 · 인원 · 모집 안 함은 서버가 거절', no); });
  // 보는 사이에 마감됨: 창을 연 채 보내면 창이 그 상태로
  await see(R); await openCard(R, g2, '참여 요청을 보내면'); await plant(g2, 'ask', 2); await quietDenied(async () => { await go(R); await say(R, '모집 인원이 모두 찼어요.'); }); await R.waitForFunction(s => !document.querySelector(s).textContent.includes('참여'), {}, row(g2)); check((await one(R, g2)) === '2/2명,모집 인원 참|' && !Object.keys(await sent()).length, '그사이 인원이 찼으면 창과 줄이 지금 상태로', await one(R, g2)); await closeSheets(R);
  // 찬 뒤에도 먼저 온 요청은 받음
  await patch(`groups/${gf}/requests/${dohun}`, { name: 'Dohun', photo: '', at: new Date() }); await openWin(N, gf); await N.waitForSelector(`.ov.open [data-key="jr-${dohun}"]`); check((await recRow(N)) === '모집|1/1명, 인원이 찼어요|BUTTON' && (await text(N, '.ov.open [data-key="jr-full"]')) === '정한 1명이 찼어요. 기다리는 사람은 더 받을 수 있어요.', '인원이 찬 모집의 요청 목록', [await recRow(N), await topText(N)]); await noSideScroll(N, '공개 범위 창(인원 참)'); await both(N, 'scope-full');
  await clearT(N); await tap(N, `.ov.open [data-jr-ok="${dohun}"]`); await sheetReady(N, '.ov.open [data-ar="member"]'); await tap(N, '.ov.open [data-ar="member"]'); await hasToast(N, 'Dohun님이 들어왔어요.'); d = await grp(gf); check(d.memberUids.join() === [narae, dohun].join() && !(d.viewers || []).length, '정한 인원이 찼어도 앞서 온 요청은 수락됨', d.memberUids); await N.waitForFunction(() => !document.querySelector('.ov.open [data-key="jm-reqs"]')); check(true, '더 오지도 않고 남은 것도 없으면 요청 묶음이 없음'); await closeSheets(N);
  w = await openRec(N, gf); check(w.note === '인원이 차서 새 요청을 받지 않아요. 전체 인원을 늘리면 다시 받아요.' && w.hint === '지금 2명이에요', '인원이 찬 모집 창', w); await closeSheets(N); w = await openRec(N, gv); check(w.note === '마감이 지나서 새 요청을 받지 않아요. 날짜를 바꾸면 다시 받아요.', '마감이 지난 모집 창', w); await noSideScroll(N, '모집 창(마감 지남)'); await both(N, 'recruit-over'); const rv = await rec(gv); await keep(N); await N.waitForSelector('.ov.open .f-err'); w = await win(N); check(w.err === '오늘이나 그 뒤 날짜를 골라 주세요.' && w.foot === '모집 끄기,취소,저장' && (await rec(gv)) === rv && rv.startsWith('ask|0|'), '마감이 지난 날짜 그대로는 저장되지 않음', [w, rv]); await closeSheets(N);
  // 30명: 수락할 수 없음
  const g30 = await mk('꽉 찬 모임', [narae, ...Array.from({ length: 29 }, (_, i) => `rc-m${i}`)]); await plant(g30); await patch(`groups/${g30}/requests/${roun}`, { name: 'Roun', photo: '', at: new Date() }); await openWin(N, g30); await N.waitForSelector(`.ov.open [data-key="jr-${roun}"]`); check((await reqRow(N, roun)).endsWith('|거절,수락(꺼짐)') && (await text(N, '.ov.open [data-key="jr-full"]')) === '모임이 30명으로 꽉 차서 더 받을 수 없어요.', '30명이면 수락이 모두 꺼지고 까닭 한 줄', await topText(N)); await both(N, 'scope-packed'); await closeSheets(N);
  await see(R); check((await one(R, g30)) === '30명,모집 인원 참|', '30명인 모임의 카드', await one(R, g30)); v = await openCard(R, g30, '꽉 찼어요'); check(v === '그룹의 다른 모임|모임이 30명으로 꽉 찼어요.|확인', '30명인 모임의 카드 창', v); await closeSheets(R); await drop(`groups/${g30}/requests/${roun}`);

  /* ══════════ 모임에서 막힌 사람 · 카드만 남은 모임 ══════════ */
  const g3 = await mk('바둑 두는 날', [narae]); await patch(`groups/${g3}`, { banned: [roun, ongi] }); await plant(g3);
  for (const [p, u] of [[R, roun], [O, ongi]]) { await see(p); await openCard(p, g3, '참여 요청을 보내면'); await clearT(p); await quietDenied(async () => { await go(p); t = await say(p, '지금은 참여 요청을 보낼 수 없어요.'); }); const f = await p.evaluate(() => [...document.querySelectorAll('.ov.open [data-ccf] .btn')].map(b => b.textContent.trim()).join()); check(!/막[았힌혀]|차단/.test(await p.evaluate(() => document.body.innerText)) && f === '확인' && !(await toasts(p)).length && !Object.keys(await sent(u)).length && !(await ask(g3, u)) && !!(await card(g3)), `모임에서 막힌 사람(${names[u]}): 한 줄뿐, 막혔다는 말도 요청함도 없고 살아 있는 카드는 그대로`, [t, f]); if (p === R) { await noSideScroll(R, '보낼 수 없음'); await both(R, 'circle-card-no'); } await closeSheets(p); }
  // 카드가 낡아 자리가 있는 것처럼 보일 때: 막힌 사람과 같은 글
  const gw = await mk('막 찬 모임'); await plant(gw, 'ask', 2); await home(N); await home(A); await see(R); await openCard(R, gw, '참여 요청을 보내면'); await patch(`groups/${gw}`, { memberUids: [narae, 'rc-late'] }); await clearT(R); await quietDenied(async () => { await go(R); t = await say(R, '지금은 참여 요청을 보낼 수 없어요.'); });
  const fw = await R.evaluate(() => [...document.querySelectorAll('.ov.open [data-ccf] .btn')].map(b => b.textContent.trim()).join()), cw = await card(gw); check(fw === '확인' && !(await toasts(R)).length && !Object.keys(await sent()).length && !(await ask(gw)) && [cw.count, cw.max].join() === '1,2', '카드에는 자리가 있는데 모임이 찼을 때: 막힌 사람과 같은 한 줄, 알림과 기록 없음', [t, fw, cw]); await closeSheets(R);
  await patch(`${base}/meets/rc-dead`, { name: '사라진 모임', kind: 'meetup', date: day, end: day, nextDate: '', last: day, count: 2, open: 'ask', max: 0, until: 0, born: new Date(), at: new Date() }); await see(R); await openCard(R, 'rc-dead', '참여 요청을 보내면'); await quietDenied(async () => { await go(R); await say(R, '이 모임은 이제 그룹에 보이지 않아요.'); }); await until(async () => !(await card('rc-dead')), '죽은 카드'); await closeSheets(R); check((await one(R, 'rc-dead')) === null && !Object.keys(await sent()).length, '모임 없이 카드만 남은 것: 그룹장이 아닌 사람의 요청으로 치워짐');

  /* ══════════ 끄기 ══════════ */
  await plant(g2); await request(R, g2); await openRec(N, g2); await tap(N, '.ov.open [data-rc-off]'); t = await say(N, '모집을 끌까요?'); check(t.includes('기다리는 참여 요청 1개는 지워져요. 그룹 멤버에게는 계속 보여요.') && clean(t), '기다리는 요청이 있으면 물어봄', t); await noSideScroll(N, '모집 끄기 확인'); await both(N, 'recruit-off-ask'); await press(N, '취소'); await sleep(400); check((await rec(g2)) === 'ask|0|0' && !!(await win(N)) && !!(await ask(g2)), '취소하면 그대로');
  await tap(N, '.ov.open [data-rc-off]'); await say(N, '모집을 끌까요?'); await clearT(N); await press(N, '모집 끄기'); await hasToast(N, '모집을 껐어요. 그룹 멤버에게는 계속 보여요.'); check((await rec(g2)) === 'card|0|0' && !(await asksOf(g2)), '끄면 요청 0개, 카드는 남음', await rec(g2)); await closeSheets(N);
  // 요청한 사람이 내 모임에 먼저 들어옴
  await clearT(R); await R.evaluate(() => { FR.recAt = 0; }); await home(R); await hasToast(R, '저녁 산책 모임의 모집이 끝났어요.'); check((await toasts(R)).filter(x => x.includes('모집이 끝났어요')).length === 1, '내 모임에 먼저 들어와도 ‘모집이 끝났어요.’ 한 번', await toasts(R)); await until(async () => !Object.keys(await sent()).length, '기록 지움'); await clearT(R); await see(R); await sleep(1800); check(!(await toasts(R)).length && (await one(R, g2)) === '2명|', '다시 열면 말하지 않음', [await toasts(R), await one(R, g2)]);
  // 요청한 사람이 그룹 화면을 먼저 엶 · 모임 쪽은 내 모임을 보던 채로 끔
  await plant(g2); await request(R, g2); await home(R); await home(N); await N.evaluate(() => refreshPending({ force: true })); await N.waitForSelector(`#view [data-key="g-${g2}"] .kb.req`); await N.evaluate(g => openRecruit(g), g2); await N.waitForSelector('.ov.open [data-rcf]'); await sleep(350); await tap(N, '.ov.open [data-rc-off]'); await say(N, '모집을 끌까요?'); await N.evaluate(() => { const real = window.__realF = FB.F; FB.F = { ...real, runTransaction: async (...x) => { const r = await real.runTransaction(...x); await new Promise(f => setTimeout(f, 1500)); return r; } }; }); await press(N, '모집 끄기'); await hasToast(N, '모집을 껐어요. 그룹 멤버에게는 계속 보여요.'); await untrap(N); /* 모임의 스냅샷이 답보다 먼저 닿는 차례로 */
  const gone = await N.waitForFunction(g => !document.querySelector(`#view [data-key="g-${g}"] .kb.req`), { timeout: 5000 }, g2).then(() => true, () => false); check(gone, '모집을 끄면 내 모임 카드의 ‘요청 1’도 바로 없어짐'); await closeSheets(N);
  await clearT(R); await see(R); await hasToast(R, '저녁 산책 모임의 모집이 끝났어요.'); await sleep(1800); check((await toasts(R)).filter(x => x.includes('모집이 끝났어요')).length === 1 && (await one(R, g2)) === '2명|', '요청한 사람이 그룹 화면을 먼저 열면: 알림 한 번, 줄은 모집만 빠진 채 남음', [await toasts(R), await one(R, g2)]); await until(async () => !Object.keys(await sent()).length, '기록 지움'); await clearT(R);
  await plant(g2); await openRec(N, g2); await clearT(N); await tap(N, '.ov.open [data-rc-off]'); await hasToast(N, '모집을 껐어요.'); check((await rec(g2)) === 'card|0|0', '기다리는 요청이 없으면 묻지 않음'); await closeSheets(N);
  // 모집 중에 비공개로
  await plant(g2); await request(R, g2); await openWin(N, g2); await N.waitForSelector(`.ov.open [data-key="jr-${roun}"]`); await tap(N, '.ov.open [data-sc="off"]'); await sleep(200); await tap(N, '.ov.open [data-sc-save]'); t = await say(N, '바꿀까요?'); check(t.includes('기다리는 참여 요청 1개는 지워져요.') && clean(t), '모집 중에 비공개로: 요청이 지워진다고', t); await both(N, 'scope-ask-off'); await press(N, '바꾸기'); await hasToast(N, '비공개로 바꿨어요.'); await until(async () => !(await asksOf(g2)), '요청 지움'); check(!(await card(g2)) && (await grp(g2)).circleOpen === '', '비공개: 카드도 요청도 없음'); await closeSheets(N); await see(R); await hasToast(R, '저녁 산책 모임의 모집이 끝났어요.'); await until(async () => !Object.keys(await sent()).length, '기록 지움'); check((await one(R, g2)) === null, '요청한 사람의 화면에서도 사라짐'); await clearT(R);

  /* ══════════ 끄고 바로 다시 켬 · 다른 관리자가 막 켠 뒤의 낡은 창 ══════════ */
  await plant(g2); await patch(`groups/${g2}/requests/${dohun}`, { name: 'Dohun', photo: '', at: new Date() }); await openRec(N, g2); await tap(N, '.ov.open [data-rc-off]'); await say(N, '모집을 끌까요?'); await press(N, '모집 끄기'); await hasToast(N, '모집을 껐어요.'); await closeSheets(N); await openRec(N, g2); await keep(N); await hasToast(N, '모집을 켰어요.'); await closeSheets(N); await request(R, g2); await sleep(1500); check((await asksOf(g2)) === 1 && !!(await ask(g2)), '끄고 바로 다시 켬: 새로 온 요청은 지워지지 않음');
  await drop(`groups/${g2}/requests/${roun}`); await see(R); await becomes(R, g2, '참여'); await plant(g2, 'card'); await openRec(N, g2); await A.waitForFunction(g => groupById(g).circleOpen === 'card', {}, g2); await openRec(A, g2); await clearT(A); await keep(A); await hasToast(A, '모집을 켰어요.'); await closeSheets(A); await request(R, g2); await clearT(N); await fill(N, { max: '9' }); await keep(N); await hasToast(N, '그사이 바뀌었어요. 다시 확인해 주세요.'); await sleep(500); check((await rec(g2)) === 'ask|0|0' && !!(await ask(g2)) && !(await win(N)), '다른 관리자가 막 켠 뒤의 낡은 창: 덮지도, 그새 온 요청을 지우지도 않음', await rec(g2)); await closeSheets(N);
  // 모집에서 바로 친구 승인제로: 모집에 온 요청이 친구의 요청으로 남지 않음
  const gs = await mk('강변 산책', [narae, sia]), asked = u => patch(`groups/${gs}/requests/${u}`, { name: '온 사람', photo: '', at: new Date() }), jmOf = async () => ((await grp(gs)).joinMode || {}).friends || 'off', RQ = `groups/${gs}/requests`;
  const toAsk = async () => { await openWin(N, gs); await N.waitForSelector('.ov.open [data-jr-ok]'); await tap(N, '.ov.open [data-sc="friends"]'); await sleep(150); await tap(N, '.ov.open [data-sc-m="approval"]'); await sleep(150); await tap(N, '.ov.open [data-sc-save]'); await say(N, '친구만 공개로 바꿀까요?'); await clearT(N); };
  const again = async () => { await plant(gs); await patch(`groups/${gs}`, { joinMode: { friends: 'off' } }); await asked('rc-g2'); await N.waitForFunction(g => jm(groupById(g)) === 'off' && groupById(g).circleOpen === 'ask', {}, gs); };
  /** 요청 목록을 읽는 길 하나를 실패시킴 (getDocsFromServer 바꾸기 앞 · getDocs 바꾼 뒤) */
  const failReqs = k => N.evaluate((k, path) => { const real = window.__realF = FB.F, tag = new WeakSet(); window.__fails = 0; FB.F = { ...real, collection: (...a) => { const c = real.collection(...a); if (c.path === path) tag.add(c); return c; }, [k]: q => (tag.has(q) ? (window.__fails++, Promise.reject(Object.assign(new Error('일부러'), { code: 'unavailable' }))) : real[k](q)) }; }, k, RQ);
  await plant(gs); await asked('rc-g1'); await toAsk(); await failReqs('getDocs'); await press(N, '바꾸기'); await hasToast(N, '친구만 공개로 바꿨어요.'); const nf = await N.evaluate(() => window.__fails); await untrap(N); check(nf === 1 && (await jmOf()) === 'approval' && !(await card(gs)) && !(await asksOf(gs)), '모집에서 바로 승인제로: 바꾼 뒤의 요청 지우기가 실패해도 모집에 온 요청은 0개', [nf, await jmOf(), await asksOf(gs)]); await closeSheets(N);
  await again(); await toAsk(); await failReqs('getDocsFromServer'); await press(N, '바꾸기'); await N.waitForSelector('#toasts .toast'); const nt = await toasts(N); await untrap(N); check(nt.join().includes('공개 범위를 바꾸지 못했어요') && (await rec(gs)) === 'ask|0|0' && (await jmOf()) === 'off' && (await asksOf(gs)) === 1, '먼저 지우지 못하면 범위를 바꾸지 않음', [nt, await rec(gs), await jmOf(), await asksOf(gs)]); await closeSheets(N);
  // 다른 관리자가 먼저 같은 승인제로 바꾸고, 새 요청이 온 다음에 닿은 저장: 그 요청을 지우지 않음
  await again(); await toAsk(); await N.evaluate(() => { const real = window.__realF = FB.F; window.__held = false; const hold = new Promise(r => { window.__letgo = r; }); FB.F = { ...real, runTransaction: async (...a) => { window.__held = true; await hold; return real.runTransaction(...a); } }; }); await press(N, '바꾸기'); await N.waitForFunction(() => window.__held); await patch(`groups/${gs}`, { circleOpen: '', circleMax: 0, circleUntil: 0, joinMode: { friends: 'approval' } }); await drop(`${base}/meets/${gs}`); await drop(`${RQ}/rc-g2`); await asked('rc-pal'); await N.evaluate(() => { FB.F = window.__realF; window.__letgo(); }); await N.waitForSelector('#toasts .toast'); await sleep(800); const mt = await toasts(N); check(same(mt, ['그사이 바뀌었어요. 다시 확인해 주세요.']) && !!(await ask(gs, 'rc-pal')) && (await jmOf()) === 'approval', '다른 관리자가 먼저 같은 범위로 바꿨으면 그 뒤에 온 요청을 지우지 않음', [mt, await asksOf(gs)]); await closeSheets(N);
  // 서버는 받았는데 답만 잃어 SDK 가 처음부터 다시 돌림: 내가 쓴 것이라 바꾼 것으로 봄
  await patch(`groups/${gs}`, { joinMode: { friends: 'off' } }); await drop(`${RQ}/rc-pal`); await plant(gs, 'card'); await N.waitForFunction(g => jm(groupById(g)) === 'off', {}, gs); await openWin(N, gs); await tap(N, '.ov.open [data-sc="off"]'); await sleep(150); await N.evaluate(() => { const real = window.__realF = FB.F; window.__runs = 0; FB.F = { ...real, runTransaction: async (db, fn) => { await real.runTransaction(db, fn); window.__runs++; return real.runTransaction(db, fn); } }; }); await clearT(N); await tap(N, '.ov.open [data-sc-save]'); await hasToast(N, '비공개로 바꿨어요.'); const runs = await N.evaluate(() => window.__runs); await untrap(N); check(runs === 1 && (await grp(gs)).circleOpen === '' && !(await card(gs)) && !(await toasts(N)).some(x => x.includes('그사이')), '답을 잃어 같은 트랜잭션이 다시 돌아도 ‘그사이 바뀌었어요’라고 하지 않음', [runs, await toasts(N)]); await closeSheets(N);
  // 창을 연 사이에 다른 관리자가 끔: 수락은 거절
  await openWin(N, g2); await N.waitForSelector(`.ov.open [data-key="jr-${roun}"]`);
  await quietDenied(async () => { await N.evaluate(g => { const real = window.__realF = FB.F; FB.F = { ...real, writeBatch: db => { const b = real.writeBatch(db), c = b.commit.bind(b); b.commit = async () => { await new Promise(r => { window.__cgo = r; window.__cat = true; }); return c(); }; return b; } }; }, g2); await tap(N, `.ov.open [data-jr-ok="${roun}"]`); await sheetReady(N, '.ov.open [data-ar="member"]'); await tap(N, '.ov.open [data-ar="member"]'); await N.waitForFunction(() => window.__cat); await patch(`groups/${g2}`, { circleOpen: 'card' }); await patch(`${base}/meets/${g2}`, { open: 'card' }); await clearT(N); await N.evaluate(() => { FB.F = window.__realF; window.__cgo(); }); await hasToast(N, '그사이 모집이 꺼졌어요. 다시 확인해 주세요.'); });
  check(!(await grp(g2)).memberUids.includes(roun), '수락하는 순간 모집이 꺼졌으면 들어오지 않음', await toasts(N)); await closeSheets(N);

  /* ══════════ 그룹에서 빼기 ══════════ */
  await plant(g2); await drop(`groups/${g2}/requests/${roun}`); await see(R); await sleep(1800); await clearT(R); await request(R, g2); await see(D); await tap(D, row(g2)); await D.waitForSelector('.ov.open [data-cc-out]:not(:disabled)'); await tap(D, '.ov.open [data-cc-out]'); t = await say(D, '그룹에서 뺄까요?'); check(t.includes('모집도 끝나서 기다리는 참여 요청은 지워져요.') && clean(t), '들지 않은 운영진이 모집 중인 모임을 뺄 때의 글', t); await both(D, 'circle-card-out-ask'); await clearT(D); await press(D, '그룹에서 빼기'); await hasToast(D, '주말 등산회 그룹에서 뺐어요.'); check(!(await card(g2)) && (await grp(g2)).circle === '' && !!(await ask(g2)), '운영진이 빼면 카드가 없어지고, 요청 문서는 운영진이 못 지움');
  await see(R); await hasToast(R, '저녁 산책 모임의 모집이 끝났어요.'); await until(async () => !(await ask(g2)) && !Object.keys(await sent()).length, '요청한 사람이 치움'); check((await one(R, g2)) === null, '요청한 사람의 앱이 자기 요청을 치움'); await clearT(R);
  const g4 = await mk('주말 자전거'); await plant(g4); await request(R, g4); await N.evaluate(g => { openGroup(g); }, g4); await opened(N, '주말 자전거'); await N.evaluate(g => { uncircleAsk(g); }, g4); t = await say(N, '그룹에서 뺄까요?'); check(/모집/.test(t) && /요청/.test(t) && clean(t), '모임 관리자가 뺄 때의 글: 모집과 요청', t); await both(N, 'uncircle-ask-rec'); await press(N, '그룹에서 빼기'); await hasToast(N, '주말 등산회 그룹에서 뺐어요.'); await until(async () => !(await asksOf(g4)), '요청 0개'); check(!(await card(g4)) && (await grp(g4)).circleOpen === '', '모임 관리자가 빼면 기다리는 요청까지 지워짐'); await home(N); await see(R); await hasToast(R, '주말 자전거 모임의 모집이 끝났어요.'); await clearT(R);
  const g5 = await mk('친구만 보는 모임', [narae], {}, { joinMode: { friends: 'approval' } }); await patch(`groups/${g5}/requests/rc-friend`, { name: '친구', photo: '', at: new Date() }); await N.evaluate(g => { openGroup(g); }, g5); await opened(N, '친구만 보는 모임'); await N.evaluate(g => { uncircleAsk(g); }, g5); t = await say(N, '그룹에서 뺄까요?'); check(!/모집/.test(t), '친구 승인제 모임의 빼기에는 모집 말이 없음', t); await press(N, '그룹에서 빼기'); await hasToast(N, '주말 등산회 그룹에서 뺐어요.'); await sleep(800); check((await asksOf(g5)) === 1 && (await grp(g5)).joinMode.friends === 'approval', '친구 승인제 모임을 빼면 기다리는 요청은 남음'); await home(N);

  /* ══════════ 요청한 뒤 그룹에서 내보내짐 · 초대 링크로 들어감 ══════════ */
  const g6 = await mk('계곡 물놀이'); await plant(g6); await request(R, g6); await home(R); await patch(base, { memberUids: all.filter(u => u !== roun) }); await R.waitForFunction(c => !circleById(c), {}, cid); await openWin(N, g6); await N.waitForFunction(c => !circleById(c).memberUids.includes('x') && circleById(c).memberUids.length === 4, {}, cid); await N.waitForSelector(`.ov.open [data-key="jr-${roun}"]`); await sleep(200);
  const outRow = await reqRow(N, roun); check(outRow === 'Roun|지금 그룹에 없는 사람이에요|거절,수락(꺼짐)', '요청한 뒤 그룹에서 빠진 사람은 수락할 수 없음', outRow); await closeSheets(N); await clearT(R); await R.evaluate(g => openGroup(g), g1); await opened(R, '3월 산행'); await R.evaluate(() => { FR.recAt = 0; }); await home(R); await until(async () => !(await ask(g6)) && !Object.keys(await sent()).length, '빠진 사람의 요청'); await sleep(400); check(!(await toasts(R)).some(x => x.includes('모집')), '빠진 사람의 앱이 말없이 자기 요청을 치움', await toasts(R));
  await patch(base, { memberUids: all }); await R.waitForFunction(c => !!circleById(c), {}, cid); await request(R, g6); await home(N); await N.evaluate(() => refreshPending({ force: true })); await N.waitForSelector(`#view [data-key="g-${g6}"] .kb.req`); const code = await N.evaluate(g => groupById(g).inviteCode, g6); await R.goto(`${h.BASE}?emu&as=roun&join=${g6}.${code}&t=${encodeURIComponent('계곡 물놀이')}&by=Narae&k=m&c=${cid}&cn=${encodeURIComponent(CIR)}`, { waitUntil: 'domcontentloaded' }); await h.signedIn(R); await opened(R, '계곡 물놀이'); await hasToast(R, '계곡 물놀이 모임에 참여했어요.'); check(!(await toasts(R)).some(x => x.includes('들어갔어요')), '링크로 들어오면 ‘참여했어요’만', await toasts(R));
  await until(async () => !(await ask(g6)) && !Object.keys(await sent()).length, '링크로 들어온 사람의 요청'); check((await grp(g6)).memberUids.join() === [narae, roun].join() && (await toasts(R)).filter(x => x.includes('들어갔어요') || x.includes('참여했어요')).length <= 1, '요청한 뒤 초대 링크로 들어감: 자기 요청을 지우고 알림은 겹치지 않음', await toasts(R)); await N.evaluate(() => refreshPending({ force: true })); await N.waitForFunction(g => !document.querySelector(`#view [data-key="g-${g}"] .kb.req`), {}, g6); check(true, '모임 쪽의 ‘요청 1’도 없어짐'); await R.waitForFunction(() => CR.loaded && CR.reqsLoaded); await clearT(R);
  // 그 사람의 앱이 아직 못 치웠을 때: 관리자가 창을 열면 걸러지고 지워짐
  await patch(`groups/${g6}/requests/${roun}`, { name: 'Roun', photo: '', at: new Date() }); await openWin(N, g6); await until(async () => !(await asksOf(g6)), '이미 멤버인 사람의 요청'); await N.waitForFunction(() => [...document.querySelectorAll('.ov.open .cm-empty')].some(e => e.textContent === '기다리는 요청이 없어요.')); check(true, '이미 멤버인 사람의 요청은 목록에 없고 지워짐'); await closeSheets(N); await home(N);

  /* ══════════ 내보내기 · 그룹에서 나가기 · 탈퇴 ══════════ */
  const g7 = await mk('밤 줍기'); await plant(g7, 'ask', 9, endMs(last)); await request(R, g7); await request(D, g7, dohun);
  const ex = await R.evaluate(async () => JSON.stringify(await buildExport())), exN = await N.evaluate(async () => { const o = await buildExport(), g = o.모임.find(x => x.정보.이름 === '밤 줍기'); return { rec: g.정보.모집, keys: Object.keys(g.정보).filter(k => /^circle/.test(k)), t: JSON.stringify(o) }; });
  check(!/meetReqs|circleSeen|circleReqs/.test(ex) && !ex.includes(cid) && !ex.includes(g7) && same(exN.rec, { 전체인원: 9, 마감날짜: last }) && !exN.keys.length && !exN.t.includes(cid), '내보내기 파일: 보낸 참여 요청과 그룹 id 는 없고, 내 모임의 모집은 사람이 읽는 말로', [exN.rec, exN.keys, [ex, exN.t].map(t => (t.match(new RegExp(`.{60}(${cid}|${g7}|meetReqs|circleSeen|circleReqs).{40}`, 'g')) || []))]);
  await R.evaluate(c => showCircle(c), cid); await inCircle(R, cid); await tap(R, '#set-btn'); await say(R, '그룹 설정'); await tap(R, '.ov.open [data-cs="leave"]'); t = await say(R, '그룹에서 나갈까요?'); check(t.includes('이 그룹의 모임에 보낸 참여 요청은 취소돼요.') && clean(t), '나가기 확인 글: 보낸 참여 요청', t); await noSideScroll(R, '나가기 확인(참여 요청)'); await both(R, 'circle-leave-asks'); await press(R, '나가기'); await until(async () => !(await doc(base)).memberUids.includes(roun), '나감'); await until(async () => !(await ask(g7)) && !Object.keys(await sent()).length, '보낸 요청'); check((await grp(g6)).memberUids.includes(roun), '그룹에서 나가면 보낸 요청은 없어지고 이미 든 모임은 그대로');
  await home(D); await tap(D, '[data-action="settings"]'); await sheetReady(D, '.ov.open [data-act="delete-account"]'); await tap(D, '.ov.open [data-act="delete-account"]'); await say(D, '탈퇴하면 아래 일이'); await tap(D, '.ov.open [data-next]'); await sheetReady(D, '.ov.open input[name="v"]'); await D.type('.ov.open input[name="v"]', '탈퇴');
  await D.evaluate(() => { window.beforeWipe = true; }); await tap(D, '.ov.open [data-go]'); await D.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  check(!(await ask(g7, dohun)) && !(await doc(`users/${dohun}`)) && !(await authUser(dohun)) && !(await doc(base)).memberUids.includes(dohun) && !(await grp(gf)).memberUids.includes(dohun), '탈퇴: 모집에 보낸 요청 0개, 그룹과 모임에서 나가고 계정 문서가 없음');
  for (const x of [ctxO, ctxN, ctxA, ctxR, ctxD]) await x.close();
}
/* ══════════════════ ⑳ 새 모집 점과 마무리: 그룹 줄 · [모임] 칸 · 카드의 점, 본 때, 읽기 수, 내보내기와 탈퇴 ══════════════════
 * 예진(yejin, 그룹장) · 재하(부그룹장) · 은비(모임의 주인) · 서하(보통 멤버, 점을 보는 사람) · 민호(그룹 없음). 읽는 카드는 가장 새것 다섯 장 */
async function dots(h) {
  const { browser, check, tap, sheetReady, onHub, closeSheets, hasToast, text, shots, shotsAt, noSideScroll, restList, sleep, authUser } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, newIn, named, save, press, opened, chip } = formKit(h);
  const { names, moim, none, say } = putKit(h);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), CIR = '아침 산책회', ago = min => new Date(Date.now() - min * 60000);
  const home = async p => { await closeSheets(p); await p.waitForFunction(() => !backDone); while (!(await p.evaluate(() => S.hub && !S.circle))) { const at = await p.evaluate(() => `${S.hub}|${S.circle}`); await tap(p, '#back'); await p.waitForFunction(a => `${S.hub}|${S.circle}` !== a, {}, at); } await onHub(p); };
  const both = async (p, name) => { await clearT(p); await shots(p, name); await shotsAt(p, name, 360, 640); };

  /* ══════════ 그룹이 없는 사람: 새 읽기 0 (켤 때부터, 보내는 요청의 내용으로 봄) ══════════ */
  const wire = p => { const l = []; p.on('request', r => { const b = decodeURIComponent((r.postData() || '').replace(/\+/g, ' ').replace(/%(?![0-9a-f]{2})/gi, '')); if (/:8080\//.test(r.url()) && b) l.push(b); }); return l; }, hits = l => l.filter(b => /"collectionId":"meets"/.test(b)).length;
  const [M, minho, ctxM] = await login('minho'), mWire = wire(M); await M.reload({ waitUntil: 'domcontentloaded' }); await h.signedIn(M); await onHub(M); await M.waitForFunction(() => CR.loaded && CR.reqsLoaded && CR.onHub);
  /** 카드 질의(최신순 · 날짜순)와 내 계정 문서 읽기를 셈. bad: 최신순 읽기를 실패시킴 · badL: 날짜순 */
  const watch = p => p.evaluate(() => {
    const real = window.__watched = FB.F, tag = new WeakMap(), sort = new WeakMap(); window.__n = { born: 0, list: 0, me: 0, w: 0 }; window.__bad = window.__badL = '';
    const fail = c => { if (c) throw Object.assign(new Error('일부러'), { code: c }); };
    FB.F = { ...real, orderBy: (k, ...a) => { const c = real.orderBy(k, ...a); sort.set(c, k); return c; }, query: (r, ...a) => { const q = real.query(r, ...a); if (/^circles\/[^/]+\/meets$/.test(r.path)) tag.set(q, a.some(c => sort.get(c) === 'born') ? 'born' : 'list'); return q; },
      getDocsFromServer: async q => { const t = tag.get(q); if (t) { window.__n[t]++; fail(t === 'born' ? window.__bad : window.__badL); } return real.getDocsFromServer(q); },
      getDocFromServer: async r => { if (r.path === `users/${myUid()}`) window.__n.me++; return real.getDocFromServer(r); },
      setDoc: (r, d, ...a) => { if (d && d.circleSeen) window.__n.w++; return real.setDoc(r, d, ...a); } };
  });
  const cnt = p => p.evaluate(() => { const n = window.__n; window.__n = { born: 0, list: 0, me: 0, w: 0 }; return [n.born, n.list, n.me, n.w].join(); });
  await watch(M); await M.evaluate(() => { CR.onHub = false; render(); crBack(); crOnline(); }); await tap(M, '[data-action="settings"]'); await sheetReady(M, '.ov.open [data-act="delete-account"]'); await sleep(1200); await closeSheets(M);
  check((await cnt(M)) === '0,0,0,0' && mWire.length > 0 && hits(mWire) === 0 && !(await M.$('#view .cir-row')) && !('circleSeen' in ((await raw(`users/${minho}`)) || {})), '그룹이 없는 계정: 켜서 내 모임과 설정, 돌아옴, 다시 연결까지 카드 읽기 0, 계정 문서도 그대로', [mWire.length, hits(mWire)]); await ctxM.close();

  /* ══════════ 그룹과 모임 ══════════ */
  const [[Y, yejin, ctxY], [E, eunbi, ctxE], [S, seoha, ctxS], [J, jaeha, ctxJ]] = [await login('yejin'), await login('eunbi'), await login('seoha'), await login('jaeha')];
  Object.assign(names, { [yejin]: 'Yejin', [eunbi]: 'Eunbi', [seoha]: 'Seoha', [jaeha]: 'Jaeha' });
  const cid = await Y.evaluate(n => createCircle(n), CIR), base = `circles/${cid}`; await patch(base, { memberUids: [yejin, eunbi, seoha, jaeha], admins: [jaeha] });
  for (const p of [E, S, J]) await p.waitForFunction(c => (circleById(c) || { memberUids: [] }).memberUids.length === 4, {}, cid); await J.waitForFunction(c => isCircleRun(circleById(c)), {}, cid);
  const card = g => doc(`${base}/meets/${g}`), bornMs = async id => new Date((await raw(`${base}/meets/${id}`)).born.timestampValue).getTime(), seen = async (u = seoha) => { const f = await raw(`users/${u}`), m = f && f.circleSeen && f.circleSeen.mapValue.fields[cid]; return m ? Number(m.integerValue) : null; };
  /** 다른 멤버의 모임 카드만 심음 */
  const fake = (id, born, o = {}) => patch(`${base}/meets/${id}`, { name: id, kind: 'meetup', date: '2031-05-01', end: '2031-05-01', nextDate: '', last: '2031-05-01', count: 3, open: 'card', max: 0, until: 0, born, at: born, ...o });
  /** 5분이 지난 뒤 내 모임에 다시 들어온 것으로 */
  const again = async p => { await home(p); await p.waitForFunction(() => !CR.newsJob); await p.evaluate(() => { for (const n of Object.values(CR.news)) n.at = 0; CR.onHub = false; render(); }); await p.waitForFunction(() => !CR.newsJob && CR.onHub); await sleep(200); };
  /** 그룹 줄의 칩 · [모임] 칸: 안의 부품 차례|읽어 주는 이름 */
  const parts = (p, s) => p.$eval(s, b => `${[...b.children].map(e => e.className || e.tagName.toLowerCase()).join('+')}|${b.getAttribute('aria-label') || ''}`), TAB = '#view [data-ct="meets"]', row = g => `#view [data-key="cc-${g}"]`;
  const OFF = `b|${CIR} 그룹 열기`, ON = `b+ndot|${CIR} 그룹 열기, 새 모집 있음`, chipOf = p => parts(p, chip(cid)), tabOf = p => parts(p, TAB);
  const show = async (p, tab) => { await p.evaluate((c, t) => showCircle(c, { tab: t }), cid, tab); await inCircle(p, cid, tab); if (tab === 'meets') await p.waitForFunction(() => !!CR.cards.list && !CR.cards.busy); await sleep(250); };
  const news = p => p.$$eval('#view [data-action="circle-card"]', els => els.filter(e => e.querySelector('.fc-t .ndot')).map(e => `${e.querySelector('b').textContent}${e.getAttribute('aria-label').startsWith('새 모집, ') ? '' : '(이름 없음)'}`).join());

  /* ══════════ 켜짐: 앱에서 만들고 모집을 켬 ══════════ */
  await E.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(E, cid, 'meets'); await newIn(E); await named(E, '새벽 걷기'); await save(E); const g1 = await opened(E, '새벽 걷기'); await until(() => card(g1), '카드');
  await again(S); check((await chipOf(S)) === OFF && (await S.evaluate(c => CR.news[c].list.length, cid)) === 1, '그룹 내 공개로만 연 모임에는 점이 없음 (카드는 읽었음)', await chipOf(S));
  const [S2, , ctxS2] = await login('seoha'); await again(S2);
  await E.evaluate(() => openSettings()); await sheetReady(E, '.ov.open [data-act="joinmode"]'); await tap(E, '.ov.open [data-act="joinmode"]'); await E.waitForSelector('.ov.open [data-act="recruit"]:not(:disabled)'); await sleep(350); await tap(E, '.ov.open [data-act="recruit"]'); await E.waitForSelector('.ov.open [data-rcf]'); await sleep(350); await clearT(E); await tap(E, '.ov.open [data-rc-save]'); await hasToast(E, '모집을 켰어요.'); await closeSheets(E);
  await again(S); check((await chipOf(S)) === ON && !(await toasts(S)).length, '모집을 켜면 그룹 줄에 점, 알림은 없음', await chipOf(S)); await again(S2); check((await chipOf(S2)) === ON, '같은 계정의 다른 창에도');
  await again(E); check((await chipOf(E)) === OFF && (await E.evaluate((c, g) => CR.news[c].list.some(r => r.gid === g && r.open === 'ask'), cid, g1)), '내가 든 모임의 모집에는 안 켜짐', await chipOf(E));
  await noSideScroll(S, '내 모임(새 모집 점)', false); await both(S, 'circle-row-dot');
  const b1 = await bornMs(g1); await fake('dt-card', new Date(b1 + 1000), { name: '공개만 한 모임' }); await fake('dt-off', new Date(b1 + 2000), { name: '모집을 끈 모임' });
  await again(S); check((await chipOf(S)) === ON && (await S.evaluate(c => CR.news[c].list[0].gid, cid)) === 'dt-off', '뒤에 다른 모임이 공개만으로 열리거나 모집을 꺼서 더 새 카드가 있어도 점이 남음', await chipOf(S));

  /* ══════════ [모임] 칸과 카드의 점, 본 때 ══════════ */
  await show(S, 'members'); check((await tabOf(S)) === 'ndot|모임, 새 모집 있음' && (await S.$$eval('#view [data-key="ci-tabs"] .ndot', e => e.length)) === 1, '다른 칸을 보는 동안 [모임] 칸에만 점', await tabOf(S)); await noSideScroll(S, '그룹 화면(칸의 점)'); await both(S, 'circle-tabs-dot'); check((await seen()) === null, '그룹에 들어온 것만으로는 본 것이 아님', await seen());
  await tap(S, TAB); await inCircle(S, cid, 'meets'); await S.waitForSelector(row(g1)); await until(seen, '본 때'); check((await seen()) === b1 + 2000, '본 때는 받은 카드의 가장 새 born (기기 시각이 아님)', [await seen(), b1]);
  check((await tabOf(S)) === '|' && (await news(S)) === '새벽 걷기', '[모임] 칸을 열면 칸의 점은 없어지고, 새 모집인 카드에만 점과 ‘새 모집’', [await tabOf(S), await news(S)]); await noSideScroll(S, '그룹의 다른 모임(새 모집 점)'); await both(S, 'circle-cards-dot');
  await S.evaluate(() => { frChanged(); render(); loadCards(curCircle(), { force: true }); }); await S.waitForFunction(() => !CR.cards.busy); await sleep(300); check((await news(S)) === '새벽 걷기', '보는 동안에는 다시 그리거나 다시 읽어도 카드의 점이 남음', await news(S));
  await tap(S, '#view [data-ct="plan"]'); await inCircle(S, cid, 'plan'); check((await tabOf(S)) === '|', '보고 나면 칸의 점이 다시 안 켜짐', await tabOf(S)); await tap(S, TAB); await inCircle(S, cid, 'meets'); check((await news(S)) === '' && !!(await S.$(row(g1))), '칸을 옮겼다 오면 카드의 점이 없어짐', await news(S));
  await home(S); check((await chipOf(S)) === OFF, '그룹 줄의 점도 꺼짐', await chipOf(S)); await again(S); check((await chipOf(S)) === OFF, '다시 읽어도 꺼진 채', await chipOf(S));
  await S2.evaluate(() => { CR.seenAt = 0; }); await again(S2); check((await chipOf(S2)) === OFF, '켜 둔 다른 창: 계정에 적힌 본 때를 읽고 꺼짐', await chipOf(S2)); await ctxS2.close();
  const seenNow = await seen(); await patch(`users/${seoha}`, { circleSeen: { [cid]: seenNow, dtLeftCircle00000001: 5 } });
  const [S3, , ctxS3] = await login('seoha'); await S3.waitForFunction(c => !!CR.news[c] && !CR.newsJob, {}, cid); await sleep(200); check((await chipOf(S3)) === OFF, '새로 켠 창에서도 꺼져 있음', await chipOf(S3)); await until(async () => !('dtLeftCircle00000001' in (await raw(`users/${seoha}`)).circleSeen.mapValue.fields), '나온 그룹의 본 때'); check((await seen()) === seenNow, '켤 때 나온 그룹의 본 때만 계정에서 지워짐', await seen()); await show(S3, 'meets'); check((await news(S3)) === '', '새로 켠 창의 카드에도 점이 없음');
  const sWire = wire(S3); await home(S3); await S3.reload({ waitUntil: 'domcontentloaded' }); await h.signedIn(S3); await onHub(S3); await S3.waitForFunction(c => !!CR.news[c] && !CR.newsJob, {}, cid); check(hits(sWire) === 1, '그룹이 있는 계정은 켤 때 그룹마다 카드 읽기 하나 (그룹이 없는 계정의 0 과 같은 방법으로 셈)', hits(sWire)); await ctxS3.close();

  /* ══════════ 켜지지 않는 것 ══════════ */
  let at = b1 + 3000; const next = () => new Date(at += 1000);
  await fake('dt-over', next(), { name: '마감한 모임', open: 'ask', until: Date.now() - 6e5 }); await fake('dt-full', next(), { name: '다 찬 모임', open: 'ask', max: 3 }); await fake('dt-old', next(), { name: '지난 모임', open: 'ask', date: '2024-01-01', end: '', last: '2024-01-01' });
  await again(S); check((await chipOf(S)) === OFF && (await S.evaluate(c => CR.news[c].list.map(r => r.gid).join(), cid)).startsWith('dt-old,dt-full,dt-over,'), '마감, 인원 참, 지난 모임의 모집에는 안 켜짐 (읽은 카드의 맨 앞 셋)', await chipOf(S));
  const g2 = await moim(E, '저녁 걷기', [eunbi], { more: { 시작일: '2031-06-01' } }); await patch(`groups/${g2}`, { circle: cid, circleNo: 1, circleName: CIR, circleOpen: 'ask', circleMax: 0, circleUntil: 0 }); await fake(g2, next(), { name: '저녁 걷기', open: 'ask', count: 1, date: '2031-06-01', end: '2031-06-01', last: '2031-06-01' });
  await again(S); check((await chipOf(S)) === ON, '받는 중인 모집이 새로 생기면 다시 켜짐', await chipOf(S)); await show(S, 'meets'); await until(async () => (await seen()) === at, '새 본 때'); await tap(S, row(g2)); await S.waitForSelector('.ov.open [data-cc-ask="send"]:not(:disabled)'); await clearT(S); await tap(S, '.ov.open [data-cc-ask="send"]'); await hasToast(S, '저녁 걷기 모임에 참여 요청을 보냈어요.'); await none(S); await fake(g2, next(), { name: '저녁 걷기', open: 'ask', count: 1, date: '2031-06-01', end: '2031-06-01', last: '2031-06-01' });
  await again(S); check((await chipOf(S)) === OFF && (await S.evaluate((c, g) => CR.news[c].list[0].gid === g && CR.news[c].list[0].born > CR.seen[c], cid, g2)), '이미 요청한 모집에는 안 켜짐 (본 때보다 새것이어도)', await chipOf(S));

  /* ══════════ 읽는 수 ══════════ */
  await watch(S); await S.evaluate(() => { CR.news = {}; CR.onHub = false; render(); }); await S.waitForFunction(() => !CR.newsJob && CR.onHub); let n = await cnt(S); check(n.startsWith('1,0,'), '내 모임에 들어올 때 그룹마다 한 번', n);
  for (let i = 0; i < 3; i++) { await show(S, 'members'); await show(S, 'plan'); await home(S); await S.evaluate(() => { CR.onHub = false; render(); crBack(); }); await sleep(300); } n = await cnt(S); check(n.startsWith('0,0,') && n.endsWith(',0'), '5분 안에 드나들고 앱을 오가도 더 읽지 않음, 쓰기도 없음', n);

  /* ══════════ 못 읽음 · 낡은 목록 ══════════ */
  await fake('dt-new', next(), { name: '못 읽은 모집', open: 'ask' }); await clearT(S); await S.evaluate(() => { window.__bad = 'unavailable'; }); await again(S); check((await chipOf(S)) === OFF && !(await toasts(S)).length, '못 읽으면 점이 없을 뿐, 말하지 않음', await toasts(S)); n = await cnt(S); await S.evaluate(() => { CR.onHub = false; render(); render(); }); await sleep(300); check(n.startsWith('1,') && (await cnt(S)).startsWith('0,'), '못 읽은 것을 바로 되풀이하지 않음', n);
  await S.evaluate(() => { window.__bad = ''; crOnline(); }); await S.waitForSelector(`${chip(cid)} .ndot`); check((await chipOf(S)) === ON, '다시 연결되면 바로 읽어 켜짐', await chipOf(S));
  // 목록은 5분 안에 읽어 둔 것이라 새 모집이 없음 → 점만 꺼지지 않고 목록을 다시 읽음
  const s0 = await seen(); check(await S.evaluate(c => CR.cards.cid === c && Date.now() - CR.cards.at < 3e5 && !CR.cards.list.some(r => r.gid === 'dt-new'), cid), '목록은 새 모집보다 먼저 읽은 것'); await cnt(S); await S.evaluate(() => { window.__badL = 'unavailable'; }); await S.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(S, cid, 'meets'); await S.waitForSelector('#view [data-key="cc-err"]'); await sleep(500); n = await cnt(S); check(n.startsWith('0,1,') && (await seen()) === s0 && !(await S.$(row('dt-new'))), '목록을 못 읽으면 본 것으로 적지 않고, 되풀이하지도 않음', [n, await seen(), s0]);
  await home(S); check((await chipOf(S)) === ON, '그래서 점이 그대로', await chipOf(S)); await S.evaluate(() => { window.__badL = ''; }); await cnt(S); await show(S, 'meets'); await S.waitForSelector(row('dt-new')); await until(async () => (await seen()) === at, '본 때'); n = await cnt(S); check(n.startsWith('0,1,') && n.endsWith(',1') && (await news(S)) === '못 읽은 모집', '다시 열면 목록을 한 번 더 읽어 새 모집이 점과 함께 보이고 본 것으로', [n, await news(S)]);
  // 서른 장 뒤에 있는 모집: 그려지지 않아도 점의 다섯 장까지 본 것으로 쳐서 꺼짐
  await home(S); const z = i => String(i).padStart(2, '0'); await Promise.all(Array.from({ length: 30 }, (_, i) => fake(`dt-x${z(i)}`, ago(600), { name: `모임 ${z(i)}`, date: '2030-01-01', end: '2030-01-01', last: '2030-01-01' }))); await fake('dt-far', next(), { name: '먼 모집', open: 'ask', date: '2033-01-01', end: '', last: '2033-01-01' });
  await again(S); check((await chipOf(S)) === ON, '뒤쪽 모집에도 켜짐', await chipOf(S)); await S.evaluate(() => { CR.cards.at = 0; }); await cnt(S); await show(S, 'meets'); await until(async () => (await seen()) === at, '본 때'); n = await cnt(S); check(!(await S.$(row('dt-far'))) && n.startsWith('0,1,'), '‘더 보기’ 뒤에 있는 모집도 칸을 열면 꺼지고 목록은 한 번만 읽음', n); await home(S); check((await chipOf(S)) === OFF, '점이 남지 않음', await chipOf(S));
  for (let i = 0; i < 30; i++) await drop(`${base}/meets/dt-x${z(i)}`); await S.evaluate(() => { FB.F = window.__watched; });

  /* ══════════ 초점: 카드 줄이 빠질 때 ══════════ */
  const focus = p => p.evaluate(() => { const e = document.activeElement; return e.dataset.key || e.dataset.ct || e.tagName; }), reload = async p => { await p.evaluate(() => loadCards(curCircle(), { force: true })); await p.waitForFunction(() => !CR.cards.busy); await sleep(200); };
  await S.evaluate(() => { CR.cards.at = 0; }); await show(S, 'meets'); await S.focus(row('dt-new')); await drop(`${base}/meets/dt-new`); await reload(S); const f1 = await focus(S); check(!(await S.$(row('dt-new'))) && f1 === (await S.$eval('#view [data-action="circle-card"]', e => e.dataset.key)), '초점이 있던 줄이 빠지면 묶음의 첫 줄로', f1);
  await S.focus(row('dt-far')); await tap(S, row('dt-far')); await S.waitForSelector('.ov.open [data-cc-ask="send"]:not(:disabled)'); await drop(`${base}/meets/dt-far`); await reload(S); await press(S, '취소'); await S.waitForFunction(() => !overlays.length && !document.querySelector('.ov')); const f2 = await focus(S); check(!(await S.$(row('dt-far'))) && f2 === (await S.$eval('#view [data-action="circle-card"]', e => e.dataset.key)), '카드 창을 닫을 때 누른 줄이 없어졌어도', f2);

  /* ══════════ 숫자 배지와 함께 ══════════ */
  await patch(`${base}/requests/dt-ask`, { name: 'Dain', photo: '', by: '', at: new Date() }); const g3 = await moim(E, '있던 모임', [eunbi]); await patch(`groups/${g3}`, { circleAsk: cid, circleName: CIR }); await patch(`${base}/asks/${g3}`, { name: '있던 모임', kind: 'meetup', date: '2031-03-06', count: 1, no: 0, by: eunbi, byName: 'Eunbi', at: new Date() });
  await J.evaluate(() => refreshCircleCounts({ age: 0 })); await again(J); check((await chipOf(J)) === `b+ndot+count-dot|${CIR} 그룹 열기, 참가 신청 1개, 넣기 신청 1개, 새 모집 있음`, '그룹 줄: 이름, 점, 배지 차례. 읽어 주는 이름에도 둘 다', await chipOf(J)); await noSideScroll(J, '내 모임(점과 배지)', false); await both(J, 'circle-row-dot-badge');
  await show(J, 'members'); check((await tabOf(J)) === 'count-dot|모임, 넣기 신청 1개, 새 모집 있음', '[모임] 칸: 수가 있으면 점은 빼고 읽어 주기만', await tabOf(J)); await noSideScroll(J, '그룹 화면(배지와 새 모집)'); await both(J, 'circle-tabs-dot-badge'); await drop(`${base}/requests/dt-ask`); await drop(`${base}/asks/${g3}`);

  /* ══════════ 내보내기 · 모임 지우기 · 탈퇴 ══════════ */
  check((await seen()) > 0 && !!((await doc(`users/${seoha}`)).meetReqs || {})[g2], '점을 끄고 참여 요청도 보낸 계정'); const ex = await S.evaluate(async () => JSON.stringify(await buildExport())); check(ex.includes(CIR) && !/circleSeen|meetReqs|circleReqs/.test(ex) && !ex.includes(cid) && !ex.includes(g2), '내보내기 파일에 본 때와 그룹 id, 보낸 참여 요청이 없음 (그룹 이름은 있음)', ex.length);
  check(await S.evaluate(() => { privacyHTML(); return HELP.get('pv-0').rows.join(' ').includes('새 소식을 마지막으로 본 시각, 그룹마다 마지막으로 본 모집의 시각, '); }), '개인정보 안내: 본 모집의 시각');
  const free = await moim(E, '혼자 걷기'); await E.evaluate(g => openGroup(g), free); await opened(E, '혼자 걷기'); await E.evaluate(() => { const real = window.__realF = FB.F; window.__o = []; FB.F = { ...real, deleteDoc: r => { window.__o.push([`하나씩:${r.path}`]); return real.deleteDoc(r); }, writeBatch: db => { const b = real.writeBatch(db), l = [], w = {}; for (const k of ['update', 'set', 'delete']) w[k] = (r, ...a) => { l.push(`${k}:${r.path}`); b[k](r, ...a); return w; }; w.commit = () => { window.__o.push(l); return b.commit(); }; return w; } }; });
  await E.evaluate(() => openForm('여행', curTrip().id)); await sheetReady(E, '.ov.open [data-del]'); await tap(E, '.ov.open [data-del]'); await sheetReady(E, '.ov.open .confirm-msg'); await tap(E, '.ov.open .btn.danger.solid'); await until(async () => !(await doc(`groups/${free}`)), '모임 지움'); const o = await E.evaluate(() => { FB.F = window.__realF; return window.__o.flat(); }); check(o.includes(`하나씩:groups/${free}`) && !o.some(x => x.includes('circles/')), '그룹 없는 모임 지우기: 예전처럼 모임 문서 하나, 그룹 쪽에는 아무것도 쓰지 않음', o); await E.waitForFunction(() => !overlays.length && !backDone);
  await home(E); check(!!(await card(g1)) && !!(await card(g2)), '탈퇴하기 전: 혼자인 모임 둘의 카드'); await tap(E, '[data-action="settings"]'); await sheetReady(E, '.ov.open [data-act="delete-account"]'); await tap(E, '.ov.open [data-act="delete-account"]'); await say(E, '탈퇴하면 아래 일이'); await tap(E, '.ov.open [data-next]'); await sheetReady(E, '.ov.open input[name="v"]'); await E.type('.ov.open input[name="v"]', '탈퇴');
  await E.evaluate(() => { window.beforeWipe = true; }); await tap(E, '.ov.open [data-go]'); await E.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  const left = (await restList(`${base}/meets`)).map(d => d.name.split('/').pop()); check(![g1, g2, g3].some(g => left.includes(g)) && left.includes('dt-card') && !(await doc(`groups/${g1}`)) && !(await doc(`users/${eunbi}`)) && !(await authUser(eunbi)) && !(await doc(base)).memberUids.includes(eunbi), '탈퇴: 혼자인 모임의 카드 0개(다른 카드는 그대로), 계정 문서와 로그인 계정이 없음', left);
  for (const x of [ctxY, ctxE, ctxS, ctxJ]) await x.close();
}

/* ══════════════════ ⑳ 글의 폭(6단계) ① 올리기와 정리: 그룹 없는 모임은 예전 그대로 · 보는 사람 고르기 · 올리기와 표지 · 거절된 다음 · 좁히기와 글 메뉴 · 글 지우기 · 빼기 · 모임과 그룹 지우기 · 내보내기 · 탈퇴 ══════════════════
 * 가을(Gaeul, 그룹장 · 보통은 모임에 안 듦) · 소민(Somin, 모임의 주인) · 우주(Wooju, 모임의 멤버 · 그룹을 나갔다 들어옴) · 하람(Haram, 모임의 관리자 · 그룹 밖)
 * 고치기 전의 index.html 을 POST_BEFORE 로 주면 그 화면과 나란히 견줌 (그룹 없는 모임 · 모임만 글 · 데모) */
async function wides(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, toHub, closeSheets, hasToast, helpText, topText, text, shots, shotsAt, noSideScroll, restList, fields, sleep, quietDenied, authUser, png } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, press } = formKit(h);
  const { names, moim, openSet, say } = putKit(h);
  const dir = mkdtempSync(join(tmpdir(), 'uri-wide-')), pic = i => { const f = join(dir, `p${i}.png`); writeFileSync(f, png(300 + i * 40, 240)); return f; }, PICS = [pic(1), pic(2)];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), clean = t => !/[·•—–!]/.test(t), NO = 'permission-denied';
  const [[G, gaeul, ctxG], [S, somin, ctxS], [W, wooju, ctxW], [H, haram, ctxH]] = [await login('gaeul'), await login('somin'), await login('wooju'), await login('haram')];
  Object.assign(names, { [gaeul]: 'Gaeul', [somin]: 'Somin', [wooju]: 'Wooju', [haram]: 'Haram' });
  const all = [gaeul, somin, wooju], cid = await G.evaluate(() => createCircle('주말 산악회')), base = `circles/${cid}`;
  await patch(base, { memberUids: all }); for (const p of [G, S, W]) await p.waitForFunction(c => (circleById(c) || { memberUids: [] }).memberUids.length === 3, {}, cid);
  /** 소민의 모임을 그룹에 넣은 상태로 */
  const mk = async (이름, members = [somin, wooju], { admins = [], x = {}, more = {} } = {}) => {
    const id = await moim(S, 이름, members, { admins, more }); await patch(`groups/${id}`, { circle: cid, circleNo: 1, circleName: '주말 산악회', ...x });
    for (const [p, u] of [[S, somin], [W, wooju], [H, haram]]) if (members.includes(u)) await p.waitForFunction((g, c) => (groupById(g) || {}).circle === c && !FB.tripDocs.some(d => d.pending), {}, id, cid);
    return id;
  };
  const feed = async (p, g) => { await p.evaluate(g => { if (S.hub || S.trip !== g || S.tab !== 'feed') openGroup(g, { tab: 'feed' }); }, g); await p.waitForFunction(g => S.trip === g && S.tab === 'feed' && FB.loaded.has(g) && !!document.querySelector('#fab:not([hidden])'), {}, g); };
  const TA = '.ov.open textarea[name="text"]', cmp = async p => { await tap(p, '#fab'); await sheetReady(p, TA); };
  const add = async (p, t) => { await p.$eval(TA, e => { e.focus(); e.setSelectionRange(e.value.length, e.value.length); }); await p.keyboard.type(t); };
  /** 글쓰기 창의 지금 모습 */
  const win = p => p.evaluate(() => {
    const o = [...document.querySelectorAll('.ov.open')].find(x => x.querySelector('textarea[name="text"]')); if (!o) return null;
    const b = o.querySelector('[data-key="cmp-wide"]'), ta = o.querySelector('textarea[name="text"]'), ok = o.querySelector('[data-ok]'), al = o.querySelector('[data-key="cmp-wide"][role=alert], [data-key="cmp-wide"] [role=alert]'), hint = b && b.querySelector('#cmpWide');
    return { on: b ? [...b.querySelectorAll('[data-width]')].map(x => x.textContent + (x.getAttribute('aria-pressed') === 'true' ? '*' : '')).join() : null, say: hint ? hint.innerHTML.replace('<br>', ' / ') : '', al: al ? al.textContent : '', note: b && b.matches('.cmp-note') ? b.textContent : '', ok: ok.textContent + (ok.disabled ? '(꺼짐)' : ''), text: ta.value, focus: document.activeElement === ta, pics: o.querySelectorAll('.cmp-ph img').length, at: [...o.querySelector('.sheet-b').children].map(e => e.dataset.key || e.className || e.tagName).join() };
  });
  const width = async (p, w) => { await tap(p, `.ov.open [data-width="${w}"]`); await sleep(120); };
  const rows = async g => (await restList(`groups/${g}/rows`)).map(d => ({ id: d.name.split('/').pop(), raw: d.fields, ...fields(d) })), row = async (g, t) => (await rows(g)).find(r => r.본문 === t);
  const marks = async c => (await restList(`circles/${c || cid}/posts`)).map(d => ({ id: d.name.split('/').pop(), raw: d.fields, ...fields(d) })), mark = async (g, id, c) => (await marks(c)).find(m => m.id === `${g}_${id}`);
  const pics = async g => (await restList(`groups/${g}/photos`)).length, wideOf = r => `${r.폭 === undefined ? '-' : r.폭 === cid ? 'cid' : r.폭 || "''"}|${r.폭번 === undefined ? '-' : r.폭번}`;
  /** 글쓰기 버튼부터 눌러서 올림 → 서버의 글 */
  const post = async (p, g, t, { wide = false, files = [] } = {}) => {
    await feed(p, g); await cmp(p); await p.type(TA, t); if (wide) await width(p, 'circle');
    if (files.length) { await (await p.$('.ov.open .cmp-photos input[type=file]')).uploadFile(...files); await p.waitForFunction(n => document.querySelectorAll('.ov.open .cmp-ph img').length === n && !document.querySelector('.ov.open .cmp-ph .spin'), {}, files.length); }
    await tap(p, '.ov.open [data-ok]'); const r = await until(() => row(g, t), `글 ${t}`); await p.waitForFunction(id => S.pending === 0 && S.data.피드.some(r => r.id === id) && !UP.size && !overlays.length, {}, r.id); return r;
  };
  const card = id => `#post-${id}`, tag = (p, id) => p.$eval(card(id), e => { const k = e.querySelector('.who small + .kb'); return k ? k.textContent : ''; }), shown = (p, id, on) => p.waitForFunction((s, on) => { const e = document.querySelector(s); return e && !!e.querySelector('.who small + .kb') === on; }, {}, card(id), on);
  const menu = async (p, id) => { await p.focus(`${card(id)} [data-action="post-menu"]`); await tap(p, `${card(id)} [data-action="post-menu"]`); await sheetReady(p, '.ov.open .set-row'); return p.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(), n = o.querySelector('.mem-note'); return [...o.querySelectorAll('.set-row .t')].map(e => e.textContent).join() + (n ? `|${n.textContent}` : ''); }); };
  const act = async (p, a) => { await tap(p, `.ov.open [data-act="${a}"]`); await sleep(450); };
  /** 초점이 있는 글 | 버튼 */
  const on = p => p.evaluate(() => { const a = document.activeElement, c = a.closest('.post'); return c ? `${c.id.slice(5)}|${a.dataset.action || ''}` : a.tagName; });
  const LEFT = '그룹에 들어 있지 않아서 글을 고칠 수 없어요. 모임만으로 바꾸면 고칠 수 있어요.', LOST = '이제 그룹 전체로는 올릴 수 없어요.', FAIL = '그룹 전체로는 올릴 수 없어요.', DEL = '글 삭제', NAR = '모임만으로 바꾸기';
  /** 실패 카드: 까닭 | 버튼 */
  const fail = async (p, t) => { await p.waitForFunction(t => { const e = document.querySelector('#view .post.up.err'); return e && e.textContent.includes(t); }, {}, t); return p.$eval('#view .post.up.err', e => [e.querySelector('.who small').textContent, e.querySelector('.up-t').textContent, [...e.querySelectorAll('.up-btns button')].map(b => b.textContent.trim()).join(), e.querySelectorAll('.up-strip img').length, (e.querySelector('.post-text') || { textContent: '' }).textContent].join('|')); };
  /** 쓰기와 서버 읽기를 적어 둠: 컬렉션 이름만 (id 는 뺌) */
  const spy = p => p.evaluate(() => {
    window.__w = []; window.__r = []; if (window.__F0) return; const real = window.__F0 = FB.F, col = r => (r.path || '?').split('/').filter((_, i) => i % 2 === 0).join('/'), keys = d => Object.keys(d).sort().join('.'), up = a => (a.length === 1 ? keys(a[0]) : `${a.length / 2}칸`);
    const one = k => (r, ...a) => { window.__w.push(`${k} ${col(r)}`); return real[k](r, ...a); }, read = k => (r, ...a) => { window.__r.push(`${k} ${col(r)}`); return real[k](r, ...a); };
    FB.F = { ...real, updateDoc: one('updateDoc'), setDoc: one('setDoc'), deleteDoc: one('deleteDoc'), runTransaction: (...a) => { window.__w.push('tx'); return real.runTransaction(...a); }, ...Object.fromEntries(['getDoc', 'getDocs', 'getDocFromServer', 'getDocsFromServer', 'getCountFromServer'].map(k => [k, read(k)])),
      writeBatch: db => { const b = real.writeBatch(db), ops = [], x = { set: (r, d, o) => { ops.push(`set ${col(r)} ${keys(d)}`); b.set(r, d, o || {}); return x; }, update: (r, ...a) => { ops.push(`update ${col(r)} ${up(a)}`); b.update(r, ...a); return x; }, delete: r => { ops.push(`delete ${col(r)}`); b.delete(r); return x; }, commit: () => { window.__w.push(ops.join(' + ')); return b.commit(); } }; return x; } };
  });
  const spied = p => p.evaluate(() => { const v = { w: window.__w, r: window.__r }; window.__w = []; window.__r = []; return v; });
  /** 앞에서 올린 글의 ‘본 것’ 적기(1.5초 모았다가 한 번 쓰는 users 문서)가 다음 재기에 끼지 않게 기다림 */
  const calm = p => p.waitForFunction(() => !Object.keys(seenQueue).length);
  const KEYS = 'tab.uid.본문.사진정보.수정시각.수정자.작성시각.작성자.좋아요.토픽', ONLY = `set groups/rows ${KEYS}`, PLAIN = 'cmp-who,field cmp-text,field,cmp-photos,cmp-note';

  /* ══════════ 그룹 없는 모임 · 모임만 글: 창도 쓰기도 예전 그대로 ══════════ */
  const free = await moim(S, '혼자 산책', [somin, wooju], { more: { 토픽: '맛집, 풍경' } }), hike = await mk('3월 산행'); await S.evaluate(() => ACT_LAST.clear());
  await feed(S, free); await cmp(S); let w = await win(S); check(w.on === null && w.ok === '올리기' && w.at === PLAIN && !(await S.$('.ov.open [data-width], .ov.open [data-help]')), '그룹 없는 모임의 새 글 창: 보는 사람 칸이 없고 예전의 다섯 덩어리 그대로', w); await closeSheets(S);
  await spy(S); const f1 = await post(S, free, '그룹 없는 글'), q1 = await spied(S);
  check(Object.keys(f1.raw).sort().join('.') === KEYS && same(q1, { w: [`${ONLY} + update groups 1칸 + set users seen`], r: [] }), '그룹 없는 모임의 글: 칸도 묶음도 예전 그대로, 서버를 따로 읽지 않음 (빈 폭 칸도 없음)', [Object.keys(f1.raw).sort().join('.'), q1]);
  await feed(S, hike); await cmp(S); w = await win(S); check(w.on === '모임만*,그룹 전체' && !w.say && w.ok === '올리기' && w.at === PLAIN.replace('text,', 'text,cmp-wide,'), '그룹에 든 모임: 글 칸과 토픽 사이에 보는 사람, 처음은 모임만', w); await closeSheets(S);
  await S.evaluate(() => ACT_LAST.clear()); await calm(S); await spied(S); await clearT(S); const m1 = await post(S, hike, '모임만 글'), q2 = await spied(S); check(Object.keys(m1.raw).sort().join('.') === KEYS && same(q2, q1) && !(await marks()).length && !(await tag(S, m1.id)), '그룹에 든 모임의 모임만 글: 쓰기 · 읽기 · 칸이 그룹 없는 모임과 같고 표지도 표시도 없음', q2); check((await toasts(S)).join() === '피드에 올렸어요.', '모임만 글의 알림은 그대로', await toasts(S));
  await S.evaluate(id => { likeNames; FB.F = window.__F0; delete window.__F0; }, m1.id);
  if (process.env.POST_BEFORE) { // 고치기 전의 화면과 나란히 (같은 계정 · 같은 글)
    const old = readFileSync(process.env.POST_BEFORE, 'utf8'), root = new URL(BASE).origin, web = createServer(async (q, r) => { const path = new URL(q.url, root).pathname; if (path === '/') { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return r.end(old); } const got = await fetch(root + path); r.writeHead(got.status, { 'Content-Type': got.headers.get('content-type') || 'text/plain' }); r.end(Buffer.from(await got.arrayBuffer())); });
    await new Promise(ok => web.listen(0, '127.0.0.1', ok)); const OLD = `http://127.0.0.1:${web.address().port}/`, ctxO = await browser.createBrowserContext(), O = await open(ctxO, `${OLD}?emu&as=somin`, 'O'); await signedIn(O); await O.waitForFunction(() => CR.loaded && FB.nick); check(await O.evaluate(() => typeof wideNow === 'undefined'), '견줄 화면은 고치기 전의 것');
    const views = async (p, g, id) => { await feed(p, g); await clearT(p); await p.evaluate(() => placeToasts()); await sleep(300); const out = [await p.$eval(card(id), e => e.outerHTML)]; await p.evaluate(() => openCompose()); await sheetReady(p, TA); out.push(await p.$eval('.ov.open .sheet', e => e.outerHTML.replace(/ style=""/g, ''))); await closeSheets(p); await menu(p, id); out.push(await p.$eval('.ov.open .sheet', e => e.outerHTML.replace(/ style=""/g, ''))); await tap(p, '.ov.open [data-act="edit"]'); await sheetReady(p, TA); out.push(await p.$eval('.ov.open .sheet', e => e.outerHTML.replace(/ style=""/g, ''))); await closeSheets(p); return out; };
    const a = await views(S, free, f1.id), b = await views(O, free, f1.id), c = await views(S, hike, m1.id), d = await views(O, hike, m1.id), gap = (x, y) => { let i = 0; while (i < x.length && x[i] === y[i]) i++; return x === y ? '' : `${i}: ${x.slice(i - 30, i + 50)} ≠ ${y.slice(i - 30, i + 50)}`; }, cut = s => s.replace(/<div class="field" role="group" aria-label="보는 사람"[\s\S]*?role="status"><\/p><\/div>/, '');
    check(same(a, b) && a.every(x => x.length > 200), '그룹 없는 모임: 글 카드 · 새 글 창 · 글 메뉴 · 글 수정 창의 HTML 이 고치기 전과 한 글자도 같음', a.map((x, i) => gap(x, b[i]))); check(same([c[0], cut(c[1]), c[2], c[3]], d) && c[1] !== d[1], '그룹에 든 모임의 모임만 글도 같고, 새 글 창은 보는 사람 칸 하나만 더 있음', [c[0], cut(c[1]), c[2], c[3]].map((x, i) => gap(x, d[i])));
    await O.evaluate(() => ACT_LAST.clear()); await spy(O); const o1 = await post(O, free, '고치기 전의 글'), q3 = await spied(O); check(same(q3, q1) && same(Object.keys(o1.raw).sort(), Object.keys(f1.raw).sort()), '글 하나를 올릴 때의 쓰기 · 읽기 · 칸이 고치기 전과 같음', [q3, q1]); await ctxO.close();
    const ctxD = await browser.createBrowserContext(), P = await open(ctxD, `${OLD}?demo`, 'P0'), P1 = await open(ctxD, `${BASE}?demo`, 'P1'); const demo = []; for (const p of [P, P1]) { await p.bringToFront(); await p.waitForFunction(() => MODE === 'demo' && S.data.여행.length); await p.evaluate(() => { saveLS('me', '민아'); openGroup(S.data.여행[0].여행, { tab: 'feed' }); }); await sleep(700); await p.evaluate(() => { openCompose(); }); await sheetReady(p, TA); demo.push(await p.$eval('.ov.open .sheet', e => e.outerHTML)); } check(demo[0] === demo[1], '데모의 새 글 창도 한 글자도 같음', demo.map(x => x.length)); await ctxD.close(); web.closeAllConnections(); web.close();
  }

  /* ══════════ 보는 사람 고르기 ══════════ */
  await feed(S, hike); await cmp(S); await S.type(TA, '적던 글'); await width(S, 'circle'); w = await win(S);
  const SAY = n => `주말 산악회 그룹 멤버 ${n}명이 글과 사진, 좋아요 누른 사람을 볼 수 있어요. 댓글은 모임 멤버만 봐요.`, HID = ' / 모임 이름은 보이지 않고 비공개 모임이라고 나와요.';
  check(w.on === '모임만,그룹 전체*' && w.say === SAY(3) + HID && w.ok === '그룹에 올리기', '그룹 전체를 고르면 누가 보는지와 버튼 ‘그룹에 올리기’, 비공개 모임이면 한 줄 더', w);
  const help = await helpText(S, '.ov.open [data-help="post-wide"]'); check(['모임만은 이 모임의 멤버만 봐요.', '나중에 그룹에 들어온 사람도 봐요. 토픽도 함께 전해져요.', '좋아요와 댓글은 남길 수 없어요.', '모임만으로 올린 글을 그룹 전체로 바꿀 수는 없어요.', '이미 본 사람의 기기에 남은 것은 지우지 못해요.'].every(x => help.includes(x)) && clean(help), '보는 사람의 도움말 다섯 줄', help);
  await noSideScroll(S, '새 글 창(그룹 전체)'); await shots(S, 'wide-compose'); await shotsAt(S, 'wide-compose', 360, 640); await S.focus(TA);
  await patch(base, { memberUids: [...all, 'wd-4'] }); await S.waitForFunction(() => document.querySelector('#cmpWide').textContent.includes('4명')); await patch(`groups/${hike}`, { circleOpen: 'card' }); await S.waitForFunction(() => !document.querySelector('#cmpWide br')); w = await win(S); check(w.say === SAY(4) && w.text === '적던 글' && w.focus, '그룹 사람 수와 공개 범위가 바뀌면 그 글만 바뀜, 글자와 초점은 그대로', w); await patch(base, { memberUids: all }); await patch(`groups/${hike}`, { circleOpen: '' });
  await width(S, 'meet'); w = await win(S); check(w.on === '모임만*,그룹 전체' && !w.say && w.ok === '올리기', '모임만으로 되돌리면 글과 버튼도', w); await width(S, 'circle');
  await (await S.$('.ov.open .cmp-photos input[type=file]')).uploadFile(PICS[0]); await S.waitForFunction(() => document.querySelectorAll('.ov.open .cmp-ph img').length === 1 && !document.querySelector('.ov.open .cmp-ph .spin'));
  await S.goBack(); await S.waitForFunction(() => !overlays.length); await sleep(350); await cmp(S); await S.waitForFunction(() => document.querySelectorAll('.ov.open .cmp-ph img').length === 1); w = await win(S); check(w.text === '적던 글' && w.on === '모임만*,그룹 전체' && w.ok === '올리기', '뒤로 닫은 원고를 다시 열면 글과 사진은 그대로, 폭은 모임만', w); await tap(S, '.ov.open .sheet-f [data-close]'); await S.waitForFunction(() => !overlays.length);
  const lone = await S.evaluate(() => [widePickHTML({ circle: 'x' }, '', false), widePickHTML(null, '', false)].join()), soloC = await S.evaluate(() => createCircle('나만의 그룹')); await S.waitForFunction(c => !!circleById(c), {}, soloC); check(lone === ',', '모르는 그룹이면 칸이 없음');
  const soloG = await moim(S, '혼자 여행', null, { kind: 'trip' }); await patch(`groups/${soloG}`, { circle: soloC, circleNo: 2, circleName: '나만의 그룹', circleOpen: 'card' }); await S.waitForFunction(g => !!groupById(g).circle, {}, soloG); await feed(S, soloG); await cmp(S); await width(S, 'circle'); w = await win(S);
  check(w.say === '지금은 나만의 그룹에 나만 있어요. 나중에 들어온 사람도 글과 사진, 좋아요 누른 사람을 볼 수 있어요. 댓글은 모임 멤버만 봐요.' && (await helpText(S, '.ov.open [data-help="post-wide"]')).includes('이 여행의 멤버만 봐요. 그룹장도 이 여행에 들지 않았으면'), '그룹에 나 혼자일 때의 글, 여행이면 도움말도 여행', w); await closeSheets(S);

  /* ══════════ 그룹 전체로 올리기: 글과 표지가 한 묶음 ══════════ */
  await feed(S, hike); await S.evaluate(() => ACT_LAST.clear()); await clearT(S); await calm(S); await spy(S); const p1 = await post(S, hike, '산 위에서', { wide: true, files: PICS }), k1 = await mark(hike, p1.id), q4 = await spied(S);
  check(wideOf(p1) === 'cid|1' && p1.raw.폭번.integerValue === '1' && Object.keys(p1.raw).length === Object.keys(m1.raw).length + 2, '올린 글: 그룹 id 와 번호(정수) 두 칸만 더', p1); check(!!k1 && same(Object.keys(k1.raw).sort(), ['at', 'gid', 'post', 'uid']) && k1.gid === hike && k1.post === p1.id && k1.uid === somin && !!k1.raw.at.timestampValue, '표지 네 칸', k1);
  check(q4.w.length === 3 && q4.w[2] === `set groups/rows ${KEYS}.폭.폭번 + set circles/posts at.gid.post.uid + update groups 1칸 + set users seen` && q4.r.filter(x => x === 'getDocFromServer groups').length === 2, '글과 표지, 새 소식이 한 묶음(넷)이고 서버의 모임은 사진 전과 글 직전에 한 번씩', q4);
  check((await tag(S, p1.id)) === '그룹 전체' && !(await tag(S, m1.id)) && (await S.$eval(`${card(p1.id)} .ab.like`, e => e.getAttribute('aria-label'))) === '좋아요, 그룹 전체가 보는 글' && (await S.$eval(`${card(m1.id)} .ab.like`, e => e.getAttribute('aria-label'))) === '좋아요', '모임 피드: 때 옆에 ‘그룹 전체’, 하트를 읽어 주는 글에도. 모임만 글에는 없음'); check((await toasts(S)).join() === '그룹 전체에 올렸어요.', '알림은 하나, 서버의 답 뒤에', await toasts(S));
  await S.evaluate(() => { FB.F = window.__F0; delete window.__F0; }); check((await pics(hike)) === 2, '사진 문서 둘'); await noSideScroll(S, '그룹 전체 글이 있는 피드', false); await S.$eval(card(p1.id), e => e.scrollIntoView()); await shots(S, 'wide-post'); await shotsAt(S, 'wide-post', 360, 640);
  await feed(W, hike); await shown(W, p1.id, true); check(!(await W.$(`${card(p1.id)} [data-action="post-menu"]`)), '남의 글: 보통 멤버에게는 점 세 개가 없음');
  await patch(`groups/${hike}`, { circleOpen: 'card' }); await S.waitForFunction(g => groupById(g).circleOpen === 'card', {}, hike); await patch(`groups/${hike}`, { circleOpen: '' });

  /* ══════════ 창을 연 채 모임이 빠지거나 내가 그룹에서 빠짐 ══════════ */
  const away = await mk('빠질 모임'); await feed(S, away); await cmp(S); await S.type(TA, '모임만으로 적던 글'); await patch(`groups/${away}`, { circle: '', circleName: '' }); await S.waitForFunction(() => !document.querySelector('.ov.open [data-key="cmp-wide"]')); w = await win(S);
  check(w.on === null && w.ok === '올리기' && w.text === '모임만으로 적던 글' && w.focus && w.at === PLAIN, '모임만이던 창: 보는 사람 칸만 사라지고 글자와 초점은 그대로', w); await patch(`groups/${away}`, { circle: cid, circleNo: 2, circleName: '주말 산악회' }); await S.waitForSelector('.ov.open [data-width]'); w = await win(S); check(w.on === '모임만*,그룹 전체' && w.focus && w.text === '모임만으로 적던 글', '다시 들면 다시 생김', w);
  await width(S, 'circle'); await S.focus(TA); await patch(`groups/${away}`, { circle: '', circleName: '' }); await S.waitForSelector('.ov.open [data-key="cmp-wide"] [role=alert]'); w = await win(S); check(w.on === '' && w.al === LOST && w.ok === '모임에만 올리기' && w.text === '모임만으로 적던 글' && w.focus, '그룹 전체를 골라 둔 창: 까닭 한 줄과 버튼 ‘모임에만 올리기’, 글자와 초점은 그대로', w); await noSideScroll(S, '새 글 창(못 올림)'); await shots(S, 'wide-compose-lost');
  await patch(`groups/${away}`, { circle: cid, circleNo: 3, circleName: '주말 산악회' }); await S.waitForFunction(g => !!groupById(g).circle, {}, away); await sleep(300); w = await win(S); check(w.al === LOST && w.ok === '모임에만 올리기', '돌아와도 누르려던 버튼이 저절로 다시 넓어지지 않음', w); await tap(S, '.ov.open [data-ok]'); const lost1 = await until(() => row(away, '모임만으로 적던 글'), '모임에만'); check(wideOf(lost1) === '-|-' && !(await mark(away, lost1.id)), '누르면 모임만 글로', lost1);
  await patch(`groups/${away}`, { circle: cid, circleNo: 3, circleName: '주말 산악회' }); await feed(W, away); await cmp(W); await W.type(TA, '우주의 글'); await width(W, 'circle'); await W.focus(TA); await patch(base, { memberUids: [gaeul, somin] }); await W.waitForSelector('.ov.open [data-key="cmp-wide"] [role=alert]'); w = await win(W); check(w.al === LOST && w.ok === '모임에만 올리기' && w.text === '우주의 글' && w.focus, '내가 그룹에서 빠져도 같음', w); await closeSheets(W); await W.evaluate(() => DRAFTS.clear());
  await cmp(W); w = await win(W); check(w.on === null && w.at === PLAIN, '그룹에 없는 모임 멤버의 새 글 창에는 보는 사람 칸이 없음', w); await closeSheets(W); await patch(base, { memberUids: all }); await W.waitForFunction(c => !!circleById(c), {}, cid);
  // 다른 그룹으로 옮겨진 모임: 고른 그룹이 아니면 조용히 새 그룹으로 올리지 않음
  await feed(S, away); await cmp(S); await width(S, 'circle'); await patch(`groups/${away}`, { circle: soloC, circleNo: 4, circleName: '나만의 그룹' }); await S.waitForSelector('.ov.open [data-key="cmp-wide"] [role=alert]'); check((await win(S)).ok === '모임에만 올리기', '다른 그룹으로 옮겨진 모임: 새 그룹으로 조용히 바꾸지 않음'); await closeSheets(S); await patch(`groups/${away}`, { circle: '', circleName: '' });

  /* ══════════ 폭 때문에 못 올림: 글과 사진은 그대로 ══════════ */
  const g7 = await mk('사진 모임'); await feed(S, g7); await clearT(S);
  await S.evaluate(() => { const real = putPhoto; window.__put = 0; const wait = new Promise(r => { window.__go = r; }); putPhoto = async (u, p) => { if (++window.__put === 2) { putPhoto = real; await wait; } return real(u, p); }; });
  await cmp(S); await S.type(TA, '정상에서'); await width(S, 'circle'); await (await S.$('.ov.open .cmp-photos input[type=file]')).uploadFile(...PICS); await S.waitForFunction(() => document.querySelectorAll('.ov.open .cmp-ph img').length === 2 && !document.querySelector('.ov.open .cmp-ph .spin')); await tap(S, '.ov.open [data-ok]');
  await S.waitForSelector('#view .post.up'); await S.waitForFunction(() => window.__put === 2); check((await S.$eval('#view .post.up .who', e => e.textContent)) === 'Somin올리는 중 그룹 전체', '올리는 중 카드에도 ‘그룹 전체’'); await shots(S, 'wide-up'); await patch(`groups/${g7}`, { circle: '', circleName: '' }); await S.evaluate(() => window.__go());
  let c = await fail(S, FAIL); check(c === `올리기 실패|${FAIL} 글과 사진은 그대로 있어요.|취소,모임에만 올리기|2|정상에서`, '사진을 보내는 사이 모임이 빠짐: 글과 사진이 든 실패 카드에 취소와 ‘모임에만 올리기’', c); await sleep(700); check(!(await row(g7, '정상에서')) && (await pics(g7)) === 2 && !(await toasts(S)).length, '저절로 올라가지 않고, 그 피드를 보고 있으면 알림도 없음', await toasts(S)); await noSideScroll(S, '실패 카드'); await shots(S, 'wide-fail'); await shotsAt(S, 'wide-fail', 360, 640);
  await clearT(S); await tap(S, '#view [data-action="up-meet"]'); const r7 = await until(() => row(g7, '정상에서'), '모임에만 올린 글'); await hasToast(S, '피드에 올렸어요.'); check(wideOf(r7) === '-|-' && (await pics(g7)) === 2 && (await doc(`groups/${g7}`)).photoCount === 2 && !(await S.$('#view .post.up')), '‘모임에만 올리기’: 모임만 글로 올라가고 사진 문서가 늘지 않음', r7);
  // 다른 화면에 가 있을 때
  await patch(`groups/${g7}`, { circle: cid, circleNo: 2, circleName: '주말 산악회' }); await S.waitForFunction(g => !!groupById(g).circle, {}, g7); await S.evaluate(() => { const real = wideNo; wideNo = async u => { wideNo = real; await new Promise(r => { window.__go = r; }); return real(u); }; }); await cmp(S); await S.type(TA, '글만'); await width(S, 'circle'); await tap(S, '.ov.open [data-ok]'); await S.waitForSelector('#view .post.up'); await S.waitForFunction(() => !overlays.length && !backDone); await toHub(S); await clearT(S); await patch(`groups/${g7}`, { circle: '', circleName: '' }); await S.waitForFunction(g => !groupById(g).circle, {}, g7); await S.evaluate(() => window.__go());
  await hasToast(S, FAIL); check((await toasts(S)).join() === `${FAIL}보기`, '다른 화면에 있으면 알림 하나와 ‘보기’', await toasts(S)); await S.screenshot({ path: h.join(h.SHOTS, 'wide-refused-toast-light.png') }); await S.evaluate(() => document.querySelector('#toasts .toast button').click()); c = await fail(S, FAIL); check(c === `올리기 실패|${FAIL} 글은 그대로 있어요.|취소,모임에만 올리기|0|글만`, '‘보기’: 그 피드의 카드로, 사진이 없으면 글만', c); await clearT(S); await tap(S, '#view [data-action="up-cancel"]'); await hasToast(S, '올리기를 취소했어요.'); check(!(await S.$('#view .post.up')) && !(await row(g7, '글만')), '취소');
  // 그 모임 안에 있어도 카드가 안 보이면(앨범 · 다른 토픽 · 다른 탭) 알림이 나오고, ‘보기’는 카드가 있는 자리로
  const unseen = async (what, t, hide, after = async () => true) => {
    await patch(`groups/${g7}`, { circle: cid, circleNo: 2, circleName: '주말 산악회' }); await S.waitForFunction(g => !!groupById(g).circle, {}, g7); await S.evaluate(() => { const real = wideNo; wideNo = async u => { wideNo = real; await new Promise(r => { window.__go = r; }); return real(u); }; });
    await cmp(S); await S.type(TA, t); await width(S, 'circle'); await tap(S, '.ov.open [data-ok]'); await S.waitForSelector('#view .post.up'); await S.waitForFunction(() => !overlays.length && !backDone); await hide(); await S.waitForFunction(() => !document.querySelector('#view .post.up')); await clearT(S); await patch(`groups/${g7}`, { circle: '', circleName: '' }); await S.waitForFunction(g => !groupById(g).circle, {}, g7); await S.evaluate(() => window.__go());
    const said = await S.waitForFunction(t => document.querySelector('#toasts').textContent.includes(t), { timeout: 5000 }, FAIL).then(() => true, () => false), list = await toasts(S); if (said) { await S.evaluate(() => document.querySelector('#toasts .toast button').click()); await S.waitForSelector('#view .post.up.err', { timeout: 5000 }).catch(() => {}); await sleep(500); }
    const see = await S.evaluate(t => { const e = document.querySelector('#view .post.up.err'), r = e && e.getBoundingClientRect(); return { card: !!e && e.textContent.includes(t), inView: !!r && r.top >= 0 && r.top < innerHeight - 80, trip: S.trip, tab: S.tab, circle: S.circle || '' }; }, t), ok = await after();
    check(said && list.join() === `${FAIL}보기` && see.card && see.inView && see.trip === g7 && see.tab === 'feed' && ok, `${what}: 알림 하나, ‘보기’를 누르면 실패 카드가 보임`, [list, see, ok]);
    if (!see.card) await S.evaluate(g => { FEED_MODE = 'posts'; saveLS('feedTopics', {}); openGroup(g, { tab: 'feed' }); }, g7); await clearT(S); await tap(S, '#view [data-action="up-cancel"]'); await hasToast(S, '올리기를 취소했어요.'); await clearT(S);
  };
  await feed(S, g7); await unseen('앨범을 보는 동안', '앨범 뒤의 글', () => tap(S, '#view [data-action="feed-mode"][data-m="album"]'));
  await patch(`groups/${g7}/rows/${r7.id}`, { 토픽: '맛집' }); await S.waitForSelector('#view [data-action="topic"][data-topic="맛집"]'); await unseen('다른 토픽을 고른 동안', '토픽 없는 글', () => tap(S, '#view [data-action="topic"][data-topic="맛집"]')); await patch(`groups/${g7}/rows/${r7.id}`, { 토픽: '' }); await S.waitForFunction(() => !document.querySelector('#view [data-action="topic"][data-topic="맛집"]'));
  await patch(`groups/${g7}`, { circle: cid, circleNo: 2, circleName: '주말 산악회' }); await S.waitForFunction(g => !!groupById(g).circle, {}, g7); await toHub(S); await S.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(S, cid, 'meets'); await S.evaluate((g, c) => openGroup(g, { tab: 'feed', circle: c }), g7, cid); await S.waitForFunction(() => S.tab === 'feed' && !!document.querySelector('#fab:not([hidden])'));
  await unseen('그룹에서 연 모임의 다른 탭', '홈으로 간 사이의 글', () => S.evaluate(() => setTab('home')), () => S.evaluate(c => S.circle === c, cid)); await tap(S, '#back'); await inCircle(S, cid, 'meets'); await toHub(S); await feed(S, g7);
  // 다시 본 다음에 빠짐: 규칙이 거절
  const stale = p => p.evaluate(() => { const real = wideNo; wideNo = async u => { wideNo = real; return groupById(u.trip).circleNo || 1; }; });
  await patch(`groups/${g7}`, { circle: cid, circleNo: 3, circleName: '주말 산악회' }); await S.waitForFunction(g => !!groupById(g).circle, {}, g7);
  await quietDenied(async () => {
    await S.evaluate(() => { const real = wideNo; let n = 0; wideNo = async () => { if (++n === 2) wideNo = real; return 2; }; }); await clearT(S); await cmp(S); await S.type(TA, '늦은 글'); await width(S, 'circle'); await (await S.$('.ov.open .cmp-photos input[type=file]')).uploadFile(PICS[0]); await S.waitForFunction(() => document.querySelectorAll('.ov.open .cmp-ph img').length === 1 && !document.querySelector('.ov.open .cmp-ph .spin')); await tap(S, '.ov.open [data-ok]');
    c = await fail(S, FAIL); check(c.includes('취소,모임에만 올리기|1|늦은 글') && !(await toasts(S)).length && (await pics(g7)) === 3 && !(await S.evaluate(() => S.data.피드.some(r => r.본문 === '늦은 글'))) && !(await marks()).some(m => m.gid === g7), '다시 본 다음에 번호가 바뀌어 서버가 거절: 같은 실패 카드, 사진은 남아 있고 ‘되돌렸어요’ 알림이 겹치지 않음', [c, await toasts(S)]);
  });
  await tap(S, '#view [data-action="up-cancel"]'); await until(async () => (await pics(g7)) === 2, '사진 정리'); check((await doc(`groups/${g7}`)).photoCount === 2, '취소하면 올려 둔 사진 문서와 장수가 돌아감');
  // 이미 올라간 글을 되보냄: 거절되지만 올린 것으로
  await S.evaluate(() => { const real = runUpload; runUpload = u => { runUpload = real; window.__u = u; return real(u); }; }); const twice = await post(S, g7, '두 번 보낸 글', { wide: true, files: [PICS[1]] }); check(wideOf(twice) === 'cid|3', '지금의 번호로 올라감', twice);
  await quietDenied(async () => { await clearT(S); await S.evaluate(() => { runUpload(window.__u); }); await hasToast(S, '그룹 전체에 올렸어요.'); await S.waitForFunction(id => !UP.size && S.data.피드.some(r => r.id === id) && S.pending === 0, {}, twice.id); }); await sleep(500); check((await pics(g7)) === 3 && !!(await row(g7, '두 번 보낸 글')) && !!(await mark(g7, twice.id)) && (await toasts(S)).join() === '그룹 전체에 올렸어요.', '답만 잃은 글을 되보내 거절되면 올린 것으로 치고 사진을 지우지 않음', await toasts(S));
  // 거절됐는데 글이 있는지 확인도 못 함
  const deaf = on => S.evaluate(on => { if (on) { const real = window.__F1 = FB.F; FB.F = { ...real, getDocFromServer: r => (r.path.includes('/rows/') ? Promise.reject(Object.assign(new Error('일부러'), { code: 'unavailable' })) : real.getDocFromServer(r)) }; } else FB.F = window.__F1; }, on);
  await quietDenied(async () => { await clearT(S); await deaf(true); await S.evaluate(() => { runUpload(window.__u); }); c = await fail(S, '인터넷 연결'); }); check(c.startsWith('올리기 실패|올리지 못했어요. 인터넷 연결을 확인해 주세요.|취소,다시 시도|1|') && (await pics(g7)) === 3, '확인하지 못하면 지우지 않고 ‘다시 시도’', c); await clearT(S); await shots(S, 'wide-check'); await tap(S, '#view [data-action="up-cancel"]'); await hasToast(S, '인터넷에 연결된 뒤에 할 수 있어요.'); check(!!(await S.$('#view .post.up.err')) && (await pics(g7)) === 3, '또 못 읽으면 카드가 그대로');
  await deaf(false); await clearT(S); await tap(S, '#view [data-action="up-cancel"]'); await hasToast(S, '그룹 전체에 올렸어요.'); await sleep(500); check(!(await S.$('#view .post.up')) && (await pics(g7)) === 3 && !!(await row(g7, '두 번 보낸 글')), '취소를 눌러도 이미 올라간 글과 사진은 지우지 않음');
  // 모임에서 내보내져 거절: ‘모임에만 올리기’가 없음
  await feed(W, g7); await quietDenied(async () => {
    await W.evaluate(() => { const real = wideNo; wideNo = async u => { const n = await real(u); await new Promise(r => { window.__go = r; }); wideNo = real; return n; }; const old = upStop; upStop = (u, why, error, q) => { window.__stop = [why, error]; upStop = old; return old(u, why, error, q); }; }); await cmp(W); await W.type(TA, '쫓겨난 글'); await width(W, 'circle'); await tap(W, '.ov.open [data-ok]'); await W.waitForFunction(() => !!window.__go); await W.evaluate(() => { FB.quiet.add(S.trip); }); await patch(`groups/${g7}`, { viewers: [wooju] }); await W.evaluate(() => window.__go()); await W.waitForFunction(() => !!window.__stop, { timeout: 20000 });
  }); const st = await W.evaluate(() => window.__stop); check(st[0] === '' && !!st[1] && !(await W.$('#view [data-action="up-meet"]')) && !(await row(g7, '쫓겨난 글')), '보기 전용이 되어 거절되면 ‘모임에만 올리기’를 내지 않음', st); await patch(`groups/${g7}`, { viewers: [] }); await W.evaluate(() => { UP.clear(); render(); }); await W.waitForFunction(g => !isViewer(groupById(g)), {}, g7);
  await feed(W, g7); await quietDenied(async () => {
    await W.evaluate(() => { window.__go = null; window.__stop = null; const real = wideNo; wideNo = async u => { const n = await real(u); await new Promise(r => { window.__go = r; }); wideNo = real; return n; }; const old = upStop; upStop = (u, why, error, q) => { window.__stop = [why, error]; upStop = old; return old(u, why, error, q); }; }); await cmp(W); await W.type(TA, '내보내진 글'); await width(W, 'circle'); await tap(W, '.ov.open [data-ok]'); await W.waitForFunction(() => !!window.__go); await patch(`groups/${g7}`, { memberUids: [somin] }); await W.waitForFunction(g => !groupById(g), {}, g7); await W.evaluate(() => window.__go()); await sleep(2500);
  }); const st2 = await W.evaluate(() => ({ stop: window.__stop, up: UP.size, err: [...document.querySelectorAll('#toasts > *')].map(t => t.textContent).join() })); check((!st2.stop || st2.stop[0] === '') && !(await W.$('[data-action="up-meet"]')) && !(await row(g7, '내보내진 글')) && !(await marks()).some(m => m.uid === wooju && m.gid === g7), '모임에서 내보내져도 ‘모임에만 올리기’가 없고 서버에 아무것도 안 남음', st2); await patch(`groups/${g7}`, { memberUids: [somin, wooju] }); await W.waitForFunction(g => !!groupById(g), {}, g7); await W.evaluate(() => { UP.clear(); });
  // 오프라인
  await feed(S, g7); await clearT(S); await cmp(S); await S.type(TA, '산속의 글'); await width(S, 'circle'); S.offline = true; await S.setOfflineMode(true); await S.waitForFunction(() => !navigator.onLine); await tap(S, '.ov.open [data-ok]'); c = await fail(S, '인터넷 연결'); check(c === '올리기 실패|올리지 못했어요. 인터넷 연결을 확인해 주세요.|취소,다시 시도|0|산속의 글', '오프라인: 지금과 같은 글과 ‘다시 시도’', c);
  await S.setOfflineMode(false); await S.waitForFunction(() => navigator.onLine); await sleep(800); S.offline = false; await tap(S, '#view [data-action="up-retry"]'); const off1 = await until(() => row(g7, '산속의 글'), '연결된 뒤의 글', 60000); check(wideOf(off1) === 'cid|3' && !!(await mark(g7, off1.id)), '연결된 뒤 다시 시도하면 고른 폭 그대로 올라감', off1);

  /* ══════════ 모임만으로 바꾸기 ══════════ */
  await feed(S, hike); await S.waitForSelector(card(p1.id)); const before = await row(hike, '산 위에서'), g0 = await raw(`groups/${hike}`); check((await menu(S, p1.id)) === `글 수정,${NAR},${DEL}` && (await S.$eval('.ov.open [data-act="narrow"] .d', e => e.textContent)) === '그룹에서는 더 보이지 않아요', '열린 글의 메뉴(글쓴이)'); await noSideScroll(S, '글 메뉴'); await shots(S, 'wide-menu');
  await act(S, 'narrow'); let t = await say(S, '모임만으로 바꿀까요?'); check(t.includes('그룹에서는 더 보이지 않고, 다시 그룹 전체로 바꿀 수 없어요. 이미 본 사람의 기기에 남은 것은 지우지 못해요.취소바꾸기') && clean(t), '확인 창', t); await noSideScroll(S, '모임만으로 바꾸기 확인'); await shotsAt(S, 'wide-narrow', 360, 640); await press(S, '취소'); await sleep(400); check(wideOf(await row(hike, '산 위에서')) === 'cid|1', '취소하면 그대로');
  await menu(S, p1.id); await act(S, 'narrow'); await say(S, '모임만으로 바꿀까요?'); await clearT(S); await S.evaluate(() => { const real = window.__F1 = FB.F, wait = new Promise(r => { window.__go = r; }); FB.F = { ...real, runTransaction: async (...a) => { await wait; return real.runTransaction(...a); } }; }); await press(S, '바꾸기'); await sleep(300); check((await tag(S, p1.id)) === '그룹 전체' && await S.$eval('.ov.open [data-ok]', b => b.disabled && b.textContent === '바꾸는 중…'), '서버의 답을 기다리는 동안 버튼이 잠기고 화면은 아직 그대로'); await S.evaluate(() => { window.__go(); FB.F = window.__F1; });
  await hasToast(S, '모임만으로 바꿨어요.'); await shown(S, p1.id, false); await sleep(300); const fo = await on(S); check(fo === `${p1.id}|post-menu`, '글쓴이: 바꾼 다음의 초점은 그 글의 점 세 개 그대로', fo); const aft = await row(hike, '산 위에서'); await until(async () => !(await mark(hike, p1.id)), '표지'); const g9 = await raw(`groups/${hike}`), sort = o => JSON.stringify(Object.entries(o || {}).sort()), acts = g => sort((g.activity || { mapValue: {} }).mapValue.fields), diff = Object.keys({ ...aft.raw, ...before.raw }).filter(k => k !== '폭' && !same(aft.raw[k], before.raw[k])).concat(acts(g9) === acts(g0) ? [] : ['activity']); check(!diff.length && wideOf(aft) === "''|1", '글은 그대로 남고 폭만 빔: 번호 · 고친 때 · 새 소식은 안 바뀜, 표지가 없어짐', [diff, wideOf(aft)]);
  check((await toasts(S)).join() === '모임만으로 바꿨어요.' && !(await S.$('#toasts button')), '되돌리기가 없음', await toasts(S)); check((await menu(S, p1.id)) === `글 수정,${DEL}`, '닫힌 글의 메뉴는 예전 그대로'); await closeSheets(S);
  // 올린 글이 서버에 닿기 전에 바꾸기: 된 것으로 말하지 않음
  await S.evaluate(() => { const real = window.__F1 = FB.F, wait = new Promise(r => { window.__go = r; }); FB.F = { ...real, writeBatch: db => { const b = real.writeBatch(db), x = { set: (...a) => { b.set(...a); return x; }, update: (...a) => { b.update(...a); return x; }, delete: r => { b.delete(r); return x; }, commit: async () => { await wait; return b.commit(); } }; return x; } }; });
  await cmp(S); await S.type(TA, '아직 가는 중인 글'); await width(S, 'circle'); await tap(S, '.ov.open [data-ok]'); await S.waitForFunction(() => !overlays.length && !UP.size && S.data.피드.some(r => r.본문 === '아직 가는 중인 글')); const lateId = await S.evaluate(() => S.data.피드.find(r => r.본문 === '아직 가는 중인 글').id); check(!(await row(hike, '아직 가는 중인 글')) && (await tag(S, lateId)) === '그룹 전체', '서버에는 아직 없고 화면에는 먼저 보임');
  await menu(S, lateId); await act(S, 'narrow'); await say(S, '모임만으로 바꿀까요?'); await clearT(S); await press(S, '바꾸기'); await S.waitForFunction(() => document.querySelector('#toasts').textContent.length > 0); await sleep(300); check((await toasts(S)).join() === '아직 올리는 중이에요. 잠시 뒤에 다시 해 주세요.' && !!(await S.$('.ov.open [data-ok]:not(:disabled)')) && (await tag(S, lateId)) === '그룹 전체', '아직 올라가지 않은 글을 바꾸면 그렇게 알리고 창은 그대로', await toasts(S));
  // 답을 기다리는 동안 창을 닫고 내 모임으로 나가도 된 것으로 말하지 않음
  await clearT(S); await S.evaluate(() => { const cur = FB.F, wait = new Promise(r => { window.__go2 = r; }); FB.F = { ...cur, runTransaction: async (...a) => { await wait; return cur.runTransaction(...a); } }; }); await press(S, '바꾸기'); await S.waitForFunction(() => CR.doing.size === 1); await S.evaluate(() => history.back()); await S.waitForFunction(() => !overlays.length); await toHub(S); check(await S.evaluate(() => S.hub && CR.doing.size === 1) && !(await row(hike, '아직 가는 중인 글')), '바꾸는 중에 창을 닫고 모임에서 나옴'); await S.evaluate(() => window.__go2()); await S.waitForFunction(() => document.querySelector('#toasts').textContent.length > 0); await sleep(300); check((await toasts(S)).join() === '아직 올리는 중이에요. 잠시 뒤에 다시 해 주세요.', '나온 뒤에 답이 와도 아직 올라가지 않은 글을 바꿨다고 하지 않음', await toasts(S));
  await S.evaluate(() => { window.__go(); FB.F = window.__F1; }); await until(() => row(hike, '아직 가는 중인 글'), '늦게 간 글'); await S.waitForFunction(() => S.pending === 0); await feed(S, hike); await S.waitForSelector(card(lateId)); if (!(await S.$('.ov.open [data-ok]'))) { await menu(S, lateId); await act(S, 'narrow'); await say(S, '모임만으로 바꿀까요?'); } await clearT(S); await press(S, '바꾸기'); await hasToast(S, '모임만으로 바꿨어요.'); await until(async () => !(await mark(hike, lateId)), '늦게 간 글의 표지'); check(wideOf(await row(hike, '아직 가는 중인 글')) === "''|1", '올라간 다음 다시 누르면 바뀜');
  // 모임에 든 그룹 운영진 · 보기 전용 글쓴이 · 이미 닫힌 글 · 표지를 못 지움
  const p2 = await post(S, hike, '둘째 글', { wide: true }); await patch(base, { admins: [wooju] }); await feed(W, hike); await W.waitForSelector(`${card(p2.id)} [data-action="post-menu"]`); check((await menu(W, p2.id)) === NAR && !(await W.$(`${card(m1.id)} [data-action="post-menu"]`)), '모임에 든 그룹 운영진: 남의 열린 글에 이 줄만, 모임만 글에는 점 세 개가 없음'); await shots(W, 'wide-menu-run'); await act(W, 'narrow'); await say(W, '바꿀까요?'); await patch(`groups/${hike}/rows/${p2.id}`, { 폭: '' }); await clearT(W); await quietDenied(async () => { await press(W, '바꾸기'); await hasToast(W, '모임만으로 바꿨어요.'); }); check(wideOf(await row(hike, '둘째 글')) === "''|1", '그새 다른 사람이 닫았으면 된 것으로');
  const p3 = await post(S, hike, '셋째 글', { wide: true }); await W.waitForSelector(`${card(p3.id)} [data-action="post-menu"]`); await W.evaluate(() => { const real = window.__F1 = FB.F; FB.F = { ...real, deleteDoc: r => (r.path.includes('/posts/') ? Promise.reject(Object.assign(new Error('일부러'), { code: 'unavailable' })) : real.deleteDoc(r)) }; }); await menu(W, p3.id); await act(W, 'narrow'); await say(W, '바꿀까요?'); await clearT(W); await press(W, '바꾸기'); await hasToast(W, '모임만으로 바꿨어요.'); await sleep(400); check(wideOf(await row(hike, '셋째 글')) === "''|1" && !!(await mark(hike, p3.id)) && (await toasts(W)).length === 1, '운영진이 남의 글을 닫음. 표지를 못 지워도 닫히고 따로 알리지 않음', await toasts(W)); const fw = await on(W); check(fw === `${p3.id}|like` && !(await W.$(`${card(p3.id)} [data-action="post-menu"]`)), '운영진에게는 점 세 개가 없어지니 초점은 그 글의 좋아요로', fw); await W.evaluate(() => { FB.F = window.__F1; }); await drop(`${base}/posts/${hike}_${p3.id}`); await patch(base, { admins: [] });
  const v1 = await post(W, hike, '우주의 열린 글', { wide: true }); await patch(`groups/${hike}`, { viewers: [wooju] }); await W.waitForFunction(g => isViewer(groupById(g)), {}, hike); check((await menu(W, v1.id)).includes(NAR), '보기 전용이 된 글쓴이에게도 좁히기'); await act(W, 'narrow'); await say(W, '바꿀까요?'); await clearT(W); await press(W, '바꾸기'); await hasToast(W, '모임만으로 바꿨어요.'); check(wideOf(await row(hike, '우주의 열린 글')) === "''|1", '보기 전용이어도 자기 글은 닫힘'); await patch(`groups/${hike}`, { viewers: [] }); await W.waitForFunction(g => !isViewer(groupById(g)), {}, hike);

  /* ══════════ 글 고치기 · 되돌리기 ══════════ */
  const p4 = await post(S, hike, '넷째 글', { wide: true }); await menu(S, p4.id); await act(S, 'edit'); await sheetReady(S, TA); w = await win(S); check(w.note === '그룹 전체가 보는 글이에요. 고친 글도 그룹에 보여요.' && w.on === '' && w.at === 'cmp-who,field cmp-text,cmp-wide,field' && w.ok === '저장', '열린 글의 고치기 창: 상태 한 줄, 고르기는 없음', w); await noSideScroll(S, '글 수정 창(그룹 전체)'); await shots(S, 'wide-edit');
  await add(S, ' 고침'); await clearT(S); await tap(S, '.ov.open [data-ok]'); await hasToast(S, '글을 고쳤어요.'); await S.waitForFunction(() => !overlays.length); let e4 = await row(hike, '넷째 글 고침'); check(wideOf(e4) === 'cid|1' && e4.수정됨 === '예', '고쳐도 폭과 번호는 그대로, 서버의 답 뒤에 창이 닫힘', e4);
  await S.evaluate(() => { [...document.querySelectorAll('#toasts .toast')].forEach(t => { t.id = 'keep'; }); window.__undo = document.querySelector('#keep button'); }); await menu(S, p4.id); await act(S, 'narrow'); await say(S, '바꿀까요?'); await press(S, '바꾸기'); await hasToast(S, '모임만으로 바꿨어요.'); await shown(S, p4.id, false); await S.evaluate(() => window.__undo.click()); await until(() => row(hike, '넷째 글'), '되돌린 글'); await sleep(400); e4 = await row(hike, '넷째 글'); check(wideOf(e4) === "''|1" && !(await tag(S, p4.id)), '글 고치기의 ‘되돌리기’는 글만 되돌리고 폭은 살리지 않음', e4);
  check(await S.evaluate(() => { const r = restoreRecord('피드', { id: 'x', 본문: '글', 폭: 'c', 폭번: 1 }); return !('폭' in r) && !('폭번' in r); }), '지운 글을 되살리는 길에도 폭이 없음');

  /* ══════════ 고치는 동안 그룹이 지워짐: 닫힌 글이 되니 저장이 잠기지 않음 ══════════ */
  const cy = await G.evaluate(() => createCircle('곧 지울 그룹')); await patch(`circles/${cy}`, { memberUids: all }); for (const p of [G, S, W]) await p.waitForFunction(c => (circleById(c) || { memberUids: [] }).memberUids.length === 3, {}, cy);
  const gy = await moim(S, '남을 산책', [somin, wooju]); await patch(`groups/${gy}`, { circle: cy, circleNo: 1, circleName: '곧 지울 그룹' }); for (const p of [S, W]) await p.waitForFunction((g, c) => (groupById(g) || {}).circle === c, {}, gy, cy); await toHub(S);
  const py = await post(W, gy, '남을 글', { wide: true }); await menu(W, py.id); await act(W, 'edit'); await sheetReady(W, TA); await add(W, ' 더 적음'); await G.evaluate(c => { closeCircleAsk(c); }, cy); await say(G, '지울까요?'); await press(G, '그룹 지우기'); await hasToast(G, '곧 지울 그룹을 지웠어요.');
  await W.waitForFunction(c => !circleById(c), {}, cy); await W.waitForFunction(() => { const b = document.querySelector('.ov.open [data-ok]'); return b && !b.disabled; }, { timeout: 5000 }).catch(() => {}); await sleep(500); w = await win(W); check(py.폭 === cy && (await doc(`groups/${gy}`)).circle === cy && w.ok === '저장' && !w.al && w.text === '남을 글 더 적음' && w.focus, '저장이 안 잠기고 적은 글과 초점이 그대로 (모임에는 아직 그 그룹이 적혀 있음)', w);
  if (w.ok === '저장') { await clearT(W); await tap(W, '.ov.open [data-ok]'); await hasToast(W, '글을 고쳤어요.'); check(!!(await until(() => row(gy, '남을 글 더 적음'), '고친 글')), '그대로 저장됨'); } await closeSheets(W);

  /* ══════════ 그룹을 나간 글쓴이 ══════════ */
  const p5 = await post(W, hike, '나갈 사람의 글', { wide: true }), p6 = await post(W, hike, '나갈 사람의 둘째', { wide: true });
  await menu(W, p5.id); await act(W, 'edit'); await sheetReady(W, TA); await add(W, ' 더'); await patch(base, { memberUids: [gaeul, somin] }); await W.waitForSelector('.ov.open .cmp-note[role=alert]'); w = await win(W); check(w.al === '그룹에 들어 있지 않아서 저장할 수 없어요. 모임만으로 바꾸면 고칠 수 있어요.' && w.ok === '저장(꺼짐)' && w.text === '나갈 사람의 글 더' && w.focus, '고치는 동안 그룹에서 빠짐: 저장이 잠기고 적은 글은 남음', w); await noSideScroll(W, '글 수정 창(그룹 밖)'); await shots(W, 'wide-edit-left'); await closeSheets(W);
  check((await tag(W, p5.id)) === '그룹 전체' && (await menu(W, p5.id)) === `${NAR},${DEL}|${LEFT}`, '메뉴에 ‘글 수정’이 없고 까닭 한 줄, 표시는 남음'); await noSideScroll(W, '글 메뉴(그룹 밖 글쓴이)'); await shots(W, 'wide-menu-left'); await act(W, 'narrow'); await say(W, '바꿀까요?'); await clearT(W); await press(W, '바꾸기'); await hasToast(W, '모임만으로 바꿨어요.'); await shown(W, p5.id, false); check((await menu(W, p5.id)) === `글 수정,${DEL}`, '모임만으로 바꾸면 ‘글 수정’이 다시 보임'); await closeSheets(W); await until(async () => !(await mark(hike, p5.id)), '나간 글쓴이의 표지');
  // 빠진 줄 모르고 저장: 창을 닫지 않고 알림
  await patch(base, { memberUids: all }); await W.waitForFunction(c => !!circleById(c), {}, cid); await menu(W, p6.id); await act(W, 'edit'); await sheetReady(W, TA); await add(W, ' 고침'); await W.evaluate(() => { CR.off(); }); await patch(base, { memberUids: [gaeul, somin] }); await clearT(W); await quietDenied(async () => { await tap(W, '.ov.open [data-ok]'); await W.waitForSelector('.ov.open .cmp-note[role=alert]'); }); w = await win(W); check(w.text === '나갈 사람의 둘째 고침' && w.ok === '저장(꺼짐)' && !(await toasts(W)).length && !!(await row(hike, '나갈 사람의 둘째')), '그새를 못 알아채고 저장해 거절되면 창이 그대로 있고 같은 줄, 겹치는 알림 없음', [w, await toasts(W)]); await closeSheets(W);
  await patch(base, { memberUids: all }); await W.reload({ waitUntil: 'domcontentloaded' }); await signedIn(W); await W.waitForFunction(c => CR.loaded && !!circleById(c), {}, cid);

  /* ══════════ 글 지우기 ══════════ */
  await feed(W, hike); await W.waitForSelector(card(p6.id)); await menu(W, p6.id); await act(W, 'del'); await say(W, '이 글을 지울까요?'); await press(W, '삭제'); await until(async () => !(await row(hike, '나갈 사람의 둘째')) && !(await mark(hike, p6.id)), '글과 표지'); check(true, '글쓴이가 지움: 글과 표지가 모두 없음');
  const adm = await mk('관리자 모임', [somin, wooju, haram], { admins: [haram] }), p7 = await post(S, adm, '남의 글', { wide: true, files: [PICS[0]] }); await feed(H, adm); await H.waitForSelector(card(p7.id)); check((await tag(H, p7.id)) === '그룹 전체' && (await menu(H, p7.id)) === `${NAR},${DEL}`, '그룹에 없는 모임 관리자의 메뉴'); await act(H, 'del'); await say(H, '이 글을 지울까요?'); await press(H, '삭제'); await until(async () => !(await row(adm, '남의 글')) && !(await mark(adm, p7.id)) && !(await pics(adm)), '관리자가 지운 글과 표지'); check(true, '그룹에 없는 관리자가 남의 글을 지움: 글, 표지, 사진이 모두 없음');

  /* ══════════ 화면을 속인 쓰기 · 예전 판 ══════════ */
  const p8 = await post(S, hike, '여덟째 글', { wide: true }), narrowed = p4.id;
  await quietDenied(async () => {
    const no = await S.evaluate(async (g, wide, meet, closed, c) => { const { F, db } = FB, t = p => p.then(() => 'ok', e => e.code), st = () => ({ 수정자: myUid(), 수정시각: F.serverTimestamp() }), up = (id, d) => t(F.updateDoc(rowRef(g, id), d)); return { '모임만 글 넓히기': await up(meet, { 폭: c, 폭번: 1 }), '닫힌 글 다시 넓히기': await up(closed, { 폭: c }), '넓히며 도장': await up(closed, { 폭: c, ...st() }), '번호 바꾸기': await up(wide, { 폭번: 2 }), '좁히며 본문': await up(wide, { 폭: '', 본문: '몰래', ...st() }), '좁히며 도장': await up(wide, { 폭: '', ...st() }), '표지 덮어쓰기': await t(F.setDoc(markRef(c, g, wide), { gid: g, post: wide, uid: myUid(), at: F.serverTimestamp() })) }; }, hike, p8.id, m1.id, narrowed, cid);
    check(Object.values(no).every(x => x === NO) && wideOf(await row(hike, '여덟째 글')) === 'cid|1' && wideOf(await row(hike, '모임만 글')) === '-|-', '넓히기, 번호 바꾸기, 좁히며 다른 칸 섞기는 서버가 거절', no);
    const peek = await G.evaluate(async (g, a, b) => { const t = id => FB.F.getDocFromServer(rowRef(g, id)).then(s => s.data().본문, e => e.code); return [await t(a), await t(b)]; }, hike, p8.id, m1.id); check(same(peek, ['여덟째 글', NO]), '모임에 안 든 그룹장: 그룹 전체 글만 읽힘', peek);
  });
  const oldApp = await S.evaluate(async (g, id) => { const { F } = FB, t = p => p.then(() => 'ok', e => e.code); return [await t(F.updateDoc(rowRef(g, id), { 본문: '예전 판이 고침', 수정됨: '예', 수정자: myUid(), 수정시각: F.serverTimestamp() }))]; }, hike, p8.id), w8 = await row(hike, '예전 판이 고침'); check(oldApp[0] === 'ok' && wideOf(w8) === 'cid|1', '예전 판의 고치기(바뀐 칸만): 되고 폭은 그대로', oldApp); const p9 = await post(S, hike, '예전 판이 지울 글', { wide: true }); await S.evaluate((g, id) => FB.F.deleteDoc(rowRef(g, id)), hike, p9.id); check(!!(await mark(hike, p9.id)) && !(await row(hike, '예전 판이 지울 글')), '예전 판의 지우기: 글은 지워지고 표지만 남음(뒤에 치움)');

  /* ══════════ 내보내기 파일 ══════════ */
  await patch(`users/${somin}`, { postSeen: { [cid]: 1 } }); const ex = await S.evaluate(async () => { const o = await buildExport(); return { t: JSON.stringify(o), rows: Object.fromEntries(o.모임.flatMap(m => m.행).filter(r => r.tab === '피드').map(r => [r.본문, [r.보는사람 || '-', '폭' in r, '폭번' in r].join()])) }; });
  check(!ex.t.includes(cid) && !ex.t.includes('폭번') && !ex.t.includes('"폭"') && !ex.t.includes('postSeen') && ex.rows['예전 판이 고침'] === '그룹 전체,false,false' && ['그룹 없는 글', '모임만 글', '산 위에서', '넷째 글'].every(k => ex.rows[k] === '-,false,false'), '내보낸 파일: 그룹 id 와 번호, 본 때가 없고 열린 글에만 보는 사람', ex.rows);

  /* ══════════ 모임을 그룹에서 빼면 표지도 치워짐 ══════════ */
  const out = async (p, g) => { await openSet(p, g); await tap(p, '.ov.open [data-act="uncircle"]'); return say(p, '뺄까요?'); }, WAS = ' 그룹 전체로 올린 글은 그룹에서 닫히고, 다시 넣어도 열리지 않아요.', MAY = ' 그룹 전체로 올린 글이 있으면 그룹에서 닫히고, 다시 넣어도 열리지 않아요.';
  await feed(S, hike); check((await marks()).filter(m => m.gid === hike).length === 2, '빼기 전의 표지'); t = await out(S, hike); check(t.includes(WAS.trim()) && !t.includes(MAY.trim()) && clean(t), '빼기 확인 창: 열린 글이 있으면 닫힌다고', t); await noSideScroll(S, '빼기 확인'); await shotsAt(S, 'wide-out', 360, 640); await press(S, '그룹에서 빼기'); await hasToast(S, '주말 산악회 그룹에서 뺐어요.'); await until(async () => !(await marks()).some(m => m.gid === hike), '뺀 모임의 표지'); await closeSheets(S); await feed(S, hike); await shown(S, p8.id, false); check(wideOf(await row(hike, '예전 판이 고침')) === 'cid|1', '빼면 표지가 치워지고 표시가 사라짐 (글에 적힌 것은 그대로)');
  await patch(`groups/${hike}`, { circle: cid, circleNo: 2, circleName: '주말 산악회' }); await S.waitForFunction(g => groupById(g).circleNo === 2, {}, hike); await sleep(300); check(!(await tag(S, p8.id)) && (await menu(S, p8.id)) === `글 수정,${DEL}`, '다시 넣어도 예전 글은 열리지 않음: 표시도 좁히기 줄도 없음'); await closeSheets(S); const back = await post(S, hike, '다시 넣은 뒤의 글', { wide: true, files: [PICS[0]] }); check(wideOf(back) === 'cid|2' && (await tag(S, back.id)) === '그룹 전체', '새로 올린 글은 새 번호로 열림', back);
  const quiet = await mk('조용한 모임'); await feed(S, quiet); t = await out(S, quiet); check(!t.includes('그룹 전체로 올린'), '열린 글이 없으면 그 문장이 없음', t); await closeSheets(S);
  // 그룹에 없는 관리자
  const p10 = await post(S, adm, '관리자가 뺄 모임의 글', { wide: true }), p11 = await post(S, adm, '하나 더', { wide: true }); await feed(H, adm); await H.waitForSelector(card(p11.id)); await out(H, adm); await press(H, '그룹에서 빼기'); await hasToast(H, '그룹에서 뺐어요.'); await until(async () => !(await mark(adm, p10.id)) && !(await mark(adm, p11.id)), '그룹 밖 관리자의 표지 치우기'); check(true, '그룹에 없는 관리자가 빼도 표지가 치워짐(글에서 찾아서)'); await closeSheets(H);
  // 들지 않은 그룹장이 카드 창에서
  await patch(`groups/${hike}`, { circleOpen: 'card', circleMax: 0, circleUntil: 0 }); const hd = await doc(`groups/${hike}`); await patch(`${base}/meets/${hike}`, { name: '3월 산행', kind: 'meetup', date: hd.시작일, end: hd.종료일 || '', nextDate: '', last: hd.종료일 || hd.시작일, count: 2, open: 'card', max: 0, until: 0, born: new Date(), at: new Date() });
  // 먼저 [피드]에서 그 글과 사진을 봄
  const bk = `#view [data-key="mxp-${hike}-${back.id}"]`; await toHub(G); await quietDenied(async () => { await G.evaluate(c => { CR.wide.at = Math.min(CR.wide.at, 1); showCircle(c, { tab: 'feed' }); }, cid); await inCircle(G, cid, 'feed'); await G.waitForSelector(bk); await G.waitForFunction((s, g) => { const i = document.querySelector(`${s} img[data-pid]`); if (i) i.scrollIntoView({ block: 'center' }); return i && i.classList.contains('ok') && [...CR.widePics.values()].some(x => x.gid === g) && !CR.wide.job; }, { polling: 200 }, bk, hike); });
  await toHub(G); await G.evaluate(c => { CR.cards.at = 0; showCircle(c, { tab: 'meets' }); }, cid); await inCircle(G, cid, 'meets'); await tap(G, `#view [data-key="cc-${hike}"]`); await say(G, '그룹에서 빼기'); await G.waitForSelector('.ov.open [data-cc-out]:not(:disabled)'); await tap(G, '.ov.open [data-cc-out]'); t = await say(G, '뺄까요?'); check(t.includes(MAY.trim()), '카드 창의 빼기: 글을 볼 수 없으므로 ‘있으면’', t); await shotsAt(G, 'wide-out-card', 360, 640); await press(G, '그룹에서 빼기'); await hasToast(G, '그룹에서 뺐어요.'); await until(async () => !(await mark(hike, back.id)), '카드 창에서 뺀 모임의 표지'); check(!(await doc(`groups/${hike}`)).circle, '모임에 안 든 그룹장이 빼도 표지가 치워짐');
  await closeSheets(G); await G.waitForFunction(() => !backDone); await quietDenied(async () => { await tap(G, '#view [data-ct="feed"]'); await inCircle(G, cid, 'feed'); await sleep(800); }); const gone = await G.evaluate((s, g) => [!!document.querySelector(s), [...CR.widePics.values()].filter(x => x.gid === g).length, [...PHOTO_URL.keys()].filter(k => k.startsWith(g)).length, document.querySelectorAll('#view [role="alert"]').length].join(), bk, hike); check(gone === 'false,0,0,0', '바로 [피드]로 가도 뺀 모임의 글이 없고 사진도 메모리에서 없어짐', gone);
  // 나가는 확인 글: 받아 둔 내 열린 글이 있을 때만
  const stay = await mk('남을 모임'), leave = async p => { await p.evaluate(c => { leaveAsk(c); }, cid); return say(p, '나갈까요?'); }, HERE = '그룹 전체로 올린 내 글은 그룹에 남아요. 나간 뒤에는 모임만으로 바꾸거나 지울 수만 있어요.'; const other = await post(S, stay, '소민이 남긴 글', { wide: true }); await feed(W, stay); await W.waitForSelector(card(other.id)); t = await leave(W); check(!t.includes('그룹 전체로 올린'), '그룹 나가기: 받아 둔 것이 남의 글뿐이면 그 문장이 없음', t); await closeSheets(W); const wl = await post(W, stay, '남는 글', { wide: true }); t = await leave(W); check(t.includes(HERE) && clean(t), '그룹 나가기: 받아 둔 내 열린 글이 있으면 한 문장 더', t); await noSideScroll(W, '그룹 나가기 확인'); await shotsAt(W, 'wide-leave', 360, 640); await closeSheets(W);

  /* ══════════ 모임 지우기 · 그룹 지우기 ══════════ */
  const plant = async (g, n, uid = somin, c = cid, no = 1) => { for (let i = 0; i < n; i++) { const id = `wd-${g.slice(-4)}-${i}`; await patch(`groups/${g}/rows/${id}`, { tab: '피드', uid, 작성자: 'x', 작성시각: '2027-01-01T00:00:00+09:00', 본문: `심은 글 ${i}`, 사진정보: '', 좋아요: [], 토픽: '', 폭: c, 폭번: no }); await patch(`circles/${c}/posts/${g}_${id}`, { gid: g, post: id, uid, at: new Date() }); } };
  const zap = async (p, g) => { await openSet(p, g); await tap(p, '.ov.open [data-act="trip"]'); await sheetReady(p, '.ov.open [data-del]'); await tap(p, '.ov.open [data-del]'); await say(p, '모임을 지울까요?'); await press(p, '모임 지우기'); await hasToast(p, '모임을 지웠어요.'); await p.waitForFunction(() => !overlays.length && !backDone && !document.querySelector('.ov')); await clearT(p); }, of = async g => (await marks()).filter(m => m.gid === g).length;
  const z1 = await mk('지울 모임'); await plant(z1, 12); check((await of(z1)) === 12, '표지 열둘'); await zap(S, z1); check(!(await of(z1)) && !(await raw(`groups/${z1}`)) && !(await rows(z1)).length, '모임 지우기: 글도 표지도 0');
  const z2 = await mk('빠진 뒤 지울 모임'); await plant(z2, 3); await patch(`groups/${z2}`, { circle: '', circleName: '' }); await S.waitForFunction(g => !groupById(g).circle, {}, z2); await zap(S, z2); check(!(await of(z2)) && !(await raw(`groups/${z2}`)), '그룹에서 빠진 모임을 지워도 예전 표지까지 0');
  const z3 = await mk('표지를 못 지우는 모임'); await plant(z3, 2); await S.evaluate(() => { const real = window.__F1 = FB.F; FB.F = { ...real, writeBatch: db => { const b = real.writeBatch(db); let bad = false; return { set: (...a) => b.set(...a), update: (...a) => b.update(...a), delete: r => { if (r.path.includes('/posts/')) bad = true; return b.delete(r); }, commit: () => (bad ? Promise.reject(Object.assign(new Error('일부러'), { code: 'permission-denied' })) : b.commit()) }; } }; }); await zap(S, z3); await S.evaluate(() => { FB.F = window.__F1; }); check(!(await raw(`groups/${z3}`)) && !(await rows(z3)).length && (await of(z3)) === 2, '표지 지우기가 실패해도 모임은 지워짐'); for (const m of await marks()) if (m.gid === z3) await drop(`${base}/posts/${m.id}`);
  // 그룹 지우기: 껍데기보다 먼저
  const cz = await S.evaluate(() => createCircle('지울 그룹')); await S.waitForFunction(c => !!circleById(c), {}, cz); const z4 = await moim(S, '지울 그룹의 모임', [somin, wooju]); await patch(`groups/${z4}`, { circle: cz, circleNo: 1, circleName: '지울 그룹' }); await S.waitForFunction((g, c) => groupById(g).circle === c, {}, z4, cz); await plant(z4, 12, wooju, cz); await S.evaluate(c => { closeCircleAsk(c); }, cz); await say(S, '지울까요?'); await press(S, '그룹 지우기'); await hasToast(S, '지울 그룹을 지웠어요.'); check(!(await marks(cz)).length && (await raw(`circles/${cz}`)).gone.booleanValue === true && (await rows(z4)).length === 12, '표지가 열둘인 그룹 지우기: 표지 0, 모임의 글은 그대로');

  /* ══════════ 회원 탈퇴 ══════════ */
  const bye = async (p, mine, stop) => {
    await toHub(p); await closeSheets(p); await tap(p, '[data-action="settings"]'); await sheetReady(p, '.ov.open [data-act="delete-account"]'); await tap(p, '.ov.open [data-act="delete-account"]'); await say(p, '탈퇴하면 아래 일이'); if (mine) await tap(p, '.ov.open input[name="mine"]'); await tap(p, '.ov.open [data-next]'); await sheetReady(p, '.ov.open input[name="v"]'); await p.type('.ov.open input[name="v"]', '탈퇴'); await p.evaluate(() => { window.beforeWipe = true; });
    if (stop) await p.evaluate(stop); await tap(p, '.ov.open [data-go]'); if (stop) { await p.waitForSelector('.ov.open [data-retry]', { timeout: 40000 }); return; } await p.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  };
  // 우주: 글을 남김. 지금 든 모임의 글 하나 + 이미 나온 모임의 글 하나
  const past = await mk('나온 모임'), wp = await post(W, past, '나온 모임의 글', { wide: true }); await patch(`groups/${past}`, { memberUids: [somin] }); await W.waitForFunction(g => !groupById(g), {}, past);
  await bye(W, false, () => { const real = wipeFriends; wipeFriends = () => { wipeFriends = real; return Promise.reject(Object.assign(new Error('끊김'), { code: 'unavailable' })); }; }); const mid = [wideOf(await row(stay, '남는 글')), wideOf(await row(past, '나온 모임의 글')), (await marks()).filter(m => m.uid === wooju).length]; check(same(mid, ["''|1", "''|1", 0]), '탈퇴(글은 남김): 모임에는 남고 폭이 비고 표지 0, 예전에 나온 모임의 글도', mid);
  await tap(W, '.ov.open [data-retry]'); await W.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 }); check(!(await authUser(wooju)) && !!(await row(stay, '남는 글')) && wideOf(await row(stay, '남는 글')) === "''|1", '멈췄다 이어서 해도 같음', [wl.id, wp.id]);
  // 하람: 글까지 지움 (그룹에 넣고, 글을 지운 바로 뒤 표지를 지우기 전에 끊김)
  await patch(base, { memberUids: [gaeul, somin, haram] }); await H.waitForFunction(c => !!circleById(c), {}, cid); const hg = await mk('하람이 든 모임', [somin, haram]), hp = await post(H, hg, '하람의 글', { wide: true, files: [PICS[0]] }); check(!!(await mark(hg, hp.id)), '하람의 표지');
  await bye(H, true, () => { const real = wipeRefs; wipeRefs = (refs, n) => { if (refs.some(r => r.path.includes('/posts/'))) { wipeRefs = real; return Promise.reject(Object.assign(new Error('끊김'), { code: 'unavailable' })); } return real(refs, n); }; }); check(!(await row(hg, '하람의 글')) && !!(await mark(hg, hp.id)), '글을 지우고 표지를 지우기 전에 끊김');
  await tap(H, '.ov.open [data-retry]'); await H.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 }); check(!(await authUser(haram)) && !(await rows(hg)).some(r => r.uid === haram) && !(await mark(hg, hp.id)) && !(await pics(hg)), '탈퇴(글도 지움): 이어서 하면 글, 표지, 사진이 모두 0');
  for (const x of [ctxG, ctxS, ctxW, ctxH]) await x.close();
}

/* ══════════════════ ㉑ 글의 폭(6단계) ② 그룹에서 보기: 들지 않은 모임의 그룹 전체 글(카드 · 사진 · 출처) · 내리기 · 닫힌 글과 죽은 표지 · 열 개씩과 안전선 · 못 읽음 · 든 뒤와 나온 뒤 · 피드를 끈 모임 · 글쓰기 · 확인 창 ══════════════════
 * 다솜(Dasom, 그룹장 · 어느 모임에도 안 듦) · 윤서(Yunseo, 글쓴이 · 모임들의 주인) · 시우(Siwoo, 그룹의 보통 멤버. 자기 모임만) · 지은(Jieun, 처음에는 그룹 밖, 나중에 부그룹장) */
async function shares(h) {
  const { check, tap, sheetReady, closeSheets, hasToast, text, shots, shotsAt, noSideScroll, restList, fields, sleep, quietDenied } = h;
  const { patch, doc, inCircle } = kit(h);
  const { drop, clearT, toasts, login, press } = formKit(h);
  const { names, moim, say } = putKit(h);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), T0 = Date.now(), min = m => new Date(T0 - m * 60000), iso = m => `${new Date(T0 - m * 60000 + 9 * 3600000).toISOString().slice(0, 19)}+09:00`, SECRET = '아무도 모르는 산행';
  const [[D, dasom, ctxD], [Y, yunseo, ctxY], [W, siwoo, ctxW], [J, jieun, ctxJ]] = [await login('dasom'), await login('yunseo'), await login('siwoo'), await login('jieun')];
  Object.assign(names, { [dasom]: 'Dasom', [yunseo]: 'Yunseo', [siwoo]: 'Siwoo', [jieun]: 'Jieun' });
  const circle = async (이름, uids) => { const c = await D.evaluate(n => createCircle(n), 이름); await patch(`circles/${c}`, { memberUids: uids }); for (const p of [Y, W]) await p.waitForFunction(c => !!circleById(c), {}, c); return c; };
  const cid = await circle('주말 산악회', [dasom, yunseo, siwoo]);
  /** p 의 모임을 그룹 c 에 넣은 상태로. open: 그룹 내 공개 카드까지(card · ask) */
  const mk = async (p, 이름, { c = cid, kind = 'meetup', more = {}, x = {}, open = '', max = 0 } = {}) => {
    const id = await moim(p, 이름, null, { kind, more }); await patch(`groups/${id}`, { circle: c, circleNo: 1, circleName: '주말 산악회', ...x }); await p.waitForFunction((g, c) => groupById(g).circle === c && !FB.tripDocs.some(d => d.pending), {}, id, c);
    if (open) await expose(id, open, max, c); return id;
  };
  const expose = async (g, open, max = 0, c = cid) => { const d = await doc(`groups/${g}`), s = d.시작일 || '', e = d.종료일 || ''; await patch(`groups/${g}`, { circleOpen: open, circleMax: max, circleUntil: 0 }); await patch(`circles/${c}/meets/${g}`, { name: d.이름, kind: d.kind, date: s, end: e, nextDate: '', last: [s, e].sort().pop() || '9999-12-31', count: d.memberUids.length, open, max, until: 0, born: min(1), at: min(1) }); };
  /** 글을 심음. wide: 폭과 표지까지 · clock: 글쓴이 폰의 시계 */
  const post = async (g, id, m, 본문, { wide = true, uid = yunseo, no = 1, clock = m, c = cid, mark = wide, ...o } = {}) => {
    await patch(`groups/${g}/rows/${id}`, { tab: '피드', uid, 작성자: '옛 이름', 작성시각: iso(clock), 본문, 사진정보: '', 좋아요: [], 토픽: '', ...(wide ? { 폭: c, 폭번: no } : {}), ...o });
    if (mark) await patch(`circles/${c}/posts/${g}_${id}`, { gid: g, post: id, uid, at: min(m) });
  };
  const pics = await D.evaluate(() => [['#2f6f5e', 800, 600], ['#b4552d', 600, 800], ['#345', 640, 640]].map(([c, w, h], i) => { const v = document.createElement('canvas'); v.width = w; v.height = h; const x = v.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.font = '90px sans-serif'; x.fillText(`photo ${i + 1}`, 60, h / 2); const b = v.toDataURL('image/jpeg', .8).split(',')[1]; v.width = v.height = 16; x.fillStyle = c; x.fillRect(0, 0, 16, 16); return { b, w, h, t: v.toDataURL('image/jpeg', .5) }; }));
  const photo = async (g, id, of, k, uid = yunseo) => { const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/groups/${g}/photos/${id}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { data: { bytesValue: pics[k].b }, mime: { stringValue: 'image/jpeg' }, w: { integerValue: `${pics[k].w}` }, h: { integerValue: `${pics[k].h}` }, uid: { stringValue: uid }, post: { stringValue: of } } }) }); if (!r.ok) throw new Error(await r.text()); };
  const info = (list, t) => JSON.stringify(list.map(([id, k]) => ({ id, w: pics[k].w, h: pics[k].h, t: t || pics[k].t })));
  const marks = async (c = cid) => (await restList(`circles/${c}/posts`)).map(d => d.name.split('/').pop());
  /** 서버에 묻는 것을 셈: marks 표지 · feed <모임> 모아 보기의 글 · rows <글> · meets <모임의 카드> · photos <사진>, __del 지운 것. __bad: 앞이 같은 읽기를 그 오류로 실패시킴 */
  const spy = p => p.evaluate(() => {
    const real = FB.F, tag = new WeakMap(), q0 = markQuery, q1 = mixFeedQuery, last = r => r.path.split('/').slice(-2).join(' '); window.__rd = []; window.__del = []; window.__bad = new Map();
    markQuery = (...a) => { const q = q0(...a); tag.set(q, 'marks'); return q; }; mixFeedQuery = (g, ...a) => { const q = q1(g, ...a); tag.set(q, `feed ${g}`); return q; };
    const hit = async (k, f) => { window.__rd.push(k); for (const [b, code] of window.__bad) if (k.startsWith(b)) throw Object.assign(new Error('일부러'), { code }); return f(); };
    FB.F = { ...real, getDocsFromServer: q => (tag.has(q) ? hit(tag.get(q), () => real.getDocsFromServer(q)) : real.getDocsFromServer(q)), getDocFromServer: r => (/^(rows|photos|meets) /.test(last(r)) ? hit(last(r), () => real.getDocFromServer(r)) : real.getDocFromServer(r)), deleteDoc: r => { window.__del.push(last(r)); return real.deleteDoc(r); } };
  });
  const reads = p => p.evaluate(() => window.__rd.splice(0)), dels = p => p.evaluate(() => window.__del.splice(0)), of = (l, k) => l.filter(x => x.split(' ')[0] === k);
  const calm = p => p.waitForFunction(() => S.circleTab === 'feed' && !!document.querySelector('#view [data-help="circle-feed"]') && ![...CR.mix.busy.keys()].some(k => k.startsWith('feed|')) && !CR.mix.next.size && !CR.wide.next && !CR.mix.nexting && (CR.wide.at > 0 || CR.wide.err) && ![...mixWant(curCircle(), 'feed')].some(id => !CR.mix.feed.has(id) || CR.mix.feed.get(id).st === 'wait'));
  /** [피드] 칸을 새로 엶. fresh: 5분이 지난 것처럼 */
  const see = async (p, { c = cid, fresh = true } = {}) => { await closeSheets(p); await p.waitForFunction(() => !backDone); if (!(await p.evaluate(c => S.hub && S.circle === c, c))) { await p.evaluate(c => showCircle(c, { tab: 'members' }), c); await inCircle(p, c); } else if (await p.evaluate(() => S.circleTab === 'feed')) await tap(p, '#view [data-ct="members"]'); if (fresh) await p.evaluate(() => { CR.wide.at = Math.min(CR.wide.at, 1); }); await tap(p, '#view [data-ct="feed"]'); await inCircle(p, c, 'feed'); await calm(p); await sleep(150); };
  const posts = p => p.$$eval('#view article.post', e => e.map(x => x.dataset.key.split('-').pop())), card = (g, id) => `#view [data-key="mxp-${g}-${id}"]`;
  const look = (p, g, id) => p.$eval(card(g, id), a => ({ aria: a.getAttribute('aria-label'), who: a.querySelector('.who b').textContent, from: a.querySelector('.gc-n span').textContent, ic: a.querySelector('.gc-n use').getAttribute('href'), time: a.querySelector('time').textContent, tag: (a.querySelector('.gc-n .kb') || { textContent: '' }).textContent, like: (a.querySelector('.post-likes') || { textContent: '' }).textContent, btns: [...a.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent).join('|'), act: a.dataset.action || '', order: [...a.children].map(e => e.className.split(' ')[0]).join() }));
  const next = p => p.evaluate(() => { const f = document.querySelector('#view [data-key="mx-next"]'); return f && f.textContent; }), more = async p => { await tap(p, '#view [data-action="mix-next"]'); await sleep(100); await calm(p); };
  /** 화면 전체(머리 · 본문 · 열린 창 · 알림)의 HTML 에 그 글자가 있는지: 읽어 주는 글과 숨은 속성까지 */
  const leaks = (p, s) => p.evaluate(s => ['#top', '#view', '#toasts', '#fab'].map(q => document.querySelector(q)).concat([...document.querySelectorAll('.ov, .lb')]).some(e => e && e.outerHTML.includes(s)) || document.title.includes(s), s);
  const wideOk = async (p, where) => { await noSideScroll(p, where, false); const small = await p.$$eval('#view button', e => e.map(b => [b, b.getBoundingClientRect()]).filter(([, r]) => r.width && Math.min(r.width, r.height) < 43.5).map(([b, r]) => `${b.className} ${Math.round(r.width)}×${Math.round(r.height)}`)); check(!small.length, `${where}: 버튼은 44px 이상`, small); };
  const ask = (p, list) => p.evaluate(list => Promise.all(list.map(x => FB.F.getDocFromServer(FB.F.doc(FB.db, ...x.split('/'))).then(s => (s.exists() ? '읽힘' : '없음'), e => e.code))), list), NO = 'permission-denied';

  /* ══════════ 준비: 윤서의 모임 넷(비공개 · 공개 · 지난 여행 · 모집 중)과 시우의 모임 하나 ══════════ */
  const LONGN = '한 달에 한 번 천천히 오래 걷는 사람들의 모임', LONG = `능선에서 내려오는 길 https://example.com/walk 이 좋았어요.\n${'천천히 걸으면서 사진도 찍고 쉬었어요. '.repeat(12)}`;
  const sec = await mk(Y, SECRET), pub = await mk(Y, LONGN, { open: 'card' }), old = await mk(Y, '지난 제주', { kind: 'trip', more: { 시작일: '2026-03-01', 종료일: '2026-03-03' }, open: 'card' }), rec = await mk(Y, '번개 모임', { open: 'ask', max: 9 }), mine = await mk(W, '우리 산책');
  await Promise.all([
    post(sec, 'w1', 5, '정상에서 본 하늘', { 좋아요: [dasom, siwoo, yunseo], 사진정보: info([['sh-p1', 0], ['sh-p2', 1]]), 토픽: '비밀토픽', 수정됨: '예' }), photo(sec, 'sh-p1', 'w1', 0), photo(sec, 'sh-p2', 'w1', 1),
    post(sec, 'n1', 6, '모임만 보는 글', { wide: false, 사진정보: info([['sh-n', 2]]) }), photo(sec, 'sh-n', 'n1', 2), patch(`groups/${sec}/rows/c1`, { tab: '댓글', uid: yunseo, 글id: 'w1', 내용: '댓글 내용', 작성시각: iso(1) }), patch(`groups/${sec}/rows/pl`, { tab: '일정', uid: yunseo, 날짜: '2031-03-06', 시간: '', 제목: '비밀 일정' }),
    post(pub, 'w2', 15, LONG), post(old, 'w3', 25, '지난 여행의 글'), post(rec, 'w4', 35, '같이 걸어요'),
    post(mine, 'm1', 10, '우리끼리 글', { wide: false, uid: siwoo, 사진정보: info([['sh-m', 2]]) }), photo(mine, 'sh-m', 'm1', 2, siwoo), post(mine, 'm2', 20, '우리 모임의 그룹 전체 글', { uid: siwoo }), post(mine, 'm3', 40, '산책 사진', { wide: false, uid: siwoo }),
  ]); await patch(`groups/${mine}`, { activity: { feed: new Date() } });
  await J.waitForFunction(() => CR.loaded);

  /* ══════════ 규칙이 여는 것: 그룹 멤버는 그룹 전체 글과 그 사진만, 그룹 밖은 아무것도 ══════════ */
  await quietDenied(async () => {
    const list = [`groups/${sec}/rows/w1`, `groups/${sec}/photos/sh-p1`, `groups/${sec}/rows/n1`, `groups/${sec}/photos/sh-n`, `groups/${sec}/rows/c1`, `groups/${sec}/rows/pl`, `groups/${sec}`], some = ['읽힘', '읽힘', NO, NO, NO, NO, NO];
    const r = [await ask(W, list), await ask(D, list), await ask(J, list)]; check(same(r, [some, some, Array(7).fill(NO)]), '직접 읽어도: 보통 멤버와 그룹장은 그룹 전체 글과 그 사진만(모임만 글 · 그 사진 · 댓글 · 일정 · 모임 문서는 거절), 그룹 밖 사람은 모두 거절', r);
  });

  /* ══════════ 처음 열기: 읽는 것 · 차례 · 카드 ══════════ */
  for (const p of [W, D, J, Y]) await spy(p);
  await W.evaluate(c => showCircle(c, { tab: 'meets' }), cid); await inCircle(W, cid, 'meets'); await tap(W, '#view [data-ct="plan"]'); await inCircle(W, cid, 'plan'); await sleep(500); await tap(W, '#view [data-ct="members"]'); await inCircle(W, cid);
  check(!of(await reads(W), 'marks').length && await W.evaluate(() => !CR.wide.tried), '다른 칸을 보는 동안에는 표지를 읽지 않음'); await see(W, { fresh: false }); let r = await reads(W);
  check(same(await posts(W), ['w1', 'm1', 'w2', 'm2', 'w3', 'w4', 'm3']) && (await next(W)) === null, '들지 않은 모임의 그룹 전체 글이 내 모임의 글과 최신순으로 섞이고, 내 모임의 그룹 전체 글은 한 장', await posts(W));
  check(of(r, 'marks').length === 1 && same(of(r, 'rows').sort(), ['rows w1', 'rows w2', 'rows w3', 'rows w4']) && same(of(r, 'feed'), [`feed ${mine}`]) && same(of(r, 'meets').sort(), [`meets ${sec}`, `meets ${old}`].sort()), '읽기: 표지 한 번, 들지 않은 모임의 글만 하나씩(내 모임의 글은 안 읽음), 카드는 [모임] 칸이 막 읽은 것을 빼고', r);
  let v = await look(W, sec, 'w1');
  check(v.who === 'Yunseo' && v.from === '비공개 모임' && v.ic === '#i-lock' && v.tag === '그룹 전체' && v.like === '좋아요 3' && v.act === '' && v.btns === '사진 2장 크게 보기' && v.aria === `Yunseo, 비공개 모임, ${v.time}, 그룹 전체` && v.order === 'post-h,car,post-likes,post-text,post-pad', '비공개 모임의 글: 얼굴과 지금 이름, ‘비공개 모임’, 때, ‘그룹 전체’, 사진, 좋아요는 수만. ‘모임에서 보기’도 좋아요 버튼도 글 메뉴도 없음', v);
  v = [await look(W, pub, 'w2'), await look(W, old, 'w3'), await look(W, rec, 'w4'), await look(W, mine, 'm2'), await look(W, mine, 'm1')];
  check(v[0].from === LONGN && v[1].from === '지난 제주' && v[2].from === '번개 모임' && !v[0].like && v[2].btns === '모집 중인 모임 보기, 번개 모임', '그룹 내 공개 모임은 카드의 이름(지난 모임도), 모집 중이면 맨 아래에 ‘모집 중인 모임 보기’, 좋아요가 없으면 줄이 없음', v);
  check(v[3].tag === '그룹 전체' && v[3].from === '우리 산책' && v[3].btns === 'Siwoo의 글, 우리 산책 모임에서 보기' && v[3].aria.endsWith(', 그룹 전체') && !v[4].tag && !v[4].aria.includes('그룹 전체'), '내 모임의 글: 그룹 전체 글에만 표시가 붙고 ‘모임에서 보기’는 그대로', v.slice(3));
  const all = await text(W, '#view'); check(!/모임만 보는 글|댓글 내용|비밀 일정|비밀토픽|수정됨|옛 이름|undefined|NaN/.test(all) && !(await leaks(W, SECRET)) && !(await leaks(W, '비밀토픽')) && !(await W.$('#view .ab, #view .post-cms, #view .ptopic, #view .composer, #view .more')), '모임만 글 · 댓글 · 일정 · 토픽이 없고, 비공개 모임의 이름은 화면의 어느 속성에도 없음');
  check(await W.evaluate(s => !JSON.stringify(S.data).includes('정상에서 본 하늘') && !JSON.stringify({ ...localStorage }).includes('정상에서 본 하늘') && !JSON.stringify(S.data).includes(s), SECRET), '들지 않은 모임의 글은 S.data 에도 이 기기의 저장소에도 섞이지 않음');
  await W.waitForFunction(k => [k, 'sh-m'].every(id => { const i = document.querySelector(`#view img[data-pid="${id}"]`); return i && i.classList.contains('ok') && i.src.startsWith('blob:') && i.naturalWidth > 100; }) || (window.scrollBy(0, 200), false), { polling: 200 }, `${sec}/sh-p1`); await W.evaluate(() => window.scrollTo(0, 0));
  check(await W.evaluate(async k => !(await PhotoDB.get('sh-p1')) && !(await PhotoDB.get(k)) && !!(await PhotoDB.get('sh-m')), `${sec}/sh-p1`), '사진: 들지 않은 모임의 것은 이 기기의 사진 보관에 없고, 내 모임의 것은 지금처럼 있음'); await reads(W);
  await wideOk(W, '그룹 [피드] 칸(그룹 전체 글)'); await shots(W, 'wide-mix'); await shotsAt(W, 'wide-mix', 360, 640); await shotsAt(W, 'wide-mix', 430, 932);
  const mid = (p, g, id) => p.$eval(card(g, id), e => e.scrollIntoView({ block: 'center' })); await mid(W, pub, 'w2'); await shots(W, 'wide-mix-text'); await shotsAt(W, 'wide-mix-text', 360, 640);
  { await W.setViewport({ width: 360, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(250); const s = await W.$eval(`${card(pub, 'w2')} .gc-n`, e => { const [n, k] = [e.querySelector('span'), e.querySelector('.kb')].map(x => x.getBoundingClientRect()); return { name: Math.round(n.width), out: Math.round(k.right - innerWidth), cut: e.querySelector('.kb').scrollWidth > e.querySelector('.kb').clientWidth + 1 }; }); check(s.name >= 70 && s.out <= 0 && !s.cut, '360px 에서 긴 모임 이름은 여섯 글자 넘게 보이고 ‘그룹 전체’는 안 잘림', s); await wideOk(W, '그룹 [피드] 칸(360px)'); await W.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(250); }
  await tap(W, `${card(pub, 'w2')} [data-action="more-text"]`); await W.waitForFunction(s => !document.querySelector(`${s} .clamp`), {}, card(pub, 'w2')); await W.$eval(`${card(pub, 'w2')} .post-text`, e => e.click()); await sleep(300); check(await W.evaluate(() => S.hub && S.circleTab === 'feed' && !GO && !overlays.length), '긴 글은 그 자리에서 펼치고, 카드를 눌러도 아무 데로도 가지 않음');
  for (let i = 0; i < 3; i++) { await W.evaluate(() => render()); await sleep(120); } await tap(W, '#view [data-ct="plan"]'); await sleep(150); await see(W, { fresh: false }); check(!(await reads(W)).filter(x => !x.startsWith('photos')).length, '다시 그리거나 칸을 오가도 5분 안에는 다시 묻지 않음');

  /* ══════════ 크게 보기 · 모집 카드 ══════════ */
  await mid(W, sec, 'w1'); await tap(W, `${card(sec, 'w1')} .slide`); await W.waitForSelector('.lb'); await W.waitForFunction(() => { const i = document.querySelector('.lb img'); return i && i.src.startsWith('blob:') && i.naturalWidth === 800; }); await sleep(400);
  const lb = await W.$eval('.lb', e => ({ t: e.textContent.replace(/\s+/g, ' ').trim(), save: !!e.querySelector('[data-save]'), n: e.querySelectorAll('img').length })); check(!lb.save && lb.n === 2 && lb.t.includes('Yunseo') && !lb.t.includes('저장') && !(await leaks(W, SECRET)), '사진을 누르면 크게 보기: 두 장, 쓴 사람의 이름, ‘저장’이 없고 모임 이름도 없음', lb); await shots(W, 'wide-lightbox');
  await W.goBack(); await W.waitForFunction(() => !document.querySelector('.lb') && !overlays.length); await sleep(300); check(await W.evaluate(c => S.hub && S.circle === c && S.circleTab === 'feed', cid) && await W.evaluate(async g => !(await PhotoDB.get('sh-p2')) && !(await PhotoDB.get('sh-p1')) && !(await PhotoDB.get(`${g}/sh-p2`)), sec), '뒤로: [피드] 그대로. 크게 본 사진도 이 기기에 안 남음');
  await mid(W, rec, 'w4'); await shots(W, 'wide-mix-recruit'); await tap(W, `${card(rec, 'w4')} [data-action="wide-recruit"]`); await sheetReady(W, '.ov.open [data-key="cc-head"]'); const cc = await text(W, '.ov.open'); check(cc.includes('번개 모임') && cc.includes('참여 요청 보내기'), '‘모집 중인 모임 보기’: 참여 요청 창', cc); await closeSheets(W);
  const J0 = await J.evaluate(() => window.__rd.length); check(J0 === 0, '그룹이 없는 계정은 표지도 글도 읽지 않음', J0);

  /* ══════════ 출처가 바뀜 · 카드를 못 읽음 ══════════ */
  await expose(sec, 'card'); await W.evaluate(() => CR.wide.src.clear()); await see(W); check((await look(W, sec, 'w1')).from === SECRET, '모임 주인이 그룹 내 공개로 바꾸면 이름이 보임'); await patch(`groups/${sec}`, { circleOpen: '' }); await drop(`circles/${cid}/meets/${sec}`);
  await W.evaluate(() => { CR.wide.src.clear(); CR.cards.at = 0; window.__bad.set('meets ', 'unavailable'); }); await see(W); v = await look(W, sec, 'w1'); check(v.from === '그룹의 다른 모임' && v.aria.includes('그룹의 다른 모임') && !(await W.$('#view [role="alert"]')) && !(await leaks(W, SECRET)), '카드를 못 읽으면 비공개라고 단정하지 않고 ‘그룹의 다른 모임’, 오류로 보이지 않음', v);
  await W.evaluate(() => window.__bad.clear()); await see(W); check((await look(W, sec, 'w1')).from === '비공개 모임' && !(await leaks(W, SECRET)), '다시 읽으면 ‘비공개 모임’'); await reads(W);

  /* ══════════ 좁히기 · 그룹에서 내리기 ══════════ */
  await quietDenied(async () => { check(await Y.evaluate((g, c) => narrowNow(g, 'w2', c, '실패'), pub, cid), '글쓴이가 모임만으로 바꿈'); await see(W); });
  check(!(await posts(W)).includes('w2') && !(await W.$('#view [role="alert"]')) && (await posts(W)).length === 6, '좁힌 글은 다시 열었을 때 사라짐', await posts(W)); check((await doc(`groups/${pub}/rows/w2`)).본문 === LONG, '글은 모임에 그대로');
  await patch(`circles/${cid}`, { memberUids: [dasom, yunseo, siwoo, jieun], admins: [jieun] }); await J.waitForFunction(c => isCircleRun(circleById(c)), {}, cid); await J.evaluate(c => showCircle(c, { tab: 'members' }), cid); await inCircle(J, cid); await see(J);
  check(same(await posts(J), ['w1', 'm2', 'w3', 'w4']) && (await J.evaluate(() => document.querySelector('#fab').hidden)) && (await look(J, sec, 'w1')).btns.startsWith('Yunseo의 글 메뉴|'), '새로 들어온 부그룹장(든 모임 없음): 그룹 전체 글만 보이고 ‘글쓰기’가 없음, 운영진에게는 글 메뉴', [await posts(J), await look(J, sec, 'w1')]); await wideOk(J, '그룹 [피드] 칸(운영진)');
  await mid(J, old, 'w3'); await tap(J, `${card(old, 'w3')} [data-action="wide-menu"]`); await sheetReady(J, '.ov.open .set-row'); const mn = await J.$$eval('.ov.open .set-row', e => e.map(x => `${x.querySelector('.t').textContent}|${x.querySelector('.d').textContent}`)); check(same(mn, ['그룹에서 내리기|글은 모임에 그대로 남아요']), '운영진의 메뉴는 이 줄 하나', mn); await shots(J, 'wide-down-menu');
  await tap(J, '.ov.open [data-m="down"]'); let t = await say(J, '그룹에서 내릴까요?'); check(t === '이 글을 그룹에서 내릴까요? 그룹에서는 더 보이지 않고, 다시 올릴 수 없어요. 글은 모임에 그대로 남아요.취소내리기', '확인 창', t); await shots(J, 'wide-down-ask'); await shotsAt(J, 'wide-down-ask', 360, 640); await press(J, '취소'); await sleep(500); check((await posts(J)).includes('w3') && (await doc(`groups/${old}/rows/w3`)).폭 === cid, '취소하면 그대로');
  await tap(J, `${card(old, 'w3')} [data-action="wide-menu"]`); await sheetReady(J, '.ov.open [data-m="down"]'); await tap(J, '.ov.open [data-m="down"]'); await say(J, '그룹에서 내릴까요?'); await clearT(J); await reads(J); await quietDenied(async () => { await press(J, '내리기'); await hasToast(J, '그룹에서 내렸어요.'); await J.waitForFunction(s => !document.querySelector(s), {}, card(old, 'w3')); await sleep(700); });
  const w3 = await doc(`groups/${old}/rows/w3`); check(w3.폭 === '' && w3.본문 === '지난 여행의 글' && !w3.수정자 && !(await marks()).includes(`${old}_w3`) && same(await posts(J), ['w1', 'm2', 'w4']) && (await toasts(J)).length === 1 && !of(await reads(J), 'marks').length, '내리면 그 화면에서 바로 사라지고(다시 읽지 않음), 글은 모임에 그대로 남고 고친 표시도 없음', w3);
  check(await J.evaluate(s => { const a = document.activeElement; return !!a && !!a.closest(s); }, card(rec, 'w4')), '초점은 다음 글로', await J.evaluate(() => document.activeElement.tagName)); await reads(W); await quietDenied(() => see(W)); check(!(await posts(W)).includes('w3') && !(await W.$('#view .more')), '다른 사람의 화면에서도 다음에 열 때 사라짐, 보통 멤버에게는 메뉴가 없음');

  /* ══════════ 빼면 닫히고, 다시 넣어도 안 열림 ══════════ */
  await post(pub, 'w5', 12, '빠질 모임의 글'); await see(W); check((await posts(W)).includes('w5'), '새 글'); await dels(W);
  await quietDenied(async () => { await patch(`groups/${pub}`, { circle: '', circleName: '', circleOpen: '' }); await see(W); check(!(await posts(W)).includes('w5') && !(await W.$('#view [role="alert"]')), '모임을 빼면 그 글이 사라짐'); await W.waitForFunction(() => window.__del.length > 0); await sleep(500); check(same(await dels(W), [`posts ${pub}_w5`]) && !(await marks()).includes(`${pub}_w5`), '남은 표지는 보통 멤버의 앱이 치움'); });
  await patch(`groups/${pub}`, { circle: cid, circleNo: 2, circleName: '주말 산악회' }); await post(pub, 'w6', 11, '다시 넣은 뒤의 글', { no: 2 }); await patch(`circles/${cid}/posts/${pub}_w5`, { gid: pub, post: 'w5', uid: yunseo, at: min(12) }); await W.evaluate(() => CR.wideBad.clear());
  await quietDenied(async () => { await see(W); await sleep(500); }); check((await posts(W)).includes('w6') && !(await posts(W)).includes('w5'), '다시 넣어도 예전 글은 안 열리고, 새로 올린 글은 열림', await posts(W));
  await Y.evaluate(g => openGroup(g, { tab: 'feed' }), pub); await Y.waitForSelector('#post-w6'); check(await Y.evaluate(() => [!!document.querySelector('#post-w6 .who small + .kb'), !!document.querySelector('#post-w5 .who small + .kb')].join() === 'true,false'), '모임 피드의 ‘그룹 전체’ 표시도 새 글에만');

  /* ══════════ 죽은 표지: 보통 멤버의 앱이 치우고 그룹장의 앱은 두 번 묻지도 치우지도 않음 ══════════ */
  await post(rec, 'x1', 13, '지워질 글'); await drop(`groups/${rec}/rows/x1`); await D.evaluate(c => showCircle(c, { tab: 'members' }), cid); await inCircle(D, cid); await reads(D); await clearT(D); await clearT(W);
  await quietDenied(async () => {
    await see(D); const a = of(await reads(D), 'rows'); await see(D); await sleep(400); const b = of(await reads(D), 'rows');
    check(a.includes('rows x1') && b.length > 0 && !b.includes('rows x1') && !(await dels(D)).length && (await marks()).includes(`${rec}_x1`), '그룹장이 열면 표지를 지우지 않고, 같은 실행에서 두 번 묻지 않음', [a, b]); check(!(await toasts(D)).length && !(await D.$('#view [role="alert"]')) && !(await posts(D)).includes('x1'), '화면에는 오류도 빈 카드도 없음');
    await dels(W); await see(W); await W.waitForFunction(() => window.__del.length > 0); await sleep(500); check(same(await dels(W), [`posts ${rec}_x1`]) && !(await marks()).includes(`${rec}_x1`) && !(await toasts(W)).length && !(await W.$('#view [role="alert"]')), '보통 멤버가 열면 표지가 없어지고 화면에는 아무 말이 없음');
  });

  /* ══════════ 바깥 주소를 적은 사진 ══════════ */
  const out = []; W.on('request', q => { if (q.url().includes('evil.example')) out.push(q.url()); });
  await post(rec, 'e1', 2, '바깥 주소를 적은 글', { 사진정보: info([['sh-evil', 0]], 'https://evil.example/pixel.png') }); await quietDenied(async () => { await see(W); await W.waitForFunction(k => PHOTO_GONE.has(k), {}, `${rec}/sh-evil`); });
  check((await posts(W))[0] === 'e1' && !out.length && !(await leaks(W, 'evil.example')) && (await text(W, `${card(rec, 'e1')} .slide`)) === '사진을 불러올 수 없어요', '사진 자리에 바깥 주소를 적은 글을 보기만 해도 그리로 접속하지 않음', out); await W.evaluate(() => window.scrollTo(0, 0)); await shots(W, 'wide-mix-nophoto'); await drop(`groups/${rec}/rows/e1`); await drop(`circles/${cid}/posts/${rec}_e1`);

  // 남의 사진 id 를 적어 둔 글: 그 글의 사진만 안 나오고, 진짜 사진은 그대로
  await photo(sec, 'sh-dup', 'dup1', 0); await post(sec, 'dup1', 4, '진짜 사진이 있는 글', { 사진정보: info([['sh-dup', 0]]) }); await post(rec, 'dup2', 2, '남의 사진 id 를 적은 글', { 사진정보: info([['sh-dup', 1]]) });
  await quietDenied(async () => { await see(W); await W.waitForFunction(s => (document.querySelector(`${s} .slide`) || { textContent: '' }).textContent.includes('불러올 수 없어요'), {}, card(rec, 'dup2')); }); await mid(W, sec, 'dup1'); const dup = await W.waitForFunction(s => { const i = document.querySelector(`${s} img[data-pid]`); return !!i && i.classList.contains('ok') && i.naturalWidth === 800; }, { timeout: 6000 }, card(sec, 'dup1')).then(() => true, () => false);
  check(dup && (await text(W, `${card(sec, 'dup1')} .slide`)) === '' && (await text(W, `${card(rec, 'dup2')} .slide`)) === '사진을 불러올 수 없어요', '남의 글의 사진 id 를 적어 둔 글이 있어도 진짜 글의 사진은 보임', [dup, await text(W, `${card(sec, 'dup1')} .slide`)]);
  for (const [g, id] of [[sec, 'dup1'], [rec, 'dup2']]) { await drop(`groups/${g}/rows/${id}`); await drop(`circles/${cid}/posts/${g}_${id}`); } await drop(`groups/${sec}/photos/sh-dup`); await W.evaluate(() => window.scrollTo(0, 0));
  // 내가 든 모임의 글이 들지 않은 모임의 열쇠(모임/사진)를 사진 id 로 적음: 그 모임에 같은 id 가 없든, 다른 그림이 있든 진짜 글의 사진은 그대로
  await photo(mine, 'sh-swap', 'key0', 1, siwoo); await post(mine, 'key0', 1, '다른 모임의 열쇠를 적은 글', { wide: false, uid: siwoo, 사진정보: info([[`${sec}/sh-none`, 1], [`${sec}/sh-swap`, 1]]) }); await post(mine, 'key1', 2, '하나 더', { wide: false, uid: siwoo, 사진정보: info([[`${sec}/sh-swap`, 1]]) }); await patch(`groups/${mine}`, { activity: { feed: new Date() } });
  await quietDenied(async () => { await see(W); await W.waitForSelector(card(mine, 'key0')); for (const id of ['key0', 'key1']) { await mid(W, mine, id); await sleep(500); } });
  for (const [id, pic, m] of [['key2', 'sh-none', 3], ['key3', 'sh-swap', 4]]) { await photo(sec, pic, id, 0); await post(sec, id, m, `진짜 글 ${pic}`, { 사진정보: info([[pic, 0]]) }); } await see(W); const real = [];
  for (const id of ['key2', 'key3']) { await mid(W, sec, id); await W.waitForFunction(s => { const i = document.querySelector(`${s} img[data-pid]`); return !!i && i.classList.contains('ok') && i.naturalWidth > 100; }, { timeout: 6000 }, card(sec, id)).catch(() => { }); real.push(await W.$eval(card(sec, id), e => `${e.querySelector('img[data-pid]').naturalWidth}${e.querySelector('.slide').textContent}`)); }
  check(same(real, ['800', '800']), '내가 든 모임의 글에 다른 모임의 사진 열쇠를 적어 두어도 그 모임의 진짜 사진이 보임', real);
  for (const [g, id] of [[mine, 'key0'], [mine, 'key1'], [sec, 'key2'], [sec, 'key3']]) { await drop(`groups/${g}/rows/${id}`); await drop(`circles/${cid}/posts/${g}_${id}`); } await patch(`groups/${mine}`, { activity: { feed: new Date() } }); await quietDenied(() => see(W));
  // 문서 이름이 될 수 없는 사진 id 를 적은 글 하나: 여러 번 다시 그려도 다른 사진을 받는 자리를 먹지 않음
  await post(rec, 'odd1', 2, '이상한 사진 id', { 사진정보: info([['x/', 0]]) }); await see(W); await mid(W, rec, 'odd1'); for (let i = 0; i < 6; i++) { await W.evaluate(() => render()); await sleep(150); }
  await photo(sec, 'sh-odd', 'odd2', 0); await post(sec, 'odd2', 3, '그다음 사진', { 사진정보: info([['sh-odd', 0]]) }); await see(W); await mid(W, sec, 'odd2'); const odd = await W.waitForFunction(s => { const i = document.querySelector(`${s} img[data-pid]`); return !!i && i.classList.contains('ok') && i.naturalWidth === 800; }, { timeout: 6000 }, card(sec, 'odd2')).then(() => true, () => false);
  check(odd && await W.evaluate(() => PQ.active === 0), '이상한 사진 id 를 적은 글을 여러 번 그려도 다른 글의 사진을 받음', [odd, await W.evaluate(() => [PQ.active, PQ.wait.length])]);
  for (const [g, id] of [[rec, 'odd1'], [sec, 'odd2']]) { await drop(`groups/${g}/rows/${id}`); await drop(`circles/${cid}/posts/${g}_${id}`); } await W.evaluate(() => window.scrollTo(0, 0));

  /* ══════════ 못 읽음: 들지 않은 모임의 글만 · 둘 다 · 표지 ══════════ */
  await quietDenied(() => see(W)); const base = await posts(W); await reads(W); await W.evaluate(() => window.__bad.set('rows w1', 'unavailable')); await see(W); await sleep(200);
  const err = p => p.evaluate(() => { const e = document.querySelector('#view [data-key="mx-err"]'); return e && `${e.textContent}|${document.querySelectorAll('#view [role="alert"]').length}`; });
  check((await err(W)) === '다른 모임의 글을 불러오지 못했어요.다시 시도|1' && same(await posts(W), base), '들지 않은 모임의 글 하나를 못 읽으면 한 줄로 알리고 보던 글은 그대로', [await err(W), await posts(W)]); await reads(W); for (let i = 0; i < 5; i++) { await W.evaluate(() => render()); await sleep(150); } check(!(await reads(W)).length, '화면을 다시 그려도 되풀이해 묻지 않음'); await W.evaluate(() => window.scrollTo(0, 0)); await shots(W, 'wide-mix-err'); await wideOk(W, '그룹 [피드] 칸(못 읽음)');
  await W.evaluate(() => window.__bad.clear()); await tap(W, '#view [data-key="mx-err"] [data-action="mix-retry"]'); await W.waitForFunction(() => !document.querySelector('#view [data-key="mx-err"]')); await calm(W); r = await reads(W); check(same(await posts(W), base) && same(r, ['rows w1']), '‘다시 시도’는 못 읽은 글만', r);
  await W.evaluate(g => { window.__bad.set('marks', 'unavailable'); window.__bad.set('feed ', 'unavailable'); CR.mix.gap = 0; const f = loadLS('cmix', {}).f; f[g].at -= 61 * 60000; saveLS('cmix', { ...loadLS('cmix', {}), f }); }, mine); await see(W); check((await err(W)) === '일부 글을 불러오지 못했어요.다시 시도|1' && same(await posts(W), base), '내 모임의 글까지 못 읽으면 ‘일부 글을’, 있던 글은 그대로', [await err(W), await posts(W)]);
  await W.evaluate(() => window.__bad.clear()); await tap(W, '#view [data-key="mx-err"] [data-action="mix-retry"]'); await W.waitForFunction(() => !document.querySelector('#view [data-key="mx-err"]')); await calm(W); check(same(await posts(W), base), '다시 시도하면 모두');
  // 처음부터 표지를 못 읽음: 든 모임이 없는 사람은 가운데에, 있는 사람은 자기 모임의 글과 한 줄
  await J.evaluate(() => { window.__bad.set('marks', 'unavailable'); CR.wide = newWide(S.circle); }); await see(J); check((await text(J, '#view .empty')) === '글을 불러오지 못했어요다시 시도' && !(await J.$('#view [data-key="mx-err"]')), '보여 줄 글이 하나도 없이 못 읽으면 가운데에', await text(J, '#view')); await J.evaluate(() => window.__bad.clear()); await tap(J, '#view .empty [data-action="mix-retry"]'); await J.waitForSelector(card(sec, 'w1')); check(true, '다시 시도하면 글이 나옴');
  await W.evaluate(() => { window.__bad.set('marks', 'unavailable'); CR.wide = newWide(S.circle); }); await see(W); check(same(await posts(W), ['m1', 'm2', 'm3']) && (await err(W)) === '다른 모임의 글을 불러오지 못했어요.다시 시도|1', '표지를 못 읽어도 내 모임의 글은 보임', [await posts(W), await err(W)]); await W.evaluate(() => window.__bad.clear()); await see(W, { fresh: false }); check(same(await posts(W), base) && !(await err(W)), '칸을 다시 열면 다시 물어봄');

  /* ══════════ 그 모임에 들어감 · 나온 글쓴이 ══════════ */
  await quietDenied(async () => { check((await W.evaluate(g => ensurePhoto('sh-n', g), sec)) === null && await W.evaluate(() => PHOTO_GONE.has('sh-n')), '모임만 글의 사진은 물어도 거절'); });
  await patch(`groups/${sec}`, { memberUids: [yunseo, siwoo], people: { [yunseo]: { name: 'Yunseo', photo: '' }, [siwoo]: { name: 'Siwoo', photo: '' } }, activity: { feed: new Date() } }); await W.waitForFunction(g => isJoined(g), {}, sec); await W.waitForFunction(s => !!document.querySelector(`${s} [data-action="mix-post"]`), {}, card(sec, 'w1')); await calm(W); v = await look(W, sec, 'w1');
  check((await W.$$(card(sec, 'w1'))).length === 1 && v.from === SECRET && v.btns.endsWith('모임에서 보기') && v.tag === '그룹 전체' && (await posts(W)).includes('n1') && new Set(await posts(W)).size === (await posts(W)).length, '그 모임에 들면 같은 글이 한 장이고 모임 이름과 ‘모임에서 보기’가 생김, 모임만 글도 보임', [v, await posts(W)]);
  await tap(W, `${card(sec, 'w1')} .post-more[data-action="mix-post"]`); await W.waitForFunction(g => !S.hub && S.trip === g && !!document.querySelector('#post-w1'), {}, sec); await W.waitForFunction(() => { const i = document.querySelector('#view img[data-pid="sh-n"]'); if (i) i.scrollIntoView({ block: 'center' }); return ['sh-p1', 'sh-n'].every(id => { const e = document.querySelector(`#view img[data-pid="${id}"]`); return e && e.classList.contains('ok') && e.naturalWidth > 100; }); }, { polling: 200 }); check(true, '그 모임의 피드에서 사진이 나옴. 들기 전에 거절된 사진도'); const inDb = await W.evaluate(async k => { const u = await ensurePhoto(k, k.split('/')[0]); const db = await new Promise((ok, no) => { const q = indexedDB.open('uritrip-photos'); q.onsuccess = () => ok(q.result); q.onerror = no; }), keys = await new Promise((ok, no) => { const q = db.transaction('p').objectStore('p').getAllKeys(); q.onsuccess = () => ok(q.result); q.onerror = no; }); db.close(); return [!!u, keys.includes('sh-n'), keys.filter(x => String(x).includes('/'))]; }, `${sec}/sh-p2`); check(same(inDb, [true, true, []]), '들기 전의 열쇠로 물은 사진은 든 뒤에도 이 기기의 보관에 안 들어감', inDb); await W.goBack(); await inCircle(W, cid, 'feed');
  await patch(`groups/${rec}`, { owner: dasom, memberUids: [dasom], people: { [dasom]: { name: 'Dasom', photo: '' } } }); await Y.waitForFunction(g => !groupById(g), {}, rec); await Y.evaluate(c => showCircle(c, { tab: 'members' }), cid); await inCircle(Y, cid); await see(Y); v = await look(Y, rec, 'w4'); check(v.who === 'Yunseo' && v.btns.startsWith('Yunseo의 글 메뉴'), '모임에서 나온 글쓴이에게 자기 글의 메뉴', v);
  await tap(Y, `${card(rec, 'w4')} [data-action="wide-menu"]`); await sheetReady(Y, '.ov.open [data-m="down"]'); await tap(Y, '.ov.open [data-m="down"]'); await say(Y, '그룹에서 내릴까요?'); await press(Y, '내리기'); await hasToast(Y, '그룹에서 내렸어요.'); await Y.waitForFunction(s => !document.querySelector(s), {}, card(rec, 'w4')); check((await doc(`groups/${rec}/rows/w4`)).폭 === '', '나온 글쓴이도 그룹에서 자기 글을 내림');

  /* ══════════ 피드를 끈 내 모임의 그룹 전체 글 ══════════ */
  await quietDenied(async () => { await patch(`groups/${mine}`, { modules: ['plan'] }); await W.waitForFunction(g => !hasMod(groupById(g), 'feed'), {}, mine); await calm(W); await W.waitForSelector(`${card(mine, 'm2')} [data-action="wide-menu"]`); }); v = await look(W, mine, 'm2');
  check(v.from === '우리 산책' && v.tag === '그룹 전체' && v.btns === 'Siwoo의 글 메뉴' && !(await posts(W)).includes('m1'), '피드를 끈 내 모임: 그룹 전체 글만 남고 ‘모임에서 보기’ 대신 글 메뉴', v); await patch(`groups/${mine}`, { modules: ['plan', 'feed'] }); await W.waitForFunction(s => !!document.querySelector(`${s} [data-action="mix-post"]`), {}, card(mine, 'm2')); await calm(W); check((await W.$$(card(mine, 'm2'))).length === 1, '다시 켜면 한 장으로 돌아옴');
  await patch(`groups/${mine}`, { modules: ['plan'] }); await W.waitForSelector(`${card(mine, 'm2')} [data-action="wide-menu"]`); await calm(W); await tap(W, `${card(mine, 'm2')} [data-action="wide-menu"]`); await sheetReady(W, '.ov.open [data-m="down"]'); await tap(W, '.ov.open [data-m="down"]'); await say(W, '그룹에서 내릴까요?'); await clearT(W); await press(W, '내리기'); await hasToast(W, '그룹에서 내렸어요.'); await W.waitForFunction(s => !document.querySelector(s), {}, card(mine, 'm2')); check((await doc(`groups/${mine}/rows/m2`)).폭 === '', '거기서 내릴 수 있음'); await patch(`groups/${mine}`, { modules: ['plan', 'feed'] }); await W.waitForFunction(g => hasMod(groupById(g), 'feed'), {}, mine);

  /* ══════════ 열 개씩 · 죽은 표지가 섞임 · 안전선 · 하루 빠른 시계 ══════════ */
  const c2 = await circle('글이 많은 그룹', [dasom, yunseo, siwoo]), many = await mk(Y, '글 많은 모임', { c: c2, open: 'card' }), own = await mk(W, '시우의 모임', { c: c2 }), n2 = i => String(i).padStart(2, '0');
  await Promise.all([...Array.from({ length: 12 }, (_, i) => patch(`circles/${c2}/posts/${many}_d${n2(i)}`, { gid: many, post: `d${n2(i)}`, uid: yunseo, at: min(1 + i) })), ...Array.from({ length: 13 }, (_, i) => post(many, `l${n2(i + 1)}`, 20 + i * 10, `열린 글 ${i + 1}`, { c: c2, clock: i === 3 ? 50 - 1440 : i === 5 ? 9000 : 20 + i * 10 })), post(own, 'o1', 55, '사이에 낀 내 모임의 글', { wide: false, uid: siwoo }), post(own, 'o2', 135, '오래된 내 모임의 글', { wide: false, uid: siwoo })]); await patch(`groups/${own}`, { activity: { feed: new Date() } });
  await quietDenied(async () => { await reads(W); await dels(W); await see(W, { c: c2, fresh: false }); }); r = await reads(W); v = await posts(W); const L = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `l${n2(a + i)}`);
  check(same(v, [...L(1, 4), 'o1', ...L(5, 10)]) && (await next(W)) === '더 보기' && of(r, 'marks').length === 2 && of(r, 'rows').length === 22, '표지 스물다섯 중 열둘이 죽어 있어도 열린 글 열 개가 찰 때까지 이어 읽음. 아직 확인하지 않은 표지보다 오래된 내 모임의 글은 먼저 나오지 않음', [v, r.length]);
  check(/^5\d분 전$/.test((await look(W, many, 'l04')).time) && v.indexOf('l04') === 3 && v.indexOf('l06') === 6, '글쓴이 폰의 시계가 하루 빠르거나 며칠 늦어도 자리와 때는 서버의 것', await look(W, many, 'l04')); await W.evaluate(() => document.querySelector('#view [data-key="mx-next"]').scrollIntoView({ block: 'center' }));
  await more(W); check(same(await posts(W), [...v, 'l11', 'l12', 'o2', 'l13']) && (await next(W)) === null && same(of(await reads(W), 'rows'), ['rows l11', 'rows l12', 'rows l13']), '‘더 보기’: 남은 표지만 읽고, 오래된 내 글이 제자리에 들어감. 보던 글은 그대로', await posts(W));
  check(await W.evaluate(() => { const a = document.activeElement; return !!a && !!a.closest('[data-key$="-l11"]'); }), '초점은 새로 보인 첫 글로'); await W.waitForFunction(() => window.__del.length === 12, { timeout: 20000 }).catch(() => {}); await sleep(500); check((await marks(c2)).length === 13, '죽은 표지 열둘이 치워짐', (await marks(c2)).length);
  // ‘더 보기’를 못 읽음
  await W.evaluate(() => { CR.wide = newWide(S.circle); }); await see(W, { c: c2 }); v = await posts(W); await W.evaluate(() => window.__bad.set('rows l12', 'unavailable')); await reads(W); await tap(W, '#view [data-action="mix-next"]'); await W.waitForSelector('#view [data-key="mx-next"] [role="alert"]'); await sleep(300);
  check((await next(W)) === '글을 더 불러오지 못했어요.다시 시도' && !(await err(W)) && v.every((x, i, a) => a.indexOf(x) === i) && !(await posts(W)).includes('o2') && (await posts(W)).includes('l10'), '‘더 보기’ 중에 하나를 못 읽으면 그 자리에만 알리고, 그보다 오래된 글은 아직 보이지 않음', await posts(W)); await W.evaluate(() => window.__bad.clear()); await tap(W, '#view [data-key="mx-next"] [data-action="mix-next"]'); await W.waitForSelector(card(many, 'l12')); await calm(W); check(same(await posts(W), [...v, 'l11', 'l12', 'o2', 'l13']) && !(await W.$('#view [role="alert"]')), '다시 누르면 빠진 글도 두 번 나온 글도 없음', await posts(W));
  // 예순다섯이 모두 죽음
  const c3 = await circle('조용해진 그룹', [dasom, yunseo, siwoo]), quiet = await mk(Y, '조용한 모임', { c: c3 }); await Promise.all([...Array.from({ length: 65 }, (_, i) => patch(`circles/${c3}/posts/${quiet}_q${n2(i)}`, { gid: quiet, post: `q${n2(i)}`, uid: yunseo, at: min(1 + i) })), post(quiet, 'last', 200, '맨 뒤의 글', { c: c3 })]);
  await quietDenied(async () => { await reads(D); await see(D, { c: c3, fresh: false }); r = await reads(D); check(of(r, 'rows').length === 60 && of(r, 'marks').length === 3 && (await text(D, '#view [data-key="mx-dig"]')) === '아직 보여 줄 글을 찾지 못했어요' && (await next(D)) === '더 보기' && !(await D.$('#view .empty')), '예순다섯이 죽어 있으면 예순에서 멈추고 ‘더 보기’. 비었다고 하지 않음', [r.length, await text(D, '#view')]); await shots(D, 'wide-mix-none'); await more(D); check(same(await posts(D), ['last']) && (await next(D)) === null && (await marks(c3)).length === 66, '이어 읽어 맨 뒤의 글을 찾음. 그룹장의 앱은 표지를 하나도 지우지 않음', await posts(D)); });

  /* ══════════ 비었을 때 · 글쓰기 버튼 ══════════ */
  const c4 = await circle('막 만든 그룹', [dasom, yunseo, siwoo]); await see(D, { c: c4 }); check((await text(D, '#view .empty')) === '이 그룹에서 함께하는 모임이 아직 없어요새 모임' && await D.evaluate(() => document.querySelector('#fab').hidden), '든 모임도 글도 없는 그룹: 쓸 모임이 없으니 ‘글쓰기’도 없음', await text(D, '#view'));
  const b1 = await mk(W, '새벽 산책', { c: c4 }); await see(W, { c: c4 }); check((await text(W, '#view .empty')) === '아직 올라온 글이 없어요모임에 올린 글과 그룹 전체 글이 여기에 모여요.' && await W.evaluate(() => { const f = document.querySelector('#fab'); return !f.hidden && f.textContent === '글쓰기'; }), '모임은 있고 글이 없음', await text(W, '#view .empty')); await shots(W, 'wide-mix-empty'); await shotsAt(W, 'wide-mix-empty', 360, 640);
  const TA = '.ov.open textarea[name="text"]', cmp = p => p.evaluate(() => { const o = document.querySelector('.ov.open'), w = o.querySelector('.cmp-who'); return { t: o.querySelector('h3').textContent, who: w.querySelector('div') ? [...w.querySelector('div').childNodes].map(x => x.textContent).join('|') : w.textContent, on: [...o.querySelectorAll('[data-width]')].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(), ok: o.querySelector('[data-ok]').textContent }; });
  await tap(W, '#fab'); await sheetReady(W, TA); v = await cmp(W); check(v.who === 'Siwoo|새벽 산책' && v.on === '모임만*,그룹 전체' && v.ok === '올리기' && await W.evaluate(g => !S.hub && S.trip === g && S.tab === 'feed', b1), '쓸 모임이 하나면 묻지 않고 그 모임의 피드 위에 새 글 창. 창 안에 모임 이름, 처음은 모임만', v); await wideOk(W, '새 글 창(그룹에서)'); await shots(W, 'wide-write-from'); await shotsAt(W, 'wide-write-from', 360, 640);
  await W.goBack(); await W.waitForFunction(() => !overlays.length); await sleep(400); check(await W.evaluate(g => !S.hub && S.trip === g && S.tab === 'feed', b1), '뒤로: 창 → 모임의 피드'); await clearT(W); await W.goBack(); await inCircle(W, c4, 'feed'); await sleep(300); check(await W.evaluate(() => document.activeElement === document.querySelector('#fab')), '한 번 더: 그룹의 [피드], 초점은 ‘글쓰기’');
  const past = await mk(W, '지난 여행', { c: c4, kind: 'trip', more: { 시작일: '2026-02-01', 종료일: '2026-02-02' } }), shut = await mk(W, '피드 끈 모임', { c: c4, more: { modules: ['plan'] } }), kept = await mk(W, '보관한 모임', { c: c4 }), look2 = await mk(W, '보기만 하는 모임', { c: c4 }); await patch(`groups/${look2}`, { owner: yunseo, memberUids: [yunseo, siwoo], viewers: [siwoo] }); await W.waitForFunction(g => isViewer(groupById(g)), {}, look2); await W.evaluate(g => setArchived(groupById(g), true), kept); await W.waitForFunction(() => S.pending === 0); check(await W.evaluate(g => !hasMod(groupById(g), 'feed'), shut), '피드를 끈 모임 준비');
  await see(W, { c: c4 }); await tap(W, '#fab'); await sheetReady(W, '.ov.open .set-row'); v = await W.evaluate(() => { const o = document.querySelector('.ov.open'); return [o.querySelector('h3').textContent, ...[...o.querySelectorAll('.set-row')].map(e => `${e.querySelector('.t').textContent}|${e.querySelector('.d').textContent}`)]; }); check(v.length === 3 && v[0] === '어느 모임에 쓸까요?' && v[1].startsWith('새벽 산책|') && /^지난 여행\|(\d{4}년 )?2월 1일/.test(v[2]), '둘이면 먼저 물음: 지난 모임은 있고 피드를 끈 모임 · 보관한 모임 · 보기만 하는 모임은 없음', v); await shots(W, 'wide-write-pick'); await wideOk(W, '어느 모임에 쓸까요');
  await tap(W, `.ov.open [data-m="${past}"]`); await sheetReady(W, TA); v = await cmp(W); check(v.who === 'Siwoo|지난 여행', '고른 모임의 새 글 창', v); await W.type(TA, '지난 여행을 떠올리며'); await tap(W, '.ov.open [data-width="circle"]'); await sleep(150); await tap(W, '.ov.open [data-ok]'); await hasToast(W, '그룹 전체에 올렸어요.'); await W.waitForFunction(() => S.pending === 0 && !overlays.length && !UP.size);
  await W.goBack(); await inCircle(W, c4, 'feed'); await calm(W); const nw = (await restList(`groups/${past}/rows`)).map(d => ({ id: d.name.split('/').pop(), ...fields(d) })).find(x => x.본문 === '지난 여행을 떠올리며'); await W.waitForSelector(card(past, nw.id)); check(nw.폭 === c4 && (await marks(c4)).includes(`${past}_${nw.id}`) && (await look(W, past, nw.id)).tag === '그룹 전체', '올린 글이 그룹의 [피드]에', nw);
  await Y.waitForFunction(c => !!circleById(c), {}, c4); await see(Y, { c: c4 }); check((await look(Y, past, nw.id)).from === '비공개 모임' && (await look(Y, past, nw.id)).who === 'Siwoo', '다른 멤버의 [피드]에도');

  /* ══════════ 확인 창의 한 문장 ══════════ */
  await see(D, { c: c4 }); await tap(D, '#view [data-ct="members"]'); await inCircle(D, c4); const kick = async uid => { await D.evaluate((c, u, n) => { kickFromCircle(c, u, n); }, c4, uid, names[uid]); const s = await say(D, '내보낼까요?'); await press(D, '취소'); await sleep(450); return s; };
  const k1 = await kick(siwoo), k2 = await kick(yunseo), KEEP = ' 그룹 전체로 올린 글은 남아요. 피드에서 내릴 수 있어요.'; check(k1.includes(`함께하는 모임은 그대로예요.${KEEP}`) && !k2.includes('그룹 전체로') && k2.includes('함께하는 모임은 그대로예요.'), '내보내기: 그룹 전체 글을 받아 둔 사람에게만 글이 남는다는 문장', [k1, k2]);
  const shutAsk = async c => { await D.evaluate(c => { closeCircleAsk(c); }, c); const s = await say(D, '지울까요?'); await press(D, '취소'); await sleep(450); return s; }; const s1 = await shutAsk(c4); await see(D, { c: cid }); const c5 = await circle('글 없는 그룹', [dasom, yunseo, siwoo]); await see(D, { c: c5 }); const s2 = await shutAsk(c5); check(s1.includes(' 그룹 전체로 올린 글은 그 모임의 멤버만 보게 돼요.') && !s2.includes('그룹 전체로') && !/[·•—–!]/.test(k1 + s1), '그룹 지우기: 받아 둔 글이 있을 때만 한 문장', [s1, s2]);

  /* ══════════ 그룹에서 빠지면 메모리에서 지움 ══════════ */
  await patch(`circles/${cid}`, { admins: [] }); await post(rec, 'z1', 3, '사진 글', { uid: yunseo, 사진정보: info([['sh-z', 0]]) }); await photo(rec, 'sh-z', 'z1', 0); await quietDenied(() => see(J)); await J.waitForFunction(k => PHOTO_URL.has(k), {}, `${rec}/sh-z`); await sleep(500); await dels(J); await reads(J); await quietDenied(async () => { await patch(`circles/${cid}`, { memberUids: [dasom, yunseo, siwoo] }); await J.waitForFunction(c => !circleById(c), {}, cid); await sleep(800); });
  check(await J.evaluate(k => !CR.wide.list.length && !CR.wide.cid && !PHOTO_URL.has(k) && !CR.widePics.size, `${rec}/sh-z`) && !(await text(J, '#view')).includes('사진 글') && !(await dels(J)).length, '그룹에서 빠지면 받아 둔 글과 사진이 메모리에서 지워지고, 그사이의 거절을 죽은 표지로 보지 않음', await J.evaluate(() => [CR.wide.list.length, CR.wide.cid, [...PHOTO_URL.keys()], [...CR.widePics], window.__del, document.querySelector('#view').textContent.slice(0, 200)]));

  /* ══════════ 내리려는 사이에 내가 그룹에서 빠짐: 글이 열려 있는데 내렸다고 하지 않음 ══════════ */
  await patch(`circles/${cid}`, { memberUids: [dasom, yunseo, siwoo, jieun], admins: [jieun] }); await J.waitForFunction(c => isCircleRun(circleById(c)), {}, cid); await J.evaluate(c => showCircle(c, { tab: 'members' }), cid); await inCircle(J, cid); await quietDenied(() => see(J)); await mid(J, rec, 'z1'); await tap(J, `${card(rec, 'z1')} [data-action="wide-menu"]`); await sheetReady(J, '.ov.open [data-m="down"]'); await tap(J, '.ov.open [data-m="down"]'); await say(J, '그룹에서 내릴까요?');
  await J.evaluate(() => { CR.off(); }); await patch(`circles/${cid}`, { memberUids: [dasom, yunseo, siwoo], admins: [] }); await clearT(J); await quietDenied(async () => { await press(J, '내리기'); await J.waitForFunction(() => document.querySelector('#toasts').textContent.length > 0); await sleep(500); });
  check((await toasts(J)).join() === '내리지 못했어요. 다시 시도해 주세요.' && (await doc(`groups/${rec}/rows/z1`)).폭 === cid && !!(await J.$('.ov.open [data-ok]:not(:disabled)')), '내보내진 줄 모르고 내리면 실패로 알리고 창은 그대로, 글은 열린 채', [await toasts(J), (await doc(`groups/${rec}/rows/z1`)).폭]);
  await patch(`groups/${rec}/rows/z1`, { 폭: '' }); await quietDenied(async () => { check(await Y.evaluate((g, c) => narrowNow(g, 'z1', c, '실패'), rec, cid), '모임을 나온 글쓴이(그룹에는 남음): 이미 닫힌 글이면 된 것으로'); });
  for (const c of [ctxD, ctxY, ctxW, ctxJ]) await c.close();
}
/* ══════════════════ ㉒ 글의 폭(6단계) ③ 새 글 점과 마무리: 그룹 줄과 [피드] 칸의 점 · 본 때 · 모집 점과 함께 · 읽기 수 · 못 읽음 · 도움말과 개인정보 · 내보내짐과 로그아웃 · 그룹 없는 계정과 데모 ══════════════════
 * 지안(Jian, 그룹장 · 모임에 안 듦) · 하율(Hayul, 보통 멤버. 점을 보는 사람) · 소희(Sohui, 글쓴이 · 모임들의 주인) · 태양(Taeyang, 그룹 없음). 읽는 표지는 가장 새것 다섯 장 */
async function sweeps(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, closeSheets, hasToast, helpText, text, shots, shotsAt, noSideScroll, restList, sleep, quietDenied } = h;
  const { patch, doc, until, inCircle } = kit(h);
  const { drop, raw, clearT, toasts, login, chip, press } = formKit(h);
  const { names, moim, say } = putKit(h);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), clean = t => !/[·•—–!]/.test(t), CIR = '저녁 산책회', TA = '.ov.open textarea[name="text"]';
  const home = async p => { await closeSheets(p); await p.waitForFunction(() => !backDone); while (!(await p.evaluate(() => S.hub && !S.circle))) { const at = await p.evaluate(() => `${S.hub}|${S.circle}`); await tap(p, '#back'); await p.waitForFunction(a => `${S.hub}|${S.circle}` !== a, {}, at); } await onHub(p); };
  const both = async (p, name) => { await clearT(p); await shots(p, name); await shotsAt(p, name, 360, 640); };
  const write = async p => { await p.waitForFunction(() => !S.hub && S.tab === 'feed' && !!document.querySelector('#fab:not([hidden])')); await tap(p, '#fab'); await sheetReady(p, TA); };
  /** 보내는 요청의 내용으로 봄: 표지를 묻는 것과 표지를 쓰는 것 */
  const wire = p => { const l = []; p.on('request', r => { const b = decodeURIComponent((r.postData() || '').replace(/\+/g, ' ').replace(/%(?![0-9a-f]{2})/gi, '')); if (/:(8080|9099)\//.test(r.url())) l.push(b); }); return l; }, hits = l => l.filter(b => /"collectionId":"posts"|\/circles\/[^/"]+\/posts\//.test(b)).length;

  /* ══════════ 그룹이 없는 계정과 데모: 표지 읽기 0 · 쓰기 0 (켤 때부터) ══════════ */
  const [T, taeyang, ctxT] = await login('taeyang'), tWire = wire(T); await T.reload({ waitUntil: 'domcontentloaded' }); await signedIn(T); await onHub(T); await T.waitForFunction(() => CR.loaded && CR.reqsLoaded && CR.onHub); names[taeyang] = 'Taeyang';
  const solo = await moim(T, '혼자 걷기'); await moim(T, '혼자 뛰기'); await T.evaluate(g => openGroup(g, { tab: 'feed' }), solo); await write(T); check(!(await T.$('.ov.open [data-width]')), '그룹 없는 모임의 새 글 창에는 고르기가 없음'); await both(T, 'wide-none'); await T.type(TA, '혼자 쓴 글'); await tap(T, '.ov.open [data-ok]'); await until(async () => (await restList(`groups/${solo}/rows`)).length === 1, '글'); await T.waitForFunction(() => S.pending === 0 && !UP.size && !overlays.length);
  await home(T); await T.evaluate(() => { crBack(); crOnline(); }); await sleep(1000);
  check(tWire.length > 0 && hits(tWire) === 0 && !('postSeen' in (await raw(`users/${taeyang}`))) && !(await T.$('#view .cir-row')), '그룹이 없는 계정: 켜서 글을 올리고 돌아오고 다시 연결돼도 표지 읽기와 쓰기 0, 계정 문서에 본 때도 없음', [tWire.length, hits(tWire)]);
  const ctxX = await browser.createBrowserContext(), X = await open(ctxX, `${BASE}?demo`, 'X'), xWire = wire(X); await X.reload({ waitUntil: 'domcontentloaded' }); await X.waitForFunction(() => S.landed && !!document.querySelector('#view')); await X.evaluate(() => { render(); crBack(); crOnline(); refreshNews(); }); await sleep(600);
  check(await X.evaluate(() => MODE !== 'live' && !CR.newsJob && !Object.keys(CR.news).length) && xWire.length === 0, '데모: 서버로 가는 요청이 하나도 없음', xWire.length); await ctxX.close();

  /* ══════════ 그룹과 모임: 소희의 비공개 모임(하율은 안 듦) · 하율도 든 소희의 모임 ══════════ */
  const [[J, jian, ctxJ], [H, hayul, ctxH], [O, sohui, ctxO]] = [await login('jian'), await login('hayul'), await login('sohui')];
  Object.assign(names, { [jian]: 'Jian', [hayul]: 'Hayul', [sohui]: 'Sohui' });
  const cid = await J.evaluate(n => createCircle(n), CIR), base = `circles/${cid}`; await patch(base, { memberUids: [jian, hayul, sohui] });
  for (const p of [H, O]) await p.waitForFunction(c => !!circleById(c), {}, cid);
  const mk = async (이름, members = [sohui]) => { const id = await moim(O, 이름, members); await patch(`groups/${id}`, { circle: cid, circleNo: 1, circleName: CIR }); await O.waitForFunction((g, c) => groupById(g).circle === c, {}, id, cid); if (members.includes(hayul)) await H.waitForFunction((g, c) => isJoined(g) && groupById(g).circle === c, {}, id, cid); return id; };
  await moim(H, '혼자 산책'); const sec = await mk('비밀 산책'), ours = await mk('같이 산책', [sohui, hayul]);
  const marks = async () => (await restList(`${base}/posts`)).map(d => ({ id: d.name.split('/').pop(), at: new Date(d.fields.at.timestampValue).getTime() })), seenOf = async (f, u = hayul) => { const d = await raw(`users/${u}`), m = d && d[f] && d[f].mapValue.fields && d[f].mapValue.fields[cid]; return m ? Number(m.integerValue) : null; }, seen = () => seenOf('postSeen');
  let at = 0; const tick = () => new Date(at += 1000), iso = d => `${new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 19)}+09:00`;
  /** 남의 앱이 올린 것처럼 글과 표지를 심음. dead: 글 없는 표지 · wide: false 모임만 글 */
  const post = async (g, id, 본문, { by = sohui, dead = false, wide = true, d = tick(), ...o } = {}) => {
    if (!dead) await patch(`groups/${g}/rows/${id}`, { tab: '피드', uid: by, 작성자: '옛 이름', 작성시각: iso(d), 본문, 사진정보: '', 좋아요: [], 토픽: '', ...(wide ? { 폭: cid, 폭번: 1 } : {}), ...o });
    if (wide) await patch(`${base}/posts/${g}_${id}`, { gid: g, post: id, uid: by, at: d }); if (g === ours) await patch(`groups/${g}`, { activity: { feed: d } }); return d.getTime();
  };
  const recruit = async (id, name) => { const d = tick(); await patch(`${base}/meets/${id}`, { name, kind: 'meetup', date: '2031-05-01', end: '2031-05-01', nextDate: '', last: '2031-05-01', count: 3, open: 'ask', max: 0, until: 0, born: d, at: d }); return d.getTime(); };
  /** 5분이 지난 뒤 내 모임에 다시 들어온 것으로 */
  const again = async p => { await home(p); await p.waitForFunction(() => !CR.newsJob); await p.evaluate(() => { for (const n of Object.values(CR.news)) n.at = 0; CR.onHub = false; render(); }); await p.waitForFunction(() => !CR.newsJob && CR.onHub); await sleep(200); };
  const parts = (p, s) => p.$eval(s, b => `${[...b.children].map(e => e.className || e.tagName.toLowerCase()).join('+')}|${b.getAttribute('aria-label') || ''}`), chipOf = p => parts(p, chip(cid)), tabOf = (p, t = 'feed') => parts(p, `#view [data-ct="${t}"]`);
  const OFF = `b|${CIR} 그룹 열기`, ON = `b+ndot|${CIR} 그룹 열기, 새 글 있음`, BOTH = `b+ndot|${CIR} 그룹 열기, 새 모집과 새 글 있음`, MEET = `b+ndot|${CIR} 그룹 열기, 새 모집 있음`, TON = 'ndot|피드, 새 글 있음';
  const show = async (p, tab) => { await p.evaluate((c, t) => showCircle(c, { tab: t }), cid, tab); await inCircle(p, cid, tab); await sleep(250); };
  const calm = p => p.waitForFunction(() => S.circleTab === 'feed' && ![...CR.mix.busy.keys()].some(k => k.startsWith('feed|')) && !CR.mix.next.size && !CR.wide.next && !CR.wide.job && (CR.wide.at > 0 || CR.wide.err) && ![...mixWant(curCircle(), 'feed')].some(id => !CR.mix.feed.has(id) || CR.mix.feed.get(id).st === 'wait'));
  /** 그룹 화면에서 [피드] 칸을 누름 */
  const feed = async p => { await tap(p, '#view [data-ct="feed"]'); await inCircle(p, cid, 'feed'); await calm(p); await sleep(200); }, card = (g, id) => `#view [data-key="mxp-${g}-${id}"]`;
  /** 표지 질의를 셈: dot 점의 다섯 장 · list [피드]의 표지. me 내 계정 문서 읽기 · w 본 때 쓰기. __badD · __badL: 실패시킴 */
  const watch = p => p.evaluate(() => {
    const real = FB.F, tag = new WeakMap(), q0 = markQuery; window.__n = { dot: 0, list: 0, me: 0, w: 0 }; window.__badD = window.__badL = false;
    markQuery = (c, cur, n) => { const q = q0(c, cur, n); tag.set(q, n === 5 ? 'dot' : 'list'); return q; };
    FB.F = { ...real, getDocsFromServer: async q => { const t = tag.get(q); if (t) { window.__n[t]++; if (t === 'dot' ? window.__badD : window.__badL) throw Object.assign(new Error('일부러'), { code: 'unavailable' }); } return real.getDocsFromServer(q); },
      getDocFromServer: r => { if (r.path === `users/${myUid()}`) window.__n.me++; return real.getDocFromServer(r); }, setDoc: (r, d, ...a) => { if (d && d.postSeen) window.__n.w++; return real.setDoc(r, d, ...a); } };
  }), cnt = p => p.evaluate(() => { const n = window.__n; window.__n = { dot: 0, list: 0, me: 0, w: 0 }; return [n.dot, n.list, n.me, n.w].join(); });

  /* ══════════ 켜짐: 앱에서 그룹 전체로 올린 글 ══════════ */
  await again(H); check((await chipOf(H)) === OFF, '글이 없으면 점도 없음', await chipOf(H));
  await O.evaluate(g => openGroup(g, { tab: 'feed' }), sec); await write(O); await O.waitForSelector('.ov.open [data-width]'); await both(O, 'wide-pick'); await tap(O, '.ov.open [data-width="circle"]'); await sleep(150); await both(O, 'wide-pick-on'); await shotsAt(O, 'wide-pick-on', 430, 932);
  await O.type(TA, '노을이 예뻤던 저녁'); await O.setViewport({ width: 360, height: 380, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(250); const keys = await O.$eval('.ov.open [data-ok]', e => { const r = e.getBoundingClientRect(); return { t: e.textContent, ok: r.bottom <= innerHeight + 1 && r.top >= 0 && e.scrollWidth <= e.clientWidth + 1 }; }); check(keys.t === '그룹에 올리기' && keys.ok, '글자판이 올라온 높이에서도 버튼 글이 잘리지 않고 보임', keys); await shotsAt(O, 'wide-pick-keys', 360, 380);
  await tap(O, '.ov.open [data-help="post-wide"]'); await sleep(400); await shotsAt(O, 'wide-help', 360, 640); await O.goBack(); await O.waitForFunction(() => overlays.length === 1 && !backDone); await sleep(300); await clearT(O); await tap(O, '.ov.open [data-ok]'); await hasToast(O, '그룹 전체에 올렸어요.');
  const m1 = (await marks())[0]; at = m1.at; await again(H); check((await chipOf(H)) === ON && !(await toasts(H)).length, '남이 그룹 전체로 올리면 그룹 줄에 점과 ‘새 글 있음’, 알림은 없음', await chipOf(H));
  await again(O); check((await chipOf(O)) === OFF && await O.evaluate(c => CR.news[c].posts.length === 1, cid), '내 글로는 안 켜짐 (표지는 읽었음)', await chipOf(O)); await again(J); check((await chipOf(J)) === ON, '모임에 들지 않은 그룹장에게도', await chipOf(J));
  await noSideScroll(H, '내 모임(새 글 점)', false); await both(H, 'wide-dot-row');

  /* ══════════ [피드] 칸을 열면 꺼짐, 본 때는 표지의 시각 ══════════ */
  await show(H, 'members'); check((await tabOf(H)) === TON && (await tabOf(H, 'meets')) === '|' && (await H.$$eval('#view [data-key="ci-tabs"] .ndot', e => e.length)) === 1, '다른 칸을 보는 동안 [피드] 칸에만 점', [await tabOf(H), await tabOf(H, 'meets')]); check((await seen()) === null, '그룹에 들어온 것만으로는 본 것이 아님');
  await feed(H); check((await text(H, '#view')).includes('노을이 예뻤던 저녁'), '글이 보임'); await until(seen, '본 때'); check((await seen()) === m1.at && (await seenOf('circleSeen')) === null, '본 때는 읽은 표지의 시각(기기의 시각이 아님), 모집의 본 때는 그대로', [await seen(), m1.at]); check((await tabOf(H)) === '|', '보고 있는 칸에는 점이 없음', await tabOf(H));
  await tap(H, '#view [data-ct="members"]'); await inCircle(H, cid); check((await tabOf(H)) === '|', '보고 나면 다시 안 켜짐', await tabOf(H)); await again(H); check((await chipOf(H)) === OFF, '그룹 줄의 점도 꺼지고 다시 읽어도 꺼진 채', await chipOf(H));
  const [H2, , ctxH2] = await login('hayul'); await H2.waitForFunction(c => !!CR.news[c] && !CR.newsJob, {}, cid); await sleep(200); check((await chipOf(H2)) === OFF, '같은 계정의 새 창에서도 꺼져 있음', await chipOf(H2)); await watch(H2); await watch(H);

  /* ══════════ 내가 든 모임의 글 · 모임만 글 · 내 글과 죽은 표지 ══════════ */
  await post(ours, 'o0', '모임만 보는 글', { wide: false }); await again(H); check((await chipOf(H)) === OFF, '모임만 글로는 안 켜짐', await chipOf(H));
  const t1 = await post(ours, 'o1', '우리 모임에서 그룹 전체로'); await again(H); check((await chipOf(H)) === ON, '내가 든 모임의 남의 그룹 전체 글에도 켜짐', await chipOf(H));
  await H.evaluate(g => openGroup(g, { tab: 'feed' }), ours); await H.waitForSelector('#post-o1'); await sleep(300); await again(H); check((await chipOf(H)) === ON && (await seen()) === m1.at, '그 모임의 피드에서 본 것으로는 그룹의 점이 안 꺼짐', await chipOf(H));
  await cnt(H); await show(H, 'members'); await feed(H); check(!!(await H.$(card(ours, 'o1'))), '[피드]에 보임'); await until(async () => (await seen()) === t1, '본 때'); let n = await cnt(H); check(n === '0,0,0,1', '5분 안에 다시 열면 표지를 더 읽지 않고 본 때만 한 번 적음 (내가 든 모임의 글은 모아 보기가 읽음)', n);
  await H2.evaluate(() => { CR.seenAt = 0; }); await again(H2); check((await chipOf(H2)) === OFF && (await cnt(H2)).split(',')[0] === '1', '켜 둔 다른 창: 다시 읽으며 계정에 적힌 본 때로 꺼짐', await chipOf(H2)); await ctxH2.close();
  const t2 = await post(sec, 's2', '사이에 낀 새 글'); for (let i = 1; i < 5; i++) await post(ours, `h${i}`, `내 글 ${i}`, { by: hayul }); await again(H); check((await chipOf(H)) === ON && await H.evaluate(c => CR.news[c].posts.length === 5 && CR.news[c].posts.slice(0, 4).every(k => k.uid === myUid()), cid), '앞의 넷이 내 글이고 다섯째가 남의 새 글이어도 켜짐', await chipOf(H));
  await cnt(H); await show(H, 'members'); await feed(H); await H.waitForSelector(card(sec, 's2')); await until(async () => (await seen()) === t2 + 4000, '본 때'); n = await cnt(H); check(n === '0,1,0,1', '점의 표지가 받아 둔 것보다 새것이면 5분 안이어도 표지를 한 번 더 읽어 그 글이 보인 다음에 본 것으로', n);
  await quietDenied(async () => { const t3 = await post(sec, 'gone', '', { dead: true }); await again(H); check((await chipOf(H)) === ON, '글이 지워지고 표지만 남은 것도 열어 보기 전에는 모름', await chipOf(H)); await show(H, 'members'); await feed(H); await until(async () => (await seen()) === t3, '죽은 표지의 때'); check(!(await H.$(card(sec, 'gone'))) && !(await H.$('#view [role="alert"]')), '새로 보일 글은 없고 오류도 없음'); await again(H); check((await chipOf(H)) === OFF, '죽은 표지만 있어도 보면 꺼짐', await chipOf(H)); await until(async () => !(await marks()).some(m => m.id === `${sec}_gone`), '죽은 표지'); });

  /* ══════════ 새 모집과 함께: 점은 하나, 서로 끄지 않음 ══════════ */
  const c1 = await recruit('sw-rec1', '아침 걷기'), t4 = await post(sec, 's4', '모집과 함께 온 글'); await again(H); check((await chipOf(H)) === BOTH, '그룹 줄의 점은 하나, 읽어 주는 이름에는 둘 다', await chipOf(H)); const s3 = await seen();
  await show(H, 'members'); check((await tabOf(H)) === TON && (await tabOf(H, 'meets')) === 'ndot|모임, 새 모집 있음', '칸에는 따로', [await tabOf(H), await tabOf(H, 'meets')]); await noSideScroll(H, '그룹 화면(점 둘)');
  await tap(H, '#view [data-ct="meets"]'); await inCircle(H, cid, 'meets'); await until(async () => (await seenOf('circleSeen')) === c1, '모집의 본 때'); check((await seen()) === s3 && (await tabOf(H)) === TON, '[모임]을 열어도 새 글 점은 그대로', await tabOf(H)); await home(H); check((await chipOf(H)) === ON, '그룹 줄에는 새 글만', await chipOf(H));
  const c2 = await recruit('sw-rec2', '점심 걷기'); await again(H); await show(H, 'members'); await feed(H); await until(async () => (await seen()) === t4, '글의 본 때'); check((await seenOf('circleSeen')) === c1 && (await tabOf(H, 'meets')) === 'ndot|모임, 새 모집 있음', '[피드]를 열어도 새 모집 점은 그대로', await tabOf(H, 'meets')); await home(H); check((await chipOf(H)) === MEET, '그룹 줄에는 새 모집만', await chipOf(H)); await show(H, 'meets'); await until(async () => (await seenOf('circleSeen')) === c2, '모집의 본 때');
  // 그룹장: 점 둘과 기다리는 신청
  await patch(`${base}/requests/${taeyang}`, { name: 'Taeyang', photo: '', by: '', at: new Date() }); await home(J); await J.evaluate(() => { CR.countsAt = 0; CR.news = {}; CR.onHub = false; render(); }); await J.waitForFunction(c => !CR.newsJob && !!CR.news[c] && CR.counts[c] === 1, {}, cid); await sleep(200);
  check((await chipOf(J)) === `b+ndot+count-dot|${CIR} 그룹 열기, 참가 신청 1개, 새 모집과 새 글 있음`, '신청 수가 있어도 점은 하나', await chipOf(J)); await show(J, 'plan'); await J.setViewport({ width: 360, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(250); await noSideScroll(J, '네 칸의 점과 배지(360px)', false); const cut = await J.$$eval('#view [data-key="ci-tabs"] button', e => e.filter(b => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height < 43.5).map(b => b.textContent)); check(!cut.length, '360px 에서 칸의 글과 점, 배지가 잘리지 않고 44px 이상', cut); await both(J, 'wide-dot-tabs'); await drop(`${base}/requests/${taeyang}`);

  /* ══════════ 읽는 수 · 못 읽음 · 보관함 · 나온 그룹 ══════════ */
  await home(H); await cnt(H); await H.evaluate(() => { CR.news = {}; CR.onHub = false; render(); }); await H.waitForFunction(() => !CR.newsJob && CR.onHub); n = await cnt(H); check(n.startsWith('1,0,') && n.endsWith(',0'), '내 모임에 들어올 때 그룹마다 표지 질의 하나', n);
  for (let i = 0; i < 3; i++) { await show(H, 'members'); await show(H, 'plan'); await home(H); await H.evaluate(() => { CR.onHub = false; render(); crBack(); }); await sleep(250); } n = await cnt(H); check(n.startsWith('0,0,') && n.endsWith(',0'), '5분 안에 드나들고 앱을 오가도 더 읽지 않고 쓰지도 않음', n);
  const t5 = await post(sec, 's5', '못 읽는 동안 올라온 글'); await clearT(H); await H.evaluate(() => { window.__badD = true; }); await again(H); check((await chipOf(H)) === OFF && !(await toasts(H)).length, '못 읽으면 점이 없을 뿐, 말하지 않음', await toasts(H)); await H.evaluate(() => { window.__badD = false; crOnline(); }); await H.waitForSelector(`${chip(cid)} .ndot`); check((await chipOf(H)) === ON, '다시 연결되면 바로 읽어 켜짐', await chipOf(H));
  const s5 = await seen(); await H.evaluate(() => { window.__badL = true; }); await show(H, 'members'); await tap(H, '#view [data-ct="feed"]'); await H.waitForSelector('#view [data-key="mx-err"]'); await sleep(500); check((await seen()) === s5, '[피드]의 표지를 못 읽으면 본 것으로 적지 않음', [await seen(), s5]); await tap(H, '#view [data-ct="members"]'); await inCircle(H, cid); check((await tabOf(H)) === TON, '그래서 점이 그대로', await tabOf(H)); await H.evaluate(() => { window.__badL = false; }); await feed(H); await H.waitForSelector(card(sec, 's5')); await until(async () => (await seen()) === t5, '본 때'); check(true, '읽고 나면 꺼짐');
  // 점이 켜진 채 끊겨서 연 [피드]: 그 글이 보이지 않았으니 본 것으로 적지 않음 (적어 두면 다시 연결될 때 올라가 점이 영영 꺼짐)
  await until(async () => !(await H.evaluate(() => FB.F.waitForPendingWrites(FB.db).then(() => 0))), '앞의 쓰기'); const s9 = await seen(), t9 = await post(sec, 's9', '끊긴 동안 못 본 글'); await again(H); check((await chipOf(H)) === ON, '새 글의 점', await chipOf(H)); await show(H, 'members');
  H.offline = true; await H.setOfflineMode(true); await H.waitForFunction(() => !navigator.onLine); await tap(H, '#view [data-ct="feed"]'); await H.waitForSelector('#view [data-key="mx-off"]'); await sleep(500); const off9 = [!!(await H.$(card(sec, 's9'))), await H.evaluate(c => CR.postSeen[c], cid) === s9]; await tap(H, '#view [data-ct="members"]'); await inCircle(H, cid); check(same(off9, [false, true]) && (await tabOf(H)) === TON, '오프라인에서 [피드]를 열어도 아직 못 본 글은 본 것이 아님: 점이 그대로', [off9, await tabOf(H)]);
  await H.setOfflineMode(false); await H.waitForFunction(() => navigator.onLine); await sleep(500); H.offline = false; await H.evaluate(() => FB.F.waitForPendingWrites(FB.db)); check((await seen()) === s9, '다시 연결돼도 서버에 본 때가 올라가지 않음', [await seen(), s9]); await feed(H); await H.waitForSelector(card(sec, 's9')); await until(async () => (await seen()) === t9, '본 때'); check(true, '연결된 뒤 [피드]를 열면 그 글이 보이고 본 것으로');
  await home(H); await H.evaluate(g => setArchived(groupById(g), true), ours); await H.waitForFunction(() => S.pending === 0); const t6 = await post(ours, 'o6', '보관함에 넣은 모임의 글'); await again(H); check((await chipOf(H)) === OFF && await H.evaluate((c, t) => CR.news[c].posts[0].at === t, cid, t6), '내 보관함에 넣은 모임의 글은 [피드]에 안 나오니 점도 안 켜짐', await chipOf(H)); await H.evaluate(g => setArchived(groupById(g), false), ours); await H.waitForFunction(() => S.pending === 0);
  await again(H); check((await chipOf(H)) === ON, '보관함에서 꺼내면 켜짐', await chipOf(H)); await show(H, 'members'); await feed(H); await until(async () => (await seen()) === t6, '본 때');
  const have = await raw(`users/${hayul}`); await patch(`users/${hayul}`, { postSeen: { [cid]: t6, swLeftCircle00000001: 5 } }); const [H3, , ctxH3] = await login('hayul'); await until(async () => !('swLeftCircle00000001' in (await raw(`users/${hayul}`)).postSeen.mapValue.fields), '나온 그룹의 본 때'); check((await seen()) === t6 && same(Object.keys(await raw(`users/${hayul}`)).sort(), Object.keys(have).sort()), '켤 때 나온 그룹의 본 때만 계정에서 지워짐', await seen()); await ctxH3.close();

  /* ══════════ 내보내기 파일 · 도움말 · 개인정보 안내 ══════════ */
  const ex = await H.evaluate(async () => JSON.stringify(await buildExport())); check(!/postSeen|circleSeen|폭번|"폭"/.test(ex) && !ex.includes(cid) && !ex.includes('노을이 예뻤던') && ex.includes('"보는사람":"그룹 전체"'), '내보내기 파일: 본 때와 그룹 id 가 없고, 들지 않은 모임의 글도 없음', (ex.match(/.{40}(postSeen|circleSeen|폭번).{20}/g) || []));
  const F1 = '내가 든 모임의 글과, 다른 모임에서 그룹 전체로 올린 글이 보여요. 모임에만 올린 글은 그룹장도 볼 수 없어요.', F4 = '그룹 전체 글은 그룹에서 내릴 수 있어요. 글은 모임에 그대로 남아요.', hf = await helpText(H, '#view [data-help="circle-feed"]'); await show(J, 'feed'); await calm(J); const jf = await helpText(J, '#view [data-help="circle-feed"]');
  check([F1, '내가 든 모임의 글은 눌러서 그 모임에서 좋아요와 댓글을 남겨요. 들지 않은 모임의 글은 보기만 해요.', '댓글은 그 모임의 멤버만 봐요.', '여기서 봐도 모임의 새 소식 표시는 그대로 남아요.'].every(x => hf.includes(x) && jf.includes(x)) && jf.includes(F4) && !hf.includes(F4) && clean(jf), '[피드]의 도움말: 네 줄, 운영진에게는 내리기까지 다섯 줄', [hf, jf]);
  await J.evaluate(() => document.querySelector('#view [data-help="circle-feed"]').scrollIntoView({ block: 'center' })); await tap(J, '#view [data-help="circle-feed"]'); await sleep(400); await both(J, 'wide-help-feed'); await closeSheets(J); await tap(J, '#view [data-ct="members"]'); await inCircle(J, cid); check((await helpText(J, '#view [data-help="circle-members"]')).includes('그룹장도 자기가 들지 않은 모임의 내용은 볼 수 없어요. 그룹 전체로 올린 글만 보여요.'), '[멤버]의 도움말에도 예외 한 문장');
  await O.evaluate(g => { openGroup(g); openSettings(); }, sec); await sheetReady(O, '.ov.open [data-help="set-circle"]'); check((await helpText(O, '.ov.open [data-help="set-circle"]')).includes('피드 글은 쓸 때마다 모임만과 그룹 전체 가운데 골라요.'), '모임 설정의 그룹 도움말'); await closeSheets(O);
  const says = await O.evaluate(g => { openScope(g); const s = HELP.get('scope'); return [s ? s.rows.join(' ') : '', cfHelp({ scope: 'circle' }).join(' ')]; }, sec); check(says[0].includes('그룹 전체로 올린 글은 범위와 상관없이 그룹 멤버가 봐요.') && says[1].includes('내용은 들어온 사람만 봐요. 그룹 전체로 올린 글만 그룹에 보여요.'), '공개 범위와 새 모임 폼의 도움말에도 예외', says); await closeSheets(O);
  await H.evaluate(() => openPrivacy()); await sheetReady(H, '.ov.open [data-help="pv-1"]'); const pv = []; for (const k of ['pv-0', 'pv-1', 'pv-3']) pv.push(await helpText(H, `.ov.open [data-help="${k}"]`));
  check(['그룹의 글을 마지막으로 본 때.', '그룹 전체로 올린 글이 있으면 어느 모임의 어느 글인지와 쓴 사람, 올린 시각을 그 그룹에 저장해요. 이 내용은 그룹 멤버의 기기에도 전해져요.', '들지 않은 모임의 그룹 전체 글을 보면 글과 사진의 사본이 이 기기에 남을 수 있어요. 로그아웃하면 지워요.'].every(x => pv[0].includes(x)) && ['글쓴이가 그룹 전체로 올린 피드 글만 그 그룹의 멤버도 볼 수 있어요.', '누가 어느 모임에 들었는지와 모임의 내용은 보이지 않아요. 그룹 전체로 올린 글만 예외예요.', '화면에는 좋아요의 수만 나오지만 누른 사람의 계정 id도 함께 전해져요. 댓글은 전해지지 않아요. 그룹 내 공개인 모임이면 모임 이름도 함께 나오고, 비공개인 모임이면 이름 대신 비공개 모임이라고 나와요.', '이미 본 사람의 기기에 남은 것은 지우지 못해요.'].every(x => pv[1].includes(x)) && pv[2].includes('그룹 전체로 올린 글은 그룹에서 내려요. 이미 나온 모임과 그룹에 있는 글은 남을 수 있어요.') && clean(pv.join('')), '개인정보 안내: 저장하는 것, 누가 보는지, 기기에 남는 것, 탈퇴', pv.map(x => x.slice(0, 300)));
  await tap(H, '.ov.open [data-help="pv-1"]'); await sleep(400); await H.evaluate(() => { const r = [...document.querySelectorAll('.help-row')].find(e => e.textContent.startsWith('그룹 전체로 올린 글')); r.scrollIntoView({ block: 'center' }); }); await both(H, 'wide-privacy'); await closeSheets(H);

  /* ══════════ 탈퇴한 글쓴이 · 긴 카드 · 오프라인 ══════════ */
  await post(sec, 'left', '떠난 사람의 글', { by: 'swGoneUser0000000000000001' }); await show(H, 'members'); await H.evaluate(() => { CR.wide.at = 1; }); await feed(H); await H.waitForFunction(s => (document.querySelector(`${s} .who b`) || { textContent: '' }).textContent === '탈퇴한 사람', {}, card(sec, 'left')); check(!(await text(H, '#view')).includes('옛 이름'), '탈퇴한 글쓴이의 이름은 ‘탈퇴한 사람’'); await H.evaluate(() => window.scrollTo(0, 0)); await shots(H, 'wide-mix-gone');
  await H.evaluate(() => { FB.F = { ...FB.F }; }); H.offline = true; await H.setOfflineMode(true); await H.waitForFunction(() => !navigator.onLine); await H.waitForSelector('#view [data-key="mx-off"]').catch(() => {}); await tap(H, '#view [data-ct="members"]'); await inCircle(H, cid); await tap(H, '#view [data-ct="feed"]'); await H.waitForSelector('#view [data-key="mx-off"]'); check(!!(await H.$(card(sec, 'left'))) && !(await H.$('#view [role="alert"]')), '오프라인: 받아 둔 그룹 전체 글은 그대로 보이고 한 줄로 알림', await text(H, '#view')); await H.setOfflineMode(false); await H.waitForFunction(() => navigator.onLine); await sleep(500); H.offline = false; await calm(H);
  await patch(`groups/${ours}/rows/o1`, { 작성시각: '2025-12-29T09:00:00+09:00', 수정됨: '예', 토픽: '아주 긴 이름의 토픽을 붙인 글', 작성자: '이름이 꽤나 긴 글쓴이' }); await O.evaluate(g => openGroup(g, { tab: 'feed' }), ours); await O.waitForFunction(() => { const e = document.querySelector('#post-o1'); return e && e.textContent.includes('아주 긴 이름'); }); await O.$eval('#post-o1', e => e.scrollIntoView({ block: 'center' })); await noSideScroll(O, '긴 때와 긴 토픽', false); await both(O, 'wide-card-long');
  for (const vw of [360, 390]) { await O.setViewport({ width: vw, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(250); const at = await O.$eval('#post-o1 .who', e => { const k = e.querySelector('small + .kb').getBoundingClientRect(), s = e.querySelector('small').getClientRects()[0]; return { down: Math.round(k.top - s.top), left: Math.round((k.left - e.getBoundingClientRect().left) * 10) / 10 }; }); check(at.down > 10 && at.left === 0, `${vw}px 에서 줄이 바뀐 ‘그룹 전체’의 왼쪽이 이름과 맞음`, at); }
  await O.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

  /* ══════════ 보던 중에 그룹에서 내보내짐 ══════════ */
  const pic = await H.evaluate(() => { const v = document.createElement('canvas'); v.width = 640; v.height = 480; const x = v.getContext('2d'); x.fillStyle = '#2f6f5e'; x.fillRect(0, 0, 640, 480); const b = v.toDataURL('image/jpeg', .8).split(',')[1]; v.width = v.height = 16; x.fillStyle = '#2f6f5e'; x.fillRect(0, 0, 16, 16); return { b, t: v.toDataURL('image/jpeg', .5) }; });
  const pr = await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/groups/${sec}/photos/sw-p1`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { data: { bytesValue: pic.b }, mime: { stringValue: 'image/jpeg' }, w: { integerValue: '640' }, h: { integerValue: '480' }, uid: { stringValue: sohui }, post: { stringValue: 'pic' } } }) }); if (!pr.ok) throw new Error(await pr.text());
  await post(sec, 'pic', '사진이 있는 비밀 글', { 사진정보: JSON.stringify([{ id: 'sw-p1', w: 640, h: 480, t: pic.t }]) }); for (const p of [H, J]) { await show(p, 'members'); await p.evaluate(() => { CR.wide.at = 1; }); await feed(p); await p.waitForFunction(k => PHOTO_URL.has(k), {}, `${sec}/sw-p1`); }
  await tap(H, `${card(sec, 'pic')} .slide`); await H.waitForFunction(() => { const i = document.querySelector('.lb img'); return i && i.src.startsWith('blob:') && i.naturalWidth === 640; }); await clearT(H); const blob = await H.evaluate(k => { const real = URL.revokeObjectURL.bind(URL); window.__off = []; URL.revokeObjectURL = u => { window.__off.push(u); real(u); }; return PHOTO_URL.get(k); }, `${sec}/sw-p1`);
  await quietDenied(async () => { await patch(base, { memberUids: [jian, sohui] }); await H.waitForFunction(c => !circleById(c) && !S.circle && !overlays.length, {}, cid); await hasToast(H, '멤버에서 빠졌어요'); await sleep(700); });
  check(await H.evaluate(async b => !document.querySelector('.lb') && !document.documentElement.outerHTML.includes(b) && !document.body.textContent.includes('사진이 있는 비밀 글') && !PHOTO_URL.size && !CR.widePics.size && !CR.wide.list.length && !CR.wide.marks.length && !(await PhotoDB.get('sw-p1')) && window.__off.includes(b), blob).catch(e => String(e)) === true, '사진을 크게 보던 중에 내보내지면 창이 닫히고, 글과 사진이 화면과 메모리에서 없어짐(사진 주소도 풀림)', await H.evaluate(() => [[...PHOTO_URL.keys()], CR.wide.list.length, overlays.length]));

  /* ══════════ 로그아웃하고 같은 기기에서 다른 계정 ══════════ */
  await J.evaluate(() => { history.replaceState(history.state, '', `${location.pathname}?emu`); logout(); }); await sheetReady(J, '.ov.open .sheet-f .btn, .ov.open .btn.primary'); await press(J, '로그아웃'); await J.waitForFunction(() => document.querySelector('#app').hidden && !FB.user); await sleep(500);
  check(await J.evaluate(() => !CR.wide.list.length && !CR.wide.marks.length && !Object.keys(CR.news).length && !Object.keys(CR.postSeen).length && !PHOTO_URL.size && !JSON.stringify({ ...localStorage }).includes('비밀 글')), '로그아웃하면 글과 표지, 본 때, 사진이 메모리에서 지워짐');
  await J.goto(`${BASE}?emu&as=taeyang`, { waitUntil: 'domcontentloaded' }); await signedIn(J); await onHub(J); const left = await J.evaluate(async g => ({ me: myUid(), row: await FB.F.getDocFromCache(rowRef(g, 'pic')).then(s => s.exists(), () => false), pic: !!(await PhotoDB.get('sw-p1')) }), sec); check(left.me === taeyang && !left.row && !left.pic, '같은 기기의 다른 계정에는 브라우저의 보관본에도 그 글이 없음', left);
  for (const c of [ctxT, ctxJ, ctxH, ctxO]) await c.close();
}
