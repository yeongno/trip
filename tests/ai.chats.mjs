// AI 대화 여러 개 · 이 기기에 저장 · 창을 닫아도 받는 답 — ai.smoke.mjs 가 부름 (혼자: AI_ONLY=chats node tests/ai.smoke.mjs)
//  대화는 IndexedDB(uritrip-chats)에만 있어야 하므로, 화면과 함께 DB 안의 기록도 직접 읽어 확인한다.

/** 저장된 기록 전체 (ai.live.mjs 도 씀) → { chats, text, recs, spill, claims, meta } */
export const chatDump = page => page.evaluate(() => new Promise((res, rej) => {
  const rq = indexedDB.open('uritrip-chats');
  rq.onerror = () => rej(rq.error);
  rq.onsuccess = () => {
    const d = rq.result, names = [...d.objectStoreNames], out = { chats: 0, recs: [], spill: [], claims: [], meta: [], text: '' };
    if (!names.length) { d.close(); res(out); return; }
    const t = d.transaction(names, 'readonly'), got = {};
    names.forEach(n => { const r = t.objectStore(n).getAll(); r.onsuccess = () => { got[n] = r.result; }; });
    t.oncomplete = () => { d.close(); res({ chats: got.chats.length, recs: got.chats, spill: got.spill, claims: got.claims, meta: got.meta, text: JSON.stringify(got) }); };
    t.onabort = () => { d.close(); rej(t.error); };
  };
}));
/** DB 에 있으면 안 되는 것: 사진 바이트 · 제공사 원본 블록 · 위키미디어 주소 · 카카오 값 */
export const DB_BANNED = /\/9j\/|data:image|;base64|"b64"|wikimedia|"native"|"th"|"signature"|encrypted_content|thoughtSignature|redacted_thinking|kakaoId|KAKAOQMARK/;
/** 기록을 고쳐 넣음 (fn 은 글자로 넘김: (rec) => rec) */
const editRecs = (page, fn) => page.evaluate(src => new Promise((res, rej) => {
  const f = new Function(`return (${src})`)(), rq = indexedDB.open('uritrip-chats');
  rq.onsuccess = () => { const d = rq.result, t = d.transaction('chats', 'readwrite'), s = t.objectStore('chats'), g = s.getAll(); g.onsuccess = () => g.result.forEach(r => { const x = f(r); if (x) { x.rev = (x.rev || 0) + 1; x.win = 'test'; s.put(x); } }); t.oncomplete = () => { d.close(); res(); }; t.onabort = () => { d.close(); rej(t.error); }; };
}), String(fn));

