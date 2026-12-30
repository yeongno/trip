// 스모크 테스트 3단계: 친구 — 친구 코드·QR·링크, 같은 모임에서 친구 추가, 요청·수락·거절·취소·끊기, 받은 초대,
// 친구 공개 모임(비밀번호 · 승인), 데모 안내, 회원 탈퇴 정리. tests/smoke.mjs 가 부름 (같은 브라우저 · 같은 도우미)
// 세 계정: 카이(Kai, 모임 주인) · 리아(Lia, 카이의 친구 · 관리자) · 노아(Noa, 처음엔 카이의 친구 아님 → 같은 모임에서 친구 → 마지막에 탈퇴)
// 개발 중: SMOKE_ONLY=friends 로 이 부분만
import { createHash, pbkdf2Sync } from 'node:crypto';
import { createRequire } from 'node:module';

const jsQR = createRequire(import.meta.url)('jsqr');
const sha = s => createHash('sha256').update(s).digest('hex');
// 새로 정하는 비밀번호의 해시(방식 2): PBKDF2-SHA256 310,000번 · 소금 uritrip:<모임id> (index.html 의 passHashOf)
const pbk = (gid, pw) => pbkdf2Sync(pw, `uritrip:${gid}`, 310000, 32, 'sha256').toString('hex');

