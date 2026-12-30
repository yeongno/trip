// AI 대화의 어려운 자리: 저장소가 늦거나 고장 남 · 다시 받기 · 두 창 · 키 가리기 · 목록과 탭 — ai.smoke.mjs 가 부름 (혼자: AI_ONLY=chats2 node tests/ai.smoke.mjs)
import { chatDump } from './ai.chats.mjs';

export async function aiChats2(X) {
  const { browser, newPage, ui, site, mock, KEYS, check, section, shot, sleep, until, T, CHAT, VIEW } = X;
  const ORIGIN = `http://127.0.0.1:${site.port}`, URL0 = `${ORIGIN}/?demo&aimock=${mock.port}&today=2027-01-05`;
  const CFG = { provider: 'anthropic', sync: false, at: 1, syncUid: '', model: { anthropic: 'claude-opus-5-5', openai: '', gemini: '' }, key: { anthropic: KEYS.anthropic, openai: '', gemini: '' } };
  mock.setMode('ok'); mock.clearScript();
  const ctxs = [];
  /** 새 브라우저 공간 + 연결된 앱 + 세부 여행 + 대화 창 */
  const fresh = async (view = VIEW) => {
    const ctx = await browser.createBrowserContext(); ctxs.push(ctx);
    const p = await newPage(ctx, view);
    await p.goto(URL0, { waitUntil: 'load' });
    await p.evaluate(c => localStorage.setItem('uritrip:v1:ai', JSON.stringify(c)), CFG);
    await p.goto(URL0, { waitUntil: 'load' });
    return { ctx, p, u: await start(p) };
  };
  const go = async (p, k = '세부') => { await p.waitForFunction(() => window.AI && typeof AI.open === 'function', { timeout: T }); await p.evaluate(k => { if (S.hub || S.trip !== k) openGroup(k); }, k); await sleep(300); };
  const start = async (p, k) => { await go(p, k); const u = ui(p); await u.openChat(); return u; };
  const reopen = async p => { await p.reload({ waitUntil: 'load' }); return start(p); };
  const second = async ctx => { const p = await newPage(ctx); await p.goto(URL0, { waitUntil: 'load' }); return { p, u: await start(p) }; };
  const posts = n => mock.requests.slice(n).filter(q => q.method === 'POST');
  const lastUser = q => { const c = q.body.messages.slice(-1)[0].content; return typeof c === 'string' ? c : JSON.stringify(c); };
  const txt = p => p.$eval(`${CHAT} [data-ai-list]`, l => l.innerText);
  const tabs = p => p.evaluate(() => { const r = document.querySelector('.ov.ai-chat [data-ai-tabs]'); return r && !r.hidden ? [...r.querySelectorAll('[role="tab"]')].map(b => `${b.getAttribute('aria-selected') === 'true' ? '*' : ''}${b.textContent}`) : []; });
  const has = (p, s, ms = T) => until(async () => (await txt(p)).includes(s), ms, `화면에 ${s}`);
  const put = (p, s) => p.evaluate(s => { const t = document.querySelector('.ov.ai-chat textarea'); t.value = s; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.ov.ai-chat [data-ai-form]').requestSubmit(); }, s);
  const val = p => p.$eval(`${CHAT} textarea`, e => e.value);
  const btn = (p, act, last) => p.evaluate((a, l) => { const b = [...document.querySelectorAll(`.ov.ai-chat [data-ai="${a}"]`)], x = l ? b.pop() : b[0]; if (x) x.click(); return !!x; }, act, last);
  const n = (p, act) => p.$$eval(`${CHAT} [data-ai="${act}"]`, a => a.length);
  const live = p => p.waitForSelector(`${CHAT} .ai-msg.live`, { timeout: T });
  const rowsNamed = (p, s) => p.evaluate(s => rowsOf('준비').filter(r => r.할일 === s).length, s);
  const closeAll = async p => { await p.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(420); };
  const add = s => ({ name: 'propose_changes', args: { summary: `${s} 넣기`, changes: [{ op: 'create', tab: '준비', fields: { 할일: s } }] } });
  const slowText = (head, len, tail = '') => ({ text: `${head} ${'느리게 오는 답이에요. '.repeat(len)}${tail}`, slow: true });
  /** 다른 페이지가 저장소를 ms 동안 붙잡음 */
  const hold = async (ctx, ms) => {
    const h = await ctx.newPage(); await h.goto(`${ORIGIN}/manifest.webmanifest`);
    await h.evaluate(ms => new Promise(ok => { const rq = indexedDB.open('uritrip-chats'); rq.onsuccess = () => { const d = rq.result, t = d.transaction([...d.objectStoreNames], 'readwrite'), s = t.objectStore('meta'), t0 = Date.now(); const spin = () => { const g = s.get('x'); g.onsuccess = () => { if (Date.now() - t0 < ms) spin(); else window.__free = true; }; }; spin(); ok(); }; }), ms);
    return h;
  };

  /* ═════════ 저장소가 늦거나 고장 남 ═════════ */
  section('저장된 대화를 늦게 · 못 읽음: 없는 것처럼 보이지 않고, 저절로 또는 눌러서 돌아옴');
  {
    const { ctx, p, u } = await fresh();
    mock.script([{ text: 'LATEKEEP 첫 답' }]); await u.ask('늦게 읽을 대화');
    await until(async () => (await chatDump(p)).text.includes('LATEKEEP'), T, '저장');
    const h = await hold(ctx, 4500); await p.bringToFront();
    await p.reload({ waitUntil: 'load' }); await start(p);
    const w = await txt(p);
    check('저장소가 붙잡혀 있으면 첫 화면에 불러오는 중이라고 보임', w.includes('저장된 대화를 불러오는 중이에요'), w.slice(0, 80));
    await shot(p, '73-chats-loading');
    await has(p, 'LATEKEEP', 12000);
    check('늦게 열려도 창을 닫지 않고 하던 대화가 저절로 나타남', (await tabs(p)).length === 1 && !(await txt(p)).includes('불러오'), await tabs(p));
    await h.close();
    // 연결이 끊김 (사파리에서 가끔): 다시 열어서 읽음
    await closeAll(p);
    await p.evaluate(() => { const f = IDBDatabase.prototype.transaction; let k = 1; IDBDatabase.prototype.transaction = function (...a) { if (k-- > 0) throw new DOMException('closing', 'InvalidStateError'); return f.apply(this, a); }; });
    const other = await p.evaluate(() => S.data.여행.find(t => t.여행 !== '세부').여행);
    await p.evaluate(k => openGroup(k), other); await sleep(300); await u.openChat();
    mock.script([{ text: 'RECONNECT' }]); await u.ask('다시 이어지나');
    check('저장소 연결이 끊겨도 다시 열어 이어서 저장', await until(async () => (await chatDump(p)).text.includes('RECONNECT'), T, '다시 연결'));
    // 읽기 자체가 계속 실패 → 안내와 다시 시도
    await closeAll(p); await p.reload({ waitUntil: 'load' });
    await p.evaluate(() => { window.__ga = IDBObjectStore.prototype.getAll; IDBObjectStore.prototype.getAll = () => { throw new DOMException('broken', 'UnknownError'); }; });
    await start(p, other); await until(async () => (await n(p, 'reload')) === 1, T, '다시 시도');
    check('못 읽었으면 ‘불러오지 못했어요’와 다시 시도 (대화가 없는 첫 화면과 구분)', (await txt(p)).includes('저장된 대화를 불러오지 못했어요'));
    await shot(p, '74-chats-loadfail');
    await p.evaluate(() => { IDBObjectStore.prototype.getAll = window.__ga; });
    await btn(p, 'reload'); await has(p, 'RECONNECT');
    check('다시 시도를 누르면 하던 대화로', !(await txt(p)).includes('불러오지 못했어요'));
    // 급히 쓴 것을 합치지 못해도(공간 부족) 읽은 대화는 보임
    await p.evaluate(() => new Promise(ok => { const rq = indexedDB.open('uritrip-chats'); rq.onsuccess = () => { const d = rq.result, t = d.transaction(['chats', 'spill', 'meta'], 'readwrite'), g = t.objectStore('chats').getAll(), e = t.objectStore('meta').get('epoch'); e.onsuccess = () => { const r = g.result[0]; r.msgs.push({ role: 'user', at: Date.now(), text: 'SPILLED 닫히며 쓴 질문' }); t.objectStore('spill').put({ ...r, id: `${r.id}~${r.win}`, base: r.rev, seq: r.seq + 1, e: e.result.v }); }; t.oncomplete = () => { d.close(); ok(); }; }; }));
    await p.reload({ waitUntil: 'load' });
    await p.evaluate(() => { const f = IDBObjectStore.prototype.put; window.__put = f; IDBObjectStore.prototype.put = function (...a) { const r = f.apply(this, a); if (this.name === 'chats') { const t = this.transaction; queueMicrotask(() => { try { t.abort(); } catch (e) { /* 이미 */ } }); } return r; }; });
    const g0 = (await chatDump(p)).spill[0].group;
    await go(p, g0); await u.openChat(); await sleep(300);
    check('급히 쓴 것을 합쳐 쓰지 못해도(공간 부족) 읽은 대화와 급히 쓴 말이 보임', (await txt(p)).includes('SPILLED') && (await chatDump(p)).spill.length === 1, await txt(p));
    await closeAll(p);
    await p.evaluate(() => { IDBObjectStore.prototype.put = window.__put; }); await u.openChat();
    mock.script([{ text: 'SPILLNEXT' }]); await u.ask('이제 저장됨');
    await until(async () => (await chatDump(p)).text.includes('SPILLNEXT'), T, '합쳐서 저장');
    await p.reload({ waitUntil: 'load' }); await go(p, g0); await u.openChat();
    const d = await chatDump(p);
    check('그 뒤 저장되면 하나로 합쳐짐 (둘로 늘지 않음)', d.spill.length === 0 && d.recs.filter(r => JSON.stringify(r).includes('SPILLED')).length === 1 && (await txt(p)).split('SPILLED').length === 2, { spill: d.spill.length, n: d.chats });
  }

  section('새 대화에 쓰다 만 글 · 저장소가 느릴 때 보낸 질문');
  {
    const { ctx, p, u } = await fresh();
    mock.script([{ text: '첫 답' }]); await u.ask('첫질문');
    await btn(p, 'new'); await sleep(200); await p.type(`${CHAT} textarea`, '새 대화에 길게 쓰던 글'); await sleep(1000);
    await p.$$eval(`${CHAT} [role="tab"]`, a => a[1].click()); await sleep(400);
    await reopen(p);
    const t = await tabs(p);
    check('앞 대화를 보러 옮긴 뒤 새로고침해도 새 대화에 쓰던 글이 탭과 함께 남음', t.length === 2 && t.includes('새 대화') && t.includes('*첫질문'), t);
    await p.$$eval(`${CHAT} [role="tab"]`, a => a.find(b => b.textContent === '새 대화').click()); await sleep(300);
    check('그 탭에 적던 글 그대로', (await val(p)) === '새 대화에 길게 쓰던 글', await val(p));
    await p.$eval(`${CHAT} textarea`, e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(1000);
    await reopen(p);
    check('다 지운 글은 되살아나지 않음', (await tabs(p)).join() === '*첫질문' && !(await chatDump(p)).text.includes('쓰던 글'), await tabs(p));
    await p.type(`${CHAT} textarea`, '둘째질문'); await sleep(1100);
    const h = await hold(ctx, 3000); await p.bringToFront();
    mock.script([{ text: '둘째 답' }]);
    await p.evaluate(() => document.querySelector('.ov.ai-chat [data-ai-form]').requestSubmit()); await sleep(300);
    check('저장소가 느리면 대화에 들어갈 때까지 적은 글이 입력칸에 남음', (await val(p)) === '둘째질문' || (await txt(p)).includes('둘째질문'), await val(p));
    await reopen(p); await sleep(3500);
    check('그때 새로고침해도 보낸 질문이 어디에도 없지 않음', (await val(p)).includes('둘째질문') || (await txt(p)).includes('둘째질문'), { v: await val(p), t: await txt(p) });
    await h.close(); mock.clearScript();
  }
  {
    const { ctx, p, u } = await fresh();
    mock.script([{ text: '첫 답' }]); await u.ask('첫 질문');
    await p.type(`${CHAT} textarea`, '둘째 질문'); await sleep(1100);
    const h = await hold(ctx, 2600); await p.bringToFront();
    mock.script([{ text: 'SECONDANS' }]);
    await p.evaluate(() => document.querySelector('.ov.ai-chat [data-ai-form]').requestSubmit());
    await p.type(`${CHAT} textarea`, ' 덧붙임'); await sleep(450);
    const w = await p.$eval(`${CHAT} .ai-send`, b => ({ d: b.disabled, spin: !!b.querySelector('.spin'), l: b.getAttribute('aria-label') }));
    check('저장소를 기다리는 동안 보내기 단추에 도는 표시 (‘보내는 중’)', w.d && w.spin && w.l === '보내는 중', w);
    await shot(p, '75-chats-sending');
    await has(p, 'SECONDANS', 12000); await u.idle();
    const me = await p.$$eval(`${CHAT} .ai-msg.me .ai-bub`, a => a.map(x => x.textContent));
    check('기다리는 동안 더 적은 글만 입력칸에 남음 (보낸 글은 빠짐)', me.join('|') === '첫 질문|둘째 질문' && (await val(p)) === '덧붙임', { me, v: await val(p) });
    const w2 = await p.$eval(`${CHAT} .ai-send`, b => ({ d: b.disabled, spin: !!b.querySelector('.spin'), l: b.getAttribute('aria-label') }));
    check('끝나면 보내기 단추가 돌아옴', !w2.d && !w2.spin && w2.l === '보내기', w2);
    await h.close(); mock.clearScript();
    // 기다리는 동안 한글을 조합하고 있으면 조합이 끝난 뒤에 보낸 글을 뺌
    await p.$eval(`${CHAT} textarea`, e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.type(`${CHAT} textarea`, '셋째 질문'); await sleep(1100);
    const h2 = await hold(ctx, 2600); await p.bringToFront(); await p.focus(`${CHAT} textarea`);
    mock.script([{ text: 'THIRDANS' }]);
    const cdp = await p.createCDPSession(), ime = t => cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length });
    await p.evaluate(() => document.querySelector('.ov.ai-chat [data-ai-form]').requestSubmit());
    await p.type(`${CHAT} textarea`, ' '); await ime('ㄷ'); await ime('더');
    await has(p, 'THIRDANS', 12000); await u.idle();
    await ime('덧'); await cdp.send('Input.insertText', { text: '덧' }); await sleep(300);
    check('기다리는 동안 한글을 조합하고 있어도 글자가 겹치지 않고 더 적은 글만 남음', (await val(p)) === '덧' && (await p.$$eval(`${CHAT} .ai-msg.me`, a => a.length)) === 3, await val(p));
    await cdp.detach(); await h2.close(); mock.clearScript();
  }

  /* ═════════ 다시 받기 ═════════ */
  section('다시 받기: 받아 둔 답과 적용한 카드를 잃지 않음');
  {
    const { p, u } = await fresh();
    mock.script([slowText('HALF', 40)]);
    await put(p, '긴답'); await has(p, 'HALF'); await sleep(2400); await reopen(p);
    const half = (await u.lastBot()).text;
    mock.setMode('500'); await btn(p, 'retry'); await p.waitForSelector(`${CHAT} .ai-err`, { timeout: T }); await u.idle(); mock.setMode('ok');
    let b = await u.lastBot();
    check('다시 받기가 서버 오류로 실패하면 앞의 답이 그대로 있고 아래에 오류만', half.includes('HALF') && b.text === half && b.err.includes('서버가 잠시') && b.retry && (await u.count(`${CHAT} .ai-msg.bot`)) === 1, b);
    await shot(p, '75-chats-retry-fail');
    await reopen(p);
    check('저장된 것도 앞의 답', (await u.lastBot()).text === half);
    await p.evaluate(() => { window.__f = window.fetch; window.fetch = (a, o) => (o && o.method === 'POST' ? new Promise((r, x) => { if (o.signal) o.signal.addEventListener('abort', () => x(new DOMException('a', 'AbortError'))); }) : window.__f(a, o)); });
    await btn(p, 'retry'); await live(p); await sleep(200);
    check('새 답을 기다리는 동안 앞의 답이 보임', (await txt(p)).includes('HALF') && (await u.count(`${CHAT} .ai-msg.live`)) === 1);
    await u.click(`${CHAT} .ai-send.stop`); await u.idle();
    b = await u.lastBot();
    check('아무것도 오기 전에 중단하면 앞의 답과 다시 받기', b.text === half && !b.err && (await n(p, 'retry')) === 1, b);
    await p.evaluate(() => { window.fetch = window.__f; });
    // 새 답이 몇 글자 온 뒤에 멈추거나 끊기거나 앱이 닫힘: 앞의 답보다 모자라면 앞의 답으로
    mock.script([slowText('SHORTA', 60)]); await btn(p, 'retry'); await has(p, 'SHORTA'); await sleep(250);
    await u.click(`${CHAT} .ai-send.stop`); await u.idle(); b = await u.lastBot();
    check('새 답이 조금 온 뒤 중단하면 앞의 답으로 돌아오고 알려 줌', b.text === half && !b.err && (await n(p, 'retry')) === 1 && (await u.count(`${CHAT} .ai-msg.bot`)) === 1 && (await p.evaluate(() => document.body.innerText)).includes('앞의 답을 다시 보여 드려요'), b);
    mock.setMode('cut'); await btn(p, 'retry'); await p.waitForSelector(`${CHAT} .ai-err`, { timeout: T }); await u.idle(); mock.setMode('ok'); b = await u.lastBot();
    check('새 답이 조금 온 뒤 연결이 끊기면 앞의 답과 그 아래 오류', b.text === half && b.err.includes('연결이 끊겼어요') && b.retry, b);
    mock.script([slowText('SHORTB', 60)]); await btn(p, 'retry'); await has(p, 'SHORTB'); await sleep(250); await reopen(p); b = await u.lastBot();
    check('새 답이 조금 온 때 앱이 닫혀도 앞의 답이 저장돼 있음', b.text === half && (await n(p, 'retry')) === 1, b);
    mock.script([slowText('LONGER', 90)]); await btn(p, 'retry'); await until(async () => ((await u.lastBot()).text || '').length > half.length + 20, 20000, '더 긴 새 답');
    await u.click(`${CHAT} .ai-send.stop`); await u.idle(); b = await u.lastBot();
    check('새 답이 앞의 답보다 길어졌으면 중단해도 새 답', b.text.includes('LONGER') && !b.text.includes('HALF'), b.text.length);
    let k = mock.requests.length;
    mock.script([slowText('WHOLE', 6, 'WHOLEEND')]); await btn(p, 'retry'); await has(p, 'WHOLE');
    check('새 답이 오기 시작하면 그때 바뀜 · 앞의 답은 보내지 않음', !(await txt(p)).includes('LONGER') && (await u.count(`${CHAT} .ai-msg.bot`)) === 1 && posts(k)[0].body.messages.length === 1, posts(k)[0].body.messages);
    await u.idle();

    // 적용한 카드가 있는 멈춘 답
    await btn(p, 'new'); await sleep(200);
    mock.script([{ text: '넣을게요.', calls: [add('RETRY 우산')] }, slowText('뒷말', 40)]);
    await put(p, '우산 넣어줘'); await p.waitForSelector(`${CHAT} .ai-prop`, { timeout: T }); await has(p, '뒷말'); await sleep(300); await reopen(p);
    check('적용하기 전에는 다시 받기', (await n(p, 'retry')) === 1 && (await n(p, 'goon')) === 0);
    await btn(p, 'card-apply', true); await until(() => rowsNamed(p, 'RETRY 우산'), T, '적용'); await sleep(300);
    check('적용한 뒤에는 그 답을 지우는 다시 받기 대신 이어서 받기', (await n(p, 'retry')) === 0 && (await n(p, 'goon')) === 1);
    await shot(p, '76-chats-goon', { dark: false });
    k = mock.requests.length; mock.script([{ text: 'GOON 이어서 답해요.' }]);
    await btn(p, 'goon'); await has(p, 'GOON'); await u.idle();
    const lu = lastUser(posts(k)[0]);
    check('이어서 받기: 카드가 남고, 적용한 결과가 요청에 함께 감 · 두 번 들어가지 않음', (await u.count(`${CHAT} .ai-prop .cp-done`)) === 1 && lu.includes('RETRY 우산') && lu.includes('1건 적용') && (await rowsNamed(p, 'RETRY 우산')) === 1, lu);

    // 앞의 카드를 그 뒤 질문이 멈춘 다음에 적용 → 다시 받는 요청에도 결과가 감
    await btn(p, 'new'); await sleep(200);
    mock.script([{ text: '넣을게요.', calls: [add('RETRY 모자')] }, { text: '카드를 보세요.' }]); await u.ask('모자 넣어줘');
    mock.setMode('500'); await u.ask('다음 질문'); mock.setMode('ok');
    await p.evaluate(() => document.querySelector('.ov.ai-chat .ai-prop [data-ai="card-apply"]').click()); await until(() => rowsNamed(p, 'RETRY 모자'), T, '적용'); await sleep(300);
    k = mock.requests.length; mock.script([{ text: 'NOTED' }]); await btn(p, 'retry', true); await has(p, 'NOTED');
    check('질문을 보낸 뒤에 앞의 제안을 적용했으면 다시 받는 요청에도 결과를 알림', lastUser(posts(k)[0]).includes('RETRY 모자') && lastUser(posts(k)[0]).includes('1건 적용'), lastUser(posts(k)[0]));
  }

  /* ═════════ 두 창 ═════════ */
  section('두 창: 받는 중인 답 · 쓰다 만 글 · 한쪽은 적용 한쪽은 취소');
  {
    const { ctx, p, u } = await fresh();
    mock.script([{ text: '짧은 답' }]); await u.ask('두 창 대화');
    mock.script([slowText('STREAM', 34, 'STREAMEND')]);
    await put(p, '긴 질문'); await has(p, 'STREAM'); await sleep(2300);
    let k = mock.requests.length;
    const { p: b, u: ub } = await second(ctx);
    await has(b, '다른 창에서 답을 받는 중이에요');
    check('다른 창이 받고 있는 답은 멈춘 답이 아니라 ‘다른 창에서 받는 중’ · 다시 받기 없음', (await n(b, 'retry')) === 0 && !(await txt(b)).includes('여기서 멈췄어요') && (await tabs(b))[0].includes('답을 받는 중'), await txt(b));
    await shot(b, '77-chats-remote');
    await b.type(`${CHAT} textarea`, 'B 에 적던 글'); await sleep(1100);
    check('그 창에서는 보내기가 잠김', await b.$eval(`${CHAT} .ai-send`, x => x.disabled));
    let d = await chatDump(b);
    check('글만 적어도 받던 답은 그대로 (쓰다 만 글 칸만 고침)', d.chats === 1 && d.recs[0].busy === true && d.recs[0].draft === 'B 에 적던 글' && d.recs[0].msgs.slice(-1)[0].live === true, d.recs.map(r => [r.busy, r.draft, r.msgs.length]));
    await has(b, 'STREAMEND', 25000); await sleep(300);
    d = await chatDump(b);
    check('다 받으면 다른 창에도 온전한 답이 나타나고 대화는 하나 · 요청도 한 번', d.chats === 1 && !d.recs[0].busy && d.recs[0].msgs.slice(-1)[0].stop === 'end' && posts(k).length === 0 && (await tabs(p)).length === 1 && (await tabs(b)).length === 1 && !(await b.$eval(`${CHAT} .ai-send`, x => x.disabled)), { n: d.chats, a: await tabs(p), b: await tabs(b) });
    check('적던 글도 그대로 (화면과 저장)', (await val(b)) === 'B 에 적던 글' && d.recs[0].draft === 'B 에 적던 글', d.recs[0].draft);
    // 받던 창이 죽음 → 그때는 다시 받기
    await b.$eval(`${CHAT} textarea`, e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.bringToFront(); mock.script([slowText('DYING', 60)]); await put(p, '죽을 질문'); await has(p, 'DYING'); await sleep(2300);
    await b.bringToFront(); await closeAll(b); await ub.openChat(); await has(b, '다른 창에서 답을 받는 중이에요');
    await p.close();
    await until(async () => (await n(b, 'retry')) === 1, T, '받던 창이 닫힘');
    check('받던 창이 닫히면 받은 데까지와 다시 받기', (await txt(b)).includes('DYING') && (await txt(b)).includes('여기서 멈췄어요'));

    // 한 창에서 적용, 다른 창에서 취소
    mock.clearScript(); mock.script([{ text: '제안', calls: [add('SPLIT 모자')] }, { text: '카드예요.' }]);
    await ub.newChat(); await ub.ask('같이 볼 카드'); await sleep(300);
    const { p: c } = await second(ctx);
    await c.waitForSelector(`${CHAT} .ai-prop`, { timeout: T });
    await Promise.all([btn(b, 'card-apply', true), btn(c, 'card-cancel', true)]); await sleep(2800);
    d = await chatDump(b);
    const recs = d.recs.filter(r => JSON.stringify(r).includes('SPLIT')), st = recs[0].msgs.flatMap(m => m.cards || []).flatMap(x => x.changes).map(x => x.st).join();
    const rows = await rowsNamed(b, 'SPLIT 모자');
    const cards = await Promise.all([b, c].map(x => x.$eval(`${CHAT} .ai-prop .cp-res`, e => e.innerText.trim())));
    check('한 창은 적용, 다른 창은 취소를 동시에 눌러도 한쪽만 되고 두 창과 기록이 같음', recs.length === 1 && ((rows === 1 && st === 'ok') || (rows === 0 && st === 'cancelled')) && cards[0] === cards[1], { rows, st, cards, n: recs.length });
    // 이름만 바꾸기: 다른 창이 받는 중이어도 갈라지지 않음
    await b.bringToFront(); mock.script([slowText('NAMED', 26, 'NAMEDEND')]); await put(b, '이름 바꾸는 동안'); await has(b, 'NAMED'); await sleep(2300);
    await c.bringToFront(); await closeAll(c); await ui(c).openChat(); await has(c, '다른 창에서 답을 받는 중');
    await btn(c, 'list'); await c.waitForSelector('.ov.ai-clov.open', { timeout: T }); await sleep(420);
    await c.evaluate(() => document.querySelector('.ov.ai-clov .on [data-cl="menu"]').click()); await c.waitForSelector('.ov.ai-clmenu.open', { timeout: T }); await sleep(420);
    await c.evaluate(() => document.querySelector('.ov.ai-clmenu [data-g="rename"]').click()); await c.waitForSelector('.ov.open input[name="v"]', { timeout: T }); await sleep(420);
    await c.evaluate(() => { document.querySelector('.ov.open input[name="v"]').value = 'NEWNAME'; document.querySelector('.ov.open [data-ok]').click(); });
    await until(async () => { const r = (await chatDump(c)).recs.find(r => r.title === 'NEWNAME'); return r && !r.busy; }, 25000, '이름과 답이 한 기록에');
    d = await chatDump(c);
    check('받는 중인 대화의 이름을 다른 창에서 바꿔도 온전한 답과 새 이름이 한 대화에', d.recs.filter(r => JSON.stringify(r).includes('NAMEDEND')).map(r => r.title).join() === 'NEWNAME' && d.recs.filter(r => JSON.stringify(r).includes('이름 바꾸는 동안')).length === 1, d.recs.map(r => r.title));
  }

  /* ═════════ 키 · 읽은 피드 ═════════ */
  section('저장되는 글: 붙여 넣은 키 · AI 가 읽은 피드');
  {
    const { p, u } = await fresh();
    const OLD = 'sk-proj-NeverConnected0123456789abcdefXYZ9';
    let k = mock.requests.length;
    mock.script([{ text: 'KEYOK' }]); await u.ask(`내 키 ${KEYS.anthropic} 왜 안 되지`); await sleep(300);
    let d = await chatDump(p);
    check('첫 질문에 붙여 넣은 키: 제목 · 탭 · 말풍선 · 기록 · 요청 어디에도 앞부분조차 없음', ![d.text, (await tabs(p)).join(), await txt(p), JSON.stringify(posts(k).map(q => q.body))].some(s => s.includes(KEYS.anthropic.slice(0, 12))) && d.recs[0].title === `내 키 ••••${KEYS.anthropic.slice(-4)} 왜 안 되지`, [d.recs[0].title, await tabs(p)]);
    await u.ask(`다른 회사 키\n${OLD}`); await sleep(300);
    // 키를 바꾼 뒤에도
    await p.evaluate(() => { const c = JSON.parse(localStorage.getItem('uritrip:v1:ai')); c.key.anthropic = 'sk-ant-mock03-Second9876543210-SMOKETEST-anthropic-R2dD'; localStorage.setItem('uritrip:v1:ai', JSON.stringify(c)); });
    await reopen(p); await u.ask('키를 바꾸고 한 번 더'); await sleep(300);
    d = await chatDump(p);
    check('연결하지 않은 키와 바꾸기 전 키도 저장되지 않음', !d.text.includes(OLD.slice(0, 14)) && !d.text.includes(KEYS.anthropic.slice(0, 14)) && d.text.includes('••••XYZ9'), d.recs[0].msgs.filter(m => m.role === 'user').map(m => m.text));
    await p.type(`${CHAT} textarea`, `적는 중 ${OLD}`); await sleep(1100);
    check('쓰다 만 글에 든 키도 가려서 저장', !(await chatDump(p)).text.includes(OLD.slice(0, 14)));
    await p.$eval(`${CHAT} textarea`, e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); });

    // 키처럼 생긴 링크 주소는 그대로: 저장된 카드를 새로고침 뒤에 적용해도 링크가 망가지지 않음
    const LINK = 'https://shop.example.com/sk-ii-facial-treatment-essence-230ml?ref=sk-2027-winter-sale-page-01';
    await btn(p, 'new'); await sleep(200); k = mock.requests.length;
    const card = add('LINK 에센스'); card.args.changes[0].fields.메모 = LINK;
    mock.script([{ text: '넣을게요.', calls: [card] }, { text: '카드를 보세요.' }]); await u.ask(`이거 준비물에 넣어줘 ${LINK}`); await sleep(300);
    check('sk- 로 시작하는 링크 주소는 가리지 않고 보냄', lastUser(posts(k)[0]).includes(LINK), lastUser(posts(k)[0]));
    await reopen(p); await btn(p, 'card-apply', true); await until(() => rowsNamed(p, 'LINK 에센스'), T, '적용');
    const memo = await p.evaluate(() => rowsOf('준비').find(r => r.할일 === 'LINK 에센스').메모);
    check('새로고침한 뒤 카드를 적용해도 메모의 링크가 그대로 들어감', memo === LINK, memo);

    await btn(p, 'new'); await sleep(200);
    await p.evaluate(() => createRow('피드', { id: 'feed-secret', 본문: 'FEEDSECRET 지울 글', 작성자: '나', 작성시각: new Date().toISOString() })); await sleep(200);
    mock.script([{ calls: [{ name: 'read_feed', args: {} }] }, { text: '피드를 봤어요.' }]);
    k = mock.requests.length; await u.ask('피드 봐줘'); await sleep(300);
    check('AI 가 읽은 피드 글은 그 답에는 쓰이지만 저장되지 않음', JSON.stringify(posts(k)[1].body).includes('FEEDSECRET') && !(await chatDump(p)).text.includes('FEEDSECRET'));
    await p.evaluate(() => deleteRow('피드', 'feed-secret')).catch(() => {}); await reopen(p);
    k = mock.requests.length; await u.ask('그냥 다른 질문');
    const body = JSON.stringify(posts(k)[0].body);
    check('새로고침한 뒤 이어서 물어도 읽었던 피드 글이 다시 나가지 않음 (읽었다는 자리만)', !body.includes('FEEDSECRET') && body.includes('필요하면 다시 읽어'), body.slice(-400));
  }

  /* ═════════ 화면 ═════════ */
  section('키보드가 올라온 화면 · 안 보이는 탭의 새 답 · 더하기 · 목록의 초점');
  {
    const { p, u } = await fresh({ ...VIEW, width: 360, height: 640 });
    mock.script([{ text: `첫날은 이동이 길어서 오슬롭과 모알보알을 하루에 다 돌기는 어려워요. ${'쉬는 시간을 넣어 보세요. '.repeat(5)}`, calls: [add('접이식 우산')] }, { text: '카드에서 적용해 주세요.' }]);
    await u.ask('첫 대화');
    await p.evaluate(() => { const vv = window.visualViewport; Object.defineProperty(vv, 'height', { configurable: true, get: () => 330 }); vv.dispatchEvent(new Event('resize')); }); await sleep(200);
    const kb = await p.evaluate(() => { const o = document.querySelector('.ov.ai-chat'), l = o.querySelector('[data-ai-list]'), c = getComputedStyle(o); return { over: l.scrollWidth - l.clientWidth, x: Math.round(o.querySelector('.x svg').getBoundingClientRect().width), ws: c.whiteSpace, pad: c.paddingLeft, w: o.querySelector('.sheet').getBoundingClientRect().width, foot: Math.round(o.querySelector('.ai-foot').getBoundingClientRect().bottom) }; });
    check('키보드가 올라와도 글이 줄바꿈되고 아이콘 크기와 창 폭이 그대로', kb.over <= 0 && kb.x === 22 && kb.ws === 'normal' && kb.pad === '0px' && kb.w === 360 && kb.foot <= 330, kb);
    await shot(p, '78-chats-keyboard-vv');
    await p.evaluate(() => { const vv = window.visualViewport; delete vv.height; vv.dispatchEvent(new Event('resize')); });
    for (let i = 0; i < 6; i++) { await btn(p, 'new'); await sleep(100); mock.script([{ text: `답 ${i}` }]); await u.ask(`여러 대화 ${i}`); }
    const lb = () => p.$eval(`${CHAT} [data-ai="list"]`, b => ({ l: b.getAttribute('aria-label'), dot: !!b.querySelector('.ai-dot'), spin: !!b.querySelector('.spin') }));
    check('표시할 것이 없으면 목록 단추에 점이 없음', JSON.stringify(await lb()) === JSON.stringify({ l: '대화 목록', dot: false, spin: false }));
    await p.$$eval(`${CHAT} [role="tab"]`, a => a[a.length - 1].click()); await sleep(400);
    mock.script([slowText('OFFTAB', 10)]); await put(p, '화면 밖에서 받을 답'); await live(p);
    await p.$$eval(`${CHAT} [role="tab"]`, a => a[0].click()); await sleep(600);
    const off = await p.evaluate(() => { const r = document.querySelector('.ov.ai-chat .ai-tabs-s').getBoundingClientRect(), t = [...document.querySelectorAll('.ov.ai-chat [role="tab"]')].pop().getBoundingClientRect(); return t.left > r.right; });
    let m = await lb();
    check('받는 중인 탭이 화면 밖이어도 목록 단추에 표시', off && m.spin && m.l === '대화 목록, 답을 받는 중', { off, m });
    await until(async () => (await lb()).dot, T, '새 답 점'); m = await lb();
    check('새 답이 오면 목록 단추에 점과 읽어 주는 글', m.l === '대화 목록, 새 답 있음', m);
    await shot(p, '79-chats-offscreen-news');
    await sleep(300); await reopen(p); m = await lb();
    check('새 답 표시는 앱을 다시 열어도 남음', m.dot && (await tabs(p)).some(t => t.includes('첫 대화') && t.includes('새 답')), { m, t: await tabs(p) });
    await p.$$eval(`${CHAT} [role="tab"]`, a => a.find(b => b.textContent.includes('첫 대화')).click()); await sleep(500);
    check('그 대화를 보면 사라지고 저장된 표시도 지워짐', !(await lb()).dot && !(await chatDump(p)).recs.some(r => r.unread));
    // 이미 빈 대화에서 더하기
    await btn(p, 'new'); await sleep(400); await p.$eval(`${CHAT} .ai-tabs-s`, t => { t.scrollLeft = 9999; }); await sleep(200);
    await btn(p, 'new'); await sleep(600);
    const pl = await p.evaluate(() => { const r = document.querySelector('.ov.ai-chat .ai-tabs-s').getBoundingClientRect(), t = document.querySelector('.ov.ai-chat [role="tab"][aria-selected="true"]').getBoundingClientRect(); return { vis: t.left >= r.left - 1 && t.right <= r.right + 1, f: document.activeElement.tagName }; });
    check('이미 빈 대화에서 더하기: 그 탭이 보이게 넘어가고 입력칸에 초점', pl.vis && pl.f === 'TEXTAREA', pl);
    // 목록의 초점
    await btn(p, 'list'); await p.waitForSelector('.ov.ai-clov.open', { timeout: T }); await sleep(420);
    const act = () => p.evaluate(() => { const a = document.activeElement, li = a.closest('li'); return { cl: a.dataset.cl || a.tagName, t: li ? li.querySelector('b').textContent : '' }; });
    const third = await p.evaluate(() => { const l = document.querySelectorAll('.ov.ai-clov li')[2]; l.querySelector('[data-cl="menu"]').focus(); return l.querySelector('b').textContent; });
    await p.keyboard.press('Enter'); await p.waitForSelector('.ov.ai-clmenu.open', { timeout: T }); await sleep(420);
    await p.focus('.ov.ai-clmenu [data-g="rename"]'); await p.keyboard.press('Enter'); await p.waitForSelector('.ov.open input[name="v"]', { timeout: T }); await sleep(420);
    await p.keyboard.type(' 새 이름'); await p.keyboard.press('Enter'); await sleep(700);
    let f = await act();
    check('이름을 바꾸면 초점이 그 줄의 메뉴 단추에 남음', f.cl === 'menu' && f.t.includes('새 이름') && f.t !== third, f);
    const next = await p.evaluate(() => document.querySelectorAll('.ov.ai-clov li')[3].querySelector('b').textContent);
    await p.keyboard.press('Enter'); await p.waitForSelector('.ov.ai-clmenu.open', { timeout: T }); await sleep(420);
    await p.focus('.ov.ai-clmenu [data-g="del"]'); await p.keyboard.press('Enter'); await sleep(900);
    f = await act();
    check('지우면 초점이 다음 줄로', f.cl === 'menu' && f.t === next, { f, next });
    await shot(p, '80-chats-list-focus', { dark: false });
    await closeAll(p);
    // 여행지 추천의 도움말
    await p.evaluate(() => AI.suggestTrip()); await p.waitForSelector(CHAT, { timeout: T }); await sleep(500);
    await u.ask('어디 갈까'); await btn(p, 'list'); await p.waitForSelector('.ov.ai-clov.open', { timeout: T }); await sleep(420);
    const hp = await u.help('.ov.ai-clov');
    check('여행지 추천 목록의 도움말에는 모임 이야기가 없음', hp.includes('로그아웃하면 지워져요') && !hp.includes('모임') && !hp.includes('함께하는'), hp);
    await closeAll(p);
  }

  section('긴 대화 · 보고 있던 모임에서 내보내짐');
  {
    const { p, u } = await fresh();
    await u.ask('긴 대화의 처음'); await sleep(200); await closeAll(p);
    await p.evaluate(() => new Promise(ok => { const rq = indexedDB.open('uritrip-chats'); rq.onsuccess = () => { const d = rq.result, t = d.transaction('chats', 'readwrite'), s = t.objectStore('chats'), g = s.getAll(); g.onsuccess = () => { const r = g.result[0]; for (let i = 0; i < 150; i++) r.msgs.push({ role: 'user', at: r.at + i, text: `긴질문 ${i}` }, { role: 'assistant', at: r.at + i, text: `긴답 ${i}. ${'설명이 이어져요. '.repeat(20)}`, live: false, stop: 'end', err: null, acts: [], steps: [], cards: [], places: [] }); r.rev++; r.win = 'test'; s.put(r); }; t.oncomplete = () => { d.close(); ok(); }; }; }));
    await reopen(p);
    const at = () => p.evaluate(() => { const l = document.querySelector('.ov.ai-chat [data-ai-list]'); return { n: l.querySelectorAll('.ai-msg').length, end: Math.round(l.scrollHeight - l.scrollTop - l.clientHeight) }; });
    let a = await at();
    check('302마디 대화를 열면 끝부분만 그리고 맨 아래에서 시작', a.n === 60 && a.end < 4 && (await txt(p)).includes('긴답 149'), a);
    const jump = await p.evaluate(async () => { // 위로 넘기면 앞이 더 붙고, 보던 말이 제자리
      const l = document.querySelector('.ov.ai-chat [data-ai-list]'), m = [...l.querySelectorAll('.ai-msg')][3], y = () => m.getBoundingClientRect().top;
      l.scrollTop = 300; await new Promise(r => requestAnimationFrame(() => r())); const y0 = y() ; await new Promise(r => setTimeout(r, 250)); return { d: Math.round(y() - y0), n: l.querySelectorAll('.ai-msg').length, on: m.isConnected };
    });
    check('위로 올리면 앞부분이 더 나오고 보던 자리는 그대로', jump.n === 120 && Math.abs(jump.d) <= 2 && jump.on, jump);
    for (let i = 0; i < 6; i++) { await p.$eval(`${CHAT} [data-ai-list]`, l => { l.scrollTop = 0; }); await sleep(120); }
    a = await at();
    check('맨 처음까지 올라갈 수 있음', a.n === 302 && (await txt(p)).startsWith('긴 대화의 처음'), a);
    await btn(p, 'jump'); mock.script([{ text: '끝 답이에요' }]); await put(p, '이어서'); await has(p, '끝 답이에요'); await u.idle(); a = await at();
    check('다시 물으면 끝부분만 남기고 맨 아래', a.n <= 120 && a.end < 4, a);

    // 대화 창을 연 채 모임이 없어짐
    await btn(p, 'new'); await p.type(`${CHAT} textarea`, 'KICKDRAFT 비밀 초안');
    await btn(p, 'list'); await p.waitForSelector('.ov.ai-clov.open', { timeout: T }); await sleep(300);
    await p.evaluate(() => AI.keepGroups([])); await p.waitForFunction(() => !document.querySelector('.ov'), { timeout: T }); await sleep(1200);
    const d = await chatDump(p);
    check('대화 창을 연 채 모임에서 빠지면 창이 닫히고 쓰던 글도 다시 저장되지 않음', d.chats === 0 && !d.text.includes('KICKDRAFT') && !d.meta.some(m => Array.isArray(m.k)), d.meta);
  }

  section('짧은 화면의 첫 화면 · 키보드 · 다시 그린 뒤의 초점');
  {
    const { p, u } = await fresh({ ...VIEW, width: 360, height: 460 });
    const at = () => p.evaluate(() => { const o = document.querySelector('.ov.ai-chat'), l = o.querySelector('[data-ai-list]'), t = o.querySelector('textarea'); return { top: Math.round(l.scrollTop), room: l.scrollHeight - l.clientHeight, end: Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), jump: !o.querySelector('[data-ai="jump"]').hidden, ta: t.offsetHeight, cut: t.scrollHeight - t.clientHeight, ph: t.placeholder }; });
    const roll = async y => { await p.$eval(`${CHAT} [data-ai-list]`, (l, y) => { l.scrollTop = y; }, y); await sleep(120); };
    const vv = h => p.evaluate(h => { const v = window.visualViewport; if (h) Object.defineProperty(v, 'height', { configurable: true, get: () => h }); else delete v.height; v.dispatchEvent(new Event('resize')); }, h);
    let a = await at();
    check('말이 없는 대화는 화면이 짧아도 제목부터 보임', a.room > 40 && a.top === 0 && !a.jump, a);
    await vv(330); await sleep(150); a = await at();
    check('키보드가 올라와도 제목부터', a.room > 120 && a.top === 0 && !a.jump, a);
    await roll(9999); await vv(300); await sleep(150); a = await at();
    check('손으로 넘긴 첫 화면은 그 자리에 두고 ‘맨 아래로’는 없음', a.top > 100 && !a.jump, a);
    await vv(0); await closeAll(p);
    // 초안: 자리글은 한 줄, 보낸 뒤 입력칸은 원래 높이
    await p.evaluate(() => AI.draft()); await p.waitForSelector(`${CHAT} .ai-draft`, { timeout: T }); await sleep(420); a = await at();
    check('초안 자리글이 한 줄이라 잘리지 않음', a.ph === '예: 3박4일 다낭 가족여행' && a.ta < 52 && a.cut <= 0, a);
    mock.script([{ calls: [{ name: 'propose_changes', args: { summary: '초점 확인', changes: ['가', '나', '다', '라'].map(x => ({ op: 'create', tab: '준비', fields: { 할일: `FOCUS ${x}` } })) } }] }, { text: '카드를 봐 주세요.' }]);
    await u.ask('두 줄이 되도록 길게 적는 가족여행 설명이에요. 아이 둘과 같이 가요'); a = await at();
    check('보낸 뒤 빈 입력칸은 한 줄 높이', a.ta < 52 && a.end < 4, a);
    // 동작 줄이기: 높이가 바로 바뀌어 끝에 붙어 있음
    await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); await sleep(150); await vv(330); await sleep(300); a = await at();
    check('동작 줄이기에서도 키보드가 올라오면 답의 끝이 그대로', a.end < 4 && !a.jump, a);
    await vv(0); await sleep(200);
    // 단추를 누르면 대화를 다시 그림: 초점은 누른 줄에 남고, 다음 단추로 옮겨 가지 않음
    const names = await p.$$eval(`${CHAT} .cp-acts button`, b => b.map(x => x.getAttribute('aria-label')));
    check('제안 단추마다 항목 이름이 붙음', names.length === 8 && names[0] === 'FOCUS 가 적용' && names[3] === 'FOCUS 나 취소', names);
    const press = async (sel, k = 0) => { await p.evaluate((s, k) => { document.querySelectorAll(s)[k].focus({ preventScroll: true }); }, `${CHAT} ${sel}`, k); const y = (await at()).top; await p.keyboard.press('Enter'); await sleep(700); return { ...await p.evaluate(() => { const e = document.activeElement; return { tag: e.tagName, id: e.id, t: e.innerText, on: e.isConnected && !!e.closest('.ov.ai-chat') }; }), move: Math.abs((await at()).top - y) }; };
    let f = await press('[data-ai="card-cancel"][data-i="1"]');
    check('취소를 누르면 초점이 그 줄에 남음', f.tag === 'LI' && f.t.includes('FOCUS 나') && f.t.includes('취소함') && f.move < 3, f);
    f = await press('[data-ai="card-apply"][data-i="0"]');
    check('적용은 저장이 끝난 뒤에도 그 줄에', f.tag === 'LI' && f.t.includes('FOCUS 가') && f.t.includes('적용됨') && f.move < 3 && (await rowsNamed(p, 'FOCUS 다')) === 0, f);
    await p.keyboard.press('Tab');
    check('거기서 Tab 은 다음 항목의 단추', (await p.evaluate(() => document.activeElement.getAttribute('aria-label'))) === 'FOCUS 다 적용');
    f = await press('[data-ai="card-apply"][data-i="all"]');
    check('모두 적용은 그 카드에', f.tag === 'SECTION' && f.t.includes('일부만 적용됨'), f);
    await btn(p, 'new'); await sleep(300); mock.script([{ text: '빠른 답' }]); f = await press('[data-ai="quick"]'); await u.idle();
    check('빠른 질문을 누르면 대화 내용에', f.id === 'ai-log' && f.on, f);
    await p.focus(`${CHAT} textarea`); mock.script([{ text: '초점은 입력칸에' }]); await put(p, '초점을 빼앗지 않나'); await p.focus(`${CHAT} textarea`); await has(p, '초점은 입력칸에'); await u.idle();
    check('답을 받아 다시 그려도 입력칸의 초점을 빼앗지 않음', await p.evaluate(() => document.activeElement.tagName) === 'TEXTAREA');
  }
  mock.clearScript(); mock.setMode('ok');
  for (const c of ctxs) await c.close();
}