export async function aiChats(X) {
  const { browser, newPage, ui, site, mock, KEYS, check, section, shot, sleep, until, T, CHAT, openCebu, VIEW } = X;
  const ctx = await browser.createBrowserContext();
  const page = await newPage(ctx);
  const u = ui(page), D = (f, ...a) => page.evaluate(f, ...a);
  const URL0 = `http://127.0.0.1:${site.port}/?demo&aimock=${mock.port}&today=2027-01-05`;
  const CFG = { provider: 'anthropic', sync: false, at: 1, syncUid: '', model: { anthropic: 'claude-opus-5-5', openai: '', gemini: '' }, key: { anthropic: KEYS.anthropic, openai: '', gemini: '' } };
  mock.setMode('ok'); mock.clearScript();
  const ready = async (p = page) => { await p.waitForFunction(() => window.AI && typeof AI.open === 'function', { timeout: T }); };
  const reload = async () => { await page.reload({ waitUntil: 'load' }); await ready(); };
  const posts = n => mock.requests.slice(n).filter(q => q.method === 'POST');
  const tabs = (p = page) => p.evaluate(() => { const r = document.querySelector('.ov.ai-chat [data-ai-tabs]'); return r && !r.hidden ? [...r.querySelectorAll('[role="tab"]')].map(b => ({ t: b.querySelector('.nm').textContent, on: b.getAttribute('aria-selected') === 'true', sr: (b.querySelector('.sr') || {}).textContent || '', spin: !!b.querySelector('.spin'), dot: !!b.querySelector('.ai-dot') })) : null; });
  const tabTo = async i => { await page.$$eval(`${CHAT} [role="tab"]`, (a, i) => a[i].click(), i); await sleep(320); };
  const msgs = (p = page) => p.evaluate(() => [...document.querySelectorAll('.ov.ai-chat .ai-msg')].map(m => `${m.classList.contains('me') ? 'me' : 'ai'}:${(m.querySelector('.ai-bub') || m).innerText.trim()}`));
  const atEnd = () => D(() => { const l = document.querySelector('.ov.ai-chat [data-ai-list]'); return l.scrollHeight - l.scrollTop - l.clientHeight; });
  const closeAll = async (p = page) => { await p.evaluate(() => { while (overlays.length) closeOverlay(); }); await sleep(420); };
  const toastText = () => D(() => document.querySelector('#toasts').innerText);
  const clearToasts = () => D(() => { document.querySelectorAll('#toasts .toast').forEach(t => t.remove()); });
  const small = sel => D(s => [...document.querySelectorAll(`${s} button`)].filter(b => { const r = b.getBoundingClientRect(); return r.width && (r.height < 43.5 || r.width < 43.5); }).map(b => b.className + b.textContent.trim().slice(0, 20)), sel);
  const saved = async (re, what) => until(async () => re.test((await chatDump(page)).text), T, `저장: ${what || re}`);

  /* ═════════ 처음 · 여러 개 ═════════ */
  section('AI 대화 탭: 처음에는 탭 없음 → 대화가 생기면 탭 · 새 대화는 앞 대화를 지우지 않음');
  await page.goto(URL0, { waitUntil: 'load' });
  await D(c => { localStorage.setItem('uritrip:v1:ai', JSON.stringify(c)); }, CFG);
  await page.goto(URL0, { waitUntil: 'load' }); await ready();
  await openCebu(page); await u.openChat();
  const head = () => D(() => { const s = document.querySelector('.ov.ai-chat .sheet'), g = s.getBoundingClientRect(), hd = s.querySelector('.sheet-h'), r = hd.getBoundingClientRect(), l = s.querySelector('[data-ai-list]').getBoundingClientRect(), m = s.querySelector('.ai-model').getBoundingClientRect(), t = hd.querySelector('h3'); return { gap: Math.round(l.top - g.top), headH: Math.round(r.height), one: m.top >= r.top && m.bottom <= r.bottom, title: t.innerText.trim(), titleClip: t.scrollWidth - t.clientWidth, star: !!t.querySelector('svg:not([data-help] svg)') && !!t.firstElementChild && t.firstElementChild.tagName === 'svg', over: s.scrollWidth - s.clientWidth, model: s.querySelector('.ai-model').innerText.trim() }; });
  const h0 = await head();
  check('저장된 대화가 없으면 탭 줄이 없음 · 머리 한 줄에 제목과 모델', (await tabs()) === null && h0.one && h0.title.startsWith('AI 도우미') && !h0.star && /claude.opus.5.5/i.test(h0.model) && h0.over <= 0 && h0.titleClip <= 0, h0);
  for (const w of [360, 390]) { await page.setViewport({ ...VIEW, width: w }); await sleep(250); await shot(page, `60-chats-first-${w}`); }
  mock.script([{ text: 'ANSWER-ONE 첫 답이에요.' }]);
  await u.ask('첫째 날 일정이 너무 빡빡하지 않은지 봐 줘. 아이 둘과 함께 가고 낮잠 시간이 필요해');
  let t = await tabs();
  check('첫 질문 뒤 탭 하나 · 제목은 질문의 앞부분(40자까지, 줄바꿈 없이)', t.length === 1 && t[0].on && t[0].t.startsWith('첫째 날 일정이 너무 빡빡하지') && t[0].t.length <= 40, t);
  const h1 = await head();
  check(`대화가 있을 때 머리와 탭 줄이 예전(머리 + 모델 줄)보다 크지 않음 (${h1.gap}px)`, h1.gap <= 116 && !(await small('.ov.ai-chat .ai-tabs')).length, { h1, small: await small('.ov.ai-chat .ai-tabs') });
  await u.click(`${CHAT} [data-ai="new"]`); await sleep(200);
  t = await tabs();
  check('새 대화: 확인 창 없이 맨 앞에 빈 탭 · 앞 대화는 남음', t.length === 2 && t[0].on && t[0].t === '새 대화' && (await D(() => overlays.length)) === 1 && (await msgs()).length === 0, t);
  await u.click(`${CHAT} [data-ai="new"]`); await sleep(200);
  check('빈 대화는 하나만 (또 눌러도 늘지 않음)', (await tabs()).length === 2);
  await page.type(`${CHAT} textarea`, '쓰다 만 글 하나');
  await tabTo(1);
  check('앞 대화로 옮기면 그 대화의 말과 빈 입력칸', (await msgs()).join().includes('ANSWER-ONE') && (await page.$eval(`${CHAT} textarea`, e => e.value)) === '');
  await page.type(`${CHAT} textarea`, '앞 대화에 쓰던 글');
  await tabTo(0);
  check('쓰다 만 글은 대화마다 따로 남음', (await page.$eval(`${CHAT} textarea`, e => e.value)) === '쓰다 만 글 하나');
  await page.$eval(`${CHAT} textarea`, e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await u.click(`${CHAT} .ai-chip:nth-child(4)`); await u.idle();
  t = await tabs();
  check('빠른 질문의 제목은 단추 글자', t[0].t === '일정 빈틈 찾아줘' && t[0].on && (await tabs()).length === 2, t);

  /* ═════════ 새로고침 ═════════ */
  section('AI 대화 저장: 새로고침 뒤 하던 자리에서');
  await closeAll(); await reload(); await u.openChat();
  t = await tabs();
  check('새로고침 뒤 마지막에 보던 대화가 열리고 다른 대화도 탭에', t.length === 2 && t.find(x => x.on).t === '일정 빈틈 찾아줘' && (await msgs()).length === 2 && (await atEnd()) < 4, t);
  await tabTo(t.findIndex(x => !x.on));
  check('다른 탭의 답과 쓰다 만 글도 그대로', (await msgs()).join().includes('ANSWER-ONE') && (await page.$eval(`${CHAT} textarea`, e => e.value)) === '앞 대화에 쓰던 글');
  let dump = await chatDump(page);
  check('기록마다 버전 숫자와 계정(demo), 모임 키', dump.chats === 2 && dump.recs.every(r => r.v === 1 && r.acct === 'demo' && r.group === '세부' && r.id), dump.recs.map(r => [r.v, r.acct, r.group]));
  const ls = await D(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  check('대화 내용은 localStorage · sessionStorage 에 없음', !/ANSWER-ONE|앞 대화에 쓰던 글|빡빡하지/.test(ls));
  await page.$eval(`${CHAT} textarea`, e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); });
  // 키를 대화에 붙여 넣어도 저장에는 끝 4자리만
  mock.script([{ text: 'KEYDONE' }]);
  await u.ask(`KEYTYPED 내 키는 ${KEYS.anthropic} 이야`); await saved(/KEYDONE/);
  dump = await chatDump(page);
  check('질문에 AI 키를 붙여 넣어도 저장된 기록에는 키 전체가 없음', !dump.text.includes(KEYS.anthropic) && dump.text.includes(KEYS.anthropic.slice(-4)));

  /* ═════════ 답 받는 중 ═════════ */
  section('답을 받는 중: 탭을 옮겨도 · 창을 닫아도 계속, 끝나면 알림');
  await u.click(`${CHAT} [data-ai="new"]`); await sleep(150);
  mock.script([{ text: `SLOWHEAD ${'느리게 오는 답이에요. '.repeat(14)}SLOWTAIL`, slow: true }]);
  const slowAsk = async q => { await page.type(`${CHAT} textarea`, q); await u.click(`${CHAT} .ai-send`); await page.waitForSelector(`${CHAT} .ai-msg.live`, { timeout: T }); };
  await slowAsk('천천히 답해 줘');
  await page.waitForFunction(() => document.querySelector('.ov.ai-chat .ai-msg.live').innerText.includes('SLOWHEAD'), { timeout: T });
  await tabTo(1);
  t = await tabs();
  check('다른 탭을 보는 동안 받는 중 표시(돌아가는 표시 + 읽어 주는 글)', t[0].spin && t[0].sr.includes('답을 받는 중') && !t[0].on && !(await msgs()).join().includes('SLOWHEAD'), t);
  await shot(page, '61-chats-answering');
  await until(async () => (await tabs())[0].dot, T, '새 답 표시');
  t = await tabs();
  check('끝나면 그 탭에 새 답 표시(점 + 읽어 주는 글) · 알림은 없음', t[0].dot && t[0].sr.includes('새 답') && !(await toastText()).includes('도착'), t);
  await shot(page, '62-chats-unread', { dark: false });
  await tabTo(0);
  check('그 탭을 열면 답이 다 있고 표시가 사라짐', (await msgs()).join().includes('SLOWTAIL') && !(await tabs())[0].dot);
  mock.script([{ text: `CLOSEHEAD ${'창을 닫아도 오는 답이에요. '.repeat(10)}CLOSETAIL`, slow: true }]);
  await slowAsk('닫아도 답해 줘'); await sleep(300);
  await closeAll();
  await until(async () => (await toastText()).includes('답이 도착했어요'), T, '답이 도착했어요');
  await shot(page, '63-chats-arrived');
  await D(() => [...document.querySelectorAll('#toasts button')].find(b => b.textContent.includes('보기')).click());
  await page.waitForSelector(CHAT, { timeout: T }); await sleep(420);
  check('창을 닫아도 답을 끝까지 받고, ‘보기’를 누르면 그 대화가 열림', (await msgs()).join().includes('CLOSETAIL'));
  // 두 대화가 동시에
  mock.script([{ text: `PARA-A ${'가'.repeat(120)} END-A`, slow: true }, { text: `PARA-B ${'나'.repeat(120)} END-B`, slow: true }]);
  await slowAsk('동시에 하나'); await until(() => posts(0).slice(-1)[0].body.messages.slice(-1)[0].content.includes('동시에 하나'), T, '첫 요청');
  await u.click(`${CHAT} [data-ai="new"]`); await sleep(150);
  await slowAsk('동시에 둘');
  await until(async () => (await tabs()).every(x => !x.spin), 20000, '둘 다 끝남');
  const b2 = (await msgs()).join('\n'); await tabTo(1); const b1 = (await msgs()).join('\n');
  check('두 대화가 동시에 답을 받아도 서로 섞이지 않음', b2.includes('END-B') && !b2.includes('PARA-A') && b1.includes('END-A') && !b1.includes('PARA-B'), { b1, b2 });

  section('답을 받다가 앱이 닫힘: 받은 데까지 + 다시 받기');
  await u.click(`${CHAT} [data-ai="new"]`); await sleep(150);
  mock.script([{ text: `HALFHEAD ${'중간에 끊길 답이에요. '.repeat(40)}HALFTAIL`, slow: true }]);
  await slowAsk('중간에 닫을 질문');
  await until(async () => (await chatDump(page)).recs.some(r => r.msgs.some(m => m.live && /HALFHEAD/.test(m.text))), T, '받는 동안 저장');
  dump = await chatDump(page);
  check('받는 동안에도 드문드문 저장함 (받는 중 표시와 함께)', dump.recs.some(r => r.msgs.some(m => m.live && m.text.includes('HALFHEAD') && !m.text.includes('HALFTAIL'))));
  let nReq = mock.requests.length;
  await reload(); await u.openChat();
  let bot = await u.lastBot();
  check('다시 열면 받은 데까지 + ‘여기서 멈췄어요’ + 다시 받기 · 저절로 다시 부르지 않음', bot.text.includes('HALFHEAD') && !bot.text.includes('HALFTAIL') && bot.note.includes('여기서 멈췄어요') && (await u.count(`${CHAT} [data-ai="retry"]`)) === 1 && posts(nReq).length === 0, bot);
  await shot(page, '64-chats-cut');
  mock.script([{ text: 'HALFAGAIN 다시 받은 답이에요.' }]);
  await u.click(`${CHAT} [data-ai="retry"]`); await until(async () => (await msgs()).join().includes('HALFAGAIN'), T, '다시 받기'); await u.idle();
  check('다시 받기: 같은 질문으로 한 번, 끊긴 답은 바뀜', (await msgs()).filter(m => m.includes('중간에 닫을 질문')).length === 1 && !(await msgs()).join().includes('HALFHEAD'));
  await u.click(`${CHAT} [data-ai="new"]`); await sleep(150);
  await D(() => { const f = window.fetch; window.fetch = (a, o) => (o && o.method === 'POST' ? new Promise(() => {}) : f(a, o)); });
  await slowAsk('한 글자도 못 받은 질문'); await saved(/한 글자도 못 받은 질문/);
  await reload(); await u.openChat();
  bot = await u.lastBot();
  check('한 글자도 못 받고 닫혔어도 질문이 남고 다시 받기가 있음', (await msgs())[0].includes('한 글자도 못 받은 질문') && bot && bot.note.includes('여기서 멈췄어요') && (await u.count(`${CHAT} [data-ai="retry"]`)) === 1, bot);
  await closeAll();

  /* ═════════ 다른 모임 ═════════ */
  section('답을 받는 중에 다른 모임을 엶: 도구를 돌리지 않고 멈춤');
  await openCebu(page); await u.openChat(); await u.newChat();
  nReq = mock.requests.length;
  mock.script([{ text: `AWAYHEAD ${'모임을 살펴볼게요. '.repeat(8)}`, slow: true, calls: [{ name: 'propose_changes', args: { summary: '섞임', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'WRONGGROUP' } }] } }] }, { text: 'SHOULDNOT' }]);
  await slowAsk('준비물 하나 넣어 줘');
  await clearToasts(); await closeAll();
  const other = await D(() => { const g = S.data.여행.find(t => t.여행 !== '세부'); openGroup(g.여행); return g.여행; });
  await until(async () => (await toastText()).includes('답이 멈췄어요'), T, '멈춤 알림');
  check('다른 모임에서는 도구를 돌리지 않음(다음 요청도 제안 카드도 없음)', posts(nReq).length === 1 && !(await chatDump(page)).text.includes('WRONGGROUP'));
  await D(() => document.querySelector('[data-action="ai-open"]').click()); await page.waitForSelector(CHAT, { timeout: T }); await sleep(450);
  check('다른 모임의 대화에는 하나도 섞이지 않음 (탭도 없음)', other !== '세부' && (await tabs()) === null && (await msgs()).length === 0);
  await closeAll(); await clearToasts();
  await D(() => openGroup('세부')); await sleep(300); await u.openChat();
  bot = await u.lastBot();
  check('돌아오면 받은 데까지와 다시 받기', bot.text.includes('AWAYHEAD') && bot.note.includes('모임 화면을 벗어나서') && (await u.count(`${CHAT} [data-ai="retry"]`)) === 1, bot);
  mock.clearScript();
  mock.script([{ text: '하나 제안할게요.', calls: [{ name: 'propose_changes', args: { summary: '우산 챙기기', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'KEEPCARD 우산' } }, { op: 'update', tab: '준비', ref: '{{ref:이심 (eSIM)}}', fields: { 메모: 'KEEPMEMO' } }] } }] }, { text: '카드에서 적용해 주세요.' }]);
  await u.click(`${CHAT} [data-ai="retry"]`); await page.waitForSelector(`${CHAT} .ai-prop`, { timeout: T }); await u.idle();

  /* ═════════ 카드 · 이름표 되살리기 ═════════ */
  section('되살린 제안 카드: 적용 · 바뀐 행 막기 · 이름표');
  await saved(/KEEPCARD/); await sleep(200); await closeAll(); await reload(); await u.openChat();
  const refBefore = (await chatDump(page)).recs.find(r => JSON.stringify(r).includes('KEEPCARD')).msgs.flatMap(m => m.cards || []).flatMap(c => c.changes).find(c => c.op === 'update');
  const passRow = await D(id => rowsOf('준비').find(r => r.id === id), refBefore.id);
  check('이름표가 같은 행을 가리킴', !!passRow && String(passRow.할일).includes('이심'), { refBefore, passRow });
  await D(id => updateRow('준비', id, { 메모: '그사이 바꿈' }), refBefore.id); await sleep(200);
  await u.click(`${CHAT} [data-ai="card-apply"][data-i="all"]`); await sleep(700);
  const card = await u.text(`${CHAT} .ai-prop`);
  check('되살린 카드도 적용됨 · 그사이 바뀐 행은 지금 규칙대로 막힘', await D(id => rowsOf('준비').filter(r => r.할일 === 'KEEPCARD 우산').length === 1 && rowsOf('준비').find(r => r.id === id).메모 === '그사이 바꿈', refBefore.id), card);
  await saved(/"st":"ok"/); await closeAll(); await reload(); await u.openChat();
  check('적용한 상태도 저장됨 (다시 열어도 또 적용할 수 없음)', !(await page.$(`${CHAT} .ai-prop [data-ai="card-apply"]`)), await u.text(`${CHAT} .ai-prop`));
  nReq = mock.requests.length; mock.script([{ text: '확인했어요.' }]); await u.ask('적용했어');
  let lu = posts(nReq)[0].body.messages.slice(-1)[0].content;
  check('되살린 대화의 다음 질문에 적용 결과가 앱 알림으로', lu.includes('<앱_알림>') && lu.includes('KEEPCARD 우산'), lu);
  const label = s => (new RegExp(`\\[(준비\\d+)\\][^\\n]*${s}`).exec(posts(nReq)[0].body.system) || [])[1];
  check('이름표가 새로고침 뒤에도 그대로', label('이심') === refBefore.ref, { now: label('이심'), was: refBefore.ref });
  check('다른 날이 아니면 이어 하기 알림도 날짜 줄도 없음', !lu.includes('이 대화는') && (await u.count(`${CHAT} .ai-sep`)) === 0);

  /* ═════════ 다른 날 · 오래된 앞부분 ═════════ */
  section('다른 날 이어서 · 앞부분을 보내지 않는 긴 대화');
  await closeAll();
  await editRecs(page, `r => { if (!JSON.stringify(r).includes('KEEPCARD')) return null; const back = 2 * 86400000; r.at -= back; r.msgs.forEach(m => { m.at -= back; }); return r; }`);
  await reload(); await u.openChat();
  await page.$$eval(`${CHAT} [role="tab"]`, a => { const b = a.find(x => x.textContent.includes('준비물 하나')); b.click(); }); await sleep(300);
  nReq = mock.requests.length; mock.script([{ text: '이어서 답해요.' }]); await u.ask('이어서 물어볼게');
  lu = posts(nReq)[0].body.messages.slice(-1)[0].content;
  const seps = () => D(() => [...document.querySelectorAll('.ov.ai-chat .ai-sep')].map(s => [s.getAttribute('role'), s.innerText.trim()]));
  let sp = await seps();
  check('다른 날에 이어 물으면 모델에게 알림 · 화면에는 날짜 줄(separator)', lu.includes('이 대화는') && lu.includes('지금 <모임_데이터>를 기준으로') && sp.length === 2 && sp.every(x => x[0] === 'separator') && sp[1][1] === '오늘', { lu, sp });
  await shot(page, '65-chats-days');
  await closeAll();
  await editRecs(page, `r => { if (!JSON.stringify(r).includes('KEEPCARD')) return null; for (let i = 0; i < 22; i++) { r.msgs.push({ role: 'user', at: r.at + i, text: '긴 대화 ' + i, send: '', kind: '', caption: '', notes: '', imgGone: false }, { role: 'assistant', at: r.at + i, text: '긴 답 ' + i, live: false, stop: 'end', err: null, acts: [], steps: [{ text: '긴 답 ' + i, calls: [], results: [] }], cards: [], places: [] }); } return r; }`);
  await reload(); await u.openChat(); sp = await seps();
  check('20번 넘게 주고받으면 그 자리에 ‘이 위의 내용은 AI가 보지 않아요’', sp.filter(x => x[1] === '이 위의 내용은 AI가 보지 않아요' && x[0] === 'separator').length === 1, sp);
  nReq = mock.requests.length; mock.script([{ text: '끝.' }]); await u.ask('마지막 질문');
  const sent = JSON.stringify(posts(nReq)[0].body.messages), order = await D(() => { const s = [...document.querySelectorAll('.ov.ai-chat .ai-sep')].find(x => x.innerText.includes('이 위의')); return s.nextElementSibling.innerText.trim(); });
  check('그 줄의 바로 아래 질문부터 실제로 보냄', posts(nReq)[0].body.messages[0].content.includes(order) && !sent.includes('이어서 물어볼게'), { order, first: posts(nReq)[0].body.messages[0] });
  await D(() => { const s = [...document.querySelectorAll('.ov.ai-chat .ai-sep')].find(x => x.innerText.includes('이 위의')); s.scrollIntoView({ block: 'center' }); }); await sleep(150);
  await shot(page, '65-chats-cutline', { dark: false });
  // 대화마다 보던 자리
  await D(() => { document.querySelector('.ov.ai-chat [data-ai-list]').scrollTop = 333; }); await sleep(150);
  t = await tabs(); const here0 = t.findIndex(x => x.on), any = here0 ? 0 : 1;
  await tabTo(any); await tabTo(here0);
  check('탭을 옮겼다 돌아오면 보던 자리', Math.abs((await D(() => document.querySelector('.ov.ai-chat [data-ai-list]').scrollTop)) - 333) < 3);

  /* ═════════ 추천 · 영수증 시작 ═════════ */
  section('추천 목록 되살리기 · 새 대화에서 시작하는 단추');
  await u.newChat();
  mock.script([{ text: '골랐어요.', calls: [{ name: 'suggest_places', args: { places: [{ 이름: '시라오 전망대', 지역: '세부 시티', 국내: false, 분류: '투어', 왜: '바람 쐬기 좋아요.', 날짜: '2027-01-14' }] } }] }, { text: '첫날에 맞아요.' }]);
  await u.click(`${CHAT} .ai-chip`); await page.waitForSelector(`${CHAT} .ai-pls`, { timeout: T }); await u.idle();
  await saved(/시라오 전망대/); await closeAll(); await reload();
  await D(() => { window.__thumbs = []; window.placeThumbs = async l => { window.__thumbs.push(l.map(p => p.이름)); return new Map(); }; });
  check('열기 전에는 작은 사진을 받지 않음', (await D(() => window.__thumbs.length)) === 0);
  await u.openChat();
  check('되살린 추천 목록: 줄과 더하기가 있고 보이는 대화의 사진만 다시 받음', (await u.count(`${CHAT} .ai-pls li`)) === 1 && (await u.count(`${CHAT} [data-ai="pl-add"]`)) === 1 && (await D(() => JSON.stringify(window.__thumbs))) === '[["시라오 전망대"]]', await D(() => window.__thumbs));
  await closeAll();
  await D(() => AI.suggestPlaces()); await page.waitForSelector(CHAT, { timeout: T }); await sleep(500);
  check('장소 추천받기: 하던 대화가 있으면 새 대화에서', (await msgs()).length === 0 && (await u.count(`${CHAT} .ai-chip`)) === 3 && (await tabs())[0].t === '새 대화');
  await closeAll();
  await D(() => AI.draft()); await page.waitForSelector(CHAT, { timeout: T }); await sleep(500);
  check('AI로 초안 채우기: 새 대화에서 한 줄 설명부터', (await msgs()).length === 0 && !!(await page.$(`${CHAT} .ai-draft`)));
  mock.script([{ text: '초안이에요.' }]); await u.ask('3박4일 다낭 가족여행');
  check('초안의 제목은 한 줄 설명', (await tabs()).find(x => x.on).t === '3박4일 다낭 가족여행');

  /* ═════════ 목록 창 ═════════ */
  section('대화 목록: 이름 바꾸기 · 지우기와 되돌리기 · 모두 지우기');
  for (let i = 0; i < 9; i++) { await u.newChat(); mock.script([{ text: `목록에 보일 마지막 말 ${i}. 둘째 문장이에요.` }]); await u.ask(['숙소 위치 비교', '공항에서 숙소까지', '비 오면 어디로', '아이랑 갈 식당', '환전은 얼마나', '마지막 날 시간표', '준비물 점검', '정산 쉽게 설명해 줘', '투어 예약 순서'][i]); }
  const nAll = (await chatDump(page)).chats;
  t = await tabs();
  check(`대화가 많아도 탭은 12개까지 (저장된 대화 ${nAll}개는 그대로)`, nAll > 12 && t.length >= 12, { tabs: t.length, nAll });
  await closeAll(); await u.openChat(); t = await tabs();
  check('다시 열면 최근 것부터 12개', t.length === 12 && t[0].t === '투어 예약 순서' && t[0].on, t.map(x => x.t));
  const geo = await D(() => { const tr = document.querySelector('.ov.ai-chat .ai-tabs-s'), R = tr.getBoundingClientRect(), on = tr.querySelector('[aria-selected="true"]').getBoundingClientRect(); return { r: tr.classList.contains('r'), l: tr.classList.contains('l'), over: tr.scrollWidth - tr.clientWidth, wide: Math.max(...[...tr.children].map(b => b.getBoundingClientRect().width)), w: innerWidth, vis: on.left >= R.left - 1 && on.right <= R.right + 1, doc: document.documentElement.scrollWidth - innerWidth, list: tr.getAttribute('role') }; });
  check('넘치는 쪽 끝이 흐려짐 · 탭 하나는 화면의 절반을 넘지 않음 · 고른 탭이 보임 · 가로 넘침 없음', geo.r && !geo.l && geo.over > 0 && geo.wide <= geo.w / 2 && geo.vis && geo.doc <= 0 && geo.list === 'tablist', geo);
  for (const w of [360, 390, 430]) { await page.setViewport({ ...VIEW, width: w }); await sleep(300); await shot(page, `66-chats-many-${w}`, { dark: w === 390 }); }
  await page.setViewport(VIEW); await sleep(200);
  await page.focus(`${CHAT} [role="tab"][aria-selected="true"]`);
  await page.keyboard.press('ArrowRight'); await sleep(300);
  let kb = await D(() => ({ i: [...document.querySelectorAll('.ov.ai-chat [role="tab"]')].findIndex(b => b.getAttribute('aria-selected') === 'true'), f: document.activeElement.getAttribute('role'), sel: document.activeElement.getAttribute('aria-selected'), ti: [...document.querySelectorAll('.ov.ai-chat [role="tab"]')].filter(b => b.tabIndex === 0).length }));
  check('화살표 키로 탭 옮기기 (초점이 고른 탭을 따라가고 Tab 순서에는 하나만)', kb.i === 1 && kb.f === 'tab' && kb.sel === 'true' && kb.ti === 1, kb);
  await page.keyboard.press('End');
  await page.evaluate(() => new Promise(done => { const tr = document.querySelector('.ov.ai-chat .ai-tabs-s'), t0 = Date.now(); let x = -1, same = 0; const it = setInterval(() => { same = tr.scrollLeft === x ? same + 1 : 0; x = tr.scrollLeft; if ((same >= 4 && x > 0) || Date.now() - t0 > 3000) { clearInterval(it); done(); } }, 50); })); // 부드러운 넘기기가 멈출 때까지 (고정 500ms 는 가끔 모자람)
  kb = await D(() => { const tr = document.querySelector('.ov.ai-chat .ai-tabs-s'), R = tr.getBoundingClientRect(), on = tr.querySelector('[aria-selected="true"]').getBoundingClientRect(); return { last: tr.lastElementChild.getAttribute('aria-selected'), vis: on.right <= R.right + 1, l: tr.classList.contains('l') }; });
  check('End 로 맨 끝 탭: 그 탭이 보이게 넘어감', kb.last === 'true' && kb.vis && kb.l, kb);
  await u.click(`${CHAT} [data-ai="list"]`); await page.waitForSelector('.ov.ai-clov.open', { timeout: T }); await sleep(420);
  const rows = () => D(() => [...document.querySelectorAll('.ov.ai-clov .ai-cl li')].map(l => ({ t: l.querySelector('b').textContent, d: l.querySelector('.d').textContent, time: l.querySelector('time').textContent, on: l.classList.contains('on') })));
  let rw = await rows();
  check('목록: 저장된 대화 전부(최근 것부터) · 제목, 마지막 말, 시각', rw.length === nAll && rw[0].t === '투어 예약 순서' && rw[0].d.startsWith('목록에 보일 마지막 말 8') && rw.every(x => x.time) && !(await small('.ov.ai-clov')).length, { rw: rw.slice(0, 3), small: await small('.ov.ai-clov') });
  const hl = await u.help('.ov.ai-clov');
  check('목록의 ? 도움말: 이 기기에만 · 로그아웃하면 지워짐 · 함께하는 사람에게 보이지 않음', hl.includes('이 기기에만') && hl.includes('로그아웃') && hl.includes('보이지 않아요'), hl);
  for (const w of [360, 390]) { await page.setViewport({ ...VIEW, width: w }); await sleep(300); await shot(page, `67-chats-list-${w}`, { dark: w === 390 }); }
  await page.setViewport(VIEW);
  // 12개 밖의 오래된 대화를 고르면 탭에도
  await D(() => [...document.querySelectorAll('.ov.ai-clov [data-cl="open"]')].pop().click()); await sleep(450);
  t = await tabs();
  check('목록에서 오래된 대화를 고르면 그 대화로 가고 탭에도 보임', t.length === 13 && t[12].on && t[12].t === '일정 빈틈 찾아줘' && (await msgs()).length === 2, t.map(x => x.t));
  // 이름 바꾸기
  const menu = async (name, act) => {
    if (!(await page.$('.ov.ai-clov.open'))) { await u.click(`${CHAT} [data-ai="list"]`); await page.waitForSelector('.ov.ai-clov.open', { timeout: T }); await sleep(420); }
    await D(n => [...document.querySelectorAll('.ov.ai-clov .ai-cl li')].find(l => l.querySelector('b').textContent === n).querySelector('[data-cl="menu"]').click(), name);
    await page.waitForSelector('.ov.ai-clmenu.open', { timeout: T }); await sleep(420);
    if (act === 'rename') await shot(page, '68-chats-menu', { dark: false });
    await u.click(`.ov.ai-clmenu [data-g="${act}"]`);
    if (act === 'rename') { await page.waitForFunction(() => overlays.length === 3 && document.querySelector('.ov.open input[name="v"]'), { timeout: T }); } else await page.waitForFunction(() => !document.querySelector('.ov.ai-clmenu'), { timeout: T });
    await sleep(420);
  };
  await menu('투어 예약 순서', 'rename');
  await shot(page, '69-chats-rename');
  const inSel = await D(() => { const i = document.querySelector('.ov.open input[name="v"]'); i.id = 'test-name'; i.value = ''; return { max: i.maxLength, fs: parseFloat(getComputedStyle(i).fontSize) }; });
  await page.type('#test-name', '가'.repeat(45)); await page.keyboard.press('Enter'); await sleep(700);
  rw = await rows();
  check('이름 바꾸기: 40자까지 · 목록에 바로', inSel.fs >= 16 && rw[0].t === '가'.repeat(40), { inSel, r: rw[0] });
  await menu('준비물 점검', 'del');
  check('지우기: 확인 창 없이 목록에서 사라지고 알림에 되돌리기', !(await rows()).some(x => x.t === '준비물 점검') && (await toastText()).includes('대화를 지웠어요') && (await toastText()).includes('되돌리기'));
  await until(async () => (await chatDump(page)).chats === nAll - 1, T, 'DB 에서도 지움');
  await D(() => [...document.querySelectorAll('#toasts button')].find(b => b.textContent.includes('되돌리기')).click()); await sleep(400);
  check('되돌리면 같은 자리로 돌아오고 DB 에도 다시', (await rows()).some(x => x.t === '준비물 점검') && (await chatDump(page)).chats === nAll);
  await menu('일정 빈틈 찾아줘', 'del');
  await closeAll(); await u.openChat(); t = await tabs();
  check('보던 대화를 지우면 다른 대화가 보임 · 이름은 새로고침 뒤에도', !t.some(x => x.t === '일정 빈틈 찾아줘') && t.some(x => x.t === '가'.repeat(40)) && (await msgs()).length > 0, t.map(x => x.t));

  /* ═════════ 망가진 기록 ═════════ */
  section('망가진 기록 · 저장할 수 없는 브라우저 · 두 창');
  await closeAll();
  await editRecs(page, `r => r.title === '환전은 얼마나' ? { ...r, msgs: [{ role: 'user', text: { x: 1 } }] } : r.title === '아이랑 갈 식당' ? { ...r, v: 99 } : null`);
  await reload(); await u.openChat(); t = await tabs();
  check('망가진 기록 · 모르는 버전은 그 대화만 건너뜀 (지우지도 않음)', t.length > 5 && !t.some(x => ['환전은 얼마나', '아이랑 갈 식당'].includes(x.t)) && (await chatDump(page)).chats === nAll - 1, t.map(x => x.t));

  // 두 창: 같은 제안을 두 창에서 → 한 번만, 다른 창에서 이어 쓴 말을 받아들임
  await u.newChat();
  mock.script([{ text: '제안할게요.', calls: [{ name: 'propose_changes', args: { summary: '두 창', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'TWOWIN 모자' } }] } }] }, { text: '카드에서 적용해 주세요.' }]);
  await u.ask('두 창에서 볼 대화'); await saved(/TWOWIN/); await sleep(300);
  const p2 = await newPage(ctx), u2 = ui(p2);
  await p2.goto(URL0, { waitUntil: 'load' }); await ready(p2); await openCebu(p2); await u2.openChat();
  check('다른 창에서도 같은 대화가 보임', (await msgs(p2)).join().includes('두 창에서 볼 대화'));
  const apply = p => p.evaluate(() => { const b = [...document.querySelectorAll('.ov.ai-chat .ai-prop [data-ai="card-apply"]')].pop(); if (b) b.click(); return !!b; });
  await Promise.all([apply(page), apply(p2)]); await sleep(2600);
  const cnt = p => p.evaluate(() => rowsOf('준비').filter(r => r.할일 === 'TWOWIN 모자').length);
  const c1 = await cnt(page), c2 = await cnt(p2);
  check('같은 제안을 두 창에서 동시에 눌러도 한 번만 적용', c1 + c2 === 1, { c1, c2 });
  check('그 뒤에도 두 창이 같은 대화 하나를 보고 있음 (갈라지지 않음)', (await chatDump(page)).recs.filter(r => JSON.stringify(r).includes('TWOWIN')).length === 1 && !(await u2.text(`${CHAT} .ai-prop`)).includes('다른 창에서 이미'), await u2.text(`${CHAT} .ai-prop`));
  await page.bringToFront();
  mock.script([{ text: '창 하나의 답 WIN1.' }]); await u.ask('창 하나의 질문'); await saved(/WIN1/); await sleep(300);
  await p2.bringToFront();
  mock.script([{ text: '창 둘의 답 WIN2.' }]); await u2.ask('창 둘의 질문'); await sleep(500);
  const m2 = (await msgs(p2)).join('\n');
  check('보내기 직전에 다른 창에서 이어 쓴 말을 받아들임', m2.includes('WIN1') && m2.includes('WIN2') && m2.indexOf('WIN1') < m2.indexOf('WIN2'), m2);
  await page.bringToFront(); await sleep(300);
  mock.script([{ text: `BOTH-A ${'다'.repeat(90)}`, slow: true }, { text: `BOTH-B ${'라'.repeat(90)}`, slow: true }]);
  await page.evaluate(() => new Promise(r => setTimeout(r, 200)));
  const put = (p, s) => p.evaluate(s => { const ta = document.querySelector('.ov.ai-chat textarea'); ta.value = s; ta.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.ov.ai-chat [data-ai-form]').requestSubmit(); }, s);
  await Promise.all([put(page, '동시 질문 하나'), put(p2, '동시 질문 둘')]);
  await until(async () => { const r = (await chatDump(page)).recs.map(x => x.msgs[x.msgs.length - 1]); return ['BOTH-A', 'BOTH-B'].every(k => r.some(m => !m.live && String(m.text).startsWith(k))); }, 20000, '두 창의 답');
  dump = await chatDump(page);
  const both = dump.recs.filter(r => /동시 질문/.test(JSON.stringify(r)));
  check('두 창에서 동시에 물으면 말이 하나도 사라지지 않고 두 대화로 남음', both.length === 2 && both.some(r => JSON.stringify(r).includes('동시 질문 하나')) && both.some(r => JSON.stringify(r).includes('동시 질문 둘')), both.map(r => r.msgs.map(m => m.text.slice(0, 12))));
  // 다른 창에서 모두 지움(로그아웃) → 받던 답이 되살리지 않음
  mock.script([{ text: `ZOMBIE ${'마'.repeat(120)}`, slow: true }]);
  await put(p2, '지워질 질문'); await sleep(500);
  await D(() => AI.wipeChats()); await sleep(2800);
  dump = await chatDump(page);
  check('모두 지운 뒤(로그아웃) 받던 답이 끝나도 대화가 다시 저장되지 않음 — 다른 창의 것도', dump.chats === 0 && dump.spill.length === 0 && dump.claims.length === 0, dump);
  await p2.close(); await closeAll();
  await reload(); await u.openChat();
  check('지운 뒤에는 처음 화면 (탭 없음)', (await tabs()) === null && (await msgs()).length === 0);

  // 모두 지우기
  mock.script([{ text: '가' }, { text: '나' }]); await u.ask('하나'); await u.newChat(); await u.ask('둘'); await sleep(200);
  await u.click(`${CHAT} [data-ai="list"]`); await page.waitForSelector('.ov.ai-clov.open', { timeout: T }); await sleep(420);
  await u.click('.ov.ai-clov [data-cl="all"]'); await page.waitForSelector('.ov.open [data-ok]', { visible: true, timeout: T }); await sleep(420);
  await shot(page, '70-chats-clear', { dark: false });
  await u.click('.ov.open [data-ok]'); await sleep(1100);
  check('모두 지우기는 물어보고 지움 → 첫 화면', (await chatDump(page)).chats === 0 && (await tabs()) === null && (await D(() => overlays.length)) === 1);

  // 모임을 지우면 그 모임 것만 (데모)
  mock.script([{ text: 'CEBUKEEP' }]); await u.ask('세부 이야기'); await saved(/CEBUKEEP/); await closeAll();
  await D(k => openGroup(k), other); await sleep(300); await u.openChat();
  mock.script([{ text: 'OTHERGONE' }]); await u.ask('다른 모임 이야기'); await saved(/OTHERGONE/); await closeAll();
  await D(k => AI.dropGroup(k), other);
  dump = await chatDump(page);
  check('모임을 나가면 그 모임의 대화만 지움', dump.chats === 1 && dump.text.includes('CEBUKEEP') && !dump.text.includes('OTHERGONE'), dump.recs.map(r => r.group));
  await D(() => AI.keepGroups(['세부'])); const kept1 = (await chatDump(page)).chats; await D(() => AI.keepGroups([])); await sleep(100);
  check('서버 목록에 없는 모임의 대화만 정리', kept1 === 1 && (await chatDump(page)).chats === 0);

  /* ═════════ 키보드 · 데스크톱 · 여행지 추천 ═════════ */
  section('키보드가 올라온 화면 · 데스크톱 · 여행지 추천 · 메모리로만');
  await D(() => openGroup('세부')); await sleep(300); await u.openChat();
  for (const q of ['비 오면 갈 곳', '아주 긴 제목이 될 질문인데 숙소에서 가까운 식당과 카페를 함께 찾아 줘', '셋째 날 시간표']) { await u.newChat(); await u.ask(q); }
  await page.setViewport({ ...VIEW, height: 480 }); await page.focus(`${CHAT} textarea`); await sleep(350);
  const kbd = await D(() => { const f = document.querySelector('.ov.ai-chat [data-ai-form]').getBoundingClientRect(), l = document.querySelector('.ov.ai-chat [data-ai-list]').getBoundingClientRect(); return { b: Math.round(f.bottom), h: innerHeight, list: Math.round(l.height) }; });
  check('키보드가 올라온 높이(480px)에서도 입력칸이 보이고 읽을 자리가 있음', kbd.b <= kbd.h && kbd.list > 150, kbd);
  await shot(page, '71-chats-keyboard');
  await page.setViewport(VIEW); await closeAll();
  await D(() => AI.suggestTrip()); await page.waitForSelector(CHAT, { timeout: T }); await sleep(450);
  check('여행지 추천의 대화는 모임 대화와 따로 (탭 없음)', (await tabs()) === null && (await msgs()).length === 0);
  mock.script([{ text: 'HUBANSWER' }]); await u.ask('4월에 2박 3일'); await saved(/HUBANSWER/); await closeAll();
  await reload(); await D(() => AI.suggestTrip()); await page.waitForSelector(CHAT, { timeout: T }); await sleep(450);
  check('여행지 추천 대화도 새로고침 뒤에 이어짐', (await msgs()).join().includes('HUBANSWER') && (await tabs()).length === 1);
  await D(() => AI.keepGroups(['세부'])); await sleep(100);
  check('모임 목록 정리는 여행지 추천 대화를 건드리지 않음', (await chatDump(page)).text.includes('HUBANSWER'));
  await closeAll();
  const desk = await newPage(ctx, { width: 1280, height: 800, deviceScaleFactor: 1 }), ud = ui(desk);
  await desk.goto(URL0, { waitUntil: 'load' }); await ready(desk); await openCebu(desk); await ud.openChat();
  const dk = await desk.evaluate(() => { const s = document.querySelector('.ov.ai-chat .sheet'); return { over: s.scrollWidth - s.clientWidth, w: s.getBoundingClientRect().width, tabs: document.querySelectorAll('.ov.ai-chat [role="tab"]').length }; });
  check('데스크톱: 탭 줄이 창 안에 들어감', dk.over <= 0 && dk.tabs >= 3, dk);
  await shot(desk, '72-chats-desktop');
  await desk.close();

  const ctxM = await browser.createBrowserContext(), pm = await newPage(ctxM), um = ui(pm);
  await pm.evaluateOnNewDocument(() => { Object.defineProperty(window, 'indexedDB', { get: () => null, configurable: true }); });
  await pm.goto(URL0, { waitUntil: 'load' });
  await pm.evaluate(c => localStorage.setItem('uritrip:v1:ai', JSON.stringify(c)), CFG);
  await pm.goto(URL0, { waitUntil: 'load' }); await ready(pm); await openCebu(pm); await um.openChat();
  mock.script([{ text: 'MEMONLY' }, { text: 'MEM2' }]); await um.ask('메모리로만'); await um.newChat(); await um.ask('둘째');
  check('IndexedDB 가 없는 브라우저: 메모리로 대화 여러 개 · 오류 알림 없음', (await tabs(pm)).length === 2 && !(await pm.evaluate(() => document.querySelector('#toasts').innerText)).includes('저장'));
  mock.script([{ text: '제안', calls: [{ name: 'propose_changes', args: { summary: 's', changes: [{ op: 'create', tab: '준비', fields: { 할일: 'MEMCARD' } }] } }] }, { text: '네.' }]);
  await um.ask('하나 넣어 줘'); await pm.click(`${CHAT} [data-ai="card-apply"]`); await sleep(700);
  check('그 브라우저에서도 제안을 적용할 수 있음', await pm.evaluate(() => rowsOf('준비').filter(r => r.할일 === 'MEMCARD').length === 1));
  await ctxM.close();
  // 저장 실패(공간 부족)는 한 번만 알림
  await D(() => openGroup('세부')); await sleep(300); await u.openChat(); await clearToasts();
  await D(() => { const p = IDBObjectStore.prototype.put; window.__put = p; IDBObjectStore.prototype.put = function (...a) { const r = p.apply(this, a); if (this.name === 'chats') { const t = this.transaction; queueMicrotask(() => t.abort()); } return r; }; });
  mock.script([{ text: 'Q1' }, { text: 'Q2' }]); await u.ask('공간 하나'); const w1 = await toastText(); await clearToasts(); await u.ask('공간 둘'); const w2 = await toastText();
  check('저장하지 못하면 한 번만 알리고 대화는 계속', w1.includes('저장하지 못했어요') && !w2.includes('저장하지') && (await msgs()).join().includes('Q2'), { w1, w2 });
  await D(() => { IDBObjectStore.prototype.put = window.__put; });

  dump = await chatDump(page);
  check('마지막 DB 확인: 사진 바이트 · 원본 블록 · 사진 주소 · 키가 없음', !DB_BANNED.test(dump.text) && !Object.values(KEYS).some(k => dump.text.includes(k)), (DB_BANNED.exec(dump.text) || [])[0]);
  mock.clearScript(); mock.setMode('ok');
  await ctx.close();
}