export async function friendsFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, helpText, text, topText, signedIn, hasToast, closeSheets, onHub, toHub, openCard,
    shots, shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, denied, quietDenied, authUser, showCard, showFcard } = h;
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
  const gone = async path => (await restGet(path)).status === 404;
  const fresh = (p, id) => p.waitForFunction(g => !FB.fresh.has(g) && S.pending === 0 && !!groupById(g), {}, id);
  const sheetText = p => topText(p);

  /* ══════════ 데모(?demo, 개발용): 친구 기능 대신 안내 ══════════ */
  const ctxX = await browser.createBrowserContext();
  const X = await open(ctxX, `${BASE}?demo`, 'X');
  await X.waitForFunction(() => MODE === 'demo' && DEV_DEMO && !document.querySelector('#app').hidden && S.hub);
  await tap(X, '#fr-btn');
  await sheetReady(X, '.ov.open .fr-empty');
  const xt = await sheetText(X);
  check(xt.includes('로그인하면 친구를 추가할 수 있어요') && xt.includes('데모 모드에서는 친구 기능을 쓸 수 없어요') && !xt.includes('둘러보기') && !(await X.$('.ov.open [data-go-login]')) && await X.$eval('#fr-badge', b => b.hidden),
    '데모: 친구 버튼 → ‘로그인하면 친구를 추가할 수 있어요’ + 확인 (깨지지 않음, 둘러보기 문구 · 로그인하기 버튼 없음)', xt.slice(0, 120));
  await noSideScroll(X, '데모 친구 안내');
  await X.close(); await ctxX.close();

  /* ══════════ 카이: 친구 창 처음 (빈 상태 · 내 코드 · 공개 프로필) ══════════ */
  const [ctxK, ctxL, ctxN] = await Promise.all([1, 2, 3].map(() => browser.createBrowserContext()));
  const K = await open(ctxK, `${BASE}?emu&as=kai`, 'K');
  await signedIn(K);
  await onHub(K);
  const kUid = await K.evaluate(() => myUid());
  check(await K.$eval('#fr-btn', b => !b.hidden && b.getAttribute('aria-label') === '친구') && await K.$eval('#ai-btn', b => b.hidden), '내 모임 맨 위에 친구 버튼 (모임 안의 AI 자리)');
  await tap(K, '#fr-btn');
  await K.waitForSelector('.ov.open .fr-code');
  await K.waitForSelector('.ov.open .fr-empty');
  const kCode = await K.evaluate(() => FR.code);
  const t0 = await sheetText(K);
  const kHelp = await helpText(K); // 친구를 맺는 방법은 친구 창 ? 도움말
  check(/^[A-HJ-NP-Z2-9]{12}$/.test(kCode) && ['아직 친구가 없어요', '링크', 'QR 코드', '친구 코드로 찾기', '내 친구 코드'].every(s => t0.includes(s))
    && ['링크', 'QR 코드', '친구 코드', '같은 모임 사람', '함께하는 사람 목록에서 친구 추가'].every(s => kHelp.includes(s)),
    '친구 창 처음: 빈 상태 · 링크·QR·친구 코드·같은 모임 사람 설명(? 도움말) · 내 친구 코드 12자(헷갈리는 글자 없음) · 코드로 찾기', { kCode, t0: t0.slice(0, 200), kHelp: kHelp.slice(0, 200) });
  const codeDoc = await doc(`friendCodes/${kCode}`), kUser = await doc(`users/${kUid}`);
  check(codeDoc && codeDoc.uid === kUid && Object.keys(codeDoc).join() === 'uid' && kUser.friendCode === kCode, 'Firestore: friendCodes/{코드} = { uid } · users/{uid}.friendCode', { codeDoc, fc: kUser.friendCode });
  const kProf = await until(() => doc(`profiles/${kUid}`), '공개 프로필');
  check(kProf.name === 'Kai' && Object.keys(kProf).sort().join() === 'name,photo', '공개 프로필 profiles/{uid} = { name, photo } (로그인할 때 맞춤)', kProf);
  await noSideScroll(K, '친구 창(처음)');
  await shots(K, 'friends-empty');
  await shotsAt(K, 'friends-empty', 360, 640);

  /* ── QR: 그린 SVG 를 캔버스에 찍어 jsQR 로 읽음 ── */
  await tap(K, '.ov.open [data-fr="qr"]');
  await sheetReady(K, '.ov.open .qr-box svg');
  const qr = await K.evaluate(async () => {
    const svg = [...document.querySelectorAll('.ov.open')].pop().querySelector('.qr-box svg');
    const src = svg.outerHTML.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}`;
    await img.decode();
    const W = 360, c = document.createElement('canvas');
    c.width = c.height = W;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, W); x.drawImage(img, 0, 0, W, W);
    const d = x.getImageData(0, 0, W, W).data;
    let bits = '';
    for (let i = 0; i < d.length; i += 4) bits += d[i] < 128 ? '1' : '0';
    return { W, bits, want: friendURL(FR.code), shown: document.querySelector('.ov.open:last-of-type .qr-who .fr-code').textContent };
  });
  const px = new Uint8ClampedArray(qr.W * qr.W * 4);
  for (let i = 0; i < qr.bits.length; i++) { const v = qr.bits[i] === '1' ? 0 : 255; px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255; }
  const dec = jsQR(px, qr.W, qr.W);
  check(!!dec && dec.data === qr.want && qr.want === `${BASE}?friend=${kCode}`, 'QR: 화면에 그린 QR 을 jsQR 로 읽으면 내 친구 링크 그대로 (?friend=코드)', { got: dec && dec.data, want: qr.want });
  check(qr.shown.replace(/\s/g, '') === kCode, 'QR 창: 코드도 4자씩 띄어 보여 줌', qr.shown);
  await noSideScroll(K, '내 QR 코드');
  await shots(K, 'friend-qr');
  await shotsAt(K, 'friend-qr', 360, 640);
  await closeSheets(K);

  /* ══════════ 친구 링크: 데모 탭에서 열어도 · 로그인 화면을 거쳐도 남음 ══════════ */
  const link = await K.evaluate(() => friendURL(FR.code, getMe()));
  check(link === `${BASE}?friend=${kCode}&by=Kai`, '보내는 친구 링크 = ?friend=코드&by=이름 (이름은 꾸밈용)', link);
  const ctxG = await browser.createBrowserContext();
  const G = await open(ctxG, `${BASE}?demo`, 'G');
  await G.waitForFunction(() => MODE === 'demo' && DEV_DEMO);
  await G.goto(`${link}&emu`, { waitUntil: 'domcontentloaded' });
  await G.waitForSelector('#gate:not([hidden]) [data-action="login"]');
  const gt = await text(G, '#gate');
  check(gt.includes('Kai님이 친구 링크를 보냈어요') && gt.includes('로그인하면 바로 친구 요청을 보낼 수 있어요') && await G.evaluate(c => MODE === 'live' && pendingFriend() === c && location.search === '?emu', kCode),
    '데모 탭에서 친구 링크를 열면 로그인 화면에 ‘Kai님이 친구 링크를 보냈어요’ (코드는 기억, 주소에서는 지움)', gt.slice(0, 160));
  await G.close(); await ctxG.close();

  /* ══════════ 리아: 링크로 로그인 → 확인 창 → 요청 → 카이 거절 ══════════ */
  const L = await open(ctxL, `${link}&emu&as=lia`, 'L');
  await signedIn(L);
  await L.waitForSelector('.ov.open .fr-ask [data-a], .ov.open [data-a="send"]');
  const lUid = await L.evaluate(() => myUid());
  const askT = await sheetText(L);
  check(askT.includes('Kai') && askT.includes('친구 요청을 보낼까요') && (await helpText(L)).includes('이메일은 보이지 않아요') && !!(await L.$('.ov.open [data-a="send"]')),
    '리아: 친구 링크로 로그인하면 Kai 의 이름·사진과 ‘친구 요청 보내기’ 확인 창', askT.slice(0, 160));
  await noSideScroll(L, '친구 요청 확인');
  await shots(L, 'friend-ask');
  await shotsAt(L, 'friend-ask', 360, 640);
  await tap(L, '.ov.open [data-a="send"]');
  await hasToast(L, 'Kai님에게 친구 요청을 보냈어요');
  const rq = await doc(`users/${kUid}/requests/${lUid}`);
  await until(async () => ((await doc(`users/${lUid}`)) || {}).sentReqs?.includes(kUid), '리아의 보낸 요청 목록');
  check(rq && rq.name === 'Lia' && Object.keys(rq).sort().join() === 'at,name,photo',
    'Firestore: users/{카이}/requests/{리아} = { name, photo, at } · 리아의 보낸 요청 목록', rq);
  await K.waitForFunction(() => document.querySelector('#fr-badge').textContent === '1' && !document.querySelector('#fr-badge').hidden && !!document.querySelector('#view .fr-ping'));
  check((await text(K, '#view .fr-ping')).includes('친구 요청 1개'), '카이: 새로고침 없이 친구 버튼 배지 1 · 내 모임 맨 위 ‘친구 요청 1개’');
  await tap(K, '#view .fr-ping');
  await K.waitForSelector(`.ov.open [data-rq-no="${lUid}"]`);
  await tap(K, `.ov.open [data-rq-no="${lUid}"]`);
  await K.waitForFunction(() => !FR.reqs.length && document.querySelector('#fr-badge').hidden && !document.querySelector('#view .fr-ping'));
  check(await until(() => gone(`users/${kUid}/requests/${lUid}`), '거절'), '거절: 요청 문서가 지워지고 배지 · 알림 줄이 사라짐');
  await closeSheets(K);

  /* ══════════ 리아: 코드로 찾기 → 요청 → 취소 ══════════ */
  await closeSheets(L);
  await tap(L, '#fr-btn');
  await L.waitForSelector('.ov.open form[data-fr-find] input[name="code"]');
  await L.waitForFunction(() => !FR.sent.length); // 거절된 요청은 보낸 요청에서 빠짐 (친구 창을 열 때 확인)
  ok('리아: 거절된 요청은 친구 창을 열면 ‘보낸 요청’에서 빠짐');
  const findByCode = async code => {
    await L.$eval('.ov.open form[data-fr-find] input[name="code"]', el => { el.value = ''; });
    await L.type('.ov.open form[data-fr-find] input[name="code"]', code);
    await tap(L, '.ov.open form[data-fr-find] [type="submit"]');
  };
  const codeErr = part => L.waitForFunction(p => { const e = document.querySelector('.ov.open form[data-fr-find] .field.invalid .f-err'); return e && e.textContent.includes(p); }, {}, part);
  await findByCode('abc');
  await codeErr('친구 코드는 12자리예요');
  await findByCode('nope nope nope');
  await codeErr('이 친구 코드를 찾지 못했어요');
  await sleep(400);
  await L.evaluate(() => liveViews.forEach(fn => fn())); // 목록이 다시 그려져도 남음
  check(await L.evaluate(() => { const f = document.querySelector('.ov.open form[data-fr-find]'), a = f.code.getBoundingClientRect(), b = f.querySelector('button').getBoundingClientRect(); return f.querySelectorAll('.f-err').length === 1 && Math.abs(a.top - b.top) <= 1 && !/12자리|찾지 못했어요/.test(document.querySelector('#toasts').textContent); }),
    '짧은 코드 · 없는 코드: ‘12자리예요’ · ‘이 친구 코드를 찾지 못했어요’가 알림이 아니라 입력칸 아래에 남고, ‘찾기’는 칸 옆 그대로');
  // 찾는 동안 창을 닫으면 적을 칸이 없으니 알림으로
  await L.evaluate(() => { const real = FB.F; window.__F = real; FB.F = { ...real, getDoc: async r => { await new Promise(d => setTimeout(d, 1200)); return real.getDoc(r); } }; });
  await findByCode('gone gone gone'); await closeSheets(L); await hasToast(L, '이 친구 코드를 찾지 못했어요');
  check(await L.evaluate(() => { FB.F = window.__F; const t = [...document.querySelectorAll('#toasts .toast')].pop(); return !overlays.length && t.getAttribute('role') === 'alert'; }), '찾는 동안 친구 창을 닫으면 코드 오류를 알림으로');
  await L.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove())); await tap(L, '#fr-btn'); await L.waitForSelector('.ov.open form[data-fr-find] input[name="code"]'); await sleep(300);
  await findByCode(`${kCode.slice(0, 4).toLowerCase()} ${kCode.slice(4, 8)}-${kCode.slice(8)}`); // 소문자 · 띄어쓰기 · 붙임표도 됨
  await L.waitForSelector('.ov.open [data-a="send"]');
  await tap(L, '.ov.open [data-a="send"]');
  await hasToast(L, 'Kai님에게 친구 요청을 보냈어요');
  await K.waitForFunction(u => FR.reqs.some(r => r.uid === u), {}, lUid);
  await L.waitForSelector(`.ov.open [data-sent-x="${kUid}"]`);
  check((await sheetText(L)).includes('보낸 요청') && (await sheetText(L)).includes('수락을 기다리는 중'), '리아의 친구 창: 보낸 요청(Kai · 수락을 기다리는 중 · 취소)');
  await tap(L, `.ov.open [data-sent-x="${kUid}"]`);
  await K.waitForFunction(() => !FR.reqs.length && document.querySelector('#fr-badge').hidden);
  await until(async () => !(((await doc(`users/${lUid}`)) || {}).sentReqs || []).includes(kUid), '보낸 요청 목록에서 빠짐');
  check(await until(() => gone(`users/${kUid}/requests/${lUid}`), '취소'), '취소: 리아가 취소하면 카이 쪽 요청·배지도 사라짐 · 보낸 요청 목록에서도 빠짐');

  /* ══════════ 다시 코드로 → 카이의 친구 창(받은 요청) → 수락 ══════════ */
  await findByCode(kCode);
  await L.waitForSelector('.ov.open [data-a="send"]');
  await tap(L, '.ov.open [data-a="send"]');
  await hasToast(L, 'Kai님에게 친구 요청을 보냈어요');
  await K.waitForFunction(() => !!document.querySelector('#view .fr-ping'));
  await tap(K, '#fr-btn');
  await K.waitForSelector(`.ov.open [data-rq-ok="${lUid}"]`);
  await K.waitForSelector('.ov.open .fr-code');
  const kt = await sheetText(K);
  check(kt.includes('받은 친구 요청') && kt.includes('Lia') && !kt.includes('아직 친구가 없어요'), '카이의 친구 창: 받은 친구 요청(리아 · 거절/수락)이 맨 위');
  await noSideScroll(K, '친구 창(받은 요청)');
  await shots(K, 'friends-requests');
  await shotsAt(K, 'friends-requests', 360, 640);
  await tap(K, `.ov.open [data-rq-ok="${lUid}"]`);
  await hasToast(K, 'Lia님과 친구가 됐어요');
  await K.waitForSelector(`.ov.open [data-key="f-${lUid}"]`);
  check(!!(await doc(`users/${kUid}/friends/${lUid}`)) && (await doc(`users/${lUid}/friends/${kUid}`) || {}).name === 'Kai' && await gone(`users/${kUid}/requests/${lUid}`),
    '수락(한 batch): 카이의 목록에 리아 · 리아의 목록에 카이 · 요청 지움');
  await closeSheets(K);
  await closeSheets(L);
  await tap(L, '#fr-btn');
  await L.waitForSelector(`.ov.open [data-key="f-${kUid}"]`);
  await L.waitForFunction(() => !FR.sent.length);
  ok('리아: 친구 창을 열면 카이가 친구 목록에 · 보낸 요청은 정리됨');
  await closeSheets(L);

  /* ══════════ 카이: 친구 공개 + 비밀번호 모임 (설정 화면) ══════════ */
  const g2 = await mkGroup(K, { 이름: '스모크 비밀 모임', kind: 'meetup', 시작일: ymdOff(10) });
  await fresh(K, g2);
  await openCard(K, g2);
  await tap(K, '[data-action="settings"]');
  await sheetReady(K, '.ov.open [data-act="joinmode"]');
  check((await text(K, '.ov.open [data-act="joinmode"]')).includes('꺼짐, 초대 링크로만'), '모임 설정에 ‘친구에게 보이기’ (처음엔 꺼짐)');
  await tap(K, '.ov.open [data-act="joinmode"]');
  await sheetReady(K, '.ov.open [data-jm="password"]');
  check(await K.$$eval('.ov.open .jm-opt', els => els.map(e => e.dataset.jm + ':' + e.getAttribute('aria-checked')).join()) === 'off:true,password:false,approval:false', '친구에게 보이기: 끄기 · 비밀번호 · 승인 (지금은 끄기)');
  await tap(K, '.ov.open [data-jm="password"]');
  await K.waitForSelector('.ov.open [data-key="jm-pw"]:not([hidden]) input[name="pw"]');
  check((await helpText(K)).includes('이름, 날짜, 다음 일정, 인원만 보여요'), '비밀번호를 고르면: 비밀번호 칸 + ‘친구들에게 이름·날짜·인원이 보여요’ 안내(? 도움말)');
  await K.type('.ov.open input[name="pw"]', 'moim');
  check(await K.$eval('.ov.open .pw-meter', m => m.dataset.lv) === '1', '비밀번호 세기: 6자 미만은 ‘짧음’');
  await tap(K, '.ov.open [data-jm-save]');
  await K.waitForSelector('.ov.open .field.invalid .f-err');
  check((await text(K, '.ov.open .field.invalid .f-err')).includes('6자 이상'), '6자 미만이면 저장하지 않고 ‘6자 이상’ 안내');
  await K.type('.ov.open input[name="pw"]', '-1234');
  check(await K.$eval('.ov.open .pw-meter', m => m.dataset.lv) === '3' && (await text(K, '.ov.open [data-pw-hint]')).includes('좋아요'), '비밀번호 세기: moim-1234 → ‘좋아요’');
  await tap(K, '.ov.open [data-pw-eye]');
  check(await K.$eval('.ov.open input[name="pw"]', i => i.type === 'text' && i.value === 'moim-1234') && await K.$eval('.ov.open [data-pw-eye]', b => b.getAttribute('aria-pressed') === 'true'), '보기 버튼: 비밀번호가 글자로 보임');
  await noSideScroll(K, '친구에게 보이기(비밀번호)');
  await shots(K, 'joinmode-password');
  await shotsAt(K, 'joinmode-password', 360, 640);
  await tap(K, '.ov.open [data-jm-save]');
  await hasToast(K, '친구에게 보이게 했어요');
  const g2doc = await until(async () => { const d = await doc(`groups/${g2}`); return d && d.joinMode && d.joinMode.friends === 'password' && d; }, '모임의 joinMode');
  check(g2doc.passHash === pbk(g2, 'moim-1234') && g2doc.passV === 2, 'Firestore: joinMode = { friends: password } · passHash = PBKDF2(모임id 소금, 310,000번) · passV = 2 (비밀번호 자체는 없음)', { passHash: g2doc.passHash, passV: g2doc.passV });
  const card2 = await until(() => doc(`users/${kUid}/cards/${g2}`), '카이의 카드');
  check(card2.mode === 'password' && card2.memberCount === 1 && card2.name === '스모크 비밀 모임' && card2.kind === 'meetup' && card2.date === ymdOff(10) && card2.pv === 2 && !('passHash' in card2),
    '주인 기기가 카드 users/{카이}/cards/{모임} 를 씀 (이름·종류·날짜·인원·방법, 해시 없음)', card2);
  await closeSheets(K);

  /* ══════════ 카이: 새 모임 → 친구 바로 초대(리아) ══════════ */
  await toHub(K);
  const g1 = await mkGroup(K, { 이름: '스모크 친구 모임', kind: 'meetup', 시작일: ymdOff(5) });
  await fresh(K, g1);
  await openCard(K, g1);
  await tap(K, '[data-action="settings"]');
  await sheetReady(K, '.ov.open [data-act="invite"]');
  await tap(K, '.ov.open [data-act="invite"]');
  await sheetReady(K, '.ov.open [data-inv="friends"]');
  await tap(K, '.ov.open [data-inv="friends"]');
  await K.waitForSelector(`.ov.open [data-pk-u="${lUid}"]`);
  check(await K.$eval('.ov.open [data-pk="send"]', b => b.disabled), '친구 초대: 고르기 전에는 보내기 버튼이 잠김');
  await tap(K, `.ov.open [data-pk-u="${lUid}"]`);
  await K.waitForFunction(u => document.querySelector(`.ov.open [data-pk-u="${u}"]`).getAttribute('aria-checked') === 'true' && /1명에게 보내기/.test(document.querySelector('.ov.open [data-pk="send"]').textContent), {}, lUid);
  await noSideScroll(K, '친구 초대(고르기)');
  await shots(K, 'friend-picker');
  await tap(K, '.ov.open [data-pk="send"]');
  await hasToast(K, 'Lia님에게 초대를 보냈어요');
  const g1doc = await doc(`groups/${g1}`);
  const inb = await until(() => doc(`users/${lUid}/inbox/${g1}`), '리아의 받은 초대');
  check(inb.fromUid === kUid && inb.fromName === 'Kai' && inb.code === g1doc.inviteCode && inb.groupName === '스모크 친구 모임' && inb.kind === 'meetup',
    'Firestore: users/{리아}/inbox/{모임} = 보낸 사람 · 모임 이름·종류 · 지금 초대 코드', inb);

  /* ══════════ 노아: 초대 링크로 같은 모임에 (아직 카이의 친구 아님) ══════════ */
  const inviteG1 = await K.evaluate(id => inviteURL(groupById(id)), g1);
  const N = await open(ctxN, `${inviteG1}&emu&as=noa`, 'N');
  await signedIn(N);
  await N.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, g1);
  const nUid = await N.evaluate(() => myUid());
  await toHub(N);
  await N.waitForFunction(() => Array.isArray(FR.friends) && Array.isArray(FR.cards) && !FR.cardsJob);
  check(!(await N.$('#view .fcard')) && !(await text(N, '#view')).includes('스모크 비밀 모임'), '노아(카이의 친구 아님): 내 모임에 카이의 친구 공개 모임이 보이지 않음');
  const nDenied = await denied(N, async (k, g) => {
    const out = [];
    for (const job of [() => FB.F.getDocs(FB.F.collection(FB.db, 'users', k, 'cards')), () => FB.F.getDoc(FB.F.doc(FB.db, 'users', k, 'cards', g)), () => FB.F.getDoc(FB.F.doc(FB.db, 'groups', g)),
      () => FB.F.getDocs(FB.F.collection(FB.db, 'users', k, 'friends')), () => FB.F.getDocs(FB.F.collection(FB.db, 'profiles'))]) {
      try { await job(); out.push('ok'); } catch (e) { out.push(e.code); }
    }
    return out;
  }, kUid, g2);
  check(nDenied.every(x => x === 'permission-denied'), '노아가 직접 읽어도 거절: 카이의 카드 목록 · 카드 · 모임 문서 · 카이의 친구 목록 · 프로필 목록 (규칙)', nDenied);
  const nProfile = await N.evaluate(async k => { const s = await FB.F.getDoc(FB.F.doc(FB.db, 'profiles', k)); return s.exists() ? s.data().name : ''; }, kUid);
  check(nProfile === 'Kai', '로그인한 사람은 uid 를 알면 공개 프로필(이름·사진) 하나는 읽음');

  /* ══════════ 리아의 내 모임: 받은 초대 + 친구의 모임 → 초대로 참여 ══════════ */
  await L.waitForSelector(`#view [data-key="ib-${g1}"]`);
  await tap(L, '#view [data-action="friend-groups-refresh"]'); // 친구의 모임은 듣지 않음 → 새로 고침(또는 내 모임에 다시 들어올 때)
  await showFcard(L, g2);
  const lh = await text(L, '#view');
  check(['받은 초대', 'Kai님이 초대했어요', '스모크 친구 모임', '친구의 모임', '스모크 비밀 모임', 'Kai님의 간단 모임', '비밀번호', '1명'].every(s => lh.includes(s)) && await L.$eval('#fr-badge', b => b.textContent === '1'),
    '리아의 내 모임: 받은 초대(Kai → 스모크 친구 모임 · 참여/거절) + 친구의 모임(스모크 비밀 모임 · 비밀번호 · 1명) · 배지 1', lh.slice(0, 300));
  await noSideScroll(L, '내 모임(받은 초대 · 친구의 모임)');
  await shots(L, 'hub-friends');
  await shotsAt(L, 'hub-friends', 360, 640);
  await tap(L, `#view [data-action="inbox-join"][data-gid="${g1}"]`);
  await L.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, g1);
  await hasToast(L, '참여했어요');
  await until(() => gone(`users/${lUid}/inbox/${g1}`), '받은 초대 지움');
  check((await doc(`groups/${g1}`)).memberUids.includes(lUid) && await L.$eval('#fr-badge', b => b.hidden), '받은 초대 → 참여: 초대 링크와 같은 길로 들어가고 모임이 열림 · 받은 초대는 지워지고 배지도 사라짐');
  // 카이의 친구 초대 창: 이미 들어온 친구는 ‘이미 함께해요’
  await K.waitForFunction((id, u) => (groupById(id).memberUids || []).includes(u), {}, g1, lUid);
  await tap(K, '.ov.open [data-inv="friends"]');
  await K.waitForSelector(`.ov.open [data-pk-u="${lUid}"][disabled]`);
  check((await sheetText(K)).includes('이미 함께해요'), '친구 초대 창: 이미 멤버인 친구는 ‘이미 함께해요’로 골라지지 않음');
  await closeSheets(K);

  /* ══════════ 리아: 비밀번호로 들어가기 (틀림 → 30초 기다림 → 서버도 막음 → 맞음) ══════════ */
  await toHub(L);
  await showFcard(L, g2);
  await tap(L, `#view .fcard[data-gid="${g2}"]`);
  await sheetReady(L, '.ov.open form[data-pj] input[name="pw"]');
  const pjHead = await text(L, '.ov.open .pj-head');
  check(pjHead.includes('스모크 비밀 모임') && pjHead.includes('Kai님의 간단 모임') && pjHead.includes('1명'), '비밀번호 창: 카드에 보이던 것(이름 · 주인 · 날짜 · 인원)만', pjHead);
  await L.type('.ov.open input[name="pw"]', 'wrong-pass');
  await quietDenied(async () => {
    await tap(L, '.ov.open [data-pj-go]');
    await L.waitForSelector('.ov.open .pj-err');
  });
  const e1 = await text(L, '.ov.open .pj-err');
  check(e1.includes('비밀번호가 맞지 않거나 지금 들어갈 수 없는 모임이에요.') && /\d+초 뒤에 다시 할 수 있어요/.test(e1) && await L.$eval('.ov.open [data-pj-go]', b => b.disabled && /초 뒤에 다시/.test(b.textContent))
    && await L.$eval('.ov.open input[name="pw"]', i => i.value === ''),
    '틀린 비밀번호: ‘비밀번호가 맞지 않거나 지금 들어갈 수 없는 모임이에요’ + 30초 카운트다운 · 버튼 잠김 · 칸은 비움', e1);
  const j1 = await doc(`groups/${g2}/joins/${lUid}`);
  check(j1 && j1.pass === pbk(g2, 'wrong-pass') && !j1.pass1 && !!j1.passAt && !(await doc(`groups/${g2}`)).memberUids.includes(lUid), 'Firestore: 시도 기록(joins/{리아}.pass · passAt)은 남고 멤버는 아님');
  const left1 = await L.evaluate(g => passWait(g), g2);
  await sleep(1300);
  check(await L.evaluate((g, a) => passWait(g) < a, g2, left1), '카운트다운이 줄어듦');
  await noSideScroll(L, '비밀번호 입력(기다림)');
  await shots(L, 'pass-cooldown');
  await shotsAt(L, 'pass-cooldown', 360, 640);
  // 다른 기기인 척(이 기기의 기다림만 지움): 30초 안의 두 번째 시도는 맞는 비밀번호여도 서버 규칙이 막음
  await L.evaluate(g => FR.tries.delete(g), g2);
  await L.$eval('.ov.open input[name="pw"]', el => { el.value = ''; });
  await L.type('.ov.open input[name="pw"]', 'moim-1234');
  await L.waitForFunction(() => !document.querySelector('.ov.open [data-pj-go]').disabled);
  await quietDenied(async () => {
    await tap(L, '.ov.open [data-pj-go]');
    await L.waitForFunction(() => /잠시 뒤에 다시/.test((document.querySelector('.ov.open .pj-err') || {}).textContent || ''));
  });
  check(!(await doc(`groups/${g2}`)).memberUids.includes(lUid) && (await doc(`groups/${g2}/joins/${lUid}`)).pass === pbk(g2, 'wrong-pass'),
    '30초 안의 두 번째 시도: 서버 규칙이 거절 → ‘잠시 뒤에 다시’, 기록도 그대로');
  await L.waitForFunction(() => { const b = document.querySelector('.ov.open [data-pj-go]'); return b && !b.disabled && b.textContent.includes('들어가기'); }, { timeout: 45000 });
  await tap(L, '.ov.open [data-pj-go]');
  await L.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), { timeout: 20000 }, g2);
  await hasToast(L, '참여했어요');
  check((await doc(`groups/${g2}`)).memberUids.includes(lUid) && !overlaysOpen(await L.evaluate(() => overlays.length)), '30초가 지나 맞는 비밀번호: 들어가서 그 모임이 열림');
  await until(async () => ((await doc(`users/${kUid}/cards/${g2}`)) || {}).memberCount === 2, '카드 인원 2');
  ok('카이의 기기가 카드의 인원을 2명으로 맞춤 (멤버가 바뀔 때만 씀)');

  /* ══════════ 내보내기: 친구 이름 · 친구 코드 (해시 · 초대 코드는 빼고) ══════════ */
  const exp = await K.evaluate(async () => { const o = await buildExport(); return { code: o.친구코드, friends: o.친구, text: JSON.stringify(o) }; });
  check(exp.code === kCode && exp.friends.join() === 'Lia' && !exp.text.includes('passHash') && !exp.text.includes('inviteCode'), '내보내기: 친구 이름 · 내 친구 코드 (모임 비밀번호 해시 · 초대 코드는 빼고)', { code: exp.code, friends: exp.friends });

  /* ══════════ 같은 모임 멤버에서 친구 추가: 카이 → 노아 ══════════ */
  await openCard(K, g1);
  await tap(K, '[data-action="settings"]');
  await sheetReady(K, '.ov.open [data-act="members"]');
  await tap(K, '.ov.open [data-act="members"]');
  await K.waitForSelector(`.ov.open [data-fr-add="${nUid}"]`);
  check((await text(K, `.ov.open [data-key="mem-${lUid}"]`)).includes('친구') && !(await K.$(`.ov.open [data-fr-add="${lUid}"]`)), '함께하는 사람: 친구인 리아는 ‘친구’ 표시, 아닌 노아는 ‘친구 추가’ 버튼');
  await noSideScroll(K, '함께하는 사람(친구 추가)');
  await shots(K, 'members-friend');
  await tap(K, `.ov.open [data-fr-add="${nUid}"]`);
  await hasToast(K, 'Noa님에게 친구 요청을 보냈어요');
  await K.waitForFunction(u => (document.querySelector(`.ov.open [data-key="mem-${u}"]`) || {}).textContent.includes('요청함'), {}, nUid);
  await N.waitForFunction(() => FR.reqs.length === 1 && document.querySelector('#fr-badge').textContent === '1');
  await tap(N, '#fr-btn');
  await N.waitForSelector(`.ov.open [data-rq-ok="${kUid}"]`);
  await tap(N, `.ov.open [data-rq-ok="${kUid}"]`);
  await hasToast(N, 'Kai님과 친구가 됐어요');
  await until(async () => !!(await doc(`users/${kUid}/friends/${nUid}`)) && !!(await doc(`users/${nUid}/friends/${kUid}`)), '카이·노아 친구');
  ok('같은 모임 멤버에서 ‘친구 추가’ → 노아가 수락 → 서로 친구 (코드 없이)');
  await N.waitForSelector('.ov.open .fr-code');
  const nCode = await N.evaluate(() => FR.code);
  await closeSheets(N);
  await closeSheets(K);

  /* ══════════ 승인제: 카이의 행사 · 관리자 리아가 노아의 요청을 수락 ══════════ */
  await toHub(K);
  const g3 = await mkGroup(K, { 이름: '스모크 승인 행사', kind: 'event', 시작일: ymdOff(15) });
  await fresh(K, g3);
  await K.evaluate((id, u) => sendInvites(id, [u]), g3, lUid);
  await toHub(L);
  await L.waitForSelector(`#view [data-action="inbox-join"][data-gid="${g3}"]`);
  await tap(L, `#view [data-action="inbox-join"][data-gid="${g3}"]`);
  await L.waitForFunction(id => S.trip === id && FB.loaded.has(id), {}, g3);
  await K.waitForFunction((id, u) => (groupById(id).memberUids || []).includes(u), {}, g3, lUid);
  await K.evaluate((id, u) => setAdmin(id, u, true), g3, lUid);
  await L.waitForFunction(id => isAdmin(groupById(id)), {}, g3);
  await K.evaluate(id => openJoinMode(id), g3);
  await sheetReady(K, '.ov.open [data-jm="approval"]');
  await tap(K, '.ov.open [data-jm="approval"]');
  await tap(K, '.ov.open [data-jm-save]');
  await hasToast(K, '요청이 오면 여기서 수락해요');
  await until(async () => ((await doc(`users/${kUid}/cards/${g3}`)) || {}).mode === 'approval', '승인 카드');
  ok('카이: 행사를 친구 공개 + 승인으로 (리아는 관리자)');
  // 노아: 친구의 모임에 행사(승인) → 참여 요청
  await toHub(N);
  await tap(N, '#view [data-action="friend-groups-refresh"]');
  await showFcard(N, g3);
  const n3 = await text(N, `#view .fcard[data-gid="${g3}"]`);
  const nOther = await N.evaluate(id => !document.querySelector(`#view .fcard[data-gid="${id}"]`) && (FR.cards || []).some(c => c.gid === id), g2);
  await showFcard(N, g2);
  check(n3.includes('승인') && nOther, '노아(이제 카이의 친구): 친구의 모임에 승인 행사(행사 탭)와 비밀번호 모임(간단 모임 탭)이 각자 종류 탭에 보임');
  await showFcard(N, g3);
  await tap(N, `#view .fcard[data-gid="${g3}"]`);
  await sheetReady(N, '.ov.open [data-ak="send"]');
  await noSideScroll(N, '참여 요청');
  await shots(N, 'ask-join');
  await tap(N, '.ov.open [data-ak="send"]');
  await hasToast(N, '참여 요청을 보냈어요');
  const req3 = await doc(`groups/${g3}/requests/${nUid}`);
  await until(async () => (((await doc(`users/${nUid}`)) || {}).groupReqs || []).includes(g3), '노아의 보낸 참여 요청 목록');
  check(req3 && req3.name === 'Noa' && Object.keys(req3).sort().join() === 'at,name,photo', 'Firestore: groups/{행사}/requests/{노아} = { name, photo, at } · 노아의 보낸 참여 요청 목록', req3);
  await N.waitForFunction(id => (document.querySelector(`#view .fcard[data-gid="${id}"]`) || {}).textContent.includes('요청함'), {}, g3);
  ok('노아의 카드: ‘요청함’');
  // 리아(관리자): 내 모임 카드에 ‘요청 1’ → 모임을 열면 안내 → 친구에게 보이기에서 수락
  await toHub(L);
  await showCard(L, g3);
  await L.waitForSelector(`#view [data-key="g-${g3}"] .kb.req`);
  check((await text(L, `#view [data-key="g-${g3}"] .kb.req`)) === '요청 1', '관리자 리아의 내 모임 카드: ‘요청 1’ 배지');
  await openCard(L, g3);
  await hasToast(L, '참여 요청 1개가 기다리고 있어요');
  await tap(L, '[data-action="settings"]');
  await L.waitForSelector('.ov.open [data-act="joinmode"] .count-dot');
  await tap(L, '.ov.open [data-act="joinmode"]');
  await L.waitForSelector(`.ov.open [data-jr-ok="${nUid}"]`);
  const lt = await sheetText(L);
  check(lt.includes('참여 요청') && lt.includes('Noa') && (await helpText(L)).includes('Kai님(주인)의') && lt.includes('Kai님의 친구'), '관리자: 친구에게 보이기 창에 참여 요청 목록(노아 · 카이의 친구 · 거절/수락), 누구의 친구가 보는지는 ? 도움말');
  await noSideScroll(L, '참여 요청 목록');
  await shots(L, 'approval-requests');
  await shotsAt(L, 'approval-requests', 360, 640);
  await tap(L, `.ov.open [data-jr-ok="${nUid}"]`);
  await sheetReady(L, '.ov.open [data-ar="member"]'); // 수락하는 사람이 역할을 고름 (함께 고치기 · 보기만)
  check((await sheetText(L)).includes('함께 고치기로 수락') && (await sheetText(L)).includes('보기만으로 수락'), '수락 → 함께 고치기로 수락 · 보기만으로 수락 고르기');
  await tap(L, '.ov.open [data-ar="member"]');
  await hasToast(L, 'Noa님이 들어왔어요');
  await N.waitForFunction(id => !!groupById(id), { timeout: 20000 }, g3);
  await hasToast(N, '스모크 승인 행사 모임에 들어갔어요');
  await until(async () => !(((await doc(`users/${nUid}`)) || {}).groupReqs || []).includes(g3), '노아의 보낸 참여 요청 정리');
  check((await doc(`groups/${g3}`)).memberUids.includes(nUid) && await gone(`groups/${g3}/requests/${nUid}`), '관리자 수락(한 batch): 노아가 멤버가 되고 요청은 지워짐 · 노아 화면에 새로고침 없이 그 모임 + ‘들어갔어요’');
  await closeSheets(L);

  /* ══════════ 탈퇴 준비: 노아가 승인 요청 하나 · 친구 요청 하나를 걸어 둠 ══════════ */
  await K.evaluate(id => openJoinMode(id), g2);
  await sheetReady(K, '.ov.open [data-jm="approval"]');
  await tap(K, '.ov.open [data-jm="approval"]');
  await tap(K, '.ov.open [data-jm-save]');
  await until(async () => ((await doc(`users/${kUid}/cards/${g2}`)) || {}).mode === 'approval', 'G2 승인 카드');
  check(!('passHash' in (await doc(`groups/${g2}`))), '비밀번호에서 승인으로 바꾸면 passHash 는 지워짐');
  await tap(N, '#view [data-action="friend-groups-refresh"]');
  await N.waitForFunction(id => (FR.cards || []).some(c => c.gid === id && c.mode === 'approval') && !FR.cardsJob, {}, g2);
  await showFcard(N, g2);
  await tap(N, `#view .fcard[data-gid="${g2}"]`);
  await sheetReady(N, '.ov.open [data-ak="send"]');
  await tap(N, '.ov.open [data-ak="send"]');
  await hasToast(N, '참여 요청을 보냈어요');
  await openCard(N, g1);
  await tap(N, '[data-action="settings"]');
  await tap(N, '.ov.open [data-act="members"]');
  await N.waitForSelector(`.ov.open [data-fr-add="${lUid}"]`);
  await tap(N, `.ov.open [data-fr-add="${lUid}"]`);
  await hasToast(N, 'Lia님에게 친구 요청을 보냈어요');
  check(!!(await doc(`groups/${g2}/requests/${nUid}`)) && !!(await doc(`users/${lUid}/requests/${nUid}`)), '노아: 승인 요청(비밀 모임) · 리아에게 친구 요청이 걸려 있음');
  await closeSheets(N);
  await closeSheets(K);

  /* ══════════ 친구 끊기: 카이 ↔ 리아 ══════════ */
  await toHub(K);
  await tap(K, '#fr-btn');
  await K.waitForSelector(`.ov.open [data-fr-menu="${lUid}"]`);
  await tap(K, `.ov.open [data-fr-menu="${lUid}"]`);
  await sheetReady(K, '.ov.open [data-m="out"]');
  await tap(K, '.ov.open [data-m="out"]');
  await sheetReady(K, '.ov.open [data-ok]');
  check((await sheetText(K)).includes('Lia님과 친구를 끊을까요?'), '친구 메뉴 → 친구 끊기 → 확인 창');
  await tap(K, '.ov.open [data-ok]');
  await hasToast(K, 'Lia님과 친구를 끊었어요');
  check(await gone(`users/${kUid}/friends/${lUid}`) && await gone(`users/${lUid}/friends/${kUid}`) && !(await K.$(`.ov.open [data-key="f-${lUid}"]`)), '친구 끊기: 서로의 목록에서 지워짐 (한 batch)');
  const lCards = await denied(L, async k => { try { await FB.F.getDocs(FB.F.collection(FB.db, 'users', k, 'cards')); return 'ok'; } catch (e) { return e.code; } }, kUid);
  check(lCards === 'permission-denied', '끊은 뒤 리아는 카이의 카드를 읽지 못함 (같은 모임에는 그대로)', lCards);
  await closeSheets(K);

  /* ── 개인정보 안내: 친구가 볼 수 있는 것 ── */
  await tap(K, '[data-action="settings"]');
  await tap(K, '.ov.open [data-act="privacy"]');
  await sheetReady(K, '.ov.open .doc');
  let pv = await sheetText(K); // 섹션마다 ? 도움말의 글까지 (자세한 줄은 도움말에)
  for (const k of await K.$$eval('.ov.open .doc .pv-sec [data-help]', els => els.map(e => e.dataset.help))) pv += ` ${await helpText(K, `.ov.open [data-help="${k}"]`)}`;
  check(['친구가 볼 수 있는 것', '프로필 이름과 사진', '친구에게 보이기', '계정 id나 친구 코드를 알 때만', '이메일로 찾을 수는 없어요', 'SHA-256'].every(s => pv.includes(s)), '개인정보 안내: 친구가 보는 것 · uid/코드를 알 때만 이름·사진 · 이메일 검색 없음 · 비밀번호 해시');
  await closeSheets(K);

  /* ══════════ 노아 회원 탈퇴: 친구 정리 ══════════ */
  await toHub(N);
  await tap(N, '[data-action="settings"]');
  await tap(N, '.ov.open [data-act="delete-account"]');
  await sheetReady(N, '.ov.open [data-next]');
  check((await text(N, '.ov.open .sheet-b')).includes('친구 관계'), '탈퇴 안내에 친구 정리가 들어감');
  await tap(N, '.ov.open [data-next]');
  await sheetReady(N, '.ov.open input[name="v"]');
  await N.type('.ov.open input[name="v"]', '탈퇴');
  await N.evaluate(() => { window.beforeWipe = true; });
  await tap(N, '.ov.open [data-go]');
  await N.waitForFunction(() => !window.beforeWipe && !!document.querySelector('#gate:not([hidden]) [data-action="login"]'), { timeout: 60000 });
  const left = {
    profile: await gone(`profiles/${nUid}`), code: await gone(`friendCodes/${nCode}`),
    kaiList: await gone(`users/${kUid}/friends/${nUid}`), ownList: !(await restList(`users/${nUid}/friends`)).length,
    sentReq: await gone(`users/${lUid}/requests/${nUid}`), groupReq: await gone(`groups/${g2}/requests/${nUid}`),
    user: await gone(`users/${nUid}`), auth: !(await authUser(nUid)),
  };
  check(Object.values(left).every(Boolean), '탈퇴: 공개 프로필 · 친구 코드 · 상대(카이) 목록의 나 · 내 친구 목록 · 보낸 친구 요청 · 보낸 승인 요청 · users 문서 · 로그인 계정이 지워짐', left);

  for (const p of [K, L, N]) await p.close();
  for (const c of [ctxK, ctxL, ctxN]) await c.close();
}
const overlaysOpen = n => n > 0;
