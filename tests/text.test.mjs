// 글을 다루는 순수 함수와 스크립트 문법 테스트 (에뮬레이터 없이 돎): 뒤돌아보기 정규식 금지 · 문장 나누기 · 주소인지 이름인지 · 주소에서 지역만 · 색인 파일 · 다른 모임의 줄과 사진(모임 인자) · 모아 보기(하루의 덩어리, 아는 날짜 줄, 다시 읽을 때, 글의 안전선과 이어 붙이기)
// 실행: node --test tests/text.test.mjs  (규칙 테스트와 같이: npm --prefix tests test)
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html'), ai = read('ai.js');
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a > 0 && b > a, `${from} 구간이 있어야 해요`); return src.slice(a, b); };
const clip = (s, n) => String(s).slice(0, n);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

describe('스크립트 문법', () => {
  // Safari 16.4(iOS 16.4) 아래는 뒤돌아보기를 몰라서, 하나만 있어도 그 파일의 스크립트 전체가 돌지 않음. new RegExp 로 만들어도 그 줄에서 멈춤
  const files = ['index.html', 'ai.js', 'alerts.js', 'alert-art.js', 'chat.js', 'daily.js', 'sharing.js', 'sw.js', ...readdirSync(new URL('../mapsite/', import.meta.url)).filter(f => /\.(js|html)$/.test(f)).map(f => `mapsite/${f}`)];
  for (const f of files) test(`${f}: 뒤돌아보기 정규식이 없음`, () => {
    const bad = read(f).split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => l.includes('(?<=') || l.includes('(?<!')).map(([n, l]) => `${f}:${n} ${l.trim().slice(0, 120)}`);
    assert.deepEqual(bad, []);
  });
  test('지도 사이트의 스크립트도 봄', () => assert.ok(files.includes('mapsite/kakao.js')));
});

/* 에뮬레이터는 색인이 없어도 질의를 받아 줘서(https://firebase.google.com/docs/emulator-suite/connect_firestore) 색인이 빠진 것은 운영에서만 드러남 → 파일을 여기서 봄 */
describe('색인 파일 (firestore.indexes.json)', () => {
  const file = JSON.parse(read('firestore.indexes.json')), bare = s => String(s).replace(/`/g, '');
  test('모아 보기 [피드]의 색인이 정확히 하나: rows · COLLECTION · tab 오름 · 작성시각 내림', () => {
    const fields = JSON.stringify([['tab', 'ASCENDING'], ['작성시각', 'DESCENDING']]);
    const hit = file.indexes.filter(x => x.collectionGroup === 'rows' && x.queryScope === 'COLLECTION' && JSON.stringify(x.fields.map(f => [bare(f.fieldPath), f.order])) === fields);
    assert.equal(hit.length, 1);
    assert.deepEqual(file.indexes.filter(x => x.queryScope !== 'COLLECTION'), []); // 모임을 가로지르는 색인은 두지 않음
  });
  test('AI 서버 기록을 지우는 TTL 다섯과 대화의 TTL 셋이 그대로', () => {
    // 이 줄이 빠진 채 배포하면 운영의 TTL 설정을 지울지 묻고, 지우면 기록이 6개월 뒤에도 남음
    assert.deepEqual(file.fieldOverrides.filter(x => x.ttl === true && x.fieldPath === 'expireAt').map(x => x.collectionGroup).sort(), ['aiGroups', 'aiLedger', 'aiTurns', 'aiUsage', 'aiUsers', 'chat', 'chatPics', 'reports']);
  });
  test('탈퇴한 사람의 대화를 찾는 색인: chat · chatPics 의 uid 가 방을 가로질러(COLLECTION_GROUP)', () => {
    // 칸 하나의 색인도 방을 가로지르는 것은 저절로 생기지 않음(https://firebase.google.com/docs/firestore/query-data/index-overview). 화면의 at 질의는 자동 색인이라 여기서 끄면 안 됨
    for (const c of ['chat', 'chatPics']) {
      const f = file.fieldOverrides.filter(x => x.collectionGroup === c);
      assert.ok(f.some(x => x.fieldPath === 'uid' && x.indexes.some(i => i.queryScope === 'COLLECTION_GROUP' && i.order === 'ASCENDING')), c);
      assert.ok(!f.some(x => ['at', '*'].includes(x.fieldPath)), c);
    }
  });
  test('정렬하는 질의는 여기 적은 것뿐', () => {
    // 새 정렬을 더하면 여기서 멈춤: 그 질의에 합성 색인이 필요한지 보고(다른 칸의 where 와 같이 쓰면 필요) 파일과 이 목록에 같이 적음
    const sorts = src => [...src.matchAll(/orderBy\(([^()]*)\)/g)].map(m => m[1].trim());
    assert.equal((html + ai).split('orderBy').length - 1, sorts(html).length + sorts(ai).length, '모양이 다른 orderBy');
    assert.deepEqual(sorts(html).sort(), ["'at'", "'at', 'desc'", "'born', 'desc'", "'last'", "'last', 'desc'", "'날짜'", "'작성시각', 'desc'"]); // 'at' = 그룹의 넣기 신청 목록(loadCirclePuts) · 'at' 내림 = 그룹 전체 글의 표지(markQuery): 칸 하나라 자동 색인 · 'born' = 새 모집 점(refreshNews): 칸 하나라 자동 색인 · 'last' = 그룹의 다른 모임(loadCards, 다가오는 것은 오름 · 지난 것은 내림): 칸 하나라 자동 색인 · '날짜' = 모아 보기 [일정](mixPlanQuery): 칸 하나라 자동 색인 · '작성시각' = 모아 보기 [피드](mixFeedQuery): 합성 색인 tab · 작성시각
    assert.deepEqual(sorts(ai), []);
  });
  test('모아 보기 [일정]의 질의는 날짜 하나로만 찾고 정렬함: 합성 색인이 필요 없음', () => {
    const q = cut(html, 'function mixPlanQuery(', '\n}\n');
    assert.deepEqual([...q.matchAll(/F\.(where|orderBy)\('([^']*)'/g)].map(m => [m[1], m[2]]), [['where', '날짜'], ['orderBy', '날짜']]);
    assert.equal(q.split('where').length + q.split('orderBy').length, 4); // 모양이 다른 것이 섞여 있지 않음
    assert.ok(!q.includes('collectionGroup') && q.includes('F.limit('));
  });
  test('그룹의 다른 모임의 질의는 last 하나로만 찾고 정렬함: 합성 색인이 필요 없음', () => {
    const q = cut(html, 'async function loadCards(', '\n}\n');
    assert.deepEqual([...q.matchAll(/F\.(where|orderBy)\('([^']*)'/g)].map(m => [m[1], m[2]]), [['where', 'last'], ['orderBy', 'last'], ['orderBy', 'last']]);
    assert.equal(q.split('where').length + q.split('orderBy').length, 5); // 모양이 다른 것이 섞여 있지 않음
    assert.ok(!q.includes('collectionGroup') && q.includes('F.limit('));
  });
  test('새 모집 점의 질의는 born 하나로만 정렬함: 합성 색인이 필요 없음', () => {
    const q = cut(html, 'function refreshNews(', '\n}\n');
    assert.deepEqual([...q.matchAll(/F\.(where|orderBy)\('([^']*)'/g)].map(m => [m[1], m[2]]), [['orderBy', 'born']]); // open 을 where 로 더하면 합성 색인이 필요
    assert.equal(q.split('where').length + q.split('orderBy').length, 3);
    assert.ok(!q.includes('collectionGroup') && q.includes('F.limit(5)') && q.includes('markQuery(c.id, null, 5)')); // 새 글 점은 표지 질의 그대로 다섯 장
  });
  test('그룹 전체 글의 표지 질의는 at 하나로만 정렬함: 합성 색인이 필요 없음', () => {
    const q = cut(html, 'function markQuery(', '\n}\n');
    assert.deepEqual([...q.matchAll(/F\.(where|orderBy)\('([^']*)', '([^']*)'/g)].map(m => [m[1], m[2], m[3]]), [['orderBy', 'at', 'desc']]);
    assert.equal(q.split('where').length + q.split('orderBy').length, 3);
    assert.ok(!q.includes('collectionGroup') && q.includes("CIRCLES, cid, 'posts'") && q.includes('F.limit(n)') && q.includes('n = MARK_PAGE)') && html.includes('const MARK_PAGE = 20,'));
  });
  test('모아 보기 [피드]의 질의는 색인 파일의 하나와 칸 · 방향 · 범위가 같음', () => {
    const q = cut(html, 'function mixFeedQuery(', '\n}\n'), ix = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8')).indexes.filter(x => x.collectionGroup === 'rows');
    const where = [...q.matchAll(/F\.where\('([^']*)', '([^']*)', '([^']*)'\)/g)].map(m => m.slice(1)), sort = [...q.matchAll(/F\.orderBy\('([^']*)', '([^']*)'\)/g)].map(m => m.slice(1));
    assert.deepEqual(where, [['tab', '==', '피드']]); assert.deepEqual(sort, [['작성시각', 'desc']]);
    assert.equal(q.split('where').length + q.split('orderBy').length, 4);
    assert.deepEqual(ix.map(x => [x.queryScope, ...x.fields.map(f => [f.fieldPath.replace(/`/g, ''), f.order])]), [['COLLECTION', ['tab', 'ASCENDING'], ['작성시각', 'DESCENDING']]]);
    assert.ok(!q.includes('collectionGroup') && q.includes('F.limit('));
  });
});

