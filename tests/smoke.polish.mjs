// 스모크 테스트 4단계 1부(다듬기): 새 소식 배지(두 계정) · 본 것 표시 · 친구 수락 알림 · 최근 변경 · 되돌리기(고치기·지우기·묶음) ·
// 내 템플릿(저장 → 만들기 → 이름 바꾸기·지우기) · 일정 .ics(내용 검사) · 지도 버튼 · 서비스 워커(오프라인 다시 열기 · 업데이트 알림) ·
// 송금 완료 표시(두 사람만) · 사진 앨범·저장 · 긴 모임 이름의 머리줄(360px).
// tests/smoke.mjs 가 부름 (같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=polish
// 세 계정: 피아(Pia, 주인) · 퀸(Quin, 멤버) · 래(Rae, 멤버 — 송금 당사자가 아님)
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pjoin, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = pjoin(dirname(fileURLToPath(import.meta.url)), '..');

export async function polishFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, helpText, text, topText, signedIn, synced, hasToast, viewHas, goTab, closeSheets, onHub, toHub, openCard,
    shots, shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, denied, SHOTS, join, png, showCard } = h;
  /** 조건이 될 때까지 Firestore(REST)를 다시 봄 */
  const until = async (fn, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  const doc = async path => { const r = await restGet(path); return r.status === 200 ? fields(r.doc) : null; };
  const raw = async path => { const r = await restGet(path); return r.status === 200 ? r.doc.fields || {} : null; };
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites) && !(FB.meta.trips && FB.meta.trips.hasPendingWrites));
  /** 알림(토스트)을 지우지 않고 찍기 (되돌리기 알림 · 업데이트 알림) */
  async function shotsKeep(page, name) {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await sleep(350);
      await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
    }
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  }
  /** 이 페이지의 내려받기를 폴더로 받음 */
  async function downloadsTo(page, dir) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const cdp = await page.createCDPSession();
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    return () => readdirSync(dir).filter(f => !f.endsWith('.crdownload'));
  }
  const DL = pjoin(tmpdir(), `uritrip-polish-${Date.now()}`);

  /* ══════════ 준비: 피아가 간단 모임(긴 한국어 이름)을 만들고 퀸 · 래가 초대 링크로 들어옴 ══════════ */
  const [ctxP, ctxQ, ctxR] = await Promise.all([1, 2, 3].map(() => browser.createBrowserContext()));
  const P = await open(ctxP, `${BASE}?emu&as=pia`, 'P');
  await signedIn(P);
  await onHub(P);
  const LONG_KO = '아주 길게 지은 우리 동네 정기 모임 이름이 머리줄에서 잘리는지 보기';
  const gid = await mkGroup(P, { 이름: LONG_KO, kind: 'meetup', 시작일: ymdOff(10), modules: ['notice', 'poll', 'rsvp', 'plan', 'feed', 'money', 'prep', 'share'] });
  await P.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  const invite = await P.evaluate(id => inviteURL(groupById(id)), gid);
  const Q = await open(ctxQ, `${invite}&emu&as=quin`, 'Q');
  await signedIn(Q);
  await Q.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  const R = await open(ctxR, `${invite}&emu&as=rae`, 'R');
  await signedIn(R);
  await R.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await P.waitForFunction(id => (groupById(id).memberUids || []).length === 3, {}, gid);
  const [pUid, qUid, rUid] = await Promise.all([P, Q, R].map(p => p.evaluate(() => myUid())));
  ok('준비: 피아(주인) · 퀸 · 래(멤버)가 같은 간단 모임에 있음');

  /* ══════════ 새 소식: 퀸이 일정 추가 → 피아의 내 모임 카드 ‘새 소식’ → 열면 홈 점 · 탭 점 → 일정 탭을 열면 본 것 ══════════ */
  await Q.evaluate(() => createRow('일정', { 날짜: ymd(new Date(Date.now() + 10 * 864e5)), 시간: '18:30', 제목: '퀸이 넣은 저녁', 장소: '서울역', 메모: '', 순서: 1 }));
  await settled(Q);
  const act = await until(async () => { const g = await raw(`groups/${gid}`); return g && g.activity && g.activity.mapValue.fields.plan; }, '모임 문서 activity.plan');
  check(!!act.timestampValue, 'Firestore: 퀸의 일정 쓰기와 같이 모임 문서 activity.plan = 서버 시각', act);
  const qSeen = await until(async () => { const u = await raw(`users/${qUid}`); return u && u.seen && u.seen.mapValue.fields[gid]; }, '퀸의 seen');
  check(!!qSeen.mapValue.fields.plan.timestampValue, 'Firestore: 내가 고친 기능은 같은 batch 에서 users/{나}.seen.{모임}.plan (내 배지는 안 생김)');
  check(await Q.evaluate(id => !newsOf(groupById(id)).includes('plan'), gid), '퀸(쓴 사람)에게는 일정 새 소식이 없음');
  await showCard(P, gid);
  await P.waitForSelector(`#view [data-key="g-${gid}"] .kb.new`);
  const pCard = await text(P, `#view [data-key="g-${gid}"]`);
  check(pCard.includes('새 소식') && pCard.includes('일정'), '피아의 내 모임: 카드에 ‘새 소식’ + 어떤 기능(일정)', pCard.slice(0, 120));
  await noSideScroll(P, '내 모임(새 소식)', false);
  await shots(P, 'hub-news');
  await shotsAt(P, 'hub-news', 360, 640);
  await tap(P, `#view [data-action="open-group"][data-trip="${gid}"]`);
  await P.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  await P.waitForSelector('#tabbar [data-tab="plan"] .ndot');
  await P.waitForSelector('#view [data-key="h-next"] .ndot');
  check(await P.evaluate(() => !document.querySelector('#tabbar [data-tab="feed"] .ndot') && document.querySelector('#tabbar [data-tab="plan"]').getAttribute('aria-label').includes('새 소식')),
    '피아: 탭바의 일정에만 점(읽어 주는 이름에 ‘새 소식’) · 홈의 ‘다음 일정’ 칸 제목에 점');
  await shots(P, 'tab-dots');
  await goTab(P, 'plan');
  await P.waitForFunction(() => !document.querySelector('#tabbar .ndot'));
  const pSeen = await until(async () => { const u = await raw(`users/${pUid}`); return u && u.seen && u.seen.mapValue.fields[gid] && u.seen.mapValue.fields[gid].mapValue.fields.plan; }, '피아의 seen.plan', 15000);
  check(!!pSeen.timestampValue, '일정 탭을 열면 본 것으로: 탭 점이 사라지고 users/{피아}.seen.{모임}.plan 이 서버 시각으로 (merge)');
  const pUser = await doc(`users/${pUid}`);
  check(pUser.name === 'Pia' && 'at' in pUser && 'photo' in pUser, 'seen 은 merge 로: 계정 문서의 다른 칸(닉네임 등)은 그대로', Object.keys(pUser));
  // 새로고침해도 본 것은 본 것 (계정 문서)
  await P.reload({ waitUntil: 'domcontentloaded' });
  await signedIn(P);
  await P.waitForFunction(() => FB.seenLoaded);
  check(await P.evaluate(id => !newsOf(groupById(id)).length, gid), '새로고침해도 본 것으로 남음 (계정 문서의 seen)');
  // 한 기기에서 기능마다 1분에 한 번: 퀸이 바로 또 고치면 요약은 1분 뒤에 한 번 더 (타이머)
  await Q.evaluate(() => createRow('일정', { 날짜: ymd(new Date(Date.now() + 11 * 864e5)), 시간: '', 제목: '퀸의 두 번째', 장소: '', 메모: '', 순서: 2 }));
  check(await Q.evaluate(id => ACT_TIMER.has(`${id}|plan`) && Date.now() - ACT_LAST.get(`${id}|plan`) < 60000, gid), '요약 쓰기는 기능마다 1분에 한 번 (그사이 바뀐 건 1분 뒤 한 번 더 예약)');
  // 피아(주인)가 낸 돈을 적으면 퀸의 홈 ‘더치페이’ 칸 · 탭에 점, 피아 자신은 없음
  await P.evaluate(() => createRow('비용', { 항목: '모임 장소 예약금', 금액: 30000, 통화: '원', 결제자: 'Pia', 지불: '완료', 분류: '장소', 날짜: '', 메모: '' }));
  await Q.waitForSelector('#view [data-key="h-dutch"] .ndot');
  await Q.waitForSelector('#tabbar [data-tab="money"] .ndot');
  await settled(P);
  await P.waitForFunction(() => !SELF_ACT.size);
  // (퀸의 두 번째 일정은 1분 뒤에 요약이 한 번 더 써질 수 있어서 일정 소식은 따지지 않음)
  const pNews = await P.evaluate(id => ({ news: newsOf(groupById(id)), act: groupById(id).activity, seen: FB.seen[id] }), gid);
  check(!pNews.news.includes('money'), '피아 자신의 변경(더치페이)은 피아에게 새 소식이 아님 · 퀸의 홈 ‘더치페이’ 칸과 탭에 점', pNews);

  /* ══════════ 친구 요청 수락 알림 (알림함 inbox, type friendAccepted) ══════════ */
  const sent = await P.evaluate(u => sendFriendRequest(u, { name: 'Quin' }), qUid);
  check(sent === true, '피아 → 퀸 친구 요청');
  await Q.waitForFunction(u => FR.reqs.some(r => r.uid === u), {}, pUid);
  const accepted = await Q.evaluate(u => acceptFriend(FR.reqs.find(r => r.uid === u)), pUid);
  check(accepted === true, '퀸이 수락');
  await hasToast(P, 'Quin님이 친구 요청을 수락했어요');
  await P.waitForFunction(u => (FR.friends || []).some(f => f.uid === u) && !FR.sent.includes(u), {}, qUid);
  await until(async () => (await restList(`users/${pUid}/inbox`)).length === 0, '받은 알림 지우기');
  ok('친구 수락 알림: 피아의 알림함 리스너로 바로 ‘Quin님이 친구 요청을 수락했어요’ → 친구 목록 새로 받고, 보낸 요청에서 빼고, 알림은 지움');

  /* ══════════ 최근 변경 · 되돌리기 ══════════ */
  // 고치기 → 되돌리기
  await goTab(P, 'plan');
  const qPlan = await P.evaluate(() => S.data.일정.find(r => r.제목 === '퀸이 넣은 저녁').id);
  await tap(P, `#view .tl[data-id="${qPlan}"]`);
  await sheetReady(P, '.ov.open form[data-form="edit"] input[name="제목"]');
  const formActs = await P.$$eval('.ov.open .form-acts a, .ov.open .form-acts button', els => els.map(e => e.textContent.trim()));
  check(formActs.join() === '캘린더에 넣기,카카오맵', '일정 고치기 창 맨 위: 캘린더에 넣기 · 지도 링크 하나(간단 모임, 위치 없음 = 카카오맵)', formActs);
  await noSideScroll(P, '일정 고치기 (캘린더 · 지도)');
  await P.$eval('.ov.open input[name="제목"]', el => { el.value = '피아가 고친 저녁'; });
  await tap(P, '.ov.open [data-save]');
  await P.waitForSelector('#toasts .toast button');
  check((await text(P, '#toasts')).includes('저장했어요') && (await text(P, '#toasts .toast button')) === '되돌리기', '고치면 알림에 ‘되돌리기’');
  await P.evaluate(() => [...document.querySelectorAll('#toasts > .toast')].slice(0, -1).forEach(t => t.remove())); // 앞 단계의 알림은 치움
  await shotsKeep(P, 'undo-toast');
  const fixed = await until(async () => { const d = await doc(`groups/${gid}/rows/${qPlan}`); return d && d.제목 === '피아가 고친 저녁' && d; }, '고친 일정');
  check(fixed.수정자 === pUid && /\d{4}-\d{2}-\d{2}T/.test(String(fixed.수정시각)), 'Firestore: 고친 행에 수정자 = 피아 uid · 수정시각 = 서버 시각', { 수정자: fixed.수정자, 수정시각: fixed.수정시각 });
  await P.$eval('#toasts .toast button', b => b.click());
  await until(async () => (await doc(`groups/${gid}/rows/${qPlan}`)).제목 === '퀸이 넣은 저녁', '되돌린 제목');
  await Q.waitForFunction(id => S.data.일정.find(r => r.id === id).제목 === '퀸이 넣은 저녁', {}, qPlan);
  ok('되돌리기(고치기): 예전 제목으로 같은 저장 길을 거쳐 다시 씀 → 퀸에게도 보임');
  // 참석: 피아 · 퀸이 응답 → 피아가 일정 삭제(묶음: 일정 + 응답 둘) → 되돌리기: 일정 + 피아 응답만(퀸 것은 규칙상 못 살림)
  await P.evaluate(id => setRsvp(id, '참석'), qPlan);
  await Q.evaluate(id => setRsvp(id, '참석'), qPlan);
  await P.waitForFunction(id => S.data.참석.filter(r => r.일정id === id).length === 2, {}, qPlan);
  await settled(P); await settled(Q);
  await tap(P, `#view .tl[data-id="${qPlan}"]`);
  await sheetReady(P, '.ov.open [data-del]');
  await tap(P, '.ov.open [data-del]');
  await sheetReady(P, '.ov.open .confirm-msg');
  await tap(P, '.ov.open [data-ok]');
  await P.waitForFunction(id => !S.data.일정.some(r => r.id === id) && document.querySelector('#toasts .toast button'), {}, qPlan);
  await until(async () => (await restGet(`groups/${gid}/rows/${qPlan}`)).status === 404, '지운 일정');
  await P.$eval('#toasts .toast button', b => b.click());
  await hasToast(P, '다른 사람의 참석 1개는 되돌릴 수 없어요');
  const back = await until(async () => { const d = await doc(`groups/${gid}/rows/${qPlan}`); return d && d; }, '되살린 일정');
  check(back.제목 === '퀸이 넣은 저녁' && back.장소 === '서울역' && back.시간 === '18:30', '되돌리기(묶음 지우기): 일정을 같은 id · 같은 내용으로 되살림', back);
  check((await restGet(`groups/${gid}/rows/rsvp-${qPlan}-${pUid}`)).status === 200 && (await restGet(`groups/${gid}/rows/rsvp-${qPlan}-${qUid}`)).status === 404,
    '연쇄 삭제의 되돌리기: 내 참석 응답은 되살리고, 남(퀸)의 응답은 규칙상 못 살린다고 알림');
  // 지우기 → 되돌리기 (한 행): 할 일
  await P.evaluate(() => createRow('준비', { 할일: '장소 예약', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '' }));
  await P.evaluate(() => createRow('준비', { 할일: '케이크 주문', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '' }));
  await settled(P);
  const todo = await P.evaluate(() => S.data.준비.find(r => r.할일 === '케이크 주문').id);
  await P.evaluate(id => openForm('준비', id), todo);
  await sheetReady(P, '.ov.open [data-del]');
  await tap(P, '.ov.open [data-del]');
  await sheetReady(P, '.ov.open .confirm-msg');
  await tap(P, '.ov.open [data-ok]');
  await P.waitForFunction(id => !S.data.준비.some(r => r.id === id) && document.querySelector('#toasts .toast button'), {}, todo);
  await until(async () => (await restGet(`groups/${gid}/rows/${todo}`)).status === 404, '지운 할 일');
  await P.$eval('#toasts .toast button', b => b.click());
  await until(async () => (await doc(`groups/${gid}/rows/${todo}`) || {}).할일 === '케이크 주문', '되살린 할 일');
  ok('되돌리기(지우기): 할 일을 같은 id 로 되살림');
  // 최근 변경 (설정)
  await closeSheets(P);
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="history"]');
  await sheetReady(P, '.ov.open .hist-row');
  const hist = await topText(P);
  const histN = await P.$$eval('.ov.open .hist-row', els => els.length);
  check(hist.includes('Quin') && hist.includes('나') && hist.includes('케이크 주문') && hist.includes('퀸의 두 번째') && (await helpText(P)).includes('지운 것은 남지 않아요') && histN <= 30,
    '최근 변경: 누가(나 · Quin) · 무엇을(일정 · 할 일 · 참석 · 비용) · 언제, 최근 30개까지 · 지운 것은 남지 않는다는 안내', hist.slice(0, 260));
  await noSideScroll(P, '최근 변경');
  await shots(P, 'history');
  await tap(P, '.ov.open .hist-row[data-sheet="비용"]');
  await P.waitForFunction(() => S.tab === 'money' && !overlays.length);
  ok('최근 변경에서 누르면 그 기능으로 이동');

  /* ══════════ 송금 완료: 퀸 → 피아 (래는 당사자가 아님) ══════════ */
  // 피아 30,000원 → 세 명이 나눔: 퀸 → 피아 10,000 · 래 → 피아 10,000
  await P.waitForSelector('#view .settle .xf');
  const tKey = await P.evaluate(() => { const g = settlement(curTrip())[0]; return g.transfers.map(t => `${t.from.name}>${t.to.name}:${t.amount}`).join(); });
  check(tKey === 'Quin>Pia:10000,Rae>Pia:10000' || tKey === 'Rae>Pia:10000,Quin>Pia:10000', '더치페이 계산: 퀸 → 피아 10,000 · 래 → 피아 10,000', tKey);
  await goTab(Q, 'money');
  await Q.waitForSelector('#view .settle .xf');
  const qBtns = await Q.$$eval('#view .settle .xf-b', els => els.map(e => `${e.dataset.from}:${e.dataset.st}`));
  check(qBtns.join() === 'Quin:보냄', '퀸 화면: 자기 송금에만 ‘보냈어요’ (남의 송금엔 버튼 없음)', qBtns);
  await tap(Q, '#view .settle .xf-b[data-st="보냄"]');
  const xid = await Q.evaluate(() => xferId('원', 'Quin', 'Pia'));
  const xRow = await until(() => doc(`groups/${gid}/rows/${xid}`), '송금 표시 행');
  check(xRow.tab === '송금' && xRow.보낸쪽 === 'Quin' && xRow.받는쪽 === 'Pia' && xRow.금액 === 10000 && xRow.표시 === '보냄' && xRow.수정자 === qUid, 'Firestore: 송금 표시 행 (쌍마다 하나 · 금액 · 보냄 · 고친 사람)', xRow);
  await P.waitForSelector(`#view .settle.done[data-key="st-${xid}"]`);
  await tap(P, `#view [data-key="st-${xid}"] .xf-b[data-st="받음"]`);
  await until(async () => (await doc(`groups/${gid}/rows/${xid}`)).표시 === '받음', '받음 표시');
  // 퀸의 알림에 남은 ‘되돌리기’: 그사이 피아가 ‘받았어요’를 눌렀으면 피아의 표시를 지우지 않음
  await Q.waitForFunction(id => (rowsOf('송금').find(r => r.id === id) || {}).표시 === '받음', {}, xid);
  await Q.evaluate(() => { [...document.querySelectorAll('#toasts .toast')].find(t => t.textContent.includes('Pia에게 보냈다고 표시했어요')).querySelector('button').click(); });
  await hasToast(Q, '그사이 다른 사람이 고쳐서 되돌리지 않았어요.'); await sleep(600);
  const kept = await doc(`groups/${gid}/rows/${xid}`);
  check(kept && kept.표시 === '받음' && await Q.evaluate(id => rowsOf('송금').some(r => r.id === id && r.표시 === '받음'), xid), '송금 첫 표시의 되돌리기: 그사이 상대가 받았다고 표시했으면 지우지 않고 알림', kept);
  // 래는 당사자가 아님: 화면에 버튼 없음 · 직접 써도 규칙이 거절
  await goTab(R, 'money');
  await R.waitForSelector('#view .settle .xf');
  check(await R.$$eval(`#view [data-key="st-${xid}"] .xf-b`, els => els.length) === 0, '래(당사자 아님): 퀸 → 피아 송금에는 버튼 없음');
  const rDenied = await denied(R, async (id) => { try { await FB.F.updateDoc(rowRef(S.trip, id), { 표시: '보냄', 금액: 1, 수정자: myUid(), 수정시각: FB.F.serverTimestamp() }); return 'ok'; } catch (e) { return e.code; } }, xid);
  check(rDenied === 'permission-denied', '래가 남의 송금 표시를 바꾸려 하면 규칙이 거절', rDenied);
  // 래 자기 것 → 모두 끝나면 ‘정산 완료’
  await tap(R, '#view .settle .xf-b[data-st="보냄"]');
  await P.waitForSelector('#view [data-key="st-done"]');
  const done = await text(P, '#view');
  check(done.includes('정산 완료') && done.includes('Pia가 받았어요'), '피아: 두 송금이 모두 표시되면 맨 위에 ‘정산 완료’, 받은 송금은 줄 긋기', done.slice(0, 200));
  await noSideScroll(P, '정산(송금 완료)');
  await shots(P, 'settle-done');
  // 금액이 바뀌면 표시가 풀림
  await P.evaluate(() => createRow('비용', { 항목: '케이크', 금액: 9000, 통화: '원', 결제자: 'Pia', 지불: '완료', 분류: '선물', 날짜: '', 메모: '' }));
  await P.waitForFunction(() => !document.querySelector('#view [data-key="st-done"]') && document.querySelector('#view').textContent.includes('금액이 바뀌어서 다시 표시해 주세요'));
  ok('비용이 바뀌어 송금 금액이 달라지면 표시가 풀리고 ‘다시 표시해 주세요’');

  /* ══════════ 내 템플릿: 저장 → 새 모임 → 관리 ══════════ */
  await P.evaluate(() => { createRow('일정', { 날짜: curTrip().시작일, 시간: '19:00', 제목: '본 모임', 장소: '역 앞 식당', 메모: '', 순서: 3 }); });
  await settled(P);
  await closeSheets(P);
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="save-tpl"]');
  await sheetReady(P, '.ov.open [name="tname"]');
  const saveTxt = await topText(P);
  check(saveTxt.includes('할 일 2개') && saveTxt.includes('일정') && (await helpText(P)).includes('날짜, 멤버, 담당, 비용, 회비, 글, 사진은 저장하지 않아요'), '템플릿으로 저장 창: 이름 · 시작 내용(할 일 · 일정) · 저장하지 않는 것 안내', saveTxt.slice(0, 200));
  await noSideScroll(P, '템플릿으로 저장');
  await P.$eval('.ov.open [name="tname"]', el => { el.value = '스모크 정기 모임 틀'; });
  await tap(P, '.ov.open [data-ok]');
  await hasToast(P, '템플릿을 저장했어요');
  const tpls = await until(async () => { const l = await restList(`users/${pUid}/templates`); return l.length === 1 && l; }, '템플릿 문서');
  const tpl = fields(tpls[0]);
  check(tpl.name === '스모크 정기 모임 틀' && tpl.kind === 'meetup' && tpl.modules.includes('prep') && tpl.prep.length === 2 && tpl.plans.some(p => p.d === 0 && p.title === '본 모임' && p.t === '19:00')
    && !JSON.stringify(tpl).includes('Pia') && !JSON.stringify(tpl).includes('Quin') && !/\d{4}-\d{2}-\d{2}/.test(JSON.stringify(tpl.plans)),
    'Firestore: users/{나}/templates — 이름 · 종류 · 기능 · 할 일 글자 · 일정은 며칠째(날짜·사람 없음)', tpl);
  await toHub(P);
  await tap(P, '#view [data-action="new-group"]');
  await sheetReady(P, '.ov.open .tpl.mine');
  const picker = await topText(P);
  check(picker.includes('내 템플릿') && picker.includes('스모크 정기 모임 틀') && picker.includes('할 일 2개'), '새 모임 만들기: 기본 템플릿 아래에 ‘내 템플릿’ 카드', picker.slice(-220));
  await noSideScroll(P, '템플릿 고르기(내 템플릿)');
  await P.evaluate(() => { const b = document.querySelector('.ov.open .tpl.mine'); b.scrollIntoView({ block: 'center' }); });
  await shots(P, 'picker-mine');
  await tap(P, '.ov.open .tpl.mine');
  await sheetReady(P, '.ov.open form[data-form="edit"] input[name="이름"]');
  check((await topText(P)).includes('템플릿으로 만들어요'), '템플릿으로 만들기 폼: 어떤 템플릿인지 안내');
  await P.type('.ov.open input[name="이름"]', '템플릿으로 만든 모임');
  const start2 = ymdOff(30);
  await P.evaluate(d => { const el = document.querySelector('.ov.open input[name="시작일"]'); el.value = d; el.dispatchEvent(new Event('input', { bubbles: true })); }, start2);
  await tap(P, '.ov.open [data-save]');
  await P.waitForFunction(() => curTrip() && curTrip().이름 === '템플릿으로 만든 모임' && !FB.fresh.size && FB.loaded.has(S.trip) && S.pending === 0);
  const gid2 = await P.evaluate(() => S.trip);
  const g2 = await doc(`groups/${gid2}`);
  const rows2 = (await restList(`groups/${gid2}/rows`)).map(fields);
  check(g2.kind === 'meetup' && g2.modules.join() === tpl.modules.join() && rows2.filter(r => r.tab === '준비').length === 2
    && rows2.some(r => r.tab === '일정' && r.제목 === '본 모임' && r.날짜 === start2 && r.시간 === '19:00' && r.장소 === '역 앞 식당') && rows2.every(r => r.수정자 === pUid),
    '템플릿으로 만든 모임: 같은 기능 · 할 일 2개 · 일정(첫날 + 며칠째 = 날짜) · 새로 쓴 행마다 고친 사람', { modules: g2.modules, rows: rows2.map(r => `${r.tab}:${r.할일 || r.제목}:${r.날짜 || ''}`) });
  // 관리: 이름 바꾸기 · 지우기
  await tap(P, '[data-action="settings"]');
  await tap(P, '.ov.open [data-act="templates"]');
  await sheetReady(P, '.ov.open [data-rename]');
  await noSideScroll(P, '내 템플릿 관리');
  await tap(P, '.ov.open [data-rename]');
  await sheetReady(P, '.ov.open input[name="v"]');
  await P.evaluate(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); o.querySelector('input[name="v"]').value = '이름 바꾼 틀'; o.querySelector('[data-ok]').click(); });
  await until(async () => fields((await restList(`users/${pUid}/templates`))[0] || {}).name === '이름 바꾼 틀', '템플릿 이름 바꾸기');
  await P.waitForSelector('.ov.open [data-remove]');
  await sleep(300);
  await tap(P, '.ov.open [data-remove]');
  await sheetReady(P, '.ov.open .confirm-msg');
  await P.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click());
  await until(async () => (await restList(`users/${pUid}/templates`)).length === 0, '템플릿 지우기');
  ok('내 템플릿 관리: 이름 바꾸기 · 지우기 (나만, users/{나}/templates)');
  await closeSheets(P);

  /* ══════════ 일정 → 캘린더(.ics) · 지도 버튼 ══════════ */
  await openCard(P, gid);
  await P.evaluate(() => createRow('일정', { 날짜: curTrip().시작일, 시간: '', 제목: '하루 종일, 쉼표; 세미콜론 \\ 역슬래시', 장소: '부산 해운대', 메모: '줄바꿈\n그리고 아주 긴 메모: 가나다라마바사아자차카타파하 가나다라마바사아자차카타파하 가나다라마바사아자차카타파하 끝', 순서: 9 }));
  await settled(P);
  await goTab(P, 'plan');
  await P.waitForSelector('#view .tl-maps a');
  const maps = await P.$$eval('#view .tl-w', els => els.map(w => ({ t: w.querySelector('.tl .t').textContent.trim(), a: [...w.querySelectorAll('.tl-maps a')].map(a => [a.textContent.trim(), a.href, a.target, a.rel]) })));
  const sw = maps.find(m => m.t === '본 모임');
  check(sw && sw.a.length === 1 && sw.a[0][1] === `https://map.kakao.com/link/search/${encodeURIComponent('역 앞 식당')}`
    && sw.a.every(x => x[2] === '_blank' && x[3] === 'noopener noreferrer'), '장소가 있는 일정: 지도 버튼 하나(간단 모임 · 위치 없음 = 카카오맵, 공식 주소 모양 · 새 창 · noopener)', sw);
  await noSideScroll(P, '일정(지도 버튼)');
  await P.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await sleep(200);
  await shots(P, 'plan-maps');
  const files = await downloadsTo(P, DL);
  await tap(P, '#view [data-action="ics-all"]');
  await sheetReady(P, '.ov.open [data-ics="save"]');
  await noSideScroll(P, '캘린더에 넣기');
  await tap(P, '.ov.open [data-ics="save"]');
  const icsName = await until(() => files().find(f => f.endsWith('.ics')), '.ics 내려받기', 15000);
  const ics = readFileSync(pjoin(DL, icsName), 'utf8');
  const lines = ics.split('\r\n');
  const unfolded = ics.replace(/\r\n /g, '').split('\r\n').filter(Boolean);
  const evs = ics.split('BEGIN:VEVENT').length - 1;
  const bad = [];
  if (!ics.endsWith('\r\n') || /[^\r]\n/.test(ics)) bad.push('줄 끝이 CRLF 가 아님');
  if (lines.some(l => Buffer.byteLength(l, 'utf8') > 75)) bad.push('75바이트 넘는 줄');
  if (unfolded[0] !== 'BEGIN:VCALENDAR' || unfolded[unfolded.length - 1] !== 'END:VCALENDAR' || !unfolded.includes('VERSION:2.0') || !unfolded.some(l => l.startsWith('PRODID:'))) bad.push('달력 머리·꼬리');
  if (evs !== ics.split('END:VEVENT').length - 1) bad.push('VEVENT 짝');
  const blocks = ics.replace(/\r\n /g, '').split('BEGIN:VEVENT').slice(1).map(b => b.split('END:VEVENT')[0].split('\r\n').filter(Boolean));
  for (const b of blocks) {
    if (!b.some(l => /^UID:\S+@uritrip$/.test(l))) bad.push('UID');
    if (!b.some(l => /^DTSTAMP:\d{8}T\d{6}Z$/.test(l))) bad.push('DTSTAMP(UTC)');
    if (!b.some(l => /^DTSTART(;VALUE=DATE:\d{8}|:\d{8}T\d{6})$/.test(l))) bad.push('DTSTART');
    if (!b.some(l => /^DTEND(;VALUE=DATE:\d{8}|:\d{8}T\d{6})$/.test(l))) bad.push('DTEND');
  }
  const esc = unfolded.find(l => l.startsWith('SUMMARY:하루 종일'));
  if (esc !== 'SUMMARY:하루 종일\\, 쉼표\\; 세미콜론 \\\\ 역슬래시') bad.push(`이스케이프: ${esc}`);
  if (!unfolded.some(l => l.startsWith('DESCRIPTION:줄바꿈\\n그리고 아주 긴 메모'))) bad.push('줄바꿈 \\n · 긴 줄 접기');
  if (!lines.some(l => l.startsWith(' '))) bad.push('접은 줄 없음');
  const timed = blocks.find(b => b.includes('SUMMARY:본 모임'));
  if (!timed || !timed.includes(`DTSTART:${ymdOff(10).replace(/-/g, '')}T190000`) || !timed.includes(`DTEND:${ymdOff(10).replace(/-/g, '')}T200000`) || timed.some(l => /TZID|Z$/.test(l) && /^DT(START|END)/.test(l))) bad.push('시간 있는 일정: floating 19:00–20:00');
  if (!blocks.some(b => b.some(l => l.startsWith('SUMMARY:아주 길게')) && b.some(l => /^DTSTART;VALUE=DATE:/.test(l)))) bad.push('모임 날(하루 종일)');
  const uids = blocks.map(b => b.find(l => l.startsWith('UID:')));
  if (new Set(uids).size !== uids.length) bad.push('UID 겹침');
  check(!bad.length && evs >= 4, `.ics(RFC 5545): CRLF · 75바이트 접기 · 이스케이프(, ; \\ 줄바꿈) · UID@uritrip · DTSTAMP(UTC) · 시간 있는 일정은 floating, 없는 일정·모임 날은 하루 종일 · 일정 ${evs}개`, bad.length ? { bad, head: ics.slice(0, 600) } : undefined);
  // 같은 내용을 다시 받아도 UID 가 같음 (캘린더가 새로 만들지 않고 고침)
  const again = await P.evaluate(() => icsCalendar('x', groupEvents(curTrip())).match(/^UID:.*$/gm).join());
  check(again === uids.join(), '다시 만들어도 UID 가 그대로 (같은 일정이면 캘린더가 새로 만들지 않고 고침)', { again, uids });

  /* ══════════ 사진 앨범 · 사용량 · 저장 ══════════ */
  await goTab(P, 'feed');
  const img = pjoin(tmpdir(), `uritrip-polish-${Date.now()}.png`);
  writeFileSync(img, png(1200, 800));
  await tap(P, (await P.$('#view .composer')) ? '#view .composer' : '#fab'); // 글이 없으면 글쓰기 칸 없이 추가 버튼 하나
  await sheetReady(P, '.ov.open input[type=file]');
  await (await P.$('.ov.open input[type=file]')).uploadFile(img);
  await sheetReady(P, '.ov.open .cmp-ph img');
  await P.waitForFunction(() => !document.querySelector('.ov.open [data-ok]').disabled);
  await P.type('.ov.open textarea[name="text"]', '앨범에 들어갈 사진');
  await tap(P, '.ov.open [data-ok]');
  await P.waitForFunction(() => S.data.피드.some(r => r.본문 === '앨범에 들어갈 사진') && !UP.size);
  await settled(P);
  const [postId, phId, phB] = await P.evaluate(() => { const p = S.data.피드.find(r => r.본문 === '앨범에 들어갈 사진'); return [p.id, photosOf(p)[0].id, photosOf(p)[0].b]; });
  const phDoc = await raw(`groups/${gid}/photos/${phId}`);
  check(phB > 1000 && Number(phDoc.bytes.integerValue) === phB, '새 사진: 글의 사진정보에 b(바이트), 사진 문서에 bytes(규칙: 실제 크기와 같아야 함)', { phB, bytes: phDoc.bytes });
  // 퀸: 앨범 (사진은 필요할 때 하나씩 · 기기 캐시)
  await goTab(Q, 'feed');
  await Q.waitForFunction(id => S.data.피드.some(r => r.id === id), {}, postId);
  await tap(Q, '#view [data-action="feed-mode"][data-m="album"]');
  await Q.waitForSelector(`#view .alb-c img.ok[data-pid="${phId}"]`);
  const use = await text(Q, '#view .alb-use');
  check(use.includes('사진 1장') && /약 \d+(\.\d)?(KB|MB)/.test(use) && !/GiB|저장 공간|어림|1인당|한 사람당|사람마다/.test(use), '앨범: 사진 격자(필요할 때 받아 옴) · 사용량은 장수와 약 MB 한 줄만 (저장 공간 설명 없음)', use);
  await noSideScroll(Q, '앨범');
  await shots(Q, 'album');
  await tap(Q, `#view .alb-c[data-id="${postId}"]`);
  await sheetReady(Q, '.ov.open .lb-save');
  await Q.waitForSelector(`.ov.open .lb-slide img.ok[data-pid="${phId}"]`);
  await shots(Q, 'lightbox-save');
  const qFiles = await downloadsTo(Q, `${DL}-q`);
  await tap(Q, '.ov.open .lb-save');
  const jpg = await until(() => qFiles().find(f => f.endsWith('.jpg')), '사진 내려받기', 15000);
  const head = readFileSync(pjoin(`${DL}-q`, jpg)).subarray(0, 3);
  check(head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF && readFileSync(pjoin(`${DL}-q`, jpg)).length === phB, '크게 보기의 ‘저장’: 올린 원본 JPEG 그대로 내려받음 (크기 같음)', { jpg, head: [...head] });
  await closeSheets(Q);
  await tap(Q, '#view [data-action="feed-mode"][data-m="posts"]');

  /* ══════════ 긴 모임 이름: 360px 머리줄에서 말줄임, 연결 상태는 그대로 ══════════ */
  await goTab(P, 'home');
  const headerOk = async () => P.evaluate(() => {
    const t = document.querySelector('#brand-t'), pill = document.querySelector('#sync .pill'), sync = document.querySelector('#sync');
    const a = t.getBoundingClientRect(), b = sync.getBoundingClientRect();
    return { gap: Math.round(b.left - a.right), cut: t.scrollWidth > t.clientWidth, ell: getComputedStyle(t).textOverflow, pillFull: pill.scrollWidth <= pill.clientWidth + 1, inView: b.right <= innerWidth, w: innerWidth };
  });
  await P.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(300);
  const hk = await headerOk();
  check(hk.gap >= 4 && hk.cut && hk.ell === 'ellipsis' && hk.pillFull && hk.inView, '360px · 긴 한국어 이름: 제목은 말줄임(…), 연결 상태 알약과 떨어져 있고 알약 글자는 다 보임', hk);
  await shotsAt(P, 'header-long-ko', 360, 640);
  await P.evaluate(id => updateRow('여행', id, { 이름: 'A very long English group name that should be truncated nicely' }), gid);
  await P.waitForFunction(() => document.querySelector('#brand-t').textContent.startsWith('A very long'));
  await P.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(300);
  const he = await headerOk();
  check(he.gap >= 4 && he.cut && he.pillFull && he.inView, '360px · 긴 영어 이름도 같음', he);
  await shotsAt(P, 'header-long-en', 360, 640);
  await toHub(P);
  await shotsAt(P, 'hub-long', 360, 640);
  await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  /* ══════════ 서비스 워커: 오프라인으로 다시 열기 · 새 버전 알림 ══════════ */
  const ctxW = await browser.createBrowserContext();
  const W = await open(ctxW, `${BASE}?emu&as=pia&sw`, 'W');
  await signedIn(W);
  await W.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, { timeout: 20000 });
  // 테스트 계정 로그인(?as)은 서버가 필요하니, 로그인된 채로 ?as 없이 다시 엶 (Firebase Auth 가 기기에 기억)
  await W.goto(`${BASE}?emu&sw`, { waitUntil: 'domcontentloaded' });
  await signedIn(W);
  await W.waitForFunction(() => navigator.serviceWorker.controller && S.data.여행.length >= 2);
  const cached = await W.evaluate(async () => {
    const keys = await caches.keys();
    const all = {};
    for (const k of keys) all[k] = (await (await caches.open(k)).keys()).map(r => r.url.replace(location.origin, ''));
    return all;
  });
  const names = Object.keys(cached);
  check(names.some(k => k.startsWith('uritrip-shell-')) && names.some(k => k.startsWith('uritrip-static-')) && (cached['uritrip-firebase-sdk'] || []).length >= 3
    && Object.values(cached).flat().every(u => !/googleapis|:8080|:9099|identitytoolkit/.test(u)),
    '서비스 워커 보관: 앱 껍데기(index.html · ai.js) · 아이콘 · Firebase SDK(버전 주소)만 — Firestore·로그인·에뮬레이터 요청은 보관하지 않음', cached);
  const swTarget = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/sw.js') && t.browserContext() === ctxW, { timeout: 10000 });
  const swCdp = await swTarget.createCDPSession();
  await swCdp.send('Network.enable');
  const offline = async on => {
    if (on) W.offline = true; // 끊었다 다시 붙는 동안의 연결 실패 로그는 오류로 세지 않음 (다시 연결된 뒤에 끔)
    await W.setOfflineMode(on);
    await swCdp.send('Network.emulateNetworkConditions', { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  };
  await offline(true);
  await W.reload({ waitUntil: 'domcontentloaded' });
  await W.waitForFunction(() => !document.querySelector('#app').hidden && FB.user && document.querySelector('#view .gcard') && document.querySelector('#sync').dataset.state === 'offline', { timeout: 30000 });
  const off = await W.evaluate(() => ({ online: navigator.onLine, cards: document.querySelectorAll('#view .gcard').length, sync: document.querySelector('#sync-text').textContent, sw: !!navigator.serviceWorker.controller, failed: FB.failed }));
  check(!off.online && off.cards >= 2 && off.sw && !off.failed, '오프라인에서 다시 열어도 앱 껍데기(서비스 워커) + 기기 사본(localStorage)으로 내 모임이 보임 · ‘오프라인’ 표시', off);
  await shots(W, 'offline-hub');
  await offline(false);
  await W.waitForFunction(() => document.querySelector('#sync').dataset.state === 'ok', { timeout: 30000 });
  await sleep(500);
  W.offline = false;
  // 새 버전: sw.js 를 바꿔 배포한 것처럼 → 기다리는 워커 → ‘업데이트가 있어요 · 새로고침’ → 누르면 새 워커로 다시 열림
  const swPath = pjoin(ROOT, 'sw.js'), swSrc = readFileSync(swPath, 'utf8');
  try {
    writeFileSync(swPath, swSrc.replace(/const VERSION = '[^']+';/, "const VERSION = 'smoke-next';"));
    await W.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
    await W.waitForSelector('#swbar', { timeout: 20000 });
    check((await text(W, '#swbar')).includes('업데이트가 있어요') && (await text(W, '#swbar')).includes('새로고침'), '새 버전이 설치되어 기다리면: ‘업데이트가 있어요 · 새로고침’');
    await noSideScroll(W, '업데이트 알림', false);
    await shotsKeep(W, 'update-prompt');
    await openCard(W, gid);
    await W.waitForSelector('#swbar');
    await shotsKeep(W, 'update-prompt-group');
    await W.evaluate(() => { window.beforeSwap = true; });
    await W.$eval('#swbar [data-sw="go"]', b => b.click());
    await W.waitForFunction(() => !window.beforeSwap && document.readyState !== 'loading', { timeout: 20000 });
    await signedIn(W);
    const ver = await W.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('uritrip-shell-')));
    check(ver.join() === 'uritrip-shell-smoke-next' && !(await W.$('#swbar')), '새로고침을 누르면 새 서비스 워커로 다시 열리고 예전 보관본은 지움', ver);
  } finally {
    writeFileSync(swPath, swSrc);
  }
  await W.close(); await ctxW.close();

  /* ══════════ 티켓: 옛 사파리 엔진(iOS 15 · 16)에서 꼬리 높이와 날짜의 빈칸 ══════════ */
  await P.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const tk = await P.evaluate(() => {
    const box = document.createElement('div'); box.style.cssText = 'position:absolute;left:16px;right:16px;top:0'; document.body.appendChild(box);
    const g = S.data.여행.find(t => t.여행 === S.trip) || {};
    const one = (시작일, 종료일) => {
      const { kicker, big, meta } = heroTop({ ...g, kind: 'trip', 시작일, 종료일 });
      box.innerHTML = heroTicket(g, { kicker, big, when: meta });
      const p = box.querySelector('.hero-when'), nb = [...p.querySelectorAll('.nb')];
      return { t: p.textContent, lines: nb.reduce((o, x) => { const y = Math.round(x.getBoundingClientRect().top), l = o[o.length - 1]; if (l && Math.abs(l.y - y) < 5) l.t += (/^~/.test(x.textContent) ? '' : ' ') + x.textContent; else o.push({ y, t: x.textContent }); return o; }, []).map(l => l.t), over: p.scrollWidth - p.clientWidth };
    };
    const out = { a: one('2031-01-13', '2031-01-17'), b: one('2031-12-28', '2032-01-03') };
    // 옛 엔진은 button 의 align-items 기본값이 flex-start 라 .tk 가 직접 정해야 함
    box.innerHTML = '<button class="bk tk air"><span class="tk-main" style="height:150px"></span><span class="tk-stub"><b>1</b></span></button>';
    out.align = getComputedStyle(box.firstChild).alignItems; out.h = [...box.firstChild.children].map(x => Math.round(x.getBoundingClientRect().height));
    box.remove(); return out;
  }).catch(e => ({ err: e.message }));
  check(tk.a && tk.a.t === '2031년 1월 13일~17일, 4박 5일' && tk.b.t === '2031년 12월 28일~2032년 1월 3일, 6박 7일' && tk.a.lines.join('/') === '2031년 1월 13일~17일,/4박 5일' && tk.b.lines.join('/') === '2031년 12월 28일/~2032년 1월 3일, 6박 7일' && [tk.a, tk.b].every(x => x.over <= 0) && !/\u00a0/.test(tk.a.t + tk.b.t), '홈 티켓 날짜: 보통 빈칸이고, 360px 에서 날짜와 ‘4박 5일’ 사이에서만 줄이 바뀜 (해를 넘는 긴 날짜는 ‘~’ 앞에서 한 번 바뀜, 꼬리를 넘지 않음)', tk);
  check(tk.align === 'stretch' && tk.h[0] === tk.h[1], '교통 탑승권: 꼬리가 카드 높이만큼', tk);

  for (const p of [P, Q, R]) await p.close();
  for (const c of [ctxP, ctxQ, ctxR]) await c.close();
  rmSync(DL, { recursive: true, force: true }); rmSync(`${DL}-q`, { recursive: true, force: true });
}
