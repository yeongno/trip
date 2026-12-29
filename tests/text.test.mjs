// 글을 다루는 순수 함수와 스크립트 문법 테스트 (에뮬레이터 없이 돎): 뒤돌아보기 정규식 금지 · 문장 나누기 · 주소인지 이름인지 · 주소에서 지역만 · 색인 파일 · 다른 모임의 줄과 사진(모임 인자)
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
  const files = ['index.html', 'ai.js', 'sw.js', ...readdirSync(new URL('../mapsite/', import.meta.url)).filter(f => /\.(js|html)$/.test(f)).map(f => `mapsite/${f}`)];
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
  test('AI 서버 기록을 지우는 TTL 다섯이 그대로', () => {
    // 이 줄이 빠진 채 배포하면 운영의 TTL 설정을 지울지 묻고, 지우면 기록이 6개월 뒤에도 남음
    assert.deepEqual(file.fieldOverrides.filter(x => x.ttl === true && x.fieldPath === 'expireAt').map(x => x.collectionGroup).sort(), ['aiGroups', 'aiLedger', 'aiTurns', 'aiUsage', 'aiUsers']);
  });
  test('정렬하는 질의는 여기 적은 것뿐', () => {
    // 새 정렬을 더하면 여기서 멈춤: 그 질의에 합성 색인이 필요한지 보고(다른 칸의 where 와 같이 쓰면 필요) 파일과 이 목록에 같이 적음
    const sorts = src => [...src.matchAll(/orderBy\(([^()]*)\)/g)].map(m => m[1].trim());
    assert.equal((html + ai).split('orderBy').length - 1, sorts(html).length + sorts(ai).length, '모양이 다른 orderBy');
    assert.deepEqual(sorts(html).sort(), ["'at'"]); // 'at' = 그룹의 넣기 신청 목록(loadCirclePuts): 칸 하나라 자동 색인
    assert.deepEqual(sorts(ai), []);
  });
});

/* 모임 안의 일정 화면과 그룹의 모아 보기가 같은 줄 함수를 씀: act 를 안 넘기면 지금 화면 그대로, 넘기면 누르는 곳 · 이름 · 첨부 수만 다름 */
describe('일정 줄 · 예약 줄 · 사진의 모임 인자', () => {
  const line = name => cut(html, `const ${name} = `, '\n') + '\n', fn = name => `${cut(html, `function ${name}(`, '\n}\n')}\n}\n`;
  const { tlItem, bookItem, bookLines } = new Function('rowsOf', 'staysShown', 'curTrip', 'geoOf', 'geoNote', 'attBadge', 'textNoLinks', `${['LABEL', 'PLAN_CATS', 'CAT_ICON', 'WD', 'BK_ICON', 'esc', 'icon', 'modeName', 'modeOf', 'bkIcon', 'sameName', 'seriesOf'].map(line).join('')}${cut(html, 'const MODE_FREE = ', 'const MODE_KR = ')}${cut(html, 'function pd(', '\n')}\n${cut(html, 'function mdShort(', '\n')}\n${cut(html, 'const BK_LINE_TABS = ', 'function viewPlan(')}\nreturn { tlItem, bookItem, bookLines };`)(
    tab => HERE[tab], g => g.on, () => ({ on: true }), r => r.위치 || null, () => '', r => (r.첨부 ? '<i class="att-n">1</i>' : ''), s => String(s || '').replace(/https?:\S+/g, ''));
  const HERE = { 항공: [{ id: 'here-air', 날짜: '2027-01-14', 출발시각: '08:00' }], 투어: [] };
  const ACT = { attr: 'data-action="mix-plan" data-trip="G2" data-date="2027-01-14" data-id="x"', key: 'mx-G2-x"', label: '제주 <여행>, 1월 14일 (목)' };
  const aria = h => (/aria-label="([^"]*)"/.exec(h) || [])[1]; // 줄 버튼의 것 (맨 앞)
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
      const PhotoDB = { get: async () => null, put() {} }, photoGone = id => PHOTO_GONE.add(id), setPhotoURL = (id, b) => { PHOTO_URL.set(id, 'blob:' + id); return 'blob:' + id; };
      const FB = { user: {}, F: { getDoc: async k => { seen.push(k); return { exists: () => !!has[k], metadata: { fromCache: false }, data: () => ({ data: { toUint8Array: () => new Uint8Array(1) } }) }; } } };
      ${fn('ensurePhoto')}${fn('checkCars')}
      return { ensurePhoto, checkCars, near: cars => { pendingCars = cars; } };`)({ trip: 'A' }, seen, has, GONE, URLS, (q, car) => car.imgs);
    assert.equal(await ensurePhoto('pb', 'B'), 'blob:pb'); assert.equal(await ensurePhoto('pa'), 'blob:pa');
    assert.deepEqual(seen, ['B/pb', 'A/pa']); assert.equal(GONE.size, 0);
    assert.equal(await ensurePhoto('none', 'B'), null); assert.deepEqual([...GONE], ['none']);
    // 피드 카드: img 의 data-g 가 그 모임, 없으면 지금 연 모임
    seen.length = 0; URLS.clear();
    near([{ isConnected: true, getBoundingClientRect: () => ({ top: 0, bottom: 100 }), imgs: [{ dataset: { pid: 'pb', g: 'B' } }, { dataset: { pid: 'pa' } }] }]);
    checkCars(); await new Promise(r => setTimeout(r, 0));
    assert.deepEqual(seen.sort(), ['A/pa', 'B/pb']); assert.deepEqual([...GONE], ['none']);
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