/* 모임 안의 일정 화면과 그룹의 모아 보기가 같은 줄 함수를 씀: act 를 안 넘기면 지금 화면 그대로, 넘기면 누르는 곳 · 이름 · 첨부 수만 다름 */
describe('일정 줄 · 예약 줄 · 사진의 모임 인자', () => {
  const line = name => cut(html, `const ${name} = `, '\n') + '\n', fn = name => `${cut(html, `function ${name}(`, '\n}\n')}\n}\n`;
  const { tlItem, bookItem, bookLines } = new Function('rowsOf', 'staysShown', 'curTrip', 'geoOf', 'geoNote', 'attBadge', 'textNoLinks', `${['LABEL', 'PLAN_CATS', 'CAT_ICON', 'WD', 'BK_ICON', 'esc', 'icon', 'modeName', 'modeOf', 'bkIcon', 'sameName', 'seriesOf', 'isHeld'].map(line).join('')}${cut(html, 'const MODE_FREE = ', 'const MODE_KR = ')}${cut(html, 'function pd(', '\n')}\n${cut(html, 'function mdShort(', '\n')}\n${cut(html, 'const BK_LINE_TABS = ', 'function viewPlan(')}\nreturn { tlItem, bookItem, bookLines };`)(
    tab => HERE[tab], g => g.on, () => ({ on: true }), r => r.위치 || null, () => '', r => (r.첨부 ? '<i class="att-n">1</i>' : ''), s => String(s || '').replace(/https?:\S+/g, ''));
  const HERE = { 항공: [{ id: 'here-air', 날짜: '2027-01-14', 출발시각: '08:00' }], 투어: [] };
  const ACT = { attr: 'data-action="mix-plan" data-trip="G2" data-date="2027-01-14" data-id="x"', key: 'mx-G2-x"', label: '제주 <여행>, 1월 14일 (목)' };
  const aria = h => (/aria-label="([^"]*)"/.exec(h) || [])[1]; // 줄 버튼의 것 (맨 앞)
  test('보류에만 분류 그림을 붙이고, 제목이 달라도 실제 분류는 그대로 표시한다', () => {
    const row = { id: 'h', 제목: '바다', 분류: '자유', 보류: '예' };
    const beach = tlItem(row), shop = tlItem({ ...row, 제목: '마켓' });
    assert.match(beach, /class="plan-stamp"/);
    assert.notEqual(beach.match(/style="([^"]+)"/)[1], shop.match(/style="([^"]+)"/)[1]);
    assert.ok([beach, shop].every(x => x.includes('자유</span>')));
    assert.ok(!tlItem({ ...row, 보류: '' }).includes('plan-stamp'));
  });
  test('act 가 없으면 그 행의 폼을 여는 줄', () => {
    const h = tlItem({ id: 'p"1', 제목: '성산일출봉', 장소: '주차장', 시간: '09:00', 첨부: 1 });
    assert.ok(h.startsWith('<button class="tl" data-action="edit" data-sheet="일정" data-id="p&quot;1">'), h);
    assert.ok(h.includes('att-n') && !h.includes('data-key'));
    const b = bookItem({ tab: '투어', r: { id: 't1', 투어명: '호핑', 첨부: 1 }, time: '' });
    assert.ok(b.includes('data-key="tb-t1"') && b.includes(' data-action="edit" data-sheet="투어" data-id="t1" aria-label="투어 호핑, 투어 예약 열기">') && b.includes('att-n'), b);
  });
  test('act 가 있으면 그 줄이 든 모임으로: 폼을 열지 않고, 이름에 모임과 날짜가 들어가고, 첨부 수가 없음', () => {
    const r = { id: 'x', 제목: '성산일출봉', 장소: '주차장', 시간: '09:00', 첨부: 1 };
    const h = tlItem(r, false, false, ACT);
    assert.ok(h.startsWith(`<button class="tl" ${ACT.attr} data-key="mx-G2-x&quot;" aria-label="`), h);
    assert.equal(aria(h), '제주 &lt;여행&gt;, 1월 14일 (목), 09:00 성산일출봉, 주차장');
    assert.ok(!h.includes('data-action="edit"') && !h.includes('att-n'));
    assert.equal(aria(tlItem({ id: 'x', 제목: '공항', 장소: '공 항' }, false, false, ACT)), '제주 &lt;여행&gt;, 1월 14일 (목), 공항'); // 시간 없음 · 제목과 같은 장소
    // 누르는 곳과 이름을 빼면 겉모습은 같음
    const body = s => s.replace(/^<button[^>]*>/, '').replace(/<i class="att-n">1<\/i>/, '');
    assert.equal(body(h), body(tlItem(r)));
    const x = { tab: '항공', r: { id: 'x', 수단: '비행기', 구간: '가는 편', 편명: 'KE 777', 날짜: '2027-01-14', 출발지: '김포', 도착지: '제주', 첨부: 1 }, time: '08:00' };
    const b = bookItem(x, ACT), inner = s => s.slice(s.indexOf('<span class="time')).replace(/<i class="att-n">1<\/i>/, '');
    assert.equal(aria(b), '제주 &lt;여행&gt;, 1월 14일 (목), 08:00 가는 편 KE 777');
    assert.ok(b.includes(` ${ACT.attr} aria-label=`) && b.includes('data-key="mx-G2-x&quot;"') && !b.includes('data-action="edit"') && !b.includes('att-n'), b);
    assert.equal(inner(b), inner(bookItem(x)));
    assert.ok(bookItem({ ...x, r: { ...x.r, 도착날짜: '2027-01-15' }, arr: true }, ACT).includes('data-key="mx-G2-x&quot;-arr"')); // 도착 줄
  });
  test('bookLines: of 를 넘기면 그 모임의 행, 안 넘기면 지금 연 모임의 행', () => {
    const there = { 항공: [{ id: 'far', 날짜: '2027-01-13', 도착날짜: '2027-01-14', 도착시각: '06:00' }], 투어: [{ id: 'tour', 날짜: '2027-01-14' }] };
    assert.deepEqual(bookLines('2027-01-14').map(x => x.r.id), ['here-air']);
    assert.deepEqual(bookLines('2027-01-14', { on: true }, t => there[t]).map(x => [x.r.id, x.time, !!x.arr]), [['far', '06:00', true], ['tour', '', false]]);
    assert.deepEqual(bookLines('2027-01-14', { on: false }, t => there[t]), []);
  });
  test('ensurePhoto: 넘긴 모임에서 찾고, 안 넘기면 지금 연 모임에서', async () => {
    const seen = [], has = { 'B/pb': 1, 'A/pa': 1 }, GONE = new Set(), URLS = new Map();
    const { ensurePhoto, checkCars, near } = new Function('S', 'seen', 'has', 'PHOTO_GONE', 'PHOTO_URL', '$$', `
      let pendingCars = []; const PHOTO_WAIT = new Map(), MODE = 'live', navigator = { onLine: true }, window = { innerHeight: 800 }, photoSlot = f => f(), photoRef = (g, id) => g + '/' + id;
      const PhotoDB = { get: async id => { seen.push('db ' + id); return null; }, put(id) { seen.push('put ' + id); } }, photoGone = id => PHOTO_GONE.add(id), setPhotoURL = (id, b) => { PHOTO_URL.set(id, 'blob:' + id); return 'blob:' + id; }, photoKeep = g => g !== 'W', widePhoto = async (id, g) => { seen.push('wide ' + g + '/' + id); return 'blob:w'; };
      const FB = { user: {}, F: { getDoc: async k => { seen.push(k); return { exists: () => !!has[k], metadata: { fromCache: false }, data: () => ({ data: { toUint8Array: () => new Uint8Array(1) } }) }; } } };
      ${fn('ensurePhoto')}${fn('checkCars')}
      return { ensurePhoto, checkCars, near: cars => { pendingCars = cars; } };`)({ trip: 'A' }, seen, has, GONE, URLS, (q, car) => car.imgs);
    assert.equal(await ensurePhoto('pb', 'B'), 'blob:pb'); assert.equal(await ensurePhoto('pa'), 'blob:pa');
    assert.deepEqual(seen, ['db pb', 'B/pb', 'put pb', 'db pa', 'A/pa', 'put pa']); assert.equal(GONE.size, 0);
    assert.equal(await ensurePhoto('none', 'B'), null); assert.deepEqual([...GONE], ['none']);
    seen.length = 0; assert.equal(await ensurePhoto('pw', 'W'), 'blob:w'); assert.deepEqual(seen, ['wide W/pw']); // 들지 않은 모임: 기기 보관을 보지도 넣지도 않음
    seen.length = 0; URLS.clear(); assert.equal(await ensurePhoto('B/pb', 'B'), 'blob:w'); assert.deepEqual(seen, ['wide B/B/pb']); // 들기 전의 열쇠(모임/사진)는 그 모임에 든 뒤에도
    // 다른 모임의 열쇠를 사진 id 로 적어 둔 글: 묻지도 적지도 않고, 바로 뒤에 오는 진짜 글의 사진은 받음
    seen.length = 0; URLS.clear(); const [bad, real] = await Promise.all([ensurePhoto('W/pw', 'A'), ensurePhoto('W/pw', 'W')]); assert.equal(bad, null); assert.equal(real, 'blob:w'); assert.deepEqual(seen, ['wide W/W/pw']); assert.deepEqual([...GONE], ['none']); assert.equal(URLS.size, 0);
    // 피드 카드: img 의 data-g 가 그 모임, 없으면 지금 연 모임
    seen.length = 0; URLS.clear();
    near([{ isConnected: true, getBoundingClientRect: () => ({ top: 0, bottom: 100 }), imgs: [{ dataset: { pid: 'pb', g: 'B' } }, { dataset: { pid: 'pa' } }] }]);
    checkCars(); await new Promise(r => setTimeout(r, 0));
    assert.deepEqual(seen.filter(s => s.includes('/')).sort(), ['A/pa', 'B/pb']); assert.deepEqual([...GONE], ['none']);
  });
});

test('photoSlot: 바로 던지는 일이 있어도 자리가 돌아와 다음 사진을 받음', async () => {
  const { photoSlot, PQ } = new Function(`${cut(html, 'const PQ = ', '\n')}\n${cut(html, 'function photoSlot(', '\n}\n')}\n}\n return { photoSlot, PQ };`)();
  for (let i = 0; i < 5; i++) await assert.rejects(Promise.race([photoSlot(() => { throw new Error('이름이 될 수 없는 id'); }), new Promise(r => setTimeout(r, 200))]), /될 수 없는/);
  assert.equal(await Promise.race([photoSlot(async () => '사진'), new Promise(r => setTimeout(() => r('안 옴'), 200))]), '사진'); await new Promise(r => setTimeout(r, 0)); assert.equal(PQ.active, 0);
});

