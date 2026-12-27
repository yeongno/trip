// 실제 Firebase · Google 서버로 가는 요청 막기 (화면 테스트 공용)
// index.html 에 실제 프로젝트 설정이 들어 있어서, 주소를 잘못 열면(?emu · ?demo 없이) 진짜 프로젝트에 붙을 수 있다.
// 테스트는 에뮬레이터(?emu)나 개발용 데모(?demo, localhost · 127.0.0.1 에서만)만 쓴다. 혹시 진짜 서버로 가는 요청이 생기면
//   1) 브라우저가 그 주소를 찾지 못하게 막고(BLOCK_REAL_HOSTS → --host-resolver-rules)
//   2) 요청을 기록해 두었다가 테스트를 실패로 끝낸다(guardPage · realHits).
// gstatic 의 SDK CDN(www.gstatic.com)과 에뮬레이터 포트(127.0.0.1)는 괜찮다.
// 구글 지도(maps.googleapis.com 스크립트 · 장소 · 역검색, maps.gstatic.com 그림 · 글꼴)도: 테스트는 페이지 안의 가짜 google.maps 만 씀(tests/smoke.map.mjs)
const HOSTS = ['firestore.googleapis.com', 'identitytoolkit.googleapis.com', 'securetoken.googleapis.com', 'apis.google.com', 'accounts.google.com', 'maps.googleapis.com', 'maps.gstatic.com'];
const DOMAINS = ['firebaseapp.com', 'web.app', 'cloudfunctions.net', // 이 아래 모든 주소 (cloudfunctions.net: 앱이 주는 AI 의 운영 서버. 테스트는 에뮬레이터나 가짜 서버만)
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'fundingchoicesmessages.google.com']; // 광고 서버: 웹에는 광고가 없고, 앱의 광고는 tests/smoke.ads.mjs 의 가짜 플러그인으로만

export const REAL_BACKEND = new RegExp(
  `^(https?|wss?)://(${HOSTS.map(h => h.replace(/\./g, '\\.')).join('|')}|([^/?#@]*\\.)?(${DOMAINS.map(h => h.replace(/\./g, '\\.')).join('|')}))(:\\d+)?([/?#]|$)`, 'i');

// 지도 바깥 서버(OpenFreeMap 지도 그림 · Photon 장소 찾기 · 카카오맵 dapi.kakao.com 과 *.kakao.com · *.kakaocdn.net · *.daumcdn.net)도 테스트에서는 진짜로 나가지 않는다:
//   지도 테스트(tests/smoke.map.mjs)가 가로채서 작은 가짜 응답(가짜 카카오 SDK 포함)을 주거나 일부러 끊고(mapServed 에 표시), 그 밖의 요청은 위반으로 셈
const MAP_DOMAINS = ['openfreemap.org', 'komoot.io', 'kakao.com', 'kakaocdn.net', 'daumcdn.net'];
export const MAP_BACKEND = /^https?:\/\/([^/?#@]*\.)?(openfreemap\.org|komoot\.io|kakao\.com|kakaocdn\.net|daumcdn\.net)(:\d+)?([/?#]|$)/i;
// 환율 서버(open.er-api.com · exchangerate-api.com)도 테스트에서는 진짜로 나가지 않는다: 환율 테스트(tests/smoke.currency.mjs)가 가로채서
//   가짜 응답을 주거나 일부러 끊고(mapServed 에 표시), 그 밖의 요청은 위반. 앱은 자동화 브라우저에서 ?fx 가 있을 때만 환율을 받음
const FX_DOMAINS = ['er-api.com', 'exchangerate-api.com'];
export const FX_BACKEND = /^https?:\/\/([^/?#@]*\.)?(er-api\.com|exchangerate-api\.com)(:\d+)?([/?#]|$)/i;
// 위키미디어(장소 사진과 소개: *.wikipedia.org · *.wikimedia.org · www.wikidata.org)도: 장소 창 테스트(tests/smoke.place.mjs)의 가짜 응답만. 앱은 자동화 브라우저에서 ?photos 가 있을 때만 부름
//   국내 장소 화면 place.map.kakao.com 은 위의 kakao.com 에 들어 있음 (같은 테스트가 가짜 화면을 줌)
const WIKI_DOMAINS = ['wikipedia.org', 'wikimedia.org', 'wikidata.org'];
export const WIKI_BACKEND = /^https?:\/\/([^/?#@]*\.)?(wikipedia\.org|wikimedia\.org|wikidata\.org)(:\d+)?([/?#]|$)/i;
/** 카카오 서버 (가짜 SDK 를 준 요청도 여기에 셈) */
export const KAKAO_BACKEND = /^https?:\/\/([^/?#@]*\.)?(kakao\.com|kakaocdn\.net|daumcdn\.net)(:\d+)?([/?#]|$)/i;
/** 테스트가 가짜 응답으로 끝냈거나 일부러 끊은 지도 요청 (진짜 서버에 닿지 않은 것) */
export const mapServed = new WeakSet();
/** 지도 서버로 간 요청 수 (가짜 응답 포함) */
export const mapSeen = { n: 0 };

/** --host-resolver-rules 에 덧붙일 규칙 (이 주소들은 아예 찾지 못함) */
export const BLOCK_REAL_HOSTS = [...HOSTS, ...DOMAINS.flatMap(d => [d, `*.${d}`]), ...MAP_DOMAINS.flatMap(d => [d, `*.${d}`]), ...FX_DOMAINS.flatMap(d => [d, `*.${d}`]), ...WIKI_DOMAINS.flatMap(d => [d, `*.${d}`])].map(h => `MAP ${h} ~NOTFOUND`).join(', ');

/** 테스트 중 진짜 서버로 간 요청 ('[페이지] GET 주소') */
export const realHits = [];
const guarded = new WeakSet();
/** 이 페이지(안의 iframe 포함)의 요청 중 진짜 서버로 가는 것을 기록 */
export function guardPage(page, name = 'page') {
  if (guarded.has(page)) return page;
  guarded.add(page);
  page.on('request', r => { if (REAL_BACKEND.test(r.url())) realHits.push(`[${name}] ${r.method()} ${r.url()} (페이지: ${page.url()})`); });
  // 지도 서버: 끝났을 때 테스트의 가짜 응답(또는 일부러 끊음)이 아니었으면 위반
  const mapDone = r => {
    if (FX_BACKEND.test(r.url())) { if (!mapServed.has(r)) realHits.push(`[${name}] 환율 서버 ${r.method()} ${r.url()} (페이지: ${page.url()})`); return; }
    if (WIKI_BACKEND.test(r.url())) { if (!mapServed.has(r)) realHits.push(`[${name}] 위키미디어 ${r.method()} ${r.url()} (페이지: ${page.url()})`); return; }
    if (!MAP_BACKEND.test(r.url())) return; mapSeen.n++; if (!mapServed.has(r)) realHits.push(`[${name}] 지도 서버 ${r.method()} ${r.url()} (페이지: ${page.url()})`);
  };
  page.on('requestfinished', mapDone);
  page.on('requestfailed', mapDone);
  return page;
}
/** 앱이 스스로 연 창(팝업 등)까지 지켜봄 */
export function guardBrowser(browser) {
  browser.on('targetcreated', async t => { try { const p = await t.page(); if (p) guardPage(p, 'tab'); } catch (e) { /* 페이지가 아님 */ } });
}
export const guardSummary = () => `진짜 Firebase · Google · 지도(구글 지도 · 카카오맵 · OpenFreeMap · Photon) · 환율 · 위키미디어 서버로 간 요청 ${realHits.length}건`;
