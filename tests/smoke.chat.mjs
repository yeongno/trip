/* 대화(chat.js): 모임 · 그룹 · 친구 1:1 방.
 * 화면 테스트에는 서버 트리거가 돌지 않아서, 방 색인 users/{uid}/rooms 의 at · by 는 이 테스트가 규칙을 끈 관리자 길로 씀(functions/chat.js 가 하는 일의 흉내) */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const REST = 'http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents';
const val = v => (Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : typeof v === 'boolean' ? { booleanValue: v } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'number' ? { integerValue: String(v) }
  : v && v.ts ? { timestampValue: v.ts } : v && typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } } : { stringValue: String(v) });

export async function chatFlow(h) {
  const { browser, BASE, open, check, tap, sheetReady, signedIn, onHub, openCard, closeSheets, hasToast, topText, noSideScroll, shotsAt, restGet, restList, mkGroup, sleep, quietDenied, SHOTS, join, png } = h;
  const owner = { Authorization: 'Bearer owner', 'content-type': 'application/json' };
  const patch = async (path, o, drop = []) => {
    const mask = Object.keys(o).concat(drop).map(k => `updateMask.fieldPaths=${encodeURIComponent(/^\w+$/.test(k) ? k : `\`${k}\``)}`).join('&');
    const r = await fetch(`${REST}/${path}?${mask}`, { method: 'PATCH', headers: owner, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)])) }) });
    if (!r.ok) throw new Error(`REST ${r.status}: ${await r.text()}`);
  };
  const erase = path => fetch(`${REST}/${path}`, { method: 'DELETE', headers: owner });
  const until = async (fn, what, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`); await sleep(200); } };
  const idOf = d => d.name.split('/').pop();
  const chats = async path => (await restList(`${path}/chat`)).map(d => ({ id: idOf(d), f: d.fields })).sort((a, b) => (a.f.at.timestampValue < b.f.at.timestampValue ? -1 : 1));
  const texts = async path => (await chats(path)).map(d => d.f.text.stringValue);
  /** 서버 흉내: 그 방의 마지막 글로 사람마다 색인을 씀. keys: { uid: 방 열쇠 } */
  const serve = async (path, keys) => {
    const last = (await chats(path)).pop();
    await Promise.all(Object.entries(keys).map(([u, k]) => patch(`users/${u}/rooms/${k}`, { at: { ts: last.f.at.timestampValue }, by: last.f.uid.stringValue })));
  };
  const top = '.ov.chat-ov.open';
  const inRoom = async p => { await p.waitForSelector(`${top} .ch-log`); await p.waitForFunction(() => { const t = document.querySelector('.ov.chat-ov .ch-top'); return t && !t.querySelector('.spin'); }); await sleep(120); };
  const log = p => p.evaluate(() => [...document.querySelectorAll('.ov.chat-ov.open .ch-rows > *')].map(e => {
    if (e.classList.contains('ch-day')) return '[날]';
    if (e.classList.contains('ch-mark')) return '[줄]';
    const x = e.querySelector('.ch-x');
    return `${e.classList.contains('mine') ? '나:' : ''}${x ? x.textContent : e.textContent.trim()}`;
  }));
  const sees = (p, t) => p.waitForFunction(t => [...document.querySelectorAll('.ov.chat-ov.open .ch-x')].some(e => e.textContent === t), {}, t);
  const type = (p, t) => p.evaluate(t => { const a = document.querySelector('.ov.chat-ov.open textarea'); a.value = t; a.dispatchEvent(new Event('input', { bubbles: true })); }, t);
  const send = async (p, t) => { await type(p, t); await tap(p, `${top} .cm-send`); };
  const say = async (p, t) => { await send(p, t); await p.waitForFunction(t => [...document.querySelectorAll('.ov.chat-ov.open .ch-m')].some(e => e.querySelector('.ch-x') && e.querySelector('.ch-x').textContent === t && !e.matches('.wait,.fail')), {}, t); };
  /** 글의 메뉴를 열고 고름. 돌려주는 값: 메뉴의 줄들 */
  const menu = async (p, t, pick) => {
    await p.evaluate(t => { const r = [...document.querySelectorAll('.ov.chat-ov.open .ch-m')].find(e => e.querySelector('.ch-x') && e.querySelector('.ch-x').textContent === t); r.querySelector('.ch-more').click(); }, t);
    await sheetReady(p, '.ov.open:not(.chat-ov) [data-m]');
    const rows = await p.$$eval('.ov.open:not(.chat-ov) [data-m]', els => els.map(e => e.textContent.trim()));
    if (pick) { await p.evaluate(x => [...document.querySelectorAll('.ov.open:not(.chat-ov) [data-m]')].find(e => e.textContent.trim() === x).click(), pick); await sleep(380); }
    else { await p.evaluate(() => closeOverlay()); await sleep(380); }
    return rows;
  };
  const okBtn = async p => { await p.waitForFunction(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.querySelector('[data-ok]'); }); await sleep(100); await p.evaluate(() => [...document.querySelectorAll('.ov.open')].pop().querySelector('[data-ok]').click()); };
  const badge = p => p.$eval('#chat-badge', b => (b.hidden ? '' : b.textContent));
  const clearT = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const toasts = p => p.$eval('#toasts', e => e.textContent);
  const listRows = p => p.$$eval('.ov.chat-list-ov.open .ch-room', els => els.map(e => [e.dataset.room, e.querySelector('.nm').textContent, e.querySelector('.ch-un').textContent]));

  // 사진
  const dir = join(tmpdir(), 'uritrip-chat'); mkdirSync(dir, { recursive: true });
  const file = (name, buf) => { const p = join(dir, name); writeFileSync(p, buf); return p; };
  const big = file('big.png', png(2400, 1500)), tall = file('tall.png', png(300, 1800)), note = file('note.txt', Buffer.from('사진이 아님')), heic = join(SHOTS, '..', 'fixtures', 'rot6.heic');
  const pickPics = async (p, ...paths) => (await p.$(`${top} .ch-add input`)).uploadFile(...paths);
  const picsReady = (p, n) => p.waitForFunction(n => document.querySelectorAll('.ov.chat-ov.open .ch-pics img').length === n && !document.querySelector('.ov.chat-ov.open .ch-pics .spin'), {}, n);
  const pics = async path => (await restList(`${path}/chatPics`)).map(d => ({ id: idOf(d), f: d.fields }));
  const sent = p => p.waitForFunction(() => !document.querySelector('.ov.chat-ov.open .ch-m.wait'));
  const picCount = (p, n) => p.waitForFunction(n => document.querySelectorAll('.ov.chat-ov.open .ch-pic img').length === n, {}, n);
  /** 사진 글의 메뉴 (n 번째 사진) */
  const picMenu = async (p, n, pick) => {
    await p.evaluate(n => [...document.querySelectorAll('.ov.chat-ov.open .ch-pic')][n].closest('.ch-m').querySelector('.ch-more').click(), n);
    await sheetReady(p, '.ov.open:not(.chat-ov) [data-m]');
    const rows = await p.$$eval('.ov.open:not(.chat-ov) [data-m]', els => els.map(e => e.textContent.trim()));
    if (pick) await p.evaluate(x => [...document.querySelectorAll('.ov.open:not(.chat-ov) [data-m]')].find(e => e.textContent.trim() === x).click(), pick); else await p.evaluate(() => closeOverlay());
    await sleep(380);
    return rows;
  };

  /* ══════════ 데모: 대화가 없음 ══════════ */
  const ctx0 = await browser.createBrowserContext(), X = await open(ctx0, `${BASE}?demo`, '대화 데모');
  await X.waitForFunction(() => MODE === 'demo' && !document.querySelector('#app').hidden);
  await X.evaluate(() => TripChat.open());
  check(await X.evaluate(() => document.querySelector('#chat-btn').hidden && !overlays.length && !TripChat.openKey('g_x') && TripChat.viewing() === ''), '데모: 대화 버튼이 없고 열리지 않음');
  await X.close(); await ctx0.close();

  /* ══════════ 준비: 세 사람 · 모임 하나 ══════════ */
  const [cA, cB, cC] = await Promise.all([1, 2, 3].map(() => browser.createBrowserContext()));
  const A = await open(cA, `${BASE}?emu&as=chatana`, '대화 A'), B = await open(cB, `${BASE}?emu&as=chatbin`, '대화 B'), C = await open(cC, `${BASE}?emu&as=chatcho`, '대화 C');
  for (const p of [A, B, C]) { await signedIn(p); await onHub(p); }
  const me = await Promise.all([A, B, C].map(p => p.evaluate(() => ({ uid: myUid(), name: getMe() }))));
  const [a, b, c] = me.map(x => x.uid), [an, bn] = me.map(x => x.name);
  check(await A.evaluate(() => !document.querySelector('#chat-btn').hidden && document.querySelector('#chat-btn').getAttribute('aria-label') === '대화') && await badge(A) === '', '로그인하면 머리에 대화 버튼 (안 읽은 것이 없으면 배지 없음)');
  for (const w of [360, 375, 390, 430]) {
    await A.setViewport({ width: w, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(120);
    const r = await A.evaluate(() => { const t = document.querySelector('#brand-t'), bs = [...document.querySelectorAll('.top .hbtn')].filter(x => !x.hidden && x.getClientRects().length); return { cut: t.scrollWidth > t.clientWidth, over: document.documentElement.scrollWidth - innerWidth, right: Math.max(...bs.map(x => x.getBoundingClientRect().right)) <= innerWidth, n: bs.length, small: bs.some(x => x.getBoundingClientRect().width < 43.5) }; });
    check(!r.cut && r.over <= 0 && r.right && !r.small && r.n >= 5, `${w}px: 머리에 버튼 ${r.n}개가 다 들어가고 앱 이름이 잘리지 않음`, r);
  }
  await A.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const gid = await mkGroup(A, { 이름: '산책 모임', kind: 'meetup', 시작일: '' });
  await until(async () => (await restGet(`groups/${gid}`)).status === 200, '모임이 서버에');
  const people = u => Object.fromEntries(me.filter(x => u.includes(x.uid)).map(x => [x.uid, { name: x.name, photo: 'av:1' }]));
  await patch(`groups/${gid}`, { memberUids: [a, b, c], people: people([a, b, c]), viewers: [c] });
  for (const p of [B, C]) await p.waitForFunction(id => !!groupById(id), {}, gid);
  const G = `groups/${gid}`, key = `g_${gid}`;

  /* ══════════ 처음 보내기: 대화 규칙 · 글의 모양 · 실시간 ══════════ */
  await openCard(A, gid); await tap(A, '#chat-btn'); await inRoom(A);
  check((await topText(A)).includes('아직 메시지가 없어요') && await A.$eval(`${top} h3`, e => e.textContent) === '산책 모임', '모임 안의 대화 버튼은 그 모임의 방을 바로 엶 (빈 방의 한 줄)');
  await tap(A, `${top} .ch-starters button`);
  check(await A.$eval(`${top} textarea`, e => e.value === '안녕하세요' && document.activeElement === e) && !(await chats(G)).length, '첫 인사를 고르면 전송 전에 입력칸에서 고칠 수 있음');
  await openCard(B, gid); await tap(B, '#chat-btn'); await inRoom(B);
  await send(A, '안녕하세요');
  await sheetReady(A, '.ov.open [data-ok]');
  const rules = await topText(A);
  check(rules.includes('대화 규칙') && ['불법 촬영물과 성 착취물', '괴롭힘과 혐오, 사기와 광고', '개인정보', '운영자가 확인할 수 있어요', '6개월 뒤 지워져요', '동의하고 시작'].every(x => rules.includes(x)), '처음 보내기 전에 대화 규칙 창', rules);
  await shotsAt(A, 'chat-rules', 360, 640);
  await A.evaluate(() => closeOverlay()); await sleep(380);
  check(!(await chats(G)).length && await A.$eval(`${top} textarea`, e => e.value) === '안녕하세요', '동의하지 않으면 보내지 않고 쓰던 글은 그대로');
  await tap(A, `${top} .cm-send`); await okBtn(A);
  await sees(B, '안녕하세요');
  const d0 = (await chats(G))[0], now = Date.now(), exp = (Date.parse(d0.f.expireAt.timestampValue) - now) / 864e5;
  check(/^\d{10}_/.test(d0.id) && d0.id.slice(11) === a && Object.keys(d0.f).sort().join() === 'at,expireAt,text,uid' && exp > 179 && exp < 181 && Math.abs(+d0.id.slice(0, 10) * 1000 - Date.parse(d0.f.at.timestampValue)) < 5000, '글 문서: 칸 넷 · id 는 초와 내 uid · 보관 기한 180일', { id: d0.id, f: Object.keys(d0.f), exp });
  check((await restGet(`users/${a}`)).doc.fields.chatOk.integerValue === '1', '동의한 것은 내 계정 문서에');
  await say(A, '오늘 저녁 일곱 시'); await say(B, '좋아요').catch(async () => { await okBtn(B); await sees(A, '좋아요'); });
  await sees(A, '좋아요');
  check((await log(A)).join('|') === '[날]|나:안녕하세요|나:오늘 저녁 일곱 시|좋아요' && (await log(B)).join('|') === '[날]|안녕하세요|오늘 저녁 일곱 시|나:좋아요', '두 사람이 주고받음 (내 글은 오른쪽)', [await log(A), await log(B)]);
  await say(A, '그럼 그때 봐요');
  check(!(await A.evaluate(() => overlays.length > 1)), '대화 규칙은 한 번만 물음');
  const look = await B.evaluate(() => { const r = [...document.querySelectorAll('.ch-m')]; return { faces: r.map(e => !!e.querySelector('.pav')), names: r.map(e => (e.querySelector('.ch-n') || {}).textContent || ''), times: r.map(e => !!e.querySelector('time')) }; });
  check(look.faces.join() === 'true,false,false,true' && look.names[0] === an && look.names[1] === '' && look.times.join() === 'false,true,true,true', '이어 쓴 글은 묶어서 얼굴과 이름은 처음, 때는 끝에 한 번', look);
  await A.evaluate(() => { const t = document.querySelector('.ov.chat-ov textarea'); t.focus(); });

  /* ══════════ 안 읽음: 배지 · 알림 한 줄 · 목록 · 여기까지 읽었어요 ══════════ */
  await until(async () => ((await restGet(`users/${b}/rooms/${key}`)).doc || { fields: {} }).fields.read, 'B 의 읽은 때');
  const rd = (await restGet(`users/${b}/rooms/${key}`)).doc.fields;
  check(Object.keys(rd).join() === 'read' && !!rd.read.timestampValue, '맨 아래를 보고 있으면 읽은 때만 씀(서버 시각)');
  await serve(G, { [a]: key, [b]: key, [c]: key }); await sleep(500);
  check(await badge(B) === '' && !/새 메시지/.test(await toasts(B)), '보고 있는 방은 안 읽음도 알림도 아님');
  await closeSheets(B); await clearT(B);
  await say(A, '하나'); await say(A, '둘'); await say(A, '셋');
  await serve(G, { [a]: key, [b]: key, [c]: key });
  await hasToast(B, '산책 모임에 새 메시지');
  await B.waitForFunction(() => !document.querySelector('#chat-badge').hidden);
  check(await badge(B) === '1' && (await B.$eval('#chat-btn', e => e.getAttribute('aria-label'))) === '대화, 안 읽은 대화 1개' && await badge(A) === '', '다른 사람의 새 글: 알림 한 줄과 배지(안 읽은 방의 수), 쓴 사람에게는 없음');
  await B.evaluate(() => goHub()); await onHub(B); await clearT(B);
  await tap(B, '#chat-btn'); await sheetReady(B, '.ov.chat-list-ov.open .ch-room');
  await B.waitForFunction(() => /3/.test(document.querySelector('.chat-list-ov .ch-un').textContent));
  check(JSON.stringify(await listRows(B)) === JSON.stringify([[key, '산책 모임', '3개 안 읽음']]) && (await topText(B)).includes('간단 모임'), '내 모임의 대화 버튼은 목록: 이름 · 종류 · 안 읽은 수', await listRows(B));
  const calm = await B.evaluate(async () => {
    const F = FB.F, box = document.querySelector('[data-chat-list]'); let count = 0, dom = 0;
    FB.F = { ...F, getCountFromServer: q => { count++; return F.getCountFromServer(q); } };
    const o = new MutationObserver(l => { dom += l.length; }); o.observe(box, { childList: true, subtree: true, attributes: true, characterData: true });
    await new Promise(r => setTimeout(r, 1200)); o.disconnect(); FB.F = F;
    return { count, dom };
  });
  check(!calm.count && !calm.dom, '목록을 열어 둔 동안 다시 세거나 다시 그리지 않음', calm);
  await noSideScroll(B, '대화 목록'); await shotsAt(B, 'chat-list', 360, 640);
  const filterRooms = async f => { await tap(B, `.ov.chat-list-ov [data-filter="${f}"]`); return listRows(B); };
  check(!await B.$('.chat-list-ov [data-new] svg') && (await filterRooms('draft')).length === 0 && (await filterRooms('unread'))[0]?.[0] === key, '대화 상대 찾기는 글자만, 안 읽은 방과 쓰던 글을 따로 거름');
  await filterRooms('all');
  await tap(B, `.ov.chat-list-ov [data-room="${key}"]`); await inRoom(B); await sees(B, '셋');
  check((await log(B)).slice(-4).join('|') === '[줄]|하나|둘|셋' && (await topText(B)).includes('여기까지 읽었어요'), '안 읽은 첫 글 위에 ‘여기까지 읽었어요’', await log(B));
  await B.waitForFunction(() => document.querySelector('#chat-badge').hidden);
  check(await B.evaluate(k => TripChat.viewing() === k, key), '읽으면 배지가 사라지고, 보고 있는 방의 열쇠를 알려 줌');
  await tap(B, `${top} [data-c="list"]`); await B.waitForFunction(() => overlays.length === 1); await sleep(350);
  check(!!(await B.$('.ov.chat-list-ov.open')) && (await listRows(B))[0][2] === '' && await B.evaluate(() => TripChat.viewing() === ''), '창 머리의 목록 버튼은 목록으로');
  await tap(B, `.ov.chat-list-ov [data-room="${key}"]`); await inRoom(B);
  await B.goBack(); await B.waitForFunction(() => overlays.length === 1);
  check(!!(await B.$('.ov.chat-list-ov')), '‘뒤로’ 한 번이면 방에서 목록으로');
  await closeSheets(B);

  /* ══════════ 답장 · 복사 · 지우기 ══════════ */
  await openCard(B, gid); await tap(B, '#chat-btn'); await inRoom(B); await sees(B, '하나');
  const swipeReply = async (dx, dy) => {
    const pt = await B.evaluate(() => {
      const b = [...document.querySelectorAll('.ch-x')].find(x => x.textContent === '하나').getBoundingClientRect();
      return { x: b.left + 4, y: b.top + 8 };
    });
    await B.touchscreen.touchStart(pt.x, pt.y);
    for (let i = 1; i <= 4; i++) await B.touchscreen.touchMove(pt.x + dx * i / 4, pt.y + dy * i / 4);
    await B.touchscreen.touchEnd(); await sleep(180);
    return B.$eval(`${top} .ch-reply`, e => e.hidden ? '' : e.textContent.trim());
  };
  check(!await swipeReply(28, 0) && !await swipeReply(12, -38), '짧게 밀거나 위로 스크롤할 때는 답장이 열리지 않음');
  await type(B, '먼저 쓴 글');
  check(await swipeReply(72, 2) === `${an}에게 답장하나` && await B.$eval(`${top} textarea`, e => e.value === '먼저 쓴 글' && document.activeElement === e), '오른쪽으로 밀어 답장해도 쓰던 글은 유지');
  await tap(B, `${top} [data-c="unreply"]`); await type(B, '');
  check((await menu(B, '하나')).join() === '답장,복사,신고,차단' && (await menu(B, '좋아요')).join() === '답장,복사,지우기', '글 메뉴: 남의 글에는 신고와 차단, 내 글에는 지우기');
  await menu(B, '하나', '답장');
  check((await B.$eval(`${top} .ch-reply`, e => e.textContent.trim())) === `${an}에게 답장하나`, '답장: 입력 줄 위에 답하는 글의 한 줄', await B.$eval(`${top} .ch-reply`, e => e.textContent.trim()));
  const replyOf = p => p.$eval(`${top} .ch-reply`, e => (e.hidden ? '' : e.textContent.trim()));
  await closeSheets(B); await tap(B, '#chat-btn'); await inRoom(B); await sees(B, '하나'); await sleep(300);
  check(await replyOf(B) === `${an}에게 답장하나`, '답장을 걸고 창을 닫았다 열면 글이 온 뒤 답하는 글의 내용이 다시 나옴', await replyOf(B));
  await say(B, '하나에 답해요'); await sees(A, '하나에 답해요');
  const re = (await chats(G)).pop();
  check(re.f.re.stringValue === (await chats(G)).find(x => x.f.text.stringValue === '하나').id && await B.$eval(`${top} .ch-reply`, e => e.hidden) && await A.evaluate(() => [...document.querySelectorAll('.ch-m')].pop().querySelector('.ch-re').textContent) === `나하나`, '보낸 글에 답한 글의 id, 받은 쪽에도 그 글의 앞부분');
  await A.evaluate(() => [...document.querySelectorAll('.ch-m')].pop().querySelector('.ch-re').click());
  await A.waitForFunction(() => { const x = document.querySelector('.ch-m.hit .ch-x'); return x && x.textContent === '하나'; });
  check(await A.evaluate(() => document.activeElement === document.querySelector('.ch-m.hit')), '답장의 앞부분을 누르면 그 글로 (초점도)');
  await B.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = t; } } }); });
  await menu(B, '둘', '복사');
  check(await B.evaluate(() => window.__copied) === '둘', '복사');
  await hasToast(B, '메시지를 복사했어요.');
  await menu(B, '좋아요', '지우기'); check((await topText(B)).includes('메시지를 지울까요?') && (await topText(B)).includes('되돌릴 수 없어요'), '지우기는 확인 창을 거침');
  await okBtn(B);
  await A.waitForFunction(() => ![...document.querySelectorAll('.ch-x')].some(e => e.textContent === '좋아요'));
  check(!(await texts(G)).includes('좋아요'), '내 글 지우기: 서버와 상대 화면에서도 사라짐');
  check((await menu(A, '하나에 답해요')).join() === '답장,복사,지우기,신고,차단', '주인은 남의 글도 지울 수 있음');
  await say(B, '답장 걸린 글'); await sees(A, '답장 걸린 글'); await menu(A, '답장 걸린 글', '답장');
  await menu(B, '답장 걸린 글', '지우기'); await okBtn(B); await A.waitForFunction(() => ![...document.querySelectorAll('.ch-x')].some(e => e.textContent === '답장 걸린 글')); await sleep(200);
  check(await replyOf(A) === '답장지워진 글', '답장을 걸어 둔 글을 상대가 지우면 입력 줄 위에도 ‘지워진 글’', await replyOf(A)); await tap(A, `${top} [data-c="unreply"]`);
  await say(B, '지워질 글'); await sees(A, '지워질 글');
  await menu(A, '지워질 글', '지우기'); await okBtn(A);
  await B.waitForFunction(() => ![...document.querySelectorAll('.ch-x')].some(e => e.textContent === '지워질 글'));
  check(!(await texts(G)).includes('지워질 글'), '주인이 남의 글을 지움');
  await menu(A, '하나', '지우기'); await okBtn(A);
  await B.waitForFunction(() => [...document.querySelectorAll('.ch-re')].some(e => e.textContent === '지워진 글'));
  check(true, '답한 글이 지워지면 ‘지워진 글’');

  /* ══════════ 신고 ══════════ */
  await menu(B, '둘', '신고'); await sheetReady(B, '.ov.open textarea[name="why"]');
  await noSideScroll(B, '신고 창');
  await B.$eval('.ov.open textarea[name="why"]', e => { e.value = '  광고 같아요 '; });
  await okBtn(B); await hasToast(B, '신고했어요.');
  const m2 = (await chats(G)).find(x => x.f.text.stringValue === '둘'), rid = `${key}_${m2.id}_${b}`, rep = (await restGet(`reports/${rid}`)).doc.fields;
  check(Object.keys(rep).sort().join() === 'at,by,expireAt,mid,pic,room,text,uid,why' && rep.by.stringValue === b && rep.room.stringValue === key && rep.mid.stringValue === m2.id && rep.uid.stringValue === a && rep.text.stringValue === '둘' && rep.pic.booleanValue === false && rep.why.stringValue === '광고 같아요' && Math.abs((Date.parse(rep.expireAt.timestampValue) - Date.now()) / 864e5 - 365) < 1, '신고 문서의 아홉 칸', rep);
  check(!(await menu(B, '둘')).includes('신고') && !(await B.evaluate(() => JSON.stringify(localStorage))).includes('광고 같아요'), '신고한 글에는 신고가 다시 나오지 않음 (까닭은 기기에 안 남음)');

  /* ══════════ 쓰다 만 글 · 글자 수 ══════════ */
  await type(B, '쓰다 만 글이에요'); await closeSheets(B); await tap(B, '#chat-btn'); await inRoom(B);
  check(await B.$eval(`${top} textarea`, e => e.value) === '쓰다 만 글이에요' && !(await B.evaluate(() => JSON.stringify(localStorage))).includes('쓰다 만 글이에요'), '쓰다 만 글은 창을 닫았다 열어도 그대로, 기기 저장소에는 없음');
  await tap(B, `${top} [data-c=switch]`); await sheetReady(B, '.chat-switch-ov.open [data-filter=draft]');
  await tap(B, '.chat-switch-ov.open [data-filter=draft]');
  check(await B.$eval('.chat-switch-ov.open [data-room]', e => e.dataset.room) === key && !(await topText(B)).includes('쓰다 만 글이에요'), '쓰던 글이 있는 방을 찾을 때 초안 내용은 목록에 표시하지 않음');
  await tap(B, '.chat-switch-ov.open [data-room]'); await inRoom(B);
  check(await B.evaluate(() => { const l = document.querySelector('.ov.chat-ov .ch-left'); return !l.hasAttribute('role') && document.querySelector('.ov.chat-ov textarea').getAttribute('aria-describedby') === l.id; }), '남은 글자 수는 칠 때마다 읽지 않음');
  await type(B, '가'.repeat(899)); const l1 = await B.$eval(`${top} .ch-left`, e => e.hidden); await type(B, '가'.repeat(905));
  check(l1 && await B.$eval(`${top} .ch-left`, e => e.textContent) === '95자 남았어요' && await B.$eval(`${top} [data-say]`, e => e.textContent) === '100자 남았어요', '남은 글자 수는 900자부터, 화면 낭독기에는 100 · 50 · 10자에서만');
  await type(B, '   '); check(await B.$eval(`${top} .cm-send`, e => e.disabled), '공백뿐이면 보내기가 꺼짐');
  await type(B, '');

  /* ══════════ 사진 ══════════ */
  await closeSheets(A); await tap(A, '#chat-btn'); await inRoom(A);
  await pickPics(B, big, heic, tall);
  check(await B.$eval(`${top} .cm-send`, e => e.disabled) && await B.$$eval(`${top} .ch-pics .cmp-ph`, e => e.length) === 3, '고르자마자 자리가 생기고, 준비하는 동안 보내기가 꺼짐');
  await picsReady(B, 3);
  check(await B.$eval(`${top} .cm-send`, e => !e.disabled), '사진만으로도 보낼 수 있음 (HEIC 포함)');
  await noSideScroll(B, '방(보낼 사진)'); await shotsAt(B, 'chat-pics-pick', 360, 640);
  await tap(B, `${top} .ch-pics [data-c="unpic"]`); await picsReady(B, 2);
  await pickPics(B, big, note); await hasToast(B, '사진 파일만 보낼 수 있어요.'); await picsReady(B, 3);
  await closeSheets(B); await tap(B, '#chat-btn'); await inRoom(B); await picsReady(B, 3);
  check(!(await B.evaluate(() => JSON.stringify(localStorage))).includes('image/webp;base64'), '빼기, 창을 닫았다 열어도 고른 사진은 그대로 (기기 저장소에는 없음)');
  const n0 = (await chats(G)).length;
  await type(B, '사진 석 장이에요'); await tap(B, `${top} .cm-send`); await picCount(A, 3); await sent(B);
  const pm = (await chats(G)).slice(n0), po = await pics(G);
  check(pm.length === 3 && pm.map(x => x.f.text.stringValue).join('|') === '사진 석 장이에요||' && await B.$eval(`${top} .ch-pics`, e => e.hidden), '한 장에 글 하나씩, 적은 글은 첫 장에', pm.map(x => x.f.text));
  const shape = pm.map(x => { const f = x.f.pic.mapValue.fields, o = po.find(y => y.id === x.id).f; return [Object.keys(x.f).sort().join(), Object.keys(f).sort().join(), Object.keys(o).sort().join(), +f.w.integerValue, +f.h.integerValue, f.thumb.stringValue.length <= 16000 && f.thumb.stringValue.startsWith('data:image/webp;base64,'), o.data.stringValue.length <= 700000 && o.data.stringValue.startsWith('data:image/webp;base64,'), o.at.timestampValue === x.f.at.timestampValue]; });
  check(shape.every(x => x[0] === 'at,expireAt,pic,text,uid' && x[1] === 'h,thumb,w' && x[2] === 'at,data,expireAt,uid' && x[5] && x[6] && x[7]) && shape.map(x => `${x[3]}x${x[4]}`).join() === '240x320,267x1600,1600x1000', '사진 글: 글에는 작은 그림과 크기, 원본은 같은 묶음의 chatPics (HEIC 는 돌아간 방향대로)', shape);
  const look2 = await A.evaluate(() => [...document.querySelectorAll('.ov.chat-ov.open .ch-pic')].map(e => { const r = e.getBoundingClientRect(), i = e.querySelector('img'); return { w: Math.round(r.width), h: Math.round(r.height), ok: i.complete && i.naturalWidth > 0, x: !!e.closest('.ch-bub').querySelector('.ch-x') }; }));
  check(look2.every(x => x.ok && x.w >= 80 && x.h >= 44 && x.h <= 304) && look2.map(x => x.x).join() === 'true,false,false', '목록의 작은 그림 (자리는 비율대로)', look2);
  await noSideScroll(A, '방(사진 글)'); for (const [w, v] of [[360, 640], [430, 932], [960, 800]]) await shotsAt(A, 'chat-pics', w, v);
  await A.evaluate(() => { const F = FB.F; window.__F0 = F; window.__reads = 0; FB.F = { ...F, getDoc: ref => { if (ref.path.includes('/chatPics/')) window.__reads++; return F.getDoc(ref); } }; });
  const viewPic = async (p, n) => { await p.evaluate(n => [...document.querySelectorAll('.ov.chat-ov.open .ch-pic')][n].click(), n); await p.waitForFunction(() => { const i = document.querySelector('.ov.full.open .lb-slide img'); return i && i.classList.contains('ok') && i.naturalWidth; }); await sleep(250); return p.$eval('.ov.full.open .lb-slide img', i => [i.naturalWidth, i.naturalHeight].join('x')); };
  const v1 = await viewPic(A, 2), who1 = await A.$eval('.ov.full .lb-who', e => e.textContent), sv = await A.$eval('.ov.full .lb-save', e => !e.hidden && e.getBoundingClientRect().width > 0);
  await shotsAt(A, 'chat-pic-full', 360, 640); await A.evaluate(() => closeOverlay()); await sleep(380);
  await viewPic(A, 2); await A.evaluate(() => closeOverlay()); await sleep(380);
  check(v1 === '1600x1000' && who1.startsWith(bn) && sv && await A.evaluate(() => window.__reads) === 1, '누르면 원본을 크게 (한 번만 읽음), 저장 버튼', [v1, who1, sv]);
  await A.evaluate(() => { FB.F = window.__F0; });
  check((await picMenu(A, 1)).join() === '답장,지우기,신고,차단', '사진만 있는 글의 메뉴에는 복사가 없음');
  await picMenu(A, 1, '답장');
  check((await A.$eval(`${top} .ch-reply`, e => e.textContent.trim())) === `${bn}에게 답장사진`, '사진에 답장: 앞부분은 ‘사진’');
  await tap(A, `${top} [data-c="unreply"]`);
  await picMenu(A, 1, '신고'); await sheetReady(A, '.ov.open textarea[name="why"]'); await okBtn(A); await hasToast(A, '신고했어요.');
  const rp = (await restGet(`reports/${key}_${pm[1].id}_${a}`)).doc.fields;
  check(rp.pic.booleanValue === true && rp.text.stringValue === '', '사진 글의 신고는 pic 이 true');
  await picMenu(A, 1, '지우기'); await okBtn(A); await picCount(B, 2);
  check((await restGet(`${G}/chat/${pm[1].id}`)).status === 404 && (await restGet(`${G}/chatPics/${pm[1].id}`)).status === 404 && (await pics(G)).length === 2, '사진 글 지우기: 글과 원본이 같이 (주인이 남의 글도)');
  await picMenu(B, 1, '지우기'); await okBtn(B); await picCount(A, 1);
  check((await pics(G)).length === 1, '내 사진 글 지우기');
  // 답을 못 받은 사진 글 · 거절된 사진 글
  await A.evaluate(() => { const F = FB.F; window.__F1 = F; FB.F = { ...F, writeBatch: db => { const b = F.writeBatch(db); return { set: (...x) => b.set(...x), delete: (...x) => b.delete(...x), commit: async () => { await b.commit(); FB.F = F; throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; } }; });
  await pickPics(A, big); await picsReady(A, 1); await tap(A, `${top} .cm-send`); await picCount(B, 2); await sent(A);
  check((await pics(G)).length === 2 && !(await A.$(`${top} .ch-m.fail`)), '답을 못 받아도 서버에 있으면 보낸 것으로 (사진도 두 번 생기지 않음)');
  await A.evaluate(() => { const F = window.__F1; FB.F = { ...F, writeBatch: () => ({ set() { }, commit: async () => { throw Object.assign(new Error('x'), { code: 'permission-denied' }); } }) }; });
  await pickPics(A, tall); await picsReady(A, 1); await type(A, '못 간 사진'); await tap(A, `${top} .cm-send`); await A.waitForSelector(`${top} .ch-m.fail .ch-pic`);
  check((await pics(G)).length === 2, '사진 글도 거절되면 ‘보내지 못했어요’');
  await A.evaluate(() => { FB.F = window.__F1; }); await tap(A, `${top} .ch-m.fail [data-c="again"]`); await picCount(B, 3); await sent(A);
  check((await pics(G)).length === 3 && (await texts(G)).filter(t => t === '못 간 사진').length === 1, '사진 글 다시 보내기');
  // 붙여넣기: 글자가 같이 있으면 글자
  const paste = withText => A.evaluate(async withText => {
    const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d').fillRect(0, 0, 30, 40);
    const d = new DataTransfer(); d.items.add(new File([await new Promise(r => c.toBlob(r))], 'image.png', { type: 'image/png' })); if (withText) d.setData('text/plain', '글자');
    return document.querySelector('.ov.chat-ov.open textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  }, withText);
  const p1 = await paste(true), c1 = await A.$$eval(`${top} .ch-pics .cmp-ph`, e => e.length), p2 = await paste(false); await picsReady(A, 1);
  check(p1 && c1 === 0 && !p2, '붙여넣은 사진도 담김 (글자가 같이 있으면 글자를 붙임)', [p1, c1, p2]);
  await tap(A, `${top} .ch-pics [data-c="unpic"]`); await A.waitForFunction(() => document.querySelector('.ov.chat-ov .ch-pics').hidden);
  await pickPics(A, ...Array(11).fill(tall)); await hasToast(A, '사진은 한 번에 10장까지'); await picsReady(A, 10);
  check(true, '한 번에 10장까지');
  for (let i = 10; i > 0; i--) await A.evaluate(() => document.querySelector('.ov.chat-ov .ch-pics [data-c="unpic"]').click());
  await clearT(A); await clearT(B);

  /* ══════════ 보기 전용 ══════════ */
  await openCard(C, gid); await tap(C, '#chat-btn'); await inRoom(C); await sees(C, '둘');
  check(await C.evaluate(() => document.querySelector('.ov.chat-ov .ch-form').hidden && !document.querySelector('.ov.chat-ov .ch-no').hidden && !document.querySelector('.ov.chat-ov .ch-quick')) && (await topText(C)).includes('보기 전용은 읽기만 할 수 있어요') && (await menu(C, '둘')).join() === '복사,신고,차단', '보기 전용: 읽기만, 답장도 없음');
  await shotsAt(C, 'chat-viewer', 360, 640);
  await patch(G, { viewers: [] }); await C.waitForFunction(() => !document.querySelector('.ov.chat-ov .ch-form').hidden);
  check(true, '보기 전용이 풀리면 열린 창에서 바로 쓸 수 있음');
  await closeSheets(C);

  /* ══════════ 오프라인 · 다시 보내기 · 두 번 생기지 않기 ══════════ */
  A.offline = true; await A.setOfflineMode(true); await A.waitForFunction(() => !navigator.onLine);
  await send(A, '끊긴 동안 첫째'); await send(A, '끊긴 동안 둘째'); await sleep(300);
  check((await A.$$eval(`${top} .ch-m.wait .ch-t`, e => e.map(x => x.textContent))).join() === '연결되면 보내요,연결되면 보내요' && !(await texts(G)).some(t => t.startsWith('끊긴')), '오프라인: 들고 있음');
  await A.setOfflineMode(false); await sleep(300); A.offline = false;
  await sees(B, '끊긴 동안 둘째');
  await A.waitForFunction(() => !document.querySelector('.ov.chat-ov .ch-m.wait'), { timeout: 30000 });
  check((await texts(G)).filter(t => t.startsWith('끊긴')).join() === '끊긴 동안 첫째,끊긴 동안 둘째' && (await log(A)).slice(-2).join('|') === '나:끊긴 동안 첫째|나:끊긴 동안 둘째', '연결되면 차례대로 한 번씩만', await texts(G));
  // 오프라인으로 방을 보고 닫음: 읽은 때는 서버와 맞춰진 글을 볼 때만
  const readOf = async (u, k) => (await restGet(`users/${u}/rooms/${k}`)).doc.fields.read.timestampValue;
  await closeSheets(B); await say(A, '못 본 글'); await serve(G, { [a]: key, [b]: key, [c]: key }); await B.waitForFunction(() => !document.querySelector('#chat-badge').hidden);
  const r0 = await readOf(b, key);
  B.offline = true; await B.setOfflineMode(true); await B.waitForFunction(() => !navigator.onLine);
  await B.evaluate(k => TripChat.openKey(k), key); await inRoom(B); await sleep(900);
  const offT = await topText(B); await closeSheets(B); await say(A, '끊긴 동안 온 글');
  await B.setOfflineMode(false); B.offline = false; await sleep(2500);
  check(await readOf(b, key) === r0 && await badge(B) === '1' && offT.includes('인터넷에 연결되면 지난 메시지를 볼 수 있어요'), '오프라인으로 열었다 닫은 방은 연결돼도 읽은 것이 되지 않음', { r0, r1: await readOf(b, key), offT });
  await serve(G, { [a]: key, [b]: key, [c]: key }); await B.evaluate(k => TripChat.openKey(k), key); await inRoom(B); await sees(B, '끊긴 동안 온 글');
  check((await log(B)).slice(-3).join('|') === '[줄]|못 본 글|끊긴 동안 온 글', '다음에 열면 못 본 첫 글 위에 줄', (await log(B)).slice(-4));
  await until(async () => await readOf(b, key) !== r0, '읽은 때'); await closeSheets(B);
  // 색인이 아직 옛것인데 새 글이 있는 방
  await say(A, '색인보다 먼저 온 글'); check(await badge(B) === '', '색인이 오기 전');
  await B.evaluate(k => TripChat.openKey(k), key); await inRoom(B); await sees(B, '색인보다 먼저 온 글'); await sleep(200);
  check((await log(B)).slice(-2).join('|') === '[줄]|색인보다 먼저 온 글', '색인이 늦어도 못 본 글 위에 줄', (await log(B)).slice(-3));
  // 방 듣기만 오류로 끊김: 다시 들을 때까지는 색인이 바뀌어도 읽은 것으로 쓰지 않음
  await closeSheets(B); await B.evaluate(() => { const F = FB.F; window.__F2 = F; FB.F = { ...F, onSnapshot: (q, o, ok, bad) => { const off = F.onSnapshot(q, o, ok, bad); if (bad) { FB.F = F; window.__cut = () => { off(); bad({ code: 'unavailable' }); }; } return off; } }; });
  await B.evaluate(k => TripChat.openKey(k), key); await inRoom(B); await B.waitForFunction(k => TripChat.viewing() === k, {}, key); await sleep(3600);
  const rc = await readOf(b, key); await B.evaluate(() => window.__cut()); await patch(`users/${b}/rooms/${key}`, { at: new Date(), by: a }); await sleep(1200);
  check(await readOf(b, key) === rc, '방 듣기가 끊긴 동안에는 읽음을 쓰지 않음', rc);
  await until(async () => await readOf(b, key) !== rc, '다시 들은 뒤의 읽은 때'); check(true, '다시 들으면 읽음을 씀');
  // 기기 시계가 도중에 10분 빨라짐: 거절된 뒤 시각을 다시 재고, 앞선 초에 묶이지 않음
  A.skewed = true;
  await quietDenied(async () => {
    await A.evaluate(() => { const d = Date.now; window.__dn = d; Date.now = () => d() + 600000; });
    const t = Date.now(); await say(A, '시계가 빨라진 글'); const took = Date.now() - t;
    await A.evaluate(() => { Date.now = window.__dn; }); await say(A, '시계가 돌아온 글');
    check(took < 15000 && (await texts(G)).slice(-2).join('|') === '시계가 빨라진 글|시계가 돌아온 글', '기기 시계가 틀어져도 몇 초 안에 보냄', took);
  });
  // 서버에는 들어갔는데 답을 못 받은 경우
  await A.evaluate(() => { const F = FB.F; window.__F = F; FB.F = { ...F, setDoc: async (ref, ...x) => { await F.setDoc(ref, ...x); if (ref.path.includes('/chat/')) { FB.F = F; throw Object.assign(new Error('x'), { code: 'unavailable' }); } } }; });
  await say(A, '답을 못 받은 글');
  check((await texts(G)).filter(t => t === '답을 못 받은 글').length === 1 && (await log(A)).filter(t => t === '나:답을 못 받은 글').length === 1, '답을 못 받아도 서버에 있으면 보낸 것으로 (두 번 생기지 않음)');
  // 같은 계정의 다른 기기가 그 초를 이미 씀
  await A.evaluate(() => { const F = window.__F; let hit = ''; FB.F = { ...F, setDoc: async (ref, ...x) => { if (!hit && ref.path.includes('/chat/')) { hit = ref.path; await window.__other(ref.path); } return F.setDoc(ref, ...x); } }; });
  await A.exposeFunction('__other', async path => { await patch(path, { uid: a, at: new Date(), expireAt: new Date(Date.now() + 180 * 864e5), text: '다른 기기의 글' }); });
  await quietDenied(async () => { await say(A, '겹친 초의 글'); });
  await A.evaluate(() => { FB.F = window.__F; });
  check((await texts(G)).filter(t => t === '겹친 초의 글').length === 1 && (await texts(G)).includes('다른 기기의 글'), '그 초를 다른 기기가 썼으면 새 id 로');

  /* ══════════ 친구 1:1 · 실패와 다시 보내기 · 끊은 뒤 ══════════ */
  const at = new Date(), befriend = async () => { await patch(`users/${a}/friends/${b}`, { name: bn, photo: '', at }); await patch(`users/${b}/friends/${a}`, { name: an, photo: '', at }); };
  await befriend();
  const pair = [a, b].sort().join('~'), D = `dms/${pair}`;
  await closeSheets(A); await A.evaluate(() => goHub()); await onHub(A);
  await tap(A, '#fr-btn'); await sheetReady(A, `.ov.open [data-fr-chat="${b}"]`);
  await noSideScroll(A, '친구 창(대화 버튼)');
  await tap(A, `.ov.open [data-fr-chat="${b}"]`); await inRoom(A);
  await say(A, '둘만의 이야기');
  check((await chats(D)).length === 1 && await A.$eval(`${top} h3`, e => e.textContent) === bn, '친구 창의 ‘대화’ → 1:1 방');
  await closeSheets(B); await clearT(B); await serve(D, { [a]: `d_${b}`, [b]: `d_${a}` });
  await hasToast(B, `${an}님의 새 메시지`);
  await B.evaluate(() => [...document.querySelectorAll('#toasts button')].find(x => x.textContent === '보기').click()); await inRoom(B); await sees(B, '둘만의 이야기');
  await say(B, '반가워요'); await sees(A, '반가워요');
  check(true, '알림의 ‘보기’ → 그 방에서 주고받음');
  await pickPics(B, heic); await picsReady(B, 1); await tap(B, `${top} .cm-send`); await picCount(A, 1); await sent(B);
  check((await pics(D)).length === 1 && await viewPic(A, 0) === '240x320', '1:1 에서도 사진'); await A.evaluate(() => closeOverlay()); await sleep(380);
  await erase(`users/${b}/friends/${a}`); // 상대가 끊음 (내 목록에는 아직 있음)
  await quietDenied(async () => { await send(A, '못 가는 글'); await A.waitForSelector(`${top} .ch-m.fail`); });
  check((await A.$eval(`${top} .ch-m.fail`, e => e.textContent.replace(/\s+/g, ' '))).includes('보내지 못했어요다시 보내기지우기') && !(await texts(D)).includes('못 가는 글'), '거절되면 한 번 더 해 보고 ‘보내지 못했어요’', await A.$eval(`${top} .ch-m.fail`, e => e.textContent));
  await noSideScroll(A, '방(보내지 못한 글)'); await shotsAt(A, 'chat-fail', 360, 640);
  await befriend();
  await A.focus(`${top} .ch-m.fail [data-c="again"]`); await tap(A, `${top} .ch-m.fail [data-c="again"]`); await sees(B, '못 가는 글'); await sent(A); await sleep(300);
  check(await A.evaluate(() => { const e = document.activeElement.closest('.ov.chat-ov .ch-m'); return !!e && e.textContent.includes('못 가는 글'); }), '‘다시 보내기’를 누르면 버튼이 없어져도 초점은 그 글에');
  check((await texts(D)).filter(t => t === '못 가는 글').length === 1, '다시 보내기');
  await erase(`users/${b}/friends/${a}`);
  await quietDenied(async () => { await send(A, '버릴 글'); await A.waitForSelector(`${top} .ch-m.fail`); });
  check(await A.evaluate(() => TripChat.unsent() === 'fail' && !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), '못 보낸 글이 있으면 창을 닫거나 새로고침할 때 브라우저가 물음');
  await A.evaluate(() => { logout(); }); await sheetReady(A, '.ov.open [data-ok]');
  check((await topText(A)).includes('아직 보내지 못한 메시지가 있어요. 지금 로그아웃하면 그 메시지와 이 기기의 AI 대화가 사라져요.'), '로그아웃 확인 창이 못 보낸 글을 알림', await topText(A));
  await A.evaluate(() => closeOverlay()); await sleep(380);
  await A.evaluate(() => { swPrompt(); document.querySelector('#swbar [data-sw="go"]').click(); }); await sheetReady(A, '.ov.open [data-ok]');
  check((await topText(A)).includes('보내지 못한 메시지가 있어요. 새로고침하면 그 메시지가 사라져요.'), '업데이트의 새로고침도 먼저 물음', await topText(A));
  await A.evaluate(() => { closeOverlay(); document.querySelector('#swbar').remove(); measureTop(); }); await sleep(380); await clearT(A);
  await A.focus(`${top} .ch-m.fail [data-c="toss"]`); await tap(A, `${top} .ch-m.fail [data-c="toss"]`); await A.waitForFunction(() => !document.querySelector('.ch-m.fail'));
  check(await A.evaluate(() => !!document.activeElement.closest('.ov.chat-ov .ch-m')), '줄이 없어지면 초점은 이웃한 글로');
  await hasToast(A, '메시지를 지웠어요.'); await A.evaluate(() => [...document.querySelectorAll('#toasts button')].find(x => x.textContent === '되돌리기').click());
  await A.waitForSelector(`${top} .ch-m.fail`); check((await log(A)).pop() === '나:버릴 글', '못 보낸 글 지우기는 되돌릴 수 있음');
  await tap(A, `${top} .ch-m.fail [data-c="toss"]`); await A.waitForFunction(() => !document.querySelector('.ch-m.fail')); check(await A.evaluate(() => TripChat.unsent() === ''), '지우면 더 묻지 않음');
  await erase(`users/${a}/friends/${b}`); await A.evaluate(() => loadFriends({ force: true }).then(frChanged));
  await A.waitForFunction(() => document.querySelector('.ov.chat-ov .ch-form').hidden);
  check((await topText(A)).includes('친구가 아니라서 보낼 수 없어요') && (await log(A)).includes('반가워요'), '친구가 아니면 지난 글만 보이고 입력 줄 자리에 한 줄');
  await closeSheets(A);

  /* ══════════ 그룹 방 · 새 대화 · 목록의 순서 ══════════ */
  const cid = 'chatcircle0123456789abcd';
  await patch(`circles/${cid}`, { name: '걷는 사람들', memo: '', owner: b, admins: [], memberUids: [a, b], banned: [], at: Date.now() });
  await A.waitForFunction(id => !!circleById(id), {}, cid); await B.waitForFunction(id => !!circleById(id), {}, cid);
  await A.evaluate(id => showCircle(id), cid); await A.waitForFunction(id => S.circle === id, {}, cid);
  await tap(A, '#chat-btn'); await inRoom(A);
  check(await A.$eval(`${top} h3`, e => e.textContent) === '걷는 사람들', '그룹 화면의 대화 버튼은 그 그룹의 방');
  await say(A, '그룹에서 인사'); const hello = (await chats(`circles/${cid}`)).pop();
  await pickPics(A, tall); await picsReady(A, 1); await tap(A, `${top} .cm-send`); await picCount(A, 1); await sent(A);
  check((await pics(`circles/${cid}`)).length === 1, '그룹 방에서도 사진');
  await closeSheets(A);
  const K = `circles/${cid}`, ck = `c_${cid}`;
  await closeSheets(B); await B.evaluate(() => goHub()); await onHub(B); await clearT(B);
  await tap(B, '#chat-btn'); await sheetReady(B, '.ov.chat-list-ov.open .btn.primary');
  await tap(B, '.ov.chat-list-ov [data-new]'); await sheetReady(B, '.ov.open [data-chat-pick] [data-room]');
  const pick = await topText(B);
  check(pick.includes('산책 모임') && pick.includes('걷는 사람들') && pick.indexOf('모임') < pick.indexOf('그룹'), '새 대화: 모임, 그룹, 친구에서 고름', pick);
  await noSideScroll(B, '새 대화'); await shotsAt(B, 'chat-new', 360, 640);
  await B.type('.chat-pick-ov.open [type=search]', '걷는사람');
  check(await B.$$eval('[data-chat-pick] [data-room]', rows => rows.map(b => b.dataset.room).join()) === ck, '대화 상대 찾기는 띄어쓰기를 빼도 그룹 이름 검색 가능');
  await tap(B, `.ov.open [data-chat-pick] [data-room="${ck}"]`); await inRoom(B); await sees(B, '그룹에서 인사');
  check((await menu(B, '그룹에서 인사')).includes('지우기'), '그룹장은 그룹 방의 남의 글을 지울 수 있음');
  await say(B, '그룹장의 답');
  await serve(K, { [a]: ck, [b]: ck });
  await tap(B, `${top} [data-c="list"]`); await sleep(400);
  await B.waitForFunction(() => document.querySelectorAll('.chat-list-ov .ch-room').length === 3);
  check((await listRows(B)).map(x => x[0]).join() === [ck, `d_${a}`, key].join(), '목록은 새 글 순서 (모임, 그룹, 친구가 섞임)', await listRows(B));
  for (const [w, v] of [[360, 640], [430, 932], [960, 800]]) await shotsAt(B, 'chat-list-mixed', w, v);
  await A.evaluate(k => TripChat.openKey(k), key); await inRoom(A); await say(A, '다른 방의 글');
  await tap(B, `.ov.chat-list-ov [data-room="${ck}"]`); await inRoom(B);
  const back0 = await B.$eval(`${top} .ch-back`, e => [e.getAttribute('aria-label'), e.querySelector('.ch-dot').hidden]);
  await serve(G, { [a]: key, [b]: key, [c]: key }); await B.waitForFunction(() => !document.querySelector('.ov.chat-ov .ch-back .ch-dot').hidden);
  check(back0.join() === '대화 목록,true' && await B.$eval(`${top} .ch-back`, e => e.getAttribute('aria-label')) === '대화 목록, 안 읽은 대화 1개', '방을 보는 동안 다른 방에 새 글이 오면 목록 버튼에 점', back0);
  await shotsAt(B, 'chat-back-dot', 360, 640);
  await B.evaluate(k => TripChat.openKey(k), key); await inRoom(B); await sees(B, '다른 방의 글'); await B.waitForFunction(() => document.querySelector('#chat-badge').hidden);
  await closeSheets(A); await closeSheets(B); await clearT(B);

  /* ══════════ 이 방 알림 끄기 ══════════ */
  if (await B.evaluate(() => !!(window.TripAlerts && TripAlerts.muted && TripAlerts.mute))) {
    await openCard(B, gid); await tap(B, '#chat-btn'); await inRoom(B);
    await tap(B, `${top} [data-c="menu"]`); await sheetReady(B, '.ov.open [data-m="mute"]');
    check((await topText(B)).includes('이 방 알림 끄기') && (await topText(B)).includes('대화 도움말') && !(await topText(B)).includes('차단'), '창 메뉴: 알림 끄기와 도움말 (모임 방에는 차단 없음)');
    await tap(B, '.ov.open [data-m="mute"]'); await hasToast(B, '이 방의 알림을 껐어요.');
    check(await B.evaluate(k => TripAlerts.muted(k), key), '이 기기의 설정에 남음');
    await closeSheets(B); await clearT(B);
    await openCard(A, gid); await tap(A, '#chat-btn'); await inRoom(A); await say(A, '조용히 온 글'); await serve(G, { [a]: key, [b]: key, [c]: key });
    await B.waitForFunction(() => !document.querySelector('#chat-badge').hidden); await sleep(300);
    check(!/새 메시지/.test(await toasts(B)), '끈 방은 알림 한 줄이 없고 배지만');
    await tap(B, '#chat-btn'); await inRoom(B); await tap(B, `${top} [data-c="menu"]`); await sheetReady(B, '.ov.open [data-m="mute"]');
    check((await topText(B)).includes('이 방 알림 켜기'), '다시 열면 ‘이 방 알림 켜기’');
    await tap(B, '.ov.open [data-m="mute"]'); await hasToast(B, '이 방의 알림을 켰어요.'); await closeSheets(B); await clearT(B);
    await B.evaluate(g => { FB.archived = [g]; }, gid); await say(A, '보관한 모임의 글'); await serve(G, { [a]: key, [b]: key, [c]: key });
    await B.waitForFunction(() => !document.querySelector('#chat-badge').hidden); await sleep(300);
    check(!/새 메시지/.test(await toasts(B)), '보관함에 넣은 모임의 새 글은 알림 한 줄이 없고 배지만');
    await B.evaluate(k => { FB.archived = []; TripChat.openKey(k); }, key); await inRoom(B); await B.waitForFunction(() => document.querySelector('#chat-badge').hidden); await closeSheets(B);
  }

  /* ══════════ 기기 알림 이어 붙이기: 0.1.15 설정 옮기기 · 누른 알림의 방 · 떠 있는 알림 닫기 · 대화 종류 끄기 ══════════ */
  {
    const cP = await browser.createBrowserContext(); await cP.overridePermissions(new URL(BASE).origin, ['notifications']);
    const P = await open(cP, `${BASE}?emu&as=chatbin`, '대화 B 의 다른 기기'); await signedIn(P);
    const dev = 'a1b2c3d4e5f60718293a4b5c6d7e8f90', store = `uritrip:v1:alerts-v1:${b}`;
    const old = ['invite', 'friend', 'request', 'notice', 'poll', 'rsvp', 'plan', 'book', 'prep', 'money', 'dues', 'feed', 'share', 'gift', 'dates', 'events', 'bookings', 'tasks', 'deadline'];
    const saved = () => P.evaluate(k => JSON.parse(localStorage.getItem(k)), store);
    const load = async (v, hash = '') => { // 앱을 끄고(같은 주소의 다른 파일) 설정을 넣은 다음 새로 켬
      P.offline = true; await P.goto(`${BASE}manifest.webmanifest`); await sleep(300); P.offline = false; // 이 파일에는 파비콘이 없어서 404 하나가 남
      if (v) await P.evaluate((k, v) => localStorage.setItem(k, JSON.stringify(v)), store, v);
      await P.goto(`${BASE}?emu&as=chatbin&sw${hash}`, { waitUntil: 'domcontentloaded' }); await signedIn(P);
      await P.waitForFunction(k => JSON.parse(localStorage.getItem(k)).chatSet, {}, store);
    };
    const was = { mode: 'all', enabled: old, groups: {}, quiet: false, from: '22:00', to: '08:00', pause: 0, preview: true, previewSet: true, device: dev, since: 1, lead: 30, depart: 120, day: '09:00', eve: 1, read: {}, notes: [] };
    await load({ ...was, mode: 'custom', enabled: ['notice', 'feed'] });
    const s1 = await saved();
    check(s1.enabled.join() === 'notice,feed' && s1.chatSet === true && await P.evaluate(() => !TripAlerts.enabled('chat')), '직접 고른 0.1.15 설정은 그대로 (대화가 켜지지 않음)', s1.enabled);
    await load(was);
    const s2 = await saved();
    check(s2.enabled.includes('chat') && s2.enabled.length === 20 && s2.chatSet === true && s2.device === dev && await P.evaluate(g => TripAlerts.enabled('chat', g), gid), '전체로 쓰던 0.1.15 설정은 대화가 한 번 켜짐', s2);
    // 규칙에 동의했는지 확인하는 동안 이어 적은 글도 같이 보냄
    await P.evaluate(u => { const F = FB.F; window.__F = F; FB.F = { ...F, getDoc: async r => { if (r.path === `users/${u}`) await new Promise(x => setTimeout(x, 1500)); return F.getDoc(r); } }; }, b);
    await P.evaluate(k => TripChat.openKey(k), key); await inRoom(P); await send(P, '먼저 적은'); await type(P, '먼저 적은 글에 이어서');
    await sees(P, '먼저 적은 글에 이어서'); await sent(P); await P.evaluate(() => { FB.F = window.__F; });
    check((await texts(G)).pop() === '먼저 적은 글에 이어서' && await P.$eval(`${top} textarea`, e => e.value) === '', '확인하는 동안 이어 적은 글이 사라지지 않음', (await texts(G)).slice(-2));
    // 들고 있던 글을 방을 닫은 뒤에 보냄: 시각을 재려고 그 방을 읽은 것으로 만들지 않음
    await load(null); await P.waitForFunction(k => !!document.querySelector('#chat-btn:not([hidden])') && !!groupById(k), {}, gid); const rp0 = await readOf(b, key);
    P.offline = true; await P.setOfflineMode(true); await P.waitForFunction(() => !navigator.onLine);
    await P.evaluate(k => TripChat.openKey(k), key); await inRoom(P); await send(P, '들고 있던 글'); await P.waitForSelector(`${top} .ch-m.wait`); await closeSheets(P);
    await P.evaluate(() => { const F = FB.F; window.__no = 0; FB.F = { ...F, setDoc: async (ref, ...x) => { if (ref.path.includes('/chat/') && !window.__no++) { FB.F = F; throw Object.assign(new Error('x'), { code: 'permission-denied' }); } return F.setDoc(ref, ...x); } }; }); // 처음 한 번은 거절됨
    await say(A, '그사이 온 글'); // 색인은 아직 옛것
    await P.setOfflineMode(false); P.offline = false; await until(async () => (await texts(G)).includes('들고 있던 글'), '들고 있던 글', 30000); await sleep(1500);
    check(await readOf(b, key) === rp0 && await P.evaluate(() => window.__no) === 1, '닫은 방의 글을 거절된 뒤 다시 보내도, 못 본 남의 글이 있으면 읽은 때는 그대로');
    // 보내는 중에 닫음: 남의 안 읽은 글이 없으면 내 글까지 읽은 것으로 (안 읽은 수에 섞이지 않게)
    await P.evaluate(k => TripChat.openKey(k), key); await inRoom(P); await sees(P, '그사이 온 글'); await until(async () => await readOf(b, key) !== rp0, '읽은 때'); await sleep(600);
    await P.evaluate(() => { const F = FB.F; FB.F = { ...F, setDoc: async (ref, ...x) => { if (ref.path.includes('/chat/')) { await new Promise(r => setTimeout(r, 1500)); FB.F = F; } return F.setDoc(ref, ...x); } }; });
    await send(P, '보내는 중에 닫은 글'); await closeSheets(P); check(!(await texts(G)).includes('보내는 중에 닫은 글'), '아직 가지 않음');
    const own = await until(async () => (await chats(G)).find(x => x.f.text.stringValue === '보내는 중에 닫은 글'), '닫은 뒤에 간 글');
    await until(async () => await readOf(b, key) >= own.f.at.timestampValue, '내 글까지 읽은 때', 8000).catch(() => { });
    check(await readOf(b, key) >= own.f.at.timestampValue, '보내는 중에 닫은 방은 글이 닿으면 내 글까지 읽은 것으로', [await readOf(b, key), own.f.at.timestampValue]);
    const tagOf = k => createHash('sha256').update(`${k}|${dev}`).digest('hex').slice(0, 24);
    // 화면 없는 크롬은 띄운 알림을 기억하지 않아서(getNotifications 가 늘 비어 있음) 그 목록만 흉내 냄
    await P.evaluate(async () => { await navigator.serviceWorker.ready; window.__notes = []; ServiceWorkerRegistration.prototype.getNotifications = async o => window.__notes.filter(n => !o || !o.tag || n.tag === o.tag); });
    const show = k => P.evaluate(tag => { const n = { tag, close: () => { window.__notes = window.__notes.filter(x => x !== n); } }; window.__notes.push(n); return window.__notes.filter(x => x.tag === tag).length; }, tagOf(k));
    const left = k => P.evaluate(tag => window.__notes.filter(x => x.tag === tag).length, tagOf(k));
    const tapped = k => P.evaluate(key => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-alerts', key } })), k);
    const shown = [await show(key), await show(ck)];
    await tapped(tagOf(key)); await inRoom(P);
    check(await P.$eval(`${top} h3`, e => e.textContent) === '산책 모임', '누른 알림의 방이 열림 (기기마다 다른 값으로 찾음)');
    await until(async () => await left(key) === 0, '떠 있던 그 방의 알림');
    check(shown.join() === '1,1' && await left(ck) === 1, '방을 열면 그 방의 떠 있는 알림만 닫힘', shown);
    await P.waitForFunction(k => TripChat.viewing() === k, {}, key); await show(key);
    await P.evaluate(t => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'alert-shown', key: t } })), tagOf(key));
    await until(async () => await left(key) === 0, '보고 있는 방에 뜬 알림'); check(true, '보고 있는 방에 늦게 온 푸시의 알림도 닫힘');
    await tapped(tagOf(ck)); await P.waitForFunction(() => { const t = document.querySelector('.ov.chat-ov.open h3'); return t && t.textContent === '걷는 사람들'; }); await sleep(400);
    check(await P.evaluate(() => document.querySelectorAll('.ov.chat-ov').length === 1), '다른 방을 보고 있어도 누른 알림의 방으로 (방 창은 하나)');
    await closeSheets(P); await tapped('0'.repeat(24)); await sheetReady(P, '.al-center.open'); check(true, '모르는 알림이면 알림함');
    await closeSheets(P); await tapped(''); await sheetReady(P, '.al-center.open'); await closeSheets(P);
    // 방 알림 끄기는 새로 켜도 남음
    await P.evaluate(k => TripAlerts.mute(k, true), key);
    await load(null, `#alerts=${tagOf(`d_${a}`)}`); await inRoom(P);
    check(await P.$eval(`${top} h3`, e => e.textContent) === an && await P.evaluate(() => !location.hash), '앱이 꺼져 있을 때 누른 알림: 새 창에서 그 방으로');
    check(await P.evaluate((k, c) => TripAlerts.muted(k) && !TripAlerts.muted(c), key, ck) && JSON.stringify((await saved()).mute) === JSON.stringify({ [key]: true }), '방 알림 끄기는 기기 설정에 남아 새로 켜도 그대로', (await saved()).mute);
    await closeSheets(P); await P.evaluate(k => TripAlerts.mute(k, false), key);
    check(!Object.keys((await saved()).mute).length, '다시 켜면 설정에서 빠짐');
    // 대화 종류를 끔
    await P.evaluate(() => TripAlerts.settings('kinds')); await sheetReady(P, '[data-set-alert="type-chat"]'); await shotsAt(P, 'chat-alert-kinds', 360, 640);
    const line = await P.$eval('[data-set-alert="type-chat"]', e => e.textContent); await tap(P, '[data-set-alert="type-chat"]');
    check(line.includes('대화') && await P.evaluate(() => !TripAlerts.enabled('chat')), '알림 종류에서 대화를 끔', line);
    await closeSheets(P); await clearT(P);
    if (!(await A.$(`${top} .ch-log`))) { await openCard(A, gid); await tap(A, '#chat-btn'); await inRoom(A); }
    await say(A, '종류를 끈 기기에 온 글'); await serve(G, { [a]: key, [b]: key, [c]: key });
    await P.waitForFunction(() => !document.querySelector('#chat-badge').hidden); await sleep(400);
    check(!/새 메시지/.test(await toasts(P)), '대화 종류를 끄면 알림 한 줄이 없고 배지만');
    await P.close(); await cP.close();
  }

  /* ══════════ 옛 글 더 읽기 · 새 메시지 알약 · 40개 넘게 안 읽음 ══════════ */
  await closeSheets(A);
  const t0 = Date.now() - 3 * 864e5, exp0 = new Date(Date.now() + 170 * 864e5);
  const seedMsg = (n, i, uid, t) => patch(`${K}/chat/${Math.floor(t / 1000)}_${uid}`, { uid, at: new Date(t), expireAt: exp0, text: n });
  for (let i = 0; i < 100; i += 20) await Promise.all(Array.from({ length: 20 }, (_, j) => seedMsg(`옛 글 ${i + j}`, i + j, (i + j) % 7 < 4 ? a : b, t0 + (i + j) * 60000)));
  await A.evaluate(k => TripChat.openKey(k), ck); await inRoom(A); await sees(A, '그룹장의 답');
  await sleep(600);
  const n1 = await A.$$eval(`${top} .ch-m`, e => e.length);
  check(n1 === 40 && await A.evaluate(() => { const l = document.querySelector('.ov.chat-ov .ch-log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 4; }), '열면 끝 40개와 맨 아래', n1);
  const pos = await A.evaluate(async () => {
    const l = document.querySelector('.ov.chat-ov .ch-log'); l.scrollTop = 100;
    const el = [...l.querySelectorAll('.ch-m')].find(e => e.getBoundingClientRect().bottom > l.getBoundingClientRect().top + 1), y = el.getBoundingClientRect().top, t = el.querySelector('.ch-x').textContent;
    l.dispatchEvent(new Event('scroll'));
    let d = 0; const spin = !!l.querySelector('.ch-top .spin');
    for (let i = 0; i < 600 && document.querySelectorAll('.ov.chat-ov .ch-m').length < 80; i++) { await new Promise(r => requestAnimationFrame(r)); d = Math.max(d, Math.abs(el.getBoundingClientRect().top - y)); }
    return { n: document.querySelectorAll('.ov.chat-ov .ch-m').length, d: Math.max(d, Math.abs(el.getBoundingClientRect().top - y)), t, spin };
  });
  check(pos.n === 80 && pos.d < 3 && pos.spin, '맨 위에 닿으면 40개씩 더, 불러오는 동안에도 보던 자리는 그대로', pos);
  await A.evaluate(() => { const F = FB.F; window.__F3 = F; FB.F = { ...F, getDocsFromServer: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; const l = document.querySelector('.ov.chat-ov .ch-log'); l.scrollTop = 100; l.dispatchEvent(new Event('scroll')); });
  await A.waitForSelector(`${top} .ch-top [data-c="older"]`); await A.focus(`${top} .ch-top [data-c="older"]`);
  const f1 = await A.evaluate(() => { FB.F = window.__F3; document.querySelector('.ov.chat-ov .ch-top [data-c="older"]').click(); return document.activeElement === document.querySelector('.ov.chat-ov .ch-log'); });
  await A.waitForFunction(() => document.querySelectorAll('.ov.chat-ov .ch-m').length > 80);
  check(f1 && await A.evaluate(() => document.activeElement === document.querySelector('.ov.chat-ov .ch-log')), '지난 메시지의 ‘다시 시도’를 누르면 초점은 글 목록에');
  check(await A.$eval(`${top} .ch-pill`, e => !e.hidden && e.getAttribute('aria-label') === '맨 아래로'), '지난 글을 보는 중에는 맨 아래로 가는 단추를 표시');
  await B.evaluate(k => TripChat.openKey(k), ck); await inRoom(B); await say(B, '방금 온 글');
  await A.waitForFunction(() => { const b = document.querySelector('.ov.chat-ov .ch-pill'); return b && !b.hidden && b.textContent.includes('새 메시지 1개'); });
  const mid = await A.evaluate(() => { const l = document.querySelector('.ov.chat-ov .ch-log'); return { far: l.scrollHeight - l.scrollTop - l.clientHeight > 200, v: TripChat.viewing() }; });
  check(mid.far && mid.v === '' && await A.$eval(`${top} [data-say]`, e => e.textContent) === '새 메시지', '위를 보고 있을 때 온 글은 ‘새 메시지’ 알약만', mid);
  await shotsAt(A, 'chat-pill', 390, 844);
  await tap(A, `${top} .ch-pill`); await A.waitForFunction(k => TripChat.viewing() === k, {}, ck);
  check(await A.$eval(`${top} .ch-pill`, e => e.hidden), '누르면 맨 아래로');
  await A.evaluate(async () => { const l = document.querySelector('.ov.chat-ov .ch-log'); for (let i = 0; i < 40; i++) { l.scrollTop = 0; await new Promise(r => setTimeout(r, 100)); if ([...document.querySelectorAll('.ov.chat-ov .ch-x')].some(e => e.textContent === '옛 글 0')) break; } });
  check(await A.evaluate(() => [...document.querySelectorAll('.ov.chat-ov .ch-x')].filter(e => e.textContent.startsWith('옛 글')).map(e => e.textContent).join() === Array.from({ length: 100 }, (_, i) => `옛 글 ${i}`).join()), '끝까지 읽으면 100개가 빠짐없이 차례대로');
  await closeSheets(A); await closeSheets(B);
  // 90개 안 읽음: 40개 창의 앞에서도 줄을 찾음
  await patch(`users/${a}/rooms/${ck}`, { at: { ts: (await chats(K)).pop().f.at.timestampValue }, by: b, read: new Date(t0 + 20.5 * 60000) });
  await A.waitForFunction(() => !document.querySelector('#chat-badge').hidden);
  await A.evaluate(k => TripChat.openKey(k), ck); await inRoom(A); await A.waitForSelector(`${top} .ch-mark`);
  await sleep(300);
  const mk = await A.evaluate(() => { const l = document.querySelector('.ov.chat-ov .ch-log'), m = l.querySelector('.ch-mark'); return { next: m.nextElementSibling.querySelector('.ch-x').textContent, y: m.getBoundingClientRect().top - l.getBoundingClientRect().top, b: !document.querySelector('#chat-badge').hidden }; });
  check(['옛 글 21', '옛 글 25'].includes(mk.next) && mk.y >= 0 && mk.y < 200 && mk.b, '40개 넘게 안 읽었어도 읽은 데를 찾아 그 자리로 (아직 맨 아래가 아니라 안 읽음 그대로)', mk);
  await closeSheets(A);
  // 160개 넘게 안 읽음: 읽은 데까지 다 못 가면 받은 것 가운데 가장 옛 글에 줄
  const endAt = (await chats(K)).pop().f.at.timestampValue;
  for (let i = 0; i < 100; i += 20) await Promise.all(Array.from({ length: 20 }, (_, j) => seedMsg(`더 옛 글 ${i + j}`, i + j, (i + j) % 2 ? a : b, t0 - 2 * 864e5 + (i + j) * 60000)));
  await patch(`users/${a}/rooms/${ck}`, { at: { ts: endAt }, by: b, read: new Date(t0 - 3 * 864e5) }); await sleep(400);
  await A.evaluate(k => TripChat.openKey(k), ck); await A.waitForSelector(`${top} .ch-mark`);
  const mk2 = await A.evaluate(() => { const l = document.querySelector('.ov.chat-ov .ch-log'), m = l.querySelector('.ch-mark'); return { t: m.textContent, y: m.getBoundingClientRect().top - l.getBoundingClientRect().top, bottom: TripChat.viewing() }; });
  check(mk2.t === '안 읽은 메시지' && mk2.y >= 0 && mk2.y < 200 && !mk2.bottom, '읽은 데가 너무 멀면 받은 가장 옛 글에 ‘안 읽은 메시지’ 줄', mk2);
  await closeSheets(A);

  // 기기 사본으로 먼저 연 방(색인은 아직 옛것)에 그새 40개 넘게 옴: 읽은 데까지 더 읽고 줄을 둠
  {
    const c2 = 'chatcircle2123456789abcd', K2 = `circles/${c2}`, k2 = `c_${c2}`, T = Date.now() - 36e5;
    const put = (n, uid, t) => patch(`${K2}/chat/${Math.floor(t / 1000)}_${uid}`, { uid, at: new Date(t), expireAt: exp0, text: n });
    await patch(K2, { name: '쌓인 그룹', memo: '', owner: a, admins: [], memberUids: [a, b], banned: [], at: Date.now() }); await A.waitForFunction(id => !!circleById(id), {}, c2);
    for (let i = 0; i < 3; i++) await put(`본 글 ${i}`, b, T - 90000 + i * 20000);
    await A.evaluate(k => TripChat.openKey(k), k2); await inRoom(A); await sees(A, '본 글 2'); await until(async () => ((await restGet(`users/${a}/rooms/${k2}`)).doc || { fields: {} }).fields.read, '읽은 때'); await closeSheets(A);
    await patch(`users/${a}/rooms/${k2}`, { at: new Date(T - 50000), by: b, read: new Date(T) }); await sleep(600);
    for (let i = 0; i < 50; i += 25) await Promise.all(Array.from({ length: 25 }, (_, j) => put(`쌓인 글 ${i + j}`, b, T + 10000 + (i + j) * 10000)));
    await A.evaluate(k => TripChat.openKey(k), k2); await A.waitForFunction(() => document.querySelectorAll('.ov.chat-ov.open .ch-m').length >= 50); await sleep(300);
    const l = await log(A), y = await A.evaluate(() => { const l = document.querySelector('.ov.chat-ov .ch-log'), m = l.querySelector('.ch-mark'); return m ? [m.textContent, Math.round(m.getBoundingClientRect().top - l.getBoundingClientRect().top)] : []; });
    check(l[l.indexOf('[줄]') + 1] === '쌓인 글 0' && l.length - l.indexOf('[줄]') === 51 && y[0] === '여기까지 읽었어요' && y[1] >= 0 && y[1] < 200, '사본으로 먼저 연 방에 40개 넘게 와 있어도 줄은 못 본 첫 글 위에', [y, l.slice(0, 16)]);
    await closeSheets(A);
  }

  /* ══════════ 차단 ══════════ */
  await befriend(); await B.evaluate(() => loadFriends({ force: true }).then(frChanged));
  await closeSheets(B); await openCard(B, gid); await tap(B, '#chat-btn'); await inRoom(B); await sees(B, '둘');
  await menu(B, '둘', '차단');
  await B.waitForFunction(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.includes('차단할까요?'); });
  const cutT = await topText(B);
  check(cutT.includes(`${an}님을 차단할까요?`) && ['친구가 끊기고 1:1 대화를 할 수 없어요.', '이 사람의 메시지와 초대, 친구 요청이 보이지 않아요.', '함께 있는 방에서는 이 사람이 내 메시지를 계속 볼 수 있어요.', '차단을 풀어도 친구는 다시 맺어야 해요.', '상대에게는 알리지 않아요.'].every(x => cutT.includes(x)), '모임 방에서 차단할 때의 확인 창', cutT);
  await okBtn(B); await hasToast(B, `${an}님을 차단했어요.`);
  await B.waitForFunction(() => !!document.querySelector('.ov.chat-ov .ch-cut'));
  const cut = await B.evaluate(n => { const s = document.querySelector('.ov.chat-ov .ch-rows'); return { pics: s.querySelectorAll('.ch-cut img').length + [...s.querySelectorAll('.ch-pic')].filter(e => !e.closest('.mine')).length, cuts: [...s.querySelectorAll('.ch-cut')].every(e => e.textContent === '차단한 사람의 메시지보기'), left: [...s.querySelectorAll('.ch-x')].map(e => e.textContent), name: s.textContent.includes(n), mark: !!s.querySelector('.ch-cut .ch-more') }; }, an);
  check(cut.cuts && !cut.left.includes('둘') && !cut.name && !cut.mark && !cut.pics, '차단한 사람의 글은 한 줄로만 (내용과 이름, 사진 없음)', cut);
  await shotsAt(B, 'chat-blocked', 360, 640);
  const bl = (await restGet(`users/${b}/blocks/${a}`)).doc;
  check(bl && Object.keys(bl.fields).join() === 'at' && (await restGet(`users/${b}/friends/${a}`)).status === 404 && (await restGet(`users/${a}/friends/${b}`)).status === 404 && (await restGet(`users/${b}/rooms/d_${a}`)).status === 200, '기존 막기 기록에 넣고 친구를 끊음, 1:1 색인은 그대로');
  // 가린 글 하나만 펼치기: 보통 글과 같은 메뉴, 창을 닫으면 다시 가려짐
  await clearT(B); await B.evaluate(k => TripChat.openKey(k), ck); await inRoom(B); await B.waitForSelector(`${top} .ch-cut`);
  const cutN = await B.$$eval(`${top} .ch-cut`, l => l.length);
  const peek = () => B.evaluate(id => { const r = [...document.querySelectorAll('.ov.chat-ov .ch-cut')].find(e => e.dataset.mid === id); r.querySelector('[data-c="peek"]').click(); }, hello.id);
  await peek(); await sees(B, '그룹에서 인사');
  check(await B.$$eval(`${top} .ch-cut`, l => l.length) === cutN - 1 && await B.evaluate(() => document.activeElement.matches('.ch-m:not(.ch-cut)')), '‘보기’를 누르면 그 글 하나만 펼쳐짐');
  await shotsAt(B, 'chat-blocked-peek', 360, 640);
  check((await menu(B, '그룹에서 인사')).join() === '답장,복사,지우기,신고', '펼친 글의 메뉴 (그룹장이라 지우기도, 이미 차단해서 차단은 없음)');
  await closeSheets(B); await B.evaluate(k => TripChat.openKey(k), ck); await inRoom(B); await B.waitForSelector(`${top} .ch-cut`);
  check(await B.$$eval(`${top} .ch-cut`, l => l.length) === cutN, '창을 닫았다 열면 다시 가려짐');
  await peek(); await menu(B, '그룹에서 인사', '지우기'); await okBtn(B); await until(async () => (await restGet(`${K}/chat/${hello.id}`)).status === 404, '지우기');
  check(true, '그룹장은 차단한 사람의 글도 지울 수 있음'); await closeSheets(B);
  await openCard(A, gid); await tap(A, '#chat-btn'); await inRoom(A); await say(A, '차단된 사람의 새 글');
  await closeSheets(B); await clearT(B); await serve(G, { [a]: key, [b]: key, [c]: key }); await sleep(700);
  check(await badge(B) === '' && !/새 메시지/.test(await toasts(B)), '차단한 사람의 새 글은 알림도 배지도 아님');
  await patch(`users/${b}/requests/${a}`, { name: an, photo: '', at: new Date() });
  await B.waitForFunction(() => FR.reqsAll.length === 1); await sleep(200);
  check(await B.evaluate(() => !FR.reqs.length && document.querySelector('#fr-badge').hidden), '차단한 사람의 친구 요청은 보이지 않고 배지에도 없음');
  await B.evaluate(() => goHub()); await onHub(B); await tap(B, '#chat-btn'); await sheetReady(B, '.ov.chat-list-ov.open .ch-room');
  check(!(await listRows(B)).some(x => x[0] === `d_${a}`) && !(await B.evaluate(k => TripChat.openKey(k), `d_${a}`)), '차단한 사람과의 1:1 은 목록에서 숨김', await listRows(B));
  await closeSheets(B);
  await tap(B, '#fr-btn'); await sheetReady(B, '.ov.open [data-fr="blocks"]'); await tap(B, '.ov.open [data-fr="blocks"]'); await sheetReady(B, '.ov.open [data-unblock]');
  await tap(B, '.ov.open [data-unblock]'); await hasToast(B, `${an}님의 차단을 풀었어요.`);
  await B.waitForFunction(() => FR.reqs.length === 1 && !document.querySelector('#fr-badge').hidden);
  await closeSheets(B); await tap(B, '#chat-btn'); await B.waitForFunction(k => !!document.querySelector(`.chat-list-ov [data-room="${k}"]`), {}, `d_${a}`);
  check(true, '친구 창의 목록에서 풀면 1:1 과 친구 요청이 다시 보임');
  await erase(`users/${b}/requests/${a}`);
  await closeSheets(B); await clearT(B);

  /* ══════════ 1:1 에서 차단하고 신고 · 막아 둔 친구 · 보내 둔 요청 ══════════ */
  await befriend(); await B.evaluate(() => loadFriends({ force: true }).then(frChanged));
  await B.evaluate(k => TripChat.openKey(k), `d_${a}`); await inRoom(B); await sees(B, '못 가는 글');
  await tap(B, `${top} [data-c="menu"]`); await sheetReady(B, '.ov.open [data-m="block"]'); await tap(B, '.ov.open [data-m="block"]');
  await B.waitForFunction(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && o.textContent.includes('차단할까요?'); });
  check((await topText(B)).includes('친구가 끊기고 서로 메시지를 보낼 수 없어요.') && !(await topText(B)).includes('함께 있는 방'), '1:1 에서 차단할 때의 확인 창', await topText(B));
  await okBtn(B); await B.waitForFunction(() => !document.querySelector('.ov.chat-ov')); await hasToast(B, '차단했어요.');
  await B.evaluate(() => [...document.querySelectorAll('#toasts button')].find(x => x.textContent === '신고').click()); await sheetReady(B, '.ov.open textarea[name="why"]');
  check((await topText(B)).includes('못 가는 글'), '방이 닫힌 뒤에도 알림에서 마지막 글을 신고', await topText(B)); await shotsAt(B, 'chat-report', 360, 640);
  await okBtn(B); await hasToast(B, '신고했어요.');
  const lastD = (await chats(D)).filter(x => x.f.uid.stringValue === a).pop();
  check((await restGet(`reports/d_${pair}_${lastD.id}_${b}`)).status === 200, '1:1 의 신고 문서');
  await clearT(B);
  // 예전 판에서 초대만 막아 둔 친구: 친구 창의 ‘대화’가 차단을 풀지 물음
  await befriend(); await B.evaluate(() => loadFriends({ force: true }).then(frChanged));
  await B.evaluate(() => goHub()); await onHub(B); await tap(B, '#fr-btn'); await sheetReady(B, `.ov.open [data-fr-chat="${a}"]`);
  check((await topText(B)).includes(`${an}차단함`) && (await topText(B)).includes('차단한 사람1명'), '친구 줄에 차단한 것이 보임', await topText(B));
  await patch(`users/${b}/inbox/hiddeninvite0123456789`, { type: 'invite', groupName: '가려진 모임', kind: 'meetup', fromUid: a, fromName: an, code: 'x'.repeat(24), at: new Date() });
  await B.waitForFunction(() => FR.inboxAll.length === 1); await sleep(300);
  check(!/가려진 모임|받은 초대/.test(await topText(B)) && await B.evaluate(() => !/가려진 모임|받은 초대/.test(document.querySelector('#view').textContent) && document.querySelector('#fr-badge').hidden), '차단한 친구의 모임 초대는 친구 창, 내 모임, 배지에 없음', await topText(B));
  await closeSheets(B); await B.evaluate(() => TripAlerts.open()); await sheetReady(B, '.al-center.open'); check(!(await topText(B)).includes('가려진 모임'), '알림함에도 없음', await topText(B));
  await closeSheets(B); await tap(B, '#fr-btn'); await sheetReady(B, `.ov.open [data-fr-chat="${a}"]`);
  await tap(B, `.ov.open [data-fr-chat="${a}"]`); await B.waitForFunction(() => [...document.querySelectorAll('.ov.open')].pop().textContent.includes('차단을 풀까요?'));
  await okBtn(B); await inRoom(B); await sees(B, '못 가는 글');
  check((await restGet(`users/${b}/blocks/${a}`)).status === 404, '풀고 대화하기: 방이 열림'); await closeSheets(B); await clearT(B);
  check(await B.evaluate(() => document.querySelector('#view').textContent.includes('가려진 모임') && document.querySelector('#fr-badge').textContent === '1'), '차단을 풀면 그 초대가 다시 보임'); await erase(`users/${b}/inbox/hiddeninvite0123456789`); await B.waitForFunction(() => !FR.inboxAll.length);
  // 보내 둔 친구 요청은 차단하면 사라짐
  const cn = me[2].name;
  await B.evaluate((u, n) => sendFriendRequest(u, { name: n }), c, cn); check((await restGet(`users/${c}/requests/${b}`)).status === 200, '친구 요청을 보내 둠');
  await B.evaluate(u => putBlock(u), c);
  check((await restGet(`users/${c}/requests/${b}`)).status === 404 && await B.evaluate(u => !FR.sent.includes(u) && CR.blocks.includes(u), c), '차단하면 보내 둔 친구 요청도 거둠');
  // 그 전에 수락한 알림이 늦게 옴: 말없이 다시 끊음
  await clearT(B); await patch(`users/${b}/friends/${c}`, { name: cn, photo: '', at: new Date() }); await patch(`users/${c}/friends/${b}`, { name: bn, photo: '', at: new Date() });
  await patch(`users/${b}/inbox/fa-${c}`, { type: 'friendAccepted', fromUid: c, fromName: cn, fromPhoto: '', at: new Date() });
  await until(async () => (await Promise.all([`users/${b}/inbox/fa-${c}`, `users/${b}/friends/${c}`, `users/${c}/friends/${b}`].map(x => restGet(x)))).every(x => x.status === 404), '다시 끊기');
  check(!/수락/.test(await toasts(B)) && !(await B.evaluate(u => isFriend(u), c)), '차단한 사람이 예전 요청을 수락해도 알리지 않고 친구가 되지 않음', await toasts(B));
  // 다른 기기에서 이미 풀었는데 이 기기의 차단 목록은 옛것: 끊기 전에 서버에서 확인
  const both = async on => { for (const [x, y, n] of [[b, c, cn], [c, b, bn]]) await (on ? patch(`users/${x}/friends/${y}`, { name: n, photo: '', at: new Date() }) : erase(`users/${x}/friends/${y}`)); };
  const friends = async () => (await Promise.all([`users/${b}/friends/${c}`, `users/${c}/friends/${b}`].map(x => restGet(x)))).every(x => x.status === 200);
  const accept = () => patch(`users/${b}/inbox/fa-${c}`, { type: 'friendAccepted', fromUid: c, fromName: cn, fromPhoto: '', at: new Date() });
  await both(true); await B.evaluate(() => { FR.acked.clear(); const F = FB.F; window.__F4 = F; FB.F = { ...F, getDocFromServer: async () => { window.__asked = 1; throw Object.assign(new Error('x'), { code: 'unavailable' }); } }; });
  await accept(); await B.waitForFunction(() => window.__asked === 1); await sleep(600);
  check(await friends() && (await restGet(`users/${b}/inbox/fa-${c}`)).status === 200 && !/수락/.test(await toasts(B)), '차단을 확인하지 못하면 끊지 않고 알림을 남겨 둠');
  // 알림함이 그대로면 스냅샷이 다시 오지 않음: 앱이 조금 뒤(20초)에 스스로 다시 확인
  await B.evaluate(() => { FB.F = window.__F4; }); await erase(`users/${b}/blocks/${c}`); await B.waitForFunction(p => document.querySelector('#toasts').textContent.includes(p), { timeout: 40000 }, `${cn}님이 친구 요청을 수락했어요.`); await until(async () => (await restGet(`users/${b}/inbox/fa-${c}`)).status === 404, '알림 지우기'); await sleep(300);
  check(await friends() && await B.evaluate(u => !CR.blocks.includes(u), c), '다른 기기에서 차단을 풀고 맺은 친구는 끊지 않고 보통 수락으로 알림');
  await both(false); await B.evaluate(u => loadFriends({ force: true }).then(() => putBlock(u)), c); await clearT(B);
  // 차단한 사람에게 친구 요청: 먼저 풀지 물음
  await B.evaluate((u, n) => { sendFriendRequest(u, { name: n }); }, c, cn); await B.waitForFunction(() => [...document.querySelectorAll('.ov.open')].pop()?.textContent.includes('차단을 풀까요?'));
  check((await restGet(`users/${c}/requests/${b}`)).status === 404, '묻는 동안에는 보내지 않음'); await okBtn(B); await hasToast(B, '친구 요청을 보냈어요.');
  check((await restGet(`users/${b}/blocks/${c}`)).status === 404 && (await restGet(`users/${c}/requests/${b}`)).status === 200, '풀고 친구 요청'); await erase(`users/${c}/requests/${b}`);
  await closeSheets(B); await clearT(B); await tap(B, '#chat-btn'); await B.waitForFunction(k => !!document.querySelector(`.chat-list-ov [data-room="${k}"]`), {}, key);

  /* ══════════ 방에서 빠짐 · 색인 치우기 ══════════ */
  await tap(B, `.chat-list-ov [data-room="${key}"]`); await inRoom(B); await sees(B, '둘'); await type(B, '남은 글');
  await quietDenied(async () => {
    await patch(G, { memberUids: [a, c], people: people([a, c]) });
    await B.waitForFunction(() => !document.querySelector('.ov.chat-ov.open')); await sleep(300);
  });
  check(!!(await B.$('.ov.chat-list-ov.open')) && !(await listRows(B)).some(x => x[0] === key) && !/차단|막|권한/.test(await toasts(B)), '방에서 빠지면 그 창만 조용히 닫힘');
  await until(async () => (await restGet(`users/${b}/rooms/${key}`)).status === 404, '빠진 모임의 색인 치우기');
  check((await restGet(`users/${b}/rooms/d_${a}`)).status === 200 && (await restGet(`users/${b}/rooms/${ck}`)).status === 200, '더는 들지 않은 모임의 색인만 지움');
  await closeSheets(B);

  /* ══════════ 모양: 넓은 화면 · 오른쪽 누르기 · 길게 누르기 · 키보드 ══════════ */
  await say(A, '긴 글도 잘 보여요. 여러 줄로 나뉘어도 말풍선 안에 다 들어가고 줄바꿈도 그대로예요.\n둘째 줄\nhttps://example.org/a/very/long/path/that/does/not/break/anywhere/at/all/0123456789');
  check(await A.evaluate(() => [...document.querySelectorAll('.ch-x a.lnk')].some(e => e.rel.includes('noopener'))), '글 속 주소는 링크');
  await A.waitForFunction(() => !document.querySelector('#toasts').children.length, { timeout: 15000 });
  await shotsAt(A, 'chat-room', 360, 640);
  const wide = await A.evaluate(() => { const l = document.querySelector('.ov.chat-ov .sheet'); return l.scrollWidth - l.clientWidth; });
  check(wide <= 0, '긴 주소가 있어도 옆으로 넘치지 않음', wide);
  const box = await A.evaluate(() => { const e = [...document.querySelectorAll('.ch-m.mine .ch-bub')].pop().getBoundingClientRect(); return { x: e.left + 30, y: e.top + 14 }; });
  const cdp = await A.createCDPSession();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [box] }); await sleep(620);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(400);
  check((await topText(A)).startsWith('내 메시지') && await A.evaluate(() => overlays.length === 2), '터치로 길게 누르면 메뉴 (손을 떼도 열린 채)', await topText(A));
  await A.evaluate(() => closeOverlay()); await sleep(380);
  const lk = await A.evaluate(() => { const e = [...document.querySelectorAll('.ch-x a.lnk')].pop().getBoundingClientRect(); window.__opened = 0; document.addEventListener('click', e => { if (e.target.closest('a') && !e.defaultPrevented) { window.__opened++; e.preventDefault(); } }); return { x: e.left + 20, y: e.top + 8 }; });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [lk] }); await sleep(620);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(400);
  check((await topText(A)).startsWith('내 메시지') && await A.evaluate(() => overlays.length === 2 && !window.__opened), '주소 위에서 길게 눌러도 메뉴 (주소는 열리지 않음)', await topText(A));
  await A.evaluate(() => closeOverlay()); await sleep(380);
  await A.setViewport({ width: 1280, height: 860, deviceScaleFactor: 1, isMobile: false, hasTouch: false }); // 폰 흉내를 끄면 페이지를 다시 읽음
  await signedIn(A); await A.waitForFunction(k => TripChat.openKey(k), {}, key); await inRoom(A); await sees(A, '둘');
  check(await A.evaluate(() => document.activeElement === document.querySelector('.ov.chat-ov textarea')), '마우스 기기: 방을 열면 입력 줄에 초점');
  await A.hover(`${top} .ch-m:last-child .ch-bub`); await A.click(`${top} .ch-m:last-child .ch-quick`);
  check(await A.$eval(`${top} .ch-reply`, e => !e.hidden) && await A.$eval(`${top} textarea`, e => document.activeElement === e), '말풍선 옆에서 바로 답장하면 입력칸에 초점');
  await tap(A, `${top} [data-c="unreply"]`);
  await A.evaluate(() => [...document.querySelectorAll('.ch-m.mine .ch-bub')].pop().dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'mouse' })));
  await sheetReady(A, '.ov.open:not(.chat-ov) [data-m]'); check(true, '마우스 오른쪽 누르기로도 메뉴');
  await A.keyboard.press('Escape'); await sleep(400);
  // 종류를 적지 않는 브라우저의 오른쪽 누르기: 마지막에 누른 것을 따르고, 모르면 마우스
  const ctx = touch => A.evaluate(touch => { const e = [...document.querySelectorAll('.ch-x a.lnk')].pop(); if (touch) for (const t of ['pointerdown', 'pointerup']) e.dispatchEvent(new PointerEvent(t, { bubbles: true, isPrimary: true, pointerType: 'touch' })); const left = e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return [left, overlays.length]; }, touch);
  const cm = [await ctx(false), await ctx(true)]; await sleep(300);
  check(cm[0].join() === 'true,1' && cm[1][0] === false && (await topText(A)).startsWith('내 메시지'), '종류를 모르는 오른쪽 누르기: 주소 위에서는 브라우저 메뉴, 터치였으면 우리 메뉴', cm);
  await A.keyboard.press('Escape'); await sleep(400);
  await A.focus(`${top} textarea`); await A.keyboard.type('첫 줄'); await A.keyboard.down('Shift'); await A.keyboard.press('Enter'); await A.keyboard.up('Shift'); await A.keyboard.type('둘째 줄');
  await A.evaluate(() => { const t = document.querySelector('.ov.chat-ov textarea'); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })); });
  check(!(await texts(G)).some(t => t.startsWith('첫 줄')), '한글 조합 중의 Enter 로는 보내지 않음');
  await A.keyboard.press('Enter');
  await until(async () => (await texts(G)).includes('첫 줄\n둘째 줄'), 'Enter 로 보내기');
  check(await A.evaluate(() => document.activeElement === document.querySelector('.ov.chat-ov textarea')), '마우스 기기: Enter 로 보내고 Shift+Enter 로 줄바꿈, 초점은 입력 줄에');
  await A.screenshot({ path: `${h.SHOTS}/chat-wide-light.png` });
  const w = await A.evaluate(() => { const r = document.querySelector('.ov.chat-ov .sheet').getBoundingClientRect(); return { w: r.width, l: r.left, r: innerWidth - r.right, t: r.top, b: innerHeight - r.bottom }; });
  check(w.w === 600 && Math.abs(w.l - w.r) < 2 && Math.abs(w.t - w.b) < 2, '넓은 화면: 가운데 뜬 창', w);
  await A.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(500); await signedIn(A); await A.waitForFunction(k => TripChat.openKey(k), {}, key); await inRoom(A);

  /* ══════════ 로그아웃하면 비워짐 ══════════ */
  await type(A, '로그아웃 전 쓰던 글'); await closeSheets(A);
  const gone = await A.evaluate(k => { fbStop(); const r = { hid: document.querySelector('#chat-btn').hidden, v: TripChat.viewing(), open: TripChat.openKey(k) }; fbStart(); return r; }, key);
  check(gone.hid && gone.v === '' && gone.open === false, '듣기를 멈추면 버튼이 숨고 방도 열리지 않음', gone);
  await A.waitForFunction(k => !document.querySelector('#chat-btn').hidden && TripChat.openKey(k), {}, key); await inRoom(A);
  check(await A.$eval(`${top} textarea`, e => e.value) === '', '쓰다 만 글도 비워짐');
  await closeSheets(A);
  await A.evaluate(() => { history.replaceState(null, '', location.pathname + '?emu'); logout(); }); await okBtn(A).catch(() => { });
  await sleep(300); await A.waitForFunction(() => !!document.querySelector('#gate:not([hidden])') && !FB.user, { timeout: 30000 });
  check(await A.evaluate(() => document.querySelector('#chat-btn').hidden && !Object.keys(localStorage).some(k => /chat/i.test(k)) && !/첫 줄|둘만의/.test(JSON.stringify(localStorage))), '로그아웃: 대화 버튼이 없고 기기 저장소에 글이 남지 않음');

  /* ══════════ 탈퇴 안내 · 개인정보 안내 ══════════ */
  await patch(`circles/${cid}`, { owner: a }); await B.waitForFunction((id, u) => circleById(id).owner === u, {}, cid, a);
  await B.evaluate(() => openDeleteAccount()); await B.waitForFunction(() => { const o = [...document.querySelectorAll('.ov.open')].pop(); return o && /탈퇴/.test(o.textContent) && !o.querySelector('.spin'); });
  const wipeT = await topText(B);
  check(wipeT.includes('대화에 쓴 글은 모두 지워져요'), '탈퇴 안내: 대화에 쓴 글은 모두 지워져요', wipeT);
  await closeSheets(B);
  for (const p of [A, B, C]) await p.close();
  for (const x of [cA, cB, cC]) await x.close();
}