describe('글의 폭', () => {
  const over = new Map(), { wideNow } = new Function('CR', `const num = v => Number(v) || 0; ${cut(html, 'const wideNow = ', '\n')}\n return { wideNow };`)({ over });
  const g = (circle, circleNo) => ({ id: 'g', circle, circleNo }), r = (폭, 폭번) => ({ tab: '피드', 본문: '글', ...(폭 === undefined ? {} : { 폭 }), ...(폭번 === undefined ? {} : { 폭번 }) });
  test('wideNow: 지금 그 그룹에 · 그 번호로 든 모임의 글만 열린 글', () => {
    assert.equal(wideNow(r('c1', 2), g('c1', 2)), true); assert.equal(wideNow(r('c1', '2'), g('c1', 2)), true, '번호가 글자로 적혀 있어도');
    for (const [row, group, why] of [[r(), g('c1', 2), '모임만 글'], [r('', 2), g('c1', 2), '모임만으로 바꾼 글'], [r('', 2), g('', 2), '둘 다 비어도 열린 글이 아님'], [r('c1', 1), g('c1', 2), '뺐다가 다시 넣은 모임의 예전 글'], [r('c1', 3), g('c1', 2), '앞선 번호'], [r('c1', 2), g('c2', 2), '다른 그룹'], [r('c1', 2), g('', 2), '그룹에서 뺀 모임'], [r('c1', 2), g(undefined, undefined), '그룹에 든 적 없는 모임'],
      [r('c1', 0), g('c1', 0), '번호 0'], [r('c1'), g('c1'), '번호 없음'], [r('c1', 'x'), g('c1', 'x'), '번호가 아닌 글자'], [null, g('c1', 2), '글 없음'], [r('c1', 2), null, '모임 없음']]) assert.equal(wideNow(row, group), false, why);
  });
  test('들지 않은 모임의 글: 필요한 칸만 남기고, 때는 표지의 것, 그림 데이터가 아닌 미리보기는 비움', () => {
    const fn = name => `${cut(html, `function ${name}(`, '\n}\n')}\n}\n`;
    const { wideRec, markRec } = new Function(`const normRow = (tab, r) => ({ tab, ...r }), tsToMs = t => t.ms, photosOf = r => { try { return JSON.parse(r.사진정보 || '[]'); } catch (e) { return []; } }, isJoined = g => g === 'mine',
      DailyJournal = { isShelf: k => k === 'recipe', spec: () => ({ props: ['몇인분', '조리분', '재료', '조리법'] }) };
      ${fn('wideRec')}${cut(html, 'const markRec = ', '\n')}\nreturn { wideRec, markRec };`)();
    const k = markRec('g_p', { gid: 'g', post: 'p', uid: 'u', at: { ms: 1e12 } }), ok = 'data:image/webp;base64,AAAA';
    assert.deepEqual(k, { id: 'g_p', gid: 'g', post: 'p', uid: 'u', at: 1e12 });
    assert.equal(markRec('다른이름', { gid: 'g', post: 'p' }), null); assert.equal(markRec('g_p', { gid: 'g' }), null);
    const t = [ok, 'https://evil.example/x.png', 'data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AAAA', '//evil.example/x', 'data:image/png;base64,AA" onerror="x'];
    const x = wideRec({ tab: '피드', uid: 'u', 작성자: '하루', 본문: '글', 작성시각: '2099-01-01T00:00:00Z', 폭: 'c', 폭번: 1, 좋아요: ['a', 'b', 'a'], 토픽: '토픽', 수정자: 'u', 사진정보: JSON.stringify(t.map((s, i) => ({ id: `p${i}`, t: s }))) }, k);
    assert.deepEqual(Object.keys(x).sort(), ['id', 'tab', 'uid', '본문', '사진정보', '여행', '작성시각', '작성자', '좋아요수', '폭', '폭번']);
    assert.deepEqual([x.id, x.여행, x.작성시각, x.좋아요수], ['p', 'g', new Date(1e12).toISOString(), 2]);
    assert.deepEqual(JSON.parse(x.사진정보).map(p => p.t), [ok, '', '', '', '', '']);
    assert.deepEqual(JSON.parse(x.사진정보).map(p => p.id), t.map((s, i) => `g/p${i}`), '사진의 열쇠에 모임이 붙음: 다른 모임의 같은 id 와 섞이지 않게');
    assert.deepEqual(JSON.parse(wideRec({ 사진정보: '[{"id":"p"}]' }, { ...k, gid: 'mine' }).사진정보).map(p => p.id), ['p'], '내가 든 모임의 것은 그대로');
    const journal = wideRec({ 제목: '금요일 저녁', 보관: '기록', 장소: '미술관', 별점: '4', 이은찜: '원글', 댓글: '감상' }, k);
    assert.deepEqual([journal.제목, journal.장소, journal.별점], ['금요일 저녁', '미술관', '4']);
    assert.ok(!('이은찜' in journal) && !('댓글' in journal));
    const meal = wideRec({ 제목: '브런치', 보관: '기록', 기록종류: 'recipe', 재료: '달걀', 조리분: '5', 거리km: '비공개', 이은찜: '원글' }, k);
    assert.deepEqual([meal.기록종류, meal.재료, meal.조리분], ['recipe', '달걀', '5']);
    assert.ok(!('거리km' in meal) && !('이은찜' in meal));
    const pic = { 제목: '찌개', 보관: '기록', 기록종류: 'recipe', 링크: 'https://a.example/1', 사진주소: 'https://a.example/x.jpg', 순서사진: 'https://a.example/y.jpg' };
    assert.ok(!('사진주소' in wideRec(pic, k)) && !('순서사진' in wideRec(pic, k)), '보기만 해도 바깥 사이트로 접속하지 않게'); assert.equal(wideRec(pic, { ...k, gid: 'mine' }).사진주소, pic.사진주소); assert.ok(!('사진주소' in wideRec({ ...pic, 사진주소: '' }, { ...k, gid: 'mine' })));
    assert.equal(wideRec({ 본문: '글' }, k).사진정보, ''); assert.equal(wideRec({ 본문: '글' }, k).좋아요수, 0);
  });
  test('wideNow: 지워진 것을 확인한 그룹이면 닫힌 글', () => { over.set('c1', true); assert.equal(wideNow(r('c1', 2), g('c1', 2)), false); assert.equal(wideNow(r('c2', 2), g('c2', 2)), true); over.clear(); assert.equal(wideNow(r('c1', 2), g('c1', 2)), true); });
});
describe('글의 폭: 그 모임에 막 든 때', () => {
  const fn = name => `${cut(html, `function ${name}(`, '\n}\n')}\n}\n`, CR = { wide: { cid: 'c', list: [{ id: 'p', 여행: 'g' }, { id: 'far', 여행: 'x' }] }, mix: { feed: new Map() } };
  const { wideRows } = new Function('CR', `const isJoined = g => g === 'g', groupById = id => ({ id }), mixOwns = isJoined, wideNow = () => true, isArchived = () => false; ${fn('wideRows')} return { wideRows };`)(CR);
  const ids = e => { CR.mix.feed.clear(); if (e) CR.mix.feed.set('g', e); return wideRows({ id: 'c' }).map(r => r.id); };
  test('wideRows: 모아 보기에 그 글이 나온 때부터 빠짐 (기기 보관본에서 먼저 나왔고 서버를 기다리는 동안에도 한 장)', () => {
    const has = { r: { id: 'p' } }, other = { r: { id: 'q' } };
    assert.deepEqual(ids(null), ['p', 'far']); assert.deepEqual(ids({ st: 'wait', rows: [] }), ['p', 'far']); assert.deepEqual(ids({ st: 'wait', rows: [other] }), ['p', 'far']);
    assert.deepEqual(ids({ st: 'wait', rows: [other, has] }), ['far']); assert.deepEqual(ids({ st: 'ok', rows: [has] }), ['far']); assert.deepEqual(ids({ st: 'ok', rows: [] }), ['far']);
  });
});
describe('모아 보기의 순수 함수', () => {
  const fn = name => `${cut(html, `function ${name}(`, '\n}\n')}\n}\n`, one = name => `${cut(html, `const ${name} = `, '\n')}\n`;
  const TODAY = '2027-01-14', LS = {}, META = { trips: { fromCache: false } }, LIST = [];
  const lib = new Function('TODAY', 'LS', 'META', 'LIST', `
    const loadLS = (k, d) => (k in LS ? JSON.parse(LS[k]) : d), saveLS = (k, v) => { LS[k] = JSON.stringify(v); }, myUid = () => 'me', FB = { meta: META }, groupById = id => LIST.find(g => g.id === id) || null;
    const num = v => Number(v) || 0, hasMod = (g, k) => (g.mods || ['plan', 'book']).includes(k), kindOf = g => g.kind || 'trip', isMeet = g => kindOf(g) !== 'trip', nextFor = g => (g.next && g.next.date >= TODAY ? g.next : null), curTrip = () => null, rowsOf = () => { throw new Error('지금 연 모임의 행을 보면 안 됨'); };
    ${cut(html, 'const WD = ', '\n')}\n${cut(html, 'function pd(', '\n')}\n${cut(html, 'function ymd(', '\n')}\n${cut(html, 'function diffDays(', '\n')}\n${cut(html, 'function md(', '\n')}\n${fn('rangeText')}
    ${one('isHeld')}${fn('planSort')}${one('groupEnd')}${one('staysShown')}${one('BK_LINE_TABS')}${one('arrDay')}${one('bkLineTime')}${fn('bookLines')}${fn('dayMix')}
    ${one('mixAct')}${one('listSure')}${one('mixKeep')}${fn('mixMark')}${fn('mixNote')}${fn('mixRec')}${fn('mixStale')}${fn('mixKnown')}${fn('mixDay')}${one('mixSeat')}${one('timeOf')}${one('postKey')}${one('WIDE')}${fn('mixLine')}${fn('mixTail')}
    const MIX_PAGE = 20; return { mixAct, mixKeep, mixMark, mixNote, mixRec, mixStale, mixKnown, mixDay, mixLine, mixTail };`)(TODAY, LS, META, LIST);
  const { mixAct, mixKeep, mixMark, mixNote, mixRec, mixStale, mixKnown, mixDay, mixLine, mixTail } = lib;
  const plan = (id, 날짜, 시간 = '', more = {}) => ({ tab: '일정', r: { id, 날짜, 시간, 제목: id, 순서: 0, ...more } });
  const ids = list => list.map(x => `${x.g.id}:${x.items.map(i => (i.bk ? `${i.r.id}${i.arr ? '*' : ''}` : i.id || i.제목)).join(',')}`);
  const D = '2027-01-14', E = '2027-01-15', G = (id, o = {}) => ({ id, ...o });
  test('mixDay: 모임마다 한 덩어리, 이른 시간 → 시간 없는 덩어리 → 같으면 모임의 차례. 덩어리 안은 그 모임의 차례', () => {
    const list = [
      { g: G('late'), rows: [plan('l2', D, '15:00'), plan('l1', D, '11:00'), plan('l9', E, '08:00')] },
      { g: G('none1'), rows: [plan('n1', D)] },
      { g: G('early'), rows: [plan('e-free', D, '', { 순서: 1 }), plan('e1', D, '09:00', { 순서: 2 })] },
      { g: G('none2'), rows: [plan('n2', D)] },
      { g: G('same'), rows: [plan('s1', D, '11:00')] },
      { g: G('else'), rows: [plan('x', E, '07:00')] },
    ];
    assert.deepEqual(ids(mixDay(D, list)), ['early:e-free,e1', 'late:l1,l2', 'same:s1', 'none1:n1', 'none2:n2']);
    assert.deepEqual(ids(mixDay(E, list)), ['else:x', 'late:l9']);
    assert.deepEqual(mixDay('2027-01-16', list), []);
  });
  test('mixDay: 교통과 투어가 시간 자리에, 도착 줄은 도착한 날에, 아는 날짜 줄은 그 시간으로', () => {
    const bus = { tab: '항공', r: { id: 'bus', 날짜: D, 출발시각: '23:30', 도착날짜: E, 도착시각: '06:00' } }, tour = { tab: '투어', r: { id: 'tour', 날짜: E, 시간: '10:00' } };
    const list = [{ g: G('t'), rows: [bus, tour, plan('a', E, '09:00'), plan('b', E, '12:00')] }, { g: G('m', { kind: 'meetup' }), rows: [], known: { date: E, 시간: '05:00', 제목: '모임' } }];
    assert.deepEqual(ids(mixDay(D, list)), ['t:bus']);
    assert.deepEqual(ids(mixDay(E, list)), ['m:모임', 't:bus*,a,tour,b']);
    assert.deepEqual(ids(mixDay(E, [{ ...list[0], g: G('t', { mods: ['plan'] }) }])), ['t:a,b']); // 예약 기능이 꺼지면 교통 · 투어 줄이 없음
  });
  test('mixKeep: 오늘부터의 일정 · 교통 · 투어만. 보류, 지난 날, 날짜가 글자인 행, 꺼진 기능은 뺌', () => {
    const g = G('t'), keep = (x, o) => mixKeep(o || g, x);
    assert.deepEqual([plan('a', D), plan('b', '2027-01-13'), plan('c', '미정'), plan('d', ''), plan('e', D, '', { 보류: '예' }), { tab: '투어', r: { 날짜: D } }].map(x => keep(x)), [true, false, false, false, false, true]);
    assert.deepEqual([plan('a', D), { tab: '투어', r: { 날짜: D } }].map(x => keep(x, G('t', { mods: ['book'] }))), [false, false]);
    assert.equal(keep({ tab: '항공', r: { 날짜: D } }, G('m', { kind: 'meetup' })), false);
  });
  test('mixKnown: 모임 문서만으로 아는 한 줄', () => {
    const k = (o, rows, done) => { const x = mixKnown(G('g', o), rows, done); return x && [x.date, x.시간, x.제목, x.메모]; };
    assert.deepEqual(k({ 시작일: '2027-01-20', 종료일: '2027-01-22' }), ['2027-01-20', '', '여행 시작', '1월 20일~22일']);
    assert.deepEqual(k({ 시작일: '2027-01-13', 종료일: '2027-01-17' }), [D, '', '여행 중', '1월 13일~17일']);
    assert.deepEqual(k({ 시작일: '2027-01-20', 종료일: '2027-01-20' }), ['2027-01-20', '', '여행 시작', '']);
    assert.equal(k({ 시작일: '2027-01-20' }, [plan('a', '2027-01-21')], true), null); // 줄이 있는 여행
    assert.deepEqual(k({ 시작일: '2027-01-20' }, [], true), ['2027-01-20', '', '여행 시작', '']); // 다 읽었는데 없음
    assert.equal(k({}), null); assert.equal(k({ 시작일: '2027-01-02', 종료일: '2027-01-05' }), null);
    const next = { date: '2027-01-16', time: '19:00', title: '저녁' };
    assert.deepEqual(k({ kind: 'meetup', next }), ['2027-01-16', '19:00', '저녁', '']);
    assert.equal(k({ kind: 'meetup', next }, [], true), null); // 다 읽었는데 그 일정이 없음: 지워진 것
    assert.equal(k({ kind: 'meetup', next: { ...next, date: '2027-01-02' } }), null);
    assert.deepEqual(k({ kind: 'event', 시작일: '2027-03-06', 종료일: '2027-03-08' }, [plan('a', D)], true), ['2027-03-06', '', '행사 날', '3월 6일~8일']);
    assert.equal(k({ kind: 'meetup', 시작일: E }, [plan('a', E)], true), null);
    assert.deepEqual(k({ kind: 'meetup', 시작일: E, next, mods: ['feed'] }), [E, '', '모임 날', '']); // 일정 기능이 꺼지면 다음 일정은 안 봄
  });
  test('mixStale: 표시가 없거나, 누가 고쳤거나, 날이 바뀌었거나, 보관본이 모자라거나, 오래되면 다시 읽음', () => {
    const now = Date.now(), H = 3600000, g = G('g', { activity: { plan: 5, book: 3, feed: 9 }, memberUids: ['me', 'you'] }), ok = { a: '5.3', at: now - H, n: 4, day: TODAY };
    const st = (o, got = 4, gg = g) => mixStale(gg, { ...ok, ...o }, got);
    assert.equal(st({}), false); assert.equal(mixStale(g, null, 9), true);
    assert.deepEqual([st({ a: '4.3' }), st({ a: '5.0' }), st({ day: '2027-01-13' }), st({}, 3), st({ at: now - 13 * H }), st({ at: now + H })], [true, true, true, true, true, true]);
    assert.equal(st({}, 4, { ...g, activity: { ...g.activity, feed: 99 } }), false); // 글은 일정과 상관없음
    assert.equal(st({ at: now - 2 * 60000 }, 4, { ...g, memberUids: ['me'] }), false); assert.equal(st({}, 4, { ...g, memberUids: ['me'] }), true); // 혼자인 모임은 5분
    assert.equal(st({ soft: 1, at: now - 2 * 60000 }), false); assert.equal(st({ soft: 1 }), true);
  });
  test('mixNote: 언제 읽었는지만 적음. 막 고친 것은 한 번 더 볼 표시(두 번은 아님), 없어진 모임은 목록이 확인된 때에만 걷음, 다른 계정의 것은 버림', () => {
    const now = Date.now(), g = G('g', { activity: { plan: now - 1000 } }); LIST.push(g, G('h'));
    LS.cmix = JSON.stringify({ uid: 'you', p: { g: { a: 'x' } } });
    assert.equal(mixMark('g'), null);
    mixNote('g', mixRec(g, `${now - 1000}.0`, now, 7, true));
    assert.deepEqual(JSON.parse(LS.cmix), { uid: 'me', p: { g: { a: `${now - 1000}.0`, at: now, n: 7, day: TODAY, m: 1, soft: 1 } } });
    assert.equal(mixRec(g, `${now - 1000}.0`, now, 7, false).soft, 1); // 모임에 들렀다 나와 곧 다시 적음: 아직 한 번 더 보기 전이라 표시가 남음
    LS.cmix = JSON.stringify({ uid: 'me', p: { g: { a: `${now - 1000}.0`, at: now - 4 * 60000, n: 7, day: TODAY, soft: 1 } } }); assert.equal(mixRec(g, `${now - 1000}.0`, now, 7, false).soft, 1);
    LS.cmix = JSON.stringify({ uid: 'me', p: { g: { a: `${now - 1000}.0`, at: now - 6 * 60000, n: 7, day: TODAY, soft: 1 } } }); assert.equal(mixRec(g, `${now - 1000}.0`, now, 7, false).soft, undefined); // 5분 뒤에 이미 한 번 더 본 것
    mixNote('h', { a: '0.0' }); LIST.splice(1, 1);
    META.trips = { fromCache: true }; mixNote('g', { a: '1' }); assert.deepEqual(Object.keys(JSON.parse(LS.cmix).p).sort(), ['g', 'h']);
    META.trips = { fromCache: false }; mixNote('g', { a: '1' }); assert.deepEqual(Object.keys(JSON.parse(LS.cmix).p), ['g']);
  });
  test('[피드]의 표시: 글의 activity 만 보고 자리가 따로임. 날은 상관없고 1시간이 지나면 다시', () => {
    const now = Date.now(), M = 60000, g = G('g', { activity: { plan: 5, feed: 9 }, memberUids: ['me', 'you'] }), ok = { a: '9', at: now - 30 * M, n: 4 };
    const st = (o, got = 4, gg = g) => mixStale(gg, { ...ok, ...o }, got, 'feed');
    assert.equal(mixAct(g, 'feed'), '9'); assert.equal(st({}), false); assert.equal(st({}, 4, { ...g, activity: { plan: 6, feed: 9 } }), false);
    assert.deepEqual([st({ a: '8' }), st({}, 3), st({ at: now - 61 * M }), st({}, 4, { ...g, memberUids: ['me'] }), mixStale(g, null, 9, 'feed')], [true, true, true, true, true]);
    LS.cmix = JSON.stringify({ uid: 'me', p: { g: { a: '5.0' } } }); META.trips = { fromCache: false };
    mixNote('g', mixRec(G('g', { activity: { plan: now, feed: 9 } }), '9', now, 5, true, 'feed'), 'feed');
    assert.deepEqual(JSON.parse(LS.cmix), { uid: 'me', p: { g: { a: '5.0' } }, f: { g: { a: '9', at: now, n: 5, m: 1 } } }); // 일정을 막 고친 것은 글과 상관없음
    assert.deepEqual([mixMark('g').a, mixMark('g', 'feed').a, mixMark('h', 'feed')], ['5.0', '9', null]);
  });
  const post = (id, h, more = {}) => ({ id, 작성시각: h === null ? '' : `2027-01-14T${String(h).padStart(2, '0')}:00:00+09:00`, ...more }), line = (list, shown) => { const x = mixLine(list, shown); return [x.posts.map(p => `${p.g.id}:${p.r.id}`).join(), x.by, x.line ? new Date(x.line).toISOString().slice(11, 13) : '']; };
  test('mixLine: 최신순으로 섞고, 더 있는 모임의 마지막 글 가운데 가장 늦은 것보다 오래된 글은 뺌', () => {
    const a = { g: G('a'), rows: [post('a1', 20), post('a2', 18), post('a3', 10)], more: false }, b = { g: G('b'), rows: [post('b1', 19), post('b2', 15)], more: true }, c = { g: G('c'), rows: [post('c1', 17), post('c2', 12)], more: true };
    assert.deepEqual(line([a, b, c]), ['a:a1,b:b1,a:a2,c:c1,b:b2', 'b', '06']); // 선 = b 의 15시(UTC 6시): c2 와 a3 앞에 b 의 글이 더 있을 수 있음
    assert.deepEqual(line([a, { ...b, more: false }, c]), ['a:a1,b:b1,a:a2,c:c1,b:b2,c:c2', 'c', '03']);
    assert.deepEqual(line([a, { ...b, more: false }, { ...c, more: false }]), ['a:a1,b:b1,a:a2,c:c1,b:b2,c:c2,a:a3', '', '']);
    assert.deepEqual(line([]), ['', '', '']);
    assert.deepEqual(line([a, b, c], new Set(['a-a3'])), ['a:a1,b:b1,a:a2,c:c1,b:b2,a:a3', 'b', '06']); // 모임을 더 읽기 전에 보이던 글은 그대로
  });
  test('mixLine: 시간대가 다른 글도 진짜 때로, 같은 때는 id 로, 때가 없는 글은 다 받은 다음 맨 뒤에', () => {
    const u = post('u', 0); u.작성시각 = '2027-01-14T08:30:00+00:00'; // 한국 17시 반
    const x = { g: G('x'), rows: [post('p', 18), post('q', 17), post('z', null)], more: false }, y = { g: G('y'), rows: [u, post('r', 17)], more: false };
    assert.equal(line([x, y])[0], 'x:p,y:u,y:r,x:q,x:z');
    assert.deepEqual(line([{ ...x, more: true }, y]), ['x:p,y:u,y:r,x:q', 'x', '08']); assert.deepEqual(line([{ g: G('w'), rows: [post('z', null)], more: true }]), ['w:z', 'w', '']); // 때를 하나도 모르면 가리지 않고, 이어 읽을 모임으로는 남음
  });
  test('mixLine: 들지 않은 모임의 줄기(g 없음)의 선은 마지막으로 확인한 표지의 때. 표지가 남아 있으면 그보다 오래된 내 글을 뺌', () => {
    const a = { g: G('a'), rows: [post('a1', 20), post('a2', 14), post('a3', 9)], more: false }, at = h => Date.parse(`2027-01-14T${h}:00:00+09:00`);
    const w = more => ({ rows: [post('w1', 19, { 여행: 'x' }), post('w2', 16, { 여행: 'y' })], more, line: at('12') });
    assert.deepEqual(line([a, w(true)]), ['a:a1,x:w1,y:w2,a:a2', '*', '03']); // 글은 16시까지지만 12시 표지까지 보았음(그 사이의 것은 죽었거나 내 모임의 글)
    assert.deepEqual(line([a, w(false)]), ['a:a1,x:w1,y:w2,a:a2,a:a3', '', '']); // 표지를 다 보았으면 빠진 글이 없음
    assert.deepEqual(line([{ ...a, more: true }, w(true)])[1], '*'); assert.deepEqual(line([{ ...a, rows: a.rows.slice(0, 2), more: true }, w(true)]), ['a:a1,x:w1,y:w2,a:a2', 'a', '05']); // 더 늦은 선이 이김
    assert.deepEqual(line([a, { rows: [], more: true, line: at('12') }]), ['a:a1,a:a2', '*', '03']); // 볼 수 있는 글이 하나도 없어도 선은 있음
    assert.deepEqual(line([a, w(true)], new Set(['a-a3']))[0], 'a:a1,x:w1,y:w2,a:a2,a:a3');
    assert.deepEqual(mixLine([a, w(false)]).posts.map(p => !!p.g.wide), [false, true, true, false, false]);
  });
  test('mixTail: 새 글이 끼어 밀려난 옛 글을 이어 붙임. 겹치는 글이 없으면 사이가 비어 있을 수 있어 안 붙임', () => {
    const r = ids => ids.split('').map(id => ({ r: { id } })), t = (a, b) => mixTail(r(a), r(b)).map(x => x.r.id).join('');
    assert.deepEqual([t('abcde', 'xyabc'), t('abcde', 'abcde'), t('abcde', 'xabde'), t('abcde', 'vwxyz'), t('', 'ab'), t('abcdefg', 'xabce')], ['de', '', '', '', '', 'fg']); // 셋째: 그사이 지워진 c 는 안 살아남
  });
});

/* 고치기 전 식(뒤돌아보기)과 결과가 똑같은지: 정해 둔 글 + 조각을 마구 이은 글 */
const mix = (bits, n) => { let x = 7; const rnd = k => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 65536) % k; }; return Array.from({ length: n }, () => Array.from({ length: 1 + rnd(9) }, () => bits[rnd(bits.length)]).join('')); };
describe('뒤돌아보기를 뺀 식', () => {
  test('apName: 터미널 이름의 끊을 자리', () => {
    const now = new Function('esc', `${cut(html, 'const apName', '\n')}\nreturn apName;`)(esc);
    const was = s => esc(s).replace(/(?<=\S)(고속버스|시외버스|버스|여객선|렌터카)?(터미널|하우스)/g, '<wbr>$1<wbr>$2');
    assert.equal(now('강릉고속버스터미널'), '강릉<wbr>고속버스<wbr>터미널');
    for (const s of ['', '터미널', '버스터미널', '고속버스터미널', '부산 고속버스터미널', '가터미널터미널', '하우스 터미널', '센트럴터미널하우스', '제주렌터카하우스 & 카페', ...mix(['고속', '버스', '고속버스', '시외버스', '여객선', '렌터카', '터미널', '하우스', ' ', '강릉', 'A', '&', '\n'], 4000)]) assert.equal(now(s), was(s), JSON.stringify(s));
  });
  test('wmLead: 위키백과 소개의 앞 문장', () => {
    const now = new Function('clip', `${cut(html, 'function wmLead', '\n}\n')}\n}\nreturn wmLead;`)(clip);
    const was = text => {
      let t = String(text || ''); for (let i = 0; i < 4; i++) t = t.replace(/\s*\([^()]*\)/g, '');
      let out = '';
      for (const s of t.replace(/\s+/g, ' ').trim().split(/(?<=[다음임]\.)\s+/).slice(0, 3)) { if (out && out.length + s.length > 180) break; out += (out ? ' ' : '') + s; }
      return clip(out, 260);
    };
    assert.equal(now('탑이다. 높다. 크다. 넷째다.'), '탑이다. 높다. 크다.');
    for (const s of ['', '한 문장', '탑이다.높다. 끝', '높이는 3.5 m이다. (괄호 (속) 글) 둘째임.  셋째 있음.\n넷째이다.', ...mix(['이다.', '있음.', '임.', '다', '.', ' ', '\n', '\u00a0', '가나다라 마바사', '3.5', '(원어. 표기다. )', '긴 문장 '.repeat(20)], 4000)]) assert.equal(now(s), was(s), JSON.stringify(s));
  });
  test('whyText: 추천 이유에서 가격 · 별점 문장 빼기', () => {
    const body = `${cut(ai, 'const oneLine', '\n')}\n${cut(ai, 'const NO_FACT', '\n')}\n${cut(ai, 'const whyText', '\n')}`;
    const cleanText = (v, n) => String(v).slice(0, n);
    const { whyText: now, oneLine, NO_FACT } = new Function('cleanText', `${body}\nreturn { whyText, oneLine, NO_FACT };`)(cleanText);
    const was = v => oneLine(v, 400).split(/(?<=[.!?])\s+/).filter(x => !NO_FACT.test(x)).join(' ').slice(0, 160);
    assert.equal(now('바다가 보여요. 입장료는 5,000원이에요. 걷기 좋아요!'), '바다가 보여요. 걷기 좋아요!');
    for (const s of ['', '한 문장', '. . .', ...mix(['좋아요.', '정말?', '와!', ' ', '  ', '\n', '별점 4.8점.', '5,000원', '3.5km', '걷기 좋은 곳', '.', '9시부터 열어요.'], 4000)]) assert.equal(now(s), was(s), JSON.stringify(s));
  });
});

const { isAddr, addrKind, areaOfAddr } = new Function('clip', `${cut(html, 'function areaOfAddr', '/** 이미 있는 행 → 장소')}\nreturn { isAddr, addrKind, areaOfAddr };`)(clip);
describe('장소 칸이 주소인지 (isAddr)', () => {
  // 이름을 주소로 보면 ‘사진과 후기’ 버튼이 사라지고, 주소를 놓치면 누를 때 그 글이 위키미디어 · AI 로 나감
  const NAMES = ['서울로 7017', '서울로7017', '제주 올레길 7 코스', '제주 올레길 7 코스 걷기', '올레길 7', '올레길 7코스', '올레길 7-1 코스', '북한산 둘레길 8 구간', '지리산 둘레길 3 구간', '해파랑길 39 코스', '외씨버선길 5 코스',
    '본점 2호', '성심당 2호점', '남산 1호 터널', '벙커1호 카페', '월미 유람선 2호', '잠수교 1호 매점', '카페 1동', '통로 13', '파리 1-2구 산책', '파리 2024', '을지로 3가', '종로3가역', '을지로3가 10번 출구', '강남역 2번 출구', '비스트로 12', '진로 1924 헤리티지', '카페거리 12', '초량동 168계단',
    '10 Downing Street', '221B Baker Street', '20 Fenchurch Street', '432 Park Avenue', '2 Drive Cafe', '7 Eleven Street food', '7-Eleven', '38 Street Night Market', '5th Avenue', 'Wall Street', 'Khao San Road', 'Sukhumvit Soi 11', 'Route 66', 'Calle 8', 'Via Veneto', 'Avenida 9 de Julio', 'Studio 54', 'Unit 8', '4 Seasons Hotel',
    '에펠탑', '63빌딩', '24시 해장국', '롯데월드타워 118층', '渋谷109', '南京路', ''];
  const ADDRS = ['명동 12-3', '산본리 산 12', '을지로3가 12번지', '가짜동 123-4', '북촌로 11길', '경기 성남시 판교역로 235번길', '테헤란로 12길 5', '테헤란로12길 5-3', '이태원로27가길 5', '세종대로 지하 101', '영통로 12', '비밀로 161', '집 (비밀로 161)',
    '서울 가짜구 비밀로 161, 101동 1203호', '비밀빌라 201', '비밀빌라 B102', '은마아파트 3층 302', '가짜아파트 101동',
    'Via Roma 12, Firenze', '11 Via Roma, Firenze', 'Calle Mayor 12, Madrid', 'Hauptstrasse 5, Berlin', 'Musterstraße 12a', 'Prinsengracht 263', '12 Rue X, 75001 Paris', '12, Rue Example Paris', '12-3 Example St, Honolulu', 'Apt 5, 12 Secret Rd, Honolulu', 'Unit 5, 12 Secret Rd, Honolulu, HI 96815', '14 Rose Crescent, London', '12/3 Nimman Rd', '12 Soi 5, Bangkok',
    '3-12-5 Nishi-Shinjuku, Tokyo', '1-2-3 Shibuya, Tokyo', '東京都渋谷区神宮前1-2-3', '神宮前1丁目2番3号', '中山路12号'];
  test('이름은 그대로', () => assert.deepEqual(NAMES.filter(isAddr), []));
  test('주소는 가려냄', () => assert.deepEqual(ADDRS.filter(x => !isAddr(x)), []));
  test('가릴 수 없는 것: 아파트 이름과 동은 장소로 적었어도 주소로 봄', () => assert.equal(isAddr('브라운스톤 101동'), true));
});

describe('숙소 주소에서 지역만 (areaOfAddr)', () => {
  const AREA = {
    // 도로 · 건물 이름만 남던 것
    'Flat 2, 14 Rose Crescent, London': '', 'Flat 3, Rose House, 12 High Gardens, London': '', 'Unit 12B, Marina Tower, Dubai': '', 'Villa Secret, Carrer de Mallorca 401, Barcelona': '', 'Room 5, Secret Residence, Pham Van Dong Street, Da Nang': '', 'Unit 3, Ocean Pearl, Cebu City, Philippines': 'Cebu City',
    'Hotel X, 3-12-5 Nishi-Shinjuku, Tokyo': '', '래미안 101동 1203호': '', '지민집 옆': '', '비밀아파트 101동 1203호': '', '지민친구 집': '', '지민네, 비밀로 12': '',
    // 지금처럼 나와야 하는 것
    '12-3 Example St, Honolulu': 'Honolulu', '12 Rue X, 75001 Paris, France': 'Paris', 'Hauptstrasse 5, 10117 Berlin, Germany': 'Berlin', 'Unit 5, 12 Secret Rd, Honolulu, HI 96815': 'Honolulu', '1 Secret St, New York, NY 10001': 'New York', 'Lahug, Cebu City, Cebu, Philippines': 'Cebu City, Cebu', '1-2-3 Secret, Shibuya-ku, Tokyo, Japan': 'Shibuya-ku, Tokyo', '12 Rue Example Paris': '',
    '부산 해운대구 비밀로 5': '부산 해운대구', '서울 강남구 테헤란로 123, 101동 1202호 (역삼동)': '서울 강남구', '06236 서울 강남구 테헤란로 5': '서울 강남구', '서울 비밀아파트 101동 1203호': '서울', '강원특별자치도 강릉시 가짜길 5': '강원특별자치도 강릉시', '대한민국 제주특별자치도 제주시 가짜로 1': '제주특별자치도 제주시', '경상북도 경주시 가짜로 1': '경상북도 경주시', '해운대구 가짜로 1': '해운대구', '강릉 초당동 12': '강릉', '속초시 가짜로 3': '속초시', '일본 도쿄도 비밀빌딩 3층': '일본 도쿄도', '필리핀 세부 비밀빌라': '필리핀 세부', '': '',
  };
  for (const [a, want] of Object.entries(AREA)) test(a || '빈 글', () => assert.equal(areaOfAddr(a), want));
});

/* 주소인지 이름인지는 세 갈래: 이름(0) · 주소일 수도 있는 글(1, 창은 열되 위키미디어에는 보내지 않음) · 틀림없는 주소(2, 버튼 없음) */
describe('주소일 수도 있는 글 (addrKind)', () => {
  const KIND = [
    // 이름: 사진까지 그대로
    ['나폴리 50 칼로', '나폴리 1947 피자 프리타', '50 칼로', '1947 피자 프리타', '산 카를로 극장', '삿포로 63 다이너', '63 다이너', '삿포로 1972', '춘천 1호 닭갈비', '17 Mile Drive', '17마일 드라이브', '49 Mile Scenic Drive', '8 Mile Road', '헬로 2025', '피콜로 2', '롯데시티호텔 구로 2',
      '9/11 Memorial', 'Taipei 101', 'Pier 39', 'Pier 39, San Francisco', 'Terminal 21, Bangkok', '파리 1구', '몽마르트르 222', '다자이후 1', '랜드마크 81', '을지로 3가', '연남동', '한남동 32파스텔', '월정리 24시 카페', '카페 갤러리 12월', '성수동 2층집', '파리 2024 올림픽', '제주 4.3 평화공원', '벳푸 7지옥', '우도 3시간 투어'],
    // 애매함
    ['역삼동 123', '역삼1동 736', '협재리 2497', '연남동 223', '베이커리 1983', '커피팩토리 671', '동명 갤러리 12', '성수동 101 카페', '스토리 101', '팩토리 12', '갤러리 12', '히스토리 1950', '패밀리 12', '가츠동 24', '익선동 1920 카페', '을지로 3가 1957', '을지로 1953', '헤이리 1977', '가로수길 12', '신사동 가로수길 12', '경리단길 101 카페', '한남동 1번지', '우동 1번지',
      'Jonker Street 88', 'Food Street 88', '2 Fat Guys Street Tacos', '12 Secret Street Honolulu', '11 Via Montenapoleone', '12 Jalan Alor', '15 Avenue Montaigne', 'Plaza Mayor 5', '1-2-3 카페', '카페 1-2-3', '4-2-8 Shibakoen',
      '주공아파트 12동', '현대아파트 5동 앞', '한빛빌라 3층', '래미안 3동', '잠실주공 5단지 12동', '역삼동 7', '연남 223-14', '비밀로 161 지민이네', '24 Tran Phu, Da Nang', 'Damrak 1, Amsterdam', '1 Infinite Loop, Cupertino', 'Lot 5 Vo Nguyen Giap', '99/1 Moo 5, Nong Prue, Pattaya', '#1203 Secret Residence', 'Secret Tower Unit 1203', '다낭 쩐푸 24번지'],
    // 주소
    ['한빛빌라 B01호', '100 Queen St W, Toronto', '역삼동 7번지', '역삼동 산7', '부산 해운대구 중동 1394', '부산 해운대구 우동 1394', '제주시 연동 312', '마포구 연남동 223', '울릉군 울릉읍 도동리 1', '서울 강남구 가로수길 12', '종로구 종로 1950', '1600 Amphitheatre Parkway, Mountain View, CA', 'Via dei Condotti, 86, Roma', 'Calle Mayor, 5, Madrid', 'C/ Mallorca 401', 'Friedrichstraße 43-45, 10969 Berlin', 'Jl. Monkey Forest No.8, Ubud',
      '1 Chome-1-2 Oshiage, Sumida City, Tokyo', '2-chome-24-1 Shibuya', '台北市信義區信義路五段7號', '香港九龍尖沙咀梳士巴利道18號', '오사카시 주오구 도톤보리 1초메 7-21', '오사카시 주오구 신사이바시스지 2-5-15', '도쿄 신주쿠구 가부키초 1-19-1', '서울 마포구 서교동 395'],
  ];
  KIND.forEach((l, k) => test(['이름', '애매함', '주소'][k], () => assert.deepEqual(l.filter(x => addrKind(x) !== k).map(x => `${x} → ${addrKind(x)}`), [])));
  test('아주 긴 글: 앞 200자만 봄, 이름으로는 보지 않음, 멈추지 않음', () => {
    assert.equal(addrKind('가'.repeat(200)), 0);
    assert.equal(addrKind('가 '.repeat(150) + '비밀로 161'), 1);
    assert.equal(addrKind('비밀로 161, ' + '가 '.repeat(500)), 2);
    for (const bit of ['길', '가', '로 1', '1', '1-', '1/', '12 a ', '1 a street ', 'via a ', ' ', '산책로 ', '漢 ', '1층 ', '1 동 1 ', '로1번길', 'ﷺ', '시 1-1', '자이가', 'street  ']) for (const pre of ['', '1 ', 'via x', '가길', '가구 ']) {
      const s = pre + bit.repeat(Math.ceil(50000 / bit.length)) + '!', t0 = performance.now();
      addrKind(s); areaOfAddr(s); areaOfAddr(`a, ${s}, b`); areaOfAddr(`서울 ${s}`);
      const ms = performance.now() - t0; assert.ok(ms < 300, `${JSON.stringify(pre + bit)} 50,000자 ${Math.round(ms)}ms`);
    }
  });
});

describe('일정 · 예약 행에서 장소 (placeOfRow)', () => {
  const of = new Function('clip', 'geoOf', `${cut(html, 'function areaOfAddr', '/** 일정 · 예약 카드 링크 줄의 버튼')}\nreturn placeOfRow;`)(clip, () => null);
  const plan = (제목, 장소, more = {}) => { const p = of('일정', { id: 'x', 제목, 장소, ...more }); return p && [p.이름, p.지역, !!p.애매]; };
  test('추천에서 넣은 일정은 이어 붙인 글이 아니라 이름과 지역을 따로 봄', () => {
    assert.deepEqual(plan('50 칼로', '나폴리 50 칼로'), ['50 칼로', '나폴리', false]);
    assert.deepEqual(plan('63 다이너', '삿포로 63 다이너'), ['63 다이너', '삿포로', false]);
    assert.deepEqual(plan('63 다이너', '일본 삿포로 63 다이너'), ['63 다이너', '일본 삿포로', false]);
    assert.deepEqual(plan('베이커리 1983', '파리 베이커리 1983'), ['베이커리 1983', '파리', true]);
    assert.deepEqual(plan('베이커리 1983', '파리 베이커리 1983', { 영어이름: 'Bakery 1983' }), ['베이커리 1983', '파리', false]); // 추천이 준 글 그대로
    assert.deepEqual(plan('101 카페', '성수동 101 카페'), ['101 카페', '성수동', true]);
  });
  test('제목이 주소의 끝과 같아도 주소는 주소', () => {
    assert.equal(plan('161', '비밀로 161'), null);
    assert.equal(plan('지민이네', '비밀로 161, 지민이네'), null);
    assert.equal(plan('101동 1203호', '비밀아파트 101동 1203호'), null);
  });
  test('일정 · 숙소 · 투어: 애매한 글은 표시를 달고 주소는 null', () => {
    assert.deepEqual(plan('점심', '연남동 223'), ['연남동 223', '', true]);
    assert.equal(plan('집들이', '비밀로 161'), null);
    assert.equal(of('숙소', { id: 'x', 숙소명: '주공아파트 12동', 주소: '' }).애매, true);
    assert.equal('애매' in of('숙소', { id: 'x', 숙소명: 'Hotel Sacher', 주소: '' }), false);
    assert.equal(of('투어', { id: 'x', 투어명: '1-2-3 카페' }).애매, true);
    assert.equal(of('투어', { id: 'x', 투어명: '12 Secret Rd' }), null);
  });
});

describe('숙소 주소에서 지역만: 우편번호 · 한글로 적은 해외 · 사람 이름 (areaOfAddr)', () => {
  const AREA = {
    // 네 자리거나 띄어 쓰는 우편번호: 번호만 뗌
    'Philharmoniker Str. 4, 1010 Wien, Austria': 'Wien', 'Kärntner Straße 38, 1010 Wien': 'Wien', 'Karlova 5, 110 00 Prague, Czechia': 'Prague', 'Karlova 5, 110 00 Praha 1, Czechia': 'Praha', 'Bahnhofstrasse 1, 8001 Zürich, Switzerland': 'Zürich', 'Hauptstrasse 2, 3800 Interlaken, Switzerland': 'Interlaken', 'Váci u. 5, 1052 Budapest, Hungary': 'Budapest', 'Rue X 5, 1000 Bruxelles, Belgium': 'Bruxelles',
    'Nyhavn 5, 1051 København, Denmark': 'København', 'Gamla 5, 111 20 Stockholm, Sweden': 'Stockholm', 'Ermou 5, 105 63 Athens, Greece': 'Athens', 'Ermou 5, Athens 105 63, Greece': 'Athens', 'Oia, 847 02 Santorini, Greece': 'Santorini', 'Rua X 5, 1100-053 Lisboa, Portugal': 'Lisboa', 'Getreidegasse 9, 5020 Salzburg, Austria': 'Salzburg', 'Karl Johans gate 5, 0154 Oslo, Norway': 'Oslo',
    'Prinsengracht 263, 1016 GV Amsterdam, Netherlands': 'Amsterdam', 'Punta Engano Rd, Lapu-Lapu City, 6015 Cebu, Philippines': 'Lapu-Lapu City, Cebu', 'Station 2, Boracay, Malay, 5608 Aklan, Philippines': 'Malay, Aklan', 'Ilica 5, 10000 Zagreb, Croatia': 'Zagreb',
    // 번지와 도로는 여전히 안 나감
    'Secret House, 12 High Gardens, Austria': '', 'Flat 2, 14 Rose Crescent, London, UK': 'London', 'Secret Tower, 2255 Kalakaua, Honolulu': '', 'Secret Tower, 2255 Kalakaua, Honolulu, USA': 'Honolulu', 'Secret Tower, 1234 Secret Street, Austria': '', 'Haus X, 1234 Secret, Wien, Austria': 'Wien', 'Secret Tower, 2255 Kalakaua': '',
    // 나라 없이 한글로 적은 해외 주소
    '오사카시 주오구 신사이바시스지 2-5-15': '오사카시 주오구', '도쿄 신주쿠구 비밀로 1': '도쿄 신주쿠구', '오사카 도톤보리': '오사카 도톤보리', '방콕 수쿰빗': '방콕', '방콕 수쿰빗 비밀로 3': '방콕', '하와이 와이키키': '하와이 와이키키', '다낭 쩐푸 24번지': '다낭', '세부시티 라훅 비밀빌라': '세부시티', '파리 16구 비밀로': '파리', '홋카이도 삿포로시 주오구': '홋카이도 삿포로시', '일본 오사카시 주오구': '일본 오사카시', '태국 방콕': '태국 방콕', '후쿠오카시, 하카타구 비밀빌딩 3층': '후쿠오카시 하카타구',
    // 사람 이름은 지역이 아님
    '김민구': '', '박영구 집': '', '이동구 101호': '', '서울 김민구 집': '서울', '강릉 이영시': '강릉', '미국 이현주 집': '미국', '일본 김도현': '일본', '하와이 이현주': '하와이', '일본 최민도': '일본', '오사카 지민친구': '오사카', '서울 비밀연구': '서울', '비상출구': '',
    // 실제 자치구와 군은 그대로
    '미추홀구 비밀로 1': '미추홀구', '인천 강화군 비밀로 1': '인천 강화군', '부산 기장군 비밀로 1': '부산 기장군', '성남 분당구 비밀로 1': '성남 분당구', '대구 중구 비밀로 1': '대구 중구', '미국 하와이주 호놀룰루': '미국 하와이주',
  };
  for (const [a, want] of Object.entries(AREA)) test(a, () => assert.equal(areaOfAddr(a), want));
});

describe('후기 요약을 기억하는 키 (reviewKey)', () => {
  const make = trip => { const m = new Map(), key = new Function('reviewMem', 'tripKey', `const safe = (f, d) => { try { return f(); } catch (e) { return d; } }, str = v => String(v == null ? '' : v).trim();\n${cut(html, '/* WM-CORE:start */', '/* WM-CORE:end */')}\n${cut(ai, 'function reviewKey', '/** 장소 창의')}\nreturn reviewKey;`)(m, () => trip.id); return (n, a) => { const k = key(n, a), had = m.has(k); m.set(k, 1); return had; }; };
  const run = (l, t = { id: 'a' }) => { const seen = make(t); return l.map(([n, a, id]) => { if (id) t.id = id; return seen(n, a); }); };
  test('같은 모임: 오사카 = 일본 오사카 = 오사카시 = 오사카, 일본', () => {
    for (const n of ['무명국수', '오사카성']) assert.deepEqual(run([[n, '오사카'], [n, '일본 오사카'], [n, '오사카시'], [n, '오사카, 일본']]), [false, true, true, true], n);
    assert.deepEqual(run([['무명국수', '일본 오사카'], ['무명국수', '오사카']]), [false, true]);
    assert.deepEqual(run([['오사카성', ''], ['오사카성', '일본 오사카시']]), [false, true]);
  });
  test('다른 지역의 같은 이름은 따로', () => {
    assert.deepEqual(run([['중앙시장', '통영'], ['중앙시장', '강릉'], ['중앙시장', ''], ['중앙시장', '빈'], ['중앙시장', '부산 중구'], ['중앙시장', '대구 중구'], ['부산식당', '부산'], ['부산식당', '서울'], ['부산식당', '부산 해운대구']]), Array(9).fill(false));
    assert.deepEqual(run([['성당', '프랑스 파리'], ['성당', '미국 파리'], ['성당', '파리'], ['성당', '프랑스 파리']]), [false, false, false, true]);
  });
  test('다른 모임의 요약은 보이지 않음', () => assert.deepEqual(run([['부산식당', '부산'], ['부산식당', '', 'b'], ['부산식당', '부산', 'b'], ['부산식당', '', 'a']]), [false, false, true, true]));
});

describe('레시피와 운동의 글 나누기 (daily.js 의 GUIDE-CORE)', () => {
  const core = cut(read('daily.js'), '/* GUIDE-CORE', '/* /GUIDE-CORE */');
  const { lines, steps, splitAmount, itemParts, addUp, splitStep, sentences, keyParts, sitePic, picList, picsOf, packPics, movePics } = new Function(`${core}\nreturn { lines, steps, splitAmount, itemParts, addUp, splitStep, sentences, keyParts, sitePic, picList, picsOf, packPics, movePics };`)();
  test('재료: 글 끝의 양을 나누고, 못 나누면 통째로 이름', () => {
    for (const [line, name, qty] of [['돼지고기 200g', '돼지고기', '200g'], ['대파 1/2대', '대파', '1/2대'], ['소금 조금', '소금', '조금'], ['신김치 1컵 반', '신김치', '1컵 반'], ['소금 반 작은술', '소금', '반 작은술'], ['대파 반 대', '대파', '반 대'], ['밥 두 공기', '밥', '두 공기'],
      ['고춧가루 1~2큰술', '고춧가루', '1~2큰술'], ['다진 마늘 1/2 큰술', '다진 마늘', '1/2 큰술'], ['설탕 ½큰술', '설탕', '½큰술'], ['밀가루 1 1/2컵', '밀가루', '1 1/2컵'], ['간장: 2큰술', '간장', '2큰술'], ['생크림 1팩 200ml', '생크림', '1팩 200ml'], ['두부(찌개용) 1모', '두부(찌개용)', '1모'], ['물 2컵 (400ml)', '물', '2컵 (400ml)'],
      ['박력분100g', '박력분', '100g'], ['오메가3 1알', '오메가3', '1알'], ['달걀 2', '달걀', '2'], ['식용유 적당량', '식용유', '적당량'], ['물 500ml 정도', '물', '500ml 정도'], ['삼겹살 300g~400g', '삼겹살', '300g~400g'], ['Buttermilk 480 ml', 'Buttermilk', '480 ml'], ['Salt to taste', 'Salt', 'to taste'], ['しょうゆ 大さじ2', 'しょうゆ', '大さじ2'], ['砂糖大さじ1', '砂糖', '大さじ1'], ['塩 少々', '塩', '少々']])
      assert.deepEqual([splitAmount(line).name, splitAmount(line).qty], [name, qty], line);
    for (const line of ['후추', '비타민B12', '10곡쌀', '3분카레', '양파 1개 다진 것', '간장 2큰술, 설탕 1큰술', '달걀 2개 또는 3개', '가'.repeat(3000), '1 1/2 '.repeat(400) + 'x']) assert.deepEqual([splitAmount(line).name, splitAmount(line).qty], [line, undefined], line.slice(0, 30));
    assert.deepEqual(splitAmount('1.5컵 물'), { lead: '1.5컵', name: '물' }, '앞에 적힌 양은 그 자리에서 굵게만'); assert.deepEqual(splitAmount('2 cups all-purpose flour'), { lead: '2 cups', name: 'all-purpose flour' });
    assert.deepEqual(splitAmount('마늘 5쪽 (다진 것)'), { name: '마늘', qty: '5쪽', note: '다진 것' });
    for (const [line, note] of [['큰 양파 3개 (껍질째 4등분)', '껍질째 4등분'], ['토마토 1/2컵 (1cm로 썬 것)', '1cm로 썬 것']]) assert.equal(splitAmount(line).note, note, '손질한 방법은 숫자가 있어도 양이 아님');
    assert.equal(splitAmount('쌀뜨물 3컵 (약 600mL)').qty, '3컵 (약 600mL)');
    for (const line of ['[양념]', '양념장:', '<고명>']) assert.equal(splitAmount(line).head, true, line);
  });
  test('묶기: 할 일 한 줄에서 이름과 양, 손질', () => {
    assert.deepEqual(itemParts('다진 마늘 5쪽 (냉동)'), { key: '다진마늘', name: '다진 마늘', qty: '5쪽', note: '냉동', front: false });
    assert.deepEqual(itemParts('2 cups All-purpose flour'), { key: 'all-purposeflour', name: 'All-purpose flour', qty: '2 cups', note: '', front: true }, '앞에 적힌 양도 양');
    for (const line of ['[양념]', '양념장:', '여권 챙기기', '간장 2큰술, 설탕 1큰술', '']) assert.deepEqual(itemParts(line), { key: line.replace(/\s/g, ''), name: line, qty: '', note: '', front: false }, line);
    for (const [a, b, same] of [['다진 마늘 1큰술', '다진마늘 2쪽', true], ['대파 1대'.normalize('NFD'), '대파', true], ['Salt', 'salt 1 tsp', true], ['후추', '후춧가루', false], ['대파 1대', '다진 대파 1대', false]]) assert.equal(itemParts(a).key === itemParts(b).key, same, `${a} / ${b}`);
    assert.equal(itemParts('양파 1개'), itemParts('양파 1개'), '같은 글은 다시 나누지 않음');
    for (let i = 0; i < 2100; ++i) itemParts(`재료${i}번 1개`);
    assert.equal(itemParts('양파 1개').qty, '1개', '기억을 비운 뒤에도');
  });
  const sum = (...list) => addUp(list.map(x => itemParts(`재료 ${x}`)));
  const sums = (name, list) => test(`양 더하기: ${name}`, () => { for (const [want, ...from] of list) assert.equal(sum(...from), want, from.join(' | ')); });
  sums('약속한 예', [['1개 반', '1/2개', '1개'], ['2컵 + 600ml', '2컵', '600ml']]);
  sums('하나뿐이면 적힌 그대로', [['1/3모 (100g)', '', '1/3모 (100g)'], ['약 2컵', '약 2컵', ''], ['조금', '조금'], ['', '', ''], ['']]);
  sums('분수는 어긋나지 않게', [['1컵', '1/3컵', '1/3컵', '1/3컵'], ['0.3컵', '0.1컵', '0.2컵'], ['3/4컵', '1/2컵', '1/4컵'], ['1 1/3개', '1개', '1/3개'], ['약 0.6대', '1/3대', '1/4대'], ['약 1.6대', '1/3대', '1/4대', '1대'], ['2/5개', '1/5개', '1/5개'], ['2.2개', '1.2개', '1개'], ['1/0컵 + 1컵', '1/0컵', '1컵']]);
  sums('여러 가지로 적은 수', [['2컵', '1컵 반', '반 컵'], ['2개', '1½개', '½개'], ['3개', '1 1/2개', '1.5개'], ['3공기 반', '두 공기', '한 공기 반'], ['15개', '네 개', '다섯 개', '여섯 개'], ['大さじ2 1/2', '大さじ2', '大さじ½'], ['2000g', '1,500g', '500g'], ['2쟁반', '1쟁반', '1쟁반'], ['1대 반', '1대'.normalize('NFD'), '반 대']]);
  sums('적는 법만 다른 같은 단위', [['6큰술', '1 큰술', '1큰 술', '1테이블스푼', '1T', '1 tbsp', '1 tablespoon'], ['5작은술', '1작은술', '1티스푼', '1t', '1 tsp', '1 teaspoon'], ['1T + 1t', '1T', '1t'], ['3봉', '1봉', '2봉지'], ['1000ml', '500ml', '300cc', '200mL'], ['500g', '200g', '300그램'], ['3L', '1L', '2리터']]);
  sums('g 과 kg, ml 와 L', [['1.3kg', '1kg', '300g'], ['500g', '200g', '0.3kg'], ['1200g', '600g', '600g'], ['1.125kg', '1kg', '125g'], ['1.5L', '500ml', '1L'], ['1.3ℓ', '300㎖', '1ℓ'], ['0.8kg', '0.3kg', '0.5kg']]);
  sums('영어 단위는 단수와 복수, 띄어쓰기', [['1 1/2 cups', '1 cup', '1/2 cup'], ['1 cup', '1/2 cup', '1/2 cup'], ['3 pinches', '1 pinch', '2 pinches'], ['3 tbsp', '1 tbsp', '2 tbsps'], ['3 tablespoons', '1 tablespoon', '2 tbsp']]);
  sums('모르는 것끼리는 합치지 않음', [['2스푼 + 4큰술 + 1숟가락', '2스푼', '4큰술', '1숟가락'], ['2 + 3개', '2', '3개'], ['2 + 3개 + 3', '2', '3개', '3'], ['1컵 + 1 cup', '1컵', '1 cup']]);
  sums('크기 괄호는 더할 때 뺌', [['1개 반', '1/2개 (140g)', '1개'], ['2컵 + 600ml', '2컵 (400ml)', '600ml'], ['2 1/2 tablespoons', '1 1/2 tablespoons (22 ml)', '1 tablespoon']]);
  sums('약, 정도, 쯤', [['약 500g', '약 200g', '300g'], ['약 1000ml', '500ml 정도', '500ml쯤'], ['500ml 정도 + 1컵', '500ml 정도', '1컵']]);
  sums('범위와 이어진 양은 그대로', [['1~2큰술 + 3큰술', '1~2큰술', '1큰술', '2큰술'], ['1팩 200ml + 1팩', '1팩 200ml', '1팩'], ['한두 개 + 2개', '한두 개', '2개'], ['두 개 이상 + 2개', '두 개 이상', '2개'], ['2개씩 + 1개씩', '2개씩', '1개씩']]);
  sums('조금, 적당량은 뒤에 하나만', [['2큰술 + 조금', '조금', '2큰술', '약간'], ['조금', '조금', '적당량'], ['2 tbsp + to taste', 'to taste', '2 tbsp']]);
  sums('손질이 다르면 나란히', [['200g + 300g', '200g (앞다리살)', '300g (불고기용)'], ['500g', '200g (앞다리살)', '300g (앞다리 살)'], ['5쪽 + 3쪽', '5쪽 (다진 것)', '3쪽']]);
  sums('더하면 없는 값이 되는 것은 더하지 않음', [['1등급', '1등급', '1등급'], ['70%', '70%', '70%'], ['3시 + 5시', '3시', '5시'], ['1/13 + 1/14', '1/13', '1/14'], ['302호 + 303호', '302호', '303호'], ['10000mAh', '10000mAh', '10000mAh'], ['18도 + 20도', '18도', '20도'], ['2~3인분 + 2~3인분', '2~3인분', '2~3인분']]);
  sums('모르는 단위는 적힌 대로 나란히', [['2뭉치 + 3뭉치', '2뭉치', '3뭉치'], ['5켤레', '2켤레', '3켤레'], ['2상자 + 1박스', '2상자', '1박스'], ['1 + 2', '1', '2'], ['302 + 303', '302', '303'], ['1/8 + 1/8', '1/8', '1/8'], ['1/3 + 1/4', '1/3', '1/4'], ['1/4통', '1/8통', '1/8통'], ['1TB', '1TB', '1TB']]);
  sums('큰술과 작은술의 줄임말', [['3Ts', '1Ts', '2T'], ['2ts', '1ts', '1t'], ['1Ts + 1ts', '1Ts', '1ts'], ['1.3키로', '1키로', '300그람'], ['500미리', '200미리', '300밀리']]);
  test('묶기: 앞에 적은 양이 이어지거나 시각이면 나누지 않음', () => {
    for (const line of ['2 to 3 teaspoons salt', '1 and 1/2 cups flour', '1 cup plus 2 tbsp sugar', '1 lb. ground beef', '2 차 장소', '10:30 미용실', '미용실 10:30']) assert.deepEqual([itemParts(line).name, itemParts(line).qty], [line, ''], line);
    for (const line of ['5G 유심', '3단 도시락통', '4대 보험 신청', '1 대 1 면담', '1 T. sugar', '1 cup/240 milliliters milk', '1 cup, packed brown sugar', '2 cups flour 250g', '3 cups flour, plus 2 tbsp for dusting', '1/4 teaspoon salt and 1/8 teaspoon pepper', '1 can coconut milk, 14 oz']) assert.deepEqual([itemParts(line).name, itemParts(line).qty], [line, ''], line);
    for (const [line, name, qty] of [['멀미약2개', '멀미약', '2개'], ['치약 1개', '치약', '1개'], ['소금 약 2큰술', '소금', '약 2큰술'], ['1 cup of water', 'water', '1 cup'], ['5G 유심 2개', '5G 유심', '2개'], ['3분 카레 2개', '3분 카레', '2개'], ['물(2L) 6병', '물(2L)', '6병']]) assert.deepEqual([itemParts(line).name, itemParts(line).qty], [name, qty], line);
    assert.equal(addUp(['3 eggs', '2 eggs'].map(itemParts)), '5', '앞에 적힌 수는 단위가 없어도 더함');
    for (const [line, name, qty] of [['1 cup (240ml) water', 'water', '1 cup (240ml)'], ['½ cup milk', 'milk', '½ cup'], ['3 eggs', 'eggs', '3']]) assert.deepEqual([itemParts(line).name, itemParts(line).qty], [name, qty], line);
  });
  test('양 더하기: 진짜 레시피 넷', () => {
    const menus = ['대파 1대 (100g)\n양파 1/6개 (50g)\n식용유 3스푼 (30g)\n다진 마늘 1스푼 (10g)\n쌀뜨물 3컵 (600mL)\n청양고추 1/2개 (5g)\n두부', '대파 1대\n양파 1/2개\n다진 마늘 1스푼\n설탕 2스푼 (20g)\n고춧가루 3스푼\n후추 약간',
      '대파 1/4대 (25g)\n양파 1/2개 (140g)\n식용유 1큰술\n다진 마늘 1큰술\n쌀뜨물 600ml\n고춧가루 1/2큰술\n청양고추 2개 (10g)\n감자 1/4개 (40g)\n두부 1/3모 (100g)\n물 2컵 (400ml)', '양파 1개\n다진 마늘 1큰술\n고춧가루 2큰술\n설탕 4큰술\n감자 2개\n물 600ml\n후춧가루 약간'];
    const by = new Map();
    for (const a of menus.flatMap(lines).map(itemParts)) by.set(a.key, [...(by.get(a.key) || []), a]);
    assert.deepEqual([...by.values()].map(l => `${l[0].name} ${addUp(l)}`), ['대파 2 1/4대', '양파 2 1/6개', '식용유 3스푼 + 1큰술', '다진 마늘 2스푼 + 2큰술', '쌀뜨물 3컵 + 600ml', '청양고추 2개 반', '두부 1/3모 (100g)', '설탕 2스푼 + 4큰술', '고춧가루 3스푼 + 2큰술 반', '후추 약간', '감자 2 1/4개', '물 2컵 + 600ml', '후춧가루 약간']);
  });
  test('양 더하기: 긴 글에도 바로', () => {
    const long = ['1 1/2 '.repeat(50), '('.repeat(300), '약 1'.repeat(75), '재료 ' + '1/2개 '.repeat(50), '가 '.repeat(150), '반 '.repeat(150)], at = performance.now();
    for (let i = 0; i < 300; ++i) for (const s of long) { itemParts(s + i); addUp([{ qty: s + i, note: s }, { qty: s }, { qty: '1개' }]); }
    assert.ok(performance.now() - at < 2000);
  });
  test('순서: 짧은 할 일과 설명, 문장마다 한 줄', () => {
    assert.deepEqual(splitStep('고기 볶기: 중불에서 볶아요. 덜어 내요.'), ['고기 볶기', '중불에서 볶아요. 덜어 내요.']); assert.deepEqual(splitStep('끓이기：물을 부어요.'), ['끓이기', '물을 부어요.']);
    for (const line of ['토마토를 썰어요.', '간장과 물을 2:1로 섞어요.', '설탕 1: 간장 2로 섞어요.', 'https://example.com 을 봐요.', '불을 꺼요. 참고: 뜨거워요.', '끓이기:', '가'.repeat(30) + ': 설명']) assert.deepEqual(splitStep(line), ['', line]);
    assert.deepEqual(splitStep('런지 10회 3세트', 'workout'), ['런지', '10회 3세트']); assert.deepEqual(splitStep('스쿼트 12회 3세트, 사이에 60초 쉬기', 'workout'), ['스쿼트', '12회 3세트, 사이에 60초 쉬기']);
    for (const line of ['가볍게 10분 걷기', '5분 걷기', '무릎을 굽혀 10회 반복해요.']) assert.equal(splitStep(line, 'workout')[0], '', line); assert.equal(splitStep('약불 10분')[0], '', '요리에는 쓰지 않음');
    assert.deepEqual(steps('1. 썰어요.\n2단계: 볶아요.\nStep 3: Boil.\n④ 담아요.\n1.5컵을 부어요.\n2단계로 줄여요.'), ['썰어요.', '볶아요.', 'Boil.', '담아요.', '1.5컵을 부어요.', '2단계로 줄여요.']); assert.deepEqual(lines(['a', '', ' b ']), ['a', 'b']);
    assert.deepEqual(sentences('물을 1.5컵 부어요. 끓으면 줄여요! 뚜껑을 덮어요'), ['물을 1.5컵 부어요.', '끓으면 줄여요!', '뚜껑을 덮어요']); assert.deepEqual(sentences('구워요 (뒤집어요. 타지 않게) 그리고 담아요.'), ['구워요 (뒤집어요. 타지 않게) 그리고 담아요.']);
    assert.deepEqual(sentences('Add 2 tbsp. Butter melts. Stir for 3 min. until thick.'), ['Add 2 tbsp. Butter melts.', 'Stir for 3 min. until thick.']); assert.deepEqual(sentences('切ります。炒めます。'), ['切ります。', '炒めます。']);
  });
  test('불 세기, 시간, 온도와 운동의 횟수만 굵게', () => {
    const keys = (s, k) => { const p = keyParts(s, k); assert.equal(p.map(x => x[0]).join(''), s, '글자는 그대로'); return p.filter(x => x[1]).map(x => x[0]); };
    assert.deepEqual(keys('중약불에서 3~4분, 센 불로 1분 30초 볶고 180도 오븐에 한 시간 반 구워요.'), ['중약불', '3~4분', '센 불', '1분 30초', '180도', '한 시간 반']);
    assert.deepEqual(keys('충분한 시간을 두고 2인분을 3분의 1로 나눠 물 2컵을 부어요. 10분량만 남겨요.'), []);
    assert.deepEqual(keys('Cook over medium-high heat for 10 to 15 minutes at 200 °F.'), ['medium-high heat', '10 to 15 minutes', '200 °F']); assert.deepEqual(keys('中火で5分炒め、2人分に分けます。'), ['中火', '5分']);
    assert.deepEqual(keys('12회씩 3세트, 8kg으로 3x12. 사이에 60초 쉬고 3보다 많이 걸어요.', 'workout'), ['12회', '3세트', '8kg', '3x12', '60초']); assert.deepEqual(keys('2회 반복해요.'), []);
  });
  test('사이트 사진: https 주소만, 줄을 따라감', () => {
    const P = 'https://a.example.com/', a = P + 'a.jpg', b = P + 'b.jpg';
    assert.equal(sitePic(` ${a} `), a);
    for (const u of ['http://a.example.com/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AA', '//a.example.com/a.jpg', 'https://u:p@a.example.com/a.jpg', 'https://localhost/a.jpg', 'https://127.0.0.1/a.jpg', 'https://a.example.com/a b.jpg', 'https://a.example.com/"><img', P + 'x'.repeat(500), '', null]) assert.equal(sitePic(u), '', String(u).slice(0, 40));
    assert.deepEqual(picList(`${a}\n-\n${b}`), [a, '', b]); assert.deepEqual(picList([a, '']), [a, '']); assert.deepEqual(picList(''), []); assert.deepEqual(picsOf({ 순서사진: `${a}\n-` }, 3), [], '줄 수가 다르면 쓰지 않음');
    assert.equal(packPics([a, '', b]), `${a}\n-\n${b}`); assert.equal(packPics(['', '']), ''); assert.ok(packPics(Array(30).fill(P + 'x'.repeat(400))).length <= 9000); assert.equal(packPics(Array(30).fill(P + 'x'.repeat(400))).split('\n').length, 30);
    const from = ['가', '나', '다'], pics = [a, '', b];
    assert.deepEqual(movePics(from, pics, ['다', '가', '나']), [b, a, '']); assert.deepEqual(movePics(from, pics, ['가', '새 줄', '나', '다']), [a, '', '', b]); assert.deepEqual(movePics(from, pics, ['고침', '나', '다']), [a, '', b], '줄 수가 같으면 자리대로');
    assert.deepEqual(movePics(from, pics, ['고침', '다']), ['', b]); assert.deepEqual(movePics(from, pics, []), []); assert.deepEqual(movePics(['가', '가'], [a, b], ['가', '가']), [a, b]);
  });
});

describe('재료로 장보기 목록 만들기 (DailyJournal.bindDetail)', () => {
  test('목록 이름은 30자까지, 이미 있으면 번호를 붙여도 30자까지', () => {
    const names = [], made = [], on = { addEventListener() {} }, app = { curTrip: () => ({}), hasMod: () => true, canEdit: () => true, toast: assert.fail, groupNames: () => names, openGroupForm: x => { made.push(x); names.push(x.name); } };
    const J = new Function('document', 'addEventListener', ...Object.keys(app), `${cut(html, 'const cleanGroup = ', '\n')}\n${read('daily.js')}\nreturn DailyJournal;`)(on, on.addEventListener, ...Object.values(app));
    const shop = 제목 => { let click; J.bindDetail({ addEventListener: (_, f) => { click = f; }, querySelectorAll: () => [{ dataset: { i: '1' } }] }, () => ({ 기록종류: 'recipe', 제목, 재료: '[양념]\n간장 2큰술\n양파 1/2개' })); click({ target: { closest: () => ({ dataset: { xShop: '' } }) } }); return made.at(-1); };
    assert.deepEqual(shop('돼지고기 김치찌개'), { name: '장보기 · 돼지고기 김치찌개', items: ['양파 1/2개'] }, '묶음 이름과 이미 체크한 재료는 빠짐'); assert.equal(shop('돼지고기 김치찌개').name, '장보기 · 돼지고기 김치찌개 2');
    for (let i = 0; i < 11; ++i) shop('아주 오래 끓여서 더 맛있는 돼지고기 김치찌개, 우리 집 방식');
    const long = names.slice(2); assert.equal(new Set(long).size, 11); assert.ok(long.every(n => n.length <= 30 && n.startsWith('장보기 · 아주 오래 끓여서 더 맛있는')), long.join('\n')); assert.deepEqual([long[0].length, long[1].slice(-2), long[10].slice(-3)], [30, ' 2', ' 11']);
  });
});

describe('기록장의 다른 사이트 링크 (DailyJournal.tidy · also)', () => {
  const on = { addEventListener() {} };
  const J = new Function('document', 'addEventListener', `${['const clip = ', 'const cleanNick = ', 'const esc = ', 'const icon = ', 'function pd('].map(f => cut(html, f, '\n')).join('\n')}\n${cut(html, 'function safeLink(', '\n}\n')}\n}\n${read('daily.js')}\nreturn DailyJournal;`)(on, on.addEventListener);
  const A = 'https://www.a.example.com/stew', B = 'https://b.example.net/1', C = 'https://c.example.org/?id=3', D = 'https://d.example.org/4';
  const tidy = (다른링크, 링크 = '', k = 'recipe') => J.tidy(k, { 제목: '찌개', 다른링크, 링크 }).다른링크;
  test('https 주소만, 겹치지 않게 세 줄, 제목은 90자까지', () => {
    assert.equal(tidy([`${A} 참치  찌개`, 'http://x.example.com/1 안전하지 않은 주소', 'javascript:alert(1) 눌러 보세요', '제목만 적은 줄', `${B}  `, 'https://a.example.com/stew/#top 같은 글', `${C} ${'가'.repeat(200)}`, `${D} 넷째`].join('\n')), `${A} 참치 찌개\n${B}\n${C} ${'가'.repeat(90)}`);
    assert.equal(tidy([`${B} 하나`, `${D} 둘`]), `${B} 하나\n${D} 둘`, '줄 목록으로 와도');
    assert.equal(tidy(`https://x.example.com/${'a'.repeat(500)} 긴 주소`), undefined); assert.equal(tidy(''), undefined, '없으면 칸을 만들지 않음'); assert.equal(tidy(B, '', 'movie'), undefined, '레시피에만');
  });
  test('원문과 같은 주소는 빼고, 원문이 없어도 남음', () => { assert.equal(tidy(`${A} 가\n${B} 나`, 'http://a.example.com/stew'), `${B} 나`); assert.equal(tidy(A, A), undefined); assert.equal(tidy(A), A); });
  test('그리기: 제목과 사이트, 제목이 없으면 사이트만, 그릴 때도 다시 거름', () => {
    const out = J.also({ 다른링크: `${A} <b>찌개</b>\n${B}\njavascript:alert(1) 나쁜 줄` });
    assert.equal(out.match(/<a /g).length, 2); assert.ok(out.includes('<b>&lt;b&gt;찌개&lt;/b&gt;</b><small>a.example.com</small>') && out.includes('<b>b.example.net</b></span>') && !out.includes('javascript:'));
    assert.equal(J.also({}), ''); assert.equal(J.also({ 기록종류: 'movie', 다른링크: A }), '');
  });
});
