// 글을 다루는 순수 함수와 스크립트 문법 테스트 (에뮬레이터 없이 돎): 뒤돌아보기 정규식 금지 · 문장 나누기 · 주소인지 이름인지 · 주소에서 지역만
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

const { isAddr, areaOfAddr } = new Function('clip', `${cut(html, 'function areaOfAddr', '/** 이미 있는 행 → 장소')}\nreturn { isAddr, areaOfAddr };`)(clip);
describe('장소 칸이 주소인지 (isAddr)', () => {
  // 이름을 주소로 보면 ‘사진과 후기’ 버튼이 사라지고, 주소를 놓치면 누를 때 그 글이 위키미디어 · AI 로 나감
  const NAMES = ['서울로 7017', '서울로7017', '제주 올레길 7 코스', '제주 올레길 7 코스 걷기', '올레길 7', '올레길 7코스', '올레길 7-1 코스', '북한산 둘레길 8 구간', '지리산 둘레길 3 구간', '해파랑길 39 코스', '외씨버선길 5 코스',
    '본점 2호', '성심당 2호점', '남산 1호 터널', '벙커1호 카페', '월미 유람선 2호', '잠수교 1호 매점', '카페 1동', '통로 13', '파리 1-2구 산책', '파리 2024', '을지로 3가', '종로3가역', '을지로3가 10번 출구', '강남역 2번 출구', '비스트로 12', '진로 1924 헤리티지', '카페거리 12', '초량동 168계단',
    '10 Downing Street', '221B Baker Street', '20 Fenchurch Street', '432 Park Avenue', '11 Via Montenapoleone', '2 Drive Cafe', '7 Eleven Street food', '7-Eleven', '38 Street Night Market', '5th Avenue', 'Wall Street', 'Khao San Road', 'Sukhumvit Soi 11', 'Route 66', 'Calle 8', 'Via Veneto', 'Avenida 9 de Julio', 'Studio 54', 'Unit 8', '4 Seasons Hotel',
    '에펠탑', '63빌딩', '24시 해장국', '롯데월드타워 118층', '渋谷109', '南京路', ''];
  const ADDRS = ['역삼동 123', '역삼1동 736', '협재리 2497', '명동 12-3', '산본리 산 12', '을지로3가 12번지', '가짜동 123-4', '북촌로 11길', '경기 성남시 판교역로 235번길', '테헤란로 12길 5', '테헤란로12길 5-3', '이태원로27가길 5', '세종대로 지하 101', '영통로 12', '비밀로 161', '집 (비밀로 161)',
    '서울 가짜구 비밀로 161, 101동 1203호', '비밀빌라 201', '비밀빌라 B102', '은마아파트 3층 302', '가짜아파트 101동',
    'Via Roma 12, Firenze', '11 Via Roma, Firenze', 'Calle Mayor 12, Madrid', 'Hauptstrasse 5, Berlin', 'Musterstraße 12a', 'Prinsengracht 263', '12 Rue X, 75001 Paris', '12, Rue Example Paris', '12-3 Example St, Honolulu', '12 Secret Street Honolulu', 'Apt 5, 12 Secret Rd, Honolulu', 'Unit 5, 12 Secret Rd, Honolulu, HI 96815', '14 Rose Crescent, London', '12/3 Nimman Rd', '12 Soi 5, Bangkok',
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
